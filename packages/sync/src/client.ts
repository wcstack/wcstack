/**
 * `@wcstack/sync/client` — the page's part: how `$remote` (@wcstack/state/features/remote) reaches a server that runs
 * `createSync`. A WebSocket, and @wc-bindable/remote on it.
 */
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
import { installRemote } from "@wcstack/state/features/remote";

export interface SyncClientOptions {
  /** What the server's `access.room` is given, asked at each connection. The query of the page's address, when it is left out. */
  params?: () => string | Record<string, string> | URLSearchParams;
}
/** What a page is sent first is all it shares, however much that is. (What it sends is held to 1 MiB.) */
const MOST = 64 << 20;
/** An `open` that is not answered in this time, in ms, is on a connection that is dead. */
const PATIENCE = 30_000;

export function installSync({ params = () => location.search }: SyncClientOptions = {}): void {
  installRemote((url, declaration, onPatch, onClose) => {
    const at = new URL(url, document.baseURI),
      own = new Set(at.searchParams.keys());
    // (what the state's file says is not said anew by whoever wrote the link to this page)
    for (const [name, value] of new URLSearchParams(params())) if (!own.has(name)) at.searchParams.append(name, value);
    at.protocol = at.protocol.replace(/^http/, "ws");
    at.hash = "";
    const ws = new WebSocket(at),
      proxy = createRemoteCoreProxy(declaration as any, new WebSocketClientTransport(ws, { maxFrameBytes: MOST })) as any;
    const { event, getter } = proxy.constructor.wcBindable.properties[0];
    proxy.addEventListener(event, (e: Event) => onPatch(getter(e)));
    ws.addEventListener("close", (e) => onClose(e.code));
    return {
      async invoke(name, ...args) {
        // (a command, or a store, may take its time: only a connection that never answered is given up)
        const first = name === "open";
        try {
          return await proxy.invokeWithOptions(name, args, { timeoutMs: first ? PATIENCE : 0 });
        } catch (e) {
          if (first) ws.close();
          throw e;
        }
      },
      close() {
        proxy.dispose();
        ws.close();
      },
    };
  });
}
