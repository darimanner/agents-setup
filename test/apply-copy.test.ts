import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Windows without Developer Mode refuses symlinks with EPERM.
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const symlinkSync = () => {
    throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
  };
  return { ...fs, default: { ...fs, symlinkSync }, symlinkSync };
});

const { applyPlan } = await import("../src/core/apply.js");
const { makeRepo } = await import("./helpers.js");

const LINK = ".claude/skills/fmt";
const SOURCE = ".agents/skills/fmt";
const plan = (linked: boolean) => ({
  agent: "claude-code" as const,
  scopes: ["."],
  operations: linked
    ? [{ kind: "symlink" as const, path: LINK, target: "../../.agents/skills/fmt" }]
    : [],
  approvals: [],
  warnings: [],
});
const options = {
  approved: {},
  force: false,
  dryRun: false,
  tracked: new Set<string>(),
  contentHash: "h",
};

describe("links where symlinks are refused", () => {
  it("copies the folder, refreshes the copy on sync and removes it on uninstall", () => {
    const root = makeRepo({ [`${SOURCE}/SKILL.md`]: "v1\n" });
    const first = applyPlan(root, plan(true), undefined, options);
    expect(lstatSync(join(root, LINK)).isDirectory()).toBe(true);
    expect(readFileSync(join(root, LINK, "SKILL.md"), "utf8")).toBe("v1\n");
    expect(first.report.written).toEqual([LINK]);

    writeFileSync(join(root, SOURCE, "SKILL.md"), "v2\n");
    const second = applyPlan(root, plan(true), first.state, options);
    expect(readFileSync(join(root, LINK, "SKILL.md"), "utf8")).toBe("v2\n");
    expect(second.report.skipped).toEqual([]);

    const third = applyPlan(root, plan(false), second.state, options);
    expect(existsSync(join(root, LINK))).toBe(false);
    expect(third.report.removed).toEqual([LINK]);
  });

  it("keeps a copy the user changed", () => {
    const root = makeRepo({ [`${SOURCE}/SKILL.md`]: "v1\n" });
    const first = applyPlan(root, plan(true), undefined, options);
    writeFileSync(join(root, LINK, "SKILL.md"), "mine\n");
    const second = applyPlan(root, plan(false), first.state, options);
    expect(readFileSync(join(root, LINK, "SKILL.md"), "utf8")).toBe("mine\n");
    expect(second.report.skipped).toEqual([
      { path: LINK, reason: "changed since last sync; kept" },
    ]);
  });
});
