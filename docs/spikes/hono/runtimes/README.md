# runtimes

移植（[ssr-news](../ssr-news/)、[shift-desk](../shift-desk/)、[family-ledger](../family-ledger/)）と [upstream/node-server-drain](../upstream/node-server-drain/) を、Bun と Deno の上で動かすための置き場所。ssr-news は workerd（Cloudflare Workers の実行環境、wrangler の `wrangler dev`）でも動かす。

- [package.json](package.json) — `npm install` で、Bun（`bun`、2026-12-08 時点で 1.4.5）と Deno（`deno` 2.9.6）をこのフォルダの `node_modules` にだけ入れる。システムには入れない。実体は `node_modules/bun/bin/bun.exe` と `node_modules/deno/deno.exe`（Windows）。
- [package.json](package.json) の `wrangler`（4.172.0、2026-12-09 にユーザーが入れた）— workerd を手元で動かす。デプロイには使っていない。
- [command.mjs](command.mjs) — 各アプリの e2e（`e2e/run.mjs` と独自の spec）が、`RUNTIME=node|bun|deno|workers` に応じてサーバーを起動するコマンドを組み立てる。実行ファイルは、環境変数 `BUN` / `DENO` → このフォルダに入れたもの → PATH の順に探す。`workers` はアプリの `server.workers.ts`（Node で走る起動役）で、wrangler は `WRANGLER` → このフォルダのもの（`wranglerCli()`。内側の `wrangler-dist/cli.js` を IPC 付きで起動すると、起動役が止められたときに wrangler と workerd も終わる）。型は [command.d.mts](command.d.mts)。
- [matrix.mjs](matrix.mjs) — 3 つのアプリの e2e を、ランタイムと設定の全部の組み合わせ（18 通り、5 分ほど）で順に走らせ、組み合わせごとに 1 行で結果を出す: `node matrix.mjs`。絞るのは `--only=ssr-news --runtimes=bun,deno --modes=default`、`--` の後ろは `playwright test` に渡る。ログは `.matrix/<ラベル>/`。順に走らせるのは、同じアプリの e2e を同時に 2 つ走らせるとポートと `e2e/.generated` がぶつかるから（サーバーが起動できずに全部落ちる。別のアプリ同士なら並べられる）。依存の版を上げたとき（Hono、`@hono/node-server`、wcstack）に、上げる前と後で走らせて比べる。family-ledger の Bun には落ちる 1 件があるので、全部を走らせた終了コードは 1 になる。
- [workers-probe/](workers-probe/README.md) — `@wcstack/server` が workerd に求めるものを 1 つずつ確かめた Worker。

結果は各アプリの README の「Bun と Deno」と、ssr-news の「Cloudflare Workers（workerd）」にある。
