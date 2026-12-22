# grok (Grok Build terminal)

Verified on December 20, 2026 against docs.x.ai/build (Terminal UI: AGENTS.md, hooks, MCP
servers, skills, subagents, permissions) and live with `grok` 2.0.25. This adapter covers
the `grok` terminal agent of Grok Build. The Grok Build editor reads other files and has its
own adapter, [`grok-build`](grok-build.md).

## What gets installed

| Layer content | Where it goes                                              | Per folder                              |
| ------------- | ---------------------------------------------------------- | --------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                               | yes, nested files apply to their folder |
| rules         | copies in `.grok/rules/`                                   | yes, through a scope line in the copy   |
| skills        | links in `.grok/skills/`, in each layer's folder           | yes, in sessions started in or below it |
| subagents     | copies in `.grok/agents/`                                  | no, offered in the whole repo           |
| MCP servers   | `[mcp_servers]` in `.grok/config.toml`                     | no, active for the whole project        |
| hooks         | `.grok/hooks/agents-setup.json`, through the shared runner | yes, the runner filters edits by layer  |
| plugins       | skipped with a warning: grok plugins are not supported yet |                                         |
| auto-sync     | a `SessionStart` hook                                      |                                         |

Rules: grok loads every Markdown file in `.grok/rules/` in full, in every session, and has no
path globs for them. A rule with `paths`, and every rule of a nested layer, gets a line at the
top of its copy: "Apply this rule only to files matching: src/**/*.ts". The model follows it,
as it follows the rule itself.

MCP servers: stdio servers get `command`, `args` and `env`, HTTP servers `url` and `headers`.
grok expands `${VAR}` itself, so values are written as they are. agents-setup edits
`.grok/config.toml` only when it created the file: if you keep your own, the servers are
skipped and the CLI says so.

Hooks: `.grok/hooks/agents-setup.json` in the Claude Code shape. `before-tool` becomes
`PreToolUse` with the hook's `match` as the tool matcher, `after-edit` `PostToolUse` on grok's
edit tools (`search_replace`, `write`). grok runs project hooks only in a trusted folder: run
`/hooks-trust` once in the session, or start it with `--trust`.

Secret files: a `PreToolUse` hook on every tool checks each argument whose name holds `path`
or `file` and denies a secret file with the reason in its message. It is marked
`failClosed`, so a runner that fails denies the call.

## Next to Claude Code

grok also reads Claude Code's files. With both installed, it takes skills, subagents, MCP
servers and rules once, from `.grok/`, and runs Claude Code's auto-sync hook at session start
too, which only keeps Claude Code's files up to date.

## Checked live

With `grok` 2.0.25 on December 20, 2026, in a scratch repo, trusted:

- A rule without `paths` applied in every reply; a rule for `config/**/*.yaml` applied when
  the agent read `config/app.yaml` and not when it read `notes.txt`.
- A rule added after the install was copied by the auto-sync hook and applied in the next
  session.
- The secret-file hook denied reading `deploy.key` with its reason.
- The skill, the subagent and the MCP server were available to the agent.

## Limits

- Secret files are partly blocked: the shell and MCP tools can still read a file.
- Rules with `paths` apply as an instruction to the model, not by a strict path match.
- A folder that is not trusted loads no project rules, hooks or MCP servers, `AGENTS.md`
  included.
- Plugins and grok's own `[permission]` rules are not covered.
