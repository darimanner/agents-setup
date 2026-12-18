import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { makeRepo } from "./helpers.js";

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

const skill = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\n`;

const track = (root: string, ...paths: string[]) =>
  execFileSync("git", ["add", "-f", ...paths], { cwd: root });

describe("tracked Antigravity JSON", () => {
  it("is an error in validate and install when it is not valid JSON", async () => {
    const root = makeRepo({ "AGENTS.md": "# Root\n", ".agents/hooks.json": "{" });
    track(root, ".agents/hooks.json");
    const validated = await exec(root, "validate");
    expect(validated.code).toBe(1);
    expect(validated.stdout).toContain(".agents/hooks.json: error: Antigravity reads this tracked");
    const installed = await exec(root, "install", "--agent", "antigravity", "--yes");
    expect(installed.code).toBe(1);
    expect(installed.stderr).toContain("nothing was installed");
    expect(installed.stderr).toContain(".agents/hooks.json");
  });

  it("must be an object, as the files are maps", async () => {
    const root = makeRepo({ "AGENTS.md": "# Root\n", ".agents/mcp_config.json": "[]" });
    track(root, ".agents/mcp_config.json");
    expect((await exec(root, "validate")).code).toBe(1);
  });

  it("is left alone when valid: skipped as tracked, and secret files are reported open", async () => {
    const root = makeRepo({ "AGENTS.md": "# Root\n", ".agents/hooks.json": "{}\n" });
    track(root, ".agents/hooks.json");
    expect((await exec(root, "validate")).code).toBe(0);
    const installed = await exec(root, "install", "--agent", "antigravity", "--yes");
    expect(installed.stdout).toContain("skip .agents/hooks.json: tracked by git");
    expect(installed.stdout).toContain("secret files are not denied");
  });

  it("ignores untracked broken files, which agents-setup refuses to merge on its own", async () => {
    const root = makeRepo({ "AGENTS.md": "# Root\n", ".agents/hooks.json": "{" });
    expect((await exec(root, "validate")).code).toBe(0);
  });
});

describe("validate path clashes", () => {
  it("reports a/b and a__b, which flatten to the same file", async () => {
    const root = makeRepo({
      "AGENTS.md": "# Root\n",
      "a/b/.agents/rules/style.md": "x\n",
      "a__b/.agents/rules/style.md": "y\n",
    });
    const result = await exec(root, "validate");
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("would be written to");
  });

  it("reports names that differ only in case", async () => {
    const root = makeRepo({
      "AGENTS.md": "# Root\n",
      "x/.agents/skills/Foo/SKILL.md": skill("Foo"),
      "y/.agents/skills/foo/SKILL.md": skill("foo"),
    });
    const result = await exec(root, "validate");
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("would be written to");
  });

  it("stays quiet when nothing clashes", async () => {
    const root = makeRepo({
      "AGENTS.md": "# Root\n",
      "a/.agents/rules/style.md": "x\n",
      "b/.agents/rules/style.md": "y\n",
    });
    const result = await exec(root, "validate");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("no problems found");
  });
});
