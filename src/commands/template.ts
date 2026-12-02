import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { stringify } from "yaml";
import { discoverLayers } from "../core/layers.js";
import { layerPrefix, loadLayers } from "../core/load.js";
import { findRepoRoot, listRepoFiles } from "../core/repo.js";
import { applyCopy, copied, type TemplateFile } from "../core/template.js";
import { validateLayers } from "../core/validate.js";
import type { Io } from "../io.js";
import { CommandError } from "./pipeline.js";

export const templateOptions = {
  layer: { type: "string" },
  "dry-run": { type: "boolean" },
} as const;

export interface TemplateValues {
  layer?: string;
  "dry-run"?: boolean;
}

const USAGE = "Usage: agents-setup template create <out-dir> [--layer <path>] [--dry-run]";

/** `template create`: copies one layer and the layers under it into a new template folder. */
export async function templateCommand(
  values: TemplateValues,
  cwd: string,
  io: Io,
  positionals: string[],
): Promise<number> {
  const [sub, out, ...extra] = positionals;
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
