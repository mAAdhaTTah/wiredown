import { EXCALIFONT, fontMeasurer } from "@wiredown/core";
import { expect, test } from "vitest";
import {
  addDecision,
  addHighlight,
  addMark,
  addNote,
  addScreen,
  connect,
  lintFlow,
  newFlow,
  parseFlow,
  removeFromFlow,
  replaceNote,
  retitle,
  serializeFlow,
} from "../src/index";
import type { Flow, ScreenState } from "../src/index";
import { bindingFailures, pluginFailures } from "./plugin-checks";

const box = { x: 20, y: 30, w: 40, h: 50 };
const home: ScreenState = { width: 300, height: 200, boxes: { invite: box }, texts: [] };
const screens = () => ({ ok: true as const, screen: home });
const measure = (text: string, fontSize: number) =>
  fontMeasurer(EXCALIFONT).measure(text, { fontSize, fontFamily: 5 });

/** F1 -> F2 -> D1, three notes, a highlight and a mark on F2, one note on D1. */
function build() {
  const flow = newFlow();
  for (const id of ["a", "b"])
    addScreen(flow, { screenId: id, title: `Page ${id}`, path: "screens", size: home });
  addDecision(flow, { text: "Ok?" });
  connect(flow, "F1", "F2", { label: "Go" });
  connect(flow, "F2", "D1");
  for (const text of ["First", "Second", "Third"]) addNote(flow, "F2", text);
  addNote(flow, "D1", "Why");
  const overlay = { target: "invite", box, screen: home };
  addHighlight(flow, "F2", overlay);
  addMark(flow, "F2", { ...overlay, label: "3" });
  // as read back from a file
  return parseFlow(serializeFlow(flow));
}
const byId = (flow: Flow, id: string) => flow.elements.find((e) => e.id === id)!;
const byText = (flow: Flow, text: string) => flow.elements.find((e) => e.text === text)!;
/** Every element but those in `ids` is as it was. */
function untouchedExcept(flow: Flow, before: Flow["elements"], ids: string[]) {
  expect(flow.elements.filter((e) => !ids.includes(e.id))).toEqual(
    before.filter((e) => !ids.includes(e.id)),
  );
}
function sound(flow: Flow) {
  expect(lintFlow(flow, screens)).toEqual([]);
  const text = serializeFlow(flow);
  expect(pluginFailures(text)).toEqual([]);
  expect(bindingFailures(text)).toEqual([]);
}

test("retitle changes only the label: its text and its measured size", () => {
  const flow = build();
  const before = structuredClone(flow.elements);
  const label = byText(flow, "F2 · Page b");
  const old = structuredClone(label);
  expect(retitle(flow, "F2", "Page (Phase 3)")).toBe(label.id);
  const text = "F2 · Page (Phase 3)";
  const { w, h } = measure(text, 24);
  expect(label).toEqual({
    ...old,
    text,
    rawText: text,
    originalText: text,
    width: w,
    height: h,
    version: Number(old.version) + 1,
    versionNonce: expect.any(Number),
    updated: expect.any(Number),
  });
  expect(w).not.toBe(old.width);
  untouchedExcept(flow, before, [label.id]);
  sound(flow);
  expect(parseFlow(serializeFlow(flow)).elements).toEqual(flow.elements);
});

test("retitle refuses a decision, an unknown frame and a frame without a label", () => {
  const flow = build();
  const before = structuredClone(flow.elements);
  expect(() => retitle(flow, "D1", "No")).toThrow("D1 is a decision, not a frame");
  expect(() => retitle(flow, "F9", "No")).toThrow('unknown frame "F9" (frames: F1, F2)');
  byText(flow, "F1 · Page a").isDeleted = true;
  const deleted = structuredClone(flow.elements);
  expect(() => retitle(flow, "F1", "No")).toThrow("F1 has no label to retitle");
  expect(flow.elements).toEqual(deleted);
  expect(before).toHaveLength(flow.elements.length);
});

test("replaceNote keeps the note's place and order, and restacks the notes under it", () => {
  const flow = build();
  const before = structuredClone(flow.elements);
  const [first, second, third] = ["First", "Second", "Third"].map((t) => byText(flow, t));
  const old = structuredClone(second);
  const long = "A much longer note that has to wrap over more than one line under the frame";
  expect(replaceNote(flow, "F2", 2, long)).toBe(second.id);
  const size = measure(String(second.text), 16);
  expect(String(second.text).split("\n").length).toBeGreaterThan(1);
  expect(String(second.text).replaceAll("\n", " ")).toBe(long);
  expect(size.w).toBeLessThanOrEqual(320);
  expect(second).toEqual({
    ...old,
    text: second.text,
    rawText: second.text,
    originalText: second.text,
    width: size.w,
    height: size.h,
    version: Number(old.version) + 1,
    versionNonce: expect.any(Number),
    updated: expect.any(Number),
  });
  const grew = size.h - Number(old.height);
  expect(grew).toBeGreaterThan(0);
  expect(third.y).toBe(Number(byId({ ...flow, elements: before }, third.id).y) + grew);
  expect(third.y).toBe(Number(second.y) + size.h + 20);
  untouchedExcept(flow, before, [second.id, third.id]);
  sound(flow);
  // back to one line: the third note moves up again, and the first never moves
  replaceNote(flow, "F2", 2, "Short");
  expect([first, second, third].map((e) => [e.text, e.y])).toEqual(
    ["First", "Short", "Third"].map((text, i) => [
      text,
      byId({ ...flow, elements: before }, [first, second, third][i].id).y,
    ]),
  );
  sound(flow);
});

test("replaceNote on a decision, and a note a person moved away keeps the others still", () => {
  const flow = build();
  expect(byId(flow, replaceNote(flow, "D1", 1, "Because")).text).toBe("Because");
  sound(flow);
  const [first, second] = ["First", "Second"].map((t) => byText(flow, t));
  first.x = Number(first.x) + 2000;
  const y = second.y;
  // numbered by height on the page, as flow remove numbers them
  replaceNote(flow, "F2", 1, "one two three four five six seven eight nine ten eleven twelve");
  expect(first.text).toContain("\n");
  expect(second.y).toBe(y);
});

test("replaceNote restacks the notes under it after a tall note above was removed", () => {
  const flow = newFlow();
  addScreen(flow, { screenId: "a", title: "Page a", path: "screens", size: home });
  const tall = Array.from({ length: 13 }, (_, i) => `line ${i}`).join("\n");
  const [, second, third] = [tall, "Second", "Third"].map((text) =>
    byId(flow, addNote(flow, "F1", text)),
  );
  removeFromFlow(flow, ["F1:note:1"]);
  const [y, height, below] = [second.y, Number(second.height), Number(third.y)];
  expect(replaceNote(flow, "F1", 1, "one\ntwo\nthree\nfour")).toBe(second.id);
  expect(second.y).toBe(y);
  expect(third.y).toBe(below + Number(second.height) - height);
  expect(third.y).toBe(Number(second.y) + Number(second.height) + 20);
});

test("replaceNote moves notes nudged apart sideways that are still in the node's column", () => {
  const flow = build();
  const [first, second, third] = ["First", "Second", "Third"].map((t) => byText(flow, t));
  first.x = Number(first.x) - 35;
  second.x = Number(second.x) + 35;
  expect(lintFlow(flow, screens)).toEqual([]);
  const [height, y2, y3] = [Number(first.height), Number(second.y), Number(third.y)];
  replaceNote(flow, "F2", 1, "one\ntwo\nthree\nfour");
  const grew = Number(first.height) - height;
  expect(grew).toBeGreaterThan(0);
  expect([second.y, third.y]).toEqual([y2 + grew, y3 + grew]);
  expect(second.y).toBe(Number(first.y) + Number(first.height) + 20);
  sound(flow);
});

test("replaceNote on a note dragged above the node's notes moves none of them", () => {
  const flow = build();
  const [first, second, third] = ["First", "Second", "Third"].map((t) => byText(flow, t));
  first.y = Number(first.y) - 500;
  const [y2, y3] = [second.y, third.y];
  replaceNote(flow, "F2", 1, "one\ntwo\nthree\nfour");
  expect(first.text).toBe("one\ntwo\nthree\nfour");
  expect([second.y, third.y]).toEqual([y2, y3]);
});

test("retitle refuses a title of several lines", () => {
  const flow = build();
  const before = structuredClone(flow.elements);
  expect(() => retitle(flow, "F2", "Page\n(Phase 3)")).toThrow(
    "a frame's title is one line; this one has a line break",
  );
  expect(flow.elements).toEqual(before);
});

test("replaceNote names the notes there are", () => {
  const flow = build();
  const before = structuredClone(flow.elements);
  expect(() => replaceNote(flow, "F2", 4, "x")).toThrow(
    "F2 has 3 notes; F2:note:4 is not one of F2:note:1 to :3",
  );
  expect(() => replaceNote(flow, "F2", 0, "x")).toThrow(
    "F2 has 3 notes; F2:note:0 is not one of F2:note:1 to :3",
  );
  expect(() => replaceNote(flow, "F2", 1.5, "x")).toThrow(
    "F2 has 3 notes; F2:note:1.5 is not one of F2:note:1 to :3",
  );
  expect(() => replaceNote(flow, "F1", 1, "x")).toThrow("F1 has no notes");
  expect(() => replaceNote(flow, "F9", 1, "x")).toThrow('unknown node "F9" (nodes: F1, F2, D1)');
  expect(flow.elements).toEqual(before);
});
