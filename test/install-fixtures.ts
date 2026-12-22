import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The repo the install tests start from: two layers, a skill and one MCP server. */
export const REPO = {
  "AGENTS.md": "# Root\n",
  ".agents/rules/general.md": "- Be clear.\n",
  ".agents/skills/review/SKILL.md": "---\nname: review\ndescription: Review\n---\n",
  ".agents/mcp.yaml": "servers:\n  docs: { transport: http, url: https://mcp.context7.com/mcp }\n",
  "frontend/.agents/layer.yaml": "description: Web client\n",
  "frontend/.agents/rules/react.md": "- Hooks.\n",
};

export const json = (root: string, path: string) =>
  JSON.parse(readFileSync(join(root, path), "utf8"));
