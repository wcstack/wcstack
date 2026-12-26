import { beforeAll, describe, expect, it } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import { renderToString } from '../src/render';

/**
 * router は、表示したルートの内容を binder（`@wcstack/state`）に渡す。`<wcs-state>` の無いページには渡した先の
 * エンジンが無く、state はマウントを待つ一覧に置いたまま離さなかった。一覧はプロセスのものなので、state を登録した
 * サーバーがそういうページを描くたびに、描画のウィンドウが 1 つ残った（1 回に約 250 KB）。
 *
 * router と state をソースから読むのは、コミット済みの dist が前のリリースのものだから（render.stateSrc.test.ts と同じ）。
 */
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const bootstraps = [
  async () => (await import('../../state/src/exports')).bootstrapState(),
  async () => (await import('../../router/src/exports')).bootstrapRouter(),
];
const page = '<wcs-router enable-ssr><template><wcs-route path="/p"><p>home</p></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>';

let gc: () => void;
beforeAll(async () => {
  // a full GC on demand, without a command-line flag (the flag is this test file's worker's only)
  v8.setFlagsFromString('--expose-gc');
  gc = vm.runInNewContext('gc') as () => void;
  v8.setFlagsFromString('--no-expose-gc');
  // the packages keep the window they were first loaded in (their classes extend its HTMLElement)
  await renderToString('<p>warm</p>', { bootstraps });
});

describe('renderToString — <wcs-state> の無いページの、router が渡した内容', () => {
  it.each([
    ['1 つずつ描く', false],
    ['同時に描く', true],
  ])('描き終えたウィンドウは残らない: %s', async (_name, concurrent) => {
    const windows: WeakRef<object>[] = [];
    const render = () => renderToString(page, {
      concurrent, url: 'http://localhost/p',
      bootstraps: [...bootstraps, () => { windows.push(new WeakRef(globalThis.window)); }],
    });
    if (concurrent) await Promise.all([render(), render(), render(), render()]);
    else for (let i = 0; i < 4; i++) await render();
    // happy-dom's own timer holds a closed window for a moment
    for (let i = 0; i < 20 && windows.some((w) => w.deref() !== undefined); i++) {
      await sleep(10);
      gc();
    }
    expect(windows).toHaveLength(4);
    expect(windows.filter((w) => w.deref() !== undefined)).toHaveLength(0);
  });
});
