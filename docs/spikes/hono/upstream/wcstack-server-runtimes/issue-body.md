## 概要

`@wcstack/server` 4.34.0 の `renderToString()` を Bun 1.4.5 と Deno 2.9.6 で動かすと、Node 22 と違う結果になるところが 3 つあります。

| | Node 22.19 | Bun 1.4.5 | Deno 2.9.6 |
|---|---|---|---|
| 1. `<wcs-state src>` のモジュールが描画ごとに別になる | ○ | **× すべての描画で 1 つを共有** | ○ |
| 2. 描画中の相対 URL の `fetch("/…")` | ○ | × `fetch() URL is invalid` | × `Invalid URL` |
| 3. `.` を含むインラインの `<script type="module">` の state | ○ | × 初期化に失敗 | ○ |

README は「Runs in Node.js」としているので、Node 以外は対象外なのかもしれません。ただ、1 は Bun で状態がリクエストの間で共有されるもので、利用者ごとのデータを描くページでは、ほかの利用者のデータが混ざり得ます。Bun と Deno に対応するか、Node 専用と明記するかを決めるための記録です。

Hono の研究（`research/hono`）で、`examples/ssr-news` を Hono に移し、Bun と Deno でも動かしていて見つけました。そこでは 1 と 2 を移植の側で回避して、ssr-news の spec が 3 つのランタイムで通っています。

## 1. Bun では `<wcs-state src>` の状態がリクエストの間で共有される

`renderToString()` は、`resolveModule` が返したファイルの URL に `?wcs-render=<描画の番号>` を付けて、描画ごとに別のモジュールにしています（[render.ts L583](https://github.com/wcstack/wcstack/blob/2007f2034/packages/server/src/render.ts#L583)）。コメントにあるとおり、状態のオブジェクトをリクエストの間で共有しないためです。

Bun 1.4.5 は、問い合わせ文字列だけが違う `file:` URL を同じモジュールとして扱います。Node と Deno は別のモジュールにします。

```
import("file:///…/mod.mjs?wcs-render=1") と "?wcs-render=2"
  Node 22.19.0  別のモジュール
  Bun 1.4.5     同じモジュール
  Deno 2.9.6    別のモジュール
```

そのため Bun では、すべての描画が 1 つの state を使い、前の描画が書いた値が次の描画に残ります。下の再現の 1 では、`$connectedCallback` で数える `visits` が、Node と Deno では毎回 1、Bun では 1, 2, 3 と増えます。ssr-news の移植では、2 回目からは記事もコメントも取りに行かず、前の描画のデータで描きました（投稿したコメントが出ない）。

## 2. 描画中の相対 URL の `fetch` が、Node でしか解決されない

`renderToString()` は、描画の間 `globalThis.URL` を差し替えて、`"/…"` で始まる文字列を描画のオリジンで解決させています（[render.ts L61](https://github.com/wcstack/wcstack/blob/2007f2034/packages/server/src/render.ts#L61)）。この差し替えを使うのは、内部で `new URL()` を呼ぶ Node の `fetch`（undici）だけです。

Bun と Deno の `fetch` はこの差し替えを使わないので、相対 URL で失敗します（Bun: `fetch() URL is invalid`、Deno: `Invalid URL: '/data.json'`）。`$connectedCallback` の `fetch('/api/…')` も `<wcs-fetch url="/api/…">` も、ページはデータ無しで描かれます。

## 3. Bun では `.` を含むインラインの state が初期化に失敗する

`renderToString()` は描画の間 `URL.createObjectURL` を外し、インラインの state を data: URL で読ませています（[render.ts L49–52](https://github.com/wcstack/wcstack/blob/2007f2034/packages/server/src/render.ts#L49-L52)）。そこのコメントには「base64 data: URL フォールバック」とありますが、`@wcstack/state` の data: URL は `encodeURIComponent` です（[element.ts L33](https://github.com/wcstack/wcstack/blob/2007f2034/packages/state/src/element.ts#L33)）。

Bun 1.4.5 は、`encodeURIComponent` で書いた `data:text/javascript,…` の本文に `.` があると、JavaScript として読みません。`default` が URL の文字列そのものになったモジュールを返します（`.` から後ろを拡張子として読んでいるように見えます）。state はその文字列を受け取り、`TypeError: WeakMap keys must be objects or non-registered symbols` で初期化に失敗し、描画も同じエラーで reject します。インラインの state にはたいてい `.` がある（`this.x`）ので、ほとんどのインラインの state が Bun では描けません。

base64 の data: URL なら、3 つのランタイムとも正しく読みます。

```
import() of a data: URL whose source is `export default { made: Math.random() > -1, label: this?.x ?? 'ok' };`
                   percent-encoded (what @wcstack/state does)    base64
  Node 22.19.0     {"made":true,"label":"ok"}                     {"made":true,"label":"ok"}
  Bun 1.4.5        default is the URL string                      {"made":true,"label":"ok"}
  Deno 2.9.6       {"made":true,"label":"ok"}                     {"made":true,"label":"ok"}
```

Bun のこの挙動は、Bun の不具合かもしれません。

## 再現

npm の `@wcstack/server` と `@wcstack/state` の 4.34.0 で、同じスクリプトを 3 つのランタイムで実行しました（Windows 11）。

<details>
<summary><code>repro.mjs</code></summary>

```js
// @wcstack/server 4.34.0 on Node, Bun and Deno:
//   1. <wcs-state src>: is each render's state module its own? (renderToString adds ?wcs-render=<n> to the file URL)
//   2. a relative fetch() during a render ("/data.json"): is it resolved against the render's URL?
//   3. an inline <script type="module"> state whose source has a "." in it (a data: URL during a render)
//
//   npm install && node repro.mjs   |   bun run repro.mjs   |   deno run -A repro.mjs
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToString } from "@wcstack/server";

const runtime = globalThis.Bun ? `Bun ${globalThis.Bun.version}` : globalThis.Deno ? `Deno ${globalThis.Deno.version.deno}` : `Node ${process.version}`;
const text = (html, id) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1] ?? "(not rendered)";
const errors = [];
console.error = (...args) => errors.push(String(args[0]).split("\n")[0]);
// On Bun the failure of check 3 also escapes the render as an uncaught error, which would end the process.
const escaped = (error) => errors.push(`escaped: ${String(error?.message ?? error).split("\n")[0]}`);
process.on("uncaughtException", escaped);
process.on("unhandledRejection", escaped);
const dir = await mkdtemp(join(tmpdir(), "wcs-ssr-"));

// ---- 1. the state module of <wcs-state src>, rendered three times: the module counts its own evaluations,
// the state its connections
const counter = join(dir, "counter.js");
await writeFile(counter, [
  "globalThis.evaluations = (globalThis.evaluations ?? 0) + 1;",
  "export default {",
  "  evaluation: globalThis.evaluations,",
  "  visits: 0,",
  "  $connectedCallback() { this.visits = this.visits + 1; },",
  "};",
  "",
].join("\n"));
const seen = [];
for (let i = 0; i < 3; i++) {
  const html = await renderToString(
    `<wcs-state src="./counter.js"></wcs-state><p id="evaluation" data-wcs="textContent: evaluation"></p><p id="visits" data-wcs="textContent: visits"></p>`,
    { url: "http://localhost/", resolveModule: (u) => (u.pathname === "/counter.js" ? counter : null) },
  );
  seen.push(`evaluation ${text(html, "evaluation")}, visits ${text(html, "visits")}`);
}
console.log(`${runtime.padEnd(14)} 1. three renders of <wcs-state src>: ${seen.join(" | ")}`);

// ---- 2. a relative fetch() in $connectedCallback (the state in a file, so that 3 does not get in the way)
const server = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message: `hello from ${req.url}` }));
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const { port } = server.address();
const fetching = join(dir, "fetching.js");
await writeFile(fetching, [
  "export default {",
  "  message: '',",
  "  async $connectedCallback() {",
  "    try { this.message = (await (await fetch('/data.json')).json()).message; }",
  "    catch (e) { this.message = 'fetch failed: ' + e.message; }",
  "  },",
  "};",
  "",
].join("\n"));
const html2 = await renderToString(`<wcs-state src="./fetching.js"></wcs-state><p id="message" data-wcs="textContent: message"></p>`, {
  url: `http://127.0.0.1:${port}/page`,
  resolveModule: (u) => (u.pathname === "/fetching.js" ? fetching : null),
});
console.log(`${runtime.padEnd(14)} 2. fetch("/data.json") in a render of http://127.0.0.1:${port}/page: ${text(html2, "message")}`);
server.close();

// ---- 3. inline states: without and with a "." in the source
for (const [label, source] of [
  ['{ message: "no dot" }', 'export default { message: "no dot" };'],
  ['{ message: "a dot." }', 'export default { message: "a dot." };'],
]) {
  errors.length = 0;
  const keepAlive = setInterval(() => {}, 1000);   // as a server's process would be
  let outcome;
  try {
    const html = await renderToString(`<wcs-state><script type="module">${source}</script></wcs-state><p id="m" data-wcs="textContent: message"></p>`, { url: "http://localhost/" });
    outcome = text(html, "m") || "(empty)";
  } catch (error) {
    outcome = `the render rejected: ${String(error?.message ?? error).split("\n")[0]}`;
  }
  clearInterval(keepAlive);
  console.log(`${runtime.padEnd(14)} 3. inline ${label}: ${outcome}${errors.length ? ` — and: ${errors[0]}` : ""}`);
}

await rm(dir, { recursive: true, force: true });
process.exit(0);
```

</details>

```
Node v22.19.0  1. three renders of <wcs-state src>: evaluation 1, visits 1 | evaluation 2, visits 1 | evaluation 3, visits 1
Node v22.19.0  2. fetch("/data.json") in a render of http://127.0.0.1:<port>/page: hello from /data.json
Node v22.19.0  3. inline { message: "no dot" }: no dot
Node v22.19.0  3. inline { message: "a dot." }: a dot.
Bun 1.4.5      1. three renders of <wcs-state src>: evaluation 1, visits 1 | evaluation 1, visits 2 | evaluation 1, visits 3
Bun 1.4.5      2. fetch("/data.json") in a render of http://127.0.0.1:<port>/page: fetch failed: fetch() URL is invalid
Bun 1.4.5      3. inline { message: "no dot" }: no dot
Bun 1.4.5      3. inline { message: "a dot." }: the render rejected: WeakMap keys must be objects or non-registered symbols — and: escaped: [@wcstack/state] <wcs-state> failed to initialize. TypeError: WeakMap keys must be objects or non-registered symbols
Deno 2.9.6     1. three renders of <wcs-state src>: evaluation 1, visits 1 | evaluation 2, visits 1 | evaluation 3, visits 1
Deno 2.9.6     2. fetch("/data.json") in a render of http://127.0.0.1:<port>/page: fetch failed: Invalid URL: '/data.json'
Deno 2.9.6     3. inline { message: "no dot" }: no dot
Deno 2.9.6     3. inline { message: "a dot." }: a dot.
```

## 選べること

- **Node 専用と明記する。** README（両言語）に、Bun と Deno では上の 3 つが起きることを書く。1 は利用者のデータが混ざり得るので、黙って動くより、使えないと分かるほうがよいと思います。
- **Bun と Deno に対応する。** 試した範囲では、次で足ります。
  1. 描画ごとのモジュールを、問い合わせ文字列に頼らずに作る。Bun はパスごとにモジュールを 1 つ持つので、描画ごとに別のパスが要ります。ssr-news の移植では、描画ごとに state のファイルを一時フォルダへ写して `resolveModule` に渡し、描画の後に消しています（state が相対の import をしないとき）。
  2. 描画中の `fetch` を `renderToString()` が包んで、相対 URL を描画の URL で解決してから呼ぶ（`globalThis.URL` の差し替えに頼らない）。あるいは `renderToString({ fetch })` を受け取れるようにする。移植は、描画中の要求を `AsyncLocalStorage` で見分けて `app.fetch()` に回しているので、この問題に当たりません。
  3. インラインの state の data: URL を base64 にする（render.ts のコメントのとおり）。

## 環境

`@wcstack/server` 4.34.0、`@wcstack/state` 4.34.0（npm）、happy-dom 21.0.4（`@wcstack/server` の依存）、Node 22.19.0、Bun 1.4.5、Deno 2.9.6、Windows 11。main（2007f2034）の該当箇所は 4.34.0 と同じです。
