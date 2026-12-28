// @ts-nocheck — the bodies are the author's JavaScript tests, kept as written
import { test as base, expect } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { attachFailedRequests } from "./helpers";
import { fileURLToPath } from "node:url";

// examples/counter-assist — みどり市 窓口支援コンソール（継ぎ目アプリ、docs/seam-apps.md の counter-assist）。
// 市民課の窓口の職員向けの道具: 問い合わせ（アシスタントの回答がトークンごとに Markdown で流れてくる。停止・再生成・
// 新しい質問で古い回答を止める・15 秒の沈黙はエラー・出典・回答の中の生の HTML はサニタイザーを通す）、取り込み（CSV を
// ワーカーで読んで検証し、1,000 行ずつ登録する）、呼び出し表示（@wcstack/signals）と呼び出し操作（state）が一本の
// SSE を見る。初めての作者が 4.32.0 で書いたもの。
//
// この spec は、作者のブラウザのテスト（tests/e2e/ の console / import / queue、24 件）を意図として固定する。本文は作者が
// 書いたまま（ファイルごとに test.describe で囲んだだけ。字下げは変えていない）。作者の走らせ方と違うところ:
// - サーバーは例の server.js（作者の server/server.js の API・ストリーム・テスト用のフック /api/_test/reset・log・open・
//   stream・fail・drop をそのまま examples/shared/server.js の上に移したもの）。CDN を使わない: WCS_LOCAL=1 でページと
//   モジュールの esm.run の URL が /packages/<pkg>/dist/… になる（marked と DOMPurify は作者が固定した jsDelivr のまま）。
// - 取り込みの CSV は、作者の global-setup.js と同じ引数で作者の scripts/make-csv.js が作る。置き場所は test-data/ では
//   なく OS の一時ディレクトリ（生成器と地区・品目のマスタの内容のハッシュで名前を分ける）で、無いときだけテストの中で
//   作る（30 万行の Shift_JIS で約 3 秒）。並列のワーカーが同じファイルを作っても、できあがったものだけが置かれる
//   （一時ファイル → hard link）。choose() の中でファイル名をその場所に読み替える。
// - 作者の watchConsole が許すコンソールの行に 1 つ足した: このリポジトリの Playwright（1.61）の Chromium 149 は、
//   DOMPurify が解析する悪意のある style= を、DOMPurify の行で CSP の拒否として報告する（作者の Chromium 159 は出さな
//   かった。作者の元のアプリ — jsDelivr の 4.32.0 — も Chromium 149 で同じ 14 行を出す）。作者が WebKit の同じ種類の
//   行を許していたのと同じ形。
// - 作者の config の use と timeout（viewport 1400×900、1 件 60 秒）は test.use と test.describe.configure で渡す。
//   queue の 2 件の browser.newContext() には baseURL を渡す（作者の config では use.baseURL が効いていた）。
// - 作者は Chromium・Firefox・WebKit で全部を走らせた（72/72）。ここでは Chromium で全部を走らせ、二つ目のエンジンで
//   見る値打ちのあるもの — 流れてくる回答の描画・停止・新しい質問による中断、危険な形の回答（サニタイザーと CSP と
//   Trusted Types）、再読み込みをまたぐ会話、Shift_JIS の取り込み、ワーカーの進捗と中止、表示と操作の追従、切れた
//   ストリームからの再接続 — に @browsers を付けた（e2e/playwright.config.ts の firefox プロジェクトがこのファイルを
//   選ぶ）。WebKit はこのリポジトリの e2e では走らせない。
// どのテストも POST /api/_test/reset から始まる（作者の beforeEach）。
//
// デモのサーバーを WCS_LOCAL=1（esm.run → packages/*/dist）でワーカーごとに 9100 + 10 × index のポートで立てる
// （4199–4900 / 5000–5540 / 5700– / 6100– / 7100– / 7300– / 7500– / 7700– / 7900– / 8100– / 8300– / 8500– / 8700– /
// 8900– は他の spec）。
const PORT = 9100 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const EXAMPLE = join(REPO_ROOT, "examples", "counter-assist");

// (the author's playwright.config.js started server/server.js; the example's server is examples/counter-assist/server.js)
function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["examples/counter-assist/server.js"], {
      cwd: REPO_ROOT,
      env: { ...process.env, WCS_HOST: "127.0.0.1", WCS_LOCAL: "1", PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => reject(new Error(`server on ${port} did not start:\n${output}`)), 15_000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes("Demo server running")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server on ${port} exited with ${code}:\n${output}`));
    });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", () => resolve());
    process.kill(child.pid); // by PID, never by process name
  });
}

// ---------------------------------------------------------------- the CSV files (the author's global-setup.js)
// The same arguments; `--out` names a file in CSV_DIR instead of test-data/.
const CSV_ARGS = {
  "small-utf8.csv": ["--rows", "3000", "--encoding", "utf8", "--errors", "2", "--seed", "11"],
  "small-utf8-bom.csv": ["--rows", "3000", "--encoding", "utf8", "--bom", "--errors", "2", "--seed", "11"],
  "small-sjis.csv": ["--rows", "3000", "--encoding", "sjis", "--errors", "2", "--seed", "11"],
  "medium-sjis.csv": ["--rows", "2500", "--encoding", "sjis", "--errors", "1", "--seed", "12"],
  "large-sjis.csv": ["--rows", "300000", "--encoding", "sjis", "--errors", "0.5", "--seed", "13"],
  "broken-quote.csv": ["--rows", "200", "--encoding", "utf8", "--errors", "0", "--seed", "14", "--broken-quote"],
};
const CSV_DIR = join(
  tmpdir(),
  "wcstack-e2e-counter-assist-" +
    createHash("sha256")
      .update(["scripts/make-csv.js", "scripts/sjis-encode.js", "server/data.js"].map((f) => readFileSync(join(EXAMPLE, f), "utf8")).join("\0"))
      .digest("hex")
      .slice(0, 12),
);

/** "test-data/<name>.csv" (the author's path) → the generated file, made now if it is not there yet */
function csvFile(authorPath) {
  const name = basename(authorPath);
  const out = join(CSV_DIR, name);
  if (existsSync(out)) return out;
  mkdirSync(CSV_DIR, { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  execFileSync(process.execPath, [join(EXAMPLE, "scripts", "make-csv.js"), ...CSV_ARGS[name], "--out", tmp], { stdio: "ignore" });
  try {
    linkSync(tmp, out); // only a finished file appears under its name; another worker's copy wins if it came first
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  unlinkSync(tmp);
  return out;
}

const test = base.extend({
  // One server per worker, on 9100 + 10 × the worker's parallel index (the author ran one server and one worker).
  server: [
    async ({}, use) => {
      const child = await startServer(PORT);
      await use({ url: `http://127.0.0.1:${PORT}`, pid: child.pid });
      await stopServer(child);
    },
    { scope: "worker", timeout: 30_000 },
  ],

  baseURL: async ({ server }, use) => {
    await use(server.url);
  },

  page: async ({ page }, use) => {
    attachFailedRequests(page);
    await use(page);
  },
});

// The author's playwright.config.js: a viewport of 1400 × 900 in every browser, 60 s a test.
test.use({ viewport: { width: 1400, height: 900 } });
test.describe.configure({ timeout: 60_000 });

// ---------------------------------------------------------------- 作者の helpers.js
async function api(request, method, path, body) {
  const res = await request.fetch(path, { method, data: body ? JSON.stringify(body) : undefined, headers: { "Content-Type": "application/json" } });
  return res.json();
}
const reset = (request) => api(request, "POST", "/api/_test/reset");
const shapeNext = (request, shape) => api(request, "POST", "/api/_test/stream", shape);
const failNext = (request, f) => api(request, "POST", "/api/_test/fail", f);
const serverLog = (request) => api(request, "GET", "/api/_test/log");
const openStreams = (request) => api(request, "GET", "/api/_test/open");

/** collects console errors and page errors; call .check() at the end */
function watchConsole(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (/Failed to load resource|ERR_INCOMPLETE_CHUNKED|net::|NetworkError|interrupted while the page/.test(m.text())) return;
    // DOMPurify's own inert parsing document trips Trusted Types on a <script> it is about to remove: blocked, harmless
    if (/TrustedScript/.test(m.text()) && /dompurify/.test(m.location().url)) return;
    // WebKit: the document DOMPurify parses into inherits the page's CSP, which refuses the hostile style/script in
    // it before DOMPurify removes them (reported at the page, line 0). Refused = the CSP working; nothing reaches the page.
    if (/^Refused to apply a stylesheet because its hash|^This requires a TrustedScript value/.test(m.text())) return;
    // (added on landing) The repository's Chromium (149, Playwright 1.61) reports the hostile style= it parses as a
    // CSP refusal at DOMPurify's own line, as WebKit does above; the author's Chromium (159) did not. The author's copy
    // on 4.32.0 from jsDelivr prints the same 14 lines there.
    if (/^Applying inline style violates/.test(m.text()) && /dompurify/.test(m.location().url)) return;
    problems.push(`console.error: ${m.text()}`);
  });
  return { problems, check: () => expect(problems).toEqual([]) };
}

async function ask(page, question) {
  await page.locator("#question").fill(question);
  await page.getByRole("button", { name: "送信" }).click();
}

const lastTurn = (page) => page.locator("li.turn").last();

/** go to a console page and wait until state has bound it */
async function open(page, path = "/") {
  await page.goto(path);
  await expect(page.locator('main[data-ready="true"]')).toBeAttached();
}

// ---------------------------------------------------------------- 作者の console.spec.js
test.describe("console", () => {
test.beforeEach(async ({ request }) => {
  await reset(request);
});

test("an answer is shown as Markdown while it arrives, then 完了 with time and tokens @browsers", async ({ page, request }) => {
  const c = watchConsole(page);
  await shapeNext(request, { tokenMs: 40 });
  await open(page, "/");
  await ask(page, "粗大ごみの出し方を教えてください");
  const turn = lastTurn(page);
  // while it arrives: a heading is already drawn and the status counts tokens
  await expect(turn.locator(".md h2")).toHaveText("粗大ごみの出し方");
  await expect(turn.locator(".status")).toHaveText(/^生成中… \d+ トークン$/);
  const early = await turn.locator(".md").innerText();
  await expect(turn.locator(".md table")).toBeVisible();
  await expect(turn.locator(".status")).toHaveText(/^生成中…/);
  expect((await turn.locator(".md").innerText()).length).toBeGreaterThan(early.length);
  // the end
  await expect(turn.locator(".status")).toHaveText(/^完了（\d+\.\d 秒・\d+ トークン）$/, { timeout: 30000 });
  await expect(turn.locator(".md pre code")).toContainText("受付番号: R26-0012345");
  // citations: [1] links into the numbered list, the side panel lists the articles
  const cite = turn.locator("a.cite").first();
  await expect(cite).toHaveText("[1]");
  const target = (await cite.getAttribute("href")).slice(1);
  await expect(page.locator(`[id="${target}"]`)).toContainText("粗大ごみの出し方");
  await cite.click();
  await expect(page).toHaveURL(/\/$/); // the router did not take the #hash
  await expect(page.locator(".articles li")).toHaveCount(2);
  c.check();
});

test("Ctrl+Enter sends", async ({ page }) => {
  await open(page, "/");
  await page.locator("#question").fill("印鑑登録について");
  await page.locator("#question").press("Control+Enter");
  await expect(lastTurn(page).locator(".q-text")).toHaveText("印鑑登録について");
});

test("停止 keeps what arrived, marked 中断, and closes the stream on the server @browsers", async ({ page, request }) => {
  await shapeNext(request, { tokenMs: 60 });
  await open(page, "/");
  await ask(page, "住民票がほしい");
  const turn = lastTurn(page);
  await expect(turn.locator(".status")).toHaveText(/生成中… [1-9]\d* トークン/);
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "停止" }).click();
  await expect(turn.locator(".status")).toHaveText(/^中断（\d+ トークン）$/);
  const kept = await turn.locator(".md").innerText();
  expect(kept.length).toBeGreaterThan(5);
  await page.waitForTimeout(700);
  expect(await turn.locator(".md").innerText()).toBe(kept); // nothing more arrives
  await expect.poll(async () => (await openStreams(request)).ask).toBe(0);
  const closes = (await serverLog(request)).filter((e) => e.kind === "stream-close" && e.stream === "ask");
  expect(closes.at(-1).reason).toBe("client-abort");
});

// Not one of the author's: 停止 failed now and then above, because the form moved down as the answer grew and the button
// (37 px high) had left the pointer when it was released; the click went to the form (2026-12-24).
test("停止 pressed while lines arrive is still under the pointer when it is released @browsers", async ({ page, request }) => {
  await shapeNext(request, { tokenMs: 40 });
  await open(page, "/");
  await ask(page, "住民票がほしい");
  const turn = lastTurn(page);
  const button = page.getByRole("button", { name: "停止" });
  await expect(turn.locator(".status")).toHaveText(/生成中… [1-9]\d* トークン/);
  const before = await button.boundingBox();
  const height = (await turn.boundingBox()).height;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await expect.poll(async () => (await turn.boundingBox()).height).toBeGreaterThan(height + 100); // lines have come
  expect(Math.round((await button.boundingBox()).y)).toBe(Math.round(before.y));
  await page.mouse.up();
  await expect(turn.locator(".status")).toHaveText(/^中断（\d+ トークン）$/);
});

test("再生成 asks the same question again and the new answer replaces the old one", async ({ page, request }) => {
  await shapeNext(request, { tokenMs: 5 });
  await open(page, "/");
  await ask(page, "児童手当の金額");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  const firstId = await lastTurn(page).getAttribute("data-turn-id");
  await page.getByRole("button", { name: "再生成" }).click();
  await expect(page.locator("li.turn")).toHaveCount(1);
  await expect(lastTurn(page)).not.toHaveAttribute("data-turn-id", firstId);
  await expect(lastTurn(page).locator(".q-text")).toHaveText("児童手当の金額");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  const asks = (await serverLog(request)).filter((e) => e.kind === "stream-open");
  expect(asks.map((e) => e.question)).toEqual(["児童手当の金額", "児童手当の金額"]);
});

test("a new question during an answer stops the old one — not one late token in the new answer @browsers", async ({ page, request }) => {
  await shapeNext(request, { tokenMs: 120, times: 2 });
  await open(page, "/");
  await ask(page, "粗大ごみの出し方");
  await expect(lastTurn(page).locator(".status")).toHaveText(/生成中… [3-9]\d* トークン|生成中… \d{2,} トークン/);
  await ask(page, "図書館の開館時間");
  const turns = page.locator("li.turn");
  await expect(turns).toHaveCount(2);
  await expect(turns.nth(0).locator(".status")).toHaveText(/^中断/);
  await expect(turns.nth(1).locator(".md")).toContainText("市立図書館の利用案内");
  await page.waitForTimeout(1500); // the old stream would have produced ~12 more tokens by now
  const newText = await turns.nth(1).locator(".md").innerText();
  expect(newText).not.toContain("粗大");
  expect(newText).not.toContain("処理券");
  const oldText = await turns.nth(0).locator(".md").innerText();
  await page.waitForTimeout(600);
  expect(await turns.nth(0).locator(".md").innerText()).toBe(oldText);
  const log = await serverLog(request);
  const first = log.find((e) => e.kind === "stream-open" && e.question.startsWith("粗大ごみ"));
  expect(log.find((e) => e.kind === "stream-close" && e.id === first.id).reason).toBe("client-abort");
});

test("an error in the middle: エラー with 再試行, which sends the same question again", async ({ page, request }) => {
  await shapeNext(request, { tokenMs: 10, failAfter: 15 });
  await open(page, "/");
  await ask(page, "転入の手続き");
  const turn = lastTurn(page);
  await expect(turn.locator(".status")).toHaveText("エラー: 回答の生成中にエラーが発生しました（テスト）");
  await expect(turn.locator(".md")).not.toBeEmpty(); // what arrived stays
  await turn.getByRole("button", { name: "再試行" }).click();
  await expect(page.locator("li.turn")).toHaveCount(1);
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  await expect(lastTurn(page).locator(".q-text")).toHaveText("転入の手続き");
});

test("15 seconds without a token: エラー: 応答が途絶えました (clock scripted)", async ({ page, request }) => {
  await page.clock.install();
  await shapeNext(request, { tokenMs: 0, stallAfter: 8 });
  await open(page, "/");
  await ask(page, "市民農園の募集");
  const turn = lastTurn(page);
  await expect(turn.locator(".status")).toHaveText("生成中… 8 トークン");
  await page.clock.runFor(14000);
  await expect(turn.locator(".status")).toHaveText("生成中… 8 トークン");
  await page.clock.runFor(1500);
  await expect(turn.locator(".status")).toHaveText("エラー: 応答が途絶えました");
  await expect(turn.getByRole("button", { name: "再試行" })).toBeVisible();
  await expect.poll(async () => (await openStreams(request)).ask).toBe(0);
});

test("a 500 before the first token, a stream closed without its last line, a line that is not JSON", async ({ page, request }) => {
  await open(page, "/");
  await shapeNext(request, { status: 500 });
  await ask(page, "粗大ごみ");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^エラー: サーバーエラー \(500\)/);
  await shapeNext(request, { tokenMs: 5, closeAfter: 12 });
  await ask(page, "粗大ごみ");
  await expect(lastTurn(page).locator(".status")).toHaveText("エラー: 応答が途中で切れました");
  await shapeNext(request, { tokenMs: 5, malformedAfter: 12 });
  await ask(page, "粗大ごみ");
  await expect(lastTurn(page).locator(".status")).toHaveText("エラー: 応答の形式が不正です");
});

test("every dangerous form in an answer is inert in the browser @browsers", async ({ page, request }) => {
  const c = watchConsole(page);
  const dialogs = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    d.dismiss();
  });
  const outside = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://127.0.0.1") && !r.url().startsWith("https://cdn.jsdelivr.net/")) outside.push(r.url());
  });
  await shapeNext(request, { tokenMs: 0, times: 3 });
  await open(page, "/");
  const styleBefore = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await ask(page, "粗大ごみの出し方");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  await ask(page, "図書館の開館時間");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  await ask(page, `住民票 <img src=x onerror="document.body.dataset.pwned='q'"> <script>document.body.dataset.pwned='q2'</script> {{ question }} <a href="javascript:alert(1)">x</a>`);
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  const report = await page.evaluate(() => {
    const md = [...document.querySelectorAll(".md")];
    const all = md.flatMap((m) => [...m.querySelectorAll("*")]);
    return {
      pwned: document.body.dataset.pwned ?? null,
      bad: all.filter((el) => /^(SCRIPT|IFRAME|FORM|INPUT|BUTTON|SVG|LINK|STYLE|OBJECT|EMBED|META|BASE)$/i.test(el.tagName)).map((el) => el.tagName),
      onAttrs: all.flatMap((el) => [...el.attributes].filter((a) => a.name.startsWith("on")).map((a) => a.name)),
      styleAttrs: all.filter((el) => el.hasAttribute("style")).length,
      links: all.filter((el) => el.tagName === "A" && el.hasAttribute("href")).map((a) => ({ href: a.getAttribute("href"), target: a.getAttribute("target"), cls: a.className })),
      imgs: all.filter((el) => el.tagName === "IMG").map((i) => i.getAttribute("src")),
      quoted: md.at(-1).innerText,
    };
  });
  expect(report.pwned).toBeNull();
  expect(report.bad).toEqual([]);
  expect(report.onAttrs).toEqual([]);
  expect(report.styleAttrs).toBe(0);
  for (const l of report.links) {
    if (l.cls === "cite") expect(l.href).toMatch(/^#cite-/);
    else {
      expect(l.href).toMatch(/^https?:\/\//);
      expect(l.target).toBe("_blank");
    }
  }
  expect(report.imgs).toEqual(["/img/map.png"]);
  expect(report.quoted).toContain("{{ question }}");
  expect(dialogs).toEqual([]);
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(styleBefore);
  c.check();
});

test("the conversation survives a reload (sessionStorage), not a new tab; 新しい会話 clears it; history is sent @browsers", async ({ page, context, request }) => {
  await shapeNext(request, { tokenMs: 0, times: 3 });
  await open(page, "/");
  await ask(page, "印鑑登録");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  await ask(page, "住民票");
  await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/, { timeout: 30000 });
  await page.reload();
  await expect(page.locator("li.turn")).toHaveCount(2);
  await expect(lastTurn(page).locator(".md h2")).toHaveText("住民票の写しの請求について");
  const other = await context.newPage();
  await open(other, "/");
  await expect(other.locator(".empty").first()).toBeVisible();
  await expect(other.locator("li.turn")).toHaveCount(0);
  await page.getByTestId("new-conversation").click();
  await expect(page.locator("li.turn")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("li.turn")).toHaveCount(0);
});

test("the conversation keeps the last 10 questions", async ({ page, request }) => {
  await shapeNext(request, { tokenMs: 0, length: 5, times: 12 });
  await open(page, "/");
  for (let i = 1; i <= 12; i++) {
    await ask(page, `質問 ${i}`);
    await expect(lastTurn(page).locator(".status")).toHaveText(/^完了/);
  }
  await expect(page.locator("li.turn")).toHaveCount(10);
  await expect(page.locator("li.turn").first().locator(".q-text")).toHaveText("質問 3");
});
});

// ---------------------------------------------------------------- 作者の import.spec.js
test.describe("import", () => {
// (added after landing) The generated files are of 2026-11-28 (make-csv.js's --today), and a reservation before the
// page's today is an error: with the real date every row became one from 2026-12-28 on. The page's date stays at the
// files'; its timers run.
test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 28, 9));
  await reset(request);
});

async function choose(page, file) {
  await expect(page.getByTestId("file")).toBeEnabled(); // the masters (地区・品目) are loaded
  await page.getByTestId("file").setInputFiles(csvFile(file)); // (moved: the generated file)
}
const status = (page) => page.getByTestId("import-status");

// (added after landing) The 300,000 rows are read in about a second here, so a test that acts while they are read was
// sometimes late: 中止 was disabled again, the badge empty. This makes the worker's reading of a file take at least
// READING_MS, its chunks spread over that time; the page, the file and the app's code stay what they are.
const READING_MS = 6000;
async function paceReading(page) {
  await page.route("**/js/import/worker.js", async (route) => {
    const response = await route.fetch();
    const prelude = `{
  const stream = Blob.prototype.stream;
  Blob.prototype.stream = function () {
    const start = performance.now(), size = this.size;
    let sent = 0;
    return stream.call(this).pipeThrough(new TransformStream({
      async transform(chunk, out) {
        const at = start + (${READING_MS} * (sent += chunk.length)) / size;
        await new Promise((resolve) => setTimeout(resolve, at - performance.now()));
        out.enqueue(chunk);
      },
    }));
  };
}\n`;
    await route.fulfill({ response, body: prelude + (await response.text()) });
  });
}

for (const [file, label] of [
  ["test-data/small-utf8.csv", "UTF-8（BOMなし）"],
  ["test-data/small-utf8-bom.csv", "UTF-8（BOMあり）"],
  ["test-data/small-sjis.csv", "Shift_JIS"],
]) {
  test(`imports a file in ${label}${label === "Shift_JIS" ? " @browsers" : ""}`, async ({ page }) => {
    const c = watchConsole(page);
    await open(page, "/import");
    await expect(page.getByTestId("file")).toBeEnabled();
    await choose(page, file);
    await expect(status(page)).toHaveText(/^完了/);
    await expect(page.getByTestId("encoding")).toHaveText(label);
    await expect(page.getByTestId("total")).toHaveText("3,000");
    const valid = Number((await page.getByTestId("valid").innerText()).replace(/,/g, ""));
    const errors = Number((await page.getByTestId("errors").innerText()).replace(/,/g, ""));
    expect(valid + errors).toBe(3000);
    expect(errors).toBeGreaterThan(0);
    await expect(page.locator("[data-testid=error-rows] tbody tr").first()).toBeVisible();
    expect(await page.locator("[data-testid=error-rows] tbody tr").count()).toBeLessThanOrEqual(200);
    // all errors downloadable as CSV
    expect(await page.getByTestId("errors-csv").getAttribute("href")).toMatch(/^blob:/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("errors-csv").click()]);
    expect(download.suggestedFilename()).toBe("import-errors.csv");
    const { readFile } = await import("node:fs/promises");
    const csv = (await readFile(await download.path(), "utf8")).replace(/^﻿/, "");
    expect(csv.trim().split("\r\n")).toHaveLength(errors + 1);
    expect(csv.split("\r\n")[0]).toBe("行番号,受付番号,理由");
    c.check();
  });
}

test("the three encodings give the same summary", async ({ page }) => {
  await open(page, "/import");
  const totals = [];
  for (const f of ["test-data/small-utf8.csv", "test-data/small-utf8-bom.csv", "test-data/small-sjis.csv"]) {
    await choose(page, f);
    await expect(status(page)).toHaveText(/^完了/);
    totals.push(await page.locator(".totals").innerText());
  }
  expect(new Set(totals).size).toBe(1);
});

test("progress (rows, bytes, %), the page stays responsive, and 中止 stops at once leaving nothing @browsers", async ({ page }) => {
  await paceReading(page);
  await open(page, "/import");
  await page.evaluate(() => {
    window.__long = [];
    new PerformanceObserver((l) => window.__long.push(...l.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: false });
  });
  await choose(page, "test-data/large-sjis.csv");
  await expect(status(page)).toHaveText(/^読み込み中… [\d,]+ 行・[\d.]+ MB（\d+%）$/);
  // the filter box answers while the worker reads
  const t0 = Date.now();
  await page.getByTestId("filter").pressSequentially("中央", { delay: 20 });
  await expect(page.getByTestId("filter-echo")).toHaveText("中央");
  expect(Date.now() - t0).toBeLessThan(2000);
  await expect(page.locator("progress")).toBeVisible();
  await page.getByRole("button", { name: "中止" }).click();
  await expect(status(page)).toHaveText("中止しました（読み込んだ内容は破棄しました）");
  await expect(page.getByTestId("summary")).toHaveCount(0);
  await page.waitForTimeout(800);
  await expect(status(page)).toHaveText("中止しました（読み込んだ内容は破棄しました）"); // no late result
  const long = await page.evaluate(() => window.__long);
  expect(Math.max(0, ...long)).toBeLessThan(250);
});

test("a setting changed after the import validates again without reading the file again", async ({ page }) => {
  await open(page, "/import");
  await choose(page, "test-data/small-sjis.csv");
  await expect(status(page)).toHaveText(/^完了/);
  const before = await page.getByTestId("valid").innerText();
  const progressMessages = await page.evaluate(() => 0);
  await page.getByTestId("year").fill("2025");
  await page.getByTestId("year").blur();
  await expect(page.getByTestId("valid")).toHaveText("0");
  await page.getByTestId("year").fill("2026");
  await page.getByTestId("year").blur();
  await expect(page.getByTestId("valid")).toHaveText(before);
  // a past 予約日 as a warning: errors go down, warnings go up
  const errorsBefore = Number((await page.getByTestId("errors").innerText()).replace(/,/g, ""));
  await page.getByLabel("警告").check();
  await expect(page.getByTestId("warnings")).not.toHaveText("0");
  const errorsAfter = Number((await page.getByTestId("errors").innerText()).replace(/,/g, ""));
  expect(errorsAfter).toBeLessThan(errorsBefore);
  await expect(status(page)).toHaveText(/^完了/); // it was not read again
  void progressMessages;
});

test("登録: a failed batch is retried, nothing is registered twice — not on 登録 again, not after a reload", async ({ page, request }) => {
  await open(page, "/import");
  await choose(page, "test-data/medium-sjis.csv");
  await expect(status(page)).toHaveText(/^完了/);
  const valid = Number((await page.getByTestId("valid").innerText()).replace(/,/g, ""));
  await failNext(request, { path: "/api/import/batches", status: 500, times: 1 });
  await page.getByTestId("register").click();
  await expect(page.getByTestId("register-status")).toHaveText(/^登録完了/);
  let summary = await api(request, "GET", "/api/import/summary");
  expect(summary.registered).toBe(valid);
  const log = await serverLog(request);
  expect(log.filter((e) => e.kind === "forced-fail")).toHaveLength(1);
  // again
  await page.getByTestId("register").click();
  await expect(page.getByTestId("register-status")).toHaveText(/^登録完了.*再送のみ/);
  summary = await api(request, "GET", "/api/import/summary");
  expect(summary.registered).toBe(valid);
  // after a reload, the same file again
  await page.reload();
  await choose(page, "test-data/medium-sjis.csv");
  await expect(status(page)).toHaveText(/^完了/);
  await page.getByTestId("register").click();
  await expect(page.getByTestId("register-status")).toHaveText(/^登録完了: \d+ \/ \d+ バッチ・登録 0 件/);
  summary = await api(request, "GET", "/api/import/summary");
  expect(summary.registered).toBe(valid);
});

test("a second file while the first is read stops the first; only the second's result is shown", async ({ page }) => {
  await open(page, "/import");
  await choose(page, "test-data/large-sjis.csv");
  await expect(status(page)).toHaveText(/^読み込み中…/);
  await choose(page, "test-data/small-utf8.csv");
  await expect(status(page)).toHaveText(/^完了/);
  await expect(page.getByTestId("total")).toHaveText("3,000");
  await page.waitForTimeout(3000); // the first file would have finished by now
  await expect(page.getByTestId("total")).toHaveText("3,000");
  await expect(page.locator(".file-name")).toHaveText("small-utf8.csv");
});

test("a field that never closes its quote is reported", async ({ page }) => {
  await open(page, "/import");
  await choose(page, "test-data/broken-quote.csv");
  await expect(status(page)).toHaveText(/^完了/);
  await expect(page.locator("[data-testid=error-rows] tbody tr").last()).toContainText("引用符が閉じていない");
});

test("leaving /import while a file is read: the import goes on and its result is there on return", async ({ page }) => {
  await paceReading(page);
  await open(page, "/import");
  await choose(page, "test-data/large-sjis.csv");
  await expect(status(page)).toHaveText(/^読み込み中…/);
  await page.getByRole("link", { name: /問い合わせ/ }).click();
  await expect(page.locator("#question")).toBeVisible();
  await expect(page.locator(".badge")).toHaveText(/\d+%/);
  await page.getByRole("link", { name: /取り込み/ }).click();
  await expect(status(page)).toHaveText(/^完了/, { timeout: 30000 });
  await expect(page.getByTestId("total")).toHaveText("300,000");
});
});

// ---------------------------------------------------------------- 作者の queue.spec.js
test.describe("queue", () => {
test.beforeEach(async ({ request }) => {
  await reset(request);
});

test("the display follows the calls made on the control page @browsers", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL }); // (moved: the worker's server)
  const display = await ctx.newPage();
  const control = await ctx.newPage();
  const c1 = watchConsole(display);
  const c2 = watchConsole(control);
  await display.goto("/display.html");
  await control.goto("/control.html");
  await expect(display.getByTestId("waiting")).toHaveText("5");
  await expect(control.getByTestId("waiting")).toHaveText("5");
  await control.locator("[data-counter='3'] button.call").click();
  await expect(display.getByTestId("number-3")).toHaveText("1001");
  await expect(control.locator("[data-counter='3'] .now strong")).toHaveText("1001");
  await expect(display.getByTestId("waiting")).toHaveText("4");
  await control.getByTestId("take").click();
  await expect(control.getByTestId("taken")).toHaveText("受付番号 1006 をお渡しください");
  await expect(display.getByTestId("waiting")).toHaveText("5");
  await control.locator("[data-counter='1'] button.call").click();
  await expect(display.getByTestId("number-1")).toHaveText("1002");
  await expect(display.getByTestId("recent").locator("li").first()).toContainText("1002");
  await expect(display.getByTestId("recent").locator("li")).toHaveCount(2);
  // a rename: the display reads the names again
  await control.locator("[data-counter='2'] input").fill("相談窓口");
  await control.locator("[data-counter='2'] .rename button").click();
  await expect(display.locator("[data-counter='2'] .counter-name")).toHaveText("相談窓口");
  c1.check();
  c2.check();
  await ctx.close();
});

test("409 when nobody is waiting is shown on the control page", async ({ page, request }) => {
  await page.goto("/control.html");
  for (let i = 0; i < 5; i++) await api(request, "POST", "/api/queue/call", { counter: 1 });
  await expect(page.getByTestId("waiting")).toHaveText("0");
  await expect(page.locator("[data-counter='2'] button.call")).toBeDisabled();
});

test("after the server drops the streams: 再接続中, then caught up (calls made in the gap included) @browsers", async ({ browser, request, baseURL }) => {
  const ctx = await browser.newContext({ baseURL }); // (moved: the worker's server)
  const display = await ctx.newPage();
  const control = await ctx.newPage();
  await display.goto("/display.html");
  await control.goto("/control.html");
  await expect(display.getByTestId("waiting")).toHaveText("5");
  await expect.poll(async () => (await openStreams(request)).queue).toBe(2);
  // drop every queue stream and make calls right away, before the browsers reconnect
  await api(request, "POST", "/api/_test/drop");
  await api(request, "POST", "/api/queue/call", { counter: 4 });
  await api(request, "POST", "/api/queue/call", { counter: 5 });
  await expect(display.getByTestId("conn")).toHaveText("再接続中…");
  await expect(display.getByTestId("conn")).toHaveText("", { timeout: 15000 });
  await expect(display.getByTestId("number-4")).toHaveText("1001");
  await expect(display.getByTestId("number-5")).toHaveText("1002");
  await expect(display.getByTestId("waiting")).toHaveText("3");
  await expect(control.locator("[data-counter='5'] .now strong")).toHaveText("1002");
  await expect(control.getByTestId("conn")).toHaveText("接続中");
  await expect.poll(async () => (await openStreams(request)).queue).toBe(2);
  await ctx.close();
});
});
