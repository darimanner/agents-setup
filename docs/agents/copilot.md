# GitHub Copilot

Verified on December 7, 2026 against the official docs
([repository instructions](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions),
[agent skills](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills),
[MCP servers in the CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers),
[hooks](https://docs.github.com/en/copilot/reference/hooks-reference),
[CLI config](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference)).
Checked live with Copilot CLI 1.0.124 on December 18, 2026: rules, MCP servers, the
secret-file hook, session-start hooks, auto-sync, a shared subagent and a manual-only skill.
Checked live in VS Code's Copilot harness on December 21, 2026: the camelCase hook payloads
(`view` and `apply_patch` arguments), the secret-file hook, a stop hook, the move from the
PascalCase events and a subagent from `.claude/agents/`.

The adapter writes the files Copilot CLI reads. VS Code runs Copilot agent sessions on the
same runtime (the Copilot harness) and reads the same files. The older VS Code agent mode,
with `.vscode/mcp.json` and `.prompt.md` files, is deprecated and not supported. The cloud
agent on github.com reads only committed files, so it sees none of this.

## What gets installed

| Layer content | Where it goes                                                      | Per folder                                |
| ------------- | ------------------------------------------------------------------ | ----------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                                       | yes, nested files apply to their folder   |
| rules         | copies in `.github/instructions/agents-setup/*.instructions.md`    | yes, through `applyTo`                    |
| skills        | root ones read natively; nested ones linked into `.github/skills/` | no, linked skills apply to the whole repo |
| subagents     | `.claude/agents/<name>.md`, shared with Claude Code and Grok Build | no, nested ones apply to the whole repo   |
| MCP servers   | `.github/mcp.json`                                                 | no, active for the whole project          |
| hooks         | `.github/hooks/agents-setup.json`, through the shared runner       | yes, the runner filters edits by layer    |
| plugins       | `enabledPlugins` and marketplaces in local settings                | no                                        |
| auto-sync     | a `sessionStart` hook                                              |                                           |

Plugins for Copilot are listed under `copilot:` in `plugins.yaml`, with `marketplace` and
an optional `source` (`owner/repo` or a git URL), as for Claude Code. They go into
`.github/copilot/settings.local.json`.

Hooks go into a hook file of agents-setup's own: Copilot runs the hooks of every hook file
and every settings file together, and drops only a malformed item of a hook file, while a
`hooks` map in settings is strict. They use the Copilot harness's camelCase event names,
the format that Copilot CLI, the GitHub Copilot app and VS Code share: `after-edit` becomes
`postToolUse` on the edit tools (`create`, `edit`, `str_replace_editor`, `apply_patch`),
`before-tool` becomes `preToolUse`, `session-start` becomes `sessionStart` and `stop`
becomes `agentStop`. A hook command gets the camelCase payload on stdin (`toolName`,
`toolArgs`), plus `tool_name` and `tool_input` with the same values, so a command written
for the 1.3 events keeps working (`tool_name` is now Copilot's own name, `bash`, not `Bash`). The matcher is a regular expression over Copilot's own tool names (`bash`,
`view`, ...); a `before-tool` match written with Claude names also gets the Copilot tools
behind them, so `Read|Bash` becomes `Read|Bash|view|bash|powershell`. Copilot denies a tool
call when a `preToolUse` hook fails with any exit code; the runner passes on only exit 2,
so a `before-tool` command blocks the way it does in other agents. Copilot runs repository
hooks and MCP servers only in a trusted folder.

agents-setup 1.3 wrote the PascalCase aliases (`PreToolUse`, ...), which VS Code marks as
the deprecated Local format. `sync` moves them to the camelCase names.

Secret files are kept from the `view` tool by a `preToolUse` hook that runs the
agents-setup runner. It decides when the file is read, so exceptions and secret files
created later need no `sync`. A denied read exits with code 2 and tells the agent why.

## Limits

- Secret files are partly blocked: shell commands, `grep` and MCP tools are not covered, and
  no Copilot setting in a repo file can deny reads.
- A crash of the read hook denies every `view` call (Copilot treats `preToolUse` errors as
  a deny); a timeout, a missing runner or a missing `node` lets reads through.
- agents-setup never writes a file tracked by git. If your team commits
  `.github/copilot/settings.local.json` or `.github/mcp.json`, the plugins or MCP servers
  are skipped and the CLI says so.
- With Claude Code installed too, Copilot CLI also reads `.claude/rules/`,
  `.claude/skills/` and the hooks and plugins in `.claude/settings.local.json`, so rules
  and hooks may apply twice, and Claude Code's auto-sync runs at a Copilot session start.
- Copilot CLI also reads the root `.mcp.json` that the Claude Code adapter writes; on a
  name clash that file wins, with the same server.
- Copilot reads only JSON from hook output, so the auto-sync note that asks you to run
  `sync` by hand does not show up.
- Copilot loads instructions before the `sessionStart` hooks finish, so changes that
  auto-sync applies take effect in the next session.
