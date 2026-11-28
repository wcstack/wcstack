// Static master data, the same on every start. Shared with the CSV generator.

const DISTRICT_NAMES = [
  "中央", "北町", "南町", "東町", "西町", "緑ケ丘", "桜台", "若葉", "松原", "竹の内",
  "梅田", "山手", "川辺", "港", "新町", "本町", "旭", "日の出", "高台", "青葉",
  "宮前", "花園", "清水", "大谷",
];

/** @type {{ code: string, name: string }[]} */
export const DISTRICTS = DISTRICT_NAMES.map((name, i) => ({
  code: String(i + 1).padStart(2, "0"),
  name,
}));

export const CATEGORIES = ["家具", "家電", "寝具", "自転車・乗り物", "生活用品", "趣味・楽器"];

const ITEM_BASE = {
  家具: ["タンス", "食器棚", "本棚", "机", "椅子", "ソファ", "テーブル", "ベッド枠", "鏡台", "下駄箱", "カラーボックス", "座卓", "ロッカー", "衣装ケース", "ラック"],
  家電: ["電子レンジ", "扇風機", "掃除機", "炊飯器", "ストーブ", "ファンヒーター", "オーブン", "ズボンプレッサー", "加湿器", "除湿機", "空気清浄機", "電気カーペット", "照明器具", "ミシン", "ステレオ"],
  寝具: ["布団", "毛布", "マットレス", "こたつ布団", "座布団", "枕", "敷布団", "掛布団", "ベッドパッド", "電気毛布"],
  "自転車・乗り物": ["自転車", "三輪車", "ベビーカー", "チャイルドシート", "一輪車", "子供用自転車", "電動自転車", "車いす", "スケートボード", "キックボード"],
  生活用品: ["物干し台", "傘立て", "収納ケース", "すだれ", "カーペット", "ござ", "スーツケース", "ゴルフバッグ", "釣り竿", "植木鉢", "脚立", "ポリタンク", "衣装箱", "灯油缶", "バケツ"],
  "趣味・楽器": ["ギター", "電子ピアノ", "ドラムセット", "スキー板", "スノーボード", "サーフボード", "テント", "トレーニング機器", "ゴルフクラブ", "バーベキューコンロ"],
};

const SIZES = ["小", "中", "大"];

/** @type {{ code: string, name: string, category: string, fee: number }[]} */
export const ITEMS = (() => {
  const out = [];
  let n = 1;
  for (const category of CATEGORIES) {
    let inCategory = 0;
    for (const base of ITEM_BASE[category]) {
      // two sizes for most items gives about 150 rows
      const sizes = base.length % 3 === 0 ? SIZES : SIZES.slice(0, 2);
      for (const size of sizes) {
        if (inCategory >= 25) break;
        inCategory++;
        const fee = 200 + ((n * 37) % 19) * 100;
        out.push({ code: "K" + String(n).padStart(3, "0"), name: `${base}（${size}）`, category, fee });
        n++;
      }
    }
  }
  return out;
})();

/** @type {{ id: number, name: string }[]} */
export const COUNTERS = [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `${id}番窓口` }));
