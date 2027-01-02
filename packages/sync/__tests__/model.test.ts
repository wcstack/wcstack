/**
 * model.test.ts — 2 つのページとサーバーの間で起きることを、でたらめな順に 1 手順ずつ進め、書いた人の意図が守られるかを確かめる（規則は
 * model.ts）。失敗は、fast-check が最短の手順に縮める。種は固定: `MODEL_RUNS` で回数、`MODEL_SEED` で種を変える（`new` は毎回新しい種。
 * 毎週の deep.yml が使う）。
 */
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSync } from "../src/exports";
import { play, type Config, type Step } from "./model";
import { virtualTime } from "./pages";

const RUNS = Number(process.env.MODEL_RUNS ?? 1500);
const SEED = process.env.MODEL_SEED === "new" ? Date.now() % 2 ** 31 : Number(process.env.MODEL_SEED ?? 1);
/** How often each step is drawn. */
const WEIGHTS = {
  title: 1,
  edit: 1,
  add: 1,
  remove: 1,
  both: 1,
  call: 1,
  up: 3,
  down: 3,
  saved: 2,
  refused: 1,
  cut: 1,
  silent: 1,
  hush: 1,
  outside: 1,
  wait: 1,
  crash: 1,
  mine: 1,
  theirs: 1,
};
const NAMES = Object.entries(WEIGHTS).flatMap(([name, n]) => Array.from({ length: n }, () => name));

virtualTime();
beforeEach(() => void vi.spyOn(Math, "random").mockReturnValue(0.5));

/** 守られなかった規則と、そこまでの最短の手順（無ければ null）。 */
async function search(config: Config, names: readonly string[], maxLength = 24): Promise<string | null> {
  const step = fc.tuple(fc.constantFrom(...names), fc.nat(1), fc.nat(2)) as fc.Arbitrary<Step>;
  const r = await fc.check(
    fc.asyncProperty(fc.array(step, { maxLength, size: "max" }), async (steps) => {
      const why = await play(config, steps);
      if (why) throw new Error(why);
    }),
    { numRuns: RUNS, seed: SEED },
  );
  if (!r.failed) return null;
  const steps = r.counterexample![0],
    trace: string[] = [];
  return `${await play(config, steps, trace)}\nseed ${SEED}, run ${r.numRuns}: ${JSON.stringify(steps)}\n${trace.join("\n")}`;
}

describe("どの順に起きても、規則が守られる", () => {
  const calm = NAMES.filter((n) => !["silent", "hush", "outside", "crash"].includes(n));
  const all: [string, Config][] = [
    ["行の一覧", { list: "rows" }],
    ["行の一覧、guard", { list: "rows", guard: true }],
    ["一覧の一覧", { list: "grid" }],
    ["1 つのページに 2 つの部屋、guard", { list: "rows", guard: true, rooms: true }],
  ];
  for (const [name, config] of all) {
    it(`${name}: 切断、断られた保存、$remoteCall`, async () => expect(await search(config, calm)).toBeNull(), 600_000);
    it(`${name}: 答えない保存先、ほかのプログラムの書き込み、再起動も`, async () => expect(await search(config, NAMES)).toBeNull(), 600_000);
  }
});

describe("直したもの", () => {
  const was: [string, Config["list"], Step[]][] = [
    [
      "#1109 の入れ子: 上の行が消えても、値は自分の行に残る",
      "grid",
      [
        ["remove", 0, 0],
        ["edit", 1, 1],
      ],
    ],
    [
      "#1111: save が答えなくても、部屋は止まらない",
      "rows",
      [
        ["title", 0, 0],
        ["up", 0, 0],
        ["silent", 0, 0],
      ],
    ],
    [
      "#1111: load が答えなくても、部屋は閉じない",
      "rows",
      [
        ["hush", 0, 0],
        ["outside", 0, 0],
      ],
    ],
    [
      "断った変更を保存先から戻す間に読み直しても、サーバーの値は保存先と同じになる",
      "grid",
      [
        ["edit", 0, 0],
        ["crash", 0, 0],
        ["hush", 0, 0],
        ["outside", 0, 0],
      ],
    ],
    [
      "行の編集が断られた知らせは、別の行を足しても消えない",
      "rows",
      [
        ["remove", 0, 0],
        ["edit", 0, 0],
        ["add", 0, 0],
        ["up", 0, 0],
        ["up", 0, 0],
        ["refused", 0, 0],
        ["refused", 0, 0],
      ],
    ],
    [
      "断られた知らせは、つなぎ直しに失敗しても残る",
      "rows",
      [
        ["title", 0, 0],
        ["up", 0, 0],
        ["refused", 0, 0],
        ["down", 0, 0],
        ["cut", 0, 0],
        ["wait", 0, 0],
        ["edit", 0, 0],
        ["cut", 0, 0],
      ],
    ],
  ];
  for (const [name, list, steps] of was) it(name, async () => expect(await play({ list }, steps)).toBeNull());

  it("#1109: 鍵の名前が無い行の一覧では、始まらない", async () => {
    const shape = (t: any): any => ({ items: t.list({ id: t.text(9) }, 9) });
    for (const $listKeys of [undefined, { items: (r: any) => r.id }]) {
      const state = { $remote: { paths: ["items"] }, items: [], ...($listKeys && { $listKeys }) };
      const start = createSync({
        state,
        origins: ["https://x.example"],
        access: { authenticate: () => ({ user: { id: "u" } }), room: false, write: ["items"], shape },
        stores: { items: { load: () => [], save: () => {} } },
      } as any);
      await expect(start).rejects.toThrow(/needs \$listKeys/);
    }
  });
});

describe("この試験そのもの: 間に入れた故障を見つける", () => {
  it("別の行に届く変更（みなが同じ値にそろう）", async () =>
    expect(await search({ list: "rows", defect: "another row" }, NAMES)).toMatch(/^misplaced/));
  it("伝わらない拒否", async () => expect(await search({ list: "rows", defect: "silent refusal" }, NAMES)).toMatch(/^(lost|differs|stuck)/));
});
