import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { plural } from "../commands/format.js";
import { AUTOSYNC_ID, autosyncFiles, globalAutosyncCommand } from "../core/autosync.js";
import { approvalId } from "../core/fingerprint.js";
import { globalRunnerCommand, HOOK_RUNNER, hookRunnerPath } from "../core/hook-runner.js";
import { expandForExceptions, hasGlobChars, ruleSet } from "../core/permissions.js";
import { type Operation, type Plan, usedApprovals } from "../core/plan.js";
import { listMatchingFiles } from "../core/repo.js";
import { claudeAgentFile, subagentOps } from "../core/subagents.js";
import type { HookEvent, McpServer } from "../core/types.js";
import { instructions } from "./codex.js";
import type { Adapter, AdapterContext } from "./types.js";

const NAME = "Kimi Code";
const RULES = ".kimi-code/AGENTS.md";
const MCP = ".kimi-code/mcp.json";
const LOCAL = ".kimi-code/local.toml";
const home = () => process.env.KIMI_CODE_HOME ?? join(homedir(), ".kimi-code");
const configFile = () => join(home(), "config.toml");
const EVENTS: Record<HookEvent, string> = {
  "session-start": "SessionStart",
  "before-tool": "PreToolUse",
  "after-edit": "PostToolUse",
  stop: "Stop",
};
const EDIT_TOOLS = "Write|Edit";

const exactRef = (value: string) => /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value)?.[1];
const hasRef = (value: string) => value.includes("${");

/**
 * Kimi Code expands no `${VAR}`: a stdio server inherits its environment, and an http server
 * can take a bearer token from one variable. Returns why the server cannot be written otherwise.
 */
function serverConfig(server: McpServer): Record<string, unknown> | string {
  if (server.transport === "http") {
    const url = server.url ?? "";
    if (hasRef(url)) return "its url uses a variable";
    const config: Record<string, unknown> = { transport: "http", url };
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(server.headers ?? {})) {
      const bearer = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value)?.[1];
      if (bearer && name.toLowerCase() === "authorization") config.bearerTokenEnvVar = bearer;
      else if (!hasRef(value)) headers[name] = value;
      else return `header ${name} uses a variable`;
    }
    if (Object.keys(headers).length > 0) config.headers = headers;
    return config;
  }
  const command = server.command ?? "";
  const args = server.args ?? [];
  if (hasRef(command) || args.some(hasRef)) return "its command or args use a variable";
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(server.env ?? {})) {
    if (exactRef(value) === name) continue;
    if (hasRef(value)) return `env ${name} must be plain text or \${${name}}`;
    env[name] = value;
  }
  return {
    command,
    ...(args.length > 0 && { args }),
    ...(Object.keys(env).length > 0 && { env }),
  };
}

/**
 * Hooks and auto-sync go into the global config.toml, the only place Kimi Code runs hooks
 * from, and only with consent. They fire in every project; the runner and the auto-sync
 * command act only for sessions inside this repo. `watched`: the secret globs, since
 * local.toml lists files one by one where an exception applies.
 */
function globalHooks(
  ctx: AdapterContext,
  operations: Operation[],
  warnings: string[],
  watched: string[],
): Plan["globalSkipped"] {
  const file = configFile();
  const hooks = ctx.contents.flatMap((c) => c.hooks);
  const items = [
    ...hooks.map((h) => `hook ${h.name} (${h.layer}): on ${h.event} runs ${h.command}`),
    ...(ctx.autoSync ? [`auto-sync: sync this repo when a ${NAME} session starts in it`] : []),
  ];
  if (items.length === 0) return undefined;
  if (!ctx.allowGlobal) {
    warnings.push(
      `${plural(items.length, "item")} skipped: ${NAME} runs hooks only from ${file}; install with --allow-global to write them there`,
    );
    return { file, items };
  }
  if (!existsSync(home())) {
    warnings.push(`Hooks skipped: ${NAME} is not set up here (${home()} is missing)`);
    return undefined;
  }
  for (const hook of hooks) {
    const spec = {
      event: hook.event,
      layer: hook.layer,
      ...(hook.match !== undefined && { match: hook.match }),
      command: hook.command,
    };
    // Kimi Code tests a matcher as an unanchored regex against the tool name.
    const match =
      hook.event === "after-edit" ? EDIT_TOOLS : hook.event === "before-tool" ? hook.match : "";
    operations.push({
      kind: "merge-json-item",
      path: file,
      key: ["hooks"],
      id: `${hook.layer}:${hook.name}`,
      value: {
        event: EVENTS[hook.event],
        ...(match && { matcher: `^(?:${match})$` }),
        command: globalRunnerCommand("kimi", ctx.root, spec),
        timeout: 60,
      },
      approval: approvalId("hook", hook.layer, hook.name),
    });
  }
  if (hooks.length > 0) {
    operations.push({
      kind: "write",
      path: hookRunnerPath("kimi"),
      content: HOOK_RUNNER,
      readonly: true,
    });
  }
  if (ctx.autoSync) {
    operations.push(...autosyncFiles("kimi", ctx.root, ctx.autoSync.cli, watched), {
      kind: "merge-json-item",
      path: file,
      key: ["hooks"],
      id: AUTOSYNC_ID,
      value: {
        event: "SessionStart",
        command: globalAutosyncCommand("kimi", ctx.root),
        timeout: 60,
      },
    });
  }
  warnings.push(`Hooks in ${file} fire in every ${NAME} session; they act only in this repo`);
  return undefined;
}

function plan(ctx: AdapterContext) {
  // Kimi Code reads `.agents/agents` and `.agents/skills` only at the repo root.
  const nested = ctx.contents.filter((c) => c.meta.path !== ".");
  const { operations, warnings } = subagentOps(
    nested,
    (name) => `.kimi-code/agents/${name}.md`,
    claudeAgentFile,
    NAME,
  );
  const servers = new Set<string>();

  const rules = ctx.contents.flatMap((c) => c.rules);
  if (rules.length > 0) {
    operations.push({ kind: "write", path: RULES, content: instructions(rules), readonly: true });
  }
  const linked = new Set<string>();
  for (const content of nested) {
    for (const skill of content.skills) {
      // validate allows the same skill in two layers only when identical: link it once.
      if (linked.has(skill.name)) continue;
      linked.add(skill.name);
      operations.push({
        kind: "symlink",
        path: `.kimi-code/skills/${skill.name}`,
        target: `../../${skill.layer}/.agents/skills/${skill.name}`,
      });
      warnings.push(
        `Skill "${skill.name}" from ${skill.layer} is offered in the whole repo: ${NAME} reads skills only at the repo root`,
      );
    }
  }
  for (const content of ctx.contents) {
    for (const server of content.mcp) {
      // validate allows the same server in two layers only when identical: plan it once.
      if (servers.has(server.name)) continue;
      servers.add(server.name);
      const config = serverConfig(server);
      if (typeof config === "string") {
        warnings.push(
          `MCP server "${server.name}" is skipped: ${config}, and ${NAME} expands none`,
        );
        continue;
      }
      operations.push({
        kind: "merge-json",
        path: MCP,
        key: ["mcpServers", server.name],
        value: config,
        approval: approvalId("mcp", server.layer, server.name),
      });
      if (server.layer !== ".") {
        warnings.push(
          `MCP server "${server.name}" from ${server.layer} is active for the whole project: ${NAME} reads one mcp.json`,
        );
      }
    }
    for (const plugin of content.plugins) {
      if (plugin.agent !== "kimi") continue;
      warnings.push(`Plugin "${plugin.name}" is skipped: ${NAME} plugins are not supported yet`);
    }
  }

  // A deny beats an allow, as in Claude Code. Absolute patterns hold wherever Kimi Code was
  // started; local.toml is per checkout anyway.
  const secrets = ruleSet(ctx.contents);
  const reads = expandForExceptions(secrets, listMatchingFiles(ctx.root, secrets.deny));
  const root = ctx.root.replaceAll("\\", "/");
  // Kimi has no pattern anchored at the repo that is known to work, so none is written.
  const guarded = !hasGlobChars(root);
  if (!guarded) {
    warnings.push(
      `${NAME}: secret files are not protected: the repo path holds glob characters, which the deny patterns would read as a pattern`,
    );
  }
  for (const path of guarded ? [...reads.globs, ...reads.files] : []) {
    const pattern = `Read(${root}/${path})`;
    operations.push({
      kind: "merge-json-item",
      path: LOCAL,
      key: ["permission", "rules"],
      id: pattern,
      value: { decision: "deny", pattern, reason: "agents-setup: secret file" },
    });
  }
  for (const glob of guarded ? reads.expanded : []) {
    warnings.push(
      `${NAME}: ${glob} is enforced per file because of an exception; run agents-setup sync after adding such a file`,
    );
  }
  const globalSkipped = globalHooks(ctx, operations, warnings, secrets.deny);
  warnings.push(
    `${NAME} reads .kimi-code/mcp.json and local.toml only in a trusted project: accept the trust prompt once`,
  );

  return {
    agent: "kimi" as const,
    scopes: ctx.scopes,
    readProtection: guarded ? ("partial" as const) : ("none" as const),
    readProtectionFile: LOCAL,
    operations,
    approvals: usedApprovals(ctx.approvals, operations),
    warnings,
    ...(globalSkipped && { globalSkipped }),
  };
}

export const kimi: Adapter = {
  id: "kimi",
  name: NAME,
  plan,
  externalFiles: () => [configFile()],
};
