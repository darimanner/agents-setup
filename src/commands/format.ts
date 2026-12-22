import type { ReadProtection } from "../core/plan.js";

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

const SECRET_WORDS: Record<ReadProtection, string> = {
  hard: "blocked",
  partial: "partly blocked",
  advisory: "not blocked, the agent is only asked",
  unsupported: "cannot be blocked",
  none: "not blocked",
};

/** How far the agent is kept from secret files. State files keep the level, not the words. */
export function secretFiles(level: string): string {
  return `.env files and keys: ${SECRET_WORDS[level as ReadProtection] ?? level}`;
}
