import type { Engine } from "../engine";
import { M, raise } from "../messages";
import type { Token } from "../token";
import { LINT_HINT } from "./guidance";
import { findDescriptor, warn } from "./shared";

// ---------------------------------------------------------------- commands that reach nothing

/**
 * `this.$command.<name>` of a name `$commandTokens` does not declare: the core hands the script the plain namespace,
 * so the read is `undefined` and the next `.emit()` a TypeError that names nothing (`Cannot read properties of
 * undefined (reading 'emit')` — docs/seam-apps.md, lending-desk). The script's `$command` (the core reads `api` before
 * its own `$command`) is the namespace behind a proxy that raises the binding's error, with the near name. A binding's
 * `$command.<name>` still reads the namespace itself (`commandToken`). (`api` is written as a property: the build
 * shortens it in the core and the add-on alike.)
 */
const scriptCommands = new WeakMap<object, object>();

function strictCommands(engine: Engine): void {
  const api = (engine as unknown as { api: Record<string, unknown> }).api;
  if (Object.hasOwn(api, "$command")) return;
  Object.defineProperty(api, "$command", {
    get: () => {
      const ns = engine.commands;
      let p = scriptCommands.get(ns);
      if (p === undefined) {
        p = new Proxy(ns, {
          get: (t, k) => typeof k !== "string" || k in t || k in Object.prototype || k === "then" || k === "toJSON"
            ? Reflect.get(t, k)
            : raise(M.CommandTokenUndeclared, [k], k, Object.keys(t)),
        });
        scriptCommands.set(ns, p);
      }
      return p;
    },
  });
}

export function watchCommands(engine: Engine): void {
  strictCommands(engine);
  if (Object.getOwnPropertyDescriptor(engine, "commands")?.set !== undefined) return;
  let ns = engine.commands;
  Object.defineProperty(engine, "commands", {
    configurable: true,
    get: () => ns,
    set: (v: Readonly<Record<string, Token>>) => {
      ns = v;
      for (const t of Object.values(v)) loud(t);
    },
  });
}

const wrappedTokens = new WeakSet<Token>();

function loud(t: Token): void {
  if (wrappedTokens.has(t)) return;
  wrappedTokens.add(t);
  const emit = t.emit;
  let said = false;
  (t as any).emit = (...args: unknown[]): unknown[] => {
    if (t.size === 0 && !said) {
      said = true;
      warn(`[wcs/command-token-unbound] "$command.${t.name}" was emitted with no subscriber and is lost: its element is not defined or rendered yet (emit from $renderedCallback), or no command. binding takes it.${LINT_HINT}`);
    }
    return emit.apply(t, args);
  };
}

/** The handlers whose failure was explained, by engine. */
const explained = new WeakMap<Engine, Set<string>>();

/**
 * The handler of a delegated `on<type>#delegate:` threw, and it reads `event.currentTarget`: that is the root there,
 * not the element (`getBoundingClientRect` is not a function, a `.value` is undefined). Said once per handler,
 * after the error (the author's decision, docs/v4-direction-2026-10.md §5.2 — a 7GUIs evaluation). 5.0 delegates
 * only what asks for it (`#delegate`, the delegation add-on); every other handler listens on its element.
 */
export function handlerThrew(engine: Engine, path: string, type: string): void {
  let v: any = engine.target;
  for (const seg of path.split(".")) v = v == null ? undefined : findDescriptor(v, seg)?.value;
  if (typeof v !== "function" || !String(v).includes("currentTarget")) return;
  let said = explained.get(engine);
  if (said === undefined) explained.set(engine, (said = new Set()));
  if (said.has(path)) return;
  said.add(path);
  warn(`[wcs/delegated-current-target] "${path}" reads event.currentTarget, the root for on${type}#delegate:. Take #delegate out — the handler then listens on its element — or use event.target.closest(…).${LINT_HINT}`);
}

// ---------------------------------------------------------------- $on handlers that use this

/** The `$on` handlers already told about: a re-set state does not say it again. */
const toldThis = new WeakSet<(...args: any[]) => unknown>();
/** `this.x`, `this["x"]`, `const state = this` — not the word in a string (`"this is"`). */
const USES_THIS = /\bthis\s*[.[]|=\s*this\b/;

/**
 * A `$on` handler that uses `this`: it is called as `handler(state, event)`, so `this` is undefined and it
 * throws when the event arrives — a TypeError with no code, which never says why (docs/seam-apps.md,
 * family-ledger). Said once per handler when the state is declared, before any event, as lint's
 * `wcs/on-handler-this` says it.
 */
export function onHandlersThis(target: Record<string, any>): void {
  const on = findDescriptor(target, "$on")?.value;
  if (on === null || typeof on !== "object") return;
  for (const name of Object.keys(on)) {
    const fn = on[name];
    if (typeof fn !== "function" || toldThis.has(fn) || !USES_THIS.test(String(fn))) continue;
    toldThis.add(fn);
    warn(`[wcs/on-handler-this] The $on handler "${name}" uses this. A $on handler is called as ${name}(state, event): this is undefined there, so it throws when the event arrives — write ${name}(state, event) { state.x = … }.${LINT_HINT}`);
  }
}
