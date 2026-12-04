/**
 * pinnedRelease.ts — whether a page pins a wcstack package to a major below 5, where a 4.x behavior that 5.0 changed
 * is still what runs: the rules that report a 4.x trap speak there and keep quiet elsewhere (docs/migration-v5.md).
 *
 * A pin is a URL or a specifier with an `@<major>`: `https://esm.run/@wcstack/storage@4.34.0/auto`, `@wcstack/state@4`,
 * `wcstack@4.20/auto`. The `wcstack` bundle has the state (and the router, fetch, storage and autoloader), so pinning it
 * counts for every package. A page that names no version runs the latest release.
 *
 * pure (no DOM, no vscode).
 */

import { blankHtmlComments } from './documentEnvValidator.js';

/** Whether `html` pins one of `packages` (names under `@wcstack/`), or the `wcstack` bundle, to a major below 5. */
export function pinsBelow5(html: string, packages: readonly string[]): boolean {
  const names = packages.map((p) => `@wcstack\\/${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).join('|');
  const pinned = new RegExp(`(?:${names}|(?:^|[/"'\`\\s])wcstack)@(\\d+)`, 'g');
  return [...blankHtmlComments(html).matchAll(pinned)].some((match) => Number(match[1]) < 5);
}
