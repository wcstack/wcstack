import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { run, USAGE, type Running } from "../src/main";
import { STATE_URI } from "../src/server";
import { VERSION } from "../src/version";
import { copySite, type Site } from "./site";
import { builtThread, type BuiltThread } from "./thread";

// (the thread's module is built first, and each page is a thread: on a busy machine that takes its time)
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let site: Site;
let thread: BuiltThread;
let printed: string[];
let stderr: string[];

const io = (extra: { transport?: InMemoryTransport; cwd?: string } = {}) => ({
  print: (text: string) => { printed.push(text); },
  stderr: (line: string) => { stderr.push(line); },
  thread: thread.url,
  ...extra,
});

beforeAll(async () => {
  site = copySite();
  thread = await builtThread();
});

afterAll(() => {
  site.remove();
  thread.remove();
});

beforeEach(() => {
  printed = [];
  stderr = [];
});

async function text(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const result = await client.callTool({ name, arguments: args });
  return JSON.parse((result.content as { text: string }[])[0].text);
}

describe("引数", () => {
  it("--help は使い方を出して 0", async () => {
    expect(await run(["--help"], io())).toBe(0);
    expect(printed).toEqual([USAGE]);
    expect(await run(["-h"], io())).toBe(0);
    expect(USAGE).toContain(`wcs-mcp ${VERSION}`);
  });

  it("--version はバージョンを出して 0", async () => {
    expect(await run(["--version"], io())).toBe(0);
    expect(await run(["-v"], io())).toBe(0);
    expect(printed).toEqual([`${VERSION}\n`, `${VERSION}\n`]);
  });

  it("知らないオプションは使い方つきで 1", async () => {
    expect(await run(["--rot", "x"], io())).toBe(1);
    expect(stderr.join("\n")).toContain("wcs-mcp: ");
    expect(stderr.join("\n")).toContain("Usage: wcs-mcp");
    expect(printed).toEqual([]);
  });

  it("ページは一つまで", async () => {
    expect(await run(["a.html", "b.html"], io())).toBe(1);
    expect(stderr.join("\n")).toContain("One page at most, got 2: a.html, b.html");
  });

  it("root がディレクトリでなければ 1", async () => {
    expect(await run(["--root", join(site.root, "nowhere")], io())).toBe(1);
    expect(stderr.join("\n")).toMatch(/wcs-mcp: .*is not a directory/);
  });
});

describe("サーバーとして動く", () => {
  let running: Running | undefined;
  let client: Client | undefined;

  afterEach(async () => {
    await client?.close();
    await running?.close();
    client = undefined;
    running = undefined;
  });

  async function start(argv: string[], options: ConstructorParameters<typeof Client>[1] = {}, cwd?: string): Promise<Client> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const outcome = await run(argv, io({ transport: serverSide, cwd }));
    if (typeof outcome === "number") throw new Error(`run() exited with ${outcome}: ${stderr.join("\n")}`);
    running = outcome;
    client = new Client({ name: "test", version: "0.0.0" }, options);
    await client.connect(clientSide);
    return client;
  }

  it("最初のページを開いた状態で始まる(2025-11-25 の接続)", async () => {
    const c = await start(["--root", site.root, "cart/index.html"]);
    expect(c.getNegotiatedProtocolVersion()).toBe("2025-11-25");
    expect(running!.pages.page).toBe("cart/index.html");
    expect(await text(c, "state_read", { path: "total" })).toEqual({ value: 275, changed: [], requests: [{ id: 1, method: "GET", url: "/api/items" }], console: [] });
    expect(stderr.join("\n")).toContain(`wcs-mcp ${VERSION}: serving pages under ${site.root}`);
  });

  it("2026-07-28 の接続でも同じツールが動き、購読した更新通知が届く", async () => {
    const c = await start(["--root", site.root, "cart/index.html"], { versionNegotiation: { mode: { pin: "2026-07-28" } } });
    expect(c.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    const updated: string[] = [];
    c.setNotificationHandler("notifications/resources/updated", (notification) => {
      updated.push(notification.params.uri);
    });
    const subscription = await c.listen({ resourceSubscriptions: [STATE_URI] });
    expect(subscription.honoredFilter).toEqual({ resourceSubscriptions: [STATE_URI] });
    expect(await text(c, "state_write", { path: "count", value: 9 })).toMatchObject({ value: 9, changed: [{ path: "count", value: 9 }, { path: "label", value: "9 clicks", written: false }], console: [] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(updated).toContain(STATE_URI);
    await subscription.close();
  });

  it("ページを指定しなければ、開かずに始まる。root は cwd", async () => {
    const c = await start([], {}, site.root);
    expect(running!.pages.page).toBeNull();
    expect(running!.pages.root).toBe(site.root);
    expect((await text(c, "page_open", { file: "inline.html" })).page).toBe("inline.html");
  });

  it("最初のページが開けなくても始まり、理由が最初の答えの console に載る", async () => {
    const c = await start(["--root", site.root, "nope.html"]);
    expect(running!.pages.page).toBeNull();
    const answer = await text(c, "state_describe");
    expect(answer.error).toMatch(/No page is open/);
    expect(JSON.stringify(answer.console)).toContain(`wcs-mcp could not open \\"nope.html\\" at the start`);
  });

  it("close で接続とホストを閉じ、次の run が始められる", async () => {
    await start(["--root", site.root]);
    await client!.close();
    await running!.close();
    client = undefined;
    running = undefined;
    const c = await start(["--root", site.root, "inline.html"]);
    expect(await text(c, "state_read", { path: "title" })).toMatchObject({ value: "Hello" });
  });
});
