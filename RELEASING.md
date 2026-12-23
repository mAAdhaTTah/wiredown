# Releasing

For maintainers. Contributors only need `pnpm sampo add`; see "Releasing" in
[CONTRIBUTING.md](CONTRIBUTING.md).

`.github/workflows/release.yml` runs on pushes to `main`, in two jobs.

- `npm`: with changesets pending, it opens or updates a release pull request
  (version bumps, lockfile, `CHANGELOG.md`s). Once that has merged, it
  publishes `@wiredown/core`, `@wiredown/excalidraw` and `@wiredown/cli` to
  npm using OIDC trusted publishing (no stored token, npm provenance) and
  tags each `<name>@<version>`. Versions already on npm are skipped.
- `github-release`: if no GitHub release exists for the current version, it
  builds the Obsidian plugin, attests `main.js`, `manifest.json` and
  `styles.css`, and creates the release on the plain version tag (`0.1.0`,
  the form Obsidian and BRAT expect) with those files attached. It runs only
  after `npm` succeeds, and does nothing when the release exists, so a failed
  run can be re-run.

The four packages are a Sampo `fixed` group (`.sampo/config.toml`): they
always carry the same version. `@wiredown/obsidian` is private, so Sampo
versions it and writes its changelog without publishing or tagging it; the
plugin's build copies that version into `dist/manifest.json`.
`@wiredown/gitea` and `@wiredown/evals` are ignored and stay at `0.0.0`.

The Sampo CLI, pinned as the root `package.json`'s `sampo` devDependency,
matches the `sampo-core` bundled by the action pinned in `release.yml`. Sampo
releases both together, and Renovate groups them into one "Sampo" pull
request so they stay in step. If you bump either by hand, bump the other to
the release published alongside it.

## Setup

Once, before the first release:

- npm: create the organisation `wiredown`, which owns the `@wiredown` scope.
- GitHub, Settings, Actions, General: enable "Allow GitHub Actions to create
  and approve pull requests".
- Publish `0.1.0` by hand. A trusted publisher can only be added to a package
  that exists, so the workflow cannot publish a package's first version.
  From a clean checkout of the commit to release, logged in to npm:

  ```sh
  pnpm install --frozen-lockfile
  pnpm build
  pnpm -r publish --access public --no-git-checks
  ```

  `pnpm -r publish` skips the private packages. Check
  `pnpm -r publish --dry-run --no-git-checks` first: a published version
  cannot be replaced.

- npm, for each of the three packages, Settings, Trusted Publisher, GitHub
  Actions: user `mAAdhaTTah`, repository `wiredown`, workflow `release.yml`,
  no environment. Allow direct publishing (`npm publish`); new configurations
  are stage-only by default and Sampo publishes directly. An unvalidated
  configuration expires after 48 hours, until its first successful publish.

Until the packages are on npm, the `npm` job fails at its publish step on
every push to `main`, and `github-release` is skipped. Re-run the workflow
after the manual publish: it tags `0.1.0` and creates the GitHub release.

## Release pull request checks

Pull requests created with `GITHUB_TOKEN` do not trigger other workflows, so
CI does not run on the release pull request. Do not make status checks
required on the release branch (`release/main`).

## Not set up

- Renovate pull requests get no changeset, so a dependency update reaches
  users only with the next release that some other change causes. Add a
  changeset by hand to a Renovate pull request that should be released.
- The Obsidian plugin is not in the community directory, and BRAT is
  untested.
