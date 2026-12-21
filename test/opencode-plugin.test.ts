import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { autosyncPath } from "../src/core/autosync.js";
import { HOOK_RUNNER, hookRunnerPath } from "../src/core/hook-runner.js";
import {
  OPENCODE_HOOKS_DIR,
  OPENCODE_PLUGIN,
  OPENCODE_PLUGIN_PATH,
  opencodeHookFile,
} from "../src/core/opencode-plugin.js";
import type { Hook } from "../src/core/types.js";
import { makeRepo, windows } from "./helpers.js";

type Handler = (...args: unknown[]) => Promise<void>;
type V1Hooks = Record<"tool.execute.before" | "tool.execute.after" | "event", Handler>;
type ToolHook = (event: Record<string, unknown>) => Promise<void> | void;

let loads = 0;

/** A repo with the plugin, the real runner and one spec file per hook, then the plugin module. */
async function load(hooks: Hook[], files: Record<string, string> = {}) {
  const specs = Object.fromEntries(
    hooks.map((h) => [
      opencodeHookFile(h),
      JSON.stringify({ event: h.event, layer: h.layer, match: h.match, command: h.command }),
    ]),
  );
  const root = makeRepo({
    [OPENCODE_PLUGIN_PATH]: OPENCODE_PLUGIN,
    [hookRunnerPath("opencode")]: HOOK_RUNNER,
    ...specs,
    ...files,
  });
  // A query string per load: every test gets a fresh module, as a fresh OpenCode would.
  const url = `${pathToFileURL(join(root, OPENCODE_PLUGIN_PATH)).href}?n=${loads++}`;
  const mod = (await import(url)).default;
  return { root, mod };
}

const hook = (event: Hook["event"], command: string, match?: string, layer = "."): Hook => ({
  layer,
  name: `h-${event}`,
  event,
  command,
  ...(match !== undefined && { match }),
});

/** A fake v2 context that records registrations and replays events to subscribers. */
function v2Context(
  root: string,
  events: { type: string; data?: object }[],
  parents: Record<string, string> = {},
  gate: Promise<void> = new Promise((r) => setTimeout(r, 50)),
) {
  const tool = {} as Record<"execute.before" | "execute.after" | "prompt", ToolHook>;
  const register = async (name: "execute.before" | "execute.after" | "prompt", fn: ToolHook) => {
    tool[name] = fn;
    return { dispose: async () => {} };
  };
  const ctx = {
    location: { directory: root },
    tool: { hook: register },
    session: {
      hook: register,
      // OpenCode 2.5.1 takes an object and returns the session, with parentID for a subagent's.
      get: async ({ sessionID }: { sessionID: string }) => ({
        id: sessionID,
        ...(parents[sessionID] && { parentID: parents[sessionID] }),
      }),
    },
    event: {
      subscribe: () =>
        (async function* () {
          // Events follow the prompts that cause them.
          await gate;
          yield* events;
        })(),
    },
  };
  return { ctx, tool };
}

const settle = () => new Promise((r) => setTimeout(r, 300));

// The hooks these tests run are sh commands.
describe.skipIf(windows)("OpenCode plugin", () => {
  it("has a v1 entry and a v2 entry under one default export", async () => {
    const { mod } = await load([]);
    expect(mod.id).toBe("agents-setup");
    expect(typeof mod.server).toBe("function");
    expect(typeof mod.setup).toBe("function");
  });

  it("v1 before-tool blocks when the runner exits 2, with the command's message", async () => {
    const { root, mod } = await load([
      hook("before-tool", "echo no bash here >&2; exit 2", "Bash"),
    ]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await expect(
      hooks["tool.execute.before"]({ tool: "bash" }, { args: { command: "ls" } }),
    ).rejects.toThrow("no bash here");
    // The match is a tool-name pattern: other tools pass.
    await hooks["tool.execute.before"]({ tool: "read" }, { args: { filePath: "a" } });
  });

  it("reads the spec files at each call, so a sync applies without a restart", async () => {
    const guard = hook("before-tool", "exit 2");
    const { root, mod } = await load([guard]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await expect(hooks["tool.execute.before"]({ tool: "bash" }, { args: {} })).rejects.toThrow();
    // A sync removed the hook: the running OpenCode must stop running it.
    rmSync(join(root, opencodeHookFile(guard)));
    await hooks["tool.execute.before"]({ tool: "bash" }, { args: {} });
  });

  it("v1 before-tool passes on exit codes other than 2", async () => {
    const { root, mod } = await load([hook("before-tool", "exit 1")]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await hooks["tool.execute.before"]({ tool: "bash" }, { args: { command: "ls" } });
  });

  it("v1 after-edit runs for the edited file with Claude-style stdin", async () => {
    const { root, mod } = await load([
      hook("after-edit", "cat > stdin.json; echo {file} > file.txt", "**/*.py"),
    ]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    const filePath = join(root, "src/a.py");
    await hooks["tool.execute.after"](
      { tool: "edit", args: { filePath } },
      { title: "", output: "", metadata: {} },
    );
    expect(readFileSync(join(root, "file.txt"), "utf8")).toBe("src/a.py\n");
    const stdin = JSON.parse(readFileSync(join(root, "stdin.json"), "utf8"));
    expect(stdin).toMatchObject({
      tool_name: "edit",
      tool_input: { file_path: filePath },
      cwd: root,
    });
  });

  it("v1 after-edit takes the files of an apply_patch call", async () => {
    const { root, mod } = await load([hook("after-edit", "echo {file} >> files.txt")]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    const patchText = "*** Begin Patch\n*** Update File: a.txt\n*** Add File: b.txt\n*** End Patch";
    await hooks["tool.execute.after"](
      { tool: "apply_patch", args: { patchText } },
      { title: "", output: "", metadata: {} },
    );
    expect(readFileSync(join(root, "files.txt"), "utf8")).toBe("a.txt\nb.txt\n");
  });

  it("v1 after-edit ignores tools that do not edit", async () => {
    const { root, mod } = await load([hook("after-edit", "touch ran")]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await hooks["tool.execute.after"]({ tool: "read", args: { filePath: join(root, "a") } }, {});
    expect(existsSync(join(root, "ran"))).toBe(false);
  });

  it("v1 events run session-start on session.created and stop on session.idle", async () => {
    const { root, mod } = await load([
      hook("session-start", "touch started"),
      hook("stop", "touch stopped"),
    ]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await hooks.event({ event: { type: "session.created" } });
    expect(existsSync(join(root, "started"))).toBe(true);
    expect(existsSync(join(root, "stopped"))).toBe(false);
    await hooks.event({ event: { type: "session.idle" } });
    expect(existsSync(join(root, "stopped"))).toBe(true);
  });

  it("v2 setup registers the same hooks and events", async () => {
    const { root, mod } = await load([
      hook("before-tool", "echo blocked >&2; exit 2", "bash"),
      hook("after-edit", "echo {file} > file.txt"),
      hook("session-start", "echo x >> started"),
      hook("stop", "echo y >> stopped"),
    ]);
    const { ctx, tool } = v2Context(root, [
      { type: "session.idle" },
      { type: "session.execution.succeeded" },
    ]);
    await mod.setup(ctx);
    // v2 may create the session before a subscription sees it: start on its first prompt.
    await tool.prompt({ sessionID: "s1", prompt: { text: "hi" } });
    await tool.prompt({ sessionID: "s1", prompt: { text: "again" } });
    expect(readFileSync(join(root, "started"), "utf8")).toBe("x\n");
    // OpenCode 2 calls its shell tool "shell"; a hook written for v1's "bash" still applies.
    await expect(
      (async () => tool["execute.before"]({ tool: "shell", input: { command: "ls" } }))(),
    ).rejects.toThrow("blocked");
    await tool["execute.after"]({
      tool: "write",
      input: { filePath: join(root, "b.md") },
      status: "completed",
    });
    expect(readFileSync(join(root, "file.txt"), "utf8")).toBe("b.md\n");
    // v2 ends a turn with session.execution.succeeded; session.idle is v1's and is ignored.
    await settle();
    expect(readFileSync(join(root, "stopped"), "utf8")).toBe("y\n");
  });

  it("v1 runs no start or stop for a subagent's session", async () => {
    const { root, mod } = await load([
      hook("session-start", "echo x >> started"),
      hook("stop", "echo y >> stopped"),
    ]);
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    const created = (info: object) =>
      hooks.event({ event: { type: "session.created", properties: { info } } });
    const idle = (sessionID: string) =>
      hooks.event({ event: { type: "session.idle", properties: { sessionID } } });
    await created({ id: "main" });
    await created({ id: "child", parentID: "main" });
    await idle("child");
    await idle("main");
    expect(readFileSync(join(root, "started"), "utf8")).toBe("x\n");
    expect(readFileSync(join(root, "stopped"), "utf8")).toBe("y\n");
  });

  it("v2 runs no start or stop for a subagent's session", async () => {
    const { root, mod } = await load([
      hook("session-start", "echo x >> started"),
      hook("stop", "echo y >> stopped"),
    ]);
    let prompted = () => {};
    // Live on 2.5.1 the child's prompt comes before its session.created event, so the
    // prompt hook asks for the session; the event list only feeds the stop check.
    const { ctx, tool } = v2Context(
      root,
      [
        { type: "session.execution.succeeded", data: { sessionID: "child" } },
        { type: "session.execution.succeeded", data: { sessionID: "main" } },
      ],
      { child: "main" },
      new Promise((r) => {
        prompted = r;
      }),
    );
    await mod.setup(ctx);
    await tool.prompt({ sessionID: "main", prompt: { text: "hi" } });
    await tool.prompt({ sessionID: "child", prompt: { text: "task" } });
    prompted();
    await settle();
    expect(readFileSync(join(root, "started"), "utf8")).toBe("x\n");
    expect(readFileSync(join(root, "stopped"), "utf8")).toBe("y\n");
  });

  it("v2 still starts a session when looking it up fails", async () => {
    const { root, mod } = await load([hook("session-start", "echo x >> started")]);
    const { ctx, tool } = v2Context(root, []);
    ctx.session.get = async () => {
      throw new Error("SchemaError");
    };
    await mod.setup(ctx);
    await tool.prompt({ sessionID: "s1", prompt: { text: "hi" } });
    expect(readFileSync(join(root, "started"), "utf8")).toBe("x\n");
  });

  it("v2 does not let a stuck session lookup hold the prompt", async () => {
    const { root, mod } = await load([hook("session-start", "echo x >> started")]);
    const { ctx, tool } = v2Context(root, []);
    ctx.session.get = () => new Promise(() => {});
    await mod.setup(ctx);
    await tool.prompt({ sessionID: "s1", prompt: { text: "hi" } });
    expect(readFileSync(join(root, "started"), "utf8")).toBe("x\n");
  }, 10000);

  it("runs the auto-sync script on session.created when it exists", async () => {
    const { root, mod } = await load([], { [autosyncPath("opencode")]: "touch synced\n" });
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await hooks.event({ event: { type: "session.created" } });
    expect(existsSync(join(root, "synced"))).toBe(true);
    const bare = await load([]);
    const none: V1Hooks = await bare.mod.server({ directory: bare.root, worktree: bare.root });
    await none.event({ event: { type: "session.created" } });
  });

  it("never throws at load, and calls pass, with a broken spec, no runner or no node", async () => {
    const { root, mod } = await load([hook("before-tool", "exit 2")], {
      [`${OPENCODE_HOOKS_DIR}/broken.json`]: "{not json",
    });
    const pathBefore = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
      await hooks["tool.execute.before"]({ tool: "bash" }, { args: {} });
    } finally {
      process.env.PATH = pathBefore;
    }
    rmSync(join(root, hookRunnerPath("opencode")));
    const hooks: V1Hooks = await mod.server({ directory: root, worktree: root });
    await hooks["tool.execute.before"]({ tool: "bash" }, { args: {} });
    await mod.setup({});
  });
});

describe("opencodeHookFile", () => {
  it("keeps the same hook name in two layers apart", () => {
    const a = opencodeHookFile(hook("stop", "x", undefined, "."));
    const b = opencodeHookFile(hook("stop", "x", undefined, "packages/api"));
    expect(a).not.toBe(b);
    expect(b).toBe(`${OPENCODE_HOOKS_DIR}/packages__api--h-stop.json`);
  });
});
