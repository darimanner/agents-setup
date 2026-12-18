import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UnsafePathError } from "../src/core/apply.js";
import { sha256 } from "../src/core/stable.js";
import type { Template } from "../src/core/template.js";
import { planUpdate, type RecordedTemplate } from "../src/core/template-update.js";
import { makeRepo } from "./helpers.js";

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
