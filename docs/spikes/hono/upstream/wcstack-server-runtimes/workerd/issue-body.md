## 概要

`@wcstack/server` の `renderToString()` を、Cloudflare Workers の実行環境 workerd（`wrangler dev`、wrangler 4.172.0、`compatibility_date` 2026-12-01 + `nodejs_compat`）で動かすと、次のようになります。

| | 4.34.0 | #851 のビルド |
|---|---|---|
| 1. どの描画も `new Window()` で投げる | **×** | **×** |
| 2. インラインの `<script type="module">` の state（1 を避けたとき） | **×** `Module not found: data:…` | **×** 同じ（base64 の data: URL） |
| 3. 描画中の相対 URL の `fetch("/…")`（1 を避けたとき） | **×** `TypeError: Invalid URL` | ○ |
| `<wcs-state src>` と `json` の state（1 を避けたとき） | ○ | ○ |

README は「Runs in Node.js」で、#851 で「in Bun and Deno as well」を足すところです。workerd に対応するか、対象外と書くかを決めるための記録です。

Hono の研究（`research/hono`）で、`examples/ssr-news` の Hono 版を workerd でも動かしていて見つけました。1 はバンドラーの alias で `vm` を差し替えて避け、本体の `e2e/tests/ssr-news.spec.ts`（13 件）が workerd でも通っています（Node・Bun・Deno と同じ）。2 は ssr-news の state がファイルなので当たりません。

## 1. happy-dom の `Window` が、コードを実行できる `node:vm` を要る

happy-dom 21.0.4 の `Window`（`BrowserWindow`）は、コンストラクターで `[PropertySymbol.setupVMContext]()` を呼びます。そこで `vm.createContext(this)` をしてから、`this.Array = globalThis.Array;` のような 55 行のスクリプト（`lib/window/VMGlobalPropertyScript.js`）を `Script.runInContext(this)` で実行し、組み込みの値を window に写します。

workerd の `node:vm` はスタブです（[cloudflare/workerd の src/node/vm.ts](https://github.com/cloudflare/workerd/blob/main/src/node/vm.ts)）。`createContext(obj)` は `obj` を文脈にせず、印を付けた別のオブジェクトを返します。`Script.runInContext(ctx)` は、`ctx` が文脈でなければ `ERR_INVALID_ARG_TYPE` を、文脈でも `ERR_METHOD_NOT_IMPLEMENTED` を投げます。そのため [render.ts L403](https://github.com/wcstack/wcstack/blob/2007f2034/packages/server/src/render.ts#L403) の `new Window()` が投げ、`renderToString()` はどのページでも reject します。

```
TypeError: The "contextifiedObject" argument must be an vm.Context. Received an instance of Window
    at validateContext (node:vm:93:15)
    at Script.runInContext (node:vm:76:9)
```

`@wcstack/server` は happy-dom の JavaScript の評価を有効にしないので（`enableJavaScriptEvaluation` は既定の false）、VM の文脈はこの写しのためだけに作られています。happy-dom 自身の `GlobalWindow` は、同じ値をクラスのフィールドで持ち、`setupVMContext` は何もしません。研究では、バンドラーの alias で `vm` を、この 55 行の写しを直接するだけのモジュールに向けて避けました（wrangler の設定に `"alias": { "vm": "./workerd-vm.js" }`。中身は下の再現に）。

直し方の候補:

- **A. `@wcstack/server` が `Window` を継承して `setupVMContext` を差し替える。** happy-dom は `PropertySymbol` を公開しているので、`class extends Window { [PropertySymbol.setupVMContext]() { … } }` と書けます。`node:vm` がコードを実行できないときだけ写しを直接すれば、Node での動きは変わりません。ただし protected の内部のメソッドと、写す名前の一覧（happy-dom の内部）に頼るので、happy-dom の版が上がると壊れ得ます。
- **B. happy-dom に、JavaScript の評価が無効なら VM の文脈を作らない（写しを直接する）よう提案する。** happy-dom に Cloudflare Workers や workerd の issue はまだありません。直るのは happy-dom の次の版からです。
- **C. 対応しない。** README に、workerd ではバンドラーで `vm` を差し替えれば動くこと、または Node 系だけが対象であることを書く。

## 2. インラインの state は、workerd では評価できない

`renderToString()` は描画の間、インラインの `<script type="module">` の state を `data:` URL で `import()` させます（4.34 は [render.ts L49–52](https://github.com/wcstack/wcstack/blob/2007f2034/packages/server/src/render.ts#L49-L52) で `URL.createObjectURL` を外し、state が [element.ts L33–35](https://github.com/wcstack/wcstack/blob/2007f2034/packages/state/src/element.ts#L33-L35) の percent-encoded の data: URL を作る。#851 では base64 の data: URL）。workerd は `data:` URL を `import()` しません（`Module not found: data:text/javascript;…`）。`eval` も `new Function` も `EvalError: Code generation from strings disallowed for this context` になり、`URL.createObjectURL` もありません。実行時に文字列からモジュールを作る道は無く、読めるのは Worker と一緒にアップロードしたモジュールだけです。

state が出すエラーは `Failed to evaluate the inline <script> of <wcs-state>: Module not found: data:…. If this page sets a Content-Security-Policy, see …/docs/csp.md` で、サーバーでは原因（実行環境が data: URL を読まない）を指しません（[diagnostics/messages.ts L79–84](https://github.com/wcstack/wcstack/blob/2007f2034/packages/state/src/diagnostics/messages.ts#L79-L84) の最後の分岐）。

直し方の候補:

- **A. README に、workerd ではインラインの state を使えないと書き、`<wcs-state src>` を案内する**（`src` は下のとおり動きます）。
- **B. 描画で分かるエラーにする。** `@wcstack/server` が、`data:` URL を読めない実行環境を見分けて（例えば `import("data:text/javascript,")` を一度試す）、インラインの state があるページで「この実行環境はインラインの state を評価できない。`src` を使う」と言う。サーバーの側だけで済み、state には触れません。

## 3. 描画中の相対 URL の `fetch` は、#851 で workerd でも解決される

#850 の 2 と同じです。4.34 の `renderToString()` は描画の間 `globalThis.URL` を差し替えるだけなので（[render.ts L61](https://github.com/wcstack/wcstack/blob/2007f2034/packages/server/src/render.ts#L61)）、workerd の `fetch("/api/…")` は `TypeError: Invalid URL: /api/where` で失敗しました（確かめたページでは state の `$connectedCallback` が投げ、`renderToString()` が reject）。#851 のビルドは `fetch` も包むので、workerd でも描画のオリジンで解決されます。

## workerd で動いたこと（1 を避けたうえで）

- **`<wcs-state src>` の state は、描画ごとに別のインスタンスになる。** workerd は、Worker と一緒にアップロードしたモジュールを `/bundle` に置きます。`resolveModule` がそのパス（例 `/bundle/state.js`）を返せば、`?wcs-render=<番号>` の付いた `file:` URL を、workerd は描画ごとに別のモジュールとして読みます（Node・Deno と同じ。Bun と違い、写しは要りません）。アップロードは wrangler の `find_additional_modules` と `rules` でします。
- **`json` の state、`<wcs-router>`、`<wcs-fetch>`、スナップショットとハイドレーション**（ssr-news の spec が通る範囲）。描画中の要求を `AsyncLocalStorage` で見分ける形も動きます（タイマーをまたいで値が残る）。
- happy-dom を含むバンドルは 3,194 KiB（gzip 568 KiB、`wrangler deploy --dry-run`）。確かめたのは手元の `wrangler dev` だけで、デプロイはしていません。本番の起動時間の上限（起動時に happy-dom を読み込む）に収まるかは確かめていません。

## 再現

npm の `@wcstack/server` 4.34.0（happy-dom 21.0.4）と wrangler 4.172.0、Windows 11。

<details>
<summary><code>worker.js</code>、<code>wrangler.jsonc</code>、<code>wrangler.alias.jsonc</code>、<code>workerd-vm.js</code></summary>

```js
// worker.js
// @wcstack/server 4.34.0 on workerd (Cloudflare Workers' runtime), under `wrangler dev`:
//   /         a json state             — every render throws in new Window(): happy-dom needs a node:vm that runs code
//   /inline   an inline module state   — with vm aliased (wrangler.alias.jsonc) the json state renders; this one still
//                                        fails: workerd has no import() of a data: URL
//
//   npx wrangler dev                              (wrangler.jsonc)
//   npx wrangler dev --config wrangler.alias.jsonc
import { renderToString } from "@wcstack/server";

const PAGES = {
  "/": `<wcs-state json='{"message":"rendered"}'></wcs-state><p data-wcs="textContent: message"></p>`,
  "/inline": `<wcs-state><script type="module">export default { message: "rendered" };</script></wcs-state><p data-wcs="textContent: message"></p>`,
};

export default {
  async fetch(request) {
    const page = PAGES[new URL(request.url).pathname];
    if (!page) return new Response("not found", { status: 404 });
    try {
      const html = await renderToString(page, { url: request.url });
      return new Response(html.match(/<p[^>]*>[^<]*<\/p>/)?.[0] ?? html);
    } catch (e) {
      return new Response(`render failed: ${e?.name}: ${e?.message}\n`, { status: 500 });
    }
  },
};
```

```jsonc
// wrangler.jsonc
{
  "name": "wcstack-server-workerd-repro",
  "main": "worker.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"]
}
```

```jsonc
// wrangler.jsonc with happy-dom's `vm` swapped for workerd-vm.js
{
  "name": "wcstack-server-workerd-repro",
  "main": "worker.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "alias": { "vm": "./workerd-vm.js" }
}
```

```js
// workerd-vm.js
// A node:vm for happy-dom on workerd (Cloudflare Workers), whose node:vm is a stub: Script.runInContext always
// throws (workerd's src/node/vm.ts), and happy-dom's Window calls it every time one is made. Point the bundler's
// alias at this file — wrangler's config: "alias": { "vm": "./workerd-vm.js" }.
//
// happy-dom runs one script in its VM context: 55 lines of `this.X = globalThis.X;` that put the realm's
// intrinsics on the window (lib/window/VMGlobalPropertyScript.js). This copies them directly — what happy-dom's
// own GlobalWindow does. Any other script would mean JavaScript evaluation, which @wcstack/server leaves off
// (happy-dom's default), and is refused.
const COPY = /^this\.(\w+) = globalThis\.(\w+);$/;

export class Script {
  constructor(code) {
    this.code = String(code);
  }
  runInContext(context) {
    const copies = this.code.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => COPY.exec(line));
    if (copies.some((m) => m === null)) {
      throw new Error("cannot evaluate a script on workerd (happy-dom's JavaScript evaluation must stay off)");
    }
    for (const [, to, from] of copies) context[to] = globalThis[from];
  }
}
/** The window stays the object it is: there is no other context to make. */
export function createContext(object = {}) {
  return object;
}
/** Never: happy-dom then copies the intrinsics onto each new window (createContext + runInContext). */
export function isContext() {
  return false;
}
export default { Script, createContext, isContext };
```

</details>

`wrangler dev` を設定ごとに起動して、`/` と `/inline` を取った結果:

```
--- wrangler.jsonc
/        500 render failed: TypeError: The "contextifiedObject" argument must be an vm.Context. Received an instance of Window
/inline  500 render failed: TypeError: The "contextifiedObject" argument must be an vm.Context. Received an instance of Window
--- wrangler.alias.jsonc
/        200 <p data-wcs="textContent: message">rendered</p>
/inline  500 render failed: Error: [@wcstack/state] Failed to evaluate the inline <script> of <wcs-state>: Module not found: data:text/javascript;charset=utf-8,export%20default%20%7B%20message%3A%20%22rendered%22%20%7D%3B%0A%2F%2F1. If this page sets a Content-Security-Policy, see https://github.com/wcstack/wcstack/blob/main/docs/csp.md
```

3 と「workerd で動いたこと」は、別のプローブで 4.34.0 と #851 のビルドを比べました（`src`・`json`・インラインの state、描画中の `fetch`、`AsyncLocalStorage`）。
