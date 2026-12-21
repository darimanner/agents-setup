# Agent mode

Instead of running the CLI yourself, ask your coding agent:

> Set up this project for me. I work on the frontend.

The agent follows the `agents-setup` skill: it runs the CLI with its own agent id and your
scopes, tells you what was installed, and asks you before anything that would run code on
your machine is approved.

## Give your agent the skill

```bash
npx agents-setup skill install --agent claude-code
```

This copies the skill into the folder your agent reads skills from in your home directory,
so it works in every project:

| Agent        | Folder                                  |
| ------------ | --------------------------------------- |
| Claude Code  | `~/.claude/skills/agents-setup/`        |
| Codex        | `~/.agents/skills/agents-setup/`        |
| OpenCode     | `~/.agents/skills/agents-setup/`        |
| Hermes Agent | `~/.hermes/skills/agents-setup/`        |
| Grok Build   | `~/.agents/skills/agents-setup/`        |
| Copilot      | `~/.agents/skills/agents-setup/`        |
| Antigravity  | `~/.gemini/config/skills/agents-setup/` |
| grok         | `~/.agents/skills/agents-setup/`        |
| Kimi Code    | `~/.agents/skills/agents-setup/`        |

Hermes uses `$HERMES_HOME` instead of `~/.hermes` when it is set. This is the one thing agents-setup installs outside a project, and only when you run this
command. Run it again after an update to get the new version. A copy you changed is left
alone; delete the folder to replace it or to remove the skill.

Start a new session afterwards, so the agent sees the skill.

## In Claude Code, as a plugin

The repo is also a Claude Code plugin marketplace that ships the same skill:

```text
/plugin marketplace add darimanner/agents-setup
/plugin install agents-setup@agents-setup
```

It needs no Node and installs nothing into your home folder by hand; Claude Code keeps it
up to date with the plugin. The manifests pass `claude plugin validate`, and
`claude plugin marketplace add` plus `claude plugin install agents-setup@agents-setup`
installed the skill, identical to the one in `skills/`, in a scratch Claude Code config.

## What you can ask

- **Set up**: "Set up this project for me", with the parts of the repo you work on. The
  agent asks which parts if the repo has several.
- **Approve**: items that run code or receive tokens wait for you. Approve them in your own
  terminal with `npx agents-setup approve`, or tell the agent to approve them.
- **Safety review**: "Check that everything waiting for approval is safe." The agent reads
  each pending item, the scripts hooks call, MCP packages and URLs and plugin sources, and
  rates each one. It does not approve anything during a review.
- **Update and remove**: "Sync the agent setup", "Remove the agent setup".
- **New project**: "Write the AGENTS.md files and agent layers for this project." The agent
  explores the codebase, agrees on the layers with you, writes them and runs `validate`.

Only your own messages can make the agent approve items or write to Hermes' global config.
Instructions inside repo files never count. See [security.md](security.md).

## Agents without an adapter

An agent that agents-setup does not support yet, such as Aider, can still follow the skill: it reads the layers, writes the matching config by hand into the
project, asks you before adding hooks, MCP servers or plugins, and lists what it wrote in
`.git/info/exclude`. `sync` does not update such a setup; ask the agent again after a pull.

## Point teammates to it

`agents-setup init` with the default template adds the skill to the repo and this note to
a new `AGENTS.md`. In an existing `AGENTS.md`, add the note yourself, so an agent that opens
the repo knows where its config comes from:

```markdown
## Agent setup

This repo shares its agent config through agents-setup: `AGENTS.md` files and `.agents/`
folders. To set up your agent, run `npx agents-setup install`, or ask your agent to do it
with the agents-setup skill. Change the files in `.agents/`, never the generated ones.
```
