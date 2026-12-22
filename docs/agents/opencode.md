# OpenCode

Verified on November 10, 2026 against the official OpenCode docs
([config](https://opencode.ai/docs/config), [rules](https://opencode.ai/docs/rules),
[skills](https://opencode.ai/docs/skills), [MCP servers](https://opencode.ai/docs/mcp-servers),
[plugins](https://opencode.ai/docs/plugins)) and checked live with OpenCode 1.18. The config
uses the version 1 shapes, which OpenCode 2 also reads. Hooks and auto-sync were added on
December 18, 2026 against the [V2 plugin docs](https://opencode.ai/docs/build/plugins) and
checked live with OpenCode 2.5.1.

## What gets installed

Config goes into one file, `.opencode/opencode.jsonc`. OpenCode loads it after a root
`opencode.json` and lets it override that file, so a committed `opencode.json` stays
untouched. Hooks and auto-sync run through a generated plugin,
`.opencode/plugins/agents-setup.js`.

| Layer content | Where it goes                                        | Per folder                                                 |
| ------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                         | yes, loaded when OpenCode reads files in that folder       |
| rules         | `instructions`: the rule files themselves, no copies | no: rules of the selected scopes are always loaded         |
| skills        | nothing to do: OpenCode reads `.agents/skills/`      | only from the folder OpenCode starts in and the ones above |
| subagents     | `.opencode/agents/<name>.md`, `mode: subagent`       | no, nested ones apply to the whole repo                    |
| MCP servers   | `mcp`, with `${VAR}` turned into `{env:VAR}`         | no, active for the whole project                           |
| hooks         | the agents-setup plugin, one spec file per hook      | yes, after-edit hooks fire for files in their layer        |
| plugins       | `plugin`: npm packages, pinned when `version` is set | no                                                         |

Plugins for OpenCode are listed under `opencode:` in `plugins.yaml`; `name` is the npm
package.

### Hooks and auto-sync

The plugin is the same file in every repo and needs no approval. Each hook is written to
its own file under `.agents/.state/opencode-hooks/` only after you approve it; the plugin
reads those files when OpenCode starts and runs each one through the shared hook runner,
like the other agents. One default export serves both versions: OpenCode 2 calls `setup`,
OpenCode 1 calls `server`.

| Event           | OpenCode 2                                   | OpenCode 1            |
| --------------- | -------------------------------------------- | --------------------- |
| `session-start` | the first prompt of a session                | `session.created`     |
| `before-tool`   | `tool` hook `execute.before`                 | `tool.execute.before` |
| `after-edit`    | `tool` hook `execute.after`, edit tools only | `tool.execute.after`  |
| `stop`          | `session.execution.succeeded`                | `session.idle`        |

- A before-tool hook blocks the call by exiting with 2; its stderr becomes the error the
  model sees. Its `match` is a regular expression over the tool name, case-insensitive.
  OpenCode 2 calls its shell tool `shell`, OpenCode 1 `bash`: `match: bash` covers both.
- after-edit fires for `edit`, `write`, `multiedit`, `patch` and `apply_patch`, once per
  file of a patch.
- OpenCode 2 can create a session before a plugin's event subscription sees it, so
  session-start and auto-sync run when the session's first prompt arrives. The prompt
  waits for them, so a sync lands before the prompt's skills are resolved.
- A subagent's session (one with a parent) runs no session-start, auto-sync or stop of its
  own. OpenCode 2 sends a subagent's first prompt before its `session.created` event, so
  the plugin asks OpenCode for the session's parent.
- With `opencode run` (2.5.1) the `stop` hooks did not run in a live check: the process
  exits as the turn ends. The interactive TUI was not checked.
- Auto-sync runs the same check script as for other agents at session start; it never
  blocks the session. The plugin drops the script's output, so the note that asks you to
  run `agents-setup sync` by hand (when the CLI is gone) does not show.
- A missing runner, no `node`, a broken spec file or a hook that takes longer than 60
  seconds lets the call through.
- The plugin reads the spec files at each call, so new, changed and removed hooks take
  effect right after a sync, without restarting OpenCode.

Secret files are denied with the v1 `permission.read` key, which OpenCode 2 still reads
and turns into ordered rules after its own defaults (checked with `opencode debug agents`
on 2.4.2). Its `*` also crosses folders, and paths are relative to where OpenCode starts,
so each deny glob gets a `*/` variant as well: `**/.env` becomes `.env` and `*/.env`.
OpenCode lets the last matching rule win, so exceptions come after the denies; a wildcard
would open more than its glob, so each exception names an existing file, relative and
absolute. An exception file created later stays denied until the next `sync`.

## Limits

- A rule's `paths` is not applied: OpenCode has no per-file instructions, so every rule of
  the selected scopes is always loaded, frontmatter included.
- Skills of a nested layer, such as `frontend/.agents/skills`, load only when OpenCode
  starts in `frontend/` or below. The CLI warns about them.
- OpenCode 1 loads the plugin from 1.18.29 on; older releases cannot load a plugin that
  serves both versions. Only OpenCode 2 was checked live; the OpenCode 1 entry follows the
  docs and the `@opencode-ai/plugin` 1.18.32 types.
- If you keep your own untracked `.opencode/opencode.jsonc`, agents-setup adds its keys to
  it, but only while it is plain JSON: a file with comments is left untouched, and so is
  a file tracked by git.
- Secret files are kept from the read tool only, so they are partly blocked: OpenCode
  matches shell rules against the command text, which cannot tell reliably which files a
  command reads. Because `*` crosses folders, a rule may also match a few more paths than
  its glob.
- A config that already uses the v2 `permissions` list gets no secret-file rules, since
  OpenCode prefers v2 values; the CLI warns and `status` says `not blocked`.
