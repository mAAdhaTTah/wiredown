import { readdir, readFile, stat } from "node:fs/promises";
import { join, matchesGlob, relative, resolve } from "node:path";
import { checkSource, formatChecked } from "./check";
import type { CheckedFile } from "./check";
import { repoOrVault } from "./embeds";
import { formatLinted, lintFlowFile } from "./flow";
import type { LintedFlow } from "./flow";
import { CommandError, fileOp, json, readSource, UsageError } from "./output";
import type { Result } from "./output";

export interface LintOptions {
  json?: boolean;
  /**
   * Globs, matched against paths relative to the working directory, to skip,
   * as well as those the config file lists.
   */
  exclude?: string[];
}

/** A path that cannot be read is a usage error: exit 2. */
const readable = <T>(path: string, op: Promise<T>) =>
  fileOp(`cannot read ${path}`, op).catch((error: unknown) => {
    throw error instanceof CommandError ? new UsageError(error.message) : error;
  });

/** The config file `lint` reads from the repository's root, else the vault's. */
const CONFIG_FILE = ".wiredownrc.json";

/** Globs to skip, matched against paths relative to `dir`. */
interface Excludes {
  dir: string;
  globs: string[];
}

/**
 * The `exclude` globs of the config file in the git repository's root above
 * the working directory, else the Obsidian vault's; none without that file.
 * A config file that is not `{ "exclude"?: string[] }` is a usage error.
 */
async function configExcludes(): Promise<Excludes | undefined> {
  const dir = await repoOrVault(process.cwd());
  if (dir === undefined) return undefined;
  const file = join(dir, CONFIG_FILE);
  const shown = relative(".", file);
  if (!(await stat(file).catch(() => undefined))) return undefined;
  const text = await readable(shown, readFile(file, "utf8"));
  const invalid = (problem: string) => new UsageError(`${shown}: ${problem}`);
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    throw invalid("it is not valid JSON");
  }
  if (typeof config !== "object" || config === null || Array.isArray(config))
    throw invalid("it must hold a JSON object");
  const unknown = Object.keys(config).find((key) => key !== "exclude");
  if (unknown !== undefined)
    throw invalid(`unknown setting "${unknown}" (the only setting is "exclude")`);
  const { exclude = [] } = config as { exclude?: unknown };
  if (!Array.isArray(exclude) || exclude.some((glob) => typeof glob !== "string"))
    throw invalid('"exclude" must be a list of globs');
  return { dir, globs: exclude as string[] };
}

/**
 * Markdown files under each path, skipping node_modules, dot-directories
 * and paths an exclude glob matches (an excluded directory is not walked).
 */
async function files(paths: string[], excludes: Excludes[]): Promise<string[]> {
  const excluded = (path: string) =>
    excludes.some(({ dir, globs }) => {
      const from = relative(dir, resolve(path));
      return globs.some((glob) => matchesGlob(from, glob));
    });
  async function walk(dir: string): Promise<string[]> {
    const entries = await readable(dir, readdir(dir, { withFileTypes: true }));
    const out: string[] = [];
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = join(dir, e.name);
      if (excluded(path)) continue;
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && !e.name.startsWith(".")) out.push(...(await walk(path)));
      } else if (e.isFile() && e.name.endsWith(".md")) out.push(path);
    }
    return out;
  }
  const out: string[] = [];
  for (const path of paths) {
    if (excluded(path)) continue;
    const info = await readable(path, stat(path));
    out.push(...(info.isDirectory() ? await walk(path) : [path]));
  }
  return [...new Set(out)];
}

/**
 * The CI check: `check` on every other Markdown file (one with no wiredown
 * block gets `check`'s warning) and `flow lint` on every `*.excalidraw.md`,
 * in one report. Skips what `options.exclude` or the config file's `exclude`
 * matches. Exit 1 on any screen error or flow finding; screen warnings
 * don't fail.
 */
export async function lint(paths: string[], options: LintOptions = {}): Promise<Result> {
  const screens: CheckedFile[] = [];
  const flows: LintedFlow[] = [];
  const config = await configExcludes();
  const excludes = [
    { dir: process.cwd(), globs: options.exclude ?? [] },
    ...(config ? [config] : []),
  ];
  for (const file of await files(paths.length ? paths : ["."], excludes)) {
    if (file.endsWith(".excalidraw.md")) flows.push(await lintFlowFile(file));
    else screens.push(checkSource(file, await readSource(file)));
  }
  const failed = screens.some((s) => s.errors.length) || flows.some((f) => f.findings.length);
  const exitCode = failed ? 1 : 0;
  if (options.json) return { exitCode, stdout: json({ screens, flows }), stderr: "" };
  const report = formatChecked(screens) + formatLinted(flows);
  return { exitCode, stdout: report || "no screens or flows found\n", stderr: "" };
}
