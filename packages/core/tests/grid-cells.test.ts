import { describe, expect, it } from "vitest";
import { layout } from "../src/layout";
import { parse } from "../src/parse";
import { DEFAULT_THEME } from "../src/theme";
import { fakeMeasure } from "./helpers/fakeMeasure";

const draw = (source: string) =>
  layout(
    parse(source).tree,
    { x: 0, y: 0 },
    { measure: fakeMeasure, style: { fontSize: 16, fontFamily: 5 } },
  );
const texts = (source: string) =>
  draw(source).ops.flatMap((o) => (o.kind === "text" ? [o.text] : []));
const fills = (source: string) =>
  draw(source).ops.filter((o) => o.kind === "rect" && o.fill === DEFAULT_THEME.colors.selected);

describe("a grid cell marked *", () => {
  it("has the selected fill over that cell only, and loses the mark", () => {
    const source = "grid #g\nBoard | Small | Big\nKs | * 41% | 22%";
    const { boxes } = draw(source);
    expect(fills(source)).toEqual([expect.objectContaining(boxes["g|Ks|Small"])]);
    expect(texts(source)).toEqual(["Board", "Small", "Big", "Ks", "41%", "22%"]);
  });

  it("takes the mark without a space, and still aligns a number right", () => {
    const right = (source: string) => {
      const op = draw(source).ops.find((o) => o.kind === "text" && o.text === "41%");
      return op?.kind === "text" ? op.x + op.w : undefined;
    };
    const marked = "grid\nBoard | Small size\nKs | *41%";
    expect(fills(marked)).toHaveLength(1);
    expect(right(marked)).toBe(right("grid\nBoard | Small size\nKs | 41%"));
  });

  it("selects a checkbox cell", () => {
    const source = "grid\nDone | Task\n* [x] | Write";
    expect(fills("grid\nDone | Task\nx | * [x]")).toHaveLength(1);
    // at the start of a row, the mark is the row's
    expect(fills(source)).toEqual([expect.objectContaining({ x: 0 })]);
  });

  it("keeps a lone * and an escaped \\* as text", () => {
    const source = "grid\nFlag | Note\nx | *\ny | \\*estimated";
    expect(fills(source)).toEqual([]);
    expect(texts(source)).toEqual(["Flag", "Note", "x", "*", "y", "*estimated"]);
  });

  it("selects the first cell alone in a table row, where the row's mark comes before the border", () => {
    const source = "grid #g\n| Name | Role |\n| * Anna | Admin |";
    const { boxes } = draw(source);
    expect(fills(source)).toEqual([expect.objectContaining(boxes["g|* Anna|Name"])]);
  });
});

describe("a grid's row and cell boxes", () => {
  it("are named by row key and column header, inside the grid's box", () => {
    const { boxes } = draw(
      "grid #flops\n[ ] | Board | Bet 33%\n[ ] | [2c3c4c] | 41%\n[ ] | [AhKd2s] | 22%",
    );
    expect(Object.keys(boxes).sort()).toEqual([
      "flops",
      "flops|[2c3c4c]",
      "flops|[2c3c4c]|Bet 33%",
      "flops|[2c3c4c]|Board",
      "flops|[2c3c4c]|[ ]",
      "flops|[AhKd2s]",
      "flops|[AhKd2s]|Bet 33%",
      "flops|[AhKd2s]|Board",
      "flops|[AhKd2s]|[ ]",
    ]);
    const row = boxes["flops|[AhKd2s]"],
      cell = boxes["flops|[AhKd2s]|Bet 33%"];
    expect(row).toMatchObject({ x: boxes.flops.x, w: boxes.flops.w });
    expect(row.y + row.h).toBe(boxes.flops.y + boxes.flops.h);
    expect(cell).toMatchObject({ y: row.y, h: row.h });
    expect(cell.x + cell.w).toBe(row.x + row.w);
    expect(cell.x).toBe(boxes["flops|[AhKd2s]|Board"].x + boxes["flops|[AhKd2s]|Board"].w);
  });

  it("leave out rows that share a key, columns that share a header, and grids without an id", () => {
    expect(Object.keys(draw("grid #g\nA | B | B\nx | 1 | 2\nx | 3 | 4\ny | 5 | 6").boxes)).toEqual([
      "g|y",
      "g|y|A",
      "g",
    ]);
    expect(draw("grid\nA | B\nx | 1").boxes).toEqual({});
  });
});

describe("a grid cell that is _", () => {
  const x = (source: string, text: string) => {
    const op = draw(source).ops.find((o) => o.kind === "text" && o.text === text);
    return op?.kind === "text" ? op.x : undefined;
  };

  it("is drawn empty, so a row can start under the second column", () => {
    const source = "grid\nNode | Card | Kept\nCheck | Ah | Call\n_ | Ks | Bet 50%";
    expect(texts(source)).toEqual(["Node", "Card", "Kept", "Check", "Ah", "Call", "Ks", "Bet 50%"]);
    expect(x(source, "Ks")).toBe(x(source, "Card"));
    expect(x(source, "Bet 50%")).toBe(x(source, "Kept"));
  });

  it("is empty in any column, in a comma grid and in a table", () => {
    expect(texts("grid\nA, B, C\n_, _, x")).toEqual(["A", "B", "C", "x"]);
    expect(texts("grid\n| A | B |\n| _ | x |")).toEqual(["A", "B", "x"]);
  });

  it("may be selected, and \\_ keeps the underscore as text", () => {
    const source = "grid #g\nA | B\nx | * _\ny | \\_";
    expect(fills(source)).toEqual([expect.objectContaining(draw(source).boxes["g|x|B"])]);
    expect(texts(source)).toEqual(["A", "B", "x", "y", "_"]);
  });

  it("is not part of longer text", () => {
    expect(texts("grid\nA | B\n_x | a_b")).toEqual(["A", "B", "_x", "a_b"]);
  });

  it("is not the row's key, selected or not", () => {
    for (const row of ["_ | Ks", "| * _ | Ks |"]) {
      expect(Object.keys(draw(`grid #g\nNode | Card\n${row}`).boxes)).toEqual([
        "g|Ks",
        "g|Ks|Node",
        "g|Ks|Card",
        "g",
      ]);
    }
  });
});
