/**
 * bundle.test.ts — 配布物と同じ作り（名前の短縮と terser）の `./hub` と分割ビルドの `features/remote` を、`<wcs-state>` の
 * ページでつなぐ。別々に短縮された 2 つのビルドが、JSON にした値だけで通じること（名前が短くなって届かないものが無いこと）を見る。
 */
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
// @ts-ignore — a plain ES module next to build.mjs
import { MANGLE_PROPS } from "../../mangle.mjs";
// @ts-ignore — the second minifier pass build.mjs runs
import { terse } from "../../minify.mjs";
import { disk, J, quiet, Rows, until, Value } from "./support";

it("ページの変更・断り・コマンド・表の窓・つなぎ直しが、短縮したビルドどうしで通じる", async () => {
  const said = quiet();
  const src = (f: string): string => resolve(__dirname, "../../src", f), dir = resolve(__dirname, "../../node_modules/.cache/state-next/remote");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const options = { bundle: true, minify: true, format: "esm", target: "es2022", legalComments: "none", mangleProps: MANGLE_PROPS, logLevel: "error" } as const;
  await build({ ...options, entryPoints: [src("hub.ts")], outfile: resolve(dir, "hub.js") });
  await build({ ...options, entryPoints: { core: src("core.ts"), "list-keys": src("features/list-keys.ts"), remote: src("features/remote.ts"), "script-guard": src("features/script-guard.ts") }, outdir: resolve(dir, "split"), splitting: true });
  for (const f of readdirSync(dir, { recursive: true })) if (String(f).endsWith(".js")) await terse(resolve(dir, String(f)));
  const load = (f: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(resolve(dir, f)).href);
  const { createStateHub } = await load("hub.js"), core = await load("split/core.js"), add = await load("split/remote.js");

  const definition = (): any => ({
    $remote: { url: "/sync", paths: ["note", "items", "!items.*.open"], windows: { rows: { query: "ask", total: "many" } }, commands: ["double"], status: "sync" },
    $listKeys: { items: "id", rows: "id" },
    note: "", items: [], rows: [], many: 0, ask: { order: ["text"], limit: 2 }, sync: null,
    double(this: any, n: number) { this.note = `twice ${n * 2}`; return n * 2; },
    async count(this: any) { return (await this.$remoteRows("rows").find()).length; },
  });
  const hub = createStateHub(definition(), { access: {
    shape: (t: any) => ({ note: t.text(20), items: t.list({ id: t.text(9), text: t.text(20) }, 9), rows: t.table({ id: t.text(9), text: t.text(9) }, { order: ["text"], limit: 5 }) }),
    write: ["note", "items", "rows"],
    commands: { double: { args: (t: any) => [t.integer(0, 100)], returns: (t: any) => t.integer(), allow: true } },
  } });
  const note = new Value("start"), rows = new Rows(disk("a", "b", "c")), items = new Rows(disk("x"));
  hub.bind(note, { value: "note" });
  hub.bind(rows, { rows: "rows" });
  hub.bind(items, { rows: "items" });

  let cut = (): void => {};
  add.installRemote((_url: string, _d: unknown, onPatch: (p: any) => void, onClose: (code: number) => void) => {
    const s = hub.session({ id: "u" });
    s.addEventListener("wcs-state:patch", (e: any) => { const t = J(e.detail); queueMicrotask(() => onPatch(JSON.parse(t))); });
    cut = () => { s.close(); onClose(1006); };
    return { close: () => s.close(), invoke: async (name: string, ...args: any[]) => JSON.parse(J((await s[name](...JSON.parse(J(args)))) ?? null)) };
  });
  core.installFeatures([add.default, (await load("split/list-keys.js")).default, (await load("split/script-guard.js")).default]);
  core.bootstrapState();
  const host = document.createElement("div"), root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state><p data-wcs="textContent: note"></p><ul><template data-wcs="for: items"><li data-wcs="textContent: .text"></li></template></ul><ol><template data-wcs="for: rows"><li data-wcs="textContent: .text"></li></template></ol><i data-wcs="textContent: many"></i>`;
  const el: any = root.querySelector("wcs-state");
  el.setInitialState(definition());
  document.body.append(host);
  await core.getBindingsReady(root);
  const shows = (): string => ["p", "ul", "ol", "i"].map((q) => root.querySelector(q)!.textContent).join("|"), change = async (f: (s: any) => unknown): Promise<unknown> => { let v: unknown; await el.createStateAsync("writable", async (s: any) => { v = await f(s); }); return v; };
  const shown = async (text: string): Promise<void> => { await until(() => shows() === text); expect(shows()).toBe(text); };

  await shown("start|x|ab|3");
  await change((s) => { s.note = "typed"; s["items.0.text"] = "X"; s["items.0.open"] = true; });
  await until(() => items.disk.get("x").text === "X");
  expect([note.value, items.disk.get("x")]).toEqual(["typed", { id: "x", text: "X" }]);
  expect(await change((s) => s.$remoteCall("double", 4))).toBe(8);
  await shown("twice 8|X|ab|3");
  await change((s) => { s.note = "far more than twenty letters"; });
  await until(() => shows().startsWith("twice"));
  expect(await change((s) => [s.note, s.sync.error, s["items.0.open"]])).toEqual(["twice 8", expect.stringContaining("note"), true]);
  await change((s) => { s["rows.0.text"] = "z"; });
  await shown("twice 8|X|bc|3");
  expect(await hub.write((s: any) => s.count())).toBe(3);
  cut();
  await hub.write((s: any) => { s.note = "while away"; });
  await until(() => shows().startsWith("while"), 600);
  await shown("while away|X|bc|3");
  expect(said).toEqual([]);
  host.remove();
}, 60_000);
