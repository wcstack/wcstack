// The import worker (module worker, run by <wcs-worker src="/js/import/worker.js">).
// In:  { type: "parse", jobId, file, districts, items, settings }  — the File itself (structured clone), not its text
//      { type: "settings", jobId, settings }                        — validate again from what is kept
//      { type: "register", jobId } / { type: "register-stop", jobId }
// Out: { type: "progress", jobId, rows, bytes, encoding }            — at most every 100 ms
//      { type: "summary", jobId, summary, errorsCsv: Blob }           — counts and the first 200 errors only
//      { type: "error", jobId, message }
//      { type: "register-progress", jobId, progress }
// The rows never go to the page. What is kept per row for revalidation is compact (typed arrays).
import { CsvParser, detectEncoding, decoderFor, csvEscape } from "./csv.js";
import { HEADER, BIT, prepareMasters, checkRow, settingsContext, settingsBits, classify, reasonsOf } from "./validate.js";

const PROGRESS_MS = 100;
const FIRST_ERRORS = 200;
const BATCH = 1000;

/** @type {any} */
let job = null;
let registerAbort = null;

class Grow {
  constructor(Type, n = 65536) {
    this.Type = Type;
    this.a = new Type(n);
    this.length = 0;
  }
  push(v) {
    if (this.length === this.a.length) {
      const b = new this.Type(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.length++] = v;
  }
}

function post(msg, transfer) {
  self.postMessage(msg, transfer ?? []);
}

/** FNV-1a over the bytes: the file's fingerprint for the batch keys */
function fnv(h, bytes) {
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

async function readFile(file, onText, isCancelled, onProgress) {
  const reader = file.stream().getReader();
  let decoder = null;
  let encoding = "";
  let bytes = 0;
  let hash = 2166136261;
  let lastProgress = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (isCancelled()) {
      reader.cancel();
      return null;
    }
    if (done) break;
    if (!decoder) {
      encoding = detectEncoding(value);
      decoder = decoderFor(encoding);
    }
    hash = fnv(hash, value);
    bytes += value.length;
    onText(decoder.decode(value, { stream: true }));
    const now = performance.now();
    if (now - lastProgress >= PROGRESS_MS) {
      lastProgress = now;
      onProgress(bytes, encoding);
    }
  }
  if (decoder) onText(decoder.decode());
  return { encoding: encoding || "utf-8", bytes, fingerprint: `${hash.toString(16)}-${file.size.toString(16)}` };
}

async function parse(msg) {
  const masters = prepareMasters(msg.districts ?? [], msg.items ?? []);
  const me = {
    id: msg.jobId,
    file: msg.file,
    masters,
    settings: msg.settings,
    cancelled: false,
    bits: new Grow(Uint16Array),
    recv: new Grow(Int32Array),
    reserve: new Grow(Int32Array),
    district: new Grow(Uint8Array),
    category: new Grow(Uint8Array),
    dupOf: new Map(), // row → first row, for duplicates only
    receipts: [], // 受付番号 per row (error report)
    headerOk: true,
    unterminated: 0,
    encoding: "",
    fingerprint: "",
    started: performance.now(),
    ms: 0,
    done: false,
  };
  job = me;
  const seen = new Map();
  let rows = 0;
  const parser = new CsvParser((fields, recordNo) => {
    if (recordNo === 1) {
      me.headerOk = fields.map((f) => f.replace(/^﻿/, "").trim()).join(",") === HEADER.join(",");
      return;
    }
    const r = checkRow(fields, masters, seen, recordNo);
    me.bits.push(r.bits);
    me.recv.push(r.recv);
    me.reserve.push(r.reserve);
    me.district.push(r.district);
    me.category.push(r.category);
    if (r.dupOf) me.dupOf.set(recordNo, r.dupOf);
    me.receipts.push(r.receipt);
    rows++;
  });
  let result;
  try {
    result = await readFile(
      me.file,
      (text) => parser.push(text),
      () => me.cancelled || job !== me,
      (bytes, encoding) => post({ type: "progress", jobId: me.id, rows, bytes, encoding }),
    );
  } catch (e) {
    if (job === me) post({ type: "error", jobId: me.id, message: `ファイルを読めませんでした: ${e.message}` });
    return;
  }
  if (!result) return; // cancelled: nothing is kept (job was replaced or dropped)
  const end = parser.end();
  if (end) me.unterminated = end.unterminatedQuote;
  me.encoding = result.encoding;
  me.fingerprint = result.fingerprint;
  me.ms = performance.now() - me.started;
  me.done = true;
  if (!me.headerOk) {
    post({ type: "error", jobId: me.id, message: "見出し行が粗大ごみ受付システムの形式と違います" });
    job = null;
    return;
  }
  post({ type: "progress", jobId: me.id, rows, bytes: result.bytes, encoding: me.encoding });
  postSummary(me);
}

/** counts, first errors and the full error CSV under the current settings */
function evaluate(me) {
  const ctx = settingsContext(me.settings);
  const n = me.bits.length;
  const dCount = me.masters.districts.map(() => ({ valid: 0, errors: 0 }));
  const cCount = me.masters.categories.map(() => ({ valid: 0, errors: 0 }));
  const firstErrors = [];
  const csv = ["﻿行番号,受付番号,理由"];
  let valid = 0;
  let errors = 0;
  let warnings = 0;
  const validMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const row = i + 2;
    const bits = me.bits.a[i] | settingsBits(me.recv.a[i], me.reserve.a[i], ctx);
    const { errorBits, warningBits } = classify(bits, ctx);
    const d = me.district.a[i];
    const c = me.category.a[i];
    if (errorBits) {
      errors++;
      if (d !== 255) dCount[d].errors++;
      if (c !== 255) cCount[c].errors++;
      const reasons = reasonsOf(errorBits, me.dupOf.get(row) ?? 0);
      if (firstErrors.length < FIRST_ERRORS) firstErrors.push({ row, receipt: me.receipts[i], reasons });
      csv.push(`${row},${csvEscape(me.receipts[i])},${csvEscape(reasons)}`);
    } else {
      valid++;
      validMask[i] = 1;
      if (warningBits) warnings++;
      if (d !== 255) dCount[d].valid++;
      if (c !== 255) cCount[c].valid++;
    }
  }
  if (me.unterminated) {
    errors++;
    const reasons = "引用符が閉じていない（この行から後は読めませんでした）";
    if (firstErrors.length < FIRST_ERRORS) firstErrors.push({ row: me.unterminated, receipt: "", reasons });
    csv.push(`${me.unterminated},,${csvEscape(reasons)}`);
  }
  return {
    validMask,
    summary: {
      total: n + (me.unterminated ? 1 : 0),
      valid,
      errors,
      warnings,
      byDistrict: me.masters.districts.map((dd, i) => ({ name: `${dd.code} ${dd.name}`, ...dCount[i] })),
      byCategory: me.masters.categories.map((name, i) => ({ name, ...cCount[i] })),
      firstErrors,
      encoding: me.encoding,
      ms: Math.round(me.ms),
      settingsKey: `${me.settings.year}:${me.settings.pastPolicy}:${me.settings.today}`,
      validBatches: Math.ceil(valid / BATCH),
    },
    errorsCsv: new Blob([csv.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }),
  };
}

function postSummary(me) {
  const { summary, errorsCsv, validMask } = evaluate(me);
  me.validMask = validMask;
  post({ type: "summary", jobId: me.id, summary, errorsCsv });
}

async function register(msg) {
  const me = job;
  if (!me || me.id !== msg.jobId || !me.done) return;
  registerAbort?.abort();
  const abort = new AbortController();
  registerAbort = abort;
  const settingsKey = `${me.settings.year}:${me.settings.pastPolicy}:${me.settings.today}`;
  const total = Math.ceil(me.validMask.reduce((a, b) => a + b, 0) / BATCH);
  const progress = { phase: "sending", sent: 0, total, accepted: 0, duplicates: 0, replayed: 0, error: "" };
  const report = () => post({ type: "register-progress", jobId: me.id, progress: { ...progress } });
  report();
  let batch = [];
  let batchNo = 0;
  let failed = false;
  const send = async (rows) => {
    const key = `${me.fingerprint}:${settingsKey}:${batchNo}`;
    const body = JSON.stringify({ key, year: me.settings.year, rows });
    for (let attempt = 0; attempt < 3; attempt++) {
      if (abort.signal.aborted) throw new DOMException("stopped", "AbortError");
      let res;
      try {
        res = await fetch("/api/import/batches", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: abort.signal });
      } catch (e) {
        if (abort.signal.aborted) throw e;
        res = null;
      }
      if (res && res.ok) {
        const r = await res.json();
        progress.accepted += r.accepted;
        progress.duplicates += r.duplicates;
        if (r.replayed) progress.replayed++;
        progress.sent++;
        batchNo++;
        report();
        return;
      }
      if (res && res.status >= 400 && res.status < 500 && res.status !== 429) break;
      await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
    }
    throw new Error(`バッチ ${batchNo + 1} を登録できませんでした`);
  };
  // read the file again and send the valid rows; the keys make every batch idempotent on the server
  let rowIndex = 0;
  const queue = [];
  const parser = new CsvParser((fields, recordNo) => {
    if (recordNo === 1) return;
    const i = rowIndex++;
    if (!me.validMask[i]) return;
    const row = {};
    for (let k = 0; k < HEADER.length; k++) row[HEADER[k]] = fields[k];
    batch.push(row);
    if (batch.length === BATCH) {
      queue.push(batch);
      batch = [];
    }
  });
  try {
    const reader = me.file.stream().getReader();
    const decoder = decoderFor(me.encoding);
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
      while (queue.length) await send(queue.shift());
      if (abort.signal.aborted) throw new DOMException("stopped", "AbortError");
    }
    parser.push(decoder.decode());
    parser.end();
    if (batch.length) queue.push(batch);
    while (queue.length) await send(queue.shift());
    progress.phase = "done";
  } catch (e) {
    failed = true;
    progress.phase = e.name === "AbortError" ? "stopped" : "error";
    progress.error = e.name === "AbortError" ? "" : e.message;
  }
  if (registerAbort === abort) registerAbort = null;
  report();
  void failed;
}

self.addEventListener("message", (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "parse") {
    if (job) job.cancelled = true;
    job = null;
    parse(msg);
  } else if (msg.type === "settings") {
    if (!job || job.id !== msg.jobId) return;
    job.settings = msg.settings;
    if (job.done) postSummary(job); // a setting changed while reading is used when reading ends
  } else if (msg.type === "cancel") {
    if (job && job.id === msg.jobId) {
      job.cancelled = true;
      job = null;
    }
  } else if (msg.type === "register") {
    register(msg);
  } else if (msg.type === "register-stop") {
    registerAbort?.abort();
  }
});
