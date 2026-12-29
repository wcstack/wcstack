// @ts-nocheck — the bodies are the author's JavaScript tests, kept as written
import { test as base, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachFailedRequests } from "./helpers";

// examples/org-planner — みどり市 組織再編プランナー（継ぎ目アプリ、docs/seam-apps.md の org-planner）。
// 人事課が市役所の組織再編を練る画面: 組織（市長・12 の部・65 の課・231 の係・2,380 人の職員）を開いて、検索して、
// キーボードかドラッグで動かす木（`$recursion` で 1 回だけ書いた getter と、自分を入れ子にする部品 <org-node>）、同じ案を
// パン・ズーム・折りたたみ・ドラッグのできる SVG の組織図、元に戻す、現行との差分と比較、版で競合を見つける保存。初めての
// 作者が 5.0.0-rc.2 で書いたもの。
//
// この spec は、作者のブラウザのテスト（tests/e2e/ の tree / edit / save、14 件）を意図として固定する。本文は作者が
// 書いたまま（ファイルごとに test.describe で囲んだだけ。字下げは変えていない）。作者の走らせ方と違うところ:
// - サーバーは例の server.js（作者の server/server.js の API とテスト用のフック /api/_test/reset・log・fail をそのまま
//   examples/shared/server.js の上に移したもの）。CDN を使わない: WCS_LOCAL=1 でページの esm.run の URL が
//   /packages/<pkg>/dist/… になる。
// - 作者のページは 5.0.0-rc.2 に固定していた。例のページは、作者の回避策のうち直しで要らなくなった 2 つを外してある —
//   木を差し替える前に一覧を空にして 1 タスク待つこと（#936）と、直接のリンクで routeParams.id を手で読むこと（#937）。
//   どちらの直しも 5.0.0-rc.3 から入っている（rc.2 には無い）。
// - 作者の config は 1 つのサーバーと 1 つのワーカー（workers: 1、fullyParallel: false）。ここではワーカーごとに
//   サーバーを立てる。どのテストも作者の beforeEach の POST /api/_test/reset から始まるので、同じワーカーの続くテストは
//   前のテストの案を見ない。
// - 作者の config の use と timeout（viewport 1400×900、1 件 60 秒）は test.use と test.describe.configure で渡す。
// - 作者は Chromium・Firefox・WebKit で全部を走らせた（42/42）。ここでは Chromium で全部を走らせ、二つ目のエンジンで
//   見る値打ちのあるもの — 木の中と組織図の中のドラッグ（pointer capture と <wcs-raf>、入れ子の shadow root を降りる
//   当たり判定）、キーボードでの移動（切り取りと貼り付け、元に戻すとやり直す）、検索、直接のリンク、保存の競合 — に
//   @browsers を付けた（e2e/playwright.config.ts の firefox プロジェクトがこのファイルを選ぶ）。WebKit はこのリポジトリの
//   e2e では走らせない。
// どのテストも POST /api/_test/reset から始まり、ページのコンソールのエラーで失敗する（作者の openApp）。
//
// デモのサーバーを WCS_LOCAL=1（esm.run → packages/*/dist）でワーカーごとに 9300 + 10 × index のポートで立てる
// （4199–4900 / 5000–5540 / 5700– / 6100– / 7100– / 7300– / 7500– / 7700– / 7900– / 8100– / 8300– / 8500– / 8700– /
// 8900– / 9100– は他の spec）。
const PORT = 9300 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

// (the author's playwright.config.js started server/server.js; the example's server is examples/org-planner/server.js)
function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["examples/org-planner/server.js"], {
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

const test = base.extend({
  // One server per worker, on 9300 + 10 × the worker's parallel index (the author ran one server and one worker).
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
});

// The author's playwright.config.js: a viewport of 1400 × 900 in every browser, 60 s a test.
test.use({ viewport: { width: 1400, height: 900 } });
test.describe.configure({ timeout: 60_000 });


// ---------------------------------------------------------------- 作者の helpers.js
async function resetServer(request) {
  await request.post("/api/_test/reset");
}

/** open the page fresh (no draft, no remembered plan) and collect console errors */
async function openApp(page, path = "/") {
  const errors = [];
  attachFailedRequests(page);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.goto(path);
  await expect(page.locator('.app[data-ready="true"]')).toBeVisible();
  return errors;
}

async function newPlan(page, name = "テスト案") {
  await page.getByLabel("新しい案の名前").fill(name);
  await page.getByRole("button", { name: "新しい案", exact: true }).click();
  await expect(page.locator(".status-bar .mode")).toHaveText(`再編案「${name}」`);
  await expect(page.locator('#tree org-node[data-id="o1"]')).toBeVisible();
}

const treeNode = (page, id) => page.locator(`#tree org-node[data-id="${id}"]`).first();
const treeRow = (page, id) => page.locator(`#tree org-node[data-id="${id}"] >> .row`).first();

/** the ids of the tree items that are on screen, in order */
async function visibleTreeIds(page, containerId = "tree") {
  return page.evaluate((cid) => {
    const out = [];
    const walk = (r) => { for (const e of r.querySelectorAll("org-node")) { out.push(e.getAttribute("data-id")); walk(e.shadowRoot); } };
    walk(document.getElementById(cid));
    return out;
  }, containerId);
}

/** drag from the middle of one element to the middle of another with real pointer moves */
async function dragTo(page, from, to) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + Math.min(40, a.width / 2), a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + Math.min(40, a.width / 2) + 12, a.y + a.height / 2 + 8, { steps: 3 });
  await page.mouse.move(b.x + Math.min(40, b.width / 2), b.y + b.height / 2, { steps: 10 });
  await page.waitForTimeout(80); // one frame or two: the drop target is resolved once a frame
  return async () => { await page.mouse.up(); };
}

async function openTo(page, ids) {
  for (const id of ids) {
    const item = treeNode(page, id);
    if ((await item.getAttribute("aria-expanded")) !== "true") await item.locator(".twisty").first().click();
    await expect(item).toHaveAttribute("aria-expanded", "true");
  }
}

// ---------------------------------------------------------------- 作者の tree.spec.js
test.describe("tree", () => {
test.beforeEach(async ({ request }) => { await resetServer(request); });

test("すべて開く / すべて閉じる and the depth buttons show the right levels, nested in place", async ({ page }) => {
  const errors = await openApp(page);
  // first drawing: 市長 and the 12 部
  expect((await visibleTreeIds(page)).length).toBe(13);

  await page.getByRole("button", { name: "課まで" }).click();
  await expect.poll(async () => (await visibleTreeIds(page)).filter((id) => id.startsWith("s")).length).toBe(65);
  let ids = await visibleTreeIds(page);
  expect(ids.some((id) => id.startsWith("u"))).toBe(false);
  // a 課 is drawn below its 部 and indented under it
  const d = await treeRow(page, "d001").boundingBox();
  const s = await treeRow(page, "s0001").boundingBox();
  expect(s.y).toBeGreaterThan(d.y);
  expect(s.x).toBeGreaterThan(d.x);

  await page.getByRole("button", { name: "係まで" }).click();
  await expect.poll(async () => (await visibleTreeIds(page)).filter((id) => id.startsWith("u")).length).toBe(231);
  ids = await visibleTreeIds(page);
  // 課 direct staff (課長) are visible at 係まで; 係 staff are not
  const u = await treeRow(page, "u0001").boundingBox();
  expect(u.x).toBeGreaterThan(s.x);

  await page.getByRole("button", { name: "部まで" }).click();
  await expect.poll(async () => (await visibleTreeIds(page)).length).toBe(13);

  await page.getByRole("button", { name: "すべて開く" }).click();
  await expect.poll(async () => (await visibleTreeIds(page)).length, { timeout: 30000 }).toBe(1 + 12 + 65 + 231 + 2380);
  await expect(treeNode(page, "u0001")).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("button", { name: "すべて閉じる" }).click();
  await expect.poll(async () => (await visibleTreeIds(page)).length).toBe(1);
  await expect(treeNode(page, "o1")).toHaveAttribute("aria-expanded", "false");
  expect(errors).toEqual([]);
});

test("search highlights the matches, opens the nodes above them, counts them, and clearing puts the tree back @browsers", async ({ page }) => {
  const errors = await openApp(page);
  await page.getByRole("button", { name: "課まで" }).click();
  await expect.poll(async () => (await visibleTreeIds(page)).length).toBeGreaterThan(70);
  const before = await visibleTreeIds(page);

  await page.getByLabel("検索").fill("観光統計係");
  await expect(page.locator(".search-summary")).toHaveText(/^1 件見つかりました/);
  await expect(treeRow(page, "u0001")).toHaveClass(/match/);
  await expect(treeNode(page, "s0001")).toHaveAttribute("aria-expanded", "true");
  const r = await treeRow(page, "u0001").boundingBox();
  const s = await treeRow(page, "s0001").boundingBox();
  expect(r.y).toBeGreaterThan(s.y);

  // a 職員 name: the 係 above it opens
  await page.getByLabel("検索").fill("青木 誠");
  await expect(page.locator(".search-summary")).toHaveText(/件見つかりました/);
  const n = Number((await page.locator(".search-summary").innerText()).match(/\d+/)[0]);
  expect(n).toBeGreaterThan(0);
  await expect(page.locator(".search-results li")).toHaveCount(Math.min(n, 100));
  await expect(treeNode(page, "u0001")).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("button", { name: "検索をクリア" }).click();
  await expect(page.locator(".search-summary")).toHaveText("");
  await expect.poll(() => visibleTreeIds(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test("a deep link to a node inside a closed 部 selects it and opens the tree down to it @browsers", async ({ page }) => {
  const errors = await openApp(page, "/node/p00005");
  await expect(treeNode(page, "p00005")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".panel .path")).toContainText("みどり市長 › 総務部 ›");
  await expect(treeNode(page, "d001")).toHaveAttribute("aria-expanded", "true");
  const box = await treeRow(page, "p00005").boundingBox();
  expect(box.height).toBeGreaterThan(10);
  // a reload selects it again
  await page.reload();
  await expect(treeNode(page, "p00005")).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("Back / Forward across selections select the same nodes", async ({ page }) => {
  const errors = await openApp(page);
  await openTo(page, ["d001", "s0001"]);
  const picks = ["d002", "s0001", "u0001", "d003", "s0002"];
  for (const id of picks) {
    await treeRow(page, id).locator(".name").click();
    await expect(page).toHaveURL(new RegExp(`/node/${id}$`));
    await expect(treeNode(page, id)).toHaveAttribute("aria-selected", "true");
  }
  for (const id of picks.slice(0, -1).reverse()) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/node/${id}$`));
    await expect(treeNode(page, id)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".panel h2")).toBeVisible();
  }
  await page.goForward();
  await expect(treeNode(page, "s0001")).toHaveAttribute("aria-selected", "true");
  await expect(treeNode(page, "u0001")).toHaveAttribute("aria-selected", "false");
  expect(errors).toEqual([]);
});

test("the tree is a real tree for the keyboard: one tab stop, arrows, Home/End, type-ahead", async ({ page }) => {
  const errors = await openApp(page);
  await expect(page.locator("#tree [role=treeitem][tabindex='0']")).toHaveCount(1);
  await treeNode(page, "o1").focus();
  const focused = () => page.evaluate(() => document.activeElement && (() => { let a = document.activeElement; while (a.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a.getAttribute("data-id"); })());
  await page.keyboard.press("ArrowDown");
  await expect.poll(focused).toBe("d001");
  await page.keyboard.press("ArrowRight");
  await expect(treeNode(page, "d001")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(focused).toBe("s0001");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(focused).toBe("d001");
  await page.keyboard.press("ArrowLeft");
  await expect(treeNode(page, "d001")).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("End");
  await expect.poll(focused).toBe("d012");
  await page.keyboard.press("Home");
  await expect.poll(focused).toBe("o1");
  await page.keyboard.press("z"); // no ASCII names: stays
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/node\/o1$/);
  // still one tab stop, on the focused item
  await expect(page.locator("#tree [tabindex='0']")).toHaveCount(1);
  expect(errors).toEqual([]);
});
});

// ---------------------------------------------------------------- 作者の edit.spec.js
test.describe("edit", () => {
test.beforeEach(async ({ request }) => { await resetServer(request); });

const chartBox = (page, id) => page.locator(`#chart-svg g.box[data-id="${id}"]`);
const chartRect = (page, id) => page.locator(`#chart-svg g.box[data-id="${id}"] > rect`);

async function zoomChartOn(page, id, minWidth = 110) {
  await page.getByRole("button", { name: "全体を表示" }).click();
  for (let i = 0; i < 40; i++) {
    const b = await chartRect(page, id).boundingBox();
    if (b && b.width >= minWidth) return;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(30);
  }
  throw new Error("could not zoom on " + id);
}

test("drag a 係 onto another 課 in the tree: it lands there, the counts and badges follow in the tree and the chart @browsers", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page);
  await openTo(page, ["d001", "s0001"]);
  await expect(treeRow(page, "s0001")).toContainText("現員 39");
  await expect(treeRow(page, "s0002")).toContainText("現員 44");
  await expect(treeRow(page, "u0001")).toContainText("超過 1");

  const drop = await dragTo(page, treeRow(page, "u0001"), treeRow(page, "s0002"));
  await expect(page.locator(".drag-ghost")).toBeVisible();
  await expect(page.locator(".drag-ghost")).toHaveClass(/valid/);
  await expect(treeRow(page, "s0002")).toHaveClass(/target/);
  await drop();

  await expect(page.locator(".drag-ghost")).toBeHidden();
  await expect(treeRow(page, "s0001")).toContainText("現員 29");
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  await expect(treeRow(page, "d001")).toContainText("現員 233");
  // where it is now: under 税務課, below its row and indented
  await openTo(page, ["s0002"]);
  const s2 = await treeRow(page, "s0002").boundingBox();
  const u1 = await treeRow(page, "u0001").boundingBox();
  expect(u1.y).toBeGreaterThan(s2.y);
  expect(u1.x).toBeGreaterThan(s2.x);
  const parent = await page.evaluate(() => {
    const host = (function find(r) { for (const e of r.querySelectorAll("org-node")) { if (e.getAttribute("data-id") === "u0001") return e; const x = find(e.shadowRoot); if (x) return x; } return null; })(document.getElementById("tree"));
    return host.getRootNode().host.getAttribute("data-id");
  });
  expect(parent).toBe("s0002");
  await expect(treeRow(page, "u0001")).toContainText("超過 1");

  // the chart shows the same
  await page.getByRole("link", { name: "組織図" }).click();
  await expect(chartBox(page, "s0002")).toContainText("現員 54");
  await expect(chartBox(page, "s0001")).toContainText("現員 29");
  const cs2 = await chartRect(page, "s0002").boundingBox();
  const cu1 = await chartRect(page, "u0001").boundingBox();
  expect(cu1.y).toBeGreaterThan(cs2.y);
  expect(cu1.x).toBeGreaterThanOrEqual(cs2.x);
  expect(cu1.x).toBeLessThan(cs2.x + cs2.width);
  await expect(chartBox(page, "u0001")).toHaveClass(/over/);
  expect(errors).toEqual([]);
});

test("refused drops: a 係 onto a 係, onto a 職員 — nothing moves", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page);
  await openTo(page, ["d001", "s0001", "u0002"]);
  let drop = await dragTo(page, treeRow(page, "u0001"), treeRow(page, "u0003"));
  await expect(treeRow(page, "u0003")).toHaveClass(/refused/);
  await expect(page.locator(".drag-ghost")).toContainText("係は課の下にだけ移動できます");
  await drop();
  const staff = await page.evaluate(() => {
    const find = (r) => { for (const e of r.querySelectorAll("org-node")) { if (e.getAttribute("data-id") === "u0002") return e; const x = find(e.shadowRoot); if (x) return x; } return null; };
    return find(document.getElementById("tree")).shadowRoot.querySelector("org-node").getAttribute("data-id");
  });
  drop = await dragTo(page, treeRow(page, "u0001"), treeRow(page, staff));
  await expect(page.locator(".drag-ghost")).toContainText("職員の下には移動できません");
  await drop();
  await expect(treeRow(page, "s0001")).toContainText("現員 39");
  await expect(page.locator(".status-bar .history")).toHaveText("0 件の編集");
  expect(errors).toEqual([]);
});

// (added with <wcs-pointer-drag>) what is around a drag: Escape gives it up, a press that does not move is a click, and
// the chart's background pans.
test("Escape gives a drag up, a press without a move selects, and the chart's background pans @browsers", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page);
  await openTo(page, ["d001", "s0001"]);
  const drop = await dragTo(page, treeRow(page, "u0001"), treeRow(page, "s0002"));
  await expect(page.locator(".drag-ghost")).toHaveClass(/valid/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".drag-ghost")).toBeHidden();
  await expect(treeRow(page, "s0002")).not.toHaveClass(/target/);
  await drop();
  await expect(treeRow(page, "s0002")).toContainText("現員 44");
  await expect(page).not.toHaveURL(/\/node\//); // the release is not a click on what is under it
  await treeRow(page, "u0001").click();
  await expect(page).toHaveURL(/\/node\/u0001$/);

  await page.getByRole("link", { name: "組織図" }).click();
  await page.getByRole("button", { name: "全体を表示" }).click();
  const svg = await page.locator("#chart-svg").boundingBox();
  const before = await chartRect(page, "o1").boundingBox();
  await page.mouse.move(svg.x + 30, svg.y + svg.height - 90); // no box there
  await page.mouse.down();
  await page.mouse.move(svg.x + 130, svg.y + svg.height - 30, { steps: 5 });
  await expect.poll(async () => Math.round((await chartRect(page, "o1").boundingBox()).x - before.x)).toBe(100);
  expect(Math.round((await chartRect(page, "o1").boundingBox()).y - before.y)).toBe(60);
  await page.mouse.up();
  await chartRect(page, "o1").click();
  await expect(page).toHaveURL(/\/chart\/node\/o1$/);
  expect(errors).toEqual([]);
});

test("drag in the chart moves a node too @browsers", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page);
  await page.getByRole("link", { name: "組織図" }).click();
  await expect(chartBox(page, "u0001")).toBeVisible();
  await zoomChartOn(page, "s0001", 100);
  await expect(chartBox(page, "s0002")).toContainText("現員 44");
  const drop = await dragTo(page, chartRect(page, "u0001"), chartRect(page, "s0002"));
  await expect(chartBox(page, "s0002")).toHaveClass(/target/);
  await drop();
  await expect(chartBox(page, "s0002")).toContainText("現員 54");
  await expect(chartBox(page, "s0001")).toContainText("現員 29");
  const cs2 = await chartRect(page, "s0002").boundingBox();
  const cu1 = await chartRect(page, "u0001").boundingBox();
  expect(cu1.y).toBeGreaterThan(cs2.y);
  expect(cu1.x).toBeGreaterThanOrEqual(cs2.x);
  // and the tree agrees
  await page.getByRole("link", { name: "組織ツリー" }).click();
  await openTo(page, ["d001"]);
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  expect(errors).toEqual([]);
});

test("a move by the keyboard (cut and paste), then undo and redo @browsers", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page);
  await openTo(page, ["d001", "s0001"]);
  await treeRow(page, "u0001").locator(".name").click();
  await treeNode(page, "u0001").focus();
  await page.keyboard.press("Control+x");
  await expect(page.locator(".live .cut")).toContainText("観光統計係");
  await expect(treeRow(page, "u0001")).toHaveClass(/cut/);
  // walk to 税務課 (s0002) with the arrows
  for (let i = 0; i < 20; i++) {
    const f = await page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.getAttribute("data-id"); });
    if (f === "s0002") break;
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(80); // focus follows on the next frame
  }
  await page.keyboard.press("Control+v");
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  await expect(treeRow(page, "s0001")).toContainText("現員 29");

  await page.keyboard.press("Control+z");
  await expect(treeRow(page, "s0002")).toContainText("現員 44");
  await expect(treeRow(page, "s0001")).toContainText("現員 39");
  await page.getByRole("button", { name: "やり直す" }).click();
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(treeRow(page, "s0001")).toContainText("現員 39");
  // u0001 is back under 観光課 and drawn there
  const s1 = await treeRow(page, "s0001").boundingBox();
  const u1 = await treeRow(page, "u0001").boundingBox();
  expect(u1.y).toBeGreaterThan(s1.y);
  expect(errors).toEqual([]);
});

test("比較 after a move: the node is marked in both trees, and choosing it in one chooses it in the other", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page);
  await openTo(page, ["d001", "s0001"]);
  const drop = await dragTo(page, treeRow(page, "u0001"), treeRow(page, "s0002"));
  await drop();
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  await page.getByRole("link", { name: "差分" }).click();
  await expect(page.locator(".diff-view .summary")).toHaveText("移動 1・名称変更 0・追加 0・削除 0・定員変更 0");
  await page.locator('.diff-view tr[data-id="u0001"]').click();
  await expect(page).toHaveURL(/\/diff\/node\/u0001$/);
  await expect(page.locator(".panel")).toContainText("変更: 移動");

  await page.getByRole("link", { name: "比較" }).click();
  const baseRow = page.locator('#compare base-node[data-id="u0001"] >> .row').first();
  const planRow = page.locator('#compare org-node[data-id="u0001"] >> .row').first();
  await expect(baseRow).toHaveAttribute("data-mark", "moved");
  await expect(planRow).toHaveAttribute("data-mark", "moved");
  // 現行 shows it under 観光課, the plan under 税務課
  const baseParent = await page.locator('#compare base-node[data-id="s0001"] base-node[data-id="u0001"]').count();
  const planParent = await page.locator('#compare org-node[data-id="s0002"] org-node[data-id="u0001"]').count();
  expect(baseParent).toBe(1);
  expect(planParent).toBe(1);
  // choose in 現行 → chosen in the plan
  await page.locator('#compare base-node[data-id="s0003"] >> .name').first().click().catch(async () => {
    await page.locator('#compare base-node[data-id="d002"] >> .name').first().click();
  });
  const chosen = (await page.url()).match(/node\/(\w+)/)[1];
  await expect(page.locator(`#compare org-node[data-id="${chosen}"] >> .row`).first()).toHaveClass(/selected/);
  await expect(page.locator(`#compare base-node[data-id="${chosen}"] >> .row`).first()).toHaveClass(/selected/);
  // choose in the plan → chosen in 現行
  await planRow.locator(".name").click();
  await expect(baseRow).toHaveClass(/selected/);
  await expect(planRow).toHaveClass(/selected/);
  expect(errors).toEqual([]);
});
});

// ---------------------------------------------------------------- 作者の save.spec.js
test.describe("save", () => {
test.beforeEach(async ({ request }) => { await resetServer(request); });

async function moveU1(page) {
  await openTo(page, ["d001", "s0001"]);
  const drop = await dragTo(page, treeRow(page, "u0001"), treeRow(page, "s0002"));
  await drop();
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
}

test("save sends the plan; the server has it", async ({ page, request }) => {
  const errors = await openApp(page);
  await newPlan(page, "保存テスト");
  await moveU1(page);
  await expect(page.locator(".status-bar .unsaved")).toHaveText("未保存の編集があります");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".live .msg")).toHaveText("保存しました（v2）");
  await expect(page.locator(".status-bar .unsaved")).toBeHidden();
  const plans = await (await request.get("/api/plans")).json();
  const plan = await (await request.get(`/api/plans/${plans[0].id}`)).json();
  expect(plan.version).toBe(2);
  const s2 = plan.root.children[0].children[1];
  expect(s2.id).toBe("s0002");
  expect(s2.children.some((c) => c.id === "u0001")).toBe(true);
  const log = await (await request.get("/api/_test/log")).json();
  expect(log.filter((l) => l.method === "PUT")).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a save that conflicts with another tab: say so, then load theirs or overwrite @browsers", async ({ page, context, request }) => {
  const errors = await openApp(page);
  await newPlan(page, "競合テスト");
  // the other tab opens the same plan, edits and saves first
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.locator('.app[data-ready="true"]')).toBeVisible();
  await expect(other.locator(".status-bar .mode")).toHaveText("再編案「競合テスト」");
  await openTo(other, ["d001"]);
  await other.locator('#tree org-node[data-id="s0003"] >> .name').first().click();
  await other.locator(".panel input[type=text]").first().fill("別タブの課");
  await other.getByRole("button", { name: "名称を変更" }).click();
  await other.getByRole("button", { name: "保存", exact: true }).click();
  await expect(other.locator(".live .msg")).toHaveText("保存しました（v2）");
  await other.close();

  await page.evaluate(() => localStorage.removeItem("midori-org-planner.draft")); // the other tab's draft key is shared; ours starts clean
  await moveU1(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("先に保存しました");
  await expect(dialog).toContainText("サーバーの版: v2");
  // load theirs: our move is gone, their rename is there
  await dialog.getByRole("button", { name: /サーバーの案を読み込む/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".live .msg")).toContainText("v2");
  await openTo(page, ["d001"]);
  await expect(treeRow(page, "s0003")).toContainText("別タブの課");
  await expect(treeRow(page, "s0002")).toContainText("現員 44");

  // again, and overwrite this time
  await moveU1(page);
  await request.put(`/api/plans/${(await (await request.get("/api/plans")).json())[0].id}`, { data: { version: 2, name: "競合テスト" } });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toContainText("サーバーの版: v3");
  await dialog.getByRole("button", { name: "手元の案で上書きする" }).click();
  await expect(page.locator(".live .msg")).toHaveText("保存しました（v4）");
  expect(errors).toEqual([]);
});

test("a save that fails keeps the edits and says so", async ({ page, request }) => {
  const errors = await openApp(page);
  await newPlan(page, "失敗テスト");
  await moveU1(page);
  const id = (await (await request.get("/api/plans")).json())[0].id;
  await request.post("/api/_test/fail", { data: { path: `/api/plans/${id}`, status: 500, times: 1 } });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".live .err")).toContainText("保存できませんでした（500）");
  await expect(page.locator(".status-bar .unsaved")).toBeVisible();
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  // the next save goes through
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".live .msg")).toHaveText("保存しました（v2）");
  expect(errors).toEqual([]);
});

test("unsaved edits survive a reload, and the page says so", async ({ page }) => {
  const errors = await openApp(page);
  await newPlan(page, "再読込テスト");
  await moveU1(page);
  await page.reload();
  await expect(page.locator('.app[data-ready="true"]')).toBeVisible();
  await expect(page.locator(".status-bar .mode")).toHaveText("再編案「再読込テスト」");
  await expect(page.locator(".status-bar .unsaved")).toHaveText("未保存の編集があります");
  await expect(page.locator(".live .msg")).toHaveText("保存されていない編集を復元しました");
  await openTo(page, ["d001"]);
  await expect(treeRow(page, "s0002")).toContainText("現員 54");
  // undo still works after the reload
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(treeRow(page, "s0002")).toContainText("現員 44");
  expect(errors).toEqual([]);
});
});
