import { describe, expect, it } from "vitest";
import { entryHash, entryValues } from "../src/core/yaml-merge.js";

describe("entryValues", () => {
  it("lists servers, hooks and per-agent plugins under their full template path", () => {
    expect(
      entryValues(".agents/mcp.yaml", "servers:\n  docs: { transport: http, url: 'https://x' }\n"),
    ).toEqual({ ".agents/mcp.yaml#docs": { transport: "http", url: "https://x" } });
    expect(
      entryValues("web/.agents/hooks.yaml", "hooks:\n  fmt: { event: stop, command: ruff }\n"),
    ).toEqual({ "web/.agents/hooks.yaml#fmt": { event: "stop", command: "ruff" } });
    expect(
      entryValues(
        ".agents/plugins.yaml",
        "plugins:\n  claude-code:\n    - name: a\n      marketplace: m\n    - b\n",
      ),
    ).toEqual({
      ".agents/plugins.yaml#claude-code/a": { name: "a", marketplace: "m" },
      ".agents/plugins.yaml#claude-code/b": "b",
    });
  });

  it("gives nothing for text that is not a mapping of entries", () => {
    expect(entryValues(".agents/mcp.yaml", "servers: [")).toEqual({});
    expect(entryValues(".agents/mcp.yaml", "- a\n")).toEqual({});
    expect(entryValues(".agents/mcp.yaml", "")).toEqual({});
  });
});

describe("entryHash", () => {
  it("does not depend on key order", () => {
    expect(entryHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(
      entryHash({ b: [1, { d: 3, c: 2 }], a: 1 }),
    );
    expect(entryHash({ a: 1 })).not.toBe(entryHash({ a: 2 }));
  });
});
