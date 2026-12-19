import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { run } from "../src/cli.js";
import { sha256, stableStringify } from "../src/core/stable.js";
import { makeRepo, writeFiles } from "./helpers.js";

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

const TEMPLATE_MCP =
  "servers:\n  docs:\n    transport: http\n    url: https://docs.example.com/mcp\n  postgres:\n    transport: stdio\n    command: uvx\n    args: [mcp-postgres]\n";
const TEMPLATE_HOOKS =
  'hooks:\n  format:\n    event: after-edit\n    match: "**/*.py"\n    command: uv run ruff format {file}\n';

function makeTemplate(extra: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-add-")));
  writeFiles(dir, {
    "template.yaml": "name: python-backend\nversion: 0.2.0\n",
    "AGENTS.md": "# Backend\n",
    ".agents/rules/style.md": "- Ruff.\n",
    ".agents/mcp.yaml": TEMPLATE_MCP,
    ".agents/hooks.yaml": TEMPLATE_HOOKS,
    ".agents/plugins.yaml":
      "plugins:\n  claude-code:\n    - name: superpowers\n      marketplace: claude-plugins-official\n  opencode:\n    - name: opencode-wakatime\n",
    ...extra,
  });
  return dir;
}

const PROJECT_MCP =
  "# our servers\nservers:\n  docs: # shared\n    transport: http\n    url: https://docs.example.com/mcp\n";

const project = (extra: Record<string, string> = {}) =>
  makeRepo({
    "AGENTS.md": "# Mine\n",
    ".agents/mcp.yaml": PROJECT_MCP,
    ".agents/plugins.yaml": "plugins:\n  claude-code:\n    - name: other\n",
    "backend/main.py": "",
    ...extra,
  });

describe("add", () => {
  it("records a hash per template entry, also for ones already in the project", async () => {
    const root = project();
    const result = await exec(root, "add", makeTemplate());
    expect(result.code).toBe(0);
    const hash = (value: unknown) => sha256(stableStringify(value));
    const docs = { transport: "http", url: "https://docs.example.com/mcp" };
    const [entry] = manifest(root).templates;
    expect(entry.entries).toEqual({
      ".agents/mcp.yaml#docs": hash(docs),
      ".agents/mcp.yaml#postgres": hash({
        transport: "stdio",
        command: "uvx",
        args: ["mcp-postgres"],
      }),
      ".agents/hooks.yaml#format": hash({
        event: "after-edit",
        match: "**/*.py",
        command: "uv run ruff format {file}",
      }),
      ".agents/plugins.yaml#claude-code/superpowers": hash({
        name: "superpowers",
        marketplace: "claude-plugins-official",
      }),
      ".agents/plugins.yaml#opencode/opencode-wakatime": hash({ name: "opencode-wakatime" }),
    });
  });

  it("writes no entries key for a template without merged files", async () => {
    const root = project();
    const template = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-add-")));
    writeFiles(template, { "template.yaml": "name: plain\n", ".agents/rules/r.md": "x\n" });
    expect((await exec(root, "add", template)).code).toBe(0);
    expect(manifest(root).templates.at(-1)).not.toHaveProperty("entries");
  });

  it("copies new files and merges entries by name, keeping the project's text", async () => {
    const root = project();
    const template = makeTemplate();

    const result = await exec(root, "add", template);

    expect(result.code).toBe(0);
    expect(read(root, ".agents/rules/style.md")).toBe("- Ruff.\n");
    expect(read(root, ".agents/hooks.yaml")).toBe(TEMPLATE_HOOKS);
    expect(read(root, "AGENTS.md")).toBe("# Mine\n");
    const mcp = read(root, ".agents/mcp.yaml");
    expect(mcp.startsWith(PROJECT_MCP)).toBe(true);
    expect(mcp).not.toContain("agents-setup");
    expect(Object.keys(parse(mcp).servers)).toEqual(["docs", "postgres"]);
    const plugins = parse(read(root, ".agents/plugins.yaml")).plugins;
    const names = plugins["claude-code"].map((p: { name: string }) => p.name);
    expect(names).toEqual(["other", "superpowers"]);
    expect(plugins.opencode).toEqual([{ name: "opencode-wakatime" }]);
    expect(result.stdout).toContain("add to .agents/mcp.yaml: MCP server postgres");
    expect(result.stdout).toContain("keep your AGENTS.md");

    const [entry] = manifest(root).templates;
    expect(entry).toMatchObject({
      name: "python-backend",
      source: relative(root, template),
      version: "0.2.0",
    });
    expect(entry.into).toBeUndefined();
    expect(entry.files[".agents/mcp.yaml"]).toBe(sha256(TEMPLATE_MCP));
    expect(entry.files["AGENTS.md"]).toBeUndefined();
  });

  it("puts the files under the layer given with --into", async () => {
    const root = project();

    const result = await exec(root, "add", makeTemplate(), "--into", "backend/");

    expect(result.code).toBe(0);
    expect(read(root, "backend/AGENTS.md")).toBe("# Backend\n");
    expect(read(root, "backend/.agents/mcp.yaml")).toBe(TEMPLATE_MCP);
    expect(read(root, ".agents/mcp.yaml")).toBe(PROJECT_MCP);
    expect(manifest(root).templates[0].into).toBe("backend");
  });

  it("keeps the layer's own description", async () => {
    // A template made with template create --layer always carries one.
    const root = project({ "backend/.agents/layer.yaml": "description: Our API\n" });
    const template = makeTemplate({ ".agents/layer.yaml": "description: FastAPI backend\n" });

    const result = await exec(root, "add", template, "--into", "backend");

    expect(result.code).toBe(0);
    expect(read(root, "backend/.agents/layer.yaml")).toBe("description: Our API\n");
    expect(result.stdout).toContain("keep your backend/.agents/layer.yaml");
    expect(manifest(root).templates[0].files[".agents/layer.yaml"]).toBeUndefined();
  });

  it("writes nothing when an entry with the same name differs", async () => {
    const root = project({
      ".agents/mcp.yaml":
        "servers:\n  docs:\n    transport: http\n    url: https://other.example.com\n",
    });

    const result = await exec(root, "add", makeTemplate());

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('.agents/mcp.yaml: MCP server "docs" differs');
    expect(existsSync(join(root, ".agents/rules/style.md"))).toBe(false);
    expect(existsSync(join(root, ".agents/manifest.yaml"))).toBe(false);
  });

  it("writes nothing when a file exists with other content", async () => {
    const root = project({ ".agents/rules/style.md": "- Black.\n" });

    const result = await exec(root, "add", makeTemplate());

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(".agents/rules/style.md: exists with other content");
    expect(existsSync(join(root, ".agents/hooks.yaml"))).toBe(false);
  });

  it("reports a file it cannot edit in place", async () => {
    const root = project({
      ".agents/mcp.yaml":
        "servers: { docs: { transport: http, url: https://docs.example.com/mcp } }\n",
    });

    const result = await exec(root, "add", makeTemplate());

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("cannot be edited in place");
  });

  it("replaces its own manifest entry when added again and keeps the others", async () => {
    const root = project({
      ".agents/manifest.yaml":
        "version: 1\ntemplates:\n  - name: default\n    source: builtin:default\n",
    });
    const template = makeTemplate();

    await exec(root, "add", template);
    const again = await exec(root, "add", template);

    expect(again.code).toBe(0);
    expect(manifest(root).templates.map((t: { name: string }) => t.name)).toEqual([
      "default",
      "python-backend",
    ]);
  });

  it("goes on past a warning in the project's manifest", async () => {
    const root = project({ ".agents/manifest.yaml": "version: 1\nnotes: ours\n" });

    const result = await exec(root, "add", makeTemplate());

    expect(result.code).toBe(0);
    expect(manifest(root)).toMatchObject({
      notes: "ours",
      templates: [{ name: "python-backend" }],
    });
  });

  it("writes nothing in a dry run", async () => {
    const root = project();

    const result = await exec(root, "add", makeTemplate(), "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("would write .agents/rules/style.md");
    expect(read(root, ".agents/mcp.yaml")).toBe(PROJECT_MCP);
    expect(existsSync(join(root, ".agents/manifest.yaml"))).toBe(false);
  });

  it("refuses --into outside the repo or a missing folder", async () => {
    const root = project();

    for (const into of ["../elsewhere", "missing"]) {
      const result = await exec(root, "add", makeTemplate(), "--into", into);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("--into must be a folder in this repo");
    }
  });

  it("writes nothing when a name clashes with another layer", async () => {
    const root = project({
      ".agents/mcp.yaml": "servers:\n  postgres:\n    transport: stdio\n    command: other\n",
    });

    const result = await exec(root, "add", makeTemplate(), "--into", "backend");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('MCP server "postgres" in layer backend differs');
    expect(existsSync(join(root, "backend/.agents"))).toBe(false);
  });

  it("refuses a template with errors, such as a token in plain text", async () => {
    const template = makeTemplate({
      ".agents/mcp.yaml":
        "servers:\n  a: { transport: stdio, command: x, env: { KEY: sk-live-0123456789abcdefghij } }\n",
    });

    const root = project();

    const result = await exec(root, "add", template, "--into", "backend");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("backend/.agents/mcp.yaml:");
    expect(existsSync(join(root, "backend/.agents"))).toBe(false);
  });

  it("fills an empty plugin list and takes names that look like object keys", async () => {
    const root = project({
      ".agents/plugins.yaml": "plugins:\n  claude-code: []\n",
      ".agents/mcp.yaml": "servers: {}\n",
    });
    const template = makeTemplate({
      ".agents/mcp.yaml": "servers:\n  constructor:\n    transport: stdio\n    command: x\n",
    });

    const result = await exec(root, "add", template);

    expect(result.code).toBe(0);
    expect(parse(read(root, ".agents/plugins.yaml")).plugins["claude-code"]).toHaveLength(1);
    expect(Object.keys(parse(read(root, ".agents/mcp.yaml")).servers)).toEqual(["constructor"]);
  });

  it("reports plugins that are not a list in the template", async () => {
    const template = makeTemplate({
      ".agents/plugins.yaml": "plugins:\n  claude-code: superpowers\n",
    });

    const result = await exec(project(), "add", template);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("the template's plugins.claude-code is not a list");
  });

  it("reports a path under a file instead of failing", async () => {
    const root = project({ ".agents/rules": "not a folder\n" });

    const result = await exec(root, "add", makeTemplate());

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(".agents/rules/style.md: exists with other content");
  });

  it("keeps entries of another template with the same name", async () => {
    const root = project();

    await exec(root, "add", makeTemplate());
    await exec(root, "add", makeTemplate({ ".agents/rules/extra.md": "- More.\n" }));

    expect(manifest(root).templates).toHaveLength(2);
  });

  it("refuses to write through a folder that links outside the repo", async () => {
    const root = project();
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-outside-")));
    symlinkSync(outside, join(root, "linked"));

    const result = await exec(root, "add", makeTemplate(), "--into", "linked");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("a parent folder links outside the repo");
    expect(readdirSync(outside)).toEqual([]);
  });

  it("explains its usage", async () => {
    const result = await exec(project(), "add");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Usage: agents-setup add <source>");
  });
});
