# 状態をサーバーと同期し、サーバーもHTMLで組み立てる（試作）

研究用の試作です。公開APIではなく、どのビルドにも入っていません。

- `todo/index.html` は画面、`todo/server.html` はサーバー、`todo/state.js` は両方が読む状態です。誰でも読み書きできます。受け取る形と規則は `todo/access.js` に書きます。
- `serve.mjs` は `server.html` を読み、タグごとに `components.mjs` の部品を作って、`data-wcs` のとおりにサーバーの状態へつなぎます。
- 同期の本体は `packages/state/src/remote/` と `packages/state/src/features/remote.ts` です。

```bash
(cd ../../../packages/state && npm ci)
npm install && npm run build
TODO_HOOK_TOKEN=secret npm start   # http://localhost:3000
npm test                           # playwright が必要
```

手元で起動したサーバーは、同じパソコンからだけ開けます。ほかの機械にも開くときは `HOST=0.0.0.0` とし、`HOSTS=example.com` でサイトの名前を書きます。

## アプリの書き方

アプリは次のファイルでできています。

| ファイル | 動く場所 | 書くこと |
|---|---|---|
| `index.html` | 画面 | ふつうのwcstackのページ。`<wcs-state src="./state.js">` と `/client.js` を読む |
| `state.js` | 画面とサーバー | 状態とメソッド。何を共有するかを `$remote` に書く |
| `access.js` | サーバーだけ | 共有する値の形（`shape`）と、書く権限 |
| `server.html` | サーバーだけ | 保存先などの部品と、状態のパスとのつなぎ方 |

### `$remote`: 何を共有するか

```js
export default {
  $remote: { paths: ["items", "!items.*.editing"], status: "sync" },
  $listKeys: { items: "id" },
  items: [], sync: null,
  draft: "",
  clearDone() { this.items = this.items.filter((r) => !r.done); },
  clear() { return this.$remoteCall("clearDone"); },
};
```

| 項目 | 意味 |
|---|---|
| `paths` | 共有するパス。`"items"` は中身も含む全部、`"!items.*.editing"` はその中から外すもの、`"rows.*.done"` は行のその項目だけ。書かないパス（`draft`）は、画面ごとの値 |
| `windows` | 画面に見える行だけを受け取る大きな表（下の「大きな表」） |
| `status` | つながりの様子を入れるパス。上の例では `sync` |
| `url` | つなぐ先。既定は `/wcs-state` |

- 共有する一覧には `$listKeys` が必要です。行はキーで見分けます。
- 共有する値の書き換えは、ふつうの代入です。
- `this.$remoteCall("名前", …引数)` は、サーバーでメソッドを動かします。呼べるのは `access.js` の `commands` に書いたものだけです。結果はPromiseで返ります。

### `sync`: つながりの様子

| 項目 | 値 |
|---|---|
| `state` | `connecting`、`live`（つながっている）、`offline`（自動でつなぎ直す）、`signed-out`、`refused`（部屋に入れない）、`user-changed`（別の人がサインインした。読み直しが必要） |
| `pending` | まだサーバーの返事がない変更の数 |
| `error` | 最後に断られた理由。なければ `null` |
| `user` | サインインした人。`access.js` の `profile` で中身を決める。既定は `id` と `name` |
| `loading` | 大きな表の行を待っている間は `true` |

### `shape`: 値の形

`access.js` の `shape: (t) => ({ … })` で、共有するパスごとに形を書きます。

| 書き方 | 受け取るもの |
|---|---|
| `t.text(200)` | 200文字までの文字列（既定1000） |
| `t.integer(0, 99)`、`t.number(0, 1)` | その範囲の整数、数 |
| `t.flag()` | `true` か `false` |
| `t.oneOf("a", "b")` | 書いた値のどれか |
| `t.id(64)` | 行のキー。文字列か整数 |
| `t.maybe(…)` | `null` か、項目がないことも許す |
| `t.list(…, 100)` | 100件までの一覧（既定1000） |
| `{ id: …, title: … }` | その項目だけを持つオブジェクト |
| `t.table(…, { where, order, limit })` | `windows` の表 |

ここにない項目を含む変更は、全体を断ります。`paths` で外した項目を含む変更も断ります。

## 利用者の確認と権限（`board/`）

`board/` は、サインインが必要で、部屋ごとに分かれた掲示板です。`server.html` の `<wcs-server-access src="./access.js">` が規則を読みます。`access.js` はサーバーだけで動き、ブラウザーへは送りません。`<wcs-server-access>` がない `server.html` は起動しません。

| `access.js` の項目 | 決めること |
|---|---|
| `authenticate(req)` | 誰か。`{ user, expires }` か `null`。ページの要求とWebSocketの両方に使う |
| `connect(user, params)` | どの部屋か。部屋の名前か `false`。部屋の中の値は全員が読める |
| `shape` | 共有するパスが持てる値の形。必須。ここにない名前と値は、入ることも出ることもない |
| `write` | パスごとの書く権限。規則のないパスは読み取り専用 |
| `commands` | 呼んでよいメソッド。引数の形は `args`、返す値の形は `returns`。`returns` がなければ何も返さない |
| `receive` | `<wcs-server-webhook shape>` が受け取る本文の形 |
| `mode: "single"` | ブラウザごとに1つの状態。`authenticate` も `connect` も要らない（下の「シングルモード」） |
| `rooms: false` | 部屋に分けない。`connect` は要らない |

`authenticate`、`connect`、`begin` は `async` にできません。書くと起動しません。起動時に、クッキーのない要求で `authenticate` を1回呼びます。そこで例外が起きても起動しません。`authenticate` がPromiseや決まりと違う形を返したときは、サインインしていない人として通さず、エラーにします。

- 接続している間も、約1秒ごとに `authenticate` を呼び直します。役割が変わった人の次の変更は新しい役割で判定し、画面の `sync.user` も変わります。`expires` を過ぎた接続は切ります。
- 規則に渡る `row`、`next`、`was`、`value` は読むだけのものです。`shape` にない項目や共有していない項目を読むと、許可せずに断り、項目の名前をログに出します。サーバーだけが持つ値は `state` から読みます。
- `"cards.*.owner": false` のような規則は、ある行のその項目を変えられなくするだけです。新しい行のその項目は、`add` の規則で調べます。どちらも一度に禁じるには、下の `"!…"` の書き方を使います。
- `t.list(…, 上限)` の上限は、1回の変更だけでなく、一覧の全体にかかります。`t.table` の表には、行数の上限はありません。

規則は `packages/state/src/remote/access.ts` が、変更の前と後の値を比べて当てはめます。

```bash
npm run test:board   # 実ブラウザ。playwright が必要
npm run test:rules   # 乱数で作った不正な変更
npm run test:boundary  # 生の通信のあらゆる場所を、危険な値に置き換える
npm run test:stores  # 遅い、断る、外から書かれるデータベース
npm run test:defects # レビューで見つかった不具合が戻っていないか。DATABASE_URL があればPostgreSQLの分も
npm run test:apps    # 起動時に見つかる間違い、表の列の変更、部屋ごとの定期処理など
npm run test:sync    # 同期の部分だけのアプリ（sync-only/）と、起動しない書き間違い
npm run test:cage    # サーバーのプロセスの中から何ができるか
```

`session-cookie.mjs` は試作用のサインインです。鍵は環境変数 `SESSION_KEY` で渡します。32文字より短い鍵や空の鍵では起動しません。`openssl rand -base64 32` などで作ってください。サインインの画面はありません。

## シングルモード（`cart/`）

ほかの人と共有しない状態のための、短い書き方です。サインインも部屋もなく、ブラウザごとに1つの状態ができます。

```js
export default {
  mode: "single",
  days: 30,
  shape: (t) => ({ … }),
  write: ["cart.items"],
};
```

| 項目 | 意味 |
|---|---|
| `days` | クッキーを残す日数。ないと、ブラウザを閉じるまで |
| `idle` | 誰もつないでいない状態を、メモリーから片付けるまでの秒数。既定は1800。何も変えていない状態は30秒で片付け、100個を超えた分はすぐに片付ける |
| `most` | メモリーに置く状態の数の上限。既定は10,000。超えると、最も長く使われていないものから片付ける。全部が使用中なら503 |
| `authenticate` | 書くと、ブラウザごとではなく、サインインした人ごとに1つの状態になる |

- `write` は、書いてよいパスの一覧でも書けます（部屋に分けたアプリでも同じ）。ないパスは読み取り専用です。`"!cart.items.*.price"` のように `!` を付けると、その項目は変えることも、新しい行に入れて送ることもできません。
- 片付けた状態は、`<wcs-server-session>` などに保存していれば、次に来たときに戻ります。保存先がなければ消えます。
- クッキーの値は、画面、ログ、ファイル名のどこにも出ません。`{room}` と `sync.user.id` は、そのハッシュです。
- `localhost` 以外ではHTTPSが必要です。クッキーに `Secure` と `__Host-` を付けるためです。
- `access.js` に、読まれない名前があると起動しません。

### セッションの保存

```html
<wcs-server-session path="./data/session.db" days="30" data-wcs="value: cart"></wcs-server-session>
```

- つないだパスの値を、ブラウザごと（部屋に分けたアプリでは部屋ごと）に1行で、SQLiteの表に保存します。見ただけの人の行は作りません。
- `days` の間、誰も来なかった行は消します。起動時と、動いている間は最大1時間おきに調べます。使用中の状態は消しません。
- `state.js` に項目を足した後は、保存した値にない項目を初期値で補います。`access.js` の形に合わなくなった値は使わず、初期値から始めてログに残します。
- `path` の代わりに `url-env="DATABASE_URL"` と書くと、PostgreSQLに保存します。このときは表の名前（`table`）も必要です。同じデータベースを使う別のアプリと混ざらないようにするためです。何台のサーバーからでも使えます。
- 同じファイルを2つのプロセスで使えます。同時に変えたときは、先に書かれた値の上に変更をやり直します。
- 1件の上限は `max`（既定 262,144 バイト）です。
- 残すべき記録は入れません。`cart/` では、注文を `<wcs-server-sqlite>` の別の表に保存します。

部屋に分けたアプリの `<wcs-server-sqlite>` には、`room-column`（行を部屋で分ける）か `shared`（全部の部屋で同じ行を見る）が必要です。どちらもないと起動しません。`room-column` を付けた表の主キーは、キーと部屋の列の2つです。別の部屋が同じキーを使っていても、保存できます。キーだけを主キーにして作った古い表では起動しないので、作り直してください。

### 表の列を変えるとき

`columns` を書き換えて起動すると、`<wcs-server-sqlite>` も `<wcs-server-postgres>` も、今ある表と比べます。自動でするのは、列を足すことだけです。

| 変えたこと | 起きること |
|---|---|
| 列を足した | `ALTER TABLE … ADD COLUMN` で足す。今ある行の値は `DEFAULT` に書いた値、なければ空 |
| 足した列が空ではいけない（`t.maybe` でない）のに `DEFAULT` がなく、行がある | 起動しない。直し方をエラーに出す |
| 列を消した | 表の列と中身はそのまま残る。使わなくなるだけ |
| 型を変えた | 起動しない。別の名前の列を足し、値を写してから使う |
| 列の名前を変えた | 新しい列を足したのと同じ。値は写さない |

消すことと変換は自動ではしません。サーバーを新旧まぜて動かしている間も、列を足すだけなら古いほうも動き続けます。真偽値の列は、空なら `false` として読みます。

```bash
npm run start:cart   # クーポンは WCS2027
npm run test:cart    # 実ブラウザ。playwright が必要
```

## サーバーとの境界

- 受け取ったものは、`packages/state/src/remote/boundary.ts` が `shape` から組み立て直します。受け取ったオブジェクトを、そのまま使うことはありません。
- `hub` は、`boundary.ts` が作ったもの以外を受け付けません。
- 次はNode.jsでの動きです。DenoとBunでの違いは「動かす場所」にあります。
- `start.mjs` は、文字列からのコード生成、`__proto__`、組み込みの変更、子プロセス、ワーカー、`data/` の外への書き込みを止めてサーバーを起動します。`serve.mjs` だけでは起動しません。
- 止めていないものは、外への通信、環境変数を読むこと、`vm` です。

## サーバーの部品

サーバー専用のタグは `wcs-server-` で始まります。画面とサーバーの両方で使うタグ（`<wcs-state>`）は、同じ名前です。`path` はディスク上の場所、`url` は受け付けるアドレスです。知らないタグと属性があると起動しません。

| タグ | 出力 | 入力 | 属性 |
|---|---|---|---|
| `<wcs-server-sqlite>` | `rows` | `rows` | `path`, `table`, `key`, `columns`, `index`, `room-column`, `shared`, `poll` |
| `<wcs-server-postgres>` | `rows` | `rows` | `url-env`, `table`, `key`, `columns`, `index`, `room-column`, `shared` |
| `<wcs-server-file>` | `value` | `value` | `path`, `type`（`json` か `text`）, `readonly`, `max`, `poll` |
| `<wcs-server-session>` | `value` | `value` | `path` か、`url-env` と `table`, `days`, `max`, `poll` |
| `<wcs-server-uploads>` | `files` | なし | `path`, `url`, `accept`, `max`, `max-files`, `max-total`, `poll`。ストレージに置くときは `bucket-env`, `url-env` か `path`, `table` |
| `<wcs-server-directory>` | `files` | なし | `path`, `url`, `accept`, `max-files`, `poll` |
| `<wcs-server-env>` | `value` | なし | `name`, `type`（`text`、`number`、`flag`）, `default`, `public` |
| `<wcs-server-schedule>` | `fired` | なし | `every`（ミリ秒）か `at`（`HH:MM`） |
| `<wcs-server-webhook>` | `received` | なし | `url`, `token-env`, `shape` |

`<wcs-server-schedule>` は、部屋に分けたアプリでは部屋ごとに1回ずつ動きます。だれも開いていない部屋も、保存先に行やファイルがあれば対象です。部屋を1つずつ順に開いて動かし、終わったら片付けます。前の回が終わっていなければ、その回は飛ばします。サーバーが止まっていた間の分は、後から動かしません。定期処理が動いても、セッションの期限は延びません。

`data-wcs` で使えるのは、プロパティ、`command.<名前>:`、`eventToken.<名前>:` です。フィルターと修飾子は使えず、起動時にエラーになります。

## 保存できた変更だけを配る

共有するパスには、保存先が必要です。どの部品にもつないでいないパスがあると起動しません。消えてよい値は、`server.html` に名前を書きます。

```html
<wcs-server-access src="./access.js" unsaved="cleanedAt"></wcs-server-access>
```

変更は、ページのものもサーバー自身のものも1列に並び、1つずつ「判定、保存、配信」の順に進みます。

- データベースが断った変更は、それをしたページだけに理由（`sync.error`）が返り、ほかのページには何も届きません。
- メソッドの中の書き込みは、すべて保存されるか、すべてなかったことになります。`await` の後で書くときは、`run` に渡る `write` を使います。
- Webhookは、保存できたら204、データベースが断ったら422、保存先が使えなければ503を返します。
- 外部のプログラムが先に書いていたら、その内容を読み直し、その上に変更をやり直してから保存します。

データベースに行ごとに保存する一覧では、行の順番はデータベースが決めます。新しい行は最後に付き、行を動かす変更は断ります。好きな順番に並べたいときは、位置の列を作り、その値で並べ替えて表示します。

接続が切れている間の変更は、つなぎ直したときに送り直します。

- もう保存されていた変更は、もう一度は行いません。断られていた変更には、同じ理由が返ります。
- 切れている間にほかの人が同じ項目を変えていたら、上書きせずに断り、`sync.error` に理由を出します。

別の保存先が後で断ったときは、保存した分を取り消すため、`save(変更, true)` が呼ばれます（行ごとの保存の場合）。

保存先になる部品は、クラスに `static stores = { rows: "save" }` と書きます。`save(value)` には新しい値の全体が渡ります。

| `save` の終わり方 | 意味 |
|---|---|
| 値を返す、またはPromiseが解決する | 保存できた |
| `{ reason }` を投げる | 断った。`reason` は変更した人に見せる短い語 |
| `{ stale: true, value }` を投げる | 先に外部が書いていた。`value` は今の内容 |

保存先につなぐパスは、丸ごと共有したパスに限ります。

## 大きな表（`catalog/`）

`$remote.windows` に書いた一覧は、全部がそろうのはデータベースの中だけです。画面には、その画面の条件に合う行だけが届きます。

```js
$remote: { windows: { items: { query: "itemQuery", total: "itemTotal" } } },
$listKeys: { items: "id" },
items: [], itemTotal: 0,
get itemQuery() { return { where: { name: { contains: this.search } }, order: "name", offset: this.page * 50, limit: 50 }; },
```

- `itemQuery` の値が変わると、新しい条件の行に入れ替わります。待っている間は `sync.loading` が `true` です。
- 行の変更、追加、削除は、ふつうの一覧と同じ書き方です。
- 条件に使える名前は `access.js` で決めます。ほかの列では、探すことも並べ替えることもできません。

```js
items: t.table({ id: t.text(64), name: t.text(100), stock: t.integer(0, 99999) },
  { where: { name: "contains", stock: ["from", "to"] }, order: ["name", "stock"], limit: 100 }),
```

サーバーのメソッドでは `state.items` は空です。`state.$remoteRows("items")` を使います。

| メソッド | すること |
|---|---|
| `find(query)` | 条件に合う行を読む。`limit` がなければ全部 |
| `put(行…)` | 行を足す、または同じキーの行を書き換える |
| `change(行…)` | ある行の、渡した列だけを変える。なくなった行は飛ばす |
| `remove(キー…)` | 消す |

部品の側は `static tables = { rows: { find, get, save } }` で、3つのメソッドの名前を示します。`save({ put, del })` には変わった行だけが、読んだときの内容（`was`）と一緒に渡ります。今の行が `was` と違えば `{ stale: true }` を投げます。`paths` で丸ごと共有した一覧につないだときも、保存は行単位です。

```bash
npm run start:catalog   # 10万行を作って起動
npm run test:catalog    # 実ブラウザ。playwright が必要
npm run test:tables     # 乱数テスト
```

## ファイルと環境変数（`settings/`）

```html
<wcs-server-file path="./data/settings.json" data-wcs="value: settings"></wcs-server-file>
<wcs-server-file path="./terms.txt" readonly data-wcs="value: terms"></wcs-server-file>
<wcs-server-env name="APP_MODE" default="development" public data-wcs="value: mode"></wcs-server-env>
<wcs-server-env name="MAX_TAGS" type="number" default="5" data-wcs="value: maxTags"></wcs-server-env>
```

`<wcs-server-file>`:

- 書けた変更だけを配ります。別の名前で書き終えてから置き換えるので、途中までのファイルが見えることはありません。
- 外でファイルが書き換わると、画面に反映します。同時に変えたときは、外の内容の上に変更をやり直します。外から壊れた内容になったときは上書きせず、変更を断ります。
- パスは `server.html` に書いたものだけです。アプリのフォルダーの外を指すパスとリンク、`data/` の外への書き込みは、起動時にエラーになります。
- 部屋に分けたアプリでは、パスに `{room}` を入れるか、`readonly` にします。
- ファイルがまだないときは、状態の初期値を使い、最初の変更で作ります。

`<wcs-server-env>`:

- 値はサーバーだけのものです。画面と共有するパスにつなぐと起動しません。画面に見せてよい値には `public` を付けます。
- 変数がなく `default` もないとき、`type` に合わないときも起動しません。
- 鍵やパスワードには使いません。`token-env` のように、使う部品に名前だけを渡します。
- 止められるのは直接つなぐことだけです。メソッドの中で共有するパスへ写せば、画面に届きます。

```bash
npm run start:settings
npm run test:settings   # 実ブラウザ。playwright が必要
```

## 送られたファイルとフォルダー（`files/`）

```html
<wcs-server-uploads path="./data/{room}" url="/files" accept=".png,.jpg,.pdf,.txt" data-wcs="files: files"></wcs-server-uploads>
<wcs-server-directory path="./manuals" url="/manuals" accept=".txt" data-wcs="files: manuals"></wcs-server-directory>
```

- `<wcs-server-uploads>` は、`<wcs-upload>` で送られたファイルの保管場所です。
- `<wcs-server-directory>` は、人が置いたファイルを、その名前のまま見せます。読み取り専用です。リンク、隠しファイル、下のフォルダーは見せません。

どちらも、`files` は `{ id, name, type, size, at, owner }` の一覧で、画面から `url/<id>` を読みます。以下は `<wcs-server-uploads>` の決まりです。

画面では `<wcs-upload>` で `url` へ送ります。一覧から行を消すと、ファイルも消えます。

権限は、一覧の行の規則がそのままファイルの規則になります。アップロードは `add`、削除は `remove`、名前の変更は `"files.*.name"` です。

```js
"files.*": { add: ({ user }) => user.role !== "reader", remove: ({ user, row }) => row.owner === user.id },
```

- **名前**: ディスク上の名前はサーバーが作ります。送られた名前は表示と、保存するときの名前にだけ使います。読む要求の `id` は一覧から探すだけで、パスには使いません。
- **種類**: `accept` にない拡張子と、中身が拡張子と違う画像、PDF、ZIPは断ります。
- **公開**: 部屋に入れる人だけが読めます。その場で表示するのは画像だけで、ほかは必ず保存になります。HTMLを送られても、このサイトのページとしては動きません。
- **量**: 1件（`max`、既定 10 MiB）、件数（`max-files`、1000）、合計（`max-total`、`max` の100倍）に上限があります。1件の上限は 32 MiB までしか上げられません。受け取る間、メモリーに置くためです。
- **遅い送信**: 10秒間（`UPLOADS_STILL`、ミリ秒）何も届かない送信は、408で打ち切ります。メモリーの枠は届いた分だけ使い、1人が使えるのは全体（64 MiB）の4分の1までです。
- **形**: 1回の送信に入れられる部品（ファイルと項目）は200個までです。
- **送信元**: ほかのサイトのページからの送信は断ります。
- 保管場所に人が直接置いたファイルは、一覧に出ません。

```bash
npm run start:files   # サインインなしで試す
npm run test:files    # 実ブラウザ。playwright が必要
```

## 同期の部分だけを使う

`sync.mjs` は、`server.html` を使わずに、自分のサーバーに同期だけを足すための部分です。別のパッケージにする予定の範囲で、`app.mjs` もこの上に載っています。例は [`sync-only/`](sync-only/server.mjs) で、`npm run start:sync` で起動します。サインインしていないと値は出ないので、ブラウザで `document.cookie = "user=ann"` を実行してから `/?list=home` を開いてください。

```js
const sync = await createSync({
  state,                                  // 画面と同じ state.js
  access: { authenticate, connect, shape, write },
  hosts: new Set(["example.com"]),
  stores: {
    title: { load: (room) => …, save: (value, room) => … },
    items: { load: (room) => […], save: ({ put, del }, room) => … },
  },
  unsaved: ["typing"],                    // 消えてよい共有の値
});
server.on("upgrade", (req, socket, start) => {
  const r = asRequest(req);
  if (!sync.allowed(r)) return socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
  sockets.handleUpgrade(req, socket, start, (ws) => sync.connect(r, fromWs(ws)));
});
```

- 表はアプリのものです。wcstackは作らず、変えません。列の名前や型が状態と違っていても、`load` と `save` で読み替えられます。
- `$listKeys` のある一覧の `save` は、変わった行だけを受け取ります。`put` は `{ row, was }`、`del` は `{ key, was }` の並びで、`was` は読んだときの行です。今の行が `was` と違えば `throw stale()` とします。読み直して、変更をやり直します。
- 保存を断るときは `throw refuse("理由")` とします。理由は、変更した人の画面だけに出ます。
- `$remote.windows` の表には、`find`、`get`、`save` を渡します。
- アプリのほかの部分が表を書いたら、`sync.changed("items", room)` と知らせます。
- 保存先のない共有パスが1つでもあると、起動しません。

## 起動時に分かること

部屋に分けたアプリでも、次の間違いは、だれかが部屋に入る前、起動するときに分かります。

- `server.html` のタグ、属性、`data-wcs` の書き間違い
- `index.html` のバインディングの書き間違い
- 表の列やキーが、今あるデータベースと合わないこと
- 署名の鍵やデータベースのアドレスがないこと

`/wcs-health` が200を返すのは、起動が終わって、要求を受けられることを示します。データベースにつながるかは調べません。調べると、データベースが止まったときに全部のサーバーが外されるためです。

## 動かす場所

アプリの5つのファイル（`index.html`、`server.html`、`state.js`、`access.js`、`client.js`）は、どこでも同じです。違うのは `run/` の入口と、`server.html` に書く保存先だけです。

| 場所 | 入口 | 保存先 | 台数 |
|---|---|---|---|
| Node.js、Bun、Deno | `start.mjs`（`RUNTIME=node`、`bun`、`deno`） | SQLite、ファイル、PostgreSQL | PostgreSQLなら何台でも |
| Cloudflare | `build-worker.mjs` で作るWorker | Durable ObjectのSQLite | 部屋ごとに1つ。Cloudflareが分ける |
| Google Cloud Run | `deploy/Dockerfile` と `deploy/cloudrun.yaml` | Cloud SQL for PostgreSQL | 何台でも |
| Amazon ECS Express Mode | `deploy/Dockerfile` と `deploy/aws.yaml` | RDS / Aurora PostgreSQL | 何台でも |
| Azure Container Apps | `deploy/Dockerfile` と `deploy/azure.bicep` | Azure Database for PostgreSQL | 何台でも |

どのクラウドにも、まだ実際には配置していません。Cloudflareは手元の `wrangler dev`、ほかは手元のコンテナとPostgreSQLで確かめました。

### 実行環境ごとの違い

| | Node.js | Deno | Bun |
|---|---|---|---|
| `data/` の外への書き込み | 止める | 止める | 止めない |
| 子プロセス | 止める | 止める | 止めない |
| ワーカー | 止める | 作れるが、同じ制限がかかる | 止めない |
| 文字列からのコード生成、組み込みの変更 | 止める | 止める | 止める |

Bunには権限の仕組みがありません。そのため `CAGE=outside` を付けないと起動しません。これは「外側のコンテナで制限している」という宣言です。`deploy/Dockerfile` のBun版は、これを付けています。

### 何台にもするとき

```html
<wcs-server-postgres url-env="DATABASE_URL" table="orders" columns="…" room-column="cart" data-wcs="rows: orders"></wcs-server-postgres>
<wcs-server-session url-env="DATABASE_URL" table="cart_session" days="30" data-wcs="value: cart"></wcs-server-session>
```

- 別のサーバーでの変更は、PostgreSQLの `NOTIFY` で届きます。同時に変えたときの行の順番は、データベースのものにそろえます。
- 保存先のないパスを共有していると、サーバーごとに値が違ってしまうので、起動しません。サーバーのディスクに保存するタグと `<wcs-server-schedule>` も同じです。定期実行は、クラウドのスケジューラーから `<wcs-server-webhook>` を呼びます。
- 1台だけで動かすなら、`<wcs-server-access instances="one">` と書くと、これらも使えます。
- クラウドのコンテナのディスクは、入れ替えのたびに消えます。Cloud Run、ECS、Container Appsの上では、ディスクに保存するタグがあると起動しません。消えないディスクを付けたときだけ、`DATA_STAYS=1` とします。
- `HOSTS=example.com,www.example.com` と書くと、ほかの名前で来た要求には421を返します。社内のネットワークに置くサーバーでは、必ず書いてください。書かないと、別の名前のサイトがこのサーバーを指すように見せかけて、中を読むことができます（DNSリバインディング）。
- 通知の接続は10秒ごと（`PG_BEAT`、ミリ秒）に確かめ、切れていたらつなぎ直して読み直します。
- 接続の数は、1台につき最大で `PG_CONNECTIONS` + 1 です。
- 止めるとき（SIGTERM）は、保存を待ってから接続を閉じます。画面は別のサーバーへ自動でつなぎ直します。
- 稼働の確認は `/wcs-health` です。これだけは、どの名前で来ても答えます。

### Cloudflare

```bash
node build-worker.mjs cart worker cart   # アプリ、出力先、Workerの名前
cd worker && npx wrangler dev            # 配置は npx wrangler deploy
```

- 起動時に分かる間違いは、最初の要求のときに分かり、全部が500になります。表の列の間違いは、部屋を開いたときに分かります。
- 部屋（シングルモードではブラウザ）ごとにDurable Objectが1つです。サインインの確認は、手前のWorkerがします。
- 誰も操作しなければ約10秒で休止します。画面の接続は残り、次の操作で戻ります。`unsaved` のパスがある部屋は、休むと値が消えるので、誰かがつないでいる間は休止しません。
- 休止していても、`<wcs-server-schedule>` と、期限の切れたセッションの片付けは、時刻が来れば動きます。
- `<wcs-server-sqlite>`、`<wcs-server-session>`、`<wcs-server-file>` は、`path` の書き方を変えずに、Durable Objectの中に保存します。
- `<wcs-server-uploads>` は、`bucket-env` にR2のバインディングの名前を書いて使います。1件の上限は12 MiBです。
- `<wcs-server-directory>` と `<wcs-server-postgres>` は使えません。`<wcs-server-schedule>` の `at` はUTCです。

### 送られたファイルをストレージに置く

```html
<wcs-server-uploads url-env="DATABASE_URL" bucket-env="FILES_BUCKET" url="/files" accept=".png,.pdf" data-wcs="files: files"></wcs-server-uploads>
```

一覧はデータベース、中身はストレージに保存します。画面、`access.js`、`state.js` は、ディスクに保存するときと同じです。`url-env` の代わりに `path` を書くと、一覧はSQLiteに入ります。

| 保存先 | `FILES_BUCKET` の値 | 認証 |
|---|---|---|
| Cloudflare R2 | （R2のバインディング。`wrangler.jsonc` に自動で入る） | 不要 |
| Amazon S3 | `s3://バケット/接頭辞?region=…` | ECSのタスクロール、または `AWS_ACCESS_KEY_ID` など |
| Google Cloud Storage | `gs://バケット/接頭辞` | Cloud Runのサービスアカウント |
| Azure Blob Storage | `https://アカウント.blob.core.windows.net/コンテナー` | マネージドID（`AZURE_CLIENT_ID` で選ぶ）、またはSAS付きのアドレス |

- S3と同じ形で話すもの（MinIOなど）は、`&endpoint=https://…` を付けて使えます。
- バケットは非公開のままにします。読み書きはすべてサーバーを通り、毎回、部屋に入れる人かを確かめます。
- 起動時に小さなオブジェクトを書いて、読んで、消します。できなければ起動しません（Cloudflareでは省きます）。
- 中身を置く前に、`<table>_content` という表に記録します。サーバーが途中で落ちても、どこにも属さない中身が分かり、後で消えます。一覧にある中身は、外部キーがあるので消せません。
- 一覧から消したファイルの中身は、約10分後に消えます（`UPLOADS_GRACE`、ミリ秒）。
- `max-files` と `max-total` は、何台で同時に受け取っても超えません。
- ストレージが混んでいるときは、2回までやり直します。それでもだめなら503を返し、一覧には載せません。

### 確かめ方

```bash
DATABASE_URL=… VERSITYGW=… FAKE_GCS=… AZURITE=… npm run test:uploads   # 3社の互換サーバーが必要
RUNTIME=deno npm test                               # どのアプリの確認も同じ
DATABASE_URL=postgres://… npm run test:postgres     # 3つの実行環境から、1つのデータベースへ
npm run test:cloudflare                             # wrangler が必要
```

`authenticate(req)` に渡るのは、どの場所でも標準の `Request` です。クッキーは `req.headers.get("cookie")` で読みます。

## 分かっている限界

- シングルモードで、クッキーのないブラウザが2つのタブを同時に開くと、先に開いた側が `sync.state` の `user-changed` で止まることがあります。読み直すと直ります。

- `<wcs-server-uploads>` は、送られたファイルのウイルス検査をしません。動画の途中からの再生（Range）と、途中からの再送もできません。

- 行ごとに見せる相手を変えることはできません。見せる範囲は部屋で分けます。
- `<wcs-server-webhook>` は部屋に分けたアプリでは使えません。
- 変更の回数、接続の数、表の行数に、全体の制限はありません。画面が一度に送れる変更は約1 MBまでで、超えると断り、`sync.error` に理由を出します。サーバーから画面へは64 MiBまで送れます。公開するときは、手前のロードバランサーなどで回数を制限してください。
- 何台ものサーバーで同時に行を足すと、一覧の上限を少し超えることがあります。
- 2つのデータベースにまたがる変更は、1つのトランザクションにはなりません。後のほうが断ったら、先のほうを保存前の値に書き戻します。
- 保存がいつまでも終わらないと、後の変更も待ち続けます。時間切れは部品の側で決めます。
- `$on` の中で例外が起きても、それまでに書いた分は保存されます。
- `$command` で動かした部品の仕事（通知など）は、その変更の保存が断られても取り消せません。
- `paths` で丸ごと共有した一覧は、全行をメモリーに置きます。大きな表には `windows` を使います。
- `contains` の検索と件数は、データベースが表を端から数えます。100万行では検索が約0.1秒、最初の件数が約13ミリ秒かかります。
- 変更の後に条件へ入ったり外れたりする行があると、違う条件ごとに1回ずつ問い合わせ直します。
- 並べ替えの位置を自分で決める（ドラッグで行を動かす）ことは、データベースに行ごとに保存する一覧ではできません。
- 行を足した返事が届く前に接続が切れ、つなぎ直すまでにほかの人がその行を消すと、送り直しでその行が戻ります。
- 同じ行の同じ列を外部のプログラムと同時に変えると、後の書き込みが残ります。別の行や列なら両方残ります。
- `<wcs-server-file>` は、確かめてから置き換えるまでの一瞬に外から書かれると、その内容を失います。ファイルに排他の仕組みがないためです。
- サーバーを何台にもできるのは、保存先がすべてPostgreSQLのときだけです。
- ストレージに置いたファイルも、読むときはサーバーを通ります。大きな動画などを、ストレージから直接配ることはできません。
