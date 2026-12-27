import { readFileSync } from "node:fs";
import { EXCALIFONT, EXCALIFONT_FAMILY, fontMeasurer, layoutScreen, parse } from "@wiredown/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SCREEN_INSET } from "../src/flow-edit";
import { FLOW_MARGIN } from "../src/flow-render";
import { addScreen, newFlow, screenElements } from "../src/index";
import { BACKGROUND, renderFlowSvg, renderScreenSvg, svgToPng } from "../src/node";
import { splitMissingGlyphs } from "../src/split-text";
import { decodePng } from "./png";

const proposal = readFileSync(
  new URL("../../../docs/prds/initial-implementation/syntax-proposal.md", import.meta.url),
  "utf8",
);
const tree = parse(proposal.split("```wiredown\n")[1].split("\n```")[0]).tree;
const screen = screenElements(layoutScreen(tree));
const svgOf = async (options?: Parameters<typeof renderScreenSvg>[1]) =>
  (await renderScreenSvg(tree, options)).svg;
let svg: string;
let opaque: Awaited<ReturnType<typeof svgToPng>>;

beforeAll(async () => {
  svg = await svgOf();
  opaque = await svgToPng(svg, { scale: 2, background: BACKGROUND.light });
}, 30000);

describe("svgToPng", { timeout: 30000 }, () => {
  it("writes a PNG at the SVG size times the scale, the same bytes every time", async () => {
    const png = Buffer.from(opaque.png);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.toString("latin1", 12, 16)).toBe("IHDR");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
      screen.width * 2,
      screen.height * 2,
    ]);
    expect([opaque.width, opaque.height]).toEqual([screen.width * 2, screen.height * 2]);
    const again = await svgToPng(svg, { scale: 2, background: BACKGROUND.light });
    expect(Buffer.from(again.png).equals(png)).toBe(true);
    const small = await svgToPng(svg);
    expect([small.width, small.height]).toEqual([screen.width, screen.height]);
    await expect(svgToPng(svg, { scale: 0 })).rejects.toThrow(RangeError);
  });

  it("is transparent unless given a background", async () => {
    expect(decodePng(opaque.png).pixel(0, 0)).toEqual([255, 255, 255, 255]);
    const clear = await svgToPng(svg, { scale: 2 });
    expect(decodePng(clear.png).pixel(0, 0)[3]).toBe(0);
    const dark = await svgToPng(await svgOf({ theme: "dark" }), {
      background: BACKGROUND.dark,
    });
    expect(decodePng(dark.png).pixel(0, 0)).toEqual([0x12, 0x12, 0x12, 255]);
  });

  // resvg ignores @font-face, so the font must reach it another way. Without
  // it, text falls back to a system font (or draws nothing) and the pixels are
  // exactly those of the same SVG exported without its font.
  it("draws text in the Excalifont the SVG embeds", async () => {
    const fallback = await svgToPng(await svgOf({ fonts: false }), {
      scale: 2,
      background: BACKGROUND.light,
    });
    expect(Buffer.from(fallback.png).equals(Buffer.from(opaque.png))).toBe(false);
  });

  // A flow's screens are SVG images; a pixel-exact match with the screen
  // rendered alone shows they are placed, sized and drawn with their font.
  it("draws a flow's screen images like the screens themselves", async () => {
    const flow = newFlow();
    addScreen(flow, { screenId: "s", title: "s", path: "screens", size: screen });
    flow.elements = flow.elements.filter((e) => e.type === "image");
    const rendered = await renderFlowSvg(flow, () => screen.elements);
    const whole = decodePng(
      (await svgToPng(rendered.svg, { background: "#fff", inline: rendered.inline })).png,
    );
    const alone = decodePng((await svgToPng(svg, { background: "#fff" })).png);
    // Nested rendering rounds a few edge pixels by one step.
    let worst = 0;
    for (let y = 0; y < alone.height; y++)
      for (let x = 0; x < alone.width; x++) {
        const [a, b] = [
          whole.pixel(x + SCREEN_INSET.x + FLOW_MARGIN, y + SCREEN_INSET.y + FLOW_MARGIN),
          alone.pixel(x, y),
        ];
        for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(a[c] - b[c]));
      }
    expect(worst).toBeLessThanOrEqual(2);
    // Inlined, a screen's links would be followed: it must have none.
    const [image] = rendered.inline;
    const inner = Buffer.from(image.split(",")[1], "base64").toString("utf8");
    expect(inner).not.toMatch(/<image/i);
    expect(inner.match(/href\s*=\s*["'](?!#)/gi)).toBeNull();
  });
});

// resvg draws a whole text element in a system font when one character is
// missing from Excalifont, so svgToPng splits such an element into runs. What
// the missing character looks like depends on the machine and is not tested:
// only the columns clear of it are compared, with spaces to keep it clear.
describe("text with a character Excalifont lacks", { timeout: 30000 }, () => {
  const SIZE = 20;
  const WIDTH = 400;
  const widthOf = (text: string) =>
    fontMeasurer(EXCALIFONT).measure(text, { fontSize: SIZE, fontFamily: EXCALIFONT_FAMILY }).w;
  const textElement = (content: string, anchor: string, x: number, family = "Excalifont, ") =>
    `<g transform="translate(0 4)"><text x="${x}" y="24" font-family="${family}Xiaolai, sans-serif, Segoe UI Emoji" font-size="${SIZE}px" fill="#1e1e1e" text-anchor="${anchor}" style="white-space: pre;" direction="ltr" dominant-baseline="alphabetic">${content}</text></g>`;
  const draw = async (content: string, anchor: string, x: number) =>
    decodePng(
      (
        await svgToPng(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} 40" width="${WIDTH}" height="40">` +
            `${/<defs>[\s\S]*<\/defs>/.exec(svg)![0]}${textElement(content, anchor, x)}</svg>`,
          { background: "#fff" },
        )
      ).png,
    );
  type Image = ReturnType<typeof decodePng>;
  /** The columns from `from` up to `to` that hold ink. */
  const inked = (image: Image, from = 0, to = image.width) => {
    const columns: number[] = [];
    for (let x = from; x < to; x++)
      for (let y = 0; y < image.height; y++)
        if (image.pixel(x, y)[0] < 128) {
          columns.push(x);
          break;
        }
    return columns;
  };
  /** How many bytes differ between two images in the columns from `from` up to `to`. */
  const differing = (a: Image, b: Image, from: number, to: number) => {
    let count = 0;
    for (let y = 0; y < Math.min(a.height, b.height); y++)
      for (let x = from; x < to; x++)
        for (let c = 0; c < 4; c++) if (a.pixel(x, y)[c] !== b.pixel(x, y)[c]) count++;
    return count;
  };

  const BEFORE = "Save & ";
  const MISSING = "\u2713";
  const AFTER = "done";
  const TEXT = `${BEFORE}${MISSING}   ${AFTER}`;
  const escaped = (text: string) => text.replace("&", "&amp;");
  const total = widthOf(TEXT);

  it.each([
    ["start", 40, 40],
    ["middle", 200, 200 - total / 2],
    ["end", 360, 360 - total],
  ])(
    "draws the rest of a %s-anchored text in Excalifont, where it was laid out",
    async (anchor, x, start) => {
      const whole = await draw(escaped(TEXT), anchor, x);
      // Up to the missing character: the text before it, drawn alone.
      const before = await draw(escaped(BEFORE.trimEnd()), "start", start);
      const beforeEnd = Math.ceil(start + widthOf(BEFORE.trimEnd()));
      expect(inked(before).length).toBeGreaterThan(20);
      expect(differing(whole, before, 0, beforeEnd)).toBe(0);
      // Past it: the text after it, drawn alone at its laid-out place.
      const afterStart = start + total - widthOf(AFTER);
      const after = await draw(AFTER, "start", afterStart);
      expect(inked(after).length).toBeGreaterThan(20);
      expect(differing(whole, after, Math.floor(afterStart), WIDTH)).toBe(0);
      // So the drawing is no wider than the layout.
      const ink = inked(whole);
      expect(ink[0]).toBeGreaterThanOrEqual(Math.floor(start) - 1);
      expect(ink.at(-1)).toBeLessThanOrEqual(Math.ceil(start + total) + 1);
    },
  );

  it("splits text inside a flow's screen images", async () => {
    const shot = async (text: string) => {
      const drawn = screenElements(layoutScreen(parse(`text: ${text}`).tree));
      const flow = newFlow();
      addScreen(flow, { screenId: "s", title: "s", path: "screens", size: drawn });
      flow.elements = flow.elements.filter((e) => e.type === "image");
      const rendered = await renderFlowSvg(flow, () => drawn.elements);
      const { png } = await svgToPng(rendered.svg, { background: "#fff", inline: rendered.inline });
      return { image: decodePng(png), x: Number(drawn.elements.find((e) => e.type === "text")!.x) };
    };
    const [marked, plain] = [await shot(`Save ${MISSING}`), await shot("Save")];
    const end = Math.ceil(
      FLOW_MARGIN +
        SCREEN_INSET.x +
        plain.x +
        fontMeasurer(EXCALIFONT).measure("Save", { fontSize: 16, fontFamily: EXCALIFONT_FAMILY }).w,
    );
    expect(marked.x).toBe(plain.x);
    expect(inked(plain.image, 0, end).length).toBeGreaterThan(20);
    expect(differing(marked.image, plain.image, 0, end)).toBe(0);
  });

  it("leaves text it has no reason to split exactly as it was", () => {
    // every character in Excalifont, as in the proposal's screen
    expect(svg).toContain("<text ");
    expect(splitMissingGlyphs(svg)).toBe(svg);
    for (const unsplit of [
      textElement("caf\u00e9 &amp; &lt;b&gt; \u2026", "middle", 200),
      // another font: resvg's fallback is all there is
      textElement(MISSING, "start", 0, ""),
      textElement(MISSING, "start", 0, "Excalifont-Alt, "),
      // an anchor that is not one
      textElement(MISSING, "constructor", 0),
      // right-to-left text is not laid out from the left
      textElement(MISSING, "start", 0).replace("ltr", "rtl"),
      // positions this does not understand
      textElement(MISSING, "start", 0).replace('x="0"', 'x="0 10"'),
      textElement(`<tspan>${MISSING}</tspan>`, "start", 0),
      // attributes written another way, or with values that are not numbers
      textElement(MISSING, "start", 34).replace('x="34"', "x='34'"),
      textElement(MISSING, "start", 34).replace('x="34"', 'x = "34"'),
      textElement(MISSING, "start", 0).replace('x="0"', 'x="1.2.3"'),
      textElement(MISSING, "start", 0).replace('x="0"', 'x=""'),
      textElement(MISSING, "start", 0).replace('"20px"', '"1.2.3px"'),
      textElement(MISSING, "start", 0).replace('"20px"', '"0px"'),
    ])
      expect(splitMissingGlyphs(unsplit)).toBe(unsplit);
  });

  const runsOf = (split: string) =>
    [...split.matchAll(/<text x="([^"]*)"[^>]*>([^<]*)<\/text>/g)].map((run) => ({
      x: Number(run[1]),
      text: run[2],
    }));

  // A combining mark or an emoji sequence drawn apart from its base, in
  // another font, is no longer the character that was written.
  it("keeps a character's code points together, all in the fallback if one is missing", () => {
    const runs = (text: string) => runsOf(splitMissingGlyphs(textElement(text, "start", 0)));
    // U+0323 is missing, so its base goes with it
    expect(runs("a\u0323b").map((run) => run.text)).toEqual(["a\u0323", "b"]);
    expect(runs("x 1\ufe0f\u20e3 y").map((run) => run.text)).toEqual(["x ", "1\ufe0f\u20e3", " y"]);
    // U+0301 is in Excalifont, and stays with its base there
    expect(runs(`e\u0301${MISSING}`).map((run) => run.text)).toEqual(["e\u0301", MISSING]);
  });

  // A fallback font draws a cluster as one character: a mark or a variation
  // selector takes no room of its own, though layout counted each code point.
  const FALLBACK = (EXCALIFONT.fallbackAdvance * SIZE) / EXCALIFONT.unitsPerEm;
  it("gives a fallback character one width, however many code points it has", () => {
    const runs = (text: string, anchor = "start", x = 0) =>
      runsOf(splitMissingGlyphs(textElement(text, anchor, x)));
    // a + U+0323 sits as tight against the b as the precomposed U+1EA1
    const decomposed = runs("Ta\u0323b c");
    const precomposed = runs("T\u1ea1b c");
    expect(decomposed.map((run) => run.text)).toEqual(["T", "a\u0323", "b c"]);
    expect(precomposed.map((run) => run.text)).toEqual(["T", "\u1ea1", "b c"]);
    expect(decomposed.map((run) => run.x)).toEqual(precomposed.map((run) => run.x));
    expect(decomposed[2].x).toBeCloseTo(widthOf("T") + FALLBACK, 9);
    // a keycap: a digit, a variation selector and an enclosing mark
    expect(runs("1\ufe0f\u20e3 step")[1]).toEqual({ x: FALLBACK, text: " step" });
    // two characters, two widths
    expect(runs(`a\u0323${MISSING}b`)[1].x).toBeCloseTo(2 * FALLBACK, 9);
  });

  // Left to resvg, fallback characters side by side follow one another by
  // their own font's widths, and run on over the text placed after them. Each
  // in an element of its own would lose what a font does with a run of them.
  const fitted = (split: string) =>
    [
      ...split.matchAll(
        /<text x="[^"]*" text-anchor="start" xml:space="preserve"( textLength="([^"]*)" lengthAdjust="spacingAndGlyphs")? y=[^>]*>([^<]*)</g,
      ),
    ].map((run) => ({ text: run[3], length: run[1] ? Number(run[2]) : undefined }));
  it("keeps fallback characters side by side in one element, fitted to their widths", () => {
    for (const word of [
      MISSING.repeat(4),
      "\u4fdd\u5b58\u8bbe\u7f6e",
      "\u2610\u22ef\u25be\u2713",
    ]) {
      const runs = fitted(splitMissingGlyphs(textElement(`ABC ${word} b`, "start", 40)));
      expect(runs.map((run) => run.text)).toEqual(["ABC ", word, " b"]);
      expect(runs[0].length).toBeUndefined();
      expect(runs[1].length).toBeCloseTo(4 * FALLBACK, 9);
      expect(runs[2].length).toBeUndefined();
    }
  });

  // A right-to-left phrase is ordered as a whole, across the spaces Excalifont
  // has: its words in elements of their own, placed left to right, would read
  // backwards. So such a text is left for resvg to draw whole, as it was.
  it("leaves a text with right-to-left characters as it was", () => {
    const [shalom, olam] = ["\u05e9\u05dc\u05d5\u05dd", "\u05e2\u05d5\u05dc\u05dd"];
    const [salam, alaykum] = ["\u0633\u0644\u0627\u0645", "\u0639\u0644\u064a\u0643\u0645"];
    for (const text of [
      `ABC ${shalom} ${olam} def`,
      `ABC ${salam} ${alaykum} def`,
      `ABC ${shalom}`,
      `ABC ${salam}`,
      shalom,
      // with a missing character that reads left to right, too
      `${MISSING} ${salam} ${alaykum}`,
      // a right-to-left mark, override, embedding or isolate
      ...["\u200f", "\u202e", "\u202b", "\u2067"].map((control) => `a${control}${MISSING}b`),
      // N'Ko and Adlam
      `ABC \u07d2\u07de\u07cf`,
      `ABC \u{1e900}\u{1e910}`,
    ]) {
      const unsplit = textElement(text, "middle", 200);
      expect(splitMissingGlyphs(unsplit), text).toBe(unsplit);
    }
    // text that reads left to right is still split
    expect(
      runsOf(splitMissingGlyphs(textElement(`ABC ${MISSING} def`, "start", 0))).map(
        (run) => run.text,
      ),
    ).toEqual(["ABC ", MISSING, " def"]);
  });

  // A zero-width space, joiner or mark of direction draws nothing, alone as
  // within a character: counted, it would stretch the characters beside it.
  it("gives a fallback character that draws nothing no width", () => {
    const runs = (text: string, anchor = "start", x = 0) => {
      const split = splitMissingGlyphs(textElement(text, anchor, x));
      return runsOf(split).map((run, i) => ({ ...run, length: fitted(split)[i].length }));
    };
    const [zwsp, lrm] = ["\u200b", "\u200e"];
    expect(runs(`${MISSING}${zwsp.repeat(3)}b`)).toEqual([
      { x: 0, text: MISSING + zwsp.repeat(3), length: FALLBACK },
      { x: FALLBACK, text: "b", length: undefined },
    ]);
    expect(runs(`${MISSING}${zwsp}${lrm}${MISSING}b`)[0].length).toBeCloseTo(2 * FALLBACK, 9);
    // a zero-width no-break space sits among Arabic's forms, and is not one
    expect(runs(`a${MISSING}\ufeffb`)).toEqual([
      { x: 0, text: "a", length: undefined },
      { x: widthOf("a"), text: `${MISSING}\ufeff`, length: FALLBACK },
      { x: widthOf("a") + FALLBACK, text: "b", length: undefined },
    ]);
    // alone, it is not fitted to anything, and the text goes on from where it is
    expect(runs(`a${zwsp}b`)).toEqual([
      { x: 0, text: "a", length: undefined },
      { x: widthOf("a"), text: zwsp, length: undefined },
      { x: widthOf("a"), text: "b", length: undefined },
    ]);
    // and anchored text is centred on what is drawn
    expect(runs(`${MISSING}${zwsp.repeat(3)}`, "middle", 200)[0].x).toBeCloseTo(
      200 - FALLBACK / 2,
      9,
    );
  });

  it("draws several fallback characters within their widths, clear of the text after", async () => {
    const KEYCAP = "1\ufe0f\u20e3";
    for (const one of [KEYCAP, MISSING, "\u2610"]) {
      const split = splitMissingGlyphs(textElement(`${one.repeat(6)}b`, "start", 40));
      expect(runsOf(split)).toEqual([
        { x: 40, text: one.repeat(6) },
        { x: 40 + 6 * FALLBACK, text: "b" },
      ]);
      // A glyph may lean out of its own width, as far as one alone does.
      const right = async (text: string) => inked(await draw(text, "start", 40)).at(-1);
      const [alone, six] = [await right(one), await right(one.repeat(6))];
      if (alone === undefined) {
        expect(six).toBeUndefined();
        continue;
      }
      const leans = Math.max(0, alone - (40 + FALLBACK));
      expect(six).toBeLessThanOrEqual(40 + 6 * FALLBACK + leans + 1);
      if (leans > 0) continue;
      const after = 40 + 6 * FALLBACK;
      const [whole, b] = [
        await draw(`${one.repeat(6)}b`, "start", 40),
        await draw("b", "start", after),
      ];
      expect(differing(whole, b, Math.ceil(after), WIDTH)).toBe(0);
    }
  });

  it("centres and right-aligns a text on the width it draws", () => {
    const text = `a\u0323b${MISSING} 1\ufe0f\u20e3c`;
    const total = FALLBACK + widthOf("b") + FALLBACK + widthOf(" ") + FALLBACK + widthOf("c");
    const starts = (anchor: string) =>
      runsOf(splitMissingGlyphs(textElement(text, anchor, 200))).map((run) => run.x);
    const offsets = starts("start").map((x) => x - 200);
    expect(offsets.at(-1)).toBeCloseTo(total - widthOf("c"), 9);
    starts("middle").forEach((x, i) => expect(x).toBeCloseTo(200 - total / 2 + offsets[i], 9));
    starts("end").forEach((x, i) => expect(x).toBeCloseTo(200 - total + offsets[i], 9));
    // narrower than layout, which took each missing code point for a character
    expect(total).toBeLessThan(widthOf(text));
  });

  it("splits a long text of many runs in time linear in its length", () => {
    const started = performance.now();
    const split = splitMissingGlyphs(textElement(`a${MISSING}`.repeat(4000), "start", 0));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(split.match(/<text /g)).toHaveLength(8000);
    // however many fallback characters side by side, they are one element
    expect(
      splitMissingGlyphs(textElement(`${MISSING.repeat(2000)}b`, "start", 0)).match(/<text /g),
    ).toHaveLength(2);
  });

  it("splits a text into one element per run, escaped as it was", () => {
    const split = splitMissingGlyphs(textElement(`a&lt;b ${MISSING}${MISSING} &amp;c`, "end", 100));
    expect(split.match(/>[^<>]+<\/text>/g)).toEqual([
      ">a&lt;b </text>",
      `>${MISSING}${MISSING}</text>`,
      "> &amp;c</text>",
    ]);
    expect(split.match(/text-anchor="[^"]*"/g)).toEqual(Array(3).fill('text-anchor="start"'));
    expect(split.match(/font-size="20px" fill="#1e1e1e"/g)).toHaveLength(3);
  });
});

// An SVG document can make resvg read a local file in many ways (an image,
// an feImage, a pattern's image), so a drawing's SVG images never reach it:
// a PNG flow render rejects them, and svgToPng refuses any it is handed.
describe("local files linked from a drawing's SVG images", { timeout: 30000 }, () => {
  let dir: string;
  let red: string;
  let flowWith: (dataURL: string) => ReturnType<typeof newFlow>;
  const box = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">';
  const b64 = (text: string) => Buffer.from(text).toString("base64");
  const redPixels = (png: Uint8Array) => {
    const image = decodePng(png);
    let count = 0;
    for (let y = 0; y < image.height; y++)
      for (let x = 0; x < image.width; x++) {
        const [r, g, b] = image.pixel(x, y);
        if (r > 200 && g < 100 && b < 100) count++;
      }
    return count;
  };
  const symbol = (href: string) =>
    `${box}<symbol id="s"><image href="${href}" width="100%" height="100%"></image></symbol>` +
    `<use href="#s" width="20" height="20"/></svg>`;
  const REFUSED = "svgToPng: refusing an SVG image that is not one of the trusted screens";
  let probes: Record<string, string>;

  beforeAll(async () => {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    dir = await mkdtemp(join(tmpdir(), "wiredown-png-"));
    red = join(dir, "red.png");
    await writeFile(
      red,
      (await svgToPng(`${box}<rect width="20" height="20" fill="red"/></svg>`)).png,
    );
    const redSvg = join(dir, "red.svg");
    await writeFile(
      redSvg,
      '<svg xmlns="http://www.w3.org/2000/svg"><rect id="a" width="20" height="20" fill="red"/></svg>',
    );
    const image = (link: string) => `${box}<image ${link} width="20" height="20"/></svg>`;
    probes = {
      feImage: `${box}<filter id="f" x="0" y="0" width="1" height="1"><feImage href="${red}"/></filter><rect width="20" height="20" filter="url(#f)"/></svg>`,
      pattern: `${box}<pattern id="p" width="20" height="20" patternUnits="userSpaceOnUse"><image href="${red}" width="20" height="20"/></pattern><rect width="20" height="20" fill="url(#p)"/></svg>`,
      use: `${box}<use href="${redSvg}#a"/></svg>`,
      href: image(`href="${red}"`),
      spaces: image(`href = "${red}"`),
      tabs: image(`href\t=\t"${red}"`),
      newline: image(`href=\n"${red}"`),
      xlink: image(`xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href='${red}'`),
      upper: image(`HREF="${red}"`),
    };
    flowWith = (dataURL: string) => {
      const flow = newFlow();
      addScreen(flow, { screenId: "x", title: "x", path: "screens", size: screen });
      const element = flow.elements.find((e) => e.type === "image")!;
      flow.embeds.clear();
      flow.files[String(element.fileId)] = { id: element.fileId, dataURL, created: 1 };
      return flow;
    };
  });
  afterAll(async () => {
    const { rm } = await import("node:fs/promises");
    await rm(dir, { recursive: true, force: true });
  });

  it("would draw the linked file if such an SVG reached resvg", async () => {
    expect(redPixels((await svgToPng(probes.href)).png)).toBe(400);
    expect(redPixels((await svgToPng(probes.feImage)).png)).toBe(400);
    expect(redPixels((await svgToPng(probes.pattern)).png)).toBe(400);
  });

  it("draws a raster image at the size of its use, not of the drawing", async () => {
    const half = await svgToPng(`${box}<rect width="10" height="20" fill="red"/></svg>`);
    const href = `data:image/png;base64,${Buffer.from(half.png).toString("base64")}`;
    const svg =
      `${box}<symbol id="s"><image href="${href}" preserveAspectRatio="none" width="100%" height="100%"></image></symbol>` +
      `<use href="#s" width="10" height="20"/></svg>`;
    // the red left half of the image, squeezed into the left half of the box
    expect(redPixels((await svgToPng(svg)).png)).toBe(100);
  });

  it("rejects a drawing's SVG images in a PNG flow render, in any spelling", async () => {
    for (const [name, inner] of Object.entries(probes))
      for (const dataURL of [
        `data:image/svg+xml;base64,${b64(inner)}`,
        `data:IMAGE/SVG+XML;charset=utf-8;base64,${b64(inner)}`,
        `data:image/svg+xml;utf8,${inner}`,
        `data:image/svg+xml,${encodeURIComponent(inner)}`,
      ]) {
        const flow = flowWith(dataURL);
        const id = Object.keys(flow.files)[0];
        const rendered = await renderFlowSvg(flow, () => undefined, { raster: true });
        expect(rendered.rejected, name).toEqual([
          { id, reason: "SVG images are not drawn in PNG output" },
        ]);
        const { png } = await svgToPng(rendered.svg, { inline: rendered.inline });
        expect(redPixels(png), name).toBe(0);
        // SVG output keeps them, as inert image data
        expect((await renderFlowSvg(flow, () => undefined)).rejected, name).toEqual([]);
      }
  });

  it("refuses to rasterise an SVG image that is not a trusted screen", async () => {
    for (const inner of Object.values(probes))
      await expect(svgToPng(symbol(`data:image/svg+xml;base64,${b64(inner)}`))).rejects.toThrow(
        REFUSED,
      );
    // resvg would sniff these as SVG too, or decode the character reference
    for (const href of [
      `data:text/plain;base64,${b64(probes.feImage)}`,
      `data:;base64,${b64(probes.feImage)}`,
      `data:image/svg&#43;xml;base64,${b64(probes.feImage)}`,
      `&#100;ata:image/svg+xml;base64,${b64(probes.feImage)}`,
      `data:image/svg\n+xml;base64,${b64(probes.feImage)}`,
    ])
      await expect(svgToPng(symbol(href))).rejects.toThrow(REFUSED);
  });

  it("rejects an entity-encoded SVG media type at the scene, which Excalidraw writes verbatim", async () => {
    const dataURL = `data:image/svg&#43;xml;base64,${b64(probes.feImage)}`;
    for (const raster of [true, false])
      expect(
        (await renderFlowSvg(flowWith(dataURL), () => undefined, { raster })).rejected,
      ).toEqual([
        expect.objectContaining({ reason: expect.stringContaining("expected an inline PNG") }),
      ]);
  });

  it("still draws a drawing's raster images in PNG output", async () => {
    const png = Buffer.from(
      (await svgToPng(`${box}<rect width="20" height="20" fill="red"/></svg>`)).png,
    ).toString("base64");
    const rendered = await renderFlowSvg(
      flowWith(`data:image/png;base64,${png}`),
      () => undefined,
      {
        raster: true,
      },
    );
    expect(rendered.rejected).toEqual([]);
    expect(
      redPixels((await svgToPng(rendered.svg, { inline: rendered.inline })).png),
    ).toBeGreaterThan(100);
    // an SVG labelled as PNG is decoded as a PNG, which it is not
    for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      const labelled = await renderFlowSvg(
        flowWith(`data:${mime};base64,${b64(probes.feImage)}`),
        () => undefined,
        { raster: true },
      );
      expect(redPixels((await svgToPng(labelled.svg, { inline: labelled.inline })).png)).toBe(0);
    }
  });

  it("rejects a drawing's raster images that are not plain base64 in PNG output", async () => {
    for (const dataURL of [
      "data:image/png;base64,AAAAdata:text/plain;base64,AAAA",
      "data:image/png;x=data:image/svg+xml,AAAA;base64,AAAA",
      "data:image/png,AAAA",
    ]) {
      const flow = flowWith(dataURL);
      const id = Object.keys(flow.files)[0];
      const rendered = await renderFlowSvg(flow, () => undefined, { raster: true });
      expect(rendered.rejected, dataURL).toEqual([
        { id, reason: "expected a base64 PNG, JPEG, GIF or WebP data URL" },
      ]);
      // without the rejection, svgToPng would refuse the whole SVG
      await expect(svgToPng(rendered.svg, { inline: rendered.inline })).resolves.toBeDefined();
      expect((await renderFlowSvg(flow, () => undefined)).rejected, dataURL).toEqual([]);
    }
  });
});

it("renders literal data URLs in flow text", async () => {
  const flow = newFlow();
  addScreen(flow, {
    screenId: "s",
    title: "data:text/plain;base64,AAAA",
    path: "screens",
    size: screen,
  });
  const rendered = await renderFlowSvg(flow, () => screen.elements, { raster: true });
  expect(rendered.svg).toContain("data:text/plain;base64,AAAA");
  const result = await svgToPng(rendered.svg, { inline: rendered.inline });
  expect(result.png.length).toBeGreaterThan(0);
});

it("refuses out-of-range character references with the normal error", async () => {
  await expect(
    svgToPng('<svg xmlns="http://www.w3.org/2000/svg"><image href="&#99999999;"/></svg>'),
  ).rejects.toThrow("svgToPng: refusing an SVG image that is not one of the trusted screens");
});

it.each([
  "<style>.x { fill: url(data:text/plain;base64,AAAA); }</style>",
  '<rect style="fill: url(DATA:IMAGE/SVG+XML;base64,AAAA)"/>',
  '<image href="&#100;ata:image/svg+xml;base64,AAAA"/>',
  '<!DOCTYPE svg [<!ENTITY link "data:image/svg+xml;base64,AAAA">]>',
  "<image href='data:image/svg+xml;base64,AAAA'/>",
  '<g id="a>b"/><image href="data:text/plain;base64,AAAA"/>',
  // a quote outside any tag must not hide part of the tag after it
  '<!-- " --><image x="1>2" href="data:image/svg+xml;base64,AAAA"/>',
  '<?p " ?><image x="1>2" href="data:image/svg+xml;base64,AAAA"/>',
  '<![CDATA[ " ]]><image x="1>2" href="data:image/svg+xml;base64,AAAA"/>',
  `<text>it's "</text><image x="1>2" href="data:image/svg+xml;base64,AAAA"/>`,
])("refuses untrusted data URLs in markup and CSS: %s", async (content) => {
  await expect(
    svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">${content}</svg>`),
  ).rejects.toThrow("svgToPng: refusing an SVG image that is not one of the trusted screens");
});
