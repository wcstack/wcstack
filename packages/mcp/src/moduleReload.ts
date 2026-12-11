/**
 * Lets an edit to a module the state file imports reach a page opened again.
 *
 * Node keeps a module per URL for the life of the process. `mount()` (`@wcstack/testing`) puts the
 * mount's number in the query of a `<wcs-state src>` module (`state.js?wcs-mount=3`), so each mount
 * reads the state file anew — but what that file imports (`./lib.js`) has the same URL every time and
 * stays the first copy: the agent edits `lib.js`, opens the page again, and sees the old behaviour.
 *
 * A resolve hook passes the mark on: a file a marked module imports gets the same mark, so the whole
 * local graph under the state file is read again at every open. Packages (`node_modules`) keep their
 * one copy. The old copies stay in memory until the process ends — a page opened a thousand times in
 * one session keeps a thousand copies of its modules.
 *
 * Needs `module.registerHooks()` (Node 22.15 / 23.5). On an older Node nothing is registered and
 * the limitation stands: restart the server after editing a module the state file imports.
 */
import * as nodeModule from "node:module";

const MARK = "wcs-mount";

interface ResolveResult {
  url: string;
  [key: string]: unknown;
}

type RegisterHooks = (hooks: {
  resolve(specifier: string, context: { parentURL?: string }, nextResolve: (specifier: string, context: object) => ResolveResult): ResolveResult;
}) => { deregister(): void };

const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;

/** Whether this Node can pass the mark on (`module.registerHooks()` is there). */
export const canFollowModuleEdits = typeof registerHooks === "function";

/** The URL a marked parent's import resolves to: marked too, when it is a file of the page's own. */
export function markedLike(parentURL: string | undefined, url: string): string {
  if (parentURL === undefined || !url.startsWith("file:") || url.includes("/node_modules/")) return url;
  const mark = new URL(parentURL).searchParams.get(MARK);
  if (mark === null) return url;
  const marked = new URL(url);
  marked.searchParams.set(MARK, mark);
  return marked.href;
}

/** Registers the hook; returns the function that takes it out. Does nothing where Node has no `registerHooks`. */
export function followModuleEdits(): () => void {
  if (registerHooks === undefined) return () => undefined;
  const handle = registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      const url = markedLike(context.parentURL, result.url);
      return url === result.url ? result : { ...result, url };
    },
  });
  return () => {
    handle.deregister();
  };
}
