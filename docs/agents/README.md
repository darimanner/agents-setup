# Agents

What each adapter installs, verified against each agent's docs and source in November 2026
(Cursor and GitHub Copilot in December 2026). Details and limits:
[Claude Code](claude-code.md), [Codex](codex.md), [OpenCode](opencode.md),
[Hermes Agent](hermes.md), [Grok Build](grok-build.md) (formerly Cursor),
[GitHub Copilot](copilot.md), [Antigravity](antigravity.md).

|             | Claude Code                                                                                              | Codex                                                | OpenCode                         | Hermes Agent                                                 | Grok Build                        | GitHub Copilot                                      | Antigravity                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------- | ------------------------------------------------------------ | --------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ |
| `AGENTS.md` | read while no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` exists at or above the launch folder | native, from the repo root down to the launch folder | native                           | native, unless a `.hermes.md` exists                         | native, nested too                | native, nested too                                  | native, from the session folder up to the repo root                |
| rules       | copies in `.claude/rules/`, per-folder via `paths`                                                       | `developer_instructions` in `.codex/config.toml`     | `instructions` lists the files   | none: point `AGENTS.md` at them                              | `.mdc` copies in `.cursor/rules/` | copies in `.github/instructions/`, via `applyTo`    | copies with `trigger` in `.agents/.state/`, listed in `rules.json` |
| skills      | links in `.claude/skills/`                                                                               | reads `.agents/skills/`                              | reads `.agents/skills/`          | reads the root `.agents/skills/` after `hermes skills trust` | reads every `.agents/skills/`     | reads the root `.agents/skills/`, links the rest    | reads `.agents/skills/` from the session folder up                 |
| subagents   | `.claude/agents/`                                                                                        | `.codex/agents/*.toml`                               | `.opencode/agents/`              | none: skipped with a warning                                 | `.claude/agents/`, shared         | `.claude/agents/`, shared                           | reads `.agents/agents/`                                            |
| MCP servers | `.mcp.json`, enabled in `.claude/settings.local.json`                                                    | `.codex/config.toml`, trusted projects only          | `.opencode/opencode.jsonc` `mcp` | global `config.yaml`, with consent                           | `.cursor/mcp.json`                | `.github/mcp.json`, trusted folders only            | `.agents/mcp_config.json`                                          |
| hooks       | settings `hooks`                                                                                         | `.codex/config.toml` `hooks`, reviewed in `/hooks`   | agents-setup plugin              | global `config.yaml`, with consent                           | `.cursor/hooks.json`              | `.github/hooks/agents-setup.json`                   | `.agents/hooks.json`, trusted folders only in the App              |
| plugins     | `enabledPlugins` and marketplaces in settings                                                            | `plugins` and `marketplaces` in `.codex/config.toml` | `plugin`, npm packages           | `hermes plugins install`, by hand                            | from the app, by hand             | `enabledPlugins` and marketplaces in local settings | none                                                               |
| auto-sync   | session-start hook                                                                                       | session-start hook                                   | plugin, at session start         | global session-start hook, with consent                      | session-start hook                | session-start hook                                  | session-start hook                                                 |

agents-setup never creates `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`,
`.hermes.md` or `AGENTS.override.md`: each would hide the committed `AGENTS.md`.

## Agents without an adapter

Kimi and others are on the [roadmap](../roadmap.md). Until then, ask the
agent to set up the project: it follows the `agents-setup` skill and maps the layers by
hand where it can. See [agent mode](../agent-mode.md).
