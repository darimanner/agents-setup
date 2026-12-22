# Hermes Agent

Verified on November 10, 2026 against the Hermes Agent docs
([context files](https://hermesagent.com/docs/user-guide/features/context-files),
[skills](https://hermesagent.com/docs/user-guide/features/skills),
[hooks](https://hermesagent.com/docs/user-guide/features/hooks),
[MCP](https://hermesagent.com/docs/reference/mcp-config-reference)) and its source,
release v0.23.1, and again on December 18, 2026 against the docs and source of v1.0.6.
Checked on December 2, 2026 with Hermes v0.23.1 on Linux, against a copy of a real global
config:

- `hermes mcp test` connects to the installed MCP server.
- `hermes hooks test` runs each hook through the runner. Edits by `write_file` and `patch`
  reach `after-edit`; other files, and sessions outside the repo, stay silent.
- `hermes skills trust` loads the repo's skills.
- The user's own `mcp_servers` and `hooks` stay as they were, and `uninstall` leaves the
  file byte for byte.

Checked on December 18, 2026 with Hermes v1.0.6 on Linux, against a copy of a real global
config: `hermes hooks list` reads every entry agents-setup writes, the auto-sync entry exits
0 for a session outside the repo, and after Hermes rewrites the file in between
(`hermes config set`), `sync` changes nothing and `uninstall` leaves the file byte for byte
as Hermes left it.

Not yet checked in a chat session with a model.

## What gets installed

Hermes has no project config: MCP servers and hooks exist only in its global config,
`~/.hermes/config.yaml` (or `$HERMES_HOME/config.yaml`), where they apply to every Hermes
session. agents-setup writes there only with your consent: answer yes when `install` asks,
or pass `--allow-global`. Without it, `install` lists what it skipped.

| Layer content | Where it goes                                                         | Per folder                                             |
| ------------- | --------------------------------------------------------------------- | ------------------------------------------------------ |
| `AGENTS.md`   | nothing to do: read natively                                          | from the repo root down to the folder Hermes starts in |
| rules         | nowhere: Hermes has no project rules                                  |                                                        |
| skills        | nothing to do: Hermes reads `.agents/skills/` at the repo root        | root layer only                                        |
| subagents     | skipped with a warning: Hermes has no subagent files                  |                                                        |
| MCP servers   | `mcp_servers` in the global config, with consent                      | no, active in every Hermes session                     |
| hooks         | `hooks` in the global config, with consent, through `hook-hermes.mjs` | yes: they act only for sessions inside this repo       |
| plugins       | nowhere: install them with `hermes plugins install`                   |                                                        |
| auto-sync     | an `on_session_start` hook in the global config, with consent         | yes: it acts only for sessions inside this repo        |

How agents-setup edits the global config:

- Only its own entries change, each marked with a `# managed by agents-setup for <repo>`
  comment; the rest of the file stays byte for byte, comments included. A file that uses a
  layout it cannot edit that way (flow style, `{ ... }`) is left untouched with an error.
- The file is copied to `.agents/.state/backup/` before each change, and a linked file stays
  a link.
- `uninstall` removes exactly those entries.

Hook events map to `on_session_start`, `pre_tool_call` (the hook's `match` is a regular
expression on the tool name), `post_tool_call` for `write_file` and `patch`, and
`on_session_end`, which Hermes fires after every turn.

Secret files, with consent and after approval (`permissions:.:secrets`):

- a `pre_tool_call` hook on `read_file` blocks reading a denied file of this repo, from
  any session folder, and tells the agent to ask for an exception;
- `approvals.deny` patterns block shell commands that name a denied file, such as
  `cat .env`, even under `--yolo`. They are global and hold no exceptions, so they match
  file names in every Hermes session, and a name an exception shares (`.env.*` next to
  `.env.example`) gets one pattern per existing denied file, or none when the names are
  equal; the hook still covers it. Because they match names in any command, they also
  block writes and unrelated commands, such as `cp .env.example .env`,
  `ssh -i ~/.ssh/id_rsa` or `jq '.api.key' f.json`, in every Hermes session.

Checked on December 3, 2026 with Hermes v0.23.1 on Linux, against a copy of a real global
config: `hermes hooks test` blocks `read_file` on denied files and lets exceptions through,
`hermes approvals test` denies `cat` of a denied name with exit code 3, the deny list merges
into an existing `approvals:` block, and `uninstall` restores the file byte for byte.

## Limits

- `.hermes.md` or `HERMES.md` replaces the whole `AGENTS.md` chain for Hermes. agents-setup
  never creates them and warns when it finds one.
- Rules are skipped with a warning: Hermes has no place for project rules. Point
  `AGENTS.md` at `.agents/rules/` instead.
- Hermes loads repo skills only after you run `hermes skills trust` in the repo, once per
  repo. The CLI reminds you until you do. Skills of nested layers are not loaded.
- Hermes asks you to approve each new or changed hook the first time it runs in
  `hermes chat`.
- A hook runs only when Hermes runs inside this repo. Sessions started through the Hermes
  gateway may run from another folder, and then the hook stays silent.
- Auto-sync runs at the first turn of a session, after Hermes built its prompt, so what it
  changes applies from the next session, or after `/reload skills` and `/reload mcp`.
  `on_session_open` fires earlier, but Hermes delivers it in the gateway, which may run
  from another folder. Without `node` the sync falls back to a note asking you to run
  `agents-setup sync`, which Hermes does not show.
- Secret files are partly blocked: `search_files`, `execute_code` scripts and shell commands
  that build a path (`cat $(ls)`, a script) can still read them. Without consent nothing is
  installed and `status` says `not blocked`.
