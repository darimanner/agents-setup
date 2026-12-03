import { readFileSync } from "node:fs";
import { join } from "node:path";
import { plural } from "../commands/format.js";
import { approvalId } from "../core/fingerprint.js";
import { globToRegExp } from "../core/glob.js";
import { isDenied, ruleSet } from "../core/permissions.js";
import { type Operation, usedApprovals } from "../core/plan.js";
import { listMatchingFiles } from "../core/repo.js";
import type { McpServer, PluginRef } from "../core/types.js";
import type { Adapter, AdapterContext } from "./types.js";

/** Loads after a committed `opencode.json` and overrides it, so that file stays untouched. */
const CONFIG = ".opencode/opencode.jsonc";

/** OpenCode substitutes `{env:VAR}` in its config files; `${VAR}` would stay literal. */
const envRefs = (value: string) => value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, "{env:$1}");

const mapValues = (record: Record<string, string>) =>
  Object.fromEntries(Object.entries(record).map(([k, v]) => [k, envRefs(v)]));

/** Version 1 shapes, which OpenCode 2 also reads. */
function serverConfig(server: McpServer): Record<string, unknown> {
  if (server.transport === "http") {
    return {
      type: "remote",
      url: envRefs(server.url ?? ""),
      ...(server.headers && { headers: mapValues(server.headers) }),
      enabled: true,
    };
  }
  return {
    type: "local",
    command: [server.command ?? "", ...(server.args ?? [])].map(envRefs),
    ...(server.env && { environment: mapValues(server.env) }),
    enabled: true,
  };
}

const pluginSpec = (plugin: PluginRef) =>
  plugin.version ? `${plugin.name}@${plugin.version}` : plugin.name;

/**
 * OpenCode wildcards: `*` crosses folders and the path is relative to where OpenCode starts
 * (or absolute), so each glob also gets a `*\/` variant that matches under any prefix.
 */
function wildcards(glob: string): string[] {
  const at = glob.indexOf("**/");
  if (at < 0) return [glob.replaceAll("**", "*")];
  const head = glob.slice(0, at);
  return wildcards(glob.slice(at + 3)).flatMap((tail) => [head + tail, `${head}*/${tail}`]);
}

const anywhere = (globs: string[]) => [
  ...new Set(globs.flatMap(wildcards).flatMap((w) => (w.startsWith("*") ? [w] : [w, `*/${w}`]))),
];

function usesV2Permissions(root: string): boolean {
  try {
    return "permissions" in JSON.parse(readFileSync(join(root, CONFIG), "utf8"));
  } catch {
    return false;
  }
}

/**
 * One `permission.read` entry per wildcard; the last match wins, so exceptions go last. An
 * exception as a wildcard would open more than its glob, so it names each existing file,
 * relative and absolute.
 */
function readOps(ctx: AdapterContext): Operation[] {
  const rules = ruleSet(ctx.contents);
  const excepted = listMatchingFiles(ctx.root, rules.deny).filter(
    (f) => !isDenied(f, rules) && rules.deny.some((g) => globToRegExp(g).test(f)),
  );
  const entries = [
    ...anywhere(rules.deny).map((w) => [w, "deny"]),
    ...excepted.flatMap((f) => [
      [f, "allow"],
      [`${ctx.root}/${f}`, "allow"],
    ]),
  ];
  return entries.map(([pattern, effect]) => ({
    kind: "merge-json",
    path: CONFIG,
    key: ["permission", "read", pattern as string],
    value: effect,
  }));
}

function plan(ctx: AdapterContext) {
  const operations: Operation[] = [];
  const warnings: string[] = [];
  const servers = new Set<string>();
  let hooks = 0;

  for (const content of ctx.contents) {
    const layer = content.meta.path;
    // OpenCode looks up relative instructions from the launch folder to the project root.
    for (const rule of content.rules) {
      operations.push({
        kind: "merge-json-item",
        path: CONFIG,
        key: ["instructions"],
        id: rule.file,
        value: rule.file,
      });
    }
    if (layer !== "." && content.skills.length > 0) {
      warnings.push(
        `Skills in ${layer}/.agents/skills load only when OpenCode starts in ${layer} or below`,
      );
    }
    for (const server of content.mcp) {
      // validate allows the same server in two layers only when identical: plan it once.
      if (servers.has(server.name)) continue;
      servers.add(server.name);
      operations.push({
        kind: "merge-json",
        path: CONFIG,
        key: ["mcp", server.name],
        value: serverConfig(server),
        approval: approvalId("mcp", server.layer, server.name),
      });
      if (server.layer !== ".") {
        warnings.push(
          `MCP server "${server.name}" from ${server.layer} is active for the whole project`,
        );
      }
    }
    hooks += content.hooks.length;
    for (const plugin of content.plugins) {
      if (plugin.agent !== "opencode") continue;
      operations.push({
        kind: "merge-json-item",
        path: CONFIG,
        key: ["plugin"],
        id: plugin.name,
        value: pluginSpec(plugin),
        approval: approvalId("plugin", plugin.layer, plugin.name),
      });
    }
  }
  if (hooks > 0) {
    warnings.push(`${plural(hooks, "hook")} skipped: hooks for OpenCode are not supported yet`);
  }

  const v2 = usesV2Permissions(ctx.root);
  if (v2) {
    warnings.push(
      `OpenCode: ${CONFIG} uses the v2 permissions list, and agents-setup writes the v1 permission key, so secret files are not denied`,
    );
  } else {
    operations.push(...readOps(ctx));
  }

  return {
    agent: "opencode" as const,
    scopes: ctx.scopes,
    // No reliable shell pattern for file names exists, so commands like `cat` are not covered.
    readProtection: v2 ? ("none" as const) : ("partial" as const),
    readProtectionFile: CONFIG,
    operations,
    approvals: usedApprovals(ctx.approvals, operations),
    warnings,
  };
}

export const opencode: Adapter = { id: "opencode", name: "OpenCode", plan };
