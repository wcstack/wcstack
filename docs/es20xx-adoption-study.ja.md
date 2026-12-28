# 直近の ES20xx 採用機能の活用検討
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

- **状態**: 検討（2026-12-01）。ECMAScript 2024・2025・2026（および Stage 4 到達済みの ES2027 予定機能・ECMA-402 追加機能）をリポジトリ全体と突き合わせ、実行環境・バンドルサイズの実測結果と段階的な導入方針を記録する。v5 への取り込みは 2026-12-01 に決まった（§6）。
- **関連**: [v5-direction-2026-11.md](./v5-direction-2026-11.md)、[script-write-checks.ja.md](./script-write-checks.ja.md)、[mistake-catalogue.ja.md](./mistake-catalogue.ja.md)、[state-bundle-size-analysis.ja.md](./state-bundle-size-analysis.ja.md)
- **English**: [es20xx-adoption-study.md](./es20xx-adoption-study.md)

`packages/`・`protocol/`・`io-core/`・`scripts/` 配下の全 2,276 ファイルを走査したところ、Import Attributes（`with { type: "json" }`）と ES2023 の非破壊配列メソッド（`toSorted`, `toReversed`, `toSpliced`, `with`, `findLast`）はすでに活用されている一方、**ES2024〜ES2026 の新ランタイム API（`Promise.withResolvers`, `Object.groupBy`, `Set` 新メソッド, `Iterator` ヘルパー, `RegExp.escape`, `Promise.try`, `Error.isError`, `Uint8Array` Base64/Hex, `Map#getOrInsertComputed`, `Symbol.dispose` 等）は 1 か所も使われていない**。

本文書では、どの機能が wcstack の設計・品質に効き、どこで逆効果になるか（実測値を含む）を整理し、導入の順序を定める。

---

## 1. リポジトリ固有の制約と実測結果

個別の機能を見る前に、採否を左右する 3 つの事実を押さえる。

### 1.1 CI / ツールチェインの Node バージョン境界（現在 Node 22）

ルートの [tsconfig.json](../tsconfig.json#L3-L14) は `"target": "ESNext"`, `"lib": ["ESNext", "DOM", "DOM.Iterable"]` だが、`@wcstack/state` の [build.mjs](../packages/state/build.mjs#L37) / [minify.mjs](../packages/state/minify.mjs#L18) は `es2022`、`vscode-wcs` の [esbuild.config.js](../packages/vscode-wcs/esbuild.config.js#L10) は `node22`、[ci.yml](../.github/workflows/ci.yml#L18) / [e2e.yml](../.github/workflows/e2e.yml#L33) は **Node 22** で走っている。

Node `v22.19.0` 実機で各 API の有無を確認すると、Vitest・SSR（`@wcstack/server`）・CLI（`@wcstack/lint`）で走るコードは以下の 3 層に分かれる。

| 層 | 利用可能な環境 | 該当する機能 |
|---|---|---|
| **第 1 層：今すぐ無条件で使える**<br>*(Node 22 + Baseline ブラウザ)* | Node 22、Chrome 122+、Firefox 127〜131+、Safari 17〜18.4+ で標準搭載 | `Promise.withResolvers`、`Object.groupBy` / `Map.groupBy`、`Set` 新メソッド（`difference`, `union`, `intersection`, `symmetricDifference`, `isDisjointFrom`, `isSubsetOf`, `isSupersetOf`）、`Iterator.prototype` ヘルパー（`map`, `filter`, `take`, `drop`, `flatMap`, `toArray`, `some`, `every`, `find`, `reduce`, `forEach`）、`Array.fromAsync`、RegExp `v` フラグ、`ArrayBuffer#transfer` / 可変長 `ArrayBuffer`、Import Attributes、`Symbol.dispose` / `Symbol.asyncDispose` |
| **第 2 層：Node 24+ 移行時（または feature-detect 併用）** | Chrome 128〜136+、Firefox 134〜141+、Safari 18.2〜18.4+（`DisposableStack` は STP 250）、Node 24+ | `Promise.try`、`RegExp.escape`、RegExp インライン修飾子 `(?i:...)`、`Error.isError`、`Intl.DurationFormat`、`DisposableStack` / `AsyncDisposableStack` |
| **第 3 層：Node 25/26+ 世代（またはプログレッシブ利用）** | Chrome 140〜145+、Firefox 133〜144+、Safari 18.2〜26.2+、Node 25〜26+ | `Uint8Array` の `toBase64` / `fromBase64` / `toHex` / `fromHex`、`Map` / `WeakMap` の `getOrInsert` / `getOrInsertComputed`、`Iterator.concat`、`Temporal`（Safari は TP 段階） |

### 1.2 `@wcstack/state` core（20 KiB gzip 上限）における deflate 辞書の逆転現象

現在の作業ツリーの [core-entry.ts](../packages/state/src/core-entry.ts) を本番ビルドと同一の手順（esbuild + [mangle.mjs](../packages/state/mangle.mjs) + terser + `gzipSync` level 9）でインメモリ計測した結果は以下のとおりである。

| 試作条件 | 生サイズ（minified） | gzip（level 9） | 基準との差 |
|---|---:|---:|---:|
| 現在の作業ツリーの基準値（`es2022`） | 54,585 B | 20,382 B | —（上限 20,480 B まで残り 98 B） |
| esbuild / terser のターゲットを `es2024` / `esnext` に上げただけ | 54,585 B | 20,382 B | 0 B |
| [element.ts](../packages/state/src/element.ts#L144-L151) の Promise 生成 3 か所を `Promise.withResolvers()` に置換 | 54,634 B | 20,403 B | **+21 B** |
| [engine.ts](../packages/state/src/engine.ts#L68-L103) の `upsert()` と 2 か所を `getOrInsertComputed()` に置換 | 54,548 B | 20,400 B | **+18 B**（生サイズは −37 B） |

`getOrInsertComputed` で生コードが 37 B 縮むにもかかわらず **gzip が 18 B 増える**理由は、`.get`・`.set`・`new Promise` がすでに core の deflate 辞書に高頻度で載っているのに対し、`getOrInsertComputed`・`withResolvers`・`{promise:...,resolve:...,reject:...}` は mangle できない新しい長大リテラルを増やすためである。加えて [engine.ts](../packages/state/src/engine.ts#L68-L75) の `upsert(m, k, newSet)` は引数なし共有ファクトリを渡すため、呼び出しごとのクロージャ確保も避けている。

**原則**: `@wcstack/state` の **core 内部では、バイト削減目的で長い名前の ES2024〜ES2026 組み込みメソッドへ置換しない**。活用先は `vscode-wcs` / `lint`、`server`、`testing`、`signals`、`router`、I/O ノード群、state の後付け（add-ons）とする。

### 1.3 2 つの活用軸：「wcstack 自身の実装」と「アプリ作者が書く `<wcs-state>` の受け止め」

wcstack では新標準の活用先が 2 面ある。
1. **wcstack 自身の実装と公開ヘッドレス API**（リソース後始末の一貫化、バイナリ・集合・エラー処理の安全性向上）。
2. **アプリ作者が `<wcs-state>` スクリプト内で新しい ES 標準を書いたときの静的検査** — `vscode-wcs` の [scriptAst.ts](../packages/vscode-wcs/src/service/scriptAst.ts) が使う `acorn`（`^8.18.0`, `ecmaVersion: 'latest'`）を実測したところ、`using` / `await using`・Import Attributes・重複名前付きキャプチャ・インライン正規表現修飾子 `(?i:...)`・`v` フラグはすべて問題なくパースできた。残る課題は `acorn` の上を歩く AST 解析器のメソッド対応である。

---

## 2. 優先度【高】：設計思想・課題解決に直結する機能

### 2.1 ES2025 `Set` 新メソッド群（`difference`, `union`, `intersection`, `symmetricDifference`, `isDisjointFrom`, `isSubsetOf`）

*利用可能時期: Node 22・Baseline 2024 対応済み（今すぐ導入可能）*

1. **I/O ノード・Router におけるイテレーション中の破壊解消と差分抽出**
   - [MidiCore.ts](../packages/midi/src/core/MidiCore.ts#L399-L412) では MIDI 入力ポートの再構成時に `for (const port of this._hookedInputs)` を回しながらループ内で `this._hookedInputs.delete(port)` している。`this._hookedInputs.difference(wanted)`（解除対象）と `wanted.difference(this._hookedInputs)`（新規接続対象）に分ければ、走査中の変更が無くなり対称な差分処理になる。
   - [showRouteContent.ts](../packages/router/src/showRouteContent.ts#L159-L169) の退場ルート算出（`lastRouteSet.difference(routesSet)`）や、[Head.ts](../packages/router/src/components/Head.ts#L230-L246) の管理キー集合の合成（`union`）もそのまま置き換えられる。
2. **静的検査（`vscode-wcs` / `@wcstack/lint`）の読み書き集合演算**
   - [scriptWriteValidator.ts](../packages/vscode-wcs/src/service/scriptWriteValidator.ts#L124-L160) の `allWrites` / `allReads` の合流や、5.x の仕様の層（[v5-direction-2026-11.md](./v5-direction-2026-11.md) §4.6 / §6.2：書き手の表・不変条件検査）でのパス集合の包含・排他判定に `union`・`isDisjointFrom`・`isSubsetOf` が直結する。
3. **`<wcs-state>` における不変 `Set` 更新イディオム（`collection-mutation` 対策）**
   - `<wcs-state>` で `this.selected.add(id)` を呼んでも Proxy の `set` トラップは走らない（[mistake-catalogue.ja.md](./mistake-catalogue.ja.md) の `collection-mutation`）。これまで `Set` の不変更新には配列展開が必要だったが、ES2025 により配列の `toSorted` / `toSpliced` と同じ感覚で以下が書ける：
     - トグル：`this.selected = this.selected.symmetricDifference(new Set([id]))`
     - 追加 / 削除：`this.selected = this.selected.union(new Set([id]))` / `.difference(new Set([id]))`
   - 将来 `collection-mutation` の診断文面や README の推奨パターンを整備する際の標準解になる。

### 2.2 ES2024 `Object.groupBy` / `Map.groupBy` と ES2025 `Iterator.prototype` ヘルパー

*利用可能時期: Node 22・Baseline 対応済み（今すぐ導入可能）*

1. **【重要】`wcs/getter-row-field-read`（[scriptAst.ts](../packages/vscode-wcs/src/service/scriptAst.ts#L1152-L1196)）の偽陰性防止**
   - `findRowFieldReads` は、getter 内で `this.incomes.reduce((t, row) => t + row.amount, 0)` のように一覧の行オブジェクトから項目を読む書き方（`incomes` しか追跡されず、`incomes.0.amount` への書き込みで再評価されない罠）を検出する。ES2023 の `findLast` / `findLastIndex` / `toSorted` / `toReversed` / `toSpliced` はすでに `ROW_CALLBACKS` / `ROW_PRESERVING` に入っている。
   - しかし、次の 2 つの新しい標準記法は現在 `listOf` を素通りして無言になる：
     - **ES2024 のグループ化**：`Object.groupBy(this.items, (row) => row.category)` および `Map.groupBy(this.items, (row) => row.category)`（メソッド呼び出しではなく静的関数の第 1・第 2 引数としてリストとコールバックを取る形）。
     - **ES2025 の Iterator Helpers**：`this.items.values().filter((row) => row.active).map((row) => row.amount).toArray()` や `Iterator.from(this.items).map(...)`（`values`・`Iterator.from`・`take`・`drop` が `ROW_PRESERVING` に未登録）。
   - この 2 つを `findRowFieldReads` に足すことで、core 0 B のまま静的検査の穴を塞げる。
2. **AST ジェネレータ・コレクション走査の中間配列削減**
   - [pageElements.ts](../packages/vscode-wcs/src/service/pageElements.ts#L96-L105) の `function* nodes(node)` や、`vscode-wcs` / [DevtoolsCore.ts](../packages/devtools/src/core/DevtoolsCore.ts) の `Map.values()` 走査で、`Array.from(...)` を挟まずに `.filter(...).find(...)` / `.map(...).toArray()` が使える。診断結果のコード別・パス別集計にも `Map.groupBy` / `Object.groupBy` が適する。

### 2.3 Explicit Resource Management（`Symbol.dispose`, `Symbol.asyncDispose`, `DisposableStack`, `using`）

*利用可能時期: Stage 4（ES2027 収録予定）。`Symbol.dispose` / `Symbol.asyncDispose` は Node 22 搭載済み、`acorn` 8.18 で構文パース確認済み、`DisposableStack` は Chrome 134+ / Firefox 141+ / Safari TP 250 / Node 24+*

1. **`@wcstack/testing`・`@wcstack/signals`・全 35 個の `XxxCore` への `[Symbol.dispose]` 付与（非破壊・高 DX）**
   - wcstack のヘッドレス層はすでに全パッケージで同期・冪等な `dispose(): void` に統一されている：
     - `@wcstack/signals`：`EffectHandle`（[reactive.ts](../packages/signals/src/reactive.ts#L37-L39)）、`BoundNode`（[bindNode.ts](../packages/signals/src/bindNode.ts#L410-L418)）、`ResourceState`、`StreamResourceState`（[streamResource.ts](../packages/signals/src/streamResource.ts#L59)）。
     - 全 35 個の I/O・ポリシーノードの `XxxCore`（`FetchCore`, `WebSocketCore`, `CameraCore`, `AudioGraphCore`, `MidiCore`, `ViewTransitionCore` 等）。
     - `@wcstack/testing`：`MountedApp.unmount()`（[mount.ts](../packages/testing/src/mount.ts#L85-L98)）および `installDom()`（[installDom.ts](../packages/testing/src/installDom.ts#L34-L45)）が返す非同期復元関数。
   - `if (typeof Symbol.dispose === "symbol")` ガード付きでエイリアスを足せば、後方互換を一切壊さず Node 22 の今日から以下のように書ける：
     ```ts
     await using _dom = await installDom();
     using app = await mount(html, { bootstrap: [bootstrapState, bootstrapRouter] });
     // 途中でアサーションが落ちても LIFO 順（app.unmount() → happyDOM.close() → restore()）で確実に解放される
     ```
   - また `@wcstack/signals` で `FetchCore` + `bindNode` + `resource` を組み合わせる場面（[bindNode.ts](../packages/signals/src/bindNode.ts#L453-L475) で破棄順の逆転に備えて `DisposedError` を入れた箇所）でも、`using` や `DisposableStack` を使えば **LIFO 順（`resource` の abort → `bindNode` のリスナ解除 → `FetchCore` の lane 破棄）が言語仕様で保証**される。
2. **`@wcstack/server`（`renderToString`）の多段クリーンアップ保護（Node 24+ 以降）**
   - [render.ts](../packages/server/src/render.ts#L375-L405) には、かつて `renderMutex.acquire()` と `try` の間で `Invalid URL` 例外が飛んでプロセス全体の mutex が永久ロックした実例コメントがあり、[render.ts](../packages/server/src/render.ts#L518-L551) では 8 段の後始末を逆順配列ループで個別に守っている。
   - mutex 取得を `await using` にすれば「取得と `try` の隙間」の事故は構造上起きなくなる。なお `renderInWindow` 側は「後始末が投げても `console.error` に留め、描画結果の HTML は返す」契約を持つため、`AsyncDisposableStack` が標準で行う `SuppressedError` 伝播で正常結果を潰さないようベストエフォート段はラップして載せるのが適切である。

### 2.4 ES2026 `Uint8Array` の Base64 / Hex 変換（`toBase64`, `fromBase64`, `toHex`, `fromHex`）

*利用可能時期: Chrome 140+, Firefox 133+, Safari 18.2+, Node 25+*

1. **`@wcstack/router` インラインガード読込のコールスタック上限バグの解消**
   - [loadGuardHandler.ts](../packages/router/src/loadGuardHandler.ts#L78) の Base64 `data:` URL フォールバックは現在次の形になっている：
     ```ts
     const b64 = btoa(String.fromCodePoint(...new TextEncoder().encode(scriptText)));
     ```
   - `...Uint8Array` を関数引数へスプレッドしているため、スクリプトが約 65〜120 KB を超えると `RangeError: Maximum call stack size exceeded` で落ちる。`(bytes as any).toBase64?.()` を優先しつつ、Node 22 向けのフォールバックもスタック安全なチャンク処理または `encodeURIComponent` 方式（[element.ts](../packages/state/src/element.ts#L33) と同形）に改めるのがよい。
2. **将来の WebAuthn 専用ノード（`@wcstack/webauthn`）と `@wcstack/midi` の 16 進文字列対応**
   - [CredentialCore.ts](../packages/credential/src/core/CredentialCore.ts#L28-L31) および [credential-tag-design.md](./credential-tag-design.md) §0 で別パッケージへ分離すると決めた WebAuthn（`publicKey`）では、`challenge`・`rawId`・`authenticatorData` 等の Base64URL ↔ `ArrayBuffer` 相互変換が不可欠になる。`Uint8Array.fromBase64(s, { alphabet: "base64url" })` と `u8.toBase64({ alphabet: "base64url", omitPadding: true })`（および `PublicKeyCredential.parseCreationOptionsFromJSON` 等）を使えば、**ランタイム依存ゼロの原則を守ったまま数行で実装できる**。
   - `@wcstack/midi` の [MidiCore.ts](../packages/midi/src/core/MidiCore.ts#L251-L259) `send()` でも `Uint8Array.fromHex()` により 16 進文字列（SysEx `"f07e7f0601f7"` 等）を受け付ければ、スクリプトで `Uint8Array` を組まずにマークアップや JSON state から直接送信できる。

---

## 3. 優先度【中】：適材適所で効く機能

| 機能（仕様版） | リポジトリ内の具体的な該当箇所 | 評価・方針 |
|---|---|---|
| **`Promise.withResolvers()`**<br>*(ES2024 — Node 22 対応済)* | [DefinedCore.ts](../packages/defined/src/core/DefinedCore.ts#L77-L78), [Defined.ts](../packages/defined/src/components/Defined.ts#L220-L224), [RouteCore.ts](../packages/router/src/core/RouteCore.ts#L312-L314), [Router.ts](../packages/router/src/components/Router.ts#L177-L192), [ViewTransitionCore.ts](../packages/view-transition/src/core/ViewTransitionCore.ts#L279-L295), [Fetch.ts](../packages/fetch/src/components/Fetch.ts#L583-L587), [Camera.ts](../packages/camera/src/components/Camera.ts#L338-L340), [Midi.ts](../packages/midi/src/components/Midi.ts#L220-L222)、および `__tests__/` の deferred | I/O Shell・Router・ViewTransition・テストで `_resolve*` の nullable フィールドや executor のネストを削減できる。**`@wcstack/state` core は +21 B gzip のため対象外**。 |
| **`RegExp.escape()`**<br>*(ES2025 — Node 24+)* | 手書き `.replace(/[.*+?^${}()\|[\]\\]/g, '\\$&')` の **計 14 か所**：[RouteCore.ts](../packages/router/src/core/RouteCore.ts#L292)（#694 の `/c++` 修正）、state 後付け 3 か所（[diagnostics.ts](../packages/state/src/features/diagnostics.ts#L1304), [recursion.ts](../packages/state/src/recursion/recursion.ts#L50), [component.ts](../packages/state/src/scopes/component.ts#L161)）、`vscode-wcs` 内 10 か所（[forContext.ts](../packages/vscode-wcs/src/service/forContext.ts#L23) 等） | 先頭英数字や文字クラス内記号（`-` 等）も含めて安全にエスケープできる。Node 22 の間は `RegExp.escape ?? fallback` に寄せ、Node 24 移行時にフォールバックを外す。 |
| **`Promise.try()`**<br>*(ES2025 — Node 24+)* | [ViewTransitionCore.ts](../packages/view-transition/src/core/ViewTransitionCore.ts#L371-L378) の `_applyNow(mutate)` | 現在のターンで `mutate()` を**同期実行**しつつ同期例外を rejected Promise に畳む `_applyNow` と 1 対 1 で一致する。5.0 の `wc-bindable` A3（[v5-direction-2026-11.md](./v5-direction-2026-11.md) §8.7）の周辺整理でも候補になる。 |
| **`Error.isError()`**<br>*(ES2026 — Node 24+)* | `instanceof Error` の **計 19 か所**：[RenderCore.ts](../packages/server/src/RenderCore.ts#L62), [ViewTransitionCore.ts](../packages/view-transition/src/core/ViewTransitionCore.ts#L41), [StorageCore.ts](../packages/storage/src/core/StorageCore.ts#L202), [WorkerCore.ts](../packages/worker/src/core/WorkerCore.ts#L399), [element.ts](../packages/state/src/element.ts#L40), [typeErasure.ts](../packages/vscode-wcs/src/service/typeErasure.ts#L44) 等 | SSR（Node × `happy-dom` Window）・`<iframe>`・VM 境界を跨ぐ `Error` / `DOMException` で `instanceof Error` が偽になる問題を防ぐ。`Error.isError?.(e) ?? e instanceof Error` で段階導入できる。 |
| **`Temporal` ＆ `Intl.DurationFormat`**<br>*(Stage 4 / ECMA-402)* | [formats.ts](../packages/state/src/filters/formats.ts#L270-L319)（`date`, `time`, `datetime` フィルタ） | 現状は `!(value instanceof Date)` で例外を投げるため、SSR のタイムゾーンずれ対策として有効な `Temporal.PlainDate` / `ZonedDateTime` / `Instant` を渡せない。`formats` 後付け側でダックタイピングにより `toLocaleString` 委譲を許せば、`Temporal` 依存ゼロ・Safari 安定版前でも透過的に扱える。 |
| **`Map` / `WeakMap` `getOrInsertComputed`**<br>*(ES2026 — Node 26+)* | [input-attribute.ts](../protocol/input-attribute.ts#L17-L28)（各 I/O ノードへ配布される 2 段キャッシュ）、[dom.ts](../packages/signals/src/dom.ts#L185-L196)、[AudioGraphCore.ts](../packages/audio/src/core/AudioGraphCore.ts#L457-L460)、[builders.ts](../packages/audio/src/core/builders.ts#L73-L84)、[Head.ts](../packages/router/src/components/Head.ts#L107-L125) | 可読性の改善幅は大きいが、Safari 26.2+ / Chrome 145+ / Node 26+ と要求環境が最新のため、公開ブラウザバンドルへの投入は 1 世代待つのが安全（**`@wcstack/state` core は +18 B gzip のため対象外**）。 |
| **`ArrayBuffer#transfer()` ＆ `Array.fromAsync()`**<br>*(ES2024 / ES2026 — Node 22 対応済)* | [worker.js](../examples/counter-assist/public/js/import/worker.js#L21-L35)（`class Grow` の倍増 TypedArray）、および非同期ストリームのテスト | Worker 内の TypedArray 伸長で `buffer.transfer(byteLength * 2)` を使えば再確保時の 2 倍ピークメモリを避けられる。`Array.fromAsync` は `streamResource` / `$stream` のテスト回収を 1 行にできる。 |

---

## 4. 見送る機能（非目標の確認）

- **`Float16Array`（ES2025）**: `@wcstack/audio`（[builders.ts](../packages/audio/src/core/builders.ts#L59-L69), [limiter.ts](../packages/audio/src/core/limiter.ts#L45-L53)）が渡す Web Audio API（`WaveShaperNode.curve`・`AudioBuffer`）は仕様上 `Float32Array` 固定であり置換できない。
- **`Atomics.waitAsync`（ES2024）**: `@wcstack/worker` は `postMessage` + `Transferable[]` で設計されている。`SharedArrayBuffer` を前提にすると配信サーバーに COOP / COEP ヘッダを要求することになり、wcstack の zero-config 原則に反する。
- **`Math.sumPrecise`（ES2026）**: 浮動小数点配列の総和向けであり、`<wcs-raf>` の累積時間（`elapsed`）のドリフト対策には `<wcs-timer>` と同じ起点タイムスタンプ差分方式（O(1)）の方が適する。

---

## 5. 推奨する段階的ロードマップ

### 第 1 段階 — 今すぐ着手可能（Node 22 + 現行 Baseline ブラウザ内で完結、`state` core 0 B）

1. **`vscode-wcs` / `@wcstack/lint`**：[scriptAst.ts](../packages/vscode-wcs/src/service/scriptAst.ts#L1152-L1196) の `findRowFieldReads` に `Object.groupBy` / `Map.groupBy` と Iterator Helpers（`.values()`, `Iterator.from()`, `.take()`, `.drop()`）を追加し、`wcs/getter-row-field-read` の取りこぼしを塞ぐ。
2. **Explicit Resource Management 対応**：`@wcstack/testing`・`@wcstack/signals` の各ハンドル・各 `XxxCore` に `Symbol.dispose`（`installDom` には `Symbol.asyncDispose`）をガード付きで追加する（非破壊・5.x の minor でも導入可能）。
3. **`Set` 新メソッドとガード読込の安全性修正**：`MidiCore`・`router`・`vscode-wcs` の手動集合差分を `Set.prototype.difference` / `union` に置き換え、[loadGuardHandler.ts](../packages/router/src/loadGuardHandler.ts#L78) の `String.fromCodePoint(...u8)` を `toBase64?.()` ＋スタック安全なフォールバックに直す。あわせて Router / I/O Shell やテストで `Promise.withResolvers` を活用する。
4. **文書・診断案内**：`collection-mutation` に対する不変 `Set` 更新パターン（`union` / `difference` / `symmetricDifference`）を整理する。

### 第 2 段階 — CI の Node 24 LTS 移行に合わせるもの

1. 14 か所の正規表現エスケープを `RegExp.escape` に統一する。
2. `ViewTransitionCore._applyNow` を `Promise.try` に置き換える。
3. SSR・Worker・iframe・VS Code 拡張境界のエラー判定に `Error.isError` を導入する。
4. `@wcstack/state` の `formats` 後付け（[formats.ts](../packages/state/src/filters/formats.ts#L270-L319)）で `Temporal` オブジェクトをダックタイピングで受け付ける。
5. `@wcstack/server`（[render.ts](../packages/server/src/render.ts#L372-L553)）の `renderToString` に、ベストエフォート後始末の契約を保った形で `await using` / `AsyncDisposableStack` を検討する。

### 第 3 段階 — ES2026 Baseline 定着後・新規パッケージ作成時

1. `@wcstack/webauthn` 実装時に `Uint8Array.fromBase64` / `toBase64`（`alphabet: "base64url"`）を標準採用し、`@wcstack/midi` の 16 進 SysEx 文字列入力に `Uint8Array.fromHex` を使う。
2. Safari 26.2+ / Chrome 145+ / Node 26+ がサポート基準に入った段階で、`protocol/input-attribute.ts`・`signals`・`router`・`audio` の 2 段キャッシュを `getOrInsertComputed` に置き換える（`@wcstack/state` core は引き続き実測なしには触らない）。

---

## 6. v5 への取り込み（2026-12-01 の決定）

5.0 は「目録の、設計で消す破壊的な項目で作り、機能は足さない」と決まっている（[v5-direction-2026-11.md](./v5-direction-2026-11.md) §1・§8 の 1）。4.x は 4.34 で締め、main は patch だけなので、破壊的でない修正の行き先は release/5.0 か 5.x になる。著者の決定（v5-direction §8 の 19）:

- **Node の下限**: Node で走るパッケージ（`@wcstack/server`・`@wcstack/lint`・`@wcstack/typescript`・`@wcstack/testing`）は 5.0 で Node 22 以降を宣言する（`engines`。[migration-v5.ja.md](./migration-v5.ja.md#node-22)）。これらのパッケージは §1.1 の第 1 層の API のうち Node 22 にあるものを使ってよい。ブラウザ向けのパッケージの下限は決めていない（state のビルドは es2022 のまま）。
- **5.0 に入れたもの**（破壊的でない）:
  1. §2.4 の 1: router のガード読込の `data:` URL の経路で、バイト列を分けて文字列にする（`toBase64` は使わない — Node 22 と今のブラウザで同じ道）。
  2. §2.2 の 1: lint の `wcs/getter-untracked-read`（一覧の形）が、一覧を渡した `Object.groupBy` / `Map.groupBy` / `Array.from` と、行のイテレータのメソッド（`values()`・`Iterator.from()`・`take`・`drop`・`toArray`）を読む。
  3. §2.1 の 3: state の README に「Set と Map」の節を足し、どこでも動く `new Set([...s, id])` と、新しい `Set` を返す ES2025 のメソッド（`union` / `difference` / `symmetricDifference`）を並べた。目録の `collection-mutation` の直し方にも足した。
- **5.x の minor に回すもの**（機能の追加）: §2.3 の `[Symbol.dispose]` / `[Symbol.asyncDispose]` の付与、§3 の `Temporal` の受け付け、§2.4 の 2（WebAuthn・MIDI の 16 進）。
- **しないもの**: state core での置換（§1.2）。ブラウザ向けのコードで、読みやすさのためだけに ES2024 以降の API へ置き換えること — 下限を上げるか、フォールバックを二重に持つことになる。4.x の慣例は「新しい API は、振る舞いが良くなるところで、フォールバック付きで使う」（`moveBefore()`・Navigation API）。

検討の後に分かったこと:

- §1.2 の数値は委譲の変更より前の木のもの。5.0 の作業の後、`core.min.js` は 20,180 B（上限まで 300 B）。原則は変わらない。
- §1.1 の第 1 層の `Symbol.dispose` / `Symbol.asyncDispose` と Iterator helpers は、Safari の安定版での搭載が遅く（Iterator helpers は Safari 18.4 から）、Baseline の「広く使える」段階に届いていない。§2.3 のガード付きの扱いが正しい。
- §2.1 の 1 の MidiCore は、`for...of` の途中で今の要素を `delete` しているが、仕様どおり安全（Set の反復は削除に耐える）。バグではなく読みやすさの話。
