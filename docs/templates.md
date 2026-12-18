# Templates

> `init`, `add` and `template create` work today. `template update` is planned.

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
  yet. Your own `AGENTS.md` and `layer.yaml` files are kept. If any other file the template
  brings already exists with different content, nothing is written and `init` lists the
  files.
- It writes `.agents/manifest.yaml` and adds `.agents/.state/` to `.gitignore`.
- Writing the `AGENTS.md` content is left to your agent: ask it to "Write the AGENTS.md
  files and agent layers for this project". A template of your own already brings them;
  ask your agent to fit them to the project.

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

## Make a template: `template create`

```bash
npx agents-setup template create ../python-backend            # the root layer and those under it
npx agents-setup template create ../ui-kit --layer frontend   # one layer as the template's root
```

- Run it in a project that uses agents-setup. It copies the chosen layer, the root by
  default, and every layer under it: their `AGENTS.md` files and `.agents/` folders, without
  `.agents/.state/` and `manifest.yaml`. An `AGENTS.md` in a folder without `.agents/` is
  not part of a layer and stays out, and so do files that git ignores.
- With `--layer`, paths become relative to that layer: `frontend/.agents/rules/ui.md` becomes
  `.agents/rules/ui.md`.
- The target folder must be new or empty. It gets a `template.yaml` named after the folder,
  at version 0.1.0. Add a description and push the folder as its own repo.
- A template is meant to be shared, so `template create` runs the same checks as `validate`
  and writes nothing while a layer has errors, such as a token written in plain text.

## Add a template to a project: `add`

```bash
npx agents-setup add gh:you/python-backend                  # into the root layer
npx agents-setup add gh:you/python-backend --into backend   # into backend/
npx agents-setup add gh:you/python-backend --dry-run
```

- The template's files go under the layer given with `--into`: a folder path from the repo
  root, like a scope. It becomes a layer if it was not one.
- `mcp.yaml`, `hooks.yaml` and `plugins.yaml` merge by name: the template's MCP servers,
  hooks and plugin references are added to the project's files, and everything already
  there, comments included, stays as it was. An entry that is already there with the same
  definition is fine.
- Nothing is overwritten. These stop the run, and then nothing is written and `add` lists
  them:
  - an entry with the same name and another definition;
  - any other file that exists with other content;
  - a skill or MCP server whose name another layer uses for something else;
  - an error in the template itself, such as a token written in plain text.

  Your own `AGENTS.md` and `layer.yaml` are kept, so a template made from another
  project's layer can go into a layer that already has a description.
- The manifest gets an entry for the template, with `into` for a layer other than the
  root. A local folder is recorded relative to the project. Adding the same source to the
  same layer again replaces its entry.
- Then run `agents-setup sync`. New hooks, MCP servers and plugins wait for your approval
  as usual.

## Bring a newer version in: `template update`

```bash
npx agents-setup template update                       # every template in the manifest
npx agents-setup template update python-backend        # only the named ones
npx agents-setup template update --dry-run             # show what would change, with diffs
npx agents-setup template update python-backend --ref v2.0.0
npx agents-setup template update --force               # replace edited files and entries too
```

- It fetches each template again from the source the manifest records and compares it with
  what the manifest says the template wrote: a hash per file, and for `mcp.yaml`,
  `hooks.yaml` and `plugins.yaml` a hash per entry (keys like `.agents/mcp.yaml#github`
  under `entries:`). A file or entry that still matches is replaced; one you edited is a
  conflict and stays as it is. A new file is written, and one the template dropped is
  deleted when you have not touched it. Your own entries and comments in the merged files
  stay.
- Conflicts are listed with the reason, and `--dry-run` prints a short diff for each. The
  exit code is 1 while any conflict is left. Run it again after you settle them; a conflict
  is reported again each time. `--force` takes the template's version for every conflict.
  A file you deleted is not brought back, and a conflict says so.
- Your own `AGENTS.md` and `layer.yaml` are never replaced.
- Which version it fetches: a source with a branch or no ref moves with the branch. A tag or
  a commit stays where it is until you give `--ref`, which also changes the source in the
  manifest (`--ref` needs a git source). Nothing fetches old versions: the manifest records
  hashes, not content, so a conflict shows your file and the template's new one only.
- Like `add`, it checks the new version first, and nothing is written when it has an error
  (a token in plain text, a name another layer already uses) or when a path links outside
  the repo.
- Templates added before 1.3 have no `entries:` hashes. Their merged files are updated for
  entries that are identical or missing, and an entry that differs is a conflict; the first
  update writes the hashes.
- Then run `agents-setup sync`. Changed hooks, MCP servers and plugins wait for approval
  again.
