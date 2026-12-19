import type { Operation } from "./plan.js";

export const clashMessage = (path: string) =>
  `Two items of the layers would be written to ${path}; nothing was changed. Rename one of the folders or files.`;

/** The first path two operations write, or undefined. Layer `a/b` and `a__b` flatten alike. */
export function findClash(operations: Operation[]): string | undefined {
  const seen = new Set<string>();
  for (const op of operations) {
    if (op.kind !== "write" && op.kind !== "symlink") continue;
    // Lowercased: on macOS and Windows names that differ only in case are one file.
    const key = op.path.toLowerCase();
    if (seen.has(key)) return op.path;
    seen.add(key);
  }
  return undefined;
}
