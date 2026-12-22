# Kimi Code

Verified on December 20, 2026 against the Kimi Code docs (moonshotai.github.io/kimi-code:
agents, skills, MCP, config files, built-in tools) and the bundled source of `kimi` 2.10.1.
This adapter covers Kimi Code CLI (`~/.kimi-code/`), not the older Python Kimi CLI.

## What gets installed

| Layer content | Where it goes                                                      | Per folder                               |
| ------------- | ------------------------------------------------------------------ | ---------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                                       | yes, nested files apply to their folder  |
| rules         | all in one generated `.kimi-code/AGENTS.md`                        | yes, through the paths in each heading   |
| skills        | nothing for the root layer: Kimi reads `.agents/skills/` itself    | links in `.kimi-code/skills/` otherwise  |
| subagents     | nothing for the root layer: Kimi reads `.agents/agents/` itself    | copies in `.kimi-code/agents/` otherwise |
| MCP servers   | `mcpServers` in `.kimi-code/mcp.json`                              | no, active for the whole project         |
| hooks         | `[[hooks]]` in the global `~/.kimi-code/config.toml`, with consent | yes, the runner filters by layer         |
| plugins       | skipped with a warning: Kimi plugins are not supported yet         |                                          |
| auto-sync     | a `SessionStart` hook there, with consent                          |                                          |

Rules: Kimi Code has no rules folder in a project, but reads `.kimi-code/AGENTS.md` next to
`AGENTS.md` in every folder from the repo root down to the session folder. agents-setup writes
all rules into the root one, each under its file name as a heading; a rule with `paths`, and
every rule of a nested layer, names its paths there: "(for files matching src/**/*.ts)".

Skills and subagents: Kimi reads `.agents/skills/` and `.agents/agents/` only at the repo
root. A nested layer's skills are linked into `.kimi-code/skills/` and its subagents copied
into `.kimi-code/agents/`, so they are offered in the whole repo; the CLI warns about each.

MCP servers: Kimi expands no `${VAR}`. A stdio server inherits Kimi's environment, so an
`env` entry like `TOKEN: ${TOKEN}` is left out, and `Authorization: Bearer ${KEY}` on an HTTP
server becomes `bearerTokenEnvVar: KEY`. A server with any other variable is skipped with a
warning, since a secret must not be written into the file.

Secret files: a `deny` rule per secret glob in `.kimi-code/local.toml`, as
`Read(<repo>/**/.env)`. The paths are absolute, so the rules hold wherever Kimi was started;
run `agents-setup sync` after moving the repo. A deny beats an allow in Kimi, so a glob that
covers an exception such as `.env.example` is listed file by file, as for Claude Code.
A repo path with glob characters (`*?[]{}`) gets no rules and a warning: the path would be
read as a pattern.
agents-setup edits `local.toml` only when it created the file.

Hooks and auto-sync: Kimi Code runs hooks only from its global `config.toml`
(`$KIMI_CODE_HOME/config.toml` when set), so agents-setup writes them there only when you
allow global writes for the project (`--allow-global`, or yes when `install` asks), as for
Hermes. Each is a `[[hooks]]` table under a `# managed by agents-setup for <repo>` comment,
appended after your own; the rest of the file, comments and other tools' blocks included,
stays as it was, and the file is backed up before each change. The hooks fire in every Kimi
session, but the runner and the auto-sync check act only when the session's folder is
inside this repo. Kimi tests a matcher as an unanchored regex, so `match: Bash` becomes
`^(?:Bash)$`; after-edit hooks match `Write` and `Edit`, whose `path` the runner reads. A
before-tool hook blocks the call by exiting with 2, its stderr being the reason, as in
Claude Code. Checked against the source of `kimi` 2.10.1.

Trust: Kimi loads `.kimi-code/mcp.json` and the rules in `local.toml` only after you trust the
project at the startup prompt. In headless runs, set `KIMI_CODE_TRUST_WORKSPACE=1`.

## Limits

- Hooks need a `config.toml` that keeps its `hooks` as `[[hooks]]` tables. An inline
  `hooks = [...]` array is left untouched, with an error.
- Hooks were checked by running the written commands with Kimi's payload and by loading the
  config in `kimi` 2.10.1, not inside a signed-in Kimi session.
- Secret files are partly blocked: `Grep`, the shell and MCP tools can still read a file.
- Rules with `paths` apply as an instruction to the model, not by a strict path match.
