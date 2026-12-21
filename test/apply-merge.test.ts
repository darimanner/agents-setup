import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ApplyOptions, applyPlan, UnsafePathError } from "../src/core/apply.js";
import type { ApprovalItem, Operation, Plan } from "../src/core/plan.js";
import { makeRepo, writeFiles } from "./helpers.js";

function plan(operations: Operation[], approvals: ApprovalItem[] = []): Plan {
  return { agent: "claude-code", scopes: ["."], operations, approvals, warnings: [] };
}

function options(partial: Partial<ApplyOptions> = {}): ApplyOptions {
  return {
    approved: {},
    force: false,
    dryRun: false,
    tracked: new Set(),
    contentHash: "h",
    ...partial,
  };
}

const key = (path: string, k: string[], value: unknown): Operation => ({
  kind: "merge-json",
  path,
  key: k,
  value,
});
const item = (path: string, k: string[], id: string, value: unknown): Operation => ({
  kind: "merge-json-item",
  path,
  key: k,
  id,
  value,
});
const json = (root: string, path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
const raw = (root: string, path: string) => readFileSync(join(root, path), "utf8");

const CONTEXT7 = { type: "http", url: "https://mcp.context7.com/mcp" };

describe("merge-json keys", () => {
  it("creates the file with only owned keys", () => {
    const root = makeRepo({});
    const { state, report } = applyPlan(
      root,
      plan([key(".mcp.json", ["mcpServers", "context7"], CONTEXT7)]),
      undefined,
      options(),
    );
    expect(json(root, ".mcp.json")).toEqual({ mcpServers: { context7: CONTEXT7 } });
    expect(raw(root, ".mcp.json").endsWith("}\n")).toBe(true);
    expect(state.merged[".mcp.json"]?.created).toBe(true);
    expect(report.written).toEqual([".mcp.json"]);
  });

  it("merges into an existing file keeping the user's keys and order", () => {
    const root = makeRepo({
      ".mcp.json": '{"a": 1, "mcpServers": {"mine": {"command": "x"}}, "z": 2}',
    });
    const { state } = applyPlan(
      root,
      plan([key(".mcp.json", ["mcpServers", "context7"], CONTEXT7)]),
      undefined,
      options(),
    );
    const doc = json(root, ".mcp.json");
    expect(Object.keys(doc)).toEqual(["a", "mcpServers", "z"]);
    expect(Object.keys(doc.mcpServers)).toEqual(["mine", "context7"]);
    expect(state.merged[".mcp.json"]?.created).toBe(false);
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["an array root", "[1, 2]"],
  ])("leaves %s untouched and reports it", (_label, content) => {
    const root = makeRepo({ ".mcp.json": content });
    const { report } = applyPlan(
      root,
      plan([key(".mcp.json", ["mcpServers", "context7"], CONTEXT7)]),
      undefined,
      options(),
    );
    expect(raw(root, ".mcp.json")).toBe(content);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toContain(".mcp.json");
  });

  it("does not take over a key the user already set", () => {
    const root = makeRepo({ ".mcp.json": '{"mcpServers": {"context7": {"url": "mine"}}}' });
    const { report } = applyPlan(
      root,
      plan([key(".mcp.json", ["mcpServers", "context7"], CONTEXT7)]),
      undefined,
      options(),
    );
    expect(json(root, ".mcp.json").mcpServers.context7).toEqual({ url: "mine" });
    expect(report.skipped[0]?.reason).toBe("exists and was not created by agents-setup");
  });

  it("keeps an owned key the user changed unless forced", () => {
    const root = makeRepo({});
    const op = key(".mcp.json", ["mcpServers", "context7"], CONTEXT7);
    const first = applyPlan(root, plan([op]), undefined, options());
    writeFiles(root, { ".mcp.json": '{"mcpServers": {"context7": {"url": "edited"}}}' });
    const kept = applyPlan(root, plan([op]), first.state, options());
    expect(json(root, ".mcp.json").mcpServers.context7).toEqual({ url: "edited" });
    expect(kept.report.skipped[0]?.reason).toBe("modified since last sync");
    applyPlan(root, plan([op]), kept.state, options({ force: true }));
    expect(json(root, ".mcp.json").mcpServers.context7).toEqual(CONTEXT7);
  });

  it("removes owned keys no longer planned and deletes a created file once empty", () => {
    const root = makeRepo({});
    const first = applyPlan(
      root,
      plan([key(".mcp.json", ["mcpServers", "context7"], CONTEXT7)]),
      undefined,
      options(),
    );
    const { report, state } = applyPlan(root, plan([]), first.state, options());
    expect(existsSync(join(root, ".mcp.json"))).toBe(false);
    expect(report.removed).toEqual([".mcp.json"]);
    expect(state.merged).toEqual({});
  });

  it("removes only its keys from a file the user owns", () => {
    const root = makeRepo({ ".mcp.json": '{"mcpServers": {"mine": {"command": "x"}}}' });
    const first = applyPlan(
      root,
      plan([key(".mcp.json", ["mcpServers", "context7"], CONTEXT7)]),
      undefined,
      options(),
    );
    applyPlan(root, plan([]), first.state, options());
    expect(json(root, ".mcp.json")).toEqual({ mcpServers: { mine: { command: "x" } } });
  });

  it("keeps an empty map the user wrote when removing its key", () => {
    const mine = '{\n  "a": 1,\n  "hooks": {}\n}\n';
    const root = makeRepo({ "hooks.json": mine });
    const first = applyPlan(
      root,
      plan([item("hooks.json", ["hooks", "stop"], "x", { command: "x" })]),
      undefined,
      options(),
    );
    expect(json(root, "hooks.json").hooks.stop).toEqual([{ command: "x" }]);
    applyPlan(root, plan([]), first.state, options());
    expect(raw(root, "hooks.json")).toBe(mine);
  });

  it("still prunes a parent it created", () => {
    const root = makeRepo({ "hooks.json": '{"a": 1}' });
    const first = applyPlan(
      root,
      plan([key("hooks.json", ["hooks", "stop", "x"], { command: "x" })]),
      undefined,
      options(),
    );
    applyPlan(root, plan([]), first.state, options());
    expect(json(root, "hooks.json")).toEqual({ a: 1 });
  });

  it("prunes every emptied parent for a state recorded before parents were tracked", () => {
    const root = makeRepo({ "hooks.json": '{"a": 1, "hooks": {}}' });
    const first = applyPlan(
      root,
      plan([key("hooks.json", ["hooks", "stop"], { command: "x" })]),
      undefined,
      options(),
    );
    const record = first.state.merged["hooks.json"];
    if (record) delete record.parents;
    applyPlan(root, plan([]), first.state, options());
    expect(json(root, "hooks.json")).toEqual({ a: 1 });
  });

  it("holds unapproved merge operations", () => {
    const root = makeRepo({});
    const approval: ApprovalItem = {
      id: "mcp:.:context7",
      kind: "mcp",
      layer: ".",
      name: "context7",
      fingerprint: "f",
      definition: {},
    };
    const op = { ...key(".mcp.json", ["mcpServers", "context7"], CONTEXT7), approval: approval.id };
    const { report } = applyPlan(root, plan([op], [approval]), undefined, options());
    expect(existsSync(join(root, ".mcp.json"))).toBe(false);
    expect(report.pending).toEqual([approval]);
  });
});

describe("merge-json array items", () => {
  const settings = ".claude/settings.local.json";
  const hooksKey = ["hooks", "PreToolUse"];
  const mine = { matcher: "Bash", hooks: [{ type: "command", command: "mine.sh" }] };
  const ours = (command: string) => ({
    matcher: "Read",
    hooks: [{ type: "command", command }],
  });

  it("appends after the user's items without duplicating on the next sync", () => {
    const root = makeRepo({ [settings]: JSON.stringify({ hooks: { PreToolUse: [mine] } }) });
    const op = item(settings, hooksKey, "guard", ours("guard.sh"));
    const first = applyPlan(root, plan([op]), undefined, options());
    applyPlan(root, plan([op]), first.state, options());
    expect(json(root, settings).hooks.PreToolUse).toEqual([mine, ours("guard.sh")]);
  });

  it("replaces a changed owned item in place", () => {
    const root = makeRepo({});
    const first = applyPlan(
      root,
      plan([
        item(settings, hooksKey, "guard", ours("v1.sh")),
        item(settings, hooksKey, "fmt", ours("fmt.sh")),
      ]),
      undefined,
      options(),
    );
    writeFiles(root, {
      [settings]: JSON.stringify({
        hooks: { PreToolUse: [...json(root, settings).hooks.PreToolUse, mine] },
      }),
    });
    applyPlan(
      root,
      plan([
        item(settings, hooksKey, "guard", ours("v2.sh")),
        item(settings, hooksKey, "fmt", ours("fmt.sh")),
      ]),
      first.state,
      options(),
    );
    expect(json(root, settings).hooks.PreToolUse).toEqual([ours("v2.sh"), ours("fmt.sh"), mine]);
  });

  it("removes only its own item", () => {
    const root = makeRepo({ [settings]: JSON.stringify({ hooks: { PreToolUse: [mine] } }) });
    const first = applyPlan(
      root,
      plan([item(settings, hooksKey, "guard", ours("g.sh"))]),
      undefined,
      options(),
    );
    applyPlan(root, plan([]), first.state, options());
    expect(json(root, settings)).toEqual({ hooks: { PreToolUse: [mine] } });
  });

  it("owns string items", () => {
    const root = makeRepo({ [settings]: '{"enabledMcpjsonServers": ["mine"]}' });
    const op = item(settings, ["enabledMcpjsonServers"], "context7", "context7");
    const first = applyPlan(root, plan([op]), undefined, options());
    expect(json(root, settings).enabledMcpjsonServers).toEqual(["mine", "context7"]);
    applyPlan(root, plan([]), first.state, options());
    expect(json(root, settings).enabledMcpjsonServers).toEqual(["mine"]);
  });

  it("reports a key that holds something other than an array", () => {
    const root = makeRepo({ [settings]: '{"enabledMcpjsonServers": "all"}' });
    const { report } = applyPlan(
      root,
      plan([item(settings, ["enabledMcpjsonServers"], "c", "c")]),
      undefined,
      options(),
    );
    expect(json(root, settings).enabledMcpjsonServers).toBe("all");
    expect(report.errors[0]).toContain("enabledMcpjsonServers");
  });
});

describe("merged TOML files", () => {
  const CONFIG = ".codex/config.toml";
  const docs = key(CONFIG, ["mcp_servers", "docs"], { url: "https://x.dev/mcp" });
  const hook = item(CONFIG, ["hooks", "Stop"], "a", { hooks: [{ type: "command", command: "x" }] });

  it("creates, updates and removes a file it owns", () => {
    const root = makeRepo({});
    const first = applyPlan(root, plan([docs, hook]), undefined, options());
    expect(raw(root, CONFIG)).toBe(
      '[mcp_servers.docs]\nurl = "https://x.dev/mcp"\n\n[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ntype = "command"\ncommand = "x"\n',
    );
    const changed = key(CONFIG, ["mcp_servers", "docs"], { url: "https://y.dev/mcp" });
    const second = applyPlan(root, plan([changed]), first.state, options());
    expect(raw(root, CONFIG)).toBe('[mcp_servers.docs]\nurl = "https://y.dev/mcp"\n');
    applyPlan(root, plan([]), second.state, options());
    expect(existsSync(join(root, CONFIG))).toBe(false);
  });

  it("leaves a TOML file it did not create untouched", () => {
    const mine = '# my settings\nmodel = "x"\n';
    const root = makeRepo({ [CONFIG]: mine });
    const { state, report } = applyPlan(root, plan([docs]), undefined, options());
    expect(raw(root, CONFIG)).toBe(mine);
    expect(state.merged[CONFIG]).toBeUndefined();
    expect(report.skipped[0]?.reason).toContain("only edits TOML files it created");
  });

  // Kimi Code reads hooks only from a global config.toml that the user and other tools own.
  describe("top-level array items in a TOML file it did not create", () => {
    const KIMI = ".kimi/config.toml";
    const MINE = [
      'default_model = "k2" # mine',
      "",
      "# >>> other-tool hooks >>>",
      "[[hooks]]",
      'event = "Stop"',
      'command = "notify"',
      "# <<< other-tool hooks <<<",
      "",
      "[ui]",
      'theme = "dark"',
      "",
    ].join("\n");
    const hookItem = (id: string, command: string) =>
      item(KIMI, ["hooks"], id, { event: "PreToolUse", command, timeout: 60 });

    it("are appended, replaced and removed as text, leaving the rest as it was", () => {
      const root = makeRepo({ [KIMI]: MINE });
      const first = applyPlan(root, plan([hookItem("a", "one")]), undefined, options());
      const added = raw(root, KIMI);
      expect(added.startsWith(MINE)).toBe(true);
      expect(added.slice(MINE.length)).toMatch(
        /^\n# managed by agents-setup for .+\n\[\[hooks\]\]\nevent = "PreToolUse"\ncommand = "one"\ntimeout = 60\n$/,
      );
      const second = applyPlan(root, plan([hookItem("a", "two")]), first.state, options());
      expect(raw(root, KIMI)).toBe(added.replace('"one"', '"two"'));
      applyPlan(root, plan([]), second.state, options());
      expect(raw(root, KIMI)).toBe(MINE);
    });

    it("leave a file whose array is inline untouched", () => {
      const inline = 'hooks = [{ event = "Stop", command = "notify" }]\n';
      const root = makeRepo({ [KIMI]: inline });
      const { report } = applyPlan(root, plan([hookItem("a", "one")]), undefined, options());
      expect(raw(root, KIMI)).toBe(inline);
      expect(report.errors[0]).toContain("cannot edit in place");
    });

    it("keep the comments added to a global file agents-setup created", () => {
      const root = makeRepo({});
      const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-kimi-")));
      const file = join(home, "config.toml");
      const opts = options({ external: [file] });
      const hook = (command: string) =>
        item(file, ["hooks"], "a", { event: "Stop", command, timeout: 60 });
      const first = applyPlan(root, plan([hook("one")]), undefined, opts);
      const mine = `# my settings\ndefault_model = "k2" # keep\n\n${readFileSync(file, "utf8")}`;
      writeFileSync(file, mine);
      const second = applyPlan(root, plan([hook("two")]), first.state, opts);
      expect(readFileSync(file, "utf8")).toBe(mine.replace('"one"', '"two"'));
      applyPlan(root, plan([]), second.state, opts);
      expect(readFileSync(file, "utf8")).toBe('# my settings\ndefault_model = "k2" # keep\n');
    });

    it("remove a global file it created once nothing is left in it", () => {
      const root = makeRepo({});
      const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-kimi-")));
      const file = join(home, "config.toml");
      const opts = options({ external: [file] });
      const value = { event: "Stop", command: "one", timeout: 60 };
      const first = applyPlan(root, plan([item(file, ["hooks"], "a", value)]), undefined, opts);
      applyPlan(root, plan([]), first.state, opts);
      expect(existsSync(file)).toBe(false);
    });

    it("count headers with CRLF, comments or quoted names, so their items come off again", () => {
      for (const mine of [
        '[[hooks]] # other tool\r\nevent = "Stop"\r\ncommand = "x"\r\n',
        '[["hooks"]]\nevent = "Stop"\ncommand = "x"\n',
      ]) {
        const root = makeRepo({ [KIMI]: mine });
        const first = applyPlan(root, plan([hookItem("a", "one")]), undefined, options());
        expect(raw(root, KIMI)).toContain('command = "one"');
        // The added lines keep the file's line ending.
        if (mine.includes("\r")) expect(raw(root, KIMI)).not.toMatch(/[^\r]\n/);
        applyPlan(root, plan([]), first.state, options());
        expect(raw(root, KIMI)).toBe(mine);
      }
    });

    it("refuse a file whose headers it cannot count, even to append", () => {
      const mine = "[[hooks]]\nevent = \"Stop\"\ncommand = '''\n[[hooks]]\n'''\n";
      const root = makeRepo({ [KIMI]: mine });
      const { report } = applyPlan(root, plan([hookItem("a", "one")]), undefined, options());
      expect(raw(root, KIMI)).toBe(mine);
      expect(report.errors[0]).toContain("cannot edit in place");
    });

    it("still skip owned keys there", () => {
      const root = makeRepo({ [KIMI]: MINE });
      const { report } = applyPlan(root, plan([key(KIMI, ["ui", "x"], 1)]), undefined, options());
      expect(raw(root, KIMI)).toBe(MINE);
      expect(report.skipped[0]?.reason).toContain("only edits TOML files it created");
    });
  });
});

describe("a YAML config outside the repo", () => {
  const MINE = [
    "# my Hermes settings",
    "model: hermes-4 # the one I like",
    "mcp_servers:",
    "  mine:",
    "    command: my-mcp",
    "hooks:",
    "  pre_tool_call:",
    "    - command: my-guard",
    "",
  ].join("\n");

  function setup() {
    const root = makeRepo({});
    const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-hermes-")));
    const file = join(home, "config.yaml");
    writeFileSync(file, MINE);
    const ops = [
      key(file, ["mcp_servers", "docs"], { url: "https://x.dev/mcp" }),
      item(file, ["hooks", "pre_tool_call"], "a", { matcher: "terminal", command: "guard" }),
    ];
    return { root, home, file, ops };
  }

  it("merges owned entries, keeping comments and marking them", () => {
    const { root, file, ops } = setup();
    applyPlan(root, plan(ops), undefined, options({ external: [file] }));
    const text = readFileSync(file, "utf8");
    expect(text).toContain("# my Hermes settings\nmodel: hermes-4 # the one I like\n");
    expect(text).toContain(
      `  # managed by agents-setup for ${root}\n  docs:\n    url: https://x.dev/mcp`,
    );
    expect(text).toContain(
      `    - command: my-guard\n    # managed by agents-setup for ${root}\n    - matcher: terminal\n      command: guard\n`,
    );
  });

  it("backs it up, and an empty plan restores it exactly", () => {
    const { root, file, ops } = setup();
    const { state } = applyPlan(root, plan(ops), undefined, options({ external: [file] }));
    const backups = readdirSync(join(root, ".agents/.state/backup"), { recursive: true });
    expect(backups.some((p) => String(p).endsWith("config.yaml"))).toBe(true);
    applyPlan(root, plan([]), state, options({ external: [file] }));
    expect(readFileSync(file, "utf8")).toBe(MINE);
  });

  it("keeps the user's empty hooks: {} on uninstall", () => {
    const root = makeRepo({});
    const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-hermes-")));
    const file = join(home, "config.yaml");
    const mine = "model: hermes-4\nhooks: {}\n";
    writeFileSync(file, mine);
    const op = item(file, ["hooks", "on_session_start"], "a", { command: "sync" });
    const { state } = applyPlan(root, plan([op]), undefined, options({ external: [file] }));
    expect(readFileSync(file, "utf8")).toContain("command: sync");
    applyPlan(root, plan([]), state, options({ external: [file] }));
    expect(readFileSync(file, "utf8")).toBe(mine);
  });

  it("writes through a link instead of replacing it", () => {
    const { root, home, file, ops } = setup();
    const link = join(home, "linked.yaml");
    symlinkSync(file, link);
    const linked = ops.map((op) => ({ ...op, path: link }));
    applyPlan(root, plan(linked), undefined, options({ external: [link] }));
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("docs:");
  });

  it("refuses an absolute path the adapter did not declare", () => {
    const { root, ops } = setup();
    expect(() => applyPlan(root, plan(ops), undefined, options())).toThrow(UnsafePathError);
  });
});
