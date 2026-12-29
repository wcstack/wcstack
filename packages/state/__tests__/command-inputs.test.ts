/**
 * command-inputs.test.ts — 5.0: a command token calls its element with the inputs the update has already written: before the
 * call, the queued bindings of the element, of what is in it and of what it is in are applied (engine.ts applyFor。
 * docs/v5-direction-2026-11.md §3.4 の A の後半、§8 の 20。docs/migration-v5.md#inputs-before-commands). 4.x はコマンドを先に
 * 呼び、束縛は後から当たった（目録の command-before-binding）。emit() が返すのは受け手ごとの完了（applier profile の A3）。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, nativeCommands, temporal } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([temporal, nativeCommands]);
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What a command's element saw, in the order it was called. */
type Seen = Record<string, unknown>;

/** An element with inputs and commands; each call records the inputs it sees (and its helper child's). */
function io(tag = `cmd-io-${seq++}`): { tag: string; child: string } {
  const child = `${tag}-part`;
  customElements.define(child, class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "value" }] };
    value: unknown;
  });
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      inputs: [{ name: "url" }, { name: "body" }, { name: "trigger" }, { name: "risky" }],
      commands: [{ name: "post" }, { name: "close" }, { name: "later", async: true }, { name: "boom" }],
    };
    seen: Seen[] = [];
    writes: [string, unknown][] = [];
    result = Promise.resolve("done");
    #v: Record<string, unknown> = {};
    record(what: string): string {
      const part = this.querySelector(child) as any;
      this.seen.push({ what, url: this.url, body: this.body, ...(part ? { part: part.value } : {}) });
      return what;
    }
    get url() { return this.#v.url; }
    set url(v: unknown) { this.writes.push(["url", v]); this.#v.url = v; }
    get body() { return this.#v.body; }
    set body(v: unknown) { this.writes.push(["body", v]); this.#v.body = v; }
    get trigger() { return false; }
    set trigger(v: unknown) { if (v) this.record("trigger"); }
    get risky() { return this.#v.risky; }
    set risky(v: unknown) {
      this.writes.push(["risky", v]);
      if (v === "bad") throw new Error("risky setter");
      this.#v.risky = v;
    }
    post(...args: unknown[]) { this.record(args.length ? `post ${args.join()}` : "post"); return "posted"; }
    close() { return this.record("close"); }
    later() { this.record("later"); return this.result; }
    boom() { throw new Error("boom"); }
  });
  return { tag, child };
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`cmd-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  /** Runs `fn` on the state, then (settled: false) only reports what it returned, before the update. */
  const run = <T>(fn: (s: any) => T): T => {
    let r!: T;
    el.createState("writable", (s: any) => { r = fn(s); });
    return r;
  };
  return { root, el, run };
}

describe("コマンドは、その更新で先に書いた入力を見る", () => {
  it("同じ要素の入力を書いてから出すと、要素は新しい入力を見る。その場で呼ばれ、値が配列で返る。更新で書き直さない", async () => {
    const { tag } = io();
    const { root, run } = await page(`<${tag} data-wcs="url: url; body: body; command.post: $command.post"></${tag}>`, {
      url: "/a", body: "old", $commandTokens: ["post"],
      save(this: any) { this.body = "new"; return this.$command.post.emit(1); },
    });
    const el = root.querySelector(tag) as any;
    expect(run((s) => s.save())).toEqual(["posted"]);
    expect(el.seen).toEqual([{ what: "post 1", url: "/a", body: "new" }]);
    await flush();
    expect(el.writes).toEqual([["url", "/a"], ["body", "old"], ["body", "new"]]);
  });

  it("出した後の書き込みは見ない（書いた順）: 閉じてから url を変える・間に挟む・前に無関係な書き込みがあっても同じ", async () => {
    const { tag } = io();
    const { root, run } = await page(`<${tag} data-wcs="url: url; command.close: $command.close; command.post: $command.post"></${tag}><i data-wcs="textContent: busy"></i>`, {
      url: "/1", busy: "", $commandTokens: ["close", "post"],
      reopen(this: any) {
        this.busy = "…";
        this.$command.close.emit();
        this.url = "/2";
        this.$command.post.emit();
        this.url = "/3";
      },
    });
    const el = root.querySelector(tag) as any;
    run((s) => s.reopen());
    expect(el.seen.map((x: Seen) => [x.what, x.url])).toEqual([["close", "/1"], ["post", "/2"]]);
    await flush();
    expect(el.url).toBe("/3");
    expect(el.writes).toEqual([["url", "/1"], ["url", "/2"], ["url", "/3"]]);
  });

  it("要素の中（helper の子）と、要素を囲むもの（hidden の親）の束縛も先に当てる。ほかの要素の束縛は、更新まで当てない", async () => {
    const { tag, child } = io();
    let read = 0;
    const { root, run } = await page(
      `<section data-wcs="hidden: hidden"><${tag} data-wcs="command.post: $command.post"><${child} data-wcs="value: token"></${child}><b data-wcs="textContent: token"></b></${tag}></section>`
      + `<p data-wcs="textContent: elsewhere"></p>`,
      {
        token: "t1", hidden: true, n: 1, $commandTokens: ["post"],
        get elsewhere() { read++; return this.n; },
        go(this: any) { this.token = "t2"; this.hidden = false; this.n = 2; this.$command.post.emit(); },
      },
    );
    const el = root.querySelector(tag) as any;
    let hiddenAtCall: unknown;
    const post = el.post;
    el.post = function (this: any) { hiddenAtCall = (root.querySelector("section") as HTMLElement).hidden; return post.call(this); };
    read = 0;
    run((s) => s.go());
    expect(el.seen).toEqual([{ what: "post", url: undefined, body: undefined, part: "t2" }]);
    expect(hiddenAtCall).toBe(false);
    expect(root.querySelector("b")!.textContent).toBe("t2");
    expect(read).toBe(0);
    expect(root.querySelector("p")!.textContent).toBe("1");
    await flush();
    expect(root.querySelector("p")!.textContent).toBe("2");
  });

  it("入力が先、trigger: と radio: / checkbox: が後（先に書いてあっても）", async () => {
    const { tag } = io();
    const { root, run } = await page(`<${tag} data-wcs="url: url; trigger: go; command.close: $command.close"></${tag}>`, {
      url: "/old", go: false, $commandTokens: ["close"],
      act(this: any) { this.go = true; this.url = "/new"; this.$command.close.emit(); },
    });
    run((s) => s.act());
    expect((root.querySelector(tag) as any).seen.map((x: Seen) => [x.what, x.url])).toEqual([["trigger", "/new"], ["close", "/new"]]);
  });

  it("スプレッドの入力・行の要素・行のパスも同じ", async () => {
    const { tag } = io();
    const { root, run } = await page(
      `<${tag} class="spread" data-wcs="...: slot; command.post: $command.post"></${tag}>`
      + `<template data-wcs="for: rows"><${tag} class="row" data-wcs="body: .body; command.post: $command.rowPost"></${tag}></template>`,
      {
        slot: { url: "/s", body: "a" }, rows: [{ id: 1, body: "r1" }, { id: 2, body: "r2" }], $commandTokens: ["post", "rowPost"],
        go(this: any) {
          this["slot.body"] = "b";
          this.$command.post.emit();
          this["rows.1.body"] = "R2";
          this.$command.rowPost.emit();
        },
      },
    );
    run((s) => s.go());
    expect((root.querySelector(".spread") as any).seen).toEqual([{ what: "post", url: "/s", body: "b" }]);
    expect([...root.querySelectorAll(".row")].map((x: any) => x.seen[0].body)).toEqual(["r1", "R2"]);
  });

  it("ネイティブの要素も同じ: 値を書いてから select すると、新しい値が選ばれる", async () => {
    const { root, run } = await page(`<input data-wcs="value: title; command.select: $command.pick">`, {
      title: "old", $commandTokens: ["pick"],
      go(this: any) { this.title = "longer"; this.$command.pick.emit(); },
    });
    const input = root.querySelector("input")!;
    let at = "";
    input.select = () => { at = input.value; };
    run((s) => s.go());
    expect(at).toBe("longer");
  });

  it("if の条件と一覧は当てない: 枝の受け手はまだ無く、配列は空", async () => {
    const { tag } = io();
    const { root, run } = await page(`<template data-wcs="if: open"><${tag} data-wcs="command.post: $command.post"></${tag}></template>`, {
      open: false, $commandTokens: ["post"],
      go(this: any) { this.open = true; return this.$command.post.emit(); },
    });
    expect(run((s) => s.go())).toEqual([]);
    await flush();
    expect((root.querySelector(tag) as any).seen).toEqual([]);
  });

  it("$renderedCallback と $watch は、ふつうの更新と同じに 1 回ずつ", async () => {
    const { tag } = io();
    const rendered: string[][] = [];
    const watched: unknown[] = [];
    const { run } = await page(`<${tag} data-wcs="body: body; command.post: $command.post"></${tag}>`, {
      body: "old", $commandTokens: ["post"],
      $renderedCallback(paths: string[]) { rendered.push(paths); },
      $watch: { body(cur: unknown) { watched.push(cur); } },
      go(this: any) { this.body = "new"; this.$command.post.emit(); this.body = "newer"; },
    });
    rendered.length = 0;
    run((s) => s.go());
    expect([rendered, watched]).toEqual([[], []]);
    await flush();
    expect(rendered).toEqual([["body"]]);
    expect(watched).toEqual(["newer"]);
  });
});

describe("先に当てる束縛の失敗", () => {
  it("閉じる枝の中では、値が読めなくなった束縛は前の値のままコマンドが届き、失敗は言わない（枝と一緒に無くなる）", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { tag, child } = io();
    const { root, run } = await page(
      `<template data-wcs="if: user"><${tag} data-wcs="command.post: $command.logout"><${child} data-wcs="value: header"></${child}></${tag}></template>`,
      {
        user: { token: "T" }, $commandTokens: ["logout"],
        get header() { return `Bearer ${this.user.token}`; },
        leave(this: any) { this.user = null; this.$command.logout.emit(); },
      },
    );
    const el = root.querySelector(tag) as any;
    run((s) => s.leave());
    expect(el.seen).toEqual([{ what: "post", url: undefined, body: undefined, part: "Bearer T" }]);
    await flush();
    expect(root.querySelector(tag)).toBeNull();
    expect(reported).not.toHaveBeenCalled();
  });

  it("setter が投げた束縛は、更新でもう一度当て、そこで 1 回報告する。コマンドは届く", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { tag } = io();
    const { root, run } = await page(`<${tag} data-wcs="risky: risky; command.post: $command.post"></${tag}>`, {
      risky: "ok", $commandTokens: ["post"],
      go(this: any) { this.risky = "bad"; this.$command.post.emit(); },
    });
    const el = root.querySelector(tag) as any;
    run((s) => s.go());
    expect(el.seen).toHaveLength(1);
    expect(reported).not.toHaveBeenCalled();
    await flush();
    expect(reported).toHaveBeenCalledOnce();
    expect(el.writes).toEqual([["risky", "ok"], ["risky", "bad"], ["risky", "bad"]]);
  });

  it("要素の同期のイベントから同じコマンドを出しても、終わる", async () => {
    const tag = `cmd-echo-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "loading", event: `${tag}:loading` }],
        inputs: [{ name: "url" }], commands: [{ name: "start" }],
      };
      loading = false;
      starts = 0;
      set url(_v: unknown) { this.dispatchEvent(new CustomEvent(`${tag}:loading`, { detail: true })); }
      start() { this.starts++; }
    });
    const { root, run } = await page(`<${tag} data-wcs="url: url; eventToken.loading: loading; command.start: $command.start"></${tag}>`, {
      url: "/a", n: 0, $commandTokens: ["start"], $eventTokens: ["loading"],
      $on: { loading(s: any) { s.n++; s.$command.start.emit(); } },
      go(this: any) { this.url = "/b"; this.$command.start.emit(); },
    });
    const el = root.querySelector(tag) as any;
    el.starts = 0;
    run((s) => s.go());
    expect(el.starts).toBe(2);
    await flush();
    expect(el.starts).toBe(2);
  });
});

describe("emit() は受け手ごとの完了を返す（A3）", () => {
  it("返した値そのもの（Promise は同じもの）を、購読した順に返す", async () => {
    const { tag } = io();
    const { root, run } = await page(`<${tag} data-wcs="command.later: $command.x"></${tag}><${tag} data-wcs="command.close: $command.x"></${tag}>`, {
      $commandTokens: ["x"],
      go(this: any) { return this.$command.x.emit(); },
    });
    const results = run((s) => s.go()) as unknown[];
    expect(results[0]).toBe((root.querySelector(tag) as any).result);
    expect(results[1]).toBe("close");
  });

  it("投げた受け手のところには拒否された Promise が入り、ほかの受け手は呼ばれる。報告は token 名つきで 1 回（unhandledrejection にはならない）", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { tag } = io();
      const { root, run } = await page(`<${tag} data-wcs="command.boom: $command.x"></${tag}><${tag} data-wcs="command.close: $command.x"></${tag}>`, {
        $commandTokens: ["x"],
        go(this: any) { return this.$command.x.emit(); },
      });
      const results = run((s) => s.go()) as unknown[];
      expect(results).toHaveLength(2);
      expect(results[1]).toBe("close");
      expect((root.querySelectorAll(tag)[1] as any).seen).toHaveLength(1);
      await flush();
      await flush();
      expect(unhandled).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledOnce();
      expect(String(error.mock.calls[0][0])).toContain(`"x"`);
      await expect(Promise.all(results)).rejects.toThrow("boom");
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
