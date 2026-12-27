# @wcstack/sse

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/sse` は wcstack エコシステムのためのヘッドレス Server-Sent Events（`EventSource`）コンポーネントです。

視覚的な UI ウィジェットではありません。
SSE ストリームとリアクティブな状態をつなぐ **単方向 I/O ノード** です。

`@wcstack/state` と組み合わせると、`<wcs-sse>` はパス契約を通じて直接バインドできます:

- **入力 / コマンドサーフェス**: `url`, `trigger`（加えて接続オプション `withCredentials`, `events`, `raw`, `endData`, `manual`）
- **出力ステートサーフェス**: `message`, `connected`, `loading`, `error`, `errorInfo`, `readyState`

つまり、サーバーからのストリーミングプッシュを HTML 内で宣言的に表現できます。UI レイヤーに `new EventSource()`、`onmessage`、接続管理のグルーコードを書く必要はありません。

`@wcstack/sse` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います:

- **Core** (`SseCore`) が接続、メッセージのパース、非同期状態を処理
- **Shell** (`<wcs-sse>`) がその状態を DOM 属性、ライフサイクル、宣言的コマンドに接続
- **Binding Contract** (`static wcBindable`) が観測可能な `properties`、書き込み可能な `inputs`、呼び出し可能な `commands` を宣言

## `@wcstack/websocket` との関係

`<wcs-sse>` は `<wcs-ws>` の **受信専用・単方向** の対応物です。形は同じですが、SSE の方がシンプルです:

| | `<wcs-ws>` | `<wcs-sse>` |
|---|---|---|
| 方向 | 双方向 | **サーバー → クライアントのみ** |
| 送信 | `send` / `sendMessage()` | —（利用不可） |
| 再接続 | 手動（`auto-reconnect`） | **ネイティブ**（ブラウザが処理）。HTTP のエラーの後は `auto-reconnect`（4.9 から） |
| 名前付きイベント | — | **`events` 属性**（`event:` フィールド） |
| ワイヤフォーマット | テキスト/バイナリフレーム | UTF-8 テキストのみ |

ストリームを消費するだけなら `<wcs-sse>` を選ぶとよいでしょう。設定すべき項目が少なく、再接続も自動です。

## インストール

```bash
npm install @wcstack/sse
```

## クイックスタート

### 1. 状態からのリアクティブストリーム

`<wcs-sse>` が DOM に接続され `url` が設定されると、自動的に `EventSource` を開きます。JSON ペイロードは自動パースされます。

```html
<script type="module" src="https://esm.run/@wcstack/sse/auto"></script>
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

  <wcs-sse
    url="/events"
    data-wcs="message: lastMessage; connected: isConnected; loading: isLoading">
  </wcs-sse>

  <p data-wcs="textContent: connectionLabel"></p>
  <pre data-wcs="textContent: lastMessageJson"></pre>
</wcs-state>
```

これがデフォルトモードです:

- `url` を設定
- `message` を受け取る
- 任意で `connected`、`loading`、`error`、`readyState` もバインド

**すべてのイベントをハンドラーで受けるなら、`url` は状態から渡す。** `message:` のバインディングが読むのは最新のイベントで、それならリテラルの `url` で構いません: 出力は要素が持っている値から状態を初期化します。すべてのイベントを見る `$on` ハンドラー（`eventToken.message: queueEvent`）は別です。リテラルの `url="/events"` で動き出す要素は `<wcs-state src>` のファイルが読み込まれる前に接続し、`eventToken.` が付く前に出したイベント —— ストリームが最初に送るスナップショット —— はハンドラーに届きません（継ぎ目アプリ counter-assist では、8 人待っているのに 0 人と表示されました）。動き出すための入力を状態から渡せば、ストリームはページが束縛されてから開きます:

```html
<wcs-sse data-wcs="url: streamUrl; eventToken.message: queueEvent"></wcs-sse>
```

`message:` をプロパティとしても束ねると、要素が持っている最後のイベントは受け取れますが、それより前のものは失われたままです。4.33 から、`@wcstack/state` の diagnostics アドオンが、ページを束縛した時点でそういうイベントを持っていた要素を名指しし（`[wcs/event-before-binding]`）、`@wcstack/lint` が `eventToken.message` と並ぶリテラルの `url` を同じ code で警告します（`manual` があるとき、`message` もプロパティとして束ねているときは言いません）。[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §31 を参照してください。

### 2. `message` の形

受信したすべてのイベント — 名前なしの `message` に加えて、サブスクライブした名前付きイベント — は単一のオブジェクトとして届きます:

```ts
{
  event: string;        // イベントタイプ（名前なしイベントは "message"）
  data: unknown;        // パース済みペイロード（`raw` 指定時は生の文字列）
  lastEventId: string;  // SSE の `id:` フィールド（存在する場合）
}
```

state 側のコードは `event` で分岐して処理を決めます。これにより、SSE の名前付きイベントをサポートしつつ、バインディングサーフェスを静的に宣言された単一のプロパティに保てます。

### 3. 名前付きイベント

SSE ストリームは `event:` フィールドでイベントにラベルを付けられます:

```
event: price
data: {"symbol":"AAPL","value":189.2}

event: trade
data: {"side":"buy","qty":10}
```

受け取りたい名前を `events` 属性に列挙します（カンマ区切り）。これらは同じ `message` プロパティに集約され、`message.event` でどれが発火したかが分かります。

```html
<wcs-sse
  url="/market"
  events="price, trade"
  data-wcs="message: lastEvent">
</wcs-sse>
```

名前なしの `data:` 行は、設定なしで常に `message`（イベントタイプ `"message"`）として届きます。

### 4. 生テキストストリーム

デフォルトでは、JSON としてパースできる文字列ペイロードは自動パースされます。リテラルな文字列が欲しいプレーンテキストストリーム（ログ、進捗、トークンストリーム）では — そして `"123"` が数値 `123` になるような驚きを避けるため — `raw` を設定します。

```html
<wcs-sse url="/log" raw data-wcs="message: lastLine"></wcs-sse>
```

### 5. `trigger` による手動接続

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
      openStream() {
        this.shouldConnect = true;
      },
    };
  </script>

  <wcs-sse
    url="/events"
    manual
    data-wcs="trigger: shouldConnect; message: lastMessage; connected: isConnected">
  </wcs-sse>

  <button data-wcs="onclick: openStream">接続</button>
  <p data-wcs="textContent: connectionLabel"></p>
</wcs-state>
```

`trigger` は **単方向のコマンドサーフェス** です:

- `true` を書き込むと接続試行（`connect()`）を開始
- 試行開始後に自動で `false` にリセット
- リセット時に `wcs-sse:trigger-changed` を発火

```
外部からの書き込み:  false → true   イベントなし（接続を開始）
自動リセット:        true  → false  wcs-sse:trigger-changed を発火
```

注意: `trigger` は常に自動リセットを行い `wcs-sse:trigger-changed` を発火しますが、新しい接続が開くことは **保証しません**。`url` が未設定の場合、または要素がすでに同じ `url` に接続済みの場合、`connect()` は no-op になり（後者は upgrade の二重発火を吸収する冪等ガードです）、その場合はリセットのみが発火します。同じ `url` を開き直す必要がある場合は、先に `close()` を呼んでください。

## 再接続

`EventSource` は接続が切れると自分で再接続し、サーバーが SSE の `retry:` フィールドで遅延を制御します。HTTP のエラーの後は諦めてそれきりです — `auto-reconnect` が開き直さない限り（下の **諦めたストリーム**）。

`<wcs-sse>` はこれを状態として表面化します:

- ブラウザが再接続中は、`loading` が `true`、`connected` が `false`、`readyState` が `CONNECTING (0)`
- 恒久的な失敗（例: 非 2xx レスポンス、誤ったコンテンツタイプ）の場合、`readyState` が `CLOSED (2)` になり `loading` が `false`
- `error` は最新のエラー `Event` を保持

再接続を止めるには、`close()` を呼ぶ、`url` をクリアする（4.26 から）、または DOM から要素を削除する。

**再接続の後に取りこぼしを埋めるのは、サーバーとページの仕事です。** ブラウザが再接続で `Last-Event-ID` を送るのは、ストリームが `id:` 付きのイベントを届けた後だけです。スナップショットを読んでからストリームを開くページは、最初の切断の時点で 1 つも受け取っていないので、再接続は何も求めず、その間の変更は失われ、`connected` はまた `true` になります。ストリームに始める位置を渡してください — スナップショットの位置を URL に入れる（`data-wcs="url: eventsUrl"` と、`"/api/events?since=" + this.streamSince` を返す getter）か、サーバーが最初に今の `id:` を送る。**開いている間、その位置は変えないでください:** `streamSince` は、ストリームを意図して開く・開き直すときに書きます（スナップショットの位置。開き直しでは最後に当てたイベント）。イベントのたびには書きません。イベントのたびに変わる `url` は、そのたびにストリームを閉じて開き直します — データは正しいままなので、何も気づかせません（docs/seam-apps.ja.md、shift-desk: 30 秒で 15 本の接続）。ページが開き直す間のブラウザ自身の再接続は `Last-Event-ID` を運びます。

**諦めたストリーム。** `CLOSED (2)`（HTTP のエラー: サーバーの再起動中の 502、URL のトークンが期限切れになった 401、誤ったコンテンツタイプ）で終わったストリームを、ブラウザは再試行しません。4.9 から、`auto-reconnect` が開き直します — `<wcs-ws>` と同じ属性、同じ意味です:

```html
<wcs-sse auto-reconnect reconnect-interval="5000" max-reconnects="10"
  data-wcs="url: eventsUrl; message: lastEvent; connected: isConnected"></wcs-sse>
```

- `reconnect-interval` ms（既定 `3000`）待ってから、要素の `url` をその時点のもので開きます — getter が作る `url` は、その間にページが書いたもの（更新したトークンも）を運びます。`url` が無い試行は何もしません。新しい `EventSource` は `Last-Event-ID` を送らないので、サーバーは `url` の位置（上）— ページが最後に書いたもの — から始めます。当て済みのイベントがまた来ることがあるので、id で飛ばしてください。
- 待ちは `reconnect-jitter` で無作為に揺れます: 5.0 から既定で ±50% で、再起動で同時に閉じたストリームが同じ瞬間に開き直しません。`reconnect-jitter="0"` は 4.x と同じくちょうど待ちます。
- 5.1（未リリース）から、`reconnect-backoff="2"` は、試すたびに待ちを 2 倍にします。上限は `max-reconnect-interval` ミリ秒（揺らぎを掛ける前）。書かなければ固定の間隔です。間隔を延ばしている間は、ネットワークが戻ったとき（`online`）とタブがまた表示されたときに、待たずにすぐ試し、次の待ちは `reconnect-interval` から始めます。[`<wcs-ws>`](../websocket/README.ja.md) と同じです。
- 続けて最大 `max-reconnects` 回（既定 `Infinity`）試します。回数はストリームが開いたとき、`connect()` / `trigger` で数え直します。尽きたら、最後の error が残ります。
- 開き直すのは、ブラウザが諦めたストリームだけです。ブラウザが自分で再接続する切断（`CONNECTING`）はブラウザに任せ、`stale-after` が黙ったストリームを開き直すのは別のもの（下）— その場で、数えない — です。その新しいストリームが諦めたら、`auto-reconnect` が引き取ります。
- 待つ間の状態は諦めたときのものです: `connected` と `loading` は `false`、`readyState` は `CLOSED (2)`、`error` / `errorInfo` はその失敗（`recoverable: false` はブラウザがしたことを言う。`auto-reconnect` はそれを変えない）。試行は `connect()` と同じく `loading` を立て、`error` を消します。
- `close()`、`connect()` / `trigger`、要素を外すことが、待っている開き直しを取り消します。属性は、`stale-after` と同じく接続するときに読みます。生成の失敗（`new EventSource()` が投げる、`phase: "start"`）は再試行しません。
- 何も更新しません: `url` の期限切れのトークンは、ページが新しいものを入れるまで（か `max-reconnects` が止めるまで）試行のたびにまた失敗します。

**自分の方針で。** ページが先に何かするとき — トークンを更新してから開き直す — は、`auto-reconnect` を付けずに、`close()` と `trigger` で、いた位置から自分で開き直します。見分けるのは `errorInfo` の `recoverable: false` で、`readyState` だけではありません: 要素が一度も接続していない間も `readyState` は `CLOSED (2)` で、`$watch` は要素の最初の値で 1 回発火するので、`readyState === 2` を見る watch は読み込みのたびに走ります。試行の間隔を延ばしていくなら、元に戻すのは `connected` が `true` になったときで、`errorInfo` が `null` になったときではありません: 試行のたびに `null` になる（上）ので、間隔は決して延びません（docs/seam-apps.ja.md の shift-desk: サーバーが落ちている間ずっと毎秒 1 回）。`EventSource` はページに HTTP の状態を見せないので、401 と 502 は同じに見えます。URL のトークン（`EventSource` はヘッダを送れない）はストリームを開いたときのもので、ネイティブの再接続は期限切れの後もそれを使います: 開き直す前に更新するか、ストリームを cookie で認証してください（`with-credentials`）。

**終わりのあるストリーム。** 送り終えたサーバーは接続を閉じ、`EventSource` は閉じた接続につなぎ直します: サーバーは同じイベントを最初から送り直し、データは正しいままなので、何も気づかせません。そのため多くのサーバーは、最後に終わりの印を送ります — Laravel の `response()->eventStream()` は `</stream>`、LLM の API の多くは `[DONE]`。5.1（未リリース）から、`end-data` にその印を書くと、要素がそこで閉じます:

```html
<wcs-sse url="/events" events="update" end-data="</stream>"
  data-wcs="message: lastEvent; connected: isConnected"></wcs-sse>
```

- 比べるのは、届いたままの `data` の文字列です（JSON として読む前、空白も含めて同じ）。名前なしのイベントと、`events` に書いた名前のイベントを見ます — 上の Laravel の印は `event: update` で届くので、`events="update"` が要ります。
- 印そのものは `message` に流しません。
- `close()` と同じに閉じます: `connected` は `false`、`readyState` は `CLOSED (2)`、`error` は `null` のままで（諦めたストリームは `error` を持つ）、`auto-reconnect` も `stale-after` も開き直しません。また開くのは、`connect()` / `trigger`、`url` の変化、要素の入れ直しです。
- 印を送らずに接続を閉じるだけのサーバーには効きません: ブラウザには、切れた接続と見分けがつきません。

**閉じられずに死んだ接続** — ノートパソコンのスリープ、接続を落とした NAT や proxy — にブラウザは気づきません: ストリームは `OPEN` のまま、`connected` は `true` のままで、何も届きません。4.8 から、`stale-after="60000"` は、その時間（ms）イベントが 1 つも届かない開いたストリームを失われたとみなします: `connected` が `false` になり、`error` が理由を言い（`errorInfo.recoverable` は `true`）、要素は同じ `url` を開き直します。新しい `EventSource` は `Last-Event-ID` を送らないので、位置は URL が運びます（上）。サーバーは、要素が聞くイベント — 名前なし、または `events` の名前 — をそれより短い間隔で送る必要があります。SSE のコメント行（`:`）はイベントではありません。何時間も開いたままのページがほかに通るもの: [開いたままのページ](../../docs/long-lived-pages.ja.md)。

**ページが離れるとき。** 4.26 から、`<wcs-sse>` はページが離れようとするとき（`beforeunload`）にストリームを閉じ、文書が残ればまた開きます。開いたストリームがあるまま全体の遷移が始まると、Firefox はコンソールに `The connection to <url> was interrupted while the page was loading.` と出します — 素の `EventSource` でも同じです — そして間に合うのは `beforeunload` で閉じることだけです（`pagehide` では遅すぎます）。けれども `beforeunload` は、ページが離れることを必ずしも意味しません: WebKit は同じ文書の中の遷移でも出します — Navigation API を通る `@wcstack/router` の遷移すべて（`<wcs-link>`、ガードのリダイレクト、`navigateUrl` の書き込み。戻るは除く）—。「このページを離れますか」に「留まる」と答えたとき、ダウンロードだったリンクも、ページはそのままです。そこで:

- `beforeunload` で、開いている（開こうとしている）ストリームを閉じます: `connected` は正直に `false` になります。閉じるのはすぐです。WebKit だけは、4.32 から、直前に `navigate` イベントの無い `beforeunload` では次のタスクで閉じます（下）。4.32 から 4.37 までは、`navigate` の無い離脱（アドレスバー、タブを閉じる）でどのブラウザも待ち、まれに Firefox が先にメッセージを出しました。5.0 から、待つのは WebKit だけです（`navigator.vendor` で見分けます）。要素が `beforeunload` を聞くのは、そういうストリームか、また開くものがある間だけです: リスナがあるだけでページを back/forward cache から外すブラウザがあります。`auto-reconnect` を待つストリームには開いているものが無く、その開き直しはそのまま進みます。
- 文書が残れば、そのときの `url` でまた開きます: 同じ文書の遷移が確定したとき（Navigation API の `currententrychange`）はすぐに、そうでなければ 1 秒のうちに `pagehide` が来なかったときに。開けば `connected` が `true` になります — 変わったかもしれないものを読み直す `connected` の `$watch`（いずれにせよ要る再接続の処理。[再接続の後に取りこぼしを埋める](#再接続)）がそこで動きます: 間に送られたイベントは届きません。
- `pagehide` では閉じたままです。back/forward cache からの `pageshow`（`persisted`）では、開いていたならまた開きます — `<wcs-ws>` と同じです。
- また開くのは、要素がこうして自分で閉じたストリームだけです: `close()` の後、`url` が無いとき（その間にクリアされた）、ページが一度もつながなかった `manual` の要素は開きません。`connect()` / `trigger` と `url` の変化が、この開き直しを引き取ります。
- **`beforeunload` が `navigate` イベントより先に来るブラウザ**（WebKit。規格の順は逆です）では、`beforeunload` はページが離れる合図になりません: router のリンクのたびに出ます。4.30 から、要素がその順 —— `beforeunload` のすぐ後に `navigate` —— を文書の中で一度見たら、そこでは `beforeunload` で閉じるのをやめ、`pagehide` で閉じます（WebKit は Firefox のメッセージを出しません）。4.32 から、最初のリンクでも開いたままです: 順がまだ分からない文書では閉じるのを次のタスクまで待ち、WebKit の `navigate` は同じタスクの中で来るので、同じ文書の遷移でストリームが閉じることはありません。4.31 までは、ページを読み込んで最初のリンクで閉じて開き直し、4.29 まではリンクのたびに閉じていました —— リンク 5 回でつなぎ直し 5 回、その間にサーバが送ったものは失われました（docs/seam-apps.ja.md、street-reports）。

4.25 までは、要素はここで何もせず、README はページ自身の `beforeunload` リスナで閉じるよう書いていました — router の下の WebKit では、最初の遷移の後ストリームが閉じたままになりました（docs/seam-apps.ja.md、lending-desk）。上げるときは、そのリスナを外してください: 要素が閉じ、また開きます。

## ステートサーフェス vs コマンドサーフェス

### 出力ステート（バインド可能な非同期状態）

| プロパティ | 型 | 説明 |
|------------|------|------|
| `message` | `WcsSseMessage \| null` | 最新の受信イベント `{ event, data, lastEventId }`（JSON 自動パース） |
| `connected` | `boolean` | ストリーム接続中は `true` |
| `loading` | `boolean` | 接続中または再接続中は `true` |
| `error` | `Event \| Error \| null` | 接続エラー |
| `errorInfo` | `WcsIoErrorInfo \| null` | シリアライズ可能な失敗タクソノミ（安定した `code` / `phase` / `recoverable`）。`error` から導出される。追加的で、`error` の形状は不変。 |
| `readyState` | `number` | `EventSource` readyState 定数 |

### 入力 / コマンドサーフェス

| プロパティ | 型 | 説明 |
|------------|------|------|
| `url` | `string` | SSE エンドポイント URL |
| `withCredentials` | `boolean` | リクエストに資格情報を送信 |
| `events` | `string` | サブスクライブする名前付きイベント（カンマ区切り） |
| `raw` | `boolean` | JSON 自動パースを無効化 |
| `endData` | `string` | ストリームを終わらせる `data`。来たら閉じて、つなぎ直さない。接続するときに読む。5.1（未リリース）から |
| `autoReconnect` | `boolean` | ブラウザが諦めたストリーム（HTTP のエラー）を開き直す。接続するときに読む。4.9 から |
| `reconnectInterval` | `number` | 開き直しの前に待つ時間（ms、既定 `3000`）。4.9 から |
| `reconnectJitter` | `number` | 待ちを無作為に揺らす割合（既定 `0.5`）。5.0 から |
| `reconnectBackoff` | `number` | 次の待ちに掛けていく倍率（既定 `1`: 固定の間隔）。5.1（未リリース）から |
| `maxReconnectInterval` | `number` | 待ちの上限（ms、揺らぎを掛ける前。既定は無し）。5.1（未リリース）から |
| `maxReconnects` | `number` | 続けて開き直す最大回数（既定 `Infinity`）。ストリームが開くと数え直す。4.9 から |
| `staleAfter` | `number` | イベントが届かない時間（ms）がこれを超えた開いたストリームを、失われたとみなして開き直す（`0`: しない）。接続するときに読む。4.8 から |
| `trigger` | `boolean` | 単方向の接続トリガー |
| `manual` | `boolean` | DOM 接続時の自動接続を無効化 |

**`null` と `undefined`。** 属性に対応する入力（`url`・`withCredentials`・`events`・`raw`・`endData`・`autoReconnect`・`reconnectInterval`・`reconnectJitter`・`reconnectBackoff`・`maxReconnectInterval`・`maxReconnects`・`staleAfter`・`manual`）は、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはなく、`/null` や `/undefined` へ接続することもありません（`@wcstack/state` は 5.0 から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。4.26 から、クリアした `url` —— `null`、`""`、属性の除去 —— はストリームを閉じます: `connected`・`loading`・`readyState` がそのイベントとともに閉じた値になり、待っている `auto-reconnect` も外します。サインアウトで `null` を返す getter は、前の利用者のストリームを閉じます。4.25 までは開いたまま届き続け、`close()` を呼ぶ必要がありました。`manual` の要素のストリームも閉じます（閉じることは接続ではありません）。判断はマイクロタスクで行うので（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）、同じタスクでクリアして書き戻した `url` は、閉じも開き直しもしません。`undefined` はマークアップの `url` に戻します: 今と違えばその `url` へ張り直し、無ければ閉じます。`trigger` はどちらも無視します。

## `:state()` による CSS スタイリング

`<wcs-sse>` は 3 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `connected` | `wcs-sse:connected-changed` が `true` で発火（`false` でクリア） |
| `loading` | `wcs-sse:loading-changed` が `true` で発火（`false` でクリア） |
| `error` | `wcs-sse:error` が非 `null` の detail で発火（`null` でクリア） |

```css
wcs-sse:state(connected) ~ .indicator { color: green; }

wcs-sse:state(loading) ~ .spinner { display: block; }
wcs-sse:state(loading) ~ .spinner { display: none; } /* デフォルト */

form:has(wcs-sse:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-sse>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-sse:not(:defined)` と組み合わせてください。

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
  <wcs-sse url="/api/stream" debug-states></wcs-sse>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## アーキテクチャ

`@wcstack/sse` は CSBC アーキテクチャに従います。

### Core: `SseCore`

`SseCore` は純粋な `EventTarget` クラスです。以下を内包します:

- `EventSource` 接続管理
- `message` に集約される名前付きイベントのサブスクリプション
- JSON メッセージパース（`raw` でオプトアウト可能）
- 非同期状態遷移
- 観測可能な状態と呼び出し可能なコマンドの `wc-bindable-protocol` 宣言

`EventTarget` と `EventSource` をサポートする任意のランタイムでヘッドレスに動作します。

### Shell: `<wcs-sse>`

`<wcs-sse>` は `SseCore` の薄い `HTMLElement` ラッパーです。以下を追加します:

- 属性 / プロパティマッピング
- DOM ライフサイクル統合
- ページが離れるとき: `beforeunload` / `pagehide` / `pageshow`（[再接続](#再接続)）
- `trigger` などの宣言的ヘルパー
- DOM 向け設定のための `wc-bindable-protocol` inputs

### Target injection

Core は **target injection** により Shell 上で直接イベントを発火するため、イベントの再ディスパッチは不要です。

## ヘッドレス利用（Core 単体）

`SseCore` は DOM なしで単体利用できます。`static wcBindable` を宣言しているため、`@wc-bindable/core` の `bind()` で状態をサブスクライブできます:

```typescript
import { SseCore } from "@wcstack/sse";
import { bind } from "@wc-bindable/core";

const core = new SseCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

core.connect("/events", { events: ["price", "trade"] });

// クリーンアップ
core.close();
unbind();
```

`EventTarget` と `EventSource` が利用可能な任意のランタイムで動作します。

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## プログラムからの利用

```javascript
const sseEl = document.querySelector("wcs-sse");

// 手動接続
sseEl.connect();

console.log(sseEl.message);    // 最新の { event, data, lastEventId }
console.log(sseEl.connected);  // boolean
console.log(sseEl.loading);    // boolean
console.log(sseEl.error);      // エラー情報 or null
console.log(sseEl.readyState); // EventSource readyState

// 切断
sseEl.close();
```

## 要素一覧

### `<wcs-sse>`

| 属性 | 型 | デフォルト | 説明 |
|------|------|------------|------|
| `url` | `string` | — | SSE エンドポイント URL |
| `with-credentials` | `boolean` | `false` | クロスオリジンで資格情報を送信 |
| `events` | `string` | — | サブスクライブする名前付きイベント（カンマ区切り） |
| `raw` | `boolean` | `false` | JSON 自動パースを無効化 |
| `end-data` | `string` | — | この文字列を `data` に持つイベントで、ストリームを閉じる（`message` には流さない）。5.1（未リリース）から |
| `auto-reconnect` | `boolean` | `false` | ブラウザが諦めたストリーム（HTTP のエラー、`readyState` が `CLOSED`）を開き直す。4.9 から |
| `reconnect-interval` | `number` | `3000` | 開き直しの前に待つ時間（ms）。4.9 から |
| `reconnect-jitter` | `number` | `0.5` | 待ちを無作為に揺らす割合。`0`（ちょうど）から `1`。`<wcs-ws>` と同じ。5.0 から。4.x はちょうど待った |
| `reconnect-backoff` | `number` | `1` | ストリームが閉じている間、次の待ちに掛けていく倍率。`1` 以上（`1` は固定の間隔）。`<wcs-ws>` と同じ。5.1（未リリース）から |
| `max-reconnect-interval` | `number` | — | 待ちの上限（ミリ秒）。揺らぎを掛ける前の値。5.1（未リリース）から |
| `max-reconnects` | `number` | `Infinity` | 続けて開き直す最大回数。ストリームが開くと数え直す。4.9 から |
| `stale-after` | `number` | `0` | この時間（ms）イベントが届かない開いたストリームを開き直す（`0`: しない）。4.8 から |
| `manual` | `boolean` | `false` | 自動接続を無効化 |

| プロパティ | 型 | 説明 |
|------------|------|------|
| `message` | `WcsSseMessage \| null` | 最新の受信イベント（JSON 自動パース） |
| `connected` | `boolean` | ストリーム接続中は `true` |
| `loading` | `boolean` | 接続中または再接続中は `true` |
| `error` | `Event \| Error \| null` | エラー情報 |
| `errorInfo` | `WcsIoErrorInfo \| null` | 失敗タクソノミ（`code` / `phase` / `recoverable`）。`error` から導出される |
| `readyState` | `number` | `EventSource` readyState 定数 |
| `trigger` | `boolean` | `true` を設定すると接続を開始 |

| メソッド | 説明 |
|----------|------|
| `connect()` | SSE 接続を開く |
| `close()` | 接続を閉じる |

## wc-bindable-protocol

`SseCore` と `<wcs-sse>` はどちらも `wc-bindable-protocol` 契約を宣言しており、プロトコル対応の任意のフレームワーク、アダプタ、remote proxy、ツール層と相互運用できます。

### Core (`SseCore`)

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "message",    event: "wcs-sse:message" },
    { name: "connected",  event: "wcs-sse:connected-changed" },
    { name: "loading",    event: "wcs-sse:loading-changed" },
    { name: "error",      event: "wcs-sse:error" },
    { name: "errorInfo",  event: "wcs-sse:error-info-changed" },
    { name: "readyState", event: "wcs-sse:readystate-changed" },
  ],
  commands: [
    { name: "connect" },
    { name: "close" },
  ],
};
```

ヘッドレスの利用者は `core.connect(url, options)` を直接呼ぶため、`trigger` は不要です。Core はオプションを `connect()` コマンドで渡すため `inputs` を宣言しません。

### Shell (`<wcs-sse>`)

```typescript
static wcBindable = {
  ...SseCore.wcBindable,
  properties: [
    ...SseCore.wcBindable.properties,
    { name: "trigger", event: "wcs-sse:trigger-changed" },
  ],
  inputs: [
    { name: "url", attribute: "url" },
    { name: "withCredentials", attribute: "with-credentials" },
    { name: "events", attribute: "events" },
    { name: "raw", attribute: "raw" },
    { name: "endData", attribute: "end-data" },
    { name: "autoReconnect", attribute: "auto-reconnect" },
    { name: "reconnectInterval", attribute: "reconnect-interval" },
    { name: "reconnectJitter", attribute: "reconnect-jitter" },
    { name: "reconnectBackoff", attribute: "reconnect-backoff" },
    { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
    { name: "maxReconnects", attribute: "max-reconnects" },
    { name: "staleAfter", attribute: "stale-after" },
    { name: "manual", attribute: "manual" },
    { name: "trigger" },
  ],
  commands: [
    { name: "connect" },
    { name: "close" },
  ],
};
```

## TypeScript 型

```typescript
import type {
  WcsSseMessage, WcsSseCoreValues, WcsSseValues,
  WcsSseInputs, WcsSseCoreCommands, WcsSseCommands
} from "@wcstack/sse";
```

```typescript
// 受信イベント
interface WcsSseMessage<T = unknown> {
  event: string;
  data: T;
  lastEventId: string;
}

// Core（ヘッドレス）— 5 つの非同期状態プロパティ。
// `error` は生の失敗情報: EventSource からの `error` Event、または EventSource
// コンストラクタが投げた Error。SSE のエラーイベントは構造化フィールドを持たないため、
// 生の値をそのまま表面化する（正規化するものがない）。
interface WcsSseCoreValues<T = unknown> {
  message: WcsSseMessage<T> | null;
  connected: boolean;
  loading: boolean;
  error: Event | Error | null;
  readyState: number;
}

// Shell（<wcs-sse>）— Core を拡張し trigger を追加
interface WcsSseValues<T = unknown> extends WcsSseCoreValues<T> {
  trigger: boolean;
}

interface WcsSseInputs {
  url: string;
  withCredentials: boolean;
  events: string;
  raw: boolean;
  endData: string;
  autoReconnect: boolean;
  reconnectInterval: number;
  reconnectJitter: number;
  reconnectBackoff: number;
  maxReconnectInterval: number;
  maxReconnects: number;
  staleAfter: number;
  manual: boolean;
  trigger: boolean;
}

interface WcsSseCoreCommands {
  connect(url: string, options?: {
    withCredentials?: boolean;
    events?: string[];
    raw?: boolean;
    endData?: string;
    staleAfter?: number;
    autoReconnect?: boolean;
    reconnectInterval?: number;
    reconnectJitter?: number;
    reconnectBackoff?: number;
    maxReconnectInterval?: number;
    maxReconnects?: number;
    // 開き直しが開く url。試行のたびに読む（既定: `url`）。
    // "" なら試行は何もしない。<wcs-sse> はそのときの `url` を渡す。
    reconnectUrl?: () => string;
  }): void;
  close(): void;
}

interface WcsSseCommands {
  connect(): void;
  close(): void;
}
```

## 設定

```javascript
import { bootstrapSse } from "@wcstack/sse";

bootstrapSse({
  tagNames: {
    sse: "wcs-sse",
  },
});
```

`bootstrapSse()` は、持っていないオプション、既定値と型の違う値（`null` や、オブジェクトの所の配列を含む）、定義していない `tagNames` のキー、文字列でないタグ名で例外を投げます。当てる前にすべてのオプションを確かめるので、投げたときは何も当てません。値が `undefined` のオプションは飛ばします。

## 設計メモ

- **4.8 から、接続時の判断はマイクロタスクを 1 つ待つ。** 接続するか、どの `url` へかは、`connectedCallback`（と `url` の変化）の 1 マイクロタスク後に、そのときの入力で決める（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §23）。`@wcstack/router` はパラメータだけの遷移でルートの要素を入れ直し、`@wcstack/state` が次のルートの入力を書くのはその後。`connect()` / `trigger` はその場で接続し、同じタスクの `close()` は待っている接続を取り消す。4.26 から、同じ判断は、そのときの `url` が空ならストリームを閉じる。
- **4.26 から、ページが離れることを要素が扱う** —— `beforeunload` で閉じ、文書が残るか back/forward cache から戻れば、また開く（[タイミング契約](../../docs/timing-and-firing-contract.ja.md) §30、上の[再接続](#再接続)）。
- `message`、`connected`、`loading`、`error`、`readyState` は **出力ステート**
- `url`、`trigger` は **入力 / コマンドサーフェス**。`withCredentials`、`events`、`raw`、`endData`、`autoReconnect`、`reconnectInterval`、`reconnectJitter`、`reconnectBackoff`、`maxReconnectInterval`、`maxReconnects`、`staleAfter` は接続オプションで、接続するときに読む
- `message` は `{ event, data, lastEventId }` を運ぶため、名前付きイベントが1つのバインド可能プロパティを共有する — state 側で `event` により分岐する
- `trigger` は意図的に単方向: `true` を書き込むと接続、リセットで完了を通知
- JSON ペイロードは受信時に自動パース。リテラルなテキストストリームには `raw` を使う
- 切断の後の再接続はネイティブ。HTTP のエラーの後はブラウザが諦め、4.9 から `auto-reconnect` がストリームを開き直す。`close()` はどちらも止める
- `manual` は接続タイミングを明示的に制御したい場合に有用
- `wcs-sse:error` は単なる失敗シグナルではなく **プロパティ変更通知**（wc-bindable モデル）です: 失敗時には `detail` = エラーで発火し、接続が確立/回復して `error` プロパティがクリアされると `detail = null` で再度発火します。`error == null` は「過去にエラーが一度もなかった」ではなく「現在エラーがない」と解釈してください
- **`errorInfo` タクソノミ**: `error` に現れるのと同じ失敗を、シリアライズ可能な `WcsIoErrorInfo`（安定した `code` / `phase` / `recoverable`）に分類する**追加的な**バインド可能出力（`wcs-sse:error-info-changed`）です。`error` の形状は変えません。`url` を指定しない `connect()` は `invalid-argument`（phase `start`、回復不可）です。ストリームの失敗はすべて `connection-error` で、`phase` / `recoverable` で場合を区別します: `new EventSource()` の構築失敗は phase `start` / 回復不可（`EventSource` が生成されないためブラウザの自動再接続は起きない）、ブラウザが自動再接続中の一過性切断（`readyState` CONNECTING）は phase `execute` / **`recoverable: true`——SSE で唯一の回復可能経路**（呼び出し側の介入なしに回復する）、恒久切断（`readyState` CLOSED）は phase `execute` / 回復不可です — `auto-reconnect` があっても同じで、開き直しはしても、ブラウザがしたことは変えません。`errorInfo` は `error` と同じタイミングで遷移し（ストリーム回復時に `null` にクリアされる）ます。共有の `WcsIoErrorInfo` 型と `WCS_SSE_ERROR_CODE` 定数は export 済みです。

## アクセシビリティ

**WCAG 2.2.2 Pause, Stop, Hide（一時停止・停止・非表示）**: 見えるコンテンツを書き換え続けるライブフィードには、ユーザーが使える一時停止が要る。部品はこのタグに揃っている — `close` でストリームが止まり、`connect` で再開する — ので、基準のコストはそこへ配線した可視のトグル 1 つ。[`examples/state-sse-dashboard`](https://github.com/wcstack/wcstack/tree/main/examples/state-sse-dashboard) が形を示している。真似る価値があるのは特にこの点: 一時停止は*更新*を止めるのであって、読むために止めたデータを消してはならない。

## ライセンス

MIT
