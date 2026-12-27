# @wcstack/scroll

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/scroll` は、要素やページのスクロール位置を state に渡し、動かします。`<wcs-scroll>` 自身は何も表示しません。

5.1（未リリース）から。

```html
<script type="module" src="https://esm.run/@wcstack/scroll/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      left: 0,
      today: 40,
      dayWidth: 18,
      get width() { return `${this.dayWidth * 365}px`; },
      $commandTokens: ["scrollTo"],
      showToday() { this.$command.scrollTo.emit(this.today * this.dayWidth, null); },
    };
  </script>
</wcs-state>

<div id="chart" style="overflow: auto">
  <div style="height: 200px" data-wcs="style.width: width"></div>
</div>
<wcs-scroll target="#chart" data-wcs="left: left; command.moveTo: $command.scrollTo"></wcs-scroll>

<button data-wcs="onclick: showToday">今日へ</button>
<p data-wcs="textContent: left"></p>
```

位置は出力で、動かすのはコマンドです。双方向の値にはしていません。人のスクロールと state の書き込みが、互いを書き直してしまうからです。

## インストール

```bash
npm install @wcstack/scroll
```

## 入力

| 属性 | プロパティ | 説明 |
|---|---|---|
| `target` | `target` | スクロールするもの（下の表） |

| `target` | 追うもの |
|---|---|
| 省略 | 中の最初の要素。`<wcs-scroll>` は箱を作りません（`display: contents`） |
| `"#chart"` などのセレクタ | 同じ文書か shadow root の中で、最初に合う要素 |
| `"self"` | ブロックとしての `<wcs-scroll>` 自身。大きさと `overflow: auto` を付けてください |
| `"page"` | ページ |

変更はマイクロタスクで効きます。その前に出したコマンドも、新しい相手に届きます。

## 出力

どちらも、1 つのイベント `wcs-scroll:change` から出ます。`detail` は `{ left, top }` です。

| プロパティ | 型 | 説明 |
|---|---|---|
| `left` | `number` | `scrollLeft`。右から左に書く要素では、ブラウザと同じく負になります |
| `top` | `number` | `scrollTop` |

ブラウザがスクロールを知らせるのは 1 フレームに 1 回なので、間引きは要りません。コマンドで動かしたときは、新しい位置をその場で知らせます。

## コマンド

| コマンド | 説明 |
|---|---|
| `moveTo(left, top)` | その位置へ動かす。`null` を渡した向きと、省いた向きは動きません |
| `moveBy(x, y)` | 差分で動かす。**1px 未満は、次の呼び出しへ持ち越します** |
| `observe()` | 相手を探し直す（[後述](#後から現れる相手)） |

どちらも、ページの CSS に `scroll-behavior: smooth` があっても、すぐに動かします。

`moveBy` が端数を持ち越すのは、1px 未満の `scrollBy()` が、ブラウザによって捨てられたり切り上げられたりするためです。`scrollBy(0.4, 0)` を 100 回呼ぶと、Firefox では 40px 動き、Chromium と WebKit ではまったく動きません。フレームの時間から求めた距離は、リフレッシュレートの高い画面でこの小ささになります。

## 使い方の例

### 画面の近くの行だけを描く

```html
<wcs-state>
  <script type="module">
    const ROW = 24, COUNT = 40;
    export default {
      top: 0,
      items: Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `${i} 行目` })),
      get first() { return Math.max(0, Math.floor(this.top / ROW) - 5); },
      get shown() { return this.items.slice(this.first, this.first + COUNT); },
      get offset() { return `${this.first * ROW}px`; },
      get height() { return `${this.items.length * ROW}px`; },
    };
  </script>
</wcs-state>

<wcs-scroll data-wcs="top: top">
  <div style="height: 600px; overflow: auto">
    <div style="box-sizing: border-box" data-wcs="style.height: height; style.paddingTop: offset">
      <template data-wcs="for: shown"><div style="height: 24px" data-wcs="textContent: .name"></div></template>
    </div>
  </div>
</wcs-scroll>
```

このような一覧にほかに要ることは、[長い一覧 §4](../../docs/long-lists.ja.md#4-画面の近くの行だけを描く) にあります。

### 中身の大きさが変わっても、同じ場所を保つ

中身が新しい大きさになるのは、更新が画面に出たときです。[`$afterRender`](../state/README.ja.md#afterrender--この更新が画面に出た後に-1-回) の中で動かしてください。

```javascript
zoomIn() {
  const day = this.left / this.dayWidth;
  this.dayWidth *= 2;
  this.$afterRender(() => this.$command.scrollTo.emit(day * this.dayWidth, null));
},
```

### 後から現れる相手

`<wcs-scroll>` は、接続したときに相手を探します。`if:` が後から描いた相手や、描き直した相手は、次の `moveTo` / `moveBy` が見つけます。それまでのスクロールは追いません。`<wcs-scroll>` を相手と同じ `if:` の中に置くか、相手が現れたところで `observe()` を呼んでください。

### ドラッグ中に端でスクロールする

`<wcs-pointer-drag>` と組みます: [その README](../pointer-drag/README.ja.md#端でスクロールする)。

## 注意

- **スクロールに合わせて要素を動かす**には、`position: sticky` か CSS のスクロール駆動アニメーションを使ってください。位置が state に届くのはブラウザがスクロールした後なので、そこから置いた要素は 1 フレーム遅れます。
- **端に来たか**は、端に置いた要素と `<wcs-intersect>` で分かります。
- **サーバー描画**（`@wcstack/server`）: スクロールは無く、どちらも `0` です。

## ヘッドレスで使う（`ScrollCore`）

```typescript
import { ScrollCore } from "@wcstack/scroll";

const scroll = new ScrollCore();
scroll.addEventListener("wcs-scroll:change", (e) => console.log((e as CustomEvent).detail));
scroll.observe(document.querySelector("#chart")!);
scroll.moveTo(400, null);

scroll.dispose();
```

`new ScrollCore(target?)` は、イベントを `target` に送ります（省けば自分に）。`observe(element, source?)` は `element` を追います。`source` は `scroll` イベントを送るもので、ページなら `observe(document.scrollingElement!, document)` です。

## ライセンス

MIT
