/**
 * The configuration of each render, on a server (@wcstack/server). `config` is one object for the
 * process and every `bootstrapState()` writes it: a render that runs at the same time as another
 * (`renderToString(html, { concurrent: true })`) was drawn with the options of whichever page
 * bootstrapped last — another request's locale — without a word.
 *
 * Its options become accessors that read and write the current document's own values, so nothing
 * that reads `config` changes. The renderer gives each render a document of its own and puts it on
 * `globalThis` for the code of that render; a document starts from the values the process had when
 * the add-on was installed, not from the ones another page passed.
 *
 * Here and not in the core: a page in a browser has one document, and keeps the plain object.
 */
import { config, type Config } from "../config";

const LOADER = Symbol.for("wcstack.ssr.loadState");

const copy = (c: Config): Config => ({ ...c, tagNames: { ...c.tagNames } });

export function configPerDocument(): void {
  // a server: installed during a render (the renderer's loader is there), or where there is no document
  if (typeof document !== "undefined" && (globalThis as any)[LOADER] === undefined) return;
  const base = copy(config);
  const own = new WeakMap<Document, Config>();
  const current = (): any => {
    // outside a render: the process's
    if (typeof document === "undefined") return base;
    let c = own.get(document);
    if (c === undefined) own.set(document, (c = copy(base)));
    return c;
  };
  for (const key of Object.keys(config)) {
    Object.defineProperty(config, key, { enumerable: true, get: () => current()[key], set: (value) => { current()[key] = value; } });
  }
}
