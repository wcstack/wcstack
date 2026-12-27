import { populateGlobal, type Environment } from 'vitest/runtime';
import { GlobalWindow } from '@wcstack/happy-dom';

/**
 * クライアントの側も、サーバーが描画に使う @wcstack/happy-dom で動かす vitest の環境（組み込みの happy-dom の環境と
 * 同じ形）。組み込みの環境では、サーバーも利用者の happy-dom で描く（src/render.ts の loadRenderWindow）ので、
 * 製品の描画をここで試したことにならない。
 */
export default {
  name: 'wcstack-happy-dom',
  viteEnvironment: 'client',
  setup(global) {
    const window = new GlobalWindow({ url: 'http://localhost:3000', console: global.console, settings: { disableErrorCapturing: true } });
    const { keys, originals } = populateGlobal(global, window, {
      bindFunctions: true,
      additionalKeys: ['Request', 'Response', 'MessagePort', 'fetch', 'Headers', 'AbortController', 'AbortSignal', 'URL', 'URLSearchParams', 'FormData'],
    });
    return {
      async teardown(global) {
        await window.happyDOM.close();
        for (const key of keys) delete global[key];
        for (const [key, value] of originals) global[key] = value;
      },
    };
  },
} satisfies Environment;
