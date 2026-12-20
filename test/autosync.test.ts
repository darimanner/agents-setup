import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeCode } from "../src/adapters/claude-code.js";
import { codex } from "../src/adapters/codex.js";
import {
  AUTOSYNC_ID,
  autosyncCommand,
  autosyncPath,
  autosyncScript,
  computeStamp,
  stampPath,
} from "../src/core/autosync.js";
import { VERSION } from "../src/version.js";
import { makeRepo, planWith, windows, writeFiles } from "./helpers.js";

const LAYERS = { "AGENTS.md": "# Root\n", ".agents/rules/a.md": "- A.\n", "src/x.ts": "" };

/** A stand-in for the CLI that records its arguments. */
const FAKE_CLI =
  'import { writeFileSync } from "node:fs";\nwriteFileSync("synced.txt", process.argv.slice(2).join(" "));\n';

function installScript(root: string, cli: string) {
  const script = autosyncPath("claude-code");
  writeFiles(root, {
    [script]: autosyncScript("claude-code", cli),
    [stampPath("claude-code")]: `${computeStamp(root)}\n`,
  });
  chmodSync(join(root, script), 0o755);
}

const runHook = (root: string, cwd = root, path = process.env.PATH) =>
  spawnSync("/bin/sh", ["-c", autosyncCommand("claude-code", "$CLAUDE_PROJECT_DIR", root)], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, PATH: path },
  });

/** A PATH whose `npx` records its arguments and exits with `code`. */
function fakeNpx(root: string, code: number): string {
  writeFiles(root, { "bin/npx": `#!/bin/sh\necho "$@" > npx.txt\nexit ${code}\n` });
  chmodSync(join(root, "bin/npx"), 0o755);
  return `${join(root, "bin")}:${process.env.PATH}`;
}

describe("auto-sync stamp", () => {
  it("changes with uncommitted edits and new layers, not with other files", () => {
    const root = makeRepo(LAYERS);
    const first = computeStamp(root);
    writeFiles(root, { "src/x.ts": "changed", ".agents/.state/claude-code.json": "{}" });
    expect(computeStamp(root)).toBe(first);
    writeFiles(root, { ".agents/rules/a.md": "- A, edited.\n" });
    const edited = computeStamp(root);
    expect(edited).not.toBe(first);
    writeFiles(root, { "frontend/web/.agents/rules/b.md": "- B.\n" });
    expect(computeStamp(root)).not.toBe(edited);
  });

  it("notices a new file under a watched glob, even an ignored one", () => {
    const root = makeRepo({ ...LAYERS, ".gitignore": "*.local\n" });
    const watched = ["**/*.local"];
    const before = computeStamp(root, watched);
    expect(computeStamp(root, [])).toBe(computeStamp(root));
    writeFiles(root, { "api/x.local": "s\n" });
    expect(computeStamp(root)).toBe(computeStamp(root, []));
    expect(computeStamp(root, watched)).not.toBe(before);
  });
});

describe.skipIf(windows)("auto-sync script", () => {
  it("does nothing while the layers are unchanged", () => {
    const root = makeRepo({ ...LAYERS, "cli.mjs": FAKE_CLI });
    installScript(root, join(root, "cli.mjs"));
    expect(runHook(root).status).toBe(0);
    expect(existsSync(join(root, "synced.txt"))).toBe(false);
  });

  it("syncs when a file appears under a glob that is enforced per file", () => {
    const root = makeRepo({ ...LAYERS, "cli.mjs": FAKE_CLI, ".gitignore": "*.local\n" });
    const script = autosyncPath("claude-code");
    writeFiles(root, {
      [script]: autosyncScript("claude-code", join(root, "cli.mjs"), ["**/*.local"]),
      [stampPath("claude-code")]: `${computeStamp(root, ["**/*.local"])}\n`,
    });
    expect(runHook(root).status).toBe(0);
    expect(existsSync(join(root, "synced.txt"))).toBe(false);
    writeFiles(root, { "x.local": "s\n" });
    runHook(root);
    expect(existsSync(join(root, "synced.txt"))).toBe(true);
  });

  it("watches the globs Claude Code and Codex enforce per file", () => {
    const files = { ".env.example": "x\n" };
    for (const adapter of [claudeCode, codex]) {
      const { operations } = planWith(adapter, files, makeRepo({}), { autoSync: { cli: "/x" } });
      const script = operations.find((op) => op.path === autosyncPath(adapter.id));
      expect(script?.kind === "write" && script.content).toContain("'**/.env.*'");
    }
  });

  it("syncs its agent after a change, also from a subfolder", () => {
    const root = makeRepo({ ...LAYERS, "cli.mjs": FAKE_CLI });
    installScript(root, join(root, "cli.mjs"));
    writeFiles(root, { ".agents/rules/a.md": "- A, pulled.\n" });
    expect(runHook(root, join(root, "src")).status).toBe(0);
    expect(readFileSync(join(root, "synced.txt"), "utf8")).toBe("sync --agent claude-code --quiet");
  });

  it("runs the same version through npx when the CLI is gone", () => {
    const root = makeRepo(LAYERS);
    installScript(root, join(root, "missing.mjs"));
    writeFiles(root, { ".agents/rules/a.md": "- A, pulled.\n" });
    const result = runHook(root, root, fakeNpx(root, 0));
    expect(result.status).toBe(0);
    expect(readFileSync(join(root, "npx.txt"), "utf8")).toBe(
      `-y agents-setup@${VERSION} sync --agent claude-code --quiet\n`,
    );
    expect(result.stdout).not.toContain("run agents-setup sync");
  });

  it("asks for a manual sync when npx fails too", () => {
    const root = makeRepo(LAYERS);
    installScript(root, join(root, "missing.mjs"));
    writeFiles(root, { ".agents/rules/a.md": "- A, pulled.\n" });
    const result = runHook(root, root, fakeNpx(root, 1));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("run agents-setup sync");
  });

  it("exits 0 when the script is missing", () => {
    expect(runHook(makeRepo(LAYERS)).status).toBe(0);
  });
});

describe("auto-sync in adapters", () => {
  const cli = { cli: "/opt/agents-setup/dist/main.js" };

  it.each([
    ["claude code", claudeCode, ".claude/settings.local.json"],
    ["codex", codex, ".codex/config.toml"],
  ] as const)("%s registers a session-start hook without approval", (_name, adapter, config) => {
    const { operations, approvals } = planWith(adapter, LAYERS, makeRepo({}), { autoSync: cli });
    const hook = operations.find((op) => op.kind === "merge-json-item" && op.id === AUTOSYNC_ID);
    expect(hook).toMatchObject({ path: config, key: ["hooks", "SessionStart"] });
    expect(hook?.approval).toBeUndefined();
    const paths = operations.map((op) => op.path);
    expect(paths).toContain(autosyncPath(adapter.id));
    expect(paths).toContain(stampPath(adapter.id));
    expect(approvals).toEqual([]);
  });
});
