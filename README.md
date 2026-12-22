<p align="center">
  <img src="docs/assets/banner.svg" width="100%" alt="agents-setup: one .agents folder becomes the native config of Claude Code, Codex, OpenCode, Hermes Agent, Grok Build and GitHub Copilot">
</p>

<p align="center">
  <a href="https://github.com/darimanner/agents-setup/releases"><img src="https://img.shields.io/github/v/release/darimanner/agents-setup" alt="Release"></a>
  <a href="https://www.npmjs.com/package/agents-setup"><img src="https://img.shields.io/npm/v/agents-setup" alt="npm"></a>
  <a href="https://github.com/darimanner/agents-setup/actions/workflows/ci.yml"><img src="https://github.com/darimanner/agents-setup/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="package.json"><img src="https://img.shields.io/node/v/agents-setup" alt="Node"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#supported-agents">Supported agents</a> ·
  <a href="docs/formats.md">Formats</a> ·
  <a href="docs/agent-mode.md">Agent mode</a> ·
  <a href="docs/roadmap.md">Roadmap</a>
</p>

**One agent-neutral config for every coding agent.** Share rules, skills, subagents,
MCP servers, hooks and plugins with your team through one folder in the repo, scoped to the
parts of the codebase they belong to.

> [!NOTE]
> Version 2. Claude Code, Codex, OpenCode, Hermes Agent, Grok Build (formerly Cursor),
> GitHub Copilot, Antigravity, grok and Kimi Code work today, with the CLI or in agent mode. See
> [Status](#status).

## Why

Every coding agent wants its own files: `.claude/`, `.codex/`, `opencode.json`, `.hermes/`
and so on. A team that uses more than one agent either commits several copies of the same
setup, which drift apart, or shares nothing at all.

agents-setup keeps one source in the repo and turns it into each agent's native config on
each developer's machine. The generated files are never committed.

## What it looks like

The repo carries the shared config, at the root and in the folders that need their own:

```text
shop/
├── AGENTS.md
├── .agents/
│   ├── rules/testing.md        # for the whole repo
│   └── mcp.yaml                # context7, over http
├── frontend/
│   ├── AGENTS.md
│   └── .agents/
│       ├── rules/react.md      # paths: ["src/**/*.tsx"]
│       └── skills/ui-review/
└── backend/
    ├── AGENTS.md
    └── .agents/hooks.yaml      # ruff format after each edit
```

A frontend developer installs only what applies to them:

```bash
npx agents-setup install --agent claude-code --scope frontend
```

`pnpm dlx agents-setup` and `bunx agents-setup` work the same way. Node 24 or later is needed
either way, since the hooks run on it. The `agents-setup` package on PyPI is another project,
so do not use `uvx agents-setup`.

![Terminal recording: install asks before connecting the MCP server and leaves it waiting, approve adds it, and git status stays clean](docs/demo/demo.gif)

The backend hook is left out, the MCP server waits until they approve it, and none of the
written files shows up in `git status`. A teammate runs the same command with their own
agent and gets the same layers in its format:

| What you get                         | Claude Code                   | Codex                | OpenCode                   | Grok Build                    |
| ------------------------------------ | ----------------------------- | -------------------- | -------------------------- | ----------------------------- |
| Rules `testing` and `react`          | `.claude/rules/agents-setup/` | `.codex/config.toml` | `.opencode/opencode.jsonc` | `.cursor/rules/agents-setup/` |
| Skill `ui-review`                    | `frontend/.claude/skills/`    | read from `.agents/` | read from `.agents/`       | read from `.agents/`          |
| MCP server `context7`, once approved | `.mcp.json`                   | `.codex/config.toml` | `.opencode/opencode.jsonc` | `.cursor/mcp.json`            |
| Reading `.env` files and keys        | blocked                       | blocked              | partly blocked             | partly blocked                |

"Read from `.agents/`" means the agent finds the skill in that folder by itself, so there is
nothing to write (Codex and OpenCode find it when started in `frontend/` or below). "Partly
blocked" means some tools still can read the files: [details](docs/security.md#secret-files).

## How it works

1. The repo holds `AGENTS.md` files and `.agents/` folders: at the root and, if needed,
   inside any directory such as `frontend/` or `frontend/admin/`.
2. A teammate picks the agent they use and the part of the repo they work on, either with
   the CLI or by asking their agent.
3. agents-setup writes the agent's native config into its project or local scope, keeps it
   out of git, and records what it wrote.
4. After `git pull`, changed items are synced again. New commands, MCP servers and plugins
   wait for the user's approval first.

## Quick start

With the CLI (Node.js 24 or later):

```bash
npx agents-setup install --agent claude-code --scope frontend
```

Run it without flags to choose interactively. Then, as the repo changes:

```bash
npx agents-setup sync              # apply what changed after git pull
npx agents-setup sync --check      # exit 1 if out of date or waiting for approval
npx agents-setup approve --list    # what waits for approval, and why
npx agents-setup approve           # approve it in your terminal
npx agents-setup uninstall         # remove exactly what was written
```

`--dry-run` shows what would change; `--yes` approves everything in the plan.

Every supported agent syncs on its own (Hermes Agent and Kimi Code only with your consent).
At session start a script asks git whether any `AGENTS.md` or `.agents/` file changed,
which takes milliseconds and needs neither Node nor the network, and runs `sync` only then.
Turn it off with `install --no-auto-sync`.

Or with your agent, in plain words, once it has the skill
(`npx agents-setup skill install --agent claude-code`):

> Set up this project for me. I work on the frontend.

In Claude Code the skill is also a plugin: `/plugin marketplace add darimanner/agents-setup`,
then `/plugin install agents-setup@agents-setup`.

The agent runs the CLI for you and asks you to confirm anything that would run code on your
machine. You can also ask it to check that everything is safe to install first. Details:
[docs/agent-mode.md](docs/agent-mode.md).

Starting a new project, or adding agents-setup to an existing one:

```bash
npx agents-setup init                                 # the default template
npx agents-setup init --template gh:you/your-template
```

Then ask your agent to write the `AGENTS.md` files and fill in the layers. In a project
that already has layers, `npx agents-setup add gh:you/your-template --into backend` merges
a template into one of them, `npx agents-setup template update` brings a newer version of
an applied template in without losing your edits, and
`npx agents-setup template create ../your-template` turns a project's layers into a
template. Details: [docs/templates.md](docs/templates.md).

## Concepts

- **Layer:** a directory that contains `.agents/`, with an `AGENTS.md` beside it. The repo
  root is always a layer. Details: [docs/formats.md](docs/formats.md).
- **Scope:** the part of the repo you work on, named by a layer's path, for example
  `frontend`. Selecting it also brings the layers above and below it. Details:
  [docs/scopes.md](docs/scopes.md).
- **Approval:** hook commands, MCP servers and plugins can run code, so they are installed
  only after you approve them. Details: [docs/security.md](docs/security.md).
- **Template:** a reusable bundle of layers you can create, share and apply. Details:
  [docs/templates.md](docs/templates.md).

## How it differs

Tools such as [rulesync](https://github.com/dyoshikawa/rulesync) and
[Ruler](https://github.com/intellectronica/ruler) already generate per-agent files from one
source. agents-setup makes different choices:

- **Two ways in.** Run the CLI, or ask your agent: it follows the bundled skill, runs the
  setup for you and asks before approving anything.
- **Scopes by folder.** Any directory can carry its own layer. You say which part of the
  repo you work on, and its settings load where the agent supports per-folder loading.
- **Approval before code runs.** Hook commands, MCP servers and plugins are installed only
  after you approve them, and a changed one waits for approval again, also after
  `git pull`.
- **Secrets stay out of reach.** Agents are denied reading `.env` files, keys and token
  files out of the box, and each agent's protection level is shown, never overstated.
- **Your config is never overwritten.** Files agents-setup did not create are left alone,
  generated files you edited are kept, and shared config files get only the keys and list
  items agents-setup owns.
- **Nothing to commit.** Generated files stay out of git through `.git/info/exclude`, so an
  install changes nothing your teammates see.
- **Updates and a clean exit.** Installed items follow the repo after `git pull`, and
  `uninstall` removes exactly what was written.
- **Templates of your own.** Bundle the tools you use into a template, share it, and apply
  it to new or existing projects.

## Supported agents

| Agent                                     | Rules          | Skills | Subagents | MCP servers | Hooks      | Plugins     | Auto-sync  | `.env` and keys |
| ----------------------------------------- | -------------- | ------ | --------- | ----------- | ---------- | ----------- | ---------- | --------------- |
| [Claude Code](docs/agents/claude-code.md) | ✓              | ✓      | ✓         | ✓           | ✓          | ✓           | ✓          | blocked         |
| [Codex](docs/agents/codex.md)             | ✓              | ✓      | ✓         | ✓           | ✓          | ✓           | ✓          | blocked         |
| [OpenCode](docs/agents/opencode.md)       | ✓              | ✓      | ✓         | ✓           | ✓          | ✓           | ✓          | partly blocked  |
| [Hermes Agent](docs/agents/hermes.md)     | AGENTS.md only | ✓      | no        | asks first  | asks first | you install | asks first | partly blocked  |
| [Grok Build](docs/agents/grok-build.md)   | ✓              | ✓      | ✓         | ✓           | ✓          | you install | ✓          | partly blocked  |
| [GitHub Copilot](docs/agents/copilot.md)  | ✓              | ✓      | ✓         | ✓           | ✓          | ✓           | ✓          | partly blocked  |
| [Antigravity](docs/agents/antigravity.md) | ✓              | ✓      | ✓         | ✓           | ✓          | no          | ✓          | partly blocked  |
| [grok](docs/agents/grok.md)               | ✓              | ✓      | ✓         | ✓           | ✓          | no          | ✓          | partly blocked  |
| [Kimi Code](docs/agents/kimi.md)          | ✓              | ✓      | ✓         | ✓           | asks first | no          | asks first | partly blocked  |

- **✓**: works after `install`.
- **asks first**: the agent keeps this only in your global config, which is changed only if
  you agree.
- **you install**: you add the plugin in the agent yourself; `install` warns you about it.
- **AGENTS.md only**: the agent has no place for project rules, so it sees only what
  `AGENTS.md` says or points at.
- **no**: agents-setup does not set this up for the agent.
- **blocked**: the agent's own tools refuse to read `.env` files, keys and token files.
- **partly blocked**: some tools refuse, others (often the shell) can still read them.
  Details: [docs/security.md](docs/security.md#secret-files).
- grok is the terminal agent of Grok Build; the Grok Build row covers its editor.
- Any other agent can follow the skill by hand in
  [agent mode](docs/agent-mode.md#agents-without-an-adapter).

Per-agent details: [docs/agents/](docs/agents/README.md).

## Status

- Version 2: the layer format and commands are stable. A change that older releases cannot
  read comes with a new [format version](docs/formats.md).
- Works today: `init`, `add`, `install`, `sync`, `approve`, `uninstall`, `status`,
  `validate`, `skill install`, `template create` and `template update`, for Claude Code, Codex, OpenCode,
  Hermes Agent, Grok Build, GitHub Copilot, Antigravity, grok and Kimi Code.
- macOS, Linux and Windows. On Windows hooks run through `node`, and skills are copied where
  symlinks are refused: [details](docs/agents/README.md#windows). Windows is covered by CI
  tests only: no agent has been checked live there, so it should work but is not verified.
- What each release brought: [docs/roadmap.md](docs/roadmap.md).

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

**Prior art.** [rulesync](https://github.com/dyoshikawa/rulesync) and
[Ruler](https://github.com/intellectronica/ruler) solve a similar problem with a different
approach; facts about where each agent keeps its config are cross-checked against them.
agents-setup's code is its own. If code is ever ported from either (both MIT), that file
keeps their license notice.

## License

[MIT](LICENSE)
