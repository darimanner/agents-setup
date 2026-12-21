# Releasing

npm publishes through [trusted publishing](https://docs.npmjs.com/trusted-publishers/) and
[staged publishing](https://docs.npmjs.com/cli/commands/npm-stage): npm trusts
`.github/workflows/publish.yml` in this repo, so no npm token exists anywhere, and the workflow
can only stage a version. It goes public once a maintainer approves it with 2FA on npm, so a
compromised GitHub account alone cannot publish.

1. Bump the version on `dev` (`npm version X.Y.Z --no-git-tag-version`, and
   `.claude-plugin/plugin.json`), merge `dev` into `main`.
2. Tag `main` and push the tag: `git tag -a vX.Y.Z -m "agents-setup X.Y.Z" && git push origin vX.Y.Z`.
3. The Publish workflow checks that the tag matches `package.json`, runs lint, typecheck, build
   and tests, then stages the version with `npm stage publish`.
4. Approve it with 2FA: on npmjs.com, or `npm stage list agents-setup` and
   `npm stage approve <stage-id>`.
5. Create the GitHub release from the tag.

One-time setup:

- npm, package settings, Trusted Publisher: GitHub Actions, `darimanner` / `agents-setup`,
  workflow `publish.yml`, environment `npm`, staged publishing only.
- GitHub, Settings, Environments, `npm`: deployment tags `v*` only. The environment name is
  part of what npm trusts.
- npm, package settings, Publishing access: "Require two-factor authentication and disallow
  bypass 2fa tokens".
