import { createHarness, createJudge, createJudgeHarness } from "vitest-evals";
import { runCase } from "./case";
import type { CaseInput, CaseOutput, Solve } from "./case";
import { runClaude } from "./claude";
import type { EvalConfig } from "./config";
import { Rubric } from "./judges";
import { SCENARIOS } from "./scenarios";
import type { Scenario } from "./scenarios";

/** A case passes when every judge scores at least this. */
export const PASS = 0.8;

/** What an agent gets: a shell, the file tools and the installed skill. */
export const AGENT_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "Skill"];

/** The agent under test: `claude -p` in the workspace, given only the task. */
export const agent =
  (config: EvalConfig): Solve =>
  async (workspace, scenario) => {
    const run = await runClaude(scenario.task, {
      model: config.model,
      timeoutMs: config.timeoutMs,
      cwd: workspace.dir,
      env: workspace.env,
      tools: AGENT_TOOLS,
    });
    return { reply: run.text, calls: run.calls, skills: run.skills, usage: run.usage };
  };

export const scenario = (id: string): Scenario => {
  const found = SCENARIOS.find((s) => s.id === id);
  if (!found) throw new Error(`no scenario "${id}"`);
  return found;
};

/** Runs a case with the solver `solveFor` picks and reports it to vitest-evals. */
export const caseHarness = (
  name: string,
  config: EvalConfig,
  solveFor: (input: CaseInput) => Solve,
) =>
  createHarness<CaseInput, CaseOutput>({
    name,
    run: async ({ input }) => {
      const { output, solution } = await runCase(
        scenario(input.scenario),
        solveFor(input),
        `${config.runDir}/${input.scenario}-${input.label}`,
      );
      const { usage } = solution;
      return {
        output,
        events: [
          { type: "message", role: "user", content: scenario(input.scenario).task },
          ...output.commands.flatMap((c, i) => [
            { type: "tool_call" as const, id: `${i}`, name: c.tool, arguments: { input: c.input } },
            { type: "tool_result" as const, toolCallId: `${i}`, name: c.tool, content: c.output },
          ]),
          { type: "message", role: "assistant", content: output.reply },
        ],
        usage: usage
          ? {
              provider: "anthropic",
              model: usage.model ?? config.model,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              totalTokens: usage.inputTokens + usage.outputTokens,
              toolCalls: output.commands.length,
              ...(usage.costUsd !== undefined ? { costUsd: usage.costUsd } : {}),
            }
          : {},
        timings: { totalMs: output.wallMs },
      };
    },
  });

/**
 * The judge's model: `claude -p` with only the Read tool, in the run's
 * directory, where the PNGs it is told to read are.
 */
export const judgeHarness = (config: EvalConfig) =>
  createJudgeHarness({
    name: `claude -p --model ${config.judgeModel}`,
    run: async ({ system, prompt }) => {
      const run = await runClaude(prompt, {
        model: config.judgeModel,
        timeoutMs: config.timeoutMs,
        cwd: config.runDir,
        tools: ["Read"],
        systemPrompt: system,
      });
      return run.text;
    },
  });

/**
 * For calibrating the judge: 1 when Rubric passes a case that should pass,
 * or fails one that should fail.
 */
export const Calibrated = createJudge<Parameters<typeof Rubric.assess>[0]>(
  "Calibrated",
  async (ctx) => {
    const rubric = await Rubric.assess(ctx);
    const passed = (rubric.score ?? 0) >= PASS;
    return {
      score: passed === (ctx.input.passes ?? true) ? 1 : 0,
      metadata: {
        ...rubric.metadata,
        rationale:
          `Rubric scored ${rubric.score} on a solution that should ` +
          `${ctx.input.passes ? "pass" : "fail"}: ${rubric.metadata?.rationale ?? ""}`,
      },
    };
  },
);
