import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { run } from "../src/cli.js";
import { parseSkill } from "../src/core/formats/skills.js";
import { sha256 } from "../src/core/stable.js";

const SOURCE = readFileSync(join(import.meta.dirname, "../skills/agents-setup/SKILL.md"), "utf8");

let home: string;

async function exec(...argv: string[]) {
  const out = { stdout: "", stderr: "" };
  const io = {
    stdout: (s: string) => {
      out.stdout += s;
    },
    stderr: (s: string) => {
      out.stderr += s;
    },
  };
  const code = await run(argv, io, home);
  return { code, ...out };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "agents-setup-home-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("HERMES_HOME", join(home, "hermes-profile"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("skill install", () => {
  it("copies the skill into each agent's user-level folder", async () => {
    const result = await exec("skill", "install", "--agent", "claude-code", "--agent", "hermes");
    expect(result.code).toBe(0);
    for (const dir of [".claude/skills", "hermes-profile/skills"]) {
      const file = join(home, dir, "agents-setup", "SKILL.md");
      expect(readFileSync(file, "utf8")).toBe(SOURCE);
    }
    expect(result.stdout).toContain(`claude-code: installed ${join(home, ".claude/skills")}`);
    expect(result.stdout).toContain("Set up this project for me.");
  });

  it("lists every agent that has an adapter in its --agent table", () => {
    for (const id of Object.keys(ADAPTERS)) expect(SOURCE).toContain(`| \`${id}\` `);
  });

  it("installs for Antigravity into its global config folder", async () => {
    const result = await exec("skill", "install", "--agent", "antigravity");
    expect(result.code).toBe(0);
    const file = join(home, ".gemini/config/skills/agents-setup/SKILL.md");
    expect(readFileSync(file, "utf8")).toBe(SOURCE);
  });

  it("shares one copy between Codex and OpenCode", async () => {
    const result = await exec("skill", "install", "--agent", "codex", "--agent", "opencode");
    const dir = join(home, ".agents/skills/agents-setup");
    expect(result.stdout).toContain(`codex: installed ${dir}`);
    expect(result.stdout).toContain(`opencode: up to date ${dir}`);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe(SOURCE);
  });

  it("replaces an older copy it wrote", async () => {
    const dir = join(home, ".claude/skills/agents-setup");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "old version\n");
    writeFileSync(join(dir, ".agents-setup-sha256"), `${sha256("old version\n")}\n`);
    const result = await exec("skill", "install", "--agent", "claude-code");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("claude-code: updated");
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe(SOURCE);
  });

  it("leaves a copy the user changed alone", async () => {
    await exec("skill", "install", "--agent", "claude-code");
    const file = join(home, ".claude/skills/agents-setup/SKILL.md");
    writeFileSync(file, `${SOURCE}\nMy own note.\n`);
    const result = await exec("skill", "install", "--agent", "claude-code");
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("left");
    expect(readFileSync(file, "utf8")).toContain("My own note.");
  });

  it("leaves a folder it did not write alone", async () => {
    const dir = join(home, ".agents/skills/agents-setup");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "notes.md"), "mine\n");
    const result = await exec("skill", "install", "--agent", "codex");
    expect(result.code).toBe(1);
    expect(existsSync(join(dir, "SKILL.md"))).toBe(false);
  });

  it("rejects an unknown agent before writing anything", async () => {
    const result = await exec("skill", "install", "--agent", "claude-code", "--agent", "aider");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unknown agent: aider");
    expect(existsSync(join(home, ".claude"))).toBe(false);
  });

  it("needs the install word and an agent", async () => {
    expect((await exec("skill")).stderr).toContain("Usage: agents-setup skill install");
    expect((await exec("skill", "install")).stderr).toContain("Pass --agent <id>");
  });
});

describe("the agents-setup skill", () => {
  it("is a valid Agent Skills skill", () => {
    const { skill, diagnostics } = parseSkill(".", "skills/agents-setup", SOURCE);
    expect(diagnostics).toEqual([]);
    expect(skill?.name).toBe("agents-setup");
    // The Agent Skills limit for descriptions.
    expect(skill?.description.length).toBeLessThanOrEqual(1024);
  });
});
