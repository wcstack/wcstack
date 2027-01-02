/**
 * model.ts — `$remote` の模型試験の土台: 本物のページ 2 つ、createSync と hub、台本どおりに答える保存先 2 つ。通信の 1 通も、保存の
 * 1 回ごとの答えも、手順（`Step`）が言ったときにだけ進む。時計は仮想。どの瞬間にも、最後にも、規則を確かめ、破れたものを文で返す:
 *
 * - misplaced / twice: 書いた値は、書いた所にだけ、一度だけ現れる（みなが同じ、では足りない: 同じ間違いにもそろう）
 * - lost / forgotten: 保存されなかった変更は、書いたページに伝わり、知らせは残る
 * - unseen / not in refused: （`guard` のとき）見ていない値の上には書かず、断られた値は `refused` に残る
 * - torn / not theirs: 他人が先に書いた所では、選ぶまで自分の書いたものが画面に残り、その隣の相手の版は、いつも今のもの
 * - went back: 画面は、古い値に戻らない
 * - spilled: （`rooms` のとき: 状態は 1 つのページのボリュームで、隣に同じ state.js の別の部屋がある）その部屋の外には、何も書かない
 * - stuck / differs: 最後には落ち着き、どのページも保存されたものと同じになる
 *
 * `$remote` に機能を足すときは、先に、その手順と規則をここに足す（docs/verification-practices-study.md §4.12）。
 */
import { createSync, refuse, stale } from "../src/exports";
import { dial, mount, mountRooms, tick } from "./pages";

const J = JSON.stringify,
  copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(J(v)));
export interface Config {
  /** The list: rows with a key, or a list of lists, which is sent whole. */
  list: "rows" | "grid";
  /** `$remote.guard` on what is edited. */
  guard?: boolean;
  /** The state is a volume of the page, and the same state.js is there again for another room, whose server never answers. */
  rooms?: boolean;
  /** A defect put between the page and the server, for the tests of this model. */
  defect?: "another row" | "silent refusal";
}
export type Step = [name: string, page: number, arg: number];

export async function play(config: Config, steps: Step[], trace?: string[]): Promise<string | null> {
  const say = (s: string): void => void trace?.push(s);
  const definition = (): any => ({
    $remote: { paths: ["title", "items"], status: "st", ...(config.guard && { guard: ["title", "items.*.text"] }) },
    ...(config.list === "rows" && { $listKeys: { items: "id" } }),
    st: null,
    title: "title0",
    items:
      config.list === "grid"
        ? [
            ["a", "a0"],
            ["b", "b0"],
          ]
        : [
            { id: "a", text: "a0" },
            { id: "b", text: "b0" },
          ],
  });
  const ID = config.list === "grid" ? 0 : "id",
    TEXT = config.list === "grid" ? 1 : "text";
  const row = (id: string, text: string): any => (config.list === "grid" ? [id, text] : { id, text });
  // ---- what each written value was meant for, and where it has been
  const meant = new Map<string, string>([
    ["title0", "title"],
    ["a0", "a"],
    ["b0", "b"],
  ]);
  const kept = new Set<string>(["title0", "a0", "b0"]),
    removed = new Set<string>();
  interface Write {
    page: number;
    token: string;
    place: string;
    told: boolean;
    /** Given up by its page, which took the other one's (`choose`). */
    left?: boolean;
  }
  const writes: Write[] = [];
  let fault = false,
    crashed = false,
    n = 0;
  const both = new Map<string, string>(),
    refusedCalls: [string, string][] = [];
  // ---- the two stores
  const db: any = { title: "title0", items: copy(definition().items) },
    seen: any = copy(db);
  // (with `guard`: what each written value was made on, and what was there before)
  const base = new Map<string, string>(),
    overwrote: string[] = [];
  let before: Map<string, string> | null = null;
  const note = (): void => {
    const now = new Map<string, string>([["title", db.title], ...db.items.map((r: any) => [r[ID], r[TEXT]])]);
    if (config.guard && before && !fault)
      for (const [place, v] of now) {
        const was = before.get(place);
        if (was === undefined || was === v || kept.has(v) || !base.has(v)) continue;
        // (its page's own earlier values count as seen)
        let b = base.get(v);
        while (b !== undefined && b !== was) b = base.get(b);
        if (b !== was) overwrote.push(`unseen: ${v} was written over ${was} at ${place}, by a page that had not seen it`);
      }
    before = now;
    kept.add(db.title);
    for (const r of db.items) kept.add(r[TEXT]);
  };
  interface Held {
    path: string;
    commit(): void;
    ok(): void;
    no(e: unknown): void;
  }
  const held: Held[] = [],
    late: Held[] = [];
  let hush = 0;
  const load = (path: string): any => (hush > 0 ? (hush--, new Promise(() => {})) : ((seen[path] = copy(db[path])), copy(db[path])));
  note();
  const hold = (path: string, commit: () => void): Promise<void> =>
    new Promise((ok, no) =>
      held.push({
        path,
        commit,
        ok: () => {
          try {
            commit();
            note();
            ok();
          } catch (e) {
            no(e);
          }
        },
        no,
      }),
    );
  const whole = (path: string): any => ({
    load: () => load(path),
    save: (v: any) =>
      hold(path, () => {
        if (J(db[path]) !== J(seen[path])) throw stale();
        db[path] = copy(v);
        seen[path] = copy(v);
      }),
  });
  const rows = {
    load: () => load("items"),
    save: ({ put, del }: any) =>
      hold("items", () => {
        const at = (k: any): any => db.items.find((r: any) => r.id === k);
        if (put.some((p: any) => J(at(p.row.id)) !== J(p.was)) || del.some((d: any) => J(at(d.key)) !== J(d.was))) throw stale();
        db.items = db.items
          .filter((r: any) => !del.some((d: any) => d.key === r.id))
          .map((r: any) => copy(put.find((p: any) => p.row.id === r.id)?.row ?? r));
        for (const p of put) if (!at(p.row.id)) db.items.push(copy(p.row));
      }),
  };
  let sync: any;
  // (a process that ended saves nothing any more)
  let run = 0;
  const alive = (store: any): any => {
    const mine = run;
    return {
      load: () => (mine === run ? store.load() : new Promise(() => {})),
      save: (v: any) => (mine === run ? store.save(v) : new Promise(() => {})),
    };
  };
  const boot = (): Promise<any> =>
    createSync({
      state: definition(),
      origins: ["https://x.example"],
      patience: 30,
      access: {
        authenticate: () => ({ user: { id: "u" } }),
        room: false,
        commands: {
          put: {
            allow: true,
            args: (t: any) => [t.text(50), t.text(50)],
            run: (s: any, { args: [id, t] }: any) => {
              s.title = t;
              s.items = [...s.items, row(id, t)];
            },
          },
        },
        write: config.list === "rows" ? { title: true, "items.*": true } : ["title", "items"],
        shape: (t: any) => ({
          title: t.text(50),
          items: config.list === "grid" ? t.list(t.list(t.text(50), 9), 50) : t.list({ id: t.text(50), text: t.text(50) }, 50),
        }),
      } as any,
      stores: { title: alive(whole("title")), items: alive(config.list === "rows" ? rows : whole("items")) },
    } as any);
  sync = await boot();
  let hub: any = await sync.use(null, (h: any) => h);
  // ---- the network: one message at a time, when a step says so
  const pushed = new Map<string, string>(),
    heard: [number, string][] = [];
  interface Link {
    up: (() => void)[];
    down: (() => void)[];
    over: boolean;
    cut(): void;
  }
  const links: (Link | null)[] = [null, null];
  dial((url, onPatch, onClose) => {
    if (url === "beside") return { close() {}, invoke: () => new Promise(() => {}) };
    const who = Number(url);
    if (!hub) return (setTimeout(() => onClose(1006)), { close() {}, invoke: () => new Promise(() => {}) });
    const s = hub.session({ id: "u" }),
      waits = new Set<(e: Error) => void>();
    const link: Link = {
      up: [],
      down: [],
      over: false,
      cut() {
        if (link.over) return;
        link.over = true;
        s.close();
        for (const no of waits) no(new Error("closed"));
        setTimeout(() => onClose(1006));
      },
    };
    s.addEventListener("wcs-state:patch", (e: any) => {
      const t = J(e.detail);
      link.down.push(() => onPatch(JSON.parse(t)));
    });
    links[who] = link;
    return {
      close: () => link.cut(),
      invoke: (name: string, ...args: unknown[]) =>
        new Promise((yes, no) => {
          const t = J(args);
          waits.add(no);
          if (name === "push") pushed.set(`${who}/${args[1]}`, J(args[2]));
          const sent = name === "push" && config.defect === "another row" ? t.replace('[["=",["items",["id","a"]', '[["=",["items",["id","b"]') : t;
          link.up.push(
            () =>
              void Promise.resolve()
                .then(() => s[name](...JSON.parse(sent)))
                .then(
                  (v) => {
                    const j = J(name === "push" && v.ok === false && config.defect === "silent refusal" ? { ok: true } : (v ?? null));
                    link.down.push(() => {
                      waits.delete(no);
                      yes(JSON.parse(j));
                      // (the page hears of a refusal: of this change, or after a cut of earlier ones)
                      if (name === "push" && v.ok === false) heard.push([who, J(args[2])]);
                      if (name === "open") for (const [n] of v.refused ?? []) heard.push([who, pushed.get(`${who}/${n}`) ?? ""]);
                    });
                  },
                  (e) =>
                    link.down.push(() => {
                      waits.delete(no);
                      no(new Error(e.message));
                    }),
                ),
          );
        }),
    };
  });
  const pages = [0, 1].map((i) => {
    const d = definition();
    d.$remote.url = String(i);
    const shown = new Map<string, string[]>();
    if (!config.rooms) return { ...mount(d), shown, spilled: () => false };
    const beside = definition();
    beside.$remote.url = "beside";
    const { e, rooms } = mountRooms({ mine: d, beside }),
      was = J(rooms.beside.t);
    return { ...rooms.mine, shown, spilled: () => J(rooms.beside.t) !== was || J([Object.keys(e.target), Object.keys((e.target as any).rooms)]) !== '[["rooms"],["mine","beside"]]' };
  });
  // ---- the laws that hold at every moment
  let bad: string | null = null;
  const broken = (why: string): void => {
    bad ??= why;
  };
  const look = (): void => {
    if (overwrote.length) broken(overwrote[0]);
    const where: [string, any][] = [["saved", db], ["the hub", hub.engine.target], ...pages.map((p, i): [string, any] => [`page ${"AB"[i]}`, p.t])];
    for (const [name, v] of where) {
      if (meant.get(v.title) !== "title" && !both.has(v.title)) broken(`misplaced: ${name}: title is ${J(v.title)}`);
      for (const r of v.items ?? [])
        if (meant.get(r[TEXT]) !== r[ID])
          broken(`misplaced: ${name}: row ${r[ID]} has ${J(r[TEXT])}, which was written to row ${meant.get(r[TEXT])}`);
      const ids = (v.items ?? []).map((r: any) => r[ID]);
      if (new Set(ids).size !== ids.length) broken(`twice: ${name}: ${ids}`);
    }
    pages.forEach((p, i) => {
      if (p.spilled()) broken(`spilled: page ${"AB"[i]} has something outside its room`);
      const err = p.t.st?.error ?? null;
      if (err !== null)
        for (const [who, ops] of heard) if (who === i) for (const w of writes) if (w.page === i && ops.includes(`"${w.token}"`)) w.told = true;
      for (const [place, v] of [["title", p.t.title], ...p.t.items.map((r: any) => [r[ID], r[TEXT]])]) {
        const l = p.shown.get(place) ?? [];
        if (l.at(-1) !== v) l.push(v);
        p.shown.set(place, l);
      }
      for (const x of p.t.st?.refused ?? []) {
        if (!("theirs" in x)) continue;
        const at = x.keys[0] ?? "title",
          now = at === "title" ? p.t.title : p.t.items.find((r: any) => r[ID] === at)?.[TEXT],
          own = writes.filter((w) => w.page === i && w.place === at).at(-1)?.token;
        if (now !== undefined && (now !== x.value || now !== own)) broken(`torn: page ${"AB"[i]} wrote ${own} to ${at}, shows ${now}, and is asked about ${x.value}`);
      }
    });
  };
  const isTold = (t: string): boolean => writes.some((w) => w.token === t && w.told);
  const gone = (place: string): boolean => removed.has(place) || writes.some((w) => w.place === place && w.token[0] === "N" && w.told); // (its row was removed, or its adding refused)
  const wrote = (page: number, token: string, place: string): void => {
    meant.set(token, place);
    writes.push({ page, token, place, told: false });
  };
  /** The places where a page has to choose between what it wrote and what is there: its own (0), or theirs. */
  const choose = (p: number, theirs: boolean): boolean => {
    const { t, s } = pages[p],
      open = (t.st?.refused ?? []).filter((x: any) => "theirs" in x);
    for (const x of open) {
      const at = x.path === "title" ? "title" : `items.${t.items.findIndex((r: any) => r[ID] === x.keys[0])}.${TEXT}`;
      if (!theirs) base.set(x.value, x.theirs);
      else {
        for (const w of writes) if (w.page === p && w.place === (x.keys[0] ?? "title")) w.left = true;
        if (!at.includes("-1")) s[at] = x.theirs;
      }
    }
    if (open.length) s["st.refused"] = t.st.refused.filter((x: any) => !("theirs" in x));
    return open.length > 0;
  };
  // ---- what a step does (false: nothing to do now)
  let telling = 0;
  const changed = (): void => {
    telling++;
    void sync.changed("items").then(
      () => telling--,
      () => {
        telling--;
        changed();
      },
    );
  }; // (the app says it again until it is heard)
  const act: Record<string, (p: number, a: number) => boolean | void | Promise<void>> = {
    title(p) {
      const t = `T${++n}`;
      base.set(t, pages[p].t.title);
      wrote(p, t, "title");
      pages[p].s.title = t;
    },
    edit(p, a) {
      const l = pages[p].t.items;
      if (a >= l.length) return false;
      const t = `E${++n}`;
      base.set(t, l[a][TEXT]);
      wrote(p, t, l[a][ID]);
      pages[p].s[`items.${a}.${TEXT}`] = t;
    },
    add(p, a) {
      const id = `n${++n}`,
        t = `N${n}`;
      wrote(p, t, id);
      const r = row(id, t),
        l = pages[p].t.items;
      pages[p].s.items = a ? [...l, r] : [r, ...l];
    },
    remove(p, a) {
      const l = pages[p].t.items;
      if (a >= l.length) return false;
      removed.add(l[a][ID]);
      pages[p].s.items = l.toSpliced(a, 1);
    },
    both(p) {
      const t = `T${++n}`;
      base.set(t, pages[p].t.title);
      wrote(p, t, "title");
      const id = `n${++n}`,
        u = `N${n}`;
      wrote(p, u, id);
      pages[p].s.title = t;
      pages[p].s.items = [...pages[p].t.items, row(id, u)];
    },
    up(p) {
      const f = links[p]?.up.shift();
      if (!f) return false;
      f();
    },
    down(p) {
      const f = links[p]?.down.shift();
      if (!f) return false;
      f();
    },
    cut(p) {
      const l = links[p];
      if (!l || l.over) return false;
      l.cut();
    },
    saved() {
      const h = held.shift();
      if (!h) return false;
      h.ok();
    },
    refused() {
      const h = held.shift();
      if (!h) return false;
      h.no(refuse("db"));
    },
    // the answer never comes: 0 it was not done, 1 it was done, 2 it is done much later
    async silent(_, a) {
      const h = held.shift();
      if (!h) return;
      fault = true;
      if (a === 1) {
        try {
          h.commit();
          note();
        } catch {}
      }
      if (a === 2) late.push(h);
      await tick(31_000);
    },
    // the process ends (0: nothing of what was being saved is there, 1: the first of it, 2: all), and another one starts
    async crash(_, a) {
      crashed = true;
      run++;
      for (const h of held.splice(0).slice(0, a === 2 ? 9 : a)) {
        try {
          h.commit();
          note();
        } catch {}
      }
      late.length = 0;
      hub = null;
      hush = 0;
      for (const l of links) if (l && !l.over) l.cut();
      void sync.end(0);
      await tick();
      sync = await boot();
      hub = await sync.use(null, (h: any) => h);
    },
    call(p) {
      const id = `n${++n}`,
        t = `C${n}`;
      meant.set(t, id);
      both.set(t, id);
      pages[p].s.$remoteCall("put", id, t).then(
        () => {
          if (!kept.has(t)) broken(`said to be saved, and is not: ${t}`);
        },
        (e: any) => {
          refusedCalls.push([t, e.message]);
        },
      );
    },
    async hush() {
      fault = true;
      hush = 1;
    },
    outside(_, a) {
      fault = true;
      const r = db.items[a % (db.items.length || 1)];
      if (!r) return false;
      const t = `O${++n}`;
      meant.set(t, r[ID]);
      r[TEXT] = t;
      note();
      if (a < 2) changed();
    },
    mine: (p) => choose(p, false),
    theirs: (p) => choose(p, true),
    async wait() {
      await tick(700);
    },
  };
  const one = async ([name, p, a]: Step): Promise<boolean> => {
    const r = act[name](p, a);
    if (r === false) return false;
    await r;
    await tick();
    pages.forEach((q) => q.drain());
    await tick();
    look();
    say(
      `${name}${/title|edit|add|remove|both|up|down|cut|call|mine|theirs/.test(name) ? " " + "AB"[p] : ""}${/edit|remove|add|silent|outside|crash/.test(name) ? " " + a : ""}  ${(
        [
          ["A", pages[0].t],
          ["B", pages[1].t],
          ["db", db],
        ] as [string, any][]
      )
        .map(([k, v]) => `${k}=${v.title}:${(v.items ?? []).map((r: any) => r[ID] + "." + r[TEXT])}`)
        .join("  ")}  held=${held.length} err=${pages.map((p) => p.t.st?.error)}`,
    );
    return true;
  };
  for (let i = 0; i < 2; i++) {
    await one(["up", i, 0]);
    await one(["down", i, 0]);
  }
  for (const s of steps) {
    await one(s);
    if (bad) break;
  }
  // ---- everything that is on its way comes through
  const settle = async (p: number, theirs: number): Promise<boolean> => {
    for (const x of pages[p].t.st.refused)
      if (!fault && "theirs" in x && x.theirs !== (x.path === "title" ? db.title : db.items.find((r: any) => r[ID] === x.keys[0])?.[TEXT]))
        broken(`not theirs: page ${"AB"[p]} is shown ${x.theirs} as the other one's of ${x.path} ${x.keys}`);
    return one([theirs ? "theirs" : "mine", p, 0]);
  };
  if (!bad) {
    hush = 0;
    for (const h of late.splice(0)) {
      try {
        h.ok();
      } catch {}
    }
    if (fault) changed();
    await tick();
    let calm = 0;
    for (let i = 0; i < 400 && calm < (fault ? 15 : 3) && !bad; i++) {
      let any = false;
      for (const s of [
        ["saved", 0, 0],
        ["up", 0, 0],
        ["up", 1, 0],
        ["down", 0, 0],
        ["down", 1, 0],
      ] as Step[])
        any = (await one(s)) || any;
      // (the persons choose, one way or the other)
      for (const p of [0, 1]) if (!any && (pages[p].t.st.refused ?? []).some((x: any) => "theirs" in x)) any = await settle(p, (steps.length + i) % 2);
      if (any) calm = 0;
      else if (pages.every((p) => p.t.st.state === "live" && !p.t.st.pending) && !hub.saving() && !telling) {
        calm++;
        await tick(fault ? 5000 : 1500);
      } else {
        await tick(1500);
        if (i > 300) break;
      }
    }
    if (!bad && calm < (fault ? 15 : 3))
      broken(`stuck: ${pages.map((p) => J(p.t.st)).join(" ")} saving=${hub.saving()} waiting for an answer: ${held.length}`);
  }
  if (!bad) {
    const plain = (v: any): string => J([v.title, v.items]);
    for (const [who, v] of [
      ["the hub", hub.engine.target],
      ["page A", pages[0].t],
      ["page B", pages[1].t],
    ] as const)
      if (plain(v) !== plain(db)) broken(`differs: ${who} has ${plain(v)}, saved is ${plain(db)}`);
    const over = (w: Write): boolean => writes.some((x) => x.page === w.page && x.place === w.place && writes.indexOf(x) > writes.indexOf(w));
    if (config.guard)
      for (const w of writes) {
        const there = w.place === "title" || db.items.some((r: any) => r[ID] === w.place); // (what was typed into a row goes with the row)
        if (w.told && !w.left && !kept.has(w.token) && !"Nn".includes(w.token[0]) && w.place[0] !== "n" && there && !over(w))
          if (!J(pages[w.page].t.st.refused).includes(`"${w.token}"`))
            broken(`not in refused: ${w.token} of page ${"AB"[w.page]}, ${J(pages[w.page].t.st.refused)}`);
      }
    for (const w of writes)
      if (!kept.has(w.token) && !w.told && !gone(w.place) && !over(w) && !w.left)
        broken(`lost: ${w.token}, written by page ${"AB"[w.page]} to ${w.place}, was never saved, and the page was not told`);
    pages.forEach((p, i) => {
      const mine = writes.filter((w) => w.page === i),
        no = mine.filter((w) => !kept.has(w.token) && !over(w) && !gone(w.place));
      const last = heard.filter(([who]) => who === i).at(-1)?.[1] ?? ""; // (`error` has one reason: the last one)
      if (
        no.length === 1 &&
        (config.list === "rows" || no[0].place === "title") &&
        last.includes(`"${no[0].token}"`) &&
        mine.at(-1) !== no[0] &&
        !no[0].left &&
        p.t.st.error === null &&
        !fault
      )
        broken(`forgotten: ${no[0].token} of page ${"AB"[i]} was refused, and its error is gone`);
      if (!fault)
        for (const [place, l] of p.shown)
          if (place === "title" || config.list === "rows")
            l.forEach((v, k) => {
              const j = l.indexOf(v);
              if (j < k && l.slice(j + 1, k).some((x) => x !== v && kept.has(x) && !isTold(x)))
                broken(`went back: page ${"AB"[i]} showed ${place} as ${l.slice(0, k + 1).join(" → ")}`);
            });
    });
  }
  if (!bad && !fault && !crashed)
    for (const [t, why] of refusedCalls)
      if (!/closed|offline/.test(why) && db.items.some((r: any) => r[TEXT] === t)) broken(`refused (${why}), and saved: ${t}`);
  for (const p of pages) p.leave();
  void sync.end(0);
  await tick(100);
  return bad;
}
