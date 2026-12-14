/**
 * The scripts of a page, run as a browser runs them (HTML, "The script element").
 *
 * - The page is read from its start, and a classic script runs where it is reached: it finds what is
 *   before it, as plain elements yet, and not what comes after.
 * - Deferred scripts and modules wait for the end of the page and run in its order, the next one once the
 *   one before is over or waits for something.
 * - What the page's code adds runs too: at once when it is written there, a little later from a file.
 *
 * A script from another site has no network to come over, and a module may import what is not to be had
 * here: it does not run, and the answer says which and why.
 */
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers";
import { setInnerHTML } from "@wcstack/server";
import { textOf } from "./json.js";
import { autoOf, canHookModules, whyNotHere, type PageModules } from "./modules.js";
import { onlyImports, scriptKind, scriptName } from "./page.js";
import { isFile } from "./site.js";

export interface PageScripts {
  /** Reads markup into an element of the page, as the parser does, with the scripts that run there. */
  read(markup: string, parent: Element): void;
  /** Takes a script that the page's code has put in the document. */
  added(script: Element): void;
  /** Runs the scripts that waited for the end of the page. */
  runDeferred(): Promise<void>;
  /** Waits for the scripts that came from files meanwhile. */
  settled(): Promise<void>;
  /** The scripts that did not run, each with why. */
  notRun(): string[];
}

export interface PageScriptsOptions {
  readonly modules: PageModules;
  readonly origin: string;
  /** The path under the host's root that a URL of the page's origin names, whether or not a file is there. */
  readonly fileOf: (url: URL) => string | null;
  /** Runs a classic script: `url` is what it goes by, `onWrite` takes what it writes into the page. Throws what it throws. */
  readonly run: (code: string, script: Element, url: string, onWrite: ((markup: string) => void) | null) => void;
  /** Defines the elements of a wcstack package, as its `/auto` does. */
  readonly define: (name: string) => void;
  /** Hears of what a module threw, as the window does, and says it on the console with the script's name. */
  readonly onThrown: (error: unknown) => void;
  readonly onError: (text: string) => void;
}

/** What a head holds; a browser takes anything else for the body's. */
const IN_HEAD = new Set(["base", "title", "meta", "link", "style", "script", "template"]);

/** What belongs to the elements that hold it: they report what is wrong with it, or say nothing. */
const OWNED = "wcs-state, wcs-guard-handler";

/** A script as a message names it. */
function tagOf(script: Element): string {
  const type = scriptKind(script) === "module" ? ` type="module"` : "";
  const src = script.getAttribute("src");
  return `<script${type}${src === null ? "" : ` src="${src}"`}>`;
}

/** `<template shadowrootmode>` as a browser's parser takes it: the shadow root of the element around it. */
function attachShadowRoots(root: ParentNode): void {
  for (const template of [...root.querySelectorAll<HTMLTemplateElement>("template[shadowrootmode]")]) {
    const host = template.parentElement;
    const mode = template.getAttribute("shadowrootmode");
    if (host === null || host.shadowRoot !== null || (mode !== "open" && mode !== "closed")) continue;
    const shadow = host.attachShadow({ mode });
    shadow.appendChild(template.content);
    template.remove();
    attachShadowRoots(shadow);
  }
}

const aTurn = (): Promise<void> => new Promise((done) => { setImmediate(done); });

export function runScripts({ modules, origin, fileOf, run, define, onThrown, onError }: PageScriptsOptions): PageScripts {
  /** The scripts that were started, or could not be. */
  const taken = new WeakSet<Element>();
  const deferred: Element[] = [];
  const missing = new Map<Element, string>();
  /** The scripts from files that run when they are there, one after another. */
  let coming: Promise<void> = Promise.resolve();

  const tell = (script: Element, type: "load" | "error"): void => {
    script.dispatchEvent(new Event(type));
  };
  const cannot = (script: Element, why: string): void => {
    missing.set(script, why);
    tell(script, "error");
  };

  /** Where a script's file is: its address and its path — or a wcstack package, which is here already, or why it is not to be had. */
  const locate = (script: Element): { readonly url: URL; readonly file: string } | { readonly auto: string } | { readonly why: string } => {
    const src = script.getAttribute("src") as string;
    if (src.trim() === "" || !URL.canParse(src, document.baseURI)) return { why: "its src is no address" };
    const url = new URL(src, document.baseURI);
    if (url.origin !== origin) {
      const auto = autoOf(url.href);
      return auto === null ? { why: "there is no network here" } : { auto };
    }
    const file = fileOf(url);
    if (file === null) return { why: "it is outside the directory this server reads pages from" };
    return isFile(file) ? { url, file } : { why: `there is no file "${url.pathname}" under the directory this server reads pages from` };
  };

  const runClassic = (script: Element, onWrite: ((markup: string) => void) | null): void => {
    let code = script.textContent ?? "";
    let url: string;
    const fromFile = script.hasAttribute("src");
    if (fromFile) {
      const found = locate(script);
      if ("why" in found) return cannot(script, found.why);
      if ("auto" in found) {
        define(found.auto);
        return tell(script, "load");
      }
      code = readFileSync(found.file, "utf8");
      url = modules.scriptUrl(found.file, found.url.href);
    } else url = modules.scriptUrl(null, document.baseURI);
    try {
      run(code, script, url, onWrite);
    } catch (error) {
      // (the page goes on, as in a browser)
      onError(`Uncaught exception in the page's ${tagOf(script)}: ${textOf(error)}`);
    }
    if (fromFile) tell(script, "load");
  };

  const runModule = async (script: Element): Promise<void> => {
    const fromFile = script.hasAttribute("src");
    const code = script.textContent ?? "";
    const found = fromFile ? locate(script) : { code };
    if ("why" in found) return cannot(script, found.why);
    if ("auto" in found) {
      define(found.auto);
      return tell(script, "load");
    }
    const owned = script.closest(OWNED) !== null;
    if (!canHookModules) {
      const names = fromFile ? null : onlyImports(code)?.map(autoOf);
      if (names?.every((name) => name !== null) === true) names.forEach((name) => { define(name as string); });
      else if (!owned) cannot(script, "a module of the page runs on Node 22.15 or later");
      return;
    }
    const going = modules.run(found);
    const end = going.done.then(() => {
      if (fromFile) tell(script, "load");
    }, (error: unknown) => {
      const why = going.began ? null : whyNotHere(error);
      if (why !== null) {
        if (owned) tell(script, "error");
        else cannot(script, why);
        return;
      }
      onThrown(error);
      if (!owned) onError(`Uncaught exception in the page's ${tagOf(script)}: ${textOf(error)}`);
    });
    await going.reached();
    await Promise.race([end, aTurn()]);
  };

  const later = (script: Element): void => {
    coming = coming.then(aTurn).then(() => (scriptKind(script) === "module" ? runModule(script) : runClassic(script, null)));
  };

  /** A script the parser has come to the end of. */
  const reached = (script: Element, parent: Element): void => {
    const kind = scriptKind(script);
    if (taken.has(script) || kind === "none") return;
    taken.add(script);
    const fromFile = script.hasAttribute("src");
    if (script.hasAttribute("async") && (kind === "module" || fromFile)) later(script);
    else if (kind === "module" || (fromFile && script.hasAttribute("defer"))) deferred.push(script);
    else {
      // (the parser is at the script: what it writes comes next, and at once)
      runClassic(script, (markup) => { read(markup, parent); });
    }
  };

  /**
   * Puts a node at the end of `parent`, as the parser does: an element first, then what is in it, one
   * after another — or all at once, when nothing in it runs before the page is read.
   */
  const put = (node: Node, parent: Node): void => {
    const acts = ({ localName }: Element): boolean => localName === "script" || customElements.get(localName) !== undefined;
    const element = node as Element;
    if (node.nodeType !== 1 || element.localName === "noscript" || !(acts(element) || [...element.querySelectorAll("*")].some(acts))) {
      parent.appendChild(node);
      return;
    }
    if (element.localName === "script") {
      parent.appendChild(element);
      reached(element, parent as Element);
      return;
    }
    const children = [...element.childNodes];
    for (const child of children) element.removeChild(child);
    const open = customElements.get(element.localName) === undefined ? element : made(element);
    parent.appendChild(open);
    for (const child of children) put(child, open);
  };

  /** An element whose class is there as the parser comes to it: its constructor runs first, and finds no attributes. */
  const made = (read: Element): Element => {
    try {
      const element = document.createElement(read.localName);
      for (const { name, value } of read.attributes) element.setAttribute(name, value);
      return element;
    } catch (error) {
      onThrown(error);
      onError(`Uncaught exception in the page: ${textOf(error)}`);
      // (an element of no class, for good)
      return Object.setPrototypeOf(read, HTMLUnknownElement.prototype) as Element;
    }
  };

  const read = (markup: string, parent: Element): void => {
    const holder = document.createElement("div");
    setInnerHTML(holder, markup);
    attachShadowRoots(holder);
    for (const node of [...holder.childNodes]) {
      if (parent !== document.head || IN_HEAD.has((node as Element).localName)) put(node, parent);
    }
  };

  return {
    read,
    added(script) {
      if (taken.has(script) || scriptKind(script) === "none") return;
      taken.add(script);
      if (scriptKind(script) === "module" || script.hasAttribute("src")) later(script);
      else runClassic(script, null);
    },
    async runDeferred() {
      // (one may add another, and that one comes by itself)
      for (const script of deferred) {
        if (scriptKind(script) === "module") await runModule(script);
        else runClassic(script, null);
      }
    },
    async settled() {
      for (let last: Promise<void> | null = null; last !== coming;) {
        last = coming;
        await last;
      }
    },
    notRun: () => [...missing].map(([script, why]) => `${scriptName(script)} — ${why}`),
  };
}
