import { A2uiError, invalid } from "../errors.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { DirectJsonStream, type IAnswerStream } from "../reader.js";
import { isObject, type Json } from "../specs.js";
import { knownCatalog, Surface, type ISurfaceHost } from "../surface.js";
import type { IWcBindable } from "../types.js";

/** A message for the agent: what the user did. */
export interface IA2uiActionMessage {
  readonly version: "1.0";
  readonly action: {
    readonly surfaceId: string; readonly name: string; readonly sourceComponentId: string; readonly timestamp: string;
    readonly context: Record<string, unknown>; readonly userMessage?: string; readonly catalogId?: string; readonly metadata?: unknown;
  };
}
/** A message for the agent: what was wrong with what it wrote. */
export interface IA2uiErrorMessage {
  readonly version: "1.0";
  readonly error: { readonly code: string; readonly message: string; readonly surfaceId?: string; readonly path?: string };
}

const KEYS = ["createSurface", "updateComponents", "updateDataModel", "deleteSurface"] as const;

/**
 * `<wcs-a2ui>`: draws the screens an agent describes in A2UI 1.0. `source` is a model's answer as it grows, `apply()`
 * takes messages that come another way. It calls no model: `text`, `action` and `error` are for the one who does.
 */
export class WcsA2ui extends HTMLElement {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "text", event: "wcs-a2ui:text-changed" },
      { name: "error", event: "wcs-a2ui:error" },
      { name: "action", event: "wcs-a2ui:action", semantics: "event" },
    ],
    inputs: [{ name: "source" }],
    commands: [{ name: "apply" }, { name: "clear" }],
  };

  /** Makes the reader of one answer. Set it for another format than `<a2ui-json>` blocks, before `source`. */
  openStream: () => IAnswerStream = () => new DirectJsonStream();

  private readonly _surfaces = new Map<string, { surface: Surface; answer: number }>();
  private _source = "";
  private _text = "";
  private _error: IA2uiErrorMessage | null = null;
  private _stream: IAnswerStream | null = null;
  /** Counts the answers. What `apply()` is given belongs to none: 0. */
  private _answer = 0;
  private _stopped = false;
  private readonly _host: ISurfaceHost;

  constructor() {
    super();
    const lang = (): string => this.closest("[lang]")?.getAttribute("lang") || navigator.language;
    this._host = {
      get lang() { return lang(); },
      act: (action) => { this._tell("wcs-a2ui:action", { version: "1.0", action }); },
      report: (surfaceId, error) => this._report(error, surfaceId),
    };
  }

  connectedCallback(): void {
    upgradeProperties(this);
    for (const { surface } of this._surfaces.values()) surface.connected();
  }

  /** The answer's text, without the blocks that became surfaces. */
  get text(): string { return this._text; }
  /** The last thing wrong, as the message A2UI sends an agent; `null` from the start of the next answer on. */
  get error(): IA2uiErrorMessage | null { return this._error; }

  get source(): string { return this._source; }
  set source(value: string | null | undefined) {
    const now = value == null ? "" : String(value);
    if (now === this._source) return;
    if (!now.startsWith(this._source)) { this._stream = null; this._source = ""; }   // another answer began: the surfaces stay
    const more = now.slice(this._source.length);
    this._source = now;
    if (!more) return;
    if (!this._stream) {
      this._stream = this.openStream();
      this._answer++;
      this._stopped = false;
      this._setText("");
      this._setError(null);
    }
    if (this._stopped) return;
    try {
      for (const part of this._stream.feed(more)) {
        if (part.type === "text") this._setText(this._text + part.text);
        else if (part.type === "a2ui") for (const m of part.a2ui) this._apply(m, this._answer);
        else this._report(part.error);   // (a reader that goes on after a block it could not read)
      }
    } catch (e) {
      this._stopped = true;   // the rest of this answer is not read: what follows a block that failed means nothing
      this._report(e);
    }
  }

  /** Applies A2UI messages, one or a list. Answers whether all were; what is wrong with one is told by `error`. */
  apply(messages: unknown): boolean {
    let ok = true;
    for (const m of Array.isArray(messages) ? messages : [messages]) {
      try { this._apply(m, 0); } catch (e) { ok = false; this._report(e, surfaceIdOf(m)); }
    }
    return ok;
  }

  /** Takes every surface away, and reads no more of the answer that is coming. */
  clear(): void {
    for (const { surface } of this._surfaces.values()) surface.dispose();
    this._surfaces.clear();
    this._stopped = true;
    this._setText("");
    this._setError(null);
  }

  /** The data of the surfaces created with `sendDataModel`, as A2UI sends it with a message; `null` with none. */
  get dataModel(): { version: "1.0"; surfaces: Record<string, unknown> } | null {
    const sent = [...this._surfaces].filter(([, { surface }]) => surface.sendDataModel);
    return sent.length ? { version: "1.0", surfaces: Object.fromEntries(sent.map(([id, { surface }]) => [id, surface.dataModel])) } : null;
  }

  /** Settled when what was given so far is drawn. */
  get drawn(): Promise<void> { return Promise.all([...this._surfaces.values()].map(({ surface }) => surface.ready)).then(() => {}); }

  private _apply(m: unknown, answer: number): void {
    if (!isObject(m)) return invalid("", "Expected an A2UI message.");
    if (m.version !== "1.0") invalid("/version", `Expected version "1.0", got ${JSON.stringify(m.version)}.`);
    const keys = Object.keys(m).filter((k) => k !== "version"), key = keys[0] as typeof KEYS[number];
    if (keys.length !== 1 || !KEYS.includes(key)) invalid("", `Expected one of ${KEYS.join(", ")}, got ${keys.join(", ") || "none"}.`);
    const body: Json = isObject(m[key]) ? m[key] : invalid("", "Expected an object.");
    const id = typeof body.surfaceId === "string" && body.surfaceId ? body.surfaceId : invalid("/surfaceId", "Expected the surface's id.");
    const there = this._surfaces.get(id);
    try {
      if (key === "createSurface") {
        // a model that answers again begins again, often with the same id: its new surface takes the old one's place
        if (there && there.answer === answer) throw new A2uiError("INTEGRITY_ERROR", "/surfaceId", `The surface "${id}" is there already.`);
        knownCatalog(body.catalogId);
        if (body.dataModel !== undefined && !isObject(body.dataModel)) invalid("/dataModel", "Expected an object.");
        const surface = new Surface(id, body.catalogId, body, this._host);
        if (there) { there.surface.element.before(surface.element); there.surface.dispose(); } else this.append(surface.element);
        this._surfaces.set(id, { surface, answer });
        return;
      }
      if (key === "deleteSurface") { there?.surface.dispose(); this._surfaces.delete(id); return; }
      if (!there) throw new A2uiError("INTEGRITY_ERROR", "/surfaceId", `There is no surface "${id}".`);
      if (key === "updateComponents") there.surface.update(body.components);
      else there.surface.write(body.path ?? "/", body.value);
    } catch (e) {
      throw Object.assign(e as Error, { surfaceId: id });
    }
  }

  private _report(e: unknown, surfaceId?: string): void {
    const { code = "VALIDATION_FAILED", message, path, surfaceId: of = surfaceId } = e as { code?: string; message: string; path?: string; surfaceId?: string };
    this._setError({ version: "1.0", error: { code, message, ...(of !== undefined && { surfaceId: of }), ...(path && { path }) } });
  }
  private _setText(text: string): void {
    if (text === this._text) return;
    this._text = text;
    this._tell("wcs-a2ui:text-changed", text);
  }
  private _setError(error: IA2uiErrorMessage | null): void {
    if (error === this._error) return;
    this._error = error;
    this._tell("wcs-a2ui:error", error);
  }
  private _tell(type: string, detail: unknown): void { this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true })); }
}

const surfaceIdOf = (m: unknown): string | undefined => {
  for (const k of KEYS) { const id = (m as Json | null)?.[k]?.surfaceId; if (typeof id === "string") return id; }
  return undefined;
};
