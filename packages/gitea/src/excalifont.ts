// Embeds the shipped Excalifont whole. Excalidraw would subset it, which is
// slow and needs 'unsafe-eval', and here saves nothing: the browser has
// already fetched the whole file, and the drawing never leaves the page.
import type { ExcalidrawElementJson } from "@wiredown/excalidraw";

/** Excalidraw 0.18.1's main Excalifont file, relative to the renderer. */
export const FILE = "fonts/Excalifont/Excalifont-Regular-a88b72a24fb54c9f94e3b5fdaa7481c9.woff2";
/** The characters Excalidraw uses that file for. */
export const UNICODE_RANGE =
  "U+20-7e,U+a0-a3,U+a5-a6,U+a8-ab,U+ad-b1,U+b4,U+b6-b8,U+ba-ff,U+131,U+152-153,U+2bc,U+2c6,U+2da,U+2dc,U+304,U+308,U+2013-2014,U+2018-201a,U+201c-201e,U+2020,U+2022,U+2024-2026,U+2030,U+2039-203a,U+20ac,U+2122,U+2212";

const COVERED = new RegExp(
  `^[\\t\\n\\r${UNICODE_RANGE.replace(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?,?/g, (_, from, to) =>
    to ? `\\u{${from}}-\\u{${to}}` : `\\u{${from}}`,
  )}]*$`,
  "u",
);

/**
 * Whether that one file draws all of the scene's text, apart from Helvetica
 * (2), a local font. Excalidraw picks the files for any other text.
 */
export function isCovered(elements: ExcalidrawElementJson[]): boolean {
  return elements.every((element) => {
    const { type, fontFamily = 5, text = "", originalText = "" } = element;
    if (type !== "text") return true;
    // Old drawings name the family in `font`, which Excalidraw reads instead.
    if ("font" in element) return false;
    return (fontFamily === 5 || fontFamily === 2) && COVERED.test(`${text}${originalText}`);
  });
}

/** The `@font-face` rule with the file inlined, given the renderer's folder. */
export async function fontFace(base: string): Promise<string> {
  const response = await fetch(base + FILE);
  if (!response.ok) throw new Error(`${FILE}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const base64 = btoa(String.fromCharCode(...bytes));
  return `@font-face { font-family: Excalifont; src: url(data:font/woff2;base64,${base64}); unicode-range: ${UNICODE_RANGE}; }`;
}
