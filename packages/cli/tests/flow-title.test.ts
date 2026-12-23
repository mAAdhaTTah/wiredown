import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFlow } from "@wiredown/excalidraw";
import { expect, test } from "vitest";
import { run } from "../src/index";
import { BASE, fixture, screensIn, VARIANT } from "./helpers";

const read = async (file: string) => parseFlow(await readFile(file, "utf8"));
const lint = (file: string) => run(["flow", "lint", file]);
const box = (e: Record<string, unknown>) => ({ x: e.x, y: e.y, width: e.width, height: e.height });

/** F1 (team) -> F2 (team-after) -> D1, two notes, a highlight and a mark on F2. */
async function setup() {
  const dir = await fixture({ "screens.md": `${BASE}\n\n${VARIANT}\n` });
  const file = join(dir, "flows/f.excalidraw.md");
  for (const args of [
    ["new", file, "team", "team-after", ...screensIn(dir)],
    ["decision", file, "Done?"],
    ["connect", file, "F2", "D1", "Yes"],
    ["note", file, "F2", "Seats drop"],
    ["note", file, "F2", "Erik is removed"],
    ["highlight", file, "F2", "#invite"],
    ["mark", file, "F2", "#seats", "2"],
  ])
    expect((await run(["flow", ...args])).exitCode).toBe(0);
  return { dir, file };
}

test("title retitles a frame in place, as a line and as JSON", async () => {
  const { file } = await setup();
  const before = await read(file);
  expect(await run(["flow", "title", file, "F2", "After (Phase 3)"])).toEqual({
    exitCode: 0,
    stdout: 'F2  title "After (Phase 3)"\n',
    stderr: "",
  });
  const flow = await read(file);
  const label = flow.elements.find((e) => e.text === "F2 · After (Phase 3)")!;
  expect(label).toMatchObject({ rawText: label.text, originalText: label.text });
  const old = before.elements.find((e) => e.id === label.id)!;
  expect(old.text).toBe("F2 · After");
  expect(label.width).toBeGreaterThan(Number(old.width));
  expect([label.x, label.y]).toEqual([old.x, old.y]);
  // nothing else changed: the frame keeps its number, arrows, notes and overlays
  const others = (elements: typeof flow.elements) => elements.filter((e) => e.id !== label.id);
  expect(others(flow.elements)).toEqual(others(before.elements));
  expect(await lint(file)).toEqual({ exitCode: 0, stdout: `${file}: 0 errors\n`, stderr: "" });

  const json = await run(["flow", "title", file, "F1", "Team", "--json"]);
  expect(json.exitCode).toBe(0);
  const f1 = (await read(file)).elements.find((e) => e.text === "F1 · Team")!;
  expect(JSON.parse(json.stdout)).toEqual({
    flow: file,
    title: { frame: "F1", id: f1.id, title: "Team", ...box(f1) },
  });
  expect(await lint(file)).toMatchObject({ exitCode: 0 });
});

test("note --replace rewrites a note in place, as a line and as JSON", async () => {
  const { file } = await setup();
  const before = await read(file);
  const [first, second] = ["Seats drop", "Erik is removed"].map((text) =>
    before.elements.find((e) => e.text === text)!,
  );
  const long = "Seats drop from three to two, and the invitation that was pending is cancelled";
  const json = await run(["flow", "note", file, "F2", "--replace", "1", long, "--json"]);
  expect(json.exitCode).toBe(0);
  const flow = await read(file);
  const note = flow.elements.find((e) => e.id === first.id)!;
  expect(String(note.text).replaceAll("\n", " ")).toBe(long);
  expect(JSON.parse(json.stdout)).toEqual({
    flow: file,
    note: { id: first.id, node: "F2", text: note.text, ...box(note) },
  });
  expect([note.x, note.y]).toEqual([first.x, first.y]);
  const grew = Number(note.height) - Number(first.height);
  expect(grew).toBeGreaterThan(0);
  // still the first of two, with the second moved down by what it grew
  expect(flow.elements.find((e) => e.id === second.id)!.y).toBe(Number(second.y) + grew);
  expect(flow.elements.filter((e) => !e.isDeleted)).toHaveLength(
    before.elements.filter((e) => !e.isDeleted).length,
  );
  expect(await lint(file)).toEqual({ exitCode: 0, stdout: `${file}: 0 errors\n`, stderr: "" });

  expect(await run(["flow", "note", file, "F2", "Erik is gone", "--replace", "2"])).toEqual({
    exitCode: 0,
    stdout: `F2  note ${second.id} replaced\n`,
    stderr: "",
  });
  expect((await read(file)).elements.find((e) => e.id === second.id)!.text).toBe("Erik is gone");
  expect(await lint(file)).toMatchObject({ exitCode: 0 });
});

test("note --replace moves the note under it after a tall first note was removed", async () => {
  const { file } = await setup();
  const tall = Array.from({ length: 13 }, (_, i) => `line ${i}`).join("\n");
  for (const args of [
    ["remove", file, "F2:note"],
    ["note", file, "F2", tall],
    ["note", file, "F2", "Second"],
    ["note", file, "F2", "Third"],
    ["remove", file, "F2:note:1"],
    ["note", file, "F2", "--replace", "1", "one\ntwo\nthree\nfour"],
  ])
    expect((await run(["flow", ...args])).exitCode).toBe(0);
  const flow = await read(file);
  const [second, third] = ["one\ntwo\nthree\nfour", "Third"].map((text) =>
    flow.elements.find((e) => e.text === text)!,
  );
  expect(third.y).toBe(Number(second.y) + Number(second.height) + 20);
});

test.each([
  [
    "title",
    ["title", "F1", "Two\nlines"],
    "a frame's title is one line; this one has a line break",
  ],
  ["title", ["title", "D1", "No"], "D1 is a decision, not a frame"],
  ["title", ["title", "F9", "No"], 'unknown frame "F9" (frames: F1, F2)'],
  [
    "note",
    ["note", "F2", "No", "--replace", "3"],
    "F2 has 2 notes; F2:note:3 is not one of F2:note:1 to :2",
  ],
  ["note", ["note", "F1", "No", "--replace", "1"], "F1 has no notes"],
])("failure writes nothing: %s %j", async (key, args, message) => {
  const { file } = await setup();
  const before = await readFile(file, "utf8");
  expect(await run(["flow", args[0], file, ...args.slice(1)])).toEqual({
    exitCode: 1,
    stdout: "",
    stderr: `${file}: error: ${message}\n`,
  });
  const result = await run(["flow", args[0], file, ...args.slice(1), "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout)).toEqual({ flow: file, [key]: null, errors: [{ message }] });
  expect(await readFile(file, "utf8")).toBe(before);
});

test.each([
  [["title", "F1"], "flow title needs a file, a frame and the title's text"],
  [["title", "F1", "a", "b"], "flow title needs a file, a frame and the title's text"],
  [["title", "F1", " "], "flow title needs non-empty text"],
  [["title", "F1", "x", "--replace", "1"], "--replace requires note"],
  [["title", "F1", "x", "--title", "T"], "--title requires add-screen"],
  [["connect", "F1", "F2", "--replace", "1"], "--replace requires note"],
  [["note", "F2", "x", "--replace", "0"], '--replace is a note\'s number, such as 2, not "0"'],
  [["note", "F2", "x", "--replace", "one"], '--replace is a note\'s number, such as 2, not "one"'],
  [["note", "F2", "x", "--replace", "1.5"], '--replace is a note\'s number, such as 2, not "1.5"'],
  [["note", "F2", "--replace", "1"], "flow note needs a file, a node and the note's text"],
])("usage error %j exits 2 and writes nothing", async ([command, ...args], message) => {
  const { file } = await setup();
  const before = await readFile(file, "utf8");
  const result = await run(["flow", command, file, ...args]);
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(`wiredown: ${message}\n`);
  expect(await readFile(file, "utf8")).toBe(before);
});

test("help covers title and note --replace", async () => {
  const flow = (await run(["flow", "--help"])).stdout;
  expect(flow).toContain("wiredown flow title <flow.excalidraw.md> <frame> <text> [--json]");
  expect(flow).toContain("wiredown flow note <flow.excalidraw.md> <node> [--replace <n>] <text>");
  expect((await run(["flow", "title", "--help"])).stdout).toMatch(
    /^usage: wiredown flow title .*\n\n[\s\S]*example:\n {2}wiredown flow title /,
  );
  expect((await run(["flow", "note", "--help"])).stdout).toMatch(
    /--replace <n> .*\n[\s\S]*example/,
  );
});
