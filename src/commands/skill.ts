import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../core/stable.js";
import type { AgentId } from "../core/types.js";
import type { Io } from "../io.js";
import { chooseAgents } from "./install.js";
import { CommandError, resolveAdapter } from "./pipeline.js";

export const skillOptions = {
  agent: { type: "string", multiple: true },
} as const;

export interface SkillValues {
  agent?: string[];
}

// Resolves from both src/commands/ (tests) and dist/commands/ (built bin).
export const SKILL_SOURCE = fileURLToPath(
  new URL("../../skills/agents-setup/SKILL.md", import.meta.url),
);

/** Holds the hash of the SKILL.md agents-setup wrote, so a later version may replace it. */
const MARK = ".agents-setup-sha256";

/** The user-level skills folder each agent reads, per its docs. */
const SKILLS_DIR: Record<AgentId, () => string> = {
  "claude-code": () => join(homedir(), ".claude", "skills"),
  codex: () => join(homedir(), ".agents", "skills"),
  // OpenCode also reads ~/.agents/skills, so one copy serves Codex and OpenCode.
  opencode: () => join(homedir(), ".agents", "skills"),
  hermes: () => join(process.env.HERMES_HOME ?? join(homedir(), ".hermes"), "skills"),
  "grok-build": () => join(homedir(), ".agents", "skills"),
  copilot: () => join(homedir(), ".agents", "skills"),
  // Global discovery folder per agy's own docs (agy-customizations/SKILL.md).
  antigravity: () => join(homedir(), ".gemini", "config", "skills"),
  grok: () => join(homedir(), ".agents", "skills"),
  kimi: () => join(homedir(), ".agents", "skills"),
};

type Outcome = "installed" | "updated" | "up to date" | "conflict";

function installSkill(dir: string, content: string): Outcome {
  const file = join(dir, "SKILL.md");
  const current = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  let outcome: Outcome = "installed";
  if (current === content) {
    outcome = "up to date";
  } else if (current !== undefined) {
    const mark = join(dir, MARK);
    const recorded = existsSync(mark) ? readFileSync(mark, "utf8").trim() : undefined;
    if (recorded !== sha256(current)) return "conflict";
    outcome = "updated";
  } else if (existsSync(dir) && readdirSync(dir).length > 0) {
    return "conflict";
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, content);
  writeFileSync(join(dir, MARK), `${sha256(content)}\n`);
  return outcome;
}

export async function skillCommand(
  values: SkillValues,
  _cwd: string,
  io: Io,
  positionals: string[],
): Promise<number> {
  if (positionals.join(" ") !== "install") {
    throw new CommandError("Usage: agents-setup skill install --agent <id>");
  }
  const agents = await chooseAgents(io, values.agent);
  for (const agent of agents) resolveAdapter(agent);
  const content = readFileSync(SKILL_SOURCE, "utf8");
  let failed = false;

  for (const agent of agents as AgentId[]) {
    const dir = join(SKILLS_DIR[agent](), "agents-setup");
    const outcome = installSkill(dir, content);
    if (outcome === "conflict") {
      failed = true;
      io.stdout(
        `${agent}: left ${dir} alone: it was changed or not written by agents-setup. Delete it and run again to replace it.\n`,
      );
    } else {
      io.stdout(`${agent}: ${outcome} ${dir}\n`);
    }
  }
  if (!failed) io.stdout('Start a new session and ask your agent: "Set up this project for me."\n');
  return failed ? 1 : 0;
}
