# Scopes

A repo often has parts that need different settings: a backend and a frontend, or several
frontend apps. Scopes let each part carry its own rules, skills, MCP servers, hooks and
plugins.

## Layers and scopes

- A **layer** is a directory that contains `.agents/`. The repo root is always a layer.
- A **scope** is a layer's path relative to the root, for example `frontend` or
  `frontend/web`.

## What a scope selects

Selecting a scope installs:

- the root layer,
- every layer above the scope,
- the scope's own layer,
- every layer nested under it.

So selecting `frontend` also brings `frontend/web` and `frontend/admin`. Use
`--scope all` for everything. With no scope, only the root layer is installed.

## Where the settings apply

The assets of a layer apply to work inside that layer's directory:

- Rules from layers higher up come before rules from nested layers.
- Each adapter uses the agent's own per-folder mechanism where one exists, for example
  path-scoped rules and skills in Claude Code.
- Where the agent has no such mechanism (for example MCP servers in Claude Code), the
  asset is installed for the whole project, and the CLI tells you.
- `AGENTS.md` files stay where you put them; agents that read nested `AGENTS.md` files pick
  them up as they work in those directories.

Example: you open Claude Code at the repo root and ask for a change in `frontend/web/`.
Root and frontend rules and skills load through path scoping, frontend's MCP servers are
already active for the project, and `frontend/web/AGENTS.md` is read when the agent works
there.

## Names

Skill and MCP server names must be unique across the selected layers, unless two layers
define exactly the same thing. `agents-setup validate` reports conflicts.

## Adding and switching scopes

- Add a part to the scopes an agent already has:
  `agents-setup install --agent claude-code --scope backend --add`.
- Switch: run `install` again with other scopes and without `--add`. The new scopes replace
  the old ones, and items from layers you no longer use are removed. To drop one scope,
  install the ones you keep.
- In a terminal, `install` asks which parts you work on. Enter keeps the installed scopes,
  and `.` selects the root only.
- A layer deleted since the install is dropped, with a note, as `sync` does.
- `install` and `sync` keep the layers that were installed. A layer created later, even
  under an installed scope, is not picked up on its own: add it with `--add`.
