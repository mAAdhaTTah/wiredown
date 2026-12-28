import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { readConfig } from "./src/config";

const config = readConfig();

// `pnpm eval` only. The root config's projects never load this file, and
// evals/*.eval.ts match no project's include. The JSON report keeps every
// case's scores, commands, files and usage; the README says how to browse it.
export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["evals/**/*.eval.ts"],
    reporters: ["vitest-evals/reporter", "json"],
    outputFile: { json: join(config.runDir, "results.json") },
    env: { WIREDOWN_EVAL_RUN_DIR: config.runDir },
    sequence: { concurrent: true },
    maxConcurrency: config.concurrency,
    // the agent's session, then the judge's
    testTimeout: config.timeoutMs * 2 + 120_000,
    hookTimeout: 120_000,
  },
});
