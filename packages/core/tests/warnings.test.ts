import { describe, expect, it } from "vitest";
import { ICON_NAMES } from "../src/icons";
import { parse } from "../src/parse";
import { resolve } from "../src/variants";

// the running example of the syntax proposal
const TEAM_MEMBERS = `window: Team settings
  row:
    h2: Members
    text: 3 of 5 seats used #seats
    button: *Invite member #invite
  alert: {info} Invitations expire after 7 days. #notice
  grid #members
  [ ] | Name | Email | Role | Status
  [ ] | Anna Svensson | anna@example.com | Admin | Active
  [ ] | Erik Lund | erik@example.com | Member | Active
  [ ] | Maja Berg | maja@example.com | Member | Invited`;

describe("warnings", () => {
  it("has no errors or warnings for the proposal's running example", () => {
    const r = resolve(TEAM_MEMBERS);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("keeps a variant's own warnings and drops those of the screen it extends", () => {
    const lookup = () => "button: Old (hi) #old\ntext: {chek} #note";
    expect(resolve("button: Old (hi) #old").warnings).toHaveLength(1);
    expect(resolve("extends: base\nremove: old", { lookup }).warnings).toEqual([]);
    expect(resolve("extends: base\nafter: old\n  text: More ⋯", { lookup }).warnings).toEqual([
      expect.objectContaining({ line: 3 }),
    ]);
    // a variant that can't be resolved still has its own
    expect(resolve("extends: nowhere\nafter: old\n  text: More ⋯").warnings).toEqual([
      expect.objectContaining({ line: 3 }),
    ]);
  });

  it("lists each option a field's component takes once", () => {
    expect(resolve("field: Name | input: Anna (bogus=1) #name").warnings).toEqual([
      {
        line: 1,
        message:
          '"(bogus=1)" is drawn as text, and input doesn\'t take "bogus=1" (it takes: w, h, fill, empty, disabled, invalid, focus, floating, required)',
      },
    ]);
  });

  it("parse returns the warnings, but leaves an empty block to resolve", () => {
    expect(parse("button: Old (hi)").warnings).toEqual(resolve("button: Old (hi)").warnings);
    expect(parse("").errors).toEqual([]);
  });

  it("warns about a {name} near an icon, naming the icon", () => {
    expect(resolve("alert: {warnin} Disk almost full\nbutton: {Serch}").warnings).toEqual([
      {
        line: 1,
        message: "{warnin} is not an icon, so it is drawn as text; did you mean {warning}?",
      },
      {
        line: 2,
        message: "{Serch} is not an icon, so it is drawn as text; did you mean {search}?",
      },
    ]);
  });

  it("warns about a {name} that is no icon and near none, listing the icons", () => {
    const known = `known icons: ${ICON_NAMES.join(", ")}`;
    expect(resolve("alert: {success} x\ntext: Hello {name}, [Undo]").warnings).toEqual([
      { line: 1, message: `{success} is not an icon, so it is drawn as text; ${known}` },
      { line: 2, message: `{name} is not an icon, so it is drawn as text; ${known}` },
    ]);
  });

  it("stays silent about an icon in any case and braces that hold no name", () => {
    expect(resolve("text: {Info} and {SEARCH}").warnings).toEqual([]);
    expect(resolve("text: {0} of {a.b} and {}").warnings).toEqual([]);
  });

  it("warns about characters Excalifont has no width for, per line", () => {
    const r = resolve("text: More ⋯\ntext: fine\ntext: ⋯ and ☃ ⋯");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([
      {
        line: 1,
        message: '"⋯" is not in Excalifont, so a fallback font draws it at an estimated width',
      },
      {
        line: 3,
        message:
          '"⋯", "☃" are not in Excalifont, so a fallback font draws them at an estimated width',
      },
    ]);
  });

  it("warns about brackets drawn as text that hold an option", () => {
    expect(
      resolve("button: Save (striped, primry)\nfield: Name | input: x (fill, a, b)").warnings,
    ).toEqual([
      {
        line: 1,
        message:
          '"(striped, primry)" is drawn as text because "primry" is not an option; write \\( to keep the brackets as text',
      },
      {
        line: 2,
        message:
          '"(fill, a, b)" is drawn as text because "a", "b" are not options; write \\( to keep the brackets as text',
      },
    ]);
  });

  it("stays silent about brackets of prose, escaped brackets and continuation lines", () => {
    for (const source of [
      "button: Save (draft)",
      "text: Due date (optional)",
      "text: 3 item(s) selected",
      "button: Save \\(striped, primry)",
      "text: a\n  b (striped, primry)",
    ]) {
      expect(resolve(source).warnings).toEqual([]);
    }
  });

  it("warns about options written before the id", () => {
    const r = resolve(
      "button: *Reserve (fill) #reserve\nfield: Name | input: x (w=200, required) #name",
    );
    expect(r.errors).toEqual([]);
    const fixed = [
      "button: *Reserve #reserve (fill)",
      "field: Name | input: x #name (w=200, required)",
    ];
    expect(r.warnings).toEqual([
      {
        line: 1,
        message: `"(fill)" is drawn as text; write the id before the options: "${fixed[0]}"`,
      },
      {
        line: 2,
        message: `"(w=200, required)" is drawn as text; write the id before the options: "${fixed[1]}"`,
      },
    ]);
    // the suggested lines are clean
    for (const line of fixed) expect(resolve(line)).toMatchObject({ errors: [], warnings: [] });
    expect(resolve("text: Tag (draft) #urgent\ntext: Tag \\(fill) #urgent").warnings).toEqual([]);
  });

  it("suggests no order for options before the id that the component doesn't take", () => {
    const takes = "\\(it takes: [a-z, ]+\\)$";
    expect(resolve("button: x (striped) #a\nbutton: y (fit, fill) #b").warnings).toEqual([
      {
        line: 1,
        message: expect.stringMatching(
          new RegExp(
            `^"\\(striped\\)" is drawn as text, and button doesn't take "striped" ${takes}`,
          ),
        ),
      },
      {
        line: 2,
        message: expect.stringMatching(
          new RegExp(`^"\\(fit, fill\\)" is drawn as text, and button doesn't take "fit" ${takes}`),
        ),
      },
    ]);
  });

  it("gives brackets before an id the warnings they get without it", () => {
    for (const text of ["button: x (hi)", "button: x (striped, primry)"]) {
      const without = resolve(text).warnings;
      expect(without).toHaveLength(1);
      expect(resolve(`${text} #a`).warnings).toEqual(without);
    }
    expect(resolve("button: x \\(hi) #a").warnings).toEqual([]);
  });

  it("reports a block with no components", () => {
    for (const source of ["", "  \n", "// just a comment"]) {
      expect(resolve(source).errors).toEqual([
        { line: 1, message: "the block is empty; write at least one component" },
      ]);
    }
  });

  it("reports a variant that removes every component", () => {
    const r = resolve("extends: base\nremove: win", { lookup: () => "window: T #win\n  text: x" });
    expect(r.errors).toEqual([
      { line: 1, message: "the screen is empty after its changes; keep at least one component" },
    ]);
  });

  it("warns about a retired option drawn as text", () => {
    expect(resolve("button: Old (hi)").warnings).toEqual([
      { line: 1, message: '"(hi)" is drawn as text; the highlight option is now (focus)' },
    ]);
  });

  it("warns about a grid row longer than its header", () => {
    const source = [
      "grid: [ ] | Name | Role",
      "  |---|---|---|",
      "  // a comment",
      "  [ ] | Anna | Admin |",
      "  *[x] | Erik | Member | x",
      "  > [ ] | Maja",
      "text: done",
      "grid",
      "  A, B",
      "  1, 2, 3",
    ].join("\n");
    expect(resolve(source).warnings).toEqual([
      { line: 5, message: "row has 4 cells but the header has 3" },
      { line: 10, message: "row has 3 cells but the header has 2" },
    ]);
  });

  it("warns about a row that starts with | when the header does not", () => {
    const message =
      'a "|" at the start of a row is a table border, so the row starts in the first column; write "_" for an empty first cell';
    expect(resolve("grid\n  Node | Card\n  | Ks\n  >* | Qd\n  _ | Jc").warnings).toEqual([
      { line: 3, message },
      { line: 4, message },
    ]);
    expect(resolve("grid\n  | Node | Card |\n  |---|---|\n  | Ks | x |").warnings).toEqual([]);
  });

  it("skips comment lines", () => {
    expect(resolve("// {warnin} ⋯\ntext: x").warnings).toEqual([]);
  });

  it("warns on the lines of a variant", () => {
    const r = resolve("extends: base\nreplace: x\n  text: {chek} done", {
      lookup: () => "text: x #x",
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([
      { line: 3, message: "{chek} is not an icon, so it is drawn as text; did you mean {check}?" },
    ]);
  });

  it("treats a word such as constructor as ordinary text, not a retired option", () => {
    expect(resolve("text: Save (constructor)").warnings).toEqual([]);
    expect(resolve("button: X (constructor=2)").errors).toEqual([
      { line: 1, message: 'unknown option "constructor"' },
    ]);
  });
});
