import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  emptyState,
  InvalidStateError,
  migrateLegacyState,
  readState,
  writeState,
} from "../src/core/state.js";
import { makeRepo } from "./helpers.js";

describe("state", () => {
  it("round-trips", () => {
    const root = makeRepo({});
    const state = {
      ...emptyState("claude-code"),
      scopes: [".", "frontend"],
      contentHash: "abc",
      files: { ".claude/rules/agents-setup/a.md": { hash: "h1" } },
      approved: { "mcp:.:db": "f1" },
    };
    writeState(root, state);
    expect(readState(root, "claude-code")).toEqual(state);
  });

  it("is undefined when missing", () => {
    expect(readState(makeRepo({}), "codex")).toBeUndefined();
  });

  it("throws on a corrupt file", () => {
    const root = makeRepo({});
    mkdirSync(join(root, ".agents", ".state"), { recursive: true });
    writeFileSync(join(root, ".agents", ".state", "opencode.json"), "{not json");
    expect(() => readState(root, "opencode")).toThrow(InvalidStateError);
  });

  it("throws on a file of another shape", () => {
    const root = makeRepo({});
    mkdirSync(join(root, ".agents", ".state"), { recursive: true });
    writeFileSync(join(root, ".agents", ".state", "opencode.json"), '{"version": 9}');
    expect(() => readState(root, "opencode")).toThrow(InvalidStateError);
  });
});

describe("migrateLegacyState", () => {
  const STATE = ".agents/.state";
  const legacy = (files: Record<string, { hash: string }> = {}) =>
    `${JSON.stringify({ ...emptyState("grok-build"), agent: "cursor", files, approved: { "mcp:.:db": "f" } })}\n`;

  it("moves cursor.json to grok-build.json and its exclude block", () => {
    const root = makeRepo({
      [`${STATE}/cursor.json`]: legacy({ ".cursor/mcp.json": { hash: "h" } }),
    });
    writeFileSync(
      join(root, ".git/info/exclude"),
      "# mine\n# >>> agents-setup cursor\n/.agents/.state/\n/.cursor/mcp.json\n# <<< agents-setup cursor\n",
    );
    expect(migrateLegacyState(root)).toBeUndefined();
    expect(existsSync(join(root, STATE, "cursor.json"))).toBe(false);
    const state = readState(root, "grok-build");
    expect(state?.agent).toBe("grok-build");
    expect(state?.approved).toEqual({ "mcp:.:db": "f" });
    const exclude = readFileSync(join(root, ".git/info/exclude"), "utf8");
    expect(exclude).not.toContain("agents-setup cursor");
    expect(exclude).toContain("# >>> agents-setup grok-build");
    expect(exclude).toContain("/.cursor/mcp.json");
    expect(exclude.startsWith("# mine\n")).toBe(true);
    // A second call has nothing left to do.
    expect(migrateLegacyState(root)).toBeUndefined();
    expect(readState(root, "grok-build")).toEqual(state);
  });

  it("changes nothing when both state files exist, and names both", () => {
    const newer = `${JSON.stringify(emptyState("grok-build"))}\n`;
    const root = makeRepo({
      [`${STATE}/cursor.json`]: legacy(),
      [`${STATE}/grok-build.json`]: newer,
    });
    const warning = migrateLegacyState(root);
    expect(warning).toContain(`${STATE}/cursor.json`);
    expect(warning).toContain(`${STATE}/grok-build.json`);
    // Deleting a state file by hand orphans its files; an uninstall removes them.
    expect(warning).toContain("agents-setup uninstall --agent grok-build");
    expect(warning).toContain("npx agents-setup@1.1.0 uninstall --agent cursor");
    expect(readFileSync(join(root, STATE, "cursor.json"), "utf8")).toBe(legacy());
    expect(readFileSync(join(root, STATE, "grok-build.json"), "utf8")).toBe(newer);
  });

  it("leaves an unreadable cursor.json and says so", () => {
    const root = makeRepo({ [`${STATE}/cursor.json`]: "{broken" });
    expect(migrateLegacyState(root)).toContain(`${STATE}/cursor.json`);
    expect(existsSync(join(root, STATE, "cursor.json"))).toBe(true);
  });
});
