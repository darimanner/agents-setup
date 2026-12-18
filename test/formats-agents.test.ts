import { describe, expect, it } from "vitest";
import { parseAgent } from "../src/core/formats/agents.js";

const FILE = ".agents/agents/reviewer.md";
const agent = (frontmatter: string) => `---\n${frontmatter}\n---\nReview the diff.\n`;

describe("subagents", () => {
  it("parses name, description and the prompt", () => {
    expect(parseAgent(".", FILE, agent("name: reviewer\ndescription: Reviews code"))).toEqual({
      agent: {
        layer: ".",
        name: "reviewer",
        file: FILE,
        description: "Reviews code",
        body: "Review the diff.\n",
      },
      diagnostics: [],
    });
  });

  it("needs a description", () => {
    const { agent: parsed, diagnostics } = parseAgent(".", FILE, agent("name: reviewer"));
    expect(parsed).toBeUndefined();
    expect(diagnostics).toEqual([
      expect.objectContaining({ level: "error", message: expect.stringContaining("description") }),
    ]);
  });

  it("needs a name that matches the file", () => {
    for (const frontmatter of ["description: x", "name: other\ndescription: x"]) {
      const { agent: parsed, diagnostics } = parseAgent(".", FILE, agent(frontmatter));
      expect(parsed).toBeUndefined();
      expect(diagnostics).toEqual([expect.objectContaining({ level: "error" })]);
    }
  });

  it("rejects a file name outside the name pattern", () => {
    const file = ".agents/agents/Bad Name.md";
    const { diagnostics } = parseAgent(".", file, agent("name: Bad Name\ndescription: x"));
    expect(diagnostics).toEqual([
      expect.objectContaining({ level: "error", message: expect.stringContaining("name") }),
    ]);
  });

  it("warns about keys it does not carry", () => {
    const { agent: parsed, diagnostics } = parseAgent(
      ".",
      FILE,
      agent("name: reviewer\ndescription: x\nmodel: opus"),
    );
    expect(parsed?.name).toBe("reviewer");
    expect(diagnostics).toEqual([
      expect.objectContaining({ level: "warning", message: expect.stringContaining("model") }),
    ]);
  });
});
