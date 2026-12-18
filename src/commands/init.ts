import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { checkPath } from "../core/apply.js";
import { sha256 } from "../core/stable.js";
import {
  applyCopy,
  loadTemplate,
  planCopy,
  readTemplate,
  recordedSource,
  statForWrite,
  type Template,
  TemplateError,
} from "../core/template.js";
import { templateEntries } from "../core/yaml-merge.js";
import type { Io } from "../io.js";
import { VERSION } from "../version.js";
import { CommandError } from "./pipeline.js";
import { SKILL_SOURCE } from "./skill.js";

export const initOptions = {
  template: { type: "string" },
  "dry-run": { type: "boolean" },
} as const;

export interface InitValues {
  template?: string;
  "dry-run"?: boolean;
}

const DEFAULT_TEMPLATE = fileURLToPath(new URL("../../templates/default", import.meta.url));
const STATE_IGNORE = ".agents/.state/";

/** The built-in template: an AGENTS.md skeleton and the agents-setup skill. */
function defaultTemplate(): Template {
  const template = readTemplate(DEFAULT_TEMPLATE);
  template.files[".agents/skills/agents-setup/SKILL.md"] = {
    data: readFileSync(SKILL_SOURCE),
    mode: 0o644,
  };
  return template;
}

/** Adds `.agents/.state/` to `.gitignore` unless a line already covers it; true if changed. */
function ignoreState(target: string, dryRun: boolean): boolean {
  const file = join(target, ".gitignore");
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const covered = text
    .split("\n")
    .some((line) => line.trim().replace(/^\//, "").replace(/\/$/, "") === ".agents/.state");
  if (covered) return false;
  const separator = text === "" || text.endsWith("\n") ? "" : "\n";
  if (!dryRun) writeFileSync(file, `${text}${separator}${STATE_IGNORE}\n`);
  return true;
}

export async function initCommand(
  values: InitValues,
  cwd: string,
  io: Io,
  positionals: string[],
): Promise<number> {
  if (positionals.length > 1) throw new CommandError("Usage: agents-setup init [dir]");
  const target = resolve(cwd, positionals[0] ?? ".");
  const dryRun = values["dry-run"] === true;
  const manifestFile = join(target, ".agents", "manifest.yaml");
  if (statForWrite(manifestFile) !== undefined) {
    throw new CommandError(
      `${target} already uses agents-setup. To bring in a template's items, use agents-setup add.`,
    );
  }

  const source = values.template ?? "builtin:default";
  let template: Template;
  let ref: string | undefined;
  try {
    if (values.template === undefined) {
      template = defaultTemplate();
    } else {
      ({ template, ref } = loadTemplate(values.template, cwd));
    }
  } catch (error) {
    if (error instanceof TemplateError) throw new CommandError(error.message);
    throw error;
  }

  const plan = planCopy(template.files, target);
  if (existsSync(target)) checkPath(realpathSync(target), ".agents/manifest.yaml", []);
  if (plan.conflicts.length > 0) {
    io.stdout("init: nothing was written; these files exist with other content:\n");
    for (const path of plan.conflicts) io.stdout(`  ${path}\n`);
    return 1;
  }

  const verb = dryRun ? "would " : "";
  io.stdout(`init: template ${template.meta.name} (${source})${dryRun ? " (dry run)" : ""}\n`);
  for (const path of plan.write) io.stdout(`  ${verb}write ${path}\n`);
  for (const path of plan.kept) io.stdout(`  keep your ${path}\n`);
  for (const path of template.skipped) io.stdout(`  skip ${path}: not a regular file\n`);

  const version = values.template === undefined ? VERSION : template.meta.version;
  const recorded = [...plan.write, ...plan.same].sort();
  const entries = templateEntries(template.files);
  const manifest = {
    version: 1,
    templates: [
      {
        name: template.meta.name,
        source: values.template === undefined ? source : recordedSource(source, cwd, target),
        ...(ref && { ref }),
        ...(version && { version }),
        files: Object.fromEntries(
          recorded.map((path) => [path, sha256(template.files[path]?.data ?? "")]),
        ),
        ...(Object.keys(entries).length > 0 && { entries }),
      },
    ],
  };
  if (!dryRun) {
    mkdirSync(join(target, ".agents"), { recursive: true });
    applyCopy(template.files, target, plan.write);
    writeFileSync(manifestFile, stringify(manifest));
  }
  io.stdout(`  ${verb}write .agents/manifest.yaml\n`);
  if (ignoreState(target, dryRun)) io.stdout(`  ${verb}add ${STATE_IGNORE} to .gitignore\n`);
  if (!dryRun) {
    // A custom template already brings layers, written for projects in general.
    const task =
      values.template === undefined
        ? '"Write the AGENTS.md files and agent layers for this project"'
        : "fit the AGENTS.md files to this project";
    io.stdout(`Next: ask your agent to ${task}, then run agents-setup install.\n`);
  }
  return 0;
}
