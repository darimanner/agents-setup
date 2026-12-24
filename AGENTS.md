# AGENTS.md

Guidance for coding agents working on agents-setup itself. What the project is and how
people use it: [README.md](README.md). TypeScript rules:
[.agents/rules/typescript.md](.agents/rules/typescript.md).

## Commands

```bash
npm ci              # install
npm run build       # compile src/ to dist/
npm test            # vitest
npm run typecheck   # tsc --noEmit
npm run lint        # biome check
npm run format      # biome format --write
```

Run lint, typecheck, build and test before calling a change done. CI runs the same steps:
for pull requests into `dev` on Linux with Node 26, for `main` on Linux, macOS and Windows
with Node 24 and 26. CI also runs `git ls-files -z | xargs -0 node scripts/check-typography.ts`,
which fails on long dashes, curly quotes, the ellipsis character and non-breaking spaces in
any tracked file. Tests of the POSIX hook forms use `itPosix`; `test/windows.test.ts`
covers the Windows forms on every platform.

## Layout

- `src/`: the CLI. `src/main.ts` is the bin entry, `src/cli.ts` dispatches commands.
- `test/`: Vitest tests. Shared helpers are `test/helpers.ts` and `test/install-fixtures.ts`.
- `docs/`: user docs (formats, scopes, templates, security, per-agent notes) and
  `docs/contributing/`.
- `.agents/`: this repo's own agent config, in the format agents-setup reads.

## House rules

- Adapters turn layers into a plan of operations. They never write files themselves; the
  apply step does, and records what it wrote.
- Never overwrite or delete config the user wrote. Merge only keys agents-setup owns.
- Install only into an agent's project or local scope. The exceptions are Hermes (MCP
  servers, hooks and plugins) and Kimi Code (hooks and auto-sync), which keep these only in
  global config: only with explicit consent.
- Hook commands, MCP servers and plugin references are fingerprinted and need approval.
  Nothing may install them silently, including auto-sync after `git pull`.
- Never commit secrets. Reference them as `${VAR}` and keep values in the environment.
- Verify an agent's paths and formats against its official docs before changing its
  adapter, and keep `docs/agents/<agent>.md` in step.

## Workflow

- Small foundation changes went straight to `main`. Everything else is one PR per change or
  a few small ones into `dev`, with tests and docs, merged after CI is green. A release is
  one PR from `dev` to `main`, where the full CI matrix runs.
- Use the issue and PR templates in `.github/`.
- Commit subjects use the imperative mood and stay under 72 characters.
- Everything is written in American English.
