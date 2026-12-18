import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { run } from "../src/cli.js";
import { simpleDiff } from "../src/commands/template.js";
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
const RULE = ".agents/rules/style.md";
const MCP = ".agents/mcp.yaml";
const server = (url: string) => `servers:\n  docs:\n    transport: http\n    url: ${url}\n`;

function template(name: string, version: string, files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-tpl-")));
  writeFiles(dir, { "template.yaml": `name: ${name}\nversion: ${version}\n`, ...files });
  return dir;
}

/** A project that has already added `dir` as a template. */
async function projectWith(...dirs: string[]): Promise<string> {
  const root = makeRepo({ "AGENTS.md": "# Mine\n" });
  for (const dir of dirs) expect((await exec(root, "add", dir)).code).toBe(0);
  return root;
}

const bump = (dir: string, version: string, files: Record<string, string>) =>
  writeFiles(dir, {
    "template.yaml": `name: ${manifestName(dir)}\nversion: ${version}\n`,
    ...files,
  });
const manifestName = (dir: string) => parse(readFileSync(join(dir, "template.yaml"), "utf8")).name;

describe("template update", () => {
  it("with no name updates every template", async () => {
    const a = template("alpha", "1.0.0", { [RULE]: "- a1\n" });
    const b = template("beta", "1.0.0", { ".agents/rules/other.md": "- b1\n" });
    const root = await projectWith(a, b);
    bump(a, "1.1.0", { [RULE]: "- a2\n" });
    bump(b, "1.1.0", { ".agents/rules/other.md": "- b2\n" });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(0);
    expect(read(root, RULE)).toBe("- a2\n");
    expect(read(root, ".agents/rules/other.md")).toBe("- b2\n");
    expect(result.stdout).toContain("update: alpha 1.0.0 -> 1.1.0");
    expect(result.stdout).toContain("update: beta 1.0.0 -> 1.1.0");
    expect(result.stdout).toContain(`  write ${RULE}\n`);
    expect(result.stdout).toContain("Next: run agents-setup sync");
    const items = manifest(root).templates;
    expect(items.map((t: { name: string }) => t.name)).toEqual(["alpha", "beta"]);
    expect(items[0]).toMatchObject({ version: "1.1.0" });
    expect(items[1]).toMatchObject({ version: "1.1.0" });
  });

  it("updates only the named templates", async () => {
    const a = template("alpha", "1.0.0", { [RULE]: "- a1\n" });
    const b = template("beta", "1.0.0", { ".agents/rules/other.md": "- b1\n" });
    const root = await projectWith(a, b);
    bump(a, "1.1.0", { [RULE]: "- a2\n" });
    bump(b, "1.1.0", { ".agents/rules/other.md": "- b2\n" });

    expect((await exec(root, "template", "update", "beta")).code).toBe(0);

    expect(read(root, RULE)).toBe("- a1\n");
    expect(read(root, ".agents/rules/other.md")).toBe("- b2\n");
  });

  it("an unknown name fails and lists the names", async () => {
    const root = await projectWith(template("alpha", "1.0.0", { [RULE]: "x\n" }));
    const result = await exec(root, "template", "update", "nope");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("nope");
    expect(result.stderr).toContain("alpha");
  });

  it("fails when the manifest lists no templates", async () => {
    const result = await exec(makeRepo({ "AGENTS.md": "x\n" }), "template", "update");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("no templates");
  });

  it("--dry-run writes nothing and prints a diff for a conflict", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- same\n- old\n- end\n" });
    const root = await projectWith(dir);
    writeFiles(root, { [RULE]: "- same\n- mine\n- end\n" });
    bump(dir, "1.1.0", { [RULE]: "- same\n- new\n- end\n", ".agents/rules/fresh.md": "- f\n" });
    const before = read(root, ".agents/manifest.yaml");

    const result = await exec(root, "template", "update", "--dry-run");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("  would write .agents/rules/fresh.md\n");
    expect(result.stdout).toContain(`  conflict ${RULE}: edited in the project`);
    expect(result.stdout).toContain("- - mine\n");
    expect(result.stdout).toContain("+ - new\n");
    expect(existsSync(join(root, ".agents/rules/fresh.md"))).toBe(false);
    expect(read(root, RULE)).toBe("- same\n- mine\n- end\n");
    expect(read(root, ".agents/manifest.yaml")).toBe(before);
  });

  it("leaves conflicts and exits 1, the rest is applied", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n", ".agents/rules/b.md": "- b1\n" });
    const root = await projectWith(dir);
    writeFiles(root, { [RULE]: "- mine\n" });
    bump(dir, "1.1.0", { [RULE]: "- new\n", ".agents/rules/b.md": "- b2\n" });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(1);
    expect(read(root, RULE)).toBe("- mine\n");
    expect(read(root, ".agents/rules/b.md")).toBe("- b2\n");
    const [item] = manifest(root).templates;
    expect(item.version).toBe("1.1.0");
    // The edited file keeps the hash it had, so it is reported again.
    expect(item.files[RULE]).not.toBe(item.files[".agents/rules/b.md"]);
  });

  it("reports the same conflict again on a second run", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n" });
    const root = await projectWith(dir);
    writeFiles(root, { [RULE]: "- mine\n" });
    bump(dir, "1.1.0", { [RULE]: "- new\n" });

    const first = await exec(root, "template", "update");
    const second = await exec(root, "template", "update");

    expect(first.code).toBe(1);
    expect(second.code).toBe(1);
    expect(second.stdout).toContain(`  conflict ${RULE}: edited in the project`);
    expect(read(root, RULE)).toBe("- mine\n");
  });

  it("reports a removed file the project edited on every run, until --force deletes it", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n", ".agents/rules/b.md": "- b\n" });
    const root = await projectWith(dir);
    writeFiles(root, { [RULE]: "- mine\n" });
    rmSync(join(dir, RULE));
    bump(dir, "1.1.0", { ".agents/rules/b.md": "- b\n" });

    for (const run of [1, 2]) {
      const result = await exec(root, "template", "update");
      expect(result.code, `run ${run}`).toBe(1);
      expect(result.stdout).toContain(
        `conflict ${RULE}: removed from the template but edited here`,
      );
      expect(read(root, RULE)).toBe("- mine\n");
    }
    expect((await exec(root, "template", "update", "--force")).code).toBe(0);
    expect(existsSync(join(root, RULE))).toBe(false);
    expect((await exec(root, "template", "update")).stdout).not.toContain("conflict");
  });

  it("reports a removed entry the project edited on every run", async () => {
    const dir = template("alpha", "1.0.0", {
      [MCP]: `${server("https://a")}  extra:\n    transport: http\n    url: https://e\n`,
    });
    const root = await projectWith(dir);
    writeFiles(root, {
      [MCP]: `${server("https://a")}  extra:\n    transport: http\n    url: https://mine\n`,
    });
    bump(dir, "1.1.0", { [MCP]: server("https://a") });

    for (const run of [1, 2]) {
      const result = await exec(root, "template", "update");
      expect(result.code, `run ${run}`).toBe(1);
      expect(result.stdout).toContain(
        'MCP server "extra": removed from the template but edited here',
      );
    }
    expect((await exec(root, "template", "update", "--force")).code).toBe(0);
    expect(read(root, MCP)).not.toContain("extra:");
  });

  it("applies two templates that share a merged file, each on top of the other's edits", async () => {
    const a = template("alpha", "1.0.0", { [MCP]: server("https://a1") });
    const b = template("beta", "1.0.0", {
      [MCP]: "servers:\n  two:\n    transport: http\n    url: https://b1\n",
    });
    const root = await projectWith(a, b);
    bump(a, "1.1.0", { [MCP]: server("https://a2") });
    bump(b, "1.1.0", { [MCP]: "servers:\n  two:\n    transport: http\n    url: https://b2\n" });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(0);
    expect(read(root, MCP)).toContain("url: https://a2");
    expect(read(root, MCP)).toContain("url: https://b2");
    const again = await exec(root, "template", "update");
    expect(again.code).toBe(0);
    expect(again.stdout).not.toContain("conflict");
  });

  it("--force replaces conflicts", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n" });
    const root = await projectWith(dir);
    writeFiles(root, { [RULE]: "- mine\n" });
    bump(dir, "1.1.0", { [RULE]: "- new\n" });

    const result = await exec(root, "template", "update", "--force");

    expect(result.code).toBe(0);
    expect(read(root, RULE)).toBe("- new\n");
    const hashed = manifest(root).templates[0].files[RULE];
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect((await exec(root, "template", "update")).stdout).not.toContain("conflict");
  });

  it("updates a merged entry and keeps the project's own servers", async () => {
    const dir = template("alpha", "1.0.0", { [MCP]: server("https://a") });
    const root = await projectWith(dir);
    writeFiles(root, {
      [MCP]: `${server("https://a")}  mine:\n    transport: http\n    url: https://m\n`,
    });
    bump(dir, "1.1.0", { [MCP]: server("https://b") });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`  edit ${MCP}\n`);
    expect(read(root, MCP)).toContain("url: https://b");
    expect(read(root, MCP)).toContain("url: https://m");
  });

  it("a template that drops a merged file removes its entries and keeps the file", async () => {
    const dir = template("alpha", "1.0.0", { [MCP]: server("https://a"), [RULE]: "- r\n" });
    const root = await projectWith(dir);
    writeFiles(root, {
      [MCP]: `${server("https://a")}  mine:\n    transport: http\n    url: https://m\n`,
    });
    rmSync(join(dir, MCP));
    bump(dir, "1.1.0", { [RULE]: "- r\n" });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(0);
    expect(read(root, MCP)).not.toContain("docs:");
    expect(read(root, MCP)).toContain("url: https://m");
    expect(manifest(root).templates[0]).not.toHaveProperty("entries");
  });

  it("a template that fails validation writes nothing", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n" });
    const root = await projectWith(dir);
    bump(dir, "1.1.0", {
      [RULE]: "- new\n",
      [MCP]: "servers:\n  bad:\n    transport: carrier-pigeon\n",
    });
    const before = read(root, ".agents/manifest.yaml");

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("update: nothing was written");
    expect(read(root, RULE)).toBe("- old\n");
    expect(existsSync(join(root, MCP))).toBe(false);
    expect(read(root, ".agents/manifest.yaml")).toBe(before);
  });

  it("a plaintext secret in the new version writes nothing", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n" });
    const root = await projectWith(dir);
    bump(dir, "1.1.0", {
      [RULE]: "- new\n",
      [MCP]:
        "servers:\n  s:\n    transport: stdio\n    command: x\n    env:\n      T: ghp_abcdefghijklmnop1234\n",
    });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("update: nothing was written");
    expect(read(root, RULE)).toBe("- old\n");
  });

  it("refuses a path that links outside the project and writes nothing", async () => {
    const dir = template("alpha", "1.0.0", { [RULE]: "- old\n" });
    const root = await projectWith(dir);
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "agents-setup-outside-")));
    mkdirSync(join(outside, "skills"));
    symlinkSync(outside, join(root, ".agents/skills"));
    bump(dir, "1.1.0", {
      [RULE]: "- new\n",
      ".agents/skills/s/SKILL.md": "---\nname: s\ndescription: d\n---\n",
    });

    const result = await exec(root, "template", "update");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".agents/skills");
    expect(read(root, RULE)).toBe("- old\n");
    expect(existsSync(join(outside, "skills"))).toBe(true);
    expect(existsSync(join(outside, "s"))).toBe(false);
  });

  it("help text lists template update", async () => {
    const result = await exec(makeRepo({}), "--help");
    expect(result.stdout).toContain("template update");
  });
});

describe("template update from git", () => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
  function gitRepo() {
    const dir = template("alpha", "1.0.0", { [RULE]: "- v1\n" });
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", env }).trim();
    const commit = (message: string) => {
      git("add", ".");
      git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message);
      return git("rev-parse", "HEAD");
    };
    git("init", "-q", "-b", "main");
    return { dir, git, commit, url: `file://${dir}` };
  }

  it("--ref moves a tag-pinned template and records the new ref and source", async () => {
    const { dir, git, commit, url } = gitRepo();
    commit("one");
    git("tag", "v1");
    writeFiles(dir, { [RULE]: "- v2\n", "template.yaml": "name: alpha\nversion: 2.0.0\n" });
    const second = commit("two");
    git("tag", "v2");
    const root = await projectWith(`${url}#v1`);
    expect(read(root, RULE)).toBe("- v1\n");

    // Without --ref a tag stays where it is.
    expect((await exec(root, "template", "update")).code).toBe(0);
    expect(read(root, RULE)).toBe("- v1\n");

    const result = await exec(root, "template", "update", "--ref", "v2");

    expect(result.code).toBe(0);
    expect(read(root, RULE)).toBe("- v2\n");
    const [item] = manifest(root).templates;
    expect(item.source).toBe(`${url}#v2`);
    expect(item.ref).toBe(second);
    expect(item.version).toBe("2.0.0");
  });

  it("a branch source follows the branch", async () => {
    const { dir, commit, url } = gitRepo();
    commit("one");
    const root = await projectWith(`${url}#main`);
    writeFiles(dir, { [RULE]: "- v2\n" });
    const second = commit("two");

    expect((await exec(root, "template", "update")).code).toBe(0);

    expect(read(root, RULE)).toBe("- v2\n");
    expect(manifest(root).templates[0].ref).toBe(second);
  });

  it("--ref needs a git source", async () => {
    const root = await projectWith(template("alpha", "1.0.0", { [RULE]: "x\n" }));
    const result = await exec(root, "template", "update", "--ref", "v2");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--ref needs a git source");
  });
});

describe("simpleDiff", () => {
  it("trims the common lines and prints the rest", () => {
    expect(simpleDiff("a\nb\nc\n", "a\nx\nc\n")).toBe("- b\n+ x\n");
  });

  it("cuts a long diff after 40 lines", () => {
    const many = Array.from({ length: 60 }, (_, i) => `l${i}`).join("\n");
    const lines = simpleDiff(many, "").split("\n");
    expect(lines.slice(0, 40)).toHaveLength(40);
    expect(lines.at(-2)).toBe("...");
  });

  it("does not print binary content", () => {
    expect(simpleDiff("a\0b", "c")).toBe("binary file differs\n");
  });
});
