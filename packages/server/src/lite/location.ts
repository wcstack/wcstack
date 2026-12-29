// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/location.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

/** `location` のうち、URL から作れるもの */
const FIELDS = ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'] as const;

/**
 * 状態のモジュールに渡す `location`: `url` から作る。グローバルには置かないので、同時に描くページと混ざらない。
 *
 * 書くと（`location.href = …`・`assign`・`replace`）、`@wcstack/server` と同じく、この描画の URL だけが変わる。
 */
export function locationOf(url: string): object {
  const at = new URL(url);
  const move = (to: unknown): void => { at.href = new URL(String(to), at).href; };
  const location = { assign: move, replace: move, reload() {}, toString: () => at.href, get origin() { return at.origin; } };
  for (const field of FIELDS) {
    Object.defineProperty(location, field, {
      enumerable: true,
      get: () => at[field],
      set: field === 'href' ? move : (value: unknown) => { at[field] = String(value); },
    });
  }
  return location;
}
