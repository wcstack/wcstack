import { test, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { collectErrors } from "./helpers";

// examples/router-i18n だけは serve.mjs（リポジトリルートを配る共有サーバー）に
// 載せられない。ロケール交渉のスニペットは **アプリがオリジンのルートに置かれて
// いる** 前提で書かれており（`/ja/orders` の先頭セグメントがロケール）、
// `/examples/router-i18n/` の下では先頭セグメントが "examples" になってしまう。
// サブパス配備に対応させるにはスニペットに mount 定数を持たせることになるが、
// それはコピペ雛形を検証の都合で複雑にする取引なので採らない。代わりにデモ自身の
// サーバーをルートで立てて、配布されるとおりの形を検証する。
//
// WCS_LOCAL=1 は esm.run の一行を packages/*/dist に差し替える（serve.mjs と同じ
// 手口）。CI の e2e ジョブは実行前に stale な dist を再ビルドするので、この suite は
// 公開済みバンドルではなく作業ツリーを検証する。
// ポートはワーカーごとにずらす。fullyParallel なので、固定ポートだと 2 人目の
// ワーカーの beforeAll が EADDRINUSE で落ちる（TEST_PARALLEL_INDEX は
// workers 数で頭打ちになるので、ポートが無限にずれない）。
const PORT = Number(process.env.I18N_PORT || 4199) + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const BASE = `http://127.0.0.1:${PORT}`;
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

let server: ChildProcess;

test.beforeAll(async () => {
  server = spawn(process.execPath, ["examples/router-i18n/server.js"], {
    cwd: REPO_ROOT,
    env: { ...process.env, WCS_HOST: "127.0.0.1", WCS_LOCAL: "1", PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // stderr は読み捨てる: 読まないパイプは詰まり、Windows ではそこでサーバーが止まる（パイプへの書き込みが待つ）
  server.stderr?.resume();
  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("demo server did not start in 30s")), 30_000);
    server.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Demo server running")) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    server.on("error", (err) => { clearTimeout(timer); rejectReady(err); });
    server.on("exit", (code) => { clearTimeout(timer); rejectReady(new Error(`demo server exited with ${code}`)); });
  });
});

// 子プロセスが終わるまで待つ: 同じワーカーで次に立てるサーバーが同じポートを使う。
test.afterAll(async () => {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((done) => server.once("exit", done));
  server.kill();
  await exited;
});

/** ロケールが確定するまで（＝リダイレクトが落ち着くまで）待つ */
async function settled(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("lang", /^(en|ja)$/);
}

test.describe("examples/router-i18n — ロケール交渉", () => {
  // 決定順: URL > 明示選択(storage) > navigator.languages > fallback。
  // URL を最優先にするのは、共有されたリンクで言語が変わらないようにするため。

  test("navigator の言語で着地先が決まる", async ({ browser }) => {
    for (const [locale, expected, heading] of [
      ["ja-JP", "/ja/", "注文履歴"],
      ["en-US", "/en/", "Order history"],
      // 対応していない言語は fallback('en') に落ちる
      ["fr-FR", "/en/", "Order history"],
    ] as const) {
      const context = await browser.newContext({ locale });
      const page = await context.newPage();
      const errors = collectErrors(page);
      await page.goto(`${BASE}/`);
      await settled(page);
      expect(page.url()).toBe(`${BASE}${expected}`);
      await expect(page.locator("h1")).toHaveText(heading);
      expect(errors).toEqual([]);
      await context.close();
    }
  });

  test("URL のロケールが navigator より優先する", async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    const page = await context.newPage();
    await page.goto(`${BASE}/en/`);
    await settled(page);
    // リダイレクトされず、英語のまま
    expect(page.url()).toBe(`${BASE}/en/`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("h1")).toHaveText("Order history");
    await context.close();
  });

  test("明示選択（storage）が navigator より優先し、URL には負ける", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US" });
    await context.addInitScript(() => {
      localStorage.setItem("wcs-i18n-lang", "ja");
    });
    const page = await context.newPage();

    // ロケールを含まない URL: 明示選択が navigator(en) に勝つ
    await page.goto(`${BASE}/`);
    await settled(page);
    expect(page.url()).toBe(`${BASE}/ja/`);

    // ロケールを含む URL: 明示選択より URL が勝つ
    await page.goto(`${BASE}/en/about`);
    await settled(page);
    expect(page.url()).toBe(`${BASE}/en/about`);
    await context.close();
  });

  test("localStorage が SecurityError を投げても <html lang> は確定する", async ({ browser }) => {
    // クッキー／サイトデータ遮断環境では localStorage は「プロパティアクセス
    // 自体が」throw する。スニペットのこの読み出しは <html lang> を書くより
    // 前にあるので、素通しにすると P1（lang が DOM 解析前に確定）から始まる
    // 不変条件連鎖 — 辞書・フィルタ・basename の全部 — が丸ごと切れる。
    // try/catch はその単一障害点を守る行であり、このテストが消させない
    // （docs/i18n-design.md §8-1）。
    const context = await browser.newContext({ locale: "ja-JP" });
    await context.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("Storage is disabled", "SecurityError");
        },
      });
    });
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(`${BASE}/`);
    await settled(page);
    expect(page.url()).toBe(`${BASE}/ja/`);
    await expect(page.locator("h1")).toHaveText("注文履歴");
    expect(errors).toEqual([]);
    await context.close();
  });

  test("言語リンクのクリックが明示選択として記録される", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    await page.goto(`${BASE}/en/`);
    await settled(page);

    await page.locator('.lang-switch a[data-lang="ja"]').click();
    await settled(page);
    expect(page.url()).toBe(`${BASE}/ja/`);
    expect(await page.evaluate(() => localStorage.getItem("wcs-i18n-lang"))).toBe("ja");

    // 記録された選択は、ロケールを含まない URL への次の訪問で効く
    await page.goto(`${BASE}/`);
    await settled(page);
    expect(page.url()).toBe(`${BASE}/ja/`);
    await context.close();
  });
});

test.describe("examples/router-i18n — URL の修復", () => {
  // 修復は head の同期スクリプトが DOM 解析前に行う。router の guard では
  // redirect 先を動的に決められないため書けない（docs/i18n-design.md §9-1-2）。

  test("ロケールが無い URL には前置し、残りのパスを保つ", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    await page.goto(`${BASE}/about`);
    await settled(page);
    expect(page.url()).toBe(`${BASE}/en/about`);
    await expect(page.locator("h2")).toHaveText("About this demo");
    await context.close();
  });

  test("ロケールらしいが未対応のセグメントは置換する（前置ではない）", async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    const page = await context.newPage();
    await page.goto(`${BASE}/xx/about`);
    await settled(page);
    // "xx" は前置されず置き換わる。/ja/xx/about になってはいけない
    expect(page.url()).toBe(`${BASE}/ja/about`);
    await context.close();
  });

  test("修復済みの URL を再訪してもリダイレクトしない", async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    const page = await context.newPage();
    const redirects: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) redirects.push(frame.url());
    });
    await page.goto(`${BASE}/ja/about`);
    await settled(page);
    expect(page.url()).toBe(`${BASE}/ja/about`);
    // ナビゲーションは 1 回きり（ループしていない）
    expect(redirects).toEqual([`${BASE}/ja/about`]);
    await context.close();
  });
});

test.describe("examples/router-i18n — 言語切替はハードナビゲーション", () => {
  // これが D9（ロケールは router の basename に置く）の存在理由。basename の内側の
  // リンクは router に intercept され、辞書モジュールが再評価されないまま
  // 「言語が変わらないのに何も壊れて見えない」状態になる。

  test("言語リンクはページを再読み込みし、アプリ内リンクはしない", async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(`${BASE}/ja/`);
    await settled(page);

    // 同一ドキュメントかどうかを見分けるための目印
    await page.evaluate(() => { (window as unknown as Record<string, string>).__marker = "same-document"; });
    await page.locator('.lang-switch a[data-lang="en"]').click();
    await settled(page);
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__marker)).toBeUndefined();
    await expect(page.locator("h1")).toHaveText("Order history");

    // アプリ内リンクは soft navigation のまま（router が intercept する）
    await page.evaluate(() => { (window as unknown as Record<string, string>).__marker = "same-document"; });
    await page.locator('.top-nav a[href="/en/about"]').click();
    await expect(page.locator("h2")).toBeAttached();
    expect(page.url()).toBe(`${BASE}/en/about`);
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__marker)).toBe("same-document");

    expect(errors).toEqual([]);
    await context.close();
  });
});

// 既知の欠陥（i18n 固有ではない・router × state の統合）。直ったらこのテストが
// 「失敗するはずが成功した」で落ちるので、取りこぼさずに気づける。
//
// `data-wcs` のバインドは、**state がバインドを構築した時点で document に居た
// ノードにしか存在しない**。非活性なルートの内容はそのとき切り離されているので
// 一度も走査されず、あとからナビゲーションで挿入されてもバインドされない
// （MutationObserver は「既に関心のある session を持つノード」しか配送しない）。
//
// したがって症状は「初回だけ」ではなく **恒久的**: 何度行き来しても空のまま。
// ハードロードでそのルートが active だった場合にだけ効く。`@i18n` 越境に限らず
// 自 state のバインド（`path`）でも同じなので、クロス state 起因ではない。
// binder プロトコル（docs/binder-protocol-design.md）が入るまで、`<wcs-route>` の
// 中のバインドは**恒久的に**効かなかった。state はバインド構築時に document に
// 居たノードしか走査せず、非活性なルートの内容はそのとき切り離されているため。
// router が挿入後にサブツリーを binder へ渡すようになって解消した。
test.describe("examples/router-i18n — 後から差し込まれた内容のバインド", () => {
  test("非活性ルートの内容がナビゲーション後にバインドされる", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(`${BASE}/en/`);
    await settled(page);

    // 往復しても崩れないことまで固定する（以前は何度行き来しても空のままだった）
    for (let i = 0; i < 2; i++) {
      await page.locator('.top-nav a[href="/en/about"]').click();
      await expect(page.locator("h2")).toHaveText("About this demo");
      await page.locator(`.top-nav a[href="/en/"]:not([data-lang])`).click();
      await expect(page.locator(".orders")).toBeAttached();
    }
    await page.locator('.top-nav a[href="/en/about"]').click();
    await expect(page.locator("h2")).toHaveText("About this demo");
    // fallback の deep merge も後から差し込まれた側で効いている
    await expect(page.locator(".note")).toContainText("This sentence has no Japanese");
    expect(errors).toEqual([]);
    await context.close();
  });

  test("ロケールを跨いでも差し込まれた内容が正しい言語で出ること", async ({ browser }) => {
    const context = await browser.newContext({ locale: "ja-JP" });
    const page = await context.newPage();
    await page.goto(`${BASE}/ja/`);
    await settled(page);
    await page.locator('.top-nav a[href="/ja/about"]').click();
    await expect(page.locator("h2")).toHaveText("このデモについて");
    await context.close();
  });

  test("正常に束ねられたページでは警告を出さないこと", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    const warnings: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "warning") warnings.push(msg.text());
    });
    await page.goto(`${BASE}/en/`);
    await settled(page);
    await page.locator('.top-nav a[href="/en/about"]').click();
    await expect(page.locator("h2")).toHaveText("About this demo");

    // 診断が誤って出ると、利用者は警告そのものを無視するようになる
    expect(warnings.filter((w) => w.includes("will never be applied"))).toEqual([]);
    await context.close();
  });
});

// ── 辞書マージの不変条件（docs/i18n-design.md §4-1 / §12）──────────────────
// 設計 2 節が「辞書に getter が 1 つも無い」に乗っている。deep freeze はマージ
// **後**のオブジェクトへの getter 追加を防ぐが、ソース側カタログにあった getter
// がマージ結果に生き残るかはマージ実装に依存する — 実際、初版の実装は片側にしか
// 無いサブツリーを参照のまま返しており、その枝だけ凍結も getter 平坦化も効いて
// いなかった。ここで 1 本のテストとして固定する。ブラウザは要らないので Node 側
// で直接検証する（catalog.js は document を読むため、ヘルパは merge.js に分離）。
test.describe("examples/router-i18n — mergeAndFreeze の不変条件", () => {
  test("ソース側の getter が結果に残らず、片側サブツリーも凍結された複製になる", async () => {
    const { mergeAndFreeze } = (await import(
      pathToFileURL(resolve(REPO_ROOT, "examples/router-i18n/i18n/merge.js")).href
    )) as { mergeAndFreeze: (base: object, over: object) => Record<string, Record<string, unknown>> };

    const base = {
      shared: { get evil() { return "computed"; }, plain: "base" },
      baseOnly: { get evil() { return "computed"; }, leaf: "b" },
    };
    const over = {
      shared: { plain: "over" },
      overOnly: { get evil() { return "computed"; }, leaf: "o" },
    };
    const t = mergeAndFreeze(base, over);

    // getter は評価され、value descriptor に平坦化されること。getter が残ると
    // パス存在検査が UNKNOWN で打ち切られ、その枝の訳漏れ診断が静かに死ぬ。
    for (const branch of ["shared", "baseOnly", "overOnly"] as const) {
      const desc = Object.getOwnPropertyDescriptor(t[branch], "evil");
      expect(desc?.get, `${branch}.evil はゲッターのまま生き残ってはいけない`).toBeUndefined();
      expect(desc?.value).toBe("computed");
    }

    // 片側にしか無いサブツリーもソースの参照ではなく、凍結された複製であること
    expect(t.baseOnly).not.toBe(base.baseOnly);
    expect(t.overOnly).not.toBe(over.overOnly);
    expect(Object.isFrozen(t)).toBe(true);
    expect(Object.isFrozen(t.baseOnly)).toBe(true);
    expect(Object.isFrozen(t.overOnly)).toBe(true);

    // マージ本体の意味論も同時に固定する（over が勝ち、無ければ base が残る）
    expect(t.shared.plain).toBe("over");
    expect(t.baseOnly.leaf).toBe("b");
    expect(t.overOnly.leaf).toBe("o");
  });
});
