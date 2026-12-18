import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UnsafePathError } from "../src/core/apply.js";
import { sha256 } from "../src/core/stable.js";
import { followsBranch, type Template, TemplateError, updateSource } from "../src/core/template.js";
import {
  type Action,
  type Conflict,
  planUpdate,
  type RecordedTemplate,
} from "../src/core/template-update.js";
import { entryHash, templateEntries } from "../src/core/yaml-merge.js";
import { makeRepo, writeFiles } from "./helpers.js";

const template = (files: Record<string, string>): Template => ({
  meta: { name: "t" },
  files: Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, { data: Buffer.from(text), mode: 0o644 }]),
  ),
  skipped: [],
});

/** What a template wrote when it was applied: its files by the text it had then. */
const recorded = (applied: Record<string, string>, extra: Partial<RecordedTemplate> = {}) =>
  ({
    name: "t",
    source: "x",
    files: Object.fromEntries(Object.entries(applied).map(([p, text]) => [p, sha256(text)])),
    ...extra,
  }) satisfies RecordedTemplate;

const RULE = ".agents/rules/a.md";
const writeOf = (path: string, text: string) => ({
  kind: "write",
  path,
  data: Buffer.from(text),
  mode: 0o644,
});

/** As `recorded`, plus the entry hashes `add` and `init` write. */
const recordedWithEntries = (applied: Record<string, string>) => ({
  ...recorded(applied),
  entries: templateEntries(template(applied).files),
});

const MCP = ".agents/mcp.yaml";
const server = (name: string, url: string) => `  ${name}:\n    transport: http\n    url: ${url}\n`;
const mcp = (...servers: string[]) => `servers:\n${servers.join("")}`;
const editedText = (plan: { actions: Action[] }, path: string) => {
  const action = plan.actions.find((a) => a.kind === "edit" && a.path === path);
  return action?.kind === "edit" ? action.text : undefined;
};
const forcedText = (plan: { conflicts: Conflict[] }) => {
  const force = plan.conflicts.find((c) => c.force?.kind === "edit")?.force;
  return force?.kind === "edit" ? force.text : undefined;
};

describe("planUpdate: merged entries", () => {
  const old = mcp(server("docs", "https://a"));

  it("updates an entry the project has not touched and keeps its own text", () => {
    const project = `# ours\n${mcp(server("docs", "https://a"), "  # mine\n", server("mine", "https://m"))}`;
    const root = makeRepo({ [MCP]: project });
    const plan = planUpdate(
      root,
      recordedWithEntries({ [MCP]: old }),
      template({ [MCP]: mcp(server("docs", "https://b")) }),
    );
    expect(plan.conflicts).toEqual([]);
    const text = editedText(plan, MCP) ?? "";
    expect(text).toContain("url: https://b");
    expect(text).toContain("# ours\n");
    expect(text).toContain("  # mine\n");
    expect(text).toContain(server("mine", "https://m"));
    expect(plan.entries).toEqual({
      ".agents/mcp.yaml#docs": entryHash({ transport: "http", url: "https://b" }),
    });
  });

  it("reports an edited entry and lets --force overwrite it, while the rest is applied", () => {
    const root = makeRepo({ [MCP]: mcp(server("docs", "https://mine")) });
    const plan = planUpdate(
      root,
      recordedWithEntries({ [MCP]: old }),
      template({ [MCP]: mcp(server("docs", "https://b"), server("db", "https://d")) }),
    );
    expect(plan.conflicts).toMatchObject([
      { path: MCP, message: 'MCP server "docs": edited in the project' },
    ]);
    expect(editedText(plan, MCP)).toContain("db:");
    expect(editedText(plan, MCP)).toContain("url: https://mine");
    expect(forcedText(plan)).toContain("url: https://b");
    // The conflicted entry keeps the hash it had.
    expect(plan.entries[".agents/mcp.yaml#docs"]).toBe(
      entryHash({ transport: "http", url: "https://a" }),
    );
  });

  it("adds a new entry without touching the user's comments", () => {
    const project = `# header\n${mcp(server("docs", "https://a"))}# footer\n`;
    const root = makeRepo({ [MCP]: project });
    const plan = planUpdate(
      root,
      recordedWithEntries({ [MCP]: old }),
      template({ [MCP]: mcp(server("docs", "https://a"), server("db", "https://d")) }),
    );
    const text = editedText(plan, MCP) ?? "";
    expect(text.startsWith("# header\n")).toBe(true);
    expect(text).toContain("db:");
    expect(plan.conflicts).toEqual([]);
  });

  it("without recorded hashes (a 1.2 template) updates only what is identical or absent", () => {
    const root = makeRepo({ [MCP]: mcp(server("docs", "https://a")) });
    const plan = planUpdate(
      root,
      recorded({ [MCP]: old }),
      template({ [MCP]: mcp(server("docs", "https://b"), server("db", "https://d")) }),
    );
    expect(plan.conflicts).toMatchObject([
      { message: 'MCP server "docs": differs from the template\'s version' },
    ]);
    expect(editedText(plan, MCP)).toContain("db:");
    expect(editedText(plan, MCP)).toContain("url: https://a");
  });

  it("deletes an entry the template removed when unchanged, and keeps it when edited", () => {
    const both = mcp(server("docs", "https://a"), server("db", "https://d"));
    const unchanged = planUpdate(
      makeRepo({ [MCP]: both }),
      recordedWithEntries({ [MCP]: both }),
      template({ [MCP]: old }),
    );
    expect(editedText(unchanged, MCP)).not.toContain("db:");
    expect(unchanged.entries).not.toHaveProperty([".agents/mcp.yaml#db"]);
    const edited = planUpdate(
      makeRepo({ [MCP]: mcp(server("docs", "https://a"), server("db", "https://mine")) }),
      recordedWithEntries({ [MCP]: both }),
      template({ [MCP]: old }),
    );
    expect(edited.conflicts).toMatchObject([
      { message: 'MCP server "db": removed from the template but edited here' },
    ]);
    expect(editedText(edited, MCP)).toBeUndefined();
    expect(forcedText(edited)).not.toContain("db:");
  });

  it("keeps the hashes of an edited removed entry, so it is reported again, and drops them under forced", () => {
    const both = mcp(server("docs", "https://a"), server("db", "https://d"));
    const root = makeRepo({
      [MCP]: mcp(server("docs", "https://a"), server("db", "https://mine")),
    });
    const plan = planUpdate(root, recordedWithEntries({ [MCP]: both }), template({ [MCP]: old }));
    expect(plan.entries[".agents/mcp.yaml#db"]).toBe(
      entryHash({ transport: "http", url: "https://d" }),
    );
    expect(plan.forced.entries).not.toHaveProperty([".agents/mcp.yaml#db"]);
  });

  it("keeps a removed merged file recorded while one of its entries is in conflict", () => {
    const root = makeRepo({ [MCP]: mcp(server("docs", "https://mine")) });
    const plan = planUpdate(root, recordedWithEntries({ [MCP]: old }), template({ [RULE]: "x\n" }));
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.files[MCP]).toBe(sha256(old));
    expect(plan.forced.files).not.toHaveProperty([MCP]);
    expect(plan.forced.entries).toEqual({});
  });

  it("does not bring back an entry the project deleted", () => {
    const both = mcp(server("docs", "https://a"), server("db", "https://d"));
    const root = makeRepo({ [MCP]: old });
    const plan = planUpdate(
      root,
      recordedWithEntries({ [MCP]: both }),
      template({ [MCP]: mcp(server("docs", "https://a"), server("db", "https://d2")) }),
    );
    expect(plan.conflicts).toMatchObject([{ message: 'MCP server "db": deleted in the project' }]);
    expect(editedText(plan, MCP)).toBeUndefined();
    expect(forcedText(plan)).toContain("db:");
  });

  it("updates a plugin by agent and name", () => {
    const path = ".agents/plugins.yaml";
    const plugins = (marketplace: string) =>
      `plugins:\n  claude-code:\n    - name: mine\n    - name: sp\n      marketplace: ${marketplace}\n`;
    const root = makeRepo({ [path]: plugins("m1") });
    const plan = planUpdate(
      root,
      recordedWithEntries({
        [path]: "plugins:\n  claude-code:\n    - name: sp\n      marketplace: m1\n",
      }),
      template({ [path]: "plugins:\n  claude-code:\n    - name: sp\n      marketplace: m2\n" }),
    );
    expect(plan.conflicts).toEqual([]);
    expect(editedText(plan, path)).toBe(plugins("m2"));
  });

  it("reports a layout it cannot edit in place as one conflict for the file", () => {
    const root = makeRepo({ [MCP]: "servers: { docs: { transport: http, url: 'https://a' } }\n" });
    const plan = planUpdate(
      root,
      recordedWithEntries({ [MCP]: old }),
      template({ [MCP]: mcp(server("docs", "https://b")) }),
    );
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]?.message).toContain("cannot be edited in place");
    expect(plan.actions).toEqual([]);
  });
});

describe("planUpdate: plain files", () => {
  it("replaces a file the project has not touched", () => {
    const root = makeRepo({ [RULE]: "old\n" });
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({ [RULE]: "new\n" }));
    expect(plan.actions).toEqual([writeOf(RULE, "new\n")]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.files).toEqual({ [RULE]: sha256("new\n") });
  });

  it("leaves an edited file as a conflict, keeps its old hash, and offers the force action", () => {
    const root = makeRepo({ [RULE]: "mine\n" });
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({ [RULE]: "new\n" }));
    expect(plan.actions).toEqual([]);
    expect(plan.conflicts).toEqual([
      {
        path: RULE,
        message: "edited in the project, so the template's new version was not applied",
        current: "mine\n",
        incoming: "new\n",
        force: writeOf(RULE, "new\n"),
      },
    ]);
    expect(plan.files).toEqual({ [RULE]: sha256("old\n") });
  });

  it("records the incoming hashes under forced, for files and entries", () => {
    const root = makeRepo({ [RULE]: "mine\n", [MCP]: mcp(server("docs", "https://mine")) });
    const plan = planUpdate(
      root,
      recordedWithEntries({
        [RULE]: "old\n",
        [MCP]: mcp(server("docs", "https://a")),
      }),
      template({ [RULE]: "new\n", [MCP]: mcp(server("docs", "https://b")) }),
    );
    expect(plan.files[RULE]).toBe(sha256("old\n"));
    expect(plan.forced.files[RULE]).toBe(sha256("new\n"));
    expect(plan.entries[".agents/mcp.yaml#docs"]).toBe(
      entryHash({ transport: "http", url: "https://a" }),
    );
    expect(plan.forced.entries[".agents/mcp.yaml#docs"]).toBe(
      entryHash({ transport: "http", url: "https://b" }),
    );
  });

  it("does nothing for a file that already has the new content", () => {
    const root = makeRepo({ [RULE]: "new\n" });
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({ [RULE]: "new\n" }));
    expect([plan.actions, plan.conflicts]).toEqual([[], []]);
    expect(plan.files).toEqual({ [RULE]: sha256("new\n") });
    expect(plan.unchanged).toEqual([RULE]);
  });

  it("deletes a file the template removed when the project has not touched it", () => {
    const root = makeRepo({ [RULE]: "old\n" });
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({}));
    expect(plan.actions).toEqual([{ kind: "delete", path: RULE }]);
    expect(plan.files).toEqual({});
  });

  it("keeps an edited file the template removed, as a conflict that --force deletes", () => {
    const root = makeRepo({ [RULE]: "mine\n" });
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({}));
    expect(plan.actions).toEqual([]);
    expect(plan.conflicts).toMatchObject([
      {
        path: RULE,
        message: "removed from the template but edited here",
        force: { kind: "delete", path: RULE },
      },
    ]);
  });

  it("keeps the old hash of an edited removed file, so it is reported again, and drops it under forced", () => {
    const root = makeRepo({ [RULE]: "mine\n" });
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({}));
    expect(plan.files).toEqual({ [RULE]: sha256("old\n") });
    expect(plan.forced.files).toEqual({});
  });

  it("ignores a removed file that is already gone", () => {
    const root = makeRepo({});
    const plan = planUpdate(root, recorded({ [RULE]: "old\n" }), template({}));
    expect([plan.actions, plan.conflicts]).toEqual([[], []]);
  });

  it("writes a new template file, or reports other content already there", () => {
    const fresh = planUpdate(makeRepo({}), recorded({}), template({ [RULE]: "new\n" }));
    expect(fresh.actions).toEqual([writeOf(RULE, "new\n")]);
    const taken = planUpdate(
      makeRepo({ [RULE]: "mine\n" }),
      recorded({}),
      template({ [RULE]: "new\n" }),
    );
    expect(taken.actions).toEqual([]);
    expect(taken.conflicts).toMatchObject([{ path: RULE, message: "exists with other content" }]);
    expect(taken.files).toEqual({});
  });

  it("does not bring back a file the project deleted", () => {
    const plan = planUpdate(
      makeRepo({}),
      recorded({ [RULE]: "old\n" }),
      template({ [RULE]: "new\n" }),
    );
    expect(plan.actions).toEqual([]);
    expect(plan.conflicts).toMatchObject([{ path: RULE, message: "deleted in the project" }]);
    expect(plan.files).toEqual({ [RULE]: sha256("old\n") });
  });

  it("never replaces the project's AGENTS.md or layer.yaml", () => {
    const root = makeRepo({ "AGENTS.md": "mine\n", ".agents/layer.yaml": "description: mine\n" });
    const plan = planUpdate(
      root,
      recorded({}),
      template({ "AGENTS.md": "theirs\n", ".agents/layer.yaml": "description: theirs\n" }),
    );
    expect([plan.actions, plan.conflicts]).toEqual([[], []]);
    expect(plan.files).toEqual({});
  });

  it("writes an AGENTS.md the project does not have yet", () => {
    const plan = planUpdate(makeRepo({}), recorded({}), template({ "AGENTS.md": "theirs\n" }));
    expect(plan.actions).toEqual([writeOf("AGENTS.md", "theirs\n")]);
  });

  it("puts a template applied into a folder under that folder", () => {
    const root = makeRepo({ "web/.agents/rules/a.md": "old\n" });
    const plan = planUpdate(
      root,
      recorded({ [RULE]: "old\n" }, { into: "web" }),
      template({ [RULE]: "new\n" }),
    );
    expect(plan.actions).toEqual([writeOf(`web/${RULE}`, "new\n")]);
  });

  it("refuses a path whose parent folder links outside the project", () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-outside-")));
    mkdirSync(join(outside, "rules"));
    const root = makeRepo({});
    symlinkSync(outside, join(root, ".agents"));
    expect(() => planUpdate(root, recorded({}), template({ [RULE]: "new\n" }))).toThrow(
      UnsafePathError,
    );
  });
});

describe("updateSource", () => {
  it("swaps @ref and #ref and rejects a local folder", () => {
    expect(updateSource("gh:o/r", "v2")).toBe("gh:o/r@v2");
    expect(updateSource("gh:o/r/sub@v1", "v2")).toBe("gh:o/r/sub@v2");
    expect(updateSource("https://h/r.git", "v2")).toBe("https://h/r.git#v2");
    expect(updateSource("https://h/r.git#v1", "v2")).toBe("https://h/r.git#v2");
    expect(updateSource("gh:o/r@v1")).toBe("gh:o/r@v1");
    expect(() => updateSource("./tpl", "v2")).toThrow(TemplateError);
    expect(() => updateSource("./tpl", "v2")).toThrow("--ref needs a git source");
    expect(updateSource("./tpl")).toBe("./tpl");
  });
});

describe("followsBranch", () => {
  it("is true for no ref and for a branch, false for a tag and a commit", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-branch-")));
    writeFiles(dir, { "template.yaml": "name: t\n" });
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", env }).trim();
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one");
    git("tag", "v1");
    git("branch", "dev");
    const sha = git("rev-parse", "HEAD");
    const url = `file://${dir}`;
    expect(followsBranch(url)).toBe(true);
    expect(followsBranch(`${url}#main`)).toBe(true);
    expect(followsBranch(`${url}#dev`)).toBe(true);
    expect(followsBranch(`${url}#v1`)).toBe(false);
    expect(followsBranch(`${url}#${sha}`)).toBe(false);
    expect(followsBranch(dir)).toBe(false);
  });
});
