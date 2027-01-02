/**
 * State inspection, path validation, and change-diffing helpers for `createPageHost()`.
 */
import { createHash } from "node:crypto";
import type { StateHandle } from "@wcstack/testing";
import { isList, textOf, toJsonable, typeOf } from "./json.js";
import type { Bound } from "./hostSnapshot.js";
import type { RemoteDeclaration, RemotePage } from "./remote.js";
import type { StateChange, StateKey } from "./host.js";

const messageOf = textOf;

/** How long a value `describe()` shows beside its key may be, in characters of JSON. */
export const SHOWN_VALUE_CHARS = 200;

export const HOOK = "__WCSTACK_DEVTOOLS_HOOK__";

export interface StateElement extends HTMLElement {
  createState(mutability: "readonly" | "writable", callback: (state: never) => void): void;
  createStateAsync(mutability: "readonly" | "writable", callback: (state: never) => Promise<void>): Promise<void>;
}

/** An address of the DevTools Hook Protocol: a state path, and the rows of its `*`. */
export interface HookAddress {
  readonly absolutePathInfo?: { readonly pathInfo?: { readonly path?: unknown }; readonly stateElement?: unknown };
  readonly listIndex?: { readonly indexes?: readonly number[] } | null;
}

/** An event of the DevTools Hook Protocol, as far as the host reads one. */
export interface HookEvent {
  readonly type?: string;
  readonly binding?: { readonly node?: Node; readonly propName?: unknown; readonly statePathName?: unknown };
  readonly absoluteAddress?: HookAddress;
  /** `state:update-batch`: the addresses written in the drain. */
  readonly addresses?: Iterable<HookAddress>;
}

/** The `<wcs-state>` of the page itself: not a volume of it, nor a component's. */
export const rootElement = (): StateElement | undefined =>
  [...document.querySelectorAll<StateElement>("wcs-state")].find((el) => !el.hasAttribute("mount") && !el.hasAttribute("bind-component"));

/**
 * The page's root state, read and written as `mount()`'s `state()` does — made here, since a page whose
 * `$connectedCallback` waits for an answer is used before `mount()` hands its own back. `null` without
 * a `<wcs-state>`, or while its state is loading.
 */
export function rootState(): StateHandle | null {
  const element = rootElement();
  if (element === undefined) return null;
  const handle: StateHandle = {
    element,
    read(fn) {
      let out!: ReturnType<typeof fn>;
      element.createState("readonly", (state) => {
        out = fn(state);
      });
      return out;
    },
    async write(fn) {
      await element.createStateAsync("writable", async (state) => {
        await fn(state);
      });
    },
  };
  try {
    handle.read(() => undefined);
  } catch {
    return null;
  }
  return handle;
}

/**
 * The page's state to the server's side of its `$remote`, when that is what a `WebSocket` of the page was opened for;
 * else `null`.
 */
export function remoteOf(address: string): RemotePage | null {
  const handle = rootState();
  // (a read of a `$…` name is the engine's: what the page wrote is in the object under it)
  const ofState = (name: string): unknown => handle?.read((state: object) => Object.getOwnPropertyDescriptor(state, name)?.value as unknown);
  const declaration = ofState("$remote") as RemoteDeclaration | undefined;
  if (handle === null || typeof declaration !== "object" || declaration === null) return null;
  if (new URL(declaration.url ?? "/wcs-state", document.baseURI).pathname !== new URL(address).pathname) return null;
  const keys = Object.entries((ofState("$listKeys") ?? {}) as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return {
    declaration,
    keys: Object.fromEntries(keys),
    read: (path) => readStatePath(handle, path, []),
    definition: () => handle.read((state: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(state)) {
        const descriptor = Object.getOwnPropertyDescriptor(state, key) as PropertyDescriptor;
        if (key !== "$remote") Object.defineProperty(out, key, { ...descriptor, configurable: true });
      }
      return out;
    }),
  };
}

/** `add(name, price)` out of the method's source — up to the parenthesis that closes its parameters. */
function signatureOf(fn: (...args: never[]) => unknown): string | undefined {
  const source = Function.prototype.toString.call(fn);
  if (source.includes("[native code]")) return undefined;
  const open = source.indexOf("(");
  const arrow = source.indexOf("=>");
  if (arrow !== -1 && (open === -1 || arrow < open)) return source.slice(0, arrow).trim();
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(0, i + 1).replace(/\s+/g, " ").slice(0, 120);
  }
  return undefined;
}

/** The value as `describe()` shows it: as JSON when it is short, left out when it is long (or `undefined`). */
function shortValue(value: unknown): { value?: unknown } {
  const json = toJsonable(value);
  return json !== undefined && JSON.stringify(json).length <= SHOWN_VALUE_CHARS ? { value: json } : {};
}

/** The same for `describe()`, which says of a long value whether it is another than before. */
function described(value: unknown): { value?: unknown; digest?: string } {
  const json = toJsonable(value);
  if (json === undefined) return {};
  const text = JSON.stringify(json);
  return text.length <= SHOWN_VALUE_CHARS ? { value: json } : { digest: createHash("sha1").update(text).digest("base64").slice(0, 12) };
}

/** What a method returned, as JSON when it is short, else what it is. */
export function resultOf(value: unknown): { result: unknown } | { type: string } {
  const shown = shortValue(value);
  return "value" in shown ? { result: shown.value } : { type: typeOf(value) };
}

/** A change at a path, with the value there now (`readNow`) as `describe()` shows one. */
export function change(path: string, indexes: readonly number[], readNow: () => unknown): StateChange {
  const at = indexes.length > 0 ? { path, indexes } : { path };
  let value: unknown;
  try {
    value = readNow();
  } catch (error) {
    return { ...at, error: messageOf(error) };
  }
  const shown = shortValue(value);
  return { ...at, ...("value" in shown ? shown : { type: typeOf(value) }) };
}

/** The state's top-level keys; `withValues` adds what each value is now, reading the getters (`describe()`). */
export function keysOf(handle: StateHandle, withValues = false): StateKey[] {
  return handle.read((state: Record<string, unknown>) =>
    Object.keys(state)
      .filter((key) => !key.startsWith("$"))
      .map((key): StateKey => {
        const descriptor = Object.getOwnPropertyDescriptor(state, key);
        if (descriptor === undefined || descriptor.get !== undefined) {
          const getter: StateKey = descriptor?.set !== undefined ? { key, kind: "getter", settable: true } : { key, kind: "getter" };
          if (!withValues || key.includes("*")) return getter;
          try {
            const value = state[key];
            return { ...getter, type: typeOf(value), ...described(value) };
          } catch (error) {
            return { ...getter, error: messageOf(error) };
          }
        }
        const value: unknown = descriptor.value;
        if (typeof value === "function") {
          const signature = signatureOf(value as (...args: never[]) => unknown);
          return signature === undefined ? { key, kind: "method" } : { key, kind: "method", signature };
        }
        return { key, kind: isList(value) ? "list" : "data", type: typeOf(value), ...(withValues ? described(value) : {}) };
      }));
}

/** What the ledger's event says of a binding — `null` for one the host cannot place (no node, or no path). */
export function boundOf(event: HookEvent): Bound | null {
  const { node, propName, statePathName } = event.binding ?? {};
  if (typeof node?.nodeType !== "number" || typeof propName !== "string" || typeof statePathName !== "string") return null;
  return { node, prop: propName, path: statePathName, indexes: event.absoluteAddress?.listIndex?.indexes ?? [] };
}

/** Checks a path before it reaches the state: a key the state lacks would read `undefined`, and a write would make it. */
export function checkPath(handle: StateHandle, path: unknown, indexes: readonly number[], writing: boolean): StateKey[] {
  if (typeof path !== "string" || path === "") throw new Error(`"path" must be a state path — a key, or a dot path under one ("items.*.name").`);
  const keys = keysOf(handle);
  const head = path.split(".")[0];
  const exact = keys.find((k) => k.key === path);
  if (exact === undefined && !keys.some((k) => k.key === head || k.key.startsWith(`${head}.`))) {
    throw new Error(`The state has no "${head}". Its keys: ${keys.map((k) => k.key).join(", ") || "(none)"}.`);
  }
  if (exact?.kind === "method") {
    throw new Error(`"${path}" is a method: call it with state_call { "method": "${path}" }.`);
  }
  if (writing && exact?.kind === "getter" && exact.settable !== true) {
    throw new Error(`"${path}" is a getter without a setter: write what it reads instead.`);
  }
  const stars = path.split(".").filter((segment) => segment === "*").length;
  if (indexes.length !== stars || indexes.some((i) => !Number.isInteger(i) || i < 0)) {
    throw new Error(
      `"${path}" has ${stars} "*", so "indexes" must be ${stars === 0 ? "left out (or empty)" : `${stars} row index(es) — one per "*", from 0`}; got ${JSON.stringify(indexes)}.`,
    );
  }
  return keys;
}

export const readStatePath = (handle: StateHandle, path: string, indexes: readonly number[]): unknown =>
  handle.read((s: { $resolve(path: string, indexes: readonly number[]): unknown }) => s.$resolve(path, indexes));

/** Each top-level data key's and getter's value now, as JSON text — what `takeChanges()` compares. */
export function topValues(handle: StateHandle): Map<string, string> {
  const out = new Map<string, string>();
  for (const { key, kind } of keysOf(handle)) {
    if (kind === "method" || key.includes("*")) continue;
    try {
      out.set(key, JSON.stringify(toJsonable(readStatePath(handle, key, []))) ?? "undefined");
    } catch (error) {
      out.set(key, `[error: ${messageOf(error)}]`);
    }
  }
  return out;
}

/** Diffs recorded writes and top-level baseline snapshots for `takeChanges()`. */
export function computeChanges(
  handle: StateHandle,
  recorded: readonly { readonly path: string; readonly indexes: readonly number[] }[],
  before: Map<string, string> | null,
): { changes: StateChange[]; now: Map<string, string> } {
  const now = topValues(handle);
  if (before === null) return { changes: [], now };
  const changes = recorded.map(({ path, indexes }) => change(path, indexes, () => readStatePath(handle, path, indexes)));
  for (const [key, json] of now) {
    if (before.get(key) === json || changes.some((c) => c.path === key || c.path.startsWith(`${key}.`))) continue;
    changes.push({ ...change(key, [], () => readStatePath(handle, key, [])), written: false });
  }
  return { changes, now };
}
