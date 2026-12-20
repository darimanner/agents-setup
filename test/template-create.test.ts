import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { run } from "../src/cli.js";
import { makeRepo, windows } from "./helpers.js";

const tempDir = () => realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-tpl-")));

async function exec(cwd: string, ...argv: string[]) {
  const out = { stdout: "", stderr: "" };
  const io = {
    stdout: (s: string) => {
      out.stdout += s;
    },
    stderr: (s: string) => {
      out.stderr += s;
    },
  };
  const code = await run(argv, io, cwd);
  return { code, ...out };
}

const read = (root: string, path: string) => readFileSync(join(root, path), "utf8");

const PROJECT = {
  "AGENTS.md": "# Project\n",
  "README.md": "# Not exported\n",
  "src/index.ts": "export {};\n",
  "docs/AGENTS.md": "# Not a layer\n",
  ".agents/rules/style.md": "- Small functions.\n",
  ".agents/skills/release/SKILL.md": "---\nname: release\ndescription: Release\n---\n",
  ".agents/skills/release/run.sh": "#!/bin/sh\necho release\n",
  ".agents/manifest.yaml": "version: 1\n",
  ".agents/.state/claude-code.json": "{}\n",
  "frontend/AGENTS.md": "# Frontend\n",
  "frontend/.agents/rules/ui.md": "- Use the design system.\n",
};

function makeProject(files: Record<string, string> = PROJECT): string {
  const root = makeRepo(files);
  if (files === PROJECT) chmodSync(join(root, ".agents/skills/release/run.sh"), 0o755);
  return root;
}

describe("template create", () => {
  it("exports the root layer and the layers under it", async () => {
    const root = makeProject();
    symlinkSync("style.md", join(root, ".agents/rules/link.md"));
    const out = join(tempDir(), "web-team");

    const result = await exec(root, "template", "create", out);

    expect(result.code).toBe(0);
    expect(read(out, "AGENTS.md")).toBe("# Project\n");
    expect(read(out, ".agents/rules/style.md")).toBe("- Small functions.\n");
    expect(read(out, "frontend/.agents/rules/ui.md")).toBe("- Use the design system.\n");
    // Windows has no executable bit.
    if (!windows) {
      expect(statSync(join(out, ".agents/skills/release/run.sh")).mode & 0o777).toBe(0o755);
    }
    expect(parse(read(out, "template.yaml"))).toEqual({ name: "web-team", version: "0.1.0" });
    for (const path of ["README.md", "src", "docs", ".agents/manifest.yaml", ".agents/.state"]) {
      expect(existsSync(join(out, path))).toBe(false);
    }
    expect(existsSync(join(out, ".agents/rules/link.md"))).toBe(false);
    expect(result.stdout).toContain("skip .agents/rules/link.md: not a regular file");
  });

  it("makes the chosen layer the template's root", async () => {
    const root = makeProject();
    const out = join(tempDir(), "ui");

    const result = await exec(root, "template", "create", out, "--layer", "frontend/");

    expect(result.code).toBe(0);
    expect(readdirSync(out).sort()).toEqual([".agents", "AGENTS.md", "template.yaml"]);
    expect(read(out, "AGENTS.md")).toBe("# Frontend\n");
    expect(read(out, ".agents/rules/ui.md")).toBe("- Use the design system.\n");
  });

  it("creates a template that init can apply", async () => {
    const root = makeProject();
    const out = join(tempDir(), "web-team");
    await exec(root, "template", "create", out);
    const project = tempDir();

    const result = await exec(project, "init", "--template", out);

    expect(result.code).toBe(0);
    expect(read(project, "frontend/AGENTS.md")).toBe("# Frontend\n");
    expect(parse(read(project, ".agents/manifest.yaml")).templates[0]).toMatchObject({
      name: "web-team",
      version: "0.1.0",
    });
  });

  it("writes nothing in a dry run", async () => {
    const out = join(tempDir(), "web-team");

    const result = await exec(makeProject(), "template", "create", out, "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("would write .agents/rules/style.md");
    expect(existsSync(out)).toBe(false);
  });

  it("refuses a folder that is not empty", async () => {
    const out = tempDir();
    mkdirSync(join(out, "keep"));

    const result = await exec(makeProject(), "template", "create", out);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("must be a new or empty folder");
    expect(readdirSync(out)).toEqual(["keep"]);
  });

  it("refuses a layer that does not exist", async () => {
    const out = join(tempDir(), "x");

    const result = await exec(makeProject(), "template", "create", out, "--layer", "api");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unknown layer: api. Layers: ., frontend");
  });

  it("refuses layers with errors, such as a token in plain text", async () => {
    const root = makeProject({
      ...PROJECT,
      ".agents/mcp.yaml":
        "servers:\n  a: { transport: stdio, command: x, env: { API_KEY: sk-live-0123456789abcdefghij } }\n",
    });
    const out = join(tempDir(), "web-team");

    const result = await exec(root, "template", "create", out);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(".agents/mcp.yaml: error:");
    expect(existsSync(out)).toBe(false);
  });

  it("refuses a layer with nothing to export", async () => {
    const out = join(tempDir(), "x");

    const result = await exec(makeRepo({ "src/a.ts": "" }), "template", "create", out);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("has no AGENTS.md or .agents/ files");
  });

  it("explains its usage", async () => {
    const result = await exec(makeProject(), "template", "export");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Usage: agents-setup template create <out-dir>");
  });
});
