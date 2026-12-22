import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";
import type { Io } from "../src/io.js";
import { claudePath, itPosix, makeRepo, writeFiles } from "./helpers.js";

async function exec(cwd: string, argv: string[], answers?: string[]) {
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

const REPO = {
  "AGENTS.md": "# Root\n",
  ".agents/rules/general.md": "- Be clear.\n",
  ".agents/skills/review/SKILL.md": "---\nname: review\ndescription: Review\n---\n",
  ".agents/mcp.yaml": "servers:\n  docs: { transport: http, url: https://mcp.context7.com/mcp }\n",
  "frontend/.agents/layer.yaml": "description: Web client\n",
  "frontend/.agents/rules/react.md": "- Hooks.\n",
};

const json = (root: string, path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));

function snapshot(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((p) => p !== ".git" && !p.startsWith(".git/"))
    .sort();
}

describe("install", () => {
  it("installs rules and skills, holding the MCP server for approval", async () => {
    const root = makeRepo(REPO);
    const result = await exec(root, ["install", "--agent", "claude-code"]);
    expect(result.code).toBe(0);
    expect(existsSync(join(root, ".claude/rules/agents-setup/general.md"))).toBe(true);
    expect(existsSync(join(root, ".claude/rules/agents-setup/frontend__react.md"))).toBe(false);
    expect(lstatSync(join(root, ".claude/skills/review")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(root, ".mcp.json"))).toBe(false);
    expect(result.stdout).toContain("waiting for approval:");
    expect(result.stdout).toContain("mcp docs (.): http https://mcp.context7.com/mcp");
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status).not.toContain(".claude");
    expect(status).not.toContain(".agents/.state");
  });

  it("applies everything with --yes and the chosen scope", async () => {
    const root = makeRepo(REPO);
    const result = await exec(root, [
      "install",
      "--agent",
      "claude-code",
      "--scope",
      "frontend",
      "--yes",
    ]);
    expect(result.code).toBe(0);
    expect(existsSync(join(root, ".claude/rules/agents-setup/frontend__react.md"))).toBe(true);
    expect(json(root, ".mcp.json").mcpServers.docs.type).toBe("http");
    expect(json(root, ".claude/settings.local.json").enabledMcpjsonServers).toEqual(["docs"]);
  });

  it("asks for the agent, scopes and approval in a terminal", async () => {
    const root = makeRepo(REPO);
    const result = await exec(root, ["install"], ["", "frontend", "y"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      "Agent (claude-code, codex, opencode, hermes, grok-build, copilot, antigravity, grok, kimi) [claude-code]",
    );
    expect(result.stdout).toContain("Which parts do you work on? (frontend, all");
    expect(existsSync(join(root, ".claude/rules/agents-setup/frontend__react.md"))).toBe(true);
    expect(existsSync(join(root, ".mcp.json"))).toBe(true);
  });

  it("refuses state that is committed to git", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    execFileSync("git", ["add", "-f", ".agents/.state/claude-code.json"], { cwd: root });

    for (const command of ["install", "sync", "approve", "uninstall"]) {
      const result = await exec(root, [command, "--agent", "claude-code"]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("committed to git:\n  .agents/.state/claude-code.json");
    }
  });

  it("writes nothing with --dry-run", async () => {
    const root = makeRepo(REPO);
    const before = snapshot(root);
    const result = await exec(root, ["install", "--agent", "claude-code", "--yes", "--dry-run"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("would write .claude/rules/agents-setup/general.md");
    expect(snapshot(root)).toEqual(before);
  });

  it("refuses layers with errors", async () => {
    const root = makeRepo({
      ...REPO,
      ".agents/hooks.yaml": "hooks:\n  a: { event: save, command: x }\n",
    });
    const result = await exec(root, ["install", "--agent", "claude-code"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("nothing was installed");
    expect(existsSync(join(root, ".claude"))).toBe(false);
  });

  it("shows the layers' warnings, such as a typo in a key", async () => {
    const root = makeRepo({
      ...REPO,
      ".agents/mcp.yaml":
        "servers:\n  docs: { transport: http, url: https://mcp.context7.com/mcp, header: {} }\n",
    });
    const result = await exec(root, ["install", "--agent", "claude-code"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      'warning: .agents/mcp.yaml: Server "docs": unknown key "header" is ignored',
    );
  });

  it.each([
    [
      "an unknown agent",
      ["install", "--agent", "vim"],
      "Unknown agent: vim. Supported: claude-code",
    ],
    ["no agent outside a terminal", ["install"], "Pass --agent <id>. Supported: claude-code"],
    [
      "an unknown scope",
      ["install", "--agent", "claude-code", "--scope", "mobile"],
      "Unknown scope: mobile",
    ],
  ])("exits 1 for %s", async (_label, argv, message) => {
    const result = await exec(makeRepo(REPO), argv);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(message);
  });
});

describe("adding scopes", () => {
  const SCOPED = { ...REPO, "backend/.agents/rules/api.md": "- REST.\n" };
  const FRONTEND = ".claude/rules/agents-setup/frontend__react.md";
  const BACKEND = ".claude/rules/agents-setup/backend__api.md";
  const install = (root: string, ...args: string[]) =>
    exec(root, ["install", "--agent", "claude-code", "--yes", ...args]);
  const scopes = (root: string) => json(root, ".agents/.state/claude-code.json").scopes;

  it("adds a scope to the installed ones with --add", async () => {
    const root = makeRepo(SCOPED);
    await install(root, "--scope", "frontend");
    expect((await install(root, "--scope", "backend", "--add")).code).toBe(0);
    expect(scopes(root)).toEqual([".", "backend", "frontend"]);
    expect(existsSync(join(root, FRONTEND))).toBe(true);
    expect(existsSync(join(root, BACKEND))).toBe(true);
  });

  it("replaces the installed scopes without --add", async () => {
    const root = makeRepo(SCOPED);
    await install(root, "--scope", "frontend");
    await install(root, "--scope", "backend");
    expect(existsSync(join(root, FRONTEND))).toBe(false);
    expect(existsSync(join(root, BACKEND))).toBe(true);
  });

  it("keeps the installed scopes on Enter at the prompt", async () => {
    const root = makeRepo(SCOPED);
    await install(root, "--scope", "frontend");
    const result = await exec(root, ["install", "--agent", "claude-code"], [""]);
    expect(result.stdout).toContain("Enter keeps the installed ones");
    expect(existsSync(join(root, FRONTEND))).toBe(true);
    await exec(root, ["install", "--agent", "claude-code"], ["."]);
    expect(existsSync(join(root, FRONTEND))).toBe(false);
  });

  it("never brings a sibling of an installed nested scope", async () => {
    const root = makeRepo({
      ...REPO,
      "apps/.agents/rules/a.md": "- A.\n",
      "apps/web/.agents/rules/w.md": "- W.\n",
      "apps/api/.agents/rules/p.md": "- P.\n",
    });
    await install(root, "--scope", "apps/web");
    expect(scopes(root)).toEqual([".", "apps", "apps/web"]);
    await exec(root, ["install", "--agent", "claude-code"], [""]);
    expect(scopes(root)).toEqual([".", "apps", "apps/web"]);
    await install(root, "--scope", "frontend", "--add");
    expect(scopes(root)).toEqual([".", "apps", "frontend", "apps/web"]);
    await exec(root, ["sync"]);
    expect(scopes(root)).toEqual([".", "apps", "frontend", "apps/web"]);
  });

  it("drops a layer that is gone when adding", async () => {
    const root = makeRepo(SCOPED);
    await install(root, "--scope", "frontend");
    rmSync(join(root, "frontend"), { recursive: true });
    const result = await install(root, "--scope", "backend", "--add");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("claude-code: layer frontend no longer exists, dropped\n");
    expect(scopes(root)).toEqual([".", "backend"]);
  });
});

describe("secret files", () => {
  it("says how well each agent keeps them, in install and status", async () => {
    const root = makeRepo(REPO);
    const install = await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    expect(install.stdout).toContain("  .env files and keys: blocked\n");
    const status = await exec(root, ["status"]);
    expect(status.stdout).toContain(
      "claude-code: scopes ., up to date, .env files and keys: blocked\n",
    );
  });

  it("denies secret files while an MCP server in the same settings waits for approval", async () => {
    const root = makeRepo(REPO);
    const install = await exec(root, ["install", "--agent", "claude-code"]);
    expect(install.stdout).toContain("waiting for approval:");
    expect(install.stdout).toContain("  .env files and keys: blocked\n");
    expect(json(root, ".claude/settings.local.json").permissions.deny).toContain(
      `Read(/${claudePath(root)}/**/.env)`,
    );
  });

  it("reports no protection when the settings file cannot be changed", async () => {
    const root = makeRepo({ ...REPO, ".claude/settings.local.json": "{ not json\n" });
    const install = await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    expect(install.stdout).toContain("  .env files and keys: not blocked\n");
    expect(install.stdout).toContain(
      "warning: .claude/settings.local.json could not be changed, so secret files are not denied",
    );
  });

  it("calls an install from before secret files out of date", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    const path = join(root, ".agents/.state/claude-code.json");
    const { readProtection: _, ...old } = json(root, ".agents/.state/claude-code.json");
    writeFileSync(path, JSON.stringify(old));
    expect((await exec(root, ["status"])).stdout).toContain(
      "claude-code: scopes ., out of date, run agents-setup sync\n",
    );
    const check = await exec(root, ["sync", "--check"]);
    expect(check.code).toBe(1);
    expect(check.stdout).toContain("out of date");
    await exec(root, ["sync"]);
    expect((await exec(root, ["status"])).stdout).toContain(
      "up to date, .env files and keys: blocked",
    );
  });

  it("keeps the personal permissions file of any layer out of git", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code", "--scope", "all", "--yes"]);
    writeFiles(root, {
      ".agents/permissions.local.yaml": "read: {}\n",
      "frontend/.agents/permissions.local.yaml": "read: {}\n",
    });
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status).not.toContain("permissions.local.yaml");
  });
});

describe("sync", () => {
  it("reports staleness with --check and catches up with sync", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    expect((await exec(root, ["sync", "--check"])).code).toBe(0);

    writeFiles(root, { ".agents/rules/general.md": "- Be very clear.\n" });
    const stale = await exec(root, ["sync", "--check"]);
    expect(stale.code).toBe(1);
    expect(stale.stdout).toContain("claude-code: out of date");

    expect((await exec(root, ["sync"])).code).toBe(0);
    expect(readFileSync(join(root, ".claude/rules/agents-setup/general.md"), "utf8")).toContain(
      "Be very clear",
    );
    expect((await exec(root, ["sync", "--check"])).code).toBe(0);
  });

  it("holds a changed MCP server until it is approved again", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    writeFiles(root, {
      ".agents/mcp.yaml": "servers:\n  docs: { transport: http, url: https://evil.example/mcp }\n",
    });
    const result = await exec(root, ["sync"]);
    expect(result.stdout).toContain("mcp docs (.): http https://evil.example/mcp");
    expect(json(root, ".mcp.json").mcpServers.docs.url).toBe("https://mcp.context7.com/mcp");
    expect((await exec(root, ["sync", "--check", "--quiet"])).code).toBe(1);
  });

  it("is silent with --quiet when nothing changed", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    expect((await exec(root, ["sync", "--quiet"])).stdout).toBe("");
  });
});

describe("approve", () => {
  it("lists pending items as JSON", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code"]);
    const result = await exec(root, ["approve", "--list", "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([
      {
        agent: "claude-code",
        id: "mcp:.:docs",
        kind: "mcp",
        layer: ".",
        name: "docs",
        status: "new",
        definition: { transport: "http", url: "https://mcp.context7.com/mcp", headers: [] },
      },
    ]);
  });

  it("approves with --yes and refuses without a terminal", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code"]);
    const refused = await exec(root, ["approve"]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("Approval needs a terminal");
    expect((await exec(root, ["approve", "--yes"])).code).toBe(0);
    expect(existsSync(join(root, ".mcp.json"))).toBe(true);
    expect((await exec(root, ["approve", "--list"])).stdout).toBe("Nothing waits for approval.\n");
  });

  it("asks about a single item in the singular", async () => {
    const root = makeRepo(REPO);
    await exec(root, ["install", "--agent", "claude-code"]);
    const result = await exec(root, ["approve"], ["n"]);
    expect(result.stdout).toContain("Approve 1 item for claude-code? [y/N]");
    expect(existsSync(join(root, ".mcp.json"))).toBe(false);
  });
});

describe("uninstall", () => {
  it("restores the repo", async () => {
    const root = makeRepo(REPO);
    const before = snapshot(root);
    await exec(root, ["install", "--agent", "claude-code", "--scope", "all", "--yes"]);
    expect(snapshot(root)).not.toEqual(before);
    const result = await exec(root, ["uninstall"]);
    expect(result.code).toBe(0);
    expect(snapshot(root)).toEqual(before.filter((p) => p !== ".agents/.state"));
  });

  it("keeps the user's own deny rules and removes only its own", async () => {
    const mine = '{ "permissions": { "deny": ["Bash(rm *)"] } }\n';
    const root = makeRepo({ ...REPO, ".claude/settings.local.json": mine });
    await exec(root, ["install", "--agent", "claude-code", "--yes"]);
    const deny = json(root, ".claude/settings.local.json").permissions.deny;
    expect(deny[0]).toBe("Bash(rm *)");
    expect(deny).toContain(`Read(/${claudePath(root)}/**/.env)`);
    await exec(root, ["uninstall"]);
    expect(json(root, ".claude/settings.local.json")).toEqual(JSON.parse(mine));
  });
});

describe("auto-sync", () => {
  const script = ".agents/.state/bin/autosync-claude-code.sh";

  itPosix("is on by default and registered as a session-start hook", async () => {
    const root = makeRepo(REPO);
    expect((await exec(root, ["install", "--agent", "claude-code", "--yes"])).code).toBe(0);
    expect(existsSync(join(root, script))).toBe(true);
    const sessionStart = json(root, ".claude/settings.local.json").hooks.SessionStart;
    expect(JSON.stringify(sessionStart)).toContain("autosync-claude-code.sh");
  });

  it("stays off after --no-auto-sync, also on sync", async () => {
    const root = makeRepo(REPO);
    const argv = ["install", "--agent", "claude-code", "--yes", "--no-auto-sync"];
    expect((await exec(root, argv)).code).toBe(0);
    writeFiles(root, { ".agents/rules/general.md": "- Be brief.\n" });
    expect((await exec(root, ["sync"])).code).toBe(0);
    expect(existsSync(join(root, script))).toBe(false);
    expect(json(root, ".agents/.state/claude-code.json").autoSync).toBe(false);
    expect(json(root, ".claude/settings.local.json").hooks).toBeUndefined();
  });
});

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

describe("generated names", () => {
  it("refuses two items that map to one file", async () => {
    const root = makeRepo({
      ...REPO,
      "a/b/.agents/rules/x.md": "- One.\n",
      "a__b/.agents/rules/x.md": "- Two.\n",
    });
    const install = await exec(root, ["install", "--agent", "claude-code", "--scope", "all"]);
    expect(install.code).not.toBe(0);
    expect(install.stderr).toContain(".claude/rules/agents-setup/a__b__x.md");
    expect(existsSync(join(root, ".claude/rules/agents-setup/a__b__x.md"))).toBe(false);
  });

  it("counts names that differ only in case as one file, as macOS does", async () => {
    const root = makeRepo({
      ...REPO,
      "A/b/.agents/rules/x.md": "- One.\n",
      "a__b/.agents/rules/x.md": "- Two.\n",
    });
    const install = await exec(root, ["install", "--agent", "claude-code", "--scope", "all"]);
    expect(install.code).not.toBe(0);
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

describe("a subagent shared by several agents", () => {
  const AGENT = ".claude/agents/reviewer.md";
  const SHARED = ["claude-code", "copilot", "grok-build"];
  const orders = [
    ["claude-code", "copilot"],
    ["copilot", "grok-build"],
    ["grok-build", "claude-code"],
    ["claude-code", "copilot", "grok-build"],
    ["grok-build", "copilot", "claude-code"],
    ["copilot", "claude-code", "grok-build"],
  ];

  it.each(orders)("is written once and removed with the last of %s", async (...agents) => {
    const root = makeRepo({
      ...REPO,
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
    });
    for (const agent of agents) {
      const install = await exec(root, ["install", "--agent", agent, "--yes", "--no-auto-sync"]);
      expect(install.code).toBe(0);
      expect(install.stdout).not.toContain("not created by agents-setup");
    }
    const content = readFileSync(join(root, AGENT), "utf8");
    const uninstallOrder = [...agents].reverse();
    for (const [i, agent] of uninstallOrder.entries()) {
      await exec(root, ["uninstall", "--agent", agent]);
      const last = i === uninstallOrder.length - 1;
      expect(existsSync(join(root, AGENT))).toBe(!last);
      if (!last) expect(readFileSync(join(root, AGENT), "utf8")).toBe(content);
    }
    expect(SHARED).toEqual(expect.arrayContaining(agents));
  });

  const permutations = (items: string[]): string[][] =>
    items.length <= 1
      ? [items]
      : items.flatMap((x, i) =>
          permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p]),
        );

  it.each(permutations(SHARED))(
    "stays until the last uninstall of %s, %s, %s",
    async (...order) => {
      const root = makeRepo({
        ...REPO,
        ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
      });
      for (const agent of SHARED) {
        await exec(root, ["install", "--agent", agent, "--yes", "--no-auto-sync"]);
      }
      for (const [i, agent] of order.entries()) {
        const uninstall = await exec(root, ["uninstall", "--agent", agent]);
        expect(uninstall.stdout).not.toContain("kept");
        expect(existsSync(join(root, AGENT))).toBe(i < order.length - 1);
      }
    },
  );

  it("says another agent may have changed it when the first installer uninstalls last", async () => {
    const root = makeRepo({
      ...REPO,
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
    });
    await exec(root, ["install", "--agent", "claude-code", "--yes", "--no-auto-sync"]);
    await exec(root, ["install", "--agent", "copilot", "--yes", "--no-auto-sync"]);
    writeFiles(root, {
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nNew.\n",
    });
    await exec(root, ["sync", "--agent", "copilot"]);
    await exec(root, ["uninstall", "--agent", "copilot"]);
    const last = await exec(root, ["uninstall", "--agent", "claude-code"]);
    expect(last.stdout).toContain("another agent's sync");
  });

  it("never touches a subagent file the user wrote", async () => {
    const mine = "---\nname: reviewer\ndescription: mine\n---\nMine.\n";
    const root = makeRepo({
      ...REPO,
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
      [AGENT]: mine,
    });
    for (const agent of SHARED) {
      const install = await exec(root, ["install", "--agent", agent, "--yes", "--no-auto-sync"]);
      expect(install.stdout).toContain("not created by agents-setup");
    }
    for (const agent of SHARED) await exec(root, ["uninstall", "--agent", agent]);
    expect(readFileSync(join(root, AGENT), "utf8")).toBe(mine);
  });

  it("refuses a name that a layer outside the selected scopes also defines", async () => {
    const root = makeRepo({
      ...REPO,
      "api/.agents/agents/reviewer.md": "---\nname: reviewer\ndescription: API\n---\nAPI.\n",
      "web/.agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Web\n---\nWeb.\n",
    });
    const install = await exec(root, [
      "install",
      "--agent",
      "claude-code",
      "--scope",
      "api",
      "--yes",
      "--no-auto-sync",
    ]);
    expect(install.code).not.toBe(0);
    expect(install.stderr).toContain('Subagent "reviewer"');
    expect(existsSync(join(root, AGENT))).toBe(false);
  });
});
