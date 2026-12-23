import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkScreens, layoutScreen } from "@wiredown/core";
import { addHighlight, parseFlow, screenElements } from "@wiredown/excalidraw";
import { expect, test } from "vitest";
import { run } from "../src/index";
import { fixture, screensIn } from "./helpers";

const SCREEN = [
  "```wiredown",
  "window: Flops",
  "  text: Kept sizes #intro",
  "  grid #flops",
  "  [ ] | Board | Bet 33% | Bet 75%",
  "  [ ] | [2c3c4c] | * 41% | 22%",
  "  [ ] | 12:30 | 38% | 25%",
  "  [ ] | Twin | 1% | 2%",
  "  [ ] | Twin | 3% | 4%",
  "```",
  "^t",
].join("\n");

async function setup() {
  const dir = await fixture({ "screens.md": SCREEN });
  const file = join(dir, "flows/f.excalidraw.md");
  expect((await run(["flow", "new", file, "t", ...screensIn(dir)])).exitCode).toBe(0);
  return { file, screens: join(dir, "screens.md") };
}

test("highlight and mark take a grid cell or row, and remove takes them back", async () => {
  const { file } = await setup();
  // the adapter's highlight on the cell's own box, which the layout names
  const rendered = screenElements(layoutScreen(checkScreens(SCREEN).screens[0].tree));
  const target = "flops|[2c3c4c]|Bet 33%";
  const copy = parseFlow(await readFile(file, "utf8"));
  const id = addHighlight(copy, "F1", { target, box: rendered.boxes[target], screen: rendered });
  const want = copy.elements.find((e) => e.id === id)!;
  expect(rendered.boxes[target].w).toBeLessThan(rendered.boxes.flops.w / 2);
  const cell = await run([
    "flow",
    "highlight",
    file,
    "F1",
    "#flops | [2c3c4c] | Bet 33%",
    "--json",
  ]);
  expect(cell.stderr).toBe("");
  expect(JSON.parse(cell.stdout).highlight).toMatchObject({
    target,
    x: want.x,
    y: want.y,
    width: want.width,
    height: want.height,
  });

  expect((await run(["flow", "highlight", file, "F1", "#flops|12:30"])).stdout).toBe(
    "F1  highlight  #flops|12:30\n",
  );
  expect((await run(["flow", "mark", file, "F1", "#flops|12:30|Board", "1"])).stdout).toBe(
    "F1  mark 1  #flops|12:30|Board\n",
  );
  expect((await run(["flow", "lint", file])).exitCode).toBe(0);
  const removed = await run([
    "flow",
    "remove",
    file,
    "F1#flops|12:30",
    "F1#flops|12:30|Board:1",
    "F1#flops|[2c3c4c]|Bet 33%",
  ]);
  expect(removed).toEqual({
    exitCode: 0,
    stderr: "",
    stdout:
      "removed highlight F1 #flops|12:30\nremoved mark F1 #flops|12:30|Board 1\nremoved highlight F1 #flops|[2c3c4c]|Bet 33%\n",
  });
});

test("a grid address that names nothing says what the grid has", async () => {
  const { file } = await setup();
  const before = await readFile(file, "utf8");
  const error = async (target: string) =>
    (await run(["flow", "highlight", file, "F1", target])).stderr;
  expect(await error("#flops|2c3c4c|Board")).toContain(
    'no row "2c3c4c" in the grid #flops (row keys: [2c3c4c], 12:30, Twin, Twin); did you mean "[2c3c4c]"? on ^t',
  );
  expect(await error("#flops|Board")).toContain('no row "Board" in the grid #flops');
  expect(await error("#flops|Twin|Board")).toContain('"Twin" matches 2 rows in the grid #flops');
  expect(await error("#flops|12:30|Bet 34%")).toContain(
    'no column "Bet 34%" in the grid #flops (column headers: [ ], Board, Bet 33%, Bet 75%); did you mean "Bet 33%"?',
  );
  expect(await error("#flops|12:30|Board|x")).toContain(
    '"#flops|12:30|Board|x" is not "#flops|row key" or "#flops|row key|column header"',
  );
  expect(await error("#intro|12:30")).toContain("#intro is not a grid");
  expect(await error("#flop|12:30")).toContain(
    'no component "#flop|12:30" on ^t (ids: #intro, #flops)',
  );
  expect(await readFile(file, "utf8")).toBe(before);
});

test("refresh moves a cell's overlay with its row and reports a lost one", async () => {
  const { file, screens } = await setup();
  await run(["flow", "highlight", file, "F1", "#flops|12:30|Bet 75%"]);
  await writeFile(screens, SCREEN.replace("  [ ] | [2c3c4c] | * 41% | 22%\n", ""));
  expect((await run(["flow", "refresh", file])).stdout).toContain(
    "F1  highlight #flops|12:30|Bet 75% moved\n",
  );
  await writeFile(screens, SCREEN.replace("Bet 75%", "Bet 80%"));
  expect((await run(["flow", "refresh", file])).stdout).toContain(
    "F1  highlight #flops|12:30|Bet 75% unresolved: ^t has no #flops|12:30|Bet 75% any more\n",
  );
  expect((await run(["flow", "lint", file])).exitCode).toBe(1);
});
