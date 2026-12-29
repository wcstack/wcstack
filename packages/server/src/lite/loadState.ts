// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/loadState.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

import type { VolumeState } from '@wcstack/state/string';
import type { Prepared, Source } from './page';
import { isJson } from './page';

/** 描画ごとに違う URL にする番号 */
let loads = 0;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * 状態を読む（@wcstack/state の element.ts loadState と、@wcstack/server の moduleLoaders）。返すのは、この描画だけのもの:
 * モジュールは描画ごとに評価し直し、評価できないもの（`.ts`、書き換えられないもの）は、描画ごとに違う URL で import する。
 */
async function loadState({ from, src, code, file }: Source): Promise<Record<string, any>> {
  if (from.json !== null) return JSON.parse(from.json);
  if (src !== null && isJson(src)) {
    const response = await fetch(src.href);
    if (!response.ok) throw new Error(`[@wcstack/server] <wcs-state src="${from.src}"> failed to load: HTTP ${response.status}.`);
    return await response.json();
  }
  if (code?.module) {
    if (code.file !== null) return code.module.evaluate();
    try {
      return await code.module.evaluate();
    } catch (error) {
      throw new Error(`[@wcstack/server] Failed to evaluate the inline <script type="module"> of <wcs-state>: ${messageOf(error)}`, { cause: error });
    }
  }
  const url = new URL(file?.href ?? src?.href ?? dataUrl(from.inline!));
  if (url.protocol === 'file:') {
    // Bun はファイルのパスごとに 1 度しか読まないので、状態がリクエストの間で共有されてしまう
    if ('Bun' in globalThis) {
      throw new Error(`[@wcstack/server] ${url.pathname} cannot be evaluated for each render, and Bun imports a file once per process: write the state as a .js file with an \`export default\`.`);
    }
    url.searchParams.set('wcs-render', String(++loads));
  } else url.hash = String(++loads);
  const { default: state } = await import(/* @vite-ignore */ url.href) as { default?: Record<string, any> };
  return own(state ?? {});
}

/** ルートと volume の状態。volume の失敗はページを止めない: 描く所が知らせ、それ抜きで描く（ブラウザーと同じ） */
export async function loadStates({ root, volumes }: Prepared): Promise<{ state: Record<string, any>; volumes: VolumeState[] }> {
  const [state, ...loaded] = await Promise.all([
    loadState(root),
    ...volumes.map((v): Promise<VolumeState> => loadState(v).then((state) => ({ state }), (error: unknown) => ({ error }))),
  ]);
  return { state, volumes: loaded };
}

/** 状態の写し。import したモジュールはプロセスの終わりまで残るので、描画が書いた値はそこへ残さない */
const own = (state: Record<string, any>): Record<string, any> =>
  // （オブジェクトでない状態は、エンジンが断る）
  typeof state !== 'object' || Array.isArray(state) ? state : Object.create(Object.getPrototypeOf(state), Object.getOwnPropertyDescriptors(state));

const dataUrl = (source: string): string => `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;
