import { test, expect } from "@playwright/test";
import {
  counterexamples, everyOrder, nothingReported, readProbes, reportedWhenWrong, sameEnd, type Run, type Scenario, type Violation,
} from "./arrival-order-harness";

// 到着順の全列挙（docs/formal-methods-study.md §9、docs/v5-direction-2026-11.md §4.8）。
//
// 継ぎ目アプリの欠陥には、何が先に届いたかで決まるものが多かった（最初のページが出ない無限スクロール、ルートごと
// 落ちるボリューム、誰にも届かない最初のイベント）。このスペックは、小さなページが求めるもの — パッケージの
// スクリプト、state のファイル、ボリューム、部品の定義、最初の応答 — を保留し、スクリプトのタグの並びのすべてと、
// その下で取りうる到着順のすべてを回して、法則を確かめる（道具は arrival-order-harness.ts）。
//
// 法則:
//   SameEnd                  最後に見えるものと state は、順によらず同じ
//   FirstSyncWinner          最初の同期の勝者は、state の README の authority の表のとおり
//   CommandLandsOrIsReported 出したコマンドは、実行されるか報告されるか。黙って消えない
//   OneEventOneHandler       1 つの出来事で、ハンドラは 1 回だけ走る
//   NothingReported          文書どおりに書いたページは、どの順でも warning / error を出さない
//   ReportedWhenWrong        （罠のページ）意図と違う結果になる順では、何かが報告される
//   （AnnouncedInEveryOrder — 4.34 の予告 [wcs/v5-migration] がどの順でも出ること — は、5.0 が予告したことを既定にして無くなった）
//
// ページは 2 種類。文書どおりに書いたページは、どの順でも法則を破らない。既知の罠のページ（誤りの目録の項目を
// そのまま書いたもの）は、4.33 の時点で出る反例を下の KNOWN に固定してある — この一覧が減ることで、5.0 の既定の変更を
// 確かめる。反例が増えたら、期待値を書き換える前に著者へ持っていく（formal-methods-study §3 の 6）。
//
// 前のリリースの dist を当てると、当時の欠陥に落ちる（`ARRIVAL_PACKAGES=<dir>`。<dir>/<pkg>/dist/auto.min.js を読む）:
// 4.27.0 は volume のページが 12 通りのうち 5 通りで（ルートが落ちる、保存値を上書きする — 4.28 が直した）、4.23.0 は
// scroll のページが 5 通りすべてで（最初のページが来ない、2 ページ目が来ない — 4.24 が直した）。
// `ARRIVAL_DUMP=1` で、順ごとの結果をすべて出す。

const FIXTURES = "/e2e/fixtures/arrival-order";
const script = (pkg: string) => ({ name: pkg, path: `/packages/${pkg}/dist/auto.min.js` });
const file = (name: string, fileName: string) => ({ name, path: `${FIXTURES}/${fileName}` });
const json = (value: unknown) => ({ contentType: "application/json; charset=utf-8", body: JSON.stringify(value) });

// ---------------------------------------------------------------------------------------------
// 文書どおりに書いたページ
// ---------------------------------------------------------------------------------------------

/** ルートの中の一覧を I/O ノードが取ってくる（state・router・fetch）。法則 1・4 */
const list: Scenario = {
  name: "list",
  page: `${FIXTURES}/list.html`,
  arrivals: [
    script("state"), script("router"), script("fetch"),
    file("state-file", "list.state.js"),
    { name: "response", path: "/api/arrival/items", respond: json([{ name: "apple" }, { name: "banana" }, { name: "cherry" }]) },
  ],
  probe: async (page) => {
    const seen = await readProbes(page);
    // ルートの外のボタンと中のボタンを 1 回ずつ: ハンドラは 1 回ずつ
    await page.evaluate(() => {
      (document.querySelector("#inc") as HTMLElement | null)?.click();
      (document.querySelector("#route-inc") as HTMLElement | null)?.click();
    });
    return { ...seen, "count after a click on each button": (await readProbes(page)).count ?? "(無い)" };
  },
  check: (run) => [
    ...sameEnd(run, { count: "0", loading: "false", total: "3", items: "apple,banana,cherry", "count after a click on each button": "2" }),
    ...nothingReported(run),
  ],
};

/** 行ごとの I/O ノードと、行ごとのハンドラ。2 つの応答はどちらが先でもよい。法則 1・4 */
const rows: Scenario = {
  name: "rows",
  page: `${FIXTURES}/rows.html`,
  arrivals: [
    script("state"), script("fetch"),
    file("state-file", "rows.state.js"),
    { name: "response-a", path: "/api/arrival/feed-a", respond: json([1, 2]) },
    { name: "response-b", path: "/api/arrival/feed-b", respond: json([1, 2, 3]) },
  ],
  probe: async (page) => {
    const seen = await readProbes(page);
    // 2 行目のボタンを 1 回押す: その行のハンドラが 1 回
    await page.evaluate(() => (document.querySelectorAll(".pick")[1] as HTMLElement | undefined)?.click());
    const after = await readProbes(page);
    return { rows: seen.rows ?? "(無い)", "picked after a click in row b": after.picked ?? "(無い)", "picks after one click": after.picks ?? "(無い)" };
  },
  check: (run) => [
    ...sameEnd(run, { rows: "pick a: 2,pick b: 3", "picked after a click in row b": "b", "picks after one click": "1" }),
    ...nothingReported(run),
  ],
};

/** 定義がファイルから来る部品（autoloader の dcc）。ページと部品の間を値が両方向に流れる。法則 1 */
const part: Scenario = {
  name: "part",
  page: `${FIXTURES}/part.html`,
  arrivals: [
    script("autoloader"), script("state"),
    file("state-file", "part.state.js"),
    file("part-file", "part.x-pager.html"),
  ],
  probe: async (page) => {
    const info = (): Promise<string> => page.evaluate(() => document.querySelector("x-pager")?.shadowRoot?.querySelector(".info")?.textContent?.trim() ?? "(無い)");
    const seen = { part: await info(), page: (await readProbes(page)).page ?? "(無い)" };
    // 部品の中のボタン: 部品が書いた値がページに届く
    await page.evaluate(() => (document.querySelector("x-pager")?.shadowRoot?.querySelector(".own-next") as HTMLElement | null)?.click());
    const afterOwn = (await readProbes(page)).page ?? "(無い)";
    // ページのボタン: ページが書いた値が部品に届く
    await page.evaluate(() => (document.querySelector("#next") as HTMLElement | null)?.click());
    return { ...seen, "page after the part's button": afterOwn, "part after the page's button": await info() };
  },
  check: (run) => [
    ...sameEnd(run, { part: "2 / 6", page: "2", "page after the part's button": "3", "part after the page's button": "4 / 6" }),
    ...nothingReported(run),
  ],
};

const USERS = Array.from({ length: 30 }, (_, at) => ({ name: `user ${at + 1}` }));
/** 終わりが画面にある間、次のページを求める一覧（fetch の README の無限スクロール）。目録の infinite-scroll-first-page */
const scroll: Scenario = {
  name: "scroll",
  page: `${FIXTURES}/scroll.html`,
  arrivals: [
    script("fetch"), script("state"),
    file("state-file", "scroll.state.js"),
    {
      name: "page",
      path: "/api/arrival/users",
      respond: (url) => {
        const n = Number(url.searchParams.get("page"));
        return json(USERS.slice((n - 1) * 20, n * 20));
      },
    },
  ],
  // 番兵は、応答の後 3 フレームまでページの反応を待ってから次を求める（timing-and-firing-contract §26）
  frames: 5,
  probe: readProbes,
  check: (run) => {
    const pages = run.order.filter((name) => name === "page").length;
    return [
      ...sameEnd(run, { count: "30", end: "that is all" }),
      ...(pages === 2 ? [] : [["SameEnd", `ページの要求が ${pages} 回（2 回のはず）`] as Violation]),
      ...nothingReported(run),
    ];
  },
};

/** すべてのイベントをハンドラで受けるページ: url は state から渡す（sse の README）。法則 1・4 */
const stream = (literal: boolean): Scenario => ({
  name: literal ? "stream-literal" : "stream",
  page: `${FIXTURES}/${literal ? "stream-literal" : "stream"}.html`,
  arrivals: [
    script("state"), script("sse"),
    file("state-file", "stream.state.js"),
    // 1 件だけ送って閉じる。開き直しは試験より後（retry）
    { name: "event", path: "/api/arrival/stream", respond: { contentType: "text/event-stream", body: 'retry: 600000\n\ndata: {"waiting":8}\n\n' } },
  ],
  probe: readProbes,
  check: (run) => {
    const wrong = sameEnd(run, { waiting: "8", events: "1" });
    return literal ? [...wrong, ...reportedWhenWrong(run, wrong)] : wrong;
  },
});

const DARK = JSON.stringify({ theme: "dark" });
const LIGHT = JSON.stringify({ theme: "light" });
/**
 * 保存値と最初の同期。state の README の authority の表の、双方向のメンバが取りうる 4 行。法則 3。
 * 5.0 から、b（修飾子の無い既定）も要素が勝つ: `<wcs-storage>` の `value` は入力の `initial: "target"` を宣言し、state はそれを
 * 読む（v5-direction §3.1 の 2。目録の storage-seed-clobber は設計で消えた）。4.x – 4.34 は state が勝ち、保存値を上書きした
 * （4.34 は b と d に [wcs/v5-migration] の予告を出し、どの順でも出ることを法則 AnnouncedInEveryOrder が確かめていた）。
 * d は `#init=auto` が書いたとおり、state の側に値があるので state が勝つ。
 */
const storage: Scenario = {
  name: "storage",
  page: `${FIXTURES}/storage.html`,
  arrivals: [script("state"), script("storage"), file("state-file", "storage.state.js")],
  before: `localStorage.clear(); for (const key of ["a", "b", "c", "d"]) localStorage.setItem("arrival-" + key, ${JSON.stringify(DARK)});`,
  probe: async (page) => ({
    ...(await readProbes(page)),
    ...(await page.evaluate(() => Object.fromEntries(["a", "b", "c", "d"].map((key) => [`stored ${key}`, localStorage.getItem(`arrival-${key}`) ?? "(無い)"])))),
  }),
  check: (run) => [
    ...sameEnd(run, {
      a: "dark", "stored a": DARK, // #init=element: 要素（保存値）が勝つ
      b: "dark", "stored b": DARK, // 既定: 5.0 から要素（保存値）が勝つ — initial: "target"
      c: "dark", "stored c": DARK, // #init=auto、state の側が空: 要素が勝つ
      d: "light", "stored d": LIGHT, // #init=auto、state の側に値: state が勝つ
    }).map(([, what]): Violation => ["FirstSyncWinner", what]),
    ...nothingReported(run),
  ],
};

/** ボリュームとルートのファイルはどちらが先でもよく、ボリュームの下への要素の書き込みは接ぎ木まで預かる（4.28）。目録の volume-write-before-graft */
const volume: Scenario = {
  name: "volume",
  page: `${FIXTURES}/volume.html`,
  arrivals: [script("state"), script("storage"), file("root-file", "volume.root.js"), file("volume-file", "volume.i18n.js")],
  before: `localStorage.clear(); localStorage.setItem("arrival-lang", '"ja"');`,
  probe: async (page) => {
    const seen = await readProbes(page);
    await page.evaluate(() => (document.querySelector("#inc") as HTMLElement | null)?.click());
    return {
      ...seen,
      "label after one click": (await readProbes(page)).label ?? "(無い)",
      stored: await page.evaluate(() => localStorage.getItem("arrival-lang") ?? "(無い)"),
    };
  },
  check: (run) => [
    ...sameEnd(run, { lang: "ja", title: "こんにちは", label: "1 件", "label after one click": "2 件", stored: '"ja"' }),
    ...nothingReported(run),
  ],
};

// ---------------------------------------------------------------------------------------------
// 既知の罠のページ（誤りの目録の項目をそのまま書いたもの）
// ---------------------------------------------------------------------------------------------

/** state がつながったときにコマンドを出す。受け手の定義がまだなら落ちる（目録の io-auto-after-state）。法則 2 */
const command: Scenario = {
  name: "command",
  page: `${FIXTURES}/command.html`,
  arrivals: [script("state"), script("fetch"), file("state-file", "command.state.js")],
  served: { "/api/arrival/report": json({ title: "weekly" }) },
  probe: readProbes,
  check: (run) => {
    const out: Violation[] = [...sameEnd(run, { report: "weekly" })];
    if (run.requests.length === 0 && run.reports.length === 0) out.push(["CommandLandsOrIsReported", "コマンドは実行されず、何も報告されなかった"]);
    if (run.requests.length > 1) out.push(["OneEventOneHandler", `コマンド 1 つで要求が ${run.requests.length} 回`]);
    return out;
  },
};

/** ルートの `$connectedCallback` がボリュームを読む（目録の root-code-before-volume）。読むだけの形は、何も報告しない */
const volumeRootCode: Scenario = {
  name: "volume-root-code",
  page: `${FIXTURES}/volume-root-code.html`,
  arrivals: [script("state"), file("root-file", "volume-root-code.root.js"), file("volume-file", "volume.i18n.js")],
  probe: readProbes,
  check: (run) => {
    const wrong = sameEnd(run, { greeting: "Hello" });
    return [...wrong, ...reportedWhenWrong(run, wrong)];
  },
};

/**
 * `trigger:` を `url:` より前に書く（目録の trigger-before-inputs）。4.x は順によらず要求が出なかった。5.0 は要素の入力を
 * trigger より先に当てるので、どの順でも要求が 1 回出る（反例の一覧に何も無い）。法則 2
 *
 * 5.0 の最初の同期（v5-direction §3.1 の 2）で、真で始めた trigger は走らなくなった（要素が勝つ — trigger-seeded-truthy）。
 * それで、このページは `$connectedCallback` で真を書く。要素のパッケージがその後に届いても、state が読み込んだ後に
 * コードが書いたパスは state が勝つ（engine.ts の wrote）。それが無い版は、state-file が fetch より先に効く 1 / 5 通りで
 * 要求を黙って落とした（要素の false が、書いた true に勝った）。種の true のままのこのページは、5 / 5 通りで要求が出ない。
 */
const trigger: Scenario = {
  name: "trigger",
  page: `${FIXTURES}/trigger.html`,
  arrivals: [script("state"), script("fetch"), file("state-file", "trigger.state.js")],
  served: { "/api/arrival/report": json({ title: "weekly" }) },
  probe: readProbes,
  check: (run) => {
    const out: Violation[] = [...sameEnd(run, { report: "weekly" })];
    if (run.requests.length === 0 && run.reports.length === 0) out.push(["CommandLandsOrIsReported", "要求は出ず、何も報告されなかった"]);
    if (run.requests.length > 1) out.push(["OneEventOneHandler", `trigger 1 つで要求が ${run.requests.length} 回`]);
    return out;
  },
};

/**
 * 要素が宣言していないメンバーを束ねる（目録の tag-member-unknown。#834）。4.x は、要素のパッケージがページを束ねるより前に
 * 効くと、その 1 本でページの初期化ごと失敗した（無関係な other も描かれない）。後から効くと、その束縛だけが失敗した。
 * 5.0 は、どの順でもその束縛だけが失敗する: 要素のほかの束縛とページの残りは束ねられ、拒んだことはどの順でも報告される
 * （反例の一覧に何も無い）。法則 SameEnd・ReportedWhenWrong
 */
const refused: Scenario = {
  name: "refused",
  page: `${FIXTURES}/refused.html`,
  arrivals: [script("state"), script("fetch"), file("state-file", "refused.state.js")],
  served: { "/api/arrival/report": json({ title: "weekly" }) },
  probe: readProbes,
  check: (run) => [
    ...sameEnd(run, { other: "ok", report: "weekly" }),
    // このページはどの順でも誤っている（拒まれる束縛がある）ので、どの順でも報告があるはず
    ...(run.reports.some((report) => report.includes("[wcs/tag-member-unknown]"))
      ? []
      : [["ReportedWhenWrong", "宣言に無いメンバーへの束縛が拒まれたことが、報告されなかった"] as Violation]),
  ],
};

/**
 * 4.33 の時点で出る反例（Chromium・Firefox・WebKit で同じ）。どれも目録の項目で、ここに無いページは反例を出さない。
 * 5.0 の既定の変更は、この一覧が減ることで確かめる。
 */
const KNOWN: Readonly<Record<string, readonly string[]>> = {
  // io-auto-after-state: 落ちた emit は [wcs/command-token-unbound] が報告する
  command: [
    'SameEnd: report は ""（期待は "weekly"） — state-file が fetch より先に効くとき（1 / 5 通り）',
  ],
  // event-before-binding: 4.33 から [wcs/event-before-binding] が報告する
  "stream-literal": [
    'SameEnd: events は "0"（期待は "1"） — event が state-file より先に効くとき（5 / 10 通り）',
    'SameEnd: waiting は "0"（期待は "8"） — event が state-file より先に効くとき（5 / 10 通り）',
  ],
  // root-code-before-volume: `this["i18n.t.title"]` は undefined を読み、何も言わない
  "volume-root-code": [
    "ReportedWhenWrong: 意図と違う結果になり、何も報告されなかった — root-file が volume-file より先に効くとき（1 / 2 通り）",
    'SameEnd: greeting は ""（期待は "Hello"） — root-file が volume-file より先に効くとき（1 / 2 通り）',
  ],
  // (trigger-before-inputs: 4.33 – 4.34 had 'SameEnd: report は ""（期待は "weekly"） — どの順でも（5 / 5 通り）'. 5.0 applies
  // an element's inputs before its trigger — dom/view.ts isLast — and the page sends its request in every order)
  // (tag-member-unknown, the page `refused`: 4.34 had 'SameEnd: other は ""（期待は "ok"） — fetch が state-file より先に効くとき
  // （4 / 5 通り）' and the same for report — the page failed to initialize for the one binding. 5.0 fails that binding
  // alone whenever the element's class arrives — dom/wc.ts whenDefined — and reports it in every order: #834)
};

const dump = (scenario: Scenario, runs: readonly Run[]): string => [
  `${scenario.name}: ${runs.length} orders`,
  ...runs.map((run) => `  tags [${run.tags.join(", ")}] arrive [${run.order.join(", ")}] effect [${run.effects.join(", ")}]${run.never.length ? ` never: ${run.never.join(", ")}` : ""} → ${JSON.stringify(run.seen)} requests ${JSON.stringify(run.requests)}${run.reports.length ? ` reports: ${JSON.stringify(run.reports.map((report) => report.slice(0, 160)))}` : ""}`),
].join("\n");

const everyOrderOf = (scenario: Scenario, title: string): void => {
  test(`${scenario.name}: ${title}`, async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    const runs = await everyOrder(browser, baseURL!, scenario);
    if (process.env.ARRIVAL_DUMP) console.log(dump(scenario, runs));
    expect(runs.length).toBeGreaterThan(1);
    expect(counterexamples(scenario, runs)).toEqual(KNOWN[scenario.name] ?? []);
  });
};

test.describe("到着順の全列挙 — 文書どおりに書いたページ", () => {
  for (const scenario of [list, rows, part, scroll, stream(false), storage, volume]) {
    everyOrderOf(scenario, "タグの並びと到着順のどれでも、法則を破らない");
  }
});

test.describe("到着順の全列挙 — 既知の罠のページ", () => {
  for (const scenario of [command, stream(true), volumeRootCode, trigger, refused]) {
    everyOrderOf(scenario, "反例は、目録の項目の分だけ");
  }
});
