import { config } from "../config.js";
import type { FetchHeader } from "./FetchHeader.js";

// The elements in a document, in the order they were connected.
const connected = new Set<FetchDefaults>();

/** The same origin as the page's. An opaque origin ("null": a sandboxed frame, a data: page) equals none. */
function isSameOrigin(url: string, doc: Document): boolean {
  const own = doc.defaultView?.location.origin;
  if (own === undefined || own === "null") return false;
  try {
    return new URL(url, doc.baseURI).origin === own;
  } catch {
    return false; // the request itself says what is wrong with the url
  }
}

/** Sets `name`, in place of the same name in any case. */
export function setHeader(headers: Record<string, string>, name: string, value: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) if (key.toLowerCase() === lower) delete headers[key];
  headers[name] = value;
}

/** What the document's `<wcs-fetch-defaults>` add to a request to `url`: nothing where it goes to another origin. */
export function defaultHeaders(url: string, doc: Document, onUndefined: () => void): Record<string, string> {
  const headers: Record<string, string> = {};
  if (connected.size === 0 || !isSameOrigin(url, doc)) return headers;
  for (const el of connected) if (el.ownerDocument === doc) el.addTo(headers, onUndefined);
  return headers;
}

/**
 * `<wcs-fetch-defaults>`: the `<wcs-fetch-header>`s directly in it go with every `<wcs-fetch>` request of the document to
 * the page's own origin (issue #832) — an `Accept` a server decides its answer by, a CSRF token. Read when a request
 * starts, so a bound `value:` is the one of that moment. A `<wcs-fetch>`'s own header, and a command's `init.headers`,
 * replace one of the same name.
 *
 * Another origin gets none: a CSRF token or a session's header must not reach a third party because a url changed. Give
 * such a request its headers in its own `<wcs-fetch>`.
 *
 * It declares no `wcBindable`, as `<wcs-fetch-header>` does not.
 */
export class FetchDefaults extends HTMLElement {
  connectedCallback(): void {
    this.style.display = "none";
    connected.add(this);
  }

  // (moved by moveBefore(): still in the document, and nothing starts again — docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    connected.delete(this);
  }

  addTo(headers: Record<string, string>, onUndefined: () => void): void {
    // children only: the headers of a <wcs-fetch> someone put in here are that element's
    for (const el of this.children) {
      if (el.localName !== config.tagNames.fetchHeader) continue;
      const header = el as FetchHeader;
      if (typeof header.hasHeader !== "boolean") onUndefined();
      else if (header.hasHeader) setHeader(headers, header.headerName, header.headerValue);
    }
  }
}
