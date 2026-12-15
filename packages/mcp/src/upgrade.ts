/**
 * Custom elements that are on the page before their class is. A browser reads the whole page, runs what
 * its body's scripts do with plain elements, and makes them what they are when a module defines them —
 * `<wcs-state>` too. happy-dom does so in place, as a browser does, but the last one on the page first,
 * without `attributeChangedCallback()` for the attributes that are there, and a constructor that throws
 * ends the rest — and not at all outside the page: `customElements.upgrade()` does nothing, nor does
 * `document.importNode()`. Here it goes by the standard (HTML, "upgrade an element"): in the order of the
 * page, the attributes before `connectedCallback()`, each element for itself.
 *
 * And elements whose class is there already, when they come of a markup or of a copy: happy-dom constructs
 * each as it reads its tag, with no attributes, no children and a place in the page. A browser makes the
 * whole of plain elements first, and then upgrades them. Only `createElement()` and the parser of the page
 * construct one at once, and then it may have made itself no attributes and no children.
 */

import { elementsIn as under, symbolIn } from "./tree.js";

type Method = (this: unknown, ...args: unknown[]) => unknown;

export interface UpgradeOptions {
  /** Puts a method in place of one of happy-dom's, to be taken back when the page goes. */
  readonly replace: (prototype: object, name: string | symbol, value: (native: Method) => Method) => void;
  /** Keeps what takes something back when the page goes. */
  readonly undo: (one: () => void) => void;
  /** Takes the fragment `createContextualFragment()` made, whose scripts run when they come into the page. */
  readonly onFragment: (fragment: DocumentFragment) => void;
  /** Hears of what a constructor threw. */
  readonly onError: (error: unknown) => void;
  /** Hears of what is not done here. */
  readonly onNote: (text: string) => void;
}

/** A markup that may hold a custom element. */
const MAY_HOLD = /<[a-z][^\s/>]*-/i;

/** For one window, before anything is defined in it. Gives what does something without the classes: the elements it makes are plain ones. */
export function upgradeAsBrowsersDo(win: Window & typeof globalThis, { replace, undo, onFragment, onError, onNote }: UpgradeOptions): <T>(work: () => T) => T {
  const registry = win.customElements;
  const { document } = win;
  const { prototype } = win.HTMLElement;
  const elementsIn = (root: Node): Element[] => under(root, true);
  const connected = symbolIn(prototype, "connectedToDocument");
  const upgrade = symbolIn(prototype, "onCustomElementConnected");
  const forgetId = symbolIn(prototype, "removeIdentifierFromWindow");
  const parent = symbolIn(document.createElement("i"), "parentNode");
  const kept = registry as unknown as Record<symbol, Map<string, unknown>>;
  const waiting = kept[symbolIn(registry, "callbacks")];
  const classes = symbolIn(registry, "registry");
  const withoutClasses = <T>(work: () => T): T => {
    const all = kept[classes];
    kept[classes] = new Map();
    try {
      return work();
    } finally {
      kept[classes] = all;
      for (const name of [...waiting.keys()]) if (all.has(name)) waiting.delete(name);
    }
  };
  // What an element's callbacks throw is reported, and ends nothing.
  const reactions = (win as unknown as Record<symbol, { enqueueReaction(element: Element, callback: string, args?: unknown[]): void }>)[symbolIn(win, "customElementReactionStack")];
  const react = reactions.enqueueReaction;
  /** What is to be done of a tree that is being put in, or taken out: happy-dom goes from the innermost element out, a browser in the order of the page. */
  /** The element whose constructor runs, as it is upgraded. */
  let inConstructor: Element | null = null;
  type Reaction = readonly [element: Element, work: () => void];
  let queue: Reaction[] | null = null;
  reactions.enqueueReaction = (...reaction) => {
    // (one that is about to be upgraded hears of it then; what its constructor does to itself it does not hear)
    if (registry.get(reaction[0].localName) === undefined || (queue !== null && isPlain(reaction[0])) || reaction[0] === inConstructor) return;
    const work = (): void => {
      try {
        react.apply(reactions, reaction);
      } catch (error) {
        onError(error);
      }
    };
    if (queue === null) work();
    else queue.push([reaction[0], work]);
  };
  // (a move is one thing: each element hears that it went, and at once where it is)
  for (const name of ["appendChild", "insertBefore", "removeChild", "connectedToNode", "disconnectedFromNode"]) {
    replace(win.Node.prototype, symbolIn(win.Node.prototype, name), (native) => function (this: unknown, ...args: unknown[]): unknown {
      if (queue !== null) return native.apply(this, args);
      const moved = (args[0] ?? this) as Node;
      const roots = moved.nodeType === 11 ? [...moved.childNodes] : [moved];
      const mine: Reaction[] = [];
      queue = mine;
      let result: unknown;
      try {
        result = native.apply(this, args);
      } finally {
        queue = null;
      }
      if (mine.length > 1) {
        const order = new Map(roots.filter(({ nodeType }) => nodeType === 1).flatMap((root) => [root as Element, ...elementsIn(root)]).map((element, i) => [element, i]));
        const at = ([element]: Reaction): number => order.get(element) ?? order.size;
        mine.sort((a, b) => at(a) - at(b));
      }
      for (const [, work] of mine) work();
      return result;
    });
  }
  /** An element is upgraded where it is. (Else: as it comes into the page, and what connects it goes on by itself.) */
  let inPlace = false;

  // One element: the native way, with what it leaves out put in between the constructor and the connection.
  replace(prototype, upgrade, (native) => function (this: unknown): void {
    const element = this as HTMLElement & Record<symbol, Method>;
    if (queue !== null) {
      queue.push([element, () => { if (isPlain(element)) upgradeOne(element); }]);
      return;
    }
    const goesOn = inPlace;
    inPlace = false;
    const attributes = [...element.attributes].map(({ name, value }) => [name, null, value]);
    const hearAttributes = (): void => {
      inConstructor = null;
      for (const attribute of attributes) reactions.enqueueReaction(element, "attributeChangedCallback", attribute);
    };
    Object.defineProperty(element, connected, {
      configurable: true,
      value() {
        Reflect.deleteProperty(element, connected);
        hearAttributes();
        if (!goesOn) return;
        // (it was connected before, and its id would be there twice)
        element[forgetId](element.id);
        element[connected]();
      },
    });
    if (element.parentNode === null) {
      // (the native way does nothing for one without a parent: it asks once)
      const none = Object.getOwnPropertyDescriptor(element, parent) as PropertyDescriptor;
      Object.defineProperty(element, parent, {
        configurable: true,
        get() {
          Object.defineProperty(element, parent, none);
          return element;
        },
      });
    }
    try {
      inConstructor = element;
      native.call(element);
      if (!element.isConnected) hearAttributes();
    } catch (error) {
      inConstructor = null;
      // (it is none of the class's, for good, and the others go on)
      Object.setPrototypeOf(element, win.HTMLUnknownElement.prototype);
      onError(error);
    } finally {
      Reflect.deleteProperty(element, connected);
    }
  });

  const defined = new Map<string, { readonly promise: Promise<CustomElementConstructor>; readonly done: (constructor: CustomElementConstructor) => void }>();
  const { define, whenDefined } = registry;
  registry.whenDefined = (name) => {
    const there = registry.get(name);
    if (there !== undefined) return Promise.resolve(there);
    const known = defined.get(name);
    if (known !== undefined) return known.promise;
    // (the native one rejects for what is no name of a custom element, and is left waiting for one that is)
    const native = whenDefined.call(registry, name);
    let done!: (constructor: CustomElementConstructor) => void;
    const promise = new Promise<CustomElementConstructor>((resolve, reject) => {
      done = resolve;
      native.catch(({ message }: Error) => { reject(new win.DOMException(message, "SyntaxError")); });
    });
    defined.set(name, { promise, done });
    return promise;
  };
  const isPlain = (element: Element): boolean => (element.constructor as unknown) === win.HTMLElement && registry.get(element.localName) !== undefined;
  const upgradeOne = (element: Element): void => {
    inPlace = true;
    (element as unknown as Record<symbol, Method>)[upgrade]();
  };
  registry.define = (name, constructor, options) => {
    const isThere = waiting.has(name);
    waiting.delete(name);
    try {
      define.call(registry, name, constructor, options);
    } catch (error) {
      if (!(error instanceof win.DOMException)) throw error;
      throw new win.DOMException(error.message, /not a valid custom element name/.test(error.message) ? "SyntaxError" : "NotSupportedError");
    }
    if (options?.extends !== undefined) onNote(`customElements.define("${name}", …, { extends: "${options.extends}" }) → nothing: a <${options.extends} is="${name}"> stays a plain one here. (Nor is it made in Safari.)`);
    // (each that is there now, though one before it takes it out)
    for (const element of isThere ? elementsIn(document).filter(({ localName }) => localName === name) : []) if (isPlain(element)) upgradeOne(element);
    defined.get(name)?.done(constructor);
  };
  registry.upgrade = (root) => {
    const under = elementsIn(root);
    for (const element of root.nodeType === 1 ? [root as Element, ...under] : under) {
      if (isPlain(element)) upgradeOne(element);
    }
  };

  // ---- Copies.
  const { importNode, createElement } = document;
  document.importNode = <T extends Node>(node: T, deep?: boolean): T => {
    const copy = importNode.call(document, node, deep as boolean) as T;
    if ("querySelectorAll" in copy) registry.upgrade(copy);
    return copy;
  };
  /** The copies of elements that are of their class, while a tree is being copied. */
  let copies: Set<Node> | null = null;
  replace(prototype, symbolIn(prototype, "cloneNode"), (native) => function (this: unknown, ...deep: unknown[]): unknown {
    const element = this as HTMLElement;
    if (copies === null || element.constructor !== registry.get(element.localName)) return native.apply(element, deep);
    Object.defineProperty(element, "constructor", { configurable: true, value: win.HTMLElement });
    try {
      const copy = native.apply(element, deep) as Node;
      copies.add(copy);
      return copy;
    } finally {
      Reflect.deleteProperty(element, "constructor");
    }
  });
  replace(win.Node.prototype, "cloneNode", (native) => function (this: unknown, ...deep: unknown[]): unknown {
    if (copies !== null) return native.apply(this, deep);
    const mine = copies = new Set<Node>();
    let copy: Node;
    try {
      copy = native.apply(this, deep) as Node;
    } finally {
      copies = null;
    }
    if (mine.size > 0) for (const element of [copy as Element, ...elementsIn(copy as Element)]) if (mine.has(element)) upgradeOne(element);
    return copy;
  });

  // ---- Markup.
  const upgradeUnder = (root: Node): void => {
    for (const element of elementsIn(root)) if (isPlain(element)) upgradeOne(element);
  };
  const setter = (of: object, value: (native: (this: unknown, html: string) => void) => (this: never, html: unknown) => void, name = "innerHTML"): void => {
    const descriptor = Object.getOwnPropertyDescriptor(of, name) as Required<PropertyDescriptor>;
    Object.defineProperty(of, name, { ...descriptor, set: value(descriptor.set) });
    undo(() => { Object.defineProperty(of, name, descriptor); });
  };
  const textOfMarkup = (html: unknown): string => (html === null ? "" : String(html));
  for (const of of [win.Element.prototype, win.ShadowRoot.prototype]) {
    setter(of, (native) => function (this: Element, given: unknown): void {
      const html = textOfMarkup(given);
      if (!MAY_HOLD.test(html)) {
        native.call(this, html);
        return;
      }
      // (what goes is told of it, while its classes are there)
      if (this.firstChild !== null) native.call(this, "");
      withoutClasses(() => { native.call(this, html); });
      upgradeUnder(this);
    });
  }
  setter(win.HTMLTemplateElement.prototype, (native) => function (this: Element, html: unknown): void {
    withoutClasses(() => { native.call(this, textOfMarkup(html)); });
  });
  const { insertAdjacentHTML } = win.Element.prototype;
  const insert = (element: Element, where: InsertPosition, html: string): void => {
    withoutClasses(() => { insertAdjacentHTML.call(element, where, html); });
    const around = /^(?:beforebegin|afterend)$/i.test(where) ? element.parentNode : element;
    if (around !== null) upgradeUnder(around);
  };
  replace(win.Element.prototype, "insertAdjacentHTML", () => function (this: unknown, where: unknown, html: unknown): void {
    insert(this as Element, where as InsertPosition, String(html));
  });
  setter(win.Element.prototype, (native) => function (this: Element, given: unknown): void {
    const html = textOfMarkup(given);
    if (this.parentNode === null || !MAY_HOLD.test(html)) {
      native.call(this, html);
      return;
    }
    insert(this, "beforebegin", html);
    this.remove();
  }, "outerHTML");
  replace(win.Range.prototype, "createContextualFragment", (native) => function (this: unknown, ...markup: unknown[]): unknown {
    const fragment = withoutClasses(() => native.apply(this, markup)) as DocumentFragment;
    onFragment(fragment);
    upgradeUnder(fragment);
    return fragment;
  });

  // ---- `:defined`, which happy-dom has for no element: said by the names of those that are not.
  const withNames = (selector: string): string => {
    const names = [...new Set(elementsIn(document).map(({ localName }) => localName))].filter((name) => name.includes("-") && registry.get(name) === undefined);
    const none = names.length === 0 ? "wcs-none" : names.join(", ");
    return selector.replace(/:not\(\s*:defined\s*\)/g, `:is(${none})`).replace(/:defined\b/g, `:not(${none})`);
  };
  for (const one of [document.createElement("i"), document, document.createDocumentFragment()]) {
    for (const name of ["querySelector", "querySelectorAll", "matches", "closest"]) {
      let of: object | null = one;
      while (of !== null && !Object.hasOwn(of, name)) of = Object.getPrototypeOf(of) as object | null;
      if (of !== null) replace(of, name, (native) => function (this: unknown, selector: unknown): unknown {
        return native.call(this, typeof selector === "string" && selector.includes(":defined") ? withNames(selector) : selector);
      });
    }
  }

  // ---- One made at once.
  document.createElement = ((given: string, options?: ElementCreationOptions): HTMLElement => {
    const name = String(given).toLowerCase();
    if (registry.get(name) === undefined) return createElement.call(document, given, options);
    try {
      const element = createElement.call(document, name, options);
      const own = element.hasChildNodes() ? "children" : element.attributes.length > 0 ? "attributes" : null;
      if (own !== null) throw new win.DOMException(`Failed to execute 'createElement' on 'Document': The result must not have ${own}`, "NotSupportedError");
      return element;
    } catch (error) {
      onError(error);
      return Object.setPrototypeOf(withoutClasses(() => createElement.call(document, name)), win.HTMLUnknownElement.prototype) as HTMLElement;
    }
  }) as typeof document.createElement;
  return withoutClasses;
}
