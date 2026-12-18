# @wcstack/broadcast

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/broadcast` は wcstack エコシステム向けのヘッドレスなタブ間メッセージングコンポーネントです。

これは視覚的な UI ウィジェットではありません。
`@wcstack/fetch` がネットワークリクエストをリアクティブな状態に変え、`@wcstack/websocket` がソケットをリアクティブな状態に変えるのと同じように、**同一オリジンのコンテキスト間メッセージングをリアクティブな状態に変える非同期プリミティブノード**です。

`<wcs-broadcast>` は wc-bindable トークンプロトコルが**コンテキスト境界**をまたぐショーケースです。BroadcastChannel は、同じチャンネル名上の他のすべての同一オリジンコンテキスト（タブ・iframe・worker）にすべての post を配信しますが、送信者自身には決して配信しません。そのため、トークンプロトコルの両方向はタブを*またいで*はじめてループを閉じます。

- **post**（`state → element`）— command-token プロトコル経由（`command.post: $command.send`）
- **message**（`element → state`）— event-token プロトコル経由（`eventToken.message: onMessage`）

`@wcstack/state` と組み合わせると、`<wcs-broadcast>` はパス契約を通じて直接バインドできます。

- **入力面**: `name`, `manual`
- **コマンド面**: `open`, `post`, `close`
- **出力状態面**: `message`, `error`, `errorInfo`

つまり、タブ間の同期を HTML 上で宣言的に表現でき、UI 層に `new BroadcastChannel()` / `postMessage()` / `onmessage` リスナ、後始末のグルーコードを書く必要がありません。

`@wcstack/broadcast` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います。

- **Core**（`BroadcastCore`）がチャンネルのライフサイクル、post、structured clone による受信、エラー処理を担当
- **Shell**（`<wcs-broadcast>`）がその状態を DOM 属性・ライフサイクル・宣言的コマンドに接続
- **Binding Contract**（`static wcBindable`）が観測可能な `properties`・書き込み可能な `inputs`・呼び出し可能な `commands` を宣言

## なぜ存在するのか

BroadcastChannel API は `fetch` や `WebSocket` と同様、値を非同期に生み出すソースですが、**自己除外的**です。すなわち、あるコンテキストは自分自身の post を決して受信しません。命令的に書くと、チャンネルの構築・`message` / `messageerror` リスナの配線・解体時のクローズが必要になります。

`@wcstack/broadcast` はそのロジックを再利用可能なコンポーネントに押し込み、結果をバインド可能な状態として公開します。タブ間の通知が命令的なコールバック配線ではなく、**状態遷移**になります。

> **自己除外 — ページを 2 つのタブで開くこと。** あるコンテキストは自分自身の post を受信しないため、1 つのタブにある単一の `<wcs-broadcast>` は、自分の `post` が `message` に反映されるのを見ることはありません。往復は、**別の**コンテキスト（別のタブ、または同じチャンネル名の別の `<wcs-broadcast>`）が listen しているときにのみ閉じます。この README のデモは、ページが 2 つのタブで開かれていることを前提とします。

> **同一オリジンのみ、structured clone。** BroadcastChannel は 1 つのオリジン内で動作します。ペイロードはブラウザの structured clone に乗るため、オブジェクトはそのまま渡されます — **JSON の往復は無く**、文字列化も不要です。クローン不可能なペイロード（関数、DOM ノード、フレームワークのリアクティブなプロキシ）は throw せず `error` プロパティを通じて `DataCloneError` を表面化し、4.6 から要素が 1 回警告します（`[wcs/post-uncloneable]`）。Vue の `toRaw()` は 1 段しか剥がさない — `filter` やスプレッドで作った行の一覧はまだプロキシを持つ — ので、深い素の写し（`JSON.parse(JSON.stringify(value))`）を post してください。

## インストール

```bash
npm install @wcstack/broadcast
```

## クイックスタート

### 1. メッセージを送信（post）

post は DOM クリック（autoTrigger）または command-token から起動します。

```html
<script type="module" src="https://esm.run/@wcstack/broadcast/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-broadcast id="bc" name="room"></wcs-broadcast>

<!-- 任意の DOM トリガ: クリックでリテラルテキストを post -->
<input id="msg" value="hello" />
<button data-broadcast-target="bc" data-broadcast-from="#msg">Send</button>
<button data-broadcast-target="bc" data-broadcast-text="ping">Ping</button>
```

`data-broadcast-text` はリテラル文字列を post します。`data-broadcast-from` はセレクタにマッチした要素の `value`（なければ `textContent`）を post します。

### 2. タブ間カウンタ（command-token + event-token）

1 つの要素に双対性が同居します。`post` は command-token から配線され、受信する `message` は event-token 経由で受け取ります。これを 2 つのタブで開いて "Bump" をクリックすると、各タブのカウントが同期します。

```html
<wcs-state>
  <script type="module">
    export default {
      count: 0,
      $commandTokens: ["send"],
      $eventTokens: ["onMessage"],
      bump() {
        this.count = this.count + 1;
        this.$command.send.emit(this.count);   // state → element → 他のタブ
      },
      $on: {
        onMessage: (state, event) => {          // 他のタブ → element → state
          state.count = event.detail;
        }
      }
    };
  </script>
</wcs-state>

<wcs-broadcast name="counter" data-wcs="
  command.post:       $command.send;
  eventToken.message: onMessage
"></wcs-broadcast>

<button data-wcs="onclick: bump">Bump</button>
<p data-wcs="textContent: count"></p>
```

リテラルの `name="counter"` は、要素が接続したときにチャンネルに入ります —— `@wcstack/state` がページを束縛する前、たとえば `<wcs-state src>` のファイルが読み込まれる前です。その間に別のタブが post したメッセージは `eventToken.message` が付く前に出され、`onMessage` には届きません。それが困るときは、名前を状態から渡すか（`data-wcs="name: channelName; …"`。チャンネルはページが束縛されてから開きます）、`message:` をプロパティとしても束ねてください（要素が持っている最後のメッセージは受け取れますが、それより前のものは失われたままです）。4.33 から、`@wcstack/state` の diagnostics アドオンが、ページを束縛した時点でそういうメッセージを持っていた要素を名指しし（`[wcs/event-before-binding]`）、`@wcstack/lint` が `eventToken.message` と並ぶリテラルの `name` を同じ code で警告します（`manual` があるとき、`message` もプロパティとして束ねているときは言いません）。[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §31 を参照してください。

### 3. 受信した値を state にミラーする

最新のメッセージを*読む*だけなら event-token は不要です — `message` を直接バインドしてください。

```html
<wcs-state>
  <script type="module">
    export default { incoming: null };
  </script>
</wcs-state>

<wcs-broadcast name="room" data-wcs="message: incoming"></wcs-broadcast>
<p data-wcs="textContent: incoming"></p>
```

## 属性 / 入力（Attributes / Inputs）

| 属性      | 型      | 既定値  | 説明                                                                         |
| --------- | ------- | ------- | ---------------------------------------------------------------------------- |
| `name`    | string  | `""`    | 参加するチャンネル名。変更すると新しいチャンネルで開き直す。                  |
| `manual`  | boolean | `false` | 接続時や `name` 変更時にチャンネルを自動で開かない。代わりに `open()` を呼ぶ。接続時と各 `name` 変更時に評価される。`observedAttributes` に**含まれない**ため、既に接続済みの要素で `manual` をトグルしても即座の効果はない（*次回*の接続や `name` 変更時の挙動を変えるだけ）。 |

**`null` と `undefined`。** 2 つの入力（`name`・`manual`）はどちらも属性に対応し、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはなく、その名前のチャンネルを開くこともありません（`@wcstack/state` は 5.0（未リリース）から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。`name` をクリアしても開いているチャンネルは閉じません — 閉じるには `close()` を呼びます。

### DOM トリガ属性（autoTrigger、クリックで post）

| 属性                    | 付与先         | 説明                                                                    |
| ----------------------- | -------------- | ----------------------------------------------------------------------- |
| `data-broadcast-target` | トリガボタン   | 駆動する `<wcs-broadcast>` の id。                                      |
| `data-broadcast-text`   | トリガボタン   | post するリテラルテキスト（優先される。空文字列も有効）。               |
| `data-broadcast-from`   | トリガボタン   | CSS セレクタ。マッチした要素の `value`（なければ `textContent`）を post。 |

> DOM トリガによる `post` は fire-and-forget で、決して reject しません。post 失敗（例: クローン不可能なペイロード — 文字列しか post しない DOM トリガからは発生しない）は `error` プロパティを通じて現れます。

## 観測可能なプロパティ（出力）

| プロパティ | イベント                 | 説明                                                                                 |
| --------- | ------------------------ | ------------------------------------------------------------------------------------ |
| `message` | `wcs-broadcast:message`  | チャンネル上の他のコンテキストから受信した直近の値（structured clone のコピー）。このコンテキスト自身の post では決して設定されない。 |
| `error`   | `wcs-broadcast:error`    | 正規化された `{ name, message }` — `DataCloneError`（クローン不可能な post）、`DataError`（ピアのメッセージをデシリアライズできなかった）、`InvalidStateError`（開いているチャンネルが無い状態での post — メッセージは失われ、要素が `[wcs/command-not-ready]` で警告する。チャンネルがまた開くまで 1 回 — 4.8 から。それまでは 1 要素につき 1 回）、または `NotSupportedError`（BroadcastChannel が利用不可）。 |
| `errorInfo` | `wcs-broadcast:error-info-changed` | シリアライズ可能な失敗タクソノミ `WcsIoErrorInfo \| null`（安定した `code` / `phase` / `recoverable`）。`error` と同じ失敗から導出される。追加的で、`error` の形状は不変。 |

## コマンド

| コマンド | 説明                                                                                    |
| ------- | --------------------------------------------------------------------------------------- |
| `open`  | `name` 属性で指定されたチャンネルに参加する（既に開いているチャンネルは閉じる）。       |
| `post`  | structured clone 可能な値を他のすべてのコンテキストに post する（reject しない — 失敗は `error` へ）。 |
| `close` | チャンネルから離脱する（冪等）。                                                        |

5.0（未リリース）から、宣言は `post` が要るものを言います: `requires: ["name"]`（要素は name があるときだけチャンネルを開く。`manual` の要素は `open()` も待つ）。wc-bindable の印で、道具のための宣言です。binder は今までどおり呼び、チャンネルが開いていないときの post は今までどおり拒まれます（`[wcs/command-not-ready]`）。

状態からの起動には command-token プロトコルを使います。

```html
<wcs-broadcast name="room" data-wcs="command.post: $command.send"></wcs-broadcast>
```

## `:state()` による CSS スタイリング

`<wcs-broadcast>` は 1 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。`<wcs-broadcast>` には
`loading`/`connected` のような boolean 出力は無く（post とチャンネルのオープンは
同期的です）、反映されるのは `error` のみです。

| ステート | on になる条件 |
|----------|----------------|
| `error` | `wcs-broadcast:error` が非 `null` の detail で発火（`null` でクリア） |

```css
form:has(wcs-broadcast:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-broadcast>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-broadcast:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["error"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-error` 属性にミラーします。Elements パネルを開いておけば、
  トグルのたびにハイライトされます:

  ```html
  <wcs-broadcast name="room" debug-states></wcs-broadcast>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## 注意点と制約

- **4.8 から、入れ直しはマイクロタスクでチャンネルを開く。** 最初の接続はその場で開くので、同じタスクの post は送られる。入れ直しは 1 マイクロタスク後に、そのときの `name` で開く（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）。`@wcstack/router` はパラメータだけの遷移でルートの要素を入れ直し、`@wcstack/state` が次のルートの入力を書くのはその後。`open()` はその場で開き、同じタスクの `close()` は待っている open を取り消す。
- **自己除外は意図的。** あるコンテキストは自分自身の post を決して受信しません — これは BroadcastChannel の契約であり、バグではありません。往復を見るには、第 2 のコンテキスト（タブ/iframe/worker、または同じチャンネル名の第 2 の `<wcs-broadcast>`）を listen させてください。*同じ*タブ内の 2 つの `<wcs-broadcast name="x">` 要素は互いに受信します（別々のチャンネルオブジェクトだから）。単一の要素が自分自身に話しかける場合だけは受信しません。
- **`name` は監視される。** `<wcs-clipboard>` と異なり、`<wcs-broadcast>` は `name` に対して `observedAttributes` を実装します。接続中（かつ非 `manual`）に `name` 属性を変更すると、古いチャンネルを閉じて新しいチャンネルを開きます。`name` をクリアする（空文字列にする、または属性を削除する）のは close *ではありません*。別の `name` に切り替えるか、明示的に `close()` を呼ぶまで、以前開いたチャンネルは維持されます。空でない新しい値だけが切り替えをトリガします。
- **ワイヤエンコーディングは無い。** ペイロードは structured clone を使うため、JSON の stringify/parse ステップはありません（テキストワイヤで送る `<wcs-ws>` と異なります）。オブジェクトを直接 post すると、受信側はディープコピーを得ます。クローン不可能な値は `error` 経由で `DataCloneError` として失敗します。
- **接続状態は無い。** BroadcastChannel は構築された瞬間に「開いて」います — connecting/ハンドシェイク段階も、`readyState` も、再接続もありません（必要ないため）。Shell は接続時に同期的に開くので `connectedCallbackPromise` は即座に resolve する（解決済み promise）が、`hasConnectedCallbackPromise = true` として公開されており、state バインダ / SSR がスナップショット前に一様に readiness を await できます。
- **再接続で開き直す。** 要素を削除して再挿入すると `connectedCallback` が再度実行され、`name` 属性（真実の源）からチャンネルを開き直します。`disconnectedCallback` がそれを閉じます。
- **エラー処理。** `<wcs-broadcast>` は実行時の失敗で throw しません。BroadcastChannel コンストラクタの欠如、クローン不可能な post、デシリアライズ失敗は `error` プロパティ / `wcs-broadcast:error` イベントを通じて表面化します — `post()` は resolve し、決して reject しません。観測・対処するには `error` をバインドしてください。メッセージが失われる post は警告もします: 開いているチャンネルが無いときは `[wcs/command-not-ready]`（4.5 から。4.8 からはチャンネルがまた開くまで 1 回、それまでは要素ごとに 1 回）、structured clone で写せない値では `[wcs/post-uncloneable]`（4.6 から、要素ごとに 1 回）。
- **`errorInfo` タクソノミ。** `error` に現れるのと同じ失敗を、シリアライズ可能な `WcsIoErrorInfo`（安定した `code` / `phase` / `recoverable`）に分類する**追加的な**バインド可能出力（`wcs-broadcast:error-info-changed`）です。`error` の形状は変えません。`BroadcastChannel` コンストラクタの欠如（`NotSupportedError`）は `capability-missing`（phase `probe`）、クローン不可能な post（`DataCloneError`——呼び出し側入力の不備）は `invalid-argument`（phase `execute`）、その他（`DataError` のデシリアライズ失敗、`InvalidStateError`、`Error` フォールバック）は `broadcast-error`（phase `execute`）です。いずれも `recoverable: false`（同じ入力を再送しても回復しません）。`errorInfo` は `error` と同期して遷移し（同じタイミングで、`error` と共にクリアされる）ます。共有の `WcsIoErrorInfo` 型と `WCS_BROADCAST_ERROR_CODE` 定数は export 済みです。

## ヘッドレス利用（`BroadcastCore`）

Core はグローバルな `BroadcastChannel` 以外に DOM 依存を持たず、`@wc-bindable/core` の `bind()` と直接組み合わせて使えます。

```typescript
import { BroadcastCore } from "@wcstack/broadcast";

const bus = new BroadcastCore();
bus.addEventListener("wcs-broadcast:message", (e) => {
  console.log((e as CustomEvent).detail); // 受信した値
});

bus.open("room");
bus.post({ type: "hello", at: Date.now() });
// ...後で
bus.close();
```

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## ライセンス

MIT
