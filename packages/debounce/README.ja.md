# @wcstack/debounce

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/debounce` は wcstack エコシステム向けのヘッドレスな debounce / throttle コンポーネントです。

これは見た目を持つ UI ウィジェットではありません。
ノイズの多いシグナルの連打を、静止後の1回の発火に集約する **非同期プリミティブノード** です（`@wcstack/timer` が時間経過をリアクティブな状態にするのと同じ発想）。

1つのエンジンの上に2つのカスタム要素を提供します。

- `<wcs-debounce>` — シグナルが `wait` ms 静止したら1回発火。
- `<wcs-throttle>` — 最大で `wait` ms に1回発火（`maxWait === wait`・leading 既定 on の debounce）。

[CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います。

- **Core**（`DebounceCore`）が lodash の debounce アルゴリズム（`leading` / `trailing` / `maxWait`）を移植し、結果をイベントで公開。
- **Shell**（`<wcs-debounce>` / `<wcs-throttle>`）が DOM 属性・ライフサイクル・宣言的コマンドへ接続。
- **Binding Contract**（`static wcBindable`）が観測可能な `properties`・書き込み可能な `inputs`・呼び出し可能な `commands` を宣言。

## 2つのサーフェス

本質は「シグナルのデバウンス」です。シグナルは **値** を運ぶか、**引数付きのパルス** かのどちらかなので、サーフェスは2つあります（1要素につき片方を使う）。

### 値サーフェス — `source` → `value`

`source` に書き込むと、静止後にデバウンス済みの値が `value` プロパティ（イベント `wcs-debounce:settled`）で公開されます。`source: src; value: debounced` と配線すると `value` が state に書き戻ります。

### シグナルサーフェス — `trigger(...args)` → `fired`

`trigger` コマンドを連打すると、静止後に `wcs-debounce:fired` イベント1発が最後の args を載せて発火します。state は一過性のパルスを値として読めないため、中継にはトークンを使います。

```
source →(command-token)→ debounce.trigger →[coalesce]→ fired →(event-token)→ state → target.method
```

state は [command-token プロトコル](../state/)（`command.trigger: $command.X`）で入口を撃ち、[event-token プロトコル](../state/)（`eventToken.fired: Y`）で集約された1発を受け、本来のメソッドへ再配線します。

> 1つの要素インスタンスは **片方** のサーフェス専用です。同じ要素で `source` と `trigger` を両方駆動すると、最後にスケジュールされたシグナルが勝ちます（lodash の last-args セマンティクス）。

## インストール

```bash
npm install @wcstack/debounce
```

## クイックスタート

### 1. 入力値のデバウンス

```html
<script type="module" src="https://esm.run/@wcstack/debounce/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default { query: "", debouncedQuery: null }; // 最初に確定するまで、要素は null を書く
  </script>
</wcs-state>

<input data-wcs="value: query">
<wcs-debounce wait="300" data-wcs="source: query; value: debouncedQuery"></wcs-debounce>
<p>検索: {{ debouncedQuery }}</p>
```

### 2. メソッド呼び出しのデバウンス（シグナルサーフェス）

```html
<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["search"],
      $eventTokens: ["searchSettled"],
      results: [],
      onSearchInput(e) {
        // Event ではなく検索文字列を載せる。`oninput:` から直接 command を発火すると
        // 第1引数は Event になり、`<wcs-debounce>` は args をそのまま保持する。
        this.$command.search.emit(e.target.value);
      },
      $on: {
        searchSettled: (state, event) => {
          const [q] = event.detail.args; // 最後のキー入力から 300ms 後に1回だけ
          state.results = doSearch(q);
        }
      }
    };
  </script>
</wcs-state>

<input data-wcs="oninput: onSearchInput">
<wcs-debounce
  wait="300"
  data-wcs="command.trigger: $command.search; eventToken.fired: searchSettled">
</wcs-debounce>
```

### 3. 高頻度な値ストリームのスロットル

```html
<wcs-throttle wait="100" data-wcs="source: scrollY; value: throttledScrollY"></wcs-throttle>
```

`<wcs-throttle>` は既定で leading（即時発火し、以後は最大 `wait` ms に1回）。

## 属性 / Inputs

| 属性          | 型      | 既定 (`<wcs-debounce>`) | 既定 (`<wcs-throttle>`) | 説明 |
| ------------- | ------- | ----------------------- | ----------------------- | ---- |
| `wait`        | number  | `250`                   | `250`                   | 静止期間 (ms)。不正・負・非数値は既定値にフォールバック。 |
| `leading`     | boolean | off                     | **on**（`no-leading` で無効化） | バースト先頭で発火。`<wcs-throttle>` の `leading` プロパティは `no-leading` を読み書きする。 |
| `no-trailing` | boolean | off（trailing 有効）    | off（trailing 有効）    | 末尾発火を無効化。 |
| `max-wait`    | number  | なし                    | `wait`                  | 連続入力中でも最大 `max-wait` ms ごとに発火を強制。`>= wait` にクランプ。 |
| `source`      | any     | —                       | —                       | 値サーフェスの入力。デバウンス結果は `value` に返る。 |

**`null` と `undefined`。** 属性に対応する入力（`wait`・`leading`・`trailing`・`maxWait`）は、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります（属性が反転した `no-trailing` である `trailing` と、属性が `no-leading` である `<wcs-throttle>` の `leading` は on に戻ります）。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0（未リリース）から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。`source` は属性に対応しません。`null` も `undefined` もほかと同じ値として、デバウンスして `value` に届けます。

## 観測可能プロパティ（outputs）

| プロパティ | イベント                       | 説明                                       |
| ---------- | ------------------------------ | ------------------------------------------ |
| `value`    | `wcs-debounce:settled`         | 最後の `source` 書き込みのデバウンス済み値。最初に確定するまでは `null`。 |
| `fired`    | `wcs-debounce:fired`           | 最後の `trigger()` パルスの集約 args。       |
| `pending`  | `wcs-debounce:pending-changed` | デバウンス進行中は `true`。                  |

`<wcs-throttle>` は同じ形を `wcs-throttle:*` 名前空間で公開します。

**`value` の初期値は `null`**（4.26 から。4.25 までは `undefined`）。`value` は出力だけのメンバーなので、`@wcstack/state` のバインディング（`value: debouncedQuery`）は付いたときに要素から値を読みます。state に宣言した初期値は、最初に確定するまでのあいだ `null` に置き換わります。`null` で宣言し（`debouncedQuery: null`）、`null` を「まだ何も確定していない」として扱ってください: `""` と宣言した state は読み込み時に `null` になり、その `$watch` は `null` で動きます。4.25 までは `undefined` を書いたので、`null` と宣言しても `$watch` が `undefined` で動きました。`cancel`・`flush`・切断は、最後に確定した値を変えません。`source` に `undefined` を書いた場合は、その `undefined` が確定します（`source` は与えられた値をそのまま運びます）。

## コマンド

| コマンド  | 説明                                                       |
| --------- | ---------------------------------------------------------- |
| `trigger` | シグナルサーフェスの入口。`...args` を載せてパルスを集約。  |
| `cancel`  | 保留中の発火を捨てる（getter は前回値を保持）。            |
| `flush`   | 保留中のペイロードを即発火（保留がなければ no-op）。       |

## `:state()` による CSS スタイリング

`<wcs-debounce>` / `<wcs-throttle>` は 1 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `pending` | `wcs-debounce:pending-changed` が `true` で発火（`false` でクリア） |

`<wcs-throttle>` も同じ `pending` ステートを、自身の `wcs-throttle:pending-changed`
イベントから反映します（`Debounce` 基底クラスを共有しますが、イベント名前空間 —
ひいては配線先 — はインスタンス自身の `eventPrefix` を追跡します）。

```css
.spinner { display: none; }                                /* デフォルト */
wcs-debounce:state(pending) ~ .spinner { display: block; } /* デバウンス中 */

wcs-throttle:state(pending) ~ .indicator { opacity: 1; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-debounce>` / `<wcs-throttle>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこのステートは乗りません。ハイドレーション前の見た目を
制御したい場合は、代わりに `wcs-debounce:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["pending"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-pending` 属性にミラーします。Elements パネルを開いておけば、
  トグルのたびにハイライトされます:

  ```html
  <wcs-debounce wait="300" debug-states></wcs-debounce>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## 任意の DOM トリガー

`config.autoTrigger` が有効（既定）なら、`data-debouncetarget="<id>"` を持つ要素のクリックで、参照先の `<wcs-debounce>` / `<wcs-throttle>` に対し集約済みの `trigger()` を1発撃ちます（クリックの既定動作は抑制）。

## ヘッドレス利用（`DebounceCore`）

Core は DOM 非依存で、`@wc-bindable/core` の `bind()` から直接利用できます。

```typescript
import { DebounceCore } from "@wcstack/debounce";

const core = new DebounceCore("wcs-debounce", undefined, { wait: 300 });
core.addEventListener("wcs-debounce:settled", (e) => {
  console.log((e as CustomEvent).detail.value);
});
core.setSource("a");
core.setSource("b"); // "b" だけが 300ms 後に settle
```

throttle は prefix と `maxWait === wait` を変えた同じエンジンです。

```typescript
const throttle = new DebounceCore("wcs-throttle", undefined, { wait: 100, leading: true, maxWait: 100 });
```

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## ライセンス

MIT
