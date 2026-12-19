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
