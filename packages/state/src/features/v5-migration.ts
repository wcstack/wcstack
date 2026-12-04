/**
 * The v5-migration add-on (@wcstack/state/features/v5-migration): what 5.0 changes for this page.
 *
 * 4.34 told a page that did something 5.0 changes, once per kind and subject, as `[wcs/v5-migration]` (docs/migration-v5.md).
 * 5.0 has made every one of those changes its default, so the add-on has nothing left to say and installs nothing. The
 * first sync was the last: a two-way member whose input declares `initial: "target"` is held by the element (dom/wc.ts),
 * so a stored value is not written over, a key that is not stored leaves the seed, and a `trigger:` that starts true
 * does not run — the notices "storage-first-sync", "storage-missing-key" and "trigger-first-sync" are gone with it.
 * 5.0 removes the add-on itself (docs/v5-direction-2026-11.md §8 の 16).
 */
import { hooks, type Feature } from "../hooks";
// (nothing of it is used: see forms.ts — it keeps hooks.ts and this module in one chunk of the split build; without it the
// core of the split build is cut into one more chunk, and three of the add-ons' sizes go over their baselines)
import "../parser/raiseError";

export const v5Migration: Feature = {
  name: "v5-migration",
  hooks,
  install(): void {
    // (nothing to hear: see above)
  },
};
export default v5Migration;
