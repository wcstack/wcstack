import { describe, it, expect, afterAll } from "vitest";
import { generateStateSchema, loadStateFile, resolveCompilerOptions, DEFAULT_MAX_DEPTH } from "../src/exports";
import { makeTempDir } from "./helpers";

const tmp = makeTempDir();
afterAll(() => tmp.cleanup());

let n = 0;
function schemaOf(source: string, ext: "ts" | "js" = "ts", options: Parameters<typeof generateStateSchema>[1] = {}) {
  const file = tmp.write(`case-${++n}/state.${ext}`, source);
  return generateStateSchema(file, options);
}

describe("型 → stateSchema 変換（規範 §4 のサブセットのみ）", () => {
  it("プリミティブ / 配列 / 入れ子オブジェクト / required", () => {
    const { schema, warnings } = schemaOf(`
export default {
  count: 0,
  name: "x",
  active: true,
  tags: [] as string[],
  users: [] as { name: string; age: number }[],
  cart: { total: 0, items: [] as { price: number }[] },
};`);
    expect(warnings).toEqual([]);
    expect(schema).toEqual({
      type: "object",
      properties: {
        count: { type: "number" },
        name: { type: "string" },
        active: { type: "boolean" },
        tags: { type: "array", items: { type: "string" } },
        users: {
          type: "array",
          items: { type: "object", properties: { name: { type: "string" }, age: { type: "number" } }, required: ["name", "age"] },
        },
        cart: {
          type: "object",
          properties: {
            total: { type: "number" },
            items: { type: "array", items: { type: "object", properties: { price: { type: "number" } }, required: ["price"] } },
          },
          required: ["total", "items"],
        },
      },
      required: ["count", "name", "active", "tags", "users", "cart"],
    });
  });

  it("$ キーとメソッド・関数値プロパティは捨て、getter は戻り型で載る", () => {
    const { schema } = schemaOf(`
export default {
  count: 0,
  $commandTokens: ["go"],
  $watch: { count() {} },
  increment() { this.count++; },
  handler: (e: Event) => {},
  get double() { return this.count * 2; },
  get label(): string { return "x"; },
};`);
    expect(Object.keys(schema.properties!)).toEqual(["count", "double", "label"]);
    expect(schema.properties!.double).toEqual({ type: "number" });
    expect(schema.properties!.label).toEqual({ type: "string" });
  });

  it("パス getter（users.*.ageCategory / cart.total）は計算先の位置に注入される", () => {
    const { schema } = schemaOf(`
export default {
  users: [] as { name: string; age: number }[],
  cart: { items: [] as { price: number; qty: number }[] },
  meta: {} as Record<string, unknown>,
  get "users.*.ageCategory"(): string { return "Adult"; },
  get "cart.items.*.subtotal"(): number { return 1; },
  get "cart.total"(): number { return 0; },
  get "meta.deep.x"(): number { return 0; },
  get "missing.path"(): number { return 0; },
};`);
    expect(schema.properties!.users.items!.properties!.ageCategory).toEqual({ type: "string" });
    expect(schema.properties!.cart.properties!.items.items!.properties!.subtotal).toEqual({ type: "number" });
    expect(schema.properties!.cart.properties!.total).toEqual({ type: "number" });
    // Record<string, unknown> は lib 由来の alias = 素の {}（unknown）→ 注入先が無いので何もしない
    expect(schema.properties!.meta).toEqual({});
    // 存在しない親には注入しない（トップレベルにも生えない）
    expect(schema.properties!.missing).toBeUndefined();
    expect(Object.keys(schema.properties!)).not.toContain("users.*.ageCategory");
  });

  it("union: null は anyOf に分離、undefined は optional、リテラル union は enum、混在は anyOf", () => {
    const { schema } = schemaOf(`
type Mode = "list" | "grid";
export default {
  selected: null as string | null,
  maybe: undefined as string | undefined,
  mode: "list" as Mode,
  level: 1 as 1 | 2 | 3,
  flag: false as boolean | null,
  mixed: "a" as string | number,
  both: null as { a: number } | null,
  nothing: null,
};`);
    expect(schema.properties!.selected).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
    expect(schema.properties!.maybe).toEqual({ type: "string" });
    expect(schema.required).not.toContain("maybe");
    expect(schema.required).toContain("selected");
    // in a fixed order (by value), not in the order TypeScript made the types
    expect(schema.properties!.mode).toEqual({ type: "string", enum: ["grid", "list"] });
    expect(schema.properties!.level).toEqual({ type: "number", enum: [1, 2, 3] });
    expect(schema.properties!.flag).toEqual({ anyOf: [{ type: "boolean" }, { type: "null" }] });
    expect(schema.properties!.mixed).toEqual({ anyOf: [{ type: "number" }, { type: "string" }] });
    expect(schema.properties!.both).toEqual({
      anyOf: [{ type: "object", properties: { a: { type: "number" } }, required: ["a"] }, { type: "null" }],
    });
    expect(schema.properties!.nothing).toEqual({ type: "null" });
  });

  it("Date / Map / DOM 型・ライブラリ型・any / unknown は素の {}（type を付けない）", () => {
    const { schema } = schemaOf(`
export default {
  when: new Date(),
  index: new Map<string, number>(),
  stream: null as MediaStream | null,
  anything: null as any,
  whatever: null as unknown,
  tuple: [1, "a"] as [number, string],
  sym: Symbol("x"),
  big: 1n,
};`);
    expect(schema.properties!.when).toEqual({});
    expect(schema.properties!.index).toEqual({});
    expect(schema.properties!.stream).toEqual({ anyOf: [{}, { type: "null" }] });
    expect(schema.properties!.anything).toEqual({});
    expect(schema.properties!.whatever).toEqual({});
    expect(schema.properties!.tuple).toEqual({ type: "array", items: { anyOf: [{ type: "number" }, { type: "string" }] } });
    expect(schema.properties!.sym).toEqual({});
    expect(schema.properties!.big).toEqual({});
  });

  it("ライブラリのマップ型でも、利用者が書いた項目から作られた型は中身を書き出す", () => {
    tmp.write("node_modules/shapes/package.json", '{ "name": "shapes", "types": "index.d.ts" }');
    tmp.write(
      "node_modules/shapes/index.d.ts",
      "export interface Of<V> { readonly v?: V }\nexport type Data<S> = { [K in keyof S]: S[K] extends Of<infer V> ? V : never };\nexport declare const text: Of<string>;\nexport interface Own { a: string }\nexport type Copy = { [K in keyof Own]: Own[K] };",
    );
    const { schema } = schemaOf(`
import { text, type Copy, type Data } from "shapes";
const row = { title: text };
export default { rows: [] as Data<typeof row>[], copy: null! as Copy };`);
    expect(schema.properties!.rows).toEqual({ type: "array", items: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } });
    expect(schema.properties!.copy).toEqual({});
  });

  it("深さ上限（既定 5 = 検証側 MAX_OBJECT_NEST_DEPTH）で素の {} に打ち切る。--max-depth で変えられる", () => {
    const src = `export default { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };`;
    const { schema } = schemaOf(src);
    expect(DEFAULT_MAX_DEPTH).toBe(5);
    const e = schema.properties!.a.properties!.b.properties!.c.properties!.d.properties!.e;
    expect(e).toEqual({});
    const shallow = schemaOf(src, "ts", { maxDepth: 2 }).schema;
    expect(shallow.properties!.a.properties!.b).toEqual({});
  });

  it("インデックスシグネチャを持つ型（数値キー・文字列キー）は素の {}（キーが開いている — 閉じた object にしない）", () => {
    const { schema } = schemaOf(`
interface Sale { total: number }
interface ByYear { [year: number]: Sale }
export default {
  idx: {} as ByYear,
  inline: {} as { [key: string]: Sale },
  mixed: {} as { fixed: number; [key: string]: number },
  rec: {} as Record<number, Sale>,
  plain: { 2024: { total: 0 } },
};`);
    expect(schema.properties!.idx).toEqual({});
    expect(schema.properties!.inline).toEqual({});
    expect(schema.properties!.mixed).toEqual({});
    expect(schema.properties!.rec).toEqual({});
    // an object literal with numeric keys written out stays a closed object
    expect(schema.properties!.plain).toEqual({
      type: "object",
      properties: { 2024: { type: "object", properties: { total: { type: "number" } }, required: ["total"] } },
      required: ["2024"],
    });
  });

  it("再帰型は無限に展開しない", () => {
    const { schema } = schemaOf(`
interface Node { value: number; children: Node[] }
export default { tree: null as Node | null };`);
    const tree = schema.properties!.tree.anyOf![0];
    expect(tree.properties!.value).toEqual({ type: "number" });
    expect(tree.properties!.children.type).toBe("array");
    expect(JSON.stringify(schema).length).toBeLessThan(2000);
  });

  it("defineState(...) は引数の型を読む（@wcstack/state が解決できなくても成立）", () => {
    const { schema, warnings } = schemaOf(`
import { defineState } from "@wcstack/state";
export default defineState({
  count: 0,
  users: [] as { name: string }[],
  increment() { this.count++; },
});`);
    expect(warnings).toEqual([]);
    expect(Object.keys(schema.properties!)).toEqual(["count", "users"]);
    expect(schema.properties!.users.items!.properties!.name).toEqual({ type: "string" });
  });

  it("class / interface 由来のオブジェクト型と readonly 配列", () => {
    const { schema } = schemaOf(`
interface User { name: string; email?: string }
export default {
  user: { name: "a" } as User,
  list: [] as readonly User[],
};`);
    expect(schema.properties!.user).toEqual({
      type: "object",
      properties: { name: { type: "string" }, email: { type: "string" } },
      required: ["name"],
    });
    expect(schema.properties!.list.items!.properties!.name).toEqual({ type: "string" });
  });

  it(".js は JSDoc の型が効く（allowJs / checkJs）", () => {
    const { schema } = schemaOf(`
export default {
  /** @type {string[]} */
  names: [],
  /** @type {{ id: number, label: string }[]} */
  rows: [],
  count: 0,
};`, "js");
    expect(schema.properties!.names).toEqual({ type: "array", items: { type: "string" } });
    expect(schema.properties!.rows.items!.properties!.id).toEqual({ type: "number" });
    expect(schema.properties!.count).toEqual({ type: "number" });
  });

  it("null | undefined は null。パス getter は `.*` 終端を捨て、nullable なオブジェクトの中にも注入できる", () => {
    const { schema } = schemaOf(`
export default {
  nothing2: undefined as null | undefined,
  profile: null as { name: string } | null,
  rows: [] as { id: number }[],
  either: null as { a: number } | { b: number } | null,
  get "rows.*"(): number { return 0; },
  get "profile.display"(): string { return "x"; },
  get "either.c"(): string { return "x"; },
};`);
    expect(schema.properties!.nothing2).toEqual({ type: "null" });
    expect(schema.properties!.profile.anyOf![0].properties!.display).toEqual({ type: "string" });
    expect(schema.properties!.rows.items!.properties).toEqual({ id: { type: "number" } });
    // 2 つのオブジェクト枝を持つ union には注入先を決められないので何もしない
    const either = schema.properties!.either.anyOf!;
    expect(either.every((n) => n.properties === undefined || n.properties.c === undefined)).toBe(true);
  });

  it("`wcs.defineState({...})` のようなプロパティアクセス経由の呼び出しも剥がす", () => {
    const { schema } = schemaOf(`
const wcs = { defineState: <T>(x: T) => x };
export default wcs.defineState({ count: 0 });`);
    expect(schema.properties!.count).toEqual({ type: "number" });
  });

  it("default export の型が any なら警告付きで開いた {} を返す", () => {
    const { schema, warnings } = schemaOf(`
const s: any = {};
export default s;`);
    expect(schema).toEqual({});
    expect(warnings[0]).toContain("any");
  });
});

describe("トップレベルの spread（確定申告の下書きツールの評価: 入力 34 個を関数の戻り値から spread する）", () => {
  it("キーを列挙しない型（index signature・any・unknown）の spread は、警告付きで開いた {} を返す — 閉じた object にしない", () => {
    const js = schemaOf(`
/** @returns {{ inputs: Record<string, unknown> }} */
const sanitize = () => ({ inputs: {} });
export default {
  ...sanitize().inputs,
  routeName: "",
  get total() { return this.routeName.length; },
};`, "js");
    expect(js.schema).toEqual({});
    expect(js.warnings[0]).toMatch(/^the spread `\.\.\.sanitize\(\)\.inputs` \(.*state\.js:5\) brings in keys its type does not list \(`Record<string, unknown>`\); the generated stateSchema will be open \(\{\}\)/);
    expect(schemaOf(`const loose: any = {};\nexport default { a: 1, ...loose };`).schema).toEqual({});
    expect(schemaOf(`declare const m: { a: number } | { [k: string]: string };\nexport default { ...m, b: 1 };`).schema).toEqual({});
  });

  it("キーを列挙する型の spread は、spread のキーと literal のキーをどちらも載せる（JSDoc で型を付けた .js も）", () => {
    const { schema, warnings } = schemaOf(`
/** @typedef {{ filingType: string, incomes: { label: string, amount: number }[] }} Inputs */
/** @returns {Inputs} */
const defaults = () => ({ filingType: "white", incomes: [] });
export default {
  ...defaults(),
  routeName: "",
  get "incomes.*.share"() { return 0; },
};`, "js");
    expect(warnings).toEqual([]);
    expect(Object.keys(schema.properties!)).toEqual(expect.arrayContaining(["filingType", "incomes", "routeName"]));
    expect(schema.properties!.incomes.items!.properties!.amount).toEqual({ type: "number" });
  });
});

describe("解決できない import（生成した型のファイルが無い・型の名前が変わった）", () => {
  const PAGE = `/** @typedef {import("./gen/app").Page} Page */
export default { page: /** @type {Page} */ (/** @type {any} */ (undefined)) };`;

  it("型のファイルが無ければ、場所と理由を警告すること（page は開いた {} になる）", () => {
    const file = tmp.write("unresolved/state.js", PAGE);
    const { schema, warnings } = generateStateSchema(file);
    expect(schema.properties!.page).toEqual({});
    expect(warnings).toEqual([expect.stringMatching(/unresolved\/state\.js:1 Cannot find module '\.\/gen\/app'.* open \(\{\}\)/)]);
  });

  it("ファイルに無い型の名前と、生成した .d.ts の中の解決できない import も警告すること", () => {
    const file = tmp.write("renamed/state.js", PAGE);
    tmp.write("renamed/gen/app.d.ts", "export interface OrdersPage { total: number }");
    expect(generateStateSchema(file).warnings).toEqual([expect.stringMatching(/renamed\/state\.js:1 .* has no exported member 'Page'/)]);
    tmp.write("renamed/gen/app.d.ts", 'import type { Row } from "./row";\nexport interface Page { rows: Row[] }');
    expect(generateStateSchema(file).warnings[0]).toMatch(/gen\/app\.d\.ts:1 Cannot find module '\.\/row'/);
  });

  it("解決できれば黙り、URL と @wcstack/state の import、ほかの型の誤りには言わないこと", () => {
    const file = tmp.write("resolved/state.js", `import { defineState } from "https://cdn.jsdelivr.net/npm/@wcstack/state/dist/define.js";
import { defineState as again } from "@wcstack/state/define";
${PAGE.replace("export default", "/** @type {number} */\nexport const wrong = 'x';\nexport default defineState(").replace(/;$/, ");")}`);
    tmp.write("resolved/gen/app.d.ts", "export interface Page { total: number }");
    const { schema, warnings } = generateStateSchema(file);
    expect(warnings).toEqual([]);
    expect(schema.properties!.page.properties!.total).toEqual({ type: "number" });
  });
});

describe("loadStateFile — 入力の失敗モード", () => {
  it("存在しないファイル", () => {
    expect(() => loadStateFile(`${tmp.dir}/nope/state.ts`)).toThrow(/cannot read/);
  });

  it("export default が無い", () => {
    const file = tmp.write("no-default/state.ts", `export const x = 1;`);
    expect(() => loadStateFile(file)).toThrow(/no `export default`/);
  });

  it("構文エラーは位置付きで失敗する（型は読めない）", () => {
    const file = tmp.write("syntax/state.ts", `export default { count: 0,\n  broken( { };`);
    expect(() => loadStateFile(file)).toThrow(/syntax error/);
  });

  it("BigInt リテラルのユニオンを数値 enum として変換する", () => {
    const { schema } = schemaOf(`export default { code: 1n as -1n | 0n | 2n };`);
    expect(schema.properties!.code).toEqual({ type: "number", enum: [-1, 0, 2] });
  });

  it("--tsconfig: 明示指定を読む / 壊れていれば失敗する / 無ければ既定", () => {
    const cfg = tmp.write("cfg/tsconfig.json", JSON.stringify({ compilerOptions: { strict: false, target: "ES2020" } }));
    const file = tmp.write("cfg/state.ts", `export default { count: 0 };`);
    const options = resolveCompilerOptions(file, { tsconfig: cfg });
    expect(options.strict).toBe(false);
    expect(options.noEmit).toBe(true);
    expect(options.allowJs).toBe(true);
    // 最近傍の tsconfig.json は自動で拾う
    expect(resolveCompilerOptions(file).strict).toBe(false);
    // 無ければ既定
    const lone = tmp.write("lone/state.ts", `export default { count: 0 };`);
    expect(resolveCompilerOptions(lone).strict).toBe(true);
    const broken = tmp.write("broken-cfg/tsconfig.json", "{ oops");
    expect(() => resolveCompilerOptions(file, { tsconfig: broken })).toThrow(/cannot read/);
  });
});

describe("Advent Calendar の制作の記録から（docs/v4-direction-2026-10.md §5.27）", () => {
  it("カンマで列挙したアクセサのキーは、列挙したパスのそれぞれに載る（行の getter もトップレベルも）", () => {
    const { schema } = schemaOf(`
export default {
  incomes: [] as { label: string; amount: number }[],
  expenses: [] as { label: string; amount: number }[],
  get "incomes.*.amountName,expenses.*.amountName"(): string { return ""; },
  get "low, high"(): number { return 0; },
};`);
    expect(schema.properties!.incomes.items!.properties!.amountName).toEqual({ type: "string" });
    expect(schema.properties!.expenses.items!.properties!.amountName).toEqual({ type: "string" });
    expect(schema.properties!.low).toEqual({ type: "number" });
    expect(schema.properties!.high).toEqual({ type: "number" });
    expect(schema.required).toEqual(expect.arrayContaining(["low", "high"]));
    expect(Object.keys(schema.properties!).some((key) => key.includes(","))).toBe(false);
  });

  it("リテラルの union の enum は値の順（種類ごと: boolean・number・string）", () => {
    const { schema } = schemaOf(`
export default {
  status: "unknown" as "unknown" | "familyEmployee" | "dependent",
  rank: 3 as 3 | 1 | 2,
  mixed: "x" as "x" | 1 | true,
};`);
    expect(schema.properties!.status.enum).toEqual(["dependent", "familyEmployee", "unknown"]);
    expect(schema.properties!.rank.enum).toEqual([1, 2, 3]);
    expect(schema.properties!.mixed.enum).toEqual([true, 1, "x"]);
  });

  it("行に型の無い一覧（空の配列で始まる）は、場所を名指して警告する。型のある一覧は警告しない", () => {
    const { schema, warnings } = schemaOf(`
export default {
  dependents: [],
  groups: [{ name: "a", items: [] }],
  /** @type {{ kind: string }[]} */
  typed: [],
};`, "js");
    expect(schema.properties!.dependents).toEqual({ type: "array", items: {} });
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/^`dependents` is a list whose rows have no type .* nothing under `dependents\.\*`.*@type/);
    expect(warnings[1]).toMatch(/^`groups\.\*\.items` is a list whose rows have no type/);
  });

  it("nullable な一覧の中も辿る", () => {
    const { warnings } = schemaOf(`
export default {
  maybe: null as { rows: never[] } | null,
};`);
    expect(warnings).toEqual([expect.stringMatching(/^`maybe\.rows` is a list whose rows have no type/)]);
  });
});
