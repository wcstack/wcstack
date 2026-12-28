/** A node of the parsed page: parse5's default tree, of which only what is read is declared. */
interface StringNode {
    nodeName: string;
    tagName?: string;
    namespaceURI?: string;
    attrs?: {
        name: string;
        value: string;
        prefix?: string;
    }[];
    childNodes?: StringNode[];
    parentNode?: StringNode | null;
    /** A `<template>`'s. */
    content?: StringNode;
    /** A text's. */
    value?: string;
    /** A comment's. */
    data?: string;
    sourceCodeLocation?: {
        startLine: number;
        startCol: number;
    } | null;
}
/** What a page is drawn for. */
interface StringPage {
    /** The request's URL, when the caller gave it. */
    url: URL | null;
    /** The page's `<base href>`, when the caller gave it. */
    baseHref: string | null;
}
/** What a package read of a page, before any of it is drawn. */
interface StringPrepared {
    /** The page is drawn the same way (from the same `reading`) for every request with this key. */
    key: string;
    /** For `draw`. It must not hold what differs between requests of one key. */
    reading: unknown;
    /** For what runs while one request is drawn (`StringRender.request`). */
    request: unknown;
}
/** One render, for what runs in it. */
interface StringRender extends StringPage {
    /** What the package's `prepare` returned for this request. */
    readonly request: unknown;
    /** The page needs a DOM after all: the render fails with `error`. */
    refuse(error: Error): void;
}
/** The attributes of a host as they are drawn, its bindings applied. */
interface StringHost {
    get(name: string): string | null;
    readonly attributes: readonly (readonly [name: string, value: string])[];
}
type StringElementMaker = (render: StringRender) => StringElement;
/**
 * What a package's `draw` writes one of its elements with. (No name here may be one that @wcstack/state's build
 * shortens — packages/state/mangle.mjs; its protocol-sources test checks this.)
 */
interface StringDrawing {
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
    live(n: StringNode, make: StringElementMaker, options?: {
        parts?: Record<string, StringElementMaker>;
        content?: () => void;
    }): void;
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
interface StringElements {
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
interface StringDocument {
    readonly baseURI: string;
    readonly defaultView: {
        readonly location: URL;
    } | null;
    querySelector(tag: string): StringElement | null;
}
/**
 * HTMLElement for an element that shows nothing itself (`<wcs-fetch>`): attributes, events, and the elements it holds. A
 * selector is one tag name. What is not here throws, and so is seen.
 *
 * It is no EventTarget: Node's takes only its own events, and while @wcstack/server renders in the same process the
 * global `CustomEvent` is its window's.
 */
declare class StringElement {
    #private;
    localName: string;
    isConnected: boolean;
    parentNode: StringElement | null;
    childNodes: (StringElement | string)[];
    ownerDocument: StringDocument | null;
    readonly customElementRegistry: {
        get: () => unknown;
        upgrade: () => void;
        whenDefined: () => Promise<unknown>;
    };
    addEventListener(type: string, call: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
    removeEventListener(type: string, call: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
    /** At the element itself: no event of these elements is listened to further up. A listener that throws stops no other. */
    dispatchEvent(event: Event): boolean;
    /** Puts the element in its page, not connected yet. */
    $place(localName: string, attributes: Iterable<readonly [string, string]>, parent: StringElement | null, document: StringDocument): void;
    /** As the upgrade of an element of the page does. */
    $connect(): void;
    $disconnect(): void;
    get attributes(): {
        name: string;
        value: string;
    }[];
    getAttribute(name: string): string | null;
    hasAttribute(name: string): boolean;
    setAttribute(name: string, value: unknown): void;
    removeAttribute(name: string): void;
    /** `style.display`, which is all these elements write. */
    get style(): {
        display: string;
    };
    get classList(): {
        toggle(name: string, on: boolean): void;
    };
    get children(): StringElement[];
    get textContent(): string;
    querySelectorAll(tag: string): StringElement[];
    querySelector(tag: string): StringElement | null;
    contains(node: unknown): boolean;
    attachShadow(): void;
}

/**
 * `@wcstack/fetch/server-lite` — `<wcs-fetch>` and its tags in a page @wcstack/server-lite draws without a DOM:
 *
 *   renderToString(html, { url, elements: [fetchElements] })
 *
 * The elements' own classes run, on StringElement in place of HTMLElement. What they are given (`StringElements`) is
 * between wcstack's packages of one version, and is not a public API.
 */

/** The elements of @wcstack/fetch, for `renderToString({ elements })` of @wcstack/server-lite and @wcstack/server. */
declare const fetchElements: StringElements;

export { fetchElements };
export type { StringElements };
