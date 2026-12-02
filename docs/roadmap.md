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

## After v1

- Adapters for Antigravity (IDE and CLI), Kimi, Cursor and GitHub Copilot. Until then,
  these agents can use agent mode.
- Auto-sync for Hermes Agent and OpenCode.
- Hooks for OpenCode, through a generated plugin (its plugin API differs between OpenCode
  1 and 2).
- A neutral `permissions` asset, for example denying agents read access to `.env` files.
- Commands and subagents as neutral asset types.
- `template update`: pull a newer version of an applied template into a project.
- Windows support (a PowerShell staleness check and Windows CI).
- Claude Code linked worktrees, whose local settings live in the main checkout.
- A Claude Code plugin that ships the `agents-setup` skill.
- A better name and a README that shows the tool in action.

## Open questions

- Does a Claude Code session started at the repo root load a sub-folder `.mcp.json`? If
  so, MCP servers could be scoped per folder there too.
