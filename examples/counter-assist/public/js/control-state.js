// 呼び出し操作 — @wcstack/state. The same stream and the same fold as the display.
import { EMPTY_QUEUE, foldQueue, counterName } from "./queue/fold.js";
// defineState is an identity function; it gives `this` its type for tsc (checkJs) — one small file
import { defineState } from "https://esm.run/@wcstack/state/define";

/**
 * @typedef {{ id: number, name: string }} Counter
 * @typedef {{ id: number, name: string, number: number | null, callBody: { counter: number } | null,
 *   callTrigger: boolean, calling: boolean, callError: any, callResult: any,
 *   renameText: string, renameBody: { name: string } | null, renameTrigger: boolean, renaming: boolean, renameError: any }} Row
 */

function newRow(c) {
  return {
    id: c.id, name: c.name, number: null,
    callBody: null, callTrigger: false, calling: false, callError: null, callResult: null,
    renameText: c.name, renameBody: null, renameTrigger: false, renaming: false, renameError: null,
  };
}

export default defineState({
  /** @type {import("./queue/fold.js").Queue} */
  queue: EMPTY_QUEUE,
  sseConnected: false,
  streamUrl: "/api/queue/stream",
  /** @type {{ value: Counter[] | null, loading: boolean, error: any, status: number }} */
  countersFetch: { value: null, loading: false, error: null, status: 0 },
  /** one row per counter, each with its own <wcs-fetch> (one element = one request at a time) @type {Row[]} */
  rows: [],
  takeTrigger: false,
  taking: false,
  takeError: null,
  /** @type {{ number: number } | null} */
  takeResult: null,
  lastTaken: "",
  $commandTokens: ["reloadCounters"],
  $eventTokens: ["queueEvent"],

  get connLabel() {
    if (this.sseConnected) return "接続中";
    return this["queue.everConnected"] ? "再接続中…" : "接続しています…";
  },
  get isDisconnected() {
    return !this.sseConnected;
  },
  get "rows.*.numberLabel"() {
    const cur = this["queue.current"].find((c) => c.counter === this[".id"]);
    return cur?.number == null ? "—" : String(cur.number);
  },
  get "rows.*.callErrorLabel"() {
    const e = this[".callError"];
    if (!e) return "";
    if (e.status === 409) return "待っている人がいません";
    return `呼び出しに失敗しました（${e.status || "通信エラー"}）`;
  },
  get "rows.*.renameUrl"() {
    return "/api/counters/" + this[".id"];
  },
  get "rows.*.callDisabled"() {
    return this[".calling"] || this["queue.waiting"] === 0;
  },
  /** @returns {{ number: number, name: string, at: string }[]} */
  get recent() {
    const counters = this["countersFetch.value"];
    return this["queue.last"].map((c) => ({ number: c.number, name: counterName(counters, c.counter), at: new Date(c.at).toLocaleTimeString("ja-JP") }));
  },
  get takeErrorLabel() {
    return this.takeError ? `受付に失敗しました（${this["takeError.status"] || "通信エラー"}）` : "";
  },

  call(e, i) {
    this[`rows.${i}.callError`] = null;
    this[`rows.${i}.callBody`] = { counter: this[`rows.${i}.id`] };
    this[`rows.${i}.callTrigger`] = true;
  },
  rename(e, i) {
    const name = String(this[`rows.${i}.renameText`]).trim();
    if (!name) return;
    this[`rows.${i}.renameBody`] = { name };
    this[`rows.${i}.renameTrigger`] = true;
  },
  take() {
    this.takeError = null;
    this.takeTrigger = true;
  },

  $watch: {
    // the names: build the rows when the list arrives, keep what each row is doing
    "countersFetch.value"(list) {
      if (!Array.isArray(list)) return;
      const old = new Map(this.rows.map((r) => [r.id, r]));
      this.rows = list.map((c) => {
        const r = old.get(c.id);
        return r ? { ...r, name: c.name, renameText: r.renaming ? r.renameText : c.name } : newRow(c);
      });
    },
    "queue.countersVersion"(v, prev) {
      if (v > 1 && v !== prev) this.$command.reloadCounters.emit();
    },
    takeResult(r) {
      if (r?.number) this.lastTaken = `受付番号 ${r.number} をお渡しください`;
    },
  },

  $on: {
    queueEvent(state, event) {
      const next = foldQueue(state.queue, { type: "message", ...event.detail });
      if (next !== state.queue) state.queue = next;
    },
  },
});
