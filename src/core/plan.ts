import type { AgentId } from "./types.js";

/** What an adapter asks the apply step to do. Paths are repo-relative POSIX paths. */
export type Operation =
  | {
      kind: "write";
      path: string;
      content: string;
      readonly?: boolean;
      approval?: string;
      /** Other agents may write the same file (`.claude/agents/`). */
      shared?: boolean;
    }
  | { kind: "symlink"; path: string; target: string; approval?: string }
  /** Sets one owned key of a JSON object file. */
  | { kind: "merge-json"; path: string; key: string[]; value: unknown; approval?: string }
  /**
   * Owns one item of the array at `key`: appended after the user's items, replaced in place
   * when its value changes. `id` is stable across syncs (for example the hook's name).
   */
  | {
      kind: "merge-json-item";
      path: string;
      key: string[];
      id: string;
      value: unknown;
      approval?: string;
    };

export interface ApprovalItem {
  /** `<kind>:<layer>:<name>` */
  id: string;
  kind: "hook" | "mcp" | "plugin" | "permissions";
  layer: string;
  name: string;
  fingerprint: string;
  /** What the fingerprint covers, shown to the user for review. */
  definition: unknown;
}

/** Items some operation installs; any other would wait for approval forever. */
export function usedApprovals(approvals: ApprovalItem[], operations: Operation[]): ApprovalItem[] {
  const used = new Set(operations.map((op) => op.approval));
  return approvals.filter((a) => used.has(a.id));
}

/**
 * How firmly the agent keeps secret files from being read: a block of its own tools (hard),
 * some tools only (partial), a hint it may ignore (advisory), or nothing at all.
 */
export type ReadProtection = "hard" | "partial" | "advisory" | "unsupported" | "none";

export interface Plan {
  agent: AgentId;
  scopes: string[];
  /** Set by adapters; absent for the plans uninstall builds. */
  readProtection?: ReadProtection;
  /** The file that carries the deny rules; skipping it leaves secret files open. */
  readProtectionFile?: string;
  operations: Operation[];
  approvals: ApprovalItem[];
  warnings: string[];
  /** Items left out because they only exist in the agent's global config, which needs consent. */
  globalSkipped?: { file: string; items: string[] };
}
