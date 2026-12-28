import { blank, gridKeys } from "./components/grid";
import { parseCheck } from "./components/shared";
import { nearest, parseAt, parseOptions } from "./parse";
import type { ParseError, ParseResult, SpecNode } from "./types";

// A variant block draws another screen with a few changes:
//
//   extends: review-view
//   replace: notice                                              <- replaces the component with that id
//     alert: {check} Applied Bet 75% to 12 board(s).
//   remove: apply-row                                            <- removes one
//   after: boards                                                <- adds components after one (or before:)
//     text: -Rows without a result queue a task-
//   rows: boards                                                 <- changes rows of a grid
//     *[x] | 2c3c4c | = | = | = | Applied: Bet 75% | 0.04 | Bet 33%
//     remove 5d6h9s
//   overlay: boards|2c3c4c|Actions                               <- draws components over the screen, under a component or grid cell
//     menu: Re-run
//
// resolve() turns it into an ordinary tree before layout, so layout and the
// adapters never see a directive. The exception is overlay: it stays at the
// end of the tree's top level, for layout() to draw last.

/** Finds the source of the screen with a block id; undefined when there is none. */
export type Lookup = (id: string) => string | undefined;

export interface ResolveOptions {
  lookup?: Lookup;
  /** Ids of every screen the host knows, for "did you mean". */
  known?: () => string[];
  /** The line to name for a line of the screen with this id; its block line by default. */
  lineOf?: (id: string, line: number) => number;
  /** The same for a line of the block itself, where a message names one. */
  ownLine?: (line: number) => number;
}

/** A block id: letters, digits and hyphens, as after "^" in a screens document. */
export const BLOCK_ID = /[A-Za-z0-9-]+/;
// any single word, so that a malformed id gets its own error
const EXTENDS = /^extends\s*:\s*\^?(\S+)\s*$/i;

const DIRECTIVES = new Set(["extends", "remove", "after", "before", "rows", "replace", "overlay"]);
const MAX_DEPTH = 8;

function firstLine(source: string): { text: string; line: number } | null {
  const lines = source.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (s && !s.startsWith("//")) return { text: s, line: i + 1 };
  }
  return null;
}

/** The id a block extends, or null for an ordinary block. */
export function extendsId(source: string): string | null {
  const first = firstLine(source);
  const m = first && EXTENDS.exec(first.text);
  return m ? m[1] : null;
}

function walk(node: SpecNode, fn: (n: SpecNode, parent: SpecNode, index: number) => void): void {
  node.children.forEach((c, i) => {
    fn(c, node, i);
    walk(c, fn);
  });
}

function index(tree: SpecNode): Map<string, { parent: SpecNode; node: SpecNode }> {
  const ids = new Map<string, { parent: SpecNode; node: SpecNode }>();
  walk(tree, (node, parent) => {
    if (node.id) ids.set(node.id, { parent, node });
  });
  return ids;
}

/** Errors for directives outside a variant block, or inside another change of one. */
function check(tree: SpecNode, errors: ParseError[], variant: boolean): void {
  walk(tree, (node, parent) => {
    if (!DIRECTIVES.has(node.type)) return;
    const line = node.line ?? 0;
    if (!variant) {
      errors.push({
        line,
        message: `"${node.type}:" only works in a block whose first line is "extends: <screen id>"`,
      });
    } else if (parent !== tree && parent !== tree.children[0]) {
      errors.push({
        line,
        message: `"${node.type}:" can't go inside "${parent.type}:"; put it at the top level of the variant`,
      });
    }
  });
}

/** Why "grid|row key|column header" names no row or cell of a grid in the tree, if its grid exists. */
export function addressError(tree: SpecNode, target: string): string | undefined {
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

// ---------- grid rows ----------
const MARKS = /^[>*\s]*/;
const split = (row: string, pipe: boolean) =>
  (pipe ? row.replace(/^\|/, "").replace(/\|$/, "").split("|") : row.split(",")).map((c) =>
    c.trim(),
  );
/** A row's key: its first cell that is not a checkbox or drawn empty. */
function rowKey(row: string, pipe: boolean): string {
  const cells = split(row.replace(MARKS, ""), pipe);
  return cells.find((c) => c && !blank(c) && !parseCheck(c)) ?? "";
}

/**
 * Applies a rows: patch to a grid; `lines` are the block's, to name each patch
 * row's line, and `own` gives the line to name in a message for one of them.
 */
function patchRows(
  grid: SpecNode,
  op: SpecNode,
  errors: ParseError[],
  lines: string[],
  own: (line: number) => number,
): void {
  const rows = [grid.text, ...grid.body].filter(Boolean);
  const pipe = [...rows, ...op.body].some((r) => r.includes("|"));
  const sep = pipe ? " | " : ", ";
  // the header sets the width; a grid with no rows yet takes any
  const columns = rows.length ? split(rows[0].replace(MARKS, ""), pipe).length : Infinity;
  const keys = () => rows.slice(1).map((r) => rowKey(r, pipe));
  /** The row with this key: -1 if none, null if several (an error: which is meant?). */
  const find = (key: string, line: number) => {
    const hits = keys().flatMap((k, ri) => (k === key ? [ri + 1] : []));
    if (hits.length > 1) {
      errors.push({
        line,
        message: `rows: "${key}" matches ${hits.length} rows in the grid "${grid.id}"`,
      });
    }
    return hits.length === 1 ? hits[0] : hits.length ? null : -1;
  };
  /** A row's text. A first cell that starts with "*" keeps its border, or the star would mark the row. */
  const text = (marks: string, cells: string[]) =>
    marks + (pipe && cells[0].startsWith("*") ? `${marks && " "}| ` : "") + cells.join(sep);
  /** The line that changed each row; a second change is an error, as only one would count. */
  const changed = new Map<string, number>();
  const twice = (key: string, line: number) => {
    const first = changed.get(key);
    if (first !== undefined) {
      errors.push({
        line,
        message: `rows: "${key}" is changed twice; first on line ${own(first)}`,
      });
    }
    return first !== undefined;
  };
  // the patch rows follow the rows: line; comment lines between them don't count
  const patchLines: number[] = [];
  for (let n = op.line ?? 0; patchLines.length < op.body.length && n < lines.length; n++) {
    if (!lines[n].trim().startsWith("//")) patchLines.push(n + 1);
  }
  op.body.forEach((patch, i) => {
    const line = patchLines[i];
    const removal = /^remove\s+(.+)$/i.exec(patch);
    if (removal && !patch.includes(pipe ? "|" : ",")) {
      const key = removal[1].trim();
      const at = find(key, line);
      if (at === null || twice(key, line)) return;
      if (at < 0) {
        errors.push({
          line,
          message: `no row "${key}" in the grid "${grid.id}"; its rows are: ${keys().join(", ")}`,
        });
      } else {
        rows.splice(at, 1);
        changed.set(key, line);
      }
      return;
    }
    const marks = (MARKS.exec(patch) ?? [""])[0].replace(/\s/g, "");
    let cells = split(patch.replace(MARKS, ""), pipe);
    const key = cells.find((c) => c && c !== "=" && !blank(c) && !parseCheck(c)) ?? "";
    const at = find(key, line);
    if (at === null || twice(key, line)) return;
    // a patch that leaves out the checkbox starts at the key column: of the
    // row it changes or, for a row it adds, of the last row
    const like = rows[at > 0 ? at : rows.length - 1];
    let implied = "";
    if (like && parseCheck(split(like.replace(MARKS, ""), pipe)[0])) {
      if (cells[0] !== "=" && !parseCheck(cells[0])) {
        cells = [at > 0 ? "=" : "[ ]", ...cells];
        implied = " with its checkbox";
      }
    }
    if (cells.length > columns) {
      errors.push({
        line,
        message: `rows: "${key}" has ${cells.length} cells${implied}, but the grid "${grid.id}" has ${columns} columns`,
      });
      return;
    }
    if (at < 0) {
      if (cells.includes("=")) {
        errors.push({
          line,
          message: `"=" keeps a cell of an existing row, but the grid "${grid.id}" has no row "${key}"; its rows are: ${keys().join(", ")}`,
        });
        return;
      }
      rows.push(text(marks, cells));
      changed.set(key, line);
      return;
    }
    const base = split(rows[at].replace(MARKS, ""), pipe);
    const merged = base.map((cell, ci) =>
      ci >= cells.length || cells[ci] === "=" ? cell : cells[ci],
    );
    rows[at] = text(marks, merged.concat(cells.slice(base.length)));
    changed.set(key, line);
  });
  grid.text = rows[0] ?? "";
  grid.body = rows.slice(1);
}

// ---------- resolution ----------
/** `own` gives the line to name in a message for a line of this block. */
function resolveAt(
  source: string,
  o: ResolveOptions,
  chain: string[],
  own: (line: number) => number,
): ParseResult {
  // the warnings are the block's own: a base's are reported where the base is
  const { tree, errors, warnings } = parseAt(source, own);
  const baseId = extendsId(source);
  if (!baseId) {
    check(tree, errors, false);
    return { tree, errors, warnings };
  }
  const head = tree.children[0];
  const line = head?.line ?? 1;
  const fail = (message: string): ParseResult => ({
    tree: { ...tree, children: [] },
    errors: [...errors, { line, message }],
    warnings,
  });
  if (!new RegExp(`^${BLOCK_ID.source}$`).test(baseId)) {
    return fail(`extends: invalid screen id "${baseId}"; use letters, digits and hyphens`);
  }
  if (chain.includes(baseId) || chain.length >= MAX_DEPTH) {
    return fail(`extends: "${baseId}" extends itself (${[...chain, baseId].join(" → ")})`);
  }
  const baseSource = o.lookup?.(baseId);
  if (baseSource === undefined) {
    const known = o.known?.() ?? [];
    const guess = nearest(baseId, known);
    return fail(
      `extends: no screen with the id "${baseId}"` +
        (guess
          ? `; did you mean "${guess}"?`
          : known.length
            ? `; known ids: ${known.join(", ")}`
            : ""),
    );
  }
  const baseLine = (n: number) => o.lineOf?.(baseId, n) ?? n;
  const base = resolveAt(baseSource, o, [...chain, baseId], baseLine);
  for (const e of base.errors) {
    errors.push({ line, message: `in "${baseId}", line ${baseLine(e.line)}: ${e.message}` });
  }
  const out = base.tree;
  check(tree, errors, true);
  const known = () => [...index(out).keys()];
  const target = (id: string, at: number, what: string) => {
    const hit = index(out).get(id);
    if (hit) return hit;
    const guess = nearest(id, known());
    errors.push({
      line: at,
      message:
        `${what}: "${baseId}" has no component #${id}` +
        (guess ? `; did you mean "${guess}"?` : `; its ids are: ${known().join(", ") || "(none)"}`),
    });
    return null;
  };
  /** Errors for ids of added components that the screen already uses; a replaced component frees its own. */
  const clash = (added: SpecNode[], replaced?: SpecNode) => {
    const taken = index(out);
    const freed = replaced ? new Set([replaced.id, ...index(replaced).keys()]) : new Set();
    const one = (node: SpecNode) => {
      if (node.id && taken.has(node.id) && !freed.has(node.id)) {
        errors.push({
          line: node.line ?? 0,
          message: `the id "${node.id}" is already used in "${baseId}"`,
        });
      }
    };
    added.forEach((node) => {
      one(node);
      walk(node, one);
    });
  };
  // a verb takes the bare id: "#id" is read as the id of the verb's own line
  /** The ids a verb names, or null with an error for a missing or "#" one. */
  const targets = (op: SpecNode, at: number): string[] | null => {
    const list = op.type === "remove" ? op.text.split(",") : [op.text];
    const ids = list.map((t) => t.trim().replace(/^\^/, "")).filter(Boolean);
    const hashed = ids.filter((id) => id.startsWith("#")).map((id) => id.slice(1));
    if (op.id) hashed.push(op.id);
    for (const id of hashed.filter(Boolean)) {
      errors.push({ line: at, message: `${op.type}: takes the bare id; write "${id}"` });
    }
    // a lone "#" names nothing
    if (hashed.includes("") || (!ids.length && !hashed.length)) {
      errors.push({
        line: at,
        message: `${op.type}: needs the id of a component in "${baseId}"; its ids are: ${known().join(", ") || "(none)"}`,
      });
    }
    return hashed.length || !ids.length ? null : ids;
  };
  // changes may be indented under "extends:" or follow it at the same level
  for (const op of [...head.children, ...tree.children.slice(1)]) {
    const at = op.line ?? 0;
    const ids = DIRECTIVES.has(op.type) && op.type !== "extends" ? targets(op, at) : [];
    if (!ids) continue;
    switch (op.type) {
      case "extends":
        errors.push({ line: at, message: `"extends:" must be the first line, and only once` });
        break;
      case "remove":
        for (const id of ids) {
          const hit = target(id, at, "remove");
          if (hit) hit.parent.children.splice(hit.parent.children.indexOf(hit.node), 1);
        }
        break;
      case "after":
      case "before": {
        const hit = target(ids[0], at, op.type);
        if (!hit) break;
        clash(op.children);
        const i = hit.parent.children.indexOf(hit.node) + (op.type === "after" ? 1 : 0);
        hit.parent.children.splice(i, 0, ...op.children);
        break;
      }
      case "rows": {
        const hit = target(ids[0], at, "rows");
        if (!hit) break;
        if (hit.node.type !== "grid") {
          errors.push({
            line: at,
            message: `rows: "${op.text}" is a ${hit.node.type}, not a grid`,
          });
        } else patchRows(hit.node, op, errors, source.replace(/\r/g, "").split("\n"), own);
        break;
      }
      case "overlay": {
        // "id", or "grid|row key|column header" as flow overlays name a cell
        const address = ids[0]
          .split("|")
          .map((part) => part.trim())
          .join("|");
        if (!target(address.split("|")[0], at, "overlay")) break;
        const wrong = addressError(out, address);
        if (wrong) {
          errors.push({ line: at, message: `overlay: ${wrong}` });
          break;
        }
        clash(op.children);
        out.children.push({ ...op, text: address });
        break;
      }
      case "replace": {
        const hit = target(ids[0], at, "replace");
        if (!hit) break;
        if (op.children.length !== 1) {
          errors.push({
            line: at,
            message: `replace: "${hit.node.id}" needs exactly one component indented under it, not ${op.children.length}`,
          });
          break;
        }
        const [node] = op.children;
        clash([node], hit.node);
        // the replacement keeps the id, so later variants can still target it
        node.id ??= hit.node.id;
        // a container replaced by a bare line keeps its children: only its title or options change
        if (!node.children.length && node.type === hit.node.type) node.children = hit.node.children;
        hit.parent.children.splice(hit.parent.children.indexOf(hit.node), 1, node);
        break;
      }
      default: {
        const named = op.id && index(out).has(op.id) ? op.id : "<id>";
        errors.push({
          line: at,
          message: `"${op.type}:" in a variant needs a command: "replace: ${named}", "after: <id>" or "before: <id>"`,
        });
      }
    }
  }
  return { tree: out, errors, warnings };
}

/**
 * Parses a block and, if it is a variant, applies it to the screen it
 * extends. Also reports a block with nothing to draw.
 */
export function resolve(source: string, options: ResolveOptions = {}): ParseResult {
  const result = resolveAt(source, options, [], options.ownLine ?? ((line) => line));
  const { tree, errors } = result;
  if (!firstLine(source)) {
    errors.push({ line: 1, message: "the block is empty; write at least one component" });
  } else if (!errors.length && !tree.children.length) {
    // a variant whose changes remove everything
    errors.push({
      line: 1,
      message: "the screen is empty after its changes; keep at least one component",
    });
  }
  return result;
}

// ---------- back to text ----------
/** Text as written in a spec: "\\#" for a #, and "\\(" for brackets that would be read as options. */
function escape(text: string): string {
  const out = text.replace(/#/g, "\\#");
  const tail = /\(([^()]*)\)\s*$/.exec(out);
  const cut = tail && !parseOptions(tail[0]).rest ? tail.index : out.length;
  // a literal backslash before a bracket is doubled, or it would read as an escape
  const head = out.slice(0, cut).replace(/\\\(/g, "\\\\(");
  return cut < out.length ? head + "\\" + out.slice(cut) : head;
}

function line(node: SpecNode): string {
  const opts = Object.entries(node.opts).map(([k, v]) => (v === 1 ? k : `${k}=${v}`));
  const shorthand = node.id && /^[a-z][a-z0-9-]*$/.test(node.id) ? `#${node.id}` : "";
  if (node.id && !shorthand) opts.push(`id=${node.id}`);
  if (node.type === "field" && node.children[0]) {
    const inner = node.children[0];
    return `field: ${node.text} | ${line({ ...inner, id: node.id, opts: { ...inner.opts, ...node.opts } })}`;
  }
  const text = [escape(node.text), shorthand, opts.length ? `(${opts.join(", ")})` : ""]
    .filter(Boolean)
    .join(" ");
  return text ? `${node.type}: ${text}` : node.type;
}

/** The tree as plain spec text: what a resolved variant amounts to. */
export function serialize(tree: SpecNode, indent = ""): string {
  const out: string[] = [];
  for (const node of tree.children) {
    out.push(indent + line(node));
    const body = node.type === "field" ? (node.children[0]?.body ?? []) : node.body;
    for (const b of body) out.push(indent + (node.type === "tree" ? b : b.trim()));
    if (node.type !== "field")
      out.push(
        ...serialize(node, indent + "  ")
          .split("\n")
          .filter(Boolean),
      );
  }
  return out.join("\n");
}
