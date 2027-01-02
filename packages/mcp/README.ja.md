# @wcstack/mcp

**エージェントが、いま書いたページをその場で動かせたら？**

AI エージェントは wcstack のページを書いても、それを試すブラウザを持っていません。自分の HTML を読み直し、正しそうだと判断して渡します — バインディングのパスを打ち間違えたまま、あるいはボタンがどこにも繋がっていないままで。

`@wcstack/mcp` は [MCP](https://modelcontextprotocol.io) サーバー `wcs-mcp` です。ページをヘッドレスで（[`@wcstack/testing`](../testing/README.ja.md) と同じく happy-dom 上で）動かし、エージェントに 10 個のツールを渡します。ページを開く、state を見る、書き換える、利用者のようにクリックする、前の画面に戻る、ページのリクエストに答える、開いている接続で送る、ページが表示している内容を読む。配線の間違いについて `@wcstack/state` が出力した内容は、答えと一緒に返ります。

> **研究段階のプレビューです。** このパッケージは private で、npm には公開していません。リポジトリをチェックアウトして実行してください。

```
agent → page_open   { "file": "index.html" }
      ← { "page": "index.html", "location": "/",
          "state": { "data": { "count": 0 }, "methods": [ "increment()" ] },
          "undefinedElements": [], "scriptsNotRun": [], "missingScripts": [],
          "changed": {}, "requests": [],
          "console": [ { "level": "error",
                         "text": "… [wcs/binding-path-missing] Path \"cuont\" does not exist on the state tree. Did you mean \"count\"? … <p data-wcs=\"textContent: cuont\">" } ] }

agent → dom_fire     { "selector": "button", "type": "click" }
      ← { "defaultPrevented": false, "changed": { "written": { "count": 1 } }, "requests": [], "console": [] }

agent → dom_snapshot { "selector": "#count" }
      ← { "html": "<p id=\"count\" data-wcs=\"textContent: count\">1</p>", "changed": {}, "requests": [], "console": [] }
```

## 実行する

```bash
cd packages/mcp
npm install
npm run build
```

ビルドした bin を MCP クライアントに登録します。`--root` はページを置いているディレクトリで、サーバーはその外のファイルを読みません。

```bash
# Claude Code
claude mcp add wcs-mcp -- node /path/to/wcstack/packages/mcp/dist/wcs-mcp.mjs --root /path/to/your/app
```

```json
{
  "mcpServers": {
    "wcs-mcp": {
      "command": "node",
      "args": ["/path/to/wcstack/packages/mcp/dist/wcs-mcp.mjs", "--root", "/path/to/your/app"]
    }
  }
}
```

```
wcs-mcp [--root <dir>] [page.html]

  --root <dir>   ページを読むディレクトリ（省略時はカレントディレクトリ）。
  page.html      起動時に開くページ。エージェントは page_open で開けます。
  -h, --help     使い方を表示します。
  -v, --version  バージョンを表示します。
```

Node 20 以降が必要です。MCP は stdio で話し、プロトコルの 2025-11-25 版と 2026-07-28 版の両方に対応します。

## ツール

| ツール | 引数 | 答え |
|---|---|---|
| `page_open` | `file`, `url?`, `fresh?`, `stored?` | 開いているページの代わりに HTML ファイルを、あるアドレス（後述）で開きます。`{ page, location, state, undefinedElements, scriptsNotRun, missingScripts }` — `state_describe` と同じ形の state（`<wcs-state>` のないページと、state がリクエストへの答えを待っている間は `null`）、ここでは何も定義していないカスタム要素、動かなかったページのスクリプトとその理由、そして、ここでは要素が動くのにページのどのスクリプトも読み込んでいないパッケージ |
| `page_go` | `steps` | ページの中で「戻る」（`-1`）や「進む」（`1`）を押します。`{ location, back, forward }` — 移った先のアドレスと、それぞれの方向に残っている履歴の数 |
| `page_wait` | `ms`, `through?` | ページの時間を、その分だけ一度に進めます（後述）。`{ passed, now }`。途中で止まったときは `stopped` と `left` も返します |
| `state_describe` | — | `{ page, state }` — トップレベルのキーで表した state。`data`（リストも）と `getters`: 今の値つき（JSON で 200 文字以下のとき）。`rowGetters`: 行ごとに値を持つパスの getter（`items.*.subtotal`）。`settable`: setter のある getter。`methods`: 書かれたとおりの先頭（`add(name, price = 0)`）。`notShown`: それより長い値や `undefined` が何であるか（`"array(12)"`、`"getter, undefined"`）。`errors`: getter が投げたもの。空になる部分は省きます |
| `state_read` | `path`, `indexes?` | `{ value }`。値が無ければ `{ value: null, undefined: true }` |
| `state_write` | `path`, `value`, `indexes?` | ページのコードと同じように代入し、ページが追随するのを待って、読み戻した `{ value }` を返します |
| `state_call` | `method`, `args?` | 位置引数でメソッドを呼び、その完了（async も）とページの追随を待ちます。`{ result }`、何も返さなければ `{ result: null, undefined: true }`、まだ終わっていなければ `{ pending: true }`（後述） |
| `dom_snapshot` | `selector?` | `{ html }` — セレクタに一致した要素、または body 全体（`<wcs-state>` とスクリプトは、body のどこにあっても除く）。フォームのコントロールはいまの状態を示し、行の要素には `data-wcs-bound`（後述）が付きます |
| `dom_fire` | `selector`, `type`, `value?`, `checked?`, `dialog?`, `detail?` | 最初に一致した要素でイベントを起こします。`value` / `checked` は、入力と同じく先に代入します。`{ defaultPrevented }`。フォームを送信した click には `submit` か `invalid`（後述）も返します |
| `network_respond` | `id`, `status?`, `body?`, `headers?`, `fail?`, `shared?`, `user?`, `refuse?` | ページが出したリクエスト（後述）に答え、ページが追随するのを待ちます。最後の 3 つは `$remote` の接続のためのものです。`{ answered }` |
| `network_send` | `id`, `data?`, `event?`, `lastEventId?`, `retry?`, `close?`, `reason?`, `fail?`, `shared?`, `user?`, `refuse?` | ページの開いている接続で送るか、接続を終え（後述）、ページが追いつくのを待ちます。`{ sent }` か `{ ended }` で、その `id` を返します |

パスはキー、またはその下のドットパスです。`*` はリストの行を表し、`indexes` に `*` 1 つにつき行番号を 1 つ渡します。`state_read { "path": "items.*.name", "indexes": [1] }` は 2 行目の name を読みます。

`state_call` と `dom_fire` は、同じメソッドに 2 通りの道で届きます。`state_call` は直接呼び、`dom_fire` はそのメソッドにバインドされたボタンをクリックするので、HTML の配線も確かめられます。自分の行を `*` のパスで読むメソッド（`this["items.*.name"]`）に行があるのは、その行の要素から呼ばれたときだけです。その要素をクリックしてください。

`click` は利用者のクリックです。チェックボックスにチェックを入れ（そのあと `input` と `change` が起きます）、ラジオボタンを選び、リンクをたどり、送信ボタンならそのフォームを送信し、ラベルならその先のコントロールに届きます。無効（disabled）のコントロールや、その中の要素へのクリックは、エラーで断ります。それ以外のイベントはハンドラを動かすだけです — 文字の入力は `value` つきの `input`、フォームに直接起こした `submit` はボタンなしでフォームのハンドラを動かします。`defaultPrevented` は、ハンドラが起こしたイベントをキャンセルしたかどうかです。

送信ボタンの click は、それが起こした送信についても答えます。click 自身の `defaultPrevented` では、それは分かりません。

```
agent → dom_fire { "selector": "#add", "type": "click" }
      ← { "defaultPrevented": false, "submit": { "defaultPrevented": true }, "changed": { … }, … }    // onsubmit#prevent が動いた

agent → dom_fire { "selector": "#join", "type": "click" }
      ← { "defaultPrevented": false,
          "invalid": [ { "element": "<input id=\"email\" type=\"email\" required>", "validity": ["valueMissing"] } ],
          "changed": {}, … }    // 何も送信されていない
```

`invalid` は送信を断ったコントロールの一覧です — 空のままの必須項目、型やパターンに合わない値。それぞれが通らない `ValidityState` のチェックと、ページがメッセージを設定していれば（`setCustomValidity()`）`message` が付きます。ブラウザは最初の 1 つを利用者に示して何も送信しません。ホストも送信しません。

スナップショットは、マークアップだけでは分からない 2 つのことを書き足したマークアップです。

- **フォームのコントロールがいま持っているもの。** 入力された値やバインディングが入れた値は `value`、付いたチェックは `checked`、選ばれた option は `selected` として書き、コントロールの状態と合わなくなった属性は書きません。テキストエリアは中身の文字として書きます。
- **行の要素が表示しているもの。** `for:` が描画した行には `data-wcs` が残らず、`{{ }}` の文字は何も残しません。そうした要素には、エンジンが DevTools 用に保つバインディング台帳から `data-wcs-bound` を付けます。プロパティ、state のパス、各 `*` の行番号 — `state_read` の `path` と `indexes` です。`for:` がテンプレートの位置に残すコメントには、描画するリストを書くので、空のリストも見つかります: `<!--wcs-for: todos-->`、`<!--wcs-for: groups.*.items [0]-->`。

[`examples/state-testing-todo`](../../examples/state-testing-todo/index.html) の行の、チェックを付けた後の姿です（ここでは改行しています）。

```html
<li class="done" data-wcs-bound="class.done: todos.*.done [1]"><label>
  <input type="checkbox" checked="" data-wcs-bound="checked: todos.*.done [1]">
  <span data-wcs-bound="textContent: todos.*.title [1]">Buy milk</span>
</label></li>
```

どちらも答えの中にだけ書くもので、ページの DOM の属性は変わりません。そのためセレクタはどちらにも一致しません。イベントハンドラは台帳に載らないので、`data-wcs-bound` には出ません。自分の `data-wcs` を持つ要素には、それに書かれていないもの（中の `{{ }}` の文字）だけを付けます。`if:` が残す `<!--wcs-if-->` はそのままです。台帳はフィルターを持たないので、`if: shown|not` が `if: shown` と読めてしまうからです。

### サーバー役はエージェント

ホストの中のページにはネットワークがありません。ページが求めたもの — `<wcs-fetch>` や、state のコードの `fetch()` — は、`network_respond` で答えるまで、どの答えの `requests` にも載って待ちます。その間、エージェントは接続の遅い利用者が見るのと同じページを見られます。開くときに商品一覧を求める [`examples/state-search`](../../examples/state-search/index.html) の例です。

```
agent → page_open       { "file": "state-search/index.html" }
      ← { …, "requests": [ { "id": 1, "method": "GET", "url": "/api/search" } ], … }

agent → dom_snapshot    { "selector": ".spinner" }                                       // 読み込み中に見えるもの
      ← { "html": "<div class=\"spinner\" aria-hidden=\"true\"></div>", … }

agent → network_respond { "id": 1, "body": [ { "id": 10, "name": "Desk Mat", "price": 2400 } ] }
      ← { "answered": 1, "changed": { "written": { "searchFetch.value": [ … ], … }, … }, "requests": [], … }
```

- `body` は任意の JSON の値で、`application/json` として送ります。ほかの種類は、文字列と、その `content-type` を `headers` に渡してください。`status` は省略すると 200 です。`fail: true` は、接続がないときと同じようにリクエストを失敗させます。
- リクエストに `headers` や `body` があれば、それも見えます。`FormData` はその中身の一覧です。
- ページが取りやめたリクエスト — 新しい検索に代わった、要素がなくなった — は、`"aborted": true` を付けてもう一度だけ載ります。届いた順と違う順に答えれば、遅れて届く応答を試せます。
- `--root` の下にあるファイルの `GET` には、静的サーバーと同じく、そのファイルで答えます: `<wcs-state src="./state.json">`、`fetch("./items.json")`。
- リクエストが待っていても、ツールは答えを返します。`$connectedCallback` がリクエストを待つページは、バインディングが済んだ状態で開きます。メソッドがリクエストを待つ `state_call` は `{ "pending": true }` と答えます。どちらもリクエストに答えると続きが動きます。ほかのもの（ページ自身の「はい」ボタンのクリックなど）を待つメソッドも、長くて 3 秒で同じ答えになります。後で返した値は、後の答えに載ります: `"returned": [ { "method": "save", "result": "ok" } ]`。
- デバウンスやタイマーには、ここでも実際の時間がかかります。答えの後にしたこと — 入力が止まってから検索が出すリクエストなど — は、次の答えか、`page_wait`（後述）の答えに載ります。

開いたままの接続も、`opens` の付いたリクエストとして `requests` で待ちます。`<wcs-sse>` や `EventSource`、`<wcs-ws>` や `WebSocket` です。`network_respond` で開くか、`status` か `fail` で断ります。開いた後は、サーバーが送るように、`network_send` で何度でも送れます。

```
agent → page_open       { "file": "state-sse-dashboard/index.html" }
      ← { …, "requests": [ { "id": 1, "method": "GET", "url": "/api/metrics?host=a", "opens": "EventSource", "headers": { "accept": "text/event-stream" } }, … ], … }

agent → network_respond { "id": 1 }                                                         // ページがつながる
      ← { "answered": 1, "changed": { "written": { "sseLoading": false, "sseConnected": true }, "unwritten": { "leftStatusText": "connected" } }, … }

agent → network_send    { "id": 1, "event": "metric", "data": { "cpu": 10, "rps": 42 } }    // 聞いている所へ届く
      ← { "sent": 1, "changed": { "written": { "leftSamples": [ { "cpu": 10, "rps": 42 } ], "leftCount": 1 }, … }, … }

agent → network_send    { "id": 1, "fail": true }                                           // 回線が切れる
      ← { "ended": 1, "changed": { "written": { "sseConnected": false, "sseLoading": true }, "unwritten": { "leftStatusText": "connecting…" } }, … }
```

- `data` は、文字列ならそのまま、それ以外は JSON で送ります。`EventSource` には `event`（名前）、`lastEventId`、`retry` も渡せます。
- ページが `WebSocket` で送ったものは、答えの `received` に載ります: `[ { "id": 4, "data": { "type": "chat", "text": "hi" } } ]`。ページが閉じたときは `{ "id": 4, "closed": 1000 }` です。
- `close` はサーバーとして接続を終えます。`true` か、`WebSocket` なら終了コードと `reason` です。`fail` は回線が切れたときと同じです。ページは、ブラウザと同じようにつなぎ直します。`EventSource` は 3 秒後（または `retry`）に、最後のイベントの id を `last-event-id` ヘッダーに付けて、`<wcs-ws auto-reconnect>` は `reconnect-interval` の後です。新しい id の新しいリクエストとして、その後の答えに載ります。

### state を共有するページ（`$remote`）

[`$remote`](../state/README.ja.md#サーバーと-state-を共有するremotewcstackstatehub) のあるページは、[`@wcstack/sync`](../sync/README.ja.md) の `installSync()` か [`@wcstack/app-server`](https://github.com/wcstack/app-server) のスクリプトで、サーバーに `WebSocket` でつながります。その上のやり取りには専用の約束があり、ホストが代わりに話します。リクエストの `remote` に共有しているパスが載るので、エージェントは、サーバーが何を持っているかを言います。

```
agent → page_open       { "file": "index.html" }
      ← { …, "requests": [ { "id": 1, "url": "ws://localhost/sync", "opens": "WebSocket", "remote": [ "title", "items" ], … } ], … }

agent → network_respond { "id": 1, "shared": { "title": "買い物", "items": [ { "id": "a", "text": "牛乳", "done": false } ] }, "user": { "id": "ann" } }
      ← { "answered": 1, "changed": { "written": { "title": "買い物", …, "sync": { "state": "live", … } } }, … }

agent → dom_fire        { "selector": "input[type=checkbox]", "type": "click" }             // ページが変える。受けとられる
      ← { …, "received": [ { "id": 1, "data": { "push": [ [ "=", [ "items", [ "id", "a" ], "done" ], true ] ] } } ], … }

agent → network_send    { "id": 1, "shared": { "title": "パーティー" } }                    // ほかの人が書いた
agent → network_send    { "id": 1, "refuse": "名前を変えられるのは持ち主だけです" }         // ここから先、ページのすることは断られる
```

- `shared` で言わなかったパスは、ページの初めの値のままです。`"shared": {}` は、自分の値を持たないサーバーになります。一覧は丸ごと渡します。`shared` を付けなければ、ほかの接続と同じように開くだけで、サーバーとして話すのはエージェント自身です。`installSync()` でなく自前の通信を使うページには、こちらを使います。
- `refuse` は `"refuse": null` まで続きます。`user` は後からも送れます（役割が変わったとき）。
- `fail: true` でページが切れます。ページは自分でつなぎ直し（その時間は `page_wait` で進めます）、前と同じサーバーに戻ります。`network_respond { "id": 2 }` だけで足り、`shared` を添えれば、その間に書かれたものになります。`"close": 4401` はサインアウトしたとき、`4403` は入れてもらえないときのサーバーです。
- `$remoteCall` は、サーバーがするのと同じく、ページの state のメソッドを、サーバーの値の上で走らせます。`windows` の一覧には、ページが何を尋ねても、`shared` の行を渡します。尋ねた内容は `received` に載るので、`network_send` で別の行を渡せます。
- **アプリのサーバーの `access` は、ここでは問われません。** `shape` も `write` の決まりも見ません。ここで動くページが、本物のサーバーでは断られることがあります。それを確かめるのは、サーバーのテストです。
- `@wcstack/app-server` のアプリのページには、アプリに入っているパッケージから `/wcs-client.js` を渡します。ページはファイルのまま開くので、サーバーが書き込むもの（`room="{board}"` や、描いた HTML）はありません。

### 時間を進められる

ページの時計はふだん実時間どおりに進み、`page_wait` で先へ進められます。途中で期限の来るタイマーが、`Date` をそれぞれの時刻にして順に動きます。デバウンス、定期的な取得、接続のやり直し、トークンの期限切れ、真夜中 — どれも待たずに済みます。

```
agent → dom_fire  { "selector": "input[type=search]", "type": "input", "value": "desk" }
      ← { "defaultPrevented": false, "changed": { "written": { "query": "desk" }, … }, "requests": [], … }

agent → page_wait { "ms": 5000 }                                                          // デバウンスは 300 ms
      ← { "passed": 298, "left": 4702, "stopped": "request", "now": "2026-12-17T21:04:05.123+09:00",
          …, "requests": [ { "id": 2, "method": "GET", "url": "/api/search?q=desk" } ], … }
```

- ページが何かをリクエストしたところで止まり、残りを `left` で伝えます。間に合うように答えてから、残りの分をもう一度呼んでください。前の答えに載ったリクエストでは止まりません。`through: true` は、サーバーの答えが遅いときのように、新しいリクエストがあっても進みます。
- ページが別のページを求めたとき（`"leaves"`）と、動かすものが多すぎて実時間で 3 秒ほどかかったとき（`"limit"`）も止まります。
- その後に開いたページは、再読み込みと同じく、同じ時刻から続きます。`page_open` の答えの `now` がその時刻です。`fresh: true` は実時間から始めます。
- `setTimeout`、`setInterval`、`Date`、`performance.now()` と、つなぎ直しを待つ `EventSource` がこの時計に従います。`requestAnimationFrame`、`AbortSignal.timeout()`、日付を渡さない `Intl` は従いません。
- 開いたままのページと同じく、途中のタイマーはすべて動きます。ノートパソコンのスリープ（期限の来たタイマーが、起きたときに 1 回ずつ動く）は別のもので、ここでは再現できません。

### ページにはアドレスがある

`<wcs-router>` は window の履歴の上で動きます。シングルページアプリは、1 つのファイルがたくさんのアドレスで表示されるものなので、`page_open` は開くアドレスを受け取ります。

```
agent → page_open { "file": "index.html", "url": "/account", "fresh": true }          // 初めての訪問で、会員のページへ
      ← { "page": "index.html", "location": "/login?next=%2Faccount", …,              // ルートのガードが送った先
          "history": ["replace /login?next=%2Faccount"] }

agent → dom_fire  { "selector": "a[href='/']", "type": "click" }
      ← { "defaultPrevented": false, "changed": { "written": { "routeName": "home", … }, … }, …, "location": "/",
          "history": ["push /"] }

agent → page_go   { "steps": -1 }
      ← { "location": "/login?next=%2Faccount", "back": 0, "forward": 1, …, "history": ["back /login?next=%2Faccount"] }
```

- `url` を省略すると、`<base href>` のあるページはそこで、ないページは `--root` からのファイルのパスで開きます（`shop/index.html` なら `/shop/`）。`<base href>` はページ自身のディレクトリともみなします。`/` で配信する前提で書かれたアプリが `shop/` にあれば、その `/state.js` は `shop/` の中から見つかります。そこにないファイルは `--root` の下を探します。
- アドレスが前と変わったとき、答えに `location` が付きます。ルーターがリンクやフォームを引き受けた、ページのコードが動かした、フラグメントへ移った、などです。何かが別のページを求め、だれも引き受けなかったとき — リンク、どのハンドラもキャンセルしなかったフォーム、`location.href = …` — は `leaves` が付きます。`#prevent` を忘れた、`action` のないフォームのように、自分自身をもう一度求めたときも同じです。ブラウザならそれを読み込みますが、ここではページもアドレスもそのままで、別のページは `page_open` で開きます。
- ページが履歴に何かしたとき、答えに `history` が付き、したことを順に並べます。`push /items/2` は新しい項目、`replace /login` はいまの項目のアドレスの置き換え、`back /items` と `forward /items` は、すでにある項目への移動です。削除の後で一覧を足してしまい、消したページが 1 つ前に残る誤りは、`["replace /items"]` のはずが `["push /items"]` になって現れます。続けて何度も置き換えたときは最後のものだけを載せ、アドレスの変わらない置き換えは載せません。載るのは最後の 20 件です。
- `localStorage`、`sessionStorage`、cookie の中身は、再読み込みと同じく、次の `page_open` にも残ります。`fresh: true` は先に空にします。`stored` は、いまある中身に加えて `localStorage` に値を入れます。`{ "shop.session": { "token": "t" } }` なら、前にログインした会員としてページを開きます（文字列はそのまま、それ以外は JSON で保存します）。
- `<wcs-link>` は隠れた要素で、自分の後ろに `<a>` を描きます。クリックするのはその `<a>` です（`a[href='/items/2']`）。`<wcs-link>` へのクリックは断り、メッセージにその `<a>` を示します。
- `confirm()`、`prompt()`、`alert()` にはその場で答えます。それを出した呼び出し（`dom_fire`、`state_call`、`state_write`、`network_respond`、`page_go`、`page_wait`）に `dialog: "dismiss"` がなければ OK です。どれも `console` に載ります: `confirm("Discard your changes?") → Cancel`。
- ページの `<title>` も見られます: `dom_snapshot { "selector": "title" }`。
- 開いたことのあるファイルは、違うところだけを伝えます。`state` には、そのファイルについての最後の `page_open` か `state_describe` の答えと違うキー、`gone` にはなくなったキーがあり、`asBefore` が省いた数を言います。長い値が前と違えば、`notShown` に種類だけが載ります。すべてを見るには `state_describe` を使ってください。

リソースは 1 つ、`wcs-state://root` です。開いているページとその state を JSON（`{ page, state }`）で返します。サーバーは、ページの更新のたびと、別のページを開いたときに更新を通知します。

### 答え

どのツールも、1 つの JSON オブジェクトをテキストと `structuredContent` の両方で返します。

- 失敗は `{ "error": "…" }` と `isError` です。メッセージは次に何をすればよいかを伝えます: `The state has no "cuont". Its keys: count, items, …`
- `changed` は、前の答えの後に state で変わったもので、何も変わっていなければ `{}` です。パスごとに、今の値を付けます。`written` は、書き込まれた各パス — ここからの書き込み、バインディング、ページのコード、その後に動いたタイマーによるもの — で、行のパスには `data-wcs-bound` と同じく行番号を付けます。`unwritten` は、値が前と違うトップレベルのキーのうち、書き込まれたパスがまだ名指していないものです。書き込まれたものを読む getter か、ページがその場で変えたリストです。その場で変えたリストは、どのバインディングも、それを読む getter も追いません — ページは新しい配列を作る必要があります（パスの getter `items.*.subtotal` は行ごとに値を持つので比べません。読んでください）。state はページ自身のものです。コンポーネントが shadow root の中に持つものは載りません。JSON で 200 文字を超える値は `notShown` に型で、getter が投げたものは `errors` に載ります。`changed` が空のクリックは何も書いていません。そこにハンドラがないか、動いたハンドラが state をそのままにしたかです。値は今のものです。書かれてから戻されたパス — ルーターの `navigateUrl` など — は、元の値で載ります。1 つの答えに載るのは 50 件までで、`changedMore` が省いた数を言います。

  ```json
  "changed": { "written": { "todos.*.done [1]": true }, "unwritten": { "remaining": 1 } }
  ```
- `requests` は、答えを待っているページのリクエストを古い順に並べ、続けて、前の答えの後にページが取りやめたものを並べます。各要素は `{ id, method, url }` で、あれば `headers`、`body`（最初の 2,000 文字）、`opens`、`aborted` も付きます。どの答えにもあり、待っているものがなければ `[]` です。載るのは 50 件までで、残りの数は `requestsMore` が伝えます。
- `console` は、前の答えの後にページが出力したものの一覧で、各要素は `{ level, text }` です（続けて何度も出力されたものには `count` が付きます）。どの答えにもあり、ページが何も出力していなければ `[]` です。`@wcstack/state` は配線の間違いをここに報告するので、`page_open` の後に読んでください。エラーはそのメッセージ、要素はその開始タグで表します。
- `received` は、前の答えの後にページが開いている接続で送ったものと、閉じた接続です（上記）。そのときだけ付き、載るのは 50 件までで、残りの数は `receivedMore` が伝えます。
- `location`、`history`、`leaves` は、ページが移った先、移り方、求めた先です（上記）。そのときだけ付きます。
- `stored` は、前の答えの後に `localStorage`（`"session": true` の付いたものは `sessionStorage`）で変わったものの一覧です。各キーに、いまの `value`、200 文字を超えるなら代わりに `length`、ページが消したなら `"removed": true` が付きます。そのときだけ付き、載るのは 50 件までで、残りの数は `storedMore` が伝えます（cookie も残りますが、ここには載りません）。保存済みのログインを開始時に消してしまうページなら、ここに出ます: `"stored": [ { "key": "shop.session", "removed": true } ]`。
- `returned` は、`state_call` が `pending` と答えたメソッドのうち、前の答えの後に終わったものの一覧です。各要素は `{ method, result }` で、結果が 200 文字を超えるときは代わりに `type`、例外を投げたときは `error` が付きます。そのときだけ付きます。
- ツールが返す中身が 100,000 文字を超えるときは、もっと絞るよう伝えるメッセージで断ります — より深いパスか、セレクタを指定してください。`requests` と `console` にはそれぞれ別に 30,000 文字までの場所があり、載らなかった数を伝えます。
- 答えは、呼び出しが届いた順に 1 つずつ作ります。どの答えも、その呼び出しが起こしたことを載せます。
- JSON で運べない値は、落とさずに名前を付けます: `"NaN"`、`"12n"`、`"[function]"`、`{ "[Map]": [...] }`、`{ "[Set]": [...] }`、`"[circular]"`、DOM ノードはそのタグ（`"[div]"`）。

## 動くもの、動かないもの

- **動くのは `@wcstack/state`、`router`、`fetch`、`storage`、`debounce`、`timer`、`sse`、`websocket` です** — 本物のパッケージの、このパッケージと同じバージョンです。`@wcstack/state/core` とページが入れたアドオン、`@wcstack/sync/client` も動きます（`/core` には、ページが入れていなくても `diagnostics` と `devtools` が付きます。間違いが言葉で説明され、`changed` と `data-wcs-bound` も出ます）。ほかのパッケージの要素（`<wcs-upload>` など）は未知の要素のまま何もせず、`page_open` がそれらを `undefinedElements` として列挙します。ページ独自の要素は、ページのスクリプトが定義します。`<wcs-infinite-scroll>` は定義されますが、ここでは何もスクロールしません。
- **ページのスクリプトは、ブラウザと同じように動きます。** ページは先頭から読まれ、ふつうのスクリプトは読まれた所で動きます。`<head>` のものは `document.body` ができる前、本文のものはその後ろにあるものより前です。`defer` のものとモジュールは、ページを読み終えてから書かれた順に動き、その後に `DOMContentLoaded` と `load` が来ます。ページが後から足したスクリプトと、マークアップの `onclick="…"` も動きます。`window.App = …` と `App` は同じものです。どこで投げたものも `console` に出ます。順番は Chromium で記録したものです。
- **早すぎるコードは、ここでも失敗します。** `@wcstack/state` が読み込まれるまで、`<wcs-state>` はただの要素です。本文のふつうのスクリプトからは、`createState()` も `setInitialState()` も見つかりません。インラインや `src` の state は、ページのモジュール、`DOMContentLoaded`、`load` の時点でもまだありません（`json=` のものはあります）。ブラウザではどちらが先かは決まっておらず、読み込むものが多いページでは `load` に間に合うこともあります。ここでは state がいつも後なので、間に合うことを当てにしたコードは失敗します。また、インラインの state は、ページのモジュールスクリプトとしてもう一度動きます。最上位で送るリクエストは 2 回になります。
- **読み込みの途中で、別のアドレスへ移ろうとするページがあります**（言語つきのアドレス、ログインなど）。そのとき `page_open` の答えは `leaves` で始まり、その先を示すので、それを `url` に渡して開いてください（その答えの残りは、離れようとしていたページのものです）。
- **動かせないものは、理由とともに `scriptsNotRun` に列挙します。** `src` かコードの書き出しで示します。よそのサイトにある、ルートの下にファイルがない、ここにないものを `import` している（ページの横に入っていないパッケージ、ビルドの要る `.jsx` や `.vue`）、のどれかです。ページが後から足したものは、`console` に出ます。ページには、ブラウザが接続のないときに出す `error` イベントが届きます。モジュールには Node 22.15 以降が必要で、それより古い Node ではモジュールもここに載ります。
- **`@wcstack/…/auto` は、ここで動く要素を定義します**。ページが読み込む所で定義し、ほかのパッケージのものは何もしません。ページの何も定義しなかったものも、ページの終わりに定義します。そのうちページが使っているもの（`@wcstack/state` も）は、ブラウザでは何もしないので、`missingScripts` に列挙します（`/auto` のない `import "@wcstack/state"` は、何も定義しません。サーバーがスクリプトを差し込むファイルや、ページの一部だけのファイルも、ファイルを見て判断するので、ここに載ります）。動かせなかったスクリプトがあるページでは、それが定義するはずかもしれないので、パッケージの名前がどこにもないものだけを列挙します。
- **モジュールはブラウザと同じ規則で見つけます**: `"./lib.js"` はそのファイルの隣、`"/lib.js"` とサイト自身の URL はページのルートの下、名前はページの import map から。CDN の `@wcstack/…` は、URL のバージョンにかかわらず、手元のパッケージを使います。それ以外のネットワーク上のモジュールは失敗し、エラーがその URL を示します。インラインの state やガードは、ブラウザと同じく、相対パスのモジュールを `import` できません（ページのインラインのスクリプトはできます）。`import.meta.url` は、サイトの中のアドレスです。import map は、ブラウザが受け付けるとおりに読みます。アドレスは `/`、`./`、`../` のどれかで始まり、map はそれを使うモジュールより前に要ります。横にある `package.json` が何と言っていても、`.js` はすべて ES モジュールです。ここでは動き、ブラウザではビルドしないと動かないもの（ページの横に入っていて名前で `import` するパッケージ、TypeScript のファイル、`with { type: "css" }` のないスタイルシート）は、`console` に出ます。Node 自身のモジュールは断り、ページのコードからは `process` も見えません。これには Node 22.15 以降が必要です。それより古い Node で見つかるのは、別ファイルの state からの相対パスだけです。
- **編集したらページを開き直してください。** `page_open` のたびに、ページは専用のスレッドで、新しい window と読み直したモジュールから始まります。前のページは、動かしたままのものも含めてすべてなくなります。残るのは、ブラウザと同じく、サイトが保存したものだけです（そのページが最後の答えの後にしたことは、もう伝えません。戻ってこなかった呼び出しの中で保存したものは、失われます）。
- **戻ってこないページは閉じます。** 無限ループに入ったコードは、数秒待ってからスレッドごと止めます。答えは、ページが出力したもの（最初の 10 行と最後の 40 行）と一緒にそう伝え、次の `page_open` は動きます。
- **ページの移動は、Navigation API のあるブラウザと同じです。** ふつうの `<a href="/items/3">`、`GET` のフォーム、`history.pushState()`、戻るは、どれも `navigate` を発火し、ルーターは自分のものを引き受けます。イベントの順は Chromium で記録したものです（Firefox のほうが標準どおりの所は Firefox のもの）。`intercept({ precommitHandler })` は行わず、`console` でそう伝えます。`beforeunload` は発火しません。`download` の付いたリンクは何も保存せず、保存するはずだったものを `console` で伝えます。`mailto:` のリンクも同じです（ブラウザでもページはそのままです）。
- **window は 1 つです。** `window.open()` や、`target="_blank"` のリンクやフォームは何も開かず、`console` でそう伝えます。
- **Shadow root の中は `>>>` で見ます**。`dom_snapshot` に `"my-dial >>>"` を渡すと中身を返し（スタイルは除く）、`dom_fire` は `"my-dial >>> button"` に届きます。開いた Shadow root を持つ要素は、`<!--shadow root: "my-dial >>>"-->` で始まります。閉じたものは見えません。
- **属性に反映されないプロパティのうち**、スナップショットに含まれるのは、フォームのコントロールの `value`、`checked`、`selected`（`indeterminate` などは含まれません）と、ページ独自の要素がフォームに渡す値（`setFormValue()`）です。それ以外は state を読んでください。
- **フォームの中のページ独自の要素**は、`attachInternals()` で言ったとおりに、フォームと一緒に送られ、妥当でなければ送信を止めます。`<fieldset disabled>` は伝わりません。`is="…"` の要素は作られず、`console` でそう伝えます。
- **happy-dom はブラウザではありません。** レイアウト、実際のイベントのタイミング、描画は再現されません（`<canvas>` にはコンテキストがありません）。[`@wcstack/testing`](../testing/README.ja.md) が挙げているほかの死角も、後からの `customElements.define` を除いて同じです。それらに依存する部分には、実ブラウザのテストを残してください。

## 信頼

ページのコードは JavaScript で、サーバーのプロセスのスレッドの中で、サーバーの権限で動きます — ページのテストを実行するのと同じです。スレッドはページどうしを分けるもので、サンドボックスではありません。テストを実行してよいページだけを開いてください。`page_open`、`<wcs-state src>`、ファイルで答えるリクエストは、`--root` の外のファイルを読みません。外へ出るリンク（シンボリックリンク）の先も同じです。ただし、ページのコードは閉じ込められていません。プロセスが読み書きできるものは何でも読み書きできます。`fetch()`、`EventSource`、`WebSocket` はネットワークに届きませんが、ページの横から `import` したパッケージには、Node 自身の出口があります。

stdio では stdout がプロトコルを運びます。ページが出力したものはすべて stderr に送られ、次の答えの `console` に入ります。

## API

bin は 3 つの関数でできていて、自前のサーバーのためにエクスポートしています。

```ts
import { createPages, createMcpServer, run } from "@wcstack/mcp";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

const pages = createPages({ root: "./public" });
const { value, error, report } = await pages.open("index.html");
await pages.ask("write", "count", 5);
console.error((await pages.ask("snapshot", "#count")).value);

serveStdio(() => createMcpServer(pages));                   // すべての接続の後ろに同じページ
```

| エクスポート | 説明 |
|---|---|
| `createPages(options?)` | MCP なしのページ: `open(file, init?)` と、`describe` / `read` / `write` / `call` / `snapshot` / `fire` / `go` / `respond` / `send` / `wait`（報告だけ） / `contents`（保存されているものすべて） / `tree` のための `ask(call, …args)`。どれも `value` か `error` と、（`tree` 以外は）前の答えの後にページで起きたことの `report`（`changes`、`requests`、`received`、`console`、`returned`、`stored`、`location`、`history`、`leaves`）で解決します。ほかに `onChange`、`close`。オプション: `root`（省略時はカレントディレクトリ）、`timeout`（ページの準備を待つ ms、省略時 10000）、`stderr`（ページの console の送り先） |
| `createMcpServer(pages)` | 上のツールとリソースを持つ `McpServer`（`@modelcontextprotocol/server`） |
| `run(argv, io)` | `wcs-mcp` が実行するもの。`{ pages, close() }` で解決するか、実行するものがないとき（`--help`、引数の間違い）は終了コードで解決します |

ページが必要とするものを読み込むには 1 秒近くかかるので、次のページのスレッドは、いつも先に用意しておきます。

## state への届き方

`@wcstack/state` は変更していません。ホストは `<wcs-state>` 自身の API — `createState()` と `$resolve`（`@wcstack/testing` の `state()` と同じ） — を通して読み、書き、呼びます。そのため、ここからの書き込みは、ページのコードからの書き込みと同じ道を通ります。変更は [DevTools Hook Protocol](../../docs/devtools-hook-protocol.ja.md) で聞きます。ホストはリスナーとして接続し、`state:update-batch` のたびに通知します。そのアドレスが、答えの `changed` が先に並べるパスです。その後に続く getter は、トップレベルの値を前の答えの時点の値と比べて得ています。接続している間、エンジンは DevTools 用のバインディング台帳を保ちますが、これは検査中のページが払えるコストです。ホストはその報告（`state:binding-added` / `state:binding-removed`）を、スナップショットの `data-wcs-bound` に使います。

## License

MIT
