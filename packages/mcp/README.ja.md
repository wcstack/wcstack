# @wcstack/mcp

**エージェントが、いま書いたページをその場で動かせたら？**

AI エージェントは wcstack のページを書いても、それを試すブラウザを持っていません。自分の HTML を読み直し、正しそうだと判断して渡します — バインディングのパスを打ち間違えたまま、あるいはボタンがどこにも繋がっていないままで。

`@wcstack/mcp` は [MCP](https://modelcontextprotocol.io) サーバー `wcs-mcp` です。ページをヘッドレスで（[`@wcstack/testing`](../testing/README.ja.md) と同じく happy-dom 上で）動かし、エージェントに 7 つのツールを渡します。ページを開く、state を見る、書き換える、利用者のようにクリックする、ページが表示している内容を読む。配線の間違いについて `@wcstack/state` が出力した内容は、答えと一緒に返ります。

> **研究段階のプレビューです。** このパッケージは private で、npm には公開していません。`research/mcp` ブランチにあります。チェックアウトから実行してください。

```
agent → page_open   { "file": "index.html" }
      ← { "page": "index.html",
          "state": [ { "key": "count", "kind": "data", "type": "number" },
                     { "key": "increment", "kind": "method", "signature": "increment()" } ],
          "undefinedElements": [],
          "console": [ { "level": "error",
                         "text": "… [wcs/binding-path-missing] Path \"cuont\" does not exist on the state tree. Did you mean \"count\"? … <p data-wcs=\"textContent: cuont\">" } ] }

agent → dom_fire     { "selector": "button", "type": "click" }
      ← { "defaultPrevented": false }

agent → dom_snapshot { "selector": "#count" }
      ← { "html": "<p id=\"count\" data-wcs=\"textContent: count\">1</p>" }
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
| `page_open` | `file` | 開いているページの代わりに HTML ファイルを開きます。`{ page, state, undefinedElements }` — state のキー（`<wcs-state>` のないページでは `null`）と、ここでは何も定義していないカスタム要素 |
| `state_describe` | — | `{ page, keys }` — トップレベルの各キーとその `kind`: `data` / `list`（いまの値の `type` つき）、`getter`（パス getter のキーはそのパス `items.*.subtotal`。setter があれば `settable`）、`method`（`signature` つき） |
| `state_read` | `path`, `indexes?` | `{ value }`。値が無ければ `{ value: null, undefined: true }` |
| `state_write` | `path`, `value`, `indexes?` | ページのコードと同じように代入し、ページが追随するのを待って、読み戻した `{ value }` を返します |
| `state_call` | `method`, `args?` | 位置引数でメソッドを呼び、その完了（async も）とページの追随を待ちます。`{ result }`、何も返さなければ `{}` |
| `dom_snapshot` | `selector?` | `{ html }` — セレクタに一致した要素、または body 全体（`<wcs-state>` とスクリプトは、body のどこにあっても除く） |
| `dom_fire` | `selector`, `type`, `value?`, `checked?`, `detail?` | 最初に一致した要素でイベントを起こします。`value` / `checked` は、入力と同じく先に代入します。`{ defaultPrevented }`。イベントがページのアドレスを動かしたときは `location` も返します |

パスはキー、またはその下のドットパスです。`*` はリストの行を表し、`indexes` に `*` 1 つにつき行番号を 1 つ渡します。`state_read { "path": "items.*.name", "indexes": [1] }` は 2 行目の name を読みます。

`state_call` と `dom_fire` は、同じメソッドに 2 通りの道で届きます。`state_call` は直接呼び、`dom_fire` はそのメソッドにバインドされたボタンをクリックするので、HTML の配線も確かめられます。

`click` は利用者のクリックです。チェックボックスにチェックを入れ（そのあと `input` と `change` が起きます）、ラジオボタンを選び、送信ボタンならそのフォームを送信し、ラベルならその先のコントロールに届きます。無効（disabled）のコントロールはクリックを受け付けず、エラーになります。それ以外のイベントはハンドラを動かすだけです — 文字の入力は `value` つきの `input`、フォームに直接起こした `submit` はボタンなしでフォームのハンドラを動かします。`defaultPrevented` は、ハンドラがイベントをキャンセルしたかどうかです。

リソースは 1 つ、`wcs-state://root` です。開いているページとその state を JSON（`{ page, state }`）で返します。サーバーは、ページの更新のたびと、別のページを開いたときに更新を通知します。

### 答え

どのツールも、1 つの JSON オブジェクトをテキストと `structuredContent` の両方で返します。

- 失敗は `{ "error": "…" }` と `isError` です。メッセージは次に何をすればよいかを伝えます: `The state has no "cuont". Its keys: count, items, …`
- `console` は、前の答えの後にページが出力したものの一覧で、各要素は `{ level, text }` です（続けて何度も出力されたものには `count` が付きます）。`@wcstack/state` は配線の間違いをここに報告するので、`page_open` の後に読んでください。エラーはそのメッセージ、要素はその開始タグで表します。
- 100,000 文字を超える答えは、もっと絞るよう伝えるメッセージで断ります — より深いパスか、セレクタを指定してください。
- JSON で運べない値は、落とさずに名前を付けます: `"NaN"`、`"12n"`、`"[function]"`、`{ "[Map]": [...] }`、`{ "[Set]": [...] }`、`"[circular]"`、DOM ノードはそのタグ（`"[div]"`）。

## 動くもの、動かないもの

- **動くのは `@wcstack/state` だけです。** ホストが登録するのは `<wcs-state>` だけで、`<wcs-fetch>` や `<wcs-router>`、ページ独自のカスタム要素は未知の要素のまま何もしません。`page_open` がそれらを `undefinedElements` として列挙します。
- **ページのスクリプトは動きません** — `<head>` の CDN ワンライナーも、マークアップの横に書いたインラインの `<script>` も。state 自身のスクリプトは動きます: `<wcs-state src="./state.js">`、`json=`、または `<wcs-state>` の中のインライン `<script type="module">`。
- **インラインの state は相対パスのモジュールを `import` できません**（Node はそれを `data:` URL から評価し、`data:` URL には基準がありません）。そのような state は別ファイルに置いてください。
- **編集したらページを開き直してください。** state ファイルは `page_open` のたびに読み直され、それが import するモジュールも読み直されます — Node 22.15 以降の場合。それより古い Node では import されたモジュールは最初のコピーのままなので、編集後はサーバーを再起動してください。
- **サーバーは開いたページにとどまります。** リンクや、どのハンドラもキャンセルしなかったフォームは別のページを求めます。そのときページのアドレスだけが動き、`dom_fire` がそれを `location` として返し、何も読み込まれません — 別のページは `page_open` で開きます。`target="_blank"` のリンクやフォームは何もしません。
- **Shadow root はスナップショットに含まれません**。バインディングが設定するプロパティ（input の `value`）も含まれないので、state を読んでください。
- **happy-dom はブラウザではありません。** レイアウト、実際のイベントのタイミング、後からの `customElements.define` は再現されません — [`@wcstack/testing`](../testing/README.ja.md) が挙げている死角と同じです。それらに依存する部分には、実ブラウザのテストを残してください。

## 信頼

ページの state は JavaScript で、サーバーのプロセスの中で、サーバーの権限で動きます — ページのテストを実行するのと同じです。テストを実行してよいページだけを開いてください。`page_open` と `<wcs-state src>` は `--root` の外のファイルを読みませんが、state のコードは閉じ込められていません。プロセスが読み書きできるものは何でも読み書きできます。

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
| `createPageHost(options?)` | MCP なしのページ: `open` / `describe` / `read` / `write` / `call` / `snapshot` / `fire` / `tree` / `takeConsole` / `onChange` / `close`。オプション: `root`（省略時はカレントディレクトリ）、`timeout`（ページの準備を待つ ms、省略時 10000）、`stderr`（ページの console の送り先） |
| `createMcpServer(host)` | 上のツールとリソースを持つ `McpServer`（`@modelcontextprotocol/server`） |
| `run(argv, io)` | `wcs-mcp` が実行するもの。`{ host, close() }` で解決するか、実行するものがないとき（`--help`、引数の間違い）は終了コードで解決します |

ホストはプロセスに 1 つです。happy-dom の window のグローバルと console はプロセスのものなので、2 つ目の `createPageHost()` は、1 つ目を閉じるまで reject します。

## state への届き方

`@wcstack/state` は変更していません。ホストは `<wcs-state>` 自身の API — `createState()` と `$resolve`、つまり `mount()` の `state()` が渡すもの — を通して読み、書き、呼びます。そのため、ここからの書き込みは、ページのコードからの書き込みと同じ道を通ります。変更は [DevTools Hook Protocol](../../docs/devtools-hook-protocol.ja.md) で聞きます。ホストはリスナーとして接続し、`state:update-batch` のたびに通知します。接続している間、エンジンは DevTools 用のバインディング台帳を保ちますが、これは検査中のページが払えるコストです。

## License

MIT
