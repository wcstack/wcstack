# @wcstack/pointer-drag

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/pointer-drag` は、マウス・指・ペンのドラッグを追い、何をつかんでどれだけ動かしたかを state に伝えます。`<wcs-pointer-drag>` は何も表示せず、何も動かしません。動かすのは state です。

ページの中のものを動かす、伸ばす、つなぐ操作のための要素です。ブラウザの Drag and Drop API（`draggable`、`dragstart`）とは別のものです。あちらは、ページの間でデータを運んだり、ファイルを受け取ったりします。

5.1（未リリース）から。

```html
<script type="module" src="https://esm.run/@wcstack/pointer-drag/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    const DAY = 20; // px
    export default {
      tasks: [{ id: "a", x: 2, n: 4 }, { id: "b", x: 8, n: 4 }],
      drag: null,
      selected: null,
      get rows() {
        return this.tasks.map((t) => {
          const x = t.id === this.drag?.id ? t.x + this.drag.days : t.x;
          return { id: t.id, left: `${x * DAY}px`, width: `${t.n * DAY}px` };
        });
      },
      select(event, index) { this.selected = this.tasks[index].id; },
      $eventTokens: ["dragStart", "dragMove", "dragEnd", "dragCancel"],
      $on: {
        dragStart(state, { detail }) { state.drag = { id: detail.data.id, days: 0 }; },
        dragMove(state, { detail }) { state.drag = { ...state.drag, days: Math.round(detail.dx / DAY) }; },
        dragEnd(state, { detail }) {
          const { id } = state.drag;
          const days = Math.round(detail.dx / DAY);
          state.drag = null;
          state.tasks = state.tasks.map((t) => (t.id === id ? { ...t, x: t.x + days } : t));
        },
        dragCancel(state) { state.drag = null; },
      },
    };
  </script>
</wcs-state>

<div id="chart" style="overflow: auto">
  <template data-wcs="for: rows">
    <div style="position: relative; height: 40px">
      <div class="bar" style="position: absolute; height: 30px; background: tomato"
        data-wcs="attr.data-id: .id; style.left: .left; style.width: .width; onclick: select"></div>
    </div>
  </template>
</div>
<wcs-pointer-drag target="#chart" handle=".bar"
  data-wcs="eventToken.start: dragStart; eventToken.move: dragMove; eventToken.end: dragEnd; eventToken.cancelled: dragCancel"></wcs-pointer-drag>
```

一覧に `<wcs-pointer-drag>` は 1 つで足ります。ハンドラに届くのは写しだけで、要素は渡しません。だから、`{ detail }` という素のオブジェクトを渡してテストできます。

## インストール

```bash
npm install @wcstack/pointer-drag
```

## 入力

| 属性 | プロパティ | 説明 |
|---|---|---|
| `target` | `target` | ドラッグを追う範囲（下の表） |
| `handle` | `handle` | その中で、つかめるもののセレクタ。省けば全体 |
| `drop` | `drop` | `over` が探すもののセレクタ。`target` の外にあってもかまいません |
| `threshold` | `threshold` | ドラッグとみなす移動量（px）。既定は `4` |

| `target` | 追うもの |
|---|---|
| 省略 | 中の最初の要素。`<wcs-pointer-drag>` は箱を作りません（`display: contents`） |
| `"#chart"` などのセレクタ | 同じ文書か shadow root の中で、最初に合う要素 |
| `"self"` | ブロックとしての `<wcs-pointer-drag>` 自身 |
| `"page"` | ページ |

相手は押すたびに探し直すので、後から描かれても、入れ替わってもかまいません。

## 出力

| プロパティ | 型 | 説明 |
|---|---|---|
| `dragging` | `boolean` | ドラッグ中か |
| `start` | イベント | ドラッグが始まった。`x` / `y` は、つかんだ位置 |
| `move` | イベント | ポインタが動いたか、その下がスクロールした |
| `end` | イベント | 離した |
| `cancelled` | イベント | 取り消した。最後に伝えた位置を運びます |

`start` の後には、`end` か `cancelled` のどちらかが必ず 1 回だけ来ます。イベントの名前は `wcs-pointer-drag:start` などと、`wcs-pointer-drag:dragging-changed` です。`detail` は次のとおりです。

| 名前 | 説明 |
|---|---|
| `data` | つかんだ要素の `data-*` 属性。どの行か、どの種類のつまみか（`data-kind="resize"` など）はここで分けます |
| `x` `y` | `target` の中身の中での位置。スクロールした分を含みます |
| `dx` `dy` | つかんだ位置からの差。スクロールした分を含みます |
| `over` | ポインタの下にある `drop` の要素の `data-*` 属性。無ければ `null`。つかんだ要素は、たいていポインタの下にあるので、透かして見ます |
| `inset` | `left` `top` `right` `bottom`。ポインタから、`target` の見えている各辺までの距離。外に出ると負です |
| `pointerType` | `"mouse"`、`"touch"`、`"pen"` |
| `altKey` `ctrlKey` `metaKey` `shiftKey` | ポインタのイベントのまま |

**確定には `end` の `detail` を使ってください。** 最後の `move` の値ではずれます。2 つの間にも、中身がスクロールすることがあるためです。

## コマンド

| コマンド | 説明 |
|---|---|
| `cancel()` | ドラッグを取り消す |

Escape キーでも取り消せます。ブラウザがポインタを取り上げたときと、`target` がページから消えたときも、取り消しになります。

## 引き受けること

- 動かさずに離せばクリックです。つかめる要素の `onclick:` はそのまま動きます。ドラッグの後にクリックは届きません。
- ポインタが `target` の外や、ウィンドウの外へ出ても追います。
- 2 本目の指、右ボタン、つかめる要素の中の入力欄では始まりません。
- つかめる要素を押しても、文字は選択されず、画像やリンクのブラウザ側のドラッグも始まりません。
- **タッチ**: つかめる要素に触れた指はドラッグになり、ほかの所ではふつうにスクロールします。そのための CSS は要りません。つかめる要素から一方向だけスクロールさせたいときは、その要素に `pan-y` などの `touch-action` を付けてください。要素はその指定に任せます。

## 使い方の例

### 端でスクロールする

[`<wcs-raf>`](../raf/README.ja.md) と [`<wcs-scroll>`](../scroll/README.ja.md) を組みます。ポインタが止まっていても、下の中身がスクロールすれば `move` が届くので、バーはついてきます。

```html
<wcs-raf manual data-wcs="command.start: $command.startFrames; command.stop: $command.stopFrames; eventToken.tick: frame"></wcs-raf>
<wcs-scroll target="#chart" data-wcs="command.moveBy: $command.scrollBy"></wcs-scroll>
```

```javascript
dragStart(state, { detail }) {
  state.drag = { id: detail.data.id, days: 0, right: Infinity };
  state.$command.startFrames.emit();
},
dragMove(state, { detail }) {
  state.drag = { ...state.drag, days: Math.round(detail.dx / DAY), right: detail.inset.right };
},
frame(state, { detail }) {
  if (!state.drag) return;
  const depth = 48 - state.drag.right; // 端の 48px に入った深さ
  if (depth > 0) state.$command.scrollBy.emit((depth * 20 * Math.min(detail.dt, 100)) / 1000, 0);
},
```

`dragEnd` と `dragCancel` では、`state.$command.stopFrames.emit()` も呼びます。左端が固定の列で隠れているなら、`inset.left` からその幅を引いてください。

### ドラッグしない方法も用意する

ドラッグのできない人がいます。ドラッグで変えられるものは、ほかの方法でも変えられるようにしてください（[WCAG 2.2 の 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements)）。同じデータを変えるボタンがあれば足ります。

```html
<button data-wcs="onclick: earlier">1 日早く</button>
<button data-wcs="onclick: later">1 日遅く</button>
```

```javascript
shift(days) {
  this.tasks = this.tasks.map((t) => (t.id === this.selected ? { ...t, x: t.x + days } : t));
},
earlier() { this.shift(-1); },
later() { this.shift(1); },
```

## CSS の `:state()`

| 状態 | 立つとき |
|---|---|
| `dragging` | ドラッグ中 |

```css
body:has(wcs-pointer-drag:state(dragging)) { cursor: grabbing; }
```

`debug-states` 属性を付けると、`data-wcs-state-dragging` にも映ります。`:state()` の無いブラウザでは、`dragging` を束ねてください。

## 注意

- `move` は、ブラウザが知らせる動きのたびに出ます。間引きはしません。
- 位置は画面のピクセルです。`transform` で拡大・縮小した `target` では、倍率で割ってください。
- `over` が透かすのは、つかんだときの要素です。ドラッグ中にページがその要素を作り直すと、新しい要素が間に入ります。`pointer-events: none` を付けてください。
- 2 本指での拡大や回転は扱いません。
- Firefox は、スクロールの位置から要素を置くページで、コンソールに「scroll-linked positioning effect」という警告を 1 つ出します。端でのスクロールもこれに当たります。

## ヘッドレスで使う（`PointerDragCore`）

```typescript
import { PointerDragCore } from "@wcstack/pointer-drag";

const drag = new PointerDragCore();
drag.handle = ".bar";
drag.addEventListener("wcs-pointer-drag:end", (e) => console.log((e as CustomEvent).detail.dx));
drag.observe(document.querySelector("#chart")!);

drag.dispose();
```

`new PointerDragCore(target?)` は、イベントを `target` に送ります（省けば自分に）。

## ライセンス

MIT
