# Contributing

Thanks for helping. This guide covers setup, the workflow and what a good pull request
looks like.

## Setup

You need Node.js 24 or newer and git. Development happens on macOS and Linux; Windows is
covered by CI.

```bash
git clone https://github.com/darimanner/agents-setup.git
cd agents-setup
npm ci
npm run build
npm test
```

Scripts:

| Script              | What it does                |
| ------------------- | --------------------------- |
| `npm run build`     | compile `src/` to `dist/`   |
| `npm test`          | run the Vitest suite        |
| `npm run typecheck` | type-check without emitting |
| `npm run lint`      | Biome lint and format check |
| `npm run format`    | apply Biome formatting      |

Try your build on a real project with `node /path/to/agents-setup/dist/main.js` from that
project's directory.

### Pre-commit hooks

Install them once (needs [uv](https://docs.astral.sh/uv/) or pipx):

```bash
uvx pre-commit install
```

On every commit they check YAML and JSON, merge conflict markers, large files and private
keys, fix trailing whitespace and final newlines, reject banned typography (long dashes,
curly quotes, the ellipsis character, special spaces), and run Biome and the type check.
Run them on everything with `uvx pre-commit run --all-files`. CI runs the typography check
too.

## Workflow

1. **Open an issue first** for anything bigger than a small fix, using one of the issue
   forms. Design questions are settled there before code is written.
2. **Branch** from `dev`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>` or
   `chore/<topic>`, and open the pull request into `dev`.
3. **One pull request per change.** Include tests for new behavior and update the docs in
   `docs/` and the README when behavior visible to users changes.
4. **CI must pass**: lint, typecheck, build and tests on Linux with Node 26. A release to
   `main` also runs macOS and Windows, with Node 24 and 26.
5. Fill in the pull request template.

## Commits

- Imperative mood, subject under 72 characters: `Add Codex MCP mapping`, or with a type
  prefix, `feat: add Codex MCP mapping`.
- Explain the why in the body when it is not obvious from the diff.
- Everything is written in American English.

## Ground rules for code

These protect users' machines and config; pull requests that break them are not merged.

- Adapters produce a plan of operations; only the apply step writes files.
- Never overwrite or delete config the user wrote. Merge only keys agents-setup owns.
- Install into an agent's project or local scope only. Global writes exist only for
  Hermes Agent and Kimi Code, behind explicit consent.
- Hook commands, MCP servers and plugin references always go through approval.

More detail in [AGENTS.md](AGENTS.md) and [docs/security.md](docs/security.md).

## Architecture

A run flows through `src/core/` in one direction:

1. `repo.ts` lists the repo's files with git; `layers.ts` finds the layers and resolves
   scopes.
2. `load.ts` parses each layer with the parsers in `formats/`; `validate.ts` adds checks
   across layers. Bad input becomes diagnostics, never exceptions.
3. An adapter turns the loaded layers into a `Plan` (`plan.ts`): operations to write files,
   create links, or own keys and array items in shared JSON. `fingerprint.ts` lists what
   needs approval.
4. `apply.ts` (with `merge-json.ts`) checks every path, applies only approved operations,
   never touches what it did not create, and returns the new `state.ts` record.
5. `exclude.ts` hides the generated paths from git; `uninstall.ts` applies an empty plan
   against the state, which removes exactly what was written.

## Adding support for an agent

See [docs/contributing/adding-an-agent.md](docs/contributing/adding-an-agent.md).

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
