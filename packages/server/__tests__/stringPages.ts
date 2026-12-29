/** Compares what `@wcstack/state/string` draws with the server's DOM. */
import { parseFragment, serialize } from 'parse5';

type Node = any;

/** A style's declarations with what a DOM rewrites in their values (quotes, spaces, `0` → `0px`) taken out. */
const style = (text: string): string =>
  text.split(/;(?![^("]*[)"])/).map((d) => d.replace(/["'\s]/g, '').toLowerCase()).filter(Boolean).sort().join(';');

/**
 * What does not count (docs/server-lite-design.md §7): the order of attributes, an empty class and the spaces in one, the form of a
 * style's values, the numbers of the kept templates.
 */
export function normalize(html: string): string {
  const root = parseFragment(html) as Node;
  const ids = new Map<string, string>();
  const number = (id: string): string => {
    if (!ids.has(id)) ids.set(id, `#${ids.size}`);
    return ids.get(id)!;
  };
  const walk = (n: Node): void => {
    if (n.nodeName === '#comment' && n.data.startsWith('wcs-p:')) n.data = `wcs-p:${number(n.data.slice(6))}`;
    if (n.attrs) {
      for (const a of n.attrs) {
        if (a.name === 'class') a.value = [...new Set(a.value.split(/\s+/).filter(Boolean))].join(' ');
        if (a.name === 'style') a.value = style(a.value);
      }
      n.attrs = n.attrs.filter((a: Node) => !((a.name === 'class' || a.name === 'style') && a.value === ''));
      n.attrs.sort((a: Node, b: Node) => (a.name < b.name ? -1 : 1));
    }
    for (const c of n.childNodes ?? []) walk(c);
    if (n.content) walk(n.content);
  };
  walk(root);
  const idOf = (t: Node): Node => t.attrs.find((a: Node) => a.name === 'id');
  const kept = (n: Node): void => {
    if (n.tagName === 'wcs-ssr') {
      const own = n.childNodes.filter((c: Node) => c.tagName === 'template');
      for (const t of own) idOf(t).value = number(idOf(t).value);
      own.sort((a: Node, b: Node) => (idOf(a).value < idOf(b).value ? -1 : 1));
      n.childNodes = [...n.childNodes.filter((c: Node) => c.tagName !== 'template'), ...own];
    }
    for (const c of n.childNodes ?? []) kept(c);
  };
  kept(root);
  return serialize(root);
}
