import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli as exec, itPosix, makeRepo, writeFiles } from "./helpers.js";
import { json, REPO } from "./install-fixtures.js";

describe("install for opencode", () => {
  it("writes one overlay config, keeps it out of git and removes it on uninstall", async () => {
    const root = makeRepo({ ...REPO, "opencode.json": '{ "model": "mine" }\n' });
    execFileSync("git", ["add", "-A"], { cwd: root });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], {
      cwd: root,
    });
    const install = await exec(root, ["install", "--agent", "opencode", "--scope", "all", "--yes"]);
    expect(install.code).toBe(0);
    const { permission, ...rest } = json(root, ".opencode/opencode.jsonc");
    expect(rest).toEqual({
      instructions: [".agents/rules/general.md", "frontend/.agents/rules/react.md"],
      mcp: { docs: { type: "remote", url: "https://mcp.context7.com/mcp", enabled: true } },
    });
    expect(permission.read).toMatchObject({ ".env": "deny", "*/.env": "deny" });
    expect(readFileSync(join(root, "opencode.json"), "utf8")).toBe('{ "model": "mine" }\n');
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    expect(status).toBe("");

    expect((await exec(root, ["uninstall", "--agent", "opencode"])).code).toBe(0);
    expect(existsSync(join(root, ".opencode"))).toBe(false);
  });

  it("writes the plugin at once and a hook's spec only after approval", async () => {
    const root = makeRepo({
      ...REPO,
      ".agents/hooks.yaml": "hooks:\n  done:\n    event: stop\n    command: echo done\n",
    });
    const spec = ".agents/.state/opencode-hooks/.--done.json";
    const argv = ["install", "--agent", "opencode", "--no-auto-sync"];
    expect((await exec(root, argv)).code).toBe(0);
    expect(existsSync(join(root, ".opencode/plugins/agents-setup.js"))).toBe(true);
    expect(existsSync(join(root, spec))).toBe(false);

    expect((await exec(root, ["approve", "--yes"])).code).toBe(0);
    expect(json(root, spec)).toEqual({ event: "stop", layer: ".", command: "echo done" });
    expect(existsSync(join(root, ".agents/.state/bin/hook-opencode.mjs"))).toBe(true);

    expect((await exec(root, ["uninstall", "--agent", "opencode"])).code).toBe(0);
    expect(existsSync(join(root, ".opencode/plugins"))).toBe(false);
    expect(existsSync(join(root, spec))).toBe(false);
    expect(existsSync(join(root, ".agents/.state/bin/hook-opencode.mjs"))).toBe(false);
  });
});

describe("install for hermes", () => {
  const MINE = "# mine\nmodel: hermes-4\n";
  const REPO_GLOBAL = {
    ...REPO,
    ".agents/hooks.yaml": "hooks:\n  done:\n    event: stop\n    command: echo done\n",
  };

  function hermesHome() {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-hermes-")));
    writeFileSync(join(home, "config.yaml"), MINE);
    vi.stubEnv("HERMES_HOME", home);
    return join(home, "config.yaml");
  }
  afterEach(() => vi.unstubAllEnvs());

  it("asks before writing to the global config, and uninstall restores it", async () => {
    const config = hermesHome();
    const root = makeRepo(REPO_GLOBAL);
    const install = await exec(root, ["install", "--agent", "hermes"], ["", "y", "y"]);
    expect(install.code).toBe(0);
    expect(install.stdout).toContain("exist only in its global config");
    expect(install.stdout).toContain("Write them there for this project? [y/N]");
    const text = readFileSync(config, "utf8");
    expect(text).toContain("# mine\nmodel: hermes-4\n");
    expect(text).toContain(`# managed by agents-setup for ${root}`);
    expect(text).toContain("on_session_end:");
    expect(text).toContain("pre_tool_call:");
    expect(text).toMatch(/approvals:\n\s+deny:\n/);
    expect(install.stdout).toContain("  .env files and keys: partly blocked\n");
    expect(json(root, ".agents/.state/hermes.json").allowGlobal).toBe(true);

    expect((await exec(root, ["uninstall", "--agent", "hermes"])).code).toBe(0);
    expect(readFileSync(config, "utf8")).toBe(MINE);
  });

  it("reports no protection while the Hermes rules wait for approval", async () => {
    hermesHome();
    const root = makeRepo(REPO);
    const install = await exec(root, ["install", "--agent", "hermes", "--allow-global"]);
    expect(install.stdout).toContain("  .env files and keys: not blocked\n");
    expect(install.stdout).toContain(
      "warning: the secret-file rules wait for approval, so secret files are not denied yet",
    );
    expect(json(root, ".agents/.state/hermes.json").readProtection).toBe("none");
  });

  it("writes nothing global without consent", async () => {
    const config = hermesHome();
    const root = makeRepo(REPO_GLOBAL);
    const result = await exec(root, ["install", "--agent", "hermes", "--yes"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("install with --allow-global");
    expect(readFileSync(config, "utf8")).toBe(MINE);
  });
});

describe("install for codex", () => {
  it("writes the project config, and keeps its runner when another agent leaves", async () => {
    const root = makeRepo({
      ...REPO,
      ".agents/hooks.yaml": "hooks:\n  done:\n    event: stop\n    command: echo done\n",
    });
    for (const agent of ["claude-code", "codex"]) {
      const result = await exec(root, ["install", "--agent", agent, "--yes"]);
      expect(result.code).toBe(0);
    }
    const config = readFileSync(join(root, ".codex/config.toml"), "utf8");
    expect(config).toContain('developer_instructions = "Project rules');
    expect(config).toContain('[mcp_servers.docs]\nurl = "https://mcp.context7.com/mcp"');
    expect(config).toContain("[[hooks.Stop]]");

    expect((await exec(root, ["uninstall", "--agent", "claude-code"])).code).toBe(0);
    expect(existsSync(join(root, ".agents/.state/bin/hook-codex.mjs"))).toBe(true);
    expect(existsSync(join(root, ".agents/.state/bin/hook-claude-code.mjs"))).toBe(false);
  });

  it("writes its permission profile and removes it on uninstall", async () => {
    const root = makeRepo(REPO);
    expect((await exec(root, ["install", "--agent", "codex", "--yes"])).code).toBe(0);
    const config = readFileSync(join(root, ".codex/config.toml"), "utf8");
    expect(config).toContain('default_permissions = "agents-setup"');
    expect(config).toContain('"**/.env" = "deny"');
    expect((await exec(root, ["uninstall", "--agent", "codex"])).code).toBe(0);
    expect(existsSync(join(root, ".codex/config.toml"))).toBe(false);
  });

  it("reports no protection when the user's own config is left alone", async () => {
    const mine = '# mine\nmodel = "o3"\n';
    const root = makeRepo({ ...REPO, ".codex/config.toml": mine });
    const install = await exec(root, ["install", "--agent", "codex", "--yes"]);
    expect(install.stdout).toContain("  .env files and keys: not blocked\n");
    expect(install.stdout).toContain(
      "warning: .codex/config.toml was skipped, so secret files are not denied",
    );
    expect(readFileSync(join(root, ".codex/config.toml"), "utf8")).toBe(mine);
    const status = await exec(root, ["status"]);
    expect(status.stdout).toContain(
      "codex: scopes ., up to date, .env files and keys: not blocked\n",
    );
  });
});

describe("grok-build", () => {
  it("runs an agent named twice once", async () => {
    const root = makeRepo(REPO);
    const args = ["--agent", "grok-build", "--agent", "grok-build", "--yes"];
    const install = await exec(root, ["install", ...args]);
    expect(install.code).toBe(0);
    expect(install.stdout.split("grok-build: scopes").length).toBe(2);
  });

  it("rejects the renamed cursor id before it writes anything", async () => {
    const root = makeRepo(REPO);
    const args = ["--agent", "claude-code", "--agent", "cursor", "--yes"];
    const install = await exec(root, ["install", ...args]);
    expect(install.code).toBe(1);
    expect(install.stderr).toContain("cursor was renamed to grok-build");
    expect(existsSync(join(root, ".agents/.state/claude-code.json"))).toBe(false);
  });

  it("writes .cursor files, keeps them out of git and removes them on uninstall", async () => {
    const root = makeRepo(REPO);
    const install = await exec(root, ["install", "--agent", "grok-build", "--yes"]);
    expect(install.code).toBe(0);
    expect(install.stdout).toContain("  .env files and keys: partly blocked\n");
    const hooks = json(root, ".cursor/hooks.json");
    expect(hooks.version).toBe(1);
    expect(hooks.hooks.beforeReadFile).toHaveLength(1);
    expect(json(root, ".cursor/mcp.json").mcpServers.docs.url).toBe("https://mcp.context7.com/mcp");
    expect(existsSync(join(root, ".cursor/rules/agents-setup/general.mdc"))).toBe(true);
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status).not.toContain(".cursor");
    // The version key stays planned while agents-setup owns it, so sync keeps the file whole.
    await exec(root, ["sync"]);
    expect(json(root, ".cursor/hooks.json").version).toBe(1);

    await exec(root, ["uninstall", "--agent", "grok-build"]);
    expect(existsSync(join(root, ".cursor"))).toBe(false);
  });

  it("moves a 1.1 install made under cursor to grok-build on the next sync", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "grok-build", "--yes", "--no-auto-sync"]);
    // What 1.1 left: the state and the runner under the cursor id.
    const dir = join(root, ".agents/.state");
    const state = json(root, ".agents/.state/grok-build.json");
    const runner = state.files[".agents/.state/bin/hook-grok-build.mjs"];
    delete state.files[".agents/.state/bin/hook-grok-build.mjs"];
    state.files[".agents/.state/bin/hook-cursor.mjs"] = runner;
    writeFiles(root, {
      ".agents/.state/cursor.json": JSON.stringify({ ...state, agent: "cursor" }),
    });
    rmSync(join(dir, "grok-build.json"));
    renameSync(join(dir, "bin/hook-grok-build.mjs"), join(dir, "bin/hook-cursor.mjs"));

    // The call a 1.1 auto-sync script still makes.
    const sync = await exec(root, ["sync", "--agent", "cursor", "--quiet"]);
    expect(sync.code).toBe(0);
    expect(existsSync(join(dir, "cursor.json"))).toBe(false);
    const typed = await exec(root, ["sync", "--agent", "cursor"]);
    expect(typed.stderr).toContain("cursor was renamed to grok-build");
    // Both state files: the warning goes to stderr, so --json output still parses.
    writeFiles(root, { ".agents/.state/cursor.json": "{}" });
    const both = await exec(root, ["approve", "--list", "--json"]);
    expect(() => JSON.parse(both.stdout)).not.toThrow();
    expect(both.stderr).toContain("both exist");
    rmSync(join(dir, "cursor.json"));
    expect(existsSync(join(dir, "bin/hook-cursor.mjs"))).toBe(false);
    expect(existsSync(join(dir, "bin/hook-grok-build.mjs"))).toBe(true);
    expect(JSON.stringify(json(root, ".cursor/hooks.json"))).toContain("hook-grok-build.mjs");
    expect((await exec(root, ["approve", "--list"])).stdout).toBe("Nothing waits for approval.\n");
  });

  it("merges into the user's hooks.json and leaves their keys", async () => {
    const root = makeRepo(REPO);
    const mine = '{ "version": 1, "hooks": { "stop": [{ "command": "./mine.sh" }] } }\n';
    writeFiles(root, { ".cursor/hooks.json": mine });
    const install = await exec(root, ["install", "--agent", "grok-build", "--yes"]);
    expect(install.stdout).toContain("  .env files and keys: partly blocked\n");
    expect(install.stdout).toContain(" 0 skipped");
    expect(json(root, ".cursor/hooks.json").hooks.beforeReadFile).toHaveLength(1);
    await exec(root, ["uninstall", "--agent", "grok-build"]);
    expect(json(root, ".cursor/hooks.json")).toEqual(JSON.parse(mine));
  });

  it("leaves a committed hooks.json alone and says secret files are not denied", async () => {
    const root = makeRepo({ ...REPO, ".cursor/hooks.json": '{ "version": 1, "hooks": {} }\n' });
    execFileSync("git", ["add", ".cursor/hooks.json"], { cwd: root });
    const install = await exec(root, ["install", "--agent", "grok-build", "--yes"]);
    expect(install.stdout).toContain("  .env files and keys: not blocked\n");
    expect(install.stdout).toContain(
      "warning: .cursor/hooks.json was skipped, so secret files are not denied",
    );
  });
});

describe("copilot", () => {
  const SETTINGS = ".github/copilot/settings.local.json";
  const HOOKS = ".github/hooks/agents-setup.json";

  itPosix("writes .github files, keeps them out of git and removes them on uninstall", async () => {
    const root = makeRepo({
      ...REPO,
      "frontend/.agents/skills/ui/SKILL.md": "---\nname: ui\ndescription: x\n---\n",
    });
    const install = await exec(root, ["install", "--agent", "copilot", "--scope", "all", "--yes"]);
    expect(install.code).toBe(0);
    expect(install.stdout).toContain("  .env files and keys: partly blocked\n");
    expect(json(root, HOOKS).version).toBe(1);
    expect(json(root, HOOKS).hooks.preToolUse).toHaveLength(1);
    expect(json(root, HOOKS).hooks.sessionStart).toHaveLength(1);
    expect(existsSync(join(root, ".github/skills/ui/SKILL.md"))).toBe(true);
    expect(json(root, ".github/mcp.json").mcpServers.docs.type).toBe("http");
    expect(lstatSync(join(root, ".github/skills/ui")).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(root, ".github/skills/ui"))).toBe(
      realpathSync(join(root, "frontend/.agents/skills/ui")),
    );
    expect(
      Object.values(json(root, HOOKS).hooks)
        .flat()
        .map((entry) => Object.keys(entry as object).sort()),
    ).toEqual([
      ["bash", "matcher", "timeoutSec", "type"],
      ["bash", "timeoutSec", "type"],
    ]);
    expect(
      existsSync(join(root, ".github/instructions/agents-setup/frontend__react.instructions.md")),
    ).toBe(true);
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status).not.toContain(".github");

    await exec(root, ["uninstall", "--agent", "copilot"]);
    expect(existsSync(join(root, ".github"))).toBe(false);
  });

  it("keeps its hooks out of the team's committed Copilot files", async () => {
    const team = '{ "version": 1, "hooks": { "PreToolUse": [] } }\n';
    const root = makeRepo({ ...REPO, [SETTINGS]: "{}\n", ".github/hooks/team.json": team });
    execFileSync("git", ["add", SETTINGS, ".github/hooks/team.json"], { cwd: root });
    const install = await exec(root, ["install", "--agent", "copilot", "--yes"]);
    expect(install.stdout).toContain("  .env files and keys: partly blocked\n");
    expect(json(root, HOOKS).hooks.preToolUse).toHaveLength(1);
    expect(readFileSync(join(root, ".github/hooks/team.json"), "utf8")).toBe(team);
  });

  it("moves hooks from the old PascalCase events on sync", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "copilot", "--yes"]);
    // Rewrite file and state into what agents-setup 1.3 left: PascalCase event keys.
    const old = (s: string) =>
      s.replaceAll("preToolUse", "PreToolUse").replaceAll("sessionStart", "SessionStart");
    for (const path of [HOOKS, ".agents/.state/copilot.json"]) {
      writeFileSync(join(root, path), old(readFileSync(join(root, path), "utf8")));
    }
    expect(Object.keys(json(root, HOOKS).hooks).sort()).toEqual(["PreToolUse", "SessionStart"]);
    const sync = await exec(root, ["sync", "--agent", "copilot"]);
    expect(sync.code).toBe(0);
    expect(Object.keys(json(root, HOOKS).hooks).sort()).toEqual(["preToolUse", "sessionStart"]);
  });
});
