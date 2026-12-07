import type { AgentId } from "../core/types.js";
import { claudeCode } from "./claude-code.js";
import { codex } from "./codex.js";
import { copilot } from "./copilot.js";
import { cursor } from "./cursor.js";
import { hermes } from "./hermes.js";
import { opencode } from "./opencode.js";
import type { Adapter } from "./types.js";

export const ADAPTERS: Partial<Record<AgentId, Adapter>> = {
  "claude-code": claudeCode,
  codex,
  opencode,
  hermes,
  cursor,
  copilot,
};
