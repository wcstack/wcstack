/**
 * ページの時計。ふだんは実時間で進み、頼まれた分だけ先へ進む。タイマーの順・引数・入れ子・例外と Date は、
 * Chromium の記録(fixtures/clock)と同じ。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installClock, realNow, type PageClock } from "../src/clock";
import type { PageHost } from "../src/host";
// @ts-expect-error — plain JavaScript: the same scenarios run in a real browser (fixtures/clock/record.mjs)
import { HELPERS, LASTS, SCENARIOS } from "./fixtures/clock/scenarios.js";
import { copySite, reopeningHost, type Site } from "./site";

describe("ページのホストで", () => {
  let site: Site;
  let host: PageHost;

  beforeAll(async () => {
    site = copySite();
    host = await reopeningHost({ root: site.root, stderr: () => undefined });
  });

  afterAll(async () => {
    await host.close();
    site.remove();
  });

  const open = (body: string, head = "") => {
    writeFileSync(join(site.root, "page.html"), `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`);
    return host.open("page.html", { url: "/page" });
  };
  const state = (code: string): string => `<wcs-state><script type="module">export default { ${code} };</script></wcs-state>`;
  const logged = (): unknown => JSON.parse(JSON.stringify((window as unknown as { logged: unknown[] }).logged));
  const urls = (): string[] => host.takeRequests().map(({ url }) => url);

  describe("タイマーと日付は、Chromium の記録と同じ", () => {
    const recorded = JSON.parse(readFileSync(new URL("./fixtures/clock/chromium.json", import.meta.url), "utf8")) as Record<string, unknown>;

    it.each(Object.keys(SCENARIOS as object))("%s: 一度に進めて", async (name) => {
      await open(`<script>{ ${SCENARIOS[name]} }</script>`, `<script>${HELPERS}</script>`);
      expect(await host.pass(LASTS)).toMatchObject({ passed: expect.any(Number) });
      expect(logged()).toEqual(recorded[name]);
    });

    it.each(["order", "interval", "clearedByAnother", "promisesBetween"])("%s: 実時間で待って", async (name) => {
      await open(`<script>{ ${SCENARIOS[name]} }</script>`, `<script>${HELPERS}</script>`);
      await delay(LASTS);
      const times = (trace: unknown): unknown => (JSON.parse(JSON.stringify(trace)) as unknown[][]).map((one) => one.filter((value) => typeof value !== "number"));
      // (混んだ機械では遅れて鳴る: 何がどの順で鳴ったかだけを見る)
      expect(times(logged())).toEqual(times(recorded[name]));
    });
  });

  it("debounce・タイマー・つなぎ直しが、待たずに起きる。新しい要求で止まり、残りを伝える", async () => {
    await open(`${state(`text: "", calm: "", tick: 0, live: false, get url() { return this.calm ? "/api/search?q=" + this.calm : null; }, found: null`)}
      <input data-wcs="value: text">
      <wcs-debounce wait="300" data-wcs="source: text; value: calm"></wcs-debounce>
      <wcs-timer interval="1000" data-wcs="tick: tick"></wcs-timer>
      <wcs-fetch data-wcs="url: url; value: found"></wcs-fetch>
      <wcs-sse url="/events" data-wcs="connected: live"></wcs-sse>`);
    const [{ id }] = host.takeRequests();
    await host.respond(id);
    const started = realNow();
    expect(await host.pass(10_000)).toMatchObject({ passed: 10_000 });
    // (実時間もそのあいだに進む)
    expect(host.read("tick")).toBeGreaterThanOrEqual(10);
    expect(host.read("tick")).toBeLessThanOrEqual(13);
    expect(urls()).toEqual([]);

    // 打ってから 300 ms: 検索が出たところで止まる
    await host.fire("input", "input", { value: "pen" });
    const searched = await host.pass(5000);
    expect(searched).toMatchObject({ stopped: "request" });
    expect(searched.passed).toBeLessThanOrEqual(400);
    expect(searched.passed + (searched.left as number)).toBe(5000);
    const [search] = host.takeRequests();
    expect(search.url).toBe("/api/search?q=pen");

    // 待たせたまま進められる: 伝えた要求では止まらない
    expect(await host.pass(2000)).toMatchObject({ passed: 2000 });
    await host.respond(search.id, { body: ["pen"] });
    expect(host.read("found")).toEqual(["pen"]);

    // 切れたストリームは 3 秒後につなぎ直す
    await host.send(id, { close: true });
    expect(urls()).toEqual([]);
    expect(await host.pass(2900)).not.toHaveProperty("stopped");
    const again = await host.pass(1000);
    expect(again).toMatchObject({ stopped: "request" });
    expect(again.passed).toBeLessThanOrEqual(110);
    expect(urls()).toEqual(["/events"]);
    expect(realNow() - started).toBeLessThan(5000);
  });

  it("まだ伝えていない要求があれば 1 ms も進まない。through なら要求があっても進む", async () => {
    await open(state(`n: 0, poll() { setInterval(() => { this.n = this.n + 1; fetch("/api/poll?n=" + this.n); }, 60000); fetch("/api/first"); }`));
    await host.call("poll");
    expect(await host.pass(1000)).toMatchObject({ passed: expect.any(Number), stopped: "request" });
    expect(urls()).toEqual(["/api/first"]);
    expect(await host.pass(15 * 60_000)).toMatchObject({ stopped: "request" });
    expect(host.read("n")).toBe(1);
    urls();
    expect(await host.pass(14 * 60_000, true)).toMatchObject({ passed: 14 * 60_000 });
    expect(host.read("n")).toBe(15);
    expect(urls()).toContain("/api/poll?n=15");
  });

  it("ページの now は日付と時差で読める。真夜中を越えられる", async () => {
    await open(state(`day: new Date().toDateString(), $connectedCallback() { setInterval(() => { this.day = new Date().toDateString(); }, 1000); }`));
    const before = new Date();
    const { now } = await host.pass(86_400_000 / 24 * 24 + 1000, false);
    expect(now).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/);
    expect(Math.abs(new Date(now).getTime() - before.getTime() - 86_401_000)).toBeLessThan(10_000);
    expect(host.read("day")).toBe(new Date(now).toDateString());
    expect(Math.round((host.ahead) / 1000)).toBeGreaterThan(86_300);
  }, 30_000);

  it("タイマーを待っているメソッドは、時間を進めると返る", async () => {
    await open(state(`async later() { await new Promise((done) => { setTimeout(done, 20000); }); return "done"; }`));
    expect(await host.call("later")).toEqual({ pending: true });
    expect(host.takeReturned()).toEqual([]);
    await host.pass(20_000);
    expect(host.takeReturned()).toEqual([{ method: "later", result: "done" }]);
  }, 20_000);

  it("ほかのページへ行こうとしたところで止まる", async () => {
    await open(`<script>setTimeout(() => { location.href = "/login"; }, 930000); setInterval(() => { window.n = (window.n ?? 0) + 1; }, 60000);</script>`);
    expect(await host.pass(3_600_000)).toMatchObject({ stopped: "leaves", passed: expect.any(Number) });
    expect((window as unknown as { n: number }).n).toBe(15);
    expect(host.takeWhereabouts()).toEqual({ leaves: "/login" });
  });

  it("動かすものが多すぎれば、途中で止まって残りを伝える", async () => {
    await open(`<script>setInterval(() => { const from = performance.now(); while (performance.now() - from < 20); }, 25);</script>`);
    const passed = await host.pass(86_400_000);
    expect(passed).toMatchObject({ stopped: "limit" });
    expect(passed.passed + (passed.left as number)).toBe(86_400_000);
    expect(passed.passed).toBeGreaterThan(1000);
  }, 20_000);

  it("ms は 1 から 1 年までの整数", async () => {
    await open("<p>still</p>");
    for (const ms of [0, -1, 1.5, "5", NaN, 366 * 86_400_000]) await expect(host.pass(ms as number)).rejects.toThrow(`"ms" must be a whole number of ms`);
    expect(await host.pass(1)).toMatchObject({ passed: expect.any(Number) });
  });
});

describe("時計だけで", () => {
  let clock: PageClock;
  const thrown: unknown[] = [];
  const there = {};
  const turn = { stop: () => null, limit: 1000 };

  beforeEach(() => {
    thrown.length = 0;
    clock = installClock(there, (error) => { thrown.push(error); });
  });

  afterEach(() => {
    clock.restore();
  });

  it("外すと、Node のタイマーと Date に戻り、残りのタイマーは鳴らない", async () => {
    const { setTimeout: pages, Date: PageDate } = globalThis;
    let rang = false;
    setTimeout(() => { rang = true; }, 5);
    clock.ahead = 3_600_000;
    expect(Date.now() - realNow()).toBe(3_600_000);
    clock.restore();
    expect(globalThis.setTimeout).not.toBe(pages);
    expect(globalThis.Date).not.toBe(PageDate);
    expect(new Date().constructor).toBe(Date);
    expect(Math.abs(Date.now() - realNow())).toBeLessThan(5);
    expect(Object.keys(there)).toEqual([]);
    await delay(20);
    expect(rang).toBe(false);
    clock = installClock(there, () => undefined);
  });

  it("関数でないものは断る", () => {
    expect(() => setTimeout("alert()" as never, 1)).toThrow(TypeError);
  });

  it("進めたあとも、残りのタイマーは残りの時間で鳴る", async () => {
    const rang: string[] = [];
    setTimeout(() => rang.push("late"), 10_050);
    setTimeout(() => rang.push("soon"), 5_000);
    await clock.pass(10_000, turn);
    expect(rang).toEqual(["soon"]);
    await delay(120);
    expect(rang).toEqual(["soon", "late"]);
  });

  it("止めると、そのときまでに来たものだけが鳴っている", async () => {
    const rang: number[] = [];
    setInterval(() => rang.push(rang.length + 1), 100);
    expect(await clock.pass(1000, { stop: () => (rang.length === 3 ? "enough" : null), limit: 1000 })).toMatchObject({ stopped: "enough" });
    expect(rang).toEqual([1, 2, 3]);
    expect(thrown).toEqual([]);
  });
});
