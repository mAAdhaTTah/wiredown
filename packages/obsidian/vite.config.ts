// dist/main.js: one CommonJS file, as Obsidian loads plugins, with Obsidian's
// own API left to require("obsidian"); manifest.json and styles.css beside it.
// The manifest's version is package.json's, which the release tooling bumps.
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    target: "es2020",
    minify: true,
    reportCompressedSize: false,
    lib: { entry: "src/main.ts", fileName: () => "main.js", formats: ["cjs"] },
    rolldownOptions: {
      external: ["obsidian"],
      // exports.default is the plugin class, and strict mode as ESM had it
      output: { exports: "named", strict: true },
      plugins: [
        {
          name: "install-files",
          generateBundle() {
            const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
              version: string;
            };
            const manifest = { ...JSON.parse(readFileSync("manifest.json", "utf8")), version };
            this.emitFile({
              type: "asset",
              fileName: "manifest.json",
              source: JSON.stringify(manifest, null, 2) + "\n",
            });
            this.emitFile({
              type: "asset",
              fileName: "styles.css",
              source: readFileSync("styles.css"),
            });
          },
        },
      ],
    },
  },
});
