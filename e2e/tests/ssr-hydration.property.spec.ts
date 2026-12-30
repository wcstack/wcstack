import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { test, expect } from "@playwright/test";
import { randomPages } from "../../packages/state/__tests__/string/randomPages";

// SSR の引き取りの性質テスト（docs/verification-practices-study.md §4.10）。
//
// 無作為に作ったページを @wcstack/server-lite の描画（packages/state/dist/string.js）で描き、ブラウザで引き取らせて、同じ
// ページをテンプレートから描いたものと比べる。
//
// 法則:
//   Same             引き取った直後も、その後のどの書き込みの後も、見えるものはクライアントだけで描いたページと同じ
//   Adopted          サーバーの要素は捨てられない（描き直しても見た目は同じなので、Same だけでは分からない）
//   NothingReported  warning も error も出ない
//
// 実ブラウザで走らせるのは、表の中の <template> を state のテストの happy-dom が構文解析で崩し、クライアントのページを描けないため。
// 違いが見つかると、fast-check がいちばん小さいページと書き込みまで縮め、seed と一緒に出す。
// 既定では seed を固定し、いつも同じ 200 ページを試す: 無作為に見つかったものが、関係のない PR を落としてはいけない。
// 新しいページは deep.yml が週に 1 回試す。
//   HYDRATION_SECONDS=600   新しいページを、この時間だけ（deep.yml）
//   HYDRATION_RUNS=2000     新しいページを、この数だけ
//   HYDRATION_SEED=<seed>   見つかったものをもう一度

const SECONDS = Number(process.env.HYDRATION_SECONDS ?? 0);
const RUNS = SECONDS > 0 ? Number.MAX_SAFE_INTEGER : Number(process.env.HYDRATION_RUNS ?? 200);
const FRESH = SECONDS > 0 || process.env.HYDRATION_RUNS !== undefined;
const SEED = process.env.HYDRATION_SEED ?? (FRESH ? undefined : 20261230);

const packages = new URL("../../packages/", import.meta.url);
// parse5 は server-lite の実行時依存。e2e.yml はそれを入れる
const { parseFragment } = createRequire(new URL("server-lite/package.json", packages))("parse5");
const { compilePage, drawPage } = await import(fileURLToPath(new URL("state/dist/string.js", packages)));

type Drawable = { state: Record<string, unknown>; html: string };

const written = ({ state, html }: Drawable, attribute: string): string =>
  `<wcs-state${attribute} json="${JSON.stringify(state).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></wcs-state>${html}`;

async function drawn(page: Drawable): Promise<string> {
  const root = parseFragment(written(page, " enable-ssr"), { sourceCodeLocationInfo: true });
  return drawPage(compilePage(root, (context: unknown, html: string) => parseFragment(context, html, {}), []), structuredClone(page.state), { volumes: [] });
}

const pages = randomPages(fc);

const text = fc.constantFrom("a", "b", "", "<b>");
const row = (kids: fc.Arbitrary<unknown[]>) => fc.record({ s: text, n: fc.nat(4), b: fc.boolean(), z: fc.constantFrom(null, true, 3, "z"), kids });
const leaf = row(fc.constant([]));
const at = fc.nat(5);
const write = fc.oneof(
  fc.record({ kind: fc.constantFrom("toggle", "reverse") }),
  fc.record({ kind: fc.constant("n"), value: fc.nat(4) }),
  fc.record({ kind: fc.constant("s"), value: text }),
  fc.record({ kind: fc.constant("z"), value: fc.constantFrom(null, true, "z", 2) }),
  fc.record({ kind: fc.constantFrom("push", "unshift"), value: row(fc.array(leaf, { maxLength: 2 })) }),
  fc.record({ kind: fc.constantFrom("remove", "row.b"), at }),
  fc.record({ kind: fc.constant("row.s"), at, value: text }),
  fc.record({ kind: fc.constant("row.kids"), at, value: fc.array(leaf, { maxLength: 2 }) }),
);

test("引き取ったページは、クライアントだけで描いたページと同じに見え、同じに書き込みに従う", async ({ page }) => {
  test.setTimeout((SECONDS + 120) * 1000);
  await page.goto("/e2e/fixtures/ssr-hydration/index.html");
  await page.waitForFunction(() => "compare" in window);

  let tried = 0;
  await fc.assert(
    fc.asyncProperty(pages, fc.array(write, { maxLength: 6 }), async (one, writes) => {
      tried++;
      const broken = await page.evaluate(
        ([server, client, list]) => (window as any).compare(server, client, list),
        [await drawn(one), written(one, ""), writes] as const,
      );
      if (broken !== null) throw new Error(broken);
    }),
    {
      numRuns: RUNS,
      ...(SECONDS > 0 ? { interruptAfterTimeLimit: SECONDS * 1000 } : {}),
      ...(SEED !== undefined ? { seed: Number(SEED) } : {}),
    },
  );
  expect(tried, "時間切れの前に 1 ページも試していない").toBeGreaterThan(0);
  console.log(`ssr-hydration: ${tried} pages, no difference`);
});
