import { describe, expect, it } from "vitest";
import { layout } from "../src/layout";
import { parse } from "../src/parse";
import { layoutScreen } from "../src/screen";
import { FONT_SIZE } from "../src/theme";
import type { TextOp } from "../src/types";
import { fakeMeasure } from "./helpers/fakeMeasure";

const style = { fontSize: FONT_SIZE, fontFamily: 5 };
const draw = (source: string) =>
  layout(parse(source).tree, { x: 0, y: 0 }, { measure: fakeMeasure, style });
const texts = (source: string) => draw(source).ops.filter((o): o is TextOp => o.kind === "text");
const nest = (...levels: string[]) =>
  levels.map((l, i) => l.replace(/^/gm, "  ".repeat(i))).join("\n");

const WORDS = "one two three four five six seven eight nine ten eleven twelve thirteen";
const LONG = {
  alert: `alert: {info} ${WORDS}`,
  text: `text: ${WORDS}`,
  grid: `grid\nName | Notes\nAnna | ${WORDS}`,
};

// No maxWidth anywhere here: the containers alone give the room (issue #59).
describe.each(Object.entries(LONG))("a long %s", (_, long) => {
  it.each(["box", "form", "window", "browser"])("wraps in a %s with a width", (frame) => {
    expect(draw(nest(`${frame}: T (w=500)`, long)).size.w).toBe(500);
  });

  it("wraps in a phone, which always has a width", () => {
    expect(draw(nest("phone: T", long)).size.w).toBe(375);
    expect(draw(nest("phone: T (w=300)", long)).size.w).toBe(300);
  });

  it("wraps in a frame inside one with a width", () => {
    expect(draw(nest("window: T (w=500)", "box: B", long)).size.w).toBe(500);
    expect(draw(nest("window: T (w=500)", "dialog: D", long)).size.w).toBe(500);
  });

  it("leaves room for its (invalid) mark", () => {
    const invalid = long.replace(/^(\w+:?)(.*)$/m, "$1$2 (invalid)");
    expect(draw(nest("box: T (w=500)", invalid)).size.w).toBe(500);
  });

  it("stays unwrapped in a frame without a width", () => {
    expect(draw(nest("box: T", long)).size.w).toBe(draw(long).size.w + 32);
  });
});

describe("text that fits", () => {
  it("is not wrapped by rounding in a nested frame", () => {
    // real font widths are fractions, so padding added and removed may not cancel out
    for (let n = 1; n <= WORDS.length; n++) {
      const flat = WORDS.slice(0, n).trim();
      const { ops } = layoutScreen(
        parse(nest("window: T (w=2000)", "box:", `text: ${flat} (fill)\nalert: ${flat} (fill)`))
          .tree,
      );
      expect(ops.filter((o) => o.kind === "text").map((o) => o.text)).toEqual([flat, flat, "T"]);
    }
  });

  it("keeps every word when it wraps", () => {
    const words = texts(nest("box: (w=200)", LONG.text)).flatMap((t) => t.text.split(" "));
    expect(words).toEqual(WORDS.split(" "));
  });
});
