import { describe, expect, it } from "vitest";
import { gridRows } from "../src/components/grid";
import { parse } from "../src/parse";
import type { SpecNode } from "../src/types";
import { extendsId, resolve } from "../src/variants";

const BASE = [
  "window: Review (id=win)",
  "  text: 12 selected (id=selection)",
  "  row: (id=apply-row)",
  "    button: *Apply",
  "  alert: {warning} 9 stale (id=notice)",
  "  grid (id=boards)",
  "  [x] | Board | Status | Applied | Gap",
  "  [x] | 2c3c4c | Fresh | Bet 33% | 0.00",
  "  [ ] | 4h7h9h | Stale | — | —",
  "  [x] | 5d6h9s | Fresh | Bet 33% | 0.00",
].join("\n");
const screens: Record<string, string> = { base: BASE };
const run = (variant: string, extra: Record<string, string> = {}) =>
  resolve(variant, {
    lookup: (id) => ({ ...screens, ...extra })[id],
    known: () => Object.keys({ ...screens, ...extra }),
  });
const win = (r: { tree: SpecNode }) => r.tree.children[0];
const types = (n: SpecNode) => n.children.map((c) => c.type);

describe("ids", () => {
  it("reads (id=name) without touching the numeric options", () => {
    const node = parse("button: Save (id=save, w=120)").tree.children[0];
    expect(node).toMatchObject({ text: "Save", id: "save", opts: { w: 120 } });
  });

  it("puts a field's id on the field", () => {
    const field = parse("field: Name | input: Anna (id=name)").tree.children[0];
    expect(field.id).toBe("name");
    expect(field.children[0].id).toBeUndefined();
  });

  it("reads an id on a bare keyword", () => {
    expect(parse("grid (id=boards)\na, b").tree.children[0].id).toBe("boards");
  });

  it("reports an id used twice", () => {
    const { errors } = resolve("button: A (id=x)\nbutton: B (id=x)");
    expect(errors).toEqual([
      { line: 2, message: 'the id "x" is used twice; first used on line 1' },
    ]);
  });
});

describe("extends", () => {
  it("is found on the first line that isn't a comment", () => {
    expect(extendsId("// after applying\nextends: ^base\nremove: notice")).toBe("base");
    expect(extendsId("window: A")).toBeNull();
    expect(extendsId("extends: ^2fa")).toBe("2fa");
  });

  it("names a base's error by its line in the base block", () => {
    expect(run("extends: bad", { bad: "text: a\nbuton: B" }).errors).toEqual([
      { line: 1, message: 'in "bad", line 2: unknown component "buton"; did you mean "button"?' },
    ]);
  });

  it("draws the base unchanged when nothing else is said", () => {
    const r = run("extends: base");
    expect(r.errors).toEqual([]);
    expect(r.tree).toEqual(resolve(BASE).tree);
  });

  it("replaces the component with the same id, in place", () => {
    const r = run("extends: base\nreplace: notice\n  alert: {check} Applied");
    expect(r.errors).toEqual([]);
    expect(types(win(r))).toEqual(["text", "row", "alert", "grid"]);
    expect(win(r).children[2].text).toBe("{check} Applied");
  });

  it("keeps a container's children when only its own line is replaced", () => {
    const r = run("extends: base\nreplace: win\n  window: Review, narrow (w=640)");
    expect(win(r)).toMatchObject({ text: "Review, narrow", opts: { w: 640 } });
    expect(types(win(r))).toEqual(["text", "row", "alert", "grid"]);
  });

  it("removes components", () => {
    const r = run("extends: base\nremove: apply-row, notice");
    expect(types(win(r))).toEqual(["text", "grid"]);
  });

  it("adds components after and before one", () => {
    const r = run("extends: base\nafter: boards\n  text: Footnote\nbefore: selection\n  h2: Title");
    expect(r.errors).toEqual([]);
    expect(types(win(r))).toEqual(["h2", "text", "row", "alert", "grid", "text"]);
  });

  it("accepts changes indented under extends", () => {
    const r = run("extends: base\n  remove: notice");
    expect(r.errors).toEqual([]);
    expect(types(win(r))).toEqual(["text", "row", "grid"]);
  });

  it("does not change the base for the next reader", () => {
    run("extends: base\nremove: notice");
    expect(types(win(run("extends: base")))).toEqual(["text", "row", "alert", "grid"]);
  });

  it("extends a variant", () => {
    const r = run("extends: applied\nremove: selection", {
      applied: "extends: base\nremove: notice",
    });
    expect(r.errors).toEqual([]);
    expect(types(win(r))).toEqual(["row", "grid"]);
  });
});

describe("rows", () => {
  const rows = (r: { tree: SpecNode }) => {
    const grid = win(r).children.find((c) => c.type === "grid")!;
    return [grid.text, ...grid.body].filter(Boolean);
  };

  it("replaces a row by its key, keeping cells written as =", () => {
    const r = run("extends: base\nrows: boards\n  *[x] | 2c3c4c | = | Bet 75% | 0.04");
    expect(r.errors).toEqual([]);
    expect(rows(r)[1]).toBe("*[x] | 2c3c4c | Fresh | Bet 75% | 0.04");
  });

  it("keeps the cells a short row leaves out", () => {
    const r = run("extends: base\nrows: boards\n  [ ] | 2c3c4c");
    expect(rows(r)[1]).toBe("[ ] | 2c3c4c | Fresh | Bet 33% | 0.00");
  });

  it("removes a row and appends a new one", () => {
    const r = run("extends: base\nrows: boards\n  remove 5d6h9s\n  [x] | AcKcQc | Fresh | — | —");
    expect(r.errors).toEqual([]);
    expect(rows(r).map((row) => row.split(" | ")[1])).toEqual([
      "Board",
      "2c3c4c",
      "4h7h9h",
      "AcKcQc",
    ]);
  });

  const members = [
    "grid #members",
    "[ ] | Name | Email | Role | Status",
    "[ ] | Maja Berg | maja@example.com | Member | Invited",
  ].join("\n");

  it("lets rows fill a grid that has none yet", () => {
    const r = run("extends: base\nrows: empty\n  Name | Role\n  Anna | Admin", {
      base: "grid #empty",
    });
    expect(r.errors).toEqual([]);
    const grid = r.tree.children[0];
    expect([grid.text, ...grid.body].filter(Boolean)).toEqual(["Name | Role", "Anna | Admin"]);
  });

  it.each(["Maja Berg", "Anna Svensson"])("rejects an overwide row for %s", (key) => {
    const r = run(`extends: base\nrows: members\n  [ ] | ${key} | = | = | = | Active`, {
      base: members,
    });
    expect(r.errors).toEqual([
      {
        line: 3,
        message: `rows: "${key}" has 6 cells, but the grid "members" has 5 columns`,
      },
    ]);
    expect(r.tree.children[0]).toMatchObject({
      text: "[ ] | Name | Email | Role | Status",
      body: ["[ ] | Maja Berg | maja@example.com | Member | Invited"],
    });
  });

  it("rejects an overwide new row without keep-cell placeholders", () => {
    const r = run(
      "extends: base\nrows: members\n  [ ] | Anna Svensson | anna@example.com | Admin | Active | Extra",
      { base: members },
    );
    expect(r.errors).toEqual([
      {
        line: 3,
        message: 'rows: "Anna Svensson" has 6 cells, but the grid "members" has 5 columns',
      },
    ]);
    expect(r.tree.children[0]).toMatchObject({
      text: "[ ] | Name | Email | Role | Status",
      body: ["[ ] | Maja Berg | maja@example.com | Member | Invited"],
    });
  });

  it.each(["", "*", ">"])("accepts a full-width patch with mark %j", (mark) => {
    const r = run(`extends: base\nrows: members\n  ${mark}[ ] | Maja Berg | = | = | Active`, {
      base: members,
    });
    expect(r.errors).toEqual([]);
    expect(r.tree.children[0].body).toEqual([
      `${mark}[ ] | Maja Berg | maja@example.com | Member | Active`,
    ]);
  });

  it("accepts a shorter new row", () => {
    const r = run("extends: base\nrows: members\n  [ ] | Anna Svensson", { base: members });
    expect(r.errors).toEqual([]);
    expect(r.tree.children[0].body).toEqual([
      "[ ] | Maja Berg | maja@example.com | Member | Invited",
      "[ ] | Anna Svensson",
    ]);
  });

  it("checks comma-separated rows against their header width", () => {
    const base = members.replaceAll(" | ", ", ");
    const r = run(
      "extends: base\nrows: members\n  [ ], Maja Berg, =, =, =, Active\n  >[ ], Maja Berg, =, =, Active",
      { base },
    );
    expect(r.errors).toEqual([
      {
        line: 3,
        message: 'rows: "Maja Berg" has 6 cells, but the grid "members" has 5 columns',
      },
    ]);
    expect(r.tree.children[0].body).toEqual([">[ ], Maja Berg, maja@example.com, Member, Active"]);
  });

  it("lines up a patch that leaves out the checkbox cell", () => {
    const base =
      "grid #g\n[ ] | Name | Email | Role\n[ ] | Anna | a@x | Member\n[x] | Erik | e@x | Member";
    const without = run("extends: base\nrows: g\n  Anna | = | Admin", { base });
    const withBox = run("extends: base\nrows: g\n  [ ] | Anna | = | Admin", { base });
    expect(without.errors).toEqual([]);
    expect(without.tree).toEqual(withBox.tree);
    expect(without.tree.children[0].body).toEqual([
      "[ ] | Anna | a@x | Admin",
      "[x] | Erik | e@x | Member",
    ]);
  });

  it("lines up a new row that leaves out the checkbox cell", () => {
    const base = "grid #g\n[ ] | Name | Email\n[ ] | Anna | a@x";
    const r = run("extends: base\nrows: g\n  Cara | c@x\n  Dan | d@x | x", { base });
    expect(r.errors).toEqual([
      {
        line: 4,
        message: 'rows: "Dan" has 4 cells with its checkbox, but the grid "g" has 3 columns',
      },
    ]);
    expect(r.tree.children[0].body).toEqual(["[ ] | Anna | a@x", "[ ] | Cara | c@x"]);
    // without a checkbox column, a new row is added as written
    const plain = run("extends: base\nrows: g\n  Cara | c@x", { base: "grid #g\nName | Email" });
    expect(plain.tree.children[0].body).toEqual(["Cara | c@x"]);
  });

  it("keeps the empty first cell of a row it changes or adds", () => {
    const cells = (r: { tree: SpecNode }) => {
      const grid = r.tree.children[0];
      return gridRows([grid.text, ...grid.body]).map((row) => row.cells);
    };
    const patch = "extends: base\nrows: g\n  > | Ks | Bet 75%\n  | Qs | Check";
    const r = run(patch, {
      base: "grid #g\nNode | Card | Kept\nCheck › Turn › ?\n | Ks | Bet 50%",
    });
    expect(r.errors).toEqual([]);
    expect(r.tree.children[0].body).toEqual([
      "Check › Turn › ?",
      "> | Ks | Bet 75%",
      " | Qs | Check",
    ]);
    expect(cells(r).slice(2)).toEqual([
      ["", "Ks", "Bet 75%"],
      ["", "Qs", "Check"],
    ]);
    // in a markdown table the leading | is a border, and stays one
    const table = run("extends: base\nrows: g\n  > | | Ks | Bet 75% |\n  | | Qs | Check |", {
      base: "grid #g\n| Node | Card | Kept |\n|---|---|---|\n| Check | Turn | ? |\n| | Ks | Bet 50% |",
    });
    expect(table.errors).toEqual([]);
    expect(gridRows([table.tree.children[0].text, ...table.tree.children[0].body])).toMatchObject([
      { cells: ["Node", "Card", "Kept"] },
      { cells: ["Check", "Turn", "?"] },
      { hi: true, cells: ["", "Ks", "Bet 75%"] },
      { hi: false, cells: ["", "Qs", "Check"] },
    ]);
  });

  it("reads a header's literal * or > cell as the grid does", () => {
    const cells = (r: { tree: SpecNode }) => {
      const grid = r.tree.children[0];
      return gridRows([grid.text, ...grid.body]);
    };
    for (const mark of ["*", ">"]) {
      const r = run("extends: base\nrows: g\n  >Anna\n  Erik | Admin", {
        base: `grid #g\n${mark}|Role\nAnna | Member`,
      });
      expect(r.errors).toEqual([]);
      expect(cells(r)).toMatchObject([
        { hi: false, selected: false, cells: [mark, "Role"] },
        { hi: true, cells: ["Anna", "Member"] },
        { hi: false, cells: ["Erik", "Admin"] },
      ]);
    }
  });

  describe("a patched row reads as its patch line would in the grid", () => {
    const read = (lines: string[]) =>
      gridRows(lines).map(({ hi, selected, cells }) => ({ hi, selected, cells }));
    const styles: [string, string, string[]][] = [
      [
        "pipes",
        "Node | Card | Kept",
        [
          "Check | Ks | new",
          "| Ks | new",
          "> | Ks | new",
          "* | Ks | new",
          ">* | Ks | new",
          ">Check | Ks | new",
          "> * Check | Ks | new",
          "*|Ks|new",
          ">|Ks|new",
          ">*|Ks|new",
          "*>|Ks|new",
          ">>|Ks|new",
          "**|Ks|new",
          "| * | new",
          "[x] | Ks | new",
          ">[ ] | Ks | new",
        ],
      ],
      [
        "commas",
        "Node, Card, Kept",
        [
          "Check, Ks, new",
          ", Ks, new",
          "> , Ks, new",
          "* , Ks, new",
          ">* , Ks, new",
          "*Check, Ks, new",
          "*, Ks, new",
          ">, Ks, new",
          ">*, Ks, new",
          "*>, Ks, new",
        ],
      ],
      [
        "a markdown table",
        "| Node | Card | Kept |",
        [
          "| Check | Ks | new |",
          "| | Ks | new |",
          "> | | Ks | new |",
          "* | Check | Ks | new |",
          ">* | Check | Ks | new |",
          "| * | Ks | new |",
          "| > | Ks | new",
          "> | * | Ks | new",
          "Check | Ks | new",
        ],
      ],
    ];
    describe.each(styles)("with %s", (_, header, patches) => {
      it.each(patches)("%s", (patch) => {
        const [, want] = read([header, patch]);
        expect(want.cells).toHaveLength(3);
        const patched = (row: string[]) => {
          const base = ["grid #g", header, ...row].join("\n");
          const r = run(`extends: base\nrows: g\n  ${patch}`, { base });
          expect(r.errors).toEqual([]);
          const grid = r.tree.children[0];
          return read([grid.text, ...grid.body]);
        };
        // added to a grid without the row, then changing the row it names
        expect(patched([])).toEqual([read([header])[0], want]);
        expect(patched([patch.replace("new", "old")])).toEqual([read([header])[0], want]);
      });
    });
  });

  it("takes an empty first cell as written, not as a checkbox left out", () => {
    const base = "grid #g\n[ ] | Name | Role\n[ ] | Anna | Member";
    const r = run("extends: base\nrows: g\n  | Anna | Admin\n  | Erik | Admin", { base });
    expect(r.errors).toEqual([]);
    expect(r.tree.children[0].body).toEqual([" | Anna | Admin", " | Erik | Admin"]);
  });

  describe("a patch that leaves out the checkbox starts at the next column", () => {
    const styles: [string, string[], [string, string[][]][]][] = [
      [
        "commas",
        ["[ ], Country, Name, Role", "[x], , Anna, Member"],
        [
          [", Anna, Admin", [["[x]", "", "Anna", "Admin"]]],
          ["> , Anna, Admin", [[">", "[x]", "", "Anna", "Admin"]]],
          ["=, , Anna, Admin", [["[x]", "", "Anna", "Admin"]]],
          ["[ ], , Anna, Admin", [["[ ]", "", "Anna", "Admin"]]],
          [
            ", Erik, Admin",
            [
              ["[x]", "", "Anna", "Member"],
              ["[ ]", "", "Erik", "Admin"],
            ],
          ],
          // a row as wide as the grid leaves nothing out: its first cell is empty
          [", , Anna, Admin", [["", "", "Anna", "Admin"]]],
        ],
      ],
      [
        "a markdown table",
        ["| [ ] | Country | Name | Role |", "|---|---|---|---|", "| [x] | | Anna | Member |"],
        [
          ["| | Anna | Admin |", [["[x]", "", "Anna", "Admin"]]],
          ["> | | Anna | Admin |", [[">", "[x]", "", "Anna", "Admin"]]],
          ["| = | | Anna | Admin |", [["[x]", "", "Anna", "Admin"]]],
          ["| [ ] | | Anna | Admin |", [["[ ]", "", "Anna", "Admin"]]],
          [
            "| | Erik | Admin |",
            [
              ["[x]", "", "Anna", "Member"],
              ["[ ]", "", "Erik", "Admin"],
            ],
          ],
          ["| | | Anna | Admin |", [["", "", "Anna", "Admin"]]],
        ],
      ],
      [
        "pipes",
        ["[ ] | Country | Name | Role", "[x] | | Anna | Member"],
        [
          ["| Anna | Admin", [["[x]", "", "Anna", "Admin"]]],
          ["> | Anna | Admin", [[">", "[x]", "", "Anna", "Admin"]]],
          ["= | | Anna | Admin", [["[x]", "", "Anna", "Admin"]]],
          ["[ ] | | Anna | Admin", [["[ ]", "", "Anna", "Admin"]]],
          [
            "| Erik | Admin",
            [
              ["[x]", "", "Anna", "Member"],
              ["[ ]", "", "Erik", "Admin"],
            ],
          ],
          ["| | Anna | Admin", [["", "", "Anna", "Admin"]]],
        ],
      ],
    ];
    describe.each(styles)("with %s", (_, base, patches) => {
      it.each(patches)("%s", (patch, want) => {
        const r = run(`extends: base\nrows: g\n  ${patch}`, {
          base: ["grid #g", ...base].join("\n"),
        });
        expect(r.errors).toEqual([]);
        const grid = r.tree.children[0];
        const rows = gridRows([grid.text, ...grid.body]).slice(1);
        expect(rows.map((row) => [...(row.hi ? [">"] : []), ...row.cells])).toEqual(want);
      });
    });
  });

  it("skips a markdown |---| line when it looks for the header and the rows", () => {
    const base = "grid #g\n---\nNode | Card | Kept\nCheck | Ks | old";
    const r = run("extends: base\nrows: g\n  Check | Ks | new\n  | Qs | new", { base });
    expect(r.errors).toEqual([]);
    const grid = r.tree.children[0];
    expect([grid.text, ...grid.body]).toEqual([
      "---",
      "Node | Card | Kept",
      "Check | Ks | new",
      " | Qs | new",
    ]);
    // the header is not a row to change, and a |---| line is not a row at all
    const table = "grid #g\n| Name | Role |\n|---|---|\n| Anna | Member |";
    expect(run("extends: base\nrows: g\n  remove Zed", { base: table }).errors).toEqual([
      { line: 3, message: 'no row "Zed" in the grid "g"; its rows are: Anna' },
    ]);
    expect(run("extends: base\nrows: g\n  remove Node", { base }).errors).toEqual([
      { line: 3, message: 'no row "Node" in the grid "g"; its rows are: Check' },
    ]);
  });

  it("reads a mark before a markdown table's border, with or without a space", () => {
    const base = "grid #g\n| Name | Role |\n|---|---|\n| Anna | Member |\n| Erik | Member |";
    const r = run("extends: base\nrows: g\n  >|Anna|Admin|\n  *|Erik|Admin|\n  >*|Maja|Owner|", {
      base,
    });
    expect(r.errors).toEqual([]);
    const grid = r.tree.children[0];
    expect(gridRows([grid.text, ...grid.body]).slice(1)).toMatchObject([
      { hi: true, selected: false, cells: ["Anna", "Admin"] },
      { hi: false, selected: true, cells: ["Erik", "Admin"] },
      { hi: true, selected: true, cells: ["Maja", "Owner"] },
    ]);
  });

  it("rejects a row changed twice in one patch", () => {
    const base = "grid #g\n[ ] | Name | Role\n[ ] | Anna | Member\n[ ] | Erik | Member";
    const r = run(
      "extends: base\nrows: g\n  Anna | Admin\n  Anna | Owner\n  remove Erik\n  remove Erik",
      { base },
    );
    expect(r.errors).toEqual([
      { line: 4, message: 'rows: "Anna" is changed twice; first on line 3' },
      { line: 6, message: 'rows: "Erik" is changed twice; first on line 5' },
    ]);
    expect(r.tree.children[0].body).toEqual(["[ ] | Anna | Admin"]);
  });

  it("names the source lines of patch rows with comments between them", () => {
    const base = "grid #g\nName | Role\nAnna | User";
    const r = run(
      "extends: base\nrows: g\n  // note\n  Anna | Admin\n  // note\n  Anna | Owner\n  remove Erik",
      { base },
    );
    expect(r.errors).toEqual([
      { line: 6, message: 'rows: "Anna" is changed twice; first on line 4' },
      { line: 7, message: 'no row "Erik" in the grid "g"; its rows are: Anna' },
    ]);
    // a blank line ends the patch, so a row after it is not understood
    const blank = run("extends: base\nrows: g\n  Anna | Admin\n\n  Anna | Owner", { base });
    expect(blank.errors).toEqual([{ line: 5, message: 'don\'t understand "Anna | Owner"' }]);
  });

  it("counts a patch's width after lining it up", () => {
    // "Anna" in the checkbox column was the old reading of this patch
    const base = "grid #g\n[ ] | Name | Role\n[ ] | Anna | Member";
    expect(run("extends: base\nrows: g\n  Anna | = | Admin", { base }).errors).toEqual([
      {
        line: 3,
        message: 'rows: "Anna" has 4 cells with its checkbox, but the grid "g" has 3 columns',
      },
    ]);
  });

  it("rejects a patch or removal whose key matches several rows", () => {
    const base = "grid #members\n[ ] | Name | Role\n[ ] | Anna | Member\n[ ] | Anna | Admin";
    const r = run("extends: base\nrows: members\n  Anna | = | Owner\n  remove Anna", { base });
    expect(r.errors).toEqual([
      { line: 3, message: 'rows: "Anna" matches 2 rows in the grid "members"' },
      { line: 4, message: 'rows: "Anna" matches 2 rows in the grid "members"' },
    ]);
    expect(r.tree.children[0].body).toEqual(["[ ] | Anna | Member", "[ ] | Anna | Admin"]);
    // a grid no variant patches may repeat a key
    expect(run("extends: base", { base }).errors).toEqual([]);
  });

  it("never treats the header as a row to change", () => {
    const r = run("extends: base\nrows: boards\n  remove Board");
    expect(r.errors[0].message).toContain('no row "Board"');
  });
});

describe("variant errors", () => {
  it("names the ids there are when one is wrong", () => {
    const r = run("extends: base\nremove: notise");
    expect(r.errors).toEqual([
      {
        line: 2,
        message: 'remove: "base" has no component #notise; did you mean "notice"?',
      },
    ]);
  });

  it("says a verb takes the bare id when it is written with #", () => {
    const bare = (verb: string, id: string) => ({
      line: 2,
      message: `${verb}: takes the bare id; write "${id}"`,
    });
    for (const verb of ["replace", "after", "before"]) {
      const r = run(`extends: base\n${verb}: #notice\n  text: New`);
      expect(r.errors).toEqual([bare(verb, "notice")]);
      expect(r.tree).toEqual(run("extends: base").tree);
    }
    const rows = run("extends: base\nrows: #boards\n  remove 2c3c4c");
    expect(rows.errors).toEqual([bare("rows", "boards")]);
    expect(rows.tree).toEqual(run("extends: base").tree);
    // "\#" keeps the # as text, and it is still not part of the id
    expect(run("extends: base\nreplace: \\#notice\n  text: New").errors).toEqual([
      bare("replace", "notice"),
    ]);
    // (id=...) is the line's own id as well
    expect(run("extends: base\nreplace: (id=notice)\n  text: New").errors).toEqual([
      bare("replace", "notice"),
    ]);
  });

  it("removes nothing when one of the ids is written with #", () => {
    const unchanged = run("extends: base").tree;
    const bare = (id: string) => ({
      line: 2,
      message: `remove: takes the bare id; write "${id}"`,
    });
    const cases: [string, string[]][] = [
      ["remove: #notice", ["notice"]],
      ["remove: selection, #notice", ["notice"]],
      ["remove: #notice, selection", ["notice"]],
      ["remove: #selection, #notice", ["selection", "notice"]],
    ];
    for (const [line, ids] of cases) {
      const r = run(`extends: base\n${line}`);
      expect(r.errors).toEqual(ids.map(bare));
      expect(r.tree).toEqual(unchanged);
    }
  });

  it("asks for an id when a verb has none", () => {
    const verbs = ["replace", "remove", "after", "before", "rows"];
    // a lone # names nothing either
    const lines = [...verbs.map((verb) => `${verb}:`), "replace: #", "replace: \\#"];
    for (const line of lines) {
      const verb = line.split(":")[0];
      const r = run(`extends: base\n${line}`);
      expect(r.errors).toEqual([
        {
          line: 2,
          message: `${verb}: needs the id of a component in "base"; its ids are: win, selection, apply-row, notice, boards`,
        },
      ]);
      expect(r.tree).toEqual(run("extends: base").tree);
    }
  });

  it("names the screens there are when the base is wrong", () => {
    const r = run("extends: bass");
    expect(r.errors).toEqual([
      { line: 1, message: 'extends: no screen with the id "bass"; did you mean "base"?' },
    ]);
    expect(r.tree.children).toEqual([]);
  });

  it("asks what a component line without a verb does", () => {
    const r = run("extends: base\nbutton: Stray");
    expect(r.errors).toEqual([
      {
        line: 2,
        message:
          '"button:" in a variant needs a command: "replace: <id>", "after: <id>" or "before: <id>"',
      },
    ]);
  });

  it("reports a row that isn't there, with the rows that are", () => {
    const r = run("extends: base\nrows: boards\n  remove 9s9h9d");
    expect(r.errors).toEqual([
      {
        line: 3,
        message: 'no row "9s9h9d" in the grid "boards"; its rows are: 2c3c4c, 4h7h9h, 5d6h9s',
      },
    ]);
  });

  it("reports errors in the base against the extends line", () => {
    const r = run("extends: broken", { broken: "window: A\n  buton: B" });
    expect(r.errors[0]).toMatchObject({ line: 1 });
    expect(r.errors[0].message).toContain('in "broken", line 2');
  });

  it("stops a screen that extends itself", () => {
    const r = run("extends: a", { a: "extends: b", b: "extends: a" });
    expect(r.errors[r.errors.length - 1].message).toContain("extends itself");
  });

  it("rejects a directive outside a variant", () => {
    const r = resolve("window: A\nremove: x");
    expect(r.errors[0].message).toContain("only works in a block whose first line is");
  });

  it("names a malformed screen id in extends:", () => {
    expect(resolve("extends: a_b\nremove: x").errors).toEqual([
      { line: 1, message: 'extends: invalid screen id "a_b"; use letters, digits and hyphens' },
    ]);
  });
});
