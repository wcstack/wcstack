// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/css-states.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

// CSS CustomStateSet (`:state()`) reflection helpers for wcstack I/O node Shells.
//
// Probed once in the constructor with never-throw semantics: `attachInternals`
// is absent in happy-dom / older environments, and pre-125 Chromium rejects
// non-dashed state names from `states.add()`. Either case disables reflection
// silently while keeping the component functional.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/css-states.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/cssStates.ts). Those copies are generated — do not edit them.

/**
 * Attach `ElementInternals` and verify `CustomStateSet` write support.
 * Returns `null` when unavailable or rejected (never throws).
 */
export function attachCssStates(element: HTMLElement): ElementInternals | null {
  try {
    if (typeof element.attachInternals !== "function") return null;
    const internals = element.attachInternals();
    internals.states.add("wcs-probe");
    internals.states.delete("wcs-probe");
    return internals;
  } catch {
    return null;
  }
}

/**
 * Reflect wc-bindable custom events into `ElementInternals.states` (`:state()`)
 * and, when `debug-states` is present, mirror them to `data-wcs-state-*` attributes.
 */
export function wireCssStates(
  element: HTMLElement,
  internals: ElementInternals | null,
  map: Record<string, (detail: any) => Record<string, boolean>>,
): void {
  if (internals === null) return;
  const states = internals.states;
  for (const [event, toStates] of Object.entries(map)) {
    element.addEventListener(event, (e) => {
      const debug = element.hasAttribute("debug-states");
      for (const [name, on] of Object.entries(toStates((e as CustomEvent).detail))) {
        try {
          if (on) { states.add(name); } else { states.delete(name); }
        } catch { /* never-throw */ }
        if (debug) element.toggleAttribute(`data-wcs-state-${name}`, on);
      }
    });
  }
}

/**
 * Return a snapshot array of active CSS custom states (debug-only; never exposes
 * the live `CustomStateSet`).
 */
export function readDebugStates(internals: ElementInternals | null): string[] {
  return internals ? [...internals.states] : [];
}
