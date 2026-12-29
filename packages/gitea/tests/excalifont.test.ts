import type { ExcalidrawElementJson } from "@wiredown/excalidraw";
import { expect, it } from "vitest";
import { isCovered } from "../src/excalifont";

const text = (text: string, fontFamily?: number) =>
  ({ type: "text", text, fontFamily }) as unknown as ExcalidrawElementJson;

it("covers Latin text in Excalifont and Helvetica", () => {
  expect(isCovered([])).toBe(true);
  expect(isCovered([text("Café – “naïve”…\n~"), text("Hello", 5), text("Hello", 2)])).toBe(true);
});

it.each(["Привет", "Łódź", "你好", "✓", "👩"])("does not cover %s", (other) => {
  expect(isCovered([text("Hello"), text(`Hello ${other}`)])).toBe(false);
});

it("does not cover another font family", () => {
  expect(isCovered([text("Hello"), text("Hello", 1)])).toBe(false);
});

it("does not cover an old drawing's font field", () => {
  expect(isCovered([{ ...text("Hello"), font: "20px Virgil" }])).toBe(false);
});
