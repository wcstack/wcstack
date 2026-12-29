// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/string-elements.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

// How a package draws its elements in a page rendered without a DOM (docs/server-lite-design.md §5).
//
// `@wcstack/server-lite` (and `@wcstack/server`) takes `elements: [fetchElements, routerElements]`, and `@wcstack/state/string` — which reads the
// page's HTML and its bindings — calls each one for its own tags. A package either runs its element's class, made on
// StringElement in place of HTMLElement (`live`), or writes the HTML its element would leave (`host`, `html`).
//
// NOT A PUBLIC API: it is between wcstack's own packages, of one release (`release` is compared), and changes with them.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/string-elements.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/stringElements.ts). Those copies are generated — do not edit them.

/** A node of the parsed page: parse5's default tree, of which only what is read is declared. */
export interface StringNode {
  nodeName: string;
  tagName?: string;
  namespaceURI?: string;
  attrs?: { name: string; value: string; prefix?: string }[];
  childNodes?: StringNode[];
  parentNode?: StringNode | null;
  /** A `<template>`'s. */
  content?: StringNode;
  /** A text's. */
  value?: string;
  /** A comment's. */
  data?: string;
  sourceCodeLocation?: { startLine: number; startCol: number } | null;
}

/** What a page is drawn for. */
export interface StringPage {
  /** The request's URL, when the caller gave it. */
  url: URL | null;
  /** The page's `<base href>`, when the caller gave it. */
  baseHref: string | null;
}

/** What a package read of a page, before any of it is drawn. */
export interface StringPrepared {
  /** The page is drawn the same way (from the same `reading`) for every request with this key. */
  key: string;
  /** For `draw`. It must not hold what differs between requests of one key. */
  reading: unknown;
  /** For what runs while one request is drawn (`StringRender.request`). */
  request: unknown;
}

/** One render, for what runs in it. */
export interface StringRender extends StringPage {
  /** What the package's `prepare` returned for this request. */
  readonly request: unknown;
  /** The page needs a DOM after all: the render fails with `error`. */
  refuse(error: Error): void;
}

/** The attributes of a host as they are drawn, its bindings applied. */
export interface StringHost {
  get(name: string): string | null;
  readonly attributes: readonly (readonly [name: string, value: string])[];
}

export type StringElementMaker = (render: StringRender) => StringElement;

/**
 * What a package's `draw` writes one of its elements with. (No name here may be one that @wcstack/state's build
 * shortens — packages/state/mangle.mjs; its protocol-sources test checks this.)
 */
export interface StringDrawing {
  /** The page. */
  readonly page: StringNode;
  /** The element is the page's own, not in a `for:` / `if:` template. */
  readonly inPage: boolean;
  /** This page cannot be drawn: `what` says why. */
  refuse(what: string): never;
  /** Writes HTML: the same for every request, or what the function gives in one. */
  html(html: string | ((render: StringRender) => string)): void;
  /** Writes what `parent` holds, with its bindings, as the page's own content. */
  contents(parent: StringNode): void;
  /**
   * Runs `n` as an element made by `make`: it connects, its bindings are made, the work it started is waited for, and
   * it is written with the attributes it ends with. It may hold texts, and the elements of `parts`, made the same way;
   * with `content`, that writes what it holds instead.
   */
  live(n: StringNode, make: StringElementMaker, options?: { parts?: Record<string, StringElementMaker>; content?: () => void }): void;
  /**
   * Writes `n` with its bindings applied to its attributes. `inputs`: the properties that reflect to one; every other
   * property is refused. `attributes`: the attributes a binding of the page's own element may write (in a row, any). Then
   * `after` gives what follows the element, with `inner` for the HTML of what it held; null leaves that where it was.
   */
  host(n: StringNode, options: {
    inputs: Record<string, string>;
    attributes: readonly string[];
    after: (host: StringHost, inner: () => string, render: StringRender) => string | null;
  }): void;
}

export interface StringElements {
  readonly protocol: "wcstack-string-elements";
  /** The package, and its version: server-lite takes the elements of its own major.minor. */
  readonly package: string;
  readonly release: string;
  readonly tagNames: readonly string[];
  /** Reads the page for this request. What it throws is why the page cannot be drawn. */
  prepare?(page: StringNode, request: StringPage): StringPrepared;
  draw(n: StringNode, drawing: StringDrawing, reading: unknown): void;
  /** Defines the package's elements in the page's DOM instead: for a page @wcstack/server draws with happy-dom. */
  bootstrap(): void | Promise<void>;
}

/** The document of a StringElement: what the elements that run here read of one. */
export interface StringDocument {
  readonly baseURI: string;
  readonly defaultView: { readonly location: URL } | null;
  querySelector(tag: string): StringElement | null;
}

interface Listener {
  call: EventListenerOrEventListenerObject;
  capture: boolean;
  once: boolean;
}

/**
 * HTMLElement for an element that shows nothing itself (`<wcs-fetch>`): attributes, events, and the elements it holds. A
 * selector is one tag name. What is not here throws, and so is seen.
 *
 * It is no EventTarget: Node's takes only its own events, and while @wcstack/server renders in the same process the
 * global `CustomEvent` is its window's.
 */
export class StringElement {
  localName = "";
  isConnected = false;
  parentNode: StringElement | null = null;
  childNodes: (StringElement | string)[] = [];
  ownerDocument: StringDocument | null = null;
  readonly customElementRegistry = {
    get: (): unknown => this.constructor,
    upgrade: (): void => {},
    whenDefined: (): Promise<unknown> => Promise.resolve(this.constructor),
  };
  readonly #attributes = new Map<string, string>();
  readonly #listeners = new Map<string, Listener[]>();

  addEventListener(type: string, call: EventListenerOrEventListenerObject | null, options: boolean | AddEventListenerOptions = false): void {
    const { capture = false, once = false } = typeof options === "boolean" ? { capture: options } : options;
    const list = this.#listeners.get(type) ?? [];
    if (call === null || list.some((l) => l.call === call && l.capture === capture)) return;
    this.#listeners.set(type, [...list, { call, capture, once }]);
  }

  removeEventListener(type: string, call: EventListenerOrEventListenerObject | null, options: boolean | EventListenerOptions = false): void {
    const capture = typeof options === "boolean" ? options : options.capture ?? false;
    this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((l) => l.call !== call || l.capture !== capture));
  }

  /** At the element itself: no event of these elements is listened to further up. A listener that throws stops no other. */
  dispatchEvent(event: Event): boolean {
    for (const key of ["target", "currentTarget"]) Object.defineProperty(event, key, { value: this, configurable: true });
    const list = this.#listeners.get(event.type) ?? [];
    for (const { call, capture, once } of [...list.filter((l) => l.capture), ...list.filter((l) => !l.capture)]) {
      if (once) this.removeEventListener(event.type, call, capture);
      try {
        if (typeof call === "function") call.call(this as unknown as EventTarget, event);
        else call.handleEvent(event);
      } catch (error) {
        console.error(error);
      }
    }
    return !event.defaultPrevented;
  }

  /** Puts the element in its page, not connected yet. */
  $place(localName: string, attributes: Iterable<readonly [string, string]>, parent: StringElement | null, document: StringDocument): void {
    this.localName = localName;
    for (const [name, value] of attributes) this.#attributes.set(name, value);
    this.parentNode = parent;
    this.ownerDocument = document;
  }

  /** As the upgrade of an element of the page does. */
  $connect(): void {
    this.isConnected = true;
    for (const [name, value] of [...this.#attributes]) this.#changed(name, null, value);
    (this as { connectedCallback?(): void }).connectedCallback?.();
  }

  $disconnect(): void {
    this.isConnected = false;
    (this as { disconnectedCallback?(): void }).disconnectedCallback?.();
  }

  #changed(name: string, before: string | null, value: string | null): void {
    if (!(this.constructor as { observedAttributes?: string[] }).observedAttributes?.includes(name)) return;
    (this as { attributeChangedCallback?(name: string, before: string | null, value: string | null): void }).attributeChangedCallback?.(name, before, value);
  }

  get attributes(): { name: string; value: string }[] {
    return Array.from(this.#attributes, ([name, value]) => ({ name, value }));
  }

  getAttribute(name: string): string | null {
    return this.#attributes.get(name.toLowerCase()) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.#attributes.has(name.toLowerCase());
  }

  setAttribute(name: string, value: unknown): void {
    const key = name.toLowerCase();
    const before = this.getAttribute(key);
    this.#attributes.set(key, String(value));
    this.#changed(key, before, String(value));
  }

  removeAttribute(name: string): void {
    const key = name.toLowerCase();
    const before = this.getAttribute(key);
    if (this.#attributes.delete(key)) this.#changed(key, before, null);
  }

  /** `style.display`, which is all these elements write. */
  get style(): { display: string } {
    const el = this;
    return {
      get display(): string {
        return /(?:^|;)\s*display\s*:\s*([^;]*)/.exec(el.getAttribute("style") ?? "")?.[1].trim() ?? "";
      },
      set display(value: string) {
        const rest = (el.getAttribute("style") ?? "").split(";").map((d) => d.trim()).filter((d) => d !== "" && !/^display\s*:/.test(d));
        el.setAttribute("style", [...rest, `display: ${value}`].map((d) => `${d};`).join(" "));
      },
    };
  }

  get classList(): { toggle(name: string, on: boolean): void } {
    return {
      toggle: (name, on) => {
        const names = new Set((this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));
        if (names.has(name) === on) return;
        if (on) names.add(name);
        else names.delete(name);
        this.setAttribute("class", [...names].join(" "));
      },
    };
  }

  get children(): StringElement[] {
    return this.childNodes.filter((n): n is StringElement => typeof n !== "string");
  }

  get textContent(): string {
    return this.childNodes.map((n) => (typeof n === "string" ? n : n.textContent)).join("");
  }

  querySelectorAll(tag: string): StringElement[] {
    return this.children.flatMap((el) => [...(el.localName === tag ? [el] : []), ...el.querySelectorAll(tag)]);
  }

  querySelector(tag: string): StringElement | null {
    return this.querySelectorAll(tag)[0] ?? null;
  }

  contains(node: unknown): boolean {
    return node === this || this.children.some((el) => el.contains(node));
  }

  attachShadow(): void {}

  /** What a console shows of it. */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `<${this.localName}${this.attributes.map((a) => ` ${a.name}="${a.value}"`).join("")}>`;
  }
}
