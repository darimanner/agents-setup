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

export interface EntryPlan {
  /** `current` with every edit that conflicts with nothing; undefined when there is none. */
  text?: string;
  /** `current` with the conflicting entries replaced or removed too, for `--force`. */
  forcedText?: string;
  /** What `text` changes, for the report. */
  changed: string[];
  conflicts: { entry: string; message: string }[];
  /** The manifest's new `entries` for this file. */
  hashes: Record<string, string>;
}

interface Op {
  key: string;
  action: "set" | "delete";
  value?: unknown;
}

const LAYOUT = "its layout cannot be edited in place; update the entries by hand";

/** Text edits for ops on one file; undefined when `editYaml` cannot make them in place. */
function opEdits(key: string, ours: Record<string, unknown>, ops: Op[]): YamlEdit[] | undefined {
  if (key !== "plugins") {
    return ops.map((op) => {
      const at = [key, op.key.slice(op.key.indexOf("#") + 1)];
      return op.action === "delete"
        ? { kind: "delete", key: at }
        : { kind: "set", key: at, value: op.value };
    });
  }
  const byAgent = new Map<string, Op[]>();
  for (const op of ops) {
    const agent = op.key.slice(op.key.indexOf("#") + 1).split("/")[0] as string;
    byAgent.set(agent, [...(byAgent.get(agent) ?? []), op]);
  }
  const edits: YamlEdit[] = [];
  for (const [agent, agentOps] of byAgent) {
    const list = Object.hasOwn(ours, agent) ? ours[agent] : undefined;
    const nameIn = (op: Op) => op.key.slice(op.key.indexOf("#") + 1).slice(agent.length + 1);
    if (list === undefined || list === null || (Array.isArray(list) && list.length === 0)) {
      const value = agentOps.flatMap((op) => (op.action === "set" ? [op.value] : []));
      edits.push({ kind: "set", key: ["plugins", agent], value });
    } else if (Array.isArray(list)) {
      const remove: number[] = [];
      const replace: [number, unknown][] = [];
      const append: unknown[] = [];
      for (const op of agentOps) {
        const index = list.findIndex((p) => nameOf(p) === nameIn(op));
        if (op.action === "delete") {
          if (index >= 0) remove.push(index);
        } else if (index >= 0) replace.push([index, op.value]);
        else append.push(op.value);
      }
      const final = list.flatMap((p, i) =>
        remove.includes(i) ? [] : [replace.find(([at]) => at === i)?.[1] ?? p],
      );
      edits.push({
        kind: "items",
        key: ["plugins", agent],
        remove,
        replace,
        append,
        final: [...final, ...append],
      });
    } else {
      return undefined;
    }
  }
  return edits;
}

/**
 * Decides how a newer version of a template changes the merged entries of one file. An entry
 * is replaced or removed only while its hash is the one the template recorded, so an edit of
 * the project's is a conflict; without a recorded hash only an identical or an absent entry
 * is settled. `templatePath` keys the entries, `projectPath` names the file in messages.
 */
export function planEntries(
  templatePath: string,
  current: string,
  incoming: string,
  recorded: Record<string, string> = {},
): EntryPlan {
  const spec = MERGED[basename(templatePath)] as { key: string; kind: string };
  const plan: EntryPlan = { changed: [], conflicts: [], hashes: {} };
  let ours: Record<string, unknown> | undefined;
  let theirs: Record<string, unknown> | undefined;
  try {
    ours = section(current, spec.key);
    theirs = section(incoming, spec.key);
  } catch {
    // Reported below with the other files that cannot be read.
  }
  // The whole file cannot be updated: nothing of it changes and its hashes stay as they were.
  const whole = (message: string): EntryPlan => ({
    changed: [],
    conflicts: [{ entry: "", message }],
    hashes: { ...recorded },
  });
  if (!ours || !theirs)
    return whole(`not valid YAML with a ${spec.key} mapping, so it cannot be updated`);

  const here = entryValues(templatePath, current);
  const there = entryValues(templatePath, incoming);
  const label = (key: string) => `${spec.kind} "${key.slice(key.indexOf("#") + 1)}"`;
  const applied: Op[] = [];
  const forced: Op[] = [];
  const conflict = (key: string, message: string, force: Op, keep?: string) => {
    plan.conflicts.push({ entry: key, message: `${label(key)}: ${message}` });
    forced.push(force);
    if (keep !== undefined) plan.hashes[key] = keep;
  };

  for (const key of new Set([...Object.keys(there), ...Object.keys(recorded)])) {
    const n = there[key];
    const c = here[key];
    const r = recorded[key];
    if (n !== undefined) {
      const set: Op = { key, action: "set", value: n };
      if (c === undefined && r === undefined) {
        applied.push(set);
        plan.hashes[key] = entryHash(n);
      } else if (c === undefined) {
        conflict(key, "deleted in the project", set, r);
      } else if (entryHash(c) === entryHash(n)) {
        plan.hashes[key] = entryHash(n);
      } else if (r !== undefined && entryHash(c) === r) {
        applied.push(set);
        plan.hashes[key] = entryHash(n);
      } else {
        const why =
          r === undefined ? "differs from the template's version" : "edited in the project";
        conflict(key, why, set, r);
      }
    } else if (r !== undefined && c !== undefined) {
      const del: Op = { key, action: "delete" };
      if (entryHash(c) === r) applied.push(del);
      else conflict(key, "removed from the template but edited here", del, r);
    }
  }

  const make = (ops: Op[]) => {
    const edits = opEdits(spec.key, ours, ops);
    return edits && editYaml(current, edits);
  };
  if (applied.length > 0) {
    const text = make(applied);
    if (text === undefined) return whole(LAYOUT);
    plan.text = text;
    plan.changed = applied.map((op) => label(op.key));
  }
  if (forced.length > 0) {
    const forcedText = make([...applied, ...forced]);
    if (forcedText === undefined) return whole(LAYOUT);
    plan.forcedText = forcedText;
  }
  return plan;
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
