import { test, expect, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

// `$remote` の README のコードを、書いてあるとおりに動かす（docs/verification-practices-study.ja.md §4.13）。README から
// コードの塊を取り出し、利用者が書く所（app.js / db.js、番地、HTML）だけを足す。README が変わって当てはまらなくなれば、落ちる。
// ページは平文の http で、localhost でない名前から開く: 安全なコンテキストでないので、crypto.randomUUID などが無い。
// 相手は、サインインした悪意のある人: README のサーバーは何を送られても落ちず、ほかの人の画面も変わらない。
const PORT = 9700 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
test.use({ launchOptions: { args: ["--host-resolver-rules=MAP shop.test 127.0.0.1"], env: { ...process.env, NO_PROXY: "shop.test", no_proxy: "shop.test" } as any } });
const LAN = `http://shop.test:${PORT}`;

/** README の節 `heading` にある、`has` を含むただ 1 つの js の塊。 */
function block(pkg: string, heading: string, has: string): string {
  const text = readFileSync(join(ROOT, "packages", pkg, "README.md"), "utf8");
  const at = text.indexOf(`\n${heading}`);
  const found = [...text.slice(at).matchAll(/^( *)```(?:js|javascript|html)\n([\s\S]*?)^\1```$/gm)].map((m) => m[2]!).filter((b) => b.includes(has));
  if (at < 0 || !found.length) throw new Error(`packages/${pkg}/README.md: no code with "${has}" under "${heading}"`);
  return found[0]!;
}
/** 利用者が自分のものに変える所。README に 1 度だけ出てくる。 */
function yours(code: string, changes: Record<string, string>): string {
  for (const [from, to] of Object.entries(changes)) {
    if (code.split(from).length !== 2) throw new Error(`README: "${from}" is not there once`);
    code = code.replace(from, () => to);
  }
  return code;
}
// 利用者のアプリ: cookie の名前がそのまま利用者。表は 1 つの JSON のファイル。
const APP = `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const read = () => existsSync("data.json") ? JSON.parse(readFileSync("data.json", "utf8")) : { title: "Groceries", items: [], notes: "" };
export const load = (path) => read()[path];
export const save = (path, value) => writeFileSync("data.json", JSON.stringify({ ...read(), [path]: value }));
export const userOf = (req) => {
  const id = /user=(\\w+)/.exec(req.headers.cookie ?? "")?.[1];
  return id && req.headers.origin === process.env.ORIGIN ? { id, role: id === "ann" ? "owner" : "editor" } : null;
};
export const sessionOf = async (cookie) => { const id = /user=(\\w+)/.exec(cookie ?? "")?.[1]; return id && { userId: id }; };
export const memberOf = async (list, userId) => list === "home" && { listId: list, role: userId === "ann" ? "owner" : "editor" };
export const lists = { nameOf: () => load("title"), rename: (_, name) => save("title", name) };
export const tasks = {
  of: () => load("items"),
  write(_, put, del) {
    let rows = load("items").filter((r) => !del.some((d) => d.key === r.id));
    for (const { row } of put) rows = rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];
    save("items", rows);
  },
};
const types = { js: "text/javascript", html: "text/html" };
export const app = (req, res) => {
  const path = new URL(req.url, "http://x").pathname, file = path === "/" ? "index.html" : path.slice(1);
  const from = path.startsWith("/packages/") ? process.env.ROOT + path : file;
  if (!existsSync(from)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[from.split(".").pop()] ?? "text/plain" }).end(readFileSync(from));
};
`;
const ROOT_STATE = `<wcs-state src="./state.js"></wcs-state>
<output id="sync" data-wcs="textContent: sync.state"></output><p id="error" data-wcs="textContent: sync.error"></p>`;
const html = (script: string, body = "", state = ROOT_STATE): string => `<!DOCTYPE html>
<meta charset="utf-8"><link rel="icon" href="data:,">
<script type="importmap">${JSON.stringify({
  imports: {
    "@wcstack/state/core": "/packages/state/dist/split/core.js",
    ...Object.fromEntries(["list-keys", "remote", "scopes", "script-guard"].map((f) => [`@wcstack/state/features/${f}`, `/packages/state/dist/split/features/${f}.js`])),
    "@wcstack/sync/client": "/packages/sync/dist/client.esm.js",
  },
})}</script>
<script type="module">${script}</script>
${state}${body}`;
const LIST = `
<input id="title" data-wcs="value#onchange: title">
<input id="draft" data-wcs="value: draft"><button id="add" data-wcs="onclick: add">Add</button>
<ul><template data-wcs="for: items"><li><input type="checkbox" data-wcs="checked: .done"><span data-wcs="textContent: .text"></span></li></template></ul>`;

// README のサーバーは 2 つ: @wcstack/sync を使うものと、@wcstack/state の、つなぎを自分で書くもの
const SYNC = "## A shared list", HAND = "## Sharing state with a server";
const UUID = "crypto.randomUUID()", KEY = 'crypto.getRandomValues(new Uint32Array(4)).join("-")';
const servers = {
  "@wcstack/sync": (origin: string) => ({
    "state.js": block("sync", SYNC, "// state.js"),
    "server.js": yours(block("sync", SYNC, "createSync({"), {
      "https://shop.example": origin,
      "/* your app */": "app",
      "server.listen(3000)": "server.listen(process.env.PORT, () => console.log('up'))",
      "import { sessionOf,": "import { app, sessionOf,",
    }),
    "index.html": html(block("sync", SYNC, "installSync();"), LIST),
  }),
  "@wcstack/state/hub": () => ({
    // (この README の例には、一覧へ足す画面が無い)
    "state.js": yours(block("state", HAND, "// state.js"), { "  rename()": `  draft: "",\n  add() { this.items = this.items.concat({ id: ${UUID}, text: this.draft, done: false }); this.draft = ""; },\n  rename()` }),
    "db.js": 'export { load, save } from "./app.js";',
    "server.js":
      'import { app, userOf } from "./app.js";\n' +
      yours(block("state", HAND, "createStateHub(definition"), { "/* … */": "app" }) +
      "\nserver.listen(process.env.PORT, () => console.log('up'));",
    "index.html": html(block("state", HAND, "installRemote((url"), LIST),
  }),
};

// 「1 つのページに、いくつもの部屋」: README の HTML を、そのまま。サーバーは @wcstack/sync で、2 つの部屋（hard: 入れない部屋）
const ROOMS = {
  "board.js": `export default {
  $remote: { paths: ["title", "items"], status: "sync" }, $listKeys: { items: "id" }, title: "", items: [], sync: null, draft: "",
  add() { this.items = this.items.concat({ id: this.draft, text: this.draft }); this.draft = ""; },
};`,
  "server.js": `import http from "node:http";
import { WebSocketServer } from "ws";
import { createSync, toRequest } from "@wcstack/sync";
import definition from "./board.js";
import { app } from "./app.js";
const kept = {}, store = (path, empty) => ({ load: (room) => kept[room + path] ?? empty(room), save: (v, room) => void (kept[room + path] = v) });
const sync = await createSync({
  state: definition, origins: [process.env.ORIGIN],
  access: {
    authenticate: () => ({ user: { id: "u" } }),
    room: (user, params) => (params.get("room") === "mine" && params.has("nobody") ? null : params.get("room")),
    shape: (t) => ({ title: t.text(50), items: t.list({ id: t.text(50), text: t.text(50) }, 50) }), write: ["title", "items"],
  },
  stores: { title: store("title", (room) => "the room " + room), items: store("items", () => []) },
});
const server = http.createServer(app);
const sockets = new WebSocketServer({ noServer: true });
server.on("upgrade", (incoming, socket, head) => sockets.handleUpgrade(incoming, socket, head, (ws) => sync.connect(toRequest(incoming), ws)));
server.listen(process.env.PORT, () => console.log("up"));`,
  "index.html": html(
    yours(block("sync", SYNC, "installSync();"), { "[listKeys, scriptGuard, remote]": "[listKeys, scriptGuard, scopes, remote]" }) + '\nimport scopes from "@wcstack/state/features/scopes";',
    '<input data-wcs="value: team.draft"><button data-wcs="onclick: team.add">Add</button><b data-wcs="textContent: mine.items.length"></b><i data-wcs="textContent: mine.sync.state"></i>',
    block("state", "### Several rooms on one page", "remote-url"),
  ),
};

let dir: string, origin: string, server: ChildProcess | undefined, said = "";
async function start(): Promise<void> {
  const child = (server = spawn(process.execPath, ["--import", join(ROOT, "e2e/local-packages.mjs"), "server.js"], {
    cwd: dir,
    env: { ...process.env, PORT: String(PORT), ORIGIN: origin, ROOT },
    stdio: ["ignore", "pipe", "pipe"],
  }));
  child.stderr!.on("data", (d) => (said += d));
  await Promise.race([once(child.stdout!, "data"), once(child, "exit").then(() => Promise.reject(new Error(`the server did not start\n${said}`)))]);
}
async function stop(): Promise<void> {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const over = once(server, "exit");
  server.kill("SIGKILL");
  await over;
}
async function serve(files: Record<string, string>, at = LAN): Promise<void> {
  origin = at;
  for (const [name, text] of Object.entries({ "package.json": '{"type":"module"}', "app.js": APP, ...files })) writeFileSync(join(dir, name), text);
  await start();
}
test.beforeEach(() => {
  said = "";
  dir = mkdtempSync(join(tmpdir(), "remote-readme-"));
});
test.afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});
/** そのまま使うと http では動かない 1 行を、README の言うとおりに替える。 */
const overHttp = <T extends { "state.js": string }>(files: T): T => ({ ...files, "state.js": yours(files["state.js"], { [UUID]: KEY }) });

async function open(browser: Browser, user: string, errors: string[]): Promise<Page> {
  const context = await browser.newContext();
  await context.addCookies([{ name: "user", value: user, url: origin }]);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${user}: ${e.message}`));
  await page.goto(`${origin}/?list=home`);
  await expect(page.locator("#sync")).toHaveText("live");
  return page;
}
const texts = (page: Page) => page.locator("li span");
async function add(page: Page, text: string): Promise<void> {
  await page.fill("#draft", text);
  await page.click("#add");
}

for (const [name, files] of Object.entries(servers)) {
  test(`${name}: README のとおりの最小構成が、平文の http で動く`, async ({ browser }) => {
    await serve(overHttp(files(LAN)));
    const errors: string[] = [];
    const ann = await open(browser, "ann", errors), bob = await open(browser, "bob", errors);
    expect(await ann.evaluate(() => [isSecureContext, typeof crypto.randomUUID])).toEqual([false, "undefined"]);

    await add(ann, "Milk");
    await add(bob, "Bread");
    for (const p of [ann, bob]) await expect(texts(p)).toHaveCount(2);
    await bob.check("li:has-text('Milk') input");
    await expect(ann.locator("li:has-text('Milk') input")).toBeChecked();
    await expect(ann.locator("li:has-text('Bread') input")).not.toBeChecked();
    await bob.fill("#title", "Mine");
    await bob.press("#title", "Tab");
    await expect(bob.locator("#error")).toHaveText("Only the owner renames the list");
    await expect(bob.locator("#title")).toHaveValue("Groceries");

    // サーバーが落ちて戻る。その間の変更も届く
    await stop();
    await expect(ann.locator("#sync")).not.toHaveText("live");
    await add(ann, "Eggs");
    await start();
    for (const p of [ann, bob]) await expect(texts(p)).toHaveText(await texts(ann).allTextContents(), { timeout: 15_000 });
    await expect(texts(bob)).toHaveCount(3);
    await bob.reload();
    await expect(texts(bob)).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test(`${name}: サインインした人が何を送っても、README のサーバーは落ちず、ほかの人の画面は変わらない`, async ({ browser }) => {
    await serve(overHttp(files(LAN)));
    const errors: string[] = [];
    const ann = await open(browser, "ann", errors), bob = await open(browser, "bob", errors);
    await add(ann, "Milk");
    await expect(texts(bob)).toHaveText(["Milk"]);

    const dial = (at = origin): Promise<WebSocket | number> =>
      new Promise((ok) => {
        const ws = new WebSocket(`ws://127.0.0.1:${PORT}/sync?list=home`, { origin: at, headers: { cookie: "user=mallory" } });
        ws.on("open", () => ok(ws));
        ws.on("unexpected-response", (_, res) => { ws.terminate(); ok(res.statusCode!); });
        ws.on("error", () => ok(0));
      });
    expect(await dial("https://evil.example")).not.toBeInstanceOf(WebSocket);

    const call = (method: string, ...args: unknown[]) => JSON.stringify(name === "@wcstack/sync" ? { type: "cmd", name: method, id: "1", args } : { id: 1, name: method, args });
    const push = (...ops: unknown[]) => call("push", "mallory", 1, ops, ops.map(() => "1-0-0"), false);
    const frames: (string | Buffer)[] = [
      "", "{", "null", "1", "[]", "{}", '{"id":1}', Buffer.from([0xff, 0xfe, 0]), "x".repeat(2 << 20),
      call("constructor"), call("__proto__"), call("close"), call("renew", { id: "ann", role: "owner" }), call("dispatchEvent", {}),
      call("open"), call("open", {}, {}), call("open", "m", ["r", 1e9]), call("push"), call("push", null, "x", 7), call("window", "items", null), call("call", "toString"), call("call", "clear", []),
      push(["=", ["title"], "Mallory's"]), push(["=", ["__proto__", "polluted"], 1]), push(["=", ["items"], "no list"]), push(["=", ["items", ["id", "none"], "done"], true]),
      push(["=", ["items", ["constructor", "x"], "text"], {}]), push(["~", ["items"], "id", [], [[null, { id: "m", text: { $ref: 1 }, done: false }]]]), push(["?"]), push(null),
    ];
    for (const frame of frames) {
      const ws = await dial();
      if (!(ws instanceof WebSocket)) throw new Error(`the server is gone (${ws}) before ${frame}\n${said}`);
      ws.send(call("open", "mallory", null));
      ws.send(frame);
      // (閉じられるか、少し待っても何も起きないか)
      await Promise.race([once(ws, "close"), new Promise((ok) => setTimeout(ok, 60))]);
      ws.terminate();
      const what = typeof frame === "string" ? frame.slice(0, 120) : "bytes";
      expect(server!.exitCode, `${what}\n${said}`).toBe(null);
    }
    // 握手の途中で切る
    for (let i = 0; i < 5; i++) {
      const s = connect(PORT, "127.0.0.1");
      s.on("error", () => {});
      await once(s, "connect");
      s.write(`GET /sync?list=home HTTP/1.1\r\nHost: shop.test\r\nOrigin: ${origin}\r\nCookie: user=mallory\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      s.resetAndDestroy();
    }
    await add(ann, "Bread");
    await expect(texts(bob)).toHaveText(["Milk", "Bread"]);
    expect(server!.exitCode, said).toBe(null);
    for (const p of [ann, bob]) {
      await expect(p.locator("#title")).toHaveValue("Groceries");
      await expect(p.locator("#sync")).toHaveText("live");
    }
    expect(errors).toEqual([]);
  });
}

/** README のサーバーが保存したもの。無いか、書いている途中なら undefined（poll がもう一度読む）。 */
const data = (): any => {
  try {
    return JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
  } catch {
    return undefined;
  }
};

test("@wcstack/sync: README の state.js は、localhost ではそのまま動く", async ({ browser }) => {
  const at = `http://localhost:${PORT}`;
  await serve(servers["@wcstack/sync"](at), at);
  const errors: string[] = [];
  const ann = await open(browser, "ann", errors);
  await add(ann, "Milk");
  await expect(texts(ann)).toHaveText(["Milk"]);
  await expect.poll(() => data()?.items?.length).toBe(1);
  expect(errors).toEqual([]);
});

test("guard の README の例: 二人が打った文章は、どちらも失われない", async ({ browser }) => {
  const GUARD = "### Two people edit one text";
  const files = servers["@wcstack/sync"](LAN);
  await serve({
    ...files,
    "state.js": block("state", GUARD, "guard: ["),
    "server.js": yours(files["server.js"], {
      "title: t.text(50)": "notes: t.text(500)",
      "title: ({ user }) => user.role === \"owner\" || \"Only the owner renames the list\"": "notes: true",
      "title: { load: (list) => lists.nameOf(list), save: (name, list) => lists.rename(list, name) }": 'notes: { load: () => load("notes"), save: (v) => save("notes", v) }',
      "import { app,": "import { app, load, save,",
    }),
    "index.html": html(block("sync", SYNC, "installSync();"), block("state", GUARD, "<textarea")),
  });
  const saved = (): unknown => data()?.notes;
  const errors: string[] = [];
  const ann = await open(browser, "ann", errors), bob = await open(browser, "bob", errors);
  // bob が読む前に、ann の分が先に着く
  await bob.context().setOffline(true);
  await stop();
  await bob.locator("textarea").pressSequentially("bob's words");
  await start();
  await expect(ann.locator("#sync")).toHaveText("live", { timeout: 15_000 });
  await ann.locator("textarea").pressSequentially("ann's words");
  await expect.poll(saved).toBe("ann's words");
  await bob.context().setOffline(false);
  await expect(bob.locator("pre")).toHaveText("ann's words", { timeout: 15_000 });
  await expect(bob.locator("textarea")).toHaveValue("bob's words");
  await bob.click("button:has-text('Use mine')");
  await expect(ann.locator("textarea")).toHaveValue("bob's words");
  await expect(bob.locator("pre")).toHaveCount(0);

  // もう一度。今度は相手の版を選ぶ
  await stop();
  await ann.locator("textarea").fill("ann again");
  await bob.context().setOffline(true);
  await start();
  await expect.poll(saved, { timeout: 15_000 }).toBe("ann again");
  await bob.locator("textarea").fill("bob again");
  await bob.context().setOffline(false);
  await expect(bob.locator("pre")).toHaveText("ann again", { timeout: 15_000 });
  await bob.click("button:has-text('Use theirs')");
  await expect(bob.locator("pre")).toHaveCount(0);
  await expect(bob.locator("textarea")).toHaveValue("ann again");

  // 尋ねられたまま、二人が同時に打ち続ける。どちらの欄にも、打ったものがそのまま残り、相手の版は今のもの
  // （食い違いが無いところから始めると、1 字ごとに相手の字が届いて、1 つの文章を二人で打つことになり、だれも断られないことがある）
  await stop();
  await ann.locator("textarea").fill("ann: ");
  await bob.context().setOffline(true);
  await start();
  await expect.poll(saved, { timeout: 15_000 }).toBe("ann: ");
  await bob.locator("textarea").fill("bob: ");
  await bob.context().setOffline(false);
  await expect(bob.locator("pre")).toHaveText("ann: ", { timeout: 15_000 });
  const more = ["types on and on. ".repeat(3), "goes on, too. ".repeat(3)];
  await Promise.all([ann, bob].map((p, i) => p.locator("textarea").press("End").then(() => p.locator("textarea").pressSequentially(more[i], { delay: 20 }))));
  await expect(ann.locator("textarea")).toHaveValue(`ann: ${more[0]}`);
  await expect(bob.locator("textarea")).toHaveValue(`bob: ${more[1]}`);
  await expect(bob.locator("pre")).toHaveText(`ann: ${more[0]}`);
  await expect.poll(saved).toBe(`ann: ${more[0]}`);
  await bob.click("button:has-text('Use mine')");
  for (const p of [ann, bob]) await expect(p.locator("textarea")).toHaveValue(`bob: ${more[1]}`);
  expect(errors).toEqual([]);
});

test("1 つのページに 2 つの部屋の README の例: 同じ state.js が、それぞれの部屋につながる。入れない部屋は、ほかの部屋を止めない", async ({ browser }) => {
  await serve(ROOMS);
  const errors: string[] = [], enter = async (query = ""): Promise<Page> => {
    const page = await (await browser.newContext()).newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => void (["warning", "error"].includes(m.type()) && errors.push(m.text())));
    await page.goto(`${origin}/${query}`);
    await expect(page.locator("small")).toHaveText("live");
    return page;
  };
  const [a, b] = [await enter(), await enter("?nobody=1")];
  await expect(a.locator("h2")).toHaveText(["the room team", "the room mine"]);
  await expect(b.locator("i")).toHaveText("refused");
  await expect(b.locator("h2")).toHaveText(["the room team", ""]);
  await a.locator("input").fill("milk");
  await a.locator("button").click();
  for (const page of [a, b]) await expect(page.locator("li")).toHaveText(["milk"]);
  await expect(a.locator("b")).toHaveText("0");
  expect(errors.filter((e) => !e.includes("WebSocket"))).toEqual([]);
});
