import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Scenario } from "./scenarios";
import type { Workspace } from "./workspace";

/** A required flow at the end of a case. */
export type FlowCheck = {
  file: string;
  exists: boolean;
  /** Required screens no frame embeds. */
  missing: string[];
  /** Nodes and a person's elements of the starting drawing that are gone. */
  lost: string[];
  /** The rendered PNG, or null when rendering failed. */
  png: string | null;
  /** The drawing as lines: its nodes, arrows, overlays and notes. */
  structure: string[];
};

/** What the CLI says about the workspace at the end of a case. */
export type Checks = {
  /** `wiredown lint .` exits 0: no screen error and no flow finding. */
  lintClean: boolean;
  /** Its errors and findings, as lines. */
  findings: string[];
  /** Its warnings, as lines; they don't fail lint. */
  warnings: string[];
  /** Required block ids screens.md lacks. */
  missingScreens: string[];
  flows: FlowCheck[];
  /** PNGs of the screens that render. */
  screenPngs: string[];
};

/** The drawings a case starts with: what must survive, and how they looked. */
export type Start = {
  /** Per flow file, the element ids that must still be there at the end. */
  kept: Record<string, Record<string, string>>;
  /** PNGs of the flows that rendered. */
  pngs: string[];
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The elements of a flow file's drawing; none when it has no readable one. */
function elements(markdown: string): Record<string, unknown>[] {
  const json = /^## Drawing\n```json\n([\s\S]*?)\n```/m.exec(markdown)?.[1];
  try {
    const drawing: unknown = JSON.parse(json ?? "");
    return isRecord(drawing) && Array.isArray(drawing.elements)
      ? drawing.elements.filter((e) => isRecord(e) && e.isDeleted !== true)
      : [];
  } catch {
    return [];
  }
}

/** What wiredown recorded about an element it made. */
const made = (element: Record<string, unknown>): Record<string, unknown> | undefined =>
  isRecord(element.customData) && isRecord(element.customData.wiredown)
    ? element.customData.wiredown
    : undefined;

export interface Flow {
  /** Screen ids its frames embed. */
  screens: string[];
  /** Ids of its nodes and of elements a person drew, each with a name for messages. */
  kept: Record<string, string>;
  /** One line per node, arrow, overlay, note and hand-drawn element. */
  structure: string[];
}

/** A flow file's drawing, read from the data wiredown keeps on its elements. */
export function readFlow(markdown: string): Flow {
  const all = elements(markdown);
  // an arrow's label and a decision's question are text bound to them
  const bound = new Map(
    all.filter((e) => e.type === "text").map((e) => [e.containerId, `"${String(e.text)}"`]),
  );
  const flow: Flow = { screens: [], kept: {}, structure: [] };
  for (const element of all) {
    const id = String(element.id);
    const w = made(element);
    if (!w) {
      if (element.containerId) continue;
      flow.kept[id] = `a hand-drawn ${String(element.type)}`;
      flow.structure.push(`hand-drawn ${String(element.type)}`);
    } else if (w.role === "screen") {
      flow.screens.push(String(w.screen));
      flow.kept[id] = String(w.frame);
      flow.structure.push(`${w.frame} screen ${w.screen}`);
    } else if (w.role === "decision") {
      flow.kept[id] = String(w.node);
      flow.structure.push(`${w.node} decision ${bound.get(id) ?? ""}`.trim());
    } else if (w.role === "arrow") {
      flow.structure.push(`arrow ${w.from} -> ${w.to} ${bound.get(id) ?? "(no label)"}`);
    } else if (w.role === "highlight") {
      flow.structure.push(`highlight ${w.frame} #${w.target}`);
    } else if (w.role === "mark") {
      flow.structure.push(`mark ${w.frame} #${w.target} "${w.label}"`);
    } else if (w.role === "note") {
      flow.structure.push(`note ${w.node} "${String(element.text)}"`);
    }
  }
  return flow;
}

const read = (file: string) => readFile(file, "utf8").catch(() => undefined);

const isFile = (file: string) =>
  stat(file).then(
    (s) => s.isFile(),
    () => false,
  );

/** Render a flow to `<dir>/<name>.png`; null when it does not render. */
async function renderFlow(workspace: Workspace, file: string, dir: string) {
  const png = join(dir, basename(file).replace(/\.excalidraw\.md$/, ".png"));
  await workspace.wiredown(["render", file, "--format", "png", "--scale", "1", "--out", dir]);
  return (await isFile(png)) ? png : null;
}

/** Before the agent starts: the scenario's flows that exist already. */
export async function readStart(
  workspace: Workspace,
  scenario: Scenario,
  caseDir: string,
): Promise<Start> {
  const start: Start = { kept: {}, pngs: [] };
  for (const file of Object.keys(scenario.flows)) {
    const markdown = await read(join(workspace.dir, file));
    if (markdown === undefined) continue;
    start.kept[file] = readFlow(markdown).kept;
    const png = await renderFlow(workspace, file, join(caseDir, "before"));
    if (png) start.pngs.push(png);
  }
  return start;
}

interface LintReport {
  screens?: {
    file: string;
    screens: { id?: string }[];
    errors: { line: number; message: string }[];
    warnings: { line: number; message: string }[];
  }[];
  flows?: { file: string; findings: { frame?: string; message: string }[] }[];
}

/**
 * After the agent: lint the workspace, look for the required screens and
 * flows, render them into `caseDir` and keep a copy of the files there.
 */
export async function inspect(
  workspace: Workspace,
  scenario: Scenario,
  caseDir: string,
  start: Start,
): Promise<Checks> {
  const lint = await workspace.wiredown(["lint", ".", "--json"]);
  let report: LintReport = {};
  try {
    report = JSON.parse(lint.stdout) as LintReport;
  } catch {
    // a usage error has no report; its message is the finding
  }
  const lines = (level: "errors" | "warnings") =>
    (report.screens ?? []).flatMap((f) =>
      f[level].map((d) => `${f.file}:${d.line}: ${level.slice(0, -1)}: ${d.message}`),
    );
  const findings = [
    ...lines("errors"),
    ...(report.flows ?? []).flatMap((f) =>
      f.findings.map((d) => `${f.file}: ${d.frame ? `${d.frame}: ` : ""}${d.message}`),
    ),
  ];
  if (lint.exitCode !== 0 && !findings.length) findings.push(lint.stderr.trim() || "lint failed");

  const ids = (report.screens ?? [])
    .filter((f) => f.file === "screens.md")
    .flatMap((f) => f.screens.map((s) => s.id));
  const keep = async (file: string) => {
    if (!(await isFile(join(workspace.dir, file)))) return;
    await mkdir(dirname(join(caseDir, file)), { recursive: true });
    await copyFile(join(workspace.dir, file), join(caseDir, file));
  };
  await keep("screens.md");

  const flows: FlowCheck[] = [];
  for (const [file, screens] of Object.entries(scenario.flows)) {
    const markdown = await read(join(workspace.dir, file));
    const flow = readFlow(markdown ?? "");
    await keep(file);
    flows.push({
      file,
      exists: markdown !== undefined,
      missing: screens.filter((id) => !flow.screens.includes(id)),
      lost: Object.entries(start.kept[file] ?? {})
        .filter(([id]) => !(id in flow.kept))
        .map(([, name]) => name),
      png: markdown === undefined ? null : await renderFlow(workspace, file, caseDir),
      structure: flow.structure,
    });
  }

  const out = join(caseDir, "screens");
  await workspace.wiredown(["render", "screens.md", "--format", "png", "--out", out]);
  const screenPngs: string[] = [];
  for (const id of ids) {
    if (id !== undefined && (await isFile(join(out, `${id}.png`)))) {
      screenPngs.push(join(out, `${id}.png`));
    }
  }

  return {
    lintClean: lint.exitCode === 0,
    findings,
    warnings: lines("warnings"),
    missingScreens: scenario.screens.filter((id) => !ids.includes(id)),
    flows,
    screenPngs,
  };
}
