import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { layoutScreen, parse } from "@wiredown/core";
import type { SpecNode } from "@wiredown/core";
import { screenElements } from "./elements";
import type { ExcalidrawElementJson, ScreenElements } from "./elements";
import type { Flow } from "./flow";
import type { ScreenRef } from "./flow-refresh";
import { FLOW_MARGIN, flowScene, svgSize } from "./flow-render";
import { nodeDependency } from "./node-dependency";
import { sceneOf } from "./scene";
import { splitMissingGlyphs } from "./split-text";

export interface SvgOptions {
  theme?: "light" | "dark";
  /** Inline Excalifont so the SVG is portable. Defaults to true. */
  fonts?: boolean;
}

async function initialize() {
  const { Window } = await nodeDependency("happy-dom", () => import("happy-dom"));
  // Excalidraw registers fonts before embedding their bytes. Node has no
  // FontFace; no font loading or canvas measurement is needed for SVG export.
  // Install only this global, once on first use, preserving a host's own.
  if (!("FontFace" in globalThis)) {
    Object.defineProperty(globalThis, "FontFace", {
      configurable: true,
      writable: true,
      value: class {
        status = "unloaded";
        display = "swap";
        style = "normal";
        weight = "400";
        constructor(
          public family: string,
          public source: string,
          descriptors: Record<string, unknown> = {},
        ) {
          Object.assign(this, descriptors);
        }
        load() {
          return Promise.resolve(this);
        }
      },
    });
  }
  const { exportScene } = await nodeDependency(
    "@excalidraw/utils",
    () => import("@excalidraw/utils"),
  );
  return { document: new Window().document, exportScene };
}

let runtime: ReturnType<typeof initialize> | undefined;

// Excalidraw subsets the fonts it embeds to the characters drawn. If that
// fails it logs this and embeds the whole font, so the output is still right
// but larger. It is not expected here, so the log is kept and a note added.
const SKIPPED = "Skipped glyph subsetting";
const REPORT =
  "wiredown: Excalidraw could not subset the font, so the SVG embeds the whole font. " +
  "It draws the same but is larger. Please report this at " +
  "https://github.com/mAAdhaTTah/wiredown/issues";
let reported = false;
let exporting = 0;
let consoleError = console.error;
async function noting<T>(run: () => Promise<T>): Promise<T> {
  if (exporting++ === 0) {
    consoleError = console.error;
    console.error = (...args) => {
      consoleError(...args);
      if (args[0] !== SKIPPED || reported) return;
      reported = true;
      consoleError(REPORT);
    };
  }
  try {
    return await run();
  } finally {
    if (--exporting === 0) console.error = consoleError;
  }
}

const LOADER_EVENTS = ["uncaughtException", "unhandledRejection"] as const;

/**
 * Start Excalidraw's font subsetter, once, by exporting one character. Its
 * WOFF2 loader reads a global `__dirname`, which an ES module host lacks, and
 * adds process listeners, one aborting on any unhandled rejection. It starts
 * once and keeps a failure, so it is given a `__dirname` here unless the host
 * has one, and that and the listeners are removed again.
 */
async function startSubsetter(exportText: () => Promise<unknown>) {
  const listeners = LOADER_EVENTS.map((event) => process.listeners(event));
  const shim = !("__dirname" in globalThis);
  if (shim) Object.defineProperty(globalThis, "__dirname", { configurable: true, value: "." });
  try {
    await exportText();
  } finally {
    if (shim) delete (globalThis as { __dirname?: string }).__dirname;
    LOADER_EVENTS.forEach((event, i) => {
      for (const listener of process.listeners(event)) {
        if (!listeners[i].includes(listener)) process.off(event, listener);
      }
    });
  }
}

let subsetter: Promise<void> | undefined;

/** Export the adapter's light-theme elements through Excalidraw in Node. */
async function renderSvg(
  elements: ExcalidrawElementJson[],
  options: SvgOptions = {},
): Promise<string> {
  return exportSvg(sceneOf(elements), options);
}

async function exportSvg(
  data: {
    elements: ExcalidrawElementJson[];
    appState: Record<string, unknown>;
    files: Record<string, unknown>;
  },
  options: SvgOptions,
  padding = 0,
): Promise<string> {
  const { document, exportScene } = await (runtime ??= initialize());
  const run = (scene: typeof data, fonts: boolean, pad: number) =>
    noting<{ outerHTML: string }>(() =>
      exportScene({
        type: "svg",
        data: scene,
        config: {
          theme: options.theme ?? "light",
          padding: pad,
          canvasBackgroundColor: false,
          ...(fonts ? {} : { skipInliningFonts: true }),
          // Excalidraw embeds the font itself; there is nothing to load in Node
          environment: { document, loadFonts: async () => {} },
        },
      }),
    );
  const fonts = options.fonts !== false;
  if (fonts) {
    await (subsetter ??= startSubsetter(() =>
      run(sceneOf(screenElements(layoutScreen(parse("text: a").tree)).elements), true, 0),
    ));
  }
  const svg = await run(data, fonts, padding);
  return svg.outerHTML;
}

/** Layout and export a screen, retaining the adapter's size and anchor boxes. */
export async function renderScreenSvg(
  tree: SpecNode,
  options: SvgOptions = {},
): Promise<Omit<ScreenElements, "elements"> & { svg: string }> {
  const { elements, ...screen } = screenElements(layoutScreen(tree));
  return { ...screen, svg: await renderSvg(elements, options) };
}

export interface FlowSvgOptions extends SvgOptions {
  /**
   * For PNG output: reject the drawing's own SVG images, and raster images
   * that are not plain base64. resvg would draw local files an SVG links to;
   * raster images are only pixels.
   */
  raster?: boolean;
}

/**
 * Export a drawing with its block embeds supplied as portable SVG images.
 * `screens` gives an embed's screen elements, or undefined when it has none;
 * it is asked once per embed path and block id.
 */
export async function renderFlowSvg(
  flow: Flow,
  screens: (embed: ScreenRef) => ExcalidrawElementJson[] | undefined,
  options: FlowSvgOptions = {},
): Promise<{
  svg: string;
  width: number;
  height: number;
  missing: ({ element: string } & ScreenRef)[];
  rejected: { id: string; reason: string }[];
  /** The screen images this export generated, for `svgToPng`'s `inline`. */
  inline: ReadonlySet<string>;
}> {
  const { missing, rejected, inline, ...scene } = await flowScene(
    flow,
    async (embed) => {
      const screen = screens(embed);
      return screen && renderSvg(screen, { ...options, theme: "light" });
    },
    { raster: options.raster },
  );
  const svg = await exportSvg(scene, options, FLOW_MARGIN);
  return { svg, ...svgSize(svg), missing, rejected, inline };
}

export interface PngOptions {
  /** Pixels per SVG unit. Defaults to 1. */
  scale?: number;
  /** A CSS colour painted under the drawing; transparent when omitted. */
  background?: string;
  /**
   * The trusted screen image data URLs, as `renderFlowSvg` returns them;
   * they are drawn inline. Any other SVG image is refused (see below).
   */
  inline?: ReadonlySet<string>;
}

/** The canvas colour behind an Excalidraw export: white, and white as dark mode draws it. */
export const BACKGROUND = { light: "#ffffff", dark: "#121212" } as const;

/**
 * Rasterise an SVG from this module to PNG with resvg, drawing text in the
 * Excalifont it embeds. A character Excalifont lacks is drawn alone, in a
 * system font that has it if there is one; the text around it keeps its
 * font and its place.
 */
export async function svgToPng(
  svg: string,
  options: PngOptions = {},
): Promise<{ png: Uint8Array; width: number; height: number }> {
  const scale = options.scale ?? 1;
  if (!(scale > 0 && Number.isFinite(scale))) throw new RangeError(`bad PNG scale ${scale}`);
  const { Resvg } = await nodeDependency("@resvg/resvg-js", () => import("@resvg/resvg-js"));
  const trusted = options.inline ?? new Set();
  refuseUntrustedImages(svg, trusted);
  const flat = splitMissingGlyphs(inlineSvgImages(svg, trusted));
  const fonts = await Promise.all(
    [...new Set(flat.match(/(?<=url\(data:font\/woff2;base64,)[^)]+/g))].map(woff2ToSfnt),
  );
  // resvg 2.6 loads fonts only from files, and ignores @font-face.
  const dir = await mkdtemp(join(tmpdir(), "wiredown-fonts-"));
  try {
    const fontFiles = await Promise.all(
      fonts.map(async (font, i) => {
        const path = join(dir, `font-${i}.ttf`);
        await writeFile(path, font);
        return path;
      }),
    );
    const image = new Resvg(flat, {
      fitTo: { mode: "zoom", value: scale },
      ...(options.background ? { background: options.background } : {}),
      // Given fonts come first, so they are also the first fallback.
      font: { fontFiles, loadSystemFonts: true, defaultFontFamily: "Excalifont" },
      logLevel: "off",
    }).render();
    return { png: new Uint8Array(image.asPng()), width: image.width, height: image.height };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A raster image's symbol has the same 100% size, which resvg takes from the
 * whole drawing, so the image is drawn too large and cut off. Give it a unit
 * viewBox the `<use>` scales instead.
 */
const sizeRasterImages = (svg: string) =>
  svg.replace(
    /<symbol id="([^"]+)">(<image href="data:image\/(?:png|jpeg|gif|webp);base64,[^"]*"[^>]*?) width="100%" height="100%"><\/image><\/symbol>/g,
    '<symbol id="$1" viewBox="0 0 1 1" preserveAspectRatio="none">$2 width="1" height="1"></image></symbol>',
  );

const sfnts = new Map<string, Promise<Uint8Array>>();
function woff2ToSfnt(base64: string): Promise<Uint8Array> {
  let font = sfnts.get(base64);
  if (!font) {
    font = nodeDependency("woff2-encoder", () => import("woff2-encoder/decompress")).then((m) =>
      m.default(Buffer.from(base64, "base64")),
    );
    sfnts.set(base64, font);
  }
  return font;
}

/**
 * resvg loads an image's data URL as an SVG document by its media type, or by
 * sniffing a `text/plain` one, and an SVG document can draw local files (an
 * `feImage`, a pattern's image). So outside the trusted screens, only raster
 * image and font data URLs may appear. Character references are decoded and
 * tabs and newlines dropped first, so neither hides a media type; a DTD could
 * declare entities that do, so one is refused. The SVG's own markup is the
 * caller's: as exported here it links to nothing but data URLs.
 */
function refuseUntrustedImages(svg: string, trusted: ReadonlySet<string>) {
  const refused = () =>
    new Error("svgToPng: refusing an SVG image that is not one of the trusted screens");
  if (/<!ENTITY/i.test(svg)) throw refused();
  // Links are attributes, so scan the tags (and CSS), not a drawing's visible
  // text. Comments, CDATA and processing instructions are tokens of their own:
  // read as tags, a quote inside one would hide part of the tag after it.
  let rest = (
    svg.match(
      /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi,
    ) ?? []
  ).join("");
  for (const url of trusted) rest = rest.replaceAll(url, "");
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  rest = rest
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (ref, name: string) => {
      if (name[0] !== "#") return named[name] ?? ref;
      const code = Number(name[1].toLowerCase() === "x" ? "0" + name.slice(1) : name.slice(1));
      if (code > 0x10ffff) throw refused();
      return String.fromCodePoint(code);
    })
    .replace(/[\t\n\r]/g, "");
  if (/data:(?!image\/(?:png|jpeg|gif|webp)[;,]|font\/woff2[;,])/i.test(rest)) throw refused();
}

/**
 * Excalidraw draws images as `<use>` of a viewBox-less `<symbol>` holding a
 * 100%-sized `<image>`. resvg sizes such an image against the wrong viewport
 * and draws no text inside SVG images, so trusted SVG images are inlined into
 * their symbol, with a viewBox the `<use>` scales.
 *
 * Once inlined, an SVG's links would be followed by resvg, which reads local
 * files, so only the exact data URLs in `trusted` are inlined: screens this
 * module generated, which hold no links. A drawing can only match one by
 * carrying that same screen, which is harmless.
 */
function inlineSvgImages(svg: string, trusted: ReadonlySet<string>): string {
  return sizeRasterImages(svg).replace(
    /<symbol id="([^"]+)"><image href="(data:image\/svg\+xml;base64,([^"]+))"[^>]*><\/image><\/symbol>/g,
    (symbol, id: string, dataURL: string, base64: string) => {
      if (!trusted.has(dataURL)) return symbol;
      const inner = Buffer.from(base64, "base64").toString("utf8");
      const root = /<svg[^>]*>/.exec(inner)?.[0] ?? "";
      const width = / width="([\d.]+)"/.exec(root)?.[1];
      const height = / height="([\d.]+)"/.exec(root)?.[1];
      if (!width || !height) return symbol;
      return `<symbol id="${id}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${inner}</symbol>`;
    },
  );
}
