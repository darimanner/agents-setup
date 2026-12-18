import { describe, expect, it } from "vitest";
import { parsePermissions } from "../src/core/formats/permissions.js";
import { discoverLayers } from "../src/core/layers.js";
import { loadLayers } from "../src/core/load.js";
import { DEFAULT_ALLOW, DEFAULT_DENY, isDenied, ruleSet } from "../src/core/permissions.js";
import { listRepoFiles } from "../src/core/repo.js";
import type { LayerContent, LayerPermissions } from "../src/core/types.js";
import { makeRepo, writeFiles } from "./helpers.js";

const layer = (path: string, permissions: Partial<LayerPermissions> = {}): LayerContent => ({
  meta: { path },
  rules: [],
  skills: [],
  agents: [],
  mcp: [],
  hooks: [],
  plugins: [],
  permissions: { deny: [], allow: [], ...permissions },
});

describe("parsePermissions", () => {
  it("reads deny and allow globs", () => {
    const { permissions, diagnostics } = parsePermissions(
      ".",
      ".agents/permissions.yaml",
      'read:\n  deny: ["secrets/**"]\n  allow: ["x.env"]\n',
    );
    expect(diagnostics).toEqual([]);
    expect(permissions).toEqual({ deny: ["secrets/**"], allow: ["x.env"] });
  });

  it("warns about an unknown key", () => {
    const { diagnostics } = parsePermissions(".", "p.yaml", "evn: 1\nread:\n  deyn: []\n");
    expect(diagnostics.map((d) => [d.level, d.message])).toEqual([
      ["warning", 'Unknown key "evn" is ignored (known: defaults, read)'],
      ["warning", 'read: unknown key "deyn" is ignored (known: deny, allow)'],
    ]);
  });

  it("rejects a deny that is not a list of strings", () => {
    const { permissions, diagnostics } = parsePermissions(".", "p.yaml", "read:\n  deny: .env\n");
    expect(diagnostics[0]).toMatchObject({
      level: "error",
      message: "read.deny must be a list of globs",
    });
    expect(permissions.deny).toEqual([]);
  });

  it("rejects braces, which agents and git read differently", () => {
    const { permissions, diagnostics } = parsePermissions(
      ".",
      "p.yaml",
      'read:\n  deny: ["{a,b}.txt"]\n',
    );
    expect(diagnostics[0]?.message).toBe(
      "read.deny: {a,b}.txt uses braces; write one glob per pattern instead",
    );
    expect(permissions.deny).toEqual([]);
  });

  it("reads a folder with a trailing slash as everything in it", () => {
    const { permissions } = parsePermissions(".", "p.yaml", 'read:\n  deny: ["secrets/"]\n');
    expect(permissions.deny).toEqual(["secrets/**"]);
  });

  it.each(["[ab].txt", "!keep.txt"])("rejects %s, which agents and git read differently", (g) => {
    const text = `read:\n  deny: ["${g}"]\n`;
    expect(parsePermissions(".", "p.yaml", text).diagnostics[0]?.message).toContain(g);
  });

  it("keeps defaults to the root layer", () => {
    const nested = parsePermissions("api", "api/.agents/permissions.yaml", "defaults: false\n");
    expect(nested.diagnostics[0]).toMatchObject({
      level: "error",
      message: "defaults belongs in the root layer",
    });
    expect(parsePermissions(".", "p.yaml", "defaults: false\n").permissions.defaults).toBe(false);
  });
});

describe("ruleSet", () => {
  it("is the built-in list when no layer has a file", () => {
    expect(ruleSet([layer(".")])).toEqual({ deny: [...DEFAULT_DENY], allow: [...DEFAULT_ALLOW] });
  });

  it("drops the built-in list when the root says defaults: false", () => {
    const rules = ruleSet([layer(".", { defaults: false, deny: ["**/secret.txt"] })]);
    expect(rules).toEqual({ deny: ["**/secret.txt"], allow: [] });
  });

  it("prefixes a nested layer's globs with its folder", () => {
    const rules = ruleSet([
      layer("."),
      layer("frontend", { deny: [".env.local"], allow: ["/x.env"] }),
    ]);
    expect(rules.deny.at(-1)).toBe("frontend/.env.local");
    expect(rules.allow.at(-1)).toBe("frontend/x.env");
  });
});

describe("isDenied", () => {
  const defaults = ruleSet([layer(".")]);

  it.each([".env", "api/.env.prod", "keys/id_ed25519", "x.local.env", ".local.env", "a/b/.npmrc"])(
    "denies %s by default",
    (path) => expect(isDenied(path, defaults)).toBe(true),
  );

  it.each([".env.example", "web/.env.sample", "README.md", "src/env.ts"])(
    "allows %s by default",
    (path) => expect(isDenied(path, defaults)).toBe(false),
  );

  it("opens a file an exception names", () => {
    const rules = ruleSet([layer(".", { allow: ["**/.local.env"] })]);
    expect(isDenied(".local.env", rules)).toBe(false);
    expect(isDenied(".env", rules)).toBe(true);
  });
});

describe("loading permissions", () => {
  it("reads the local file that git does not list", () => {
    const root = makeRepo({
      ".agents/permissions.yaml": 'read:\n  deny: ["**/secret.txt"]\n',
      ".git/info/exclude": ".agents/permissions.local.yaml\n",
    });
    writeFiles(root, { ".agents/permissions.local.yaml": 'read:\n  allow: ["**/.local.env"]\n' });
    const files = listRepoFiles(root);
    expect(files).not.toContain(".agents/permissions.local.yaml");

    const { contents, diagnostics } = loadLayers(root, files, discoverLayers(files));

    expect(diagnostics).toEqual([]);
    expect(contents[0]?.permissions).toEqual({
      deny: ["**/secret.txt"],
      allow: ["**/.local.env"],
    });
  });
});
