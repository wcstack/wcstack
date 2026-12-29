import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, diagnostics } from "../src/index";

// org-planner の間違い 12: 2 つの項目が同じ id を持つ一覧は、5.0 でも id ではなく参照で合わせる（list.ts byIds）。
// 取り直した一覧ではすべての行が作り直される。diagnostics の後付けが [wcs/duplicate-row-id] で一覧のパスごとに 1 回言う。

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([diagnostics]);
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`duplicate-id-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  return { root, el };
}

/** The [wcs/duplicate-row-id] warnings `run` leads to. */
async function warnings(run: () => Promise<unknown>): Promise<string[]> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await run();
    await flush();
    return warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("[wcs/duplicate-row-id]"));
  } finally {
    warn.mockRestore();
  }
}

const LIST = `<ul><template data-wcs="for: people"><li>{{ .name }}</li></template></ul>`;
const write = (el: any, fn: (s: any) => void) => el.createState("writable", fn);

describe("同じ id を持つ行（wcs/duplicate-row-id、org-planner の間違い 12）", () => {
  it("2 つの項目が同じ id を持つ一覧は、id と一覧のパスを言う", async () => {
    const got = await warnings(() => page(LIST, { people: [{ id: "p1", name: "a" }, { id: "p2", name: "b" }, { id: "p1", name: "c" }] }));
    expect(got).toEqual([
      '[@wcstack/state] [wcs/duplicate-row-id] "people" has two rows with the id "p1": they are matched by reference, not by id — a list fetched again draws them all again.',
    ]);
  });

  it("同じ一覧のパスについては 1 回だけ言う（取り直しても、別の重なりでも）", async () => {
    const got = await warnings(async () => {
      const { el } = await page(LIST, { people: [{ id: 1, name: "a" }, { id: 1, name: "b" }] });
      write(el, (s) => { s.people = [{ id: 2, name: "x" }, { id: 2, name: "y" }]; });
      await flush();
    });
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('the id 1:');
  });

  it("後から重なった id でも言う", async () => {
    const { el } = await page(LIST, { people: [{ id: "a", name: "a" }, { id: "b", name: "b" }] });
    const got = await warnings(async () => {
      write(el, (s) => { s.people = [...s.people, { id: "a", name: "again" }]; });
      await flush();
    });
    expect(got).toHaveLength(1);
  });

  it("id がそれぞれ違う一覧・id の無い項目がある一覧・プリミティブの一覧には何も言わない", async () => {
    const got = await warnings(async () => {
      await page(LIST, { people: [{ id: "a", name: "a" }, { id: "b", name: "b" }] });
      await page(LIST, { people: [{ id: "a", name: "a" }, { name: "b" }, { name: "c" }] });
      await page(LIST, { people: [{ name: "a" }, { name: "a" }] });
      await page(`<ul><template data-wcs="for: tags"><li>{{ . }}</li></template></ul>`, { tags: ["x", "x"] });
    });
    expect(got).toEqual([]);
  });
});
