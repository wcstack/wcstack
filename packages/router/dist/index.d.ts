/**
 * Observation semantics of a `properties` entry.
 *
 *   "state"  — current value. A snapshot may cache it, and equality-based dedupe is safe.
 *   "event"  — occurrence. Repeated identical payloads are distinct occurrences; never dedupe.
 *   "handle" — live / opaque resource with its own lifecycle (e.g. MediaStream). Not
 *              snapshot-safe and not necessarily serializable; consumers need an explicit
 *              ref / callback surface rather than a value slot.
 */
type WcBindableSemantics = "state" | "event" | "handle";
interface IWcBindableProperty {
    readonly name: string;
    readonly event: string;
    readonly getter?: (event: Event) => any;
    /**
     * Optional, additive, forward-compatible. An absent value means **unspecified**, NOT
     * "state": a reader that finds no `semantics` MUST keep the behavior it had before this
     * field existed (deliver the update as-is; do not start deduping, caching or serializing
     * on assumption). Only an explicit value licenses a reader to change its handling.
     */
    readonly semantics?: WcBindableSemantics;
}
interface IWcBindableInput {
    readonly name: string;
    readonly attribute?: string;
    /**
     * Which side holds the input's value when a binding to it is established — meaningful only for an input also
     * declared in `properties` (a two-way member). `"source"` (the meaning of an absent field): the binding's source.
     * `"target"`: the element — it may already hold a value an application must not overwrite (one it loaded,
     * restored, or is producing). A binding applier that honors it does not apply the first evaluation while the
     * element's value is not `undefined`, and takes the element's value as the previous evaluation (writing it to the
     * source of a two-way binding); while it is `undefined`, it applies the first evaluation as for `"source"`.
     * Later evaluations are applied as usual. Proposed upstream as wc-bindable-protocol#67 (not part of the
     * specification yet: a reader that does not know it skips it).
     */
    readonly initial?: "target" | "source";
}
interface IWcBindableCommand {
    readonly name: string;
    readonly async?: boolean;
    /**
     * The declared members — entries of `properties` or of `inputs` — whose current value must be
     * truthy for the command to be carried out (wc-bindable 0.11, SPEC-extensions § The `requires`
     * hint). A declaration for tooling, documentation and diagnostics: the element still settles a
     * call made anyway as it documents, and an applier must not skip or drop a call because of it.
     * Do not list a member whose legitimate values include a falsy one (`0`, `""`, `false`), and
     * keep an input listed here readable.
     */
    readonly requires?: readonly string[];
}
interface IWcBindable {
    readonly protocol: "wc-bindable";
    /** Integer protocol version. All versions >= 1 are core-compatible. */
    readonly version: number;
    readonly properties: readonly IWcBindableProperty[];
    readonly inputs?: readonly IWcBindableInput[];
    readonly commands?: readonly IWcBindableCommand[];
}

interface ITagNames {
    readonly route: string;
    readonly router: string;
    readonly outlet: string;
    readonly layout: string;
    readonly layoutOutlet: string;
    readonly link: string;
    readonly head: string;
    readonly guardHandler: string;
}
interface IWritableTagNames {
    route?: string;
    router?: string;
    outlet?: string;
    layout?: string;
    layoutOutlet?: string;
    link?: string;
    head?: string;
    guardHandler?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
    readonly enableShadowRoot: boolean;
    readonly basenameFileExtensions: ReadonlyArray<string>;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
    enableShadowRoot?: boolean;
    basenameFileExtensions?: string[];
}
type BuiltinParamTypes = "int" | "float" | "bool" | "uuid" | "slug" | "isoDate" | "any";

/**
 * Initialize the router with optional configuration.
 * This is the main entry point for setting up the router.
 * @param config - Optional partial configuration to override defaults
 */
declare function bootstrapRouter(config?: Partial<IWritableConfig>, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Trusted Types (`require-trusted-types-for 'script'`) 対応。正本は docs/csp.md §7。
 *
 * router が HTML sink に流すのは `<wcs-layout>` のテンプレート、つまり **作者が書いた
 * マークアップ**（同一文書の `<template>` か `src` で取りに行くアプリの資産）であって、
 * ユーザー入力ではない。Lit がテンプレートリテラルにだけ policy を当てているのと同じ
 * 立て付けで、ここは identity policy で署名してよい層に当たる。
 *
 * policy 名は全 @wcstack パッケージで単一の `wcstack` に固定する。利用側の CSP に
 * 書く行を 1 本に固定できるほうが、パッケージごとに名前を分けて最小権限にするより
 * 導入摩擦が小さいため（署名対象がどれも作者制御の値なので、分割しても守るものが
 * 増えない）。生成結果はグローバルスロットで共有し、複数パッケージが同居しても
 * `createPolicy` は 1 回だけ走らせる — `trusted-types` ディレクティブがある場合、
 * `'allow-duplicates'` 無しの重複生成は例外になるため。
 *
 * **利用側が注入した policy はここでは優先しない。** 注入口は「信頼できない値に対する
 * sanitizer」として使われる想定で（fetch のレスポンス、state の値）、実際に案内している
 * 設定も DOMPurify である。作者が書いたレイアウトを sanitizer に通すと、既定でカスタム
 * 要素が除去されて `<wcs-link>` などがレイアウトから消える——例外も警告も無しに。
 * よってここは identity policy を優先し、**それを作れなかったときだけ**利用側 policy に
 * 落ちる（その場合は 1 度警告する）。
 */
interface IWcsTrustedTypesPolicy {
    createHTML?(input: string): unknown;
    createScriptURL?(input: string): unknown;
}
/** 利用側が policy を差し込むグローバルスロット（全 @wcstack パッケージ共通）。 */
declare const TRUSTED_TYPES_POLICY_SLOT: unique symbol;
/** 利用側が注入した policy。 */
declare function getTrustedTypesPolicy(): IWcsTrustedTypesPolicy | null;
/** 利用側 policy を設定する（`null` で解除）。 */
declare function setTrustedTypesPolicy(policy: IWcsTrustedTypesPolicy | null): void;

interface IRouteMatchResult {
    routes: IRoute[];
    params: Record<string, string>;
    typedParams: Record<string, any>;
    path: string;
    lastPath: string;
    /** 現在 URL のクエリ（"?k=v" 形式または ""）。applyRoute が commit 用に供給する */
    search?: string;
    /** guard 相で guard 関数が返したロード済みデータ（runGuardPhase が書く）。無ければ null */
    data?: GuardData | null;
}
/**
 * guard 判定関数の第 3 引数 — 進入先マッチのスナップショット。`<wcs-router>` が
 * commit 後に露出する観測面と同じ語彙（params / typedParams / searchParams / routeName）を
 * commit **前**に読める。frozen。
 */
interface IGuardContext {
    readonly params: Record<string, string>;
    readonly typedParams: Record<string, any>;
    readonly searchParams: Record<string, string>;
    readonly routeName: string;
}
/** guard 関数がオブジェクトを返したときの「ロード済みデータ」。`<wcs-router>.data` に載る */
type GuardData = Record<string, unknown>;
/**
 * guard 判定関数の返り値:
 * - `true` — 進入を許可
 * - オブジェクト — 進入を許可し、そのオブジェクトを `<wcs-router>.data` として commit する
 *   （ルートチェーンの複数 guard が返した場合は親→子の順で浅くマージ）
 * - 空でない文字列 — 進入を拒否し、その絶対パスへリダイレクト（動的リダイレクト先）
 * - `false` / それ以外の falsy — 進入を拒否し、`guard` 属性のパスへリダイレクト
 */
type GuardResult = boolean | string | GuardData | null | undefined;
type GuardHandler = (toPath: string, fromPath: string, context: IGuardContext) => GuardResult | Promise<GuardResult>;
interface _ILayout {
    readonly uuid: string;
    readonly enableShadowRoot: boolean;
    readonly name: string;
    loadTemplate(): Promise<HTMLTemplateElement>;
}
type ILayout = _ILayout & Pick<Element, 'childNodes'>;
type SegmentType = 'static' | 'param' | 'catch-all';
interface ISegmentInfo {
    type: SegmentType;
    segmentText: string;
    paramName: string | null;
    pattern: RegExp;
    isIndex?: boolean;
    paramType?: BuiltinParamTypes;
}
interface IRouteChildContainer {
    readonly routeChildNodes: IRoute[];
}
interface IRoute extends IRouteChildContainer {
    readonly routeParentNode: IRoute | null;
    readonly routerNode: IRouter;
    readonly path: string;
    readonly isRelative: boolean;
    readonly absolutePath: string;
    readonly uuid: string;
    readonly placeHolder: Comment;
    /**
     * ルートの内容の終わりの印（`@@wcs-route-end:<absolutePath>`。SSR の終了マーカーと同じ）。
     * showRoute が差し込んだ内容の後ろに置き、hideRoute は placeholder からここまでを持つ。
     */
    readonly endMarker: Comment;
    /** 隠している間の内容（範囲を移した DocumentFragment）。showRoute が戻す */
    held: DocumentFragment | null;
    readonly childNodeArray: Node[];
    readonly routes: IRoute[];
    readonly params: Record<string, string>;
    readonly typedParams: Record<string, any>;
    readonly paramNames: string[];
    readonly absoluteParamNames: string[];
    readonly weight: number;
    readonly absoluteWeight: number;
    readonly childIndex: number;
    readonly name: string;
    readonly fullpath: string;
    readonly segmentCount: number;
    readonly absoluteSegmentCount: number;
    readonly segmentInfos: ISegmentInfo[];
    readonly absoluteSegmentInfos: ISegmentInfo[];
    /**
     * guard を持つか（`guard` 属性、または `<wcs-guard-handler>`）。SSR の guard バリア判定に使う
     * （docs/ssr-router-design.md §2-4）
     */
    readonly hasGuard: boolean;
    guardHandler: GuardHandler;
    shouldChange(newParams: Record<string, string>): boolean;
    /** guard 相。拒否は GuardCancel を throw。許可時は guard 関数が返したデータ（無ければ null） */
    guardCheck(matchResult: IRouteMatchResult): Promise<GuardData | null>;
    initialize(routerNode: IRouter, parentRouteNode: IRoute | null): void;
    testAncestorNode(ancestorNode: IRoute): boolean;
    setParams(params: Record<string, string>, typedParams: Record<string, any>): void;
    clearParams(): void;
    notifyGuardHandlerLoadFailed(): void;
    /**
     * `<wcs-guard-handler>` を持つルートの guard を有効にする（`guard` 属性が無くても）。ハンドラの
     * 読み込みより前に呼ぶ — 最初のナビゲーションの guard 相がハンドラを待てるように（parse）
     */
    enableGuard(): void;
    /**
     * SSR ハイドレーションの採用: サーバー描画済みノード列を内容として引き取る
     * （docs/ssr-router-design.md §4）
     */
    adoptChildNodes(nodes: Node[], endMarker?: Comment): void;
}
/**
 * Router 観測面のコミット 1 回分（docs/router-state-contract-design.md §3.4）。
 */
interface IRouterCommit {
    params: Record<string, string>;
    typedParams: Record<string, any>;
    routeName: string;
    /** "?k=v" 形式または ""。パースは commit 側（Router）が行う */
    search: string;
    /** basename スライス後の path */
    path: string;
    /** guard 相で集めたロード済みデータ。省略・null は「このナビゲーションにデータ無し」= null に戻す */
    data?: GuardData | null;
}
interface IRouter extends IRouteChildContainer {
    readonly basename: string;
    readonly outlet: IOutlet;
    readonly template: HTMLTemplateElement;
    fallbackRoute: IRoute | null;
    path: string;
    /** 現在マッチのマージ済み param（文字列・frozen）。fallback・初期化前は {} */
    readonly params: Record<string, string>;
    /** 同上の型変換済み値（frozen） */
    readonly typedParams: Record<string, any>;
    /** 現在 URL のクエリ（Record・last-wins・frozen）。クエリ無しは {} */
    readonly searchParams: Record<string, string>;
    /** 最深マッチルートの name 属性値。fallback 時は fallback ルートの name */
    readonly routeName: string;
    /**
     * 現在マッチの guard 関数が返したロード済みデータ。guard がオブジェクトを返さなかった
     * ナビゲーションでは null。same-match（クエリのみの遷移）では前の値を保つ
     */
    readonly data: GuardData | null;
    navigate(path: string): Promise<void>;
    /** navigateUrl（push）の対になる replace 遷移（§4.2） */
    replace(path: string): Promise<void>;
    /** guard のリダイレクト（replace）。すでに通したナビゲーションの続きなので、leaveHold は止めない */
    guardRedirect(path: string): Promise<void>;
    /**
     * 初期化（最初のルート適用と navigate リスナの登録）が終わると決着する。guard のリダイレクトは
     * これを待つ — 初期化中の遷移はリスナに捕まらず、文書ごとの読み込みになるため
     */
    readonly connectedCallbackPromise: Promise<void>;
    /**
     * same-match 判定（§4.4）。比較は basename スライス後の path 同士。
     * 最初の成功 commit より前は常に false（初回ガード）。
     */
    isSameMatch(path: string): boolean;
    /**
     * 観測面のコミットと発火（§3.4）。全内部値を先にコミットし、その後で
     * data → params → route-name → search → path の順に変化したものだけ発火する。
     * `holdPath` なら path だけ発火を保留し、`releasePath()` で発火する — ルートの中身を
     * 描く前に出力を渡し、描いた後で「遷移完了」を知らせるため（applyRoute）。
     */
    commitNavigation(commit: IRouterCommit, holdPath?: boolean): void;
    /** `commitNavigation(…, true)` で保留した path-changed を発火する（保留が無ければ何もしない） */
    releasePath(): void;
    /** `announce=` 用 live region。未生成なら null（docs/a11y-design.md §3-4） */
    readonly a11yRegion: HTMLElement | null;
    /**
     * `<wcs-router focus=...>` の正規化済みポリシー。有効値以外（属性なし・空文字・
     * 未知値）はすべて null — 判定箇所ごとに生文字列の解釈が割れないよう、
     * 解釈はこの getter の 1 箇所に閉じる（docs/a11y-design.md §3-5）。
     */
    readonly focusPolicy: "heading" | null;
    /** `<wcs-router announce=...>` の正規化済みポリシー（focusPolicy と同じ規範） */
    readonly announcePolicy: "title" | null;
}
interface IOutlet {
    routesNode: IRouter;
    readonly rootNode: HTMLElement | ShadowRoot;
    lastRoutes: IRoute[];
}
interface ILayoutOutlet {
    layout: ILayout;
    readonly name: string;
    assignParams(params: Record<string, any>): void;
}
interface ILink {
    readonly uuid: string;
    readonly router: IRouter;
    readonly anchorElement: HTMLAnchorElement | null;
}

/**
 * AppRoutes - Root component for @wcstack/router
 *
 * Container element that manages route definitions and navigation.
 */
declare class Router extends HTMLElement implements IRouter {
    /**
     * @wcstack/server の待機プロトコル（docs/ssr-router-design.md §3.2）。
     * renderToString はこのフラグを持つ要素の connectedCallbackPromise を待って
     * からシリアライズする — 初期ルート適用の完了がサーバー出力に反映される。
     */
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _outlet;
    private _template;
    private _routeChildNodes;
    private _basename;
    private _path;
    private _initialized;
    private _fallbackRoute;
    private _listeningPopState;
    private _listeningNavigate;
    private _listeningClick;
    private _navigateUrl;
    private _replaceUrl;
    private _disconnectedDuringInit;
    private _initializing;
    private _a11yRegion;
    private _params;
    private _typedParams;
    private _searchParams;
    private _routeName;
    private _data;
    /** 最初の成功 commit を通過したか（§4.4 の初回ガード） */
    private _hasCommitted;
    /** commitNavigation(…, true) が path-changed の発火を保留している（releasePath で発火） */
    private _pathHeld;
    /** 自分の navigate() / replace() が離脱の確認を済ませて navigation.navigate() を呼んでいる間 */
    private _leaveChecked;
    /** 離脱が確認された: 次の commit まで（その遷移の guard のリダイレクトで聞き直さない） */
    private _leaveConfirmed;
    /** ページを離れるナビゲーションが確認された: beforeunload で二度聞かない（次のタスクで戻す） */
    private _unloadConfirmed;
    /** leaveHold が止めているナビゲーション（leaving はその path）。止めていなければ null */
    private _held;
    /** proceed() が始めたナビゲーション: 次の commit まで止めない（その遷移の guard のリダイレクトも） */
    private _proceeding;
    /** 取り消せなかった戻る / 進むを、止めた項目へ戻している: その項目の key（戻る遷移は描き直さない） */
    private _revertingTo;
    /** guardRedirect() が replace() を呼んでいる間（_performNavigation が同期の頭で読む） */
    private _redirecting;
    private _listeningUnload;
    private _connectedCallbackPromise;
    private _resolveConnectedCallback;
    private _rejectConnectedCallback;
    constructor();
    get connectedCallbackPromise(): Promise<void>;
    get a11yRegion(): HTMLElement | null;
    /**
     * `focus=` / `announce=` は有効値の union へ正規化して露出する。空文字やタイポは
     * 「ポリシーなし」= null — intercept の focusReset 決定（_onNavigateFunc）と
     * applyA11yPolicies の適用判定が同じ値を見るため、「manual だけ渡して実フォーカス
     * 移動が無い」不整合が構造的に起きない（docs/a11y-design.md §3-5）。
     */
    get focusPolicy(): "heading" | null;
    get announcePolicy(): "title" | null;
    /**
     * `announce=` 用 live region を <wcs-router> 直下に空のまま用意する
     * （docs/a11y-design.md §3-4）。
     * - 告知より**前**から DOM に居ないと SR に読まれないため、announce 時の
     *   遅延生成はできない。
     * - outlet 配下はナビゲーションごとに破棄され、オプトインで shadow root にも
     *   なる。document.body 直下は router の寿命を超えて漏れ、マルチ router で
     *   競合する。よって配置は <wcs-router> 直下の一択。
     * - display:none は live region を殺すため、sr-only クリップで隠す。
     */
    private _ensureA11yRegion;
    /**
     * Normalize a URL pathname to a route path.
     * 共通実装は normalizePathname.ts を参照（Link との挙動整合のため）。
     */
    private _normalizePathname;
    /**
     * Normalize basename.
     * 共通実装は normalizePathname.ts を参照。
     */
    private _normalizeBasename;
    private _joinInternalPath;
    private _notifyLocationChange;
    private _getBasename;
    get basename(): string;
    set basename(value: string | null | undefined);
    get leaveConfirm(): string | null;
    set leaveConfirm(value: string | boolean | null | undefined);
    get leaveHold(): boolean;
    set leaveHold(value: boolean | null | undefined);
    /** leaveHold が止めているナビゲーションの行き先（navigate() が受ける形）。止めていなければ null */
    get leaving(): string | null;
    private _setHeld;
    /**
     * 止めるか: leaveHold が真で、最初の表示の後、proceed() の遷移でなく、別のルートへ出るもの。今の URL と同じ
     * パスへのもの（クエリだけ）は止めない — 前のナビゲーションの guard を待つ間は、URL は進み、ルートはまだ前の
     * もの（全数テストの [link(/g), hold, query]）。
     */
    private _shouldHold;
    /** leaving に出す形: basename の下のパス + クエリ + フラグメント（navigate() にそのまま渡せる） */
    private _leavingPath;
    /**
     * 止めたナビゲーションを行う（leaving への「行く」）。同じ種類で: リンク・navigate() は push、replace() /
     * replaceUrl は replace、戻る / 進むはその項目へ辿り直す。leaveHold のままでも止めない（その遷移の guard の
     * リダイレクトも）。止めていなければ何もしない。
     */
    proceed(): Promise<void>;
    /** 止めたナビゲーションを捨てる（leaving への「留まる」）。URL も画面も今のまま */
    stay(): void;
    private _onBeforeUnload;
    /** beforeunload は leaveConfirm がある間だけ聞く（リスナーがあるだけで bfcache を外すブラウザがある） */
    private _syncBeforeUnload;
    /**
     * 別のルートへ出る前の確認。断られたら false。leaveConfirm が無い・最初の表示の前・同じルート
     * （クエリだけの遷移）・確認済みの遷移の続き（guard のリダイレクト）では聞かない。
     */
    private _confirmLeave;
    /**
     * ページを離れるナビゲーション（どの router も受けない）の確認。leaveConfirm の文言で聞き、断られたら
     * 取り消す。受け入れたら、そのナビゲーションの beforeunload で二度聞かない（Chromium では navigate の
     * 直後、次のタスクより前に来る。遅れて来るブラウザでは二度聞くだけ）。取り消せないもの（別の文書への
     * 戻る / 進む）と最初の表示の前は聞かない — beforeunload の側に任せる。
     */
    private _confirmUnload;
    /** 同じ文書の別の router が受ける URL か（マルチ Router: そちらの遷移はページを離れない） */
    private _ownedByAnotherRouter;
    private _getOutlet;
    private _getTemplate;
    get outlet(): IOutlet;
    get template(): HTMLTemplateElement;
    get routeChildNodes(): IRoute[];
    get path(): string;
    /**
     * applyRoute 内で設定される値です。
     */
    set path(value: string);
    get params(): Record<string, string>;
    get typedParams(): Record<string, any>;
    get searchParams(): Record<string, string>;
    get routeName(): string;
    get data(): GuardData | null;
    /**
     * same-match 判定（docs/router-state-contract-design.md §4.4）。
     *
     * 比較は **basename スライス後の path 同士**（`_path` はスライス後で保存済み）。
     * 判定が必要な地点は 2 箇所 — `_onNavigateFunc` の intercept オプション決定時と
     * `applyRoute` の入口分岐 — で、両方がこの単一実装を呼ぶ。
     *
     * 初回ガード: 最初の成功 commit より前には適用しない。初期 `_path = ""` が
     * 正規化後パス（常に `/` 始まり）と一致しないため偶然安全だが、
     * normalizePathname の実装詳細に依存させず規範として明示する。
     */
    isSameMatch(path: string): boolean;
    /**
     * 観測面のコミットと発火（docs/router-state-contract-design.md §3.4）。
     *
     * 全内部値を先にコミットし、その後で初めてイベントを発火する — どのイベントの
     * リスナーから要素プロパティを読んでも、遷移後スナップショットの一貫した値が
     * 見える。発火順序は data → params → route-name → search → path。`data` を
     * 先頭に置くのは、params のリスナーがロード済みデータを読めるようにするため。
     * `path` を最後に置くのは、既存例で `path` が「ナビゲーション完了」の信号として
     * 使われているため。各イベントは変化した commit のみ発火する。
     *
     * `holdPath` は path-changed だけを `releasePath()` まで保留する。applyRoute はルートの中身を
     * 描く前にこれで commit する — 中身のバインディング（state）が、その遷移の params / data を
     * 最初から読めるように。保留しないと、中身は前のルートの値で一度評価され、getter や
     * フィルタが例外を出しうる（docs/seam-apps.md、router-auth）。path は中身を描いた後に発火し、
     * 「ナビゲーション完了」の意味を保つ。
     */
    commitNavigation(commit: IRouterCommit, holdPath?: boolean): void;
    releasePath(): void;
    private _firePathChanged;
    get fallbackRoute(): IRoute | null;
    /**
     * Routeのfallback属性がある場合にそのルートを設定します。
     */
    set fallbackRoute(value: IRoute | null);
    get navigateUrl(): string | null;
    set navigateUrl(value: string | null);
    get replaceUrl(): string | null;
    /**
     * navigateUrl と完全同型の null-idle transient（docs/router-state-contract-design.md §4.2）。
     * null は待機・書き込みで replace() を起動・完了で自己リセットして
     * `wcs-router:replace-url-changed`（detail: null）を発火する。
     */
    set replaceUrl(value: string | null);
    navigate(path: string): Promise<void>;
    /**
     * navigateUrl（push）の対になる replace 遷移（docs/router-state-contract-design.md §4.2）。
     * Navigation API では `navigation.navigate(url, { history: "replace" })`、
     * フォールバックでは `history.replaceState` + applyRoute + 通知。
     */
    replace(path: string): Promise<void>;
    /**
     * guard のリダイレクト（showRouteContent）。replace() と同じだが、すでに通したナビゲーションの続きなので
     * leaveHold は止めない — 止めると URL だけが guard のルートに進み、画面は前のまま残る。replace() を通すのは、
     * それを差し替えたテストがそのまま効くように。
     */
    guardRedirect(path: string): Promise<void>;
    private _performNavigation;
    /**
     * basename 配下の URL かどうかを判定する。
     * basename が空の場合はすべての URL にマッチする。
     */
    private _isOwnPath;
    /** 今のページ（URL）がこの router の basename の下か — ページの中の移動を受け持つのはこの router */
    private _ownsCurrentPage;
    /**
     * 素のフラグメントへのリンク（`href="#main"`）の navigate イベント: ページの中の移動であり、どの router の
     * ルートの遷移でもない（docs/seam-apps.md、city-library）。今のページを受け持つ router だけが動く:
     * ブラウザが今のページのフラグメントへ移すもの（`<base>` が無い、今のページを指す）はそのまま通して
     * フォーカスだけ移し、`<base>` が別のページへ解決したもの（`/#main`）は取り消して、今のページの
     * そのフラグメントへ移し直す。
     */
    private _onFragmentLinkNavigate;
    private _onNavigateFunc;
    private _onNavigate;
    private _onPopState;
    /**
     * 素のフラグメントへのリンクを click で拾う — navigate イベントでリンクが分からないブラウザ（Navigation API
     * が無い、NavigateEvent に sourceElement が無い）の経路。navigate イベントの経路と同じく、今のページの
     * そのフラグメントへ移す（docs/seam-apps.md、city-library）。修飾キー・中ボタン・`download`・別の
     * ウィンドウで開くリンク・ページが取り消したクリックはブラウザに任せる。window で聞くので、ページ自身の
     * click リスナーはこれより先に走る。
     */
    private _onClick;
    private _initialize;
    /**
     * サーバー描画済み outlet の採用（docs/ssr-router-design.md §4）。
     *
     * 検証（一意な absolutePath・マーカーの整合・現在 URL のマッチとの一致）を
     * **すべて DOM 変更の前に**行い、途中で断念しても半採用状態を残さない。
     * 成立すれば DOM 変更ゼロで「すでにナビゲート済み」の状態を確立する —
     * state がハイドレートしたバインディングは採用ノード上で生きたままになる。
     *
     * @returns 採用が成立した場合 true。false は呼び出し側（_initialize）が
     *          サーバー DOM を破棄して従来描画にフォールバックする。
     */
    private _hydrateFromSsr;
    /**
     * SSR モードの初期ルート描画（docs/ssr-router-design.md §3.2）。
     * 初回描画は transition arbiter に渡らない既存規則（showRouteContent）により
     * 常に同期適用される。navigate / popstate リスナ・a11y region・
     * `wcs:navigate` 通知はサーバーでは不要（connectedCallback 側で登録しない）。
     */
    private _renderForSsr;
    /**
     * 初期表示ルートの内容を binder プロトコルへ差し出す。SSR 描画（_renderForSsr）と
     * ハイドレーション不能時の描き直し（state が先にハイドレートを終えている可能性が
     * ある）の両方から呼ぶ。bind() は冪等なので余分に差し出しても壊れない。
     */
    private _offerInitialContentToBinder;
    /** ルートツリー全体（ネスト含む）への走査 */
    private _forEachRoute;
    connectedCallback(): Promise<void>;
    disconnectedCallback(): void;
}

declare class Route extends HTMLElement implements IRoute {
    private _core;
    private _routeParentNode;
    private _routeChildNodes;
    private _routerNode;
    private _uuid;
    private _placeHolder;
    private _childNodeArray;
    private _endMarker;
    /** 隠している間の内容（IRoute.held） */
    held: DocumentFragment | null;
    private _childIndex;
    private _initialized;
    private _routes;
    constructor();
    get routeParentNode(): IRoute | null;
    get routeChildNodes(): IRoute[];
    get routerNode(): IRouter;
    get uuid(): string;
    get placeHolder(): Comment;
    /** ルートの内容の終わり（IRoute.endMarker。文面は SSR の終了マーカーと同じ） */
    get endMarker(): Comment;
    get childNodeArray(): Node[];
    /**
     * SSR ハイドレーションの採用（docs/ssr-router-design.md §4）。
     * サーバー描画済みの DOM ノード列をこのルートの内容として引き取る。
     * 以後の hideRoute / showRoute は採用ノードに対して従来どおり動く。
     * template 由来の fresh クローン（自身の childNodes）は不要になるため破棄する。
     * `endMarker`（サーバーの終了マーカー）は、以後このルートの範囲の終わりになる。
     */
    adoptChildNodes(nodes: Node[], endMarker?: Comment): void;
    get routes(): IRoute[];
    get childIndex(): number;
    get path(): string;
    get name(): string;
    get isRelative(): boolean;
    get absolutePath(): string;
    get segmentInfos(): ISegmentInfo[];
    get absoluteSegmentInfos(): ISegmentInfo[];
    get params(): Record<string, string>;
    get typedParams(): Record<string, any>;
    get paramNames(): string[];
    get absoluteParamNames(): string[];
    get weight(): number;
    get absoluteWeight(): number;
    get segmentCount(): number;
    get absoluteSegmentCount(): number;
    get fullpath(): string;
    get hasGuard(): boolean;
    get guardHandler(): GuardHandler;
    set guardHandler(value: GuardHandler);
    setParams(params: Record<string, string>, typedParams: Record<string, any>): void;
    clearParams(): void;
    shouldChange(newParams: Record<string, string>): boolean;
    guardCheck(matchResult: IRouteMatchResult): Promise<GuardData | null>;
    notifyGuardHandlerLoadFailed(): void;
    enableGuard(): void;
    /**
     * Shell（Route）の routeParentNode を辿って祖先関係を判定する。
     *
     * 責務の分担:
     * - Route（このクラス）は DOM ツリー上の親子関係（routeParentNode）を管理する。
     * - RouteCore はパスやパラメータといった論理的な親子関係（parentCore）を管理する。
     * DOM ツリーは Shell 層、論理ツリーは Core 層という分離のため、両者を独立に保持する。
     */
    testAncestorNode(ancestorNode: IRoute): boolean;
    initialize(routerNode: IRouter, routeParentNode: IRoute | null): void;
}

interface RouteParseOptions {
    isIndex?: boolean;
    isFallback?: boolean;
    hasGuard?: boolean;
    guardFallback?: string | null;
    name?: string;
}
/**
 * NOTE: RouteCore / Route は `static wcBindable` を**宣言しない**
 * （docs/router-state-contract-design.md §5.1 / D2）。
 *
 * `<wcs-route>` は parse 時に clone された detached コントローラであり、live DOM に
 * 入るのは placeholder コメントとスタンプされた子ノードだけ。data-wcs は live DOM
 * 上の属性走査で結線する仕組みなので、宣言しても構造的に到達不能な「果たせない
 * 約束」になる。params / typedParams / routeName の観測面は live DOM に居る
 * `<wcs-router>` に集約した（Router.wcBindable）。
 *
 * `wcs-route:params-changed` / `wcs-route:active-changed` の dispatch は存置する —
 * RouteCore は EventTarget であり、Core 直接消費（signals の正式推奨形）と
 * ユニットテストの観測面として生きている。
 */
declare class RouteCore extends EventTarget {
    private _target;
    private _parentCore;
    private _path;
    private _name;
    private _isFallbackRoute;
    private _segmentInfos;
    private _absoluteSegmentInfos;
    private _paramNames;
    private _absoluteParamNames;
    private _weight;
    private _absoluteWeight;
    private _segmentCount;
    private _params;
    private _typedParams;
    private _active;
    private _hasGuard;
    private _guardHandler;
    private _guardFallbackPath;
    private _waitForSetGuardHandler;
    private _resolveSetGuardHandler;
    private _guardHandlerLoadFailed;
    constructor(target?: EventTarget);
    get parentCore(): RouteCore | null;
    set parentCore(value: RouteCore | null);
    get path(): string;
    get name(): string;
    get isFallbackRoute(): boolean;
    get isRelative(): boolean;
    get segmentInfos(): ISegmentInfo[];
    private _checkParentCore;
    get absolutePath(): string;
    get absoluteSegmentInfos(): ISegmentInfo[];
    get params(): Record<string, string>;
    get typedParams(): Record<string, any>;
    get active(): boolean;
    get paramNames(): string[];
    get absoluteParamNames(): string[];
    get weight(): number;
    get absoluteWeight(): number;
    get segmentCount(): number;
    get absoluteSegmentCount(): number;
    parsePath(path: string, options?: RouteParseOptions): void;
    /**
     * guard を有効にする: guard 相がハンドラの設定を待つようにする。`guard` 属性（parsePath）と
     * `<wcs-guard-handler>`（parse）のどちらからも呼ばれる。リダイレクト先の既定は '/'。
     */
    enableGuard(): void;
    setParams(params: Record<string, string>, typedParams: Record<string, any>): void;
    clearParams(): void;
    shouldChange(newParams: Record<string, string>): boolean;
    /**
     * guard 属性の有無（parsePath の options.hasGuard）。SSR の guard バリア
     * — guard 付きルートはサーバーで描かない（docs/ssr-router-design.md §2-4）—
     * がハンドラのロードを待たずに判定するために使う。
     */
    get hasGuard(): boolean;
    get guardHandler(): GuardHandler;
    set guardHandler(value: GuardHandler);
    /**
     * Guardハンドラのロードに失敗したことを通知し、guardCheck の待ちを解除する。
     * 解除後の guardCheck は guardHandler が未設定のため fallback パスへリダイレクトする。
     */
    notifyGuardHandlerLoadFailed(): void;
    /**
     * guard 相（components/types.ts の GuardResult を参照）。
     * - 空でない文字列 → その絶対パスへ動的リダイレクト（`guard` 属性より優先）
     * - falsy（false / undefined / null / ""）→ `guard` 属性のパスへ
     * - オブジェクト → 許可し、ロード済みデータとして返す（runGuardPhase が集約）
     * - true → 許可（データ無し = null）
     * - 例外・reject → falsy と同じく `guard` 属性のパスへ（5.0 から。読み込めなかったガードと同じく閉じる側に倒す。
     *   それまでは遷移ごと失敗し、URL だけ変わって前の画面が残った — #1010）。報告は runGuardPhase
     */
    guardCheck(matchResult: IRouteMatchResult): Promise<GuardData | null>;
}

declare const VERSION: string;

declare class Outlet extends HTMLElement implements IOutlet {
    private _routesNode;
    private _lastRoutes;
    private _initialized;
    constructor();
    get routesNode(): IRouter;
    set routesNode(value: IRouter);
    get rootNode(): HTMLElement | ShadowRoot;
    get lastRoutes(): IRoute[];
    set lastRoutes(value: IRoute[]);
    /**
     * shadowRoot 有効化判定。Layout と挙動を揃え、属性で個別オーバーライド可能にする。
     * - `enable-shadow-root` 属性あり → true
     * - `disable-shadow-root` 属性あり → false
     * - いずれもなし → config.enableShadowRoot を尊重
     */
    private _resolveEnableShadowRoot;
    private _initialize;
    connectedCallback(): void;
    /**
     * Outlet が disconnect された際の状態クリーンアップ。
     *
     * `_lastRoutes` をクリアすることで、再接続後の applyRoute における diff
     * （既に show 済みのルートは show を skip する判定）が、切断中に外部から
     * 操作された DOM と整合しなくなる事故を防ぐ。
     *
     * 仕様前提として Outlet は Router と一体運用される（Router が `_getOutlet()` で
     * 自身の兄弟に Outlet を配置・参照する）。それでも単独で再接続される
     * エッジケースに備える防衛的措置として `_lastRoutes` のみクリアする。
     * `_initialized` と shadowRoot は維持し、再 attachShadow による
     * InvalidStateError を回避する。
     */
    disconnectedCallback(): void;
}

declare class Layout extends HTMLElement implements ILayout {
    private _uuid;
    constructor();
    private _loadTemplateFromSource;
    private _loadTemplateFromDocument;
    loadTemplate(): Promise<HTMLTemplateElement>;
    get uuid(): string;
    get enableShadowRoot(): boolean;
    get name(): string;
}

declare class LayoutOutlet extends HTMLElement implements ILayoutOutlet {
    /**
     * readiness プロトコルの「接続の後に始めた仕事」: `src` のレイアウトの読み込み。サーバーはこれを待ってから
     * 直列化する（@wcstack/server の README「Custom Element Waiting」）。以前は待たず、outlet は空のまま出力された。
     * 読み込みの失敗は待ち終わりで、outlet は空のまま。
     */
    static hasPendingPromise: boolean;
    private _pending;
    private _layout;
    private _initialized;
    private _initializing;
    private _disconnectedDuringInit;
    private _layoutChildNodes;
    constructor();
    get layout(): ILayout;
    set layout(value: ILayout);
    get name(): string;
    /** 実行中のレイアウトの読み込みと配置。無ければ null */
    get pendingPromise(): Promise<void> | null;
    private _initialize;
    connectedCallback(): Promise<void>;
    disconnectedCallback(): void;
    assignParams(params: Record<string, any>): void;
}

declare class Link extends HTMLElement implements ILink {
    static get observedAttributes(): string[];
    private _childNodeArray;
    private _uuid;
    private _path;
    private _router;
    private _anchorElement;
    private _initialized;
    private _onClick?;
    private _href;
    constructor();
    get uuid(): string;
    /**
     * The destination, as a property: it writes the `to` attribute (`null` removes it, `undefined` puts back what
     * the markup had). A binding that writes the property — `data-wcs="to: .href"` in place of `attr.to:` — left an
     * own property on the element that nothing read: the `<a>` had no `href`, and nothing said so
     * (docs/seam-apps.md, town-archive).
     */
    get to(): string;
    set to(value: string | null | undefined);
    /**
     * Not the destination: `to` is. Kept as it was written, so that a link given `href` in place of `to`
     * (`data-wcs="href: .detailUrl"`, the way an `<a>` is written) can say so — its `<a>` had no `href`, a click did
     * nothing, and nothing said why (issue #1006, the recipe app a person wrote).
     */
    get href(): unknown;
    set href(value: unknown);
    /** Warns once per page about a link in the page that has an `href` and, once its bindings are applied, no `to`. */
    private _checkHref;
    /**
     * 最寄りの Router を返す。
     *
     * 注意: この getter は DOM 走査で Router を探すため、
     * Router がまだ upgrade されていない場合は HTMLElement として返る可能性がある。
     * 通常は registerComponents() で Router を Link より先に upgrade することを推奨する。
     */
    get router(): Router;
    private _findRouter;
    private _initialize;
    /**
     * URL pathname を正規化する。Router と共通実装を使うことで
     * basenameFileExtensions の取り扱いを揃え、active 判定の取りこぼしを防ぐ。
     */
    private _normalizePathname;
    private _joinInternalPath;
    /**
     * router が扱う内部ターゲットか。`/` 始まりに加え、`?` 始まり（クエリのみ遷移 —
     * docs/router-state-contract-design.md §4.1）も内部ターゲットとして受理する。
     */
    private _isInternalTarget;
    private _setAnchorHref;
    connectedCallback(): void;
    /**
     * a `to` (or an `href`) assigned before the element was defined (state loaded before the router) is an own property that
     * hides the accessor: take it in through the setter
     */
    private _adoptOwnTo;
    /**
     * サーバーが生成した目印付き anchor（直後の兄弟）。クライアントの採用対象
     */
    private _findSsrAnchor;
    private _connect;
    disconnectedCallback(): void;
    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void;
    private _updateActiveState;
    get anchorElement(): HTMLAnchorElement | null;
}

declare class Head extends HTMLElement {
    private _initialized;
    private _childElementArray;
    constructor();
    private _initialize;
    connectedCallback(): void;
    disconnectedCallback(): void;
    get childElementArray(): Element[];
    /**
     * head へ入れる子のクローン。束縛を持つ子は、束ねたクローンを使い回す（boundClones）
     */
    private _cloneOf;
    /**
     * 要素の一意キーを生成（WeakMap でキャッシュ）
     */
    private _getKey;
    /**
     * 要素の一意キーを計算（実体）
     */
    private _computeKey;
    /**
     * head 内の要素を key で引ける Map を構築する。
     * `_reapplyHead` のループ前に一度だけ呼び出し、O(N) lookup に置き換えるためのヘルパ。
     *
     * 設計仕様: 同一 key の要素が複数 `document.head` 内に存在する場合は **first-wins**
     * （DOM 順で最初の要素のみ採用）。これは `_captureInitialHead` および
     * `HeadState.initial` の挙動とも整合する。
     * 重複は基本的にユーザーの記述ミスだが、_getKey の粒度（href/name 等の主要属性のみ）に
     * よる「論理的重複」もあり得るため、サイレントに first-wins とする。
     * 厳密な重複検出が必要な場合は呼び出し側で行う。
     */
    private _buildHeadElementMap;
    /**
     * 初期の<head>状態をキャプチャ
     * document.head内の全ての要素をスキャンして保存する
     */
    private _captureInitialHead;
    /**
     * スタック全体からheadを再構築
     * 後のHeadが優先される（上書き）
     */
    private _reapplyHead;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-router": Router;
        "wcs-route": Route;
        "wcs-outlet": Outlet;
        "wcs-layout": Layout;
        "wcs-layout-outlet": LayoutOutlet;
        "wcs-link": Link;
        "wcs-head": Head;
    }
}

export { Route, RouteCore, Router, TRUSTED_TYPES_POLICY_SLOT, VERSION, bootstrapRouter, getConfig, getTrustedTypesPolicy, setTrustedTypesPolicy };
export type { IWcsTrustedTypesPolicy, IWritableConfig, IWritableTagNames, RouteParseOptions };
