import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { A2uiGenerator, Catalog, CatalogConfig, InMemoryCatalogProvider } from "@a2ui/agent";
import { BASIC, BASIC_CATALOG_ID, CATALOGS, checkComponent, childrenOf } from "../src/specs";
import { FUNCTIONS } from "../src/functions";
import { defineCatalog } from "../src/catalog";

// 公開されている基本カタログ（@a2ui/web_core の中の JSON）と、縮めて持っている表を比べる。
const ROOT = resolve(process.cwd(), "node_modules/@a2ui/web_core/src/v1_0/schemas/catalogs/basic/catalog.json");
const official = JSON.parse(readFileSync(ROOT, "utf8"));
const kindOf = (s: any): unknown => {
  if (s.allOf) return kindOf(s.allOf[0]);
  if (s.enum) return s.enum;
  const ref = s.$ref?.split("/").pop();
  if (ref) return { DynamicString: "string", DynamicNumber: "number", DynamicBoolean: "boolean", DynamicStringList: "strings", Child: "child", ChildList: "children", Action: "action", Weight: "count" }[ref as string];
  if (s.oneOf) return "icon";
  if (s.type === "array") return s.items.properties.child ? "tabs" : "options";
  return { number: "count", integer: "count", boolean: "flag", string: "text" }[s.type as string];
};
const all = (s: any): any[] => [s, ...(s.allOf ?? [])];

describe("基本カタログの表は、公開されているものと同じ", () => {
  it("カタログの ID と部品の名前", () => {
    expect(BASIC_CATALOG_ID).toBe(official.catalogId);
    expect(Object.keys(BASIC)).toEqual(Object.keys(official.components));
    expect(CATALOGS.get(BASIC_CATALOG_ID)).toBe(BASIC);
  });
  it.each(Object.keys(official.components))("%s", (name) => {
    const parts = all(official.components[name]), { component: _, ...props } = Object.assign({}, ...parts.map((p) => p.properties));
    const words = (k: unknown) => (Array.isArray(k) ? [...k].sort() : k);
    expect(Object.fromEntries(Object.entries(BASIC[name].props).map(([k, v]) => [k, words(v)]))).toEqual(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, words(kindOf(v))])));
    expect([...BASIC[name].required].sort()).toEqual(parts.flatMap((p) => p.required ?? []).filter((k) => k !== "component").sort());
    expect(Boolean(BASIC[name].checks)).toBe(parts.some((p) => p.$ref?.endsWith("Checkable")));
  });
  it("関数と、その引数", () => {
    expect(Object.keys(FUNCTIONS).sort()).toEqual(Object.keys(official.functions).sort());
    for (const [name, s] of Object.entries<any>(official.functions)) {
      const args = s.properties.args;
      expect(FUNCTIONS[name].args, name).toEqual(Object.keys(args.properties).map((k) => k + (args.required?.includes(k) ? "!" : "")));
    }
  });
});

describe("部品の検査", () => {
  const wrong = (c: unknown, catalog: string | undefined = BASIC_CATALOG_ID): string => {
    try { checkComponent(c, catalog, "/c"); } catch (e: any) { return `${e.code} ${e.path}`; }
    return "ok";
  };
  const button = (more: object) => ({ id: "b", component: "Button", child: "t", action: { event: { name: "go" } }, ...more });
  const path = { "@path": "/a" };
  it.each<[string, unknown]>([
    ["ok", { id: "a", component: "Text", text: "x", weight: 1, "@metadata": {}, "@accessibility": { label: path, description: "d", hidden: path, live: "polite" } }],
    ["ok", { id: "a", component: "Text", text: { "@call": "formatNumber", args: { value: path } } }],
    ["ok", { id: "a", component: "Text", text: { "@call": "@index" } }],
    ["ok", button({ action: { functionCall: { "@call": "openUrl", args: { url: path } } } })],
    ["ok", button({ action: { event: { name: "go", userMessage: path, context: { a: [path], b: { c: 1 } }, metadata: {} } } })],
    ["ok", button({ "@checks": [{ condition: path, message: "m" }, { condition: true }] })],
    ["ok", { id: "a", component: "Icon", name: { svgPath: "M0 0" } }], ["ok", { id: "a", component: "Icon", name: path }],
    ["ok", { id: "a", component: "List", children: { componentId: "b", path: "/a" } }],
    ["ok", { id: "a", component: "ChoicePicker", options: [{ label: path, value: "v" }], value: ["v"], filterable: true }],
    ["ok", { id: "a", component: "Tabs", tabs: [{ title: "t", child: "b" }] }],
    ["VALIDATION_FAILED /c", "x"], ["VALIDATION_FAILED /c/id", { component: "Text" }], ["VALIDATION_FAILED /c/id", { id: "1-a", component: "Text" }],
    ["VALIDATION_FAILED /c/component", { id: "a" }], ["VALIDATION_FAILED /c/component", { id: "a", component: "Txt" }], ["VALIDATION_FAILED /c/component", { id: "a", component: "toString" }],
    ["VALIDATION_FAILED /c/text", { id: "a", component: "Text" }], ["VALIDATION_FAILED /c/text", { id: "a", component: "Text", text: 5 }],
    ["VALIDATION_FAILED /c/onclick", { id: "a", component: "Text", text: "", onclick: "x" }], ["VALIDATION_FAILED /c/@checks", { id: "a", component: "Text", text: "", "@checks": [] }],
    ["VALIDATION_FAILED /c/variant", { id: "a", component: "Text", text: "", variant: 'body" x="' }], ["VALIDATION_FAILED /c/weight", { id: "a", component: "Text", text: "", weight: "1;x" }],
    ["VALIDATION_FAILED /c/text/extra", { id: "a", component: "Text", text: { "@path": "/a", extra: 1 } }], ["VALIDATION_FAILED /c/text/@path", { id: "a", component: "Text", text: { "@path": 1 } }],
    ["VALIDATION_FAILED /c/text/@path", { id: "a", component: "Text", text: { "@path": "/a;onclick: x" } }], ["VALIDATION_FAILED /c/text/@call", { id: "a", component: "Text", text: { "@call": "eval" } }],
    ["VALIDATION_FAILED /c/text/@call", { id: "a", component: "Text", text: { "@call": 5 } }],
    ["VALIDATION_FAILED /c/text/args/value", { id: "a", component: "Text", text: { "@call": "formatNumber" } }], ["VALIDATION_FAILED /c/text/args/x", { id: "a", component: "Text", text: { "@call": "@index", args: { x: 1 } } }],
    ["VALIDATION_FAILED /c/text/args/values", { id: "a", component: "Text", text: { "@call": "and", args: { values: 1 } } }],
    ["VALIDATION_FAILED /c/children", { id: "a", component: "Row", children: "b" }], ["VALIDATION_FAILED /c/children/0", { id: "a", component: "Row", children: [1] }],
    ["VALIDATION_FAILED /c/children/path", { id: "a", component: "Row", children: { componentId: "b", path: 1 } }],
    ["VALIDATION_FAILED /c/tabs", { id: "a", component: "Tabs", tabs: [] }], ["VALIDATION_FAILED /c/options", { id: "a", component: "ChoicePicker", options: {}, value: [] }],
    ["VALIDATION_FAILED /c/options/0/value", { id: "a", component: "ChoicePicker", options: [{ label: "", value: 1 }], value: [] }], ["VALIDATION_FAILED /c/value/0", { id: "a", component: "ChoicePicker", options: [], value: [1] }],
    ["VALIDATION_FAILED /c/name/svgPath", { id: "a", component: "Icon", name: { svgPath: 1 } }],
    ["VALIDATION_FAILED /c/action/event", button({ action: {} })], ["VALIDATION_FAILED /c/action", button({ action: { functionCall: {} } })], ["VALIDATION_FAILED /c/action", button({ action: { functionCall: { "@call": "not" }, event: {} } })],
    ["VALIDATION_FAILED /c/action/event/context", button({ action: { event: { name: "a", context: [] } } })], ["VALIDATION_FAILED /c/action/event/userMessage", button({ action: { event: { name: "a", userMessage: 1 } } })],
    ["VALIDATION_FAILED /c/@checks/0/condition", button({ "@checks": [{}] })], ["VALIDATION_FAILED /c/@checks/0/message", button({ "@checks": [{ condition: true, message: 1 }] })],
    ["VALIDATION_FAILED /c/@accessibility/live", { id: "a", component: "Text", text: "", "@accessibility": { live: 'x"' } }],
    ["CATALOG_NOT_FOUND /c", { id: "a", component: "Text", text: "", "@catalogId": "other" }],
  ])("%s", (result, c) => { expect(wrong(c)).toBe(result); });
  it("どのカタログも名指されていないとき", () => { try { checkComponent({ id: "a", component: "Text", text: "" }, undefined, "/c"); } catch (e: any) { expect(e.code).toBe("CATALOG_NOT_FOUND"); } });
  it("中に描く部品", () => {
    expect(childrenOf({ id: "a", component: "Tabs", tabs: [{ title: "", child: "b" }, { title: "", child: "c" }] }, BASIC.Tabs)).toEqual({ inPlace: ["b", "c"], repeated: undefined });
  });
});

describe("アプリの要素からカタログを作る", () => {
  const wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "value-changed" }, { name: "rated", event: "rated", semantics: "event" }, { name: "odd", event: "x:odd", semantics: "event" }],
    inputs: [{ name: "value" }, { name: "max" }, { name: "size" }, { name: "tags" }, { name: "extra" }, { name: "handle" }] } as any;
  const part = { name: "StarRating", tag: "star-rating", description: "Stars.", wcBindable, required: ["value"],
    types: { inputs: { value: { schema: { type: "number" }, description: "How many." }, max: { schema: { type: "integer" } }, size: { schema: { type: "string", enum: ["s", "l"] } }, tags: { schema: { type: "array", items: { type: "string" } } }, extra: { schema: {} } }, observables: { rated: { description: "Picked." } } } };

  it("型のない入力と、束縛に書けないイベントは渡さない", () => {
    const { omitted, catalog } = defineCatalog("https://shop.example/c", [part]);
    expect(omitted).toEqual(["star-rating.handle", "star-rating.odd"]);
    expect(Object.keys(catalog.components.StarRating.properties)).toEqual(["component", "value", "max", "size", "tags", "extra", "onRated"]);
  });
  it("公式の SDK が受け付け、その書き方の答えを、この描画の検査も通す", () => {
    const { catalog } = defineCatalog("https://shop.example/c", [part]);
    const config = new CatalogConfig(new InMemoryCatalogProvider(catalog).load() as Catalog);
    const processor = new A2uiGenerator([config]).createProcessor({ "1.0": { supportedCatalogIds: ["https://shop.example/c"] } });
    expect(processor.promptSnippet).toContain("StarRating(value");
    const parts = processor.parseResponse('<a2ui>\n$/stars = 3\nroot = StarRating($/stars, 5, size="l", tags=["a"], onRated=Event("rated", {stars: $/stars}))\n</a2ui>') as any[];
    const components = parts.find((p) => p.a2ui).a2ui.flatMap((m: any) => (m.createSurface ?? m.updateComponents)?.components ?? []);
    expect(components).toHaveLength(1);
    for (const c of components) expect(() => checkComponent(c, "https://shop.example/c", "")).not.toThrow();
  });
  it("文字の選択肢だけの enum は、選択肢として渡す。ほかのものが混ざれば、ただの値", () => {
    const types = { inputs: { size: { schema: { enum: ["s", "l"] } }, max: { schema: { enum: [1, "all"] } } } };
    const { properties } = defineCatalog("c4", [{ name: "Sized", tag: "x-sized", wcBindable, types }]).catalog.components.Sized;
    expect(properties.size).toEqual({ type: "string", enum: ["s", "l"] });
    expect(properties.max).toEqual({ $ref: "common_types.json#/$defs/DynamicValue" });
    const sized = (size: string) => () => checkComponent({ id: "a", component: "Sized", size }, "c4", "");
    expect(sized("l")).not.toThrow();
    expect(sized("xl")).toThrow();
  });
  it("定義済みの要素からは、宣言を読む", () => {
    customElements.define("x-read", class extends HTMLElement { static wcBindable = { protocol: "wc-bindable", version: 1, properties: [] }; });
    expect(defineCatalog("c2", [{ name: "Read", tag: "x-read" }]).catalog.components.Read).toEqual({ type: "object", properties: { component: { const: "Read" } }, required: ["component"] });
  });
  it.each([
    [[{ name: "a-b", tag: "x-a", wcBindable }], /cannot be/], [[{ name: "Surface", tag: "x-a", wcBindable }], /cannot be/], [[{ ...part }, { ...part }], /twice/],
    [[{ name: "A", tag: "x-nowhere" }], /no wcBindable/], [[{ name: "A", tag: "x-a", wcBindable, required: ["value"] }], /not offered/],
  ])("作れないものは、理由を言って断る %#", (parts, message) => { expect(() => defineCatalog("c3", parts as any)).toThrow(message); });
});
