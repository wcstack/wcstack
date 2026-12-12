/**
 * How the modules of a page are found: the state's (`<wcs-state src>` or inline), a route guard's, and
 * what they import. Node reads `file:` and `data:` URLs only, and knows neither the page's address nor
 * its import map. A resolve hook makes the difference up, for the page's own modules:
 *
 * - **As a browser resolves.** A URL of the page's own site — `import("http://localhost/lib/guards.js")`,
 *   what a guard makes of `new URL("/lib/guards.js", location.href)` — and a path from the site's root
 *   (`"/lib/x.js"`) are the files under the host's root; a name the page's import map gives is what
 *   the map says. `@wcstack/…` from a CDN is this package's own copy: there is no network. Every
 *   `.js` is a module: what Node would take for CommonJS — no `import` or `export` in it, or a
 *   `package.json` beside it that says so — a browser does not.
 * - **Read again at every open, and once in it.** Node keeps a module per URL for the life of the
 *   process. `mount()` (`@wcstack/testing`) puts the mount's number in the query of a `<wcs-state src>`
 *   module (`state.js?wcs-mount=3`), so each mount reads the state file anew — but what that file
 *   imports (`./lib.js`) has the same URL every time and stays the first copy: the agent edits
 *   `lib.js`, opens the page again, and sees the old behaviour. The hook puts one mark per open on the
 *   whole local graph: it is read again, and what the state, a guard and a volume that comes later
 *   import is the same module for all of them, as in a browser (a memo they share). Packages
 *   (`node_modules`) keep their one copy. The old copies stay in memory until the process ends — a
 *   page opened a thousand times keeps a thousand copies of its modules.
 *
 * Needs `module.registerHooks()` (Node 22.15 / 23.5). On an older Node nothing is registered: Node's
 * own rules hold, and an edit to an imported module needs a restart of the server.
 */
import * as nodeModule from "node:module";
import { pathToFileURL } from "node:url";

const MARK = "wcs-mount";

interface ResolveResult {
  url: string;
  [key: string]: unknown;
}

interface ResolveContext {
  parentURL?: string;
}

type NextResolve = (specifier: string, context: object) => ResolveResult;

type RegisterHooks = (hooks: {
  resolve(specifier: string, context: ResolveContext, nextResolve: NextResolve): ResolveResult;
}) => { deregister(): void };

const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;

/** Whether this Node lets a page's modules be resolved as a browser does (`module.registerHooks()` is there). */
export const canHookModules = typeof registerHooks === "function";

/** The `imports` of an import map: names (or prefixes ending in `/`) to URLs. */
export type Imports = Readonly<Record<string, string>>;

/** How many pages' import maps are kept. */
const KEPT_PAGES = 10;

/** The pages opened in this process: each one's number marks its modules. */
let opens = 0;

interface Page {
  readonly imports: Imports;
  readonly base: string;
}

export interface PageModules {
  /**
   * The page whose modules are resolved from now on: its import map, and the URL the map's are relative
   * to. Returns the mark its modules get.
   */
  use(page: Page): string;
  /** Where the module a `<wcs-state src>` names is — as a URL of its own each time: no two elements share a state object. */
  stateFile(url: URL): URL | null;
  /** Takes the hook out. */
  stop(): void;
}

/**
 * The key `@wcstack/state` reads a server's module resolver under (the ssr-snapshot protocol,
 * /protocol/ssr-snapshot.ts). `mount()` puts its own there while it runs; a `<wcs-state src>` that a
 * route or an `if:` brings in later is found through this one.
 */
const STATE_MODULE_RESOLVER = Symbol.for("wcstack.ssr.resolveModule");

export interface PageModulesOptions {
  /** The page's origin. */
  readonly origin: string;
  /** The file a URL of the page's origin names, or `null` when it is outside the host's root. */
  readonly fileOf: (url: URL) => string | null;
  /** Hears of an import that works here and would not in a browser. */
  readonly onNote: (text: string) => void;
  /** The mark of the page whose code is running: an inline module of a page that is gone may still import. */
  readonly running: () => string | undefined;
}

/** The mark a file URL carries: the number of the mount it was read for. */
const markOf = (url: string): string | null => (url.startsWith("file:") ? new URL(url).searchParams.get(MARK) : null);

/** The URL with the mark, when it is a file of the page's own (not a package, not `node:` or `data:`). */
export function marked(url: string, mark: string | null): string {
  if (mark === null || !url.startsWith("file:") || url.includes("/node_modules/")) return url;
  const out = new URL(url);
  out.searchParams.set(MARK, mark);
  return out.href;
}

/** A file as the URL of the page's site named it: a query and a fragment make another module of the same file. */
function fileUrl(file: string, from: URL): URL {
  const out = pathToFileURL(file);
  out.search = from.search;
  out.hash = from.hash;
  return out;
}

/** The resolved module, as one of the page's own: with its mark, and an ES module if it is JavaScript. */
function ownModule(result: ResolveResult, mark: string): ResolveResult {
  const url = marked(result.url, mark);
  if (url === result.url && markOf(url) === null) return result;
  const { pathname } = new URL(url);
  if (/\.m?js$/i.test(pathname)) return { ...result, url, format: "module" };
  return { ...result, url, ...(result.format === "commonjs-typescript" ? { format: "module-typescript" } : {}) };
}

/** What an import map makes of a name: the entry of that name, else the longest prefix it starts with. */
export function mappedBy(imports: Imports, name: string): string | null {
  if (Object.hasOwn(imports, name)) return imports[name];
  const prefix = Object.keys(imports)
    .filter((key) => key.endsWith("/") && name.startsWith(key))
    .sort((a, b) => b.length - a.length)[0];
  return prefix === undefined ? null : imports[prefix] + name.slice(prefix.length);
}

/**
 * `https://esm.run/@wcstack/state@4.34.0/define` → `@wcstack/state/define`, and the same for the file
 * itself: `…/@wcstack/state/dist/define.js`, `…/dist/index.esm.js` (the package's main entry).
 */
export function fromCdn(url: URL): string | null {
  const found = /\/(@wcstack\/[\w-]+)(?:@[^/]+)?((?:\/[\w.-]+)*)(?:\/|\/\+esm)?$/.exec(url.pathname);
  if (found === null) return null;
  const entry = found[2]
    .replace(/^\/dist(?:\/split)?(?=\/)/, "")
    .replace(/(?:\.esm|\.min)?\.js$/, "")
    .replace(/^\/index$/, "");
  return `${found[1]}${entry}`;
}

/** Registers the hook (where Node has `registerHooks`), and the resolver of `<wcs-state src>`. */
export function followPageModules({ origin, fileOf, onNote, running }: PageModulesOptions): PageModules {
  let current = "0";
  /** The pages by their marks, the last few: one that is gone may still import. */
  const pages = new Map<string, Page>([[current, { imports: {}, base: origin }]]);
  /** The state files of the open page, by URL. */
  let stateFiles = new Set<string>();
  const stateFile = (url: URL): URL | null => {
    const file = url.origin === origin ? fileOf(url) : null;
    if (file === null) return null;
    const out = fileUrl(file, url);
    if (stateFiles.has(out.href)) out.hash = `state-${stateFiles.size}`;
    stateFiles.add(out.href);
    return out;
  };
  const registry = globalThis as Record<symbol, unknown>;
  registry[STATE_MODULE_RESOLVER] = (address: string): string | null => {
    const url = new URL(address);
    if (!/^https?:$/.test(url.protocol)) return null;
    const file = stateFile(url);
    if (file === null) throw new Error(`<wcs-state src> names ${address}, ${url.origin === origin ? "which is outside the directory this server reads pages from" : "and there is no network here"}.`);
    return marked(file.href, current);
  };

  /** The URL a browser makes of the specifier where Node would not; `null` where Node's rule is the same. */
  const inBrowser = (specifier: string, parentURL: string, page: Page): URL | null => {
    const mapped = mappedBy(page.imports, specifier);
    if (mapped !== null) return new URL(mapped, page.base);
    if (/^https?:/i.test(specifier)) return new URL(specifier);
    // (from an inline module, a `data:` URL here and a `blob:` one in a browser, a path leads nowhere)
    return specifier.startsWith("/") && parentURL.startsWith("file:") ? new URL(specifier, origin) : null;
  };

  const handle = registerHooks?.({
    resolve(specifier, context, nextResolve) {
      const { parentURL } = context;
      // The state file itself comes with the mark of `mount()`, from the engine: it gets the page's.
      if (markOf(specifier) !== null) return ownModule(nextResolve(marked(specifier, current), context), current);
      // The page's own: a module with the mark, or an inline one (nothing else here is a `data:` module).
      const mark = parentURL === undefined ? null : parentURL.startsWith("data:") ? running() ?? current : markOf(parentURL);
      if (parentURL === undefined || mark === null) return nextResolve(specifier, context);
      const page = pages.get(mark) ?? { imports: {}, base: origin };
      const ours = (name: string): ResolveResult => nextResolve(name, { ...context, parentURL: import.meta.url });

      const url = inBrowser(specifier, parentURL, page);
      if (url !== null) {
        const name = fromCdn(url);
        if (url.origin === origin) {
          const file = fileOf(url);
          if (file === null) throw new Error(`The page imports "${specifier}", which is outside the directory this server reads pages from.`);
          return ownModule(nextResolve(fileUrl(file, url).href, context), mark);
        }
        if (name !== null) return ours(name);
        if (/^https?:$/.test(url.protocol)) throw new Error(`The page imports "${url.href}": there is no network here, and only @wcstack packages are at hand without it.`);
        return nextResolve(url.href, context);
      }
      try {
        return ownModule(nextResolve(specifier, context), mark);
      } catch (error) {
        // a name for a bundler, which is not installed beside the page
        if (!specifier.startsWith("@wcstack/")) throw error;
        const result = ours(specifier);
        onNote(`The page imports "${specifier}" by its name, which no import map of the page gives: it works here, and in a browser only after a bundler.`);
        return result;
      }
    },
  });
  return {
    use(next) {
      current = String(++opens);
      pages.set(current, next);
      for (const mark of [...pages.keys()].slice(0, -KEPT_PAGES)) pages.delete(mark);
      stateFiles = new Set();
      return current;
    },
    stateFile,
    stop() {
      handle?.deregister();
      delete registry[STATE_MODULE_RESOLVER];
    },
  };
}
