/** createSync と、その接続の相手（ページの役）。間にあるのは、標準の形をした WebSocket の対だけ。 */
import { vi } from "vitest";
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
import { createSync, type Sync, type SyncOptions } from "../src/exports";
import { DECLARATION } from "../../state/src/remote/doc";

export const ORIGIN = "https://shop.example";
export const nap = (ms = 0): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
export const until = async (f: () => unknown, n = 200): Promise<boolean> => {
  for (let i = 0; i < n; i++) {
    if (await f()) return true;
    await nap(5);
  }
  return false;
};
export const fails = async (f: () => unknown): Promise<string | null> => {
  try {
    await f();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};
/** `console.error` に渡されたもの。 */
export const quiet = (): string[] => {
  const said: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void said.push(a.map((x) => x?.message ?? String(x)).join(" ")));
  return said;
};

/** 標準の WebSocket の片側。 */
export class End extends EventTarget {
  other!: End;
  readyState = 1;
  bufferedAmount = 0;
  code: number | null = null;
  send(data: string): void {
    void Promise.resolve().then(() => this.other.readyState === 1 && this.other.dispatchEvent(new MessageEvent("message", { data })));
  }
  close(code = 1005): void {
    this.shut(code);
    this.other.shut(code);
  }
  shut(code: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.code = code;
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }
}
export function pair(): { page: End; server: End } {
  const page = new End(),
    server = new End();
  page.other = server;
  server.other = page;
  return { page, server };
}

export const STATE = {
  $remote: { paths: ["title", "items"], commands: ["clear"] },
  $listKeys: { items: "id" },
  title: "",
  items: [] as any[],
  clear(this: any) {
    this.items = [];
  },
};
/** `Cookie: user=<id>` がサインイン、`?room=` が部屋。 */
export const userOf = (req: Request): { user: { id: string } } | null => {
  const id = /user=(\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];
  return id ? { user: { id } } : null;
};
export const ACCESS = {
  authenticate: userOf as any,
  room: ((_: any, params: URLSearchParams) => params.get("room")) as any,
  shape: (t: any) => ({ title: t.text(20), items: t.list({ id: t.id(), text: t.text(20) }, 50) }),
  write: { "title": true, "items.*": true } as any,
  commands: { clear: true } as any,
};
/** 部屋ごとの、二つのパスの置き場所。 */
export function memory() {
  const titles = new Map<string | null, string>(),
    lists = new Map<string | null, any[]>();
  return {
    titles,
    lists,
    loads: [] as (string | null)[],
    stores: {
      title: {
        load(room: string | null): any {
          kept.loads.push(room);
          return titles.get(room) ?? "";
        },
        save: (v: string, room: string | null): any => void titles.set(room, v),
      },
      items: {
        load: (room: string | null): any => lists.get(room) ?? [],
        save({ put, del }: any, room: string | null): any {
          const by = new Map((lists.get(room) ?? []).map((r) => [r.id, r]));
          for (const { key } of del) by.delete(key);
          for (const { row } of put) by.set(row.id, row);
          lists.set(room, [...by.values()]);
        },
      },
    },
  } as any as Memory;
}
let kept: Memory;
export interface Memory {
  titles: Map<string | null, string>;
  lists: Map<string | null, any[]>;
  loads: (string | null)[];
  stores: any;
}
const running: Sync[] = [];
export async function serve(more: Partial<SyncOptions> = {}, access: any = {}): Promise<{ sync: Sync; kept: Memory }> {
  const mine = (kept = memory());
  const sync = await createSync({ state: STATE, origins: [ORIGIN], stores: mine.stores, access: { ...ACCESS, ...access }, ...more });
  running.push(sync);
  return { sync, kept: mine };
}
export const endAll = async (): Promise<void> => void (await Promise.all(running.splice(0).map((s) => s.end(0))));

export const request = (user: string | null, room: string | null = "home", headers: Record<string, string> = {}): Request =>
  new Request(`https://shop.example/sync${room === null ? "" : `?room=${room}`}`, {
    headers: { origin: ORIGIN, host: "shop.example", ...(user ? { cookie: `user=${user}` } : {}), ...headers },
  });

/** つながったページ: 命令を呼び、届いた変更を持つ。 */
export class Page {
  readonly got: any[] = [];
  readonly end: End;
  readonly server: End;
  private seq = 0;
  private readonly proxy: any;
  constructor() {
    const { page, server } = pair();
    this.end = page;
    this.server = server;
    this.proxy = createRemoteCoreProxy(DECLARATION as any, new WebSocketClientTransport(page as any));
    const { event, getter } = this.proxy.constructor.wcBindable.properties[0];
    this.proxy.addEventListener(event, (e: Event) => void (getter(e) && this.got.push(getter(e))));
  }
  get code(): number | null {
    return this.end.code;
  }
  call(name: string, ...args: any[]): Promise<any> {
    return this.proxy.invoke(name, ...args);
  }
  open(): Promise<any> {
    return this.call("open", "page", null);
  }
  push(...ops: any[]): Promise<any> {
    return this.call("push", "page", ++this.seq, ops);
  }
}
export async function join(sync: Sync, user: string | null, room: string | null = "home", headers?: Record<string, string>): Promise<Page> {
  const p = new Page();
  await sync.connect(request(user, room, headers), p.server);
  return p;
}
