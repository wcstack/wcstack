/**
 * `enable-ssr="markup-1"`: rows and branches written by a server that does not run wcstack (Rails, Django,
 * Laravel — docs/server-markup-format.md). The page keeps each structural template where it is written, and
 * after it what the server drew from it:
 *
 *     <template data-wcs="for: items"><li data-wcs="textContent: .name"></li></template>
 *     <!--wcs-rows--><!--wcs-row--><li>a</li><!--wcs-row--><li>b</li><!--wcs-end-->
 *
 * `<!--wcs-branch:N-->` … `<!--wcs-end-->` after an `if:` chain's last template holds its N-th branch. In a row or
 * a branch the templates in it are written again, each with its own region. This format is a promise; the marks
 * of @wcstack/server's output (ssr.ts) are not, so it has names of its own, turned into those here.
 */
import { config } from "../config";
import { NO_TEXT, stripInsignificantWhitespace } from "../dom/plan";

const MARK = /^\s*wcs-(?:(rows)|(row)|(end)|branch:(\d+))\s*$/;
const STRUCTURAL = /^\s*(for|if|elseif|else)\s*(?::|$)/;

/** What the page wrote where a view's anchor is now, for a warning about its region. */
export const names = new WeakMap<Node, string>();

const isBlank = (n: Node | null): boolean => n !== null && n.nodeType === 3 && (n as Text).data.trim() === "";

/** The node before `n`, blank text aside. */
function before(n: Node): Node | null {
  let p = n.previousSibling;
  while (isBlank(p)) p = p!.previousSibling;
  return p;
}

const structural = (n: Node | null): string | undefined =>
  n?.nodeType === 1 && (n as Element).localName === "template" ? STRUCTURAL.exec((n as Element).getAttribute(config.bindAttributeName) ?? "")?.[1] : undefined;

const fail = (what: string): never => {
  throw new Error(`[@wcstack/state] [wcs/server-markup] ${what} See https://github.com/wcstack/wcstack/blob/main/docs/server-markup-format.md`);
};

/**
 * Turns the format's marks under `container` into those of @wcstack/server's output, whose reader takes it from
 * there. `format`: `enable-ssr`'s value. `skip`: an element whose content is not the page's (a Light DOM component's). Throws, before it
 * changes anything, where the marks do not pair: what they hold is not known then. Returns the anchors it put
 * where the templates in rows and branches were.
 */
export function convertMarkup(container: Node, format: string, skip: (el: Element) => boolean): Node[] {
  if (format !== "markup-1") fail(`enable-ssr="${format}" is a format this version does not read (it reads "markup-1").`);
  const marks: [Comment, string][] = [];
  const templates: [Element, string][] = [];
  /** The open regions: whether each is a list's. */
  const open: boolean[] = [];
  const w = document.createTreeWalker(container, 129, { acceptNode: (n) => (n.nodeType === 1 && skip(n as Element) ? 2 : 1) });
  for (let n = w.nextNode(); n !== null; n = w.nextNode()) {
    if (n.nodeType === 1) {
      const type = structural(n);
      if (type) names.set(n, `"${(n as Element).getAttribute(config.bindAttributeName)}"`);
      if (type && open.length > 0) templates.push([n as Element, { for: config.commentForPrefix, if: config.commentIfPrefix, elseif: config.commentElseIfPrefix }[type] ?? config.commentElsePrefix]);
      continue;
    }
    const m = MARK.exec((n as Comment).data);
    if (m === null) continue;
    const text = `<!--${(n as Comment).data.trim()}-->`;
    if (m[2]) {
      if (open[open.length - 1] !== true) fail(`${text} is not in a list's region (<!--wcs-rows--> … <!--wcs-end-->).`);
      marks.push([n as Comment, "wcs-|"]);
    } else if (m[3]) {
      if (open.pop() === undefined) fail(`${text} ends nothing.`);
      marks.push([n as Comment, "wcs-]"]);
    } else {
      const type = structural(before(n));
      if (type === undefined || (type === "for") !== !!m[1]) fail(`${text} has no ${m[1] ? "for:" : "if: / elseif: / else:"} <template> right before it.`);
      open.push(!!m[1]);
      marks.push([n as Comment, m[1] ? "wcs-[" : `wcs-[:${m[4]}`]);
    }
  }
  if (open.length > 0) fail("A region has no <!--wcs-end-->.");
  if (marks.length === 0) return [];

  // the whitespace a template language leaves: a plan has none at a row's top level, nor between the parts of a table
  let depth = 0;
  for (const [mark, data] of marks) {
    if (data.startsWith("wcs-[")) while (isBlank(mark.previousSibling)) mark.previousSibling!.remove();
    if (data === "wcs-]") depth--;
    else if (data !== "wcs-|") depth++;
    // up to the next mark beside it, in the region or in one around it
    let n = depth > 0 ? mark.nextSibling : null;
    while (n !== null && (n.nodeType !== 8 || !MARK.test((n as Comment).data))) {
      const next: ChildNode | null = n.nextSibling;
      if (isBlank(n)) n.remove();
      else if (n.nodeType === 1 && !skip(n as Element)) stripInsignificantWhitespace(n, new Set(), NO_TEXT.has((n as Element).localName));
      n = next;
    }
  }
  for (const [mark, data] of marks) mark.data = data;
  // the row's plan has an anchor where its template was
  return templates.map(([t, prefix]) => {
    const anchor = document.createComment(prefix);
    names.set(anchor, names.get(t)!);
    t.replaceWith(anchor);
    return anchor;
  });
}
