# @wcstack/websocket

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/websocket` は wcstack エコシステムのためのヘッドレス WebSocket コンポーネントです。

視覚的な UI ウィジェットではありません。
WebSocket 通信とリアクティブな状態をつなぐ **I/O ノード** です。

`@wcstack/state` と組み合わせると、`<wcs-ws>` はパス契約を通じて直接バインドできます:

- **入力 / コマンドサーフェス**: `url`, `trigger`, `send`
- **出力ステートサーフェス**: `message`, `connected`, `loading`, `error`, `errorInfo`, `readyState`, `closeInfo`

つまり、リアルタイム通信を HTML 内で宣言的に表現できます。UI レイヤーに `new WebSocket()`、`onmessage`、接続管理のグルーコードを書く必要はありません。

`@wcstack/websocket` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います:

- **Core** (`WebSocketCore`) が接続、メッセージング、再接続、非同期状態を処理
- **Shell** (`<wcs-ws>`) がその状態を DOM 属性、ライフサイクル、宣言的コマンドに接続
- **Binding Contract** (`static wcBindable`) が観測可能な `properties`、書き込み可能な `inputs`、呼び出し可能な `commands` を宣言

## なぜこれが存在するのか

リアルタイム機能には通常、命令的な WebSocket 管理が必要です。接続ライフサイクル、再接続ロジック、メッセージのパース、エラー処理、切断時のクリーンアップ。

`@wcstack/websocket` はそのロジックを再利用可能なコンポーネントに移し、結果をバインド可能な状態として公開します。

`@wcstack/state` と組み合わせたフローは:

1. 状態が `url` を決定（または `trigger` が発火）
2. `<wcs-ws>` が接続を開く
3. 受信メッセージが `message` として、接続状態が `connected`、`loading`、`error` として返る
4. UI は `data-wcs` でそれらのパスにバインド

リアルタイム通信が命令的なイベント配線ではなく、**状態遷移**になります。

## インストール

```bash
npm install @wcstack/websocket
```

## クイックスタート

### 1. 状態からのリアクティブ WebSocket

`<wcs-ws>` が DOM に接続され `url` が設定されると、自動的に WebSocket 接続を開きます。JSON メッセージは自動パースされます。

```html
<script type="module" src="https://esm.run/@wcstack/websocket/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      lastMessage: null,
      isConnected: false,
      isLoading: false,

      get connectionLabel() {
        return this.isConnected ? "接続中" : "切断";
      },
      get lastMessageJson() {
        return JSON.stringify(this.lastMessage, null, 2);
      },
    };
  </script>

  <wcs-ws
    url="wss://example.com/ws"
    data-wcs="message: lastMessage; connected: isConnected; loading: isLoading">
  </wcs-ws>

  <p data-wcs="textContent: connectionLabel"></p>
  <pre data-wcs="textContent: lastMessageJson"></pre>
</wcs-state>
```

これがデフォルトモードです:

- `url` を設定
- `message` を受け取る
- 任意で `connected`、`loading`、`error`、`readyState` もバインド

**すべてのメッセージをハンドラーで受けるなら、`url` は状態から渡す。** `message:` のバインディングが読むのは最新のメッセージで、それならリテラルの `url` で構いません: 出力は要素が持っている値から状態を初期化します。すべてのメッセージを見る `$on` ハンドラー（`eventToken.message: onMessage`）は別です。リテラルの `url="wss://…"` で動き出す要素は `<wcs-state src>` のファイルが読み込まれる前に接続し、`eventToken.` が付く前に出したメッセージ —— サーバーの挨拶やスナップショット —— はハンドラーに届きません。動き出すための入力を状態から渡せば（`data-wcs="url: socketUrl; eventToken.message: onMessage"`）、ソケットはページが束縛されてから開きます。`message:` をプロパティとしても束ねると、要素が持っている最後のメッセージは受け取れますが、それより前のものは失われたままです。4.33 から、`@wcstack/state` の diagnostics アドオンが、ページを束縛した時点でそういうメッセージを持っていた要素を名指しし（`[wcs/event-before-binding]`）、`@wcstack/lint` が `eventToken.message` と並ぶリテラルの `url` を同じ code で警告します（`manual` があるとき、`message` もプロパティとして束ねているときは言いません）。[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §31 を参照してください。

### 2. 状態からのメッセージ送信

`send` プロパティでサーバーにデータを送信します。`send` に値を設定すると即時送信され、オブジェクトは自動的に JSON 文字列化されます。

```html
<wcs-state>
  <script type="module">
    export default {
      chatInput: "",
      lastMessage: null,
      outgoing: null,

      get lastMessageJson() {
        return JSON.stringify(this.lastMessage, null, 2);
      },
      sendChat() {
        this.outgoing = { type: "chat", content: this.chatInput };
        this.chatInput = "";
      },
    };
  </script>

  <wcs-ws
    url="wss://example.com/ws"
    data-wcs="message: lastMessage; send: outgoing">
  </wcs-ws>

  <input data-wcs="value: chatInput" placeholder="メッセージを入力">
  <button data-wcs="onclick: sendChat">送信</button>

  <pre data-wcs="textContent: lastMessageJson"></pre>
</wcs-state>
```

### 3. `trigger` による手動接続

接続タイミングを制御したい場合は `manual` を使います。

```html
<wcs-state>
  <script type="module">
    export default {
      shouldConnect: false,
      lastMessage: null,
      isConnected: false,

      get connectionLabel() {
        return this.isConnected ? "接続中" : "切断";
      },
      openConnection() {
        this.shouldConnect = true;
      },
    };
  </script>

  <wcs-ws
    url="wss://example.com/ws"
    manual
    data-wcs="trigger: shouldConnect; message: lastMessage; connected: isConnected">
  </wcs-ws>

  <button data-wcs="onclick: openConnection">接続</button>
  <p data-wcs="textContent: connectionLabel"></p>
</wcs-state>
```

`trigger` は **単方向のコマンドサーフェス** です:

- `true` を書き込むと接続を開始
- 接続開始後に自動で `false` にリセット
- リセット時に `wcs-ws:trigger-changed` を発火

```
外部からの書き込み:  false → true   イベントなし（接続を開始）
自動リセット:        true  → false  wcs-ws:trigger-changed を発火
```

### 4. 自動再接続

```html
<wcs-ws
  url="wss://example.com/ws"
  auto-reconnect
  reconnect-interval="5000"
  max-reconnects="10"
  data-wcs="message: lastMessage; connected: isConnected; error: wsError">
</wcs-ws>
```

接続が異常切断された場合（クローズコードが `1000` 以外、または `reconnect-on` に書いたもの）、`<wcs-ws>` は自動的に再接続します:

- `reconnect-interval` ミリ秒待機（デフォルト: 3000）。待ちは `reconnect-jitter` で無作為に揺れる: 5.0 から既定で ±50% —— デプロイや proxy の切り替えで同時に切れた接続が、同じ瞬間につなぎ直さない。`reconnect-jitter="0"` は 4.x と同じくちょうど待つ
- 5.1（未リリース）から、`reconnect-backoff="2"` は、試すたびに待ちを 2 倍にする（`3000`、`6000`、`12000`…）。上限は `max-reconnect-interval` ミリ秒。書かなければ固定の間隔（下を参照）
- 最大 `max-reconnects` 回リトライ（デフォルト: Infinity）
- 再接続成功時にリトライカウントをリセット

**分の単位で続く停止。** 固定の間隔では、サーバーが戻るまで、開いているすべてのタブが同じ調子で試し続けます。間隔を延ばしていくには（5.1（未リリース）から）:

```html
<wcs-ws auto-reconnect reconnect-interval="1000" reconnect-backoff="2" max-reconnect-interval="30000"
  url="wss://example.com/ws"></wcs-ws>
```

- 揺らぎは最後に掛けるので、上限に達した接続どうしも散ります: 既定の揺らぎなら、`max-reconnect-interval="30000"` の待ちは 15〜45 秒です。
- 長い待ちは停止より長引くことがあります。そこで間隔を延ばしている間は、ネットワークが戻ったとき（window の `online`）とタブがまた表示されたときに、待たずにすぐ試し、次の待ちは `reconnect-interval` から始めます。固定の間隔では、今までどおりしません。
- `max-reconnects` はすべての試行を数えます。接続が開くと、回数も待ちも始めに戻ります。
- 既定ではありません: 1 人が使うページは、固定の間隔のほうが早く戻ります。

**どの切断でつなぎ直すか。** `reconnect-on="1006, 1012, 1013"`（5.1（未リリース）から）は、書いたコードで閉じたときだけつなぎ直します。セッションの期限切れを `4401` で閉じるサーバーなら、閉じたままになり、`closeInfo` がそのコードを持ちます。`1000` も書けます。`stale-after` が見切った接続は、書いてなくてもつなぎ直します。

**なぜ閉じたか。** 5.1（未リリース）から、`closeInfo` は最後の接続がどう終わったかを `{ code, reason, wasClean }` で持ちます。閉じる理由をコードで伝えるサーバー —— アプリが決める `4000`〜`4999`、ポリシー違反の `1008` —— の理由を、ページが読めます:

```html
<wcs-ws auto-reconnect data-wcs="url: socketUrl; connected: isConnected; closeInfo: lastClose"></wcs-ws>
<p data-wcs="hidden: sessionExpired|not">セッションが切れました。サインインし直してください。</p>
<!-- get sessionExpired() { return this.lastClose?.code === 4401; } -->
<!-- get socketUrl() { return this.sessionExpired ? null : "wss://example.com/ws"; }  （auto-reconnect を止める。サインインの後に this.lastClose = null で、またつなぐ） -->
```

- `connected` が `false` になる前に知らせるので、`connected` を見る `$watch` は、もう新しい `closeInfo` を読めます。次の接続が開いても、最後の値を保ちます。
- コードは `close` イベントのものです。切れた接続と、つながらなかった接続は `1006`、サーバーがコード無しで閉じれば `1005`。
- 要素が自分で閉じたときも知らせます: `close()`・空にした `url`・つなぎ直し・要素の取り外し・back/forward cache は `1000`（`close(code, reason)` はそのコードと理由）、`stale-after` は `4000` と `"stale"`。
- `auto-reconnect` がつなぎ直すのは、`1000` 以外で閉じた接続か、`reconnect-on` に書いたコードで閉じた接続です。

**閉じられずに死んだ接続** — ノートパソコンのスリープ、接続を落とした NAT や proxy — にブラウザは気づきません: ソケットは `OPEN` のまま、`connected` は `true` のままで、何も届きません（`auto-reconnect` はクローズにしか反応しない）。4.8 から、`stale-after="45000"` は、その時間（ms）メッセージが 1 つも届かない開いた接続を失われたとみなし、異常なクローズと同じに扱います: ソケットを手放し、`connected` が `false` になり、`error` が理由を言い（`errorInfo.recoverable` は `true`）、`auto-reconnect` がつなぎ直します。サーバーはそれより短い間隔でメッセージを送る必要があります — WebSocket の ping フレームはページに見えないので、アプリケーションの層の ping を送ってください。何時間も開いたままのページがほかに通るもの: [開いたままのページ](../../docs/long-lived-pages.ja.md)。

**back/forward cache。** 開いた WebSocket は、ページをブラウザの back/forward cache から外します（Chromium: 復元しない、理由 `websocket`）。4.8 から、`<wcs-ws>` はページが cache に入りうるとき（`persisted` の `pagehide`）接続を閉じて `connected: false` をその場で知らせ、cache から戻ったとき（`persisted` の `pageshow`）、接続していたならつなぎ直します — ページは読み直されずに復元されます。その間に届いたものは再送されません: `connected` で、自分の位置から取り直してください。

## ステートサーフェス vs コマンドサーフェス

`<wcs-ws>` は 2 種類のプロパティを公開します。

### 出力ステート（バインド可能な非同期状態）

現在の接続状態を表す、主な観測サーフェスです:

| プロパティ | 型 | 説明 |
|------------|------|------|
| `message` | `any` | 最新の受信メッセージ（JSON 自動パース） |
| `connected` | `boolean` | WebSocket 接続中は `true` |
| `loading` | `boolean` | 接続処理中は `true` |
| `error` | `WcsWsError \| Event \| null` | 接続またはクローズエラー |
| `errorInfo` | `WcsIoErrorInfo \| null` | シリアライズ可能な失敗タクソノミ（安定した `code` / `phase` / `recoverable`）。`error` から導出される。追加的で、`error` の形状は不変。 |
| `readyState` | `number` | WebSocket readyState 定数 |
| `closeInfo` | `WcsWsCloseInfo \| null` | 最後の接続がどう終わったか（`{ code, reason, wasClean }`）。まだ終わっていなければ `null`。5.1（未リリース）から |

### 入力 / コマンドサーフェス

HTML、JS、または `@wcstack/state` バインディングから接続とメッセージングを制御します:

| プロパティ | 型 | 説明 |
|------------|------|------|
| `url` | `string` | WebSocket エンドポイント URL |
| `trigger` | `boolean` | 単方向の接続トリガー |
| `send` | `any` | 値を設定するとデータを送信（オブジェクトは自動文字列化）。ソケットが開く前は拒まれる: `error`（`invalid-state`）に流れ、メッセージは失われ、要素が `[wcs/command-not-ready]` で警告する（ソケットがまた開くまで 1 回 — 4.8 から。それまでは 1 要素につき 1 回） |
| `manual` | `boolean` | DOM 接続時の自動接続を無効化 |

**`null` と `undefined`。** 属性に対応する入力（`url`・`protocols`・`autoReconnect`・`reconnectInterval`・`reconnectJitter`・`reconnectBackoff`・`maxReconnectInterval`・`reconnectOn`・`maxReconnects`・`binaryType`・`staleAfter`・`manual` — [要素一覧](#要素一覧)参照）は、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0 から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。こうして戻った `url` はほかの `url` 変更と同じく接続し直します。4.26 から、クリアした `url` —— `null`、`""`、属性の除去、マークアップに無いときの `undefined` —— は `close()` と同じに接続を閉じます: 開いているソケットは閉じ、その `close` イベントが `connected: false` と `readyState` `3` を知らせます。接続中のソケットは手放して終わりをその場で知らせ、待っている `auto-reconnect` も外します。サインアウトで `null` を返す getter は、前の利用者の接続を閉じます。4.25 までは開いたまま届き続け、`close()` を呼ぶ必要がありました。`manual` の要素の接続も閉じます（閉じることは接続ではありません）。判断はマイクロタスクで行うので（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）、タスクの終わりに接続と同じ `url` になっていれば —— クリアして書き戻した、変えて戻した —— 閉じも接続し直しもしません。`trigger` と `send` はどちらも無視します。

## `:state()` による CSS スタイリング

`<wcs-ws>` は 3 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `connected` | `wcs-ws:connected-changed` が `true` で発火（`false` でクリア） |
| `loading` | `wcs-ws:loading-changed` が `true` で発火（`false` でクリア） |
| `error` | `wcs-ws:error` が非 `null` の detail で発火（`null` でクリア） |

```css
wcs-ws:state(connected) ~ .indicator { color: green; }
wcs-ws:state(loading) ~ .indicator   { color: orange; }

form:has(wcs-ws:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-ws>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-ws:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["connected"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-connected` / `data-wcs-state-loading` / `data-wcs-state-error`
  属性にミラーします。Elements パネルを開いておけば、トグルのたびにハイライトされます:

  ```html
  <wcs-ws url="wss://example.com/socket" debug-states></wcs-ws>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## アーキテクチャ

`@wcstack/websocket` は CSBC アーキテクチャに従います。

### Core: `WebSocketCore`

`WebSocketCore` は純粋な `EventTarget` クラスです。
以下を内包します:

- WebSocket 接続管理
- 自動再接続ロジック
- JSON メッセージパース
- 非同期状態遷移
- 観測可能な状態と呼び出し可能なコマンドの `wc-bindable-protocol` 宣言

`EventTarget` と `WebSocket` をサポートする任意のランタイムでヘッドレスに動作します。

### Shell: `<wcs-ws>`

`<wcs-ws>` は `WebSocketCore` の薄い `HTMLElement` ラッパーです。
以下を追加します:

- 属性 / プロパティマッピング
- DOM ライフサイクル統合
- `trigger`、`send` などの宣言的ヘルパー
- DOM 向け設定とコマンドプロパティのための `wc-bindable-protocol` inputs

この分離により、接続ロジックのポータビリティを保ちながら、`@wcstack/state` のような DOM ベースのバインディングシステムとの自然な連携を可能にしています。

### Target injection

Core は **target injection** により Shell 上で直接イベントを発火するため、イベントの再ディスパッチは不要です。

## ヘッドレス利用（Core 単体）

`WebSocketCore` は DOM なしで単体利用できます。`static wcBindable` を宣言しているため、`@wc-bindable/core` の `bind()` で状態をサブスクライブできます:

```typescript
import { WebSocketCore } from "@wcstack/websocket";
import { bind } from "@wc-bindable/core";

const core = new WebSocketCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

core.connect("wss://example.com/ws", {
  autoReconnect: true,
  reconnectInterval: 5000,
});

// メッセージ送信
core.send(JSON.stringify({ type: "ping" }));

// クリーンアップ
core.close();
unbind();
```

Node.js、Deno、Cloudflare Workers など、`EventTarget` と `WebSocket` が利用可能な環境で動作します。

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## URL の監視

`<wcs-ws>` はデフォルトで以下のタイミングに自動的に接続を開きます:

1. DOM に接続され、`url` が設定されているとき
2. DOM 接続中に `url` 属性が変更されたとき

どちらの場合も接続は 1 本だけ開きます。同じ `url` をもう一度書いても（属性でもプロパティでも）変更ではないので接続し直しません。同じ URL へ接続し直すには `connect()` を呼んでください。マークアップに `url` を書いた要素が upgrade されるときも、接続は DOM に接続された時点の 1 回だけです。

`manual` 属性を設定すると自動接続が無効になり、`connect()` メソッドや `trigger` プロパティで明示的に制御できます。

## プログラムからの利用

```javascript
const wsEl = document.querySelector("wcs-ws");

// 手動接続
wsEl.connect();

// データ送信
wsEl.sendMessage(JSON.stringify({ type: "chat", content: "こんにちは" }));

console.log(wsEl.message);    // 最新メッセージ
console.log(wsEl.connected);  // boolean
console.log(wsEl.loading);    // boolean
console.log(wsEl.error);      // エラー情報 or null
console.log(wsEl.readyState); // WebSocket readyState

// 切断
wsEl.close();
```

## オプションの DOM トリガー

`autoTrigger` が有効（デフォルト）の場合、`data-wstarget` 属性を持つ要素のクリックで対応する `<wcs-ws>` の接続が実行されます:

```html
<button data-wstarget="my-ws">接続</button>
<wcs-ws id="my-ws" url="wss://example.com/ws" manual></wcs-ws>
```

イベント委譲を使用しているため、動的に追加された要素でも動作します。`closest()` API により、ネストされた子要素（ボタン内のアイコン等）のクリックも検出します。

指定した id に一致する要素が存在しない場合、または一致した要素が `<wcs-ws>` でない場合、クリックは無視されます（エラーは発生しません）。

これは便利機能です。
wcstack アプリケーションでは、**`trigger` によるステート駆動のトリガー**が通常の主要パターンです。

## 要素一覧

### `<wcs-ws>`

| 属性 | 型 | デフォルト | 説明 |
|------|------|------------|------|
| `url` | `string` | — | WebSocket エンドポイント URL |
| `protocols` | `string` | — | カンマ区切りのサブプロトコルリスト |
| `manual` | `boolean` | `false` | 自動接続を無効化 |
| `auto-reconnect` | `boolean` | `false` | 自動再接続を有効化 |
| `reconnect-interval` | `number` | `3000` | 再接続間隔（ミリ秒） |
| `reconnect-jitter` | `number` | `0.5` | 再接続間隔を無作為に揺らす割合。`0`（ちょうど）から `1`。5.0 から。4.x はちょうど待った |
| `reconnect-backoff` | `number` | `1` | 接続が失われている間、次の待ちに掛けていく倍率。`1` 以上（`1` は固定の間隔）。5.1（未リリース）から |
| `max-reconnect-interval` | `number` | — | 待ちの上限（ミリ秒）。揺らぎを掛ける前の値。5.1（未リリース）から |
| `reconnect-on` | `string` | — | 再接続する close code: コードと範囲（例 `1006, 1012, 4000-4099`）。既定は `1000` 以外のすべて。5.1（未リリース）から |
| `max-reconnects` | `number` | `Infinity` | 最大再接続回数 |
| `binary-type` | `"blob" \| "arraybuffer"` | `blob` | 受信バイナリフレームを `message` でどう表現するか。`arraybuffer` 以外の値は `blob` に正規化される |
| `stale-after` | `number` | `0` | この時間（ms）メッセージが届かない開いた接続を失われたとみなす（`0`: しない）。接続するときに読む。4.8 から |

| プロパティ | 型 | 説明 |
|------------|------|------|
| `message` | `any` | 最新の受信メッセージ（JSON 自動パース） |
| `connected` | `boolean` | WebSocket 接続中は `true` |
| `loading` | `boolean` | 接続処理中は `true` |
| `error` | `WcsWsError \| Event \| null` | エラー情報 |
| `errorInfo` | `WcsIoErrorInfo \| null` | 失敗タクソノミ（`code` / `phase` / `recoverable`）。`error` から導出される |
| `readyState` | `number` | WebSocket readyState 定数 |
| `closeInfo` | `WcsWsCloseInfo \| null` | 最後の接続がどう終わったか（`{ code, reason, wasClean }`）。まだ終わっていなければ `null`。5.1（未リリース）から |
| `binaryType` | `"blob" \| "arraybuffer"` | バイナリフレーム表現（`binary-type` 属性を背後に持つ。既定 `blob`） |
| `staleAfter` | `number` | 何も届かない時間（ms）がこれを超えた開いた接続を失われたとみなす（`stale-after` 属性を背後に持つ。`0`: しない）。4.8 から |
| `trigger` | `boolean` | `true` を設定すると接続を開始 |
| `send` | `any` | 値を設定するとデータを送信 |

| メソッド | 説明 |
|----------|------|
| `connect()` | WebSocket 接続を開く |
| `sendMessage(data)` | 接続経由でデータを送信 |
| `close(code?, reason?)` | 接続を閉じる。4.25 から、`code` の位置にある数でないもの —— `on…: $command.x` の束縛が最初に渡すイベント —— は無視し、`reason` も一緒に無視します: トークンに直結した「切断」ボタンで接続が閉じます（以前はイベントが `WebSocket.close()` に届いて例外になり、ソケットは開いたままでした） |

5.0 から、宣言は `sendMessage`（と `WebSocketCore` の `send`）が要るものを言います: `requires: ["connected"]`。wc-bindable の印で、道具のための宣言です。binder は今までどおり呼び、ソケットが開く前に送るメッセージは今までどおり拒まれます（`[wcs/command-not-ready]`）。

## wc-bindable-protocol

`WebSocketCore` と `<wcs-ws>` はどちらも `wc-bindable-protocol` 契約を宣言しており、プロトコル対応の任意のフレームワーク、アダプタ、remote proxy、ツール層と相互運用できます。

現在の契約は独立した 3 つのサーフェスで構成されます:

- `properties`: `bind()` とフレームワークアダプタが消費する観測可能な出力
- `inputs`: DOM 設定とコマンド的プロパティのための書き込み可能なインターフェースメタデータ
- `commands`: ツールや remote 対応 consumer から呼び出せるメソッド

### Core (`WebSocketCore`)

`WebSocketCore` は任意のランタイムからサブスクライブできるバインド可能な非同期状態を宣言します:

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "message",    event: "wcs-ws:message" },
    { name: "connected",  event: "wcs-ws:connected-changed" },
    { name: "loading",    event: "wcs-ws:loading-changed" },
    { name: "error",      event: "wcs-ws:error" },
    { name: "errorInfo",  event: "wcs-ws:error-info-changed" },
    { name: "readyState", event: "wcs-ws:readystate-changed" },
    { name: "closeInfo",  event: "wcs-ws:close-info-changed" },
  ],
  commands: [
    { name: "connect" },
    { name: "send" },
    { name: "close" },
  ],
};
```

ヘッドレスの利用者は `core.connect(url)` を直接呼ぶため、`trigger` は不要です。Core は settable な `url` / option プロパティを公開しないため `inputs` を宣言せず、それらの値は `connect()` コマンドに渡します。

### Shell (`<wcs-ws>`)

Shell は Core の宣言を拡張し、DOM 向け input、コマンドプロパティ、HTMLElement メソッドを通じて、バインディングシステムから宣言的に接続とメッセージングを制御できるようにします:

```typescript
static wcBindable = {
  ...WebSocketCore.wcBindable,
  properties: [
    ...WebSocketCore.wcBindable.properties,
    { name: "trigger", event: "wcs-ws:trigger-changed" },
    { name: "send",    event: "wcs-ws:send-changed" },
  ],
  inputs: [
    { name: "url", attribute: "url" },
    { name: "protocols", attribute: "protocols" },
    { name: "autoReconnect", attribute: "auto-reconnect" },
    { name: "reconnectInterval", attribute: "reconnect-interval" },
    { name: "reconnectJitter", attribute: "reconnect-jitter" },
    { name: "reconnectBackoff", attribute: "reconnect-backoff" },
    { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
    { name: "reconnectOn", attribute: "reconnect-on" },
    { name: "maxReconnects", attribute: "max-reconnects" },
    { name: "binaryType", attribute: "binary-type" },
    { name: "manual", attribute: "manual" },
    { name: "trigger" },
    { name: "send" },
  ],
  commands: [
    { name: "connect" },
    { name: "sendMessage" },
    { name: "close" },
  ],
};
```

## TypeScript 型

```typescript
import type {
  WcsWsError, WcsWsCloseInfo, WcsWsCoreValues, WcsWsValues,
  WcsWsInputs, WcsWsCoreCommands, WcsWsCommands
} from "@wcstack/websocket";
```

```typescript
// WebSocket エラー
interface WcsWsError {
  code?: number;
  reason?: string;
  message?: string;
}

// 最後の接続がどう終わったか
interface WcsWsCloseInfo {
  code: number;
  reason: string;
  wasClean: boolean;
}

// Core（ヘッドレス）— 5 つの非同期状態プロパティ
// T のデフォルトは unknown。型引数を渡すと message が型付けされる
interface WcsWsCoreValues<T = unknown> {
  message: T;
  connected: boolean;
  loading: boolean;
  error: WcsWsError | Event | null;
  readyState: number;
  closeInfo: WcsWsCloseInfo | null;
}

// Shell（<wcs-ws>）— Core を拡張し trigger と send を追加
interface WcsWsValues<T = unknown> extends WcsWsCoreValues<T> {
  trigger: boolean;
  send: unknown;
}

interface WcsWsInputs {
  url: string;
  protocols: string;
  autoReconnect: boolean;
  reconnectInterval: number;
  reconnectJitter: number;
  reconnectBackoff: number;
  maxReconnectInterval: number;
  reconnectOn: string;
  maxReconnects: number;
  binaryType: BinaryType; // "blob" | "arraybuffer"
  manual: boolean;
  trigger: boolean;
  send: unknown;
}

interface WcsWsCoreCommands {
  connect(url: string, options?: {
    protocols?: string | string[];
    autoReconnect?: boolean;
    reconnectInterval?: number;
    reconnectJitter?: number;
    reconnectBackoff?: number;
    maxReconnectInterval?: number;
    reconnectOn?: string;
    maxReconnects?: number;
    binaryType?: BinaryType;
  }): void;
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

interface WcsWsCommands {
  connect(): void;
  sendMessage(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}
```

## なぜ `@wcstack/state` とうまく連携するのか

`@wcstack/state` は UI と状態の唯一の契約としてパス文字列を使います。
`<wcs-ws>` はこのモデルに自然に適合します:

- 状態が `url` を決定、または `trigger` を発火
- `<wcs-ws>` が接続を開いて管理
- 受信データが `message` として、ステータスが `connected`、`loading`、`error` として返る
- UI は WebSocket のグルーコードを書かずにそれらのパスにバインド
- 送信データは `send` プロパティ経由で流れる

リアルタイム通信が通常の状態更新と同じように見えるようになります。

## フレームワーク連携

`<wcs-ws>` は CSBC の `wc-bindable-protocol` 契約を公開するため、`@wc-bindable/*` の薄いアダプタを通じて任意のフレームワークで動作します。

### React

```tsx
import { useWcBindable } from "@wc-bindable/react";
import type { WcsWsValues } from "@wcstack/websocket";

interface ChatMessage { type: string; content: string; }

function Chat() {
  const [ref, { message, connected, loading }] =
    useWcBindable<HTMLElement, WcsWsValues<ChatMessage>>();

  return (
    <>
      <wcs-ws ref={ref} url="wss://example.com/ws" auto-reconnect />
      {loading && <p>接続中...</p>}
      {connected && <p>接続済み</p>}
      {message && <pre>{JSON.stringify(message)}</pre>}
    </>
  );
}
```

### Vue

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";
import type { WcsWsValues } from "@wcstack/websocket";

interface ChatMessage { type: string; content: string; }

const { ref: socket, values } = useWcBindable<HTMLElement, WcsWsValues<ChatMessage>>();
</script>

<template>
  <wcs-ws ref="socket" url="wss://example.com/ws" auto-reconnect />
  <p v-if="values.loading">接続中...</p>
  <p v-else-if="values.connected">接続済み</p>
  <pre v-if="values.message">{{ values.message }}</pre>
</template>
```

テンプレート ref は静的に名前で書きます（`ref="socket"`）。`<script setup>` の `:ref="…"` には ref が剥がされた値（`null`）が渡り、アダプターは束縛しません。

### Svelte

```svelte
<script>
import { wcBindable } from "@wc-bindable/svelte";

let message = $state(null);
let connected = $state(false);
</script>

<wcs-ws url="wss://example.com/ws" auto-reconnect
  use:wcBindable={{ onUpdate: (name, v) => {
    if (name === "message") message = v;
    if (name === "connected") connected = v;
  }}} />

<p>{connected ? "接続済み" : "切断"}</p>
{#if message}
  <pre>{JSON.stringify(message)}</pre>
{/if}
```

### Solid

```tsx
import { createWcBindable } from "@wc-bindable/solid";
import type { WcsWsValues } from "@wcstack/websocket";

interface ChatMessage { type: string; content: string; }

function Chat() {
  const [values, directive] = createWcBindable<WcsWsValues<ChatMessage>>();

  return (
    <>
      <wcs-ws ref={directive} url="wss://example.com/ws" auto-reconnect />
      <Show when={values.connected} fallback={<p>切断</p>}>
        <p>接続済み</p>
      </Show>
      <Show when={values.message}>
        <pre>{JSON.stringify(values.message)}</pre>
      </Show>
    </>
  );
}
```

### Vanilla — `bind()` を直接利用

```javascript
import { bind } from "@wc-bindable/core";

const wsEl = document.querySelector("wcs-ws");

bind(wsEl, (name, value) => {
  console.log(`${name} changed:`, value);
});
```

## 設定

```javascript
import { bootstrapWebSocket } from "@wcstack/websocket";

bootstrapWebSocket({
  autoTrigger: true,
  triggerAttribute: "data-wstarget",
  tagNames: {
    ws: "wcs-ws",
  },
});
```

`bootstrapWebSocket()` は、持っていないオプション、既定値と型の違う値（`null` や、オブジェクトの所の配列を含む）、定義していない `tagNames` のキー、文字列でないタグ名で例外を投げます。当てる前にすべてのオプションを確かめるので、投げたときは何も当てません。値が `undefined` のオプションは飛ばします。

## 設計メモ

- **4.8 から、接続時の判断はマイクロタスクを 1 つ待つ。** 接続するか、どの `url` へかは、`connectedCallback`（と `url` の変化）の 1 マイクロタスク後に、そのときの入力で決める（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）。`@wcstack/router` はパラメータだけの遷移でルートの要素を入れ直し、`@wcstack/state` が次のルートの入力を書くのはその後 — その場で接続すると、前のルートのソケットを開いてから閉じていた。`connect()` / `trigger` はその場で接続し、同じタスクの `close()` は待っている接続を取り消す。4.26 から、同じ判断は、そのときの `url` が空なら接続を閉じ、開いている（開こうとしている）接続と同じ `url` なら何もしない。
- **4.11 から、開く途中のソケットは開いてから閉じる:** ハンドシェイクの途中で `<wcs-ws>` を外す（ルートを離れる、`if:` の枝を閉じる）、`url` を変える、`close()` すると、終わりをその場で知らせ（`connected: false`、`loading: false`、`readyState` `3`）、ソケットを手放し — そこからは何も要素に届かない — 開いたときに閉じる（失敗したら捨てる）。Chromium の警告「WebSocket is closed before the connection is established.」はもう出ない。back/forward cache の経路（`pagehide`）だけは、使用中のソケットがページを cache から外すので、その場で閉じる。
- `message`、`connected`、`loading`、`error`、`readyState` は **出力ステート**
- `url`、`trigger`、`send` は **入力 / コマンドサーフェス**
- `trigger` は意図的に単方向: `true` を書き込むと接続、リセットで完了を通知
- `send` は即時送信後に `null` にリセット — 送信のたびに値を設定する
- JSON メッセージは受信時に自動パース、オブジェクトは送信時に自動文字列化
- `manual` は接続タイミングを明示的に制御したい場合に有用
- 自動再接続は異常切断時のみ発動（コード 1000 以外。`reconnect-on` があれば、そこに書いたコード）
- **`errorInfo` タクソノミ**: `error` に現れるのと同じ失敗を、シリアライズ可能な `WcsIoErrorInfo`（安定した `code` / `phase` / `recoverable`）に分類する**追加的な**バインド可能出力（`wcs-ws:error-info-changed`）です。`error` の形状は変えません。`url` を指定しない `connect()` は `invalid-argument`（phase `start`、回復不可）、open 前の `send()` は `invalid-state`（phase `execute`、回復不可——先に connect が必要）、`new WebSocket()` の構築例外またはプラットフォームの `error` Event は `connection-error`（phase `execute`、**`recoverable: true`**——接続エラーは通常一過性で、再接続で回復しうる）です。`errorInfo` は `error` と同じタイミングで遷移し（`error` と共にクリアされる）ます。共有の `WcsIoErrorInfo` 型と `WCS_WEBSOCKET_ERROR_CODE` 定数は export 済みです。

## アクセシビリティ

**WCAG 2.2.2 Pause, Stop, Hide（一時停止・停止・非表示）**: 見えるコンテンツを書き換え続けるライブフィードには、ユーザーが使える一時停止が要る。部品はこのタグに揃っている — `close` でストリームが止まり、`connect` で再開する — ので、基準のコストはそこへ配線した可視のトグル 1 つ。一時停止では*更新*を止め、読むために止めた内容を消さないこと。追記型のメッセージログにはコンテナへの `role="log"`（[`examples/websocket-chat`](https://github.com/wcstack/wcstack/tree/main/examples/websocket-chat) と同様）で、新着がスクリーンリーダーに polite に読まれる。

## ライセンス

MIT
