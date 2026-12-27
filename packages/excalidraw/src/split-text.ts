import { EXCALIFONT, EXCALIFONT_FAMILY, fontMeasurer } from "@wiredown/core";

const excalifont = fontMeasurer(EXCALIFONT);

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const REFERENCE = /&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi;

/** The characters of an element's text, or undefined if a reference in it is not understood. */
function decode(content: string): string | undefined {
  let known = !content.replace(REFERENCE, "").includes("&");
  const text = content.replace(REFERENCE, (_, hex?: string, decimal?: string, name?: string) => {
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    const ch = name
      ? Object.hasOwn(NAMED, name)
        ? NAMED[name]
        : undefined
      : code <= 0x10ffff
        ? String.fromCodePoint(code)
        : undefined;
    known &&= ch !== undefined;
    return ch ?? "";
  });
  return known ? text : undefined;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Unicode's ranges for the right-to-left bidi classes R and AL (Hebrew, Arabic,
// Syriac, Thaana, N'Ko, Adlam and the rest, assigned or not), and the mark,
// embedding, override and isolate that turn text right to left.
const RIGHT_TO_LEFT =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}\u200f\u202b\u202e\u2067]/u;
// A zero-width space or joiner, a mark of direction, a variation selector
const INVISIBLE = /^\p{Default_Ignorable_Code_Point}+$/u;
const NUMBER = String.raw`(?:\d+\.?\d*|\.\d+)`;

/**
 * resvg draws a whole `<text>` in a system font when Excalifont lacks one of
 * its characters. So each such element becomes one element per run of
 * characters Excalifont has or lacks, and only the runs it lacks fall back.
 * A character is a grapheme cluster, lacking if any code point of it is: a
 * combining mark or an emoji sequence stays with its base. Runs follow one
 * another by core's metrics, with a lacking character as wide as layout takes
 * a missing code point to be, or no width if it draws nothing. The font that
 * draws it may differ, so a fallback run is squeezed or stretched to that
 * width.
 *
 * Only text as Excalidraw exports it is split: one left-to-right line in
 * Excalifont, placed by a single `x`, its attributes in double quotes.
 * Anything else is returned as it was. So is a text with any right-to-left
 * character: its words are ordered as a whole, across the runs this would
 * place left to right.
 */
export function splitMissingGlyphs(svg: string): string {
  return svg.replace(
    /<text\b((?:\s+[^\s"'<>=/]+="[^"<]*")*)\s*>([^<]*)<\/text>/g,
    (element, attributes: string, content: string) => {
      const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)?.[1];
      if (!/^Excalifont\s*(?:,|$)/.test(attribute("font-family") ?? "")) return element;
      const text = decode(content);
      if (text === undefined) return element;
      const missing = new Set(excalifont.unmeasured(text));
      if (!missing.size || RIGHT_TO_LEFT.test(text)) return element;

      const fontSize = Number(
        new RegExp(`^(${NUMBER})(?:px)?$`).exec(attribute("font-size") ?? "")?.[1],
      );
      const x = new RegExp(`^-?${NUMBER}$`).test(attribute("x") ?? "0")
        ? Number(attribute("x") ?? "0")
        : NaN;
      const shift = { start: 0, middle: 0.5, end: 1 }[attribute("text-anchor") ?? "start"];
      if (
        !(fontSize > 0 && Number.isFinite(fontSize) && Number.isFinite(x)) ||
        typeof shift !== "number" ||
        (attribute("direction") ?? "ltr") !== "ltr"
      )
        return element;
      const widthOf = (part: string) =>
        excalifont.measure(part, { fontSize, fontFamily: EXCALIFONT_FAMILY }).w;

      // A fallback font draws a cluster as one character, a mark or variation
      // selector in it taking no room, so each takes one fallback width, and
      // one that draws nothing takes none. Layout counted one for every missing
      // code point, and is never the narrower.
      const fallback = (EXCALIFONT.fallbackAdvance * fontSize) / EXCALIFONT.unitsPerEm;
      const runs: { text: string; lacks: boolean; width: number }[] = [];
      for (const { segment } of graphemes.segment(text)) {
        const lacks = [...segment].some((ch) => missing.has(ch));
        const run = runs.at(-1);
        if (run?.lacks === lacks) run.text += segment;
        else runs.push({ text: segment, lacks, width: 0 });
        if (lacks && !INVISIBLE.test(segment)) runs.at(-1)!.width += fallback;
      }
      for (const run of runs) if (!run.lacks) run.width = widthOf(run.text);
      // resvg 2.6 ignores `white-space: pre`, and would trim a run's spaces
      const rest = attributes.replace(
        /\s(?:x|text-anchor|xml:space|textLength|lengthAdjust)="[^"]*"/g,
        "",
      );
      let at = x - runs.reduce((total, run) => total + run.width, 0) * shift;
      return runs
        .map((run) => {
          // The font's own widths are unknown, and wider ones would run on over
          // the text after: a fallback run is fitted to the width it is given.
          // It stays one element, for the font to shape as a whole.
          const fit =
            run.lacks && run.width
              ? ` textLength="${run.width}" lengthAdjust="spacingAndGlyphs"`
              : "";
          const escaped = run.text.replace(/[&<>]/g, (ch) => ESCAPES[ch]);
          const split = `<text x="${at}" text-anchor="start" xml:space="preserve"${fit}${rest}>${escaped}</text>`;
          at += run.width;
          return split;
        })
        .join("");
    },
  );
}
