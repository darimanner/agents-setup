import type { Operation } from "../core/plan.js";
import type { PluginRef } from "../core/types.js";

function marketplaceSource(source: string): Record<string, string> | undefined {
  if (/^[\w.-]+\/[\w.-]+$/.test(source)) return { source: "github", repo: source };
  if (/^(https?:\/\/|git@)/.test(source)) return { source: "git", url: source };
  return undefined;
}

/**
 * `enabledPlugins` and `extraKnownMarketplaces` entries, the settings shape Claude Code and
 * Copilot share. `known` names a marketplace the agent has without a source.
 */
export function marketplacePluginOps(
  path: string,
  agent: string,
  plugin: PluginRef,
  approval: string,
  warnings: string[],
  known?: string,
): Operation[] {
  if (!plugin.marketplace) {
    warnings.push(
      `Plugin "${plugin.name}" (${plugin.layer}) has no marketplace; ${agent} needs one, skipped`,
    );
    return [];
  }
  const ops: Operation[] = [
    {
      kind: "merge-json",
      path,
      key: ["enabledPlugins", `${plugin.name}@${plugin.marketplace}`],
      value: true,
      approval,
    },
  ];
  if (plugin.source) {
    const source = marketplaceSource(plugin.source);
    if (source) {
      ops.push({
        kind: "merge-json",
        path,
        key: ["extraKnownMarketplaces", plugin.marketplace],
        value: { source },
        approval,
      });
    } else {
      warnings.push(
        `Plugin "${plugin.name}": source "${plugin.source}" is neither owner/repo nor a git URL; marketplace not added`,
      );
    }
  } else if (plugin.marketplace !== known) {
    warnings.push(
      `Plugin "${plugin.name}": add the "${plugin.marketplace}" marketplace yourself or give it a source`,
    );
  }
  return ops;
}
