/**
 * public-surface.test.ts — 公開面が @wcstack/state 3.x（3.3 でそろえ、3.5.4 で凍結）と同じであること。
 * 3.x 側は 3.5.4 の配布物の写し（__tests__/fixtures/state-3.5.4 — .d.ts・wcs-manifest.json・parser.esm.js と
 * package.json の exports。4.0 の差し替えで packages/state/dist が 4.0 になったので、その前に写して凍結した）、
 * 4.0 側は各入口のソースを読む。意図した差は下の表に理由付きで書く。
 */
import { describe, it, expect } from "vitest";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(__dirname, "..");
/** the 3.x side: the 3.5.4 dist files this test reads, frozen at the 4.0 swap (packages/state/dist is 4.0 since) */
const V3 = resolve(__dirname, "fixtures/state-3.5.4");

/** An entry's exports, name → "value" | "type", by the TypeScript checker. */
function exportsOf(file: string): Map<string, "value" | "type"> {
  const program = ts.createProgram([file], {
    noEmit: true, skipLibCheck: true, strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    resolveJsonModule: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file)!;
  const out = new Map<string, "value" | "type">();
  for (const e of checker.getExportsOfModule(checker.getSymbolAtLocation(source)!)) {
    const s = e.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(e) : e;
    out.set(e.name, s.flags & ts.SymbolFlags.Value ? "value" : "type");
  }
  return out;
}

/** A TypeScript program per entry is slow (the more so under coverage). */
const TS_TIMEOUT = 60_000;

const FEATURES_V3 = ["temporal", "scopes", "recursion", "ssr", "devtools", "formats", "diagnostics"];

/** [entry, 3.x .d.ts (in V3), 4.0 source] */
const ENTRIES: [string, string, string][] = [
  [".", "index.d.ts", "src/exports.ts"],
  ["./core", "split/core.d.ts", "src/core.ts"],
  ...FEATURES_V3.map((f): [string, string, string] => [`./features/${f}`, `split/features/${f}.d.ts`, `src/features/${f}.ts`]),
  ["./define", "define.d.ts", "src/public/defineState.ts"],
  ["./manifest", "manifest.d.ts", "src/public/manifest.ts"],
  ["./parser", "parser.d.ts", "src/public/parser.ts"],
];

/** Names 4.0 adds, by entry (each with its reason). */
const ADDED: Record<string, Record<string, string>> = {
  ".": { IStateElement: "README の IStateElement の表を型にした（3.3 は State クラスを型の補強にだけ使っていた）" },
};

describe("入口ごとの export が 3.3 と同じ", () => {
  for (const [entry, v3File, v4File] of ENTRIES) {
    it(entry, () => {
      const v3 = exportsOf(join(V3, v3File));
      const v4 = exportsOf(join(ROOT, v4File));
      const added = ADDED[entry] ?? {};
      const missing = [...v3.keys()].filter((n) => !v4.has(n));
      const extra = [...v4.keys()].filter((n) => !v3.has(n) && !(n in added));
      const kind = [...v3].filter(([n, k]) => v4.has(n) && v4.get(n) !== k).map(([n, k]) => `${n}: ${k} → ${v4.get(n)}`);
      expect({ missing, extra, kind }).toEqual({ missing: [], extra: [], kind: [] });
    }, TS_TIMEOUT);
  }

  it("4.0 は後付けの入口 features/list-keys を足す（3.3 は $listKeys を core に持っていた）", () => {
    const v4 = exportsOf(join(ROOT, "src/features/list-keys.ts"));
    expect([...v4.keys()].sort()).toEqual(["default", "listKeys"]);
  }, TS_TIMEOUT);

  it("4.0 は後付けの入口 features/native-commands を足す（3.x はネイティブ要素の command. を拒否した）", () => {
    const v4 = exportsOf(join(ROOT, "src/features/native-commands.ts"));
    expect([...v4.keys()].sort()).toEqual(["default", "nativeCommands"]);
  }, TS_TIMEOUT);

  it("5.1 は入口 headless を足す（DOM なしで state を動かす）", () => {
    const v4 = exportsOf(join(ROOT, "src/headless.ts"));
    expect([...v4].sort()).toEqual([["HeadlessState", "type"], ["createHeadlessState", "value"]]);
  }, TS_TIMEOUT);

  // 5.4: `copyState`, for server-lite's `compile` (docs/server-lite-page-design.md §3)
  it("5.2 は入口 string を足す（DOM なしでページの HTML を書く。@wcstack/server-lite のもの）", () => {
    const v4 = exportsOf(join(ROOT, "src/string.ts"));
    expect([...v4].sort()).toEqual([
      ["CompiledPage", "type"], ["DrawOptions", "type"], ["PageElements", "type"], ["ParseContent", "type"], ["ParsedNode", "type"],
      ["Reason", "type"], ["StateSource", "type"], ["StringElements", "type"],
      ["UnsupportedPageError", "value"], ["VolumeState", "type"], ["compilePage", "value"], ["copyState", "value"], ["drawPage", "value"],
    ]);
  }, TS_TIMEOUT);

  it("5.5 は入口 hub と、後付け features/remote を足す（ページの state の一部をサーバーと共有する）", () => {
    const hub = exportsOf(join(ROOT, "src/hub.ts")), remote = exportsOf(join(ROOT, "src/features/remote.ts"));
    // 5.7: `Joint`, what saves the tables of one database together (docs/remote-state-design.md §5)
    expect([...hub.keys()].sort()).toEqual(["Access", "Asked", "Command", "Data", "How", "HubOptions", "Joint", "NotSaved", "Query", "Refusal", "RowChanges", "Rule", "Shape", "StateHub", "StateSession", "createStateHub", "receiver"]);
    expect([...remote].filter(([, kind]) => kind === "value").map(([n]) => n).sort()).toEqual(["DECLARATION", "default", "installRemote", "remote"]);
  }, TS_TIMEOUT);

  it("package.json の exports の入口と、指す先のファイルの配置が 3.3 と同じ", () => {
    const v3 = JSON.parse(readFileSync(join(V3, "package.exports.json"), "utf8"));
    const v4 = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    // 4.6: `./auto` has a type (`export {};`), so `import("@wcstack/state/auto")` type-checks
    // (docs/seam-apps.md, fw-inventory); the file it points to is the same
    // 5.1: `./headless` is added (docs/headless-state-design.md)
    // 5.2: `./string` is added (docs/server-lite-design.md)
    // 5.5: `./hub` is added (docs/remote-state-design.md)
    expect(v4.exports).toEqual({
      ...v3.exports, "./auto": { types: "./dist/auto.d.ts", import: v3.exports["./auto"] },
      "./headless": { types: "./dist/headless.d.ts", import: "./dist/headless.js" },
      "./string": { types: "./dist/string.d.ts", import: "./dist/string.js" },
      "./hub": { types: "./dist/hub.d.ts", import: "./dist/hub.js" },
    });
    expect({ main: v4.main, module: v4.module, types: v4.types }).toEqual({ main: v3.main, module: v3.module, types: v3.types });
  });
});

describe("manifest が 3.3 と同じ（4.0 の意図した差を除く）", () => {
  it("構文・フィルタ・メタデータ・予約名", async () => {
    const v3 = JSON.parse(readFileSync(join(V3, "wcs-manifest.json"), "utf8"));
    const { getWcsManifest } = await import("../src/public/manifest");
    const v4 = JSON.parse(JSON.stringify(getWcsManifest()));
    expect(v4.version).toBe(v3.version);
    // 4.0: `#direct` is added (an `on*:` listener on the element itself, not delegated); 5.0: `#delegate` (the
    // delegation add-on — every other handler listens on its element), and `#sync=` is removed (an element is
    // connected when its bindings are made)
    expect(v4.syntax).toEqual({ ...v3.syntax, modifiers: {
      ...v3.syntax.modifiers, flags: [...v3.syntax.modifiers.flags, "direct", "delegate"],
      keyValue: v3.syntax.modifiers.keyValue.filter((k: string) => k !== "sync"),
    } });
    expect(v4.syntax.modifiers.keyValue).toEqual(["init"]);
    // 4.0: substr is folded into slice (slice(start, start + length)). 4.2: currency is added, and the
    // date filters take a style second (docs/seam-apps.md, router-admin — decision 2026-10-14). 4.10: and a time
    // zone third (city-library — decision 2026-10-29)
    expect([...v4.filters].sort()).toEqual([...v3.filters.filter((n: string) => n !== "substr"), "currency"].sort());
    const { substr: _substr, ...v3Meta } = v3.filterMeta;
    const { currency, date, time, datetime, lt, le, gt, ge, ...v4Same } = v4.filterMeta;
    const { date: date3, time: time3, datetime: datetime3, lt: lt3, le: le3, gt: gt3, ge: ge3, ...v3Same } = v3Meta;
    expect(v4Same).toEqual(v3Same);
    for (const [v4m, v3m] of [[date, date3], [time, time3], [datetime, datetime3]]) {
      expect({ ...v4m, description: undefined }).toEqual({ ...v3m, description: undefined, maxArgs: 3, argTypes: ["string", "string", "string"] });
    }
    // 4.3: the comparisons accept numbers only, as their runtime always did (3.x's meta said strings too —
    // docs/mistake-catalogue.md, "Found while cataloguing")
    for (const [v4m, v3m] of [[lt, lt3], [le, le3], [gt, gt3], [ge, ge3]]) {
      expect(v4m).toEqual({ ...v3m, acceptTypes: ["number"] });
    }
    expect(currency).toMatchObject({ minArgs: 1, maxArgs: 2, acceptTypes: ["number"], resultType: "string" });
    expect(v4.reservedLifecycle).toEqual(v3.reservedLifecycle);
    // 4.0: $scan is removed, $behavior / $features are added; the old filter / declaration names are gone from the runtime
    // 5.5: $remote (the remote add-on); 5.8: $subsets, beside $listKeys
    const kept = v3.reservedStateApi.filter((n: string) => n !== "$scan").flatMap((n: string) => (n === "$listKeys" ? [n, "$subsets"] : [n]));
    expect(v4.reservedStateApi).toEqual([...kept, "$behavior", "$features", "$remote"]);
    expect(v4.filterAliases).toEqual({});
    expect(v4.declarationAliases).toEqual({});
    expect(v4.apiAliases).toEqual({});
    // 4.0 adds the $behavior options, the add-on names and the native elements' commands (lint and the VS Code extension read them)
    expect(Object.keys(v4).filter((k) => !(k in v3)).sort()).toEqual(["behaviorOptions", "features", "nativeCommands"]);
  });

  it("4.0 の nativeCommands は native-commands の後付けが読む表の写しで、書き換えてもランタイムに届かない", async () => {
    const { getWcsManifest } = await import("../src/public/manifest");
    const { NATIVE_COMMANDS } = await import("../src/native/commands");
    const m = getWcsManifest();
    expect(m.nativeCommands).toEqual(NATIVE_COMMANDS);
    (m.nativeCommands["*"] as string[]).push("remove");
    (m.nativeCommands as Record<string, string[]>).div = ["remove"];
    expect(NATIVE_COMMANDS["*"]).not.toContain("remove");
    expect(Object.hasOwn(NATIVE_COMMANDS, "div")).toBe(false);
  });

  it("4.0 の behaviorOptions と features は、ランタイムが読む表から作られている", async () => {
    const { getWcsManifest } = await import("../src/public/manifest");
    const { BEHAVIOR_KEYS } = await import("../src/engine");
    const { FEATURE_NAMES } = await import("../src/load");
    const { ALL_FEATURES } = await import("../src/features/all");
    const m = getWcsManifest();
    // every option a boolean, true when left out (engine.ts loadTarget)
    expect(m.behaviorOptions).toEqual(Object.fromEntries(BEHAVIOR_KEYS.map((k) => [k, { type: "boolean", default: true }])));
    // (5.0 removed sameValueGuard and enableDirectionalInitialSync: always on)
    expect(Object.keys(m.behaviorOptions)).toEqual(["enableMustache"]);
    // the split loader's allow-list, the add-ons the full build installs, and the split build's entries agree
    expect(m.features).toEqual([...FEATURE_NAMES]);
    // (5.5: `remote` is experimental, and most pages have no server to share with: only a page that names it loads it)
    expect(m.features).toEqual([...ALL_FEATURES.map((f) => f.name), "remote"]);
    const build = readFileSync(join(ROOT, "build.mjs"), "utf8");
    const listed = /export const FEATURES = \[([^\]]*)\]/.exec(build)!;
    expect([...listed[1].matchAll(/'([^']+)'/g)].map((x) => x[1])).toEqual(m.features);
    // the loop index limit is the engine's
    const { MAX_INDEX_PARAM } = await import("../src/engine");
    expect(m.syntax.indexParam.maxDepth).toBe(MAX_INDEX_PARAM);
  });

  it("各フィルタのメタデータの引数の数が、実装の引数の数と一致する", async () => {
    const { builtinFilterMeta } = await import("../src/public/manifest");
    const { coreFilters } = await import("../src/filters/core");
    const { formatFilters } = await import("../src/filters/formats");
    const defs: Record<string, any> = { ...coreFilters, ...formatFilters };
    const mismatch = Object.entries(builtinFilterMeta)
      .map(([name, m]) => ({ name, meta: [m.minArgs, m.maxArgs], impl: defs[name]?.arity ?? [] }))
      .filter((x) => x.meta[0] !== x.impl[0] || x.meta[1] !== x.impl[1]);
    expect(mismatch).toEqual([]);
  });
});

describe("parser の結果と誤りの文面が 3.3 と同じ", () => {
  const TEXTS = [
    "textContent: user.name",
    "value#ro: form.email|trim|lower",
    "class.active: items.*.selected; attr.title: items.*.label|truncate(10)",
    "onclick#prevent: save",
    "for: items",
    "if: user.admin|not",
    "else:",
    "...: widget",
    "eventToken.change: changed",
    "command.play: $command.play",
    ".online: net.online",
    "value#init=element,sync=connect: widget.snapshot",
    "textContent: price|toFixed(2)|locale(ja-JP)",
  ];
  const BAD = [
    "textContent user.name",
    "textContent: a|b(",
    "textContent: a|b)",
    "textContent: a|)b(",
    "textContent: a||b",
    "for#ro: items",
    "else: x",
    "...: ",
    "textContent: nodes.**.v",
    "textContent: @main.x",
    "if: a; for: b",
    "value#ro#wo: x",
    "textContent: a.",
    "...: w|upper",
    ".class.active: a",
    "textContent: a|join('x)",
    "textContent: a|b(1)c",
    "value|trim#ro: x",
    "textContent: a|trim#ro",
    ": x",
    "#ro: x",
    "textContent: " + Array.from({ length: 513 }, (_, i) => "s" + i).join("."),
    "textContent: .a..b",
    "if#ro: x",
    "...#ro: x",
  ];
  /** A parsed binding as data (statePathInfo reduced to its plain fields). */
  const plain = (b: any) => ({
    ...b,
    statePathInfo: b.statePathInfo && {
      path: b.statePathInfo.path, segments: b.statePathInfo.segments, cumulativePaths: b.statePathInfo.cumulativePaths,
      parentPath: b.statePathInfo.parentPath, wildcardPaths: b.statePathInfo.wildcardPaths,
      wildcardParentPaths: b.statePathInfo.wildcardParentPaths, wildcardPositions: b.statePathInfo.wildcardPositions,
      lastWildcardPath: b.statePathInfo.lastWildcardPath, wildcardCount: b.statePathInfo.wildcardCount,
      indexByWildcardPath: b.statePathInfo.indexByWildcardPath,
    },
    // 3.x gave structural bindings a uuid; 4.0 has none
    uuid: undefined,
    inFilters: b.inFilters.map((f: any) => ({ filterName: f.filterName, args: f.args })),
    outFilters: b.outFilters.map((f: any) => ({ filterName: f.filterName, args: f.args })),
  });
  // 3.x's parser (3.5.4), copied under node_modules as .mjs (the fixture has no package.json saying it is ESM)
  const load = async () => {
    const dir = join(ROOT, "node_modules/.cache/state-next");
    mkdirSync(dir, { recursive: true });
    const copy = join(dir, "parser-3.3.mjs");
    copyFileSync(join(V3, "parser.esm.js"), copy);
    return {
      v3: await import(/* @vite-ignore */ `${pathToFileURL(copy).href}?t=${Date.now()}`),
      v4: await import("../src/public/parser"),
    };
  };

  it("parseBindTextsForElement / parseBindTextForEmbeddedNode / splitBindTexts", async () => {
    const { v3, v4 } = await load();
    for (const t of TEXTS) {
      expect(v4.parseBindTextsForElement(t).map(plain), t).toEqual(v3.parseBindTextsForElement(t).map(plain));
      expect(v4.splitBindTexts(t), t).toEqual(v3.splitBindTexts(t));
    }
    expect(plain(v4.parseBindTextForEmbeddedNode("user.name|upper"))).toEqual(plain(v3.parseBindTextForEmbeddedNode("user.name|upper")));
  });

  it("getPathInfo", async () => {
    const { v3, v4 } = await load();
    for (const p of ["a", "a.b.c", "items.*.name", "groups.*.items.*.v", "x.*"]) {
      expect(plain({ inFilters: [], outFilters: [], statePathInfo: v4.getPathInfo(p) }), p)
        .toEqual(plain({ inFilters: [], outFilters: [], statePathInfo: v3.getPathInfo(p) }));
    }
    v4.clearParserCaches();
    expect(v4.getPathInfo("a.b")).not.toBe(undefined);
  });

  it("誤りの文面", async () => {
    const { v3, v4 } = await load();
    const message = (fn: () => unknown): string => {
      try { fn(); return "(no error)"; } catch (e) { return (e as Error).message; }
    };
    const diff = BAD.map((t) => ({ t, v3: message(() => v3.parseBindTextsForElement(t)), v4: message(() => v4.parseBindTextsForElement(t)) }))
      .filter((x) => x.v3 !== x.v4);
    expect(diff).toEqual([]);
  });
});
