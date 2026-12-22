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

- **1.3**: `template update` pulls a newer version of an applied template into a project
  and keeps your edits; a Claude Code plugin ships the `agents-setup` skill; an adapter for
  Antigravity (App, IDE and CLI); `validate` and `sync` report path clashes per agent.
- **1.4**: adapters for the `grok` terminal agent and Kimi Code CLI; Windows support (hooks
  and auto-sync run as `node` scripts, skills are copied where symlinks are refused, CI runs
  on Windows); Claude Code in a linked worktree; Copilot hooks on the camelCase events of
  the Copilot harness. Checked live: OpenCode 2.5 stop hooks in the TUI and in forked
  sessions, Grok Build and Copilot in VS Code reading `.claude/agents/`, the Antigravity
  IDE applying a `model_decision` rule with `paths`.
- **1.5**: Kimi Code hooks and auto-sync in its global `config.toml`, with consent; a TOML
  file agents-setup did not create is edited as text, in its own `[[hooks]]` tables only.
  Windows hook commands hold for a repo path with `$`, a backtick or `%`. A Kimi skill that
  two nested layers share is linked once. Back on npm, after 1.1.0.
- **1.5.1**: npm releases come from CI through trusted publishing, staged until a maintainer approves
  them with 2FA. The README says Windows is not checked live.
- **2.0**: Node 24 or later; the old `cursor` agent id is gone in favor of `grok-build`; the
  skill lists every adapter; `install` and `status` say in plain words whether secret files are
  blocked; the README shows a recording and what each agent gets from the same layers.

## Next

Nothing is planned. Open items live in
[issues](https://github.com/darimanner/agents-setup/issues). Until an agent has an adapter,
it can use agent mode.
