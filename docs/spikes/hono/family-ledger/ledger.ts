// The household budget itself (memory): entries, budgets, receipts, sessions, and the log of what changed,
// which the event stream reads. Nothing here knows Hono except the type of an open stream.
import zlib from "node:zlib";
import type { SSEStreamingApi } from "hono/streaming";

export type User = { id: number; name: string };
export type Entry = {
  id: number; date: string; amount: number; categoryId: string; memo: string; receiptUrl: string | null;
  createdBy: User; version: number; updatedAt: string;
};
export type StreamClient = { stream: SSEStreamingApi };
type EventRecord = { id: number; event: string; data: unknown };

export const MAX_RECEIPT = 5 * 1024 * 1024;

export const USERS: Record<string, User & { password: string }> = {
  "mom@example.com": { id: 1, name: "母", password: "pass" },
  "dad@example.com": { id: 2, name: "父", password: "pass" },
};
export const CATEGORIES = [
  { id: "food", name: "食費", color: "#e8590c" },
  { id: "daily", name: "日用品", color: "#1c7ed6" },
  { id: "transport", name: "交通", color: "#2f9e44" },
  { id: "fun", name: "娯楽", color: "#ae3ec9" },
  { id: "other", name: "その他", color: "#868e96" },
];
export const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));

// a tiny striped PNG for the seeded receipts
function crc32(buf: Buffer): number {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]!) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w: number, h: number, [r, g, b]: [number, number, number]): Buffer<ArrayBuffer> {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const stripe = (x + y) % 16 < 8 ? 0 : 30;
      raw[o] = Math.min(255, r + stripe); raw[o + 1] = Math.min(255, g + stripe); raw[o + 2] = Math.min(255, b + stripe);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function seed() {
  const S = {
    nextId: 1, seq: 0, events: [] as EventRecord[],
    entries: new Map<number, Entry>(), budgets: new Map<string, Record<string, number>>(),
    receipts: new Map<string, { type: string; data: Uint8Array<ArrayBuffer> }>(),
    sessions: new Map<string, { user: User; expiresAt: number }>(),
    clients: new Map<string, Entry>(),                      // by clientId: the first answer, given again
    streams: new Set<StreamClient>(), ttl: 30 * 60 * 1000, downUntil: 0, maxReceipt: MAX_RECEIPT,
    log: {
      streams: [] as { at: number; status: number; lastEventId: string | null }[],
      uploads: [] as { at: number; entryId: number; auth: "header" | "query" | "none"; status: number }[],
    },
  };
  const add = (date: string, amount: number, categoryId: string, memo: string, user: 1 | 2, receipt?: [number, number, number]) => {
    const id = S.nextId++;
    const entry: Entry = { id, date, amount, categoryId, memo, receiptUrl: null, createdBy: { id: user, name: user === 1 ? "母" : "父" }, version: 1, updatedAt: new Date().toISOString() };
    if (receipt) { S.receipts.set(`r${id}.png`, { type: "image/png", data: makePng(96, 64, receipt) }); entry.receiptUrl = `/receipts/r${id}.png`; }
    S.entries.set(id, entry);
  };
  add("2026-09-03", 2480, "food", "スーパー", 1);
  add("2026-09-08", 980, "daily", "洗剤", 2);
  add("2026-09-12", 5400, "transport", "定期券", 2);
  add("2026-09-15", 3200, "fun", "映画", 1);
  add("2026-09-21", 7650, "food", "外食", 2, [200, 120, 60]);
  add("2026-09-28", 1500, "other", "郵便・雑費", 1);
  add("2026-10-01", 3120, "food", "まとめ買い", 1);
  add("2026-10-05", 1280, "daily", "ティッシュ", 2);
  add("2026-10-09", 4600, "transport", "新幹線", 2);
  add("2026-10-12", 2200, "fun", "ボウリング", 1);
  add("2026-10-18", 12345, "food", "焼肉", 2, [60, 140, 200]);
  add("2026-10-22", 860, "other", "薬", 1);
  add("2026-10-26", 1980, "food", "夕食の買い物", 1);
  S.budgets.set("2026-09", { food: 30000, daily: 5000, transport: 8000, fun: 5000, other: 3000 });
  S.budgets.set("2026-10", { food: 30000, daily: 5000, transport: 8000, fun: 5000, other: 3000 });
  return S;
}

/** The data. `ledger.state` is replaced by a reset: keep no reference to it across a request. */
export const ledger = { state: seed() };

// ---------------------------------------------------------------- the stream's side
export function writeEvent(client: StreamClient, record: EventRecord): void {
  void client.stream.writeSSE({ id: String(record.id), event: record.event, data: JSON.stringify(record.data) });
}
export function publish(event: string, data: unknown): void {
  const { state } = ledger;
  const record = { id: ++state.seq, event, data };
  state.events.push(record);
  if (state.events.length > 500) state.events.shift();
  for (const client of state.streams) writeEvent(client, record);
}
/** Close every stream as a crash does (the browser reconnects by itself). stream.close() and Hono's stream.abort()
 *  both end a response cleanly; it fails when its body stream fails, which the stream's writer can do — the same
 *  on every runtime, but through a field TypeScript calls private. */
export function dropStreams(): void {
  for (const client of ledger.state.streams) {
    const { writer } = client.stream as unknown as { writer: WritableStreamDefaultWriter };
    writer.abort(new Error("dropped by a test hook")).catch(() => {});
  }
  ledger.state.streams.clear();
}
export function reset(): void {
  const { ttl } = ledger.state;
  dropStreams();
  ledger.state = seed();
  ledger.state.ttl = ttl;
}
export const monthOf = (date: string): string => date.slice(0, 7);

// ---------------------------------------------------------------- validation
function validDate(d: unknown): boolean {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, dd] = d.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, dd));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === dd && y >= 2000 && y <= 2099;
}
export function validate(b: Record<string, any>): Record<string, string> {
  const errors: Record<string, string> = {};
  if (b.date === undefined || b.date === null || b.date === "") errors.date = "日付を入力してください";
  else if (!validDate(b.date)) errors.date = "日付が正しくありません（実在する日付を YYYY-MM-DD で）";
  if (b.amount === undefined || b.amount === null || b.amount === "") errors.amount = "金額を入力してください";
  else if (typeof b.amount !== "number" || !Number.isInteger(b.amount)) errors.amount = "金額は整数で入力してください";
  else if (b.amount <= 0) errors.amount = "金額は1円以上で入力してください";
  else if (b.amount > 100000000) errors.amount = "金額が大きすぎます";
  if (!b.categoryId) errors.categoryId = "カテゴリを選んでください";
  else if (!CATEGORY_IDS.has(b.categoryId)) errors.categoryId = "不明なカテゴリです";
  if (b.memo !== undefined && b.memo !== null && typeof b.memo !== "string") errors.memo = "メモは文字列で入力してください";
  else if ((b.memo || "").length > 100) errors.memo = "メモは100文字以内で入力してください";
  return errors;
}
