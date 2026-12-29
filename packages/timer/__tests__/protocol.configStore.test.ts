// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/config-store.test.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

import { describe, it, expect } from "vitest";
import { deepFreeze, deepClone, createConfigStore } from "../src/protocol/configStore.js";

describe("protocol/config-store", () => {
  it("deepFreeze freezes nested objects and arrays and returns primitives/null as-is", () => {
    expect(deepFreeze(null)).toBeNull();
    expect(deepFreeze(42)).toBe(42);
    const obj = { a: { b: 1 }, list: ["x"] };
    const frozen = deepFreeze(obj);
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.a)).toBe(true);
    expect(Object.isFrozen(frozen.list)).toBe(true);
  });

  it("deepClone clones nested objects/arrays while preserving primitives, null, and functions", () => {
    const fn = () => 1;
    expect(deepClone(null)).toBeNull();
    expect(deepClone(fn)).toBe(fn);
    const src = { a: { b: 1 }, list: ["x", { y: 2 }], fn };
    const cloned = deepClone(src);
    expect(cloned).toEqual(src);
    expect(cloned).not.toBe(src);
    expect(cloned.a).not.toBe(src.a);
    expect(cloned.list).not.toBe(src.list);
    expect(cloned.fn).toBe(fn);
  });

  it("createConfigStore caches frozen snapshots and invalidates on setConfig", () => {
    const store = createConfigStore(
      { enabled: true, items: ["a"], tagNames: { main: "wcs-main" } },
      "[@wcstack/test] bootstrapTest",
    );
    const snap1 = store.getConfig();
    expect(store.getConfig()).toBe(snap1);
    expect(Object.isFrozen(snap1)).toBe(true);
    expect(Object.isFrozen(snap1.items)).toBe(true);

    store.setConfig({ enabled: false, items: ["b"], tagNames: { main: "x-main" } });
    expect(store.config.enabled).toBe(false);
    expect(store.config.items).toEqual(["b"]);
    expect(store.config.tagNames.main).toBe("x-main");

    const snap2 = store.getConfig();
    expect(snap2).not.toBe(snap1);
    expect(snap2.tagNames.main).toBe("x-main");
  });

  it("setConfig ignores undefined entries and throws without mutating on invalid options", () => {
    const store = createConfigStore(
      { enabled: true, items: ["a"], tagNames: { main: "wcs-main" } },
      "[@wcstack/test] bootstrapTest",
    );
    store.setConfig({ enabled: undefined, tagNames: { main: undefined } } as any);
    expect(store.config.enabled).toBe(true);
    expect(store.config.tagNames.main).toBe("wcs-main");

    expect(() => store.setConfig({ unknownKey: 1 } as any)).toThrow('[@wcstack/test] bootstrapTest: "unknownKey"');
    expect(() => store.setConfig({ enabled: null } as any)).toThrow('[@wcstack/test] bootstrapTest: "enabled"');
    expect(() => store.setConfig({ enabled: "yes" } as any)).toThrow('[@wcstack/test] bootstrapTest: "enabled"');
    expect(() => store.setConfig({ items: {} } as any)).toThrow('[@wcstack/test] bootstrapTest: "items"');
    expect(() => store.setConfig({ tagNames: [] } as any)).toThrow('[@wcstack/test] bootstrapTest: "tagNames"');
    expect(() => store.setConfig({ tagNames: { extra: "x-extra" } } as any)).toThrow('[@wcstack/test] bootstrapTest: "tagNames.extra"');
    expect(() => store.setConfig({ tagNames: { main: 123 } } as any)).toThrow('[@wcstack/test] bootstrapTest: "tagNames.main"');
    expect(store.config.tagNames.main).toBe("wcs-main");
  });
});
