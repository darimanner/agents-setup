export type AgentId =
  | "claude-code"
  | "codex"
  | "opencode"
  | "hermes"
  | "grok-build"
  | "copilot"
  | "antigravity"
  | "grok"
  | "kimi";

export const AGENT_IDS: readonly AgentId[] = [
  "claude-code",
  "codex",
  "opencode",
  "hermes",
  "grok-build",
  "copilot",
  "antigravity",
  "grok",
  "kimi",
];

/** Old ids that still work on the command line and in `plugins.yaml`. */
export const RENAMED_AGENTS: Readonly<Record<string, AgentId>> = { cursor: "grok-build" };

export const renamedTo = (id: string): AgentId | undefined =>
  Object.hasOwn(RENAMED_AGENTS, id) ? RENAMED_AGENTS[id] : undefined;

export interface Diagnostic {
  level: "error" | "warning";
  /** Repo-relative path of the file the diagnostic is about. */
  file: string;
  message: string;
}

/** Names that end up in generated paths: rule file stems, skill dirs, server and hook keys. */
export const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface LayerMeta {
  /** "." for the root, otherwise the repo-relative directory. */
  path: string;
  description?: string;
}

export interface Rule {
  layer: string;
  name: string;
  file: string;
  description?: string;
  paths?: string[];
  body: string;
}

/** A subagent from `.agents/agents/<name>.md`; the body is its prompt. */
export interface Subagent {
  layer: string;
  name: string;
  file: string;
  description: string;
  body: string;
}

export interface McpServer {
  layer: string;
  name: string;
  transport: "http" | "stdio";
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export const HOOK_EVENTS = ["session-start", "before-tool", "after-edit", "stop"] as const;

export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface Hook {
  layer: string;
  name: string;
  event: HookEvent;
  match?: string;
  command: string;
}

export interface PluginRef {
  layer: string;
  /** Agent id; may be one agents-setup has no adapter for yet. */
  agent: string;
  name: string;
  marketplace?: string;
  source?: string;
  version?: string;
}

export interface Skill {
  layer: string;
  name: string;
  dir: string;
  description: string;
  /** sha256 over the skill folder's files, set by the loader. */
  digest?: string;
}

/** A layer's read rules; globs are relative to the layer's folder. */
export interface LayerPermissions {
  /** `false` turns the built-in rules off; root layer only. */
  defaults?: boolean;
  deny: string[];
  allow: string[];
}

export interface LayerContent {
  meta: LayerMeta;
  /** Repo-relative path of the layer's AGENTS.md, when it has one. */
  agentsMd?: string;
  rules: Rule[];
  skills: Skill[];
  agents: Subagent[];
  mcp: McpServer[];
  hooks: Hook[];
  plugins: PluginRef[];
  /** `permissions.yaml` and the untracked `permissions.local.yaml`, merged. */
  permissions: LayerPermissions;
}
