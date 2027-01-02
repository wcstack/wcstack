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
 * - **One copy for the whole page.** The hook puts one mark on the whole local graph
 *   (`state.js?wcs-mount=1`), another for each page, so what the
 *   state, a guard and a volume that comes later import is the same module for all of them, as in a
 *   browser (a memo they share). Packages (`node_modules`) keep the URL they have.
 * - **The page's own module scripts.** One written in the page has no file: the hook gives its code out
 *   under the page's. `import.meta.url` is the address in the site, as everything a module makes of it is
 *   asked of the site. `@wcstack/…/auto` defines the elements the host runs, and nothing for the others. A
 *   style sheet is one when it is asked for as one (`with { type: "css" }`), else nothing, as a bundler has it.
 * - **The state comes after the page.** A browser runs the page's modules back to back once it has them
 *   all; the state's own is asked for only when `<wcs-state>` is defined, and is there after the page's
 *   `load`. Here it would be there at once, and code that comes too early would look right.
 *
 * Needs `module.registerHooks()` (Node 22.15 / 23.5). On an older Node nothing is registered, and
 * Node's own rules hold.
 */
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { realNow } from "./clock.js";
import { isFile } from "./site.js";

const MARK = "wcs-mount";

/** A turn of the event loop. */
const aTurn = (): Promise<void> => new Promise((done) => { setImmediate(done); });

interface ResolveResult {
  url: string;
  [key: string]: unknown;
}

interface ResolveContext {
  parentURL?: string;
  importAttributes?: { readonly type?: string };
}

interface LoadResult {
  format?: string | null;
  source?: string | ArrayBufferView | ArrayBuffer | null;
  shortCircuit?: boolean;
}

type NextResolve = (specifier: string, context: object) => ResolveResult;

type RegisterHooks = (hooks: {
  resolve(specifier: string, context: ResolveContext, nextResolve: NextResolve): ResolveResult;
  load(url: string, context: object, nextLoad: (url: string, context: object) => LoadResult): LoadResult;
}) => { deregister(): void };

const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;

/** Whether this Node lets a page's modules be resolved as a browser does (`module.registerHooks()` is there). */
export const canHookModules = typeof registerHooks === "function";

/** The `imports` of an import map: names (or prefixes ending in `/`) to URLs. */
export type Imports = Readonly<Record<string, string>>;

/** The page hosts there have been in this thread (one in a server, many in a test): each one's number marks its modules. */
let pages = 0;

interface Page {
  /** Its file. */
  readonly file: string;
  readonly base: string;
}

/** A module script of the page that was started. */
export interface ModuleRun {
  /** Settles as the script does: a `NotHere` when something it needs is not to be had here. */
  readonly done: Promise<unknown>;
  /** Its own first line was reached: all it imports has run. */
  readonly began: boolean;
  /** Waits until it is over — or can only be waiting (an `await` of its own, or of what it imports). */
  reached(): Promise<void>;
}

export interface PageModules {
  /** The page's file, and the URL its import maps' are relative to. */
  use(page: Page): void;
  /** Takes an import map the parser has come to. */
  addImports(json: string): void;
  /** The import maps there are now, for `run()`. */
  imports(): number;
  /** Where the module a `<wcs-state src>` names is — as a URL of its own each time: no two elements share a state object. */
  stateFile(url: URL): URL | null;
  /** The URL a classic script of the page goes by, so that what it imports is the page's: one from a file, or one written in the page. */
  scriptUrl(file: string | null, address: string): string;
  /** Runs a module script: the one at an address of the site, or the code of one written in the page. (Not without `canHookModules`.) `imports`: what it imports is found by the maps there were then. */
  run(script: { readonly file: string; readonly url: URL } | { readonly code: string }, imports?: number): ModuleRun;
  /** The page is loaded: what the engine asked for meanwhile comes now. */
  loaded(): void;
  /** Takes the hook out. */
  stop(): void;
}

/** Why a script of the page cannot run here, though it might in a browser. */
export class NotHere extends TypeError {}

/** What Node says when it does not find a module, or finds one it cannot read. */
const NOT_FOUND = /^ERR_(?:MODULE_NOT_FOUND|UNKNOWN_FILE_EXTENSION|UNSUPPORTED_DIR_IMPORT|PACKAGE_\w+|INVALID_MODULE_SPECIFIER|NO_TYPESCRIPT|UNSUPPORTED_\w+)$/;

/** Why a module script that failed before its first line did not run, when that is for want of something; `null`: it, or what it imports, is wrong. */
export function whyNotHere(error: unknown): string | null {
  if (error instanceof NotHere) return error.message;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code !== "string" || !NOT_FOUND.test(code)) return null;
  // (`Cannot find package "x" imported from C:\…\main.js?wcs-mount=1`)
  return `${String(message).replace(/\?[^\s'"]*wcs-mount=\d+/g, "")}${code === "ERR_UNKNOWN_FILE_EXTENSION" ? ": it needs a build, and none is run here" : ""}`;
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
  /** Defines the elements of a package as its `/auto` does: `"@wcstack/fetch"`, or `"wcstack"`, the bundle. */
  readonly define: (name: string) => void;
}

/** Where the page's modules find what they need of the host. */
const CORE = "@wcstack/state/core";
const PAGE = Symbol.for("@wcstack/mcp.page");
const PAGE_CODE = `globalThis[Symbol.for("@wcstack/mcp.page")]`;

/** How long a module that is being loaded is waited for with nothing more read: what it imports waits for something. */
const READ_MS = 50;

const codeUrl = (code: string): string => `data:text/javascript,${encodeURIComponent(code)}`;

/** `import()` as Node has it, whatever runs this file: a test's runner makes one of its own of those in it. */
const IMPORT = codeUrl("export default (url) => import(url);");
const importModule = async (url: string): Promise<unknown> => ((await import(/* @vite-ignore */ IMPORT)) as { default: (url: string) => Promise<unknown> }).default(url);

/** A module with what comes before its own first line: that it begins, and what `import.meta` is in a browser. */
const withFirstLine = (url: string, source: string, address: string): string => {
  const meta = /\bimport\s*\.\s*meta\b/.test(source) ? `${PAGE_CODE}.describe(import.meta, ${JSON.stringify(address)});` : "";
  return `${PAGE_CODE}.began(${JSON.stringify(url)});${meta}${source.replace(/^#!.*/, "")}`;
};

/** An address as an import map must write one. (A browser takes "js/app.js" for none.) */
const isAddress = (text: string): boolean => /^\.{0,2}\//.test(text) || URL.canParse(text);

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

/** The import maps of a page: the first to say something of a name has it. */
export interface ImportMap {
  readonly imports: Imports;
  readonly scopes: Readonly<Record<string, Imports>>;
}

const NO_IMPORTS: ImportMap = { imports: {}, scopes: {} };

/** What an import map's text says, beside the ones before it. One that is not JSON says nothing, as in a browser. */
function withMap(before: ImportMap, json: string): ImportMap {
  let map: { imports?: Record<string, unknown>; scopes?: Record<string, Record<string, unknown>> } | null;
  try {
    map = JSON.parse(json) as typeof map;
  } catch {
    // (the modules that need it fail, and say the name)
    return before;
  }
  const texts = (names: Record<string, unknown> | undefined): Record<string, string> =>
    Object.fromEntries(Object.entries(names ?? {}).map(([name, url]) => [name, typeof url === "string" ? url : ""]));
  const scopes = { ...before.scopes };
  for (const [scope, names] of Object.entries(map?.scopes ?? {})) scopes[scope] = { ...texts(names), ...scopes[scope] };
  return { imports: { ...texts(map?.imports), ...before.imports }, scopes };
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
 * `https://esm.run/@wcstack/state@5.6.0/define` → `@wcstack/state/define`, and the same for the file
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

/** The package a name is the `/auto` of — `"@wcstack/fetch"`, or `"wcstack"` for the bundle — or `null`. */
export function autoOf(name: string): string | null {
  const entry = /^https?:/i.test(name) && URL.canParse(name) ? fromCdn(new URL(name)) ?? name : name;
  const found = /^(@wcstack\/[\w-]+)\/auto$|(?:^|\/)(wcstack)(?:@[\w.-]+)?\/(?:dist\/)?auto(?:\.min\.js)?$/.exec(entry);
  return found === null ? null : found[1] ?? found[2];
}

/** Registers the hook (where Node has `registerHooks`), and the resolver of `<wcs-state src>`. */
export function followPageModules({ origin, fileOf, onNote, define }: PageModulesOptions): PageModules {
  const mark = String(++pages);
  let page: Page = { file: "", base: origin };
  /** The import maps after each that came, and the ones in use. */
  const maps: ImportMap[] = [NO_IMPORTS];
  let inUse: number | undefined;
  /** The page's state files, by URL. */
  const stateFiles = new Set<string>();
  /** The address in the site of what a module was asked for as, and of each module read. */
  const named = new Map<string, string>();
  const addresses = new Map<string, string>();
  /** The module scripts written in the page, by the URL they go by: their code. */
  const inline = new Map<string, string>();
  /** The module scripts that were started and have not begun, by URL. */
  const starting = new Map<string, () => void>();
  let scripts = 0;
  let lastRead = 0;
  /** How many modules of the page have begun. */
  let begun = 0;
  let open!: () => void;
  let isLoaded = false;
  const loaded = new Promise<void>((done) => { open = done; });

  const stateFile = (url: URL): URL | null => {
    const file = url.origin === origin ? fileOf(url) : null;
    if (file === null) return null;
    const out = fileUrl(file, url);
    if (stateFiles.has(out.href)) out.hash = `state-${stateFiles.size}`;
    stateFiles.add(out.href);
    named.set(marked(out.href, mark), url.href);
    return out;
  };
  const registry = globalThis as Record<symbol, unknown>;
  registry[PAGE] = {
    loaded,
    define,
    began(url: string) {
      begun++;
      // (what it imports is found; what it asks for from here on is found by the maps there are)
      inUse = undefined;
      starting.get(url)?.();
    },
    describe(meta: ImportMeta, address: string) {
      meta.url = address;
      meta.resolve = (specifier) => {
        const url = mapped(String(specifier), address) ?? (/^\.{0,2}\//.test(specifier) || URL.canParse(specifier) ? new URL(specifier, address) : null);
        if (url === null) throw new TypeError(`Failed to resolve module specifier '${specifier}'`);
        return url.href;
      };
    },
  };
  registry[STATE_MODULE_RESOLVER] = (address: string): string | null => {
    const url = new URL(address);
    if (!/^https?:$/.test(url.protocol)) return null;
    const file = stateFile(url);
    if (file === null) throw new Error(`<wcs-state src> names ${address}, ${url.origin === origin ? "which is outside the directory this server reads pages from" : "and there is no network here"}.`);
    return marked(file.href, mark);
  };

  /** The packages that were found only by their names, until the page is loaded: they are told of together. */
  let byName: string[] = [];
  const tellNames = (): void => {
    const names = [...new Set(byName)].map((name) => `"${name}"`).join(", ");
    byName = [];
    if (names !== "") onNote(`The page imports ${names} by name, which no import map of the page gives: it works here, and in a browser only after a bundler.`);
  };
  /** The TypeScript files that were told of. */
  const typed = new Set<string>();
  const noteTypes = (path: string): void => {
    if (typed.size === 0) onNote(`"${path}" is TypeScript: it runs here as it is, and in a browser only after a build.`);
    typed.add(path);
  };
  const note = (name: string): void => {
    byName.push(name);
    if (isLoaded) tellNames();
  };

  const styles = (file: string, specifier: string, asSheet: boolean): ResolveResult => {
    if (!asSheet) onNote(`The page imports "${specifier}", a style sheet: in a browser that takes a bundler. Nothing is styled here.`);
    const code = asSheet ? `const sheet = new CSSStyleSheet(); sheet.replaceSync(${JSON.stringify(readFileSync(file, "utf8"))}); export default sheet;` : "export default undefined;";
    return { url: codeUrl(`${code} // ${mark}`), format: "module", importAttributes: {}, shortCircuit: true };
  };

  /** A module of the page's own that was found, by the name it was asked for under. */
  const own = (specifier: string, result: ResolveResult): ResolveResult => {
    const out = ownModule(result, mark);
    const address = named.get(specifier);
    if (address !== undefined && markOf(out.url) !== null) addresses.set(out.url, address);
    const began = starting.get(specifier);
    if (began !== undefined) starting.set(out.url, began);
    return out;
  };

  /** The URL the page's import maps give a name that the module at an address imports, or `null`. */
  const mapped = (specifier: string, from: string): URL | null => {
    const { imports, scopes } = maps[inUse ?? maps.length - 1];
    // (the scope that says most of where the module is comes first)
    const around = Object.keys(scopes)
      .map((scope) => ({ scope, url: URL.canParse(scope, page.base) ? new URL(scope, page.base).href : "" }))
      .filter(({ url }) => url !== "" && (from === url || (url.endsWith("/") && from.startsWith(url))))
      .sort((a, b) => b.url.length - a.url.length);
    for (const names of [...around.map(({ scope }) => scopes[scope]), imports]) {
      const to = mappedBy(names, specifier);
      if (to === null) continue;
      if (!isAddress(to)) throw new NotHere(`The page imports "${specifier}", which its import map gives as "${to}": a browser takes that for no address. One begins with "/", "./" or "../", or is a whole URL.`);
      return new URL(to, page.base);
    }
    return null;
  };

  /** The URL a browser makes of the specifier where Node would not; `null` where Node's rule is the same. */
  const inBrowser = (specifier: string, parentURL: string): URL | null => {
    const byMap = mapped(specifier, addresses.get(parentURL) ?? parentURL);
    if (byMap !== null) return byMap;
    if (/^https?:/i.test(specifier)) return new URL(specifier);
    // (from the state's inline module, a `data:` URL here and a `blob:` one in a browser, a path leads nowhere)
    const from = addresses.get(parentURL) ?? (parentURL.startsWith("file:") && specifier.startsWith("/") ? origin : null);
    return from !== null && /^\.{0,2}\//.test(specifier) ? new URL(specifier, from) : null;
  };

  const handle = registerHooks?.({
    resolve(specifier, context, nextResolve) {
      const { parentURL } = context;
      if (inline.has(specifier)) return { url: specifier, format: "module", shortCircuit: true };
      const isPages = parentURL !== undefined && (parentURL.startsWith("data:") || markOf(parentURL) !== null);
      // What the engine asks for before the page is loaded: it has it after that.
      if (!isLoaded && !isPages && specifier !== IMPORT && (specifier.startsWith("data:") || named.has(specifier)) && !starting.has(specifier)) {
        return { url: codeUrl(`await ${PAGE_CODE}.loaded; const module = await import(${JSON.stringify(specifier)}); export default module.default;`), format: "module", shortCircuit: true };
      }
      // A state file, from the engine, or a script of the page: with the mark.
      if (markOf(specifier) !== null) {
        const address = named.get(marked(specifier, mark));
        if (address !== undefined && !isFile(fileURLToPath(specifier))) throw new NotHere(`There is no file "${new URL(address).pathname}" under the directory this server reads pages from.`);
        return own(marked(specifier, mark), nextResolve(marked(specifier, mark), context));
      }
      // The page's own: a module with the mark, or an inline one (nothing else here is a `data:` module).
      if (!isPages) return nextResolve(specifier, context);
      const ours = (name: string): ResolveResult => {
        try {
          return nextResolve(name, { ...context, parentURL: import.meta.url });
        } catch {
          throw new NotHere(`The page imports "${specifier}": this server has no such package at hand.`);
        }
      };

      /**
       * `@wcstack/state/core` with two of its add-ons: what the host knows of a page's bindings and writes, it has from
       * `devtools`, and what is wrong is said in words by `diagnostics`. The full package has both.
       */
      const seen = (core: ResolveResult): ResolveResult => {
        const [diagnostics, devtools] = ["diagnostics", "devtools"].map((name) => JSON.stringify(ours(`@wcstack/state/features/${name}`).url));
        const from = JSON.stringify(core.url);
        return { url: codeUrl(`import { installFeatures } from ${from}; import diagnostics from ${diagnostics}; import devtools from ${devtools}; installFeatures([diagnostics, devtools]); export * from ${from};`), format: "module", shortCircuit: true };
      };

      const url = inBrowser(specifier, parentURL);
      const auto = autoOf(url?.href ?? specifier);
      if (auto !== null && url?.origin !== origin) {
        if (url === null) note(specifier);
        return { url: codeUrl(`${PAGE_CODE}.define(${JSON.stringify(auto)}); // ${mark}`), format: "module", shortCircuit: true };
      }
      if (url !== null) {
        const name = fromCdn(url);
        if (url.origin === origin) {
          const file = fileOf(url);
          if (file === null) throw new NotHere(`The page imports "${specifier}", which is outside the directory this server reads pages from.`);
          const { href } = fileUrl(file, url);
          if (!isFile(file)) throw new NotHere(`The page imports "${specifier}": there is no file "${url.pathname}" under the directory this server reads pages from.`);
          if (/\.[cm]?ts$/i.test(url.pathname)) noteTypes(url.pathname);
          if (/\.css$/i.test(url.pathname)) return styles(file, specifier, context.importAttributes?.type === "css");
          named.set(href, url.href);
          return own(href, nextResolve(href, context));
        }
        if (name !== null) return name === CORE ? seen(ours(name)) : ours(name);
        if (/^https?:$/.test(url.protocol)) throw new NotHere(`The page imports "${url.href}": there is no network here, and only @wcstack packages are at hand without it.`);
        return nextResolve(url.href, context);
      }
      if (nodeModule.isBuiltin(specifier)) throw new NotHere(`The page imports "${specifier}", a module of Node's: a browser has none.`);
      try {
        const result = own(specifier, nextResolve(specifier, context));
        // (a package beside the page; not a `data:` URL, nor a path of a module whose address is not known)
        if (!/^(?:\.{0,2}\/|[a-z][a-z\d+.-]*:)/i.test(specifier)) note(specifier);
        return result;
      } catch (error) {
        // a name for a bundler, which is not installed beside the page
        if (!specifier.startsWith("@wcstack/")) throw error;
        const result = specifier === CORE ? seen(ours(specifier)) : ours(specifier);
        note(specifier);
        return result;
      }
    },
    load(url, context, nextLoad) {
      lastRead = realNow();
      const code = inline.get(url);
      if (code !== undefined) return { format: "module", source: withFirstLine(url, code, addresses.get(url) as string), shortCircuit: true };
      const result = nextLoad(url, context);
      const address = addresses.get(url);
      if (address === undefined || !/^module/.test(result.format ?? "") || result.source === undefined || result.source === null) return result;
      const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source);
      return { ...result, source: withFirstLine(url, source, address) };
    },
  });

  /** A URL for a script written in the page. Nothing is there but what `inline` has. */
  const inlineUrl = (address: string): string => {
    const url = marked(`${pathToFileURL(page.file).href}?script=${++scripts}`, mark);
    addresses.set(url, address);
    return url;
  };

  return {
    use(next) {
      page = next;
    },
    addImports(json) {
      maps.push(withMap(maps[maps.length - 1], json));
    },
    imports: () => maps.length - 1,
    stateFile,
    scriptUrl(file, address) {
      if (file === null) return inlineUrl(address);
      const url = marked(pathToFileURL(file).href, mark);
      addresses.set(url, address);
      return url;
    },
    run(script, imports) {
      inUse = imports;
      let url: string;
      if ("code" in script) {
        url = inlineUrl(page.base);
        inline.set(url, script.code);
      } else {
        url = marked(fileUrl(script.file, script.url).href, mark);
        named.set(url, script.url.href);
        if (/\.[cm]?ts$/i.test(script.url.pathname)) noteTypes(script.url.pathname);
      }
      const before = begun;
      let began = false;
      let over = false;
      starting.set(url, () => { began = true; });
      const started = realNow();
      const done = importModule(url);
      const end = (): void => { over = true; };
      done.then(end, end);
      return {
        done,
        get began() {
          return began;
        },
        async reached() {
          // (once the first of what it imports begins, all is read: what is not over then waits for something)
          while (!over && begun === before && realNow() - Math.max(started, lastRead) < READ_MS) await aTurn();
          inUse = undefined;
          if (!over) await aTurn();
        },
      };
    },
    loaded() {
      isLoaded = true;
      tellNames();
      open();
    },
    stop() {
      open();
      handle?.deregister();
      delete registry[STATE_MODULE_RESOLVER];
      delete registry[PAGE];
    },
  };
}
