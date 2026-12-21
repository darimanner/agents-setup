import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { kimi } from "../src/adapters/kimi.js";
import { AUTOSYNC_ID, autosyncPath } from "../src/core/autosync.js";
import { HOOK_RUNNER, hookRunnerPath } from "../src/core/hook-runner.js";
import type { Operation } from "../src/core/plan.js";
import { itPosix, makeRepo, planWith, writeFiles } from "./helpers.js";

const RULES = ".kimi-code/AGENTS.md";
const MCP = ".kimi-code/mcp.json";
const LOCAL = ".kimi-code/local.toml";

const content = (ops: Operation[], path: string) => {
  const op = ops.find((o) => o.path === path);
  return op?.kind === "write" ? op.content : undefined;
};
const servers = (ops: Operation[]) =>
  Object.fromEntries(
    ops.flatMap((op) => (op.kind === "merge-json" && op.path === MCP ? [[op.key[1], op]] : [])),
  );

describe("kimi adapter: rules", () => {
  it("writes every rule into one .kimi-code/AGENTS.md, scoped ones with their paths", () => {
    const { operations } = planWith(kimi, {
      ".agents/rules/general.md": "- Be clear.\n",
      ".agents/rules/ts.md": '---\npaths: ["src/**/*.ts"]\n---\n- Types.\n',
      "web/.agents/rules/react.md": "- Hooks.\n",
    });
    const text = content(operations, RULES) ?? "";
    expect(text).toContain("## .agents/rules/general.md\n\n- Be clear.");
    expect(text).toContain("## .agents/rules/ts.md (for files matching src/**/*.ts)\n\n- Types.");
    expect(text).toContain("## web/.agents/rules/react.md (for files matching web/**)");
    expect(operations.find((o) => o.path === RULES)).toMatchObject({ readonly: true });
  });

  it("writes no AGENTS.md copy without rules", () => {
    const { operations } = planWith(kimi, { "README.md": "x\n" });
    expect(content(operations, RULES)).toBeUndefined();
  });
});

describe("kimi adapter: skills and subagents", () => {
  // Kimi Code reads .agents/skills and .agents/agents at the repo root itself.
  it("writes nothing for root skills and subagents", () => {
    const { operations } = planWith(kimi, {
      ".agents/skills/fmt/SKILL.md": "---\nname: fmt\ndescription: Format\n---\nRun it.\n",
      ".agents/agents/helper.md": "---\nname: helper\ndescription: Helps\n---\nHelp.\n",
    });
    expect(operations.filter((o) => /^\.kimi-code\/(skills|agents)\//.test(o.path))).toEqual([]);
  });

  it("links a nested layer's skill and copies its subagent into .kimi-code", () => {
    const { operations, warnings } = planWith(kimi, {
      "web/.agents/skills/ui/SKILL.md": "---\nname: ui\ndescription: UI\n---\nDo UI.\n",
      "web/.agents/agents/designer.md": "---\nname: designer\ndescription: Designs\n---\nDesign.\n",
    });
    expect(operations).toContainEqual({
      kind: "symlink",
      path: ".kimi-code/skills/ui",
      target: "../../web/.agents/skills/ui",
    });
    expect(content(operations, ".kimi-code/agents/designer.md")).toContain("name: designer");
    expect(warnings).toContain(
      'Skill "ui" from web is offered in the whole repo: Kimi Code reads skills only at the repo root',
    );
  });

  // Two links to one path flip on every sync.
  it("links a skill two nested layers share once", () => {
    const skill = "---\nname: ui\ndescription: UI\n---\nDo UI.\n";
    const { operations } = planWith(kimi, {
      "web/.agents/skills/ui/SKILL.md": skill,
      "app/.agents/skills/ui/SKILL.md": skill,
    });
    expect(operations.filter((o) => o.path === ".kimi-code/skills/ui")).toHaveLength(1);
  });
});

describe("kimi adapter: MCP servers", () => {
  it("writes stdio and http servers into .kimi-code/mcp.json, with approval", () => {
    const { operations, approvals } = planWith(kimi, {
      ".agents/mcp.yaml":
        "servers:\n  gh:\n    transport: stdio\n    command: npx\n    args: [-y, gh-mcp]\n    env:\n      TOKEN: ${TOKEN}\n      LEVEL: debug\n  docs:\n    transport: http\n    url: https://example.com/mcp\n    headers:\n      Authorization: Bearer ${KEY}\n      X-Team: core\n",
    });
    const found = servers(operations);
    // A stdio server inherits Kimi's environment, so `${TOKEN}` as TOKEN needs no entry.
    expect(found.gh?.value).toEqual({
      command: "npx",
      args: ["-y", "gh-mcp"],
      env: { LEVEL: "debug" },
    });
    expect(found.docs?.value).toEqual({
      transport: "http",
      url: "https://example.com/mcp",
      headers: { "X-Team": "core" },
      bearerTokenEnvVar: "KEY",
    });
    expect(found.gh?.approval).toBeDefined();
    expect(approvals.map((a) => a.id)).toContain(found.gh?.approval);
  });

  it("skips a server whose variables Kimi Code cannot expand", () => {
    const { operations, warnings } = planWith(kimi, {
      ".agents/mcp.yaml":
        "servers:\n  api:\n    transport: http\n    url: https://example.com/mcp\n    headers:\n      X-Key: ${KEY}\n",
    });
    expect(servers(operations).api).toBeUndefined();
    expect(warnings).toContain(
      'MCP server "api" is skipped: header X-Key uses a variable, and Kimi Code expands none',
    );
  });
});

describe("kimi adapter: hooks, plugins and auto-sync", () => {
  let home: string;
  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-kimi-")));
    vi.stubEnv("KIMI_CODE_HOME", home);
    return () => vi.unstubAllEnvs();
  });
  const HOOKS = {
    ".agents/hooks.yaml":
      "hooks:\n  guard:\n    event: before-tool\n    match: Bash\n    command: ./check.sh\n",
    "web/.agents/hooks.yaml":
      'hooks:\n  fmt:\n    event: after-edit\n    match: "**/*.ts"\n    command: prettier -w {file}\n  bye:\n    event: stop\n    command: echo bye\n',
  };
  const autoSync = { cli: "/x/main.js" };
  const config = (ops: Operation[]) =>
    ops.flatMap((op) =>
      op.kind === "merge-json-item" && op.path === join(home, "config.toml") ? [op] : [],
    );

  it("leaves the global config alone without consent and says what it skipped", () => {
    const { operations, globalSkipped, warnings } = planWith(kimi, HOOKS, makeRepo({}), {
      autoSync,
    });
    expect(config(operations)).toEqual([]);
    expect(operations.some((o) => o.path.includes(".agents/.state/bin/"))).toBe(false);
    expect(globalSkipped).toEqual({
      file: join(home, "config.toml"),
      items: [
        "hook guard (.): on before-tool runs ./check.sh",
        "hook fmt (web): on after-edit runs prettier -w {file}",
        "hook bye (web): on stop runs echo bye",
        "auto-sync: sync this repo when a Kimi Code session starts in it",
      ],
    });
    expect(warnings).toContain(
      `4 items skipped: Kimi Code runs hooks only from ${join(home, "config.toml")}; install with --allow-global to write them there`,
    );
  });

  it("writes hooks and auto-sync into the global config.toml with consent", () => {
    const root = makeRepo({});
    const { operations, approvals } = planWith(kimi, HOOKS, root, {
      autoSync,
      allowGlobal: true,
    });
    const items = config(operations);
    expect(items.every((op) => op.key.length === 1 && op.key[0] === "hooks")).toBe(true);
    const byId = Object.fromEntries(items.map((op) => [op.id, op]));
    // Kimi Code tests a matcher as an unanchored regex.
    expect(byId[".:guard"]?.value).toMatchObject({
      event: "PreToolUse",
      matcher: "^(?:Bash)$",
      timeout: 60,
    });
    expect(byId["web:fmt"]?.value).toMatchObject({
      event: "PostToolUse",
      matcher: "^(?:Write|Edit)$",
    });
    expect(byId["web:bye"]?.value).toMatchObject({ event: "Stop" });
    expect(byId["web:bye"]?.value).not.toHaveProperty("matcher");
    expect(byId[AUTOSYNC_ID]?.value).toMatchObject({ event: "SessionStart" });
    expect(approvals.map((a) => a.id).sort()).toEqual(
      [byId[".:guard"], byId["web:fmt"], byId["web:bye"]].map((op) => op?.approval).sort(),
    );
    expect(operations.some((o) => o.path === hookRunnerPath("kimi"))).toBe(true);
    expect(operations.some((o) => o.path === autosyncPath("kimi"))).toBe(true);
  });

  it("skips them when Kimi Code is not set up", () => {
    vi.stubEnv("KIMI_CODE_HOME", join(home, "missing"));
    const { operations, warnings } = planWith(kimi, HOOKS, makeRepo({}), {
      autoSync,
      allowGlobal: true,
    });
    expect(operations.some((o) => o.path.endsWith("config.toml"))).toBe(false);
    expect(warnings.some((w) => w.includes("Kimi Code is not set up here"))).toBe(true);
  });

  itPosix("runs a hook only for sessions in the repo, and blocks on exit 2", () => {
    const root = makeRepo({ "check.sh": 'echo "no shell today" >&2; exit 2\n' });
    const { operations } = planWith(
      kimi,
      {
        ".agents/hooks.yaml":
          "hooks:\n  guard:\n    event: before-tool\n    match: Bash\n    command: sh check.sh\n",
      },
      root,
      { allowGlobal: true },
    );
    writeFiles(root, { [hookRunnerPath("kimi")]: HOOK_RUNNER });
    const command = String((config(operations)[0]?.value as { command?: string })?.command);
    // Kimi Code's own payload: snake_case, with the session folder in cwd.
    const call = (cwd: string) =>
      spawnSync(command, {
        shell: true,
        cwd,
        encoding: "utf8",
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: "s",
          cwd,
          tool_name: "Bash",
          tool_input: { command: "ls" },
          tool_call_id: "c",
        }),
      });
    const inside = call(root);
    expect(inside.status).toBe(2);
    expect(inside.stderr).toContain("no shell today");
    expect(call(home).status).toBe(0);
  });

  it("still skips Kimi plugins", () => {
    const { warnings } = planWith(kimi, {
      ".agents/plugins.yaml": "plugins:\n  kimi:\n    - name: tools\n      source: ./tools\n",
    });
    expect(warnings).toContain(
      'Plugin "tools" is skipped: Kimi Code plugins are not supported yet',
    );
  });
});

// Backslashes would read as glob escapes, so a Windows root goes out with forward slashes.
const slashes = (path: string) => path.replaceAll("\\", "/");

describe("kimi adapter: secret files", () => {
  it("denies Read on the secret globs in .kimi-code/local.toml, anchored to the repo", () => {
    const root = makeRepo({});
    const plan = planWith(kimi, { "README.md": "x\n" }, root);
    const rules = plan.operations.filter((o) => o.path === LOCAL);
    expect(rules.length).toBeGreaterThan(0);
    for (const op of rules) {
      expect(op).toMatchObject({ kind: "merge-json-item", key: ["permission", "rules"] });
      expect(op.approval).toBeUndefined();
    }
    const values = rules.map((o) => (o.kind === "merge-json-item" ? o.value : undefined));
    expect(values).toContainEqual({
      decision: "deny",
      pattern: `Read(${slashes(root)}/**/.env)`,
      reason: "agents-setup: secret file",
    });
    expect(plan.readProtection).toBe("partial");
    expect(plan.readProtectionFile).toBe(LOCAL);
  });

  it("writes no secret rules when the repo path holds glob characters", () => {
    const root = makeRepo({}, "[work]");
    const plan = planWith(kimi, { "README.md": "x\n" }, root);
    expect(plan.operations.filter((o) => o.path === LOCAL)).toEqual([]);
    expect(plan.readProtection).toBe("none");
    expect(plan.warnings).toContainEqual(expect.stringContaining("glob characters"));
  });

  it("lists files one by one where an exception touches a glob", () => {
    const root = makeRepo({});
    const plan = planWith(
      kimi,
      { ".gitignore": ".env.prod\n", ".env.example": "A=\n", ".env.prod": "A=2\n" },
      root,
    );
    const patterns = plan.operations.flatMap((o) =>
      o.kind === "merge-json-item" && o.path === LOCAL
        ? [(o.value as { pattern: string }).pattern]
        : [],
    );
    expect(patterns).toContain(`Read(${slashes(root)}/.env.prod)`);
    expect(patterns).not.toContain(`Read(${slashes(root)}/**/.env.*)`);
  });

  it("warns that project config needs a trusted workspace", () => {
    const { warnings } = planWith(kimi, { "README.md": "x\n" });
    expect(warnings).toContain(
      "Kimi Code reads .kimi-code/mcp.json and local.toml only in a trusted project: accept the trust prompt once",
    );
  });
});
