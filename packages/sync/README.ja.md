# @wcstack/sync

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

ページが名前を挙げた `<wcs-state>` の一部を、**あなたの**サーバーにある状態と同じに保ちます。同じ部屋にいる全員で共有します。

5.5 から。**実験的**です。名前は minor で変わることがあります。

変更の確認・保存・配布をするのは、[`$remote`](https://github.com/wcstack/wcstack/blob/main/packages/state/README.ja.md) と `@wcstack/state/hub` です。このパッケージは、そのまわりにアプリが必要とするものを持ちます。両側の WebSocket、だれがつないでよいか、部屋ごとの状態、そして保存先としてのあなたの関数です。

サーバーでもデータベースでもありません。今あるサーバーの中で動き、渡された関数を呼びます。

```bash
npm install @wcstack/sync @wcstack/state ws
```

## 共有する一覧

**状態**は、ページとサーバーの両方が読みます。共有するのは `$remote` に挙げたものだけです:

```js
// state.js
export default {
  $remote: { url: "/sync", paths: ["title", "items"], status: "sync" },
  $listKeys: { items: "id" },
  title: "", items: [], draft: "", sync: null,
  add() {
    this.items = this.items.concat({ id: crypto.randomUUID(), text: this.draft, done: false });
    this.draft = "";
  },
};
```

**サーバー**:

```js
import http from "node:http";
import { WebSocketServer } from "ws";
import { createSync, toRequest } from "@wcstack/sync";
import state from "./state.js";
import { sessionOf, memberOf, lists, tasks } from "./app.js";   // あなたのコード

const sync = await createSync({
  state,
  origins: ["https://shop.example"],                     // つないでよいページ
  access: {
    authenticate: async (req) => {                       // だれか。null: だれでもない
      const session = await sessionOf(req.headers.get("cookie"));
      return session && { user: { id: session.userId }, expires: session.expires };
    },
    room: async (user, params) => {                      // どの状態に入るか。null: 入れない
      const member = await memberOf(params.get("list"), user.id);
      return member && { name: member.listId, user: { ...user, role: member.role } };
    },
    shape: (t) => ({ title: t.text(50), items: t.list({ id: t.id(), text: t.text(200), done: t.flag() }, 500) }),
    write: { title: ({ user }) => user.role === "owner" || "名前を変えられるのは持ち主だけです", "items.*": true },
  },
  stores: {
    title: { load: (list) => lists.nameOf(list), save: (name, list) => lists.rename(list, name) },
    items: { load: (list) => tasks.of(list), save: ({ put, del }, list) => tasks.write(list, put, del) },
  },
});

const server = http.createServer(/* あなたのアプリ */);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on("upgrade", (incoming, socket, head) => {
  socket.on("error", () => {});
  const req = toRequest(incoming);
  if (!sync.allowed(req)) return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  sockets.handleUpgrade(incoming, socket, head, (ws) => sync.connect(req, ws));
});
server.listen(3000);
process.once("SIGTERM", async () => { server.close(); await sync.end(); process.exit(0); });
```

**ページ**は、[`/core` と後付け](https://github.com/wcstack/wcstack/blob/main/packages/state/README.ja.md)を使うページに `installSync()` を 1 行足します:

```js
import { bootstrapState, installFeatures } from "@wcstack/state/core";
import listKeys from "@wcstack/state/features/list-keys";
import remote from "@wcstack/state/features/remote";
import scriptGuard from "@wcstack/state/features/script-guard";
import { installSync } from "@wcstack/sync/client";

installSync();
installFeatures([listKeys, scriptGuard, remote]);
bootstrapState();
```

`script-guard` は、ほかの人が共有の状態に入れた `javascript:` URL が、このページで動くのを防ぎます。省かないでください。5.6 から、これが無いと `$remote` は始まりません。

`state.js` の `crypto.randomUUID()` があるのは、`https:` と `localhost` だけです。社内ネットワークの `http:` のページでは、`crypto.getRandomValues(new Uint32Array(4)).join("-")` で鍵を作ってください。

import map では、`@wcstack/sync/client` は `https://cdn.jsdelivr.net/npm/@wcstack/sync@<version>/dist/client.esm.js` です。`@wcstack/state` と同じバージョンにしてください。

SQLite で動く例: [`examples/shared-list`](https://github.com/wcstack/wcstack/tree/main/examples/shared-list)。

## 始まらないとき

次のどれかが欠けたサーバーは、`createSync` が、足りないものの名前を言って throw します:

- `authenticate`・`room`・`shape`。または、だれも読まない名前の規則（`wirte`）
- `origins`
- 共有するパスごとの保存先。全員がいなくなったら消えてよい値は、名前を挙げます: `unsaved: ["cursor"]`
- 関数の足りない保存先、共有していないパスの保存先

## `access`

| | |
|---|---|
| `authenticate(req)` | `{ user, expires? }` か `null`。`user.id` は必要で、ほかは自由です。`expires` は 1970 年からの ms。接続のたびと、その後 `recheck` ms ごとに聞くので、すぐ答えられるものにしてください |
| `room(user, params)` | 部屋の名前（英数字と `_`、`-`。64 文字まで）、この部屋での役割などを足す `{ name, user }`、または `null`。`params` は接続の URL の検索部です。**ページの言い分なので、入ってよいかを確かめてください**。`room: false`: 状態はひとつで、全員のもの |
| `shape`・`write`・`commands`・`profile` | [`createStateHub`](https://github.com/wcstack/wcstack/blob/main/packages/state/README.ja.md) と同じ |

何も書かなければ、ページは自分の URL の検索部を送ります。`/lists?list=home` は `/sync?list=home` につなぎます。`installSync({ params: () => ({ list: "home" }) })` で別のものを送れます。`$remote.url` に書いてある名前は置き換わりません。

1 つのページが、いくつもの部屋に入れます（5.7（未リリース）から）。それぞれを `<wcs-state mount="team" src="./state.js" remote-url="/sync?list=team">` と書きます。入れるか、切れたか、断られたかは、部屋ごとに別です（[書き方](https://github.com/wcstack/wcstack/blob/main/packages/state/README.ja.md#1-つのページにいくつもの部屋)）。別の `state.js` の部屋には、`createSync()` をもう 1 つ作り、別の番地（`/sync/notes`）にして、`upgrade` の処理で分けます。

サインアウトした人、部屋から外れた人、役割の変わった人は、次の見直しで分かります。`sync.recheck()` はすぐに見直します。サインアウトの処理で呼んでください。`authenticate` が失敗している間（そのデータベースが落ちているなど）は、だれか確かめられない接続を切り、ページは後でまた来ます。

### `sync.state` がページに伝えること

`connecting`・`live`・`offline` は、自然に移り変わります。`signed-out`・`refused`・`user-changed`（cookie が別の人のものになった）になると、ページはつなぎ直しません。そのことを伝え、サインインか再読み込みを案内してください。

### `mode: "single"`: 自分だけの状態

カートのような、ひとりの訪問者だけのものに使います。部屋の名前は要りません:

```js
access: { mode: "single", days: 30, shape, write: ["cart", "!cart.*.price"] }
```

状態はブラウザごとにあり、cookie で見つけます。cookie は、ページへの応答で渡します:

```js
const { cookie } = await sync.visit(req);
if (cookie) headers.append("Set-Cookie", cookie);        // この応答は、キャッシュさせないでください
```

自分の `authenticate` を渡すと、代わりに利用者ごとの状態になり、どの端末からも同じものになります。こちらの cookie は使いません。

## `stores`

最初の引数が値か変更、次が部屋（`room: false` なら `null`）です。どれも async にできます。5.7（未リリース）から、部屋の次に `AbortSignal` も受け取ります（[後述](#答えない保存先)）。

| パスの種類 | 関数 |
|---|---|
| 値 | `load(room)`、`save(value, room)` |
| `$listKeys` のある一覧 | `load(room)` は行を返す。`save({ put, del }, room)` は変わった行を受け取る: `put: [{ row, was }]`、`del: [{ key, was }]` |
| `$remote.windows` の一覧 | `find(query, total, room)` は `{ rows, total }` を、`get(keys, room)` は行を返す。`save` は上と同じ |

変更は、ほかの人に見える前に保存します。`save` が throw したら変更は取り消され、頼んだページだけに伝わります:

- `throw refuse("項目には文字が必要です")`: 理由をその利用者に見せます（`sync.error`）。
- `throw stale()`: 今あるものが、読んだときと違うという意味です。`was` は、このサーバーが知っていた行です（新しい行では `undefined`）。比べて、別のプログラムが書いていたらこれを throw してください。今あるものの上で、確認と保存をやり直します。
- それ以外は、サーバーのログに出し、利用者には保存できなかったことだけを伝えます。

`save` は何行かを一度に受け取ります。ひとつのトランザクションで書いてください。wcstack は表を作らず、変えもしません。

5.7（未リリース）から、オブジェクトの一覧には、すべて `$listKeys` に鍵の項目の名前が要ります。行の中の一覧も同じです（`"items.*.parts": "id"`）。無ければ `createSync` は始まりません。変更が別の行に入ることがあるからです。

### 遅い `find`

5.7（未リリース）から、1 人のページの検索が、ほかの人を待たせることはありません。`find` は、1 つの部屋で、ページの問いのために同時に 8 つまで、変更の後の読み直しのために 8 つまで呼ばれます。1 つずつ呼ばれることを当てにせず、呼び出しごとにプールから接続を取ってください。

行の追加・削除・移動は、今も、開いているページの問いを読み直し終えるまで待ちます。違う問いごとに 1 度ずつです。違う問いが 40 個開いていて `find` が 20 ms なら、約 100 ms です。ページが絞り込みや並べ替えに使う項目には、索引を付けてください。

### 答えない保存先

部屋の変更は 1 つずつ保存するので、答えの来ない保存（切れた接続、ロック待ち）があると、部屋が止まってしまいます。5.7（未リリース）から、`stores` の関数を待つのは `patience` 秒（30）までです。過ぎたら:

- **保存は断ります**（`sync.error` は `not saved: no answer`）。後ろの変更は先へ進みます。保存されたかどうかは分からないので、そのパスを `load` で読み直し、遅れて保存が終わったらもう一度読んで、ページに今の内容を送ります。読み直せるまで、そこには何も保存しません。
- **読み込めない部屋**は開きません。ページは自分でまた来ます。
- **signal を中断します。** データベースに渡してください。あきらめた保存が、後から新しいものを上書きするのを防げます:

```js
save: (value, room, signal) => fetch(`https://db.example/${room}/title`, { method: "PUT", body: JSON.stringify(value), signal }),
```

利用者が同じ変更をもう一度送ることがあるので、同じ値や行が `save` に 2 度届くことがあります。

## `sync` のほかの機能

| | |
|---|---|
| `allowed(req)` | `origins` のページからの要求か。`connect` も確かめます |
| `connect(req, socket)` | 接続の相手をします。`req` は標準の `Request`、`socket` は標準の WebSocket、`ws` のもの、または `Socket` |
| `visit(req)` | ページ用: `{ user, room, cookie? }` か `{ status: 401 \| 403 }` |
| `changed(path, room)` | アプリのほかの部分が表を書いたとき: 部屋のページに今の内容を送ります |
| `use(room, (hub) => …)` | サーバー自身のコードが部屋を使う: `(hub) => hub.write((s) => { s.title = "New"; })` |
| `recheck()` | すべての接続を今見直します |
| `end(ms = 8000)` | 新しく入れるのをやめ、ページに後で来るよう伝え、保存中のものを待ちます |

ほかの指定: `recheck`（5,000 ms。5.6 から、全員を同じ瞬間には見ず、この時間の中に分けて見ます）、`patience`（`stores` の関数を待つ秒数。30。5.7（未リリース）から）、`idle`（だれもいない部屋を開けておく秒数。30、`mode: "single"` では 1,800）、`most`（同時に開く部屋の数。上限なし、`mode: "single"` では 10,000）、`history`（戻ってきたページのために残す変更の数。1,000）。

このパッケージの上に何かを作るときのために、`open(hub, room)` があります。部屋ごとに一度、保存先を読んだ後に呼ばれ、その hub に `hub.bind` でほかのものをつなげます。返した関数は、部屋が閉じるときに呼ばれます。そこでつないだものが保存する共有パスは、`kept` に書きます。

## ほかのサーバー

`connect` は、Deno の標準の WebSocket を、開いた後ならそのまま受け取ります:

```js
Deno.serve((req) => {
  if (!sync.allowed(req)) return new Response(null, { status: 403 });
  const kept = new Request(req.url, { headers: req.headers });   // アップグレードの後では読めません
  const { socket, response } = Deno.upgradeWebSocket(req);
  socket.onopen = () => sync.connect(kept, socket);
  return response;
});
```

Bun のものにはリスナーが無いので、包みます:

```js
Bun.serve({
  fetch(req, server) {
    if (!sync.allowed(req)) return new Response(null, { status: 403 });
    const kept = new Request(req.url, { headers: req.headers });
    return server.upgrade(req, { data: { req: kept } }) ? undefined : new Response(null, { status: 400 });
  },
  websocket: {
    maxPayloadLength: 1 << 20,
    open(ws) {
      const socket = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.getBufferedAmount() });
      ws.data.socket = socket;
      sync.connect(ws.data.req, socket);
    },
    message(ws, data) { ws.data.socket.received(data); },
    close(ws) { ws.data.socket.closed(); },
  },
});
```

TLS を終えるプロキシの後ろでも、変えるものはありません。`origins` は、ブラウザに見える URL です。

## しないこと

- **複数のプロセスでの共有。** ひとつの部屋は、ひとつのプロセスにあります。複数で動かすなら、同じ部屋の接続を同じプロセスに送ってください。Cloudflare Workers ではまだ試していません。
- **2 人が同時にしたことを足し合わせること。** `this.count++` が送るのは結果なので、2 人のうち 1 人の分が失われます。`commands` に挙げたメソッドを `$remoteCall` で呼ぶと、サーバーで実行されます。
- **ひとつの文章への 2 人の編集を混ぜること。** 後のものが残ります。5.7（未リリース）から、`$remote.guard` に挙げたパスでは、上書きせずに断り、両方の版を残して、本人が選べるようにします（[使い方](https://github.com/wcstack/wcstack/blob/main/packages/state/README.ja.md#2-人が同じ文章を直すときguard)）。
- **再読み込みをまたいで変更を残すこと。** 切れている間に書いたものは、ページのメモリーにだけあります（`sync.pending` が件数です）。
- **送る頻度の制限。** ページの変更はひとつ 1 MiB までで、順に処理します。回数の制限は、あなたのサーバーで行ってください。
- **黙って消えた相手を見つけること。** その部屋は、TCP か `authenticate` が違うと言うまで開いたままです。サーバーから ping を送ってください（`ws.ping()`、Bun と Deno の `idleTimeout`）。
- **つなぎ直さずに部屋を変えること。** 検索部を読むのは、つなぐときです。
- **最初の値を HTML に描くこと。** ページは、つながってから値を見せます。

## ライセンス

MIT。`dist/client.esm.js` は [`@wc-bindable/remote`](https://github.com/wc-bindable-protocol/wc-bindable-protocol)（MIT）を含みます。
