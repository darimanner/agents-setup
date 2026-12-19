import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const json = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

describe("Claude Code plugin", () => {
  it("plugin.json carries the package version and description", () => {
    const pkg = json("package.json");
    const plugin = json(".claude-plugin/plugin.json");
    expect(plugin).toMatchObject({
      name: "agents-setup",
      version: pkg.version,
      description: pkg.description,
      license: "MIT",
      homepage: pkg.homepage,
    });
    expect(plugin.author.name).toBe(pkg.author);
  });

  it("the marketplace lists exactly one plugin named agents-setup with source ./", () => {
    const market = json(".claude-plugin/marketplace.json");
    expect(market.name).toBe("agents-setup");
    expect(market.plugins).toHaveLength(1);
    expect(market.plugins[0]).toMatchObject({ name: "agents-setup", source: "./" });
  });

  it("the repo root has no component folders Claude Code would load as part of the plugin", () => {
    for (const stray of ["commands", "agents", "hooks", ".mcp.json"]) {
      expect(existsSync(join(ROOT, stray)), stray).toBe(false);
    }
  });

  it("the plugin's skill is the one the npm package ships", () => {
    expect(existsSync(join(ROOT, "skills/agents-setup/SKILL.md"))).toBe(true);
  });
});
