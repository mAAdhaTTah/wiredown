# Contributor rules

- Use pnpm; Node and pnpm versions are pinned in `mise.toml`.
- Use strict TypeScript and ESM. Extend `tsconfig.base.json` in packages.
- Build every package with Vite (`vite build`) to `dist/`; `tsc --noEmit`
  only type-checks. Relative imports have no extension (`./parse`).
- Use Vitest. Tests live in `packages/<name>/tests`.
- Keep code clear and succinct. Avoid overengineering and do not build for
  use cases the design does not call for.
- `@wiredown/core` has no DOM and no Excalidraw dependency.
- Design documents live in `docs/prds/initial-implementation/`; read the
  design and syntax proposal before changing product behavior. They are
  historical records: never modify anything in that directory.
- Hard-wrap prose Markdown at about 80 columns.
- A change to a released package (`core`, `excalidraw`, `cli`, `obsidian`)
  needs a changeset: run `pnpm sampo add`, or skip its prompts with the
  `-p`, `-b` and `-m` flags. See "Releasing" in CONTRIBUTING.md.
- Prettier sorts imports; run `pnpm format` rather than ordering by hand.
  `packages/core` is exempt: it keeps the import order of the Sketchdown
  code it was forked from, so fixes can go upstream.

## Commands

```sh
pnpm install
pnpm format          # Apply formatting
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

Build and typecheck recurse through workspace package scripts. The root
Vitest config discovers package projects in `packages/*`. Type-checking and
unit tests read workspace packages from source (the `@wiredown/source` export
condition); build before tests that use built output.

Evals (`packages/evals/evals/*.eval.ts`, `pnpm eval`) call a model through
`claude -p` and cost money. Run them only by hand when asked; never add them
to `pnpm test` or CI. The eval code has no unit tests of its own: running the
evals is what exercises it.

Run `pnpm metrics` to regenerate Excalifont advance widths from the installed
`@excalidraw/utils` font. After building, run
`node packages/core/scripts/check-metrics.mjs` with Playwright Chromium
installed to check sample canvas widths. Kerning retains browser-measured
ASCII pairs; the generator does not regenerate those measurements.

The Excalidraw main entry has only browser-safe dependencies. Its Node-only
packages are optional peers, installed by the CLI and as adapter development
dependencies. Consumers of `@wiredown/excalidraw/node` must install them.
