# Releasing

npm publishes through [trusted publishing](https://docs.npmjs.com/trusted-publishers/): npm trusts
`.github/workflows/publish.yml` in this repo, so no npm token exists anywhere. Each release gets a
provenance attestation that links the package to its commit.

1. Bump the version on `dev` (`npm version X.Y.Z --no-git-tag-version`, and
   `.claude-plugin/plugin.json`), merge `dev` into `main`.
2. Tag `main` and push the tag: `git tag -a vX.Y.Z -m "agents-setup X.Y.Z" && git push origin vX.Y.Z`.
3. The Publish workflow starts and waits in the `npm` environment. Approve it in the run's page on
   GitHub. It checks that the tag matches `package.json`, runs lint, typecheck and tests, then
   publishes.
4. Create the GitHub release from the tag.

One-time setup:

- npm, package settings, Trusted Publisher: GitHub Actions, `darimanner` / `agents-setup`,
  workflow `publish.yml`, environment `npm`.
- GitHub, Settings, Environments, `npm`: required reviewer, deployment tags `v*` only.
- npm, package settings, Publishing access: "Require two-factor authentication and disallow
  tokens", so a stolen login or token cannot publish.
