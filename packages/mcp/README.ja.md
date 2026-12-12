# @wcstack/mcp

**エージェントが、いま書いたページをその場で動かせたら？**

AI エージェントは wcstack のページを書いても、それを試すブラウザを持っていません。自分の HTML を読み直し、正しそうだと判断して渡します — バインディングのパスを打ち間違えたまま、あるいはボタンがどこにも繋がっていないままで。

`@wcstack/mcp` は [MCP](https://modelcontextprotocol.io) サーバー `wcs-mcp` です。ページをヘッドレスで（[`@wcstack/testing`](../testing/README.ja.md) と同じく happy-dom 上で）動かし、エージェントに 8 つのツールを渡します。ページを開く、state を見る、書き換える、利用者のようにクリックする、ページのリクエストに答える、ページが表示している内容を読む。配線の間違いについて `@wcstack/state` が出力した内容は、答えと一緒に返ります。

> **研究段階のプレビューです。** このパッケージは private で、npm には公開していません。`research/mcp` ブランチにあります。チェックアウトから実行してください。

```
agent → page_open   { "file": "index.html" }
      ← { "page": "index.html",
          "state": [ { "key": "count", "kind": "data", "type": "number", "value": 0 },
                     { "key": "increment", "kind": "method", "signature": "increment()" } ],
          "undefinedElements": [], "missingScripts": [],
          "changed": [], "requests": [],
          "console": [ { "level": "error",
                         "text": "… [wcs/binding-path-missing] Path \"cuont\" does not exist on the state tree. Did you mean \"count\"? … <p data-wcs=\"textContent: cuont\">" } ] }

agent → dom_fire     { "selector": "button", "type": "click" }
      ← { "defaultPrevented": false, "changed": [ { "path": "count", "value": 1 } ], "requests": [], "console": [] }

agent → dom_snapshot { "selector": "#count" }
      ← { "html": "<p id=\"count\" data-wcs=\"textContent: count\">1</p>", "changed": [], "requests": [], "console": [] }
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
| `page_open` | `file` | 開いているページの代わりに HTML ファイルを開きます。`{ page, state, undefinedElements, missingScripts }` — `state_describe` と同じ形の state のキー（`<wcs-state>` のないページでは `null`）、ここでは何も定義していないカスタム要素、そして、ここでは要素が動くのにページのどのスクリプトも読み込んでいないパッケージ |
| `state_describe` | — | `{ page, keys }` — トップレベルの各キーとその `kind`: `data` / `list`、`getter`（パス getter のキーはそのパス `items.*.subtotal`。setter があれば `settable`）、`method`（`signature` つき）。データ・リストと、パス getter 以外の getter には、いまの値の `type` が付き、JSON で 200 文字以内なら `value` に値そのものも付きます。例外を投げる getter には `error` が付きます |
| `state_read` | `path`, `indexes?` | `{ value }`。値が無ければ `{ value: null, undefined: true }` |
| `state_write` | `path`, `value`, `indexes?` | ページのコードと同じように代入し、ページが追随するのを待って、読み戻した `{ value }` を返します |
| `state_call` | `method`, `args?` | 位置引数でメソッドを呼び、その完了（async も）とページの追随を待ちます。`{ result }`、何も返さなければ `{ result: null, undefined: true }`、リクエストへの答えを待っているなら `{ pending: true }` |
| `dom_snapshot` | `selector?` | `{ html }` — セレクタに一致した要素、または body 全体（`<wcs-state>` とスクリプトは、body のどこにあっても除く）。フォームのコントロールはいまの状態を示し、行の要素には `data-wcs-bound`（後述）が付きます |
| `dom_fire` | `selector`, `type`, `value?`, `checked?`, `detail?` | 最初に一致した要素でイベントを起こします。`value` / `checked` は、入力と同じく先に代入します。`{ defaultPrevented }`。フォームを送信した click には `submit` か `invalid`（後述）、イベントがページのアドレスを動かしたときは `location` も返します |
| `network_respond` | `id`, `status?`, `body?`, `headers?`, `fail?` | ページが出したリクエスト（後述）に答え、ページが追随するのを待ちます。`{ answered }` |

パスはキー、またはその下のドットパスです。`*` はリストの行を表し、`indexes` に `*` 1 つにつき行番号を 1 つ渡します。`state_read { "path": "items.*.name", "indexes": [1] }` は 2 行目の name を読みます。

`state_call` と `dom_fire` は、同じメソッドに 2 通りの道で届きます。`state_call` は直接呼び、`dom_fire` はそのメソッドにバインドされたボタンをクリックするので、HTML の配線も確かめられます。自分の行を `*` のパスで読むメソッド（`this["items.*.name"]`）に行があるのは、その行の要素から呼ばれたときだけです。その要素をクリックしてください。

`click` は利用者のクリックです。チェックボックスにチェックを入れ（そのあと `input` と `change` が起きます）、ラジオボタンを選び、送信ボタンならそのフォームを送信し、ラベルならその先のコントロールに届きます。無効（disabled）のコントロールはクリックを受け付けず、エラーになります。それ以外のイベントはハンドラを動かすだけです — 文字の入力は `value` つきの `input`、フォームに直接起こした `submit` はボタンなしでフォームのハンドラを動かします。`defaultPrevented` は、ハンドラが起こしたイベントをキャンセルしたかどうかです。

送信ボタンの click は、それが起こした送信についても答えます。click 自身の `defaultPrevented` では、それは分かりません。

```
agent → dom_fire { "selector": "#add", "type": "click" }
      ← { "defaultPrevented": false, "submit": { "defaultPrevented": true }, "changed": [ … ], … }    // onsubmit#prevent が動いた

agent → dom_fire { "selector": "#join", "type": "click" }
      ← { "defaultPrevented": false,
          "invalid": [ { "element": "<input id=\"email\" type=\"email\" required>", "validity": ["valueMissing"] } ],
          "changed": [], … }    // 何も送信されていない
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
      ← { "answered": 1, "changed": [ { "path": "searchFetch.value", "value": [ … ] }, … ], "requests": [], … }
```

- `body` は任意の JSON の値で、`application/json` として送ります。ほかの種類は、文字列と、その `content-type` を `headers` に渡してください。`status` は省略すると 200 です。`fail: true` は、接続がないときと同じようにリクエストを失敗させます。
- リクエストに `headers` や `body` があれば、それも見えます。`FormData` はその中身の一覧です。
- ページが取りやめたリクエスト — 新しい検索に代わった、要素がなくなった — は、`"aborted": true` を付けてもう一度だけ載ります。届いた順と違う順に答えれば、遅れて届く応答を試せます。
- `--root` の下にあるファイルの `GET` には、静的サーバーと同じく、そのファイルで答えます: `<wcs-state src="./state.json">`、`fetch("./items.json")`。
- リクエストが待っていても、ツールは答えを返します。`$connectedCallback` がリクエストを待つページは、バインディングが済んだ状態で開きます。メソッドがリクエストを待つ `state_call` は `{ "pending": true }` と答えます。どちらもリクエストに答えると続きが動きます。そのメソッドが後で返す値は残りません。`changed` を見てください。
- デバウンスやタイマーには、ここでも実際の時間がかかります。答えの後にしたこと — 入力が止まってから検索が出すリクエストなど — は、次の答えに載ります。

リソースは 1 つ、`wcs-state://root` です。開いているページとその state を JSON（`{ page, state }`）で返します。サーバーは、ページの更新のたびと、別のページを開いたときに更新を通知します。

### 答え

どのツールも、1 つの JSON オブジェクトをテキストと `structuredContent` の両方で返します。

- 失敗は `{ "error": "…" }` と `isError` です。メッセージは次に何をすればよいかを伝えます: `The state has no "cuont". Its keys: count, items, …`
- `changed` は、前の答えの後に state で変わったものの一覧で、何も変わっていなければ `[]` です。先に、書き込まれた各パス — ここからの書き込み、バインディング、ページのコード、その間に動いたタイマーによるもの — を行の `indexes` つきで並べます。続けて、値が前と違うトップレベルのキーのうち、書き込まれたパスがまだ言っていないものを `"written": false` を付けて並べます。書き込まれた値を読む getter や、ページがその場で書き換えたリストです（後者には、どのバインディングも、それを読む getter も追随しないので、新しい配列が要ります）。パス getter `items.*.subtotal` は行ごとに値があるので比べません。読んでください。それぞれ、JSON で 200 文字以内なら `value`、そうでなければ `type` が付きます（例外を投げる getter には `error`）。`changed` が空の click は、何も書いていません。そこにハンドラがないか、動いたハンドラが state を変えなかったかです。1 つの答えに載るのは 50 件までで、残りの数は `changedMore` が伝えます。

  ```json
  "changed": [ { "path": "todos.*.done", "indexes": [1], "value": true }, { "path": "remaining", "value": 1, "written": false } ]
  ```
- `requests` は、答えを待っているページのリクエストを古い順に並べ、続けて、前の答えの後にページが取りやめたものを並べます。各要素は `{ id, method, url }` で、あれば `headers`、`body`（最初の 2,000 文字）、`aborted` も付きます。どの答えにもあり、待っているものがなければ `[]` です。載るのは 50 件までで、残りの数は `requestsMore` が伝えます。
- `console` は、前の答えの後にページが出力したものの一覧で、各要素は `{ level, text }` です（続けて何度も出力されたものには `count` が付きます）。どの答えにもあり、ページが何も出力していなければ `[]` です。`@wcstack/state` は配線の間違いをここに報告するので、`page_open` の後に読んでください。エラーはそのメッセージ、要素はその開始タグで表します。
- 100,000 文字を超える答えは、もっと絞るよう伝えるメッセージで断ります — より深いパスか、セレクタを指定してください。
- JSON で運べない値は、落とさずに名前を付けます: `"NaN"`、`"12n"`、`"[function]"`、`{ "[Map]": [...] }`、`{ "[Set]": [...] }`、`"[circular]"`、DOM ノードはそのタグ（`"[div]"`）。

## 動くもの、動かないもの

- **動くのは `@wcstack/state`、`fetch`、`debounce`、`timer` です** — 本物のパッケージの、このパッケージと同じバージョンです。ほかのカスタム要素 — `<wcs-router>`、`<wcs-storage>`、ページ独自のもの — は未知の要素のまま何もせず、`page_open` がそれらを `undefinedElements` として列挙します。`<wcs-infinite-scroll>` は定義されますが、ここでは何もスクロールしません。
- **ページのスクリプトは動きません** — `<head>` の CDN ワンライナーも、マークアップの横に書いたインラインの `<script>` も。そのため上の 4 つは、ページが読み込んでいてもいなくても動きます。`fetch`、`debounce`、`timer` のうち、ページが要素を使っているのにパッケージの名前がどこにもないものは、ブラウザでは何もしないので、`missingScripts` に列挙します（`@wcstack/state` の名前もないページ、つまりバンドラのページは判断しません）。state 自身のスクリプトは動きます: `<wcs-state src="./state.js">`、`json=`、または `<wcs-state>` の中のインライン `<script type="module">`。
- **インラインの state は相対パスのモジュールを `import` できません**（Node はそれを `data:` URL から評価し、`data:` URL には基準がありません）。そのような state は別ファイルに置いてください。
- **編集したらページを開き直してください。** state ファイルは `page_open` のたびに読み直され、それが import するモジュールも読み直されます — Node 22.15 以降の場合。それより古い Node では import されたモジュールは最初のコピーのままなので、編集後はサーバーを再起動してください。
- **サーバーは開いたページにとどまります。** リンクや、どのハンドラもキャンセルしなかったフォームは別のページを求めます。そのときページのアドレスだけが動き、`dom_fire` がそれを `location` として返し、何も読み込まれません — 別のページは `page_open` で開きます。`target="_blank"` のリンクやフォームは何もしません。
- **Shadow root はスナップショットに含まれません**。属性に反映されないプロパティのうち、含まれるのはフォームのコントロールの `value`、`checked`、`selected` だけです（`indeterminate` などは含まれません）。それ以外は state を読んでください。
- **happy-dom はブラウザではありません。** レイアウト、実際のイベントのタイミング、後からの `customElements.define` は再現されません — [`@wcstack/testing`](../testing/README.ja.md) が挙げている死角と同じです。それらに依存する部分には、実ブラウザのテストを残してください。

## 信頼

ページの state は JavaScript で、サーバーのプロセスの中で、サーバーの権限で動きます — ページのテストを実行するのと同じです。テストを実行してよいページだけを開いてください。`page_open` と `<wcs-state src>` は `--root` の外のファイルを読みませんが、state のコードは閉じ込められていません。プロセスが読み書きできるものは何でも読み書きできます。`fetch()` はネットワークに届きませんが、ほかの出口（`WebSocket`）は閉じていません。

stdio では stdout がプロトコルを運びます。ページが出力したものはすべて stderr に送られ、次の答えの `console` に入ります。

## API

bin は 3 つの関数でできていて、自前のホストのためにエクスポートしています。

```ts
import { createPageHost, createMcpServer, run } from "@wcstack/mcp";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

const host = await createPageHost({ root: "./public" });   // プロセスに 1 つ
const opened = await host.open("index.html");
await host.write("count", 5);
console.error(host.snapshot("#count"));

serveStdio(() => createMcpServer(host));                    // すべての接続の後ろに同じホスト
```

| エクスポート | 説明 |
|---|---|
| `createPageHost(options?)` | MCP なしのページ: `open` / `describe` / `read` / `write` / `call` / `snapshot` / `fire` / `tree` / `takeRequests` / `respond` / `takeChanges` / `takeConsole` / `onChange` / `close`。オプション: `root`（省略時はカレントディレクトリ）、`timeout`（ページの準備を待つ ms、省略時 10000）、`stderr`（ページの console の送り先） |
| `createMcpServer(host)` | 上のツールとリソースを持つ `McpServer`（`@modelcontextprotocol/server`） |
| `run(argv, io)` | `wcs-mcp` が実行するもの。`{ host, close() }` で解決するか、実行するものがないとき（`--help`、引数の間違い）は終了コードで解決します |

ホストはプロセスに 1 つです。happy-dom の window のグローバルと console はプロセスのものなので、2 つ目の `createPageHost()` は、1 つ目を閉じるまで reject します。

## state への届き方

`@wcstack/state` は変更していません。ホストは `<wcs-state>` 自身の API — `createState()` と `$resolve`（`@wcstack/testing` の `state()` と同じ） — を通して読み、書き、呼びます。そのため、ここからの書き込みは、ページのコードからの書き込みと同じ道を通ります。変更は [DevTools Hook Protocol](../../docs/devtools-hook-protocol.ja.md) で聞きます。ホストはリスナーとして接続し、`state:update-batch` のたびに通知します。そのアドレスが、答えの `changed` が先に並べるパスです。その後に続く getter は、トップレベルの値を前の答えの時点の値と比べて得ています。接続している間、エンジンは DevTools 用のバインディング台帳を保ちますが、これは検査中のページが払えるコストです。ホストはその報告（`state:binding-added` / `state:binding-removed`）を、スナップショットの `data-wcs-bound` に使います。

## License

MIT
