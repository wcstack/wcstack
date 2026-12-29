// What this package knows of @wcstack/state: `<wcs-state>`'s createState() and the attributes a page is
// written with (the binder is a protocol: protocol/binder.ts). It imports nothing of it.
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The page's root state element, bound or not: a volume and a component's are not it. */
export const ROOT = "wcs-state:not([mount]):not([bind-component])";
/** A volume whose data the page carries: from a JSON script (`state=`), or in an attribute (`json=`). */
const VOLUME = "wcs-state[mount][state], wcs-state[mount][json]";

interface IStateElement extends HTMLElement {
  createState(mode: "readonly" | "writable", fn: (state: Record<string, unknown>) => void): void;
}

/** One volume's data as the server wrote it, and how to write another in its place. */
export interface ISeed {
  readonly path: string;
  readonly volume: Element;
  readonly text: string;
  write(text: string): void;
}

/** The volumes of `scope` whose data is in it. */
export function seedsOf(scope: ParentNode): ISeed[] {
  const seeds: ISeed[] = [];
  for (const volume of scope.querySelectorAll(VOLUME)) {
    const path = volume.getAttribute("mount")!;
    const json = volume.getAttribute("json");
    if (json !== null) {
      seeds.push({ path, volume, text: json, write: (text) => volume.setAttribute("json", text) });
      continue;
    }
    // (compared, not selected: an id may need escaping)
    const id = volume.getAttribute("state");
    const script = [...scope.querySelectorAll('script[type="application/json"]')].find((s) => s.id === id);
    if (script) seeds.push({ path, volume, text: script.textContent!, write: (text) => { script.textContent = text; } });
  }
  return seeds;
}

/** JSON for a script block: a `<` in it cannot end the block when the page is serialized. */
export const toText = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

export const parse = (text: string): Json | undefined => {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
};

/** The page's bound state; `undefined` where there is none (yet), or `fn` failed: a path nothing declares throws. */
export function withState<T>(mode: "readonly" | "writable", fn: (state: Record<string, unknown>) => T): T | undefined {
  const root = document.querySelector(ROOT) as IStateElement | null;
  let result: T | undefined;
  try {
    // (not there: no root, or its class is not loaded)
    root?.createState?.(mode, (state) => { result = fn(state); });
  } catch {
    return undefined;
  }
  return result;
}

/** The value at a volume's path now, as JSON (a copy). */
export const current = (path: string): Json | undefined =>
  withState("readonly", (state) => (state[path] === undefined ? undefined : parse(JSON.stringify(state[path]))));

/**
 * Writes the data a fragment brought to the paths the page already has, and takes those volumes out: a path takes
 * one volume for as long as the root lives. A path the page does not have yet is left to its volume.
 */
export function takeSeeds(fragment: ParentNode): void {
  for (const seed of seedsOf(fragment)) {
    const value = parse(seed.text);
    if (value === undefined || current(seed.path) === undefined) continue;
    withState("writable", (state) => { state[seed.path] = value; });
    seed.volume.remove();
  }
}
