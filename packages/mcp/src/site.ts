/**
 * The directory pages are read from, as the site they are on: which file a URL names, and where a page
 * is opened. Nothing outside the directory is read, nor through a link that leads out of it.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { headOf, type Head } from "./page.js";

/** Where the site lives, as far as its pages' own URLs go: `<root>/app/page.html` is `http://localhost/app/page.html`. */
export const ORIGIN = "http://localhost";

/** Where a page with a `<base href>` is served: the path of the base, which is the page's own directory. */
export interface Served {
  readonly path: string;
  readonly directory: string;
}

/** A page about to be opened. */
export interface Visit {
  /** The file, relative to the root, with `/`. */
  readonly page: string;
  /** Its text. */
  readonly text: string;
  readonly head: Head;
  /** The address it is opened at, whole. */
  readonly address: string;
  readonly served: Served | null;
}

export interface Site {
  /** The directory, absolute. */
  readonly root: string;
  /** Looks a page up. Throws when there is no such file under the root, or the address is not the site's. */
  visit(file: string, url?: string): Visit;
  /**
   * The file a URL of the site names (a `<wcs-state src>`, a request): the one at that path under the
   * root — or, first, under the page's directory, for a page whose `<base href>` says that it is served
   * there (an app in a directory below the root, written to be served at `/`). `null` outside the root.
   */
  fileAt(url: URL, served: Served | null): string | null;
}

/** Whether a file is there. A path that cannot be one — too long a name on Linux, a NUL — is none: `statSync()` throws for it. */
export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The script @wcstack/app-server gives its pages: `<wcs-state>` with `$remote`, and the connection. There is no such file in an app. */
export const APP_SERVER_SCRIPT = "/wcs-client.js";

/** That script, as the package installed for the app has it (the one for `dev`, which says what is wrong), or `null`. */
export function appServerScript(root: string): string | null {
  for (let at = root; ; at = dirname(at)) {
    const file = join(at, "node_modules/@wcstack/app-server/dist/client-dev.js");
    if (isFile(file)) return file;
    if (dirname(at) === at) return null;
  }
}

/** A URL as a page names it, or `null` when it cannot be one. (`URL.parse()` is Node 22's.) */
function urlOf(text: string, base: URL): URL | null {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
}

/** Whether a path is under a directory (and not it). */
function under(directory: string, file: string): boolean {
  const rel = relative(directory, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** The site in a directory. Throws, naming `what` asked for it, when there is none. */
export function siteIn(directory: string, what: string): Site {
  const root = resolve(directory);
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`@wcstack/mcp: ${what}: the root "${root}" is not a directory.`);
  }
  const realRoot = realpathSync(root);

  const within = (file: string): boolean => {
    if (!under(root, file)) return false;
    try {
      return under(realRoot, realpathSync(file));
    } catch {
      // nothing there: whoever reads it says so
      return true;
    }
  };

  return {
    root,

    visit(file, url) {
      if (typeof file !== "string" || file === "") throw new Error(`"file" must be the page's file, relative to ${root}.`);
      const absolute = resolve(root, file);
      if (!within(absolute)) throw new Error(`"${file}" is outside the directory this server reads pages from (${root}).`);
      let text: string;
      try {
        text = readFileSync(absolute, "utf8");
      } catch (error) {
        throw new Error(`Cannot read "${file}" (${absolute}): ${(error as NodeJS.ErrnoException).code}.`);
      }
      const page = relative(root, absolute).split(sep).join("/");
      // The page's own address, so that what it names relatively (`<wcs-state src="./state.js">`) is found
      // beside it. An index.html is visited at its directory: a router takes "/index.html" for no route.
      const own = new URL(`${ORIGIN}/${page.replace(/(^|\/)index\.html$/, "$1").split("/").map(encodeURIComponent).join("/")}`);
      const head = headOf(text);
      const base = head.base === null ? null : urlOf(head.base, own);
      const rooted = base !== null && base.origin === ORIGIN;
      const at = url === undefined ? (rooted ? base : own) : urlOf(url, rooted ? base : own);
      if (at === null || at.origin !== ORIGIN) throw new Error(`"url" must be an address of the page's own site, as a path ("/products/3"); got ${JSON.stringify(url)}.`);
      return {
        page,
        text,
        head,
        address: at.href,
        served: rooted ? { path: base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1), directory: dirname(absolute) } : null,
      };
    },

    fileAt(url, served) {
      if (url.origin !== ORIGIN) return null;
      let path: string;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        return null;
      }
      if (served !== null && path.startsWith(served.path)) {
        const beside = join(served.directory, path.slice(served.path.length));
        if (within(beside) && isFile(beside)) return beside;
      }
      const file = join(root, path);
      return within(file) ? file : null;
    },
  };
}
