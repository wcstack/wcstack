// Validation of one export row. Split in two:
// - checkRow: what depends on the file and the server's masters (codes, fee, phone, duplicates, date syntax)
// - settingsBits: what depends on the page's settings (年度, a past 予約日) — computed again on a setting change
//   from the compact per-row data the worker keeps, without reading the file again.

export const HEADER = ["受付番号", "受付日", "予約日", "地区コード", "住所", "氏名", "電話", "品目コード", "数量", "手数料", "備考"];

export const BIT = {
  COLUMNS: 1,
  DISTRICT: 2,
  ITEM: 4,
  QTY: 8,
  FEE: 16,
  RECV_DATE: 32,
  RESERVE_DATE: 64,
  PHONE: 128,
  DUP: 256,
  NO_RECEIPT: 512,
  RECV_OUT: 1024,
  RESERVE_OUT: 2048,
  PAST: 4096,
};

export const REASON = {
  [BIT.COLUMNS]: "列の数が正しくない",
  [BIT.DISTRICT]: "地区コードが不明",
  [BIT.ITEM]: "品目コードが不明",
  [BIT.QTY]: "数量が正の整数でない",
  [BIT.FEE]: "手数料が品目の料金×数量と一致しない",
  [BIT.RECV_DATE]: "受付日が日付でない",
  [BIT.RESERVE_DATE]: "予約日が日付でない",
  [BIT.PHONE]: "電話番号の形式が正しくない",
  [BIT.DUP]: "受付番号が重複している",
  [BIT.NO_RECEIPT]: "受付番号がない",
  [BIT.RECV_OUT]: "受付日が年度外",
  [BIT.RESERVE_OUT]: "予約日が年度外",
  [BIT.PAST]: "予約日が過去",
};

/** @param {{ code: string, name: string }[]} districts @param {{ code: string, name: string, category: string, fee: number }[]} items */
export function prepareMasters(districts, items) {
  const districtIndex = new Map(districts.map((d, i) => [d.code, i]));
  const categories = [...new Set(items.map((it) => it.category))];
  const itemMap = new Map(items.map((it) => [it.code, { fee: Number(it.fee), category: categories.indexOf(it.category) }]));
  return { districts, districtIndex, categories, itemMap };
}

/** "2026-11-28" or "2026/11/28" → 20261128, or 0 when it is not a real date */
export function parseDate(s) {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(String(s).trim());
  if (!m) return 0;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return 0;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > days) return 0;
  return y * 10000 + mo * 100 + d;
}

const PHONE = /^0\d{1,4}-\d{1,4}-\d{3,4}$/;
export function isPhone(s) {
  const t = String(s).trim();
  if (!PHONE.test(t)) return false;
  const digits = t.replaceAll("-", "").length;
  return digits === 10 || digits === 11;
}

/**
 * @param {string[]} f fields
 * @param {ReturnType<typeof prepareMasters>} masters
 * @param {Map<string, number>} seen 受付番号 → first row number
 * @param {number} rowNo
 */
export function checkRow(f, masters, seen, rowNo) {
  let bits = 0;
  let dupOf = 0;
  if (f.length !== HEADER.length) bits |= BIT.COLUMNS;
  const receipt = (f[0] ?? "").trim();
  if (!receipt) bits |= BIT.NO_RECEIPT;
  else if (seen.has(receipt)) {
    bits |= BIT.DUP;
    dupOf = seen.get(receipt);
  } else seen.set(receipt, rowNo);
  const recv = parseDate(f[1] ?? "");
  if (!recv) bits |= BIT.RECV_DATE;
  const reserve = parseDate(f[2] ?? "");
  if (!reserve) bits |= BIT.RESERVE_DATE;
  const district = masters.districtIndex.get((f[3] ?? "").trim());
  if (district === undefined) bits |= BIT.DISTRICT;
  if (!isPhone(f[6] ?? "")) bits |= BIT.PHONE;
  const item = masters.itemMap.get((f[7] ?? "").trim());
  if (!item) bits |= BIT.ITEM;
  const qtyText = (f[8] ?? "").trim();
  const qty = /^\d+$/.test(qtyText) ? Number(qtyText) : NaN;
  if (!(qty > 0)) bits |= BIT.QTY;
  const feeText = (f[9] ?? "").trim();
  if (item && qty > 0 && (!/^\d+$/.test(feeText) || Number(feeText) !== item.fee * qty)) bits |= BIT.FEE;
  return { bits, receipt, recv, reserve, district: district ?? 255, category: item ? item.category : 255, dupOf };
}

/** @param {{ year: number, pastPolicy: "error" | "warning", today: string }} settings */
export function settingsContext(settings) {
  const y = Number(settings.year);
  return {
    from: y * 10000 + 401,
    to: (y + 1) * 10000 + 331,
    today: parseDate(settings.today) || 0,
    pastIsError: settings.pastPolicy !== "warning",
  };
}

export function settingsBits(recv, reserve, ctx) {
  let bits = 0;
  if (recv && (recv < ctx.from || recv > ctx.to)) bits |= BIT.RECV_OUT;
  if (reserve && (reserve < ctx.from || reserve > ctx.to)) bits |= BIT.RESERVE_OUT;
  if (reserve && ctx.today && reserve < ctx.today) bits |= BIT.PAST;
  return bits;
}

/** split a row's bits into errors and warnings under the settings */
export function classify(bits, ctx) {
  const errorBits = ctx.pastIsError ? bits : bits & ~BIT.PAST;
  const warningBits = ctx.pastIsError ? 0 : bits & BIT.PAST;
  return { errorBits, warningBits };
}

export function reasonsOf(bits, dupOf = 0) {
  const out = [];
  for (const [bit, label] of Object.entries(REASON)) {
    if (bits & Number(bit)) out.push(Number(bit) === BIT.DUP && dupOf ? `${label}（${dupOf}行目と同じ）` : label);
  }
  return out.join("、");
}
