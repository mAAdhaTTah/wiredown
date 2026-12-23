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
const NUMBER = String.raw`(?:\d+\.?\d*|\.\d+)`;

/**
 * resvg draws a whole `<text>` in a system font when Excalifont lacks one of
 * its characters. So each such element becomes one element per run of
 * characters Excalifont has or lacks, and only the runs it lacks fall back.
 * A character is a grapheme cluster, lacking if any code point of it is: a
 * combining mark or an emoji sequence stays with its base. A run starts where
 * core's metrics lay it out, with a missing code point as wide as layout took
 * it to be; the font that draws it may differ.
 *
 * Only text as Excalidraw exports it is split: one left-to-right line in
 * Excalifont, placed by a single `x`, its attributes in double quotes.
 * Anything else is returned as it was.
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
      if (!missing.size) return element;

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

      const runs: string[] = [];
      let lacks: boolean | undefined;
      for (const { segment } of graphemes.segment(text)) {
        const lacking = [...segment].some((ch) => missing.has(ch));
        if (lacking === lacks) runs[runs.length - 1] += segment;
        else runs.push(segment);
        lacks = lacking;
      }
      // resvg 2.6 ignores `white-space: pre`, and would trim a run's spaces
      const rest = attributes.replace(/\s(?:x|text-anchor|xml:space)="[^"]*"/g, "");
      let at = x - widthOf(text) * shift;
      let last = "";
      return runs
        .map((run) => {
          // Layout kerns across a run's edge, where a fallback character
          // begins or ends with a code point Excalifont has.
          const first = String.fromCodePoint(run.codePointAt(0)!);
          if (last) at += widthOf(last + first) - widthOf(last) - widthOf(first);
          const escaped = run.replace(/[&<>]/g, (ch) => ESCAPES[ch]);
          const split = `<text x="${at}" text-anchor="start" xml:space="preserve"${rest}>${escaped}</text>`;
          at += widthOf(run);
          last = [...run.slice(-2)].at(-1)!;
          return split;
        })
        .join("");
    },
  );
}
