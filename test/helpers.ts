import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import type { Adapter, AdapterContext } from "../src/adapters/types.js";
import { run } from "../src/cli.js";
import { approvalItems } from "../src/core/fingerprint.js";
import { discoverLayers } from "../src/core/layers.js";
import { loadLayers } from "../src/core/load.js";
import type { Plan } from "../src/core/plan.js";
import { listRepoFiles } from "../src/core/repo.js";
import type { Io } from "../src/io.js";

/** Runs the CLI in `cwd` and collects its output; `answers` stand in for a terminal. */
export async function runCli(cwd: string, argv: string[], answers?: string[]) {
  const out = { stdout: "", stderr: "" };
  const io: Io = {
    stdout: (s) => {
      out.stdout += s;
    },
    stderr: (s) => {
      out.stderr += s;
    },
  };
  if (answers) {
    const queue = [...answers];
    io.prompt = async (question) => {
      out.stdout += question;
      return queue.shift() ?? "";
    };
  }
  const code = await run(argv, io, cwd);
  return { code, ...out };
}

/** `runCli` without a terminal, the arguments spread. */
export const exec = (cwd: string, ...argv: string[]) => runCli(cwd, argv);

export const windows = process.platform === "win32";
/** For tests of the POSIX hook forms; test/windows.test.ts covers the Windows ones. */
export const itPosix = it.skipIf(windows);

/** A path as Claude Code matches it: `C:\x` is `/c/x`. */
export const claudePath = (path: string) =>
  path
    .replaceAll("\\", "/")
    .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);

/** Creates a temp git repo with the given files and returns its real absolute path. */
export function makeRepo(files: Record<string, string>, folder?: string): string {
  let root = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-repo-")));
  if (folder !== undefined) {
    root = join(root, folder);
    mkdirSync(root);
  }
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFiles(root, files);
  return root;
}

/** Plans `files` (all layers selected) with one adapter; fails on validation errors. */
export function planWith(
  adapter: Adapter,
  files: Record<string, string>,
  root = makeRepo({}),
  extra: Partial<AdapterContext> = {},
): Plan {
  writeFiles(root, files);
  const all = listRepoFiles(root);
  const layers = discoverLayers(all);
  const { contents, diagnostics } = loadLayers(root, all, layers);
  expect(diagnostics.filter((d) => d.level === "error")).toEqual([]);
  return adapter.plan({
    root,
    contents,
    approvals: approvalItems(contents, adapter.id),
    scopes: layers,
    ...extra,
  });
}

export function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}
