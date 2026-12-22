# Formats

> Format version 1, named in the root `.agents/manifest.yaml`. A change that older releases
> of agents-setup cannot read comes with a new format version, and those releases then ask
> you to update instead of guessing.

## Layout

```
AGENTS.md                      root instructions, read natively by most agents
.agents/
  manifest.yaml                root only: format version, applied templates
  rules/<name>.md              always-on instructions, one topic per file
  skills/<name>/SKILL.md       Agent Skills format, passthrough
  agents/<name>.md             subagents: name, description, prompt
  mcp.yaml                     MCP servers
  hooks.yaml                   lifecycle hooks
  plugins.yaml                 plugin references, per agent
  permissions.yaml             files agents may not read
  permissions.local.yaml       your own exceptions, never committed
frontend/
  AGENTS.md
  .agents/                     same shape, minus manifest; optional `layer.yaml`
    layer.yaml                 optional: description shown in the scope picker
    rules/  skills/  agents/  mcp.yaml  hooks.yaml  plugins.yaml  permissions.yaml
  web/
    AGENTS.md
    .agents/...
```

Every part of a layer is optional. Add `.agents/.state/` to your `.gitignore`: it holds
local state for each developer.

A key that a file does not define, such as `evn` instead of `env`, is ignored with a
warning in `validate`, `install` and `sync`. Skill frontmatter is the exception: skills
follow the Agent Skills format, and agents add keys of their own.

The layout follows existing conventions on purpose. Several agents already read
`AGENTS.md` and `.agents/skills/` directly, so for them there is nothing to generate.

## AGENTS.md

Plain Markdown, committed, one per layer that needs instructions. agents-setup does not
generate or rewrite it, with one exception: for agents that have no place for extra rules,
a short block with fixed markers may be added that points to the layer's `.agents/rules/`.

## Rules

`.agents/rules/<name>.md`, Markdown, one topic per file. Optional frontmatter:

```text
---
description: Testing conventions
paths: ["src/**/*.test.ts"]
---

- Use Vitest...
```

`paths` are globs relative to the layer directory and narrow where the rule applies inside
the layer. Rules must sit directly in `rules/`; files in subfolders are skipped with a
warning. A `trigger` key, which Antigravity puts in its own rule files, is accepted and
ignored: agents-setup sets it in the copies it writes for that agent.

## Names

Rule file names, skill folders, subagent names, MCP server names and hook names end up in
generated paths, so they use letters, digits, `.`, `_` and `-`, and start with a letter or
digit. A nested layer's `/` becomes `__` in those paths, so `a/b` and a folder named `a__b`
can clash; `validate`, `install` and `sync` refuse two items that would land in one file.

## Skills

`.agents/skills/<name>/SKILL.md` in the [Agent Skills](https://agentskills.io) format, with
`name` and `description` in the frontmatter. The `name` must match the folder name. Skills
are linked or copied as they are.

## Commands

A command is a skill that runs only when you call it, such as `/release`. Add
`disable-model-invocation: true` to its frontmatter:

```
---
name: release
description: Tag and publish a release
disable-model-invocation: true
---
Steps...
```

Claude Code, Grok Build, Copilot (CLI and VS Code) and OpenCode 2 honor the key: the skill is
offered as a slash command and the model does not load it on its own. Codex reads its own
setting instead, `policy.allow_implicit_invocation: false` in `agents/openai.yaml` inside
the skill folder; add that file next to `SKILL.md` if you use Codex. Hermes documents no such
setting, so there the model may load a command skill when it looks relevant. There is no
separate command format: the agents are folding their own command files into skills.

## Subagents

`.agents/agents/<name>.md` defines a subagent: a helper the main agent can hand a task to.

```
---
name: reviewer
description: Reviews a diff for bugs before a commit
---
You review the staged diff. Report bugs with file and line; ignore style.
```

`name` (equal to the file name without `.md`) and `description` are required; the body is
the subagent's prompt. Other keys, such as `model` or `tools`, warn and are not carried:
they differ between agents. The same name in two layers is an error, even when only one of
them is in an agent's scopes, since each agent has one project-level place for subagents. A subagent from a nested layer is written
there too, with a warning.

| Agent                                   | Written to                                                              |
| --------------------------------------- | ----------------------------------------------------------------------- |
| Claude Code, GitHub Copilot, Grok Build | `.claude/agents/<name>.md`                                              |
| OpenCode                                | `.opencode/agents/<name>.md`, with `mode: subagent`                     |
| Codex                                   | `.codex/agents/<name>.toml` (`developer_instructions` holds the prompt) |
| Antigravity                             | nothing written: it reads `.agents/agents/` itself                      |
| grok                                    | `.grok/agents/<name>.md`                                                |
| Kimi Code                               | nested layers: `.kimi-code/agents/<name>.md`; root: read natively       |
| Hermes Agent                            | skipped with a warning: Hermes has no subagent files                    |

Copilot and Grok Build also read `.claude/agents/`, so the three share one file instead of
offering each subagent twice. The file is the same whichever of them writes it; it stays
while any of them is installed and goes with the last `uninstall`. Subagents run no code
of their own, so they need no approval.

## MCP servers

`.agents/mcp.yaml`:

```yaml
servers:
  context7:
    transport: http # http | stdio
    url: https://mcp.context7.com/mcp
    headers: { Authorization: "Bearer ${CONTEXT7_TOKEN}" }
  postgres:
    transport: stdio
    command: uvx
    args: [postgres-mcp, --access-mode=restricted]
    env: { DATABASE_URL: "${DATABASE_URL}" }
```

Servers start in the folder the agent starts in. One that must run elsewhere, such as
`shadcn`, which needs the folder of its `components.json`, changes folder itself:

```yaml
servers:
  shadcn-web:
    transport: stdio
    command: sh
    args: [-c, "cd frontend/web && exec npx shadcn@4.24.1 mcp"]
```

Secrets are only allowed as `${VAR}` references, resolved from each developer's
environment. `validate` checks `url`, `headers`, `command`, `args` and `env`:

- a known credential format (`sk-`, `ghp_`, `github_pat_`, `xoxb-`, `AKIA`, `glpat-` and
  similar) is an error, and the server is not installed;
- any other long token of letters and digits is a warning, since ids and hashes look the
  same.

Write a hook command that contains `{file}` or other braces as a block value or in quotes,
not inside a `{ ... }` flow mapping, where YAML reads the braces as syntax.

## Hooks

`.agents/hooks.yaml`:

```yaml
hooks:
  format-python:
    event: after-edit # session-start | before-tool | after-edit | stop
    match: "**/*.py" # file glob for edit events, tool name for before-tool
    command: uv run ruff format {file}
```

Each adapter maps the events to the agent's own names. An event the agent does not support
is skipped with a warning; it is never approximated silently. A `before-tool` match is a
regular expression over the tool name (`Read|Write`); `validate` rejects one that does not
compile. The syntax is JavaScript's, so inline flags such as `(?i)` are rejected: write
`[Ss]hell` instead.

## Plugins

`.agents/plugins.yaml` references plugins per agent. The plugin code is never stored in
the repo: the agent installs and updates it by its own rules, including a disabled
auto-update.

```yaml
plugins:
  claude-code:
    - name: superpowers
      marketplace: claude-plugins-official
  opencode:
    - name: opencode-wakatime # npm package
```

## Permissions

Agents are denied reading secret files. These globs are denied at any depth of the repo,
even without a file:

- env: `.env`, `.env.*`, `*.env`, except `.env.example`, `.env.sample` and `.env.template`;
- keys and certificates: `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.keystore`, `*.jks`,
  `id_rsa*`, `id_ecdsa*`, `id_ed25519*`;
- tokens: `.npmrc`, `.pypirc`, `.netrc`, `credentials.json`, `service-account*.json`,
  `*.tfvars`.

`.agents/permissions.yaml` adds rules for the team, and `.agents/permissions.local.yaml`
adds your own; `install` keeps the local file out of git in every layer.

```yaml
read:
  deny:
    - "**/secrets/**"
  allow: # exceptions out of deny; they open nothing else
    - "**/.local.env"
defaults: false # root layer only: turns the built-in list off
```

Globs are relative to the layer's folder, as in hooks; a trailing `/` means everything in
that folder. Braces, `[ ]` and a leading `!` are rejected, since agents and git read them
differently. Run `sync` after changing either file. How firmly each agent keeps the rules differs; `status` shows it and
[security.md](security.md#secret-files) explains it.

## Manifest

`.agents/manifest.yaml`, root layer only:

```yaml
version: 1
```

Applying a template adds a `templates:` entry recording its source, version and files, and
`into` when `add` put it in a layer other than the root. See [templates.md](templates.md).
