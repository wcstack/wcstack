import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import type { Window } from '@wcstack/happy-dom';
import { renderToString } from '../src/render';

/**
 * 描画のウィンドウを閉じる。4.34 までは後始末が `window.close()` を呼んでいたが、それは `new Window()` で作った
 * ウィンドウには何もしない（スクリプトが開いたウィンドウしか閉じない）。happy-dom はウィンドウをプロセスの寿命の
 * 表に持つので、描画のたびに 1 つ残り、メモリが描画の回数だけ増えた。また `happyDOM.abort()` の Promise を待って
 * いたので、描画 1 回ごとに happy-dom の 1 ms のタイマーを 1 回待っていた（その間も renderMutex を握る）。
 */
describe('renderToString — 描画のウィンドウを閉じる', () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  const errors: string[] = [];
  const originalError = console.error;

  beforeEach(() => {
    unhandled.length = 0;
    errors.length = 0;
    console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
    process.on('unhandledRejection', onUnhandled);
    process.on('uncaughtException', onUnhandled);
  });

  afterEach(() => {
    console.error = originalError;
    process.off('unhandledRejection', onUnhandled);
    process.off('uncaughtException', onUnhandled);
  });

  /** 描画のウィンドウを受け取る bootstrap（`window` は描画の間だけグローバルにある） */
  const capture = (into: { window?: Window }) => () => {
    into.window = (globalThis as unknown as { window: Window }).window;
  };
  /** タイマーを 1 回やり過ごす（待たれなかった Promise の続きと、捕まらない reject の通知が届く） */
  const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

  it('描画が返ったとき、そのウィンドウは閉じていること', async () => {
    const seen: { window?: Window } = {};
    const result = await renderToString(`<p>closed</p>`, { bootstraps: [capture(seen)] });
    expect(result).toContain('<p>closed</p>');
    // `closed` を立てるのは、happy-dom が表からウィンドウを外すのと同じ処理
    expect(seen.window!.closed).toBe(true);
    await tick();
    expect(errors).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('描画が失敗しても、ウィンドウは閉じること', async () => {
    const seen: { window?: Window } = {};
    await expect(
      renderToString(`<p>x</p>`, { bootstraps: [capture(seen), () => { throw new Error('bootstrap failed'); }] }),
    ).rejects.toThrow('bootstrap failed');
    expect(seen.window!.closed).toBe(true);
  });

  it('続けて描いても、どの描画のウィンドウも閉じていること', async () => {
    const windows: Window[] = [];
    for (let i = 0; i < 3; i++) {
      const seen: { window?: Window } = {};
      const result = await renderToString(
        `<wcs-state json='{"n":${i}}'></wcs-state><b data-wcs="textContent: n">-</b>`,
        { bootstraps: [async () => (await import('@wcstack/state')).bootstrapState(), capture(seen)] },
      );
      expect(result).toContain(`>${i}</b>`);
      windows.push(seen.window!);
    }
    expect(new Set(windows).size).toBe(3);
    expect(windows.map((w) => w.closed)).toEqual([true, true, true]);
  });

  it('body と head の外に置かれた要素の後始末も、描画のグローバルのまま走ること', async () => {
    // 後始末が先に文書から外すのは body と head の中身。<html> の直下に置かれた要素は残り、ウィンドウを
    // 閉じたときに切断される — グローバルを戻した後に閉じると、その disconnectedCallback は Node の
    // グローバルを読む（document は無く、CustomEvent は Node のもので happy-dom に拒まれる）
    const seen: { window?: Window } = {};
    const left: string[] = [];
    await renderToString(`<p>x</p>`, {
      bootstraps: [
        capture(seen),
        () => {
          customElements.define('outside-body', class extends HTMLElement {
            disconnectedCallback() {
              this.dispatchEvent(new CustomEvent('left'));
              left.push(document === (seen.window!.document as unknown as Document) ? 'render document' : 'another document');
            }
          });
          document.documentElement.appendChild(document.createElement('outside-body'));
        },
      ],
    });
    await tick();
    expect(left).toEqual(['render document']);
    expect(errors).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('happy-dom の close() が返す Promise の解決を待たないこと（タイマー待ちを描画に足さない）', async () => {
    // close() の Promise は 1 ms のタイマーの後に解決する。それを**決して解決しない** Promise に替えても
    // 描画が返ることで、待っていないことを見る（待っていれば、このテストは時間切れになる）
    const seen: { window?: Window } = {};
    let closeCalls = 0;
    const result = await renderToString(`<p>no wait</p>`, {
      bootstraps: [
        capture(seen),
        () => {
          const api = seen.window!.happyDOM;
          const close = api.close.bind(api);
          api.close = () => {
            closeCalls++;
            void close();
            return new Promise<void>(() => { /* 永久 pending */ });
          };
        },
      ],
    });
    expect(result).toContain('<p>no wait</p>');
    expect(closeCalls).toBe(1);
    expect(seen.window!.closed).toBe(true);
    // 後続の描画も止まらない（mutex は返っている）
    expect(await renderToString(`<p>next</p>`, { bootstraps: [] })).toContain('<p>next</p>');
  }, 5000);

  it('happy-dom の abort() を待たないこと（以前はこれを待って、描画ごとにタイマーを 1 回待っていた）', async () => {
    const seen: { window?: Window } = {};
    const result = await renderToString(`<p>no abort wait</p>`, {
      bootstraps: [
        capture(seen),
        () => {
          seen.window!.happyDOM.abort = () => new Promise<void>(() => { /* 永久 pending */ });
        },
      ],
    });
    expect(result).toContain('<p>no abort wait</p>');
    expect(seen.window!.closed).toBe(true);
  }, 5000);

  it('close() が reject しても描画は結果を返し、捕まらない reject にしないこと', async () => {
    const seen: { window?: Window } = {};
    const result = await renderToString(`<p>close failed</p>`, {
      bootstraps: [
        capture(seen),
        () => {
          seen.window!.happyDOM.close = () => Promise.reject(new Error('close failed'));
        },
      ],
    });
    expect(result).toContain('<p>close failed</p>');
    await tick();
    expect(unhandled).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('renderToString cleanup step failed.');
    expect(errors[0]).toContain('close failed');
    // 閉じ損ねたウィンドウは、テストの側で片付ける
    delete (seen.window!.happyDOM as { close?: unknown }).close;
    await seen.window!.happyDOM.close();
  });
});

/**
 * 前の描画を、次の描画が持ち続けない。`@wcstack/state` の define() は、自分を定義したすべてのレジストリ（前の描画の
 * もの）を WeakRef から deref() し、V8 はその値をジョブの終わりまで回収しない。描画が bootstrap の後を 1 つのジョブで
 * 進めていた間は、その間の GC が前の描画をページごと回収できず、描画を続けたプロセスはメモリを使い切った
 * （ウィンドウを閉じても。ヒープの上限 512 MB で、最小のページでも）。
 */
describe('renderToString — 前の描画を、次の描画が持ち続けない', () => {
  it('次の描画の中で GC が走れば、前の描画のウィンドウは回収されること', async () => {
    // a full GC on demand, without a command-line flag (the flag is this test file's worker's only)
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    v8.setFlagsFromString('--no-expose-gc');
    const state = async () => (await import('@wcstack/state')).bootstrapState();

    let previous: WeakRef<object> | undefined;
    let closing: Promise<void> | undefined;
    await renderToString(`<p>first</p>`, {
      bootstraps: [
        state,
        () => {
          const window = (globalThis as unknown as { window: Window }).window;
          previous = new WeakRef(window);
          // keep the close the cleanup starts, to wait until it settled: until then happy-dom's pending
          // timer holds the window
          const api = window.happyDOM;
          const close = api.close.bind(api);
          api.close = () => (closing = close());
          // move this render's objects to the old generation, where only a full GC takes them — as on a
          // server, where a render lives through many minor GCs
          gc();
        },
      ],
    });
    await closing;

    let collected: boolean | undefined;
    const result = await renderToString(`<gc-probe></gc-probe>`, {
      bootstraps: [
        state,
        () => {
          customElements.define('gc-probe', class extends HTMLElement {
            connectedCallback() {
              // during the parse: the page has started to allocate
              gc();
              collected = previous!.deref() === undefined;
            }
          });
        },
      ],
    });
    expect(result).toContain('<gc-probe></gc-probe>');
    expect(collected).toBe(true);
  });
});
