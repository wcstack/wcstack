// State of the staff console (/ and /import). One root <wcs-state> for both routes: the state outlives the
// routes, so an answer keeps streaming and an import keeps reading while the other page is shown.
import { EMPTY_ANSWER, createAnswerFold } from "./answer/fold.js";
import { renderMarkdown, installAnswerPolicy } from "./answer/markdown.js";
import { openAnswerStream } from "./answer/source.js";
// defineState is an identity function; it gives `this` its type for tsc (checkJs) — one small file
import { defineState } from "https://esm.run/@wcstack/state/define";

// Every html: binding goes through the sanitizer, also where Trusted Types is not enforced.
installAnswerPolicy();

const foldAnswer = createAnswerFold(renderMarkdown);
const MAX_TURNS = 10;

/**
 * @typedef {{ k: number, html: string }} Block
 * @typedef {{ n: number, id: string, title: string, url: string }} Source
 * @typedef {{ id: string, q: string, md: string, blocks: Block[], tail: string, tokens: number,
 *   sources: Source[], phase: string, ms: number, error: string }} Turn
 * @typedef {{ code: string, name: string }} District
 * @typedef {{ code: string, name: string, category: string, fee: number }} Item
 * @typedef {{ name: string, valid: number, errors: number }} CountRow
 * @typedef {{ row: number, receipt: string, reasons: string }} ErrorRow
 * @typedef {{ total: number, valid: number, errors: number, warnings: number, byDistrict: CountRow[],
 *   byCategory: CountRow[], firstErrors: ErrorRow[], encoding: string, ms: number, settingsKey: string,
 *   validBatches: number }} Summary
 */

/** A deep plain copy: what crosses into the worker must be cloneable, and state values are proxies. */
function plain(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

function newTurn(id, q) {
  return { id, q, md: "", blocks: [], tail: "", tokens: 0, sources: [], phase: "streaming", ms: 0, error: "" };
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default defineState({
  // ------------------------------------------------------------------ router
  routeName: "",
  /** true once the bindings are in place ($connectedCallback runs after the first binding pass) */
  ready: false,

  // ------------------------------------------------------------------ 問い合わせ
  question: "",
  /** @type {{ id: string, question: string, history: { q: string, a: string }[] } | null} */
  request: null,
  /** the conversation on the page. The turn being streamed is one of the rows: each landing of the stream is written
   * into it by path (turns.N.tail …), so the row and its finished blocks keep their DOM.
   * @type {Turn[]} */
  turns: [],
  /** what <wcs-storage> keeps (sessionStorage): a copy of `turns`, written only when a turn starts or ends — never
   * per token. null until storage has loaded.
   * workaround: storage bound to `turns` itself is wcs/input-nested-write (turns.N.* is written per token), and the
   * fix the lint suggests would save on every token. @type {Turn[] | null} */
  savedTurns: null,
  restored: false,
  /** id of the turn being streamed, or null */
  liveId: null,
  /** set on pagehide: an answer cut off because the page goes (reload, closing the tab) is 中断, not エラー */
  leaving: false,

  $stream: {
    answer: {
      // request null: no run — not started on load, and stopped with what it folded kept (4.33)
      args: (s) => s.request,
      source: (req, signal) => openAnswerStream(plain(req), signal),
      fold: foldAnswer,
      initial: EMPTY_ANSWER,
    },
  },

  get liveIndex() {
    const id = this.liveId;
    return id ? this.turns.findIndex((t) => t.id === id) : -1;
  },
  get hasTurns() {
    return this.turns.length > 0;
  },
  get isStreaming() {
    return this.liveId !== null;
  },
  get canRegenerate() {
    return this.turns.length > 0;
  },
  get askDisabled() {
    return this.question.trim() === "";
  },
  get answerError() {
    return this["$streamError.answer"];
  },
  get answerStreamStatus() {
    return this["$streamStatus.answer"];
  },
  /** every knowledge-base article the conversation has used, first use first @returns {Source[]} */
  get usedArticles() {
    const seen = new Map();
    for (const list of this.$getAll("turns.*.sources", [])) {
      for (const s of list ?? []) if (!seen.has(s.id)) seen.set(s.id, { n: seen.size + 1, id: s.id, title: s.title, url: s.url });
    }
    return [...seen.values()];
  },
  get "turns.*.statusLabel"() {
    const phase = this[".phase"];
    const tokens = this[".tokens"];
    if (phase === "streaming") {
      return this[".id"] === this.liveId ? `生成中… ${tokens} トークン` : "中断（再読み込みのため）";
    }
    if (phase === "done") return `完了（${(this[".ms"] / 1000).toFixed(1)} 秒・${tokens} トークン）`;
    if (phase === "stopped") return this[".error"] ? `中断（${this[".error"]}・${tokens} トークン）` : `中断（${tokens} トークン）`;
    if (phase === "error") return `エラー: ${this[".error"]}`;
    return "";
  },
  get "turns.*.isError"() {
    return this[".phase"] === "error";
  },
  get "turns.*.canRetry"() {
    return this[".phase"] === "error" && this.$1 === this.turns.length - 1;
  },
  get "turns.*.sources.*.anchor"() {
    return `cite-${this["turns.*.id"]}-${this[".n"]}`;
  },

  historyFor(turns) {
    return turns
      .filter((t) => t.phase === "done")
      .slice(-MAX_TURNS)
      .map((t) => ({ q: t.q, a: t.md }));
  },

  /** copies the conversation for <wcs-storage> (new objects: one object in two lists is a documented limitation) */
  persist() {
    this.savedTurns = this.turns.map((t) => ({ ...t }));
  },

  /** ends the live turn with a phase; keeps what arrived */
  finishLive(phase, error = "") {
    const i = this.liveIndex;
    this.liveId = null;
    if (i < 0) return;
    this[`turns.${i}.phase`] = phase;
    this[`turns.${i}.error`] = error;
    this.persist();
  },

  startTurn(q) {
    if (this.liveId) this.finishLive("stopped");
    const id = crypto.randomUUID();
    const turns = this.turns;
    const history = this.historyFor(turns);
    this.turns = turns.concat(newTurn(id, q)).slice(-MAX_TURNS);
    this.liveId = id;
    this.persist();
    // a new request object: the stream restarts (the old run is aborted, its late chunks dropped)
    this.request = { id, question: q, history };
  },

  ask() {
    const q = this.question.trim();
    if (!q) return;
    this.startTurn(q);
    this.question = "";
  },
  questionKey(e) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      this.ask();
    }
  },
  stop() {
    if (!this.liveId) return;
    this.finishLive("stopped");
    this.request = null; // args returns null: the running fetch is aborted, and what arrived stays
  },
  /** asks the last question again; the new answer replaces the old one */
  regenerate() {
    const turns = this.turns;
    const last = turns.at(-1);
    if (!last) return;
    this.liveId = null;
    this.turns = turns.slice(0, -1);
    this.startTurn(last.q);
  },
  retry() {
    this.regenerate();
  },
  newConversation() {
    this.liveId = null;
    this.request = null;
    this.turns = [];
    this.persist();
  },
  /** citation links: scroll to the source item instead of navigating.
   * workaround: under <base href="/"> an in-page "#…" href resolves to "/#…", a navigation I did not want to hand to
   * the router (not tested without this handler; the e2e test checks the URL stays "/") */
  answerClick(e) {
    const a = e.target.closest?.("a.cite");
    if (!a) return;
    e.preventDefault();
    const id = a.getAttribute("href").slice(1);
    document.getElementById(id)?.scrollIntoView({ block: "nearest" });
    document.getElementById(id)?.classList.add("flash");
    setTimeout(() => document.getElementById(id)?.classList.remove("flash"), 1200);
  },

  // ------------------------------------------------------------------ 取り込み
  /** @type {{ value: District[] | null, loading: boolean, error: any, status: number }} */
  districtsFetch: { value: null, loading: false, error: null, status: 0 },
  /** @type {{ value: Item[] | null, loading: boolean, error: any, status: number }} */
  itemsFetch: { value: null, loading: false, error: null, status: 0 },
  settings: { year: 2026, pastPolicy: "error" },
  today: "",
  filter: "",
  dragging: false,
  importJob: { id: 0, fileName: "", size: 0, phase: "idle", rows: 0, bytes: 0, encoding: "", error: "", ms: 0 },
  /** @type {Summary | null} */
  summary: null,
  errorsCsvUrl: "",
  register: { phase: "idle", sent: 0, total: 0, accepted: 0, duplicates: 0, replayed: 0, error: "" },
  workerError: null,
  workerRunning: false,
  $commandTokens: ["toWorker", "stopWorker", "startWorker"],
  $eventTokens: ["fromWorker"],

  get mastersReady() {
    return Array.isArray(this["districtsFetch.value"]) && Array.isArray(this["itemsFetch.value"]);
  },
  get mastersError() {
    const e = this["districtsFetch.error"] ?? this["itemsFetch.error"];
    return e ? "地区・品目マスタを読み込めませんでした" : "";
  },
  get isReading() {
    return this["importJob.phase"] === "reading";
  },
  get isRegistering() {
    return this["register.phase"] === "sending";
  },
  get importPercent() {
    const size = this["importJob.size"];
    return size ? Math.min(100, Math.floor((this["importJob.bytes"] / size) * 100)) : 0;
  },
  get importStatusLabel() {
    const phase = this["importJob.phase"];
    if (phase === "reading") return `読み込み中… ${this["importJob.rows"].toLocaleString("ja-JP")} 行・${(this["importJob.bytes"] / 1048576).toFixed(1)} MB（${this.importPercent}%）`;
    if (phase === "done") return `完了（${(this["importJob.ms"] / 1000).toFixed(2)} 秒）`;
    if (phase === "cancelled") return "中止しました（読み込んだ内容は破棄しました）";
    if (phase === "error") return `エラー: ${this["importJob.error"]}`;
    return "";
  },
  get navImportBadge() {
    return this.isReading ? `${this.importPercent}%` : "";
  },
  get encodingLabel() {
    const e = this["importJob.encoding"];
    return e === "utf-8-bom" ? "UTF-8（BOMあり）" : e === "utf-8" ? "UTF-8（BOMなし）" : e === "shift_jis" ? "Shift_JIS" : "";
  },
  get settingsKey() {
    return `${this["settings.year"]}:${this["settings.pastPolicy"]}:${this.today}`;
  },
  get summaryStale() {
    return !!this.summary && this["summary.settingsKey"] !== this.settingsKey;
  },
  /** @returns {CountRow[]} */
  get districtRows() {
    const f = this.filter.trim();
    const rows = this["summary.byDistrict"] ?? [];
    return f ? rows.filter((r) => r.name.includes(f)) : rows;
  },
  /** @returns {CountRow[]} */
  get categoryRows() {
    const f = this.filter.trim();
    const rows = this["summary.byCategory"] ?? [];
    return f ? rows.filter((r) => r.name.includes(f)) : rows;
  },
  /** @returns {ErrorRow[]} */
  get errorRows() {
    const f = this.filter.trim();
    const rows = this["summary.firstErrors"] ?? [];
    return f ? rows.filter((r) => r.receipt.includes(f) || r.reasons.includes(f) || String(r.row) === f) : rows;
  },
  get registerLabel() {
    const r = this.register;
    if (r.phase === "idle") return "";
    const base = `${r.sent} / ${r.total} バッチ・登録 ${r.accepted.toLocaleString("ja-JP")} 件・重複 ${r.duplicates.toLocaleString("ja-JP")} 件`;
    if (r.phase === "sending") return `登録中… ${base}`;
    if (r.phase === "done") return `登録完了: ${base}${r.replayed ? `（登録済みのバッチ ${r.replayed} 件は再送のみ）` : ""}`;
    if (r.phase === "stopped") return `登録を止めました: ${base}`;
    return `登録エラー: ${r.error}（${base}）— もう一度「登録」を押すと続きから送ります`;
  },
  get canRegister() {
    return this["importJob.phase"] === "done" && !!this.summary && this["summary.valid"] > 0 && !this.summaryStale && !this.isRegistering;
  },
  get workerErrorLabel() {
    const e = this.workerError;
    return e ? `ワーカーのエラー: ${e.message ?? e.name ?? e}` : "";
  },

  $connectedCallback() {
    this.today = localToday();
    this.ready = true;
    // workaround: wcstack has no page-lifecycle input; the fetch a reload aborts fails as a network error before the
    // page goes (measured in all three browsers; before pagehide), and would be saved as エラー. WebKit fires
    // beforeunload on router navigations too, so the flag drops again when the page stays.
    addEventListener("beforeunload", () => {
      this.leaving = true;
      setTimeout(() => {
        this.leaving = false;
      }, 1000);
    });
  },

  /** the rules the worker validates with — plain copies, never the state's own objects */
  rulesMessage() {
    return {
      districts: plain(this["districtsFetch.value"]),
      items: plain(this["itemsFetch.value"]),
      settings: { year: Number(this["settings.year"]), pastPolicy: String(this["settings.pastPolicy"]), today: this.today },
    };
  },

  startImport(file) {
    if (!file) return;
    if (!this.mastersReady) {
      this["importJob.error"] = "地区・品目マスタがまだ読み込まれていません";
      this["importJob.phase"] = "error";
      return;
    }
    const id = this["importJob.id"] + 1;
    // a fresh worker for every file: the old file stops at once (terminate), nothing of it stays
    this.$command.stopWorker.emit();
    this.$command.startWorker.emit();
    this.importJob = { id, fileName: file.name, size: file.size, phase: "reading", rows: 0, bytes: 0, encoding: "", error: "", ms: 0 };
    this.summary = null;
    this.setErrorsCsv(null);
    this.register = { phase: "idle", sent: 0, total: 0, accepted: 0, duplicates: 0, replayed: 0, error: "" };
    this.$command.toWorker.emit({ type: "parse", jobId: id, file, ...this.rulesMessage() });
  },
  fileChosen(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // choosing the same file again fires change again
    this.startImport(file);
  },
  dragOver() {
    this.dragging = true;
  },
  dragLeave() {
    this.dragging = false;
  },
  fileDropped(e) {
    this.dragging = false;
    this.startImport(e.dataTransfer?.files?.[0]);
  },
  cancelImport() {
    if (!this.isReading && !this.isRegistering) return;
    this.$command.stopWorker.emit(); // stops at once; the worker's memory goes with it
    this.$command.startWorker.emit();
    if (this.isReading) {
      this.importJob = { ...this.importJob, phase: "cancelled" };
      this.summary = null;
      this.setErrorsCsv(null);
    }
    if (this.isRegistering) this["register.phase"] = "stopped";
  },
  startRegister() {
    if (!this.canRegister) return;
    this.register = { phase: "sending", sent: 0, total: this["summary.validBatches"], accepted: 0, duplicates: 0, replayed: 0, error: "" };
    this.$command.toWorker.emit({ type: "register", jobId: this["importJob.id"] });
  },
  stopRegister() {
    if (!this.isRegistering) return;
    this.$command.toWorker.emit({ type: "register-stop", jobId: this["importJob.id"] });
  },
  setErrorsCsv(blob) {
    if (this.errorsCsvUrl) URL.revokeObjectURL(this.errorsCsvUrl);
    this.errorsCsvUrl = blob ? URL.createObjectURL(blob) : "";
  },

  $watch: {
    // what storage had when the page loaded becomes the conversation, once
    savedTurns(v) {
      if (this.restored) return;
      this.restored = true;
      if (Array.isArray(v) && this.turns.length === 0) this.turns = v.slice(-MAX_TURNS);
    },
    // every landing of the stream: copy into the turn that owns it (the stream's value is the live answer only — the
    // next question starts it again from initial — while the conversation keeps every turn)
    answer(v) {
      const i = this.liveIndex;
      if (!v || !v.id || i < 0 || v.id !== this.liveId) return; // a reset to initial, or an old run
      const row = `turns.${i}`;
      // by path: only what changed is written; the row keeps its DOM and storage is not written per token
      if (v.blocks !== this[`${row}.blocks`]) this[`${row}.blocks`] = v.blocks;
      if (v.sources !== this[`${row}.sources`]) this[`${row}.sources`] = v.sources;
      this[`${row}.tail`] = v.tail;
      this[`${row}.tokens`] = v.tokens;
      this[`${row}.md`] = v.md;
      this[`${row}.ms`] = v.ms;
      if (v.phase === "done") this.finishLive("done");
    },
    answerError(err) {
      if (!err || !this.liveId) return;
      if (this.leaving) return this.finishLive("stopped", "ページを離れたため");
      // an AnswerError is ours (server error line, silence, truncation…); anything else is the body reader failing
      // (a cut connection: "network error", "Load failed") — or a bug, which this label must not call a network cut
      const msg = err.name === "AnswerError" ? err.message : "応答を受け取れませんでした（" + (err.message || err.name) + "）";
      this.finishLive("error", msg);
    },
    // a refused post or a worker that failed to start: the read cannot go on
    workerError(err) {
      if (!err || !this.isReading) return;
      this.importJob = { ...this.importJob, phase: "error", error: `ワーカーが止まりました（${err.message ?? err.name ?? err}）` };
    },
    // a setting changed: validate again in the worker, without reading the file again
    settingsKey() {
      const phase = this["importJob.phase"];
      if (phase !== "reading" && phase !== "done") return;
      this.$command.toWorker.emit({ type: "settings", jobId: this["importJob.id"], settings: this.rulesMessage().settings });
    },
  },

  $on: {
    fromWorker(state, event) {
      const m = event.detail;
      if (!m || m.jobId !== state["importJob.id"]) return; // a message of an earlier file
      if (m.type === "progress") {
        state.importJob = { ...state.importJob, rows: m.rows, bytes: m.bytes, encoding: m.encoding || state["importJob.encoding"] };
      } else if (m.type === "summary") {
        state.summary = m.summary;
        state.setErrorsCsv(m.errorsCsv);
        if (state["importJob.phase"] === "reading") {
          state.importJob = { ...state.importJob, phase: "done", rows: m.summary.total, bytes: state["importJob.size"], encoding: m.summary.encoding, ms: m.summary.ms };
        }
      } else if (m.type === "error") {
        state.importJob = { ...state.importJob, phase: "error", error: m.message };
      } else if (m.type === "register-progress") {
        state.register = { ...state.register, ...m.progress };
      }
    },
  },
});
