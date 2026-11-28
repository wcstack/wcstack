# counter-assist — data that streams in

みどり市 窓口支援コンソール: the internal tools of a city's 市民課 counters, in Japanese — an assistant whose answer
streams in token by token as Markdown, a CSV import of up to 500,000 rows read and validated in a worker, and a call
display with its control page, both following one server-sent event stream all day.

It is a **seam app** ([docs/seam-apps.md](../../docs/seam-apps.md), counter-assist): a first-time author wrote it on
4.32.0 from the public documents and the skill, about data that arrives over time — a flow that is stopped, started
again, replaced by a newer one, fails in the middle or outlives its page; what crosses into a worker and back; what
reaches the page as HTML. What the author found was decided in 4.33.0
([docs/v4-direction-2026-10.md](../../docs/v4-direction-2026-10.md) §5.29).

```bash
node examples/counter-assist/server.js                # http://localhost:3000/
WCS_LOCAL=1 node examples/counter-assist/server.js    # the repository's packages/*/dist instead of esm.run
```

No build step and nothing to install to run it: the pages load state, router, fetch, storage, worker, sse and signals
from the CDN, and marked and DOMPurify from jsDelivr, pinned. The server is Node only (`examples/shared/server.js` plus
this app's API); its data is in memory and the same on every start.

## The pages

| Page | URL | Written with |
|---|---|---|
| 問い合わせ — ask the assistant; the answer streams in as Markdown, with 停止, 再生成, 再試行, sources and a side panel of the articles used | `/` | `@wcstack/state` (`$stream`), router, storage, fetch |
| 取り込み — a CSV of the old 粗大ごみ受付 system (UTF-8 with or without a BOM, or Shift_JIS), read in a worker, validated, registered 1,000 rows at a time | `/import` | the same page and state, `<wcs-worker>` |
| 呼び出し表示 — the screen by the counters: the number each counter calls, who is waiting, the last five calls | `/display.html` | `@wcstack/signals` (`streamResource` over a `<wcs-sse>`) |
| 呼び出し操作 — the staff's control: 受付 hands out a number, each counter calls the next one, renames itself | `/control.html` | `@wcstack/state`, `<wcs-sse>`, `<wcs-fetch>` |

`npm run make-csv -- --rows 500000 --encoding sjis --errors 0.5 --seed 1` (in this directory) writes a file to import
into `data/`, which git ignores (`--bom`, `--broken-quote`, `--today YYYY-MM-DD` and `--out` too).

## Files

```
server.js               the API (the author's: answers, the import, the queue stream, test hooks), the pages and their CSP
server/answers.js       8 canned topics; two quote the question back, two carry raw HTML
server/data.js          24 地区, 149 品目 in 6 categories, 6 窓口
scripts/make-csv.js     the deterministic CSV generator (the Shift_JIS encoder in sjis-encode.js)
public/index.html       the console (router: / and /import)
public/js/console-state.js                   its state (<wcs-state src>)
public/js/answer/{source,fold,markdown}.js   the answer's stream source, fold, Markdown + sanitizer
public/js/import/{worker,csv,validate}.js    the import worker and what it uses
public/control.html + js/control-state.js    呼び出し操作 (state)
public/display.html + js/queue/display.js    呼び出し表示 (signals)
public/js/queue/fold.js                      the queue fold both queue pages share
tests/unit                                   the author's unit tests (Vitest)
```

## How an answer flows (and where it stops)

The author's account, brought up to 4.33.

1. **送信** (or Ctrl+Enter) calls `ask()`: a new turn row is appended to `turns`, `liveId` set, and
   `request = { id, question, history }` written — the last 10 *finished* turns' `{ q, a }` are the history.
2. `$stream.answer.args` reads `request`. While it is `null` — on load, after 停止 — there is no run: `source` is not
   called and `$streamStatus.answer` is `idle`. A new request object restarts the stream at the end of the batch: the
   running run (if any) is **aborted**, its later chunks, end and error are dropped by the runtime, and the value
   starts again from `initial`.
3. `source(req, signal)` (`public/js/answer/source.js`) — `fetch('/api/ask', { signal })` → `response.body` →
   `TextDecoderStream` → a line splitter → an event parser. It returns a `ReadableStream`, so on a restart or a
   disconnect the runtime **cancels the reader**, which cancels the chain down to the response body (and the signal
   aborts the fetch itself). The parser adds a `start` event, passes `token` / `source`, ends on `done`, and **errors
   the stream** on an `error` line, a line that is not JSON, the end without `done`, or 15 s without a line (a
   `setTimeout` reset on each line — `$stream` has no timeout of its own).
4. `fold` (`fold.js`, pure) keeps `md`, a token count, the sources, and splits the Markdown into **finished blocks**
   (cut at a blank line outside a code fence; each rendered once, its object kept) and the **tail** (the unfinished
   block, rendered again for each token). Work per token is proportional to the current block, not to the answer.
5. A `$watch` on `answer` writes each landing **by path** into the live row (`turns.N.tail`, `.tokens`, `.md`, `.ms`;
   `.blocks` / `.sources` only when they changed). The row keeps its DOM; a finished block is inserted once. (A first
   version built the rows in a getter and rebuilt the whole turn per token — `$stream`'s documents now say so, under
   "Drawing a Stream into a List's Rows".)
6. **完了**: on `done` the watch marks the row `done`; **エラー**: a `$watch` on a getter that reads
   `$streamError.answer` marks it `error` with the message (再試行 = 再生成 of the last question).
7. **停止** marks the row `stopped` and writes `request = null`: `args` returns `null`, the run is aborted, and the
   stream's value keeps what it folded. **A new question** stops the old one implicitly: the old row is marked
   `stopped`, the new request restarts the stream, and the runtime drops every late chunk of the old run; the watch
   also checks the row id.
8. **Leaving `/`** does not stop anything: the state is page-level (outside the router), so the answer keeps streaming
   into `turns` while `/import` is shown, and the route's nodes come back up to date. **A reload or closing the tab**
   aborts the fetch. The aborted body read fails *before* the page goes (all three browsers), so the turn is ended then
   — as 中断（ページを離れたため・N トークン）, thanks to a `beforeunload` flag — and saved with the text that had
   arrived; it comes back so after the reload. (Saving happens when a turn starts and ends, never per token.)

Citations: `[n]` becomes `<sup><a class="cite" href="#cite-<turn>-<n>">` (a marked inline extension, not in code); a
delegated click handler scrolls to the source item instead of letting the router take the `#hash`.

## What the sanitizer allows

Parser **marked 18.3.0** (GFM tables and fences, no DOM, one ESM file) and sanitizer **DOMPurify 3.5.0** (a DOM-based
allow-list), both loaded as pinned jsDelivr file URLs — no build; Vitest maps the same URLs to `node_modules`.

- Tags: `h1–h6 p br hr ul ol li strong em del s code pre blockquote table thead tbody tr th td a img sup span`.
- Attributes: `href src alt title class align start colspan rowspan` — no `style`, no `on*`, no `data-*`, no
  `srcset` / `action` / `formaction`.
- `class` only `cite` on a citation link and `language-*` on `<code>` (so content cannot borrow the page's classes).
- Links: absolute `http:` / `https:` only, given `target="_blank" rel="noopener noreferrer"`; anything else loses its
  `href` (the in-page citation link is the one exception, by pattern).
- Images: only from this server under `/img/`.
- Removed with everything in them: `script style iframe form input button textarea select svg math link meta base
  object embed`.

Defense in depth: the HTML is sanitized in the fold (the state never holds unsanitized HTML), **and** the same
sanitizer is installed as the Trusted Types policy wcstack uses for every `html:` binding
(`globalThis[Symbol.for("wcstack.trustedTypes.policy")]`, which state applies even in browsers without Trusted Types),
**and** the server sends a CSP on the pages: scripts only from this server, esm.run and jsDelivr, `style-src 'self'`,
`img-src 'self'`, `connect-src 'self'`, `frame-src 'none'`, `object-src 'none'`, `form-action 'none'`,
`require-trusted-types-for 'script'; trusted-types midori-answer wcstack dompurify`. Text the user typed (the question,
CSV fields) is only ever bound with `textContent`.

## What crosses into the worker and back

The worker is `<wcs-worker src="./js/import/worker.js">` (a module worker) at page level, wired with `command.post` /
`command.terminate` / `command.start` and `eventToken.message` → `$on.fromWorker`.

- **In**: `{ type: "parse", jobId, file, districts, items, settings }` — the `File` itself (structured clone hands the
  worker a reference, not the bytes), and plain copies of the masters and settings. `{ type: "settings", jobId,
  settings }`, `{ type: "register", jobId }`, `{ type: "register-stop" }`.
- **In the worker**: `file.stream()` → the encoding detected from the first chunk (UTF-8 BOM / valid UTF-8 / else
  Shift_JIS) → a streaming `TextDecoder` → the CSV parser → per row, the checks that do not depend on the settings;
  kept per row only compact typed arrays (bits, two dates, the 地区 / 分類 index) and the 受付番号. A fingerprint (FNV-1a
  over the bytes and the size) names the batches.
- **Out**: `progress` at most every 100 ms; `summary` = counts by 地区 and 分類, the first 200 errors, and **all**
  errors as a CSV `Blob` (the download link is an object URL); `register-progress`; `error`. **The rows never come to
  the page.**
- **A setting changes** → a `settings` message → the worker validates again from what it kept, without reading the
  file. While it reads, the new settings are used when reading ends.
- **登録** reads the file again in the worker and POSTs the valid rows in batches of 1,000 with the key
  `<fingerprint>:<year>:<policy>:<today>:<batchNo>`; a failed batch is retried 3 times with the same key; the server
  answers a known key with `replayed: true` — so 登録 again, a retry after an unknown outcome, and the same file after a
  reload never register a row twice.
- **中止 and a second file** terminate the worker and start a fresh one; every message carries `jobId`, and the page
  drops messages of another job.
- **Leaving `/import`** lets the import go on (the worker is outside the router); the nav shows the %; the result is
  there on return.

## What each page remembers

| Page | Remembers | Forgets |
|---|---|---|
| 問い合わせ | the conversation (the last 10 turns) in sessionStorage (`midori-console-conversation`), saved when a turn starts and ends | 新しい会話; a new tab; closing the tab |
| 取り込み | nothing across reloads (the server remembers the registered batches and 受付番号). While the page lives: the worker's compact per-row data of the last file, the summary, the settings | a new file, 中止, a reload |
| 呼び出し表示 / 操作 | nothing; everything comes from the stream's snapshot on each (re)connect | — |

## Checks

```bash
npx @wcstack/lint --strict --root=public public/index.html public/control.html public/display.html   # 0 errors, 0 warnings, 0 infos
npm install && npm test                                                                              # 92 unit tests
```

The unit tests are the author's: Markdown and the sanitizer (jsdom), the answer's fold and source (lines, errors,
silence on fake timers), CSV in both encodings, the validator, the worker under Node, the queue fold, and the console's
state mounted with `@wcstack/testing` (happy-dom).

The e2e spec is [`e2e/tests/counter-assist.spec.ts`](../../e2e/tests/counter-assist.spec.ts): the author's 24 browser
tests, started against this server with `WCS_LOCAL=1` on ports 9100 + 10 × the worker index — all in Chromium, nine in
Firefox (`@browsers`). The CSV files they import are made by `scripts/make-csv.js` at test time, into the system's
temporary directory.

## What changed on the way in

The app was written on 4.32.0. Landing it took out what 4.33.0 made unnecessary, and what the repository runs
differently:

- **A `$stream` with nothing to ask is not started, and 停止 stops it with the answer kept** (§5.29 3). On 4.32 `source`
  was called with `null` too: `openAnswerStream(null)` returned an empty `ReadableStream` (and the stream read `done`
  before anything was asked), and 停止 — `request = null` — restarted the stream with that empty stream, its reset to
  `initial` ignored by the watch. Now `args` returning `null` does both: the empty stream and the `null` branch in
  `source` are gone, and with them the author's unit test of it (93 → 92). `stop()` still writes `request = null`. The
  copy into `turns` stays: it is the conversation's rows, not a way to keep the answer (the stream's value is the live
  answer only, and every new question starts it again); its comments say so now.
- **送信 is not `disabled` in the markup.** The author disabled it until state bound, for the window in which a click
  submits the form natively; the forms add-on (4.27) holds a submit made before binding and makes it once bound, and
  keeps what was typed (the skill's "before state binds", §5.29 9).
- **The display keeps no copy of the counters' names.** The author kept the last list by hand because the documents
  did not say what `resource.value` holds while a restart loads; since 4.33 the signals README says it keeps the last
  value (also when the request fails).
- **The CDN lines are unpinned**, as every example's are: `https://esm.run/@wcstack/<pkg>/auto` on the pages,
  `https://esm.run/@wcstack/state/define` in the two states, and `@wcstack/signals` from its single `/dom` entry in
  the display — the author pinned jsDelivr's 4.32.0 files. marked and DOMPurify stay pinned. The URLs are in modules as
  well as on the pages (no import map: an inline one would need a hash in the CSP), so with `WCS_LOCAL=1` the server
  rewrites both the HTML and the JavaScript of `public/`.
- **The CSP allows `https://esm.run`** in `script-src` (it redirects to jsDelivr, which was allowed). Nothing else in it
  changed; with `WCS_LOCAL=1` every wcstack file comes from this server.
- **The server** is the author's `server/server.js` on `examples/shared/server.js`: the API, the answer stream, the
  queue stream and the test hooks as written. Its port is `PORT` or 3000 (the author's refused anything outside
  5840–5859), and it listens on every interface. The pages and the modules go through the app's handler (the CSP, the
  rewrite), the image with its type, the styles through the shared server.
- **The unit tests** map the new URLs to `node_modules` in `vitest.config.js`, and run on `@wcstack/*` 4.33 from npm.
- **The e2e suite** moved into one spec; what it changed is listed at its top: the server started per worker, the CSV
  files generated into a temporary directory (the author's `global-setup.js` wrote `test-data/`), the author's
  viewport and timeout passed with `test.use` / `test.describe.configure`, a `baseURL` given to the two
  `browser.newContext()` calls, and one more console line accepted: the repository's Playwright runs Chromium 149,
  which reports the hostile `style=` DOMPurify parses as a CSP refusal at DOMPurify's own line — as the author's WebKit
  did, and the author's Chromium 159 did not. The author's copy on 4.32.0 from jsDelivr prints the same 14 lines there.
- **Left out**: the author's check script (`wcs-schema check`, the lint, `wcs-tsc`, and a pin check that refuses
  esm.run) with its `tsconfig.json` — whose `paths` gave `defineState` its types from the pinned URL — and the two
  schemas it generated (the lint reads both states without them: no info under `--strict`); the life-event and mistake
  tooling and their results, the logs, the reference copy of the 4.32.0 documents and the skill, the generated CSV
  files, and the author's README, friction log and list of mistakes (their findings are in
  [docs/seam-apps.md](../../docs/seam-apps.md)).

## What stays the app's own

- **A reload mid-answer is told by a `beforeunload` flag.** The fetch a reload aborts fails as a network error before
  the page goes, and the turn would be saved as エラー; the flag makes it 中断（ページを離れたため）. Still needed on 4.33
  ([docs/upgrading-4x.md](../../docs/upgrading-4x.md), "Still needed on 4.33.0"; §5.29 10).
- **The conversation is stored from a key of its own** (`savedTurns`), written when a turn starts and ends:
  `<wcs-storage>` bound to `turns` is `wcs/input-nested-write` (the rows are written by path per token), and storing
  on every token is what the separate key avoids — the second remedy that rule's message names since 4.33.
- **Three walls around the answer's HTML**: DOMPurify in the fold, the same sanitizer as the Trusted Types policy of
  every `html:` binding, and the CSP.
- **`<main data-ready>`**, set in `$connectedCallback`: the tests (and a fast user) wait on it; nothing else says the
  bindings are in place.
- **The file input is `disabled` until the masters have loaded**: a file chosen before `onchange:` is bound is lost.
- **受付 is `disabled` in the markup until state binds.** It is a plain button outside a form, which the forms add-on
  does not cover: without the attribute a click before binding would look taken and do nothing.
- **The control page gives `<wcs-sse>` its `url` from the state.** The author marked it a workaround — with a literal
  `url` the snapshot arrived before the binding and was lost — and since 4.33 it is the documented form
  ([timing-and-firing-contract.md](../../docs/timing-and-firing-contract.md) §31); the literal form is
  `[wcs/event-before-binding]`, in the console and in the lint.
- **The answer's lines, events and silence are `TransformStream`s in the source**: `$stream` reads and folds a
  `ReadableStream`, and has no NDJSON parsing and no timeout.
- **The request and the worker's masters are copied** (`plain()`, a JSON round trip) before they leave the state. The
  4.33 documents say a state value can be posted to a worker as it is; the copies are kept.
- **The citation links' click handler**: under `<base href="/">` an in-page `#…` href is a navigation to `/#…`.
- **`server.deps.inline` in `vitest.config.js`**: `@wcstack/testing` imports a `src=` state with Node's own loader,
  past Vitest's aliases (documented in `@wcstack/testing` since 4.33).
- **The display's stream** is a `<wcs-sse>` mounted with `mountNode` and bridged into a `ReadableStream` for
  `streamResource` (it reconnects, and the server sends a snapshot on every connect; `Last-Event-ID` is not used).

Known limits, from the author: the streamed turn's text is saved only when the turn ends, and a reload ends it just
before the page goes — it rests on the browser running that last error handler; an error that is not one of the
answer's own is shown as 応答を受け取れませんでした（…）, so a cut connection and a bug look the same to the user; the
fold renders the unfinished block on every token, so one 30,000-character code block is rendered again per token;
`stale-after` is not used (the server's keep-alive is an SSE comment, which the element does not count as an event);
the server's limit of three answers at a time is per client address.
