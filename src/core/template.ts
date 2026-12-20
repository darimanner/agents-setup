import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { checkPath } from "./apply.js";
import { isRecord } from "./formats/common.js";

/** A template that cannot be fetched or read; reported without a stack trace. */
export class TemplateError extends Error {}

export interface TemplateMeta {
  name: string;
  description?: string;
  version?: string;
}

export interface TemplateFile {
  data: Buffer;
  mode: number;
}

export interface Template {
  meta: TemplateMeta;
  /** Template-relative path -> content, only the files agents-setup copies. */
  files: Record<string, TemplateFile>;
  /** Symlinks and other non-regular files, which are never copied. */
  skipped: string[];
}

export interface FetchedTemplate {
  dir: string;
  /** The commit, for git sources. */
  ref?: string;
  cleanup: () => void;
}

const GH = /^gh:([\w.-]+)\/([\w.-]+)((?:\/[^@]+)?)(?:@(.+))?$/;
const GIT_URL = /^(?:(?:https?|ssh|git|file):\/\/|[\w.-]+@[\w.-]+:)/;

const isDir = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

export interface GitSource {
  url: string;
  ref?: string;
  /** Folder inside the repo that holds the template; "" for its root. */
  sub: string;
}

/** Parses `gh:owner/repo[/subdir][@ref]` or a git URL with an optional `#ref`. */
export function parseGitSource(source: string): GitSource | undefined {
  const gh = GH.exec(source);
  if (gh) {
    const [, owner, repo, sub = "", ref] = gh;
    return {
      url: `https://github.com/${owner}/${repo}.git`,
      ...(ref && { ref }),
      sub: sub.slice(1),
    };
  }
  if (!GIT_URL.test(source)) return undefined;
  const [url = "", ref] = source.split("#");
  return { url, ...(ref && { ref }), sub: "" };
}

/** `source` with its ref replaced by `ref`; without `ref`, unchanged. */
export function updateSource(source: string, ref?: string): string {
  if (ref === undefined) return source;
  // The repo and subfolder never hold "@", so the first one starts the ref (which may hold "/").
  if (GH.test(source)) return `${source.split("@")[0]}@${ref}`;
  if (!parseGitSource(source)) throw new TemplateError("--ref needs a git source");
  return `${source.split("#")[0]}#${ref}`;
}

/** Whether the source moves with a branch: a git source with no ref, or a ref that is a branch. */
export function followsBranch(source: string): boolean {
  const git = parseGitSource(source);
  if (!git) return false;
  if (git.ref === undefined) return true;
  if (git.url.startsWith("-") || git.ref.startsWith("-")) return false;
  try {
    execFileSync(
      "git",
      ["ls-remote", "--exit-code", "--heads", "--", git.url, `refs/heads/${git.ref}`],
      {
        stdio: "ignore",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      },
    );
    return true;
  } catch {
    return false;
  }
}

/** Fetches a git source into a temp folder, or resolves a local path. */
export function fetchTemplate(source: string, cwd: string): FetchedTemplate {
  const git = parseGitSource(source);
  if (git) return clone(source, git.url, git.ref, git.sub);
  const dir = resolve(cwd, source);
  if (!isDir(dir)) throw new TemplateError(`Template not found: ${source}`);
  return { dir, cleanup: () => {} };
}

/**
 * The source as the manifest records it: a local folder relative to the project, so it still
 * resolves from there and never carries the home folder of whoever ran the command.
 */
export function recordedSource(source: string, cwd: string, project: string): string {
  if (parseGitSource(source)) return source;
  return relative(project, resolve(cwd, source)) || ".";
}

function clone(source: string, url: string, ref = "HEAD", sub = ""): FetchedTemplate {
  if (url.startsWith("-") || ref.startsWith("-")) {
    throw new TemplateError(`Invalid template source: ${source}`);
  }
  const tmp = mkdtempSync(join(tmpdir(), "agents-setup-template-"));
  const cleanup = () => rmSync(tmp, { recursive: true, force: true });
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: tmp,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
  try {
    // fetch + checkout instead of clone --branch, so a commit works as a ref too.
    git("init", "-q");
    git("fetch", "-q", "--depth", "1", "--", url, ref);
    git("checkout", "-q", "FETCH_HEAD");
    const dir = resolve(tmp, sub);
    if (relative(tmp, dir).startsWith("..") || !isDir(dir)) {
      throw new TemplateError(`Template not found: ${source}`);
    }
    return { dir, ref: git("rev-parse", "HEAD"), cleanup };
  } catch (error) {
    cleanup();
    if (error instanceof TemplateError) throw error;
    const stderr = String((error as { stderr?: unknown }).stderr ?? "").trim();
    throw new TemplateError(
      `Could not fetch ${source}${stderr ? `: ${stderr.split("\n")[0]}` : ""}`,
    );
  }
}

/** Whether a template path is one agents-setup copies: AGENTS.md files and layer contents. */
export function copied(path: string): boolean {
  // Lowercase: on a case-insensitive disk `.STATE` is the state folder itself.
  const parts = path.toLowerCase().split("/");
  const at = parts.indexOf(".agents");
  if (at === -1) return path.split("/").at(-1) === "AGENTS.md";
  const inside = parts.slice(at + 1);
  return inside[0] !== ".state" && inside.join("/") !== "manifest.yaml";
}

function readMeta(dir: string): TemplateMeta {
  let data: unknown;
  try {
    data = parse(readFileSync(join(dir, "template.yaml"), "utf8"));
  } catch {
    throw new TemplateError(`${dir} has no readable template.yaml`);
  }
  if (!isRecord(data) || typeof data.name !== "string") {
    throw new TemplateError("template.yaml needs a name");
  }
  const { name, description, version } = data;
  return {
    name,
    ...(typeof description === "string" && { description }),
    ...(typeof version === "string" && { version }),
  };
}

/** Reads a template folder: its `template.yaml` and the files it would copy. */
export function readTemplate(dir: string): Template {
  const files: Record<string, TemplateFile> = {};
  const skipped: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name !== ".git" && entry.name !== "node_modules") walk(path);
      } else if (copied(path)) {
        if (!entry.isFile()) {
          skipped.push(path);
          continue;
        }
        const full = join(dir, path);
        files[path] = { data: readFileSync(full), mode: lstatSync(full).mode & 0o777 };
      }
    }
  };
  walk("");
  return { meta: readMeta(dir), files, skipped };
}

/** Fetches `source` and reads it as a template; a temporary clone is removed afterwards. */
export function loadTemplate(source: string, cwd: string): { template: Template; ref?: string } {
  const fetched = fetchTemplate(source, cwd);
  try {
    return { template: readTemplate(fetched.dir), ...(fetched.ref && { ref: fetched.ref }) };
  } finally {
    fetched.cleanup();
  }
}

export interface CopyPlan {
  write: string[];
  /** Already there with the same content. */
  same: string[];
  /** The project's own `AGENTS.md` and `layer.yaml`, which a template never replaces. */
  kept: string[];
  /** Files that exist with other content, or symlinks: nothing is written while any exist. */
  conflicts: string[];
}

/** Files that describe a layer: the project's version wins over a template's. */
export const OWN = /(^|\/)(AGENTS\.md|\.agents\/layer\.yaml)$/;

/** `lstat` for a path about to be written; null when it cannot be, as under a file. */
export function statForWrite(full: string): Stats | undefined | null {
  try {
    const stat = lstatSync(full, { throwIfNoEntry: false });
    // Windows reports a path under a file as missing, not as ENOTDIR.
    return stat === undefined && underFile(dirname(full)) ? null : stat;
  } catch {
    return null;
  }
}

function underFile(dir: string): boolean {
  const stat = statSync(dir, { throwIfNoEntry: false });
  if (stat) return !stat.isDirectory();
  return dirname(dir) !== dir && underFile(dirname(dir));
}

/**
 * Decides what copying the template files into `target` would do; writes nothing.
 * Throws UnsafePathError for a path whose parent folder links outside `target`.
 */
export function planCopy(files: Record<string, TemplateFile>, target: string): CopyPlan {
  const plan: CopyPlan = { write: [], same: [], kept: [], conflicts: [] };
  // A folder that does not exist yet holds no links; an existing one is checked by its real path.
  const real = existsSync(target) ? realpathSync(target) : undefined;
  for (const [path, file] of Object.entries(files)) {
    const full = real ? checkPath(real, path, []) : join(target, path);
    const stat = statForWrite(full);
    if (stat === null) plan.conflicts.push(path);
    else if (!stat) plan.write.push(path);
    else if (stat.isFile() && readFileSync(full).equals(file.data)) plan.same.push(path);
    else if (stat.isFile() && OWN.test(path)) plan.kept.push(path);
    else plan.conflicts.push(path);
  }
  return plan;
}

export function applyCopy(files: Record<string, TemplateFile>, target: string, paths: string[]) {
  for (const path of paths) {
    const full = join(target, path);
    const file = files[path] as TemplateFile;
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, file.data, { mode: file.mode });
  }
}
