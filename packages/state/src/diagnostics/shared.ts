import { config } from "../config";
import type { RowPlan, Spec } from "../dom/view";
import { parseBindTextsForElement } from "../parser/parseBindTextsForElement";

/**
 * How long after the page's `load` — or after a state's bindings are built and its `$connectedCallback` ran,
 * when that is later — a bound custom element may still be undefined. `load` waits for every script the page
 * names, module graphs included: what is missing then is a dynamic import (an autoloader, a lazy route) or a
 * script the page forgot, and a dynamic import on a slow network takes a few seconds (5 s is the timeout
 * `<wcs-defined>`'s README shows for a load failure). The warning says "5 s after the page was ready": keep it
 * in step.
 */
export const UNDEFINED_AFTER = 5000;

export const warn = (text: string): void => console.warn(`[@wcstack/state] ${text}`);

/** An element's class, from the registry that defines it: a scoped one of its shadow root, or the global one (dom/wc.ts registryOf). */
export const classOf = (el: Element): any => (((el as any).customElementRegistry ?? customElements) as CustomElementRegistry).get(el.localName);

/** An element's bindings (`text`, its `data-wcs`), read with the page walk's parser. Null when they do not parse: the walk failed there. */
export function textsOf(text: string | null): ReturnType<typeof parseBindTextsForElement> | null {
  try {
    return text === null ? [] : parseBindTextsForElement(text);
  } catch {
    return null;
  }
}

/** Runs `fn` `ms` after the page's `load`, or after now when it is over. */
export function afterLoad(fn: () => void, ms?: number): void {
  const wait = (): void => void setTimeout(fn, ms);
  if (document.readyState === "complete") wait();
  else document.defaultView?.addEventListener("load", wait, { once: true });
}

/** What of a root is bound: a document's `<body>` (null while it has none), a shadow root itself. */
export const containerOf = (root: Node): Element | null => (root.nodeType === 9 ? (root as Document).body : root) as Element | null;

/** The elements under `root` that carry bindings. */
export const boundIn = (root: ParentNode): NodeListOf<Element> => root.querySelectorAll(`[${config.bindAttributeName}]`);

/** The member `name` of a declaration's list, which may be anything. */
export const memberOf = (list: unknown, name: string): any => (Array.isArray(list) ? list.find((m) => m?.name === name) : undefined);

export function findDescriptor(o: object, key: string): PropertyDescriptor | undefined {
  for (let x: object | null = o; x !== null && x !== Object.prototype; x = Object.getPrototypeOf(x)) {
    const d = Object.getOwnPropertyDescriptor(x, key);
    if (d !== undefined) return d;
  }
  return undefined;
}

export function keysOf(o: object): string[] {
  const out = new Set<string>();
  for (let x: object | null = o; x !== null && x !== Object.prototype; x = Object.getPrototypeOf(x)) {
    for (const k of Object.getOwnPropertyNames(x)) if (k[0] !== "$" && k !== "constructor") out.add(k);
  }
  return [...out];
}

export const describeState = (e: Element): string => {
  for (const a of ["src", "state", "json"]) if (e.hasAttribute(a)) return `<${e.localName} ${a}${a === "json" ? "" : `="${e.getAttribute(a)}"`}>`;
  return `<${e.localName}>`;
};

/** An element as its tag is written, its bindings cut at 60 characters. */
export function tagOf(x: Element): string {
  const text = x.getAttribute(config.bindAttributeName)!;
  return `<${x.localName} ${config.bindAttributeName}="${text.length > 60 ? `${text.slice(0, 57)}...` : text}">`;
}

export const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function walkPlan(plan: RowPlan, match: (s: Spec) => boolean, visit: (s: Spec, el: Element) => void, seen?: WeakSet<RowPlan>): void {
  if (seen) {
    if (seen.has(plan)) return;
    seen.add(plan);
  }
  for (const s of plan.specs) {
    if (s.plan !== null) walkPlan(s.plan, match, visit, seen);
    for (const br of s.branches ?? []) walkPlan(br.plan, match, visit, seen);
    if (match(s)) {
      let n: Node = plan.fragment;
      for (const i of plan.nodePaths[s.node]) n = n.childNodes[i];
      visit(s, n as Element);
    }
  }
}
