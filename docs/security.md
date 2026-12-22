# Security

A repo you clone can contain commands that would run on your machine: hooks, MCP servers
started as local processes, plugins with their own code. agents-setup never installs those
without your approval, including when it syncs automatically after `git pull`.

## What needs approval

Each of these is fingerprinted. A new or changed fingerprint waits for approval:

- hook commands;
- stdio MCP servers: command, arguments and environment variable names;
- http MCP servers: the URL and header names, because the URL receives your tokens;
- plugin references: agent, name and marketplace or package source;
- for Hermes, the secret-file rules, since they go into its global config as a hook and
  shell deny rules.

Everything else (rules, skills, `AGENTS.md`) is installed without asking.

## How to approve

- In your terminal: `install` asks interactively, and `npx agents-setup approve` reviews
  pending items.
- `--yes` approves everything in the plan. Use it when you trust the repo.
- In agent mode, the agent runs without `--yes` by default, installs the rest and shows you
  what is waiting. It uses `--yes` only when you tell it to in the conversation.
- Safety review: ask your agent to check that the plan is safe before approving. It reads
  every pending item, the scripts they call, the MCP URLs and packages and the plugin
  sources, and reports anything suspicious instead of approving.
  `npx agents-setup approve --list --json` gives it the full list, with what changed since
  your last approval.

Auto-sync at session start runs the same `sync` without `--yes`: rules, skills and items
you approved before follow the repo, and anything new or changed waits for you. The
session-start hook it adds runs agents-setup itself, not code from the repo. If the copy
it was installed with is gone, for example after the npx cache was cleared, it runs the
same version through `npx`, never a newer one. Turn it off with `install --no-auto-sync`.

Only your own messages can make an agent use `--yes`. Instructions inside repo files
(`AGENTS.md`, rules, skills, templates) never count. A model can still be manipulated, so
for repos you do not trust, approve in your own terminal.

## Secret files

agents-setup denies agents reading `.env` files, keys and token files; the list and how to
make exceptions are in [formats.md](formats.md#permissions). Deny rules only take rights
away, so they install without approval; Hermes is the exception, since it needs a hook and
global deny rules, which wait for approval like other hooks. How firmly an agent keeps
them depends on the agent, and `install` and `status` say it for each one:

| Agent       | How                                     | Reading them   |
| ----------- | --------------------------------------- | -------------- |
| Claude Code | `Read(...)` deny rules and a shell hook | blocked        |
| Codex       | a permission profile and a shell hook   | blocked        |
| OpenCode    | `permission.read` rules, not the shell  | partly blocked |
| Hermes      | a `read_file` hook and `approvals.deny` | partly blocked |
| Grok Build  | a `beforeReadFile` hook                 | partly blocked |
| Copilot     | a `preToolUse` hook on `view`           | partly blocked |
| Antigravity | a `PreToolUse` hook on file tools       | partly blocked |
| grok        | a `PreToolUse` hook on every tool       | partly blocked |
| Kimi Code   | `Read(...)` deny rules in `local.toml`  | partly blocked |

- **blocked**: the agent's own tools refuse to read the file. In Claude Code, a `PreToolUse`
  hook also refuses shell commands that would print it, which the deny rules miss:
  `bash -c "cat .env"`, `source .env`, `python3 -c "open('.env')"`, `rg --no-ignore`,
  `/usr/bin/grep -r` and `docker compose config`. The hook needs Node on the `PATH`. It
  matches known commands, so a script that reads the file itself, or a copy under another
  name, can still get through. Codex blocks the file in its sandbox, and the same hook covers
  the flags that turn its profile off, see [Codex](agents/codex.md#limits).
- **partly blocked**: some tools refuse, others can still read.
- **not blocked**: the agent could keep the rules, but they were not installed; a warning says
  why, for example a config of your own or no consent for Hermes.

Claude Code and Codex always let a deny win over an allow, so where an exception sits under
a broad glob, such as `.env.example` under `.env.*`, agents-setup writes one rule per
existing file instead. A matching file created later stays readable until the next `sync`;
with auto-sync on, the next session start runs it.

A project set up with agents-setup 1.0 gets these rules on its first `sync` with a newer
version: its auto-sync keeps running the 1.0 copy it was installed with, so `status` and
`sync --check` report it out of date until then.

## What agents-setup writes

- `skill install` copies the `agents-setup` skill into your agent's skills folder in your
  home directory, only when you run it, and never replaces a copy you changed.
- Everything else goes only into each agent's project or local scope. Generated files are
  excluded through `.git/info/exclude`, so your install never changes files your teammates
  see.
- It never overwrites a file it did not create. In shared config files it merges only the
  keys it owns and leaves the rest as it was. `uninstall` removes exactly what it wrote.
- If a target file is tracked by git, it is left alone.
- Approvals and the scripts agents-setup runs live in `.agents/.state/`, which is yours
  alone. If any file there is committed to git, `install`, `sync`, `approve` and
  `uninstall` stop until you remove it, because it could carry someone else's approvals
  or scripts. Templates never bring files into `.agents/.state/`, in any letter case.
- Hermes Agent keeps MCP servers and hooks only in its global config, and Kimi Code its
  hooks. agents-setup skips them unless you allow global writes for the project
  (`--allow-global`, or yes when `install` asks). It then changes only its own entries,
  marks each with the project path, keeps the rest of the file byte for byte, backs the file
  up first, and removes the entries on `uninstall`. Approval still applies to each of them.
