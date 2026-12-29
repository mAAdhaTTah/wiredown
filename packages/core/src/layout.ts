import { COMPONENTS } from "./components";
import { DEFAULT_THEME } from "./theme";
import type {
  DrawContext,
  DrawOp,
  MeasureText,
  NodeType,
  Size,
  SpecNode,
  TextStyle,
  Theme,
} from "./types";

/** Containers that stack their children; a grid directly inside one fills its width. */
const GRID_FILL_PARENTS = new Set<NodeType>([
  "window",
  "browser",
  "box",
  "form",
  "section",
  "tabs",
  "dialog",
  "phone",
]);
/** Containers that a filling grid inside them stretches to their own container. */
const GRID_STRETCHES = new Set<NodeType>(["box", "form", "section", "tabs"]);

/**
 * Apply contextual defaults without changing the parsed or resolved tree.
 * `stretch` says whether the node fills its container because of a grid.
 */
function layoutDefaults(node: SpecNode, parent?: NodeType): { node: SpecNode; stretch: boolean } {
  const stacked = !!parent && GRID_FILL_PARENTS.has(parent);
  const children = node.children.map((child) => layoutDefaults(child, node.type));
  let fill: number | undefined;
  if (node.type === "grid") {
    if (node.opts.fit) fill = 0;
    else if (stacked) fill = 1;
  } else if (
    stacked &&
    GRID_STRETCHES.has(node.type) &&
    !node.opts.w &&
    children.some((child) => child.stretch)
  ) {
    fill = 1;
  }
  const opts = fill === undefined ? node.opts : { ...node.opts, fill };
  return {
    node: { ...node, opts, children: children.map((child) => child.node) },
    stretch: node.type === "grid" ? !!opts.fill && !opts.w : !!fill,
  };
}

/** Components that paint their own light background. */
const LIGHT_SURFACES = new Set<NodeType>([
  "button",
  "dropdown",
  "input",
  "search",
  "password",
  "textarea",
  "grid",
  "avatar",
  "window",
  "dialog",
  "browser",
  "phone",
  "alert",
  "pagination",
  "menu",
]);

export interface LayoutEnv {
  measure: MeasureText;
  style: TextStyle;
  theme?: Theme;
  /**
   * Fallback width that grids, alerts and text wrap to when neither they
   * nor a container around them has a width.
   */
  maxWidth?: number;
}

/** Turns a parsed tree into draw ops, in drawing (z) order, with its top-left at origin. */
const MARK_GAP = 6;
/** Side of the (invalid) mark, the size of an icon. */
const markSize = (ctx: DrawContext) => Math.round(ctx.measure(" ").h * 0.8);

/** (invalid): a red outline over the component and a red ⊗ after it. */
function markInvalid(ctx: DrawContext, x: number, y: number, size: Size): Size {
  const GAP = MARK_GAP;
  const red = ctx.theme.colors.error;
  const s = markSize(ctx);
  const mx = x + size.w + GAP,
    my = y + (size.h - s) / 2;
  ctx.rect(x, y, size.w, size.h, { width: 2, color: red });
  ctx.ellipse(mx, my, s, s, { color: red });
  const i = s * 0.3;
  ctx.line(
    [
      [mx + i, my + i],
      [mx + s - i, my + s - i],
    ],
    1,
    red,
  );
  ctx.line(
    [
      [mx + s - i, my + i],
      [mx + i, my + s - i],
    ],
    1,
    red,
  );
  return { w: size.w + GAP + s, h: size.h };
}

/** Space between a component and its (focus) outline. */
const FOCUS_GAP = 4;

export type Box = { x: number; y: number; w: number; h: number };

export interface LayoutResult {
  ops: DrawOp[];
  size: Size;
  /**
   * The box of each component with an #id, and of each row ("id|row key")
   * and cell ("id|row key|column header") of a grid with one.
   */
  boxes: Record<string, Box>;
}

export function layout(
  tree: SpecNode,
  origin: { x: number; y: number },
  env: LayoutEnv,
): LayoutResult {
  // a variant's overlay: lines are drawn last, out of the flow
  const overlays = tree.children.filter((c) => c.type === "overlay");
  tree = layoutDefaults({
    ...tree,
    children: tree.children.filter((c) => c.type !== "overlay"),
  }).node;
  const ops: DrawOp[] = [];
  const boxes: Record<string, Box> = {};
  const textStyle: TextStyle = { fontSize: env.style.fontSize, fontFamily: env.style.fontFamily };
  // Optional keys are only added when set, so ops without overrides stay
  // exactly as they were before overrides existed.
  const color = (c: string | null | undefined) => (c ? { color: c } : {});
  const ctx: DrawContext = {
    theme: env.theme ?? DEFAULT_THEME,
    dry: false,
    fontSize: env.style.fontSize,
    ink: null,
    maxW: env.maxWidth,
    labelWidths: new WeakMap(),
    measure(str, fontSize) {
      const style = fontSize ? { ...textStyle, fontSize } : textStyle;
      return env.measure(str && str.length ? str : " ", style);
    },
    rect(x, y, w, h, o = {}) {
      if (ctx.dry) return;
      ops.push({
        kind: "rect",
        x,
        y,
        w,
        h,
        fill: o.fill || null,
        stroke: !o.noStroke,
        strokeWidth: o.width || 1,
        rounded: !!o.rounded,
        ...color(o.color ?? ctx.ink),
        ...(o.dashed ? { dashed: true as const } : {}),
      });
    },
    ellipse(x, y, w, h, o = {}) {
      if (ctx.dry) return;
      ops.push({
        kind: "ellipse",
        x,
        y,
        w,
        h,
        fill: o.fill || null,
        stroke: !o.noStroke,
        strokeWidth: o.width || 1,
        ...color(o.color ?? ctx.ink),
      });
    },
    line(pts, strokeWidth = 1, c) {
      if (ctx.dry) return;
      const points = pts.filter(
        (p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1],
      );
      ops.push({ kind: "line", points, strokeWidth, ...color(c ?? ctx.ink) });
    },
    text(x, y, str, size, o = {}) {
      if (ctx.dry || !str) return;
      ops.push({
        kind: "text",
        x,
        y,
        w: size.w,
        h: size.h,
        text: str,
        ...color(o.color ?? ctx.ink),
        ...(o.fontSize ? { fontSize: o.fontSize } : {}),
      });
    },
    draw(node, x, y, slot) {
      const ink = ctx.ink;
      const { colors } = ctx.theme;
      if (node.opts.disabled) ctx.ink = colors.disabled;
      else if (node.opts.dark) ctx.ink = colors.onDark;
      // light-coloured controls on a dark panel keep the normal ink
      else if (ink === colors.onDark && LIGHT_SURFACES.has(node.type)) ctx.ink = null;
      // an (invalid) component leaves room in its slot for the mark after it
      const mark = node.opts.invalid ? MARK_GAP + markSize(ctx) : 0;
      const own = mark && slot?.w ? { ...slot, w: slot.w - mark } : slot;
      const maxW = ctx.maxW;
      if (maxW !== undefined) ctx.maxW = maxW - mark;
      let r = COMPONENTS[node.type](ctx, node, x, y, own);
      ctx.maxW = maxW;
      if (node.opts.invalid) r = markInvalid(ctx, x, y, r);
      // (focus): an outline around the component, outside its box, so the layout doesn't move
      if (node.opts.focus) {
        ctx.rect(x - FOCUS_GAP, y - FOCUS_GAP, r.w + 2 * FOCUS_GAP, r.h + 2 * FOCUS_GAP, {
          width: 2,
          color: colors.highlight,
          rounded: true,
        });
      }
      if (!ctx.dry && node.id) {
        boxes[node.id] = { x, y, ...r };
      }
      ctx.ink = ink;
      return r;
    },
    box(name, x, y, w, h) {
      if (!ctx.dry) boxes[name] = { x, y, w, h };
    },
    size(node, slot) {
      const saved = ctx.dry;
      ctx.dry = true;
      const r = ctx.draw(node, 0, 0, slot);
      ctx.dry = saved;
      return r;
    },
    stack(children, x, y, gap, width) {
      let fillW = width ?? 0;
      if (width === undefined && children.some((c) => c.opts.fill)) {
        fillW = Math.max(0, ...children.map((c) => ctx.size(c).w));
      }
      let w = 0,
        cy = y;
      children.forEach((c, i) => {
        const r = ctx.draw(c, x, cy, c.opts.fill && fillW ? { w: fillW } : undefined);
        w = Math.max(w, r.w);
        cy += r.h + (i < children.length - 1 ? gap : 0);
      });
      return { w, h: cy - y };
    },
  };
  const size = ctx.draw(tree, origin.x, origin.y);
  for (const overlay of overlays) {
    const at = boxes[overlay.text];
    if (!at) continue;
    const gap = ctx.theme.gap.stack;
    ctx.dry = true;
    const { w } = ctx.stack(overlay.children, 0, 0, gap);
    ctx.dry = false;
    // under its target, left edges in line, but not past the right edge of
    // the cell's grid, or of the screen for a component
    const grid = boxes[overlay.text.split("|")[0]];
    const within = overlay.text.includes("|") ? grid : { x: origin.x, w: size.w };
    const x = Math.max(within.x, Math.min(at.x, within.x + within.w - w));
    const y = at.y + at.h;
    const drawn = ctx.stack(overlay.children, x, y, gap);
    // the screen grows to hold an overlay; the frames inside it do not
    size.w = Math.max(size.w, x + drawn.w - origin.x);
    size.h = Math.max(size.h, y + drawn.h - origin.y);
  }
  return { ops, size, boxes };
}
