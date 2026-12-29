import { test, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { collectErrors } from "./helpers";

// examples/shift-desk — サポートデスクの担当者コンソール（継ぎ目アプリ、docs/seam-apps.md の shift-desk）。
// 一つの勤務のあいだ開いたままのページが時間から受けるもの: 時計とタイマー、閉じられずに途絶えた接続、
// パラメータだけの移動でのルートの中の I/O ノード、<wcs-head> と何百回の移動、bfcache、真夜中、期限の切れる
// トークン、オフラインの送信待ち、二つのタブ。
//
// この spec はその意図を実ブラウザで固定する: 起きたことはサーバーの見え方（/api/test/state の接続・参加の記録）と
// 画面の両方で見る。時間は Playwright の時計（ページのタイマー・Date・rAF だけを動かす）とサーバーの時計の
// フック（/api/test/time）を揃えて進める。閉じられずに途絶えた接続は、サーバーが書くのをやめて閉じない
// フック（/api/test/blackhole）で作る。隠れたタブはヘッドレスでは作れない（visibilityState は常に visible）ので、
// 通知の試験はページの中で visibilityState を上書きする。bfcache は headless shell では復元されないので、
// その試験だけ channel "chromium" を --disable-back-forward-cache なしで自分で立ち上げる。
//
// デモのサーバーを WCS_LOCAL=1（esm.run → packages/*/dist）でワーカーごとに 5700 + 10 × index のポートで立てる
// （4600–4900 / 5100 / 5200 / 5300–5540 は他の spec）。アプリは localhost、離れる先の別オリジンは 127.0.0.1。
const PORT = 5700 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const APP = `http://localhost:${PORT}`;
const OTHER = `http://127.0.0.1:${PORT}`;
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const TZ = "Asia/Tokyo";

let server: ChildProcess;

test.use({ timezoneId: TZ });

test.beforeAll(async () => {
  if (!existsSync(resolve(REPO_ROOT, "examples/shift-desk/node_modules/ws/package.json"))) {
    throw new Error("examples/shift-desk has no node_modules: cd examples/shift-desk && npm ci");
  }
  server = spawn(process.execPath, ["examples/shift-desk/server.js"], {
    cwd: REPO_ROOT,
    env: { ...process.env, WCS_HOST: "127.0.0.1,::1", WCS_LOCAL: "1", PORT: String(PORT), TZ },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // stderr は読み捨てる: 読まないパイプは詰まり、Windows ではそこでサーバーが止まる（パイプへの書き込みが待つ）
  server.stderr?.resume();
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error("shift-desk server did not start in 30s")), 30_000);
    server.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Demo server running")) { clearTimeout(timer); ready(); }
    });
    server.on("error", (err) => { clearTimeout(timer); fail(err); });
    server.on("exit", (code) => { clearTimeout(timer); fail(new Error(`shift-desk server exited with ${code}`)); });
  });
});

// 子プロセスが終わるまで待つ: 同じワーカーで次に立てるサーバーが同じポートを使う。
test.afterAll(async () => {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((done) => server.once("exit", done));
  server.kill();
  await exited;
});

test.beforeEach(async () => {
  await hook("/api/test/reset");
  await hook("/api/test/tick?ms=0");          // 新しいチケットは試験が自分で作る
  await hook("/api/test/ping?ms=20000");
  await hook("/api/test/token-ttl?ms=900000");
});

// --- helpers -------------------------------------------------------------------

async function hook(path: string): Promise<any> {
  const res = await fetch(APP + path, { method: "POST" });
  expect(res.status, path).toBe(200);
  return res.json();
}
type ServerState = {
  now: number; seq: number; open: number; openIds: number[]; today: { date: string; opened: number; closed: number; breached: number };
  connections: { streams: number; chats: number[] }; streams: { since: number | null; lastEventId: string | null }[];
  joins: { ticket: number; user: string }[]; tickets: Record<string, { claimedBy: string | null; status: string; messages: number }>;
};
const serverState = async (): Promise<ServerState> => (await fetch(`${APP}/api/test/state`)).json();
const serverTicket = async (id: number): Promise<{ messages: { from: string; text: string }[] }> => (await fetch(`${APP}/api/test/ticket?id=${id}`)).json();

/** state の読み取り（試験のための窓口。アプリのコードではない） */
async function readState<T>(page: Page, fn: (s: any) => T): Promise<T> {
  return page.evaluate(async (src) => {
    const el = document.querySelector("wcs-state") as any;
    let out: any;
    await el.createStateAsync("readonly", async (s: any) => { out = (0, eval)(`(${src})`)(s); });
    return out;
  }, fn.toString());
}
const queueIds = (page: Page) => readState(page, (s) => s.queue.map((t: any) => t.id) as number[]);
async function expectQueueEqualsServer(page: Page, timeout = 15_000): Promise<void> {
  await expect.poll(async () => {
    const [ids, st] = await Promise.all([queueIds(page), serverState()]);
    return [...ids].sort((a, b) => a - b).join(",") === [...st.openIds].sort((a, b) => a - b).join(",") ? "equal" : `page ${ids.length} / server ${st.open}`;
  }, { timeout }).toBe("equal");
}

/** いま出ているログインの画面から入る（文書は読み直さない） */
async function submitLogin(page: Page, user: string): Promise<void> {
  await page.locator("section.login input[name=user]").fill(user);
  await page.locator("section.login input[name=password]").fill("pw");
  await page.locator("section.login button[type=submit]").click();
}
async function logOut(page: Page): Promise<void> {
  await page.locator("button", { hasText: "Log out" }).click();
  await expect(page.locator("section.login")).toBeVisible();
}
async function login(page: Page, user = "ana"): Promise<void> {
  await page.goto(`${APP}/login`);
  await submitLogin(page, user);
  await expect(page.locator("section.queue tbody tr.row").first()).toBeVisible();
  await expect(page.locator(".conn")).toHaveText("Live");
  await expectQueueEqualsServer(page);
}
/** 状態の読み込みと束縛まで待つ（深いリンク・再読み込みのあと） */
async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => !!customElements.get("wcs-state") && !!customElements.get("wcs-router"));
  await page.evaluate(() => (document.querySelector("wcs-state") as any).connectedCallbackPromise);
}
async function openTicket(page: Page, id: number, query = ""): Promise<void> {
  await page.goto(`${APP}/tickets/${id}${query}`);
  await ready(page);
  await expect(page).toHaveTitle(new RegExp(`^#${id} `));
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
}
/** ルーターのナビゲーション（文書は読み直さない: パラメータだけの移動） */
async function navigate(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => (document.querySelector("wcs-router") as any).navigate(p), path);
}
/** ページの持つ DOM ノードの数（文書につながっていないもの・Attr も数える）。GC のあとで数える */
async function nodeCounter(page: Page): Promise<() => Promise<number>> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  return async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find((m) => m.name === "Nodes")!.value;
  };
}
const unexpected = (messages: string[], ...allow: RegExp[]) => messages.filter((m) => !allow.some((re) => re.test(m)));
const httpError = (status: number) => new RegExp(`Failed to load resource: the server responded with a status of ${status}`);

// --- tests -------------------------------------------------------------------

test("キューはスナップショットとストリームでサーバーと一致し、新しいチケットが届き、深いリンクの再読み込みでもログインが続く", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  await expectQueueEqualsServer(page);
  const before = (await serverState()).open;
  await hook("/api/test/burst?n=10");          // 2 件の作成と 8 件の更新
  await expectQueueEqualsServer(page);
  expect((await serverState()).open).toBe(before + 2);
  await expect(page.locator("section.queue h1 small")).toHaveText(`(${before + 2})`);

  const first = (await queueIds(page))[0];
  await page.locator("section.queue tbody tr.row").first().locator("a").click();
  await expect(page).toHaveURL(`${APP}/tickets/${first}`);
  await expect(page).toHaveTitle(new RegExp(`^#${first} .+ — Shift desk$`));
  await page.reload();
  await ready(page);
  await expect(page).toHaveURL(`${APP}/tickets/${first}`);
  await expect(page).toHaveTitle(new RegExp(`^#${first} `));
  await expect(page.locator(".conn")).toHaveText("Live");
  expect(errors).toEqual([]);
});

test("先に取られたチケットは 409 で誰が先かを示し、自分で取って閉じたチケットはキューから消える", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a, b] = await queueIds(page);
  await openTicket(page, a);
  await expect(page.locator("section.ticket .meta")).toContainText("unclaimed");
  // もう一人の担当者が一瞬先に取る。こちらの画面はまだ「unclaimed」のつもりで Claim を押す
  const carl = await (await fetch(`${APP}/api/login`, { method: "POST", body: JSON.stringify({ user: "carl", password: "pw" }) })).json();
  await fetch(`${APP}/api/tickets/${a}/claim`, { method: "POST", headers: { Authorization: `Bearer ${carl.token}` } });
  await page.locator("section.ticket button", { hasText: "Claim" }).click();
  await expect(page.locator("section.ticket .actions .error")).toHaveText("carl claimed it first.");
  await expect(page.locator("section.ticket .meta")).toContainText("claimed by carl");   // ストリームが画面を追いつかせる

  await navigate(page, `/tickets/${b}`);
  await expect(page).toHaveTitle(new RegExp(`^#${b} `));
  await page.locator("section.ticket button", { hasText: "Claim" }).click();
  await expect(page.locator("section.ticket .meta")).toContainText("claimed by you");
  await page.locator("section.ticket button", { hasText: "Close ticket" }).click();
  await expect(page.locator("section.ticket .meta")).toContainText("closed");
  await navigate(page, "/");
  await expectQueueEqualsServer(page);
  expect(await queueIds(page)).not.toContain(b);
  expect(unexpected(errors, httpError(409))).toEqual([]);
});

test("パラメータだけのナビゲーションは新しいチケットのチャットにだけ入り、前のチケットの発言は混ざらない", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a, b] = await queueIds(page);
  await openTicket(page, a);
  const joinsBefore = (await serverState()).joins.length;

  await navigate(page, `/tickets/${b}`);
  await expect(page).toHaveTitle(new RegExp(`^#${b} `));
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
  await expect.poll(async () => (await serverState()).connections.chats).toEqual([b]);
  // 移動のあとの参加は B だけ: 前のチケット A のチャットに入り直してから閉じることはない
  expect((await serverState()).joins.slice(joinsBefore).map((j) => j.ticket)).toEqual([b]);

  await hook(`/api/test/customer?ticket=${a}&text=${encodeURIComponent("written in A's chat")}`);
  await hook(`/api/test/customer?ticket=${b}&text=${encodeURIComponent("written in B's chat")}`);
  await expect(page.locator("section.ticket .chat")).toContainText("written in B's chat");
  await expect(page.locator("section.ticket .chat")).not.toContainText("written in A's chat");
  expect(errors).toEqual([]);
});

test("stale-after: 閉じられずに途絶えた接続を、ストリームもチャットも数秒で開き直し、キューが追いつく", async ({ page }) => {
  const errors = collectErrors(page);
  await hook("/api/test/tick?ms=500");          // 0.5 秒ごとのチケットと ping: 2.5 秒の沈黙は途絶えた接続
  await hook("/api/test/ping?ms=500");
  await login(page);
  const [a] = await queueIds(page);
  await openTicket(page, a, "?stale=2500");
  await expect(page.locator(".conn")).toHaveText("Live");
  const opened = (await serverState()).streams.at(-1)!.since!;          // スナップショットの位置
  await expect.poll(() => readState(page, (s) => s.seq)).toBeGreaterThan(opened + 2);   // その後のイベントが届く
  const streamsBefore = (await serverState()).streams.length;
  const joinsBefore = (await serverState()).joins.length;

  await hook("/api/test/blackhole");            // サーバーは書くのをやめ、接続は閉じない（スリープ、NAT、プロキシ）
  const silentFrom = (await serverState()).seq;
  await hook("/api/test/burst?n=10");           // 途絶えたストリームには届かないイベント
  await expect.poll(async () => (await serverState()).connections.streams, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => (await serverState()).connections.chats, { timeout: 15_000 }).toEqual([a]);
  const st = await serverState();
  expect(st.streams.length).toBeGreaterThan(streamsBefore);
  expect(st.joins.length).toBeGreaterThan(joinsBefore);
  // 開き直したストリームは、スナップショットの位置ではなくページが最後に適用した位置から尋ねる（新しい EventSource は
  // Last-Event-ID を送らない）: 途絶えたあとのイベントは送り直され、その前のものは送り直されない
  expect(st.streams.at(-1)!.since).toBeGreaterThan(opened + 2);
  expect(st.streams.at(-1)!.since).toBeLessThanOrEqual(silentFrom);
  await expectQueueEqualsServer(page);
  await expect.poll(() => readState(page, (s) => s.seq)).toBe((await serverState()).seq);
  await expect(page.locator(".conn")).toHaveText("Live");
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
  expect(errors).toEqual([]);
});

test("スリープのあと（時計の空白）: ログインは求められず、トークンは更新され、キューが追いつき、通知は 1 件にまとまる", async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: TZ, permissions: ["notifications"] });
  // 隠れたタブ（ヘッドレスでは作れない）と、作られた通知の記録
  await context.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get() { return hidden ? "hidden" : "visible"; } });
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get() { return hidden; } });
    (window as any).__setHidden = (h: boolean) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); };
    (window as any).__notifications = [];
    const Real = window.Notification;
    window.Notification = new Proxy(Real, {
      construct(target, args) { (window as any).__notifications.push(args[0]); return Reflect.construct(target, args); },
    });
  });
  const page = await context.newPage();
  const errors = collectErrors(page);
  await page.clock.install({ time: (await serverState()).now });
  await hook("/api/test/tick?ms=20000");       // 20 秒ごとに 1 件: 1 時間で 180 件
  await login(page);
  const enable = page.locator("button", { hasText: "Enable notifications" });
  if (await enable.isVisible()) await enable.click();
  await expect.poll(() => readState(page, (s) => s.notifyPermission)).toBe("granted");
  await page.evaluate(() => (window as any).__setHidden(true));

  // 蓋が閉じる: ページのタイマーは 1 時間止まり、接続は閉じられないまま途絶え、トークンは切れる
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
  await hook("/api/test/blackhole");
  await hook("/api/test/time?add=3600000");
  // 蓋が開く: 期限の来たタイマーが一度ずつ走る
  await page.clock.fastForward(3_600_000);
  await page.clock.resume();
  await hook(`/api/test/time?at=${await page.evaluate(() => Date.now())}`);

  await expectQueueEqualsServer(page, 20_000);
  await expect(page).toHaveURL(`${APP}/`);                         // ログインは求められない
  await expect(page.locator(".conn")).toHaveText("Live");
  // 眠っていたあいだの 180 件は、1 件ずつ知らせず「N new urgent tickets」にまとめる
  const notes = await page.evaluate(() => (window as any).__notifications as string[]);
  expect(notes.length).toBeGreaterThanOrEqual(1);
  expect(notes.length).toBeLessThanOrEqual(2);
  for (const n of notes) expect(n).toMatch(/^\d+ new urgent tickets?$/);
  // トークンは更新された。眠りのあいだに期限の来たタイマー（毎分の統計）は、起き上がりの処理が更新を待つあいだに
  // 古いトークンで走って 401 を受けることがある — それは更新のあとでやり直される
  expect(await readState(page, (s) => s["session.expiresAt"])).toBeGreaterThan((await serverState()).now);
  await expect(page.locator(".today .muted")).toHaveText("");
  expect(unexpected(errors, httpError(401))).toEqual([]);
  await context.close();
});

test("サーバーが 502 を返すあいだ、ストリームを開き直す間隔は延び、つながると最初の間隔から数え直す", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = collectErrors(page);
  // 開いた時刻はページの中で取る: setTimeout は早くは鳴らないので、間隔の下限は機械が混んでいても崩れない
  await page.addInitScript(() => {
    const opened: number[] = ((window as any).__streams = []);
    window.EventSource = new Proxy(window.EventSource, {
      construct(target, args) { opened.push(performance.now()); return Reflect.construct(target, args); },
    });
  });
  const opened = () => page.evaluate(() => (window as any).__streams.slice() as number[]);
  const gaveUp = () => readState(page, (s) => s.sseErrorInfo?.recoverable === false);
  const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]);
  await login(page);

  // 落ちた接続はまずブラウザが自分で開き直し（3 秒後）、502 で諦める。その先を開き直すのはページ
  let before = (await opened()).length;
  await hook("/api/test/restart?ms=600000");
  await expect.poll(async () => (await opened()).length, { timeout: 20_000 }).toBe(before + 3);
  const [second, third] = gaps((await opened()).slice(before));
  expect(second).toBeGreaterThan(1_900);       // 1 秒、2 秒、4 秒 … 毎秒ではない
  expect(third).toBeGreaterThan(3_900);
  await expect(page.locator(".conn")).toHaveText("Reconnecting…");

  // 次の開き直し（8 秒後）を待つあいだにサーバーが戻り、起き上がりの処理が先に開く: 待っていた分は取りやめる
  await expect.poll(gaveUp).toBe(true);
  await hook("/api/test/restart?ms=0");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(".conn")).toHaveText("Live");
  before = (await opened()).length;
  await page.waitForTimeout(8_500);
  expect((await opened()).length).toBe(before);

  // つながったので、次に落ちたときは 1 秒から
  await hook("/api/test/restart?ms=600000");
  await expect.poll(gaveUp, { timeout: 20_000 }).toBe(true);
  const from = await page.evaluate(() => performance.now());
  await expect.poll(async () => (await opened()).length, { timeout: 20_000 }).toBe(before + 1);
  expect((await opened()).at(-1)! - from).toBeLessThan(4_000);
  expect(unexpected(errors, httpError(502), /ERR_INCOMPLETE_CHUNKED_ENCODING/, /ERR_CONNECTION_RESET/)).toEqual([]);
});

test("ログアウトのあとに届いた 401 は、次のログインのトークンの更新を止めない", async ({ page }) => {
  const errors = collectErrors(page);
  let late: (() => void) | null = null;
  let hold = true;
  await page.route("**/api/tickets?*", async (route) => {
    if (!hold) return route.continue();
    hold = false;
    await new Promise<void>((answer) => { late = answer; });
    await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"expired"}' });
  });
  await page.goto(`${APP}/login`);
  await submitLogin(page, "ana");
  await expect(page).toHaveURL(`${APP}/`);
  await expect.poll(() => late !== null).toBe(true);
  await logOut(page);
  const answered = page.waitForResponse((r) => r.url().includes("/api/tickets?") && r.status() === 401);
  late!();
  await answered;

  await submitLogin(page, "ana");
  await expect(page.locator(".conn")).toHaveText("Live");
  // トークンが切れ、接続も落ちる: ストリームはトークンを更新してからでないと開かない
  await hook("/api/test/expire");
  await hook("/api/test/drop");
  await expect.poll(async () => (await serverState()).connections.streams, { timeout: 15_000 }).toBe(1);
  await expect(page.locator(".conn")).toHaveText("Live");
  expect(unexpected(errors, httpError(401), /ERR_INCOMPLETE_CHUNKED_ENCODING/, /ERR_CONNECTION_RESET/)).toEqual([]);
});

test("更新の返事を待つあいだにログアウトして別の人がログインしても、トークンはその人のまま", async ({ page }) => {
  const errors = collectErrors(page);
  let late: (() => void) | null = null;
  await page.route("**/api/refresh", async (route) => {
    const answer = await route.fetch();                       // ana のトークンは更新された。返事だけが遅れる
    await new Promise<void>((go) => { late = go; });
    await route.fulfill({ response: answer });
  });
  await login(page, "ana");
  await hook("/api/test/expire");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));   // 期限はページから見えない: 401 が更新を起こす
  await expect.poll(() => late !== null).toBe(true);
  await logOut(page);
  await submitLogin(page, "ben");
  await expect(page.locator(".conn")).toHaveText("Live");
  const token = await readState(page, (s) => s.token as string);

  const answered = page.waitForResponse("**/api/refresh");
  late!();
  await answered;
  const [a] = await queueIds(page);
  await navigate(page, `/tickets/${a}`);
  await expect(page).toHaveTitle(new RegExp(`^#${a} `));
  await page.locator("section.ticket button", { hasText: "Claim" }).click();
  await expect(page.locator("section.ticket .meta")).toContainText("claimed by");
  expect((await serverState()).tickets[a].claimedBy).toBe("ben");
  expect(await readState(page, (s) => s.token as string)).toBe(token);
  expect(unexpected(errors, httpError(401))).toEqual([]);
});

/** チケットの読み込みを遅らせる: サーバーはすぐに答え、返事は arrives() まで届かない。発言はそのあいだに届く */
async function slowTicket(page: Page, id: number) {
  let late: (() => void) | null = null;
  const held = () => expect.poll(() => late !== null, { timeout: 15_000 }).toBe(true);
  return {
    held,
    async start() {
      await page.route(`**/api/tickets/${id}`, async (route) => {
        const answer = await route.fetch();
        await new Promise<void>((go) => { late = go; });
        await route.fulfill({ response: answer });
      });
    },
    async arrives() {
      const answered = page.waitForResponse(`**/api/tickets/${id}`);
      late!();
      late = null;
      await (await answered).finished();
    },
  };
}
async function customerSays(page: Page, id: number, text: string): Promise<void> {
  await expect.poll(async () => (await serverState()).connections.chats).toEqual([id]);
  const before = (await serverTicket(id)).messages.length;
  await hook(`/api/test/customer?ticket=${id}&text=${encodeURIComponent(text)}`);
  await expect.poll(async () => (await serverTicket(id)).messages.length).toBe(before + 1);
  // チャットで送ってからストリームへ流す: ストリームが追いついたら、チャットの発言も届いている
  await expect.poll(async () => await readState(page, (s) => s.seq) === (await serverState()).seq).toBe(true);
}

test("チケットを開いて読み込むあいだに届いた発言も、会話に出る", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a] = await queueIds(page);
  const load = await slowTicket(page, a);
  await load.start();
  await navigate(page, `/tickets/${a}`);
  await load.held();
  await customerSays(page, a, "While it was loading");
  await load.arrives();
  const said = page.locator("section.ticket .chat li");
  await expect(said).toHaveCount((await serverTicket(a)).messages.length);
  await expect(said.last()).toContainText("While it was loading");
  expect(errors).toEqual([]);
});

test("チャットがつなぎ直してチケットを読み直すあいだに届いた発言は、読み直しのあとも残る", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a] = await queueIds(page);
  await openTicket(page, a);
  const load = await slowTicket(page, a);
  await load.start();
  // 落ちているあいだの発言は読み直しだけが持ち、読み直すあいだの発言はチャットだけが持つ
  await hook("/api/test/restart?ms=600000");
  await hook(`/api/test/customer?ticket=${a}&text=${encodeURIComponent("While the line was down")}`);
  await expect.poll(async () => (await serverTicket(a)).messages.length).toBe(2);
  await hook("/api/test/restart?ms=0");
  await load.held();
  await customerSays(page, a, "While it was loading again");
  const said = page.locator("section.ticket .chat li p");
  await expect(said.last()).toHaveText("While it was loading again");
  await load.arrives();
  await expect(said.filter({ hasText: "While the line was down" })).toHaveCount(1);      // 読み直したものが画面に出た
  expect(await said.allTextContents()).toEqual((await serverTicket(a)).messages.map((m) => m.text));
  expect(unexpected(errors, httpError(502), /ERR_INCOMPLETE_CHUNKED_ENCODING/, /ERR_CONNECTION_RESET/, /WebSocket connection to .* failed/)).toEqual([]);
});

test("今日の数は地元の真夜中にゼロから数え直し、見出しの日付が変わる", async ({ page }) => {
  const errors = collectErrors(page);
  await hook(`/api/test/reset?at=${Date.parse("2026-10-26T23:58:30+09:00")}`);
  await hook("/api/test/tick?ms=20000");
  await page.clock.install({ time: (await serverState()).now });
  await login(page);
  const opened = page.locator(".today b").first();
  await expect.poll(async () => Number(await opened.textContent())).toBeGreaterThanOrEqual(25);
  await expect(page.locator(".today")).toContainText("Oct 26, 2026");
  // 2 分を 10 秒ずつ進め、サーバーの時計をページに揃える
  for (let i = 0; i < 12; i++) {
    await page.clock.runFor(10_000);
    await hook(`/api/test/time?at=${await page.evaluate(() => Date.now())}`);
  }
  await expect(page.locator(".today")).toContainText("Oct 27, 2026");
  const server = (await serverState()).today;
  expect(server.date).toBe("2026-10-27");
  await expect.poll(async () => Number(await opened.textContent())).toBeLessThan(10);
  expect(Number(await opened.textContent())).toBeLessThanOrEqual(server.opened);
  expect(errors).toEqual([]);
});

test("下書きはチケットごとに残る: 別のチケットには混ざらず、再読み込みのあとも戻る", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a, b] = await queueIds(page);
  const box = page.locator("section.ticket textarea");
  await openTicket(page, a);
  await box.fill("Draft for A");
  await navigate(page, `/tickets/${b}`);
  await expect(page).toHaveTitle(new RegExp(`^#${b} `));
  await expect(box).toHaveValue("");
  await box.fill("Draft for B");
  await page.goBack();
  await expect(page).toHaveTitle(new RegExp(`^#${a} `));
  await expect(box).toHaveValue("Draft for A");
  await page.reload();
  await ready(page);
  await expect(box).toHaveValue("Draft for A");
  await navigate(page, `/tickets/${b}`);
  await expect(page).toHaveTitle(new RegExp(`^#${b} `));
  await expect(box).toHaveValue("Draft for B");
  expect(errors).toEqual([]);
});

test("オフラインで書いた返信は送信待ちに並び、つながると一度ずつ届く", async ({ page, context }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a] = await queueIds(page);
  await openTicket(page, a);
  await context.setOffline(true);
  await expect(page.locator(".banner.offline")).toBeVisible();
  for (const text of ["Offline reply one", "Offline reply two"]) {
    await page.locator("section.ticket textarea").fill(text);
    await page.locator("section.ticket button", { hasText: "Send reply" }).click();
  }
  await expect(page.locator("section.ticket .outbox li")).toHaveCount(2);
  await context.setOffline(false);
  await expect(page.locator("section.ticket .outbox li")).toHaveCount(0);
  await expect.poll(async () => (await serverTicket(a)).messages.filter((m) => m.text.startsWith("Offline reply")).map((m) => m.text))
    .toEqual(["Offline reply one", "Offline reply two"]);
  await expect(page.locator("section.ticket .chat")).toContainText("Offline reply two");
  expect(unexpected(errors, /ERR_INTERNET_DISCONNECTED/, /WebSocket connection to .* failed/)).toEqual([]);
});

test("リフレッシュが拒まれたら、書きかけと送信待ちを残してログインへ。ログインし直すとチケットへ戻り、送信待ちは一度ずつ届く", async ({ page, context }) => {
  const errors = collectErrors(page);
  await login(page);
  const [a] = await queueIds(page);
  await openTicket(page, a);
  await context.setOffline(true);
  for (const text of ["Queued one", "Queued two"]) {
    await page.locator("section.ticket textarea").fill(text);
    await page.locator("section.ticket button", { hasText: "Send reply" }).click();
  }
  await page.locator("section.ticket textarea").fill("Half a reply, being writ");
  await hook("/api/test/revoke");
  await hook("/api/test/expire");
  await context.setOffline(false);

  await expect(page).toHaveURL(`${APP}/login?next=${encodeURIComponent(`/tickets/${a}`)}`);
  await expect(page.locator("section.login .error")).toHaveText("Your session ended. Log in again — your drafts are kept.");
  await page.locator("section.login input[name=user]").fill("ana");
  await page.locator("section.login input[name=password]").fill("pw");
  await page.locator("section.login button[type=submit]").click();
  await expect(page).toHaveURL(`${APP}/tickets/${a}`);
  await expect(page.locator("section.ticket textarea")).toHaveValue("Half a reply, being writ");
  await expect.poll(async () => (await serverTicket(a)).messages.filter((m) => m.text.startsWith("Queued")).map((m) => m.text))
    .toEqual(["Queued one", "Queued two"]);
  expect(unexpected(errors, httpError(401), /ERR_INTERNET_DISCONNECTED/, /WebSocket connection to .* failed/)).toEqual([]);
});

test("送信待ちと下書きは書いた人のもの: 次にログインした人の名前では送られず、入力欄にも出ず、本人が戻ると続きから", async ({ page, context }) => {
  const errors = collectErrors(page);
  const box = page.locator("section.ticket textarea");
  const waiting = page.locator("section.ticket .outbox li");
  await login(page, "ana");
  const [a] = await queueIds(page);
  await openTicket(page, a);
  await context.setOffline(true);
  await expect(page.locator(".banner.offline")).toBeVisible();
  await box.fill("Queued by ana");
  await page.locator("section.ticket button", { hasText: "Send reply" }).click();
  await expect(waiting).toHaveCount(1);
  await box.fill("Half a reply by ana");
  await logOut(page);
  await context.setOffline(false);

  await submitLogin(page, "ben");
  await expect(page.locator(".conn")).toHaveText("Live");
  await expect(page.locator(".banner.info")).toBeHidden();
  await navigate(page, `/tickets/${a}`);
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
  await expect(box).toHaveValue("");
  await expect(waiting).toHaveCount(0);
  await box.fill("Sent by ben");
  await page.locator("section.ticket button", { hasText: "Send reply" }).click();
  await expect(page.locator("section.ticket .chat")).toContainText("Sent by ben");
  await box.fill("Half a reply by ben");
  await logOut(page);

  await submitLogin(page, "ana ");             // サーバーは前後の空白を除いた名前を受ける: ページにとっても同じ人
  const byOperators = async () => (await serverTicket(a)).messages.filter((m) => m.from !== "customer").map((m) => `${m.from}: ${m.text}`);
  await expect.poll(byOperators).toEqual(["ben: Sent by ben", "ana: Queued by ana"]);
  await navigate(page, `/tickets/${a}`);
  await expect(box).toHaveValue("Half a reply by ana");
  await expect(waiting).toHaveCount(0);
  expect(unexpected(errors, /ERR_INTERNET_DISCONNECTED/, /WebSocket connection to .* failed/)).toEqual([]);
});

test("送信待ちを送る途中で別の人がログインしたら、残りは本人が戻るまで送られない", async ({ page, context }) => {
  const errors = collectErrors(page);
  await login(page, "ana");
  const [a] = await queueIds(page);
  await openTicket(page, a);
  let late: (() => void) | null = null;
  await page.route(`**/api/tickets/${a}/replies`, async (route) => {
    if (late) return route.continue();
    const answer = await route.fetch();
    await new Promise<void>((go) => { late = go; });
    await route.fulfill({ response: answer });
  });
  await context.setOffline(true);
  await expect(page.locator(".banner.offline")).toBeVisible();
  for (const text of ["Queued one", "Queued two"]) {
    await page.locator("section.ticket textarea").fill(text);
    await page.locator("section.ticket button", { hasText: "Send reply" }).click();
  }
  await context.setOffline(false);
  await expect.poll(() => late !== null, { timeout: 15_000 }).toBe(true);      // 一つ目の答えを待っている
  await logOut(page);
  await submitLogin(page, "ben");
  await expect(page.locator(".conn")).toHaveText("Live");
  late!();
  await expect.poll(() => readState(page, (s) => s.flushing)).toBe(false);
  await logOut(page);
  await submitLogin(page, "ana");
  await expect.poll(async () => (await serverTicket(a)).messages.filter((m) => m.text.startsWith("Queued")).map((m) => `${m.from}: ${m.text}`))
    .toEqual(["ana: Queued one", "ana: Queued two"]);
  expect(unexpected(errors, /ERR_INTERNET_DISCONNECTED/, /WebSocket connection to .* failed/)).toEqual([]);
});

test("返信の答えを待つあいだに別の人がログインしても、その返信は書いた人のもの", async ({ page }) => {
  const errors = collectErrors(page);
  const box = page.locator("section.ticket textarea");
  await login(page, "ana");
  const [a] = await queueIds(page);
  await openTicket(page, a);
  // ana のトークンは切れている。その答え（401）だけが遅れる
  let late: (() => void) | null = null;
  await page.route(`**/api/tickets/${a}/replies`, async (route) => {
    if (late) return route.continue();
    const answer = await route.fetch();
    await new Promise<void>((go) => { late = go; });
    await route.fulfill({ response: answer });
  });
  await hook("/api/test/expire");
  await box.fill("Written by ana");
  await page.locator("section.ticket button", { hasText: "Send reply" }).click();
  await expect.poll(() => late !== null).toBe(true);
  await logOut(page);
  await submitLogin(page, "ben");
  await expect(page.locator(".conn")).toHaveText("Live");
  await navigate(page, `/tickets/${a}`);
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
  await box.fill("Half a reply by ben");
  const answered = page.waitForResponse((r) => r.url().endsWith("/replies") && r.status() === 401);
  late!();
  await answered;
  await expect.poll(() => readState(page, (s) => s.sending)).toBe(false);
  await expect(box).toHaveValue("Half a reply by ben");          // ana への答えは ben の下書きを消さない
  await logOut(page);

  await submitLogin(page, "ana");
  await expect.poll(async () => (await serverTicket(a)).messages.filter((m) => m.text === "Written by ana").map((m) => m.from)).toEqual(["ana"]);
  expect(unexpected(errors, httpError(401))).toEqual([]);
});

test("チケットを 100 回開いても DOM ノードは増えず、タイトルはそのチケットのもの", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await login(page);
  const ids = await queueIds(page);
  const nodes = await nodeCounter(page);
  // キューから開き、次のチケットへパラメータだけで移り、キューへ戻る（ルートの入れ替えとパラメータの移動の両方）
  const visit = async (i: number) => {
    const id = ids[i % ids.length];
    const next = ids[(i + 1) % ids.length];
    await navigate(page, `/tickets/${id}`);
    await expect(page).toHaveTitle(new RegExp(`^#${id} `));
    await navigate(page, `/tickets/${next}`);
    await expect(page).toHaveTitle(new RegExp(`^#${next} `));
    await navigate(page, "/");
    await expect(page).toHaveTitle("Queue — Shift desk");
  };
  for (let i = 0; i < 20; i++) await visit(i);
  const warm = await nodes();
  for (let i = 20; i < 120; i++) await visit(i);
  // 4.7.0 では束縛した <wcs-head><title> がタイトルの書き換えごとにノードを残した（この 100 往復で +400）。4.8.0 は 0。
  // 離れたばかりのチケットの 1 画面ぶん（+68）は、直後の GC ではまだ片づいていないことがあり、次に数えると無い。
  // 漏れたノードは残り続けるので、落ち着くまで数え直す
  await expect.poll(async () => (await nodes()) - warm).toBeLessThan(60);
  expect(errors).toEqual([]);
});

test("ページの準備から 5 秒後の点検は DOM ノードを残さない", async ({ page }) => {
  // diagnostics は準備の 5 秒後に 1 度、ページの要素を見て回る。4.30.0〜4.34.0 はそこで el.attributes を反復し、
  // ブラウザが属性ごとに Attr ノードを作って要素が生きている間持ち続けた（このページで +226）。上の試験は、
  // 点検が 2 回の計測の間に来たとき（機械が混んでいるとき）だけそれを数えて落ちた。ここでは時計を止めて、必ず間に置く
  const errors = collectErrors(page);
  const now = (await serverState()).now;
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1);
  await login(page);
  const nodes = await nodeCounter(page);
  const before = await nodes();
  await page.clock.runFor(6_000);
  const after = await nodes();
  expect(after - before).toBeLessThan(20);
  expect(errors).toEqual([]);
});

test("別のサイトから Back で戻ると bfcache から復元され、チャットはつなぎ直され、キューは追いつく", async ({ playwright }) => {
  // headless shell は bfcache から復元しない。Playwright が付ける --disable-back-forward-cache も外す
  const browser = await playwright.chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
  try {
    const context = await browser.newContext({ timezoneId: TZ });
    await context.addInitScript(() => {
      window.addEventListener("pageshow", (e) => sessionStorage.setItem("__persisted", String(e.persisted)));
    });
    const page = await context.newPage();
    const errors = collectErrors(page);
    await login(page);
    const [a] = await queueIds(page);
    await navigate(page, `/tickets/${a}`);
    await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
    await hook("/api/test/tick?ms=1000");      // 離れているあいだにチケットが来る
    const joinsBefore = (await serverState()).joins.length;

    await page.goto(`${OTHER}/elsewhere`);
    await expect.poll(async () => (await serverState()).connections.chats).toEqual([]);   // pagehide で閉じた
    await page.waitForTimeout(3000);
    await page.goBack({ waitUntil: "commit" });

    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("__persisted"))).toBe("true");
    await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
    await expect.poll(async () => (await serverState()).connections.chats).toEqual([a]);
    expect((await serverState()).joins.length).toBeGreaterThan(joinsBefore);
    await expectQueueEqualsServer(page);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("二つのタブ: もう一方のタブが開いているチケットがキューに示され、そのタブを閉じると消える", async ({ page, context }) => {
  const errors = collectErrors(page);
  await login(page);
  const [, b] = await queueIds(page);
  const other = await context.newPage();
  await openTicket(other, b);
  const row = page.locator("section.queue tbody tr.row", { has: page.locator(`td:first-child:text-is("${b}")`) });
  await expect(row.locator(".tabs-here")).toHaveText("(open in another tab)");
  await expect(page.locator("section.queue .prefs")).toContainText("1 other tab open");
  await other.close({ runBeforeUnload: true });
  await expect(row.locator(".tabs-here")).toHaveText("");
  await expect(page.locator("section.queue .prefs")).toContainText("no other tab");
  expect(errors).toEqual([]);
});

test("ログインは表にある利用者とそのパスワードの組でだけ通る: 空の本体・知らない名前・パスワード無し・継承されたキーは 401", async () => {
  const login = async (body: object) =>
    (await fetch(`${APP}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status;
  for (const body of [{}, { user: "mallory" }, { user: "ana" }, { user: "ana", password: "nope" }, { user: "constructor" }, { user: "__proto__" }]) {
    expect(await login(body), JSON.stringify(body)).toBe(401);
  }
  expect(await login({ user: "ana", password: "pw" })).toBe(200);
});
