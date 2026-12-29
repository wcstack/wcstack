// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/recent.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

/** 覚えるものの数の上限。HTML も inline の本文も、リクエストごとに違うことがある（テンプレートが値を埋める） */
const KEPT = 200;

export type Recent<T> = (key: string, make: () => T) => T;

/** 作ったものを、使われた順に {@link KEPT} 個まで覚える */
export function recent<T>(): Recent<T> {
  const kept = new Map<string, T>();
  return (key, make) => {
    let value = kept.get(key);
    if (value === undefined) value = make();
    else kept.delete(key);
    kept.set(key, value);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    return value;
  };
}
