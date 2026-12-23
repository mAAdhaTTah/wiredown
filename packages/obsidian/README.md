# Wiredown for Obsidian

Renders `wiredown` code blocks as Excalidraw SVGs in notes and flow embeds.
The Excalidraw community plugin is a hard dependency. Install and enable it;
without it Wiredown shows an error and the source, and draws the block once
Excalidraw is enabled. There are no settings or commands. Variants resolve
against block ids in the same note.

## Installation

The plugin is not in Obsidian's community directory. Download `main.js`,
`manifest.json` and `styles.css` from the latest
[GitHub release](https://github.com/mAAdhaTTah/wiredown/releases) into
`<vault>/.obsidian/plugins/wiredown/`, then reload Obsidian and enable
Wiredown in Community plugins. Repeat after updates. To check a file against
the build that produced it, run
`gh attestation verify main.js --repo mAAdhaTTah/wiredown`.

To install from source instead, run `pnpm install` and `pnpm build` from the
repository root and copy the contents of `packages/obsidian/dist/`. The
build writes the version in `package.json` into `dist/manifest.json`; the
`manifest.json` in this folder has none.

Installing through BRAT from the releases is untested.

The CLI writes this frontmatter to `screens.md`:

```yaml
excalidraw-font: Helvetica
excalidraw-css: ".wiredown-block svg{display:block}"
```

Helvetica prevents an extra Cascadia font being added to image embeds.
Because the CSS mentions `svg`, the Excalidraw plugin draws no border
around the embed, so a screen embeds at the size and place the flow
commands assume. A custom Markdown embed CSS in the Excalidraw plugin's
settings can change the padding and footer and so the embed size. The
screen SVG itself embeds Excalifont. Exports stay light; CSS
filters dark notes immediately, while the drawing handles its embedded
images' theme.

## Checked in Obsidian

`pnpm test:obsidian` runs real Obsidian, headless, with this plugin and the
Excalidraw plugin (versions pinned in
`packages/excalidraw/tests/obsidian/obsidian.ts`), and checks:

- in reading view and live preview, base and variant blocks render as
  `.wiredown-block[data-renderer="excalidraw"]` with an SVG that embeds
  Excalifont;
- a variant redraws when its base changes;
- dark notes apply the dark filter and light notes do not;
- invalid blocks show their errors and source, and warnings show under the
  screen;
- without the Excalidraw plugin a block shows the dependency error and
  source, and draws once the plugin is enabled;
- no errors are logged, including when the plugin unloads;
- in flows built by the CLI, each screen embed renders on first open of a
  fresh vault at the size the flow commands assume, with the screen at the
  place overlays assume.

The window is 200x150 and nothing is checked by eye. Unit tests use a fake
exporter.

## Check by eye

1. Toggle Obsidian's theme; screens should change immediately and look
   right.
2. Embed blocks in a flow with `[[screens#^id|WxH]]` at a normal window
   size; no blank, code-only, cropped or scaled images on first load.
3. Zoom beyond 300%; text and strokes should remain sharp.
4. Check all four note/drawing theme combinations: embeds must follow the
   drawing theme and match its labels' font.
5. Edit a base screen and its variant; both flow embeds should update.
   Double-click an embed and confirm that it opens the source block.
6. Export the drawing as SVG in light and dark mode; check embedded screens.

The 60 ms DOM heartbeat keeps Excalidraw's embed snapshot (250 ms plus
150 ms of stillness, 2 s cap) waiting while a screen exports; a slower
export can exceed the cap.
