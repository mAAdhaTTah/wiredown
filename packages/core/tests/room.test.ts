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

  it.each(["tabs: *A | B", "tabs: *A | B (segmented)", "section: S", "box: (plain)"])(
    "wraps in %s, on its own or in a frame with a width",
    (container) => {
      const wide = container.endsWith(")")
        ? container.replace(")", ", w=500)")
        : `${container} (w=500)`;
      expect(draw(nest(wide, long)).size.w).toBe(500);
      expect(draw(nest("dialog: T (w=500)", container, long)).size.w).toBe(508);
    },
  );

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

  it.each(["segmented", "underline"])(
    "makes (%s) tabs without a width fit their content",
    (flag) => {
      const { ops } = draw(
        nest("window: T (w=2000)", `tabs: *A | B (${flag})`, `text: ${WORDS} (fill)`),
      );
      expect(ops.filter((o) => o.kind === "text").map((o) => o.text)).toContain(WORDS);
    },
  );
});

describe("beside something else", () => {
  it("wraps a field's text beside its label", () => {
    expect(draw(nest("form: F (w=400)", `field: Notes | text: ${WORDS}`)).size.w).toBe(400);
  });

  it("wraps each child of a row or columns to the whole room, not to a share of it", () => {
    for (const side of ["row:", "columns:"]) {
      const { ops } = draw(nest("box: T (w=500)", side, `${LONG.alert}\n${LONG.alert}`));
      const alerts = ops.filter((o) => o.kind === "rect" && o.rounded);
      expect(alerts).toHaveLength(2);
      for (const a of alerts) if (a.kind === "rect") expect(a.w).toBeLessThanOrEqual(500 - 32);
    }
  });
});
