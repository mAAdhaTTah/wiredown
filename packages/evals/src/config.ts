import { join } from "node:path";
import { PACKAGE } from "./paths";

export interface EvalConfig {
  /** The model of the agent under test. */
  model: string;
  judgeModel: string;
  /** Runs per scenario. */
  runs: number;
  concurrency: number;
  /** Per `claude -p` session. */
  timeoutMs: number;
  /** This run's directory: results.json and each case's files and PNGs. */
  runDir: string;
}

function count(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`${name} must be a whole number of at least ${min}, not "${raw}"`);
  }
  return n;
}

/**
 * The eval's settings from WIREDOWN_EVAL_* variables. The Vitest config
 * passes WIREDOWN_EVAL_RUN_DIR on to the workers, so every case of a run
 * writes into one directory.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): EvalConfig {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return {
    model: env.WIREDOWN_EVAL_MODEL || "sonnet",
    judgeModel: env.WIREDOWN_EVAL_JUDGE_MODEL || "sonnet",
    runs: count(env, "WIREDOWN_EVAL_RUNS", 1, 1),
    concurrency: count(env, "WIREDOWN_EVAL_CONCURRENCY", 2, 1),
    timeoutMs: count(env, "WIREDOWN_EVAL_TIMEOUT_MS", 900_000, 1000),
    runDir:
      env.WIREDOWN_EVAL_RUN_DIR ||
      join(env.WIREDOWN_EVAL_RESULTS || join(PACKAGE, "results"), stamp),
  };
}
