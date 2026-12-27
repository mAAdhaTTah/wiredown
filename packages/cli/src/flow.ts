import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { checkScreens, gridKeys, layoutScreen, nearest } from "@wiredown/core";
import type { SpecNode } from "@wiredown/core";
import {
  addDecision,
  addHighlight,
  addMark,
  addNote,
  addScreen,
  connect,
  FlowError,
  flowFrames,
  flowNodes,
  IMAGE_FILE,
  lintFlow,
  moveNode,
  newFlow,
  parseFlow,
  refreshFlow,
  removeFromFlow,
  replaceNote,
  retitle,
  screenElements,
  serializeFlow,
  styleScreens,
} from "@wiredown/excalidraw";
import type {
  ExcalidrawElementJson,
  Flow,
  FlowChange,
  Moved,
  MoveTo,
  Removed,
  ScreenLookup,
  ScreenRef,
} from "@wiredown/excalidraw";
import { embedRoot, frameEmbed, resolveEmbed, screensToEmbed } from "./embeds";
import type { EmbedResolution } from "./embeds";
import {
  CommandError,
  fileOp,
  formatFindings,
  json,
  plural,
  readSource,
  unknownScreen,
  UsageError,
} from "./output";
import type { Finding, Result } from "./output";
import { NewerFlowError, parseEditableFlow } from "./read-flow";
import { safeWrite } from "./safe-write";

export interface FlowOptions {
  screens?: string;
  title?: string;
  rightOf?: string;
  below?: string;
  to?: string;
  replace?: number;
  json?: boolean;
}
async function exists(path: string) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
export async function editFlow(
  command: "new" | "add-screen",
  file: string,
  ids: string[],
  options: FlowOptions = {},
): Promise<Result> {
  let findings: Finding[] = [];
  let findingFile = file;
  try {
    if (command === "new" && (await exists(file)))
      throw new CommandError(`flow already exists: ${file}`);
    const original =
      command === "new" ? "" : await fileOp(`cannot read ${file}`, readFile(file, "utf8"));
    const flow = command === "new" ? newFlow() : parseEditableFlow(original);
    const frames = [];
    let screensFileUpdated = false;
    let screensPath: string | undefined;
    let source = "";
    if (ids.length) {
      const embed = await screensToEmbed(file, options.screens!);
      const loaded = await loadScreens(embed.path);
      screensPath = loaded.path;
      source = loaded.source;
      for (const id of ids) {
        const { screen, errors } = loaded.screen(id);
        findings = errors;
        if (findings.length) {
          findingFile = screensPath;
          throw new CommandError(findings[0].message);
        }
        const rendered = screenElements(layoutScreen(screen!.tree));
        const title = options.title ?? screen!.heading ?? id;
        const frame = addScreen(flow, {
          screenId: id,
          title,
          path: embed.embedPath,
          size: { width: rendered.width, height: rendered.height },
          place: place(options),
        });
        const image = flowFrames(flow).find((f) => f.frame === frame)!.element;
        frames.push({ frame, screen: id, title, id: image.id, ...box(image) });
      }
    }
    // flow new scaffolds a path through the row: F1 -> F2 -> F3
    const arrows = [];
    if (command === "new")
      for (const [i, to] of frames.slice(1).entries()) {
        const from = frames[i].frame;
        arrows.push(arrowOf(flow, connect(flow, from, to.frame), from, to.frame, null));
      }
    const output = serializeFlow(flow);
    const styled = styleScreens(source);
    await fileOp(
      `cannot write ${file}`,
      command === "new"
        ? mkdir(dirname(file), { recursive: true }).then(() =>
            writeFile(file, output, { flag: "wx" }),
          )
        : safeWrite(file, original, output),
    );
    if (screensPath && styled !== source) {
      await fileOp(
        `cannot write the screens file ${screensPath}`,
        safeWrite(screensPath, source, styled),
      ).catch(async (error: unknown) => {
        // Take the flow edit back while the flow still holds our output. Best
        // effort, like safeWrite: a save between the check and the undo is lost.
        if (!(await readFile(file)).equals(Buffer.from(output)))
          throw new CommandError(
            `${error instanceof Error ? error.message : String(error)} Another program also changed ${file}, so it was left as it is, with the new frames.`,
          );
        if (command === "new") await rm(file);
        else await safeWrite(file, output, original);
        throw error;
      });
      screensFileUpdated = true;
    }
    return {
      exitCode: 0,
      stderr: "",
      stdout: options.json
        ? json({
            flow: file,
            frames,
            ...(command === "new" ? { arrows } : {}),
            screensFileUpdated,
          })
        : frames.map((f) => `${f.frame}  ${f.screen}  ${f.width}x${f.height}\n`).join("") +
          arrows.map(arrowLine).join(""),
    };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    if (!findings.length) findings = [{ message: (error as Error).message }];
    return {
      exitCode: 1,
      stdout: options.json
        ? json({
            flow: file,
            frames: [],
            ...(command === "new" ? { arrows: [] } : {}),
            screensFileUpdated: false,
            errors: findings,
          })
        : "",
      stderr: options.json
        ? ""
        : error instanceof NewerFlowError
          ? `${file}: ${error.message}\n`
          : formatFindings(findingFile, findings, []),
    };
  }
}

/** Load a screens file once, retaining only errors relevant to each selection. */
export async function loadScreens(path: string) {
  const source = await fileOp(`cannot read the screens file ${path}`, readFile(path, "utf8"));
  const checked = checkScreens(source);
  return {
    path,
    source,
    warnings: checked.warnings,
    screen(id: string) {
      const screen = checked.screens.find((s) => s.id === id);
      const errors = screen
        ? checked.errors.filter((e) => !e.screen || e.screen === id)
        : [
            unknownScreen(
              id,
              checked.screens.flatMap((s) => (s.id ? [s.id] : [])),
            ),
          ];
      return { screen, errors };
    },
  };
}

/**
 * Each screens file a flow's embeds name, resolved from the flow and read
 * once. `files` holds the loaded file each resolved embed path names;
 * `unresolved` holds each embed path that names no file, and why;
 * `paths` the path new embeds of each resolved one's file are written with;
 * `ambiguous` each embed path several files match.
 */
export async function embeddedScreens(file: string, flow: Flow) {
  const root = await embedRoot(file);
  const files = new Map<string, Awaited<ReturnType<typeof loadScreens>>>();
  const unresolved = new Map<string, string>();
  const paths = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const embed of flow.embeds.values()) {
    if (!embed.blockId || files.has(embed.path) || unresolved.has(embed.path)) continue;
    const found = await resolveEmbed(file, embed.path, root);
    if (!found.ok) {
      unresolved.set(embed.path, found.message);
      if (found.reason === "ambiguous") ambiguous.add(embed.path);
    } else {
      files.set(embed.path, await loadScreens(found.path));
      paths.set(embed.path, found.embedPath);
    }
  }
  return { files, unresolved, paths, ambiguous };
}

/**
 * Each image file a flow's embeds name whole (`[[pic.png]]`), resolved from
 * the flow as a screens file is: its path, or why there is none.
 */
export async function embeddedImages(file: string, flow: Flow) {
  const root = await embedRoot(file);
  const images = new Map<string, EmbedResolution>();
  for (const { path, blockId, heading } of flow.embeds.values())
    if (!blockId && !heading && IMAGE_FILE.test(path) && !images.has(path))
      images.set(path, await resolveEmbed(file, path, root));
  return images;
}

/** `fileEmbedProblem`'s lookup: why an image file from `embeddedImages` is unavailable. */
export const missingImage = (images: Map<string, EmbedResolution>) => (path: string) => {
  const found = images.get(path);
  return found?.ok ? undefined : (found?.message ?? "it was not resolved");
};

/**
 * An embed's screen from `embeddedScreens`, with the screens file it is in;
 * when it is unavailable, `message` says why as lint words it, and `errors`
 * holds the screens file's findings about it.
 */
export function embeddedScreen(
  { files, unresolved }: Awaited<ReturnType<typeof embeddedScreens>>,
  { path, blockId }: ScreenRef,
) {
  const loaded = files.get(path);
  if (!loaded) return { errors: [], message: unresolved.get(path) ?? "it was not resolved" };
  const { screen, errors } = loaded.screen(blockId);
  if (!errors.length) return { loaded, screen: screen!, errors };
  const message = screen
    ? `^${blockId} in ${loaded.path} has errors`
    : `${loaded.path} has no ^${blockId}`;
  return { loaded, errors, message };
}

/**
 * The screens lookup lint and refresh take: each screen laid out once.
 * `errors` collects, per screens file, why screens asked for are unavailable.
 */
async function screenLookup(file: string, flow: Flow) {
  const screens = await embeddedScreens(file, flow);
  const { unresolved, paths, ambiguous } = screens;
  const cache = new Map<string, ReturnType<ScreenLookup>>();
  const errors = new Map<string, Finding[]>();
  const state = (embed: ScreenRef): ReturnType<ScreenLookup> => {
    const found = embeddedScreen(screens, embed);
    if (found.message !== undefined) {
      if (found.loaded)
        errors.set(found.loaded.path, [...(errors.get(found.loaded.path) ?? []), ...found.errors]);
      return { ok: false, message: found.message };
    }
    const { width, height, boxes } = screenElements(layoutScreen(found.screen.tree));
    return { ok: true, screen: { width, height, boxes } };
  };
  const lookup: ScreenLookup = (embed) => {
    const key = `${embed.path}#^${embed.blockId}`;
    if (!cache.has(key)) cache.set(key, state(embed));
    return cache.get(key)!;
  };
  return { lookup, errors, unresolved, paths, ambiguous };
}

/** One flow's lint result, as `flow lint` and `lint` report it. */
export interface LintedFlow {
  file: string;
  findings: Finding[];
}
export async function lintFlowFile(file: string): Promise<LintedFlow> {
  const source = await readSource(file);
  try {
    const flow = parseFlow(source);
    const { lookup } = await screenLookup(file, flow);
    const images = await embeddedImages(file, flow);
    return { file, findings: lintFlow(flow, lookup, missingImage(images)) };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    return { file, findings: [{ message: error.message }] };
  }
}
/** Findings and a summary line per flow. */
export function formatLinted(results: LintedFlow[]): string {
  return results
    .map(
      (r) =>
        formatFindings(r.file, r.findings, []) +
        `${r.file}: ${plural(r.findings.length, "error")}\n`,
    )
    .join("");
}
/** Lint each flow against its screens; exit 1 if any has findings. Never writes. */
export async function lintFlows(files: string[], options: FlowOptions = {}): Promise<Result> {
  const results: LintedFlow[] = [];
  for (const file of files) results.push(await lintFlowFile(file));
  const exitCode = results.some((r) => r.findings.length) ? 1 : 0;
  return {
    exitCode,
    stdout: options.json ? json({ files: results }) : formatLinted(results),
    stderr: "",
  };
}

const sizeText = (s: { width?: number; height?: number }) => `${s.width ?? "?"}x${s.height ?? "?"}`;
function changeLine(c: FlowChange): string {
  if (c.kind === "embed") {
    const { link, image } = c;
    const same = link.from.width === link.to.width && link.from.height === link.to.height;
    return same
      ? `${c.frame}  image ${sizeText(image.from)} -> ${sizeText(image.to)}\n`
      : `${c.frame}  embed ${sizeText(link.from)} -> ${sizeText(link.to)}\n`;
  }
  if (c.kind === "label") return `${c.frame}  label moved\n`;
  if (c.kind === "group") return `${c.frame}  ${c.part} regrouped\n`;
  if (c.kind === "note") return `${c.frame}  note ${c.element} moved\n`;
  const what =
    c.kind === "arrow"
      ? `arrow ${c.from} -> ${c.to}`
      : c.kind === "mark"
        ? `mark ${c.label} #${c.target}`
        : `highlight #${c.target}`;
  const done = c.kind === "arrow" ? "re-routed" : "moved";
  return `${c.frame}  ${what} ${c.unresolved ? `unresolved: ${c.unresolved}` : done}\n`;
}

/**
 * Bring a flow up to date with its screens. Writes only if something
 * changed. A missing or invalid screen, or an embed whose screens file is
 * not found, is reported (exit 1); the other frames are still refreshed.
 */
export async function refreshFlowFile(file: string, options: FlowOptions = {}): Promise<Result> {
  try {
    const original = await fileOp(`cannot read ${file}`, readFile(file, "utf8"));
    const flow = parseEditableFlow(original);
    const { lookup, errors, unresolved: lost, paths, ambiguous } = await screenLookup(file, flow);
    // a frame whose embed several files match would be a guess: report it
    // and write nothing
    const guess = flowFrames(flow).some(({ element }) =>
      ambiguous.has(flow.embeds.get(String(element.fileId))?.path ?? ""),
    );
    const all = guess ? [] : refreshFlow(flow, lookup);
    const decompressed = flow.compressed && !guess;
    const changes = all.filter((c) => !("unresolved" in c && c.unresolved));
    // an embed refresh rewrites takes the path new embeds are written with
    for (const c of changes) {
      if (c.kind !== "embed") continue;
      const fileId = String(flow.elements.find((e) => e.id === c.element)!.fileId);
      const embed = flow.embeds.get(fileId)!;
      flow.embeds.set(fileId, { ...embed, path: paths.get(embed.path) ?? embed.path });
    }
    const unresolved = all.filter((c) => "unresolved" in c && c.unresolved);
    if (changes.length || decompressed)
      await fileOp(`cannot write ${file}`, safeWrite(file, original, serializeFlow(flow)));
    // each frame whose embed names no file, then each screens file's errors;
    // an error outside any screen affects every screen: report it once
    const reports: { file: string; findings: Finding[] }[] = [
      {
        file,
        findings: flowFrames(flow).flatMap(({ frame, element }) => {
          const embed = flow.embeds.get(String(element.fileId));
          const why = embed && lost.get(embed.path);
          return why
            ? [{ frame, message: `embeds [[${embed.path}#^${embed.blockId}]], but ${why}` }]
            : [];
        }),
      },
      ...[...errors].map(([path, found]) => {
        const seen = new Set<string>();
        const findings = found.filter((f) => {
          const key = JSON.stringify(f);
          return !seen.has(key) && !!seen.add(key);
        });
        return { file: path, findings };
      }),
    ];
    const found = reports.flatMap((r) => r.findings.map((f) => ({ file: r.file, ...f })));
    const exitCode = found.length ? 1 : 0;
    if (options.json)
      return {
        exitCode,
        stdout: json({
          flow: file,
          ...(decompressed ? { decompressed: true } : {}),
          changes,
          unresolved,
          ...(found.length ? { errors: found } : {}),
        }),
        stderr: "",
      };
    return {
      exitCode,
      stdout:
        (decompressed ? "rewrote compressed-json drawing as JSON\n" : "") +
        (all.length
          ? all.map(changeLine).join("")
          : decompressed || guess || exitCode
            ? ""
            : "up to date\n"),
      stderr: reports.map((r) => formatFindings(r.file, r.findings, [])).join(""),
    };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    const findings: Finding[] = [{ message: error.message }];
    return {
      exitCode: 1,
      stdout: options.json
        ? json({ flow: file, changes: [], unresolved: [], errors: findings })
        : "",
      stderr: options.json
        ? ""
        : error instanceof NewerFlowError
          ? `${file}: ${error.message}\n`
          : formatFindings(file, findings, []),
    };
  }
}

/** Why "grid|row key|column header" names no row or cell of a grid in the tree, if its grid exists. */
function addressError(tree: SpecNode, target: string): string | undefined {
  const [id, row, column, ...more] = target.split("|");
  if (row === undefined) return;
  const find = (node: SpecNode): SpecNode | undefined =>
    node.id === id ? node : node.children.map(find).find(Boolean);
  const grid = find(tree);
  if (!grid) return;
  if (grid.type !== "grid") return `#${id} is not a grid, so it has no rows or cells to name`;
  if (more.length) return `"#${target}" is not "#${id}|row key" or "#${id}|row key|column header"`;
  const keys = gridKeys(grid);
  const miss = (kind: string, all: string[], name: string, list: string) => {
    const hits = all.filter((k) => k === name).length;
    if (hits > 1) return `"${name}" matches ${hits} ${kind}s in the grid #${id}`;
    if (hits) return;
    const guess = nearest(name, all);
    return `no ${kind} "${name}" in the grid #${id} (${list}: ${all.filter(Boolean).join(", ") || "none"})${guess ? `; did you mean "${guess}"?` : ""}`;
  };
  return (
    miss("row", keys.rows, row, "row keys") ??
    (column === undefined ? undefined : miss("column", keys.columns, column, "column headers"))
  );
}

export async function editOverlay(
  command: "highlight" | "mark",
  file: string,
  args: string[],
  options: FlowOptions = {},
): Promise<Result> {
  let findings: Finding[] = [];
  let findingFile = file;
  try {
    const original = await fileOp(`cannot read ${file}`, readFile(file, "utf8"));
    const flow = parseEditableFlow(original);
    const [frame, targetArg, label] = args;
    const target = targetArg
      .replace(/^#/, "")
      .split("|")
      .map((part) => part.trim())
      .join("|");
    const { path, blockId: screen } = await frameEmbed(file, flow, frame);
    const loaded = await loadScreens(path);
    findingFile = loaded.path;
    const { screen: found, errors } = loaded.screen(screen);
    findings = errors;
    if (findings.length) throw new CommandError(findings[0].message);
    const rendered = screenElements(layoutScreen(found!.tree));
    const targetBox = rendered.boxes[target];
    if (!targetBox) {
      const address = addressError(found!.tree, target);
      if (address) throw new CommandError(`${address} on ^${screen}`);
      const ids = Object.keys(rendered.boxes).filter((id) => !id.includes("|"));
      const guess = nearest(target, ids);
      throw new CommandError(
        `no component "#${target}" on ^${screen} (ids: ${ids.map((id) => "#" + id).join(", ") || "none"})${guess ? `; did you mean "#${guess}"?` : ""}`,
      );
    }
    findingFile = file;
    const overlay = { target, box: targetBox, screen: rendered };
    const id =
      command === "highlight"
        ? addHighlight(flow, frame, overlay)
        : addMark(flow, frame, { ...overlay, label });
    const value = {
      id,
      frame,
      screen,
      target,
      ...(command === "mark"
        ? { label, textId: flow.elements.find((t) => t.containerId === id)!.id }
        : {}),
      ...box(elementById(flow, id)),
    };
    await fileOp(`cannot write ${file}`, safeWrite(file, original, serializeFlow(flow)));
    return {
      exitCode: 0,
      stderr: "",
      stdout: options.json
        ? json({ flow: file, [command]: value })
        : `${frame}  ${command}${command === "mark" ? " " + label : ""}  #${target}\n`,
    };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    if (!findings.length) findings = [{ message: (error as Error).message }];
    return {
      exitCode: 1,
      stdout: options.json ? json({ flow: file, [command]: null, errors: findings }) : "",
      stderr: options.json
        ? ""
        : error instanceof NewerFlowError
          ? `${file}: ${error.message}\n`
          : formatFindings(findingFile, findings, []),
    };
  }
}
/** An element's position and size in the drawing. */
const box = (e: ExcalidrawElementJson) => ({
  x: Number(e.x),
  y: Number(e.y),
  width: Number(e.width),
  height: Number(e.height),
});
const elementById = (flow: Flow, id: string) => flow.elements.find((e) => e.id === id)!;
type Arrow = ReturnType<typeof arrowOf>;
/** What the output reports for an arrow: its element id, ends, label and box. */
function arrowOf(flow: Flow, id: string, from: string, to: string, label: string | null) {
  return { id, from, to, label, ...box(elementById(flow, id)) };
}
const arrowLine = (a: Arrow) =>
  `${a.from} -> ${a.to}${a.label === null ? "" : `  ${JSON.stringify(a.label)}`}\n`;

/**
 * connect, note, title and decision: one change to an existing drawing, no
 * screens file needed. The drawing is written only if the change succeeds.
 */
export async function editNodes(
  command: "connect" | "note" | "title" | "decision",
  file: string,
  args: string[],
  options: FlowOptions = {},
): Promise<Result> {
  const key = command === "connect" ? "arrow" : command;
  try {
    const original = await fileOp(`cannot read ${file}`, readFile(file, "utf8"));
    const flow = parseEditableFlow(original);
    let value: Record<string, unknown>, line: string;
    if (command === "connect") {
      const [from, to] = args;
      const label = args[2] || undefined;
      const arrow = arrowOf(flow, connect(flow, from, to, { label }), from, to, label ?? null);
      [value, line] = [arrow, arrowLine(arrow)];
    } else if (command === "note") {
      const [node, text] = args;
      const id =
        options.replace === undefined
          ? addNote(flow, node, text)
          : replaceNote(flow, node, options.replace, text);
      const e = elementById(flow, id);
      value = { id, node, text: e.text, ...box(e) };
      line = `${node}  note ${id}${options.replace === undefined ? "" : " replaced"}\n`;
    } else if (command === "title") {
      const [frame, title] = args;
      const id = retitle(flow, frame, title);
      value = { frame, id, title, ...box(elementById(flow, id)) };
      line = `${frame}  title ${JSON.stringify(title)}\n`;
    } else {
      const node = addDecision(flow, { text: args[0], place: place(options) });
      const e = flowNodes(flow).find((n) => n.node === node)!.element;
      const label = flow.elements.find((t) => t.containerId === e.id)!;
      value = { node, id: e.id, text: label.text, ...box(e) };
      line = `${node}  ${e.width}x${e.height}\n`;
    }
    await fileOp(`cannot write ${file}`, safeWrite(file, original, serializeFlow(flow)));
    return {
      exitCode: 0,
      stderr: "",
      stdout: options.json ? json({ flow: file, [key]: value }) : line,
    };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    const findings: Finding[] = [{ message: (error as Error).message }];
    return {
      exitCode: 1,
      stdout: options.json ? json({ flow: file, [key]: null, errors: findings }) : "",
      stderr: options.json
        ? ""
        : error instanceof NewerFlowError
          ? `${file}: ${error.message}\n`
          : formatFindings(file, findings, []),
    };
  }
}
function removedLine(r: Removed): string {
  if (r.kind === "frame" || r.kind === "decision") {
    const parts = [
      r.kind,
      ...(r.notes ? [plural(r.notes, "note")] : []),
      ...(r.overlays ? [plural(r.overlays, "overlay")] : []),
      ...(r.arrows ? [plural(r.arrows, "arrow")] : []),
    ].join(", ");
    return r.copy
      ? `removed ${r.element}, one of the elements claiming ${r.node} (${parts})\n` +
          (r.labelLeft
            ? `left the label of ${r.node}, and any notes or overlays pasted with it: the copy has no group of its own; remove them by element id\n`
            : "")
      : `removed ${r.node} (${parts})\n`;
  }
  if (r.kind === "copy") {
    const more = r.elements.length - 1;
    return `removed ${r.element}, a copy of ${r.of}${more ? `, and ${plural(more, "element")} pasted with it` : ""}\n`;
  }
  if (r.kind === "arrow")
    return `removed ${r.arrows && r.arrows > 1 ? `${r.arrows} arrows` : "arrow"} ${r.from} -> ${r.to}\n`;
  if (r.kind === "highlight") return `removed highlight ${r.node} #${r.target}\n`;
  if (r.kind === "mark") return `removed mark ${r.node} #${r.target} ${r.label}\n`;
  if (r.kind === "note")
    return `removed ${r.notes && r.notes > 1 ? `${r.notes} notes` : `note ${r.element}`} on ${r.node}\n`;
  return `removed label ${r.element}${r.node ? ` of ${r.node}` : ""}\n`;
}
/** flow remove: every target is checked first; the drawing is written once, or not at all. */
export async function removeFlowItems(
  file: string,
  targets: string[],
  options: FlowOptions = {},
): Promise<Result> {
  try {
    const original = await fileOp(`cannot read ${file}`, readFile(file, "utf8"));
    const flow = parseEditableFlow(original);
    const { removed, unbound } = removeFromFlow(flow, targets);
    await fileOp(`cannot write ${file}`, safeWrite(file, original, serializeFlow(flow)));
    return {
      exitCode: 0,
      stderr: "",
      stdout: options.json
        ? json({
            flow: file,
            removed: removed.map((r) => ({
              ...r,
              elements: r.elements.map((id) => {
                const e = elementById(flow, id);
                return { id, type: e.type, ...(e.text ? { text: e.text } : {}), ...box(e) };
              }),
            })),
            unbound: unbound.map((u) => ({ ...u, ...box(elementById(flow, u.element)) })),
          })
        : removed.map(removedLine).join("") +
          unbound.map((u) => `unbound a hand-drawn arrow ${u.element} from ${u.from}\n`).join(""),
    };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    const findings: Finding[] = [{ message: error.message }];
    return {
      exitCode: 1,
      stdout: options.json ? json({ flow: file, removed: [], unbound: [], errors: findings }) : "",
      stderr: options.json
        ? ""
        : error instanceof NewerFlowError
          ? `${file}: ${error.message}\n`
          : formatFindings(file, findings, []),
    };
  }
}
function movedLine(m: Moved): string {
  const parts = [
    m.kind,
    ...(m.notes ? [plural(m.notes, "note")] : []),
    ...(m.overlays ? [plural(m.overlays, "overlay")] : []),
    ...(m.arrows ? [plural(m.arrows, "arrow")] : []),
  ].join(", ");
  return `moved ${m.node} to ${m.x},${m.y} (${parts})\n` + m.unresolved.map(changeLine).join("");
}
/** flow move: the node and what of ours belongs to it, written once, or not at all. */
export async function moveFlowNode(
  file: string,
  node: string,
  to: MoveTo,
  options: FlowOptions = {},
): Promise<Result> {
  try {
    const original = await fileOp(`cannot read ${file}`, readFile(file, "utf8"));
    const flow = parseEditableFlow(original);
    const moved = moveNode(flow, node, to);
    if (!moved.unchanged)
      await fileOp(`cannot write ${file}`, safeWrite(file, original, serializeFlow(flow)));
    const { changes, unresolved, ...value } = moved;
    return {
      exitCode: 0,
      stderr: "",
      stdout: options.json
        ? json({ flow: file, moved: value, changes, unresolved })
        : moved.unchanged
          ? `${node} is already at ${moved.x},${moved.y}\n`
          : movedLine(moved),
    };
  } catch (error) {
    if (!(error instanceof CommandError || error instanceof FlowError)) throw error;
    const findings: Finding[] = [{ message: error.message }];
    return {
      exitCode: 1,
      stdout: options.json
        ? json({ flow: file, moved: null, changes: [], unresolved: [], errors: findings })
        : "",
      stderr: options.json
        ? ""
        : error instanceof NewerFlowError
          ? `${file}: ${error.message}\n`
          : formatFindings(file, findings, []),
    };
  }
}
/** --to <x>,<y> as a top-left, else --right-of or --below. */
function moveTo(options: FlowOptions): MoveTo {
  if (!options.to) return place(options)!;
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(options.to);
  if (!m) throw new UsageError(`--to is <x>,<y>, such as 760,0, not "${options.to}"`);
  return { x: Number(m[1]), y: Number(m[2]) };
}
const place = (options: FlowOptions) =>
  options.rightOf
    ? { rightOf: options.rightOf }
    : options.below
      ? { below: options.below }
      : undefined;

/** Positionals each command takes after the file: [required, optional]. */
const ARITY = {
  refresh: [0, 0, "one file"],
  lint: [0, Infinity, "at least one file"],
  highlight: [2, 0, "a file, a frame and a component id or grid cell"],
  mark: [3, 0, "a file, a frame, a component id or grid cell, and a label"],
  new: [0, Infinity, "a file"],
  "add-screen": [1, 0, "a file and one screen id"],
  connect: [2, 1, "a file, two nodes and an optional label"],
  note: [2, 0, "a file, a node and the note's text"],
  title: [2, 0, "a file, a frame and the title's text"],
  decision: [1, 0, "a file and the decision's text"],
  remove: [1, Infinity, "a file and at least one thing to remove"],
  move: [1, 0, "a file and a node"],
} satisfies Record<string, [number, number, string]>;
type FlowCommand = keyof typeof ARITY;
const isFlowCommand = (command: string | undefined): command is FlowCommand =>
  Object.hasOwn(ARITY, command ?? "");

export function flowCommand(
  values: Record<string, string | boolean | string[] | undefined>,
  args: string[],
) {
  const [command, file, ...rest] = args;
  if (!isFlowCommand(command)) throw new UsageError(`flow needs ${Object.keys(ARITY).join(", ")}`);
  const arity = ARITY[command];
  if (!file || rest.length < arity[0] || rest.length > arity[0] + arity[1])
    throw new UsageError(`flow ${command} needs ${arity[2]}`);
  const worded = ["note", "title", "decision", "mark"].includes(command);
  if (worded && !rest.at(-1)?.trim()) throw new UsageError(`flow ${command} needs non-empty text`);
  if ((command === "new" || command === "add-screen") && rest.length && !values.screens)
    throw new UsageError(`flow ${command} needs --screens <screens.md> to embed screens from`);
  const placements = [values["right-of"], values.below, values.to].filter(Boolean).length;
  if (placements > 1) throw new UsageError("--right-of, --below and --to are mutually exclusive");
  const placed = command === "add-screen" || command === "decision" || command === "move";
  if (!placed && (values["right-of"] || values.below))
    throw new UsageError("placement options require add-screen, decision or move");
  if (command !== "move" && values.to) throw new UsageError("--to requires move");
  if (command === "move" && !placements)
    throw new UsageError("flow move needs --right-of <node>, --below <node> or --to <x>,<y>");
  const screens = command === "new" || command === "add-screen";
  if (command !== "add-screen" && values.title) throw new UsageError("--title requires add-screen");
  const replace = values.replace as string | undefined;
  if (command !== "note" && replace !== undefined) throw new UsageError("--replace requires note");
  if (replace !== undefined && !/^[1-9]\d*$/.test(replace))
    throw new UsageError(`--replace is a note's number, such as 2, not "${replace}"`);
  // other commands follow each frame's embed to its screens file
  if (!screens && values.screens) throw new UsageError("--screens requires new or add-screen");
  const options = {
    screens: values.screens as string | undefined,
    title: values.title as string | undefined,
    rightOf: values["right-of"] as string | undefined,
    below: values.below as string | undefined,
    to: values.to as string | undefined,
    replace: replace === undefined ? undefined : Number(replace),
    json: values.json === true,
  };
  if (command === "refresh") return refreshFlowFile(file, options);
  if (command === "lint") return lintFlows([file, ...rest], options);
  if (command === "highlight" || command === "mark")
    return editOverlay(command, file, rest, options);
  if (command === "remove") return removeFlowItems(file, rest, options);
  if (command === "move") return moveFlowNode(file, rest[0], moveTo(options), options);
  if (command === "connect" || command === "note" || command === "title" || command === "decision")
    return editNodes(command, file, rest, options);
  return editFlow(command, file, rest, options);
}
