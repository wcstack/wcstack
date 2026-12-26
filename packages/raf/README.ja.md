# @wcstack/raf

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/raf` は wcstack エコシステムのヘッドレス requestAnimationFrame コンポーネントです。

視覚的な UI ウィジェットではありません。
ブラウザの「描画機会」をリアクティブな状態に変える**非同期プリミティブノード**であり、時間源を周期（`setInterval`）からフレーム（`requestAnimationFrame`）に差し替えた `@wcstack/timer` の兄弟です。

`@wcstack/state` と組み合わせると、`<wcs-raf>` はパス契約で直接バインドできます:

- **入力面**: `once` / `repeat` / `manual` / `trigger`
- **出力状態面**: `tick` / `elapsed` / `dt` / `running` / `suspended`
- **コマンド**: `start` / `stop` / `reset` / `pause` / `resume`

ゲームループやアニメーションドライバを、rAF の再登録・dt の簿記・後始末コードなしに、HTML で宣言的に書けるということです。

## なぜ存在するか — `wcs-timer` とどう使い分けるか

`<wcs-timer interval="16">` でもゲームループは回せますが、`setInterval` はディスプレイのリフレッシュに揃わず、フレーム差分は利用側で自前計測が必要でした。`<wcs-raf>` は実際の描画機会で tick し、差分（`dt`）を一級の出力として配ります。

| | `<wcs-timer>` | `<wcs-raf>` |
|---|---|---|
| 時間源 | `setInterval`（選んだ周期） | `requestAnimationFrame`（ディスプレイのフレーム） |
| `interval` 入力 | あり | **なし** — rAF に周期は無い |
| `dt` 出力 | なし | **あり**（中断を跨ぐと `0`、下記参照） |
| 非表示タブ | ~1Hz にスロットル | **完全停止** — `suspended` で顕在化 |
| 向く用途 | ポーリング・カウントダウン・時計 | ゲームループ・アニメーション・毎フレーム計測 |

## インストール

```bash
npm install @wcstack/raf
```

## クイックスタート

### 1. 宣言的ゲームループ

`<wcs-raf>` は DOM に接続されると自動でフレームループを開始します。`tick` / `dt` をバインドするか、event token でフレームを受けて 1 フレーム 1 ステップを回します:

```html
<script type="module" src="https://esm.run/@wcstack/raf/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      x: 0,
      $eventTokens: ["frame"],
      $on: {
        frame: (state, e) => { state.x += 60 * (e.detail.dt / 1000); }, // 60px/s
      },
      get transform() { return `translateX(${this.x}px)`; },
    };
  </script>
</wcs-state>

<wcs-raf data-wcs="eventToken.tick: frame"></wcs-raf>
<div class="box" data-wcs="style.transform: transform"></div>
```

`e.detail` は `{ count, elapsed, dt, timestamp }` を運びます — `dt` で積分すればフレームレート非依存の運動になります。

### 2. 1 フレームだけ（rAF 一発呼びの宣言化）

`once` は次の描画機会にちょうど 1 tick 発火して自動停止します:

```html
<wcs-raf once data-wcs="tick: afterNextPaint"></wcs-raf>
```

補足: 自動 start された `once` フレームは接続の約 1 フレーム後に一度だけ発火し、再発火しません。state 自体を非同期ロードする構成（`<wcs-state src="...">` 等）ではバインディングの attach がこの唯一の tick より遅れ、永久に取りこぼす可能性があります。その構成では `manual` にして state 準備後にコマンド / trigger で起動するか、state をインラインにしてください（同一タスク内の attach は必ず間に合います）。

### 3. 有限フレーム

`repeat="N"` は N フレームで停止します（`running` が `false` になります）。

## 属性 / 入力

| 属性 | 型 | 既定 | 説明 |
| --------- | ------- | ------- | ------------ |
| `once`    | boolean | `false` | 1 フレームだけ発火して停止。`repeat="1"` の糖衣。 |
| `repeat`  | number  | `0`     | N フレームで停止（`0` = 無制限）。`once` より優先。 |
| `manual`  | boolean | `false` | 接続時に自動 start しない。コマンド / trigger で開始。 |
| `reduced-motion` | `"run"` \| `"pause"` | `"run"` | オプトインの `prefers-reduced-motion` ゲート。`"pause"` にすると、ユーザーの OS/ブラウザ設定が「動きを減らす」を要求している間はフレーム配送が止まり（`suspended` で観測可能）、解除されると `dt = 0` 境界で再開する。未知値は `"run"` に正規化。 |

**`null` と `undefined`。** 属性に対応する入力（`once`・`repeat`・`manual`・`reducedMotion`）は、`null` を「クリア」として扱います。属性を外し、入力は既定値（`reducedMotion` なら `"run"`）に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0（未リリース）から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。`trigger` プロパティはどちらも無視します。

`<wcs-timer>` から意図的に削除したもの: `interval`（rAF に周期は無い）と `immediate`（初回フレームがすでに「次の描画機会」であり、それより早い意味のある時点が存在しない）。

### `reduced-motion` の既定が `run` である理由

`<wcs-view-transition>` が既定でスキップを選べるのは、落とすものが装飾だけだから。`<wcs-raf>` の tick は**機能出力**（ゲームループ・計測・canvas シミュレーション）であり、既定で止めるのは修理ではなく意見になる（docs/a11y-design.md §0-1）。ループが「動きのための動き」を駆動しているときだけ `reduced-motion="pause"` でオプトインする。

### `pause()` の流用ではない理由

`pause()` は**ユーザー意図**の記録（`start()`/`stop()` がクリアし、`resume()` が上書きする）。reduced-motion ゲートは**環境条件**であり、混ぜると `resume()` が OS 設定を上書きできてしまう。そこでゲートは `suspended` の第二原因 — `suspended = running && (hidden || reducedGate)` — として、visibility と同じ形でモデル化した。preference はライブ購読（`observe()` が `change` リスナを張る）: start 時チェックだけの実装では、reduce 中に開始したループが解除を検知する機会を永遠に持てない。

## 観測可能プロパティ（出力）

| プロパティ | イベント | 説明 |
| ----------- | ------------------------- | ------------ |
| `tick`      | `wcs-raf:tick`            | フレームカウンタ。毎発火で増加（`reset` で 0）。 |
| `elapsed`   | `wcs-raf:tick`            | 最後の reset からの**アクティブ**時間（Σdt、ms）。非表示・ポーズ期間は加算されない。粒度はフレーム単位。 |
| `dt`        | `wcs-raf:tick`            | 直前フレームとの差分（ms）。**`start()` / `resume()` / visibility 中断の直後の初回フレームは `0`** — 中断を跨いだ値は観測者に届かない。上限クランプは無し: 遅いフレームの扱いはドメイン判断（物理ループなら自前の `Math.min(dt, …)`）。 |
| `running`   | `wcs-raf:running-changed` | 開始済みの**意図**。非表示タブでフレームが届かなくても `true` のまま。 |
| `suspended` | `wcs-raf:suspended-changed` | 配送の**実態**。原因は 2 つ: `running` かつ非表示タブ（rAF はスロットルでなく完全停止）、またはオプトインの `reduced-motion="pause"` ゲートがユーザー設定で効いている間。desired/actual の分離は `@wcstack/wakelock` の `active`/`held` と同型。 |

`tick` / `elapsed` / `dt` は単一の `wcs-raf:tick` イベントからの派生です（`detail = { count, elapsed, dt, timestamp }`。`timestamp` はフレームの `DOMHighResTimeStamp`、`reset()` 通知では `0`）。`tick` は同値ガード無しで毎フレーム発火、`running` / `suspended` は同値ガード付きです。

## コマンド

| コマンド | 説明 |
| --------- | ----------------------------------------------------------------------- |
| `start`   | フレームループ開始（実行中は no-op）。`repeat` / `once` の最後の `tick` のハンドラで呼ぶと、次の run を始めます。4.37 から。それまで、その呼び出しは捨てられました。 |
| `stop`    | 停止。`tick` / `elapsed` は保持。 |
| `reset`   | 停止して `tick` / `elapsed` / `dt` を `0` に。 |
| `pause`   | 値と有限 run の残数を保持したまま中断。 |
| `resume`  | `pause` から再開。直後の初回フレームは `dt = 0`。 |

state からの起動は command-token プロトコルで:

```html
<wcs-raf manual data-wcs="command.start: $command.beginLoop"></wcs-raf>
```

## DOM トリガー（オプション）

`autoTrigger`（既定 on）が有効なら、`data-raftarget="<id>"` を持つ要素のクリックで対象 `<wcs-raf>` の `start()` が呼ばれます。マッチしたクリックは `event.preventDefault()` されます — デフォルトアクションも活かしたい要素（実リンク・submit ボタン等）には `data-raftarget` を付けないでください。

```html
<button data-raftarget="loop">Start</button>
<wcs-raf id="loop" manual data-wcs="eventToken.tick: frame"></wcs-raf>
```

## `:state()` による CSS スタイリング

`<wcs-raf>` は 2 つの boolean 出力状態を CustomStateSet に反映します:

| 状態 | オンになる条件 |
|-------|---------|
| `running` | `wcs-raf:running-changed` が `true` で発火（`false` でクリア） |
| `suspended` | `wcs-raf:suspended-changed` が `true` で発火（`false` でクリア） |

```css
wcs-raf:state(running) ~ .indicator { color: green; }
wcs-raf:state(suspended) ~ .indicator { color: orange; } /* タブ非表示でループ枯渇 */
```

対応: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。非対応環境では状態が付かないだけで動作は継続します（graceful degradation / never-throw）。`debug-states` 属性は DevTools 用に `data-wcs-state-*` 属性をミラーします（デバッグ補助のみ — CSS は `:state()` に書くこと）。

## 注意と制約

- **`dt` と `elapsed` は活動していた時間。** 壁の時計に沿って描くグラフ（「直近 1 時間」）には時計が要ります: `dt` を積むと、タブが隠れていた分だけ遅れます。タブが見えたままのスリープは可視性による中断ではないので、その後の最初のフレームがスリープと同じ長さの `dt` を運ぶことがあります — 大きな一歩でシミュレーションが壊れるなら上限を設けてください。[開いたままのページ](../../docs/long-lived-pages.ja.md) を見てください。
- **4.8 から、自動開始はマイクロタスクを 1 つ待つ。** 開始するか（`manual`）、どの `repeat` / `once` でかは、`connectedCallback` の 1 マイクロタスク後に、そのときの入力で決める（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）。`@wcstack/router` はパラメータだけの遷移でルートの要素を入れ直し、`@wcstack/state` が次のルートの入力を書くのはその後。同じタスクの `stop()` / `reset()` は開始を取り消し、`pause()` はその場で開始してから一時停止する。
- **非表示タブで rAF は完全停止します**（`setInterval` の ~1Hz スロットルと違う点）。`running` は意図を、`suspended` は実態を報告し、`elapsed` はアクティブ時間のみを数え、復帰後の初回フレームは `dt = 0` — dt 積分する利用側がテレポートを見ることはありません。
- **`error` 面はありません。** rAF に恒常的な失敗モードは無く、rAF の無い環境（SSR プリパス、worker）では `start()` が silent no-op になります（never-throw）。
- **SSR**: サーバーレンダリングするマークアップでは `manual` を推奨 — 自動開始したループは DOM エミュレーション環境でもフレームを予約し続けます。
- プラットフォーム API は呼び出し時に解決され（`globalThis.requestAnimationFrame`）、テスト用に `RafCore` へスケジューラを注入できます。

## ヘッドレス利用（`RafCore`）

```typescript
import { RafCore } from "@wcstack/raf";

const core = new RafCore();
core.addEventListener("wcs-raf:tick", (e) => {
  console.log((e as CustomEvent).detail); // { count, elapsed, dt, timestamp }
});
core.observe();  // visibilitychange を購読（`suspended` と hidden 跨ぎの dt=0 正規化の両方を駆動）
core.start();
// 後で:
core.dispose();
```

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## 設定

```javascript
import { bootstrapRaf } from "@wcstack/raf";

bootstrapRaf({
  autoTrigger: true,               // data-raftarget クリック起動（既定: true）
  triggerAttribute: "data-raftarget",
  tagNames: { raf: "wcs-raf" },
});
```

`bootstrapRaf()` は、持っていないオプション、既定値と型の違う値（`null` や、オブジェクトの所の配列を含む）、定義していない `tagNames` のキー、文字列でないタグ名で例外を投げます。当てる前にすべてのオプションを確かめるので、投げたときは何も当てません。値が `undefined` のオプションは飛ばします。

## アクセシビリティ

**WCAG 2.2.2 Pause, Stop, Hide（一時停止・停止・非表示）**: 見えるコンテンツを動かすフレームループには、ユーザーが使える一時停止が要る — 部品は揃っている: `pause` / `resume` / `stop` は第一級のコマンドなので、そこへ配線した可視のコントロール 1 つで基準を満たせる。動きのための動きには、上記のオプトイン `reduced-motion="pause"` ゲートも検討すること — ユーザーの OS 設定を自動で尊重する。

## ライセンス

MIT
