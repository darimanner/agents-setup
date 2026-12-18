import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { stringify } from "yaml";
import { checkPath } from "../core/apply.js";
import { isRecord } from "../core/formats/common.js";
import { discoverLayers } from "../core/layers.js";
import { layerPrefix, loadLayers } from "../core/load.js";
import { findRepoRoot, listRepoFiles } from "../core/repo.js";
import {
  applyCopy,
  copied,
  loadTemplate,
  type Template,
  TemplateError,
  type TemplateFile,
  updateSource,
} from "../core/template.js";
import {
  type Action,
  planUpdate,
  type RecordedTemplate,
  type UpdatePlan,
} from "../core/template-update.js";
import { validateLayers } from "../core/validate.js";
import type { Io } from "../io.js";
import { layerErrors, readManifest } from "./add.js";
import { CommandError } from "./pipeline.js";

export const templateOptions = {
  layer: { type: "string" },
  "dry-run": { type: "boolean" },
  ref: { type: "string" },
  force: { type: "boolean" },
} as const;

export interface TemplateValues {
  layer?: string;
  "dry-run"?: boolean;
  ref?: string;
  force?: boolean;
}

const USAGE = `Usage: agents-setup template create <out-dir> [--layer <path>] [--dry-run]
       agents-setup template update [name...] [--ref <ref>] [--dry-run] [--force]`;

const MAX_DIFF_LINES = 40;

/** The lines that differ between two texts, as `- ` and `+ ` lines, without the shared edges. */
export function simpleDiff(current: string, incoming: string): string {
  if (current.includes("\0") || incoming.includes("\0")) return "binary file differs\n";
  const lines = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));
  const a = lines(current);
  const b = lines(incoming);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) {
    end++;
  }
  const out = [
    ...a.slice(start, a.length - end).map((l) => `- ${l}`),
    ...b.slice(start, b.length - end).map((l) => `+ ${l}`),
  ];
  const shown = out.length > MAX_DIFF_LINES ? [...out.slice(0, MAX_DIFF_LINES), "..."] : out;
  return shown.map((l) => `${l}\n`).join("");
}

/** `template create` copies a layer into a template folder; `template update` refreshes them. */
export async function templateCommand(
  values: TemplateValues,
  cwd: string,
  io: Io,
  positionals: string[],
): Promise<number> {
  const [sub, out, ...extra] = positionals;
  if (sub === "update") return updateCommand(values, cwd, io, positionals.slice(1));
  if (sub !== "create" || out === undefined || extra.length > 0) throw new CommandError(USAGE);
  const dryRun = values["dry-run"] === true;
  const target = resolve(cwd, out);
  if (existsSync(target) && (!lstatSync(target).isDirectory() || readdirSync(target).length > 0)) {
    throw new CommandError(`${out} must be a new or empty folder`);
  }

  const root = findRepoRoot(cwd);
  const files = listRepoFiles(root);
  const layers = discoverLayers(files);
  const layer = (values.layer ?? ".").replace(/^\.\/|\/+$/g, "") || ".";
  if (!layers.includes(layer)) {
    throw new CommandError(`Unknown layer: ${layer}. Layers: ${layers.join(", ")}`);
  }

  // A template is meant to be shared, so a token in plain text or a broken file stops it.
  const prefix = layerPrefix(layer);
  const exported = layers.filter((l) => layer === "." || l === layer || l.startsWith(prefix));
  const { contents, diagnostics } = loadLayers(root, files, exported);
  diagnostics.push(...validateLayers(contents));
  for (const d of diagnostics) io.stdout(`${d.file}: ${d.level}: ${d.message}\n`);
  if (diagnostics.some((d) => d.level === "error")) {
    io.stdout("template create: nothing was written; fix the errors above first\n");
    return 1;
  }

  const picked: Record<string, TemplateFile> = {};
  const skipped: string[] = [];
  for (const file of files) {
    const path = file.slice(prefix.length);
    if (!file.startsWith(prefix) || !copied(path)) continue;
    // An AGENTS.md in a folder without .agents/ belongs to the project, not to a layer.
    if (!file.split("/").includes(".agents") && !exported.includes(dirname(file))) continue;
    const full = join(root, file);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat) continue; // tracked but deleted in the working tree
    if (stat.isFile()) picked[path] = { data: readFileSync(full), mode: stat.mode & 0o777 };
    else skipped.push(path);
  }
  const paths = Object.keys(picked).sort();
  if (paths.length === 0) {
    throw new CommandError(`Layer ${layer} has no AGENTS.md or .agents/ files to export`);
  }

  const name = basename(target);
  const verb = dryRun ? "would " : "";
  io.stdout(`template create: ${name} from layer ${layer}${dryRun ? " (dry run)" : ""}\n`);
  for (const path of paths) io.stdout(`  ${verb}write ${path}\n`);
  for (const path of skipped) io.stdout(`  skip ${path}: not a regular file\n`);
  io.stdout(`  ${verb}write template.yaml\n`);
  if (dryRun) return 0;

  mkdirSync(target, { recursive: true });
  applyCopy(picked, target, paths);
  writeFileSync(join(target, "template.yaml"), stringify({ name, version: "0.1.0" }));
  io.stdout(
    `Next: push ${out} as its own git repo; projects use it with agents-setup init --template gh:<owner>/<repo>.\n`,
  );
  return 0;
}

const strings = (value: unknown): Record<string, string> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter(([, v]) => typeof v === "string") as [string, string][],
      )
    : {};

/** What the manifest recorded about one template, or undefined for an item that is not usable. */
function recordedTemplate(item: unknown): RecordedTemplate | undefined {
  if (!isRecord(item) || typeof item.name !== "string" || typeof item.source !== "string") {
    return undefined;
  }
  const text = (key: string) => (typeof item[key] === "string" ? (item[key] as string) : undefined);
  const [ref, version, into] = [text("ref"), text("version"), text("into")];
  return {
    name: item.name,
    source: item.source,
    ...(ref && { ref }),
    ...(version && { version }),
    ...(into && { into }),
    files: strings(item.files),
    ...(isRecord(item.entries) && { entries: strings(item.entries) }),
  };
}

function applyAction(root: string, action: Action): void {
  if (action.kind === "write") {
    applyCopy({ [action.path]: { data: action.data, mode: action.mode } }, root, [action.path]);
  } else if (action.kind === "delete") {
    rmSync(join(root, action.path), { force: true });
  } else {
    writeFileSync(join(root, action.path), action.text);
  }
}

const versionOf = (version?: string, ref?: string) => version ?? ref?.slice(0, 7) ?? "unversioned";

interface Loaded {
  index: number;
  recorded: RecordedTemplate;
  source: string;
  next: Template;
  ref?: string;
}

/** `template update`: brings newer versions of the project's templates in, losing no edits. */
async function updateCommand(
  values: TemplateValues,
  cwd: string,
  io: Io,
  names: string[],
): Promise<number> {
  const dryRun = values["dry-run"] === true;
  const force = values.force === true;
  const root = findRepoRoot(cwd);
  const manifestFile = checkPath(root, ".agents/manifest.yaml", []);
  const manifest = readManifest(manifestFile);
  const list = Array.isArray(manifest.templates) ? manifest.templates : [];
  const known = list.flatMap((item, index) => {
    const recorded = recordedTemplate(item);
    return recorded ? [{ index, recorded }] : [];
  });
  if (known.length === 0) throw new CommandError("The manifest lists no templates to update");
  for (const name of names) {
    if (!known.some((k) => k.recorded.name === name)) {
      const all = known.map((k) => k.recorded.name).join(", ");
      throw new CommandError(`Unknown template: ${name}. Templates: ${all}`);
    }
  }
  const selected = known.filter((k) => names.length === 0 || names.includes(k.recorded.name));

  // Everything is fetched and checked before the first write.
  const loaded: Loaded[] = [];
  const errors: string[] = [];
  for (const { index, recorded } of selected) {
    try {
      const source = updateSource(recorded.source, values.ref);
      const { template: next, ref } = loadTemplate(source, root);
      loaded.push({ index, recorded, source, next, ...(ref && { ref }) });
      const into = recorded.into ?? ".";
      const prefix = layerPrefix(into);
      const mapped = Object.fromEntries(
        Object.entries(next.files).map(([path, file]) => [prefix + path, file]),
      );
      for (const d of layerErrors(root, mapped, into)) {
        errors.push(`${recorded.name}: ${d.file}: ${d.message}`);
      }
    } catch (error) {
      if (error instanceof TemplateError)
        throw new CommandError(`${recorded.name}: ${error.message}`);
      throw error;
    }
  }
  if (errors.length > 0) {
    io.stdout("update: nothing was written; the new version has errors:\n");
    for (const message of errors) io.stdout(`  ${message}\n`);
    return 1;
  }
  // Planning the whole set first finds an unsafe path before anything is written. Templates
  // can share a merged file, so each one is planned again on what the one before it wrote.
  const plans: UpdatePlan[] = loaded.map((l) => planUpdate(root, l.recorded, l.next));

  const verb = dryRun ? "would " : "";
  let unresolved = false;
  const next = [...list];
  loaded.forEach((l, i) => {
    const plan =
      dryRun || i === 0 ? (plans[i] as UpdatePlan) : planUpdate(root, l.recorded, l.next);
    const from = versionOf(l.recorded.version, l.recorded.ref);
    const to = versionOf(l.next.meta.version, l.ref);
    io.stdout(`update: ${l.recorded.name} ${from} -> ${to}${dryRun ? " (dry run)" : ""}\n`);
    for (const action of plan.actions) io.stdout(`  ${verb}${action.kind} ${action.path}\n`);
    for (const c of plan.conflicts) {
      io.stdout(`  conflict ${c.path}: ${c.message}\n`);
      if (dryRun && (c.current !== undefined || c.incoming !== undefined)) {
        const diff = simpleDiff(c.current ?? "", c.incoming ?? "");
        for (const line of diff.split("\n").filter(Boolean)) io.stdout(`    ${line}\n`);
      }
      if (force && c.force) io.stdout(`  ${verb}${c.force.kind} ${c.force.path} (forced)\n`);
      else unresolved = true;
    }
    if (plan.actions.length === 0 && plan.conflicts.length === 0) io.stdout("  up to date\n");
    if (dryRun) return;

    for (const action of plan.actions) applyAction(root, action);
    if (force) for (const c of plan.conflicts) if (c.force) applyAction(root, c.force);
    const { files, entries } = force ? plan.forced : plan;
    const version = l.next.meta.version;
    next[l.index] = {
      name: l.recorded.name,
      source: l.source,
      ...(l.ref && { ref: l.ref }),
      ...(version && { version }),
      ...(l.recorded.into && { into: l.recorded.into }),
      files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))),
      ...(Object.keys(entries).length > 0 && { entries }),
    };
    // Recorded after each template, so a failure later leaves the manifest true to the files.
    mkdirSync(join(root, ".agents"), { recursive: true });
    writeFileSync(manifestFile, stringify({ ...manifest, templates: next }));
  });
  if (dryRun) return unresolved ? 1 : 0;
  io.stdout(
    "Next: run agents-setup sync to apply it; changed hooks, MCP servers and plugins wait for approval again.\n",
  );
  return unresolved ? 1 : 0;
}
