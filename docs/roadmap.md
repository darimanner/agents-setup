# Roadmap

What is planned, in order. Each step is one or more pull requests with tests and docs.
Ideas and requests are welcome as [issues](https://github.com/darimanner/agents-setup/issues).

## Done

- **Layers and formats**: layer discovery, scopes, parsers for rules, skills, MCP servers,
  hooks, plugins and manifests, secret checks, `agents-setup validate` and `status`.
- **Apply engine**: plans, per-agent state, path safety, ownership (never overwrite what
  agents-setup did not create), owned keys and array items in shared JSON, approvals by
  fingerprint, `.git/info/exclude`, exact uninstall.
- **Claude Code adapter** with the `install`, `sync`, `approve` and `uninstall` commands
  and `--dry-run`: rules copied with per-folder `paths`, skills linked per folder, MCP
  servers, hooks (through a shared runner) and plugins in local settings.
- **OpenCode adapter**: one overlay file, `.opencode/opencode.jsonc`, with rules as
  `instructions`, MCP servers and npm plugins.
- **Codex adapter**: rules as `developer_instructions`, MCP servers, hooks and plugins in
  `.codex/config.toml`; each agent gets its own hook runner.
- **Auto-sync** for Claude Code and Codex: a session-start hook asks git whether any layer
  changed, without Node or the network, and runs `sync` only then. `--no-auto-sync` turns
  it off.
- **Hermes Agent adapter**: MCP servers and hooks in its global config, only with consent,
  edited in place so the rest of the file stays byte for byte.
- **Agent mode**: the `agents-setup` skill and `skill install`, so an agent can run the
  setup for you, ask before approving, review pending items for safety, set up an agent
  that has no adapter by hand, or write the layers for a new project.
- **First npm release** (0.1.0), so `npx agents-setup` works without a clone. When the CLI
  that auto-sync was installed with is gone, it runs the same version through `npx`.
- **Templates**: `init` from a local folder, GitHub or any git URL, with a default template
  that brings the skill; `add` merges a template into one layer of a project by entry
  name; `template create` turns a project's layers into a template.
- **1.0**: the format and commands are stable. Unknown keys in layer files are warnings,
  and a newer format version asks for a newer agents-setup.
- **1.1**: secret files (`.env`, keys, tokens) are denied to every agent, with team and
  personal exceptions and a protection level per agent; adapters for Cursor and GitHub
  Copilot; `install --add` adds a scope to the installed ones.
- **1.2**: subagents in `.agents/agents/`, one file shared by the agents that read the same
  folder; commands documented as skills with `disable-model-invocation`; hooks for
  OpenCode through a generated plugin (OpenCode 1 and 2); auto-sync for OpenCode and
  Hermes Agent; the Cursor adapter renamed to Grok Build, with `cursor` kept as an alias
  and installs migrated on the next `sync`.

## Toward 2.0

Grouped into a few releases, so each one is worth updating for. Until an agent has an
adapter, it can use agent mode.

### 1.3

- `template update`: pull a newer version of an applied template into a project.
- A Claude Code plugin that ships the `agents-setup` skill.
- An adapter for Antigravity (App, IDE and CLI).
- Left over from 1.2:
  - `validate` reports two items that land in one file (`a/b` and `a__b`, or names that
    differ only in case), as `install` and `sync` already refuse them.
  - In a `sync` of several agents, such a clash stops only the agent it affects.
  - Subagent frontmatter quotes strings that YAML 1.2 reads as numbers, such as `0o17`.
  - `uninstall --agent cursor` from 1.1.0 removes subagent files that Claude Code or
    Copilot still share: say so in the upgrade notes or guard against it.
  - OpenCode: check stop hooks in the interactive TUI (`opencode run` exits with the turn
    and never runs them) and whether a forked session with a `parentID` skips its hooks.
  - Live checks not done yet: Grok Build, OpenCode 1, and Copilot in VS Code reading
    `.claude/agents/`.

### 1.4

- Adapters for Kimi and the `grok` CLI of Grok Build (formerly Cursor), which reads other
  files than the editor.
- Windows support (a PowerShell staleness check and Windows CI).
- Claude Code linked worktrees, whose local settings live in the main checkout.

### 2.0

- A better name and a README that shows the tool in action.
- Any breaking change gathered on the way.
- On npm and as a prebuilt tarball on the GitHub release. 1.2 and later 1.x releases are
  git tags only; npm keeps 1.1.0 until then.
