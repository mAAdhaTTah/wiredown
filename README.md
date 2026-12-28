# Wiredown

Wiredown turns a few lines of text into a hand-drawn wireframe. Write a
screen in a Markdown code block, and it is drawn as an
[Excalidraw](https://excalidraw.com) sketch in Obsidian, on Gitea, or from
the command line. Connect screens into user-flow drawings that follow the
text when it changes.

It suits work where a coding agent drafts the screens and a person reviews
them: the text is short enough to write reliably and to read in a diff, and
the agent can check and render its own work without a browser.

## A screen is a few lines of text

````markdown
```wiredown
window: Sign in
  heading: Welcome back
  alert: {info} New here? [Create an account] #notice
  form:
    field: Email | input: ada@example.com #email
    field: Password | password: #password
    checkbox: Remember me
  row:
    link: Forgot password?
    button: *Sign in #submit
```

^sign-in
````

<img src="docs/example/sign-in.png" alt="The sign-in screen drawn as a sketch" width="367">

One component per line, children indented. `#id` names a component so that
flows and variants can point at it, and `^sign-in` names the screen. The
[syntax reference](skills/wiredown/reference/syntax.md) lists every
component.

A second state of a screen is a variant: it says only what changes.

````markdown
```wiredown
extends: sign-in
replace: notice
  alert: {warning} That password is not right. [Reset it]
replace: password
  field: Password | password: (invalid)
```

^sign-in-wrong-password
````

## Screens connect into flows

A flow is an ordinary Excalidraw drawing that embeds screens by id. The CLI
places the screens, arrows, highlights and notes, and you can still open the
drawing in Excalidraw and edit it by hand. When a screen's text changes,
`wiredown flow refresh` updates the flows that show it.

![A flow from the sign-in screen to its wrong-password state](docs/example/sign-in-flow.png)

The screens and the flow above are in [docs/example](docs/example).

## Get started

### Command line

The CLI needs Node 22.12 or later.

```sh
npm install --save-dev @wiredown/cli
```

Put screens in a Markdown file, then check and draw them:

```sh
npx wiredown check screens.md
npx wiredown render screens.md --format png --out out
```

Build a flow from two screens and draw it:

```sh
npx wiredown flow new flows/sign-in.excalidraw.md sign-in sign-in-wrong-password --screens screens.md
npx wiredown render flows/sign-in.excalidraw.md --format png --out out
```

`wiredown lint` checks every screen and flow under a directory, for CI. The
[CLI README](packages/cli/README.md) describes each command and its JSON
output. To run the CLI without installing it, use `npx @wiredown/cli`; the
unscoped npm package `wiredown` is an unrelated project.

### With a coding agent

Wiredown ships an agent skill that teaches the syntax and the workflow:
write, check, render, look at the picture, then build the flow. With the CLI
installed in the project, run:

```sh
npx wiredown skill
```

This copies the skill to `.agents/skills/wiredown` and links it from
`.claude/skills` and other agent folders. `npx skills add mAAdhaTTah/wiredown`
installs it straight from this repository instead.

### In Obsidian

The plugin draws `wiredown` blocks in your notes and in flow drawings. It
needs the Excalidraw community plugin. Download `main.js`, `manifest.json`
and `styles.css` from the latest
[release](https://github.com/mAAdhaTTah/wiredown/releases) into
`<vault>/.obsidian/plugins/wiredown/`, then enable Wiredown in Community
plugins. See the [plugin README](packages/obsidian/README.md).

### On Gitea

`@wiredown/gitea` is a script for a self-hosted Gitea that draws `wiredown`
blocks and flows on its pages. It is not published: build it from a checkout
and copy it into Gitea's custom directory, as its
[README](packages/gitea/README.md) describes. Forges that do not allow
custom scripts, such as github.com, can show committed PNG or SVG renders.

## Packages

| Package                                       | Purpose                                              |
| --------------------------------------------- | ---------------------------------------------------- |
| [`@wiredown/cli`](packages/cli)               | The `wiredown` command: check, render, flow and lint |
| [`@wiredown/core`](packages/core)             | Parser, variants, layout and validation, with no DOM |
| [`@wiredown/excalidraw`](packages/excalidraw) | Excalidraw elements and headless SVG and PNG export  |
| [`@wiredown/obsidian`](packages/obsidian)     | The Obsidian plugin                                  |
| [`@wiredown/gitea`](packages/gitea)           | The script for Gitea's pages                         |

The first three are on npm. The Obsidian plugin's files are attached to each
GitHub release. All four share one version.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to set up the repository and run the
tests.

## Credit

Wiredown's core (`packages/core`) is forked from
[Sketchdown](https://github.com/magnushaggren/sketchdown) at commit `e790382`,
by Magnus Haggren. Wiredown is MIT licensed; the upstream copyright notice
is preserved in [packages/core/LICENSE](packages/core/LICENSE).
