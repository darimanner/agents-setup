import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeCode } from "../src/adapters/claude-code.js";
import { copilot } from "../src/adapters/copilot.js";
import { hermesAutosyncEntry } from "../src/adapters/hermes.js";
import {
  autosyncPath,
  computeStamp,
  nodeAutosyncScript,
  nodeStamp,
  stampPath,
} from "../src/core/autosync.js";
import { HOOK_RUNNER, hookRunnerPath, nodeCommand } from "../src/core/hook-runner.js";
import { makeRepo, planWith, writeFiles } from "./helpers.js";

// The Windows forms run on every platform: `node "<path>" <base64url>` needs no particular shell.
const shell = (command: string, cwd: string, input = "") =>
  spawnSync(command, { shell: true, cwd, input, encoding: "utf8" });

const platform = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
const asWindows = () => Object.defineProperty(process, "platform", { value: "win32" });
afterEach(() => Object.defineProperty(process, "platform", platform));

describe("Windows hook commands", () => {
  it("pass the spec as base64url and still deny a secret read", () => {
    const root = makeRepo({ [hookRunnerPath("claude-code")]: HOOK_RUNNER });
    const spec = { event: "deny-read", layer: ".", deny: ["**/.env"] };
    const command = nodeCommand(root, hookRunnerPath("claude-code"), spec);
    expect(command).toMatch(/^node "[^"]+\/hook-claude-code\.mjs" [A-Za-z0-9_-]+$/);
    const read = (path: string) =>
      shell(command, root, JSON.stringify({ cwd: root, tool_input: { file_path: path } }));
    expect(JSON.parse(read(join(root, "api/.env")).stdout).action).toBe("block");
    expect(read(join(root, "api/x.ts")).stdout).toBe("");
  });

  it("hold for a repo path with $, a backtick or %", () => {
    const root = makeRepo({ [hookRunnerPath("claude-code")]: HOOK_RUNNER }, "a$HOME`x`%PATH%");
    const spec = { event: "deny-read", layer: ".", deny: ["**/.env"] };
    const command = nodeCommand(root, hookRunnerPath("claude-code"), spec);
    expect(command).not.toMatch(/[$`%]/);
    const input = JSON.stringify({ cwd: root, tool_input: { file_path: join(root, ".env") } });
    expect(JSON.parse(shell(command, root, input).stdout).action).toBe("block");
  });

  it("run a hook command through the platform shell", () => {
    const root = makeRepo({ [hookRunnerPath("claude-code")]: HOOK_RUNNER });
    const spec = { event: "stop", layer: ".", command: 'node -e "process.exit(2)"' };
    const command = nodeCommand(root, hookRunnerPath("claude-code"), spec);
    expect(shell(command, root, "{}").status).toBe(2);
  });

  it("are what adapters write on win32", () => {
    asWindows();
    const files = {
      ".agents/hooks.yaml": "hooks:\n  bye: { event: stop, command: echo bye }\n",
    };
    const root = makeRepo({});
    const claude = planWith(claudeCode, files, root, { autoSync: { cli: "/x" } });
    const settings = claude.operations.flatMap((op) =>
      op.kind === "merge-json-item" && op.key[0] === "hooks" ? [op.value] : [],
    );
    // The hook, auto-sync and the shell guard.
    expect(settings).toHaveLength(3);
    for (const value of settings) {
      const command = (value as { hooks: { command: string }[] }).hooks[0]?.command;
      const posix = root.replaceAll("\\", "/");
      expect(command?.startsWith(`node "${posix}/.agents/.state/bin/`)).toBe(true);
    }
    expect(claude.operations.some((op) => op.path === autosyncPath("claude-code"))).toBe(true);
    expect(autosyncPath("claude-code")).toMatch(/\.mjs$/);
    const hooks = planWith(copilot, files, root).operations.filter(
      (op) => op.kind === "merge-json-item",
    );
    for (const op of hooks) {
      expect(op.value).toHaveProperty("powershell");
      expect(op.value).not.toHaveProperty("bash");
    }
  });
});

describe("Windows auto-sync script", () => {
  const FAKE_CLI =
    'import { writeFileSync } from "node:fs";\nwriteFileSync("synced.txt", process.argv.slice(2).join(" "));\n';

  function install(agent: "claude-code" | "hermes") {
    const root = makeRepo({ "AGENTS.md": "# Root\n", "cli.mjs": FAKE_CLI });
    const script = ".agents/.state/bin/autosync.mjs";
    writeFiles(root, {
      [script]: nodeAutosyncScript(agent, join(root, "cli.mjs")),
      [stampPath(agent)]: `${nodeStamp(root, [])}\n`,
    });
    return { root, command: nodeCommand(root, script) };
  }

  it("syncs only after the layers changed", () => {
    const { root, command } = install("claude-code");
    expect(shell(command, root).status).toBe(0);
    expect(existsSync(join(root, "synced.txt"))).toBe(false);
    writeFiles(root, { ".agents/rules/a.md": "- A.\n" });
    expect(shell(command, join(root, ".agents")).status).toBe(0);
    expect(readFileSync(join(root, "synced.txt"), "utf8")).toBe("sync --agent claude-code --quiet");
  });

  it("acts for Hermes only when the session is in the repo", () => {
    const { root, command } = install("hermes");
    writeFiles(root, { ".agents/rules/a.md": "- A.\n" });
    shell(command, root, JSON.stringify({ cwd: makeRepo({}) }));
    expect(existsSync(join(root, "synced.txt"))).toBe(false);
    shell(command, root, JSON.stringify({ cwd: join(root, "src") }));
    expect(existsSync(join(root, "synced.txt"))).toBe(true);
  });

  it("is the stamp sync writes on win32, and Hermes calls it with node", () => {
    const root = makeRepo({ "AGENTS.md": "# Root\n" });
    asWindows();
    expect(computeStamp(root)).toBe(nodeStamp(root, []));
    expect(hermesAutosyncEntry(root).command).toBe(nodeCommand(root, autosyncPath("hermes")));
  });
});
