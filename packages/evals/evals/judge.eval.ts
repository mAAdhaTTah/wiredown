// Is the judge worth trusting? It grades prepared solutions: a scenario's
// reference must pass the rubric and its degraded one must fail. No agent
// runs here, only the judge. Run with `pnpm eval`. See ../README.md.
import { describeEval } from "vitest-evals";
import { prepared } from "../src/case";
import { readConfig } from "../src/config";
import { Calibrated, caseHarness, judgeHarness, scenario } from "../src/harness";
import { SCENARIOS } from "../src/scenarios";

const config = readConfig();

describeEval(
  "judge calibration",
  {
    harness: caseHarness("prepared solutions", config, (input) => {
      const solution = scenario(input.scenario)[input.passes ? "reference" : "degraded"]!;
      return prepared(solution.steps, solution.reply);
    }),
    judgeHarness: judgeHarness(config),
    judges: [Calibrated],
    judgeThreshold: 1,
  },
  (it) => {
    for (const { id, reference, degraded } of SCENARIOS) {
      if (reference) {
        it(`${id}: passes the reference`, async ({ run }) => {
          await run({ scenario: id, label: "reference", passes: true });
        });
      }
      if (degraded) {
        it(`${id}: fails the degraded solution`, async ({ run }) => {
          await run({ scenario: id, label: "degraded", passes: false });
        });
      }
    }
  },
);
