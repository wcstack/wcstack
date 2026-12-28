/**
 * The 4.0 engine and the canonical protocol sources (/protocol/*.ts).
 *
 * State carries generated copies of two of them only (binder, transition-runner — kept in step by
 * `scripts/sync-protocol-types.mjs --check`). It reads wc-bindable declarations in src/dom/wc.ts and
 * installs the SSR snapshot builder in src/ssr/ssr.ts with constants of its own, so nothing else
 * notices those drifting from the canonical sources. And the build shortens the property names
 * listed in mangle.mjs: a protocol key added there breaks every bundle while the tests on src pass
 * (the binder's `range` was checked against src only). Here the canonical readers run against
 * state's real objects, and every member of the canonical interfaces is checked against mangle.mjs.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
// @ts-ignore — a plain ES module next to build.mjs
import { MANGLE_PROPS } from "../mangle.mjs";
import { installFeatures, ssr } from "../src/index";
import { readBindable } from "../src/dom/wc";

const PROTOCOL_DIR = resolve(__dirname, "..", "..", "..", "protocol");
// The canonical sources, loaded as modules (vitest transforms the TypeScript). `as string` keeps tsc
// from resolving them: they are outside this package's rootDir (TS6059).
const ssrSnapshot = (): Promise<any> => import("../../../protocol/ssr-snapshot.ts" as string);
const wcBindableReader = (): Promise<any> => import("../../../protocol/wc-bindable-reader.ts" as string);

/** Canonical sources whose shapes never cross state's bundle (every other one does). */
const NOT_SPOKEN_BY_STATE: Readonly<Record<string, string>> = {
  "wc-bindable-reader.ts":
    "the reader's own result types; state reads declarations itself (src/dom/wc.ts), with the keys of wc-bindable.ts",
  "upgrade-properties.ts": "a helper for the I/O node shells; it declares no shape",
  "css-states.ts": "a helper for the I/O node shells; it declares no shape",
  "config-store.ts": "a helper for package configuration stores; it declares no shape",
};

/** The member names of every interface in a canonical source, by interface. */
function interfaceMembers(file: string): Map<string, string[]> {
  const source = ts.createSourceFile(file, readFileSync(resolve(PROTOCOL_DIR, file), "utf8"), ts.ScriptTarget.Latest, true);
  const out = new Map<string, string[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node)) {
      const names: string[] = [];
      for (const m of node.members) {
        if ((ts.isPropertySignature(m) || ts.isMethodSignature(m)) && m.name !== undefined && ts.isIdentifier(m.name)) names.push(m.name.text);
      }
      out.set(node.name.text, names);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const spokenSources = (): string[] =>
  readdirSync(PROTOCOL_DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !(f in NOT_SPOKEN_BY_STATE));

describe("正本のプロトコルのキーは、ビルドが縮める名前（mangle.mjs）に入らない", () => {
  it("state が話すプロトコルのインターフェースのメンバは、どれも縮める名前に当たらない", () => {
    const shortened: string[] = [];
    const checked = new Set<string>();
    for (const file of spokenSources()) {
      for (const [iface, names] of interfaceMembers(file)) {
        for (const name of names) {
          checked.add(name);
          if (MANGLE_PROPS.test(name)) shortened.push(`${file} ${iface}.${name}`);
        }
      }
    }
    expect(shortened).toEqual([]);
    // the table is not empty: the binder's keys, the transition runner's, the SSR builder's, wc-bindable's
    for (const name of ["bind", "range", "run", "accepts", "naming", "build", "reset", "properties", "inputs", "commands", "semantics"]) {
      expect(checked.has(name), name).toBe(true);
    }
  });

  it("state が話さないとした正本は、まだあって、理由が書いてある", () => {
    const files = readdirSync(PROTOCOL_DIR);
    for (const file of Object.keys(NOT_SPOKEN_BY_STATE)) expect(files, file).toContain(file);
  });
});

describe("state が自前で持つプロトコルの定数は、正本と一致する", () => {
  it("SSR のスナップショットの builder: 正本の読み手（getSsrSnapshotBuilder）が、state の入れた builder を受け取る", async () => {
    const proto = await ssrSnapshot();
    expect(proto.SSR_SNAPSHOT_BUILDER_KEY).toBe(Symbol.for("wcstack.ssr.snapshotBuilder"));
    const before = (globalThis as any)[proto.SSR_SNAPSHOT_BUILDER_KEY];
    expect(before).toBeUndefined();
    installFeatures([ssr]);
    const builder = proto.getSsrSnapshotBuilder();
    expect(builder).not.toBeNull();
    expect(builder).toBe((globalThis as any)[proto.SSR_SNAPSHOT_BUILDER_KEY]);
    // the optional member the renderer calls as `builder.reset?.()`
    expect(typeof builder.reset).toBe("function");
    // state's own declaration (src/ssr/ssr.ts) names the same key
    expect(readFileSync(resolve(__dirname, "..", "src", "ssr", "ssr.ts"), "utf8")).toContain(`Symbol.for("${proto.SSR_SNAPSHOT_BUILDER_KEY.description}")`);
  });

  it("SSR の状態のローダーと、モジュールの読み先: state が読む鍵は正本のもの", async () => {
    const proto = await ssrSnapshot();
    const source = (...path: string[]): string => readFileSync(resolve(__dirname, "..", "src", ...path), "utf8");
    expect(source("ssr", "load.ts")).toContain(`Symbol.for("${proto.SSR_STATE_LOADER_KEY.description}")`);
    expect(source("element.ts")).toContain(`Symbol.for("${proto.SSR_MODULE_RESOLVER_KEY.description}")`);
  });

  describe("wc-bindable の宣言の読み方: 正本の読み手（readBindableDeclaration）と state の readBindable", () => {
    const getter = (e: Event): unknown => (e as CustomEvent).detail;
    const declare = (wcBindable: unknown) => class extends EventTarget {
      static wcBindable = wcBindable;
    };
    const full = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: "x:value", getter },
        { name: "pressed", event: "x:pressed", semantics: "event" },
        { name: "stream", event: "x:stream", semantics: "handle" },
      ],
      inputs: [{ name: "src", attribute: "src" }, { name: "mode" }],
      commands: [{ name: "start", async: true }, { name: "stop" }],
    };

    it("正本の宣言のキーは、state が読むキー（と、読まない async・requires）のまま。入力の initial は 5.0 から読む", () => {
      const members = interfaceMembers("wc-bindable.ts");
      expect(members.get("IWcBindable")).toEqual(["protocol", "version", "properties", "inputs", "commands"]);
      expect(members.get("IWcBindableProperty")).toEqual(["name", "event", "getter", "semantics"]);
      // `initial: "target"` (proposed upstream as wc-bindable-protocol#67): the element holds a two-way member's value at the first sync
      expect(members.get("IWcBindableInput")).toEqual(["name", "attribute", "initial"]);
      // state calls a command and does not await it (the command-token protocol), so `async` is not read.
      // `requires` (wc-bindable 0.11) is a declaration for tooling: state makes the call whatever it names
      expect(members.get("IWcBindableCommand")).toEqual(["name", "async", "requires"]);
      // state treats `semantics: "event"` as an occurrence (written even when equal), and binds no path to a `"handle"`:
      // canonical values
      const text = readFileSync(resolve(PROTOCOL_DIR, "wc-bindable.ts"), "utf8");
      expect(text).toMatch(/type WcBindableSemantics = [^;]*"event"/);
      expect(text).toMatch(/type WcBindableSemantics = [^;]*"handle"/);
    });

    it("同じ宣言から、同じプロパティ（イベント・getter・event の意味）・入力・コマンドを読む（入力の attribute ヒントは使わない）", async () => {
      const { readBindableDeclaration } = await wcBindableReader();
      const Fixture = declare(full);
      const ref = readBindableDeclaration(new Fixture());
      const own = readBindable(Fixture as unknown as CustomElementConstructor)!;
      expect(ref).not.toBeNull();
      expect(own).not.toBeNull();
      expect([...own.properties.keys()]).toEqual([...ref.knownProperties.keys()]);
      for (const [name, p] of ref.knownProperties) {
        const mine = own.properties.get(name)!;
        expect(mine.event, name).toBe(p.event);
        expect(mine.getter, name).toBe(p.getter ?? null);
        expect(mine.occurrence, name).toBe(p.semantics === "event");
      }
      // state writes an input's property only: the `attribute` hint describes the markup (the element reflects it)
      expect([...own.inputs]).toEqual([...ref.declaredInputs.keys()]);
      expect([...own.commands]).toEqual([...ref.declaredCommands.keys()]);
      // what a path is bound to, and a spread expands: the outputs that are not handles (5.0), then the inputs
      expect([...own.members]).toEqual(["value", "pressed", "src", "mode"]);
    });

    it("protocol の名前と版の下限で、同じ宣言を受け付け、同じ宣言を拒む", async () => {
      const { readBindableDeclaration, MIN_WC_BINDABLE_VERSION } = await wcBindableReader();
      const cases: [string, unknown, boolean][] = [
        ["版の下限ちょうど", { protocol: "wc-bindable", version: MIN_WC_BINDABLE_VERSION, properties: [] }, true],
        ["版の下限より上", { protocol: "wc-bindable", version: MIN_WC_BINDABLE_VERSION + 1, properties: [] }, true],
        ["版の下限より下", { protocol: "wc-bindable", version: MIN_WC_BINDABLE_VERSION - 1, properties: [] }, false],
        ["整数でない版", { protocol: "wc-bindable", version: MIN_WC_BINDABLE_VERSION + 0.5, properties: [] }, false],
        ["別の protocol", { protocol: "wcs-bindable", version: MIN_WC_BINDABLE_VERSION, properties: [] }, false],
        ["宣言が無い", undefined, false],
      ];
      for (const [label, decl, accepted] of cases) {
        const Fixture = declare(decl);
        expect(readBindableDeclaration(new Fixture()) !== null, `${label}（正本）`).toBe(accepted);
        expect(readBindable(Fixture as unknown as CustomElementConstructor) !== null, `${label}（state）`).toBe(accepted);
      }
    });

    it("正本の読み手は requires の型だけを確かめる（wc-bindable 0.11）。state は requires を読まない", async () => {
      const { readBindableDeclaration, MIN_WC_BINDABLE_VERSION } = await wcBindableReader();
      const base = {
        protocol: "wc-bindable",
        version: MIN_WC_BINDABLE_VERSION,
        properties: [{ name: "connected", event: "x:connected" }],
        inputs: [{ name: "url" }],
      };
      const cases: [string, unknown, boolean][] = [
        ["宣言した出力と入力の名前", ["connected", "url"], true],
        ["空の並び", [], true],
        // 型は合っている。宣言に無い名前を知らせるのは道具の役目で、束縛を拒む理由ではない
        ["宣言に無い名前", ["nope"], true],
        ["配列でない", "connected", false],
        ["文字列でない要素", ["connected", 1], false],
        ["空の文字列", [""], false],
        ["穴のある配列", new Array(1), false],
      ];
      for (const [label, requires, accepted] of cases) {
        const Fixture = declare({ ...base, commands: [{ name: "send", requires }] });
        expect(readBindableDeclaration(new Fixture()) !== null, `${label}（正本）`).toBe(accepted);
        // state はコマンドの名前だけを読む: requires がどうであれ宣言を受け付ける
        const own = readBindable(Fixture as unknown as CustomElementConstructor);
        expect(own !== null && own.commands.has("send"), `${label}（state）`).toBe(true);
      }
    });

    // wc-bindable 1.0 does not define `initial` (wc-bindable-protocol#67 is a proposal), and discovery refuses no key it does
    // not define (conformance vector 61). The reader here refused a value other than "target" / "source" from 5.0's first sync
    // (never released) until 1.0's vectors were read
    it("入力の initial が何であっても、正本の読み手も state も宣言を受け付ける（wc-bindable-protocol#67 の提案、1.0 の適合ベクタ 61）。state は \"target\" だけを読む", async () => {
      const { readBindableDeclaration, MIN_WC_BINDABLE_VERSION } = await wcBindableReader();
      const base = { protocol: "wc-bindable", version: MIN_WC_BINDABLE_VERSION, properties: [{ name: "value", event: "x:value" }] };
      const cases: [string, unknown, boolean][] = [
        ["target", "target", true],
        ["source", "source", false],
        ["無い", undefined, false],
        ["ほかの文字列", "element", false],
        ["真偽値", true, false],
        ["null", null, false],
      ];
      for (const [label, initial, held] of cases) {
        const Fixture = declare({ ...base, inputs: [{ name: "value", ...(initial === undefined ? {} : { initial }) }] });
        expect(readBindableDeclaration(new Fixture()) !== null, `${label}（正本）`).toBe(true);
        const own = readBindable(Fixture as unknown as CustomElementConstructor);
        expect(own !== null && own.inputs.has("value"), `${label}（state）`).toBe(true);
        expect(own!.held.has("value"), `${label}（state の held）`).toBe(held);
      }
    });

    // conformance vector 61 of wc-bindable 1.0 (CONFORMANCE.md): a later `version`, unknown root and descriptor keys, and a hint
    // on a descriptor kind that does not define it leave the declaration valid, and it reads as it would without them
    it("1.0 の適合ベクタ 61: 後の版の version と、この版の定めないキー（別の種類の記述子の印も）があっても、正本の読み手も state も同じに読む", async () => {
      const { readBindableDeclaration } = await wcBindableReader();
      const base = () => ({
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "t:value-changed" }],
        inputs: [{ name: "url", attribute: "url" }],
        commands: [{ name: "fetch", async: true, requires: ["url"] }],
      });
      type Decl = ReturnType<typeof base>;
      const laterVersion = (n: number) => (d: Decl) => ({ ...d, version: n });
      const unknownRootKeys = (d: Decl) => ({ ...d, description: "Fetches a URL", initial: { value: null }, "myTool:docs": { en: "Fetches a URL" }, future: null });
      const unknownDescriptorKeys = (d: Decl) => ({
        ...d,
        properties: [{ ...d.properties[0], description: 42, attribute: 42, "myTool:unit": "ms" }],
        inputs: [{ ...d.inputs[0], async: "not a boolean", requires: 7, initial: null }],
        commands: [{ ...d.commands[0], attribute: 42, signature: ["string"] }],
      });
      const variants: [string, (d: Decl) => unknown][] = [
        ["version 2", laterVersion(2)],
        ["version 2 ** 31", laterVersion(2 ** 31)],
        ["知らないルートのキー", unknownRootKeys],
        ["知らない記述子のキー", unknownDescriptorKeys],
        ["すべて", (d) => unknownDescriptorKeys(unknownRootKeys(laterVersion(2)(d)) as Decl)],
      ];
      const shape = (r: ReturnType<typeof readBindable>) => r && {
        properties: [...r.properties.keys()], inputs: [...r.inputs], commands: [...r.commands], held: [...r.held],
      };
      const plain = declare(base());
      const expected = shape(readBindable(plain as unknown as CustomElementConstructor));
      for (const [label, variant] of variants) {
        const decl = variant(base());
        const Fixture = declare(decl);
        const ref = readBindableDeclaration(new Fixture());
        expect(ref, `${label}（正本）`).not.toBeNull();
        // the live declaration itself, with every key it was given
        expect(ref!.liveDeclaration, `${label}（正本）`).toBe(decl);
        expect([...ref!.knownProperties.keys()], label).toEqual(["value"]);
        expect([...ref!.declaredInputs.keys()], label).toEqual(["url"]);
        expect([...ref!.declaredCommands.keys()], label).toEqual(["fetch"]);
        expect(shape(readBindable(Fixture as unknown as CustomElementConstructor)), `${label}（state）`).toEqual(expected);
      }
    });
  });
});
