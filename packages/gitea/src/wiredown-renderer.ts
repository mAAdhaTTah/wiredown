// dist/wiredown-renderer.js: imported by the loader on pages with wireframes.
import { fontFace, isCovered } from "./excalifont";
import type { Targets } from "./loader";
import { render as renderTargets } from "./render";
import type { ExportSvg } from "./render";

declare global {
  var EXCALIDRAW_ASSET_PATH: string | string[] | undefined;
}

const BASE = new URL("./", import.meta.url).href;
let excalidraw: Promise<typeof import("@excalidraw/excalidraw")> | undefined;
let excalifont: Promise<string | undefined> | undefined;

/** Excalidraw's browser exporter, loaded only when the page needs rendering. */
export const exportSvg: ExportSvg = async (scene, { theme, padding }) => {
  if (!excalidraw) {
    // Excalidraw loads the fonts it inlines from here: the fonts/ folder
    // shipped next to this file. Set before Excalidraw's module runs.
    globalThis.EXCALIDRAW_ASSET_PATH ??= BASE;
    excalidraw = import("@excalidraw/excalidraw");
  }
  const { exportToSvg } = await excalidraw;
  // Without our font, Excalidraw loads and inlines it, and logs why it cannot.
  const face = isCovered(scene.elements)
    ? await (excalifont ??= fontFace(BASE).catch(() => undefined))
    : undefined;
  const svg = await exportToSvg({
    elements: scene.elements as never,
    appState: {
      ...scene.appState,
      exportBackground: false,
      exportWithDarkMode: theme === "dark",
      exportScale: 1,
    },
    files: scene.files as never,
    exportPadding: padding,
    ...(face ? { skipInliningFonts: true } : {}),
  });
  if (face) svg.querySelector("style.style-fonts")!.textContent = face;
  return svg;
};

export function render(targets: Targets, fonts?: string): Promise<void> {
  return renderTargets(targets, exportSvg, document, fonts).catch((error) =>
    console.warn("wiredown:", error),
  );
}
