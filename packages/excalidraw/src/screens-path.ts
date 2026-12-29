// Which screens file an embed `[[path#^id]]` means. The CLI (Node) and
// @wiredown/gitea (the browser) share these pieces of the rule. Locations are
// URLs (`file:` in Node), so both runtimes resolve them the same way.
//
// Every search is bounded by a root, a directory URL ending in `/` that
// holds the flow: in Node the git repository's root, else the Obsidian
// vault's, else the parent of the flow's directory; on a forge, the
// repository's raw-content root. Nothing outside the root is ever read.
//
// The path written is the screens file's path from the root. A reader takes
// `./x` and `../x` from the flow's directory; any other path names a file by
// its path from the root or, failing that, by a trailing part of it, as
// Obsidian links do (`screens`, `checkout/screens`).

/** The image files render draws when an image embeds one whole: `[[pic.png]]`. */
export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;

/** The media type of a file `IMAGE_FILE` matches, from its extension. */
export function imageMediaType(path: string): string {
  const type = /[^.]*$/.exec(path)![0].toLowerCase();
  return `image/${{ jpg: "jpeg", svg: "svg+xml" }[type] ?? type}`;
}

/** An embed path as a file name: `.md` is added unless it names a Markdown or image file. */
const fileName = (embedPath: string) =>
  /\.md$/i.test(embedPath) || IMAGE_FILE.test(embedPath) ? embedPath : `${embedPath}.md`;

/** Whether an embed path is relative to the flow's directory (`./x`, `../x`). */
export const isRelativeEmbed = (embedPath: string) => /^\.\.?\//.test(embedPath);

/**
 * The path to write in a new embed of `screensUrl`: its path from `root`,
 * without `.md`, such as `docs/checkout/screens`. Undefined if the file is
 * outside `root`.
 */
export function embedPathFor(screensUrl: string, root: string): string | undefined {
  if (!screensUrl.startsWith(root)) return undefined;
  return decodeURIComponent(screensUrl.slice(root.length)).replace(/\.md$/i, "");
}

/**
 * Where an embed's screens file may be, in the order a reader that cannot
 * list the root tries them, or undefined if the path points outside the
 * root (absolute, a `..` segment in a path not starting `./` or `../`, or
 * a candidate that normalises outside it):
 * - `./x` or `../x`: only that file, from the flow's directory;
 * - otherwise the path from the root, then the path from the flow's
 *   directory and from each one above it, nearest first.
 * The first candidate is the only one that is never a suffix match.
 */
export function embedCandidates(
  flowUrl: string,
  embedPath: string,
  root: string,
): string[] | undefined {
  const relative = isRelativeEmbed(embedPath);
  if (
    /^[\\/]|^[a-z][\w+.-]*:/i.test(embedPath) ||
    embedPath.includes("\\") ||
    (!relative && embedPath.split("/").includes(".."))
  )
    return undefined;
  const file = fileName(embedPath).split("/").map(encodeURIComponent).join("/");
  const flowDir = new URL(".", flowUrl).href;
  const dirs = relative ? [flowDir] : [root];
  if (!relative)
    for (let dir = flowDir; dir !== root && dir.startsWith(root); dir = new URL("..", dir).href)
      dirs.push(dir);
  const urls = dirs.map((dir) => new URL(file, dir).href);
  return urls.every((url) => url.startsWith(root)) ? urls : undefined;
}

/**
 * The first candidate that `exists` (`{ ok: true, url }`), else why not:
 * `outside` if the path points outside the root, `missing` if no candidate
 * exists. In the browser, `exists` is a fetch.
 */
export async function resolveEmbedPath(
  flowUrl: string,
  embedPath: string,
  exists: (url: string) => Promise<boolean>,
  root: string,
): Promise<{ ok: true; url: string } | { ok: false; reason: "missing" | "outside" }> {
  const candidates = embedCandidates(flowUrl, embedPath, root);
  if (!candidates) return { ok: false, reason: "outside" };
  for (const url of candidates) if (await exists(url)) return { ok: true, url };
  return { ok: false, reason: "missing" };
}

/**
 * Why an embed's path did not resolve: `no ../ui.md was found from <dir>`
 * for a relative path, else `no ui.md was found in <root>`.
 */
export function embedNotFound(embedPath: string, flowDir: string, root: string): string {
  const file = fileName(embedPath);
  return isRelativeEmbed(embedPath)
    ? `no ${file} was found from ${flowDir}`
    : `no ${file} was found in ${root}`;
}
