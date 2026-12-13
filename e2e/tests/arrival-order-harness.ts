import type { Browser, Page, Request, Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// 到着順の全列挙（docs/formal-methods-study.md §9、docs/v5-direction-2026-11.md §4.8）の道具。
//
// ページが求めるもの — 各パッケージのスクリプト、state のファイル、ボリューム、部品の定義、最初の応答 — を保留し、
// 「いま届きうるもの」の中から 1 つずつ届ける。届けるたびにページが静まるのを待ち、その時点で保留されているものが
// 次の候補になる（要求がまだ出ていないものは届けられない — 因果を破る順は作らない）。取りうる順をすべて回すのは、
// 選んだ番号の列を覚えておいて最初から再生する深さ優先（ページの状態は巻き戻せないので、順ごとに読み込み直す）。
// 再生で候補が減ったら、ページが決定的でないとして落とす。
//
// 「静まった」は待ち時間ではなく順序で知る: 確かめるたびにページから ping の要求を出し、その応答の後に読む。ページが
// 先に出した要求は、ping より先に道具へ届いている（Firefox は、負荷の下で要求が道具に届くのが遅れる）。
//
// 順にはもう 1 つの次元がある: `<script type="module">` は文書の順に実行される。後ろのタグのスクリプトが先に届いても、
// 前のタグのものが届くまで実行されない。作者が決めるのはタグの並びなので、タグの並びもすべて回す（ページの
// `<!-- scripts -->` 〜 `<!-- /scripts -->` の行を並べ替えて返す）。反例は「効いた順」（スクリプトは実行、ファイルは評価、
// 応答は到着）で言い、それで言えないときに「届いた順」を使う。
//
// 偽物にするのはネットワークの時機だけ。届くものの中身は本物で、パーサーもアップグレードの順もブラウザのもの
// （happy-dom は後から定義されたカスタム要素を既存の要素に適用しない）。スクリプトには、評価が終わったことを知るための
// 1 行を末尾に足す（中身は変えない）。

const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

export interface Answer {
  readonly contentType: string;
  readonly body: string;
}

/** 届くもの 1 つ */
export interface Arrival {
  /** 反例に出る名前 */
  readonly name: string;
  /** どの要求への応答か（URL のパス） */
  readonly path: string;
  /** リポジトリのファイルでないときの応答（API の応答、ストリーム）。要求の URL から決めてもよい */
  readonly respond?: Answer | ((url: URL) => Answer);
}

/** 破れた法則 1 件: 法則の名前と、何が起きたか（順は道具が足す） */
export type Violation = readonly [law: string, what: string];

export interface Scenario {
  readonly name: string;
  /** ページの URL（リポジトリのファイル） */
  readonly page: string;
  readonly arrivals: readonly Arrival[];
  /** 保留せずにすぐ返す応答（コマンドが届く先の API）。パス → 応答。要求は Run.requests に残る */
  readonly served?: Readonly<Record<string, Answer>>;
  /** ページのどのスクリプトより先に、ページの中で走らせる文（ページが見つける保存値など） */
  readonly before?: string;
  /**
   * ページの仕事が描画のフレームを待つとき（IntersectionObserver の報告、数フレーム後の再確認）: 静まったかを 1 回確かめる
   * たびに待つフレームの数。既定は 0（タスクを 1 つ待つだけ）
   */
  readonly frames?: number;
  /** すべて届いてページが静まった後: 利用者として操作し、法則が読むものを返す */
  readonly probe: (page: Page) => Promise<Record<string, string>>;
  /** 1 つの順の結果を法則と比べる */
  readonly check: (run: Run) => Violation[];
}

/** 1 つの順の結果 */
export interface Run {
  /** スクリプトのタグの並び（文書の順） */
  readonly tags: readonly string[];
  /** 届いた順 */
  readonly order: readonly string[];
  /** 効いた順: スクリプトは実行、ファイルは評価、応答は到着 */
  readonly effects: readonly string[];
  /** ページが最後まで求めなかったもの */
  readonly never: readonly string[];
  /** コンソールの warning / error と、捕まえられなかった例外 */
  readonly reports: readonly string[];
  /** served への要求（メソッド パス 本文） */
  readonly requests: readonly string[];
  /** probe が返したもの */
  readonly seen: Readonly<Record<string, string>>;
}

interface Held {
  readonly arrival: Arrival;
  readonly route: Route;
  readonly request: Request;
}

interface World {
  readonly held: Held[];
  readonly reports: string[];
  readonly requests: string[];
  /** 始まって、まだ終わっていない要求（保留しているものも含む） */
  inFlight: Set<Request>;
  /** このページのタグの並び（スクリプトの行） */
  scriptLines: readonly string[];
  /** 文書の順に実行されるスクリプト（async でない module と defer）のパス。文書の順 */
  inOrder: string[];
  /** 届けたファイル（名前 → パス） */
  readonly delivered: Map<string, string>;
  /** 報告を記録するか: 次の順のページへ移る間は、前のページの後始末（中断された通信の報告）を取らない */
  listening: boolean;
}

type InPage = { __arrival: { applied: string[]; mutations: number } };

const IN_PAGE = `(() => {
  const a = (globalThis.__arrival = { applied: [], mutations: 0 });
  new MutationObserver((records) => { a.mutations += records.length; })
    .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
})();`;

// ARRIVAL_PACKAGES=<dir>: /packages/<pkg>/dist/… を <dir>/<pkg>/dist/… から読む（前のリリースの dist を当てて、
// このスイートがその版の欠陥に落ちるかを見るため）
const OTHER_PACKAGES = process.env.ARRIVAL_PACKAGES;
const files = new Map<string, string>();
const fileText = (path: string): string => {
  let text = files.get(path);
  if (text === undefined) {
    const source = OTHER_PACKAGES !== undefined && path.startsWith("/packages/")
      ? resolve(OTHER_PACKAGES, path.slice("/packages/".length))
      : resolve(REPO_ROOT, `.${path}`);
    text = readFileSync(source, "utf8");
    files.set(path, text);
  }
  return text;
};

const SCRIPTS = /(<!-- scripts -->\r?\n)([\s\S]*?)([ \t]*<!-- \/scripts -->)/;

/** ページの `<!-- scripts -->` 〜 `<!-- /scripts -->` の行（スクリプトのタグ 1 つが 1 行） */
function scriptLinesOf(page: string): string[] {
  const block = SCRIPTS.exec(fileText(page));
  if (block === null) throw new Error(`${page}: no <!-- scripts --> … <!-- /scripts --> block`);
  return block[2].split(/\r?\n/).filter((line) => line.trim() !== "");
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

const PING = "/__arrival-order/ping";
let pings = 0;

/**
 * ページから要求を 1 つ出し、その応答を待つ。ページが先に出した要求は、これより先に道具へ届いている — 「ページが出した
 * 要求は、もう全部見えている」を、待ち時間ではなく順序で知る（Firefox は、負荷の下で要求が道具に届くのが遅れる）。
 */
async function ping(page: Page): Promise<void> {
  pings += 1;
  await page.evaluate((url) => fetch(url, { cache: "no-store" }).then(() => undefined, () => undefined), `${PING}?${pings}`);
}

/**
 * ページが静まるまで待つ。1 回の確認は、ページの中で（frames の数だけフレームを待ってから）タスクを 1 つ待ち、ping を出して、その応答の後に
 * 読む。DOM の変化・評価の印・保留・通信・報告のどれも、続けて 2 回の確認で動かなければ静まっている。
 */
async function quiet(page: Page, world: World, frames = 0): Promise<void> {
  let last = "";
  for (let round = 0; round < 400; round++) {
    pings += 1;
    const inPage = await page.evaluate(([frameCount, url]) => new Promise<string>((done) => {
      const read = (): void => {
        const a = (globalThis as unknown as InPage).__arrival;
        done(`${a.mutations}/${a.applied.length}`);
      };
      const pingThenRead = (): void => { void fetch(url as string, { cache: "no-store" }).then(read, read); };
      const afterFrames = (n: number): void => {
        if (n > 0) requestAnimationFrame(() => afterFrames(n - 1));
        else setTimeout(pingThenRead, 0);
      };
      afterFrames(frameCount as number);
    }), [frames, `${PING}?${pings}`] as const);
    const signature = [inPage, world.held.length, world.inFlight.size, world.requests.length, world.reports.length].join("/");
    if (signature === last && world.inFlight.size === world.held.length) return;
    last = signature;
  }
  throw new Error("the page did not come to rest");
}

/**
 * ページの `<wcs-state>` が — open な shadow root の中のものも — すべて落ち着くまで待つ（connectedCallbackPromise が
 * 解決したか reject された）。shadow root の中で state が読み込まれている間は、quiet() には見えない: ファイルから
 * 定義が来る部品（autoloader の dcc）は、定義の state、続いて自分の state を、それぞれの shadow root の中で blob: URL から
 * 評価する。document の MutationObserver が見る変化も、保留の route が見る要求も出ない。CI の負荷の下で、quiet() が
 * `<x-pager>` の定義の前にページを静まったとみなし、probe が部品を「(無い)」と読んだことがある（part の 10 通りのうち
 * 1 通り。部品の state の評価を 100 ms 遅らせると 10 通りすべて）。待つのは限りまで: 落ち着かない state があれば、
 * probe がそのときのページを読み、法則が言う。
 */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    type State = Element & { connectedCallbackPromise?: Promise<unknown>; __arrivalSettled?: boolean; __arrivalWatched?: boolean };
    let pending = 0;
    const walk = (root: Document | ShadowRoot): void => {
      for (const el of root.querySelectorAll("*")) {
        const state = el as State;
        if (el.localName === "wcs-state" && state.connectedCallbackPromise !== undefined && state.__arrivalSettled !== true) {
          pending += 1;
          if (state.__arrivalWatched !== true) {
            state.__arrivalWatched = true;
            const done = (): void => { state.__arrivalSettled = true; };
            state.connectedCallbackPromise.then(done, done);
          }
        }
        if (el.shadowRoot !== null) walk(el.shadowRoot);
      }
    };
    walk(document);
    return pending === 0;
  }, undefined, { polling: 5, timeout: 10_000 }).catch(() => undefined);
}

/**
 * いま評価が終わっているはずのファイル。async でない module のスクリプトは文書の順に実行されるので、自分より前の
 * スクリプトが届くまでは、届いていても実行されない。動的な import（state のファイル）は届けば評価される。
 */
function shouldBeApplied(world: World): string[] {
  const names: string[] = [];
  const nameOf = new Map([...world.delivered].map(([name, path]) => [path, name]));
  for (const path of world.inOrder) {
    const name = nameOf.get(path);
    if (name === undefined) break;
    names.push(name);
  }
  for (const [name, path] of world.delivered) if (!world.inOrder.includes(path)) names.push(name);
  return names;
}

async function deliver(page: Page, world: World, name: string): Promise<void> {
  const at = world.held.findIndex((held) => held.arrival.name === name);
  const { arrival, route, request } = world.held.splice(at, 1)[0];
  const finished = page.waitForEvent("requestfinished", (finishedRequest) => finishedRequest === request);
  if (arrival.respond !== undefined) {
    const answer = typeof arrival.respond === "function" ? arrival.respond(new URL(request.url())) : arrival.respond;
    await route.fulfill({ status: 200, contentType: answer.contentType, body: answer.body });
    await finished;
    return;
  }
  if (!/\.m?js$/.test(arrival.path)) {
    // スクリプトでないファイル（部品の定義の .html）: そのまま返す。届いたときに効く
    await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fileText(arrival.path) });
    await finished;
    return;
  }
  // リポジトリのスクリプト（パッケージ、state のファイル）: 末尾に「評価が終わった」印を足す
  const body = `${fileText(arrival.path)}\n;globalThis.__arrival.applied.push(${JSON.stringify(name)});\n`;
  await route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body });
  await finished;
  world.delivered.set(name, arrival.path);
  await page.waitForFunction(
    (expected) => {
      const applied = (globalThis as unknown as InPage).__arrival.applied;
      return expected.every((each) => applied.includes(each));
    },
    shouldBeApplied(world),
    { polling: 5, timeout: 10_000 },
  );
}

/** ページに保留と記録を仕掛ける。ページ 1 枚につき 1 回 */
async function prepare(page: Page, scenario: Scenario): Promise<World> {
  const world: World = {
    held: [], reports: [], requests: [], inFlight: new Set(), scriptLines: [], inOrder: [], delivered: new Map(), listening: false,
  };
  const byPath = new Map(scenario.arrivals.map((arrival) => [arrival.path, arrival]));
  await page.addInitScript(`${IN_PAGE}\n${scenario.before ?? ""}`);
  page.on("console", (message) => {
    if (!world.listening) return;
    if (message.type() === "warning" || message.type() === "error") world.reports.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => { if (world.listening) world.reports.push(`pageerror: ${error.message}`); });
  // (道具の ping は数えない)
  page.on("request", (request) => { if (new URL(request.url()).pathname !== PING) world.inFlight.add(request); });
  page.on("requestfinished", (request) => { world.inFlight.delete(request); });
  page.on("requestfailed", (request) => { world.inFlight.delete(request); });
  await page.route("**/*", async (route, request) => {
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === PING) {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    if (path === scenario.page) {
      // このページのタグの並びで返す
      const html = fileText(scenario.page).replace(SCRIPTS, (_, open: string, __, close: string) => `${open}${world.scriptLines.join("\n")}\n${close}`);
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      return;
    }
    const arrival = byPath.get(path);
    if (arrival !== undefined) {
      world.held.push({ arrival, route, request });
      return;
    }
    const served = scenario.served?.[path];
    if (served !== undefined) {
      world.requests.push(`${request.method()} ${path}${url.search} ${request.postData() ?? ""}`.trim());
      await route.fulfill({ status: 200, contentType: served.contentType, body: served.body });
      return;
    }
    await route.continue();
  });
  return world;
}

/**
 * 1 つの順を最初から回す。`choices[i]` は i 番目に届けるものの番号（そのとき届きうるものを名前順に並べた中の）。
 * 足りない分は 0。各手で届きえたものの数を `branching` で返す。
 */
async function runOrder(
  page: Page,
  world: World,
  scenario: Scenario,
  choices: readonly number[],
): Promise<{ run: Run; branching: number[] }> {
  world.listening = false;
  for (const held of world.held.splice(0)) await held.route.abort().catch(() => undefined);
  world.delivered.clear();
  world.inFlight = new Set();
  // "commit" まで: module のスクリプトを保留している間、DOMContentLoaded も load も来ない
  await page.goto(scenario.page, { waitUntil: "commit" });
  world.reports.length = 0;
  world.requests.length = 0;
  world.listening = true;
  await page.waitForSelector("#parsed", { state: "attached" });
  world.inOrder = await page.evaluate(() => [...document.querySelectorAll<HTMLScriptElement>("script[src]")]
    .filter((el) => (el.type === "module" ? !el.async : el.defer))
    .map((el) => new URL(el.src, location.href).pathname));
  const nameOfPath = new Map(scenario.arrivals.map((arrival) => [arrival.path, arrival.name]));
  const tags = world.inOrder.map((path) => nameOfPath.get(path) ?? path);
  // タグのスクリプトは、ページが必ず求める: 全部が保留されるまで待つ
  const wanted = world.inOrder.filter((path) => nameOfPath.has(path));
  for (let round = 0; !wanted.every((path) => world.held.some((held) => held.arrival.path === path)); round++) {
    if (round > 2_000) throw new Error(`${scenario.name}: the page did not ask for every script of its tags`);
    await ping(page);
  }
  await quiet(page, world, scenario.frames);
  const order: string[] = [];
  const effects: string[] = [];
  const branching: number[] = [];
  for (let step = 0; ; step++) {
    const candidates = [...new Set(world.held.map((held) => held.arrival.name))].sort();
    if (candidates.length === 0) break;
    branching.push(candidates.length);
    const name = candidates[choices[step] ?? 0];
    if (name === undefined) {
      throw new Error(`${scenario.name}: step ${step} had ${candidates.length} candidates on replay, fewer than before — the page is not deterministic`);
    }
    order.push(name);
    await deliver(page, world, name);
    await quiet(page, world, scenario.frames);
    const applied = await page.evaluate(() => (globalThis as unknown as InPage).__arrival.applied);
    for (const each of applied) if (!effects.includes(each)) effects.push(each);
    if (!effects.includes(name) && !world.delivered.has(name)) effects.push(name);
  }
  // shadow root の中でまだ読み込んでいる state を待ってから読む（settled()）
  await settled(page);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
  await quiet(page, world, scenario.frames);
  const seen = await scenario.probe(page);
  await quiet(page, world, scenario.frames);
  const run: Run = {
    tags,
    order,
    effects,
    never: scenario.arrivals.map((arrival) => arrival.name).filter((name) => !order.includes(name)),
    reports: [...world.reports],
    requests: [...world.requests],
    seen,
  };
  return { run, branching };
}

/** 1 枚のページ（タグの並び 1 つ）で、取りうる到着順をすべて回す */
async function everyArrivalOrder(page: Page, world: World, scenario: Scenario, limit: number): Promise<Run[]> {
  const runs: Run[] = [];
  let choices: number[] = [];
  for (;;) {
    const { run, branching } = await runOrder(page, world, scenario, choices);
    runs.push(run);
    if (runs.length > limit) throw new Error(`${scenario.name}: more than ${limit} orders for one order of the tags`);
    const taken = branching.map((_, step) => choices[step] ?? 0);
    let step = taken.length - 1;
    while (step >= 0 && taken[step] + 1 >= branching[step]) step -= 1;
    if (step < 0) return runs;
    choices = [...taken.slice(0, step), taken[step] + 1];
  }
}

/** タグの並びのすべてと、その下で取りうる到着順のすべてを回す。タグの並びごとに別のコンテキスト（保存値を分ける） */
export async function everyOrder(
  browser: Browser,
  baseURL: string,
  scenario: Scenario,
  { concurrency = 4, limit = 1_000 }: { concurrency?: number; limit?: number } = {},
): Promise<Run[]> {
  const tagOrders = permutations(scriptLinesOf(scenario.page));
  const results: Run[][] = tagOrders.map(() => []);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const at = next++;
      if (at >= tagOrders.length) return;
      const context = await browser.newContext({ baseURL });
      try {
        const page = await context.newPage();
        const world = await prepare(page, scenario);
        world.scriptLines = tagOrders[at];
        results[at] = await everyArrivalOrder(page, world, scenario, limit);
      } finally {
        await context.close();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tagOrders.length) }, worker));
  return results.flat();
}

/** `[data-probe]` の要素の文字（`data-probe-list` は子の文字を "," でつなぐ）を名前ごとに読む */
export async function readProbes(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    const text = (node: Element): string => (node.textContent ?? "").replace(/\s+/g, " ").trim();
    for (const el of document.querySelectorAll<HTMLElement>("[data-probe]")) {
      const value = el.hasAttribute("data-probe-list")
        ? [...el.children].filter((child) => child.localName !== "template").map(text).join(",")
        : text(el);
      const name = el.dataset.probe!;
      out[name] = name in out ? `${out[name]} | ${value}` : value;
    }
    return out;
  });
}

// ---------------------------------------------------------------------------------------------
// 反例の言い方: 「どの順で」を、できるだけ短い順序の条件で言う
// ---------------------------------------------------------------------------------------------

interface Condition {
  readonly text: string;
  readonly holds: (run: Run) => boolean;
}

/** 列の中で first が second より先（無いものは最後より後） */
const earlier = (list: readonly string[], first: string, second: string): boolean => {
  const a = list.indexOf(first);
  const b = list.indexOf(second);
  return a >= 0 && (b < 0 || a < b);
};

function conditions(runs: readonly Run[]): Condition[] {
  const names = [...new Set(runs.flatMap((run) => [...run.order, ...run.tags]))].sort();
  const out: Condition[] = [];
  // 効いた順が先、届いた順が後: 短く言えるほうを先に見つける
  for (const a of names) for (const b of names) if (a !== b) out.push({ text: `${a} が ${b} より先に効く`, holds: (run) => earlier(run.effects, a, b) });
  for (const a of names) for (const b of names) if (a !== b) out.push({ text: `${a} が ${b} より先に届く`, holds: (run) => earlier(run.order, a, b) });
  return out;
}

/**
 * `runs` のうち `picked` が真の順を、順序の条件で言う。条件 1 つ、2 つの「かつ」、2 つの「または」の順に探し、
 * 見つからなければ数と例を返す。
 */
export function describeOrders(runs: readonly Run[], picked: (run: Run) => boolean): string {
  const inside = runs.filter(picked);
  const count = `${inside.length} / ${runs.length} 通り`;
  if (inside.length === runs.length) return `どの順でも（${count}）`;
  const all = conditions(runs);
  // どの順でも同じ値の条件は、何も言わない
  const useful = all.filter((condition) => {
    const first = condition.holds(runs[0]);
    return runs.some((run) => condition.holds(run) !== first);
  });
  const exact = (holds: (run: Run) => boolean): boolean => runs.every((run) => holds(run) === picked(run));
  const one = useful.find((condition) => exact(condition.holds));
  if (one !== undefined) return `${one.text}とき（${count}）`;
  for (const joiner of ["かつ", "または"] as const) {
    for (let i = 0; i < useful.length; i++) {
      for (let j = i + 1; j < useful.length; j++) {
        const holds = joiner === "かつ"
          ? (run: Run): boolean => useful[i].holds(run) && useful[j].holds(run)
          : (run: Run): boolean => useful[i].holds(run) || useful[j].holds(run);
        if (exact(holds)) return `${useful[i].text}、${joiner} ${useful[j].text}とき（${count}）`;
      }
    }
  }
  const example = inside[0];
  return `${count}。例: タグ [${example.tags.join(", ")}]、到着 [${example.order.join(", ")}]`;
}

/** すべての順の結果を法則と比べ、破れたものを「法則: 何が起きたか — どの順で」の行にする（並べ替え済み） */
export function counterexamples(scenario: Scenario, runs: readonly Run[]): string[] {
  const found = new Map<string, Set<Run>>();
  for (const run of runs) {
    for (const [law, what] of scenario.check(run)) {
      const key = `${law}: ${what}`;
      let set = found.get(key);
      if (set === undefined) found.set(key, (set = new Set()));
      set.add(run);
    }
  }
  return [...found.entries()]
    .map(([key, set]) => `${key} — ${describeOrders(runs, (run) => set.has(run))}`)
    .sort();
}

// ---------------------------------------------------------------------------------------------
// 法則の部品
// ---------------------------------------------------------------------------------------------

/**
 * SameEnd: 最後に見えるものは、順によらず同じ — 文書の言うとおり（罠のページでは、書いた人の意図のとおり）の `expected`。
 * ページが最後まで求めなかったものも、ここで言う。
 */
export function sameEnd(run: Run, expected: Readonly<Record<string, string>>): Violation[] {
  const out: Violation[] = [];
  for (const [name, value] of Object.entries(expected)) {
    const seen = run.seen[name] ?? "(無い)";
    if (seen !== value) out.push(["SameEnd", `${name} は ${JSON.stringify(seen)}（期待は ${JSON.stringify(value)}）`]);
  }
  for (const name of run.never) out.push(["SameEnd", `${name} を、ページは最後まで求めなかった`]);
  return out;
}

/** ReportedWhenWrong（罠のページ）: 意図と違う結果になった順では、何かが報告される */
export function reportedWhenWrong(run: Run, wrong: readonly Violation[]): Violation[] {
  return wrong.length > 0 && run.reports.length === 0 ? [["ReportedWhenWrong", "意図と違う結果になり、何も報告されなかった"]] : [];
}

/** NothingReported: 文書どおりに書いたページは、どの順でも warning / error を出さない（`allowed` に当たるものは除く） */
export function nothingReported(run: Run, allowed: readonly RegExp[] = []): Violation[] {
  return run.reports
    .filter((report) => !allowed.some((pattern) => pattern.test(report)))
    .map((report): Violation => ["NothingReported", report.length > 200 ? `${report.slice(0, 200)}…` : report]);
}
