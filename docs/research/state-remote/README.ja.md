# 状態をサーバーと同期し、サーバーもHTMLで組み立てる（試作）

研究用の試作です。公開APIではなく、どのビルドにも入っていません。

- `todo/index.html` は画面、`todo/server.html` はサーバー、`todo/state.js` は両方が読む状態です。アプリはこの3ファイルだけです。
- `serve.mjs` は `server.html` を読み、タグごとに `components.mjs` の部品を作って、`data-wcs` のとおりにサーバーの状態へつなぎます。
- 同期の本体は `packages/state/src/remote/` と `packages/state/src/features/remote.ts` です。

```bash
(cd ../../../packages/state && npm ci)
npm install && npm run build
TODO_HOOK_TOKEN=secret npm start   # http://localhost:3000
npm test                           # playwright が必要
```

## サーバーの部品

| タグ | 出力 | 入力 | 属性 |
|---|---|---|---|
| `<wcs-sqlite>` | `rows`, `error` | `rows` | `file`, `table`, `key`, `columns`, `poll` |
| `<wcs-schedule>` | `fired` | なし | `every`（ミリ秒）か `at`（`HH:MM`） |
| `<wcs-webhook>` | `received` | なし | `path`, `token-env` |

`data-wcs` で使えるのは、プロパティ、`command.<名前>:`、`eventToken.<名前>:` です。フィルターと修飾子は使えず、起動時にエラーになります。

## 分かっている限界

- 画面の利用者を確かめていません。接続した人は全員、共有した値を読み書きでき、`commands` を呼べます。
- 保存に失敗した変更は、いったん全員の画面に出てから戻ります。`saveError` も全員に出ます。
- Webhookは保存の結果を待たずに202を返します。
- 表の全行をメモリーに置きます。大きな表には向きません。
- 同じ行を外部のプログラムと同時に変えると、後の書き込みが残ります。
- サーバーは1台だけを想定しています。
