import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspect, readStart } from "./checks";
import type { Checks } from "./checks";
import type { ToolCall, Usage } from "./claude";
import type { Scenario } from "./scenarios";
import { createWorkspace } from "./workspace";
import type { Workspace } from "./workspace";

/** What the agent did in the workspace. */
export interface Solution {
  /** The final reply. */
  reply: string;
  calls: ToolCall[];
  /** Skills the session loaded. */
  skills: string[];
  usage?: Usage;
}

/** Does a scenario's task in its workspace. */
export type Solve = (workspace: Workspace, scenario: Scenario) => Promise<Solution>;

export interface CaseInput {
  scenario: string;
  /** Names the case's directory in the run's results. */
  label: string;
}

/** A tool call, cut down to what a reader needs. */
export type Command = {
  tool: string;
  /** Bash's command, a file tool's path, the skill's name. */
  input: string;
  /** The start of the tool's answer. */
  output: string;
  failed: boolean;
};

/** One case's result: what the agent did and what the CLI says about it. */
export type CaseOutput = {
  scenario: string;
  reply: string;
  /** The session had the wiredown skill installed and loaded. */
  skillLoaded: boolean;
  commands: Command[];
  failedCommands: number;
  budget: number;
  checks: Checks;
  /** `git diff --stat` of everything the case changed. */
  changed: string;
  /** The diff of the text files; drawings and images are left out. */
  diff: string;
  /** PNGs of the flows the case started with. */
  before: string[];
  /** Where the case's files and PNGs are kept. */
  caseDir: string;
  wallMs: number;
};

const OUTPUT_SHOWN = 600;

const text = (value: unknown) => (typeof value === "string" ? value : "");

function command({ tool, input, output, isError }: ToolCall): Command {
  const shown =
    text(input.command) || text(input.file_path) || text(input.skill) || JSON.stringify(input);
  return {
    tool,
    input: shown,
    output: output.length > OUTPUT_SHOWN ? output.slice(0, OUTPUT_SHOWN) + " […]" : output,
    failed: isError,
  };
}

/**
 * Run one case: make the scenario's workspace, let `solve` work in it, then
 * check and render the result into `caseDir`. The workspace is removed.
 */
export async function runCase(
  scenario: Scenario,
  solve: Solve,
  caseDir: string,
): Promise<{ output: CaseOutput; solution: Solution }> {
  const workspace = await createWorkspace(scenario);
  try {
    await mkdir(caseDir, { recursive: true });
    const start = await readStart(workspace, scenario, caseDir);
    const started = Date.now();
    const solution = await solve(workspace, scenario);
    const wallMs = Date.now() - started;
    const checks = await inspect(workspace, scenario, caseDir, start);
    await workspace.git(["add", "--all"]);
    const changed = await workspace.git(["diff", "--cached", "--stat"]);
    const diff = await workspace.git([
      "diff",
      "--cached",
      "--",
      ".",
      ":(exclude)*.excalidraw.md",
      ":(exclude)*.png",
      ":(exclude)*.svg",
    ]);
    await writeFile(join(caseDir, "changes.diff"), diff);
    const commands = solution.calls.map(command);
    return {
      solution,
      output: {
        scenario: scenario.id,
        reply: solution.reply,
        skillLoaded: solution.skills.includes("wiredown"),
        commands,
        failedCommands: commands.filter((c) => c.failed).length,
        budget: scenario.budget,
        checks,
        changed,
        diff,
        before: start.pngs,
        caseDir,
        wallMs,
      },
    };
  } finally {
    await workspace.cleanup();
  }
}
