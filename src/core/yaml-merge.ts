import { basename } from "node:path";
import { parse } from "yaml";
import { isRecord } from "./formats/common.js";
import { sha256, stableStringify } from "./stable.js";
import { editYaml, type YamlEdit } from "./yaml-edit.js";

/** Layer files whose entries merge by name, by file name: the top-level key and the entry kind. */
const MERGED: Record<string, { key: string; kind: string }> = {
  "mcp.yaml": { key: "servers", kind: "MCP server" },
  "hooks.yaml": { key: "hooks", kind: "hook" },
  "plugins.yaml": { key: "plugins", kind: "plugin" },
};

/** Whether a layer file merges entry by entry instead of being copied whole. */
export function mergeable(path: string): boolean {
  const parts = path.split("/");
  return parts.at(-2) === ".agents" && Object.hasOwn(MERGED, parts.at(-1) ?? "");
}

export const entryHash = (value: unknown) => sha256(stableStringify(value));

/**
 * The entries of a mergeable file by key `<path>#<name>` (plugins: `<path>#<agent>/<name>`).
 * The full path, not the file name, so nested layers do not collide.
 */
export function entryValues(path: string, text: string): Record<string, unknown> {
  const spec = MERGED[basename(path)];
  const out: Record<string, unknown> = {};
  if (!spec) return out;
  let data: Record<string, unknown> | undefined;
  try {
    data = section(text, spec.key);
  } catch {
    return out;
  }
  if (spec.key === "plugins") {
    for (const [agent, list] of Object.entries(data ?? {})) {
      if (Array.isArray(list)) for (const p of list) out[`${path}#${agent}/${nameOf(p)}`] = p;
    }
  } else {
    for (const [name, value] of Object.entries(data ?? {})) out[`${path}#${name}`] = value;
  }
  return out;
}

/** The manifest's `entries` for a template: a hash per entry of each of its mergeable files. */
export function templateEntries(files: Record<string, { data: Buffer }>): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const [path, file] of Object.entries(files)) {
    if (!mergeable(path)) continue;
    for (const [key, value] of Object.entries(entryValues(path, file.data.toString("utf8")))) {
      hashes[key] = entryHash(value);
    }
  }
  return hashes;
}

export interface EntryMerge {
  /** The merged text; undefined when every entry is already there. */
  text?: string;
  added: string[];
  conflicts: string[];
}

const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);
const nameOf = (plugin: unknown) => (isRecord(plugin) ? String(plugin.name) : String(plugin));

function section(text: string, key: string): Record<string, unknown> | undefined {
  const data = parse(text) ?? {};
  if (!isRecord(data)) return undefined;
  const value = data[key] ?? {};
  return isRecord(value) ? value : undefined;
}

/** Plugins are lists per agent, so the template's references join the agent's list by name. */
function mergePlugins(
  path: string,
  ours: Record<string, unknown>,
  theirs: Record<string, unknown>,
  edits: YamlEdit[],
  result: EntryMerge,
): void {
  for (const [agent, incoming] of Object.entries(theirs)) {
    if (!Array.isArray(incoming)) {
      result.conflicts.push(`${path}: the template's plugins.${agent} is not a list`);
      continue;
    }
    const current = Object.hasOwn(ours, agent) ? ours[agent] : undefined;
    // An absent or empty list, `[]` included, is replaced whole.
    if (current === undefined || current === null || (Array.isArray(current) && !current.length)) {
      edits.push({ kind: "set", key: ["plugins", agent], value: incoming });
      result.added.push(...incoming.map((p) => `plugin ${agent}/${nameOf(p)}`));
      continue;
    }
    if (!Array.isArray(current)) {
      result.conflicts.push(`${path}: plugins.${agent} is not a list`);
      continue;
    }
    const append: unknown[] = [];
    for (const plugin of incoming) {
      const name = `${agent}/${nameOf(plugin)}`;
      const existing = current.find((p) => nameOf(p) === nameOf(plugin));
      if (existing === undefined) append.push(plugin);
      else if (!same(existing, plugin)) {
        result.conflicts.push(`${path}: plugin "${name}" differs from the template's`);
      }
    }
    if (append.length === 0) continue;
    const final = [...current, ...append];
    edits.push({ kind: "items", key: ["plugins", agent], remove: [], replace: [], append, final });
    result.added.push(...append.map((p) => `plugin ${agent}/${nameOf(p)}`));
  }
}

/**
 * Adds the entries of `incoming` that `current` lacks, as text edits that keep the rest of
 * `current` byte for byte. An entry with the same name and another definition is a conflict.
 */
export function mergeEntries(path: string, current: string, incoming: string): EntryMerge {
  const { key, kind } = MERGED[basename(path)] as { key: string; kind: string };
  const result: EntryMerge = { added: [], conflicts: [] };
  let ours: Record<string, unknown> | undefined;
  let theirs: Record<string, unknown> | undefined;
  try {
    ours = section(current, key);
    theirs = section(incoming, key);
  } catch {
    // A syntax error leaves them undefined, reported below.
  }
  if (!ours || !theirs) {
    result.conflicts.push(`${path}: not valid YAML with a ${key} mapping, so it cannot be merged`);
    return result;
  }

  const edits: YamlEdit[] = [];
  if (key === "plugins") {
    mergePlugins(path, ours, theirs, edits, result);
  } else {
    for (const [name, value] of Object.entries(theirs)) {
      if (!Object.hasOwn(ours, name)) {
        edits.push({ kind: "set", key: [key, name], value });
        result.added.push(`${kind} ${name}`);
      } else if (!same(ours[name], value)) {
        result.conflicts.push(`${path}: ${kind} "${name}" differs from the template's`);
      }
    }
  }
  if (edits.length === 0 || result.conflicts.length > 0) return result;

  const text = editYaml(current, edits);
  if (text === undefined) {
    result.conflicts.push(
      `${path}: its layout, such as flow style, cannot be edited in place; add the entries by hand`,
    );
  } else {
    result.text = text;
  }
  return result;
}
