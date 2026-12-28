// Opt-in development diagnostics (NOT part of the public API; not re-exported from
// exports.ts). Surfaces "silent failure" modes — duplicate/unkeyed list rows,
// un-owned effects that leak, no-op onCleanup, reactive cycles — that production
// otherwise swallows.
//
// DEFAULT OFF. Nothing here runs unless the consumer flips `globalThis.__WCS_DEV__`
// to `true` BEFORE the failing operation. `isDev()` reads the flag at CALL TIME (not
// module-load time), so a page can toggle it on for a debugging session without a
// rebuild. See README "Development mode".
//
// TREE-SHAKING: the package sets `"sideEffects": false`, and every export here is a
// pure function with no module-top-level side effects (the dedupe cache is a lazily-
// populated Set, not eager work). A production bundler that never references warnDev
// can drop this module entirely; a bundler that does keep it still pays nothing at
// runtime because `warnDev` short-circuits on the `isDev()` guard before touching the
// dedupe Set or formatting a message.

/** Stable warning codes, so docs/tests can reference a warning without matching prose. */
export type DevWarningCode =
  | "DUPLICATE_KEY"
  | "NON_PRIMITIVE_KEY"
  | "NULLISH_KEY"
  | "UNOWNED_EFFECT"
  | "UNOWNED_INSERT"
  | "ORPHAN_CLEANUP"
  | "UNTRACKED_COMPUTED"
  | "UNTRACKED_EFFECT";

/**
 * True only when the consumer has opted in via `globalThis.__WCS_DEV__ === true`.
 * Read at call time so the flag can be toggled at runtime. Kept tiny and pure so a
 * production bundle that strips dev branches pays nothing.
 */
export function isDev(): boolean {
  return (globalThis as { __WCS_DEV__?: boolean }).__WCS_DEV__ === true;
}

// Dedupe set: a given (code + dedupe-key) warning is emitted at most once, so a
// per-row or per-flush failure does not flood the console. Lazily populated; empty
// and inert until the first dev warning actually fires.
const emitted = new Set<string>();

/**
 * Emit a development warning ONCE per `(code, dedupeKey)`, only when dev mode is on.
 * In production (`isDev()` false) this is a no-op that returns before any work.
 *
 * @param code      stable warning code (see DevWarningCode)
 * @param dedupeKey extra discriminator folded into the dedupe identity (e.g. the
 *                  duplicate key value). Same code + same dedupeKey warns once.
 * @param message   human-readable explanation; `detail` is appended for context.
 */
export function warnDev(
  code: DevWarningCode,
  dedupeKey: string,
  message: string,
  ...detail: unknown[]
): void {
  if (!isDev()) {
    return;
  }
  const id = code + "\u0000" + dedupeKey;
  if (emitted.has(id)) {
    return;
  }
  emitted.add(id);
  console.warn(`[wcstack/signals][${code}] ${message}`, ...detail);
}

/**
 * Clear the dedupe cache. Test-only seam so each test can re-exercise a warning that
 * is otherwise emitted once per process. Not meant for application use.
 */
export function __resetDevWarnings(): void {
  emitted.clear();
}
