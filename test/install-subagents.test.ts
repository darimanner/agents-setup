import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli as exec, makeRepo, writeFiles } from "./helpers.js";
import { REPO } from "./install-fixtures.js";

describe("a subagent shared by several agents", () => {
  const AGENT = ".claude/agents/reviewer.md";
  const SHARED = ["claude-code", "copilot", "grok-build"];
  const orders = [
    ["claude-code", "copilot"],
    ["copilot", "grok-build"],
    ["grok-build", "claude-code"],
    ["claude-code", "copilot", "grok-build"],
    ["grok-build", "copilot", "claude-code"],
    ["copilot", "claude-code", "grok-build"],
  ];

  it.each(orders)("is written once and removed with the last of %s", async (...agents) => {
    const root = makeRepo({
      ...REPO,
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
    });
    for (const agent of agents) {
      const install = await exec(root, ["install", "--agent", agent, "--yes", "--no-auto-sync"]);
      expect(install.code).toBe(0);
      expect(install.stdout).not.toContain("not created by agents-setup");
    }
    const content = readFileSync(join(root, AGENT), "utf8");
    const uninstallOrder = [...agents].reverse();
    for (const [i, agent] of uninstallOrder.entries()) {
      await exec(root, ["uninstall", "--agent", agent]);
      const last = i === uninstallOrder.length - 1;
      expect(existsSync(join(root, AGENT))).toBe(!last);
      if (!last) expect(readFileSync(join(root, AGENT), "utf8")).toBe(content);
    }
    expect(SHARED).toEqual(expect.arrayContaining(agents));
  });

  const permutations = (items: string[]): string[][] =>
    items.length <= 1
      ? [items]
      : items.flatMap((x, i) =>
          permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p]),
        );

  it.each(permutations(SHARED))(
    "stays until the last uninstall of %s, %s, %s",
    async (...order) => {
      const root = makeRepo({
        ...REPO,
        ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
      });
      for (const agent of SHARED) {
        await exec(root, ["install", "--agent", agent, "--yes", "--no-auto-sync"]);
      }
      for (const [i, agent] of order.entries()) {
        const uninstall = await exec(root, ["uninstall", "--agent", agent]);
        expect(uninstall.stdout).not.toContain("kept");
        expect(existsSync(join(root, AGENT))).toBe(i < order.length - 1);
      }
    },
  );

  it("says another agent may have changed it when the first installer uninstalls last", async () => {
    const root = makeRepo({
      ...REPO,
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
    });
    await exec(root, ["install", "--agent", "claude-code", "--yes", "--no-auto-sync"]);
    await exec(root, ["install", "--agent", "copilot", "--yes", "--no-auto-sync"]);
    writeFiles(root, {
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nNew.\n",
    });
    await exec(root, ["sync", "--agent", "copilot"]);
    await exec(root, ["uninstall", "--agent", "copilot"]);
    const last = await exec(root, ["uninstall", "--agent", "claude-code"]);
    expect(last.stdout).toContain("another agent's sync");
  });

  it("never touches a subagent file the user wrote", async () => {
    const mine = "---\nname: reviewer\ndescription: mine\n---\nMine.\n";
    const root = makeRepo({
      ...REPO,
      ".agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.\n",
      [AGENT]: mine,
    });
    for (const agent of SHARED) {
      const install = await exec(root, ["install", "--agent", agent, "--yes", "--no-auto-sync"]);
      expect(install.stdout).toContain("not created by agents-setup");
    }
    for (const agent of SHARED) await exec(root, ["uninstall", "--agent", agent]);
    expect(readFileSync(join(root, AGENT), "utf8")).toBe(mine);
  });

  it("refuses a name that a layer outside the selected scopes also defines", async () => {
    const root = makeRepo({
      ...REPO,
      "api/.agents/agents/reviewer.md": "---\nname: reviewer\ndescription: API\n---\nAPI.\n",
      "web/.agents/agents/reviewer.md": "---\nname: reviewer\ndescription: Web\n---\nWeb.\n",
    });
    const install = await exec(root, [
      "install",
      "--agent",
      "claude-code",
      "--scope",
      "api",
      "--yes",
      "--no-auto-sync",
    ]);
    expect(install.code).not.toBe(0);
    expect(install.stderr).toContain('Subagent "reviewer"');
    expect(existsSync(join(root, AGENT))).toBe(false);
  });
});
