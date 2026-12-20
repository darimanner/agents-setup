import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { run } from "../src/cli.js";
import { parsePermissions } from "../src/core/formats/permissions.js";
import { sha256, stableStringify } from "../src/core/stable.js";
import { copied, parseGitSource } from "../src/core/template.js";
import { VERSION } from "../src/version.js";
import { windows, writeFiles } from "./helpers.js";

const SKILL = readFileSync(join(import.meta.dirname, "../skills/agents-setup/SKILL.md"), "utf8");

const tempDir = () => realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-init-")));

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
const manifest = (root: string) => parse(read(root, ".agents/manifest.yaml"));

const TEMPLATE = {
  "template.yaml": "name: python-backend\nversion: 0.2.0\n",
  "README.md": "# Not copied\n",
  "AGENTS.md": "# Backend\n",
  ".agents/rules/style.md": "- Ruff.\n",
  ".agents/skills/release/SKILL.md": "---\nname: release\ndescription: Release\n---\n",
  ".agents/skills/release/run.sh": "#!/bin/sh\necho release\n",
  ".agents/manifest.yaml": "version: 1\n",
  ".agents/.state/claude-code.json": "{}\n",
  "api/AGENTS.md": "# API\n",
  "api/.agents/mcp.yaml": "servers: {}\n",
};

function makeTemplate(files: Record<string, string> = TEMPLATE): string {
  const dir = tempDir();
  writeFiles(dir, files);
  if (files === TEMPLATE) chmodSync(join(dir, ".agents/skills/release/run.sh"), 0o755);
  return dir;
}

describe("init entry hashes", () => {
  it("records a hash per merged entry of a custom template", async () => {
    const template = makeTemplate({
      "template.yaml": "name: t\n",
      ".agents/mcp.yaml": "servers:\n  docs: { transport: http, url: 'https://x' }\n",
      ".agents/rules/r.md": "x\n",
    });
    const root = tempDir();
    expect((await exec(root, "init", "--template", template)).code).toBe(0);
    const [entry] = manifest(root).templates;
    expect(entry.entries).toEqual({
      ".agents/mcp.yaml#docs": sha256(stableStringify({ transport: "http", url: "https://x" })),
    });
  });

  it("writes no entries key when the template has no merged files", async () => {
    const root = tempDir();
    expect((await exec(root, "init", "--template", makeTemplate())).code).toBe(0);
    expect(manifest(root).templates[0]).not.toHaveProperty("entries");
  });
});

describe("init with the default template", () => {
  it("writes the skeleton, the skill, the manifest and the ignore line", async () => {
    const root = tempDir();
    const result = await exec(root, "init");
    expect(result.code).toBe(0);
    expect(read(root, "AGENTS.md")).toContain("## Agent setup");
    expect(read(root, ".agents/skills/agents-setup/SKILL.md")).toBe(SKILL);
    expect(read(root, ".gitignore")).toBe(".agents/.state/\n");
    const [entry] = manifest(root).templates;
    expect(manifest(root).version).toBe(1);
    expect(entry).toMatchObject({ name: "default", source: "builtin:default", version: VERSION });
    expect(entry.files[".agents/skills/agents-setup/SKILL.md"]).toBe(sha256(SKILL));
    expect(result.stdout).toContain("Write the AGENTS.md files and agent layers");
  });

  it("writes a permissions file that only explains the built-in rules", async () => {
    const root = tempDir();
    await exec(root, "init");
    const text = read(root, ".agents/permissions.yaml");
    const { permissions, diagnostics } = parsePermissions(".", ".agents/permissions.yaml", text);
    expect(diagnostics).toEqual([]);
    expect(permissions).toEqual({ deny: [], allow: [] });
    expect(text).toContain("permissions.local.yaml");
  });

  it("keeps the project's AGENTS.md and an existing ignore line", async () => {
    const root = tempDir();
    writeFiles(root, { "AGENTS.md": "# Mine\n", ".gitignore": "node_modules/\n/.agents/.state\n" });
    const result = await exec(root, "init");
    expect(result.code).toBe(0);
    expect(read(root, "AGENTS.md")).toBe("# Mine\n");
    expect(read(root, ".gitignore")).toBe("node_modules/\n/.agents/.state\n");
    expect(result.stdout).toContain("keep your AGENTS.md");
    expect(Object.keys(manifest(root).templates[0].files)).toEqual([
      ".agents/permissions.yaml",
      ".agents/skills/agents-setup/SKILL.md",
    ]);
  });

  it("appends the ignore line on a new line", async () => {
    const root = tempDir();
    writeFiles(root, { ".gitignore": "dist/" });
    await exec(root, "init");
    expect(read(root, ".gitignore")).toBe("dist/\n.agents/.state/\n");
  });

  it("creates the target folder", async () => {
    const root = tempDir();
    expect((await exec(root, "init", "new-app")).code).toBe(0);
    expect(existsSync(join(root, "new-app/.agents/manifest.yaml"))).toBe(true);
  });

  it("writes nothing on a dry run", async () => {
    const root = tempDir();
    const result = await exec(root, "init", "--dry-run");
    expect(result.stdout).toContain("would write AGENTS.md");
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(root, ".gitignore"))).toBe(false);
  });

  it("refuses a project that already uses agents-setup", async () => {
    const root = tempDir();
    writeFiles(root, { ".agents/manifest.yaml": "version: 1\n" });
    const result = await exec(root, "init");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("agents-setup add");
  });

  it("never writes through links that point outside the folder", async () => {
    const root = tempDir();
    const outside = tempDir();
    symlinkSync(outside, join(root, ".agents"));
    symlinkSync(join(outside, "gitignore"), join(root, ".gitignore"));

    const result = await exec(root, "init");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("a parent folder links outside the repo");
    expect(readdirSync(outside)).toEqual([]);
  });

  it("leaves a linked .gitignore alone", async () => {
    const root = tempDir();
    const outside = tempDir();
    symlinkSync(join(outside, "gitignore"), join(root, ".gitignore"));

    const result = await exec(root, "init");

    expect(result.code).toBe(0);
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe("init from a template folder", () => {
  it("copies AGENTS.md files and layer contents, nothing else", async () => {
    const template = makeTemplate();
    symlinkSync("/etc/hosts", join(template, ".agents/rules/hosts.md"));
    const root = tempDir();
    const result = await exec(root, "init", "--template", template);
    expect(result.code).toBe(0);
    expect(read(root, "api/.agents/mcp.yaml")).toBe("servers: {}\n");
    expect(read(root, ".agents/rules/style.md")).toBe("- Ruff.\n");
    // Windows has no executable bit.
    if (!windows) {
      expect(statSync(join(root, ".agents/skills/release/run.sh")).mode & 0o111).not.toBe(0);
    }
    for (const path of ["README.md", "template.yaml", ".agents/.state", ".agents/rules/hosts.md"]) {
      expect(existsSync(join(root, path))).toBe(false);
    }
    expect(result.stdout).toContain("skip .agents/rules/hosts.md: not a regular file");
    expect(result.stdout).toContain(
      "Next: ask your agent to fit the AGENTS.md files to this project, then run agents-setup install.",
    );
    expect(manifest(root).templates[0]).toMatchObject({
      name: "python-backend",
      source: relative(root, template),
      version: "0.2.0",
    });
    expect(manifest(root).templates[0].ref).toBeUndefined();
  });

  it("writes nothing when a layer file exists with other content", async () => {
    const root = tempDir();
    writeFiles(root, { ".agents/rules/style.md": "- Black.\n" });
    const result = await exec(root, "init", "--template", makeTemplate());
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(".agents/rules/style.md");
    expect(read(root, ".agents/rules/style.md")).toBe("- Black.\n");
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(root, ".agents/manifest.yaml"))).toBe(false);
  });

  it("needs a template.yaml with a name", async () => {
    const result = await exec(tempDir(), "init", "--template", makeTemplate({ "AGENTS.md": "x" }));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("template.yaml");
  });

  it("reports a missing template", async () => {
    const result = await exec(tempDir(), "init", "--template", "./nowhere");
    expect(result.stderr).toContain("Template not found: ./nowhere");
  });
});

describe("init from git", () => {
  function gitTemplate(): { url: string; first: string } {
    const dir = makeTemplate();
    // The user's global config may sign tags; the test repo must not depend on it.
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", env }).trim();
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one");
    const first = git("rev-parse", "HEAD");
    git("tag", "v1");
    writeFiles(dir, { ".agents/rules/style.md": "- Ruff, strict.\n" });
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-am", "two");
    return { url: `file://${dir}`, first };
  }

  it("fetches the default branch and records the commit", async () => {
    const { url } = gitTemplate();
    const root = tempDir();
    expect((await exec(root, "init", "--template", url)).code).toBe(0);
    expect(read(root, ".agents/rules/style.md")).toBe("- Ruff, strict.\n");
    expect(manifest(root).templates[0].ref).toMatch(/^[0-9a-f]{40}$/);
  });

  it.each(["v1", "first"] as const)("fetches a ref given as %s", async (kind) => {
    const { url, first } = gitTemplate();
    const root = tempDir();
    const ref = kind === "v1" ? "v1" : first;
    expect((await exec(root, "init", "--template", `${url}#${ref}`)).code).toBe(0);
    expect(read(root, ".agents/rules/style.md")).toBe("- Ruff.\n");
    expect(manifest(root).templates[0].ref).toBe(first);
  });

  it("reports a ref that does not exist", async () => {
    const { url } = gitTemplate();
    const result = await exec(tempDir(), "init", "--template", `${url}#nope`);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`Could not fetch ${url}#nope`);
  });

  it("never copies state or the manifest, in any letter case", () => {
    expect(copied(".agents/.STATE/claude-code.json")).toBe(false);
    expect(copied(".agents/.state/AGENTS.md")).toBe(false);
    expect(copied("api/.Agents/Manifest.yaml")).toBe(false);
    expect(copied(".agents/rules/style.md")).toBe(true);
    expect(copied("api/AGENTS.md")).toBe(true);
  });

  it("parses GitHub shorthands", () => {
    expect(parseGitSource("gh:you/tpl")).toEqual({
      url: "https://github.com/you/tpl.git",
      sub: "",
    });
    expect(parseGitSource("gh:you/tpl/python/backend@v2")).toEqual({
      url: "https://github.com/you/tpl.git",
      ref: "v2",
      sub: "python/backend",
    });
    expect(parseGitSource("git@github.com:you/tpl.git#main")).toEqual({
      url: "git@github.com:you/tpl.git",
      ref: "main",
      sub: "",
    });
    expect(parseGitSource("../local/tpl")).toBeUndefined();
  });
});
