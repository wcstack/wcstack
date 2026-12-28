// Markup that arrives after the page was bound: which of its elements have bindings, and handing them over.
import { bindSubtree, getBinder } from "./protocol/binder.js";

const BIND = "data-wcs";
/** On an element of new markup that has something to bind, until it is handed over. */
export const NEW = "data-wcs-new";

const STRUCTURAL = /^\s*(for|if|elseif|else)\s*(:|$)/;

/** Whether what is directly in `el`, as the server wrote it, is @wcstack/state's to draw: a template, a `{{ }}`, a comment binding. */
export function drawsIn(el: Element): boolean {
  for (const n of el.childNodes) {
    if (n.nodeType === Node.TEXT_NODE ? (n as Text).data.includes("{{")
      : n.nodeType === Node.COMMENT_NODE ? /^\s*(@@|wcs-)/.test((n as Comment).data)
      : (n as Element).localName === "template" && STRUCTURAL.test((n as Element).getAttribute(BIND) ?? "")) return true;
  }
  return false;
}

/** Marks what has bindings in new markup. Turbo copies the markup it is given, so the elements themselves are not kept. */
export function markNew(scope: ParentNode): void {
  for (const el of scope.querySelectorAll("*")) if (el.hasAttribute(BIND) || drawsIn(el)) el.setAttribute(NEW, "");
}

/** Hands over what markNew marked and is in the page now, outermost first: the binder leaves alone what it walked. */
export function bindNew(): void {
  const found = [...document.querySelectorAll(`[${NEW}]`)];
  for (const el of found) el.removeAttribute(NEW);
  for (const el of found) if (el.isConnected) bindSubtree(el);
}

/** Lets go of what is about to leave the page for good. */
export const release = (el: Element): void => getBinder()?.release?.(el);
