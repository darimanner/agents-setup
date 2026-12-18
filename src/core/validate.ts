import { readFileSync } from "node:fs";
import { join } from "node:path";
import { error, isRecord } from "./formats/common.js";
import { stableStringify } from "./stable.js";
import type { Diagnostic, LayerContent, Subagent } from "./types.js";

interface Named {
  layer: string;
  name: string;
  file: string;
  identity: string;
}

function conflicts(kind: string, items: Named[]): Diagnostic[] {
  const seen = new Map<string, Named>();
  const out: Diagnostic[] = [];
  for (const item of items) {
    const first = seen.get(item.name);
    if (!first) {
      seen.set(item.name, item);
    } else if (first.identity !== item.identity) {
      out.push(
        error(
          item.file,
          `${kind} "${item.name}" in layer ${item.layer} differs from the one in layer ${first.layer}; rename one or make them identical`,
        ),
      );
    }
  }
  return out;
}

const ANTIGRAVITY_JSON = [".agents/rules.json", ".agents/mcp_config.json", ".agents/hooks.json"];

/**
 * A team's own Antigravity config file that git tracks is never written by agents-setup, but
 * Antigravity reads it: when it is not a JSON object, the agent's setup is broken for everyone.
 */
export function trackedJsonDiagnostics(root: string, tracked: Set<string>): Diagnostic[] {
  return ANTIGRAVITY_JSON.filter((file) => tracked.has(file)).flatMap((file) => {
    try {
      if (isRecord(JSON.parse(readFileSync(join(root, file), "utf8")))) return [];
    } catch {
      // Unreadable or malformed: reported below like any other non-object.
    }
    return [
      error(
        file,
        "Antigravity reads this tracked file and it is not valid JSON; fix it before installing",
      ),
    ];
  });
}

/**
 * Checks that span layers: names that must be unique unless defined identically.
 * `outside` holds subagents of layers not selected, which still share the one output folder.
 */
export function validateLayers(contents: LayerContent[], outside: Subagent[] = []): Diagnostic[] {
  const skills = contents.flatMap((c) =>
    c.skills.map((s) => ({
      layer: s.layer,
      name: s.name,
      file: `${s.dir}/SKILL.md`,
      identity: s.digest ?? stableStringify({ ...s, layer: undefined, dir: undefined }),
    })),
  );
  const servers = contents.flatMap((c) =>
    c.mcp.map((s) => ({
      layer: s.layer,
      name: s.name,
      file: `${s.layer === "." ? "" : `${s.layer}/`}.agents/mcp.yaml`,
      identity: stableStringify({ ...s, layer: undefined }),
    })),
  );
  // A subagent is written to one project-level file, so even identical ones would clash.
  const agents = new Map<string, string>();
  const duplicates: Diagnostic[] = [];
  for (const agent of [...contents.flatMap((c) => c.agents), ...outside]) {
    const first = agents.get(agent.name);
    if (first === undefined) agents.set(agent.name, agent.layer);
    else {
      duplicates.push(
        error(
          agent.file,
          `Subagent "${agent.name}" in layer ${agent.layer} is also defined in layer ${first}; rename one`,
        ),
      );
    }
  }
  return [...conflicts("Skill", skills), ...conflicts("MCP server", servers), ...duplicates];
}
