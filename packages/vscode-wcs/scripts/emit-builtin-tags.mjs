/**
 * emit-builtin-tags.mjs — 組み込み wcs-* タグ契約カタログを生成する。
 *
 * 各 I/O パッケージの `dist/auto.min.js` を最小 DOM シム下で import し、
 * customElements.define をフックしてタグ名 → Shell クラスを捕捉、
 * `static wcBindable`（properties / inputs / commands）と observedAttributes を
 * 機械抽出して `src/service/generated/builtinTags.generated.ts` に書き出す。
 *
 * 単一正本は各パッケージの `static wcBindable`。手書きリストを持たないため、
 * パッケージ側の契約変更はこのスクリプトの再実行だけでカタログに反映される。
 *
 * 実行: node scripts/emit-builtin-tags.mjs（各パッケージの dist がビルド済みであること）
 */
import { readdirSync, readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

// --- 最小 DOM シム（import 時のクラス定義評価にだけ耐えればよい） ---
class FakeNode {}
class FakeElement extends FakeNode {
  static get observedAttributes() { return []; }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() { return true; }
  getAttribute() { return null; }
  setAttribute() {}
  hasAttribute() { return false; }
  removeAttribute() {}
  toggleAttribute() {}
  appendChild() {}
  attachShadow() { return { appendChild() {}, innerHTML: "" }; }
}
globalThis.HTMLElement = FakeElement;
globalThis.Node = FakeNode;
globalThis.Element = FakeElement;
const captured = new Map();
globalThis.customElements = {
  define(name, ctor) { captured.set(name, ctor); },
  get(name) { return captured.get(name); },
  whenDefined() { return Promise.resolve(); },
};
globalThis.document = {
  createElement: () => new FakeElement(),
  addEventListener() {}, removeEventListener() {},
  querySelector: () => null, querySelectorAll: () => [],
  body: new FakeElement(), head: new FakeElement(),
  hidden: false, readyState: "loading", currentScript: null,
};
globalThis.window = globalThis;
globalThis.CSSStyleSheet = class { replaceSync() {} };

const here = path.dirname(fileURLToPath(import.meta.url));
const packagesRoot = path.resolve(here, "../..");
// I/O ノードでないパッケージ（state / router / signals はタグ契約の対象外。turbo はタグを持たない）。
const SKIP = new Set([
  "state", "router", "signals", "autoloader", "devtools", "server", "turbo",
  "poc-visual-editor", "vscode-wcs",
  // 4.0 エンジンの開発中の名前。R1 の差し替えで packages/state に移り、リポジトリには無い。
  // ただ dist はコミットしていなかった（packages/state-next/.gitignore）ので、差し替えより前に
  // ビルドしたチェックアウトには packages/state-next/dist/auto.min.js が git の外に残る。
  // 読むとカタログに wcs-state・wcs-ssr が package: "state-next" で混ざり、--check が落ちる。
  "state-next",
  // エントリバンドル（SPA コア 5 パッケージの auto を丸ごと内包）。import すると
  // メンバーの全タグを再捕捉して catalog の package: を "wcstack" に上書きしてしまう
  // （正本は各メンバー側）。docs/distribution-robustness-impl-plan.md D8。
  "wcstack",
]);

/** @type {Record<string, {package: string, hasWcBindable: boolean, observedAttributes: string[], inputs: Record<string, string | null>, properties: string[], commands: string[], handles?: string[], events?: string[], commandArity?: Record<string, number>, commandRequires?: Record<string, string[]>}>} */
const tags = {};
const failed = [];
const skippedNoDist = [];

for (const dir of readdirSync(packagesRoot).sort()) {
  if (SKIP.has(dir)) continue;
  // 公開していないパッケージ（a2ui）のタグは利用者の頁に無い。dist もコミットしないので、手元でビルドした
  // dist が残っていても読まない。private を外すと、ひとりでにカタログに載る。
  const manifest = path.join(packagesRoot, dir, "package.json");
  if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).private === true) continue;
  const entry = path.join(packagesRoot, dir, "dist", "auto.min.js");
  if (!existsSync(entry)) {
    // dist が無いパッケージはカタログに載らない = --check でも検知できない盲点。
    // 無音にせずログへ出す（新 I/O パッケージの emit 忘れの発見性）。
    skippedNoDist.push(dir);
    continue;
  }
  captured.clear();
  try {
    await import(pathToFileURL(entry).href);
    for (const [tagName, ctor] of captured) {
      // Shell の static observedAttributes（FakeElement 既定は []）。wcBindable が
      // attribute ヒントを持たないタグ（fetch 等は setter 自身が reflect する設計）でも、
      // HTML 属性面はここに現れる。static getter が throw しても per-package の
      // failed 報告に落ちるよう、抽出も try の中で行う。
      const observedAttributes = Array.isArray(ctor.observedAttributes)
        ? [...ctor.observedAttributes]
        : [];
      const wb = ctor.wcBindable;
      if (!wb) {
        // ヘルパータグ（wcs-fetch-header 等）は契約なしの既知タグとして登録する。
        // hasWcBindable: false は「空の契約」と区別するための旗 — 無宣言タグへの
        // spread はランタイムが raiseError するため、検証・ヒントの分岐に要る。
        tags[tagName] = { package: dir, hasWcBindable: false, observedAttributes, inputs: {}, properties: [], commands: [] };
        continue;
      }
      const inputs = {};
      for (const i of wb.inputs ?? []) inputs[i.name] = i.attribute ?? null;
      tags[tagName] = {
        package: dir,
        hasWcBindable: true,
        observedAttributes,
        inputs,
        properties: (wb.properties ?? []).map((p) => p.name),
        commands: (wb.commands ?? []).map((c) => c.name),
      };
      // semantics: "handle" の出力（生きたリソース）。あるタグにだけ書く
      const handles = (wb.properties ?? []).filter((p) => p.semantics === "handle").map((p) => p.name);
      if (handles.length > 0) tags[tagName].handles = handles;
      // semantics: "event" の出力（出来事 — 1 回ごとに送られ、取り逃した回は戻らない）。あるタグにだけ書く
      // （wcs/event-before-binding: 束ねる前に送られた最初の回は eventToken. に届かない）
      const events = (wb.properties ?? []).filter((p) => p.semantics === "event").map((p) => p.name);
      if (events.length > 0) tags[tagName].events = events;
      // 各 command のメソッドが宣言する引数の数（`Class.prototype[name].length` — 既定値・rest より前の引数）。
      // `on*: $command.x` を直結するとイベントが第 1 引数になる: 引数を取る command を見分ける（wcs/command-event-argument）。
      // command のあるタグにだけ書く。メソッドの無い command（宣言だけ）は載せない
      const commandArity = {};
      for (const c of wb.commands ?? []) {
        const method = ctor.prototype?.[c.name];
        if (typeof method === "function") commandArity[c.name] = method.length;
      }
      if (Object.keys(commandArity).length > 0) tags[tagName].commandArity = commandArity;
      // 各 command の `requires`（wc-bindable 0.11 の印 — 実行するのに値が真でなければならない、宣言したメンバー）。
      // `requires` を宣言した command のあるタグにだけ書く（wcs/command-not-ready: 準備の前に出すコマンド）
      const commandRequires = {};
      for (const c of wb.commands ?? []) {
        if (Array.isArray(c.requires) && c.requires.length > 0) commandRequires[c.name] = [...c.requires];
      }
      if (Object.keys(commandRequires).length > 0) tags[tagName].commandRequires = commandRequires;
    }
  } catch (e) {
    failed.push(`${dir}: ${String(e).slice(0, 120)}`);
    continue;
  }
}

if (skippedNoDist.length > 0) {
  console.log(`[emit-builtin-tags] skipped (no dist/auto.min.js): ${skippedNoDist.join(", ")}`);
}

if (failed.length > 0) {
  console.error("[emit-builtin-tags] FAILED packages:\n  " + failed.join("\n  "));
  process.exit(1);
}

const tagCount = Object.keys(tags).length;
const banner = `/**
 * builtinTags.generated.ts — 自動生成。手で編集しない。
 *
 * 生成: scripts/emit-builtin-tags.mjs（各 I/O パッケージの \`static wcBindable\` が単一正本）。
 * 再生成: npm run emit:builtin-tags
 */

/** 組み込み wcs-* タグ 1 つ分の wc-bindable 契約。 */
export interface BuiltinTagContract {
  /** 由来パッケージ（packages/<name>）。 */
  readonly package: string;
  /**
   * \`static wcBindable\` を宣言しているか。false はヘルパータグ
   * （wcs-fetch-header 等）— 空の契約（wcs-noise）と区別する。無宣言タグへの
   * spread はランタイム（expandSpread）が raiseError する。
   */
  readonly hasWcBindable: boolean;
  /** Shell の static observedAttributes（HTML 属性面。wcBindable とは別軸）。 */
  readonly observedAttributes: readonly string[];
  /** input 名 → ミラー属性名（属性ミラーなしは null）。 */
  readonly inputs: Readonly<Record<string, string | null>>;
  /** observable property（出力）名。 */
  readonly properties: readonly string[];
  /** command 名。 */
  readonly commands: readonly string[];
  /** semantics: "handle" の出力（生きたリソース — 値として束ねない）。あるタグにだけある。 */
  readonly handles?: readonly string[];
  /** semantics: "event" の出力（出来事 — 束ねる前に送られた回は届かない）。あるタグにだけある。 */
  readonly events?: readonly string[];
  /**
   * command 名 → そのメソッドが宣言する引数の数（\`Class.prototype[name].length\` — 既定値・rest より前の引数）。
   * command のあるタグにだけある。
   */
  readonly commandArity?: Readonly<Record<string, number>>;
  /**
   * command 名 → その \`requires\`（wc-bindable 0.11 — 実行するのに値が真でなければならない、宣言したメンバー）。
   * \`requires\` を宣言した command のあるタグにだけある。
   */
  readonly commandRequires?: Readonly<Record<string, readonly string[]>>;
}

export const BUILTIN_TAGS: Readonly<Record<string, BuiltinTagContract>> = `;

const outPath = path.join(here, "..", "src", "service", "generated", "builtinTags.generated.ts");
const tsOutput = banner + JSON.stringify(tags, null, 2) + " as const;\n";

// 同じカタログから VS Code HTML custom data(タグ補完 + hover)を射影する。
// VS Code は拡張の contributes.html.customData 経由で、他エディタは
// `html.customData` 設定でこのファイルを読む。static-wiring-dx-design.md §6 即果実 3。
const { buildHtmlCustomData } = await import("./html-custom-data.mjs");
const customDataPath = path.join(here, "..", "wcs.html-data.json");
const jsonOutput = JSON.stringify(buildHtmlCustomData(tags), null, 2) + "\n";

// --check: 生成せず、コミット済み生成物が committed dist からの再生成と一致するかを
// 検査する(protocol-types-sync 系の鮮度ゲート)。audio/midi 追加時にカタログが
// 一度も再生成されず 12 タグ分 stale になっていた実害の恒久対策。
// 改行は正規化して比較する(Windows の CRLF チェックアウト対策)。
const CHECK = process.argv.includes("--check");
const normalize = (s) => s.replace(/\r\n/g, "\n");
if (CHECK) {
  const { readFileSync } = await import("node:fs");
  const drifted = [];
  for (const [file, expected] of [[outPath, tsOutput], [customDataPath, jsonOutput]]) {
    let actual = null;
    try {
      actual = normalize(readFileSync(file, "utf8"));
    } catch {
      // 読めない = 生成物が無い = drift
    }
    if (actual !== normalize(expected)) drifted.push(path.relative(process.cwd(), file));
  }
  if (drifted.length > 0) {
    console.error(
      `[emit-builtin-tags] DRIFT: ${drifted.join(", ")} — run \`npm run emit:builtin-tags\` in packages/vscode-wcs and commit the result.`,
    );
    process.exit(1);
  }
  console.log(`[emit-builtin-tags] check OK (${tagCount} tags)`);
} else {
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, tsOutput);
  console.log(`[emit-builtin-tags] wrote ${tagCount} tags -> ${path.relative(process.cwd(), outPath)}`);
  writeFileSync(customDataPath, jsonOutput);
  console.log(`[emit-builtin-tags] wrote html custom data -> ${path.relative(process.cwd(), customDataPath)}`);
}
