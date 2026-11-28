#!/usr/bin/env node
// Generates the nightly export of the old 粗大ごみ受付 system. Deterministic for a given seed.
//   npm run make-csv -- --rows 500000 --encoding sjis --errors 0.5 --seed 1 [--out file] [--bom] [--today 2026-11-28]
//   --errors is a percentage of rows made invalid (0.5 = 0.5 %).
//   --broken-quote adds a field that never closes its quote near the end.
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DISTRICTS, ITEMS } from "../server/data.js";
import { encodeSjis } from "./sjis-encode.js";

export const HEADER = ["受付番号", "受付日", "予約日", "地区コード", "住所", "氏名", "電話", "品目コード", "数量", "手数料", "備考"];

function parseArgs(argv) {
  const o = { rows: 1000, encoding: "utf8", errors: 0.5, seed: 1, out: "", bom: false, today: "2026-11-28", brokenQuote: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--rows") (o.rows = Number(v)), i++;
    else if (a === "--encoding") (o.encoding = v), i++;
    else if (a === "--errors") (o.errors = Number(v)), i++;
    else if (a === "--seed") (o.seed = Number(v)), i++;
    else if (a === "--out") (o.out = v), i++;
    else if (a === "--today") (o.today = v), i++;
    else if (a === "--bom") o.bom = true;
    else if (a === "--broken-quote") o.brokenQuote = true;
    else throw new Error(`unknown option ${a}`);
  }
  if (!["utf8", "sjis"].includes(o.encoding)) throw new Error("--encoding is utf8 or sjis");
  return o;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FAMILY = ["佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺", "山本", "中村", "小林", "加藤", "吉田", "山田", "佐々木", "松本", "井上", "木村", "林", "斎藤", "清水", "山崎"];
const GIVEN = ["太郎", "花子", "一郎", "陽子", "健", "美咲", "翔太", "結衣", "大輔", "さくら", "直樹", "由美", "誠", "愛", "隆", "恵"];
const NOTES = [
  "",
  "",
  "",
  "玄関前に出します",
  "マンションの集積所、管理人に連絡済み",
  "壊れています, 取っ手なし",
  '「至急」と書いた紙を貼ります',
  'メモ: 本人いわく "大きめ" とのこと',
  "2階から下ろせないため、\n収集員の方に手伝いをお願いしたい",
  "長文の備考: ".concat("前回の収集日に出し忘れたため再申込。".repeat(8)),
  "犬がいます。インターホンを押さないでください",
  "雨天の場合は軒下に置きます",
];

function ymd(d) {
  return d.toISOString().slice(0, 10);
}

function csvField(v) {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function* generateRows({ rows, errors, seed, today }) {
  const r = rng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const base = new Date(today + "T00:00:00Z").getTime();
  const DAY = 86400000;
  const errorRate = errors / 100;
  for (let i = 1; i <= rows; i++) {
    const recv = new Date(base - Math.floor(r() * 14) * DAY);
    const reserve = new Date(recv.getTime() + (5 + Math.floor(r() * 26)) * DAY);
    const district = pick(DISTRICTS);
    const item = pick(ITEMS);
    const qty = 1 + Math.floor(r() * 3);
    const name = pick(FAMILY) + " " + pick(GIVEN);
    const phone = r() < 0.5 ? `0${70 + Math.floor(r() * 20)}-${String(Math.floor(r() * 10000)).padStart(4, "0")}-${String(Math.floor(r() * 10000)).padStart(4, "0")}` : `04${Math.floor(r() * 10)}-${String(Math.floor(r() * 1000)).padStart(3, "0")}-${String(Math.floor(r() * 10000)).padStart(4, "0")}`;
    const row = {
      受付番号: `R26-${String(i).padStart(7, "0")}`,
      受付日: ymd(recv),
      予約日: ymd(reserve),
      地区コード: district.code,
      住所: `みどり市${district.name}${1 + Math.floor(r() * 5)}丁目${1 + Math.floor(r() * 30)}番${1 + Math.floor(r() * 20)}号`,
      氏名: name,
      電話: phone,
      品目コード: item.code,
      数量: qty,
      手数料: item.fee * qty,
      備考: pick(NOTES),
    };
    if (r() < errorRate) {
      const kind = Math.floor(r() * 7);
      if (kind === 0) row.地区コード = "99";
      else if (kind === 1) row.品目コード = "X999";
      else if (kind === 2) row.手数料 = item.fee * qty + 100;
      else if (kind === 3) row.受付日 = "2026-13-45";
      else if (kind === 4) row.予約日 = "2023-04-01";
      else if (kind === 5) row.電話 = "電話なし";
      else if (kind === 6 && i > 1) row.受付番号 = `R26-${String(Math.max(1, i - 1 - Math.floor(r() * 50))).padStart(7, "0")}`;
    }
    yield row;
  }
}

export function rowsToCsvText(rowIter, { brokenQuote = false } = {}) {
  const lines = [HEADER.join(",")];
  for (const row of rowIter) lines.push(HEADER.map((h) => csvField(row[h])).join(","));
  if (brokenQuote) lines.push('R26-9999999,2026-11-20,2026-11-30,01,みどり市中央1丁目,山田 太郎,090-1111-2222,K001,1,200,"閉じない引用符');
  return lines.join("\r\n") + "\r\n";
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out = resolve(o.out || `data/import-${o.rows}-${o.encoding}${o.bom ? "-bom" : ""}-seed${o.seed}.csv`);
  mkdirSync(dirname(out), { recursive: true });
  const ws = createWriteStream(out);
  const enc = (s) => (o.encoding === "sjis" ? encodeSjis(s) : Buffer.from(s, "utf8"));
  if (o.bom && o.encoding === "utf8") ws.write(Buffer.from([0xef, 0xbb, 0xbf]));
  ws.write(enc(HEADER.join(",") + "\r\n"));
  let buf = "";
  let written = 0;
  for (const row of generateRows(o)) {
    buf += HEADER.map((h) => csvField(row[h])).join(",") + "\r\n";
    if (buf.length > 1 << 20) {
      if (!ws.write(enc(buf))) await new Promise((r) => ws.once("drain", r));
      buf = "";
    }
    written++;
  }
  if (o.brokenQuote) buf += 'R26-9999999,2026-11-20,2026-11-30,01,みどり市中央1丁目,山田 太郎,090-1111-2222,K001,1,200,"閉じない引用符\r\n';
  ws.write(enc(buf));
  await new Promise((r) => ws.end(r));
  console.log(`${out}: ${written} rows (${o.encoding}${o.bom ? ", BOM" : ""})`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1"))) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
