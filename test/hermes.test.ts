import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSYNC_EVENT, hermes, hermesAutosyncEntry } from "../src/adapters/hermes.js";
import { AUTOSYNC_ID, autosyncPath, stampPath } from "../src/core/autosync.js";
import { hookRunnerPath } from "../src/core/hook-runner.js";
import { itPosix, makeRepo, planWith, windows, writeFiles } from "./helpers.js";

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-hermes-")));
  vi.stubEnv("HERMES_HOME", home);
  return () => vi.unstubAllEnvs();
});

const GLOBAL = {
  ".agents/mcp.yaml":
    "servers:\n  docs: { transport: http, url: https://x.dev/mcp, headers: { A: '${T}' } }\n",
  "backend/.agents/hooks.yaml":
    'hooks:\n  fmt:\n    event: after-edit\n    match: "**/*.py"\n    command: ruff format {file}\n',
};

describe("hermes adapter", () => {
  it("leaves the global config alone without consent and says what it skipped", () => {
    const { operations, approvals, warnings, globalSkipped } = planWith(hermes, GLOBAL);
    expect(operations).toEqual([]);
    expect(approvals).toEqual([]);
    expect(globalSkipped).toEqual({
      file: join(home, "config.yaml"),
      items: [
        "mcp docs (.)",
        "hook fmt (backend): on after-edit runs ruff format {file}",
        "permissions secrets (.): block reading secret files in this repo",
      ],
    });
    expect(warnings[0]).toContain("3 items skipped");
  });

  itPosix("merges MCP servers and hooks into the global config with consent", () => {
    const root = makeRepo({});
    const { operations, approvals } = planWith(hermes, GLOBAL, root, { allowGlobal: true });
    const file = join(home, "config.yaml");
    expect(operations[0]).toEqual({
      kind: "merge-json",
      path: file,
      key: ["mcp_servers", "docs"],
      value: { url: "https://x.dev/mcp", headers: { A: "${T}" } },
      approval: "mcp:.:docs",
    });
    const hook = operations[1];
    expect(hook).toMatchObject({ path: file, key: ["hooks", "post_tool_call"], id: "backend:fmt" });
    const entry = hook?.kind === "merge-json-item" ? (hook.value as Record<string, string>) : {};
    expect(entry.matcher).toBe("write_file|patch");
    expect(entry.command).toMatch(/^sh -c '.*' '.*hook-hermes\.mjs' '\{"event":"after-edit"/);
    expect(entry.command).toContain(join(root, hookRunnerPath("hermes")));
    expect(operations).toContainEqual(
      expect.objectContaining({ kind: "write", path: hookRunnerPath("hermes") }),
    );
    expect(approvals.map((a) => a.id)).toEqual([
      "mcp:.:docs",
      "hook:backend:fmt",
      "permissions:.:secrets",
    ]);
  });

  it("skips global items when Hermes is not set up", () => {
    rmSync(home, { recursive: true });
    const { operations, warnings } = planWith(hermes, GLOBAL, makeRepo({}), { allowGlobal: true });
    expect(operations).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining("Hermes is not set up here")]);
  });

  it("explains what Hermes needs for rules, skills, plugins and .hermes.md", () => {
    const root = makeRepo({});
    const files = {
      ".hermes.md": "x\n",
      ".agents/rules/a.md": "- A.\n",
      ".agents/skills/review/SKILL.md": "---\nname: review\ndescription: x\n---\n",
      "web/.agents/skills/ui/SKILL.md": "---\nname: ui\ndescription: x\n---\n",
      ".agents/plugins.yaml":
        "plugins:\n  hermes:\n    - name: tool\n      source: acme/hermes-tool\n",
    };
    expect(planWith(hermes, files, root).warnings).toEqual([
      ".hermes.md exists, so Hermes reads it instead of AGENTS.md",
      expect.stringContaining("Rules skipped"),
      'Run "hermes skills trust" in this repo once, so Hermes loads .agents/skills',
      'Plugin "tool": install it with hermes plugins install acme/hermes-tool',
      "Skills in web/.agents/skills are skipped: Hermes reads only the root",
      expect.stringContaining("1 item skipped"),
    ]);
    writeFileSync(join(home, "config.yaml"), `skills:\n  trusted_project_dirs: ['${root}']\n`);
    expect(planWith(hermes, {}, root).warnings).not.toContain(
      'Run "hermes skills trust" in this repo once, so Hermes loads .agents/skills',
    );
  });
});

describe("hermes secret files", () => {
  itPosix("blocks read_file with a hook and shell reads with deny rules, behind approval", () => {
    const root = makeRepo({ "api/.env.prod": "x\n" });
    const plan = planWith(hermes, {}, root, { allowGlobal: true });
    const file = join(home, "config.yaml");
    const hook = plan.operations.find(
      (op) => op.kind === "merge-json-item" && op.key.join(".") === "hooks.pre_tool_call",
    );
    expect(hook).toMatchObject({ path: file, id: ".:secrets", approval: "permissions:.:secrets" });
    const entry = hook?.kind === "merge-json-item" ? (hook.value as Record<string, string>) : {};
    expect(entry.matcher).toBe("read_file");
    expect(entry.command).toContain('"event":"deny-read"');
    expect(entry.command).toContain(join(root, hookRunnerPath("hermes")));

    const deny = plan.operations.flatMap((op) =>
      op.kind === "merge-json-item" && op.key.join(".") === "approvals.deny" ? [op] : [],
    );
    expect(deny.map((op) => op.value)).toEqual(
      expect.arrayContaining([`*[ /<='"].env`, `*[ /<='"].env[ ;|&)'"]*`, `*[ /<='"].env.prod`]),
    );
    expect(deny.every((op) => op.approval === "permissions:.:secrets")).toBe(true);
    // The exception stays readable from the shell, so its glob has no shell rule.
    expect(deny.map((op) => String(op.value)).join("\n")).not.toContain(".env.*");
    expect(plan.operations).toContainEqual(
      expect.objectContaining({ kind: "write", path: hookRunnerPath("hermes") }),
    );
    expect(plan.approvals.map((a) => a.id)).toEqual(["permissions:.:secrets"]);
    expect(plan.readProtection).toBe("partial");
  });

  it("writes no shell rule for a name an exception shares", () => {
    const root = makeRepo({ "secret.txt": "x\n", "keep/secret.txt": "x\n" });
    const files = {
      ".agents/permissions.yaml":
        'read:\n  deny: ["**/secret.txt"]\n  allow: ["keep/secret.txt"]\n',
    };
    const plan = planWith(hermes, files, root, { allowGlobal: true });
    const patterns = plan.operations.flatMap((op) =>
      op.kind === "merge-json-item" && op.key.join(".") === "approvals.deny" ? [op.value] : [],
    );
    expect(patterns.join("\n")).not.toContain("secret.txt");
  });

  it("lists the block among the skipped items without consent", () => {
    const plan = planWith(hermes, {});
    expect(plan.operations).toEqual([]);
    expect(plan.globalSkipped?.items).toEqual([
      "permissions secrets (.): block reading secret files in this repo",
    ]);
    expect(plan.readProtection).toBe("none");
  });
});

describe.skipIf(windows)("hermes auto-sync", () => {
  const autoSync = { cli: "/x/cli.js" };

  it("adds the auto-sync hook with --allow-global, without approval", () => {
    const root = makeRepo({});
    writeFileSync(join(home, "config.yaml"), "model: x\n");
    const plan = planWith(hermes, {}, root, { allowGlobal: true, autoSync });
    const entry = plan.operations.find((op) => "id" in op && op.id === AUTOSYNC_ID);
    expect(entry).toEqual({
      kind: "merge-json-item",
      path: join(home, "config.yaml"),
      key: ["hooks", AUTOSYNC_EVENT],
      id: AUTOSYNC_ID,
      value: hermesAutosyncEntry(root),
    });
    const paths = plan.operations.map((op) => op.path);
    expect(paths).toContain(autosyncPath("hermes"));
    expect(paths).toContain(stampPath("hermes"));
  });

  it("skips auto-sync without --allow-global and names it", () => {
    const plan = planWith(hermes, {}, makeRepo({}), { autoSync });
    expect(plan.globalSkipped?.items).toContain(
      "auto-sync: sync this repo when a Hermes session starts in it",
    );
    expect(plan.operations).toEqual([]);
  });

  // Review Focus 2: a sibling whose name starts with the root, and roots with a space or quote.
  for (const name of ["repo", "my repo", "it's"]) {
    it(`the entry runs the script only for sessions inside the repo (${name})`, () => {
      const parent = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-hermes-root-")));
      const root = join(parent, name);
      mkdirSync(join(root, "sub"), { recursive: true });
      mkdirSync(`${root}-old`);
      writeFiles(root, { [autosyncPath("hermes")]: 'echo ran >> "$(dirname "$0")/ran.log"\n' });
      const log = join(root, autosyncPath("hermes"), "../ran.log");
      const fire = (cwd: string) => {
        const { command } = hermesAutosyncEntry(root) as { command: string };
        const input = JSON.stringify({ hook_event_name: AUTOSYNC_EVENT, session_id: "s", cwd });
        return spawnSync("/bin/sh", ["-c", command], { input, encoding: "utf8" }).status;
      };
      for (const cwd of [`${root}-old`, "/tmp", ""]) expect(fire(cwd)).toBe(0);
      expect(existsSync(log)).toBe(false);
      expect(fire(root)).toBe(0);
      expect(fire(join(root, "sub"))).toBe(0);
      expect(readFileSync(log, "utf8")).toBe("ran\nran\n");
    });
  }

  // Hermes writes the top-level cwd before `extra`, which may carry a cwd of its own.
  it("the entry reads the top-level cwd, not one inside extra", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-hermes-cwd-")));
    writeFiles(root, { [autosyncPath("hermes")]: 'echo ran >> "$(dirname "$0")/ran.log"\n' });
    const log = join(root, autosyncPath("hermes"), "../ran.log");
    const { command } = hermesAutosyncEntry(root) as { command: string };
    const fire = (cwd: string, inner: string) => {
      const input = `{"hook_event_name": "${AUTOSYNC_EVENT}", "cwd": "${cwd}", "extra": {"cwd": "${inner}"}}`;
      spawnSync("/bin/sh", ["-c", command], { input, encoding: "utf8" });
    };
    fire("/tmp", root);
    expect(existsSync(log)).toBe(false);
    fire(root, "/tmp");
    expect(readFileSync(log, "utf8")).toBe("ran\n");
  });
});
