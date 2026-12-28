import { createJudge } from "vitest-evals";
import type { JudgeContext, JudgeResult } from "vitest-evals";
import type { CaseInput, CaseOutput } from "./case";
import { SCENARIOS } from "./scenarios";
import type { Scenario } from "./scenarios";

type Ctx = JudgeContext<CaseInput, CaseOutput>;

const verdict = (problems: string[], fine: string): JudgeResult => ({
  score: problems.length ? 0 : 1,
  metadata: { rationale: problems.join("; ") || fine },
});

/** `wiredown lint` exits 0 on the workspace: `check` and `flow lint` are clean. */
export const LintClean = createJudge<Ctx>("LintClean", ({ output }) =>
  verdict(output.checks.lintClean ? [] : output.checks.findings, "lint is clean"),
);

/** screens.md holds every block id the scenario requires. */
export const ScreensPresent = createJudge<Ctx>("ScreensPresent", ({ output }) =>
  verdict(
    output.checks.missingScreens.map((id) => `screens.md has no ^${id}`),
    "every required screen is there",
  ),
);

/**
 * Every required flow exists, embeds its screens, renders, and still has the
 * nodes and hand-drawn elements it started with.
 */
export const FlowsSound = createJudge<Ctx>("FlowsSound", ({ output }) =>
  verdict(
    output.checks.flows.flatMap((flow) =>
      !flow.exists
        ? [`${flow.file} does not exist`]
        : [
            ...flow.missing.map((id) => `${flow.file} has no frame for ^${id}`),
            ...flow.lost.map((name) => `${flow.file} lost ${name} of the drawing it started as`),
            ...(flow.png === null ? [`${flow.file} does not render`] : []),
          ],
    ),
    output.checks.flows.length ? "every required flow is sound" : "the scenario has no flow",
  ),
);

/** 1 within the scenario's budget of tool calls, less in proportion beyond it. */
export const Efficiency = createJudge<Ctx>("Efficiency", ({ output }) => {
  const calls = output.commands.length;
  return {
    score: Math.min(1, output.budget / Math.max(calls, 1)),
    metadata: {
      rationale:
        `${calls} tool calls against a budget of ${output.budget}; ` +
        `${output.failedCommands} failed`,
      toolCalls: calls,
      failedCommands: output.failedCommands,
      skillLoaded: output.skillLoaded,
      wallMs: output.wallMs,
    },
  };
});

export const JUDGE_SYSTEM =
  "You grade the work of an AI agent that draws low-fidelity wireframes and user flows " +
  "with the wiredown CLI. You are strict: a criterion passes only when the files and " +
  "images show it. Read every image you are given before you answer. Your last message " +
  "is only a JSON object.";

const section = (title: string, body: string) => `## ${title}\n\n${body.trim() || "(none)"}\n`;

const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

/** Everything the judge is told about a case, and the criteria to pass or fail. */
export function rubricPrompt(scenario: Scenario, output: CaseOutput): string {
  const { checks } = output;
  const after = [
    ...checks.flows.flatMap((flow) => (flow.png ? [flow.png] : [])),
    ...checks.screenPngs,
  ];
  return [
    "Grade the agent's work below against the numbered criteria.",
    "",
    section("The task the agent was given", scenario.task),
    section(
      "What it did",
      output.commands
        .map((c, i) => {
          const result = c.failed ? `FAILED: ${c.output}` : "";
          return `${i + 1}. ${c.tool}: ${c.input}${result ? `\n   ${result}` : ""}`;
        })
        .join("\n"),
    ),
    section("Its reply", output.reply),
    section("Files it changed", output.changed),
    section("Changes to the text files", "```diff\n" + output.diff.trim() + "\n```"),
    ...checks.flows.map((flow) =>
      section(
        `${flow.file} at the end`,
        flow.exists ? list(flow.structure) : "The file does not exist.",
      ),
    ),
    section(
      "wiredown lint at the end",
      list([...checks.findings, ...checks.warnings]) || "No errors, findings or warnings.",
    ),
    section(
      "Images",
      [
        "Read each of these PNG files with the Read tool before grading.",
        ...(output.before.length
          ? ["", "The flow as it was before the agent started:", list(output.before)]
          : []),
        "",
        "The result:",
        list(after) || "(nothing rendered)",
      ].join("\n"),
    ),
    section("Criteria", scenario.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")),
    "Answer with only this JSON object, one entry per criterion, in order:",
    '{"criteria": [{"n": 1, "pass": true, "why": "<one sentence>"}]}',
  ].join("\n");
}

/**
 * The share of criteria the judge passed. A criterion it did not answer is
 * failed, and a reply without the JSON object scores 0.
 */
export function parseRubric(reply: unknown, criteria: number): JudgeResult {
  const raw = typeof reply === "string" ? reply : JSON.stringify(reply);
  const failed = { score: 0, metadata: { rationale: `unreadable verdict: ${raw}` } };
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) return failed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return failed;
  }
  const answers = (parsed as { criteria?: unknown }).criteria;
  if (!Array.isArray(answers)) return failed;
  const results = Array.from({ length: criteria }, (_, i) => {
    const answer = answers.find((a: { n?: unknown }) => a?.n === i + 1) as
      { pass?: unknown; why?: unknown } | undefined;
    return {
      n: i + 1,
      pass: answer?.pass === true,
      why: typeof answer?.why === "string" ? answer.why : "not answered",
    };
  });
  const missed = results.filter((r) => !r.pass);
  return {
    score: (criteria - missed.length) / criteria,
    metadata: {
      rationale: missed.map((r) => `${r.n}: ${r.why}`).join("; ") || "every criterion passed",
      criteria: results,
    },
  };
}

const scenarioOf = (output: CaseOutput) => SCENARIOS.find((s) => s.id === output.scenario)!;

/**
 * A model reads the case and the rendered PNGs and passes or fails each of
 * the scenario's criteria. Needs the suite's judgeHarness.
 */
export const Rubric = createJudge<Ctx>("Rubric", async ({ output, runJudge }) => {
  if (!runJudge) throw new Error("Rubric needs a judgeHarness on the suite");
  const scenario = scenarioOf(output);
  const reply = await runJudge({
    system: JUDGE_SYSTEM,
    prompt: rubricPrompt(scenario, output),
    responseFormat: { type: "json" },
  });
  return parseRubric(reply, scenario.criteria.length);
});
