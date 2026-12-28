import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { layoutScreen, parse } from "@wiredown/core";
import { beforeAll, describe, expect, it } from "vitest";
import { screenElements } from "../src/index";
import { renderScreenSvg } from "../src/node";

// Use the actual proposal so this fixture cannot silently diverge from it.
const proposal = readFileSync(
  new URL("../../../docs/prds/initial-implementation/syntax-proposal.md", import.meta.url),
  "utf8",
);
const source = proposal.split("```wiredown\n")[1].split("\n```")[0];
const tree = parse(source).tree;
const screen = screenElements(layoutScreen(tree));
const svgOf = async (options?: Parameters<typeof renderScreenSvg>[1]) =>
  (await renderScreenSvg(tree, options)).svg;
let svg: string;

// Runs the built entry in a fresh Node process, as a consumer would.
const runNode = (...args: string[]) =>
  execFileSync(process.execPath, [...args, JSON.stringify(tree)], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

beforeAll(async () => {
  svg = await svgOf();
}, 15000);

describe("Node SVG export", () => {
  it("exports the running example at the adapter's size with text and Excalifont", () => {
    expect(svg).toContain("<svg");
    expect(svg).toContain(`width="${screen.width}"`);
    expect(svg).toContain(`height="${screen.height}"`);
    expect(svg).toContain("Team settings");
    expect(svg).toContain("anna@example.com");
    expect(svg).toMatch(/@font-face[\s\S]*font-family:\s*"?Excalifont"?;/);
    expect(svg).toContain("data:font/woff2;base64,");
  });

  it("can omit embedded fonts", async () => {
    expect(await svgOf({ fonts: false })).not.toContain("@font-face");
  });

  it("lets Excalidraw render dark mode", async () => {
    const dark = await svgOf({ theme: "dark" });
    expect(dark).not.toBe(svg);
    expect(dark).toContain("Team settings");
  });

  it("is byte-identical on repeat and concurrent exports", async () => {
    const copies = await Promise.all([svgOf(), svgOf()]);
    expect(copies).toEqual([svg, svg]);
  });

  it("is byte-identical in two fresh Node processes", () => {
    const script = `
      import { renderScreenSvg } from "@wiredown/excalidraw/node";
      const tree = JSON.parse(process.argv[1]);
      process.stdout.write((await renderScreenSvg(tree)).svg);
    `;
    expect(runNode("--input-type=module", "-e", script)).toBe(svg);
    expect(runNode("--input-type=module", "-e", script)).toBe(svg);
  }, 15000);

  it("can be required from CommonJS", () => {
    expect(runNode(fileURLToPath(new URL("require.cjs", import.meta.url)))).toBe(svg);
  }, 15000);

  describe("font subsetting", () => {
    const font = (text: string) => /url\(data:font\/woff2;base64,([^)]+)\)/.exec(text)![1];

    it("embeds only the characters drawn", async () => {
      // the whole Excalifont is about 33,000 base64 characters
      expect(font(svg).length).toBeLessThan(12000);
      const one = (await renderScreenSvg(parse("text: a").tree)).svg;
      expect(font(one).length).toBeLessThan(font(svg).length);
    });

    it("leaves no global or process listener behind", () => {
      const script = `
        import { renderScreenSvg } from "@wiredown/excalidraw/node";
        const events = ["uncaughtException", "unhandledRejection"];
        const before = events.map((e) => process.listenerCount(e));
        await renderScreenSvg(JSON.parse(process.argv[1]));
        const after = events.map((e) => process.listenerCount(e));
        process.stdout.write(JSON.stringify({ before, after, dirname: "__dirname" in globalThis }));
      `;
      expect(JSON.parse(runNode("--input-type=module", "-e", script))).toEqual({
        before: [0, 0],
        after: [0, 0],
        dirname: false,
      });
    }, 15000);

    it("is the same in a host with a global __dirname, which it keeps", () => {
      // `node -e` in CommonJS mode defines one
      const script = `
        const { renderScreenSvg } = require("@wiredown/excalidraw/node");
        renderScreenSvg(JSON.parse(process.argv[1])).then(({ svg }) => {
          if (__dirname !== ".") throw new Error("__dirname changed");
          process.stdout.write(svg);
        });
      `;
      expect(runNode("--input-type=commonjs", "-e", script)).toBe(svg);
    }, 15000);

    it("embeds the whole font and asks for a report when subsetting fails", () => {
      const script = `
        Object.defineProperty(globalThis, "__dirname", { get() { throw new Error("no __dirname"); } });
        const { renderScreenSvg } = await import("@wiredown/excalidraw/node");
        const tree = JSON.parse(process.argv[1]);
        await renderScreenSvg(tree);
        process.stdout.write((await renderScreenSvg(tree)).svg);
      `;
      const run = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", script, JSON.stringify(tree)],
        { cwd: new URL("..", import.meta.url), encoding: "utf8" },
      );
      expect(run.status).toBe(0);
      expect(font(run.stdout).length).toBeGreaterThan(30000);
      expect(run.stderr).toContain("Skipped glyph subsetting");
      expect(run.stderr.split("Please report this at").length).toBe(2);
    }, 15000);
  });

  it("returns layout dimensions and boxes for the CLI convenience", async () => {
    expect(await renderScreenSvg(tree)).toEqual({
      svg,
      width: screen.width,
      height: screen.height,
      boxes: screen.boxes,
      texts: screen.texts,
    });
  });

  it("exports an empty screen without throwing", async () => {
    expect((await renderScreenSvg(parse("").tree)).svg).toContain("<svg");
  });
});
