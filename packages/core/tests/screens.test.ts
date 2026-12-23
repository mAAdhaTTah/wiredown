import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { layoutScreen } from "../src/screen";
import { checkScreens, parseScreens } from "../src/screens";

const block = (source: string, id = "base") => `\`\`\`wiredown\n${source}\n\`\`\`\n^${id}`;

describe("screens documents", () => {
  it("resolves the syntax proposal's running example across blocks", () => {
    const md = readFileSync(new URL("./fixtures/screens.md", import.meta.url), "utf8");
    const result = checkScreens(md);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.screens.map((s) => s.id)).toEqual(["team-members", "team-members-after-remove"]);
    expect(JSON.stringify(result.screens[1].tree)).toContain("2 of 5 seats used");
    expect(layoutScreen(result.screens[1].tree).boxes.notice).toBeDefined();
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it("maps errors and warnings to file content lines without trimming blanks", () => {
    const result = checkScreens(
      `# Heading\n\n${block("\nbutton: Save\nbuton: Bad\ntext: {warnin}")}`,
    );
    expect(result.screens[0].line).toBe(4);
    expect(result.errors[0].line).toBe(6);
    expect(result.warnings[0].line).toBe(7);
    expect(result.errors[0].screen).toBe("base");
  });

  it("skips frontmatter and other languages, supports longer and tilde fences and CRLF", () => {
    const md = [
      "---",
      "# hidden",
      "```wiredown",
      "---",
      "# Team #",
      "```js",
      "## hidden",
      "````wiredown",
      "```",
      "````wiredown",
      "button: Save",
      "```",
      "````",
      "",
      "^save",
      "Other",
      "---",
      "~~~wiredown",
      "text: Hello",
      "~~~",
      "^hello",
    ].join("\r\n");
    const screens = parseScreens(md);
    expect(screens).toEqual([
      { heading: "Team", source: "button: Save\n```", line: 11, id: "save" },
      { heading: "Other", source: "text: Hello", line: 19, id: "hello" },
    ]);
  });

  it("warns for missing ids and only allows one blank before an id", () => {
    const md = block("button: Save").replace("\n^base", "\n\n\n^base");
    expect(parseScreens(md)[0].id).toBeUndefined();
    expect(checkScreens(md).warnings[0].message).toContain("can't be embedded");
  });

  it("reports duplicate and invalid ids at their file lines", () => {
    const result = checkScreens(
      [block("text: First"), block("text: Second"), block("text: Bad", "bad_id")].join("\n"),
    );
    expect(result.errors).toEqual([
      { line: 8, message: 'duplicate block id "base"; first used on line 4', screen: "base" },
      { line: 12, message: 'invalid block id "bad_id"', screen: "bad_id" },
    ]);
  });

  it("rejects unclosed fences while check retains completed screens", () => {
    const md = block("text: Hello") + "\n```wiredown\ntext: Unclosed";
    expect(() => parseScreens(md)).toThrow("line 5: unclosed code fence");
    expect(checkScreens(md).errors).toEqual([{ line: 5, message: "unclosed code fence" }]);
    expect(checkScreens(md).screens).toHaveLength(1);
  });

  it("keeps the base error wording in a variant, with the base's file line", () => {
    const result = checkScreens(block("buton: Bad") + "\n" + block("extends: base", "variant"));
    expect(
      result.errors.some((e) => e.screen === "variant" && e.message.includes('in "base", line 2')),
    ).toBe(true);
  });

  it("names only file lines for an error in a base of a base", () => {
    const md = [
      block("text: a\nbuton: Bad", "c"),
      block("extends: c", "b"),
      block("extends: b", "a"),
    ].join("\n\n");
    expect(checkScreens(md).errors.filter((e) => e.screen === "a")).toEqual([
      {
        line: 13,
        message:
          'in "b", line 8: in "c", line 3: unknown component "buton"; did you mean "button"?',
        screen: "a",
      },
    ]);
  });

  it("names the file line of a row's first change, past comment lines", () => {
    const md = [
      "# Heading",
      "",
      block("grid #g\nName | Role\nMaja | Owner"),
      "",
      block(
        "extends: base\nrows: g\n  Maja | Admin\n  // a comment\n  Maja | Member\n  remove Maja",
        "wide",
      ),
    ].join("\n");
    expect(checkScreens(md).errors).toEqual([
      { line: 15, message: 'rows: "Maja" is changed twice; first on line 13', screen: "wide" },
      { line: 16, message: 'rows: "Maja" is changed twice; first on line 13', screen: "wide" },
    ]);
  });

  it("names the file line of an id's first use", () => {
    const md = `# Heading\n\n${block("box #same\n  button: Invite #same")}`;
    expect(checkScreens(md).errors).toEqual([
      { line: 5, message: 'the id "same" is used twice; first used on line 4', screen: "base" },
    ]);
  });

  it("names only file lines for these errors in a base, and in a base of a base", () => {
    const md = [
      block("box #same\n  button: Invite #same\ngrid #g\nName | Role\nMaja | Owner", "c"),
      block("extends: c\nrows: g\n  Maja | Admin\n  Maja | Member", "b"),
      block("extends: b", "a"),
    ].join("\n\n");
    const errors = checkScreens(md).errors;
    const twice = 'in "c", line 3: the id "same" is used twice; first used on line 2';
    const rows = 'rows: "Maja" is changed twice; first on line 13';
    expect(errors.filter((e) => e.screen === "b")).toEqual([
      { line: 11, message: twice, screen: "b" },
      { line: 14, message: rows, screen: "b" },
    ]);
    expect(errors.filter((e) => e.screen === "a")).toEqual([
      { line: 19, message: `in "b", line 11: ${twice}`, screen: "a" },
      { line: 19, message: `in "b", line 14: ${rows}`, screen: "a" },
    ]);
  });

  it("keeps the lines in a message within their block for a host that reports block lines", () => {
    const md = [
      block("box #same\n  button: Invite #same\ngrid #g\nName | Role\nMaja | Owner", "c"),
      block("extends: c\nrows: g\n  Maja | Admin\n  Maja | Member", "b"),
    ].join("\n\n");
    expect(checkScreens(md, { blockLines: true }).errors.filter((e) => e.screen === "b")).toEqual([
      {
        line: 11,
        message: 'in "c", line 2: the id "same" is used twice; first used on line 1',
        screen: "b",
      },
      { line: 14, message: 'rows: "Maja" is changed twice; first on line 3', screen: "b" },
    ]);
  });

  it("resolves a variant of a block id that starts with a digit", () => {
    const md =
      block("text: Code #code\ntext: Kept", "2fa") +
      "\n" +
      block("extends: ^2fa\nremove: code", "v");
    const result = checkScreens(md);
    expect(result.errors).toEqual([]);
    expect(result.screens[1].tree.children.map((c) => c.text)).toEqual(["Kept"]);
  });

  it("reads a file that opens with a rule, not frontmatter", () => {
    const screens = parseScreens("---\n# A\n```wiredown\ntext: a\n```\n^a");
    expect(screens).toEqual([{ id: "a", heading: "A", source: "text: a", line: 4 }]);
  });

  it("resolves a variant whose base comes later in the file", () => {
    const file =
      "```wiredown\nextends: b\nremove: x\n```\n^a\n\n```wiredown\ntext: t #x\ntext: u\n```\n^b";
    expect(checkScreens(file).errors).toEqual([]);
  });
});
