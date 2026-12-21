# Adding an agent

An adapter maps the neutral layers to one agent's native config. Adding one is a single
pull request.

## 1. Research and record

Read the agent's official docs for each asset type and write down where it lives in
project and local scope, and in which format:

- instructions (`AGENTS.md` support, nested files, precedence over other files)
- rules, and whether they can be limited to a folder
- skills, and whether they can be limited to a folder
- MCP servers
- hooks: events, matchers, how a command receives the file path
- plugins or extensions: how they are referenced and installed

Put the confirmed matrix and the limits in `docs/agents/<agent>.md`, with links to the
docs you used, and update the table in [docs/agents/README.md](../agents/README.md).

If something exists only in a global (user-level) config, say so: global writes need
explicit consent and an issue to agree on the approach first.

## 2. Implement

- The adapter is a planner: given the selected layers it returns the operations to
  perform (write file, link, merge keys) and warnings for assets it cannot map. It never
  touches the filesystem itself.
- Use the agent's per-folder mechanism where one exists; otherwise fall back to the whole
  project and add a warning.
- Fingerprinted items (hooks, MCP servers, plugins) go through approval like in every
  other adapter.
- Secret files: return the protection level and `readProtectionFile`, the file that
  carries the deny rules. The CLI reports `none` when that file is skipped or cannot be
  changed. The rules install without approval; only an approval with the `permissions`
  kind (Hermes) holds them back.
- Hooks run through the shared runner. Check how the agent reads a hook's exit code and
  output, and set `format` in the hook spec when it differs: Grok Build blocks a permission
  hook that prints no decision, and Copilot denies a tool call on any failed `preToolUse`
  hook. A missing runner or `node` must let the action through.
- Prefer a file of agents-setup's own (Copilot's `.github/hooks/agents-setup.json`) over
  merging into a shared map that is strict or that may override other sources.
- A global config is written only with consent (`ctx.allowGlobal`; otherwise return
  `globalSkipped`), and its hooks fire in every project: build them with
  `globalRunnerCommand` and `globalAutosyncCommand`, which act only for sessions inside the
  repo (Hermes, Kimi Code). A TOML file agents-setup did not create is edited as text, and
  only in the items of its top-level arrays of tables (`merge-json-item` with a one-segment
  key, such as Kimi's `[[hooks]]`); owned keys there are skipped.
- An agent with no hook config but a plugin API gets a generated plugin that calls the
  shared runner and the auto-sync script (OpenCode's `.opencode/plugins/`), so the hook
  logic stays in one place.
- When several agents read the same path (`.claude/agents/` for Claude Code, Copilot and
  Grok Build), every adapter that writes it must render the same bytes from one shared
  helper (`src/core/subagents.ts`). The apply step then treats the path as co-owned: it
  accepts a hash that another agent's state recorded, and only the last `uninstall`
  removes the file.
- Check when the agent loads its config relative to its session-start hooks. If it loads
  first (Copilot, Hermes), what auto-sync writes applies from the next session; say so in
  the agent's doc.

## 3. Test

- Plan tests against the fixtures in `test/fixtures/`: the expected operations for a root
  layer, a nested layer and a scope selection.
- An install test in a temp directory that applies the plan and then uninstalls it,
  leaving the directory as it was.

## Porting code from other projects

[rulesync](https://github.com/dyoshikawa/rulesync) and
[Ruler](https://github.com/intellectronica/ruler) are MIT licensed and cover many agents.
Reading them for paths and formats is encouraged. If you copy or closely port code, keep
their copyright and license notice in a header comment of the file and mention it in the
pull request.
