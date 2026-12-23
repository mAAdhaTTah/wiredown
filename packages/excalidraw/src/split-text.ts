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

/**
 * resvg draws a whole `<text>` in a system font when Excalifont lacks one of
 * its characters. So each such element becomes one element per run of
 * characters Excalifont has or lacks, and only the runs it lacks fall back.
 * A run starts where core's metrics lay it out, with a missing character as
 * wide as layout took it to be; the font that draws it may differ.
 *
 * Only text as Excalidraw exports it is split: one left-to-right line in
 * Excalifont, placed by a single `x`. Anything else is returned as it was.
 */
export function splitMissingGlyphs(svg: string): string {
  return svg.replace(
    /<text\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([^<]*)<\/text>/g,
    (element, attributes: string, content: string) => {
      const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)?.[1];
      if (!/^Excalifont\b/.test(attribute("font-family") ?? "")) return element;
      const text = decode(content);
      if (text === undefined) return element;
      const missing = new Set(excalifont.unmeasured(text));
      if (!missing.size) return element;

      const size = /^([\d.]+)(?:px)?$/.exec(attribute("font-size") ?? "")?.[1];
      const x = /^-?[\d.]+$/.exec(attribute("x") ?? "0")?.[0];
      const anchor = attribute("text-anchor") ?? "start";
      const shift = { start: 0, middle: 0.5, end: 1 }[anchor];
      if (!size || !x || shift === undefined || (attribute("direction") ?? "ltr") !== "ltr")
        return element;
      const widthOf = (part: string) =>
        excalifont.measure(part, { fontSize: Number(size), fontFamily: EXCALIFONT_FAMILY }).w;

      const runs: string[] = [];
      let lacks: boolean | undefined;
      for (const ch of text) {
        if (missing.has(ch) === lacks) runs[runs.length - 1] += ch;
        else runs.push(ch);
        lacks = missing.has(ch);
      }
      // resvg 2.6 ignores `white-space: pre`, and would trim a run's spaces
      const rest = attributes.replace(/\s(?:x|text-anchor|xml:space)="[^"]*"/g, "");
      const start = Number(x) - widthOf(text) * shift;
      let before = "";
      return runs
        .map((run) => {
          const at = start + widthOf(before);
          before += run;
          const escaped = run.replace(/[&<>]/g, (ch) => ESCAPES[ch]);
          return `<text x="${at}" text-anchor="start" xml:space="preserve"${rest}>${escaped}</text>`;
        })
        .join("");
    },
  );
}
