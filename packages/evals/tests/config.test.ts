import { describe, expect, it } from "vitest";
import { readConfig } from "../src/config";

describe("readConfig", () => {
  it("has defaults and a run directory under results", () => {
    const config = readConfig({});
    expect(config).toMatchObject({ model: "sonnet", judgeModel: "sonnet", runs: 1 });
    expect(config.runDir).toMatch(/packages\/evals\/results\/\d{4}-\d\d-\d\dT[\d-]+Z$/);
  });

  it("reads the variables", () => {
    const config = readConfig({
      WIREDOWN_EVAL_MODEL: "haiku",
      WIREDOWN_EVAL_JUDGE_MODEL: "opus",
      WIREDOWN_EVAL_RUNS: "3",
      WIREDOWN_EVAL_RESULTS: "/tmp/r",
    });
    expect(config).toMatchObject({ model: "haiku", judgeModel: "opus", runs: 3 });
    expect(config.runDir).toMatch(/^\/tmp\/r\//);
  });

  it("takes the run directory the Vitest config passes on", () => {
    expect(readConfig({ WIREDOWN_EVAL_RUN_DIR: "/tmp/r/now" }).runDir).toBe("/tmp/r/now");
  });

  it("refuses a count that is not a whole number in range", () => {
    expect(() => readConfig({ WIREDOWN_EVAL_RUNS: "0" })).toThrow(
      'WIREDOWN_EVAL_RUNS must be a whole number of at least 1, not "0"',
    );
  });
});
