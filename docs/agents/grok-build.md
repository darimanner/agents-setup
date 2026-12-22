# Grok Build (formerly Cursor)

Cursor was renamed Grok Build in November 2026. The agent id is `grok-build`. The old id
`cursor` is gone since 2.0: `--agent cursor` fails and names the new id, and a `cursor:` key
in `plugins.yaml` gets a warning. An install made under `cursor` still moves to the new id,
approvals kept, on the next `install`, `sync`, `approve` or `uninstall` (auto-sync runs one
at the next session, since `sync --quiet` still takes the old id from 1.1 scripts);
`status` only reads, so it shows the install after that. The files stay where the editor
reads them, under `.cursor/`.

Coming from 1.1.0: update agents-setup before you uninstall, and use `grok-build`. The 1.1.0
`uninstall` removes subagent files that Claude Code and Copilot still share; later releases
keep them while another agent uses them.

Verified on December 7, 2026 against the official docs, which now live at
[docs.grok.com](https://docs.grok.com/build/agents-window/rules) since Cursor became Grok
Build ([rules](https://docs.grok.com/build/agents-window/rules),
[skills](https://docs.grok.com/build/agents-window/skills),
[MCP](https://docs.grok.com/build/agents-window/mcp),
[hooks](https://docs.grok.com/build/agents-window/hooks),
[ignore file](https://docs.grok.com/build/agents-window/reference/ignore-file)). Not
checked live: Cursor was not installed on the test machine.

The adapter targets the desktop app (the Agents Window): the `.mdc` rules and the
`beforeReadFile` hook apply there only. The `grok` TUI reads other files (`.grok/rules/`,
`.grok/hooks/`) and has its own adapter, [`grok`](grok.md). The legacy `cursor-agent` is
not supported.

## What gets installed

| Layer content | Where it goes                                                   | Per folder                                  |
| ------------- | --------------------------------------------------------------- | ------------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                                    | yes, nested files apply to their folder     |
| rules         | copies in `.cursor/rules/agents-setup/*.mdc`                    | yes, through `globs`                        |
| skills        | nothing to do: Cursor reads every `.agents/skills/` in the repo | yes, each folder applies to its own subtree |
| subagents     | `.claude/agents/<name>.md`, shared with Claude Code and Copilot | no, nested ones apply to the whole repo     |
| MCP servers   | `.cursor/mcp.json`, with `${VAR}` turned into `${env:VAR}`      | no, active for the whole project            |
| hooks         | `.cursor/hooks.json`, through the shared runner                 | yes, the runner filters edits by layer      |
| plugins       | skipped with a warning: Cursor installs plugins from its app    |                                             |
| auto-sync     | a `sessionStart` hook                                           |                                             |

A rule from the root layer without `paths` gets `alwaysApply: true`. A rule with `paths`,
or any rule from a nested layer, gets `globs` relative to the repo root and
`alwaysApply: false`, so Cursor attaches it when a matching file is in context.

Hook events map as follows: `after-edit` to `afterFileEdit`, `before-tool` to `preToolUse`
(the hook's `match` is the tool matcher, in Cursor's names such as `Shell`, `Read`,
`Write`), `session-start` to `sessionStart`, `stop` to `stop`. Project hooks run in trusted
workspaces only.

Secret files are kept from the agent's read tool by a `beforeReadFile` hook that runs the
agents-setup runner. It decides when the file is read, so an exception works as soon as
it is in `permissions.local.yaml` and synced, and so does a secret file created later.

## Limits

- Secret files are partly blocked: the hook covers the agent's read tool, not the terminal or
  MCP tools. `.cursorignore` is left alone; Cursor already ignores `.gitignore`d files and
  `.env*` by default, and its docs say the file is not a security boundary.
- agents-setup never writes a file tracked by git. If your team commits
  `.cursor/hooks.json` or `.cursor/mcp.json`, the hooks or MCP servers from the layers are
  skipped, the CLI says so, and `status` shows `.env files and keys: not blocked`.
- Cursor sees the skills of every layer, not only the selected scopes, since it finds
  `.agents/skills/` folders itself.
- If Claude Code is installed too, its links in `.claude/skills/` are another folder
  Cursor reads, so a skill may be listed twice.
- Grok Build splits `globs` at commas, so a brace choice like `src/**/*.{ts,tsx}` is
  written out as `src/**/*.ts,src/**/*.tsx`. Any other comma in a glob breaks it; the CLI
  warns.
- Every file read starts Node for the hook. Not measured on a large repo.
- Cursor blocks a permission hook whose output is not a decision, so the runner always
  prints one, and so does the hook command when the runner is missing. A `before-tool`
  command may print its own `{"permission": ...}`; any other output is replaced with
  `allow`, and exit code 2 still denies.
- If Cursor cannot find `node` on its `PATH` (for example a Node from nvm and Cursor
  started from the Dock), the hooks answer `allow` and secret files stay readable.
