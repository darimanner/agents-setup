import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HOOK_RUNNER,
  type HookSpec,
  hookRunnerPath,
  runnerCommand,
} from "../src/core/hook-runner.js";
import { makeRepo, windows, writeFiles } from "./helpers.js";

const RUNNER = hookRunnerPath("claude-code");

function setup(files: Record<string, string> = {}, runner = RUNNER) {
  const root = makeRepo({ ...files, [runner]: HOOK_RUNNER });
  chmodSync(join(root, runner), 0o755);
  return root;
}

function runHook(root: string, spec: HookSpec, stdin: string, cwd = root) {
  const command = runnerCommand("claude-code", "$CLAUDE_PROJECT_DIR", spec, root);
  return spawnSync("/bin/sh", ["-c", command], {
    cwd,
    input: stdin,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd },
  });
}

const edit = (root: string, rel: string) =>
  JSON.stringify({ tool_name: "Edit", tool_input: { file_path: join(root, rel) } });

// The POSIX command form and sh hook commands; test/windows.test.ts runs the Windows form.
describe.skipIf(windows)("hook runner", () => {
  it("runs an after-edit hook for a matching file in its layer, with {file}", () => {
    const root = setup({ "backend/app/x.py": "" });
    const spec: HookSpec = {
      event: "after-edit",
      layer: "backend",
      match: "**/*.py",
      command: "echo {file} > out.txt",
    };
    const result = runHook(root, spec, edit(root, "backend/app/x.py"), join(root, "backend"));
    expect(result.status).toBe(0);
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("backend/app/x.py\n");
  });

  it("skips files outside the layer or not matching", () => {
    const root = setup();
    const spec: HookSpec = {
      event: "after-edit",
      layer: "backend",
      match: "**/*.py",
      command: "touch ran",
    };
    runHook(root, spec, edit(root, "frontend/a.py"));
    runHook(root, spec, edit(root, "backend/a.ts"));
    expect(existsSync(join(root, "ran"))).toBe(false);
  });

  it("quotes paths with spaces and quotes", () => {
    const root = setup({ "it's a file.py": "" });
    const spec: HookSpec = {
      event: "after-edit",
      layer: ".",
      match: "*.py",
      command: "cat {file} && echo ok > out.txt",
    };
    expect(runHook(root, spec, edit(root, "it's a file.py")).status).toBe(0);
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("ok\n");
  });

  it("matches brace patterns", () => {
    const root = setup();
    const spec: HookSpec = {
      event: "after-edit",
      layer: ".",
      match: "src/**/*.{ts,tsx}",
      command: "touch ran",
    };
    runHook(root, spec, edit(root, "src/a/b.tsx"));
    expect(existsSync(join(root, "ran"))).toBe(true);
  });

  it("forwards stdin and the exit code for other events", () => {
    const root = setup();
    const spec: HookSpec = { event: "before-tool", layer: ".", command: "cat > in.json; exit 2" };
    const result = runHook(root, spec, '{"tool_name":"Bash"}');
    expect(result.status).toBe(2);
    expect(readFileSync(join(root, "in.json"), "utf8")).toBe('{"tool_name":"Bash"}');
  });

  it("exits 0 when the runner is missing", () => {
    const root = makeRepo({});
    const spec: HookSpec = { event: "stop", layer: ".", command: "exit 3" };
    expect(runHook(root, spec, "").status).toBe(0);
  });

  it("runs from a subfolder of the repo", () => {
    const root = setup();
    writeFiles(root, { "frontend/web/x.ts": "" });
    const spec: HookSpec = { event: "session-start", layer: ".", command: "pwd > where.txt" };
    runHook(root, spec, "", join(root, "frontend/web"));
    expect(readFileSync(join(root, "where.txt"), "utf8").trim()).toBe(root);
  });

  it("reads the files of a Codex patch, relative to the session folder", () => {
    const root = setup({}, hookRunnerPath("codex"));
    const spec: HookSpec = {
      event: "after-edit",
      layer: "backend",
      match: "**/*.py",
      command: "echo {file} >> out.txt",
    };
    const patch = [
      "*** Begin Patch",
      "*** Update File: app/x.py",
      "@@",
      "*** Add File: app/y.py",
      "*** Add File: notes.md",
      "*** Update File: ../frontend/z.py",
      "*** End Patch",
    ].join("\n");
    const cwd = join(root, "backend");
    writeFiles(root, { "backend/.keep": "" });
    const stdin = JSON.stringify({ cwd, tool_name: "apply_patch", tool_input: { command: patch } });
    const result = spawnSync("/bin/sh", ["-c", runnerCommand("codex", ".", spec, root)], {
      cwd,
      input: stdin,
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe(
      "backend/app/x.py\nbackend/app/y.py\n",
    );
  });

  /** Runs the runner directly, the way a Hermes hook command does. */
  const runDirect = (root: string, spec: HookSpec, stdin: object) =>
    spawnSync("node", [join(root, hookRunnerPath("hermes")), JSON.stringify(spec)], {
      cwd: tmpdir(),
      input: JSON.stringify(stdin),
      encoding: "utf8",
    });

  it("does nothing for a session in another folder", () => {
    const root = setup({}, hookRunnerPath("hermes"));
    const spec: HookSpec = { event: "session-start", layer: ".", command: "touch ran" };
    expect(runDirect(root, spec, { cwd: tmpdir() }).status).toBe(0);
    expect(existsSync(join(root, "ran"))).toBe(false);
    runDirect(root, spec, { cwd: join(root) });
    expect(existsSync(join(root, "ran"))).toBe(true);
  });

  it("blocks Hermes reads of secret files in this repo only", () => {
    const root = setup({ "api/.env.example": "" }, hookRunnerPath("hermes"));
    const spec: HookSpec = {
      event: "deny-read",
      layer: ".",
      deny: ["**/.env", "**/.env.*"],
      allow: ["**/.env.example"],
    };
    const read = (path: string, cwd = root) =>
      runDirect(root, spec, { cwd, tool_name: "read_file", tool_input: { path } });

    const blocked = read(".env");
    expect(blocked.status).toBe(0);
    expect(JSON.parse(blocked.stdout)).toEqual({
      action: "block",
      message: "agents-setup: .env is a secret file; ask the user to add an exception",
    });
    expect(JSON.parse(read("../.env", join(root, "api")).stdout).message).toContain(" .env ");
    expect(JSON.parse(read(join(root, "api/.env.prod")).stdout).message).toContain("api/.env.prod");
    expect(read("api/.env.example").stdout).toBe("");
    expect(read("notes.md").stdout).toBe("");
    expect(read(".env", tmpdir()).stdout).toBe("");
    // The hook is global: a session started elsewhere still may not read this repo's secrets.
    expect(read(join(root, ".env"), tmpdir()).stdout).toContain('"block"');
  });

  it("blocks shell commands that print secret files of this repo", () => {
    const root = setup({ "api/x": "" });
    const spec: HookSpec = {
      event: "deny-shell",
      layer: ".",
      deny: ["**/.env", "**/.env.*", "**/*.pem"],
      allow: ["**/.env.example"],
    };
    const bash = (command: string, cwd = root) =>
      runHook(root, spec, JSON.stringify({ cwd, tool_name: "Bash", tool_input: { command } }));

    const blocked = bash('bash -c "cat .env"');
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toBe(
      "agents-setup: .env is a secret file; ask the user to add an exception\n",
    );
    expect(bash("cat ../.env", join(root, "api")).status).toBe(2);
    expect(bash("cat .env*").status).toBe(2);
    expect(bash("cat api/{.env,x}").status).toBe(2);
    expect(bash("cat api/*.pem").status).toBe(2);
    expect(bash("cat .env.example").status).toBe(0);
    expect(bash("cat *").status).toBe(0);
    expect(bash("cat src/*.ts").status).toBe(0);
    expect(bash("cat /elsewhere/.env").status).toBe(0);
    expect(runHook(root, spec, "not json").status).toBe(0);
  });

  it("answers Cursor's beforeReadFile with a decision either way", () => {
    const runner = hookRunnerPath("grok-build");
    const root = setup({}, runner);
    const spec: HookSpec = {
      event: "deny-read",
      layer: ".",
      format: "cursor",
      deny: ["**/.env", "**/.env.*"],
      allow: ["**/.env.example"],
    };
    const read = (rel: string) =>
      spawnSync("/bin/sh", ["-c", runnerCommand("grok-build", ".", spec, root)], {
        cwd: root,
        input: JSON.stringify({ hook_event_name: "beforeReadFile", file_path: join(root, rel) }),
        encoding: "utf8",
      });
    const denied = read("api/.env");
    expect(denied.status).toBe(0);
    expect(JSON.parse(denied.stdout)).toEqual({
      permission: "deny",
      user_message: "agents-setup: api/.env is a secret file; ask the user to add an exception",
    });
    expect(JSON.parse(read("api/.env.example").stdout)).toEqual({ permission: "allow" });
    expect(JSON.parse(read("../outside/.env").stdout)).toEqual({ permission: "allow" });
  });

  it("denies a secret file that links outside the repo", () => {
    const runner = hookRunnerPath("grok-build");
    const root = setup({}, runner);
    const outside = makeRepo({ "proj.env": "x\n" });
    symlinkSync(join(outside, "proj.env"), join(root, ".env"));
    const spec: HookSpec = { event: "deny-read", layer: ".", format: "cursor", deny: ["**/.env"] };
    const result = spawnSync("/bin/sh", ["-c", runnerCommand("grok-build", ".", spec, root)], {
      cwd: root,
      input: JSON.stringify({ hook_event_name: "beforeReadFile", file_path: join(root, ".env") }),
      encoding: "utf8",
    });
    expect(JSON.parse(result.stdout).permission).toBe("deny");
  });

  it("always gives Cursor a decision: no runner, bad input, a command that prints text", () => {
    const spec: HookSpec = { event: "deny-read", layer: ".", format: "cursor", deny: ["**/.env"] };
    const cursor = (root: string, s: HookSpec, input: string) =>
      spawnSync("/bin/sh", ["-c", runnerCommand("grok-build", ".", s, root)], {
        cwd: root,
        input,
        encoding: "utf8",
      }).stdout;
    expect(JSON.parse(cursor(makeRepo({}), spec, "{}"))).toEqual({ permission: "allow" });
    const root = setup({}, hookRunnerPath("grok-build"));
    expect(JSON.parse(cursor(root, spec, "not json"))).toEqual({ permission: "allow" });
    const tool: HookSpec = {
      event: "before-tool",
      layer: ".",
      format: "cursor",
      command: "echo ok",
    };
    expect(JSON.parse(cursor(root, tool, '{"tool_name":"Shell"}'))).toEqual({
      permission: "allow",
    });
    const own: HookSpec = { ...tool, command: `echo '{"permission":"deny"}'` };
    expect(JSON.parse(cursor(root, own, '{"tool_name":"Shell"}'))).toEqual({ permission: "deny" });
  });

  it("denies Copilot reads of secret files with exit 2 and a reason", () => {
    const root = setup({}, hookRunnerPath("copilot"));
    const spec: HookSpec = {
      event: "deny-read",
      layer: ".",
      format: "copilot",
      deny: ["**/.env", "**/.env.*"],
      allow: ["**/.env.example"],
    };
    const read = (path: string) =>
      spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
        cwd: root,
        // The camelCase payload as VS Code's Copilot harness sends it: an absolute path.
        input: JSON.stringify({
          cwd: root,
          toolName: "view",
          toolArgs: { path: join(root, path) },
        }),
        encoding: "utf8",
      });
    const denied = read("api/.env");
    expect(denied.status).toBe(2);
    expect(JSON.parse(denied.stdout)).toEqual({
      permissionDecision: "deny",
      permissionDecisionReason:
        "agents-setup: api/.env is a secret file; ask the user to add an exception",
    });
    expect(denied.stderr).toContain("api/.env is a secret file");
    const open = read("api/.env.example");
    expect([open.status, open.stdout]).toEqual([0, ""]);
    // Without the runner nothing is printed and the read goes through.
    const bare = spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
      cwd: makeRepo({}),
      input: "{}",
      encoding: "utf8",
    });
    expect([bare.status, bare.stdout]).toEqual([0, ""]);
  });

  it("reads the files of a Copilot apply_patch, passed as a bare string", () => {
    const root = setup({}, hookRunnerPath("copilot"));
    const spec: HookSpec = {
      event: "after-edit",
      layer: "web",
      format: "copilot",
      match: "**/*.ts",
      command: "echo {file} >> out.txt",
    };
    const patch = [
      "*** Begin Patch",
      `*** Add File: ${join(root, "web/src/b.ts")}`,
      "+export const y = 2;",
      `*** Update File: ${join(root, "web/src/a.ts")}`,
      `*** Add File: ${join(root, "docs/c.ts")}`,
      "*** End Patch",
    ].join("\n");
    const stdin = JSON.stringify({ cwd: root, toolName: "apply_patch", toolArgs: patch });
    const result = spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
      cwd: root,
      input: stdin,
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("web/src/b.ts\nweb/src/a.ts\n");
  });

  it("reads the path of a Copilot edit tool from its arguments", () => {
    const root = setup({}, hookRunnerPath("copilot"));
    const spec: HookSpec = {
      event: "after-edit",
      layer: ".",
      format: "copilot",
      command: "echo {file} > out.txt",
    };
    const stdin = JSON.stringify({
      cwd: root,
      toolName: "edit",
      toolArgs: { path: join(root, "a.ts"), old_str: "1", new_str: "2" },
    });
    spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
      cwd: root,
      input: stdin,
      encoding: "utf8",
    });
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("a.ts\n");
  });

  it("finds the edited path of a Copilot create call whatever the argument order", () => {
    const root = setup({}, hookRunnerPath("copilot"));
    const spec: HookSpec = {
      event: "after-edit",
      layer: ".",
      format: "copilot",
      command: "echo {file} > out.txt",
    };
    const stdin = JSON.stringify({
      cwd: root,
      toolName: "create",
      toolArgs: { file_text: "x", path: join(root, "a.ts") },
    });
    spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
      cwd: root,
      input: stdin,
      encoding: "utf8",
    });
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("a.ts\n");
  });

  it("denies a secret path spelled in another case where the disk ignores case", () => {
    const root = setup({ "id.pem": "k" }, hookRunnerPath("copilot"));
    if (!existsSync(join(root, "ID.PEM"))) return;
    const spec: HookSpec = {
      event: "deny-read",
      layer: ".",
      format: "copilot",
      deny: ["**/*.pem"],
    };
    const result = spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
      cwd: root,
      input: JSON.stringify({ cwd: root, toolName: "view", toolArgs: { path: "ID.PEM" } }),
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
  });

  it("gives Copilot hook commands the snake_case fields the 1.3 events had", () => {
    const root = setup({}, hookRunnerPath("copilot"));
    const spec: HookSpec = {
      event: "before-tool",
      layer: ".",
      format: "copilot",
      command: "cat > in.json",
    };
    spawnSync("/bin/sh", ["-c", runnerCommand("copilot", ".", spec, root)], {
      cwd: root,
      input: JSON.stringify({ cwd: root, toolName: "bash", toolArgs: { command: "ls" } }),
      encoding: "utf8",
    });
    expect(JSON.parse(readFileSync(join(root, "in.json"), "utf8"))).toMatchObject({
      toolName: "bash",
      tool_name: "bash",
      tool_input: { command: "ls" },
    });
  });

  it("lets only exit 2 of a Copilot before-tool hook deny, as in the other agents", () => {
    const root = setup({}, hookRunnerPath("copilot"));
    const status = (command: string) =>
      spawnSync(
        "/bin/sh",
        [
          "-c",
          runnerCommand(
            "copilot",
            ".",
            { event: "before-tool", layer: ".", format: "copilot", command },
            root,
          ),
        ],
        { cwd: root, input: "{}", encoding: "utf8" },
      ).status;
    expect([status("exit 1"), status("exit 2"), status("true")]).toEqual([0, 2, 0]);
  });

  describe("grok format", () => {
    const grok = (root: string, toolInput: Record<string, string>) =>
      spawnSync(
        "/bin/sh",
        [
          "-c",
          runnerCommand(
            "grok",
            ".",
            { event: "deny-read", layer: ".", format: "grok", deny: ["**/.env"] },
            root,
          ),
        ],
        {
          cwd: root,
          input: JSON.stringify({ cwd: root, tool_name: "read_file", tool_input: toolInput }),
          encoding: "utf8",
        },
      );

    it("denies a secret path from any path-like tool_input key with a decision and exit 0", () => {
      const root = setup({}, hookRunnerPath("grok"));
      const denied = grok(root, { target_file: join(root, "api/.env") });
      expect(denied.status).toBe(0);
      expect(JSON.parse(denied.stdout)).toEqual({
        decision: "deny",
        reason: "agents-setup: api/.env is a secret file; ask the user to add an exception",
      });
    });

    it("lets an ordinary file through with no output", () => {
      const root = setup({}, hookRunnerPath("grok"));
      const allowed = grok(root, { target_file: join(root, "notes.txt") });
      expect(allowed.status).toBe(0);
      expect(allowed.stdout).toBe("");
    });
  });

  describe("Antigravity format", () => {
    const gravity = (root: string, spec: HookSpec, args: Record<string, string>) =>
      spawnSync("/bin/sh", ["-c", runnerCommand("antigravity", ".", spec, root)], {
        cwd: root,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd: root,
          toolCall: { name: "x", args },
        }),
        encoding: "utf8",
      });
    const secrets: HookSpec = {
      event: "deny-read",
      layer: ".",
      format: "antigravity",
      deny: ["**/.env", "**/.env.*"],
      allow: ["**/.env.example"],
    };
    const preTool = (command: string): HookSpec => ({
      event: "before-tool",
      layer: ".",
      format: "antigravity",
      command,
    });

    it("denies a secret path from toolCall.args.Path with a decision and exit 0", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      const denied = gravity(root, secrets, { Path: join(root, "api/.env") });
      expect(denied.status).toBe(0);
      expect(JSON.parse(denied.stdout)).toEqual({
        decision: "deny",
        reason: "agents-setup: api/.env is a secret file; ask the user to add an exception",
      });
    });

    const DENY_FAILED = { decision: "deny", reason: expect.stringContaining("hook runner failed") };

    it("denies when the spec argument is not valid JSON, since a failing hook lets the call through", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      const result = spawnSync("node", [join(root, hookRunnerPath("antigravity")), "{bad"], {
        cwd: root,
        input: JSON.stringify({ toolCall: { name: "read_file", args: { Path: "x" } } }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(DENY_FAILED);
    });

    it("denies a secret check whose stdin is not a tool call", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      for (const input of ["", "not json", "[]"]) {
        const result = spawnSync(
          "/bin/sh",
          ["-c", runnerCommand("antigravity", ".", secrets, root)],
          {
            cwd: root,
            input,
            encoding: "utf8",
          },
        );
        expect([result.status, JSON.parse(result.stdout)], input).toEqual([0, DENY_FAILED]);
      }
    });

    it.each(["path", "TargetFile", "file_path", "AbsolutePath"])(
      "finds the secret path in the argument named %s, whatever its case",
      (key) => {
        const root = setup({}, hookRunnerPath("antigravity"));
        const denied = gravity(root, secrets, { [key]: join(root, "api/.env") });
        expect(JSON.parse(denied.stdout)).toMatchObject({ decision: "deny" });
        const fine = gravity(root, secrets, { [key]: join(root, "api/app.py") });
        expect([fine.status, fine.stdout]).toEqual([0, ""]);
      },
    );

    it("allows an ordinary path and an exception, printing nothing", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      for (const Path of ["api/app.py", "api/.env.example"]) {
        const result = gravity(root, secrets, { Path: join(root, Path) });
        expect([result.status, result.stdout]).toEqual([0, ""]);
      }
    });

    it("turns exit 2 of a before-tool hook into a deny on stdout, exit 0", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      const result = gravity(root, preTool("echo nope >&2; exit 2"), { CommandLine: "ls" });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ decision: "deny", reason: "nope" });
    });

    it("lets other failures of a before-tool hook through, as the agent does", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      const result = gravity(root, preTool("exit 1"), { CommandLine: "ls" });
      expect([result.status, result.stdout]).toEqual([0, ""]);
    });

    it("runs an after-edit hook for toolCall.args.Path inside the layer", () => {
      const root = setup({ "backend/x.py": "" }, hookRunnerPath("antigravity"));
      const spec: HookSpec = {
        event: "after-edit",
        layer: "backend",
        match: "*.py",
        format: "antigravity",
        command: "echo {file} > out.txt",
      };
      gravity(root, spec, { Path: join(root, "backend/x.py") });
      gravity(root, spec, { Path: join(root, "other/y.py") });
      expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("backend/x.py\n");
    });

    it("prints a deny when the runner itself fails inside a deny hook", () => {
      const root = setup({}, hookRunnerPath("antigravity"));
      // A malformed spec makes the deny check throw.
      const broken = { ...secrets, deny: "oops" } as unknown as HookSpec;
      const result = gravity(root, broken, { Path: join(root, ".env") });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ decision: "deny" });
    });
  });

  it("lets the action through when node is not on PATH", () => {
    const root = setup({}, hookRunnerPath("grok-build"));
    const bin = mkdtempSync(join(tmpdir(), "bin-"));
    symlinkSync(
      execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim(),
      join(bin, "git"),
    );
    const spec: HookSpec = { event: "deny-read", layer: ".", format: "cursor", deny: ["**/.env"] };
    const result = spawnSync("/bin/sh", ["-c", runnerCommand("grok-build", ".", spec, root)], {
      cwd: root,
      input: JSON.stringify({ file_path: join(root, ".env") }),
      env: { PATH: bin },
      encoding: "utf8",
    });
    expect([result.status, result.stdout]).toEqual([0, '{"permission":"allow"}']);
  });

  it("formats the file Cursor edited", () => {
    const root = setup({ "a.py": "" }, hookRunnerPath("grok-build"));
    const spec: HookSpec = {
      event: "after-edit",
      layer: ".",
      match: "*.py",
      command: "echo {file} > out.txt",
    };
    spawnSync("/bin/sh", ["-c", runnerCommand("grok-build", ".", spec, root)], {
      cwd: root,
      input: JSON.stringify({ hook_event_name: "afterFileEdit", file_path: join(root, "a.py") }),
      encoding: "utf8",
    });
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("a.py\n");
  });

  it("reads Hermes edit tools: a path or a patch", () => {
    const root = setup({ "a.md": "", "b.md": "" }, hookRunnerPath("hermes"));
    const spec: HookSpec = {
      event: "after-edit",
      layer: ".",
      match: "*.md",
      command: "echo {file} >> out.txt",
    };
    runDirect(root, spec, { cwd: root, tool_name: "write_file", tool_input: { path: "a.md" } });
    const patch = "*** Begin Patch\n*** Update File: b.md\n*** End Patch";
    runDirect(root, spec, { cwd: root, tool_name: "patch", tool_input: { mode: "patch", patch } });
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("a.md\nb.md\n");
  });
});
