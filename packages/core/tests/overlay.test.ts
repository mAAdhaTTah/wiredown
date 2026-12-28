import { describe, expect, it } from "vitest";
import { layout } from "../src/layout";
import { resolve } from "../src/variants";
import { fakeMeasure } from "./helpers/fakeMeasure";

const BASE = [
  "window: Steps (w=600)",
  "  grid #steps",
  "  Step | Node | Actions",
  "  1 | Check | [Review]",
  "  2 | Bet | [Review]",
  "  button: Add step #add",
].join("\n");
const MENU = "  menu: Re-run stale #menu\n  Edit settings";

const variant = (changes: string) => resolve(`extends: base\n${changes}`, { lookup: () => BASE });
const draw = (changes: string) => {
  const { tree, errors } = variant(changes);
  expect(errors).toEqual([]);
  return layout(
    tree,
    { x: 0, y: 0 },
    { measure: fakeMeasure, style: { fontSize: 16, fontFamily: 5 } },
  );
};
const plain = draw("");

describe("overlay: in a variant", () => {
  it("draws its components under a grid cell, left edges in line, last", () => {
    const { boxes, ops } = draw(`overlay: steps|1|Node\n${MENU}`);
    const cell = boxes["steps|1|Node"];
    expect(boxes.menu).toMatchObject({ x: cell.x, y: cell.y + cell.h });
    // over the rows that follow, so after everything else
    expect(ops.slice(plain.ops.length).length).toBeGreaterThan(0);
    expect(ops.slice(0, plain.ops.length)).toEqual(plain.ops);
  });

  it("takes no room: the screen's own components stay where they were", () => {
    const { boxes } = draw(`overlay: steps|1|Node\n${MENU}`);
    expect(boxes.steps).toEqual(plain.boxes.steps);
    expect(boxes.add).toEqual(plain.boxes.add);
  });

  it("stays inside the right edge of the cell's grid", () => {
    const { boxes } = draw(
      `overlay: steps | 2 | Actions\n  menu: A much longer menu item than the column #menu`,
    );
    const cell = boxes["steps|2|Actions"];
    expect(boxes.menu.w).toBeGreaterThan(cell.w);
    expect(boxes.menu.x + boxes.menu.w).toBe(boxes.steps.x + boxes.steps.w);
    expect(boxes.menu.y).toBe(cell.y + cell.h);
  });

  it("grows the screen to hold it, but not the window", () => {
    const tall = `overlay: add\n  menu: One #menu\n  Two\n  Three\n  Four`;
    const { boxes, size, ops } = draw(tall);
    expect(boxes.menu).toMatchObject({ x: boxes.add.x, y: boxes.add.y + boxes.add.h });
    expect(size.h).toBe(boxes.menu.y + boxes.menu.h);
    expect(size.h).toBeGreaterThan(plain.size.h);
    expect(ops.slice(0, plain.ops.length)).toEqual(plain.ops);
  });

  it("names a row, and is kept by a variant of the variant", () => {
    const first = `extends: base\noverlay: steps|2\n${MENU}`;
    const { tree, errors } = resolve("extends: first\nremove: add", {
      lookup: (id) => (id === "first" ? first : BASE),
    });
    expect(errors).toEqual([]);
    const { boxes } = layout(
      tree,
      { x: 0, y: 0 },
      { measure: fakeMeasure, style: { fontSize: 16, fontFamily: 5 } },
    );
    const row = boxes["steps|2"];
    expect(boxes.menu).toMatchObject({ x: row.x, y: row.y + row.h });
    expect(boxes.add).toBeUndefined();
  });

  it("explains a target that names nothing", () => {
    const messages = (target: string) =>
      variant(`overlay: ${target}\n${MENU}`).errors.map((e) => e.message);
    expect(messages("nope")).toEqual([
      'overlay: "base" has no component #nope; its ids are: steps, add',
    ]);
    expect(messages("steps|3|Actions")).toEqual([
      'overlay: no row "3" in the grid #steps (row keys: 1, 2); did you mean "1"?',
    ]);
    expect(messages("steps|1|Action")).toEqual([
      'overlay: no column "Action" in the grid #steps (column headers: Step, Node, Actions); did you mean "Actions"?',
    ]);
    expect(messages("add|1")).toEqual([
      "overlay: #add is not a grid, so it has no rows or cells to name",
    ]);
    expect(messages("#steps")).toEqual(['overlay: takes the bare id; write "steps"']);
  });

  it("refuses an id the screen already uses, and a block that is not a variant", () => {
    expect(variant("overlay: add\n  menu: One #steps").errors.map((e) => e.message)).toEqual([
      'the id "steps" is already used in "base"',
    ]);
    expect(resolve(`${BASE}\noverlay: add\n${MENU}`).errors.map((e) => e.message)).toEqual([
      '"overlay:" only works in a block whose first line is "extends: <screen id>"',
    ]);
  });
});
