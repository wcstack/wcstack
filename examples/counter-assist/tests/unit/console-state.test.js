// @vitest-environment happy-dom
// (happy-dom: what @wcstack/testing needs. DOMPurify keeps only the text of what it sanitizes there, so the HTML
// itself is checked in markdown.test.js under jsdom — jsdom cannot run @wcstack/state: "Invalid selector *-*".)
// The console's state, mounted with @wcstack/testing: the answer stream folded into the conversation,
// 停止, a new question during an answer, and an error — with fetch answered by a scripted NDJSON stream.
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount, settle } from "@wcstack/testing";
import { fileURLToPath } from "node:url";

const resolveModule = (url) => fileURLToPath(new URL("../../public" + url.pathname, import.meta.url));

const PAGE = `
  <wcs-state src="./js/console-state.js"></wcs-state>
  <ol class="turns">
    <template data-wcs="for: turns">
      <li class="turn" data-wcs="attr.data-phase: .phase">
        <p class="q" data-wcs="textContent: .q"></p>
        <p class="status" data-wcs="textContent: .statusLabel"></p>
        <div class="md">
          <template data-wcs="for: .blocks"><div class="block" data-wcs="html: .html"></div></template>
          <div class="tail" data-wcs="html: .tail"></div>
        </div>
      </li>
    </template>
  </ol>
`;

/** a controllable NDJSON response: push(lines…), end() */
function scriptedFetch() {
  const streams = [];
  const fetch = vi.fn(async (_url, init) => {
    let ctrl;
    const body = new ReadableStream({ start: (c) => (ctrl = c) });
    const s = {
      body: JSON.parse(init.body),
      signal: init.signal,
      push: (...objs) => objs.forEach((o) => ctrl.enqueue(new TextEncoder().encode(JSON.stringify(o) + "\n"))),
      end: () => ctrl.close(),
    };
    init.signal.addEventListener("abort", () => {
      try {
        ctrl.error(new DOMException("aborted", "AbortError"));
      } catch {}
    });
    streams.push(s);
    return new Response(body, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
  });
  return { fetch, streams };
}

const tick = async (n = 3) => {
  for (let i = 0; i < n; i++) await settle();
};

let app;
afterEach(() => {
  app?.unmount();
  app = null;
  vi.unstubAllGlobals();
});

describe("console state (問い合わせ)", () => {
  it("folds an answer while it arrives, and ends 完了", async () => {
    const f = scriptedFetch();
    vi.stubGlobal("fetch", f.fetch);
    app = await mount(PAGE, { resolveModule });
    const state = app.state();
    await state.write((s) => {
      s.turns = [];
      s.question = "粗大ごみ";
      s.ask();
    });
    await tick();
    expect(f.streams).toHaveLength(1);
    expect(f.streams[0].body).toEqual({ question: "粗大ごみ", history: [] });
    f.streams[0].push({ type: "token", text: "## 見出し\n\n" }, { type: "token", text: "本文" });
    await tick();
    const li = app.root.querySelector(".turn");
    expect(li.querySelectorAll(".block")).toHaveLength(1); // the finished heading block
    expect(li.querySelector(".block").textContent).toContain("見出し");
    expect(li.querySelector(".tail").textContent).toContain("本文");
    expect(li.querySelector(".status").textContent).toBe("生成中… 2 トークン");
    f.streams[0].push({ type: "done", tokens: 2, ms: 10 });
    f.streams[0].end();
    await tick();
    expect(li.querySelector(".status").textContent).toMatch(/^完了（.* 秒・2 トークン）$/);
    expect(state.read((s) => s.liveId)).toBeNull();
  });

  it("停止 keeps what arrived and aborts the request", async () => {
    const f = scriptedFetch();
    vi.stubGlobal("fetch", f.fetch);
    app = await mount(PAGE, { resolveModule });
    await app.state().write((s) => {
      s.turns = [];
      s.question = "住民票";
      s.ask();
    });
    await tick();
    f.streams[0].push({ type: "token", text: "途中まで" });
    await tick();
    await app.state().write((s) => s.stop());
    await tick();
    expect(f.streams[0].signal.aborted).toBe(true);
    const li = app.root.querySelector(".turn");
    expect(li.getAttribute("data-phase")).toBe("stopped");
    expect(li.querySelector(".tail").textContent).toContain("途中まで");
    expect(li.querySelector(".status").textContent).toBe("中断（1 トークン）");
  });

  it("a new question during an answer stops the old one; no late token reaches the new answer", async () => {
    const f = scriptedFetch();
    vi.stubGlobal("fetch", f.fetch);
    app = await mount(PAGE, { resolveModule });
    await app.state().write((s) => {
      s.turns = [];
      s.question = "一つ目";
      s.ask();
    });
    await tick();
    f.streams[0].push({ type: "token", text: "古い" });
    await tick();
    await app.state().write((s) => {
      s.question = "二つ目";
      s.ask();
    });
    await tick();
    expect(f.streams[0].signal.aborted).toBe(true);
    try {
      f.streams[0].push({ type: "token", text: "遅れて届いた" });
    } catch {}
    f.streams[1].push({ type: "token", text: "新しい" });
    await tick();
    const turns = app.root.querySelectorAll(".turn");
    expect(turns).toHaveLength(2);
    expect(turns[0].getAttribute("data-phase")).toBe("stopped");
    expect(turns[1].textContent).toContain("新しい");
    expect(turns[1].textContent).not.toContain("古い");
    expect(turns[1].textContent).not.toContain("遅れて");
    expect(f.streams[1].body.history).toEqual([]); // a stopped answer is not sent as history
  });

  it("an error line ends the turn エラー with the message", async () => {
    const f = scriptedFetch();
    vi.stubGlobal("fetch", f.fetch);
    app = await mount(PAGE, { resolveModule });
    await app.state().write((s) => {
      s.turns = [];
      s.question = "x";
      s.ask();
    });
    await tick();
    f.streams[0].push({ type: "token", text: "a" }, { type: "error", message: "生成に失敗" });
    await tick(5);
    const li = app.root.querySelector(".turn");
    expect(li.getAttribute("data-phase")).toBe("error");
    expect(li.querySelector(".status").textContent).toBe("エラー: 生成に失敗");
  });
});
