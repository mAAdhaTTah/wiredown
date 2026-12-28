// flow lint and flow refresh: compare a flow with the current layout of the
// screens it embeds. Both are pure; the caller supplies the screens, looked
// up by the embed (its path and block id), so two screens files with the
// same block id are never confused.
import type { Box } from "@wiredown/core";
import type { ExcalidrawElementJson } from "./elements";
import { FlowError } from "./flow";
import type { EmbedLink, Flow } from "./flow";
import {
  arrowGeometry,
  badgeOf,
  centredOn,
  claimedNames,
  copyOf,
  crosses,
  embedSize,
  END_GAP,
  endOffsets,
  flowFrames,
  flowNodes,
  groupsOf,
  highlightBounds,
  identity,
  inPersonalGroup,
  markCentre,
  markTexts,
  newerDataVersion,
  noCorner,
  nodeAttachments,
  nodeParts,
  NOTE_GAP,
  overlayBox,
  pastedCopies,
  placeArrow,
  touch,
} from "./flow-edit";
import type { Badge, FlowNode } from "./flow-edit";
import { IMAGE_FILE } from "./screens-path";

/** A screen as it renders now: its export size and the box of each `#id`. */
export interface ScreenState {
  width: number;
  height: number;
  boxes: Record<string, Box>;
  /** The box of each text on the screen (`screenElements`); marks keep off them. */
  texts?: Box[];
}
/** A screen embed: the path written in its link, and its block id. */
export interface ScreenRef {
  path: string;
  blockId: string;
}
/**
 * The current state of the screen an embed names, or why it has none, as a
 * stand-alone message (`ui.md has no ^id`); findings add the wording:
 * `embeds [[path#^id]], but <message>`.
 */
export type ScreenLookup = (
  embed: ScreenRef,
) => { ok: true; screen: ScreenState } | { ok: false; message: string };

/** Something broken in a flow; `element` is the element id it is about. */
export interface FlowFinding {
  message: string;
  frame?: string;
  element?: string;
}
export interface Size {
  width: number;
  height: number;
}
/** A change before refreshFlow adds the element's geometry. */
type Change =
  | {
      frame: string;
      kind: "embed";
      /** The frame's image element. */
      element: string;
      /** The `## Embedded Files` link size; `from` lacks what the link lacked. */
      link: { from: Partial<Size>; to: Size };
      image: { from: Size; to: Size };
    }
  | {
      frame: string;
      kind: "highlight" | "mark";
      element: string;
      target: string;
      label?: string;
      /** A mark's text element. */
      textId?: string;
      /** Why the overlay was left in place; absent when it was moved. */
      unresolved?: string;
    }
  | {
      /** The node the arrow no longer met. */
      frame: string;
      kind: "arrow";
      element: string;
      from: string;
      to: string;
      /** Why the arrow was left as it is; absent when it was re-routed. */
      unresolved?: string;
    }
  | { frame: string; kind: "note"; element: string }
  | { frame: string; kind: "label"; element: string }
  | { frame: string; kind: "group"; element: string; part: string; group: string };
/**
 * What `refreshFlow` changed, or (with `unresolved`) could not place, with
 * the element's position and size as refresh leaves it.
 */
export type FlowChange = Change & Rect;

/** Overlays, frames and notes within this many drawing px of their place are current. */
const TOLERANCE = 1;
/** Image width:height ratios within this fraction of the screen's are the same aspect. */
const ASPECT_TOLERANCE = 0.01;

const num = (v: unknown) => Number(v);
const size = (e: ExcalidrawElementJson): Size => ({ width: num(e.width), height: num(e.height) });

interface FrameState {
  frame: string;
  image: ExcalidrawElementJson;
  embed: EmbedLink;
  blockId: string;
  screen?: ScreenState;
  /** Why `screen` is missing. */
  missing?: string;
  /** Set when the embed link or image aspect no longer matches the screen. */
  stale?: { link: Size; image: Size };
}

/** Each live frame with an embed entry, and how it compares with its screen now. */
function frameStates(flow: Flow, screens: ScreenLookup): FrameState[] {
  return flowFrames(flow).flatMap(({ frame, element: image }) => {
    const embed = flow.embeds.get(String(image.fileId));
    if (!embed) return []; // reported as an image without an entry
    const blockId = embed.blockId ?? identity(image)!.screen ?? "";
    const found = blockId
      ? screens({ path: embed.path, blockId })
      : { ok: false as const, message: "it embeds no screen block" };
    if (!found.ok) return [{ frame, image, embed, blockId, missing: found.message }];
    const { screen } = found;
    const state: FrameState = { frame, image, embed, blockId, screen };
    const want = embedSize(screen.width, screen.height);
    const ratio = want.image.width / want.image.height;
    const now = size(image);
    const linkStale = embed.width !== want.link.width || embed.height !== want.link.height;
    const aspectStale = Math.abs(now.width / now.height - ratio) > ASPECT_TOLERANCE * ratio;
    if (linkStale || aspectStale) {
      // The image keeps the scale a person gave it, measured on its width:
      // scale = current width / old image width, where the old image width is
      // the old link width (embedSize gives link and image the same width);
      // new width = scale × new image width, new height = scale × new image height.
      const scale = now.width / (embed.width ?? want.image.width);
      state.stale = {
        link: want.link,
        image: { width: scale * want.image.width, height: scale * want.image.height },
      };
    }
    return [state];
  });
}

interface Overlay {
  element: ExcalidrawElementJson;
  role: "highlight" | "mark";
  frame: string;
  target: string;
  label?: string;
  /** The block id it was drawn for. */
  screen?: string;
  /** Its frame's image element id. */
  anchor?: string;
}
function liveOverlays(flow: Flow): Overlay[] {
  return flow.elements.flatMap((element) => {
    const d = identity(element);
    if (element.isDeleted || !d?.frame || !d.target) return [];
    if (!(d.role === "highlight" || d.role === "mark")) return [];
    const { frame, target, label, screen, anchor } = d;
    return [{ element, role: d.role, frame, target, label, screen, anchor }];
  });
}
interface Placement {
  element: ExcalidrawElementJson;
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * Where an overlay belongs on a frame whose image has `image`'s geometry, as
 * addHighlight and addMark place it; a string says why it has no place.
 * `badges` are the frame's marks before this one, where they belong; a mark
 * keeps off them and adds itself, where it is when it has no place.
 */
function placeOverlay(
  flow: Flow,
  o: Overlay,
  state: FrameState & { screen: ScreenState },
  image: ExcalidrawElementJson,
  badges: Badge[],
): Placement[] | string {
  const box = state.screen.boxes[o.target];
  const b = box && overlayBox(image, state.screen, box);
  if (b && o.role === "highlight") return [{ element: o.element, ...highlightBounds(b) }];
  // a mark keeps its size; it and its bound text centre where addMark puts them
  const diameter = num(o.element.width);
  const c = box && b && markCentre(b, diameter, markTexts(image, state.screen, box), badges);
  if (o.role === "mark") badges.push(c ? { ...c, diameter } : badgeOf(o.element));
  if (!box) return `^${state.blockId} has no #${o.target} any more`;
  if (!c) return noCorner(o.target);
  const texts = flow.elements.filter((e) => !e.isDeleted && e.containerId === o.element.id);
  return [o.element, ...texts].map((e) => ({
    element: e,
    ...centredOn(c.x, c.y, num(e.width), num(e.height)),
    ...size(e),
  }));
}
const placed = (p: Placement) =>
  (["x", "y", "width", "height"] as const).every(
    (k) => Math.abs(num(p.element[k]) - p[k]) <= TOLERANCE,
  );
/** The image as refresh leaves it: same top-left, the stale size replaced. */
const refreshedImage = (s: FrameState) => (s.stale ? { ...s.image, ...s.stale.image } : s.image);
const overlayChange = (flow: Flow, o: Overlay) => {
  const text = flow.elements.find((e) => !e.isDeleted && e.containerId === o.element.id);
  return {
    frame: o.frame,
    kind: o.role,
    element: o.element.id,
    target: o.target,
    ...(o.label === undefined ? {} : { label: o.label }),
    ...(text ? { textId: text.id } : {}),
  };
};
const link = (path: string, blockId: string) => `[[${path}#^${blockId}]]`;
const removeIt = (what: string) => `remove it with "wiredown flow remove <flow> ${what}"`;
const overlayName = (o: Overlay) =>
  o.role === "mark" ? `mark ${o.label} #${o.target}` : `highlight #${o.target}`;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const rect = (e: ExcalidrawElementJson): Rect => ({ x: num(e.x), y: num(e.y), ...size(e) });
const bottom = (r: Rect) => r.y + r.height;
/**
 * Our live notes under the frame image `anchor` whose box was `old`: those
 * that overlap it sideways with their top below its top. `overlapping` are
 * the ones whose top is inside it. `shift` is how far they all move, in
 * order, when the frame's box is now `now`: by the change in its bottom
 * edge, or, when the top note overlaps the frame, to NOTE_GAP under it.
 */
function notesUnder(flow: Flow, anchor: string, old: Rect, now: Rect) {
  const n = flowNodes(flow).find((n) => n.element.id === anchor);
  const far = new Set(
    n
      ? nodeAttachments(flow, {
          ...n,
          element: { ...n.element, x: old.x, y: old.y, width: old.width, height: old.height },
        })
          .filter((p) => p.far)
          .map((p) => p.element.id)
      : [],
  );
  const notes = flow.elements.filter((e) => {
    const d = identity(e);
    if (e.isDeleted || d?.role !== "note" || d.anchor !== anchor || far.has(e.id)) return false;
    if (inPersonalGroup(e, n?.element)) return false;
    const r = rect(e);
    return r.x < old.x + old.width && r.x + r.width > old.x && r.y > old.y;
  });
  const overlapping = notes.filter((e) => num(e.y) < bottom(old) - TOLERANCE);
  const top = Math.min(...notes.map((e) => num(e.y)));
  const shift = overlapping.length ? bottom(now) + NOTE_GAP - top : bottom(now) - bottom(old);
  return { notes, overlapping, shift };
}
/** Whether two boxes share area; touching edges do not. */
export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** A node and what of ours belongs to it with a box of its own: its label, notes and overlays. */
export const footprint = (flow: Flow, n: FlowNode) => [
  n.element,
  ...nodeParts(flow, n).filter((e) => !e.containerId),
];
/**
 * Each pair of our nodes whose footprints intersect, once, named on the later
 * node, with the first two of their elements that do: the nodes themselves
 * when their boxes do.
 */
function overlappingNodes(flow: Flow) {
  const nodes = flowNodes(flow).map((n) => ({ n, parts: footprint(flow, n) }));
  return nodes.flatMap(({ n, parts }, i) =>
    nodes.slice(0, i).flatMap(({ n: o, parts: others }) => {
      const pair = parts
        .flatMap((a) => others.map((b) => [a, b]))
        .find(([a, b]) => intersects(rect(a), rect(b)));
      return pair ? [{ n, o, mine: pair[0], theirs: pair[1] }] : [];
    }),
  );
}
/** Parts with no personal group, shared by lint and refresh. */
function ungroupedParts(flow: Flow, n: FlowNode) {
  if (n.kind !== "frame" || !identity(n.element)?.group) return [];
  return flow.elements.filter((e) => {
    const d = identity(e);
    return (
      !e.isDeleted &&
      !groupsOf(e).length &&
      d &&
      (e === n.element ||
        d.anchor === n.element.id ||
        (!d.anchor && d.frame === n.node && d.role === "label" && !e.containerId))
    );
  });
}
const partName = (e: ExcalidrawElementJson) =>
  identity(e)!.role === "screen"
    ? "frame"
    : identity(e)!.role === "label"
      ? "label"
      : `${identity(e)!.role} ${e.id}`;

/** A note's first words, for messages. */
function noteStart(e: ExcalidrawElementJson) {
  const words = String(e.text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, 4).join(" ") + (words.length > 4 ? "…" : "");
}

export interface Route {
  arrow: ExcalidrawElementJson;
  start: FlowNode;
  end: FlowNode;
  geometry: ReturnType<typeof arrowGeometry>;
  /** Not a two-point line: a person bent it, so we leave it. */
  shaped: boolean;
  /** The nodes whose end of the arrow is not where `connect` puts it now. */
  missed: string[];
}
/**
 * Each live arrow of ours bound at both ends to two live nodes, with the
 * geometry `connect` gives its slot between the nodes as they are now.
 */
export function arrowRoutes(flow: Flow): Route[] {
  const nodes = new Map(flowNodes(flow).map((n) => [n.element.id, n]));
  const bound = (b: unknown) => nodes.get(String((b as { elementId?: string } | null)?.elementId));
  return flow.elements.flatMap((arrow) => {
    const d = identity(arrow);
    if (arrow.isDeleted || arrow.type !== "arrow" || d?.role !== "arrow") return [];
    if (!Array.isArray(arrow.points) || !arrow.points.length) return [];
    const start = bound(arrow.startBinding),
      end = bound(arrow.endBinding);
    if (!start || !end || start === end) return [];
    const geometry = arrowGeometry(flow, start, end, d.slot ?? 0);
    const points = arrow.points as number[][];
    const offsets = endOffsets(arrow, geometry);
    const ends: [FlowNode, number[], number][] = [
      [start, points[0], offsets[0]],
      [end, points.at(-1)!, offsets[1]],
    ];
    // Excalidraw moves an end bound to a diamond by up to END_GAP when it
    // opens the drawing (onto the tip, or further off a side): an end within
    // 2 × END_GAP of its place still meets its node, unless a frame grew under it
    const missed = ends
      .filter(
        ([n, [px, py], off]) =>
          off > 2 * END_GAP || insideFrame(n, num(arrow.x) + px, num(arrow.y) + py),
      )
      .map(([n]) => n.node);
    return [{ arrow, start, end, geometry, shaped: points.length !== 2, missed }];
  });
}

/** Puts a straight arrow where `connect` would, in its slot, its label along it. */
export function reroute(flow: Flow, { arrow, geometry }: Route) {
  placeArrow(flow, arrow, geometry);
}

/**
 * The nodes an end of an arrow a person bent no longer meets: it is further
 * off the node's box, and off its label and notes, where `connect` stops an
 * arrow that would run through them, than `connect` or Excalidraw would leave
 * it, or inside a frame's (a frame that grew under it).
 */
export function unmet(flow: Flow, { arrow, start, end }: Route): string[] {
  const points = arrow.points as number[][];
  const ends: [FlowNode, number[]][] = [
    [start, points[0]],
    [end, points.at(-1)!],
  ];
  return ends
    .filter(([n, [px, py]]) => {
      const [x, y] = [num(arrow.x) + px, num(arrow.y) + py];
      const off = Math.min(
        ...[n.element, ...nodeAttachments(flow, n).map((p) => p.element)].map((e) => {
          const { x: left, y: top, width, height } = rect(e);
          return Math.hypot(
            Math.max(left - x, 0, x - left - width),
            Math.max(top - y, 0, y - top - height),
          );
        }),
      );
      return off > 2 * END_GAP || insideFrame(n, x, y);
    })
    .map(([n]) => n.node);
}
/** Whether (x, y) lies more than TOLERANCE inside a frame's image: a frame grew under it. */
function insideFrame(n: FlowNode, x: number, y: number) {
  const { x: left, y: top, width, height } = rect(n.element);
  const inside = Math.min(x - left, left + width - x, y - top, top + height - y);
  return n.kind === "frame" && inside > TOLERANCE;
}
/** Why refresh and move leave an arrow a person bent that no longer meets `node`, and lint reports it. */
export const bentArrow = (node: string) =>
  `it was bent by hand and no longer meets ${node}; straighten or move it in the drawing`;

/**
 * Bound arrows and bound text whose other end is missing, deleted, or does
 * not list them in `boundElements`, as Excalidraw's binding requires.
 */
export function bindingFailures(elements: ExcalidrawElementJson[]): FlowFinding[] {
  const out: FlowFinding[] = [];
  const all = new Map(elements.map((e) => [e.id, e]));
  const live = elements.filter((e) => !e.isDeleted);
  const check = (e: ExcalidrawElementJson, what: string, targetId: unknown) => {
    const target = all.get(String(targetId));
    const problem = !target
      ? `${String(targetId)}, which does not exist`
      : target.isDeleted
        ? `${target.type} ${target.id}, which is deleted`
        : (target.boundElements as { id: string }[] | null | undefined)?.some((b) => b.id === e.id)
          ? undefined
          : `${target.type} ${target.id}, which does not list it in boundElements`;
    if (problem) out.push({ message: `${what} is bound to ${problem}`, element: e.id });
  };
  for (const a of live.filter((e) => e.type === "arrow")) {
    const d = identity(a);
    const name = d?.from && d.to ? `arrow ${d.from} -> ${d.to}` : `arrow ${a.id}`;
    for (const [end, word] of [
      ["startBinding", "start"],
      ["endBinding", "end"],
    ] as const) {
      const id = (a[end] as { elementId?: string } | null | undefined)?.elementId;
      if (id !== undefined) check(a, `${name}: its ${word}`, id);
    }
  }
  for (const t of live.filter((e) => e.type === "text" && e.containerId))
    check(t, `text ${t.id}`, t.containerId);
  return out;
}

/**
 * What is broken in a flow given its screens now: frames whose screen is
 * missing or whose embed size or aspect is stale, two nodes claiming one
 * name, two nodes whose boxes overlap, overlays that are stale, lost their
 * target or frame, or were drawn for another screen, dangling arrows, bent
 * arrows that no longer meet their node, arrows of ours that run through a
 * label or note, labels of our arrows that overlap, images without an `## Embedded Files` entry, and data from
 * a newer wiredown. Never reports style or hand-drawn elements that work.
 */
/**
 * Why an image that embeds a whole file or a heading is not drawn, as lint
 * and render word it after the image's name, or undefined when it is drawn.
 * Only image files are; `missing` says why one is unavailable (`no pic.png
 * was found in <root>`), or undefined when it was found.
 */
export function fileEmbedProblem(
  embed: EmbedLink,
  missing: (path: string) => string | undefined,
): string | undefined {
  const ref = `[[${embed.path}${embed.heading ? `#${embed.heading}` : ""}]]`;
  if (embed.heading || !IMAGE_FILE.test(embed.path))
    return `embeds ${ref}, but only screen blocks (#^id) and PNG, JPEG, GIF, WebP and SVG files can be rendered`;
  const why = missing(embed.path);
  return why && `embeds ${ref}, but ${why}`;
}

/**
 * What is broken in a flow. `missingImage` is `fileEmbedProblem`'s lookup,
 * for the image files its embeds name.
 */
export function lintFlow(
  flow: Flow,
  screens: ScreenLookup,
  missingImage: (path: string) => string | undefined = () => undefined,
): FlowFinding[] {
  const out: FlowFinding[] = [];
  const newer = newerDataVersion(flow);
  if (newer !== undefined)
    out.push({
      message: `this drawing was written by a newer wiredown (data version ${JSON.stringify(newer)})`,
    });
  if (flow.compressed)
    out.push({
      message:
        'drawing is saved as compressed-json, so it does not diff; run any flow command (e.g. "wiredown flow refresh") to rewrite it as JSON, and turn off "Compress Excalidraw JSON in Markdown" in the Excalidraw plugin\'s Saving settings',
    });
  for (const e of flow.elements) {
    if (!e.isDeleted && e.type === "text" && e.id.length !== 8)
      out.push({
        element: e.id,
        message: `text element "${e.id}" has an id that is not 8 characters; the Excalidraw plugin cannot track it, and flow commands cannot save this drawing until it is renamed`,
      });
  }
  for (const { node, ids, message } of claimedNames(flow))
    out.push({ frame: node, element: ids.at(-1)!, message });
  for (const [copy] of pastedCopies(flow)) {
    const { node, what } = copyOf(copy)!;
    out.push({
      ...(node ? { frame: node } : {}),
      element: copy.id,
      message: `element ${copy.id} is a copy of ${what}; flow commands leave copies alone: delete it in the drawing, or run "wiredown flow remove <flow> ${copy.id}"`,
    });
  }
  const states = frameStates(flow, screens);
  for (const s of states) {
    const at = { frame: s.frame, element: s.image.id };
    if (!s.screen)
      out.push({ ...at, message: `embeds ${link(s.embed.path, s.blockId)}, but ${s.missing}` });
    else if (s.stale) {
      const { width, height } = s.embed;
      const want = `^${s.blockId} now needs ${s.stale.link.width}x${s.stale.link.height}`;
      out.push({
        ...at,
        message:
          width === s.stale.link.width && height === s.stale.link.height
            ? `stale image: ${num(s.image.width)}x${num(s.image.height)} no longer has the aspect of ^${s.blockId}`
            : `stale embed size: ${width ?? "?"}x${height ?? "?"}, but ${want}`,
      });
    }
  }
  for (const n of flowNodes(flow))
    for (const e of ungroupedParts(flow, n))
      out.push({
        frame: n.node,
        element: e.id,
        message: `${partName(e)} is not grouped with its frame; run "wiredown flow refresh"`,
      });
  const far = new Set<string>();
  const ambiguous = new Set(claimedNames(flow).map((c) => c.node));
  for (const n of flowNodes(flow).filter(
    (n) => !ambiguous.has(n.node) && !states.some((s) => s.image === n.element && s.stale),
  ))
    for (const p of nodeAttachments(flow, n).filter((p) => p.far)) {
      far.add(p.element.id);
      const what = identity(p.element)!.role === "label" ? "label" : `note ${p.element.id}`;
      out.push({
        frame: n.node,
        element: p.element.id,
        message: `${what} is ${Math.round(p.distance)} px from its place ${what === "label" ? "above" : n.kind === "decision" ? "beside" : "under"} ${n.node}; run "wiredown flow refresh"`,
      });
    }
  // what of a node is named in a message: its frame or decision, or a part of it
  const named = (n: FlowNode, e: ExcalidrawElementJson) =>
    e === n.element ? n.node : `${n.node}'s ${partName(e)}`;
  for (const { n, o, mine, theirs } of overlappingNodes(flow))
    if (!ambiguous.has(n.node) && !ambiguous.has(o.node))
      out.push({
        frame: n.node,
        element: mine.id,
        message: `${mine === n.element ? "" : `${named(n, mine)} `}overlaps ${named(o, theirs)}; move one of them in the drawing, or with "wiredown flow move", e.g. "wiredown flow move <flow> ${n.node} --below ${o.node}"`,
      });
  // a screen embedded by hand has no frame, but its reference can still break
  const framed = new Set(flowFrames(flow).map((f) => f.element.id));
  for (const image of flow.elements) {
    if (image.isDeleted || image.type !== "image" || framed.has(image.id)) continue;
    const embed = flow.embeds.get(String(image.fileId));
    const found = embed?.blockId && screens({ path: embed.path, blockId: embed.blockId });
    if (found && !found.ok)
      out.push({
        element: image.id,
        message: `an image embeds ${link(embed!.path, embed!.blockId!)}, but ${found.message}`,
      });
    // a whole file or a heading: render draws only image files
    const problem = embed && !embed.blockId && fileEmbedProblem(embed, missingImage);
    if (problem) out.push({ element: image.id, message: `an image ${problem}` });
  }
  const nodeIds = new Set(flowNodes(flow).map((n) => n.element.id));
  for (const e of flow.elements) {
    const d = identity(e);
    if (e.isDeleted || d?.role !== "note" || nodeIds.has(d.anchor ?? "")) continue;
    out.push({
      ...(d.node ? { frame: d.node } : {}),
      element: e.id,
      message: `note "${noteStart(e)}" is on a node that no longer exists; ${removeIt(e.id)}`,
    });
  }
  // as refresh, which moves them, only on frames whose screen exists
  for (const { frame, image, screen } of states)
    for (const e of screen ? notesUnder(flow, image.id, rect(image), rect(image)).overlapping : [])
      if (!far.has(e.id))
        out.push({
          frame,
          element: e.id,
          message: `note "${noteStart(e)}" overlaps ${frame}; run "wiredown flow refresh" or move it`,
        });
  const badges = new Map<FrameState, Badge[]>();
  for (const o of liveOverlays(flow)) {
    const at = { frame: o.frame, element: o.element.id };
    const s = states.find((s) => s.image.id === o.anchor);
    if (!framed.has(o.anchor ?? ""))
      out.push({
        ...at,
        message: `${overlayName(o)} is on a frame that no longer exists; ${removeIt(o.element.id)}`,
      });
    if (!s?.screen) continue;
    if (o.screen !== undefined && o.screen !== s.blockId)
      out.push({
        ...at,
        message: `${overlayName(o)} was drawn on ^${o.screen}, but ${s.frame} embeds ^${s.blockId}`,
      });
    if (!badges.has(s)) badges.set(s, []);
    const plan = placeOverlay(
      flow,
      o,
      s as typeof s & { screen: ScreenState },
      refreshedImage(s),
      badges.get(s)!,
    );
    if (typeof plan === "string") {
      out.push({ ...at, message: `${overlayName(o)}: ${plan}; ${removeIt(o.element.id)}` });
    } else if (!plan.every(placed))
      out.push({ ...at, message: `stale overlay: ${overlayName(o)} is not on #${o.target}` });
  }
  const bindings = bindingFailures(flow.elements);
  out.push(...bindings);
  const nodes = new Set(flowNodes(flow).map((n) => n.node));
  for (const a of flow.elements) {
    const d = identity(a);
    if (a.isDeleted || a.type !== "arrow" || d?.role !== "arrow" || !d.from || !d.to) continue;
    if (bindings.some((f) => f.element === a.id)) continue; // already reported as dangling
    for (const n of [d.from, d.to])
      if (!nodes.has(n))
        out.push({
          element: a.id,
          message: `arrow ${d.from} -> ${d.to}: ${n} no longer exists; ${removeIt(a.id)}`,
        });
  }
  for (const r of arrowRoutes(flow)) {
    if (!r.missed.length || bindings.some((f) => f.element === r.arrow.id)) continue;
    const [off] = r.shaped ? unmet(flow, r) : [];
    if (off)
      out.push({
        frame: off,
        element: r.arrow.id,
        message: `arrow ${r.start.node} -> ${r.end.node}: ${bentArrow(off)}`,
      });
    if (r.shaped) continue;
    out.push({
      frame: r.missed[0],
      element: r.arrow.id,
      message: `arrow ${r.start.node} -> ${r.end.node} no longer meets ${r.missed[0]}; run "wiredown flow refresh"`,
    });
  }
  // each label and note an arrow of ours runs through, its own nodes' included;
  // not what refresh is about to move, nor the parts of a name two nodes claim
  const texts = flowNodes(flow)
    .filter((n) => !ambiguous.has(n.node))
    .flatMap((n) =>
      footprint(flow, n)
        .filter((e) => ["label", "note"].includes(identity(e)!.role) && !far.has(e.id))
        .map((e) => ({ n, e })),
    );
  for (const r of arrowRoutes(flow)) {
    if (bindings.some((f) => f.element === r.arrow.id) || (r.missed.length && !r.shaped)) continue;
    const path = (r.arrow.points as number[][]).map(([x, y]) => [
      num(r.arrow.x) + x,
      num(r.arrow.y) + y,
    ]);
    for (const { n, e } of texts)
      if (path.some((p, i) => i && crosses(path[i - 1], p, rect(e), num(e.angle ?? 0))))
        out.push({
          frame: n.node,
          element: r.arrow.id,
          message: `arrow ${r.start.node} -> ${r.end.node} crosses ${named(n, e)}; move a node with "wiredown flow move" or bend the arrow in the drawing`,
        });
  }
  // labels of our arrows that overlap where Excalidraw draws them: at the
  // middle of a straight arrow, whatever place the file gives them
  const labels = arrowRoutes(flow)
    .filter(
      (r) => !bindings.some((f) => f.element === r.arrow.id) && !(r.missed.length && !r.shaped),
    )
    .flatMap((r) =>
      flow.elements
        .filter((e) => !e.isDeleted && identity(e) && e.containerId === r.arrow.id)
        .map((e) => {
          const [dx, dy] = (r.arrow.points as number[][])[1];
          const { width, height } = rect(e);
          const middle = centredOn(num(r.arrow.x) + dx / 2, num(r.arrow.y) + dy / 2, width, height);
          return { r, box: r.shaped ? rect(e) : { ...middle, width, height } };
        }),
    );
  labels.forEach(({ r, box }, i) => {
    const other = labels.slice(0, i).find((l) => intersects(l.box, box));
    if (other)
      out.push({
        frame: r.start.node,
        element: r.arrow.id,
        message: `arrow ${r.start.node} -> ${r.end.node}: its label overlaps the label of arrow ${other.r.start.node} -> ${other.r.end.node}; move a node with "wiredown flow move", or remove one arrow and connect it again with a shorter label`,
      });
  });
  const entries = new Set(flow.source.fileEntries.map((e) => e.fileId));
  for (const e of flow.elements) {
    const fileId = String(e.fileId);
    if (e.isDeleted || e.type !== "image") continue;
    if (flow.embeds.has(fileId) || entries.has(fileId) || fileId in flow.files) continue;
    out.push({
      ...(identity(e)?.frame ? { frame: identity(e)!.frame } : {}),
      element: e.id,
      message: `image ${e.id} has no ## Embedded Files entry for ${fileId}`,
    });
  }
  return out;
}

/**
 * Brings each frame whose screen exists up to date: its embed link size,
 * its image size (same top-left and width-based scale), the notes under it
 * (moved by the change in its bottom edge, or out from under it), and its
 * overlays. Then re-routes each two-point arrow of ours whose ends are not
 * where `connect` would put them now, in its slot, label included. An
 * overlay whose target or frame is gone, or a bent arrow that no longer
 * meets its node, is left in place and returned with `unresolved`. Nothing
 * else moves. Returns the changes; none means the flow is untouched.
 */
export function refreshFlow(flow: Flow, screens: ScreenLookup): FlowChange[] {
  // which node's overlays and notes to move would be a guess
  const [claim] = claimedNames(flow);
  if (claim) throw new FlowError(claim.message);
  const out: Change[] = [];
  const touched = new Set<string>();
  const touchOnce = (e: ExcalidrawElementJson) => {
    if (!touched.has(e.id)) {
      touch(e);
      touched.add(e.id);
    }
  };
  const overlays = liveOverlays(flow);
  const states = frameStates(flow, screens);
  for (const s of states) {
    if (!s.screen) continue;
    const old = rect(s.image);
    if (s.stale) {
      const from = size(s.image);
      const link: Partial<Size> = {};
      if (s.embed.width !== undefined) link.width = s.embed.width;
      if (s.embed.height !== undefined) link.height = s.embed.height;
      flow.embeds.set(String(s.image.fileId), { ...s.embed, ...s.stale.link });
      Object.assign(s.image, s.stale.image);
      touchOnce(s.image);
      out.push({
        frame: s.frame,
        kind: "embed",
        element: s.image.id,
        link: { from: link, to: s.stale.link },
        image: { from, to: s.stale.image },
      });
    }
    const { notes, shift } = notesUnder(flow, s.image.id, old, rect(s.image));
    if (shift)
      for (const e of notes) {
        e.y = num(e.y) + shift;
        touchOnce(e);
        out.push({ frame: s.frame, kind: "note", element: e.id });
      }
    const badges: Badge[] = [];
    for (const o of overlays.filter((o) => o.anchor === s.image.id)) {
      const change = overlayChange(flow, o);
      const plan = placeOverlay(flow, o, s as typeof s & { screen: ScreenState }, s.image, badges);
      if (typeof plan === "string") out.push({ ...change, unresolved: plan });
      else if (!plan.every(placed)) {
        for (const p of plan.filter((p) => !placed(p))) {
          Object.assign(p.element, { x: p.x, y: p.y, width: p.width, height: p.height });
          touchOnce(p.element);
        }
        out.push(change);
      }
    }
  }
  for (const n of flowNodes(flow)) {
    for (const p of nodeAttachments(flow, n).filter((p) => p.far)) {
      const e = p.element;
      Object.assign(e, { x: p.x, y: p.y });
      touchOnce(e);
      out.push({ frame: n.node, kind: identity(e)!.role as "label" | "note", element: e.id });
    }
    for (const e of ungroupedParts(flow, n)) {
      const group = identity(n.element)!.group!;
      e.groupIds = [group];
      touchOnce(e);
      out.push({ frame: n.node, kind: "group", element: e.id, part: partName(e), group });
    }
  }
  for (const route of arrowRoutes(flow)) {
    const { arrow, start, end, shaped, missed } = route;
    if (!missed.length) continue;
    const change = {
      frame: missed[0],
      kind: "arrow" as const,
      element: arrow.id,
      from: start.node,
      to: end.node,
    };
    if (shaped) {
      const [off] = unmet(flow, route);
      if (off) out.push({ ...change, frame: off, unresolved: bentArrow(off) });
      continue;
    }
    reroute(flow, route);
    out.push(change);
  }
  const images = new Set(flowFrames(flow).map((f) => f.element.id));
  for (const o of overlays.filter((o) => !images.has(o.anchor ?? "")))
    out.push({ ...overlayChange(flow, o), unresolved: `${o.frame} no longer exists` });
  const byId = new Map(flow.elements.map((e) => [e.id, e]));
  return out.map((c) => ({ ...c, ...rect(byId.get(c.element)!) }));
}
