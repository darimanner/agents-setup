import { lstatSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { checkPath } from "../core/apply.js";
import { isRecord } from "../core/formats/common.js";
import { parseManifest } from "../core/formats/manifest.js";
import { layerPrefix } from "../core/load.js";
import { findRepoRoot } from "../core/repo.js";
import { sha256 } from "../core/stable.js";
import {
  applyCopy,
  loadTemplate,
  planCopy,
  type Template,
  TemplateError,
  type TemplateFile,
} from "../core/template.js";
import { mergeable, mergeEntries } from "../core/yaml-merge.js";
import type { Io } from "../io.js";
import { CommandError } from "./pipeline.js";

export const addOptions = {
  into: { type: "string" },
  "dry-run": { type: "boolean" },
} as const;

export interface AddValues {
  into?: string;
  "dry-run"?: boolean;
}

const USAGE = "Usage: agents-setup add <source> [--into <layer>] [--dry-run]";

/** The repo's manifest, or a new one; throws when the existing one cannot be used. */
function readManifest(file: string): Record<string, unknown> {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { version: 1 };
  if (!stat.isFile()) throw new CommandError(".agents/manifest.yaml must be a regular file");
  const text = readFileSync(file, "utf8");
  const [problem] = parseManifest(".agents/manifest.yaml", text);
  if (problem) throw new CommandError(`${problem.file}: ${problem.message}`);
  return parse(text) as Record<string, unknown>;
}

/** `add`: brings a template's files into one layer of an existing project, all or nothing. */
export async function addCommand(
  values: AddValues,
  cwd: string,
  io: Io,
  positionals: string[],
): Promise<number> {
  const [source, ...extra] = positionals;
  if (source === undefined || extra.length > 0) throw new CommandError(USAGE);
  const dryRun = values["dry-run"] === true;
  const root = findRepoRoot(cwd);
  const into = (values.into ?? ".").replace(/^\.\/|\/+$/g, "") || ".";
  const base = resolve(root, into);
  const isFolder = statSync(base, { throwIfNoEntry: false })?.isDirectory() === true;
  if (relative(root, base).startsWith("..") || !isFolder) {
    throw new CommandError(`--into must be a folder in this repo: ${into}`);
  }
  const manifestFile = checkPath(root, ".agents/manifest.yaml", []);
  const manifest = readManifest(manifestFile);

  let template: Template;
  let ref: string | undefined;
  try {
    ({ template, ref } = loadTemplate(source, cwd));
  } catch (error) {
    if (error instanceof TemplateError) throw new CommandError(error.message);
    throw error;
  }

  // Project paths: the template's files go under the target layer.
  const prefix = layerPrefix(into);
  const copies: Record<string, TemplateFile> = {};
  const merges: { path: string; text: string; added: string[] }[] = [];
  const conflicts: string[] = [];
  for (const [path, file] of Object.entries(template.files)) {
    const target = prefix + path;
    const full = checkPath(root, target, []);
    if (mergeable(path) && lstatSync(full, { throwIfNoEntry: false })?.isFile()) {
      const merge = mergeEntries(target, readFileSync(full, "utf8"), file.data.toString("utf8"));
      const { text, added } = merge;
      conflicts.push(...merge.conflicts);
      if (text !== undefined) merges.push({ path: target, text, added });
    } else {
      copies[target] = file;
    }
  }
  const plan = planCopy(copies, root);
  conflicts.push(...plan.conflicts.map((path) => `${path}: exists with other content`));
  if (conflicts.length > 0) {
    io.stdout("add: nothing was written; these conflict with the template:\n");
    for (const conflict of conflicts) io.stdout(`  ${conflict}\n`);
    return 1;
  }

  const verb = dryRun ? "would " : "";
  const title = `add: template ${template.meta.name} (${source}) into ${into}`;
  io.stdout(`${title}${dryRun ? " (dry run)" : ""}\n`);
  for (const path of plan.write) io.stdout(`  ${verb}write ${path}\n`);
  for (const { path, added } of merges) io.stdout(`  ${verb}add to ${path}: ${added.join(", ")}\n`);
  for (const path of plan.kept) io.stdout(`  keep your ${path}\n`);
  for (const path of template.skipped) io.stdout(`  skip ${path}: not a regular file\n`);
  io.stdout(`  ${verb}write .agents/manifest.yaml\n`);
  if (dryRun) return 0;

  const kept = new Set(plan.kept);
  const entry = {
    name: template.meta.name,
    source,
    ...(ref && { ref }),
    ...(template.meta.version && { version: template.meta.version }),
    ...(into !== "." && { into }),
    files: Object.fromEntries(
      Object.keys(template.files)
        .filter((path) => !kept.has(prefix + path))
        .sort()
        .map((path) => [path, sha256(template.files[path]?.data ?? "")]),
    ),
  };
  // Adding the same template to the same layer again replaces its entry.
  const others = (Array.isArray(manifest.templates) ? manifest.templates : []).filter(
    (t) => !(isRecord(t) && t.name === entry.name && (t.into ?? ".") === into),
  );

  applyCopy(copies, root, plan.write);
  for (const { path, text } of merges) writeFileSync(join(root, path), text);
  mkdirSync(join(root, ".agents"), { recursive: true });
  writeFileSync(manifestFile, stringify({ ...manifest, templates: [...others, entry] }));
  io.stdout(
    "Next: run agents-setup sync to apply it; new hooks, MCP servers and plugins wait for your approval.\n",
  );
  return 0;
}
