// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/plan.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

import { compilePage, type CompiledPage, type PageElements, type ParseContent, type ParsedNode, type Reason, type StringElements } from '@wcstack/state/string';
import type { Recent } from './recent';
import { VERSION } from '../version';

/** 1 つのリクエストのための、ページの描き方 */
export interface Plan {
  /** 各パッケージの `prepare` が、このリクエストについて読んだもの */
  requests: unknown[];
  /** `prepare` が、描けないと言った理由 */
  unread: Reason[];
  compile(mustache: boolean): CompiledPage;
}

/** 解析したページ（`root`）を、このリクエストで描く要素とともに読む。作った描き方は `compiled` が覚える */
export function planPage(
  root: ParsedNode, parseContent: ParseContent | null, compiled: Recent<CompiledPage>, { elements = [], url, baseHref }: { elements?: readonly StringElements[]; url?: string; baseHref?: string },
): Plan {
  const request = { url: url === undefined ? null : new URL(url), baseHref: baseHref ?? null };
  const unread: Reason[] = [];
  const prepared = elements.map((given) => {
    accept(given);
    try {
      return given.prepare?.(root, request) ?? NOTHING;
    } catch (error) {
      unread.push({ message: (error as Error).message, line: null, column: null });
      return null;
    }
  });
  // 読めなかったパッケージの要素は、ここでは描かない（理由が 1 つはあるので、このページは出ない）
  const read = elements.flatMap((given, i): PageElements[] => (prepared[i] === null ? [] : [{ elements: given, reading: prepared[i].reading }]));
  const key = elements.map((given, i) => [given.package, prepared[i]?.key ?? null]);
  return {
    requests: prepared.map((p) => p?.request),
    unread,
    compile: (mustache) => compiled(JSON.stringify([mustache, key]), () => compilePage(root, parseContent, read, mustache)),
  };
}

const NOTHING = { key: '', reading: undefined, request: undefined };
/** 版の major.minor */
export const line = (version: string): string => version.split('.', 2).join('.');

/** 要素の約束は公開の API ではなく、版とともに変わる。同じ版（major.minor）のものだけを受け取る */
function accept(given: StringElements): void {
  if (given?.protocol !== 'wcstack-string-elements') {
    throw new TypeError('[@wcstack/server] "elements" takes what @wcstack/fetch/server-lite and @wcstack/router/server-lite export (fetchElements, routerElements).');
  }
  if (line(given.release) !== line(VERSION)) {
    throw new Error(`[@wcstack/server] ${given.package} is ${given.release} and @wcstack/server is ${VERSION}: install the same version of both.`);
  }
}
