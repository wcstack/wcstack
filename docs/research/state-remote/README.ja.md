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

## 利用者の確認と権限（`board/`）

`board/` は、サインインが必要で、部屋ごとに分かれた掲示板です。`server.html` の `<wcs-access src="./access.js">` が規則を読みます。`access.js` はサーバーだけで動き、ブラウザーへは送りません。`<wcs-access>` がない `server.html` は起動しません。

| `access.js` の項目 | 決めること |
|---|---|
| `authenticate(req)` | 誰か。`{ user, expires }` か `null`。ページの要求とWebSocketの両方に使う |
| `connect(user, params)` | どの部屋か。部屋の名前か `false`。部屋の中の値は全員が読める |
| `shape` | 共有するパスが持てる値の形。必須。ここにない名前と値は、入ることも出ることもない |
| `write` | パスごとの書く権限。規則のないパスは読み取り専用 |
| `commands` | 呼んでよいメソッド。引数の形は `args`、返す値の形は `returns`。`returns` がなければ何も返さない |
| `receive` | `<wcs-webhook shape>` が受け取る本文の形 |
| `rooms: false` | 部屋に分けない。`connect` は要らない |

規則は `packages/state/src/remote/access.ts` が、変更の前と後の値を比べて当てはめます。

```bash
npm run test:board   # 実ブラウザ。playwright が必要
npm run test:rules   # 乱数で作った不正な変更
npm run test:boundary  # 生の通信のあらゆる場所を、危険な値に置き換える
npm run test:cage    # サーバーのプロセスの中から何ができるか
```

`session-cookie.mjs` は試作用のサインインです。鍵は環境変数 `SESSION_KEY` で渡します。サインインの画面はありません。

## サーバーとの境界

- 受け取ったものは、`packages/state/src/remote/boundary.ts` が `shape` から組み立て直します。受け取ったオブジェクトを、そのまま使うことはありません。
- `hub` は、`boundary.ts` が作ったもの以外を受け付けません。
- `start.mjs` は、文字列からのコード生成、`__proto__`、組み込みの変更、子プロセス、ワーカー、`data/` の外への書き込みを止めてサーバーを起動します。`serve.mjs` だけでは起動しません。
- 止めていないものは、外への通信、環境変数を読むこと、`vm` です。

## サーバーの部品

| タグ | 出力 | 入力 | 属性 |
|---|---|---|---|
| `<wcs-sqlite>` | `rows`, `error` | `rows` | `file`, `table`, `key`, `columns`, `poll` |
| `<wcs-schedule>` | `fired` | なし | `every`（ミリ秒）か `at`（`HH:MM`） |
| `<wcs-webhook>` | `received` | なし | `path`, `token-env`, `shape` |

`data-wcs` で使えるのは、プロパティ、`command.<名前>:`、`eventToken.<名前>:` です。フィルターと修飾子は使えず、起動時にエラーになります。

## 分かっている限界

- 行ごとに見せる相手を変えることはできません。見せる範囲は部屋で分けます。
- `<wcs-webhook>` は部屋に分けたアプリでは使えません。
- 回数と全体の大きさの制限はありません（1通の上限の1 MiBだけです）。
- 保存に失敗した変更は、いったん全員の画面に出てから戻ります。`saveError` も全員に出ます。
- Webhookは保存の結果を待たずに202を返します。
- 表の全行をメモリーに置きます。大きな表には向きません。
- 同じ行を外部のプログラムと同時に変えると、後の書き込みが残ります。
- サーバーは1台だけを想定しています。
