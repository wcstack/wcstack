/**
 * `@wcstack/router/server-lite` — `<wcs-router>` and its tags in a page @wcstack/server-lite draws without a DOM:
 *
 *   renderToString(html, { url, elements: [routerElements] })
 *
 * The route is chosen by the router's own RouteCore and matchRoutes, and what the elements write in a server's DOM is
 * written here: the outlet with the marks the client takes it over by (ssrMarkers.ts), the layouts, each link's `<a>`.
 * A change to what Router, Layout or Link write in a server render needs the same here; packages/server compares the two
 * (`__tests__/string.elements.*`). `StringElements` is between wcstack's packages of one version, and is not a public API.
 */
import type { IRouter } from "./components/types.js";
import { config } from "./config.js";
import { RouteCore } from "./core/RouteCore.js";
import { getUUID } from "./getUUID.js";
import { matchRoutes } from "./matchRoutes.js";
import { normalizeBasename, normalizePathname, sliceBasename } from "./normalizePathname.js";
import { reflectAttribute, reflectBooleanAttribute } from "./protocol/inputAttribute.js";
import {
  StringElement, type StringDrawing, type StringElements, type StringHost, type StringNode, type StringPage, type StringPrepared, type StringRender,
} from "./protocol/stringElements.js";
import { DEFAULT_LEAVE_CONFIRM, routerBindable } from "./routerBindable.js";
import { parseSearchParams, queryEquals, queryIncludes, queryKeysEqual } from "./searchParams.js";
import { effectiveSearch, splitUrlTarget } from "./splitUrlTarget.js";
import { ROUTE_END_PREFIX, ROUTE_PH_PREFIX, ROUTE_START_PREFIX, SSR_LINK_ATTR, SSR_OUTLET_ATTR, routeKey } from "./ssrMarkers.js";
import { VERSION } from "./version.js";

const TAGS = config.tagNames;
/** Link's MIRRORED_ATTRIBUTES. */
const MIRRORED = ["title", "rel", "target", "download", "hreflang", "lang", "dir"];

const attr = (n: StringNode, name: string): string | null => n.attrs!.find((a) => a.name === name)?.value ?? null;
const has = (n: StringNode, name: string): boolean => attr(n, name) !== null;
const escape = (value: string): string => value.replace(/&/g, "&amp;").replace(/\u00a0/g, "&nbsp;").replace(/"/g, "&quot;");
const open = (n: StringNode, more = ""): string => `<${n.tagName}${n.attrs!.map((a) => ` ${a.name}="${escape(a.value)}"`).join("")}${more}>`;

/** The elements of `tag` in `n`, a template's content aside. */
function all(n: StringNode, tag: string, found: StringNode[] = []): StringNode[] {
  for (const c of n.childNodes ?? []) {
    if (c.tagName === tag) found.push(c);
    all(c, tag, found);
  }
  return found;
}

/** A route, with what matchRoutes reads of one. */
interface Route {
  core: RouteCore;
  routes: Route[];
  routeParentNode: Route | null;
  routeChildNodes: Route[];
  childIndex: number;
  absolutePath: string;
}

interface Routes {
  top: Route[];
  byNode: Map<StringNode, Route>;
  fallback: Route | null;
}

/** The page's router, as this kind of request (`key`) shows it. */
interface Reading {
  router: StringNode;
  template: StringNode | null;
  /** The page's `<wcs-outlet>` right after it. */
  outlet: StringNode | null;
  basename: string;
  routes: Routes | null;
  /** null: the outlet stays empty (a guard, which only the browser asks), and the client draws it. */
  shown: Set<Route> | null;
}

const EMPTY: Readonly<Record<string, never>> = Object.freeze({});
const START = { path: "", params: EMPTY, typedParams: EMPTY, searchParams: EMPTY, routeName: "", data: null };

/** The routes of a router's template, as Router's parse() makes them. */
function routesOf(template: StringNode): Routes {
  const top: Route[] = [];
  const byNode = new Map<StringNode, Route>();
  let fallback: Route | null = null;
  const walk = (n: StringNode, parent: Route | null): void => {
    let before: Route | null = null;
    for (const c of n.childNodes!) {
      if (c.tagName === undefined || c.tagName === "template") continue;
      if (c.tagName === TAGS.guardHandler) {
        (parent ?? before)?.core.enableGuard();
        continue;
      }
      if (c.tagName !== TAGS.route) {
        walk(c, parent);
        continue;
      }
      const path = attr(c, "path");
      const isIndex = path === null && has(c, "index");
      const isFallback = path === null && !isIndex && has(c, "fallback");
      if (path === null && !isIndex && !isFallback) throw new Error(`a <${TAGS.route}> without path, index or fallback`);
      if (isFallback && (parent !== null || fallback !== null)) throw new Error(`a fallback <${TAGS.route}> in a route, or a second one`);
      const core = new RouteCore();
      core.parentCore = parent?.core ?? null;
      core.parsePath(path ?? "", { isIndex, isFallback, hasGuard: has(c, "guard"), guardFallback: attr(c, "guard"), name: attr(c, "name") ?? "" });
      const siblings = parent?.routeChildNodes ?? top;
      const route = {
        core, routes: [] as Route[], routeParentNode: parent, routeChildNodes: [], childIndex: siblings.length,
        absolutePath: core.absolutePath, absoluteSegmentInfos: core.absoluteSegmentInfos,
        absoluteSegmentCount: core.absoluteSegmentCount, absoluteWeight: core.absoluteWeight,
      };
      route.routes = [...(parent?.routes ?? []), route];
      if (isFallback) fallback = route;
      siblings.push(route);
      byNode.set(c, route);
      before = route;
      walk(c, route);
    }
  };
  walk(template.content!, null);
  return { top, byNode, fallback };
}

/** What a page holds is the same for every request: read once. */
const known = new WeakMap<StringNode, Pick<Reading, "router" | "template" | "outlet" | "routes"> | null>();

function read(page: StringNode): Pick<Reading, "router" | "template" | "outlet" | "routes"> | null {
  const before = known.get(page);
  if (before !== undefined) return before;
  const routers = all(page, TAGS.router);
  if (routers.length > 1) throw new Error(`a second <${TAGS.router}>`);
  let found = null;
  if (routers.length === 1) {
    const router = routers[0];
    const siblings = router.parentNode!.childNodes!;
    const next = siblings.slice(siblings.indexOf(router) + 1).find((c) => c.tagName !== undefined);
    // (without enable-ssr the router starts in the browser alone)
    const starts = has(router, "enable-ssr");
    const template = all(router, "template")[0] ?? null;
    if (starts && template === null) throw new Error(`a <${TAGS.router}> without a <template>`);
    found = { router, template, outlet: starts && next?.tagName === TAGS.outlet ? next : null, routes: starts ? routesOf(template!) : null };
  }
  known.set(page, found);
  return found;
}

function prepare(page: StringNode, { url, baseHref }: StringPage): StringPrepared {
  const found = read(page);
  if (found === null) return { key: "", reading: null, request: null };
  if (url === null) throw new Error(`a <${TAGS.router}>, and no "url" option to choose its route by`);
  if (found.routes === null) return { key: "client", reading: { ...found, basename: "", shown: null }, request: START };
  const basename = normalizeBasename(attr(found.router, "basename") || new URL(baseHref ?? "/", url).pathname.replace(/^\/$/, ""));
  const path = sliceBasename(normalizePathname(url.pathname), basename);
  const { top, fallback } = found.routes;
  const match = matchRoutes({ routeChildNodes: top } as unknown as IRouter, path);
  const shown = (match?.routes as unknown as Route[] | undefined) ?? (fallback === null ? [] : [fallback]);
  if (shown.length === 0) throw new Error(`no route of the <${TAGS.router}> for the path "${path}", and no fallback`);
  const reading = (routes: Set<Route> | null): Reading => ({ ...found, basename, shown: routes });
  if (shown.some((r) => r.core.hasGuard)) return { key: JSON.stringify([basename]), reading: reading(null), request: START };
  return {
    // (a route and its index child have one path: the places tell them apart)
    key: JSON.stringify([basename, ...shown.map((r) => [...found.routes!.byNode.values()].indexOf(r))]),
    reading: reading(new Set(shown)),
    request: {
      path, data: null, routeName: shown[shown.length - 1].core.name, searchParams: parseSearchParams(url.search),
      params: Object.freeze({ ...match?.params }), typedParams: Object.freeze({ ...match?.typedParams }),
    },
  };
}

/** `<wcs-router>` for its bindings: the route is chosen already, and it goes nowhere else. */
class LiteRouter extends StringElement {
  static readonly wcBindable = routerBindable;
  readonly path!: string;
  readonly params!: Record<string, string>;
  readonly typedParams!: Record<string, unknown>;
  readonly searchParams!: Record<string, string>;
  readonly routeName!: string;
  readonly data!: null;
  readonly leaving = null;

  constructor(private readonly render: StringRender) {
    super();
    Object.assign(this, render.request);
  }

  private needsDom(what: string): void {
    this.render.refuse(new Error(
      `[@wcstack/router] ${what} during the render, and the page was drawn for the route of its url: render it with @wcstack/server and renderer: "dom", or go there in the browser (redirect on the server).`,
    ));
  }

  get navigateUrl(): string | null {
    return null;
  }
  set navigateUrl(value: string | null | undefined) {
    if (value) this.needsDom(`navigateUrl became "${value}"`);
  }
  get replaceUrl(): string | null {
    return null;
  }
  set replaceUrl(value: string | null | undefined) {
    if (value) this.needsDom(`replaceUrl became "${value}"`);
  }
  get basename(): string {
    return this.getAttribute("basename") ?? "";
  }
  set basename(value: string | null | undefined) {
    if (value != null) this.needsDom("basename was bound");
  }
  // (as Router's: they do nothing here, and the attribute is in the page)
  get leaveConfirm(): string | null {
    return this.getAttribute("leave-confirm") || null;
  }
  set leaveConfirm(value: string | boolean | null | undefined) {
    reflectAttribute(this as unknown as Element, "leave-confirm", value === true ? DEFAULT_LEAVE_CONFIRM : value === false ? null : value);
  }
  get leaveHold(): boolean {
    return this.hasAttribute("leave-hold");
  }
  set leaveHold(value: boolean | null | undefined) {
    reflectBooleanAttribute(this as unknown as Element, "leave-hold", value);
  }

  navigate(): void {
    this.needsDom("navigate() was called");
  }
  replace(): void {
    this.needsDom("replace() was called");
  }
  // (nothing is held)
  proceed(): void {}
  stay(): void {}
}

/** The router's content: its template's, with the routes of the url. */
function fill(drawing: StringDrawing, reading: Reading): void {
  drawing.contents(reading.template!);
}

function drawRouter(n: StringNode, drawing: StringDrawing, reading: Reading): void {
  drawing.live(n, (render) => new LiteRouter(render), { content: () => drawing.contents(n) });
  if (reading.routes === null || reading.outlet !== null) return;
  // (the router puts its outlet right after itself)
  drawing.html(reading.shown ? `<${TAGS.outlet} ${SSR_OUTLET_ATTR}="">` : `<${TAGS.outlet}>`);
  fill(drawing, reading);
  drawing.html(`</${TAGS.outlet}>`);
}

function drawOutlet(n: StringNode, drawing: StringDrawing, reading: Reading | null): void {
  if (has(n, "enable-shadow-root")) drawing.refuse(`a <${TAGS.outlet}> in a shadow root`);
  const mine = reading !== null && n === reading.outlet;
  drawing.html(open(n, mine && reading.shown ? ` ${SSR_OUTLET_ATTR}=""` : ""));
  drawing.contents(n);
  if (mine) fill(drawing, reading);
  drawing.html(`</${TAGS.outlet}>`);
}

function drawRoute(n: StringNode, drawing: StringDrawing, reading: Reading | null): void {
  const route = drawing.inPage ? reading?.routes?.byNode.get(n) : undefined;
  if (route === undefined) return drawing.refuse(`a <${TAGS.route}> that is not in a router's <template>`);
  if (reading!.shown === null) {
    // (its placeholder, which the client does not take over)
    drawing.html(() => `<!--@@route:${getUUID()}-->`);
    return;
  }
  drawing.html(`<!--${ROUTE_PH_PREFIX}${routeKey(route)}-->`);
  if (!reading!.shown.has(route)) return;
  drawing.html(`<!--${ROUTE_START_PREFIX}${routeKey(route)}-->`);
  drawing.contents(n);
  drawing.html(`<!--${ROUTE_END_PREFIX}${routeKey(route)}-->`);
}

/** A copy of a layout's template, with what the slots take in their places. */
function filled(template: StringNode, places: Map<string, StringNode[]>): StringNode {
  const copy = (n: StringNode, parentNode: StringNode): StringNode[] => {
    if (n.tagName === "slot") {
      const put = places.get(attr(n, "name") ?? "");
      if (put !== undefined) return put;
    }
    const to: StringNode = { ...n, parentNode };
    // (a template's content is another tree: its slots are not the layout's)
    if (n.childNodes) to.childNodes = n.childNodes.flatMap((c) => copy(c, to));
    return [to];
  };
  const to: StringNode = { ...template.content! };
  to.childNodes = template.content!.childNodes!.flatMap((c) => copy(c, to));
  return to;
}

function drawLayout(n: StringNode, drawing: StringDrawing): void {
  if (has(n, "src")) drawing.refuse(`a <${TAGS.layout} src>`);
  if (has(n, "enable-shadow-root")) drawing.refuse(`a <${TAGS.layout}> in a shadow root`);
  const id = attr(n, "layout");
  const template = id ? all(drawing.page, "template").find((t) => attr(t, "id") === id) : undefined;
  if (template === undefined) return drawing.refuse(`a <${TAGS.layout}> whose template is not in the page`);
  const names = all(template.content!, "slot").map((s) => attr(s, "name") ?? "");
  if (new Set(names).size !== names.length) drawing.refuse(`a layout with two slots of one name`);
  if (!names.includes("")) drawing.refuse("a layout without a default <slot>");
  const places = new Map<string, StringNode[]>([["", []]]);
  for (const c of n.childNodes!) {
    const slot = (c.tagName !== undefined && attr(c, "slot")) || "";
    const name = names.includes(slot) ? slot : "";
    if (!places.has(name)) places.set(name, []);
    places.get(name)!.push(c);
  }
  drawing.html(`<${TAGS.layoutOutlet} name="${escape(attr(n, "name") ?? "")}">`);
  drawing.contents(filled(template, places));
  drawing.html(`</${TAGS.layoutOutlet}>`);
}

/** The `<a>` of a link in this page, or null when `to` is no url (Link says so and draws nothing). */
function anchor(host: StringHost, url: URL, basename: string): string | null {
  const to = host.get("to") ?? "";
  const target = splitUrlTarget(to);
  const here = normalizePathname(url.pathname);
  let href: string | null = null;
  let path = "/";
  if (to.startsWith("/") || to.startsWith("?")) {
    const inside = normalizePathname(target.pathname);
    // (Link's _joinInternalPath; a query alone is of this page)
    const joined = target.pathname === "" ? url.pathname : basename && inside === "/" ? `${basename}/` : basename + inside;
    href = joined + effectiveSearch(target.search) + target.hash;
    path = normalizePathname(joined);
  } else if (to !== "") {
    if (!URL.canParse(to)) {
      console.error(new Error(`[@wcstack/router] [${TAGS.link}] Invalid URL in 'to' attribute: ${to}`));
      return null;
    }
    href = new URL(to).href;
    path = normalizePathname(target.pathname);
  }
  // Link's _updateActiveState
  const wanted = effectiveSearch(target.search);
  const keys = (host.get("query-keys") ?? "").split(/[\s,]+/).filter((key) => key !== "");
  const prefix = host.get("match") === "prefix";
  const same = to !== "" && here === path;
  const below = to !== "" && prefix && here.startsWith(`${path}/`);
  const exact = same && ((target.search === "" && keys.length === 0) || queryEquals(url.search, wanted));
  const within = !exact && (same || below) && (keys.length > 0 ? queryKeysEqual(url.search, wanted, keys) : prefix && queryIncludes(url.search, wanted));
  let html = "<a";
  const write = (name: string, value: string): void => {
    html += ` ${name}="${escape(value)}"`;
  };
  if (href !== null) write("href", href);
  for (const [name, value] of host.attributes) if (name.startsWith("aria-") || MIRRORED.includes(name)) write(name, value);
  if (exact || within) {
    write("class", "active");
    write("aria-current", host.get("current") || (exact ? "page" : "true"));
  }
  write(SSR_LINK_ATTR, "");
  return `${html}>`;
}

function drawLink(n: StringNode, drawing: StringDrawing, reading: Reading | null): void {
  if (reading === null) return drawing.refuse(`a <${TAGS.link}> in a page without a <${TAGS.router}>`);
  const { basename } = reading;
  drawing.host(n, {
    inputs: { to: "to" },
    attributes: ["to", "match", "query-keys", "current", ...MIRRORED],
    after(host, inner, { url }) {
      const a = anchor(host, url!, basename);
      return a === null ? null : `${a}${inner()}</a>`;
    },
  });
}

/** The elements of @wcstack/router, for `renderToString({ url, elements })` of @wcstack/server-lite and @wcstack/server. */
export const routerElements: StringElements = {
  protocol: "wcstack-string-elements",
  package: "@wcstack/router",
  release: VERSION,
  tagNames: Object.values(TAGS),
  prepare,
  draw(n, drawing, given) {
    const reading = given as Reading | null;
    switch (n.tagName) {
      case TAGS.router:
        return drawRouter(n, drawing, reading!);
      case TAGS.outlet:
        return drawOutlet(n, drawing, reading);
      case TAGS.route:
        return drawRoute(n, drawing, reading);
      case TAGS.layout:
        return drawLayout(n, drawing);
      case TAGS.link:
        return drawLink(n, drawing, reading);
      case TAGS.guardHandler:
        // (taken out of its route as the router reads it)
        return;
      default:
        // <wcs-head>: its markup stays in the route, where the client reads it
        drawing.html(open(n));
        drawing.contents(n);
        drawing.html(`</${n.tagName}>`);
    }
  },
  // (dist/index.esm.js, evaluated where the page's HTMLElement is)
  async bootstrap() {
    (await import("./exports.js")).bootstrapRouter();
  },
};

export type { StringElements };
