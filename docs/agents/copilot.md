# GitHub Copilot

Verified on December 7, 2026 against the official docs
([repository instructions](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions),
[agent skills](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills),
[MCP servers in the CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers),
[hooks](https://docs.github.com/en/copilot/reference/hooks-reference),
[CLI config](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference)).
Not checked live yet.

The adapter writes the files Copilot CLI reads. VS Code runs Copilot agent sessions on the
same runtime (the Copilot harness) and reads the same files. The older VS Code agent mode,
with `.vscode/mcp.json` and `.prompt.md` files, is deprecated and not supported. The cloud
agent on github.com reads only committed files, so it sees none of this.

## What gets installed

| Layer content | Where it goes                                                               | Per folder                                |
| ------------- | --------------------------------------------------------------------------- | ----------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                                                | yes, nested files apply to their folder   |
| rules         | copies in `.github/instructions/agents-setup/*.instructions.md`             | yes, through `applyTo`                    |
| skills        | root ones read natively; nested ones linked into `.github/skills/`          | no, linked skills apply to the whole repo |
| MCP servers   | `.github/mcp.json`                                                          | no, active for the whole project          |
| hooks         | `hooks` in `.github/copilot/settings.local.json`, through the shared runner | yes, the runner filters edits by layer    |
| plugins       | `enabledPlugins` and `extraKnownMarketplaces` in the same file              | no                                        |
| auto-sync     | a `SessionStart` hook                                                       |                                           |

Plugins for Copilot are listed under `copilot:` in `plugins.yaml`, with `marketplace` and
an optional `source` (`owner/repo` or a git URL), as for Claude Code.

Hooks use the PascalCase event names, which give Claude-style payloads and tool names:
`after-edit` becomes `PostToolUse` on `Write|Edit`, `before-tool` becomes `PreToolUse` with
the hook's `match` as the matcher (`Bash`, `Read`, `Write`, `Edit`, ...), `session-start`
becomes `SessionStart` and `stop` becomes `Stop`. Copilot runs repository hooks and MCP
servers only in a trusted folder.

Secret files are kept from the `view` tool (`Read`) by a `PreToolUse` hook that runs the
agents-setup runner. It decides when the file is read, so exceptions and secret files
created later need no `sync`. A denied read exits with code 2 and tells the agent why.

## Limits

- Secret files are `partial`: shell commands, `grep` and MCP tools are not covered, and
  no Copilot setting in a repo file can deny reads.
- A crash of the read hook denies every `view` call (Copilot treats `PreToolUse` errors as
  a deny); a timeout or a missing runner lets reads through.
- agents-setup never writes a file tracked by git. If your team commits
  `.github/copilot/settings.local.json` or `.github/mcp.json`, those items are skipped,
  the CLI says so, and `status` shows `secret files: none`.
- With Claude Code installed too, Copilot CLI also reads `.claude/rules/`,
  `.claude/skills/` and the hooks in `.claude/settings.local.json`, so rules and hooks
  may apply twice.
- Copilot CLI also reads the root `.mcp.json` that the Claude Code adapter writes; on a
  name clash that file wins, with the same server.
- An inline `hooks` map is strict: if any entry in it is invalid, Copilot drops every hook
  in the file, the user's own included.
