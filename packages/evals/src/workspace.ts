import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { CLI, FIXTURES } from "./paths";
import type { Scenario, Step } from "./scenarios";

export interface Ran {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface Workspace {
  /** The agent's working directory: a git repository holding the scenario's files. */
  dir: string;
  /** The environment whose PATH has the built `wiredown` first. */
  env: NodeJS.ProcessEnv;
  /** Run `wiredown` in the workspace. */
  wiredown(args: string[]): Promise<Ran>;
  /** Run `git` in the workspace; a failure throws. */
  git(args: string[]): Promise<string>;
  /** Apply steps; a `wiredown` command that fails throws. */
  apply(steps: Step[]): Promise<void>;
  cleanup(): Promise<void>;
}

function run(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<Ran>((resolve, reject) => {
    execFile(file, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      // a non-zero exit is a result; only a command that can't run is thrown
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ exitCode: error ? Number(error.code) : 0, stdout, stderr });
    });
  });
}

/**
 * A temporary project for one case, as an agent would find it: the
 * scenario's files, the built CLI on PATH as `wiredown`, the skill installed
 * with `wiredown skill`, and everything committed, so that `git diff` shows
 * what the agent changed.
 */
export async function createWorkspace(scenario: Scenario): Promise<Workspace> {
  const root = await mkdtemp(join(tmpdir(), "wiredown-eval-"));
  const dir = join(root, "project");
  const bin = join(root, "bin");
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH };
  const fixture = join(FIXTURES, scenario.id);

  const wiredown = (args: string[]) => run("wiredown", args, dir, env);
  const git = async (args: string[]) => {
    const identity = ["-c", "user.name=eval", "-c", "user.email=eval@example.com"];
    const ran = await run("git", [...identity, ...args], dir, env);
    if (ran.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${ran.stderr}`);
    return ran.stdout;
  };
  const apply = async (steps: Step[]) => {
    for (const step of steps) {
      if ("overlay" in step) await cp(join(fixture, step.overlay), dir, { recursive: true });
      else if ("delete" in step) await rm(join(dir, step.delete));
      else {
        const ran = await wiredown(step.run);
        if (ran.exitCode !== 0) {
          throw new Error(`wiredown ${step.run.join(" ")} failed: ${ran.stderr || ran.stdout}`);
        }
      }
    }
  };

  try {
    await mkdir(bin);
    await symlink(CLI, join(bin, "wiredown"));
    // `wiredown skill` links the skill from .claude only where .claude exists
    await mkdir(join(dir, ".claude"), { recursive: true });
    // a repository first: flow embeds are written from its root
    await git(["init", "--quiet"]);
    await apply([{ overlay: "workspace" }, { run: ["skill", "."] }, ...scenario.start]);
    await git(["add", "--all"]);
    await git(["commit", "--quiet", "--message", "start"]);
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
  return {
    dir,
    env,
    wiredown,
    git,
    apply,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}
