import { bindNew, markNew, release } from "./bindings.js";
import { beforeAttribute, beforeElement, mergeSeeds } from "./morph.js";
import { enter, leave, pageWritten, setWritten } from "./page.js";
import { takeSeeds } from "./state.js";

/** The part of Turbo's `<turbo-stream>` this package reads. */
interface IStream extends HTMLElement {
  readonly action: string;
  readonly targetElements: Element[];
  readonly duplicateChildren: Element[];
  readonly duplicateSiblings: Element[];
  readonly templateElement: HTMLTemplateElement;
}

/** What a stream's action takes out of the page. */
function takenOut(stream: IStream): Element[] {
  switch (stream.action) {
    case "replace": case "remove": return stream.targetElements;
    case "update": return stream.targetElements.flatMap((el) => [...el.children]);
    case "append": case "prepend": return stream.duplicateChildren;
    case "before": case "after": return stream.duplicateSiblings;
    default: return [];
  }
}

/** Drive: a page is about to be shown. */
function beforeRender(event: Event): void {
  const { newBody, renderMethod } = (event as CustomEvent<{ newBody: HTMLElement; renderMethod?: string }>).detail;
  if (renderMethod !== "morph") return enter(newBody);
  const before = pageWritten();
  setWritten(newBody);
  mergeSeeds(before, newBody);
  // what @wcstack/server wrote for the first drawing: nothing reads it in a page that is bound
  newBody.querySelector("wcs-ssr")?.remove();
  markNew(newBody);
}

function beforeFrameRender(event: Event): void {
  const frame = event.target as Element;
  const { newFrame, renderMethod } = (event as CustomEvent<{ newFrame: Element; renderMethod?: string }>).detail;
  if (renderMethod !== "morph") {
    for (const child of frame.children) {
      // (Turbo moves a permanent element into the new content: it does not leave)
      if (!child.matches("[data-turbo-permanent]") && !child.querySelector("[data-turbo-permanent]")) release(child);
    }
  }
  takeSeeds(newFrame);
  markNew(newFrame);
}

function beforeStreamRender(event: Event): void {
  const detail = (event as CustomEvent<{ render: (stream: IStream) => Promise<void> }>).detail;
  const render = detail.render;
  detail.render = async (stream) => {
    if (stream.getAttribute("method") !== "morph") for (const el of takenOut(stream)) release(el);
    // (a refresh has no template, and Turbo's getter makes one)
    if (stream.firstElementChild) {
      const { content } = stream.templateElement;
      takeSeeds(content);
      markNew(content);
    }
    await render(stream);
    bindNew();
  };
}

/** Whether the page is bound already: a comment stands where a `for:` / `if:` template was. */
function drawn(): boolean {
  // (@wcstack/server writes such comments too; its `<wcs-ssr>` is in the page until the page is bound)
  if (document.querySelector("wcs-ssr")) return false;
  const comments = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
  while (comments.nextNode()) if (/^wcs-(for|if)$/.test((comments.currentNode as Comment).data)) return true;
  return false;
}

let installed = false;

/**
 * Has the page's Turbo and its `<wcs-state>` work together. It listens to Turbo's events and reaches the state through
 * its public ways only, so neither has to be loaded yet. Call it before @wcstack/state binds the page: the page as the
 * server wrote it is what Back starts from.
 */
export function bootstrapTurbo(): void {
  if (installed) return;
  installed = true;
  const on = (type: string, listener: (event: Event) => void): void => document.addEventListener(type, listener);
  if (drawn()) {
    console.warn("[@wcstack/turbo] @wcstack/state had bound the page before this script ran, so Back asks the server for it again. Put this script before the one of @wcstack/state (or of wcstack).");
    const meta = document.createElement("meta");
    meta.name = "turbo-cache-control";
    meta.content = "no-cache";
    document.head.append(meta);
  } else setWritten(document.body);
  on("turbo:before-cache", leave);
  on("turbo:before-render", beforeRender);
  on("turbo:render", bindNew);
  on("turbo:before-frame-render", beforeFrameRender);
  on("turbo:frame-render", bindNew);
  on("turbo:before-stream-render", beforeStreamRender);
  on("turbo:before-morph-element", beforeElement);
  on("turbo:before-morph-attribute", beforeAttribute);
}
