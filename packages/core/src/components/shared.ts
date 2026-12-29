import { drawIcon, isIcon } from "../icons";
import type { DrawContext, Size, Slot, SpecNode } from "../types";
import { iconSizeFor } from "./label";

/** The component's own line plus its continuation lines, without empty ones. */
export function contentLines(node: SpecNode): string[] {
  return [node.text, ...node.body].filter(Boolean);
}

/** Splits on commas outside matched parentheses: "A (b, c), D" is two items. */
function splitCommas(s: string): string[] {
  const cuts: number[] = [];
  const opens: number[] = []; // cuts.length at each "(" not yet closed
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ",") cuts.push(i);
    else if (s[i] === "(") opens.push(cuts.length);
    else if (s[i] === ")") cuts.length = opens.pop() ?? cuts.length;
  }
  return [...cuts, s.length].map((end, k) => s.slice(k ? cuts[k - 1] + 1 : 0, end));
}

export function splitItems(s: string, allowComma = true): string[] {
  return (s.includes("|") || !allowComma ? s.split("|") : splitCommas(s))
    .map((t) => t.trim())
    .filter((t) => t.length);
}

export function parseCheck(t: string): { checked: boolean; label: string } | null {
  const cb = t.match(/^\[( |x|X)?\]\s*(.*)$/);
  if (cb) return { checked: !!cb[1] && cb[1] !== " ", label: cb[2] };
  return null;
}

export function starred(items: string[]): { sel: number; labels: string[] } {
  const sel = items.findIndex((t) => t.startsWith("*") || t.endsWith("*"));
  const labels = items.map((t) => t.replace(/^\*\s*/, "").replace(/\s*\*$/, ""));
  return { sel: sel < 0 ? 0 : sel, labels };
}

export const BOX = 14;

export function checkMark(ctx: DrawContext, x: number, y: number, checked: boolean): void {
  ctx.rect(x, y, BOX, BOX, { fill: ctx.theme.colors.paper });
  if (checked) {
    ctx.line(
      [
        [x + 3, y + 7],
        [x + 6, y + 11],
        [x + 12, y + 2],
      ],
      2,
    );
  }
}

/** Size of a stack of children, without drawing it. */
export function stackSize(
  ctx: DrawContext,
  children: SpecNode[],
  gap: number,
  width?: number,
): Size {
  const saved = ctx.dry;
  ctx.dry = true;
  const r = ctx.stack(children, 0, 0, gap, width);
  ctx.dry = saved;
  return r;
}

/** Whether a container must know its width before drawing its children. */
export function needsWidthFirst(node: SpecNode, slot?: Slot): boolean {
  return !!slot?.w || node.children.some((c) => c.opts.fill);
}

/**
 * Splits a known {icon} off the very end of a field's text, to be drawn as
 * a button at the right edge. A lone icon stays a leading icon unless
 * `alone` is set (search, which has its own leading icon).
 */
export function trailingIcon(text: string, alone = false): { text: string; icon: string | null } {
  const m = text.match(/(^|\s)\{([a-zA-Z-]+)\}\s*$/);
  if (!m || m.index === undefined || !isIcon(m[2])) return { text, icon: null };
  const rest = text.slice(0, m.index).trim();
  if (!rest && !alone) return { text, icon: null };
  return { text: rest, icon: m[2] };
}

/** A square button with an icon at the right end of a field, `right` being its right edge. */
export function trailingButton(
  ctx: DrawContext,
  right: number,
  y: number,
  h: number,
  icon: string,
): void {
  ctx.line(
    [
      [right - h, y],
      [right - h, y + h],
    ],
    1,
  );
  const s = iconSizeFor(ctx);
  drawIcon(ctx, icon, right - h + (h - s) / 2, y + (h - s) / 2, s);
}

/** Runs `draw` with `maxW` as the width that children without one of their own wrap to. */
export function within<T>(ctx: DrawContext, maxW: number | undefined, draw: () => T): T {
  const outer = ctx.maxW;
  ctx.maxW = maxW;
  const result = draw();
  ctx.maxW = outer;
  return result;
}
