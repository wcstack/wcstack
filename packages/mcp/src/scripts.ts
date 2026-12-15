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
import { nextTick } from "node:process";
import { setImmediate } from "node:timers";
import { setInnerHTML } from "@wcstack/server";
import { textOf } from "./json.js";
import { autoOf, canHookModules, whyNotHere, type PageModules } from "./modules.js";
import { copyAttributes, onlyImports, putBack, scriptKind, scriptName, withoutTexts } from "./page.js";
import { isFile } from "./site.js";
import { elementsIn } from "./tree.js";

export interface PageScripts {
  /** Reads markup into an element of the page, as the parser does, with the scripts that run there. */
  read(markup: string, parent: Element): Promise<void>;
  /** Takes a script that the page's code has put in the document. */
  added(script: Element): void;
  /** Runs the scripts that waited for the end of the page. */
  runDeferred(): Promise<void>;
  /** Waits for the scripts that came from files meanwhile. */
  settled(): Promise<void>;
  /** The scripts that did not run, each with why. One that cannot run later is told of by `onNote`. */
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
  /** Does something without the classes of custom elements (src/upgrade.ts). */
  readonly withoutClasses: <T>(work: () => T) => T;
  /** Keeps a script from running by itself when it comes into the document. */
  readonly started: (script: Element) => void;
  /** Hears of what a module threw, as the window does, and says it on the console with the script's name. */
  readonly onThrown: (error: unknown) => void;
  readonly onError: (text: string) => void;
  readonly onNote: (text: string) => void;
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

/** Waits for all that is to be done at once (promises that are settled), and for no timer: as a browser does after each script. */
const drained = (): Promise<void> => new Promise((done) => { nextTick(done); });

export function runScripts({ modules, origin, fileOf, run, define, withoutClasses, started, onThrown, onError, onNote }: PageScriptsOptions): PageScripts {
  /** The scripts that were started, or could not be. */
  const taken = new WeakSet<Element>();
  const deferred: [script: Element, imports: number][] = [];
  const missing = new Map<Element, string>();
  /** The scripts that did not run were asked for: what comes after that is news. */
  let isTold = false;
  /** The scripts from files that run when they are there, one after another. */
  let coming: Promise<void> = Promise.resolve();

  const tell = (script: Element, type: "load" | "error"): void => {
    script.dispatchEvent(new Event(type));
  };
  const cannot = (script: Element, why: string): void => {
    missing.set(script, why);
    if (isTold) onNote(`The page's ${tagOf(script)} did not run: ${why}`);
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

  const runModule = async (script: Element, imports?: number): Promise<void> => {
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
    const going = modules.run(found, imports);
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
      // (it was there, and that is all the event says)
      if (fromFile) tell(script, "load");
      if (!owned) onError(`Uncaught exception in the page's ${tagOf(script)}: ${textOf(error)}`);
    });
    await going.reached();
    await Promise.race([end, aTurn()]);
  };

  const later = (script: Element): void => {
    coming = coming.then(aTurn).then(() => (scriptKind(script) === "module" ? runModule(script) : runClassic(script, null))).then(drained);
  };

  const takeMap = (script: Element): void => {
    if (/^importmap$/i.test(script.getAttribute("type") ?? "")) modules.addImports(script.textContent ?? "");
  };

  /** A script the parser has come to the end of: whether it ran. */
  const reached = (script: Element, parent: Element): boolean => {
    const kind = scriptKind(script);
    takeMap(script);
    if (taken.has(script) || kind === "none") return false;
    taken.add(script);
    const fromFile = script.hasAttribute("src");
    if (script.hasAttribute("async") && (kind === "module" || fromFile)) later(script);
    // (a module finds its imports by the maps there are when the parser is at it)
    else if (kind === "module" || (fromFile && script.hasAttribute("defer"))) deferred.push([script, modules.imports()]);
    else {
      // (the parser is at the script: what it writes comes next, and at once)
      runClassic(script, (markup) => {
        const steps = reading(markup, parent);
        while (steps.next().done !== true);
      });
      return true;
    }
    return false;
  };

  /** The elements in a node (and itself) that are such, and all that are around them, up to the node. */
  const around = (node: Node, isSuch: (element: Element) => boolean): Set<Node> => {
    const out = new Set<Node>();
    if (node.nodeType !== 1) return out;
    for (const element of [node as Element, ...elementsIn(node)]) {
      if (!isSuch(element) || element.closest("noscript") !== null) continue;
      for (let at: Node | null = element; at !== null && !out.has(at); at = at === node ? null : at.parentNode) out.add(at);
    }
    return out;
  };

  /** What was in the elements that are put in piece by piece, from the first piece on. */
  const inside = new Map<Node, readonly Node[]>();
  /** Takes a tree apart for that: the innermost first, as each move goes through all that is in what is moved. */
  const apart = (node: Node, acts: ReadonlySet<Node>): void => {
    const { localName } = node as Element;
    if (!acts.has(node) || localName === "script") return;
    const all = [...node.childNodes];
    // (what is in a plain element before the first of them may come in with it)
    const children = localName.includes("-") ? all : all.slice(all.findIndex((child) => acts.has(child)));
    for (const child of children) apart(child, acts);
    for (const child of [...children].reverse()) node.removeChild(child);
    inside.set(node, children);
  };

  /**
   * Puts a node at the end of `parent`, as the parser does: an element first, then what is in it, one
   * after another — or all at once, when nothing in it does something as it comes in. Stops after each
   * script. `scripts`: the scripts, and all around them.
   */
  function* put(node: Node, parent: Node, scripts: ReadonlySet<Node>, defined?: ReadonlySet<Node>): Generator<void> {
    // (without a script in it, no class comes while it is put in: those there are now are all there are)
    let acts = scripts.has(node) ? scripts : defined;
    if (acts === undefined) {
      acts = around(node, ({ localName }) => localName.includes("-") && customElements.get(localName) !== undefined);
      apart(node, acts);
    }
    if (!acts.has(node)) {
      parent.appendChild(node);
      return;
    }
    const element = node as Element;
    if (element.localName === "script") {
      parent.appendChild(element);
      if (reached(element, parent as Element)) yield;
      return;
    }
    const open = customElements.get(element.localName) === undefined ? element : made(element);
    parent.appendChild(open);
    for (const child of inside.get(element) ?? []) yield* put(child, open, scripts, acts === scripts ? undefined : acts);
  }

  /** An element whose class is there as the parser comes to it: its constructor runs first, and finds no attributes. */
  const made = (read: Element): Element => {
    // (one that fails is an element of no class)
    const element = document.createElement(read.localName);
    copyAttributes(read, element);
    const { shadowRoot } = read;
    if (shadowRoot !== null && element.shadowRoot === null) element.attachShadow({ mode: shadowRoot.mode }).append(...shadowRoot.childNodes);
    return element;
  };

  function* reading(markup: string, parent: Element): Generator<void> {
    const holder = document.createElement("div");
    const cut = withoutTexts(markup);
    withoutClasses(() => { setInnerHTML(holder, cut.markup); });
    putBack(holder, cut, started);
    attachShadowRoots(holder);
    const scripts = around(holder, ({ localName }) => localName === "script");
    const nodes = [...holder.childNodes];
    for (const node of nodes) apart(node, scripts);
    for (const node of nodes) {
      if (parent !== document.head || IN_HEAD.has((node as Element).localName)) yield* put(node, parent, scripts);
    }
  }

  return {
    async read(markup, parent) {
      const steps = reading(markup, parent);
      while (steps.next().done !== true) await drained();
    },
    added(script) {
      takeMap(script);
      if (taken.has(script) || scriptKind(script) === "none") return;
      taken.add(script);
      if (scriptKind(script) === "module" || script.hasAttribute("src")) later(script);
      else runClassic(script, null);
    },
    async runDeferred() {
      // (one may add another, and that one comes by itself)
      for (const [script, imports] of deferred) {
        if (scriptKind(script) === "module") await runModule(script, imports);
        else {
          runClassic(script, null);
          await drained();
        }
      }
    },
    async settled() {
      for (let last: Promise<void> | null = null; last !== coming;) {
        last = coming;
        await last;
      }
    },
    notRun() {
      isTold = true;
      return [...missing].map(([script, why]) => `${scriptName(script)} — ${why}`);
    },
  };
}
