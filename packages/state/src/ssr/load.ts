/**
 * The state's module on a server (protocol/ssr-snapshot.ts, SSR_STATE_LOADER_KEY). Node, Bun and Deno
 * keep every module they imported, with the object it exports, until the process ends: a `<wcs-state>`
 * that imports its state anew for each render leaves one behind per render, and what the render wrote
 * into it (#876). While @wcstack/server renders, it evaluates the module itself.
 *
 * Here and not in the core: only a server installs the loader, and a page without one calls the
 * element's own `loadState` directly, in the same turn as without this add-on.
 */
import { config } from "../config";
import { WcsState } from "../element";
import { isServer } from "./ssr";

type State = Record<string, any>;
type Load = () => Promise<State>;
/** The protocol's SsrStateLoader. */
type Loader = (url: string, text?: string) => Promise<State> | null;

const LOADER = Symbol.for("wcstack.ssr.loadState");

export function installStateLoader(): void {
  const proto = WcsState.prototype as unknown as { loadState: Load };
  const own = proto.loadState;
  proto.loadState = function (this: WcsState): Promise<State> {
    const load = (globalThis as any)[LOADER] as Loader | undefined;
    const state = load === undefined ? own.call(this) : ask(this, load).then((state) => state ?? own.call(this));
    loads.set(this, state);
    return this.hasAttribute("enable-ssr") && !isServer() ? mounted(this, state) : state;
  };
}

/** What each `<wcs-state>` loads. */
const loads = new WeakMap<Element, Promise<State>>();

/**
 * The state of a root whose page a server drew, once its volumes' states are there too: the root takes the server's rows and texts
 * over at once, and the ones a volume's getters draw were blank until its file came. The server's HTML stays as it is meanwhile.
 * One that loads nothing of its own (`setInitialState()`) is not waited for, and one that fails is reported as ever.
 */
async function mounted(el: WcsState, state: Promise<State>): Promise<State> {
  await state;
  const volumes = [...(el.getRootNode() as ParentNode).querySelectorAll(`${config.tagNames.state}[mount]`)];
  await Promise.allSettled(volumes.map((v) => (v.matches("[src],[state],[json]") || v.querySelector('script[type="module"]')) && loads.get(v)));
  return state;
}

/** The element's sources in its own order (element.ts, `loadState`): `state`, `src`, `json`, the inline script. */
async function ask(el: WcsState, load: Loader): Promise<State | null> {
  // a server's parser inserts the element before its children: they are there by now
  await 0;
  if (el.hasAttribute("state")) return null;
  const src = el.getAttribute("src");
  if (src !== null) return load(new URL(src, document.baseURI).href);
  const script = el.hasAttribute("json") ? null : el.querySelector<HTMLScriptElement>('script[type="module"]');
  return script && load(document.baseURI, script.text);
}
