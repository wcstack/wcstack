# @wcstack/defined

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/defined` は wcstack エコシステム向けのヘッドレスなカスタム要素 readiness コンポーネントです。

視覚的な UI ウィジェットではありません。
`@wcstack/permission` がブラウザの許可状態をリアクティブな state に変えるのと同じように、「これらのカスタム要素はもう登録されたか?」をリアクティブな state に変える **非同期プリミティブノード** です。

`@wcstack/state` と組み合わせると、`<wcs-defined>` はパス契約で直接バインドできます:

- **入力サーフェス**: `tags`、`mode`、`timeout`
- **出力 state サーフェス**: `defined`、`pending`、`missing`、`count`、`total`、`error`

これにより、readiness に応じた UI（ロードゲート・スケルトン・遅延ロード失敗フォールバック）を、UI 層で `customElements.whenDefined()` チェーンや timeout の配線を書かずに、HTML 上で宣言的に表現できます。

`@wcstack/defined` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います:

- **Core**（`DefinedCore`）が各タグの `whenDefined()` を待ち、`mode` で集約し、timeout を駆動
- **Shell**（`<wcs-defined>`）がその state を DOM 属性とライフサイクルに接続
- **Binding Contract**（`static wcBindable`）が観測可能な `properties` を宣言（そして意図的に **コマンドを持たない**）

## なぜ存在するか — そして CSS `:defined` で足りないのか

未定義要素の FOUC は、CSS が宣言的かつゼロ JS で既に解決しています:

```css
my-widget:not(:defined) { visibility: hidden; }
```

つまり、未アップグレード要素を隠すだけなら **CSS を使えばよく**、本パッケージは不要です。`<wcs-defined>` は `:defined` にできないことで存在価値を持ちます:

- **timeout による失敗検出。** 動的 import（例: `@wcstack/autoloader`）で読み込まれるカスタム要素のモジュールがロード失敗すると、`whenDefined()` は *永久に* 未解決のままになります。CSS は隠し続けることしかできません。`timeout` があれば当該タグは `missing` に落ち、ロード失敗が観測可能な state（`missing.length > 0`）になり、本物のエラー表示を出せます。
- **複数タグの集約。** *すべて*（`mode="all"`）または *いずれか*（`mode="any"`）を 1 要素で待てます。
- **readiness を reactive state として。** 条件レンダリング・ゲート・進捗（`count` / `total`）を駆動でき、スタイリングだけに留まりません。

`<wcs-defined>` は一方向の **要素 → state** 監視ノードです。登録を *観測する* だけで、何かを *定義する* ことはありません。`<wcs-permission>` と同様に **コマンドを一切持たず**、command-token は適用されず event-token のみが成立します。シグナルは **単調（monotonic）**（一度定義されたタグは定義済みのまま）で、state は終端的です。すべてのタグが解決するか、`timeout` が経過した時点で確定します。

> **autoloader のコンパニオン。** 実アプリでは監視対象タグは Import Map + `@wcstack/autoloader`（`@components/` プレフィックス）由来です。`<wcs-defined>` は、それら遅延 import されたコンポーネントがいつ準備できたか — そして timeout 経由で、いつ 1 つが届かなかったか — を知る手段です。

## インストール

```bash
npm install @wcstack/defined
```

## クイックスタート

### 1. readiness で UI をゲートする

```html
<script type="module" src="https://esm.run/@wcstack/defined/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default { ready: false };
  </script>
</wcs-state>

<wcs-defined tags="my-chart,my-grid" data-wcs="defined: ready"></wcs-defined>

<div data-wcs="hidden: ready">コンポーネントを読み込み中…</div>
<div data-wcs="hidden: ready|not"><my-chart></my-chart><my-grid></my-grid></div>
```

### 2. `timeout` でロード失敗を検出する

```html
<wcs-state>
  <script type="module">
    export default {
      ready: false,
      missing: [],
      get hasFailed() { return this.missing.length > 0; },
    };
  </script>
</wcs-state>

<!-- 5 秒以内に登録されなければ `missing` へ移る。 -->
<wcs-defined tags="my-chart" timeout="5000"
  data-wcs="defined: ready; missing: missing"></wcs-defined>

<div data-wcs="hidden: hasFailed">…スピナー / 本体…</div>
<div data-wcs="hidden: hasFailed|not">コンポーネントの読み込みに失敗しました。リロードしてください。</div>
```

### 3. `mode` と進捗

```html
<wcs-state>
  <script type="module">
    export default {
      anyReady: false, loaded: 0, total: 0,
      get progress() { return `${this.loaded} / ${this.total}`; },
    };
  </script>
</wcs-state>

<!-- mode="any": 最初のタグが登録された瞬間に defined が true になる。 -->
<wcs-defined tags="a-card,b-card,c-card" mode="any"
  data-wcs="defined: anyReady; count: loaded; total: total"></wcs-defined>

<span data-wcs="textContent: progress"></span>
```

完全なデモは `examples/defined-loader` を参照（readiness ゲート + timeout 失敗 + 遅延昇格）。

## 属性 / 入力

| 属性      | 型     | 既定           | 説明                                                                                       |
| --------- | ------ | -------------- | ------------------------------------------------------------------------------------------ |
| `tags`    | string | `""`           | 監視するカスタム要素タグ名（カンマ区切り）。必須 — 空だと `error = "no tags specified"` になる。 |
| `mode`    | string | `"all"`        | `"all"` → 全タグ登録で `defined` が true。`"any"` → 最初の 1 つで true。                      |
| `timeout` | number | `0`（無制限）  | ミリ秒。経過後、未解決タグは `missing`（ロード失敗）へ移る。`0`/未指定なら無限に待つ。         |

接続中に属性（またはプロパティ）を変えると、新しい設定で見張り直します（後述）。

**`null` と `undefined`。** 入力（`tags`・`mode`・`timeout`）はどれも属性に対応し、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0（未リリース）から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。

## 観測可能なプロパティ（出力）

| プロパティ | イベント            | 説明                                                                       |
| --------- | ------------------- | -------------------------------------------------------------------------- |
| `defined` | `wcs-defined:change` | `mode` に応じた集約 readiness（`all` なら `count === total`、`any` なら `count >= 1`）。 |
| `pending` | `wcs-defined:change` | まだ登録待ちのタグ（timeout 前）。                                          |
| `missing` | `wcs-defined:change` | timeout 切れ、または定義不能（不正名）のタグ = ロード失敗。                 |
| `count`   | `wcs-defined:change` | これまでに登録されたタグ数。                                               |
| `total`   | `wcs-defined:change` | 監視中のタグ総数。                                                         |
| `error`   | `wcs-defined:change` | 設定ミス / 不正名の人間可読メッセージ。無ければ `null`。                    |

6 つすべては単一の `wcs-defined:change` イベントから派生し、`detail` は完全なスナップショットです。各 dispatch 時に不変条件 **`total === count + pending.length + missing.length`** が成立します。`pending` と `missing` は未定義タグを timeout で分割した排他パーティションです。

## コマンド

**なし。** タグを「定義する」命令的操作は存在せず、観測のみです。`<wcs-defined>` は純粋な監視ノード（event-token のみ）です。

## `:state()` による CSS スタイリング

`<wcs-defined>` は 2 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `defined` | `wcs-defined:change` が `detail.defined === true` で発火（`false` でクリア） |
| `error` | `wcs-defined:change` が非 `null` の `detail.error` で発火（`null` でクリア） |

`pending` / `missing` / `count` / `total` は反映**しません** — boolean ではなく、
カウント系の値は設計上 `:state()` 反映の対象外です（`docs/custom-state-reflection-design.ja.md` §3.2 参照）。

```css
wcs-defined:state(defined) ~ .content  { display: block; }
wcs-defined:state(defined) ~ .skeleton { display: none; } /* デフォルト */

form:has(wcs-defined:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-defined>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-defined:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["defined"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-defined` / `data-wcs-state-error` 属性にミラーします。
  Elements パネルを開いておけば、トグルのたびにハイライトされます:

  ```html
  <wcs-defined tags="my-chart,my-grid" debug-states></wcs-defined>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## 注意と制限

- **4.8 から、見張りは接続の 1 マイクロタスク後に始まる**（`tags` / `mode` / `timeout` の変化の後も）。そのときの入力で見張る（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）。`@wcstack/router` はパラメータだけの遷移でルートの要素を入れ直し、`@wcstack/state` が次のルートの入力を書くのはその後。`connectedCallbackPromise` はその見張りとともに決まる。
- **単調かつ終端的。** `whenDefined()` は揺れ戻りません。一度定義されたタグは定義済みのままです。state は全タグ解決か `timeout` 発火で確定します。timeout 後に *遅れて* 登録されたタグは `missing` から `count` へ昇格します（よって `defined` は後から true に転じうる）。
- **不正名はソフトに失敗する。** 有効なカスタム要素名でないタグ名（ハイフン無し等）は `whenDefined()` が reject され、`error` に記録され `missing` に入りますが、throw はされません。他の有効タグの監視は継続します（never-throw）。
- **`tags` / `mode` / `timeout` を変えると見張り直す。** 接続中の要素で属性 — またはそれを書くプロパティ。バインディングは要素の upgrade と接続の後にプロパティを書く — が変わると、今の見張りを破棄して新しい設定で始め直します。`pending` / `missing` / `count` / `total` / `defined` はやり直しになります（定義済みのタグはすぐに解決する）。同じ値の書き込みでは何もせず、切断中の変更は次の接続で読みます。（3.x は接続時にしか読まなかったので、バインドした `tags` は効きませんでした。）
- **再接続で再監視。** 要素を取り外して再挿入すると `connectedCallback` が再実行されます。切断時に実行中だった監視は無効化されるため、高速な切断→再接続で stale なコールバックが漏れることはありません。
- **SSR（`@wcstack/server`）。** `static hasConnectedCallbackPromise = true` を宣言し `connectedCallbackPromise` を公開するため、サーバレンダラはスナップショット前に readiness を待ちます。**SSR では `timeout` を指定すること** — 指定しないと未解決タグで promise が永久に未解決になります。永久未解決のリスクが最も顕在化するのは「SSR + autoloader 由来タグ + `timeout="0"`（または未指定）」の組合せです。この場合、起こらないかもしれない登録を待ってレンダーがハングします。SSR と autoloader タグを併用するときは必ず有限の `timeout` を付けてください。
- **配列ゲッターは毎回コピーを返す。** `pending` / `missing`（およびイベント `detail` の配列）は読み取り・dispatch のたびに新しい配列です。外部からの変更で内部状態が壊れない一方、読み取り間で参照が同一であることに依存しないでください（同一性ではなく内容で比較すること）。

## ヘッドレス利用（`DefinedCore`）

Core は DOM に依存せず、`@wc-bindable/core` の `bind()` で直接利用できます:

```typescript
import { DefinedCore } from "@wcstack/defined";

const gate = new DefinedCore(["my-chart", "my-grid"], "all", 3000);
gate.addEventListener("wcs-defined:change", (e) => {
  const snap = (e as CustomEvent).detail;
  console.log(snap.defined, snap.count, snap.total, snap.missing);
});

await gate.ready;        // 全タグ解決、または timeout 発火
console.log(gate.defined, gate.missing);

// 終了時:
gate.dispose();          // timeout をクリアし監視を停止
```

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## ライセンス

MIT
