# Claude Code

Verified against the official Claude Code docs on November 10, 2026
([memory](https://code.claude.com/docs/en/memory), [skills](https://code.claude.com/docs/en/skills),
[MCP](https://code.claude.com/docs/en/mcp), [hooks](https://code.claude.com/docs/en/hooks),
[settings](https://code.claude.com/docs/en/settings)). Needs Claude Code 2.1.277 or newer
for native `AGENTS.md` support.

## What gets installed

| Layer content | Where it goes                                                                    | Per folder                                                    |
| ------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `AGENTS.md`   | nothing to do: read natively                                                     | yes, loaded when Claude works in that folder                  |
| rules         | read-only copies in `.claude/rules/agents-setup/`                                | yes, through `paths`; nested layers get their folder prefixed |
| skills        | links in `<layer>/.claude/skills/<name>`                                         | yes, nested skills load when Claude works in that folder      |
| subagents     | `.claude/agents/<name>.md`, shared with Copilot and Grok Build                   | no, nested ones apply to the whole repo                       |
| MCP servers   | `.mcp.json`, enabled in `.claude/settings.local.json`                            | no, active for the whole project                              |
| hooks         | `.claude/settings.local.json`, through `.agents/.state/bin/hook-claude-code.mjs` | yes, `after-edit` only fires for files in the hook's layer    |
| plugins       | `enabledPlugins` (and `extraKnownMarketplaces`) in `.claude/settings.local.json` | no                                                            |

Hook events map to `SessionStart`, `PreToolUse` (the hook's `match` is the tool matcher),
`PostToolUse` for `Write`, `Edit` and `MultiEdit` (the hook's `match` is a file glob,
relative to its layer), and `Stop`. `{file}` becomes the edited file's path, relative to
the repo root and shell-quoted.

Plugins need a `marketplace`. For a marketplace other than `claude-plugins-official`, give
it a `source`: `owner/repo` for GitHub or a git URL.

Auto-sync is a `SessionStart` hook that runs `.agents/.state/bin/autosync-claude-code.sh`.
It syncs only when an `AGENTS.md` or `.agents/` file changed; Claude Code may load the
update in the next session.

## Limits

- Claude Code reads `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` instead of
  `AGENTS.md` when one exists in the folder or above it. agents-setup never creates them
  and warns when it finds one.
- Rules are copies, not links: Claude Code does not load linked rules that use `paths`.
  Edit the source in `.agents/rules/`; `sync` updates the copy.
- Secret files are denied with `Read(//<repo>/<glob>)` rules in `permissions.deny`. The
  path is absolute: a single leading slash anchors at the folder Claude Code started in, so
  a session started in `web/` could read the root `.env` (checked with Claude Code 2.1.353).
  Run `sync` after moving the repo. A repo path with glob characters (`*?[]{}`) would turn
  the path into a pattern, so there the rules fall back to `Read(/<glob>)` with a warning,
  and hold only for sessions started at the repo root. A deny always beats an
  allow, so a glob that covers an exception, such as `**/.env.*` next to `.env.example`, is
  written as one rule per existing file; run `sync` after adding such a file (checked with
  Claude Code 2.1.334).
- Deny rules do not see every shell command that prints a file: with them alone, Claude Code
  2.1.353 ran `bash -c "cat .env"`, `source .env`, `python3 -c`, `rg --no-ignore` and
  `docker compose config`. A `PreToolUse` hook on `Bash` refuses those; it installs without
  approval, like the deny rules, since it runs only the agents-setup runner.
- MCP servers go to the root `.mcp.json`, for every selected scope. Claude Code reads a
  folder's `.mcp.json` only when it starts in that folder or below, and a session started
  at the root never loads one from a sub-folder, even after it works there (checked with
  Claude Code 2.1.334).
- Settings in `.claude/settings.local.json` (hooks, enabled MCP servers, plugins) apply
  after you trust the folder in Claude Code.
- In a linked git worktree, Claude Code reads the local settings file of the main checkout
  and the worktree's own one: deny rules and hooks from both apply (checked with Claude Code
  2.1.353). agents-setup writes only the worktree's file; an install in the main checkout
  also reaches the worktree's sessions.
