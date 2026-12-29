/**
 * The script-guard add-on (@wcstack/state/features/script-guard): 5.0 refuses what a binding would have the browser
 * run as script (docs/migration-v5.md#javascript-url and #attr-on; docs/v5-direction-2026-11.md §3.4 C).
 *
 * - `attr.on*:` writes a handler as a string, which the browser runs as code: refused as the binding is planned (the
 *   page is bound, a `for:` / `if:` template is compiled), as a binding of a form the engine does not take — it fails
 *   the page's initialization, or the content handed over (`[wcs/template-syntax]`, which the lint reports too).
 * - A `javascript:` URL bound to `href` or `src` — as a property, through `attr.`, or as a custom element's input of
 *   that name — is not written, and is reported once per binding as written (`[wcs/javascript-url]`, through
 *   `reportError()`). The value is taken as `undefined`: a native element's property keeps what it has, an input a custom
 *   element declares goes back to what the element started with (undefined after a value), `attr.` removes the
 *   attribute. The check runs last, after the binding's own filters.
 *
 * Up to 4.x both were written as they were: script injection, where a user can reach the value, unless a CSP stops it
 * (the mistake catalogue's `url-or-handler-injection`; 4.0 chose not to refuse them in the core, 2026-10-02).
 *
 * The full entries (`@wcstack/state`, `/auto`, the `wcstack/auto` bundle) install it, as they do native-commands; a
 * `/core` page installs it itself, and without it writes both as 4.x did. It imports hooks.ts and parser/raiseError.ts
 * only (see forms.ts: another core module would cut the split build's core into one more chunk).
 *
 * Not covered: a member a spread (`...:`) writes, a URL the page writes itself (a handler, a component's own code),
 * and the other attributes that take a URL (`action`, `formaction`, an `<object>`'s `data`).
 */
import { chain, hooks, type Feature } from "../hooks";
import { raiseError, report } from "../parser/raiseError";
import type { Spec } from "../dom/view";

// (dom/view.ts's kinds, repeated — importing that module would cut the split build's core into one more chunk: see forms.ts)
const K_PROP = 1;
const K_ATTR = 3;

/** An attribute the browser runs as a handler (`onclick`, `onload`, …: letters after `on`, as the lint reads them). */
const HANDLER = /^on[a-z]+$/i;
/** The members a URL that runs as script goes to (an attribute's name in any case: HTML lowercases it). */
const URL_MEMBER = /^(?:href|src)$/i;
const SCRIPT_URL = /^javascript:/i;
/** What the URL parser drops before it reads the scheme: leading C0 controls and spaces, and every tab and newline. */
const DROPPED = /^[\0- ]+|[\t\n\r]/g;

/** Whether `v`, written to a URL member, is a URL the browser runs as script (a URL object too: written as its text). */
function isScriptUrl(v: unknown): boolean {
  return v != null && typeof v !== "symbol" && SCRIPT_URL.test(String(v).replace(DROPPED, ""));
}

const show = (v: unknown): string => {
  const text = JSON.stringify(String(v));
  return text.length > 60 ? `${text.slice(0, 56)}..."` : text;
};

/** `hooks.planned`: refuses `attr.on*:`, and puts the URL check last in an `href` / `src` binding's filters. */
function planned(s: Spec): void {
  const attr = s.kind === K_ATTR;
  if (attr && HANDLER.test(s.name)) {
    raiseError(`[wcs/template-syntax] "attr.${s.name}: ${s.pattern!.path}" writes a handler as a string, which the browser runs as code: refused (5.0). Bind the event instead — ${s.name.toLowerCase()}: with a method of the state.`);
  }
  if (!(attr || s.kind === K_PROP) || !URL_MEMBER.test(s.name)) return;
  const as = `${attr ? "attr." : ""}${s.name}: ${s.pattern!.path}`;
  let told = false;
  (s.filters ??= []).push((v) => {
    if (!isScriptUrl(v)) return v;
    if (!told) {
      told = true;
      report(new Error(`[@wcstack/state] [wcs/javascript-url] "${as}" was given a javascript: URL (${show(v)}), which the browser runs as script: not written (5.0). Bind the event (onclick:) with a method of the state, or give a URL that is not javascript:.`));
    }
    return undefined;
  });
}

export const scriptGuard: Feature = {
  name: "script-guard",
  hooks,
  install(): void {
    hooks.planned = chain(hooks.planned, planned);
  },
};
export default scriptGuard;
