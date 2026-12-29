/**
 * `@wcstack/state/string` — draws a page's HTML without a DOM, for @wcstack/server-lite (docs/server-lite-design.md):
 *
 *   const page = compilePage(parseFragment(html, { sourceCodeLocationInfo: true }), parseContent);
 *   // (the third argument: the packages whose elements are drawn too — protocol/string-elements.ts)
 *   if (page.reasons.length === 0) html = await drawPage(page, state);
 *
 * Not a public API: @wcstack/server-lite reads the HTML, loads the state and calls this, and what is here follows
 * the engine's internals. The caller parses, with parse5, so that this package depends on no parser. A bundle of its
 * own (dist/string.js), as dist/headless.js: in the split build it would cut the core's chunks differently.
 */
import { first, handled, hooks, installFeatures, known, type Feature, type Hooks } from "./hooks";
import { explain, render } from "./diagnostics/explain";
import { formats } from "./features/formats";
import { listKeys } from "./features/list-keys";
import { recursion } from "./features/recursion";
import { scriptGuard } from "./features/script-guard";
import { temporal } from "./features/temporal";
import { guardAncestorWrite } from "./scopes/volume";
import { compilePage as compile, type CompiledPage, type PageElements, type ParseContent } from "./string/page";
import type { ParsedNode } from "./string/markup";

export { copyState } from "./copy";
export { drawPage, UnsupportedPageError } from "./string/page";
export type { CompiledPage, DrawOptions, PageElements, ParseContent, Reason, StateSource, VolumeState } from "./string/page";
export type { ParsedNode } from "./string/markup";
export type { StringElements } from "./protocol/stringElements";

/** `on*#delegate:` is accepted, and listens to nothing. */
const delegation: Feature = {
  name: "delegation",
  hooks,
  install(): void {
    hooks.delegates = () => false;
  },
};
/** `this.$afterRender(fn)`: taken and never run, as in a server's render. */
const afterRender: NonNullable<Hooks["dollar"]> = (_engine, key) => (key === "$afterRender" ? () => {} : undefined);
let installed = false;

/** Reads a parsed page once (`parse` null: there is no parser, and an `html:` binding is refused): what stands in the way of drawing it (`reasons`), where its state is, and how to draw it. `mustache`: the state's `$behavior.enableMustache`. */
export function compilePage(root: ParsedNode, parse: ParseContent | null, elements: readonly PageElements[] = [], mustache = true): CompiledPage {
  // (here, not when the module is evaluated)
  if (!installed) {
    installed = true;
    installFeatures([temporal, listKeys, recursion, formats, scriptGuard, delegation]);
    hooks.dollar = first(known, hooks.dollar, afterRender);
    hooks.beforeWrite = first(handled, hooks.beforeWrite, (engine, p) => {
      guardAncestorWrite(engine, p);
      return false;
    });
    hooks.explain = explain;
    hooks.render = render;
  }
  return compile(root, parse, elements, mustache);
}
