import { applyA11yPolicies } from "./a11yPolicies";
import { IOutlet, IRouter } from "./components/types";
import { config } from "./config";
import { matchRoutes } from "./matchRoutes";
import { sliceBasename } from "./normalizePathname";
import { raiseError } from "./raiseError";
import { showRouteContent } from "./showRouteContent";

/** router ごとの、最後に始まったナビゲーションの番号（追い越されたナビゲーションを見分ける） */
const latestNavigation = new WeakMap<IRouter, number>();

/**
 * ルートを適用する。返り値は committed — guard 拒否（GuardCancel）で中断された
 * 場合のみ false。呼び出し側はこれで commit 後の処理（フォールバック経路の
 * スクロール等）をゲートできる（docs/a11y-design.md §3-2 / D4）。
 *
 * `search` は現在 URL のクエリ（"?k=v" 形式または ""）。隠れた `window.location`
 * 読みにせず呼び出し元が明示供給する（docs/router-state-contract-design.md §3.6 —
 * テスト容易性と権威の明示のため）。
 */
export async function applyRoute(
  routerNode: IRouter,
  outlet: IOutlet,
  fullPath: string,
  lastPath: string,
  search: string = "",
  /** appended to the "No route matched" error (the router's first navigation: a missing basename) */
  hint: string = ""
): Promise<boolean> {
  const path = sliceBasename(fullPath, routerNode.basename);
  // このナビゲーションの番号。ガードを待つ間に次のナビゲーションが始まったら（読み込み中に別のリンク）、
  // ガード相の後で何もせずに降りる — 当てると、URL は後のナビゲーションのまま前のルートが画面に出た
  // （4.11 までは両方のルートが出た。docs/seam-apps.md、homeroom の取り込み）。クエリだけの
  // ナビゲーションも追い越す
  const navigation = (latestNavigation.get(routerNode) ?? 0) + 1;
  latestNavigation.set(routerNode, navigation);
  const superseded = (): boolean => latestNavigation.get(routerNode) !== navigation;

  // same-match 高速パス（docs/router-state-contract-design.md §4.4）。
  // guard はルートへの進入を守るものであり、クエリ変化は進入ではない —
  // matchRoutes / guard 相 / showRouteContent をスキップし、transition-runner にも
  // 渡さず（DOM mutation が無いのに arbiter へ空遷移を依頼しない）、a11y の
  // 再アナウンスもしない。search を commit し、§3.4 の規範で発火する
  // （この場合 search-changed のみが発火し得る）。
  if (routerNode.isSameMatch(path)) {
    routerNode.commitNavigation({
      params: routerNode.params,
      typedParams: routerNode.typedParams,
      routeName: routerNode.routeName,
      // guard 相を通らないので data も据え置き（同一性を保ち data-changed を発火させない）
      data: routerNode.data,
      search,
      path,
    });
    return true;
  }

  let matchResult = matchRoutes(routerNode, path);
  if (!matchResult) {
    if (routerNode.fallbackRoute) {
      matchResult = {
        routes: [routerNode.fallbackRoute],
        params: {},
        typedParams: {},
        path: path,
        lastPath: lastPath
      };
    } else {
      raiseError(`${config.tagNames.router} No route matched for path: ${path}${hint}`);
    }
  }
  matchResult.lastPath = lastPath;
  // guard 相の第 3 引数（IGuardContext.searchParams）が commit と同じクエリを読めるように供給する
  matchResult.search = search;
  const lastRoutes = outlet.lastRoutes;
  // guard 相を通ったら、中身を描く前に commit する（path-changed だけ描いた後）。中身の
  // バインディングが最初からこの遷移の params / data を読めるように（Router.commitNavigation）。
  // GuardCancel で中断された場合は commit しない（拒否されたパスでの発火を防ぐため）。
  // outlet.lastRoutes は変更相が当てたときに書き換える（遷移を待った後のここではない — 遷移の中で
  // 待つ間に次のナビゲーションが当てたルートを、前のナビゲーションが古い値で上書きする）
  const committed = await showRouteContent(routerNode, matchResult, lastRoutes, () => {
    // routeName は最深マッチの name。fallback 時は fallback ルートの name（D8）。
    routerNode.commitNavigation({
      params: matchResult.params,
      typedParams: matchResult.typedParams,
      routeName: matchResult.routes[matchResult.routes.length - 1]?.name ?? "",
      // guard 相（runGuardPhase）が集めたロード済みデータ。無ければ null に戻る
      data: matchResult.data ?? null,
      search,
      path,
    }, true);
  }, outlet, superseded);
  if (!committed) return false;
  routerNode.releasePath();
  // 遷移を待つ間に追い越された（戻るの直後の進む）: 変更は当たっているが、フォーカスとアナウンスは
  // 後のナビゲーションのもの
  if (superseded()) return true;
  // オプトインの focus/announce は commit 直後・mutate() の外で適用する（D3）。
  // 初回描画（lastRoutes が空）では動かない — ページロードはブラウザの担当で、
  // view-transition の「初回は包まない」と同じ判定・同じ理由（§3-5）。
  // guard 拒否は上の return false で既に抜けている（D4）。
  if (lastRoutes.length > 0) {
    applyA11yPolicies(routerNode, matchResult);
  }
  return true;
}
