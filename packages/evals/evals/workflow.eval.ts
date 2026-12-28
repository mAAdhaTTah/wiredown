// Does an agent with the skill and the CLI do each part of the workflow well?
// One case per scenario and run. Run with `pnpm eval`; never part of
// `pnpm test` or CI. See ../README.md.
import { beforeAll } from "vitest";
import { describeEval } from "vitest-evals";
import { runClaude } from "../src/claude";
import { readConfig } from "../src/config";
import { agent, caseHarness, judgeHarness, PASS } from "../src/harness";
import { Efficiency, FlowsSound, LintClean, Rubric, ScreensPresent } from "../src/judges";
import { SCENARIOS } from "../src/scenarios";

const config = readConfig();

beforeAll(async () => {
  // fail fast, with claude's own message, when the CLI can't run here
  try {
    await runClaude("Reply with the single word: ok", {
      model: config.model,
      timeoutMs: 60_000,
      cwd: import.meta.dirname,
      tools: [],
    });
  } catch (error) {
    throw new Error(`claude -p does not work here: ${(error as Error).message}`);
  }
}, 120_000);

const runs = Array.from({ length: config.runs }, (_, i) => ({ n: i + 1 }));

const judges = [LintClean, ScreensPresent, FlowsSound, Efficiency, Rubric];

describeEval(
  "workflow",
  {
    harness: caseHarness(`claude -p --model ${config.model}`, config, () => agent(config)),
    judgeHarness: judgeHarness(config),
  },
  (it) => {
    for (const scenario of SCENARIOS) {
      it.for(runs)(`${scenario.id}: ${scenario.chunk} (run $n)`, async ({ n }, { run, expect }) => {
        // the test's own expect: cases run side by side
        const result = await run({ scenario: scenario.id, label: `${n}` });
        expect.soft(result.output.skillLoaded, "the wiredown skill is loaded").toBe(true);
        // Each judge has to pass by itself, and all of them are scored even
        // after one fails; the suite's own judgeThreshold would only compare
        // their average.
        for (const judge of judges) {
          await expect.soft(result).toSatisfyJudge(judge, { threshold: PASS });
        }
      });
    }
  },
);
