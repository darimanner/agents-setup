# Antigravity

Verified on December 18, 2026 against the documentation that ships with the Antigravity CLI
(`agy` 1.5.31: hooks, rules, JSON configs, MCP servers). The adapter covers the App, the
IDE and the CLI: all three read the workspace files below.

## What gets installed

| Layer content | Where it goes                                                         | Per folder                              |
| ------------- | --------------------------------------------------------------------- | --------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                                          | yes, nested files apply to their folder |
| rules         | copies in `.agents/.state/antigravity/rules/`, listed in `rules.json` | yes, the model decides from the paths   |
| skills        | nothing to do: read from every `.agents/skills/` above the session    | yes, in sessions started in or below it |
| subagents     | nothing to do: read from `.agents/agents/`                            | as skills                               |
| MCP servers   | `.agents/mcp_config.json`                                             | no, active for the whole project        |
| hooks         | `.agents/hooks.json`, through the shared runner                       | yes, the runner filters edits by layer  |
| plugins       | skipped with a warning: Antigravity plugins are not supported yet     |                                         |
| auto-sync     | a `SessionStart` hook                                                 |                                         |

Rules: Antigravity drops a rule in `.agents/rules/` that has no `trigger` in its
frontmatter, without a message, and scans a rules folder one level deep. agents-setup
therefore writes copies with `trigger: always_on`, and registers the folder once in
`.agents/rules.json` (`entries`). A rule with `paths` gets `trigger: model_decision` and a
`description` that lists its paths ("Applies when you read or edit files matching:
src/**/*.ts"), after the rule's own `description` if it has one. Antigravity shows the model
only that description and loads the rule when the model decides it applies. A nested layer's
rules go through the same file, with their folder in the paths. A `trigger` key in your own
rule file is accepted and ignored.

Why not `trigger: glob`: Antigravity documents it, but in `agy` 1.5.31 and 1.6.0 and in the
IDE a glob rule never applied, whether the agent read, edited or `@`-mentioned a matching
file, with the file open in the editor, and with the `globs` value quoted, bare, relative,
as a list or under `glob:`. It was not even listed among the rules the agent had. `agy`
1.6.1 is the same: on 2026-12-21 a glob rule for `config/**/*.yaml` did not apply when the
agent read `config/app.yaml`, while an `always_on` rule next to it did. Going back to `glob`
is tracked in [#65](https://github.com/darimanner/agents-setup/issues/65).

MCP servers: stdio servers get `command`, `args` and `env`; an `env` entry that is only
`${NAME}` is left out, because the server inherits the agent's environment. Remote servers
use `serverUrl` and must speak Streamable HTTP: a URL ending in `/sse` is skipped with a
warning, and so is a server that needs `headers`, since a token must not be written into the
config. A server of the same name in your global `~/.gemini/config/mcp_config.json` and in the
project is a clash: the one that is running wins.

Hooks: each hook becomes a top-level key `agents-setup:<layer>:<name>` of `hooks.json`.
`before-tool` becomes `PreToolUse` with the hook's `match` as the tool matcher (`run_command`,
`write_file`, ...; all tools when it is not set), `after-edit` becomes `PostToolUse` on
`write_file|edit_file`, `session-start` becomes `SessionStart` and `stop` becomes `Stop`.

Workspace hooks fail open: Antigravity ignores a non-zero exit, a crash and a timeout. A
block therefore has to be exit code 0 with `{"decision":"deny","reason":"..."}` on stdout.
The runner does that for you: a `before-tool` command that exits 2 blocks, any other failure
lets the call through, and a bug in the runner itself denies the call instead of opening it.
A missing runner or a missing `node` lets the call through, as for the other agents.

Secret files are kept from `read_file`, `write_file` and `edit_file` by a `PreToolUse` hook
that runs the agents-setup runner and checks `toolCall.args.Path`, and any other string
argument whose name holds "path" or "file", since only `read_file` was checked live. It
decides when the file is touched, so exceptions need no `sync`. If the runner cannot read
its spec or the tool call, it blocks the call, unlike the other hooks, which let it through.

Antigravity's own permissions live in the global `~/.gemini/config/`, so nothing is written
for them; your `permissions.yaml` rules reach the agent through the secret-file hook.

The Antigravity App ignores workspace hooks in Restricted Mode until every folder is
trusted, so the secret-file hook and auto-sync do nothing there before that.

## Checked live

With `agy` 1.5.31 on December 19, 2026, in a scratch repo with a nested layer:

- A rule without `paths` (`always_on`) reached the model, and one added after the install
  was picked up by the auto-sync `SessionStart` hook in the next session.
- The MCP server in the project's `.agents/mcp_config.json` was available to the agent,
  although `agy mcp list` shows only global servers.
- The secret-file hook denied a `read_file` call with the reason in its message.

The same four checks passed in the Antigravity IDE on the same day, in a real project: the
`always_on` rule, a rule added after the install and synced at the next session, the
workspace MCP server (`context7`), and the secret-file hook, which denied reading a `.key`
file with the reason in its message.

Rules with `paths`, checked on 2026-12-20 with `agy` 1.6.0 print mode: written as
`model_decision`, a rule for `config/**/*.yaml` applied when the agent read
`config/app.yaml` and did not apply when it read `notes.txt`.

## Limits

- Rules with `paths` apply when the model judges they do, not by a strict path match: one
  can be missed, or loaded for a file it does not cover.
- Secret files are partly blocked: `run_command` can still `cat` a file, and MCP tools are not
  covered.
- agents-setup never writes a file tracked by git. If your team commits `.agents/rules.json`,
  `.agents/mcp_config.json` or `.agents/hooks.json`, the rules, MCP servers or hooks are
  skipped and the CLI says so, and `validate` reports such a file that is not a JSON object.
- Skills and subagents of a nested layer are found only in sessions started in that folder or
  below, and the install says so.
- Plugins (`.agents/plugins/<name>/`) and Antigravity's permission lists are not covered.
