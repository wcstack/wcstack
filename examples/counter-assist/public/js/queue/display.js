// 呼び出し表示 — written with @wcstack/signals (one entry: /dom, which re-exports the core).
import "https://esm.run/@wcstack/sse/auto";
import {
  signal, computed, createRoot, onCleanup, h, render, For, Index, mountNode, resource, streamResource,
} from "https://esm.run/@wcstack/signals/dom";
import { EMPTY_QUEUE, foldQueue, counterRows, counterName } from "./fold.js";

const STREAM_URL = "/api/queue/stream";
const EVENTS = "snapshot,call,waiting,counters";

/**
 * The stream's source: a <wcs-sse> node (it reconnects, and reopens a stream the browser gave up on) bridged into
 * a ReadableStream — the form the documents give for an event API. Cancelling the stream unmounts the node.
 * @param {string} url
 * @param {AbortSignal} abortSignal
 */
function queueSource(url, abortSignal) {
  let node = null;
  return new ReadableStream({
    start(controller) {
      node = mountNode("wcs-sse", {
        attrs: { url, events: EVENTS, "auto-reconnect": true, "reconnect-interval": "2000" },
      });
      node.el.addEventListener("wcs-sse:message", (e) => controller.enqueue({ type: "message", .../** @type {CustomEvent} */ (e).detail }));
      node.el.addEventListener("wcs-sse:connected-changed", (e) => controller.enqueue({ type: "connection", connected: !!(/** @type {CustomEvent} */ (e).detail) }));
      abortSignal.addEventListener("abort", () => node?.unmount(), { once: true });
    },
    cancel() {
      node?.unmount();
      node = null;
    },
  });
}

function timeLabel(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

export function mountDisplay(container) {
  return createRoot((dispose) => {
    const streamUrl = signal(STREAM_URL);
    const queue = streamResource(queueSource, {
      args: () => streamUrl.get(),
      fold: foldQueue,
      initial: EMPTY_QUEUE,
    });
    const q = computed(() => queue.value.get() ?? EMPTY_QUEUE);
    const countersVersion = computed(() => q.get().countersVersion);
    // the names: once, and again when the stream says they changed (or after a reconnect's snapshot)
    const counters = resource(
      async (version, abortSignal) => {
        if (!version) return null;
        const res = await fetch("/api/counters", { signal: abortSignal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      },
      { args: () => countersVersion.get() },
    );
    // resource.value keeps the last list while a restart loads (and when it fails), so the names do not blink on a
    // reconnect (@wcstack/signals README, 4.33)
    const counterList = computed(() => counters.value.get() ?? []);
    const rows = computed(() => counterRows(counterList.get(), q.get()));
    const status = computed(() => {
      const s = q.get();
      if (s.connected) return "";
      return s.everConnected ? "再接続中…" : "接続中…";
    });
    const now = signal(Date.now());
    const tick = setInterval(() => now.set(Date.now()), 1000);
    onCleanup(() => clearInterval(tick));

    const view = h("div", { class: "display" },
      h("header", { class: "display-header" },
        h("h1", null, "呼び出し番号"),
        h("p", { class: "clock", "data-testid": "clock" }, () => new Date(now.get()).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })),
      ),
      h("p", { class: () => (status.get() ? "banner" : "banner hidden"), role: "status", "data-testid": "conn" }, () => status.get()),
      h("section", { class: "counters" },
        For(() => rows.get(), (row, _i, current) =>
          h("div", { class: "counter", "data-counter": String(row.id) },
            h("p", { class: "counter-name" }, () => current().name),
            h("p", { class: "counter-number", "data-testid": `number-${row.id}` }, () => (current().number == null ? "—" : String(current().number))),
          ), { key: (r) => r.id }),
      ),
      h("section", { class: "side" },
        h("div", { class: "waiting" },
          h("h2", null, "お待ちの方"),
          h("p", { class: "waiting-count" }, h("span", { "data-testid": "waiting" }, () => String(q.get().waiting)), " 人"),
        ),
        h("div", { class: "recent" },
          h("h2", null, "最近の呼び出し"),
          h("ol", { "data-testid": "recent" },
            Index(() => q.get().last, (call) =>
              h("li", null,
                h("span", { class: "recent-number" }, () => String(call().number)),
                h("span", { class: "recent-counter" }, () => counterName(counterList.get(), call().counter)),
                h("span", { class: "recent-time" }, () => timeLabel(call().at)),
              )),
          ),
        ),
      ),
    );
    render(view, container);
    return { dispose, queue, counters, streamUrl };
  });
}
