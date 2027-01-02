// One A2UI surface: an element with a shadow root, and in it a <wcs-state> that holds the surface's data.
import { A2uiError, invalid } from "./errors.js";
import { arrange, draw, type IDrawing } from "./draw.js";
import { DATA, segments } from "./paths.js";
import { bindSubtree, getBinder } from "./protocol/binder.js";
import { CATALOGS, checkComponent, isObject, type IComponent, type Json } from "./specs.js";
import { STYLE } from "./style.js";

/** What is used of `@wcstack/state`'s element. */
interface IStateElement extends HTMLElement {
  setInitialState(state: object): void;
  createState(mode: "readonly" | "writable", fn: (state: Json) => void): void;
  readonly connectedCallbackPromise: Promise<void>;
}

export interface ISurfaceHost {
  readonly lang: string;
  act(action: Json): void;
  report(surfaceId: string, error: A2uiError): void;
}

const STATE = "wcs-state";
type Components = Map<string, IComponent>;

/** `value` at `keys` in `data`, which is changed: the objects on the way are made, a `null` takes the key away. */
function put(data: Json, keys: readonly string[], value: unknown): void {
  let at: any = data;
  keys.forEach((k, i) => {
    if (Array.isArray(at) && !(/^\d+$/.test(k) && Number(k) <= at.length)) invalid("/path", `"${k}" is not an index of the list, or its end.`);
    if (i < keys.length - 1) { at = at[k] ??= /^\d+$/.test(keys[i + 1]) ? [] : {}; if (typeof at !== "object") invalid("/path", `"${k}" holds a value, not an object.`); return; }
    if (value !== null) at[k] = structuredClone(value);
    else if (Array.isArray(at)) { if (Number(k) < at.length) at[Number(k)] = undefined; }   // (the rows after it keep their numbers)
    else delete at[k];
  });
}

export class Surface {
  readonly element = document.createElement("div");
  /** Drawn, and its state can be written. */
  ready: Promise<void> = Promise.resolve();
  readonly sendDataModel: boolean;
  private _components: Components = new Map();
  /** What was read and computed since the surface began: the state still looks for what a replaced component named. */
  private readonly _paths = new Set<string>();
  private readonly _defs = {};
  private readonly _reported = new Map<string, Set<string>>();
  private _data: Json;
  private _state: IStateElement | null = null;
  private _box: HTMLElement | null = null;
  private _drawing: IDrawing | null = null;
  private _bound = false;
  /** Something came between the beginning of the state and its end. */
  private _late = false;
  private _removed = false;

  constructor(readonly id: string, private readonly _catalogId: string | undefined, create: Json, private readonly _host: ISurfaceHost) {
    this.sendDataModel = create.sendDataModel === true;
    this._data = structuredClone(create.dataModel ?? {});
    this.element.dataset.surface = id;
    if (create.components) this.update(create.components);
  }

  /** Adds components, or puts them in the place of the ones with their ids. What is wrong is thrown before anything changes. */
  update(list: unknown): void {
    if (!Array.isArray(list)) return invalid("/components", "Expected a list.");
    const next: Components = new Map(this._components), changed = new Set<string>();
    list.forEach((c, i) => {
      checkComponent(c, this._catalogId, `/components/${i}`);
      if (JSON.stringify(next.get(c.id)) !== JSON.stringify(c)) changed.add(c.id);
      next.set(c.id, c);
    });
    arrange(next, this._catalogId);
    const before = this._components;
    this._components = next;
    for (const id of changed) this._reported.delete(id);
    if (changed.size && next.has("root")) this._draw(before, changed);
  }

  /** The specification's upsert. */
  write(pointer: unknown, value: unknown): void {
    if (typeof pointer !== "string" || !pointer.startsWith("/")) return invalid("/path", "Expected a JSON Pointer.");
    const keys = segments(pointer, "/path");
    if (!keys.length && value !== null && !isObject(value)) return invalid("/value", "Expected an object.");
    if (value === undefined) return invalid("/value", '"value" is required.');
    const data = this._current();
    const next = structuredClone(data);
    if (keys.length) put(next, keys, value);
    const whole = keys.length ? next : structuredClone((value as Json | null) ?? {});
    this._declare(whole);
    if (!this._bound) { this._data = whole; this._late = true; return; }
    this._state!.createState("writable", (s) => {
      // the smallest write: down to the last key where everything on the way is there, else the whole of what is not
      let path = DATA, now: any = data, then: any = whole;
      for (const k of keys) {
        const there = Object.hasOwn(now, k) && Object.hasOwn(then, k) && then[k] !== undefined;
        if (!there) break;
        path += `.${k}`;
        now = now[k];
        then = then[k];
        if (now === null || typeof now !== "object") break;
      }
      s[path] = then;
    });
  }

  /** As JSON has it: a key that only was declared is not there. */
  get dataModel(): Json {
    const copy = (v: unknown): unknown => (Array.isArray(v) ? v.map(copy) : isObject(v) && Object.getPrototypeOf(v) === Object.prototype
      ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, copy(x)])) : v);
    return copy(this._current()) as Json;
  }

  /** `dispose` is for good; the element may move in the document without it. */
  dispose(): void {
    this._removed = true;
    const binder = getBinder();
    if (this._box) binder?.release?.(this._box);
    this.element.remove();
  }

  private _current(): Json {
    if (this._bound) this._state!.createState("readonly", (s) => { this._data = s[DATA]; });
    return this._data;
  }

  /** What is read and is not there (yet) is there as `undefined`: the state has no reason to warn of a wrong path. */
  private _declare(data: Json): void {
    for (const path of this._paths) {
      let at: any = data;
      for (const k of path.split(".").slice(1)) {
        if (!isObject(at)) break;
        if (!Object.hasOwn(at, k)) at[k] = undefined;
        at = at[k];
      }
    }
  }

  private _draw(before: Components, changed: ReadonlySet<string>): void {
    const drawing = this._drawing = draw(this._components, {
      catalogId: this._catalogId, lang: this._host.lang,
      act: (action) => this._host.act({ surfaceId: this.id, ...action }),
      report: (error) => this._host.report(this.id, error), reported: this._reported,
    });
    for (const path of drawing.paths) this._paths.add(path);
    Object.defineProperties(this._defs, Object.getOwnPropertyDescriptors(drawing.defs));
    if (this._bound) { this._patch(before, changed); return; }
    if (this._box) { this._late = true; return; }   // (drawn when its state has begun)
    this._box = document.createElement("div");
    this._box.className = "surface";
    this.ready = this._start();
  }

  private _stateObject(): object {
    const data = this._current();
    this._declare(data);
    return Object.defineProperties({ $behavior: { enableMustache: false }, [DATA]: data }, Object.getOwnPropertyDescriptors(this._defs));
  }

  /** The first drawing: once `@wcstack/state` is there. What comes before that is in `_components` and `_data`. */
  private async _start(): Promise<void> {
    await customElements.whenDefined(STATE);
    if (this._removed) return;
    if (!this.element.isConnected) await new Promise<void>((resolve) => { this._connected = resolve; });
    const root = this.element.attachShadow({ mode: "open" }), style = document.createElement("style"), box = this._box!;
    const state = this._state = document.createElement(STATE) as IStateElement;
    style.textContent = STYLE;
    box.innerHTML = this._drawing!.markup("root");
    this._late = false;
    state.setInitialState(this._stateObject());
    root.append(style, state, box);
    await state.connectedCallbackPromise;
    if (this._late) state.setInitialState(this._stateObject());   // (messages that came meanwhile)
    this._bound = true;
    if (this._late) this._patch(new Map(), new Set(["root"]));
  }
  /** Called when the element this surface is in is connected. */
  connected(): void { this._connected?.(); }
  private _connected: (() => void) | undefined;

  /** Redraws what changed, and nothing else: a field being typed in keeps its focus when its neighbour comes. */
  private _patch(before: Components, changed: ReadonlySet<string>): void {
    const now = this._drawing!;
    this._state!.setInitialState(this._stateObject());
    // a component in a list's template is redrawn with the one that holds the list
    const reaches = (id: string): boolean =>
      [...arrange(this._components, this._catalogId, id)].some(([k, repeated]) => changed.has(k) || (repeated !== undefined && reaches(repeated)));
    const make = (id: string): Element => {
      const t = document.createElement("template");
      t.innerHTML = now.markup(id);
      return document.importNode(t.content.firstElementChild!, true);
    };
    const release = (el: Element): void => { getBinder()!.release?.(el); el.remove(); };
    for (const [id, repeated] of now.inPlace) {
      if (!changed.has(id) && !(repeated !== undefined && reaches(repeated))) continue;
      const was = before.get(id), is = this._components.get(id)!;
      const onlyChildren = was !== undefined && Array.isArray(was.children) && Array.isArray(is.children) && JSON.stringify({ ...was, children: 0 }) === JSON.stringify({ ...is, children: 0 });
      // (none: it is new, and is drawn with the one that holds it)
      for (const el of this._box!.querySelectorAll(`[data-id="${CSS.escape(id)}"]`)) {
        if (el.localName !== "i" && onlyChildren) { this._children(el, is.children, make, release); continue; }
        const made = make(id);
        el.before(made);
        release(el);
        bindSubtree(made, { range: true });
      }
    }
  }

  /** Only the list of children changed: the ones that stay are not touched. */
  private _children(el: Element, ids: readonly string[], make: (id: string) => Element, release: (el: Element) => void): void {
    const kept = [...el.children];
    let at = el.firstElementChild;
    for (const id of ids) {
      const i = kept.findIndex((e) => (e as HTMLElement).dataset.id === id);
      const there = i < 0 ? undefined : kept.splice(i, 1)[0];
      if (there && there === at) { at = at.nextElementSibling; continue; }
      if (there) { ((el as { moveBefore?: typeof el.insertBefore }).moveBefore ?? el.insertBefore).call(el, there, at); continue; }
      const made = make(id);
      el.insertBefore(made, at);
      bindSubtree(made, { range: true });
    }
    for (const e of kept) release(e);
  }
}

/** The catalog a surface names is one this page has. */
export function knownCatalog(id: unknown): void {
  if (id !== undefined && !CATALOGS.has(id as string)) throw new A2uiError("CATALOG_NOT_FOUND", "/catalogId", `The catalog "${id}" is not known here.`);
}
