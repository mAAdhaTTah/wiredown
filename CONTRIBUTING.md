# Contributing

[AGENTS.md](AGENTS.md) holds the rules for code in this repository; they
apply to people as well as agents. The design and syntax proposal in
`docs/prds/initial-implementation/` are historical records of the first
version.

## Setup

Install the pinned tools with [mise](https://mise.jdx.dev), then run the
checks CI runs:

```sh
mise install
pnpm install
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

`pnpm format` applies formatting. Build and typecheck run each package's
scripts; tests run all package projects through the root Vitest config.
After a build, `pnpm exec wiredown` runs the CLI from the repository root.

Packages extend `tsconfig.base.json` and build with Vite to `dist/`. The
Obsidian plugin and `@wiredown/gitea` are bundles: the plugin's `dist` folder
is installable, and `@wiredown/gitea`'s is a Gitea custom directory.
TypeScript 6 is used because typescript-eslint does not yet support
TypeScript 7.

## Tests in real applications

`pnpm test:obsidian` builds the Obsidian plugin, then opens flows in real
Obsidian with it and the Excalidraw plugin, headless. It checks that:

- the Excalidraw plugin reads flows as `parseFlow` does, and keeps what
  `serializeFlow` wrote when it saves;
- flows built by commands keep their frames where Obsidian draws the
  screens, and save lint-clean with nothing to refresh;
- the wiredown plugin draws blocks in notes as expected.

It downloads the versions pinned in
`packages/excalidraw/tests/obsidian/obsidian.ts` on first run and needs
Linux x64.

`pnpm test:gitea` builds `@wiredown/gitea`, installs it in a real Gitea in
Docker and checks its pages in headless Chromium. See the
[package README](packages/gitea/README.md).

CI runs both.

## Evals

[packages/evals](packages/evals/README.md) holds manual evals of the whole
workflow: an agent with the skill and the CLI, scored on scenarios. `pnpm
eval` calls a model and costs money: run it by hand, never in CI.

## Generated files

- **Skill reference.** After building, `pnpm skill` regenerates
  `skills/wiredown/reference/syntax.md` (the grammar, escapes and an index)
  and one file per component category under `reference/components/`. The
  component sections come from core's catalog; the categories, grammar,
  escapes and variants text are written in `scripts/skill.mjs`, where tests
  check its examples. Tests fail if the committed reference is out of date.
  `@wiredown/cli` ships a copy of the skill in `dist/skills/wiredown`.
- **Font metrics.** `pnpm metrics` regenerates Excalifont advance widths;
  see AGENTS.md.
- **README pictures.** The images in `docs/example/` are drawn from the
  screens and flow beside them. After a change to how screens or flows are
  drawn, build, then run:

  ```sh
  pnpm exec wiredown render docs/example/screens.md --screen sign-in --format png --out docs/example
  pnpm exec wiredown render docs/example/flows/sign-in.excalidraw.md --format png --out /tmp/flow
  mv /tmp/flow/sign-in.png docs/example/sign-in-flow.png
  ```

  The screen blocks in the README are copies of those in
  `docs/example/screens.md`; change both together.

## Releasing

Releases are managed with [Sampo](https://github.com/bruits/sampo). A change
that affects `@wiredown/core`, `@wiredown/excalidraw`, `@wiredown/cli` or the
Obsidian plugin needs a changeset:

```sh
pnpm sampo add
```

This writes a Markdown file to `.sampo/changesets/` naming the affected
packages, the bump (patch, minor or major) and a description for the
changelog. Commit it with the change. The four packages are always released
together with the same version, so naming one is enough.

When changesets reach `main`, a workflow opens (and keeps updating) a release
pull request that bumps the versions and writes each package's
`CHANGELOG.md`. Merging it publishes the npm packages through trusted
publishing and creates a GitHub release with the Obsidian plugin's files.
Maintainers: see [RELEASING.md](RELEASING.md).
