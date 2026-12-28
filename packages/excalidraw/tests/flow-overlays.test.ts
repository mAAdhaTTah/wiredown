import { DEFAULT_THEME, layoutScreen, parse, resolve } from "@wiredown/core";
import { expect, test } from "vitest";
import { badgeOf, markCentre, overlayBox } from "../src/flow-edit";
import {
  addDecision,
  addHighlight,
  addMark,
  addScreen,
  embedSize,
  flowFrames,
  lintFlow,
  newFlow,
  parseFlow,
  refreshFlow,
  screenElements,
  serializeFlow,
} from "../src/index";
import type { ExcalidrawElementJson } from "../src/index";
import { bindingFailures, pluginFailures } from "./plugin-checks";

const screen = { width: 100, height: 200, texts: [] };
const box = { x: 20, y: 30, w: 40, h: 50 };
test.each([
  [0, 0, 120, 205, 30, 30, 40, 50],
  [100, -20, 120, 205, 130, 10, 40, 50],
  [0, 0, 60, 102.5, 15, 15, 20, 25],
  [0, 0, 240, 410, 60, 60, 80, 100],
  [100, 10, 60, 410, 115, 70, 20, 100],
])("overlay geometry %j", (ix, iy, iw, ih, x, y, width, height) => {
  expect(
    overlayBox({ id: "image", type: "image", x: ix, y: iy, width: iw, height: ih }, screen, box),
  ).toEqual({ x, y, width, height });
});
test("overlays preserve existing elements, bind labels and survive serialization", () => {
  const flow = newFlow();
  addScreen(flow, { screenId: "home", title: "Home", path: "screens", size: screen });
  const image = flowFrames(flow)[0].element;
  image.x = 100;
  const [anchor, group] = [image.id, (image.groupIds as string[])[0]];
  const old = structuredClone(flow.elements);
  const options = { target: "invite", box, screen };
  const hi = addHighlight(flow, "F1", options);
  expect(flow.elements.find((e) => e.id === hi)).toMatchObject({
    x: 126,
    y: 26,
    width: 48,
    height: 58,
    strokeWidth: 2,
    strokeColor: DEFAULT_THEME.colors.highlight,
    backgroundColor: "transparent",
    customData: {
      wiredown: {
        role: "highlight",
        frame: "F1",
        screen: "home",
        target: "invite",
        anchor,
        id: hi,
      },
    },
    groupIds: [group],
  });
  const mark = addMark(flow, "F1", { ...options, label: "3" });
  const badge = flow.elements.find((e) => e.id === mark)!;
  // the badge sits up-left of the corner (130, 30), by a third of its diameter
  const d = Number(badge.width);
  expect(Number(badge.x) + d / 2).toBe(130 - d / 3);
  expect(Number(badge.y) + d / 2).toBe(30 - d / 3);
  for (const e of flow.elements.slice(-2)) {
    expect(e.groupIds).toEqual([group]);
    expect(e.customData).toEqual({
      wiredown: {
        v: 1,
        role: e.type === "text" ? "label" : "mark",
        frame: "F1",
        screen: "home",
        target: "invite",
        label: "3",
        anchor,
        id: e.id,
      },
    });
  }
  expect(flow.elements.at(-1)!.containerId).toBe(mark);
  expect(() => addHighlight(flow, "F1", options)).toThrow("F1 already highlights #invite");
  expect(() => addMark(flow, "F1", { ...options, label: "3" })).toThrow("already marks");
  addMark(flow, "F1", { ...options, label: "next" });
  expect(flow.elements.slice(0, old.length)).toEqual(old);
  addDecision(flow, { text: "Proceed?" });
  for (const fn of [
    addHighlight,
    (f: typeof flow, n: string, o: typeof options) => addMark(f, n, { ...o, label: "3" }),
  ]) {
    expect(() => fn(flow, "D1", options)).toThrow("decision, not a frame");
    expect(() => fn(flow, "F99", options)).toThrow("frames: F1");
  }
  const serialized = serializeFlow(flow);
  expect(pluginFailures(serialized)).toEqual([]);
  expect(bindingFailures(serialized)).toEqual([]);
  expect(serializeFlow(parseFlow(serialized))).toBe(serialized);
});

test("deleted overlays can be recreated and deleted frames are unknown", () => {
  const flow = newFlow();
  addScreen(flow, { screenId: "home", title: "Home", path: "screens", size: screen });
  const options = { target: "invite", box, screen };
  const first = addHighlight(flow, "F1", options);
  flow.elements.find((e) => e.id === first)!.isDeleted = true;
  expect(addHighlight(flow, "F1", options)).not.toBe(first);
  flowFrames(flow)[0].element.isDeleted = true;
  expect(() => addHighlight(flow, "F1", options)).toThrow('unknown frame "F1" (frames: none)');
});

const nested = [
  "window: Team #window",
  "  row: #row",
  "    text: Members #text",
  "    button: Invite #button",
  "  alert: Ready #alert",
  "  grid: #grid",
  "    Name | Role",
  "    Alice | Admin",
].join("\n");
test.each([1, 0.5, 2, "moved"] as const)("real screen bounds: %s", (scale) => {
  const base = parse(nested);
  const variant = resolve("extends: base\nreplace: text\n  text: Updated", {
    lookup: () => nested,
  });
  expect(base.errors).toEqual([]);
  expect(variant.errors).toEqual([]);
  for (const parsed of [base, variant]) {
    const padding = 8;
    const rendered = screenElements(layoutScreen(parsed.tree), { padding });
    const size = embedSize(rendered.width, rendered.height).image;
    const factor = scale === "moved" ? 1 : scale;
    const image = {
      id: "image",
      type: "image",
      x: scale === "moved" ? 321 : 0,
      y: scale === "moved" ? -79 : 0,
      width: size.width * factor,
      height: size.height * factor,
    };
    expect(Object.keys(rendered.boxes).sort()).toEqual(
      [
        ...["window", "row", "text", "button", "alert", "grid"],
        // the grid's row and its cells
        ...["grid|Alice", "grid|Alice|Name", "grid|Alice|Role"],
      ].sort(),
    );
    for (const b of Object.values(rendered.boxes)) {
      const mapped = overlayBox(image, rendered, b);
      expect(mapped.x).toBeGreaterThanOrEqual(image.x);
      expect(mapped.y).toBeGreaterThanOrEqual(image.y);
      expect(mapped.x + mapped.width).toBeLessThanOrEqual(image.x + image.width);
      expect(mapped.y + mapped.height).toBeLessThanOrEqual(image.y + image.height);
    }
    const outer = overlayBox(image, rendered, rendered.boxes.window);
    expect(outer.x).toBe(image.x + ((10 + padding) * image.width) / size.width);
    expect(outer.y).toBe(image.y + (padding * image.height) / size.height);
  }
});

test("overlays find their frame by element id, not by name", () => {
  const flow = newFlow();
  addScreen(flow, { screenId: "home", title: "Home", path: "screens", size: screen });
  const options = { target: "invite", box, screen };
  addHighlight(flow, "F1", options);
  // a frame renamed by hand keeps its highlight
  const image = flowFrames(flow)[0].element;
  (image.customData as { wiredown: { frame: string } }).wiredown.frame = "F7";
  expect(() => addHighlight(flow, "F7", options)).toThrow("F7 already highlights #invite");
  // a person's pasted copy is not a frame; one pasted before elements
  // recorded their own id claims the name
  const copy: ExcalidrawElementJson = { ...structuredClone(image), id: "copy0001" };
  flow.elements.push(copy);
  expect(() => addHighlight(flow, "F7", options)).toThrow("F7 already highlights #invite");
  delete (copy.customData as { wiredown: { id?: string } }).wiredown.id;
  expect(() => addHighlight(flow, "F7", options)).toThrow(
    `F7 is claimed by elements ${image.id} and copy0001; remove the copy with "wiredown flow remove <flow> ${image.id}" or "wiredown flow remove <flow> copy0001"`,
  );
});

test("a person's copy of a highlight is not ours", () => {
  const flow = newFlow();
  addScreen(flow, { screenId: "home", title: "Home", path: "screens", size: screen });
  const options = { target: "invite", box, screen };
  addHighlight(flow, "F1", options);
  const original = flow.elements.at(-1)!;
  flow.elements.push({ ...structuredClone(original), id: "copy0001", strokeColor: "#ff0000" });
  original.isDeleted = true;
  const again = addHighlight(flow, "F1", options);
  expect(flow.elements.at(-1)!.customData).toMatchObject({ wiredown: { id: again } });
});

test("overlays on a frame inside a person's groups stay inside them", () => {
  const flow = newFlow();
  addScreen(flow, { screenId: "home", title: "Home", path: "screens", size: screen });
  const image = flowFrames(flow)[0].element;
  const chain = [(image.groupIds as string[])[0], "human"];
  for (const e of flow.elements) e.groupIds = chain;
  const before = structuredClone(flow.elements);
  const options = { target: "invite", box, screen };
  addHighlight(flow, "F1", options);
  addMark(flow, "F1", { ...options, label: "1" });
  expect(flow.elements.slice(before.length).map((e) => e.groupIds)).toEqual([chain, chain, chain]);
  expect(flow.elements.slice(0, before.length)).toEqual(before);
});

test("a badge takes the first corner clear of text and other badges", () => {
  const b = { x: 100, y: 100, width: 60, height: 20 };
  const [left, right, top, bottom] = [90, 170, 90, 130];
  expect(markCentre(b, 30)).toEqual({ x: left, y: top });
  const above = { x: 0, y: 70, width: 120, height: 20 };
  expect(markCentre(b, 30, [above])).toEqual({ x: right, y: top });
  const title = { ...above, width: 300 };
  expect(markCentre(b, 30, [title])).toEqual({ x: left, y: bottom });
  const badge = { x: left, y: bottom + 29, diameter: 30 };
  expect(markCentre(b, 30, [title], [badge])).toEqual({ x: right, y: bottom });
  expect(markCentre(b, 30, [title, { ...title, y: 130 }])).toBeUndefined();
  // a text or badge the circle only touches is not covered
  expect(markCentre(b, 30, [{ ...above, y: 55 }], [{ ...badge, x: left - 30, y: top }])).toEqual({
    x: left,
    y: top,
  });
});

/** A flow of one frame embedding `source`, and the screen as `flow mark` reads it. */
function marked(source: string) {
  const parsed = parse(source);
  expect(parsed.errors).toEqual([]);
  const screen = screenElements(layoutScreen(parsed.tree));
  const flow = newFlow();
  addScreen(flow, { screenId: "t", title: "T", path: "screens", size: screen });
  const mark = (target: string, label: string) => {
    const id = addMark(flow, "F1", { target, box: screen.boxes[target], screen, label });
    return flow.elements.find((e) => e.id === id)!;
  };
  /** Which corner of `target` the badge is at, as `top-left`. */
  const corner = (badge: ExcalidrawElementJson, target: string) => {
    const b = overlayBox(flowFrames(flow)[0].element, screen, screen.boxes[target]);
    const c = badgeOf(badge);
    return `${c.y < b.y ? "top" : "bottom"}-${c.x < b.x ? "left" : "right"}`;
  };
  const screens = () => ({ ok: true as const, screen });
  return { flow, mark, corner, screens };
}

test("marks in a window's first row keep off its title", () => {
  const { flow, mark, corner, screens } = marked(
    [
      "window: Step 1 · Check › ? (IP, flop) · Review and apply (w=1100)",
      "  row:",
      "    field: Category | dropdown: *All #category",
      "    field: Status | dropdown: *All #status",
    ].join("\n"),
  );
  // #category's top corners are on the title; #status's top-right is past its end
  const [one, two] = [mark("category", "1"), mark("status", "2")];
  expect([corner(one, "category"), corner(two, "status")]).toEqual(["bottom-left", "top-right"]);
  // a second mark on one component keeps off the first
  expect(corner(mark("status", "3"), "status")).toBe("bottom-left");
  expect(lintFlow(flow, screens)).toEqual([]);
  expect(refreshFlow(flow, screens)).toEqual([]);

  // a badge at the corner an older wiredown chose is stale, and refresh moves it
  const d = Number(one.width);
  const label = flow.elements.find((e) => e.containerId === one.id)!;
  const { x, y } = one;
  for (const e of [one, label]) e.y = Number(e.y) - Number(one.y) + 60 - d / 3 - d / 2;
  expect(lintFlow(flow, screens).map((f) => f.message)).toEqual([
    "stale overlay: mark 1 #category is not on #category",
  ]);
  expect(refreshFlow(flow, screens)).toMatchObject([{ kind: "mark", element: one.id, x, y }]);
  expect(lintFlow(flow, screens)).toEqual([]);
});

test("a mark with no clear corner is refused, and reported when the screen crowds it later", () => {
  const row = ["  row:", "    text: Before", "    button: Go #go", "    text: or cancel"];
  const open = ["window: Checkout", ...row].join("\n");
  const crowded = [
    "window: Checkout",
    "  text: Review the order below before you pay",
    ...row,
    "  text: You can change this later in settings",
  ].join("\n");
  expect(() => marked(crowded).mark("go", "1")).toThrow(
    'F1: no corner of #go is clear of text and other marks; use "wiredown flow highlight" instead',
  );
  const { flow, mark } = marked(open);
  const badge = mark("go", "1");
  const before = structuredClone(badge);
  const { screens } = marked(crowded);
  const message = `mark 1 #go: no corner of #go is clear of text and other marks; remove it with "wiredown flow remove <flow> ${badge.id}"`;
  expect(lintFlow(flow, screens).map((f) => f.message)).toContain(message);
  expect(refreshFlow(flow, screens)).toContainEqual(
    expect.objectContaining({ kind: "mark", unresolved: expect.stringContaining("no corner") }),
  );
  expect(badge).toEqual(before);
  expect(lintFlow(flow, screens).map((f) => f.message)).toEqual([message]);
});
