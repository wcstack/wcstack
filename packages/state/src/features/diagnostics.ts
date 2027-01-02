/**
 * The diagnostics add-on (@wcstack/state/features/diagnostics): the sentences and the self-fix
 * guidance of error messages. The core states the message number and the values
 * (`#901 "$resolve" "m.*.*" 2 1`); with this installed, the message is the code shared with lint
 * and the sentence (`[wcs/index-arity] $resolve("m.*.*") takes 2 index(es), got 1.`), followed by the
 * nearest name (did-you-mean, the same rule as lint), how to fix it, and a pointer to lint where
 * lint really detects the case. The full `auto` bundle installs it.
 */
import { chain, first, handled, hooks, known, requireFeature, type Feature } from "../hooks";
import type { Engine } from "../engine";
import { M, raise } from "../messages";
import { explain, render } from "../diagnostics/explain";
import { containerOf, keysOf } from "../diagnostics/shared";
import { declared, declaredKeys, drained, elementWrote, recheck, rowsArrived, watchPostUpdate, written } from "../diagnostics/paths";
import { beforeSetter, setterDrained, setterWrote } from "../diagnostics/setters";
import { handlerThrew, onHandlersThis, watchCommands } from "../diagnostics/commands";
import { bodyBinding, eventBeforeBinding, lookLater, renderedCopy, secondRoot, streamed, templateChildren, watchMorph, watchPageHide, watchUnbound } from "../diagnostics/domChecks";
import { duplicateIds, fileRows, listValue, outputWritten, sharedWrite } from "../diagnostics/lists";
import { accessorLists, checkRecursion, detail, failed, REMOVED_APIS, removedDeclarations, rowProperties, sources, volumeClaimed, watchApply } from "../diagnostics/wiring";

/** A root is about to be bound: what its page holds that will not work, told in this order. */
function mounting(engine: Engine, phase: string): void {
  const el = engine.element as Element | null;
  if (phase !== "mounting" || !el) return;
  const root = el.getRootNode() as Document;
  secondRoot(el, root);
  bodyBinding(root);
  renderedCopy(el, root, containerOf(root), (engine as any).served);
  eventBeforeBinding(root);
}

/** (A page drawn on a server is not kept equal there; the core has no byte for this name, so that `/core` alone says nothing.) */
function remoteInstalled(state: Record<string, any>): void {
  if (state.$remote !== undefined && !document.documentElement.hasAttribute("data-wcs-server")) requireFeature("remote", "$remote");
}

export const diagnostics: Feature = {
  name: "diagnostics",
  hooks,
  install(): void {
    hooks.explain = explain;
    hooks.render = render;
    hooks.declared = declared;
    hooks.detail = detail;
    hooks.failed = chain(hooks.failed, failed);
    // the removed names first, before what is installed (the core checked them before it took the
    // state in): a refused state never reaches the other add-ons' runtimes
    const prev = hooks.declare;
    hooks.declare = (engine, target) => {
      removedDeclarations(target);
      prev?.(engine, target);
      checkRecursion(target);
      accessorLists(target);
      remoteInstalled(target);
      onHandlersThis(target);
      recheck(engine);
      watchPostUpdate(engine);
      watchCommands(engine);
      declaredKeys.set(engine, new Set(keysOf(target)));
    };
    hooks.volume = chain(hooks.volume, (_engine, v, phase) => {
      if (phase === "grafted") remoteInstalled(v.state!);
    });
    hooks.handlerThrew = handlerThrew;
    // asked before what claims it, whichever add-on was installed first
    const claim = hooks.claim;
    hooks.claim = (el, root) => {
      sources(el);
      if (el.hasAttribute("mount")) volumeClaimed(el, root);
      return claim ? claim(el, root) : null;
    };
    hooks.element = chain(chain(chain(chain(hooks.element, mounting), lookLater), watchUnbound), watchMorph);
    hooks.ssrMark = chain(hooks.ssrMark, templateChildren);
    hooks.streamed = streamed;
    hooks.written = chain(chain(chain(chain(chain(hooks.written, written), elementWrote), setterWrote), sharedWrite), outputWritten);
    hooks.drained = chain(chain(hooks.drained, drained), setterDrained);
    hooks.beforeWrite = first(handled, hooks.beforeWrite, beforeSetter);
    hooks.listSynced = chain(chain(chain(chain(chain(hooks.listSynced, listValue), rowsArrived), fileRows), duplicateIds), rowProperties);
    hooks.dollar = first(known, hooks.dollar, (_engine, key) => (Object.hasOwn(REMOVED_APIS, key) ? raise(M.ApiRemoved, [key, REMOVED_APIS[key]]) : undefined));
    watchApply();
    watchPageHide();
  },
};
export default diagnostics;
