import { describe, expect, it } from "vitest";
import type { CaseOutput } from "../src/case";
import {
  Efficiency,
  FlowsSound,
  LintClean,
  parseRubric,
  rubricPrompt,
  ScreensPresent,
} from "../src/judges";
import { SCENARIOS } from "../src/scenarios";

const scenario = SCENARIOS.find((s) => s.id === "fix-flow-lint")!;

const output = (changes: Partial<CaseOutput> = {}): CaseOutput => ({
  scenario: scenario.id,
  reply: "I refreshed the flow.",
  skillLoaded: true,
  commands: [
    { tool: "Bash", input: "wiredown flow lint f.excalidraw.md", output: "1 error", failed: true },
    { tool: "Bash", input: "wiredown flow refresh f.excalidraw.md", output: "", failed: false },
  ],
  failedCommands: 1,
  budget: 4,
  checks: {
    lintClean: true,
    findings: [],
    warnings: ["brief.md:1: warning: no wiredown blocks"],
    missingScreens: [],
    flows: [
      {
        file: "flows/reset.excalidraw.md",
        exists: true,
        missing: [],
        lost: [],
        png: "/run/case/reset.png",
        structure: ["F1 screen sign-in", 'arrow F1 -> F2 "Forgot password?"'],
      },
    ],
    screenPngs: ["/run/case/screens/sign-in.png"],
  },
  changed: " flows/reset.excalidraw.md | 10 +-",
  diff: "",
  before: ["/run/case/before/reset.png"],
  caseDir: "/run/case",
  wallMs: 1200,
  ...changes,
});

const checks = (changes: Partial<CaseOutput["checks"]>) =>
  output({ checks: { ...output().checks, ...changes } });

// the judges read only the output
const assess = (judge: typeof LintClean, of: CaseOutput): ReturnType<typeof LintClean.assess> =>
  judge.assess({ output: of } as Parameters<typeof LintClean.assess>[0]);

describe("the hard checks", () => {
  it("pass a clean case", async () => {
    for (const judge of [LintClean, ScreensPresent, FlowsSound]) {
      expect((await assess(judge, output())).score).toBe(1);
    }
  });

  it("LintClean fails on a finding and names it", async () => {
    const result = await assess(
      LintClean,
      checks({ lintClean: false, findings: ["flows/reset.excalidraw.md: F2: overlaps F1"] }),
    );
    expect(result).toMatchObject({ score: 0, metadata: { rationale: /F2: overlaps F1/ } });
  });

  it("ScreensPresent fails on a missing screen", async () => {
    const result = await assess(ScreensPresent, checks({ missingScreens: ["reset-sent"] }));
    expect(result).toMatchObject({
      score: 0,
      metadata: { rationale: "screens.md has no ^reset-sent" },
    });
  });

  it.each([
    [{ exists: false }, /does not exist/],
    [{ missing: ["reset-sent"] }, /no frame for \^reset-sent/],
    [{ lost: ["F2"] }, /lost F2 of the drawing it started as/],
    [{ png: null }, /does not render/],
  ])("FlowsSound fails on %o", async (change, rationale) => {
    const [flow] = output().checks.flows;
    const result = await assess(FlowsSound, checks({ flows: [{ ...flow, ...change }] }));
    expect(result).toMatchObject({ score: 0, metadata: { rationale } });
  });

  it("FlowsSound passes a scenario without flows", async () => {
    expect((await assess(FlowsSound, checks({ flows: [] }))).score).toBe(1);
  });
});

describe("Efficiency", () => {
  it("is 1 within the budget and falls in proportion beyond it", async () => {
    expect((await assess(Efficiency, output())).score).toBe(1);
    const result = await assess(Efficiency, output({ budget: 1 }));
    expect(result).toMatchObject({ score: 0.5, metadata: { toolCalls: 2, failedCommands: 1 } });
  });
});

describe("rubricPrompt", () => {
  const prompt = rubricPrompt(scenario, output());

  it("gives the judge the task, the commands, the drawing, the images and the criteria", () => {
    expect(prompt).toContain(scenario.task);
    expect(prompt).toContain("1. Bash: wiredown flow lint f.excalidraw.md\n   FAILED: 1 error");
    expect(prompt).toContain("2. Bash: wiredown flow refresh f.excalidraw.md\n");
    expect(prompt).toContain('- arrow F1 -> F2 "Forgot password?"');
    expect(prompt).toContain("- brief.md:1: warning: no wiredown blocks");
    expect(prompt).toContain("before the agent started:\n- /run/case/before/reset.png");
    expect(prompt).toContain("- /run/case/reset.png\n- /run/case/screens/sign-in.png");
    scenario.criteria.forEach((c, i) => expect(prompt).toContain(`${i + 1}. ${c}`));
  });

  it("says when a flow is missing", () => {
    const [flow] = output().checks.flows;
    const missing = checks({ flows: [{ ...flow, exists: false, png: null, structure: [] }] });
    expect(rubricPrompt(scenario, missing)).toContain("The file does not exist.");
  });
});

describe("parseRubric", () => {
  const verdict = (criteria: unknown) => JSON.stringify({ criteria });

  it("scores the share of criteria passed and names the ones missed", () => {
    const result = parseRubric(
      "Here is my verdict:\n" +
        verdict([
          { n: 1, pass: true, why: "kept" },
          { n: 2, pass: false, why: "the note is gone" },
          { n: 3, pass: true, why: "said so" },
          { n: 4, pass: true, why: "no overlap" },
        ]),
      4,
    );
    expect(result.score).toBe(0.75);
    expect(result.metadata?.rationale).toBe("2: the note is gone");
  });

  it("fails a criterion the judge did not answer", () => {
    const result = parseRubric(verdict([{ n: 1, pass: true, why: "ok" }]), 2);
    expect(result).toMatchObject({ score: 0.5, metadata: { rationale: "2: not answered" } });
  });

  it("passes only a literal true", () => {
    expect(parseRubric(verdict([{ n: 1, pass: "yes" }]), 1).score).toBe(0);
  });

  it.each(["no json here", '{"criteria": ', '{"score": 1}', 42])(
    "scores an unreadable verdict 0: %s",
    (reply) => {
      expect(parseRubric(reply, 3)).toMatchObject({
        score: 0,
        metadata: { rationale: /^unreadable verdict/ },
      });
    },
  );
});
