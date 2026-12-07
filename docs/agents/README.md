# Agents

What each adapter installs, verified against each agent's docs and source in November 2026
(Cursor in December 2026). Details and limits: [Claude Code](claude-code.md),
[Codex](codex.md), [OpenCode](opencode.md), [Hermes Agent](hermes.md), [Cursor](cursor.md).

|             | Claude Code                                                                                              | Codex                                                | OpenCode                         | Hermes Agent                                                 | Cursor                            |
| ----------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------- | ------------------------------------------------------------ | --------------------------------- |
| `AGENTS.md` | read while no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` exists at or above the launch folder | native, from the repo root down to the launch folder | native                           | native, unless a `.hermes.md` exists                         | native, nested too                |
| rules       | copies in `.claude/rules/`, per-folder via `paths`                                                       | `developer_instructions` in `.codex/config.toml`     | `instructions` lists the files   | none: point `AGENTS.md` at them                              | `.mdc` copies in `.cursor/rules/` |
| skills      | links in `.claude/skills/`                                                                               | reads `.agents/skills/`                              | reads `.agents/skills/`          | reads the root `.agents/skills/` after `hermes skills trust` | reads every `.agents/skills/`     |
| MCP servers | `.mcp.json`, enabled in `.claude/settings.local.json`                                                    | `.codex/config.toml`, trusted projects only          | `.opencode/opencode.jsonc` `mcp` | global `config.yaml`, with consent                           | `.cursor/mcp.json`                |
| hooks       | settings `hooks`                                                                                         | `.codex/config.toml` `hooks`, reviewed in `/hooks`   | not yet (through a plugin)       | global `config.yaml`, with consent                           | `.cursor/hooks.json`              |
| plugins     | `enabledPlugins` and marketplaces in settings                                                            | `plugins` and `marketplaces` in `.codex/config.toml` | `plugin`, npm packages           | `hermes plugins install`, by hand                            | from the app, by hand             |
| auto-sync   | session-start hook                                                                                       | session-start hook                                   | not yet                          | not yet                                                      | session-start hook                |

agents-setup never creates `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`,
`.hermes.md` or `AGENTS.override.md`: each would hide the committed `AGENTS.md`.

## Agents without an adapter

GitHub Copilot, Antigravity, Kimi and others are on the [roadmap](../roadmap.md).
Until then, ask the agent to set up the
project: it follows the `agents-setup` skill and maps the layers by hand where it can. See
[agent mode](../agent-mode.md).
