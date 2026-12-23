// @vitest-environment node
import { readFileSync, statSync } from "node:fs";
import { expect, it } from "vitest";

it("ships a small browser bundle with external Obsidian and install files", () => {
  const file = new URL("../dist/main.js", import.meta.url);
  const text = readFileSync(file, "utf8");
  for (const name of ["manifest.json", "styles.css"])
    expect(statSync(new URL(`../dist/${name}`, import.meta.url)).size).toBeGreaterThan(0);
  // Obsidian and BRAT read the release's version from the built manifest.
  const read = (path: string) =>
    JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as { version: string };
  expect(read("../dist/manifest.json").version).toBe(read("../package.json").version);
  expect(text).toContain('require("obsidian")');
  expect(text).not.toMatch(
    /happy-dom|@excalidraw\/utils|@resvg|lz-string|compressToBase64|decompressFromBase64|["']node:/,
  );
  expect([...text.matchAll(/require\(["']([^"']+)["']\)/g)].map((match) => match[1])).toEqual([
    "obsidian",
  ]);
  const size = statSync(file).size;
  console.log(`Obsidian bundle: ${size} bytes`);
  // about 77 KB today; the ceiling only has to catch an accidental heavy import
  expect(size).toBeLessThan(150_000);
});
