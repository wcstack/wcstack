/** happy-dom's own ways into a tree: what goes through a whole page many times goes by these. */

/** A symbol happy-dom keeps something of its own under, by its description. */
export function symbolIn(object: object, name: string): symbol {
  for (let at: object | null = object; at !== null; at = Object.getPrototypeOf(at) as object | null) {
    const found = Object.getOwnPropertySymbols(at).find((symbol) => symbol.description === name);
    if (found !== undefined) return found;
  }
  throw new Error(`@wcstack/mcp: this version of happy-dom has no "${name}": it is another than the one the host was made for.`);
}

let children: symbol | undefined;
let shadow: symbol | undefined;

/**
 * The elements under a node, in the order of the page (`querySelectorAll("*")` takes many times as long).
 * `deep`: those in shadow roots too, closed ones as well.
 */
export function elementsIn(root: Node, deep = false, out: Element[] = []): Element[] {
  if (children === undefined) {
    // (of an element made for it: a form is a proxy, which shows none of them)
    const probe = (root.ownerDocument ?? root as Document).createElement("i");
    [children, shadow] = [symbolIn(probe, "elementArray"), symbolIn(probe, "shadowRoot")];
  }
  for (const element of (root as unknown as Record<symbol, readonly Element[]>)[children]) {
    out.push(element);
    if (deep) {
      const inside = (element as unknown as Record<symbol, ShadowRoot | null>)[shadow as symbol];
      if (inside !== null) elementsIn(inside, deep, out);
    }
    elementsIn(element, deep, out);
  }
  return out;
}
