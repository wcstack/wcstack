// The import worker's protocol, batching and batch keys — the worker module run under Node with a fake `self`.
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { generateRows, rowsToCsvText } from "../../scripts/make-csv.js";
import { encodeSjis } from "../../scripts/sjis-encode.js";
import { DISTRICTS, ITEMS } from "../../server/data.js";

const listeners = [];
const posted = [];
globalThis.self = {
  postMessage: (m) => posted.push(m),
  addEventListener: (type, fn) => listeners.push(fn),
};
const send = (data) => listeners.forEach((fn) => fn({ data }));
const settings = { year: 2026, pastPolicy: "warning", today: "2026-11-28" };

async function until(pred, ms = 10000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
}

// a fake server for /api/import/batches with the real contract
let server;
function fakeServer({ failFirst = 0 } = {}) {
  const registered = new Set();
  const keys = new Map();
  let fails = failFirst;
  const calls = [];
  const fetch = vi.fn(async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.key);
    if (fails > 0) {
      fails--;
      return new Response("{}", { status: 500 });
    }
    if (keys.has(body.key)) return Response.json({ accepted: 0, duplicates: keys.get(body.key), replayed: true });
    let accepted = 0;
    let duplicates = 0;
    for (const r of body.rows) {
      if (registered.has(r["受付番号"])) duplicates++;
      else (registered.add(r["受付番号"]), accepted++);
    }
    keys.set(body.key, accepted + duplicates);
    return Response.json({ accepted, duplicates });
  });
  return { fetch, registered, keys, calls };
}

const csv = rowsToCsvText(generateRows({ rows: 2500, errors: 2, seed: 9, today: "2026-11-28" }));
const fileUtf8 = new File([csv], "a.csv");
const fileSjis = new File([encodeSjis(csv)], "b.csv");

beforeAll(async () => {
  await import("../../public/js/import/worker.js");
});
beforeEach(() => {
  posted.length = 0;
  server = fakeServer();
  globalThis.fetch = server.fetch;
});

async function parse(jobId, file) {
  send({ type: "parse", jobId, file, districts: DISTRICTS, items: ITEMS, settings });
  await until(() => posted.some((m) => m.jobId === jobId && (m.type === "summary" || m.type === "error")));
  return posted.find((m) => m.jobId === jobId && m.type === "summary");
}

describe("import worker", () => {
  it("parses both encodings to the same summary; sends counts and 200 errors, not rows", async () => {
    const a = await parse(1, fileUtf8);
    const b = await parse(2, fileSjis);
    expect(a.summary.total).toBe(2500);
    expect(b.summary.encoding).toBe("shift_jis");
    expect(a.summary.encoding).toBe("utf-8");
    const strip = (s) => ({ ...s, encoding: "", ms: 0 });
    expect(strip(b.summary)).toEqual(strip(a.summary));
    expect(a.summary.firstErrors.length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(a).length).toBeLessThan(100000);
    expect(a.errorsCsv).toBeInstanceOf(Blob);
    const csvText = await a.errorsCsv.text();
    expect(csvText.split("\r\n").filter(Boolean)).toHaveLength(a.summary.errors + 1);
  });

  it("revalidates on a settings change without reading the file again", async () => {
    await parse(3, fileUtf8);
    const before = posted.filter((m) => m.type === "progress").length;
    send({ type: "settings", jobId: 3, settings: { ...settings, year: 2025 } });
    await until(() => posted.filter((m) => m.jobId === 3 && m.type === "summary").length === 2);
    const s = posted.filter((m) => m.jobId === 3 && m.type === "summary")[1].summary;
    expect(s.valid).toBe(0); // every row is outside 2025年度
    expect(posted.filter((m) => m.type === "progress").length).toBe(before); // no reading
  });

  it("ignores a settings message for another file", async () => {
    await parse(4, fileUtf8);
    const n = posted.length;
    send({ type: "settings", jobId: 99, settings });
    await new Promise((r) => setTimeout(r, 50));
    expect(posted.length).toBe(n);
  });

  it("registers the valid rows in batches of 1,000 with stable keys; again = replayed, no duplicates", async () => {
    const { summary } = await parse(5, fileUtf8);
    send({ type: "register", jobId: 5 });
    await until(() => posted.some((m) => m.type === "register-progress" && m.progress.phase === "done"));
    const done = posted.filter((m) => m.type === "register-progress").at(-1).progress;
    expect(done.total).toBe(Math.ceil(summary.valid / 1000));
    expect(done.accepted).toBe(summary.valid);
    expect(server.registered.size).toBe(summary.valid);
    const keys = [...server.calls];
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toMatch(/^[0-9a-f]+-[0-9a-f]+:2026:warning:2026-11-28:0$/);

    posted.length = 0;
    send({ type: "register", jobId: 5 });
    await until(() => posted.some((m) => m.type === "register-progress" && m.progress.phase === "done"));
    const again = posted.filter((m) => m.type === "register-progress").at(-1).progress;
    expect(again.accepted).toBe(0);
    expect(again.replayed).toBe(done.total);
    expect(server.registered.size).toBe(summary.valid);
    expect(server.calls.slice(keys.length)).toEqual(keys); // the same keys
  });

  it("a failed batch is retried with the same key and registered once", async () => {
    server = fakeServer({ failFirst: 2 });
    globalThis.fetch = server.fetch;
    const { summary } = await parse(6, fileSjis);
    send({ type: "register", jobId: 6 });
    await until(() => posted.some((m) => m.type === "register-progress" && ["done", "error"].includes(m.progress.phase)));
    const done = posted.filter((m) => m.type === "register-progress").at(-1).progress;
    expect(done.phase).toBe("done");
    expect(server.calls[0]).toBe(server.calls[1]);
    expect(server.calls[1]).toBe(server.calls[2]);
    expect(server.registered.size).toBe(summary.valid);
  });

  it("a second file replaces the first: nothing of the first is reported after it", async () => {
    send({ type: "parse", jobId: 7, file: new File([csv.repeat(1)], "x.csv"), districts: DISTRICTS, items: ITEMS, settings });
    send({ type: "parse", jobId: 8, file: fileSjis, districts: DISTRICTS, items: ITEMS, settings });
    await until(() => posted.some((m) => m.jobId === 8 && m.type === "summary"));
    await new Promise((r) => setTimeout(r, 50));
    expect(posted.some((m) => m.jobId === 7 && m.type === "summary")).toBe(false);
  });

  it("a field that never closes its quote is reported as an error row", async () => {
    const broken = rowsToCsvText(generateRows({ rows: 20, errors: 0, seed: 1, today: "2026-11-28" }), { brokenQuote: true });
    const { summary } = await parse(9, new File([broken], "q.csv"));
    expect(summary.firstErrors.at(-1)).toMatchObject({ row: 22, reasons: expect.stringContaining("引用符が閉じていない") });
  });

  it("a wrong header is an error", async () => {
    send({ type: "parse", jobId: 10, file: new File(["a,b\r\n1,2\r\n"], "x.csv"), districts: DISTRICTS, items: ITEMS, settings });
    await until(() => posted.some((m) => m.jobId === 10 && m.type === "error"));
  });
});
