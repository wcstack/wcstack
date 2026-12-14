/**
 * Custom elements that are on the page before their class is. A browser reads the whole page, runs what
 * its body's scripts do with plain elements, and makes them what they are when a module defines them —
 * `<wcs-state>` too. happy-dom does so in place, as a browser does, but the last one on the page first,
 * without `attributeChangedCallback()` for the attributes that are there, and a constructor that throws
 * ends the rest — and not at all outside the page: `customElements.upgrade()` does nothing, nor does
 * `document.importNode()`. Here it goes by the standard (HTML, "upgrade an element"): in the order of the
 * page, the attributes before `connectedCallback()`, each element for itself.
 */

/** A symbol happy-dom keeps something of its own under, by its description. */
export function symbolIn(object: object, name: string): symbol {
  for (let at: object | null = object; at !== null; at = Object.getPrototypeOf(at) as object | null) {
    const found = Object.getOwnPropertySymbols(at).find((symbol) => symbol.description === name);
    if (found !== undefined) return found;
  }
  throw new Error(`@wcstack/mcp: this version of happy-dom has no "${name}": it is another than the one the host was made for.`);
}

type Method = (this: unknown, ...args: unknown[]) => unknown;

export interface UpgradeOptions {
  /** Puts a method in place of one of happy-dom's, to be taken back when the page goes. */
  readonly replace: (prototype: object, name: symbol, value: (native: Method) => Method) => void;
  /** Hears of what a constructor threw. */
  readonly onError: (error: unknown) => void;
}

/** The elements under a node, those in shadow roots too, in the order of the page. */
function elementsIn(root: ParentNode, out: Element[] = []): Element[] {
  for (const element of root.querySelectorAll("*")) {
    out.push(element);
    if (element.shadowRoot !== null) elementsIn(element.shadowRoot, out);
  }
  return out;
}

/** For one window, before anything is defined in it. */
export function upgradeAsBrowsersDo(win: Window & typeof globalThis, { replace, onError }: UpgradeOptions): void {
  const registry = win.customElements;
  const { prototype } = win.HTMLElement;
  const connected = symbolIn(prototype, "connectedToDocument");
  const upgrade = symbolIn(prototype, "onCustomElementConnected");
  const forgetId = symbolIn(prototype, "removeIdentifierFromWindow");
  const parent = symbolIn(win.document.createElement("i"), "parentNode");
  const waiting = (registry as unknown as Record<symbol, Map<string, unknown>>)[symbolIn(registry, "callbacks")];
  // What an element's callbacks throw is reported, and ends nothing.
  const reactions = (win as unknown as Record<symbol, { enqueueReaction(element: Element, callback: string, args?: unknown[]): void }>)[symbolIn(win, "customElementReactionStack")];
  const react = reactions.enqueueReaction;
  reactions.enqueueReaction = (...reaction) => {
    try {
      react.apply(reactions, reaction);
    } catch (error) {
      onError(error);
    }
  };
  /** An element is upgraded where it is. (Else: as it comes into the page, and what connects it goes on by itself.) */
  let inPlace = false;

  // One element: the native way, with what it leaves out put in between the constructor and the connection.
  replace(prototype, upgrade, (native) => function (this: unknown): void {
    const element = this as HTMLElement & Record<symbol, Method>;
    const goesOn = inPlace;
    inPlace = false;
    const hearAttributes = (): void => {
      for (const { name, value } of [...element.attributes]) {
        reactions.enqueueReaction(element, "attributeChangedCallback", [name, null, value]);
      }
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
      native.call(element);
      if (!element.isConnected) hearAttributes();
    } catch (error) {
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
      native.catch(reject);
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
    waiting.delete(name);
    define.call(registry, name, constructor, options);
    for (const element of elementsIn(win.document)) {
      // (one before it may have taken it out, or made it)
      if (element.localName === name && element.isConnected && isPlain(element)) upgradeOne(element);
    }
    defined.get(name)?.done(constructor);
  };
  registry.upgrade = (root) => {
    const under = elementsIn(root as unknown as ParentNode);
    for (const element of root.nodeType === 1 ? [root as Element, ...under] : under) {
      if (isPlain(element)) upgradeOne(element);
    }
  };
  const { document } = win;
  const importNode = document.importNode;
  document.importNode = <T extends Node>(node: T, deep?: boolean): T => {
    const copy = importNode.call(document, node, deep as boolean) as T;
    if ("querySelectorAll" in copy) registry.upgrade(copy);
    return copy;
  };
}
