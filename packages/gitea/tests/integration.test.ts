// The real renderer bundle and Excalidraw's real exporter, under happy-dom.
// happy-dom has no canvas and no FontFace: both are stubbed with just what
// Excalidraw's SVG export touches. The font is served from the built fonts/.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it, vi } from "vitest";
import { FILE, UNICODE_RANGE } from "../src/excalifont";
import type { Renderer } from "../src/loader";

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
const assets = join(import.meta.dirname, `../dist/public/assets/wiredown/${version}`);

const fetch = vi.fn(async (url: string) => {
  const font = /\/(fonts\/Excalifont\/[^/]+\.woff2)$/.exec(String(url));
  if (!font) return new Response("", { status: 404 });
  return new Response(readFileSync(join(assets, font[1]!)));
});

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function () {
    const context: Record<string | symbol, unknown> = {
      filter: "none",
      measureText: (text: string) => ({ width: text.length * 8 }),
    };
    return new Proxy(context, {
      get: (o, k) => (k in o ? o[k] : () => undefined),
      set: (o, k, v) => ((o[k] = v), true),
    }) as never;
  });
  vi.stubGlobal(
    "FontFace",
    class {
      status = "unloaded";
      constructor(
        public family: string,
        public source: string,
        descriptors: object = {},
      ) {
        Object.assign(this, descriptors);
      }
      load() {
        return Promise.resolve(this);
      }
    },
  );
  vi.stubGlobal("fetch", fetch);
});

/** Draws one block and returns its SVG and the font files its rules inline. */
async function draw(source: string) {
  fetch.mockClear();
  document.body.innerHTML = "<pre></pre>";
  const element = document.querySelector("pre")!;
  const { render } = (await import(join(assets, "wiredown-renderer.js"))) as Renderer;
  await render({ blocks: [{ element, source, id: "hello" }], theme: "light" });
  const svg = document.querySelector(".wiredown-block > svg.wiredown-svg")!;
  const fonts = [...svg.innerHTML.matchAll(/url\(data:font\/woff2;base64,([^)]+)\)/g)].map((m) =>
    Buffer.from(m[1]!, "base64"),
  );
  return { element, svg, fonts };
}

it("renders a block through the built renderer and Excalidraw", async () => {
  const { element, svg, fonts } = await draw("text: Hello");
  expect(svg.querySelector("text")!.textContent).toBe("Hello");
  expect(svg.innerHTML).toContain(
    "@font-face { font-family: Excalifont; src: url(data:font/woff2;base64,",
  );
  expect(fonts).toEqual([readFileSync(join(assets, FILE))]);
  // Only ours: with skipInliningFonts Excalidraw loads no font to subset.
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(document.querySelector("details.wiredown-source > pre")).toBe(element);
  expect(
    fetch.mock.calls.every(([url]) =>
      String(url).includes(`/wiredown/${version}/fonts/Excalifont/`),
    ),
  ).toBe(true);
}, 30_000);

it("leaves text the main font file does not cover to Excalidraw", async () => {
  const { svg, fonts } = await draw("text: Hello Привет");
  expect(svg.querySelector("text")!.textContent).toBe("Hello Привет");
  expect(fonts).toHaveLength(2);
}, 30_000);

it("knows Excalidraw's main Excalifont file and the characters it is for", () => {
  const chunks = readdirSync(join(assets, "chunks")).map((f) =>
    readFileSync(join(assets, "chunks", f), "utf8"),
  );
  expect(chunks.some((c) => c.includes(FILE) && c.includes(UNICODE_RANGE))).toBe(true);
});
