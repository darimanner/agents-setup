# Templates

> `init` works today. `add` and `template create` are coming next.

A template is a reusable bundle of layers: the rules, skills, MCP servers, hooks and plugin
references you want in every project of a kind. You can build your own, share them as git
repos, and apply them to new or existing projects.

## What a template is

A directory with the same layout as a project (layers, optionally `AGENTS.md` skeletons)
plus a `template.yaml`:

```yaml
name: python-backend
description: Ruff and pytest hooks, Postgres MCP, review skills
version: 0.1.0
```

`name` is required. Only `AGENTS.md` files and the contents of `.agents/` folders are
copied, never `.agents/.state/` or `.agents/manifest.yaml`. Anything else in the template
repo, such as a README or a license, stays out of your project. Symlinks are never
followed or copied.

## Sources

- a local folder: `../templates/python-backend`;
- GitHub: `gh:owner/repo`, `gh:owner/repo/sub/folder`, with an optional `@ref`;
- any git URL, with an optional `#ref`: `https://git.example.com/team/tpl.git#v2`.

A ref can be a branch, a tag or a commit. Fetching uses your system `git` and its
credentials, a shallow copy in a temporary folder that is removed afterwards.

## Start a project: `init`

```bash
npx agents-setup init                          # the default template
npx agents-setup init --template gh:you/python-backend
npx agents-setup init new-app --dry-run        # in a new folder, showing what it would do
```

- The default template is an `AGENTS.md` skeleton with a note that tells teammates how to
  set up their agent, plus the `agents-setup` skill in `.agents/skills/`, so every agent
  that opens the repo can run the setup.
- `init` works in an empty folder or in an existing repo that does not use agents-setup
  yet. Your own `AGENTS.md` files are kept. If any other file the template brings already
  exists with different content, nothing is written and `init` lists the files.
- It writes `.agents/manifest.yaml` and adds `.agents/.state/` to `.gitignore`.
- Writing the `AGENTS.md` content is left to your agent: ask it to "Write the AGENTS.md
  files and agent layers for this project".

The manifest records each applied template: its name, source, version, the commit for git
sources, and the hash of every file it brought.

```yaml
version: 1
templates:
  - name: python-backend
    source: gh:you/python-backend
    ref: 3f2c9a1e...
    version: 0.1.0
    files:
      .agents/rules/style.md: 9b1d...
```

## Coming next

```bash
# add a template's items to one layer of an existing project
npx agents-setup add gh:you/python-backend --into backend

# turn layers of the current project into a template
npx agents-setup template create ../python-backend --layer backend
```

- `add` reports name conflicts instead of overwriting anything.
- `template update`, to pull a newer version of an applied template into a project, is
  planned after v1. The manifest already records what it will need.
