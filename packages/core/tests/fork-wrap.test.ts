import { describe, expect, it } from "vitest";
import { layout } from "../src/layout";
import { parse } from "../src/parse";
import { DEFAULT_THEME, FONT_SIZE } from "../src/theme";
import type { LineOp, TextOp } from "../src/types";
import { CHAR_W, LINE_H, fakeMeasure } from "./helpers/fakeMeasure";

const style = { fontSize: FONT_SIZE, fontFamily: 5 };
const draw = (source: string, maxWidth?: number) =>
  layout(parse(source).tree, { x: 0, y: 0 }, { measure: fakeMeasure, style, maxWidth });
const texts = (source: string, maxWidth?: number) =>
  draw(source, maxWidth).ops.filter((o): o is TextOp => o.kind === "text");

const TABLE = [
  "grid",
  "[x] | Board | Candidates (freq % · EV) | Status",
  "[x] | 2c3c4c | 33% 41·3.59  75% 22·3.55 | -Stale- [re-run now]",
].join("\n");

describe("labels that wrap", () => {
  const { link, disabled } = DEFAULT_THEME.colors;
  /** The lines of a wrapped text, each as its texts and their colours. */
  const lines = (source: string, maxWidth: number) => {
    const byY = new Map<number, [string, string?][]>();
    for (const t of texts(source, maxWidth)) {
      byY.set(t.y, [...(byY.get(t.y) ?? []), t.color ? [t.text, t.color] : [t.text]]);
    }
    return [...byY.values()];
  };

  it("breaks between words, which keep their part's style", () => {
    const source = "text: {warning} Two words [re-run now] -grey text- end";
    expect(lines(source, 1)).toEqual(
      [
        ["Two"],
        ["words"],
        ["re-run", link],
        ["now", link],
        ["grey", disabled],
        ["text", disabled],
        ["end"],
      ].map((line) => [line]),
    );
  });

  it("keeps a link whole on a line, whatever its words are", () => {
    for (const words of ["Turn on notifications", "Switch off x now"]) {
      expect(lines(`text: Something is disabled. [${words}]`, 200)).toEqual([
        [["Something is disabled."]],
        [[words, link]],
      ]);
    }
    expect(lines("text: [Turn on notifications]", 70)).toEqual([
      [["Turn on", link]],
      [["notifications", link]],
    ]);
  });

  it("measures a line once for each word that may go on it", () => {
    const words = Array.from({ length: 100 }, (_, i) => `word${i}`);
    let calls = 0;
    const measure = (t: string, s: typeof style) => (calls++, fakeMeasure(t, s));
    const { tree } = parse(`text: ${words.join(" ")}`);
    layout(tree, { x: 0, y: 0 }, { measure, style, maxWidth: 1400 });
    expect(calls).toBeLessThan(5 * words.length);
  });

  it("does not part punctuation from the link or icon it follows", () => {
    const { ops } = draw("text: Something to read (see [the docs]).", 200);
    const [first, docs, close] = ops.filter((o): o is TextOp => o.kind === "text");
    expect([first, docs, close].map((t) => t.text)).toEqual([
      "Something to read (see",
      "the docs",
      ").",
    ]);
    expect(close.x).toBe(docs.x + docs.w);
  });
});

describe("grids that wrap", () => {
  it("lays a grid out as before when there is no width to wrap to", () => {
    expect(draw(TABLE, undefined)).toEqual(draw(TABLE, 100000));
  });

  it("is no wider than the room, and taller for it", () => {
    const wide = draw(TABLE);
    const narrow = draw(TABLE, 400);
    expect(wide.size.w).toBeGreaterThan(400);
    expect(narrow.size.w).toBeLessThanOrEqual(400);
    expect(narrow.size.h).toBeGreaterThan(wide.size.h);
  });

  it("keeps every word, each inside its column", () => {
    const { ops } = draw(TABLE, 400);
    const words = (os: TextOp[]) => os.flatMap((o) => o.text.split(/\s+/)).sort();
    const all = ops.filter((o): o is TextOp => o.kind === "text");
    expect(words(all)).toEqual(words(texts(TABLE)));
    // column lines run the grid's full height; a text never crosses the next one
    const xs = ops
      .filter((o): o is LineOp => o.kind === "line" && o.points[0][0] === o.points[1][0])
      .map((o) => o.points[0][0])
      .sort((a, b) => a - b);
    for (const t of all) {
      const next = xs.find((x) => x > t.x) ?? 400;
      expect(t.x + t.w).toBeLessThanOrEqual(next);
    }
  });

  it("never makes a column narrower than its longest word", () => {
    const { size } = draw("grid\nSupercalifragilistic, b\n1, 2", 50);
    expect(size.w).toBeGreaterThanOrEqual("Supercalifragilistic".length * CHAR_W);
  });

  it("wraps the label of a checkbox cell beside its box", () => {
    const lines = texts("grid\nPick, Name\n[x] one two three four five six, a", 160).filter((t) =>
      /one|six/.test(t.text),
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(new Set(lines.map((t) => t.x)).size).toBe(1);
  });

  it("takes the width of a frame that has one", () => {
    const framed = draw(`window: T (w=420)\n  ${TABLE.split("\n").join("\n  ")}`, 2000);
    expect(framed.size.w).toBe(420);
    const explicit = draw(
      `window: T (w=420)\n  ${TABLE.replace("grid", "grid (fill)").split("\n").join("\n  ")}`,
      2000,
    );
    expect(framed).toEqual(explicit);
    expect(framed.ops.filter((o) => o.kind === "text").length).toBeGreaterThan(texts(TABLE).length);
  });
});

describe("alerts and text that wrap", () => {
  it("wraps an alert to the room", () => {
    const long = "alert: {warning} one two three four five six seven eight nine ten";
    expect(draw(long).size.h).toBeLessThan(draw(long, 200).size.h);
    expect(draw(long, 200).size.w).toBeLessThanOrEqual(200);
  });

  it("wraps text to the room, a line per LINE_H", () => {
    const { size } = draw("text: one two three four five six seven eight nine ten", 100);
    expect(size.w).toBeLessThanOrEqual(100);
    expect(size.h % LINE_H).toBe(0);
    expect(size.h).toBeGreaterThan(LINE_H);
  });
});
