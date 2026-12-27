import type { IWcBindable, WcsCookieError, WcsCookieObserveOptions, WcsCookieSnapshot, WcsIoErrorInfo } from "../types.js";
import { WCS_COOKIE_ERROR_CODE, cookieErrorInfo } from "./cookieCapabilities.js";

const NOTHING: WcsCookieSnapshot = Object.freeze({ value: null, supported: false, error: null, errorInfo: null });

/** The part of the page this Core uses. Resolved when it is used, never kept. */
interface CookieHost {
  document?: EventTarget & { readonly cookie: string; readonly visibilityState?: string };
  cookieStore?: EventTarget;
}
const host = (): CookieHost => globalThis as unknown as CookieHost;

/**
 * Headless primitive that follows one cookie, through the wc-bindable protocol.
 *
 * The value is always read from `document.cookie`, at once; the Cookie Store API only says when to read again. Its own
 * `get()` answers later, so a value asked for before a change could arrive after the change's, and it is missing where a
 * CSRF token is needed most: on a page that is not a secure context.
 *
 * It reads when `observe()` is called, when the browser tells a change (`supported`), when the tab is shown again, and
 * when `read()` is called. It never polls.
 */
export class CookieCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "wcs-cookie:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.value },
      { name: "supported", event: "wcs-cookie:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.supported },
      { name: "error", event: "wcs-cookie:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.error },
      { name: "errorInfo", event: "wcs-cookie:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.errorInfo },
    ],
    commands: [{ name: "read" }],
  };

  private _target: EventTarget;
  private _snapshot: WcsCookieSnapshot = NOTHING;
  private _name = "";
  private _decode = false;
  // What tells this Core to read again, while it observes.
  private _listening: [target: EventTarget, type: string][] | null = null;
  // Nothing is awaited: the first value is there when observe() returns.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  get name(): string {
    return this._name;
  }

  get value(): string | null {
    return this._snapshot.value;
  }

  get supported(): boolean {
    return this._snapshot.supported;
  }

  get error(): WcsCookieError | null {
    return this._snapshot.error;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._snapshot.errorInfo;
  }

  /** Follows the cookie `name`, in place of the one it followed. Without arguments: the same one (a reconnect). */
  observe(name: string = this._name, { decode = this._decode }: WcsCookieObserveOptions = {}): Promise<void> {
    this._name = name;
    this._decode = decode;
    if (this._listening === null) {
      const { cookieStore, document } = host();
      this._listening = [];
      if (cookieStore) this._listening.push([cookieStore, "change"]);
      if (document) this._listening.push([document, "visibilitychange"]);
      for (const [target, type] of this._listening) target.addEventListener(type, this._changed);
    }
    this.read();
    return this._ready;
  }

  /** Stops following. The last value stays. */
  dispose(): void {
    for (const [target, type] of this._listening ?? []) target.removeEventListener(type, this._changed);
    this._listening = null;
  }

  /** Reads the cookie now, and answers its value. */
  read(): string | null {
    const { cookieStore, document } = host();
    const supported = !!cookieStore;
    let raw: string | null;
    try {
      raw = this._name === "" ? null : find(document?.cookie ?? "", this._name);
    } catch (e) {
      return this._fail(supported, WCS_COOKIE_ERROR_CODE.NotAllowed, String((e as Error)?.message ?? e));
    }
    let value = raw;
    try {
      if (raw !== null && this._decode) value = decodeURIComponent(raw);
    } catch {
      return this._fail(supported, WCS_COOKIE_ERROR_CODE.InvalidData, `The cookie "${this._name}" cannot be decoded: it is not percent-encoded UTF-8.`);
    }
    return this._tell({ value, supported, error: null, errorInfo: null });
  }

  private _changed = (event: Event): void => {
    if (event.type === "visibilitychange" && host().document?.visibilityState === "hidden") return;
    this.read();
  };

  private _fail(supported: boolean, code: string, message: string): null {
    this._tell({ value: null, supported, error: { message }, errorInfo: cookieErrorInfo(code, message) });
    return null;
  }

  // The same outcome again is not told (a server may set the same value with every response).
  private _tell(next: WcsCookieSnapshot): string | null {
    const { value, supported, error } = this._snapshot;
    if (value !== next.value || supported !== next.supported || error?.message !== next.error?.message) {
      this._snapshot = next;
      this._target.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: next, bubbles: true }));
    }
    return next.value;
  }
}

/** The value of the first cookie called `name`: the one of the most specific path, as the browser orders them. */
function find(cookies: string, name: string): string | null {
  for (const pair of cookies.split(";")) {
    const at = pair.indexOf("=");
    if (at !== -1 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return null;
}
