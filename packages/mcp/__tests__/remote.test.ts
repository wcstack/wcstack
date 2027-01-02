/**
 * `$remote` のページ。サーバー役は、共有する値・利用者・ほかの人の書き込み・断る理由を言うだけで、
 * 接続の中の約束(@wcstack/sync)は代わりに話される。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PageHost } from "../src/host";
import { copySite, reopeningHost, type Site } from "./site";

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

const STATE = `{
  $remote: { url: "/sync", paths: ["title", "box.size", "items", "!items.*.editing"], commands: ["clear", "missing", "count"], status: "sync" },
  $listKeys: { items: "id" },
  title: "", box: { size: 1, open: false }, items: [], sync: null,
  get left() { return this.items.filter((i) => !i.done).length; },
  clear() { this.items = this.items.filter((i) => !i.done); },
  count(by) { this["box.size"] += by; return this.left; },
  ask(name, ...args) { return this.$remoteCall(name, ...args); },
}`;
const SCRIPT = `
  import { bootstrapState, installFeatures } from "@wcstack/state/core";
  import listKeys from "@wcstack/state/features/list-keys";
  import remote from "@wcstack/state/features/remote";
  import scriptGuard from "@wcstack/state/features/script-guard";
  import { installSync } from "@wcstack/sync/client";
  installSync();
  installFeatures([listKeys, scriptGuard, remote]);
  bootstrapState();`;
const LIST = `<h1 data-wcs="textContent: title"></h1><ul><template data-wcs="for: items"><li data-wcs="textContent: .text"></li></template></ul>`;
const open = (state = STATE, { body = LIST, script = `<script type="module">${SCRIPT}</script>` } = {}) => {
  writeFileSync(join(site.root, "page.html"), `<!DOCTYPE html><html><head>${script}</head><body><wcs-state><script type="module">export default ${state};</script></wcs-state>${body}</body></html>`);
  return host.open("page.html", { url: "/page?room=a" });
};
const waiting = async () => {
  for (let i = 0; i < 200; i++) {
    const request = host.takeRequests().find(({ opens, aborted }) => opens !== undefined && aborted !== true);
    if (request !== undefined) return request;
    await delay(5);
  }
  throw new Error("no connection waits");
};
const heard = (): unknown[] => host.takeReceived().map(({ data, closed }) => (data === undefined ? { closed } : JSON.parse(data)));
const row = (id: string, more: object = {}) => ({ id, text: id, done: false, ...more });
const ids = () => (host.read("items") as { id: string }[]).map(({ id }) => id).join("");

describe("$remote の接続に、サーバーとして答える", () => {
  it("要求に、共有しているパスが載る。shared の値と user がページに入り、言わなかったパスはページのまま", async () => {
    await open();
    const request = await waiting();
    expect(request).toMatchObject({ opens: "WebSocket", url: "ws://localhost/sync?room=a", remote: ["title", "box.size", "items", "!items.*.editing"] });
    await host.respond(request.id, { shared: { title: "Home", items: [row("a")] }, user: { id: "ann" } });
    expect(host.read("sync")).toMatchObject({ state: "live", user: { id: "ann" }, error: null });
    expect([host.read("title"), host.read("box.size"), ids()]).toEqual(["Home", 1, "a"]);
    expect(host.snapshot("ul")).toContain(`data-wcs-bound="textContent: items.*.text [0]"`);
    expect(heard()).toEqual([]);
  });

  it("ページの変更は受けとられ、受けとったものが received に出る。共有しないものは出ない", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: { items: [row("a"), row("b")] } });
    await host.write("title", "Mine");
    await host.write("items.*.editing", true, [1]);
    await host.write("items.*.done", true, [1]);
    expect(heard()).toEqual([{ push: [["=", ["title"], "Mine"]] }, { push: [["=", ["items", ["id", "b"], "done"], true]] }]);
    expect(host.read("sync.pending")).toBe(0);
  });

  it("行を足し、消し、並べ替え、変えたあとで切れても、サーバーはページと同じものを持っている", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: { items: [row("a"), row("b"), row("c")] } });
    const items = () => host.read("items") as ReturnType<typeof row>[];
    const steps: (() => unknown)[] = [
      () => host.write("items", [...items(), row("d")]),
      () => host.write("items", [row("e"), ...items()]),
      () => host.write("items", items().filter((one) => one.id !== "b")),
      () => host.write("items", items().toReversed()),
      () => host.write("items", [items()[2], row("f"), items()[0]]),
      () => host.write("items.*.text", "new", [1]),
      () => host.write("items.*", row("g"), [0]),
      () => host.write("box.size", 7),
    ];
    for (const step of steps) await step();
    const before = structuredClone([items(), host.read("box.size")]);
    await host.send(id, { fail: true });
    expect(host.read("sync.state")).toBe("offline");
    await host.pass(5000);
    // (前と同じサーバーへ戻る: もう一度言うことはない)
    await host.respond((await waiting()).id);
    expect(host.read("sync.state")).toBe("live");
    expect([items(), host.read("box.size")]).toEqual(before);
  });

  it("切れている間の変更は、つながると届く", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: {} });
    await host.send(id, { fail: true });
    await host.write("title", "Offline");
    expect(host.read("sync")).toMatchObject({ state: "offline", pending: 1 });
    await host.pass(5000);
    await host.respond((await waiting()).id, { shared: { "box.size": 3 } });
    expect(heard()).toEqual([{ push: [["=", ["title"], "Offline"]] }]);
    expect([host.read("title"), host.read("box.size"), host.read("sync.pending")]).toEqual(["Offline", 3, 0]);
  });

  it("network_send の shared は、ほかの人の書き込み", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: { items: [row("a", { editing: true })] } });
    await host.send(id, { shared: { title: "Party", items: [row("b"), row("a")] }, user: { id: "ann", role: "owner" } });
    expect([host.read("title"), ids(), host.read("sync.user")]).toEqual(["Party", "ba", { id: "ann", role: "owner" }]);
    expect(host.read("items.*.editing", [1])).toBeUndefined();
    expect(heard()).toEqual([]);
  });

  it("refuse の間は断り、ページは元に戻る。null で、また受けとる", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: { title: "Home" }, refuse: "Only the owner" });
    await host.write("title", "Mine");
    expect([host.read("title"), host.read("sync.error")]).toEqual(["Home", "Only the owner"]);
    await expect(host.call("ask", ["clear"])).rejects.toThrow("Only the owner");
    expect(heard()).toEqual([{ push: [["=", ["title"], "Mine"]], refused: "Only the owner" }, { call: "clear", args: [], refused: "Only the owner" }]);
    await host.send(id, { refuse: null });
    await host.write("title", "Mine");
    expect([host.read("title"), host.read("sync.error")]).toEqual(["Mine", null]);
  });

  it("$remoteCall は、ページと同じ state のメソッドを、サーバーの値の上で走らせる", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: { items: [row("a", { done: true }), row("b")], "box.size": 2 } });
    expect(await host.call("ask", ["count", 3])).toEqual({ result: 1 });
    await host.call("ask", ["clear"]);
    expect([host.read("box.size"), ids()]).toEqual([5, "b"]);
    await expect(host.call("ask", ["left"])).rejects.toThrow(`"left" is not one of the page's $remote.commands`);
    await expect(host.call("ask", ["missing"])).rejects.toThrow(`the state has no method "missing"`);
  });

  it("サーバーが終えられる: 4401 でサインアウトになり、ページはつなぎ直さない", async () => {
    await open();
    const { id } = await waiting();
    await host.respond(id, { shared: {} });
    await host.send(id, { close: 4401 });
    expect(host.read("sync.state")).toBe("signed-out");
    await host.pass(60_000);
    expect(host.takeRequests()).toEqual([]);
    await open();
    await host.respond((await waiting()).id, { status: 503 });
    expect(host.read("sync.state")).toBe("offline");
  });

  it("windows の一覧は、ページが尋ねたときに、持っている行をそのまま渡す", async () => {
    await open(`{
      $remote: { url: "/sync", paths: [], windows: { rows: { query: "ask", total: "count" }, log: { query: "ask" } }, status: "sync" },
      $listKeys: { rows: "id", log: "id" }, rows: [], log: [], count: 0, ask: { limit: 1 }, sync: null,
    }`);
    const { id, remote } = await waiting();
    expect(remote).toEqual(["rows", "log"]);
    await host.respond(id, { shared: { rows: [row("a")], count: 9 } });
    expect(heard()).toEqual([{ window: "rows", query: { limit: 1 } }, { window: "log", query: { limit: 1 } }]);
    expect([(host.read("rows") as unknown[]).length, host.read("count")]).toEqual([1, 9]);
    await host.send(id, { shared: { rows: [row("b"), row("c")] } });
    expect((host.read("rows") as unknown[]).length).toBe(2);
    await host.send(id, { refuse: "Not yours" });
    await host.write("ask", { limit: 2 });
    expect(host.read("sync.error")).toBe("Not yours");
  });

  it("行の一部の列だけを共有する一覧は、その列だけが動く", async () => {
    await open(`{
      $remote: { url: "/sync", paths: ["rows.*.done"], status: "sync" }, $listKeys: { rows: "id" },
      rows: [{ id: 1, text: "one", done: false }, { id: 2, text: "two", done: false }], sync: null,
    }`);
    const { id } = await waiting();
    await host.respond(id, { shared: {} });
    await host.send(id, { shared: { rows: [{ id: 2, done: true, text: "not shared" }] } });
    expect(host.read("rows")).toEqual([{ id: 1, text: "one", done: false }, { id: 2, text: "two", done: true }]);
  });
});

describe("言い間違いは、ページに届く前に断られる", () => {
  it("共有していないパス、行を指すパス、鍵のない行、一覧でない値、空の理由", async () => {
    await open();
    const { id } = await waiting();
    const answer = (shared: unknown, refuse?: string) => host.respond(id, { shared: shared as Record<string, unknown>, refuse });
    await expect(answer({ left: 1 })).rejects.toThrow(`"left" is not shared by the page's $remote. Shared: title, box.size, items.`);
    await expect(answer({ "items.*.done": true })).rejects.toThrow(`give the whole list, "items"`);
    await expect(answer({ items: [{ text: "x" }] })).rejects.toThrow(`each row needs a "id" of its own`);
    await expect(answer({ items: [row("a"), row("a")] })).rejects.toThrow(`each row needs a "id" of its own`);
    await expect(answer({ items: {} })).rejects.toThrow(`"items" is a list`);
    await expect(answer([])).rejects.toThrow(`"shared" is what the server has, by path`);
    await expect(answer({}, "")).rejects.toThrow(`"refuse" is the reason`);
    await answer({});
    expect(host.read("sync.state")).toBe("live");
    await expect(host.send(id, { data: "x" })).rejects.toThrow(`say what somebody else wrote with "shared", not "data"`);
    await expect(host.send(id, {})).rejects.toThrow("Nothing to send");
  });

  it("$remote のものでない接続には使えない。shared なしで開けた接続は、話すのも自分", async () => {
    await open("{ a: 1 }", { script: "", body: `<script>new WebSocket("/chat")</script>` });
    const other = await waiting();
    expect(other.remote).toBeUndefined();
    await expect(host.respond(other.id, { shared: {} })).rejects.toThrow("is not that of the page's $remote");
    await expect(host.respond(99, { shared: {} })).rejects.toThrow("No request 99 waits");
    await open();
    const { id } = await waiting();
    await host.respond(id);
    expect(heard()).toEqual([{ type: "sync" }]);
    await expect(host.send(id, { shared: {} })).rejects.toThrow(`was opened without "shared"`);
    await open(STATE, { script: `<script type="module">${SCRIPT.replace("installSync();", "").replace("bootstrapState();", `
      const { installRemote } = await import("@wcstack/state/features/remote");
      installRemote((url) => { const ws = new WebSocket(url); ws.onopen = () => ws.send("{}"); return { invoke: () => new Promise(() => {}), close() {} }; });
      bootstrapState();`)}</script>` });
    // (@wcstack/sync でない、ページ自身の約束で話す)
    await host.respond((await waiting()).id, { shared: {} });
    expect(heard()).toEqual([{ notUnderstood: expect.stringContaining("invalid client message") }]);
  });
});

describe("/core のページ", () => {
  it("書かれたパスも、行の結びつきも、間違いの説明も、全部入りのページと同じに出る", async () => {
    await open(`{ items: [{ id: 1, text: "one" }], rename() { this["items.0.text"] = "two"; } }`, { body: `${LIST}<p data-wcs="textContent: itmes"></p>` });
    expect(host.takeConsole().map(({ text }) => text).join()).toContain('Did you mean "items"');
    host.takeChanges();
    await host.call("rename");
    expect(host.takeChanges()).toContainEqual({ path: "items.*.text", indexes: [0], value: "two" });
    expect(host.snapshot("li")).toContain(`data-wcs-bound="textContent: items.*.text [0]"`);
  });

  it("名前だけで取り込んでも、CDN から取り込んでも同じ", async () => {
    for (const name of ["@wcstack/state/core", "https://esm.run/@wcstack/state@5.6.0/core"]) {
      await open("{ count: 1 }", { body: "", script: `<script type="module">import { bootstrapState } from "${name}"; bootstrapState();</script>` });
      await host.write("count", 2);
      expect(host.takeChanges()).toEqual([{ path: "count", value: 2 }]);
    }
  });
});

describe("app-server のページ", () => {
  it("/wcs-client.js は、アプリに入っている @wcstack/app-server のものになる。入っていなければ、読めないと言われる", async () => {
    const script = `<script type="module" src="/wcs-client.js"></script>`;
    const missing = await open("{ a: 1 }", { script });
    expect(missing.scriptsNotRun).toEqual([expect.stringContaining("/wcs-client.js")]);
    expect(host.takeConsole().map(({ text }) => text)).toContainEqual(expect.stringMatching(/from @wcstack\/app-server, which is not installed in .*npm install/));
    const dist = join(site.root, "node_modules/@wcstack/app-server/dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "client-dev.js"), "document.title = location.search;");
    try {
      expect((await open("{ a: 1 }", { script })).scriptsNotRun).toEqual([]);
      expect(document.title).toBe("?room=a");
      writeFileSync(join(site.root, "wcs-client.js"), "document.title = 'own';");
      await open("{ a: 1 }", { script });
      expect(document.title).toBe("own");
    } finally {
      rmSync(join(site.root, "wcs-client.js"), { force: true });
      rmSync(join(site.root, "node_modules"), { recursive: true });
    }
  });
});
