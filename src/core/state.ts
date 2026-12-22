import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { generatedPaths, updateExclude } from "./exclude.js";
import { isRecord } from "./formats/common.js";
import type { ReadProtection } from "./plan.js";
import { AGENT_IDS, type AgentId, RENAMED_AGENTS } from "./types.js";

export interface MergedFile {
  /** Whether agents-setup created the file, so uninstall may delete it once empty. */
  created: boolean;
  /** `JSON.stringify(key)` -> hash of the value agents-setup wrote. */
  keys: Record<string, string>;
  /** `JSON.stringify(key)` -> item id -> hash of the array item agents-setup owns. */
  items: Record<string, Record<string, string>>;
  /**
   * `JSON.stringify(key)` of each parent object agents-setup created, the only ones it prunes
   * once empty. Absent in states from 1.1 and earlier, which prune every emptied parent.
   */
  parents?: string[];
}

export interface AgentState {
  version: 1;
  agent: AgentId;
  scopes: string[];
  contentHash: string;
  /**
   * Written files -> hash of the content agents-setup wrote. `shared`: another agent wrote
   * it too, so a later change may be that agent's sync rather than the user's edit.
   */
  files: Record<string, { hash: string; shared?: true }>;
  /** Created symlinks -> their target. */
  symlinks: Record<string, string>;
  /** Links made as copies where symlinks are refused (Windows) -> hash of the copy. */
  copies?: Record<string, string>;
  merged: Record<string, MergedFile>;
  /** Approval item id -> approved fingerprint. */
  approved: Record<string, string>;
  /** `false` once the user installed with `--no-auto-sync`; absent means on. */
  autoSync?: boolean;
  /** `true` once the user allowed entries in the agent's global config for this project. */
  allowGlobal?: boolean;
  /** The plan's level at the last install or sync, for `status`. */
  readProtection?: ReadProtection;
}

export class InvalidStateError extends Error {
  constructor(readonly path: string) {
    super(`Unreadable state file ${path}; delete it and run agents-setup install again`);
    this.name = "InvalidStateError";
  }
}

export function statePath(root: string, agent: AgentId): string {
  return join(root, ".agents", ".state", `${agent}.json`);
}

export function emptyState(agent: AgentId): AgentState {
  return {
    version: 1,
    agent,
    scopes: [],
    contentHash: "",
    files: {},
    symlinks: {},
    merged: {},
    approved: {},
  };
}

export function readState(root: string, agent: AgentId): AgentState | undefined {
  const path = statePath(root, agent);
  if (!existsSync(path)) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new InvalidStateError(path);
  }
  const fields = ["files", "symlinks", "merged", "approved"];
  if (
    !isRecord(data) ||
    data.version !== 1 ||
    data.agent !== agent ||
    !Array.isArray(data.scopes) ||
    typeof data.contentHash !== "string" ||
    !fields.every((f) => isRecord(data[f]))
  ) {
    throw new InvalidStateError(path);
  }
  return data as unknown as AgentState;
}

/**
 * Moves a state recorded under an old agent id (`cursor.json`) to the new id, approvals kept;
 * the next sync rewrites the files that carry the old id. Returns a warning when it could not.
 */
export function migrateLegacyState(root: string): string | undefined {
  for (const [old, agent] of Object.entries(RENAMED_AGENTS)) {
    const from = join(root, ".agents", ".state", `${old}.json`);
    if (!existsSync(from)) continue;
    const to = statePath(root, agent);
    const shown = (path: string) => relative(root, path).replaceAll("\\", "/");
    if (existsSync(to)) {
      // 1.1.0 is the last release that knew the old ids, so only it can uninstall them.
      return `${shown(from)} and ${shown(to)} both exist, so neither was changed. Remove one install with the CLI that made it: agents-setup uninstall --agent ${agent}, or npx agents-setup@1.1.0 uninstall --agent ${old}`;
    }
    const unreadable = `${shown(from)} could not be moved to ${shown(to)}: delete it and install ${agent} again`;
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(from, "utf8"));
    } catch {
      return unreadable;
    }
    if (!isRecord(data) || data.agent !== old) return unreadable;
    writeFileSync(to, `${JSON.stringify({ ...data, agent }, null, 2)}\n`);
    let state: AgentState | undefined;
    try {
      state = readState(root, agent);
    } catch {
      rmSync(to);
      return unreadable;
    }
    rmSync(from);
    updateExclude(root, old as AgentId, []);
    if (state) updateExclude(root, agent, generatedPaths(state));
  }
  return undefined;
}

/** Path -> hashes the other agents' states record for their written files. */
export function otherOwners(root: string, agent: AgentId): Map<string, Set<string>> {
  const owners = new Map<string, Set<string>>();
  for (const other of AGENT_IDS) {
    if (other === agent) continue;
    let state: AgentState | undefined;
    try {
      state = readState(root, other);
    } catch {
      continue; // An unreadable state owns nothing; its own command reports it.
    }
    for (const [path, { hash }] of Object.entries(state?.files ?? {})) {
      owners.set(path, (owners.get(path) ?? new Set()).add(hash));
    }
  }
  return owners;
}

/** Writes atomically so a crash never leaves a half-written state file. */
export function writeState(root: string, state: AgentState): void {
  const path = statePath(root, state.agent);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, path);
}
