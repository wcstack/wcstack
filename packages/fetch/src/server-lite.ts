/**
 * `@wcstack/fetch/server-lite` — `<wcs-fetch>` and its tags in a page @wcstack/server-lite draws without a DOM:
 *
 *   renderToString(html, { url, elements: [fetchElements] })
 *
 * The elements' own classes run, on StringElement in place of HTMLElement. What they are given (`StringElements`) is
 * between wcstack's packages of one version, and is not a public API.
 */
// (in this order: the classes are evaluated between the two)
import "./serverLite/withoutDom.js";
import { Fetch } from "./components/Fetch.js";
import { FetchBody } from "./components/FetchBody.js";
import { FetchDefaults } from "./components/FetchDefaults.js";
import { FetchHeader } from "./components/FetchHeader.js";
import { InfiniteScroll } from "./components/InfiniteScroll.js";
import "./serverLite/restored.js";
import pkg from "../package.json" with { type: "json" };
import { config, setConfig } from "./config.js";
import type { StringElementMaker, StringElements, StringNode, StringRender } from "./protocol/stringElements.js";

// (a click on the page starts nothing here; this module's config is its own)
setConfig({ autoTrigger: false });

const NEEDS_DOM = `<${config.tagNames.fetch} target> writes into an element of the page, which needs a DOM: render the page with @wcstack/server and renderer: "dom"`;

class LiteFetch extends Fetch {
  constructor(private readonly render: StringRender) {
    super();
  }

  get target(): string | null {
    return super.target;
  }

  set target(value: string | null | undefined) {
    // (a spread gives it too, with a value only the state knows)
    if (value != null) this.render.refuse(new Error(`[@wcstack/fetch] ${NEEDS_DOM}.`));
  }
}

const make = (create: (render: StringRender) => HTMLElement) => create as unknown as StringElementMaker;
const header = make(() => new FetchHeader());
const MAKERS: Record<string, StringElementMaker> = {
  [config.tagNames.fetch]: make((render) => new LiteFetch(render)),
  [config.tagNames.fetchDefaults]: make(() => new FetchDefaults()),
  [config.tagNames.fetchHeader]: header,
  [config.tagNames.fetchBody]: make(() => new FetchBody()),
  [config.tagNames.infiniteScroll]: make(() => new InfiniteScroll()),
};

/** What an element may hold that is one of these. */
const PARTS: Record<string, Record<string, StringElementMaker>> = {
  [config.tagNames.fetch]: { [config.tagNames.fetchHeader]: header, [config.tagNames.fetchBody]: MAKERS[config.tagNames.fetchBody] },
  [config.tagNames.fetchDefaults]: { [config.tagNames.fetchHeader]: header },
};

const hasBinding = (n: StringNode): boolean => n.childNodes!.some((c) => (c.value ?? c.data ?? "").includes("{{") || (c.data ?? "").includes("@@"));

/** The elements of @wcstack/fetch, for `renderToString({ elements })` of @wcstack/server-lite and @wcstack/server. */
export const fetchElements: StringElements = {
  protocol: "wcstack-string-elements",
  package: "@wcstack/fetch",
  release: pkg.version,
  tagNames: Object.keys(MAKERS),
  draw(n, drawing) {
    const tag = n.tagName!;
    if (tag === config.tagNames.fetch) {
      if (n.attrs!.some((a) => a.name === "target")) drawing.refuse(NEEDS_DOM);
      if (n.childNodes!.some((c) => c.tagName === config.tagNames.fetchBody && hasBinding(c))) {
        drawing.refuse(`a binding in a <${config.tagNames.fetchBody}>`);
      }
    }
    drawing.live(n, MAKERS[tag], tag === config.tagNames.infiniteScroll ? { content: () => drawing.contents(n) } : { parts: PARTS[tag] });
  },
  // (dist/index.esm.js, whose classes extend the page's HTMLElement: not the ones above, which are bundled here)
  async bootstrap() {
    (await import("./exports.js")).bootstrapFetch();
  },
};

export type { StringElements };
