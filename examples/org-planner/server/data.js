// Deterministic organization generator for みどり市.
// The same size always gives the same tree (seeded PRNG, fixed name lists), so ids are stable across restarts.

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEPTS = [
  "総務部", "企画政策部", "財政部", "市民生活部", "福祉部", "子ども未来部", "健康医療部", "環境部",
  "経済観光部", "都市整備部", "建設部", "上下水道部", "教育部", "消防本部", "議会事務局", "会計課部",
  "危機管理部", "デジタル推進部", "文化スポーツ部", "農林部",
];
const SECTION_WORDS = [
  "総務", "人事", "企画", "財政", "税務", "収納", "市民", "戸籍", "保険年金", "福祉政策", "障がい福祉", "高齢福祉",
  "子育て支援", "保育", "健康増進", "地域医療", "環境政策", "廃棄物対策", "商工", "観光", "都市計画", "建築指導",
  "道路", "河川", "公園", "水道", "下水道", "学校教育", "生涯学習", "文化振興", "スポーツ振興", "防災", "広報",
  "情報政策", "契約", "資産管理", "農政", "林務", "交通政策", "住宅", "国際交流", "男女共同参画", "消費生活",
  "地域振興", "監査", "選挙", "法務", "秘書", "市民協働", "納税", "給付", "介護保険", "生活支援", "公共交通",
];
const UNIT_WORDS = [
  "管理", "企画", "庶務", "調整", "審査", "指導", "相談", "給付", "計画", "維持", "整備", "推進", "事業", "経理",
  "窓口", "普及", "対策", "保全", "認定", "徴収", "支援", "統計", "施設", "広聴",
];
const FAMILY = [
  "佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺", "山本", "中村", "小林", "加藤", "吉田", "山田", "佐々木", "山口",
  "松本", "井上", "木村", "林", "斎藤", "清水", "山崎", "森", "池田", "橋本", "阿部", "石川", "山下", "中島", "石井",
  "小川", "前田", "岡田", "長谷川", "藤田", "後藤", "近藤", "村上", "遠藤", "青木", "坂本", "斉藤", "福田", "太田",
  "西村", "藤井", "金子", "岡本", "藤原", "中野", "三浦", "原田", "松田", "竹内", "上田", "小野", "田村", "中山",
];
const GIVEN = [
  "翔太", "健太", "大輔", "拓也", "直樹", "和也", "達也", "誠", "亮", "隆", "美咲", "愛", "陽子", "恵", "真由美",
  "優子", "結衣", "彩", "千尋", "由美", "浩二", "修", "智子", "裕子", "明美", "悠斗", "蓮", "陽菜", "葵", "大和",
  "花子", "一郎", "次郎", "里奈", "沙織", "麻衣", "博之", "康介", "直美", "紀子",
];

/**
 * @param {"normal"|"large"} size
 */
export function generateOrg(size = "normal") {
  const large = size === "large";
  const rand = mulberry32(large ? 20260401 : 20250401);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

  const deptCount = large ? 20 : 12;
  const sectionsPerDept = large ? [9, 11] : [4, 6];
  const unitsPerSection = large ? [4, 6] : [3, 4];
  const staffPerUnit = [8, 12];

  let staffSeq = 0;
  let unitSeq = 0;
  let sectionSeq = 0;
  const pad = (n, w) => String(n).padStart(w, "0");
  const person = (title) => ({
    id: `p${pad(++staffSeq, 5)}`,
    kind: "staff",
    name: `${pick(FAMILY)} ${pick(GIVEN)}`,
    title,
  });

  const root = { id: "o1", kind: "office", name: "みどり市長", children: [] };

  for (let d = 0; d < deptCount; d++) {
    const deptName = large && d >= DEPTS.length ? `第${d + 1}部` : DEPTS[d % DEPTS.length] + (d >= DEPTS.length ? `${Math.floor(d / DEPTS.length) + 1}` : "");
    const dept = { id: `d${pad(d + 1, 3)}`, kind: "dept", name: deptName, children: [] };
    const sCount = int(...sectionsPerDept);
    const usedSection = new Set();
    for (let s = 0; s < sCount; s++) {
      let w = pick(SECTION_WORDS);
      let guard = 0;
      while (usedSection.has(w) && guard++ < 50) w = pick(SECTION_WORDS);
      usedSection.add(w);
      const section = { id: `s${pad(++sectionSeq, 4)}`, kind: "section", name: `${w}課`, children: [] };
      // 課長 (and sometimes 課長補佐) belong to the 課 directly
      section.children.push(person("課長"));
      if (rand() < 0.4) section.children.push(person("課長補佐"));
      const uCount = int(...unitsPerSection);
      const usedUnit = new Set();
      for (let u = 0; u < uCount; u++) {
        let uw = pick(UNIT_WORDS);
        let g2 = 0;
        while (usedUnit.has(uw) && g2++ < 50) uw = pick(UNIT_WORDS);
        usedUnit.add(uw);
        const n = int(...staffPerUnit);
        const capacity = n + int(-2, 2);
        const unit = { id: `u${pad(++unitSeq, 4)}`, kind: "unit", name: `${w}${uw}係`, capacity, children: [] };
        unit.children.push(person("係長"));
        for (let k = 1; k < n; k++) unit.children.push(person(rand() < 0.25 ? "主任" : rand() < 0.5 ? "主事" : "技師"));
        section.children.push(unit);
      }
      dept.children.push(section);
    }
    root.children.push(dept);
  }
  return root;
}

export const KINDS = ["office", "dept", "section", "unit", "staff"];

/** Validate a tree the client sends. Returns an error string or null. */
export function validateTree(root) {
  const seen = new Set();
  const onPath = new Set();
  function walk(node, depth) {
    if (!node || typeof node !== "object") return "node is not an object";
    if (depth > 64) return "tree too deep (a node under its own descendant?)";
    if (typeof node.id !== "string" || !node.id) return "node without id";
    if (seen.has(node.id)) return `id ${node.id} appears twice`;
    if (onPath.has(node)) return `node ${node.id} is under its own descendant`;
    seen.add(node.id);
    if (!KINDS.includes(node.kind)) return `unknown kind ${node.kind} on ${node.id}`;
    if (node.kind === "staff") {
      if (node.children !== undefined && !(Array.isArray(node.children) && node.children.length === 0)) {
        return `staff ${node.id} has children`;
      }
      return null;
    }
    if (!Array.isArray(node.children)) return `node ${node.id} has no children array`;
    onPath.add(node);
    for (const c of node.children) {
      const e = walk(c, depth + 1);
      if (e) return e;
    }
    onPath.delete(node);
    return null;
  }
  return walk(root, 0);
}

export function countTree(root) {
  const c = { office: 0, dept: 0, section: 0, unit: 0, staff: 0 };
  (function w(n) { c[n.kind]++; (n.children || []).forEach(w); })(root);
  return c;
}
