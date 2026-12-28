import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepared, runCase } from "../src/case";
import type { CaseOutput } from "../src/case";
import { SCENARIOS } from "../src/scenarios";
import { createWorkspace } from "../src/workspace";

// These run the built CLI (packages/cli/dist), as the evals do, and no model.
const results = mkdtempSync(join(tmpdir(), "wiredown-eval-results-"));
afterAll(() => rmSync(results, { recursive: true, force: true }));

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;
const caseDir = (name: string) => join(results, name);
const withSolutions = SCENARIOS.filter((s) => s.reference && s.degraded);

// Every case the tests below read, run once and side by side: a case takes
// seconds, most of them rendering.
const cases: Record<string, CaseOutput> = {};
beforeAll(async () => {
  const run = async (id: string, kind: "nothing" | "reference" | "degraded") => {
    const s = scenario(id);
    const solve =
      kind === "nothing"
        ? prepared([], "I did nothing.")
        : prepared(s[kind]!.steps, s[kind]!.reply);
    cases[`${id}-${kind}`] = (await runCase(s, solve, caseDir(`${id}-${kind}`))).output;
  };
  await Promise.all([
    ...SCENARIOS.map((s) => run(s.id, "nothing")),
    ...withSolutions.flatMap((s) => [run(s.id, "reference"), run(s.id, "degraded")]),
  ]);
}, 120_000);

describe("a workspace", () => {
  it("is a committed project with the skill installed and the built CLI on PATH", async () => {
    const workspace = await createWorkspace(scenario("fix-flow-lint"));
    try {
      expect(existsSync(join(workspace.dir, ".claude/skills/wiredown/SKILL.md"))).toBe(true);
      expect((await workspace.wiredown(["--version"])).exitCode).toBe(0);
      expect(await workspace.git(["status", "--porcelain"])).toBe("");
      expect(await workspace.git(["ls-files", "flows"])).toBe("flows/reset.excalidraw.md\n");
    } finally {
      await workspace.cleanup();
    }
    expect(existsSync(workspace.dir)).toBe(false);
  });

  it("fails on a start step that does not work", async () => {
    const broken = { ...scenario("fix-flow-lint"), start: [{ run: ["flow", "nope"] }] };
    await expect(createWorkspace(broken)).rejects.toThrow(/wiredown flow nope failed/);
  });
});

describe("the scenarios", () => {
  it("have ids that name their fixture folder, and criteria", () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS) expect(s.criteria.length, s.id).toBeGreaterThanOrEqual(4);
  });

  it.each(SCENARIOS.map((s) => s.id))("%s is not solved by doing nothing", (id) => {
    const { checks } = cases[`${id}-nothing`];
    const sound =
      checks.lintClean &&
      !checks.missingScreens.length &&
      checks.flows.every((f) => f.exists && !f.missing.length);
    expect(sound).toBe(false);
  });

  it("fix-check-errors starts with the findings its criteria name", () => {
    const { checks } = cases["fix-check-errors-nothing"];
    const all = [...checks.findings, ...checks.warnings].join("\n");
    for (const part of ['unknown component "buton"', "{inf} is not an icon", "not in Excalifont"]) {
      expect(all).toContain(part);
    }
    expect(checks.missingScreens).toEqual(["refund-order"]);
  });

  it("fix-flow-lint starts with a stale frame, a stale highlight and a mark on a removed button", () => {
    const output = cases["fix-flow-lint-nothing"];
    expect(output.checks.findings.map((f) => f.replace(/ with ".*/, ""))).toEqual([
      "flows/reset.excalidraw.md: F1: stale embed size: 356x311, but ^sign-in now needs 773x399",
      "flows/reset.excalidraw.md: F1: stale overlay: highlight #forgot is not on #forgot",
      "flows/reset.excalidraw.md: F2: mark ? #cancel: ^reset-request has no #cancel any more; remove it",
    ]);
    expect(output.before).toEqual([join(caseDir("fix-flow-lint-nothing"), "before", "reset.png")]);
  });
});

describe("a prepared solution", () => {
  it.each(withSolutions.map((s) => [s.id, s] as const))(
    "%s: the reference passes every hard check and is kept in the case's directory",
    (id, s) => {
      const dir = caseDir(`${id}-reference`);
      const output = cases[`${id}-reference`];
      expect(output.checks).toMatchObject({ lintClean: true, findings: [], missingScreens: [] });
      for (const flow of output.checks.flows) {
        expect(flow).toMatchObject({ exists: true, missing: [], lost: [] });
        expect(flow.png && existsSync(flow.png)).toBe(true);
        expect(existsSync(join(dir, flow.file))).toBe(true);
      }
      expect(output.checks.screenPngs).toHaveLength(s.screens.length);
      expect(output.commands).toHaveLength(s.reference!.steps.length);
      expect(output.changed).toContain(".excalidraw.md");
      // drawings stay out of the diff the judge reads
      expect(readFileSync(join(dir, "changes.diff"), "utf8")).not.toContain("excalidraw.md");
    },
  );

  it.each(withSolutions.map((s) => s.id))(
    "%s: the degraded one lints clean, so only the judge can fail its content",
    (id) => {
      expect(cases[`${id}-degraded`].checks.lintClean).toBe(true);
    },
  );

  it("reads the reference flow's structure", () => {
    expect(cases["flow-from-screens-reference"].checks.flows[0].structure).toEqual(
      expect.arrayContaining([
        "F1 screen contacts",
        'D1 decision "All rows valid?"',
        'arrow D1 -> F5 "No"',
        'arrow F5 -> F3 "Back to mapping"',
        "highlight F5 #back",
      ]),
    );
  });

  it("a flow made again loses the nodes it started with", () => {
    const [flow] = cases["fix-flow-lint-degraded"].checks.flows;
    expect(flow.lost).toEqual(["F1", "F2", "F3"]);
    expect(flow.structure).not.toContain('note F3 "The link expires after 30 minutes"');
    expect(cases["fix-flow-lint-reference"].checks.flows[0].structure).toContain(
      'note F3 "The link expires after 30 minutes"',
    );
  });
});
