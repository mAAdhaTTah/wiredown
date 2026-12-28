---
name: wiredown
description: Use the wiredown CLI to write or revise wireframes/screens in Markdown screens files and user-flow drawings in .excalidraw.md files.
---

# Wiredown

Wiredown draws low-fidelity screens from text and connects them in editable
flow drawings, keeping screen states in one place. You need a shell and the
`wiredown` CLI on PATH.

Every command takes its files as paths. The `screens.md` and
`flows/members.excalidraw.md` below are example paths.

## Workflow

1. Write or modify `screens.md`: one heading per screen, a `wiredown` fenced
   block, its `^block-id` line after exactly one blank line, then prose notes
   about the screen. The id also works directly after the closing fence;
   more blank lines or intervening prose lose it ("screen has no ^id").
   Read [syntax](reference/syntax.md) for the grammar and its index of
   component categories, then only the category files for the components
   the screen uses; read [examples](reference/examples.md) for complete
   screens and flow commands.
   Omit frontmatter on new files; flow commands add embed styling.
2. Check and fix every error and warning until clean:

   ```sh
   wiredown check screens.md --json
   ```

3. Render and LOOK at the PNGs. Check the layout visually: labels, wrapping,
   proportions, missing content and overlaps. Do not trust a clean check
   alone. Revise, check and render again as needed.

   ```sh
   wiredown render screens.md --format png --out out
   ```

4. Build the flow with targeted commands. This sequence uses the screens in
   the examples reference; use returned frame and decision ids in later
   commands. Quote component ids so the shell does not treat them as comments.
   The first flow command that needs it adds embed-styling frontmatter to
   `screens.md` (`screensFileUpdated: true`), shifting its line numbers: re-run
   `check` and commit the changed `screens.md` with the flow.

   ```sh
   wiredown flow new flows/members.excalidraw.md team-members --screens screens.md --json
   wiredown flow decision flows/members.excalidraw.md 'Remove Erik?' --right-of F1 --json
   wiredown flow add-screen flows/members.excalidraw.md team-members-after-remove --screens screens.md --right-of D1 --json
   wiredown flow connect flows/members.excalidraw.md F1 D1 'Remove' --json
   wiredown flow connect flows/members.excalidraw.md D1 F2 'Yes' --json
   wiredown flow note flows/members.excalidraw.md D1 'Confirm before removal' --json
   wiredown flow highlight flows/members.excalidraw.md F1 '#members' --json
   wiredown flow mark flows/members.excalidraw.md F2 '#notice' '1' --json
   ```

5. Render the flow and look at its PNG. Check step order, labels and notes.
   Use `--scale 1`: at the default scale 2 a flow of several screens is
   thousands of pixels wide.

   ```sh
   wiredown render flows/members.excalidraw.md --format png --scale 1 --out out
   ```

6. After changing a screen, refresh its flows, then lint them. Refresh
   resizes frames and moves their arrows, notes and overlays along, but it
   never moves frames apart, so a grown frame can overlap its neighbour;
   render and look again. Tell the person about anything `unresolved`, such
   as an arrow they bent by hand.

   ```sh
   wiredown flow refresh flows/members.excalidraw.md --json
   wiredown flow lint flows/members.excalidraw.md --json
   ```

   When lint reports an overlay whose component is gone, a note or overlay
   whose node is gone, or two elements claiming one name, run the
   `flow remove` its finding names. A copy a person pasted is theirs: ask
   them before removing it. Remove a wrong arrow (`'F1->F2'`), note (`F2:note:1`)
   or mark the same way, then add the right one. Never hand-edit the JSON.

   ```sh
   wiredown flow remove flows/members.excalidraw.md 'F2#notice:1' --json
   ```

   Refresh does not rename frames. After changing a screen's heading, set
   the frame's title with `flow title`; to reword a note where it is, use
   `flow note --replace <n>`, which counts the node's notes from the top.

   ```sh
   wiredown flow title flows/members.excalidraw.md F2 'Members after removal' --json
   wiredown flow note flows/members.excalidraw.md D1 --replace 1 'Confirm first' --json
   ```

   When lint reports that two nodes overlap, run the `flow move` its finding
   suggests, or place the node `--below` another instead. It moves the
   node's label, notes and overlays with it and re-routes its arrows; a
   person's drawing stays. If the new place would overlap another node or
   its label, notes or overlays, it refuses and names the node: move that
   node first, or pick another place.
   `flow connect` keeps an arrow up or down off its own frames' labels and
   notes. When lint still reports that an arrow crosses a label or note, move
   one of the arrow's nodes so that it runs clear, for example `--right-of`
   the other instead of `--below` it, then lint again. If no place clears it,
   leave it and tell the person, who can bend the arrow in the drawing.
   When lint reports that two arrow labels overlap, remove one arrow with
   `flow remove` and connect it again with a shorter label.
   `flow move` also takes `--to <x>,<y>`, the node's top-left in drawing
   coordinates (`--to=-200,0` for a negative x). Use it only with
   coordinates a person gives you or a command's `--json` reported, such as
   a node's earlier `x, y` to put it back; otherwise place it relative to a
   node.

   ```sh
   wiredown flow move flows/members.excalidraw.md F2 --below D1 --json
   ```

7. Before committing, lint the directories that hold the screens and flows
   (the default is the current directory).

   ```sh
   wiredown lint docs --json
   ```

   Other Markdown files there each get a "no wiredown blocks" warning.
   Skip them in `.wiredownrc.json` at the repository root (else the vault
   root), with globs matched against paths from that root. Name files, not
   folders: an excluded folder's flows are skipped too.

   ```json
   { "exclude": ["docs/**/README.md"] }
   ```

## Authoring rules

Write ids as `#id`; give one to every component a flow or variant will point
at. Use stable screen block ids. Variants start with `extends:` and describe
changes with `replace:`, `remove:`, `after:`, `before:`, `rows:` or
`overlay:` (an open menu or tooltip drawn under its trigger: a component
or a grid cell, `overlay: grid-id|row key|column header`). Never
implicitly redeclare a component to replace it. A replacement inherits its
id. A replacement of the target's type with no children of its own keeps
the target's children (`replace: win` with a bare `window: New title` only
retitles it); one with children replaces them. This variant uses the base
in the examples reference:

```wiredown
extends: team-members
replace: seats
  text: 2 of 5 seats used
replace: notice
  alert: {check} Erik Lund was removed from the team. [Undo]
rows: members
  [ ] | Maja Berg | = | = | Active
  remove Erik Lund
after: members
  text: -Removed members keep access until the end of the day-
```

^team-members-after-remove

In `rows:` patches, the row key is the first cell that is not a checkbox or
`=`; keep it unchanged, and it must match exactly one row (no match adds a
new row). Change each row at most once per patch. `=` keeps a cell. Write the
row's checkbox cell or leave it out; without it, the patch starts at the key
column (a new row gets an unchecked box when the last row has one). Either
way it may not have more cells than the grid has columns. These are the same
patch:

```text
rows: members
  [ ] | Maja Berg | = | = | Active
```

```text
rows: members
  Maja Berg | = | = | Active
```

A grid fills the width of its container, and a box, form, section or tabs
around it then fills its own container too; use `(fit)` for content sizing.
At the top level and in a row or columns a grid is content-sized unless it
has `(fill)`.

Highlight interactions in the FLOW with `flow highlight` and `flow mark`.
A mark's badge takes the first corner of its component that covers no other
text or mark; when `flow mark` or `flow lint` says no corner is clear, use
`flow highlight` there instead.
In a grid with an id, `'#grid|row key'` names a row and
`'#grid|row key|column header'` a cell (`'#members|Erik Lund|Role'`); the
row key is the row's first cell that is not a checkbox, as written
(`[Erik Lund]` for a link). A `*` at the start of a cell is state the screen
shows (the chosen option), not the cell a step acts on.
`(focus)` draws the same outline as a flow highlight, so never use it on a
screen that appears in a flow; keep it for screens viewed on their own.
Notes about the screen itself go as prose under its block; notes about a
step go on the flow with `flow note`.

Use `\(` for literal option-like parentheses and `\#` for literal trailing
id-like text. Heed check's warnings about characters missing from Excalifont;
use supported text or icons instead of glyphs that may render as empty boxes.

Never hand-compute coordinates. Use `--right-of` and `--below` relative to
existing nodes. Placement ignores what a person drew by hand, so after placing
next to their drawing, render it and look for overlaps (`flow lint` reports
only overlaps between nodes and their labels, notes and overlays, arrows
that cross a label or note, and arrow labels that overlap).
A flow is a drawing a person also edits: never regenerate an
existing flow. Use the commands, which preserve their edits. A frame's parts
(image, label, notes, overlays) are grouped and move together. A copy a
person pastes (a frame, a note, an overlay) is theirs: commands leave it
alone, and `flow lint` reports it until they delete it or agree to
`flow remove` it by its id. In a drawing from before wiredown recorded
element ids, a pasted copy of a frame claims its F-number instead, so
commands, refresh included, refuse that name and `flow lint` reports both
element ids until `flow remove` removes the copy by its id.
Lint also reports far labels and notes; refresh restores them and frame groups.

Each frame's embed names its screens file by its path from the repository
root (else the Obsidian vault root): `[[docs/checkout/screens#^cart]]`.
Flow commands, render and lint follow it. Only `flow new` and
`flow add-screen` write it, so they take the screens file with `--screens`
(required; any `.md` file in that root). A link that only
ends a path, such as `[[screens#^id]]`, works while one file matches; when
lint says it matches several, write the path from the root.

Turn off "Compress Excalidraw JSON in Markdown" in the Excalidraw plugin's
Saving settings; `flow lint` reports compressed drawings and tells you to run
a flow command such as `flow refresh` to rewrite them as diffable JSON.
Hand-written text elements need 8-character ids, which elements made in
Obsidian always have; flow commands refuse to save a drawing without them.
Close the drawing in Obsidian before running flow commands; commands refuse
to overwrite files changed while they run, so retry after a concurrent save.

## Diagnostics and JSON

Screen findings read `path:line: ^id: error: message` (or `warning:`); flow
findings read `path: F2: error: message`. Lines are 1-based file lines;
follow did-you-mean suggestions and recheck. Check and lint warnings do not
fail the command, so inspect the warnings array too. Exit codes are 0 for
success and 1 for errors and findings. Flow commands also exit 1 for a
missing or unreadable drawing or screens file, or an unknown node or screen,
and so does rendering a flow whose screens file cannot be read. Exit 2 is
bad usage, or a path given to `check`, `render` or `lint` that cannot be
read; it prints only a message on stderr, even with `--json`.

`check --json` returns `files`, each with `screens`, `errors` and `warnings`.
`wiredown lint --json` returns `{ screens: [...check per-file objects], flows: [{ file, findings }] }`.
`flow lint --json` returns `{ files: [{ file, findings }] }`.
`flow refresh --json` returns `changes` and `unresolved` arrays.
`flow remove --json` returns `removed` and `unbound`: tell the person about
hand-drawn arrows it unbound.
`flow move --json` returns `moved` (the node's new box and the ids of every
element moved), `changes` (arrows it re-routed) and `unresolved`: tell the
person about arrows they bent, which it left.
`render --json` returns `screens` with `id`, output path (`png` or `svg`),
`width`, `height` and `boxes` keyed by component id. Each box is
`{ x, y, w, h }` in image coordinates; use ids for overlays, not these numbers.
PNG output also has `pixelWidth` and `pixelHeight`. Flow rendering returns
`flow` instead of `screens`.

Flow commands with `--json` return `frames[].frame` such as `F1`, or
`decision.node` such as `D1`; reuse these ids, rather than guessing them.
`flow new` connects supplied screens in a row automatically. See the
[examples](reference/examples.md) for trimmed command results and the
[syntax reference](reference/syntax.md) for the grammar and the component
categories, variant verbs included.
