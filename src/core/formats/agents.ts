import { posix } from "node:path";
import type { Diagnostic, Subagent } from "../types.js";
import { error, isRecord, nameProblem, unknownKeys } from "./common.js";
import { splitFrontmatter } from "./frontmatter.js";

/** Parses `.agents/agents/<name>.md`: `name` and `description` in the frontmatter, the prompt below. */
export function parseAgent(
  layer: string,
  file: string,
  text: string,
): { agent?: Subagent; diagnostics: Diagnostic[] } {
  const stem = posix.basename(file, ".md");
  const problem = nameProblem("subagent", stem);
  if (problem) return { diagnostics: [error(file, problem)] };

  let parsed: { data: unknown; body: string };
  try {
    parsed = splitFrontmatter(text);
  } catch (e) {
    return { diagnostics: [error(file, `Invalid frontmatter: ${(e as Error).message}`)] };
  }
  const { data, body } = parsed;
  if (!isRecord(data)) return { diagnostics: [error(file, "Frontmatter must be a mapping")] };
  if (data.name !== stem) {
    return {
      diagnostics: [error(file, `Frontmatter needs name: ${stem}, the file name without .md`)],
    };
  }
  if (typeof data.description !== "string" || data.description.trim() === "") {
    return { diagnostics: [error(file, "Frontmatter needs a description")] };
  }
  return {
    agent: { layer, name: stem, file, description: data.description, body },
    diagnostics: unknownKeys(file, data, ["name", "description"]),
  };
}
