import type { AgentId } from "../core/types.js";
import { antigravity } from "./antigravity.js";
import { claudeCode } from "./claude-code.js";
import { codex } from "./codex.js";
import { copilot } from "./copilot.js";
import { grok } from "./grok.js";
import { grokBuild } from "./grok-build.js";
import { hermes } from "./hermes.js";
import { kimi } from "./kimi.js";
import { opencode } from "./opencode.js";
import type { Adapter } from "./types.js";

export const ADAPTERS: Partial<Record<AgentId, Adapter>> = {
  "claude-code": claudeCode,
  codex,
  opencode,
  hermes,
  "grok-build": grokBuild,
  copilot,
  antigravity,
  grok,
  kimi,
};
