import { parse } from "../parse.js";
import { createOutlet } from "./Outlet.js";
import { warnMisplacedOutlet } from "../misplacedOutletWarning.js";
import { config } from "../config.js";
import { raiseError } from "../raiseError.js";
import { GuardData, ILink, IOutlet, IRoute, IRouteChildContainer, IRouteMatchResult, IRouter, IRouterCommit } from "./types.js";
import { IWcBindable } from "../types.js";
import { applyRoute } from "../applyRoute.js";
import { getNavigation } from "../Navigation.js";
import { matchRoutes } from "../matchRoutes.js";
import { normalizeBasename, normalizePathname, sliceBasename } from "../normalizePathname.js";
import { parseSearchParams, shallowEqualRecords } from "../searchParams.js";
import { splitUrlTarget, effectiveSearch } from "../splitUrlTarget.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";
import { isAbortError } from "../isAbortError.js";
import { bindSubtree, getBinder } from "../protocol/binder.js";
import { inSsr } from "../inSsr.js";
import { runGuardPhase } from "../showRouteContent.js";
import {
  focusFragmentTarget,
  fragmentHref,
  isCurrentPage,
  navigateEventHasSource,
  navigateToFragment,
  opensInThisWindow,
} from "../fragmentLink.js";
import { ROUTE_RANGE } from "../routeRange.js";
import { assignRouteParams } from "../showRoute.js";
import {
  ROUTE_END_PREFIX,
  ROUTE_PH_PREFIX,
  ROUTE_START_PREFIX,
  SSR_OUTLET_ATTR,
} from "../ssrMarkers.js";

interface NavigateEventLike {
  canIntercept: boolean;
  /** ページ側のリスナーが preventDefault() した（mock では欠け得る） */
  defaultPrevented?: boolean;
  /** 取り消せるか（戻る・進むでは false のことがある）。mock では欠け得る */
  cancelable?: boolean;
  preventDefault?: () => void;
  hashChange: boolean;
  downloadRequest: string | null;
  /** POST のフォーム送信が運ぶ項目（それ以外のナビゲーションは null — GET のフォームも）。mock では欠け得る */
  formData?: FormData | null;
  /** key は戻る / 進むの行き先の項目（leaveHold が止めたものを proceed() で辿り直す）。mock では欠け得る */
  destination: { url: string; key?: string };
  /** ナビゲーションを起こした要素（クリックされたリンク）。無いブラウザ・mock では欠ける */
  sourceElement?: Element | null;
  /** Navigation API の navigationType。mock / polyfill では欠け得る */
  navigationType?: "push" | "replace" | "traverse" | "reload";
  intercept: (options: {
    handler: () => Promise<void>;
    scroll?: "after-transition" | "manual";
    focusReset?: "after-transition" | "manual";
  }) => void;
}

/** leaveHold が止めたナビゲーション（proceed() が同じ種類で行い直す） */
interface HeldNavigation {
  /** leaving に出す行き先: basename の下のパス + クエリ + フラグメント */
  readonly path: string;
  /** リンク・navigate() は push、replace() / replaceUrl は replace */
  readonly history: "push" | "replace";
  /** 戻る / 進むなら、行き先の項目の key（proceed() はそこへ辿り直す） */
  readonly traverseKey?: string;
}

const EMPTY_RECORD: Record<string, never> = Object.freeze({});

/** `leaveConfirm = true` で聞く文言（ページの言語で聞くなら文字列を束ねる） */
const DEFAULT_LEAVE_CONFIRM = "Leave this page? Changes you made may not be saved.";

/**
 * AppRoutes - Root component for @wcstack/router
 *
 * Container element that manages route definitions and navigation.
 */
export class Router extends HTMLElement implements IRouter {
  /**
   * @wcstack/server の待機プロトコル（docs/ssr-router-design.md §3.2）。
   * renderToString はこのフラグを持つ要素の connectedCallbackPromise を待って
   * からシリアライズする — 初期ルート適用の完了がサーバー出力に反映される。
   */
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "navigateUrl", event: "wcs-router:navigate-url-changed", semantics: "state" },
      { name: "replaceUrl", event: "wcs-router:replace-url-changed", semantics: "state" },
      { name: "path", event: "wcs-router:path-changed", semantics: "state" },
      // 観測面（docs/router-state-contract-design.md §3.1）— output-only
      // （properties のみ・inputs に無い）。state 側の既存規範により authority は
      // element（attach 時に要素の現在値を読む）となり、state→element 書き込みは
      // 恒久ブロックされる。params-changed の detail は { params, typedParams }
      // なので、両プロパティとも getter で分派する。
      { name: "params", event: "wcs-router:params-changed", semantics: "state",
        getter: (e: Event) => (e as CustomEvent).detail.params },
      { name: "typedParams", event: "wcs-router:params-changed", semantics: "state",
        getter: (e: Event) => (e as CustomEvent).detail.typedParams },
      { name: "searchParams", event: "wcs-router:search-changed", semantics: "state" },
      { name: "routeName", event: "wcs-router:route-name-changed", semantics: "state" },
      // guard 関数がオブジェクトを返したナビゲーションのロード済みデータ（loader）。
      // output-only。データ無しのナビゲーションでは null に戻る
      { name: "data", event: "wcs-router:data-changed", semantics: "state" },
      // leaveHold が止めているナビゲーションの行き先（navigate() が受ける形 — basename の下のパスとクエリと
      // フラグメント）。止めていなければ null。output-only。ページはこれで自分のダイアログを出す（§5.28）
      { name: "leaving", event: "wcs-router:leaving-changed", semantics: "state" },
    ],
    // `navigateUrl` は observable output であると同時に settable な書き込み面でもある
    // （setter が navigate() を起動し、完了後に自分で null へ戻す）。properties にだけ
    // 宣言すると binding core は output-only とみなし、state → element の書き込みを
    // 抑止するため、state 経由のプログラム遷移が成立しなくなる。`path` は setter が
    // navigate せず内部値の反映だけなので、意図的に output のままにしている。
    inputs: [
      { name: "basename", attribute: "basename" },
      { name: "navigateUrl" },
      { name: "replaceUrl" },
      { name: "leaveConfirm", attribute: "leave-confirm" },
      { name: "leaveHold", attribute: "leave-hold" },
    ],
    commands: [
      { name: "navigate", async: true },
      { name: "replace", async: true },
      // leaving への答え: 止めたナビゲーションをそのまま行う / 捨てる
      { name: "proceed", async: true },
      { name: "stay" },
    ],
  };

  private _outlet: IOutlet | null = null;
  private _template: HTMLTemplateElement | null = null;
  private _routeChildNodes: IRoute[] = [];
  private _basename: string = '';
  private _path: string = '';
  private _initialized: boolean = false;
  private _fallbackRoute: IRoute | null = null;
  private _listeningPopState: boolean = false;
  private _listeningNavigate: boolean = false;
  private _listeningClick: boolean = false;
  private _navigateUrl: string | null = null;
  private _replaceUrl: string | null = null;
  private _disconnectedDuringInit: boolean = false;
  private _initializing: boolean = false;
  private _a11yRegion: HTMLElement | null = null;
  // 観測面の内部値（docs/router-state-contract-design.md §3）。露出オブジェクトは
  // frozen スナップショット — params は router の所有物であり、消費側の変異は
  // silent corruption ではなく loud failure にする。
  private _params: Record<string, string> = EMPTY_RECORD;
  private _typedParams: Record<string, any> = EMPTY_RECORD;
  private _searchParams: Record<string, string> = EMPTY_RECORD;
  private _routeName: string = '';
  // guard 相のロード済みデータ。frozen にしない — 作者が返したオブジェクトをそのまま
  // 露出する（state 側で保持・変異されうる作者所有の値。params とは所有者が違う）
  private _data: GuardData | null = null;
  /** 最初の成功 commit を通過したか（§4.4 の初回ガード） */
  private _hasCommitted: boolean = false;
  /** commitNavigation(…, true) が path-changed の発火を保留している（releasePath で発火） */
  private _pathHeld: boolean = false;
  /** 自分の navigate() / replace() が離脱の確認を済ませて navigation.navigate() を呼んでいる間 */
  private _leaveChecked: boolean = false;
  /** 離脱が確認された: 次の commit まで（その遷移の guard のリダイレクトで聞き直さない） */
  private _leaveConfirmed: boolean = false;
  /** ページを離れるナビゲーションが確認された: beforeunload で二度聞かない（次のタスクで戻す） */
  private _unloadConfirmed: boolean = false;
  /** leaveHold が止めているナビゲーション（leaving はその path）。止めていなければ null */
  private _held: HeldNavigation | null = null;
  /** proceed() が始めたナビゲーション: 次の commit まで止めない（その遷移の guard のリダイレクトも） */
  private _proceeding: boolean = false;
  /** 取り消せなかった戻る / 進むを、止めた項目へ戻している: その項目の key（戻る遷移は描き直さない） */
  private _revertingTo: string | null = null;
  /** guardRedirect() が replace() を呼んでいる間（_performNavigation が同期の頭で読む） */
  private _redirecting: boolean = false;
  private _listeningUnload: boolean = false;
  private _connectedCallbackPromise: Promise<void>;
  private _resolveConnectedCallback: (() => void) | null = null;
  private _rejectConnectedCallback: ((reason?: unknown) => void) | null = null;

  constructor() {
    super();
    this._connectedCallbackPromise = new Promise<void>((resolve, reject) => {
      this._resolveConnectedCallback = resolve;
      this._rejectConnectedCallback = reject;
    });
    // 初期化の失敗は reject として配管するが、この Promise は readiness プロトコルの
    // 消費者（renderToString / @wcstack/testing の mount）が居るときだけ await される。
    // 誰も await しない通常のページやユニットテストで reject を「未処理」として
    // 報告させないよう、ここで観測済みにしておく。await する側には従来どおり
    // reject が届く（別の consumer が付いても settled 結果は共有される）。
    this._connectedCallbackPromise.catch(() => {});
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  get a11yRegion(): HTMLElement | null {
    return this._a11yRegion;
  }

  /**
   * `focus=` / `announce=` は有効値の union へ正規化して露出する。空文字やタイポは
   * 「ポリシーなし」= null — intercept の focusReset 決定（_onNavigateFunc）と
   * applyA11yPolicies の適用判定が同じ値を見るため、「manual だけ渡して実フォーカス
   * 移動が無い」不整合が構造的に起きない（docs/a11y-design.md §3-5）。
   */
  get focusPolicy(): "heading" | null {
    return this.getAttribute('focus') === 'heading' ? 'heading' : null;
  }

  get announcePolicy(): "title" | null {
    return this.getAttribute('announce') === 'title' ? 'title' : null;
  }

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
  private _ensureA11yRegion(): void {
    if (this._a11yRegion !== null) {
      return;
    }
    const region = document.createElement('div');
    region.setAttribute('role', 'status');
    region.style.position = 'absolute';
    region.style.width = '1px';
    region.style.height = '1px';
    region.style.overflow = 'hidden';
    region.style.clipPath = 'inset(50%)';
    region.style.whiteSpace = 'nowrap';
    this.appendChild(region);
    this._a11yRegion = region;
  }

  /**
   * Normalize a URL pathname to a route path.
   * 共通実装は normalizePathname.ts を参照（Link との挙動整合のため）。
   */
  private _normalizePathname(_path: string): string {
    return normalizePathname(_path);
  }

  /**
   * Normalize basename.
   * 共通実装は normalizePathname.ts を参照。
   */
  private _normalizeBasename(_path: string): string {
    return normalizeBasename(_path);
  }

  private _joinInternalPath(basename: string, to: string): string {
    const base = this._normalizeBasename(basename);
    // accept "about" as "/about"
    let path = to.startsWith("/") ? to : "/" + to;
    path = this._normalizePathname(path);
    if (!base) return path;
    // keep "/app/" for root
    if (path === "/") return base + "/";
    return base + path;
  }

  private _notifyLocationChange(): void {
    // For environments without Navigation API (and for Link active-state updates)
    window.dispatchEvent(new CustomEvent("wcs:navigate"));
  }

  private _getBasename(): string {
    const base = new URL(document.baseURI);
    let path = base.pathname || "/";
    if (path === "/") {
      return "";
    }
    return this._normalizeBasename(path);
  }

  // 使われている basename（初期化で確定。初期化前は ""）。
  get basename(): string {
    return this._basename;
  }

  // `basename` は input（wcBindable.inputs）。値は basename 属性に書き、初期化（_initialize）が一度だけ
  // 読む — 初期化の後に書いても、ルーティングの基準は変わらない（属性を直接書き換えたときと同じ）。
  // undefined は最初の属性へ戻し、null は属性を外す（wc-bindable の producer ガイダンス P1 / P2）。
  // setter が無いと、プロパティへの代入（state 4.0 の書き込み、upgrade 前の代入の取り込み直し）が
  // TypeError になり、後者では connectedCallbackPromise が決着しなくなる。
  set basename(value: string | null | undefined) {
    reflectAttribute(this, "basename", value);
  }

  // `leaveConfirm` は input（属性は leave-confirm）。空でない文字列の間、別のルートへ出るナビゲーション
  // （リンク・戻る / 進む・navigate()）と、ページを離れる取り消せるナビゲーション（basename の外・別の
  // オリジンへのリンク、フォームの送信）の前に confirm(値) を出し、断られたら出ない。ページを閉じる・
  // 読み直すとき（と Navigation API の無いブラウザでページを離れるとき）はブラウザ自身の確認（beforeunload）。未保存の変更を守る口（docs/seam-apps.md、
  // router-admin — Navigation API を直接使うしかなかった）。null は属性を外し、undefined は最初の属性へ戻す。
  // 真偽値（`leaveConfirm: dirty`）は、true なら既定の文言で聞き、false なら聞かない — 文字列にすると
  // confirm("false") が遷移のたびに出ていた（docs/seam-apps.md、family-ledger）。
  get leaveConfirm(): string | null {
    return this.getAttribute("leave-confirm") || null;
  }

  set leaveConfirm(value: string | boolean | null | undefined) {
    reflectAttribute(this, "leave-confirm", value === true ? DEFAULT_LEAVE_CONFIRM : value === false ? null : value);
    this._syncBeforeUnload();
  }

  // `leaveHold` は input（属性は leave-hold、真偽値）。真の間、別のルートへのナビゲーション — リンク、戻る /
  // 進む、navigate() / navigateUrl — を確定させずに止め、行き先を `leaving` に出す。ページは自分のダイアログを
  // 出し、`proceed()`（行く）か `stay()`（留まる）で答える。leaveConfirm（ブラウザの confirm()）の、ページが
  // 答える形（React の useBlocker に当たる。docs/seam-apps.md の street-reports、v4-direction §5.28）。クエリだけの
  // ナビゲーション・最初の表示・proceed() の遷移（その guard のリダイレクトも）は止めない。ページを離れる
  // ナビゲーション（basename の外、読み直し、閉じる）は待てないので leaveConfirm / beforeunload のまま。
  get leaveHold(): boolean {
    return this.hasAttribute("leave-hold");
  }

  set leaveHold(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "leave-hold", value);
  }

  /** leaveHold が止めているナビゲーションの行き先（navigate() が受ける形）。止めていなければ null */
  get leaving(): string | null {
    return this._held?.path ?? null;
  }

  private _setHeld(held: HeldNavigation | null): void {
    if ((this._held?.path ?? null) === (held?.path ?? null) && this._held?.traverseKey === held?.traverseKey) {
      this._held = held;
      return;
    }
    this._held = held;
    this.dispatchEvent(new CustomEvent("wcs-router:leaving-changed", { detail: this.leaving, bubbles: true }));
  }

  /**
   * 止めるか: leaveHold が真で、最初の表示の後、proceed() の遷移でなく、別のルートへ出るもの。今の URL と同じ
   * パスへのもの（クエリだけ）は止めない — 前のナビゲーションの guard を待つ間は、URL は進み、ルートはまだ前の
   * もの（全数テストの [link(/g), hold, query]）。
   */
  private _shouldHold(fullPath: string): boolean {
    const normalized = this._normalizePathname(fullPath);
    return this.leaveHold && this._hasCommitted && !this._proceeding &&
      normalized !== this._normalizePathname(window.location.pathname) &&
      !this.isSameMatch(sliceBasename(normalized, this._basename));
  }

  /** leaving に出す形: basename の下のパス + クエリ + フラグメント（navigate() にそのまま渡せる） */
  private _leavingPath(fullPath: string, search: string, hash: string): string {
    return sliceBasename(this._normalizePathname(fullPath), this._basename) + search + hash;
  }

  /**
   * 止めたナビゲーションを行う（leaving への「行く」）。同じ種類で: リンク・navigate() は push、replace() /
   * replaceUrl は replace、戻る / 進むはその項目へ辿り直す。leaveHold のままでも止めない（その遷移の guard の
   * リダイレクトも）。止めていなければ何もしない。
   */
  async proceed(): Promise<void> {
    const held = this._held;
    if (held === null) return;
    this._setHeld(null);
    this._proceeding = true;
    const navigation = getNavigation();
    if (held.traverseKey !== undefined && navigation?.traverseTo) {
      await navigation.traverseTo(held.traverseKey)?.finished;
      return;
    }
    await this._performNavigation(held.path, held.history === "replace");
  }

  /** 止めたナビゲーションを捨てる（leaving への「留まる」）。URL も画面も今のまま */
  stay(): void {
    this._setHeld(null);
  }

  private _onBeforeUnload = (e: Event): void => {
    if (this.leaveConfirm !== null && !this._unloadConfirmed) e.preventDefault();
  };

  /** beforeunload は leaveConfirm がある間だけ聞く（リスナーがあるだけで bfcache を外すブラウザがある） */
  private _syncBeforeUnload(): void {
    const want = this.isConnected && this.leaveConfirm !== null && !inSsr();
    if (want === this._listeningUnload) return;
    this._listeningUnload = want;
    if (want) window.addEventListener("beforeunload", this._onBeforeUnload);
    else window.removeEventListener("beforeunload", this._onBeforeUnload);
  }

  /**
   * 別のルートへ出る前の確認。断られたら false。leaveConfirm が無い・最初の表示の前・同じルート
   * （クエリだけの遷移）・確認済みの遷移の続き（guard のリダイレクト）では聞かない。
   */
  private _confirmLeave(fullPath: string): boolean {
    const message = this.leaveConfirm;
    if (message === null || !this._hasCommitted || this._leaveConfirmed ||
      this.isSameMatch(sliceBasename(this._normalizePathname(fullPath), this._basename))) {
      return true;
    }
    return (this._leaveConfirmed = window.confirm(message));
  }

  /**
   * ページを離れるナビゲーション（どの router も受けない）の確認。leaveConfirm の文言で聞き、断られたら
   * 取り消す。受け入れたら、そのナビゲーションの beforeunload で二度聞かない（Chromium では navigate の
   * 直後、次のタスクより前に来る。遅れて来るブラウザでは二度聞くだけ）。取り消せないもの（別の文書への
   * 戻る / 進む）と最初の表示の前は聞かない — beforeunload の側に任せる。
   */
  private _confirmUnload(navEvent: NavigateEventLike): void {
    const message = this.leaveConfirm;
    if (message === null || navEvent.cancelable === false || !this._hasCommitted || this._unloadConfirmed) return;
    if (!window.confirm(message)) {
      navEvent.preventDefault?.();
      return;
    }
    this._unloadConfirmed = true;
    setTimeout(() => {
      this._unloadConfirmed = false;
    }, 0);
  }

  /** 同じ文書の別の router が受ける URL か（マルチ Router: そちらの遷移はページを離れない） */
  private _ownedByAnotherRouter(fullPath: string): boolean {
    for (const node of document.querySelectorAll(config.tagNames.router)) {
      if (node !== this && node instanceof Router && node._isOwnPath(fullPath)) return true;
    }
    return false;
  }

  private _getOutlet(): IOutlet {
    // outlet は自身の直後の兄弟だけ（docs/router-outlet-placement.md）。マルチ Router で router と
    // outlet を 1 対 1 に結ぶための規則で、SSR の採用経路もこの位置を前提にする。
    const next = this.nextElementSibling;
    if (next && next.matches(config.tagNames.outlet)) {
      return next as unknown as IOutlet;
    }
    // なければ新規作成して自身の直後に挿入する。別の場所に置かれた <wcs-outlet> は使わないので、
    // それがあれば黙って見過ごさずに警告する（ページは直後に描かれ、置いた outlet は空のまま）。
    warnMisplacedOutlet(this);
    const outlet = createOutlet();
    if (this.parentNode) {
      this.parentNode.insertBefore(outlet, this.nextSibling);
    } else {
      document.body.appendChild(outlet);
    }
    return outlet;
  }

  private _getTemplate() {
    const template = this.querySelector("template");
    return template;
  }
  
  get outlet(): IOutlet {
    if (!this._outlet) {
      raiseError(`${config.tagNames.router} has no outlet.`);
    }
    return this._outlet;
  }

  get template(): HTMLTemplateElement {
    if (!this._template) {
      raiseError(`${config.tagNames.router} has no template.`);
    }
    return this._template;
  }

  get routeChildNodes(): IRoute[] {
    return this._routeChildNodes;
  }

  get path(): string {
    return this._path;
  }
  /**
   * applyRoute 内で設定される値です。
   */
  set path(value: string) {
    const changed = this._path !== value;
    this._path = value;
    if (changed) {
      this.dispatchEvent(new CustomEvent("wcs-router:path-changed", {
        detail: value,
        bubbles: true,
      }));
    }
  }

  get params(): Record<string, string> {
    return this._params;
  }

  get typedParams(): Record<string, any> {
    return this._typedParams;
  }

  get searchParams(): Record<string, string> {
    return this._searchParams;
  }

  get routeName(): string {
    return this._routeName;
  }

  get data(): GuardData | null {
    return this._data;
  }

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
  isSameMatch(path: string): boolean {
    if (!this._hasCommitted) return false;
    return this._path === path;
  }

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
  commitNavigation(commit: IRouterCommit, holdPath = false): void {
    const nextParams = Object.freeze({ ...commit.params });
    const nextTypedParams = Object.freeze({ ...commit.typedParams });
    const nextSearchParams = parseSearchParams(commit.search);
    // data は同一性で比較する（guard は遷移ごとに新しいオブジェクトを返す。
    // same-match は前の参照をそのまま渡すので発火しない）
    const nextData = commit.data ?? null;
    const dataChanged = this._data !== nextData;
    const paramsChanged = !shallowEqualRecords(this._params, nextParams);
    const routeNameChanged = this._routeName !== commit.routeName;
    const searchChanged = !shallowEqualRecords(this._searchParams, nextSearchParams);
    const pathChanged = this._path !== commit.path;
    // --- 先に全内部値をコミット ---
    // 変化した面だけ差し替える（ナビゲーションごとに新しいオブジェクトになるので
    // state の same-value guard を正しく通過する。不変の面は同一性を保つ）。
    if (dataChanged) {
      this._data = nextData;
    }
    if (paramsChanged) {
      this._params = nextParams;
      this._typedParams = nextTypedParams;
    }
    if (routeNameChanged) {
      this._routeName = commit.routeName;
    }
    if (searchChanged) {
      this._searchParams = nextSearchParams;
    }
    this._path = commit.path;
    this._hasCommitted = true;
    this._leaveConfirmed = false;
    this._proceeding = false;
    // 別のルートへ移った（止めずに通った戻る / 進む、leaveHold を外した後のリンク）: 止めていた行き先は古い
    if (pathChanged && this._held !== null) this._setHeld(null);
    // --- その後で発火（順序規範: data → params → route-name → search → path） ---
    if (dataChanged) {
      this.dispatchEvent(new CustomEvent("wcs-router:data-changed", {
        detail: this._data,
        bubbles: true,
      }));
    }
    if (paramsChanged) {
      this.dispatchEvent(new CustomEvent("wcs-router:params-changed", {
        detail: { params: this._params, typedParams: this._typedParams },
        bubbles: true,
      }));
    }
    if (routeNameChanged) {
      this.dispatchEvent(new CustomEvent("wcs-router:route-name-changed", {
        detail: this._routeName,
        bubbles: true,
      }));
    }
    if (searchChanged) {
      this.dispatchEvent(new CustomEvent("wcs-router:search-changed", {
        detail: this._searchParams,
        bubbles: true,
      }));
    }
    this._pathHeld = pathChanged && holdPath;
    if (pathChanged && !holdPath) {
      this._firePathChanged();
    }
  }

  releasePath(): void {
    if (this._pathHeld) {
      this._pathHeld = false;
      this._firePathChanged();
    }
  }

  private _firePathChanged(): void {
    this.dispatchEvent(new CustomEvent("wcs-router:path-changed", {
      detail: this._path,
      bubbles: true,
    }));
  }

  get fallbackRoute(): IRoute | null {
    return this._fallbackRoute;
  }
  /**
   * Routeのfallback属性がある場合にそのルートを設定します。
   */
  set fallbackRoute(value: IRoute | null) {
    this._fallbackRoute = value;
  }

  get navigateUrl(): string | null {
    return this._navigateUrl;
  }

  set navigateUrl(value: string | null) {
    if (value === null || value === undefined || value === "") return;
    // 既に同一 URL の navigate 中なら再起動しない
    if (this._navigateUrl === value) return;
    this._navigateUrl = value;
    this.navigate(value).catch((err) => {
      if (!isAbortError(err)) console.error(`${config.tagNames.router} navigate failed:`, err);
    }).finally(() => {
      this._navigateUrl = null;
      this.dispatchEvent(new CustomEvent("wcs-router:navigate-url-changed", {
        detail: null,
        bubbles: true,
      }));
    });
  }

  get replaceUrl(): string | null {
    return this._replaceUrl;
  }

  /**
   * navigateUrl と完全同型の null-idle transient（docs/router-state-contract-design.md §4.2）。
   * null は待機・書き込みで replace() を起動・完了で自己リセットして
   * `wcs-router:replace-url-changed`（detail: null）を発火する。
   */
  set replaceUrl(value: string | null) {
    if (value === null || value === undefined || value === "") return;
    // 既に同一 URL の replace 中なら再起動しない
    if (this._replaceUrl === value) return;
    this._replaceUrl = value;
    this.replace(value).catch((err) => {
      if (!isAbortError(err)) console.error(`${config.tagNames.router} replace failed:`, err);
    }).finally(() => {
      this._replaceUrl = null;
      this.dispatchEvent(new CustomEvent("wcs-router:replace-url-changed", {
        detail: null,
        bubbles: true,
      }));
    });
  }

  async navigate(path: string): Promise<void> {
    await this._performNavigation(path, false);
  }

  /**
   * navigateUrl（push）の対になる replace 遷移（docs/router-state-contract-design.md §4.2）。
   * Navigation API では `navigation.navigate(url, { history: "replace" })`、
   * フォールバックでは `history.replaceState` + applyRoute + 通知。
   */
  async replace(path: string): Promise<void> {
    await this._performNavigation(path, true);
  }

  /**
   * guard のリダイレクト（showRouteContent）。replace() と同じだが、すでに通したナビゲーションの続きなので
   * leaveHold は止めない — 止めると URL だけが guard のルートに進み、画面は前のまま残る。replace() を通すのは、
   * それを差し替えたテストがそのまま効くように。
   */
  guardRedirect(path: string): Promise<void> {
    this._redirecting = true;
    try {
      return this.replace(path);
    } finally {
      this._redirecting = false;
    }
  }

  private async _performNavigation(path: string, replace: boolean): Promise<void> {
    // (read before the first await: guardRedirect() sets it around its synchronous call)
    const redirect = this._redirecting;
    // クエリ / ハッシュ込みターゲットの受理（docs/router-state-contract-design.md §4.1）。
    // normalizePathname / basename 結合は pathname にのみ適用し、search / hash は
    // 再結合して URL に渡す。pathname 空（"?k=v" / "?" / "#x"）は現在の pathname を
    // 維持する。search / hash まで空（navigate("")）は従来どおりルート扱い。
    const target = splitUrlTarget(path);
    const fullPath =
      target.pathname === "" && (target.search !== "" || target.hash !== "")
        ? window.location.pathname
        : this._joinInternalPath(this._basename, target.pathname);
    const url = fullPath + effectiveSearch(target.search) + target.hash;
    if (this.leaveConfirm !== null || this.leaveHold) {
      // 1 マイクロタスク待ってから確かめる: 保存のハンドラが leaveConfirm / leaveHold を外すバインディングと
      // navigateUrl を同じ drain で書いたとき、どちらが先に適用されても外れた後の値を見る
      await Promise.resolve();
      if (!redirect && this._shouldHold(fullPath)) {
        this._setHeld({ path: this._leavingPath(fullPath, effectiveSearch(target.search), target.hash), history: replace ? "replace" : "push" });
        return;
      }
      if (!this._confirmLeave(fullPath)) return;
    }
    const navigation = getNavigation();
    if (navigation?.navigate) {
      // Navigation API は { committed, finished } を返す。
      // finished を await することで、navigate() の Promise が
      // 実際のナビゲーション完了まで pending となり、_navigateUrl / _replaceUrl の
      // 二重起動ガード (setter 内の同一値チェック) が適切な時間ウィンドウで機能する。
      // Polyfill や mock 環境で undefined / 戻り値なしのケースもあるため optional chaining。
      // navigate イベントは navigate() の中で同期に来る: そこでの確認は済ませた
      this._leaveChecked = true;
      let result;
      try {
        result = replace
          ? navigation.navigate(url, { history: "replace" })
          : navigation.navigate(url);
      } finally {
        this._leaveChecked = false;
      }
      await result?.finished;
    } else {
      if (replace) {
        history.replaceState(null, '', url);
      } else {
        history.pushState(null, '', url);
      }
      // セグメントマッチにはクエリ・ハッシュを渡さない（渡すと 404 に落ちる —
      // §1.1 欠陥 6 の修理）。search は明示引数で供給する（§3.6）。
      const normalizedFullPath = this._normalizePathname(fullPath);
      const sameMatch = this.isSameMatch(sliceBasename(normalizedFullPath, this._basename));
      const committed = await applyRoute(
        this, this.outlet, normalizedFullPath, this._path, effectiveSearch(target.search)
      );
      // 修理・既定オン（docs/a11y-design.md §3-2）: Navigation API 経路の仕様既定
      // （scroll: "after-transition" — push はトップへ）とフォールバック経路を揃える。
      // guard 拒否（committed === false）では動かさない。_onPopState 側は
      // history.scrollRestoration によるブラウザ復元が正解なので、決してスクロールしない。
      // same-match（クエリのみ遷移）でも動かさない — 1 打鍵ごとにトップへ戻る事故の
      // 防止（docs/router-state-contract-design.md §4.4）。
      if (committed && !sameMatch) {
        window.scrollTo(0, 0);
      }
      this._notifyLocationChange();
    }
  }

  /**
   * basename 配下の URL かどうかを判定する。
   * basename が空の場合はすべての URL にマッチする。
   */
  private _isOwnPath(fullPath: string): boolean {
    if (this._basename === "") return true;
    return fullPath === this._basename || fullPath.startsWith(this._basename + "/");
  }

  /** 今のページ（URL）がこの router の basename の下か — ページの中の移動を受け持つのはこの router */
  private _ownsCurrentPage(): boolean {
    return this._isOwnPath(this._normalizePathname(window.location.pathname));
  }

  /**
   * 素のフラグメントへのリンク（`href="#main"`）の navigate イベント: ページの中の移動であり、どの router の
   * ルートの遷移でもない（docs/seam-apps.md、city-library）。今のページを受け持つ router だけが動く:
   * ブラウザが今のページのフラグメントへ移すもの（`<base>` が無い、今のページを指す）はそのまま通して
   * フォーカスだけ移し、`<base>` が別のページへ解決したもの（`/#main`）は取り消して、今のページの
   * そのフラグメントへ移し直す。
   */
  private _onFragmentLinkNavigate(navEvent: NavigateEventLike, href: string): void {
    if (!this._ownsCurrentPage()) return;
    const destination = navEvent.destination.url;
    if (isCurrentPage(destination)) {
      focusFragmentTarget(new URL(destination).hash.slice(1));
      return;
    }
    navEvent.preventDefault?.();
    navigateToFragment(href);
  }

  private _onNavigateFunc(navEvent: NavigateEventLike) {
    if (
      // ページ側が取り消したナビゲーション（未保存の確認など）に intercept() を呼ぶと
      // InvalidStateError が投げられる（docs/seam-apps.md、router-admin）
      navEvent.defaultPrevented ||
      navEvent.downloadRequest !== null ||
      // 読み直し（location.reload() / history.go(0) / navigation.reload()）は文書を読み直す。受けると同じ
      // 文書でルートを描き直すだけになり、更新を促す「再読み込み」も Service Worker の更新も効かなかった
      // （docs/seam-apps.md、prod-booking）。未保存の変更の確認は beforeunload の側（leaveConfirm）
      navEvent.navigationType === "reload"
    ) {
      return;
    }
    // POST のフォーム送信はサーバーへ送る — basename の内側への送信も、ページを離れるナビゲーション。受ける
    // （intercept() する）と同じ文書の遷移になり、要求は送られず、項目は捨てられた: URL だけが action に変わって
    // そのパスのルート（無ければ fallback）が描かれ、Navigation API の無いブラウザではサーバーへ届いた（#829）。
    // leaveConfirm の文言で聞く。GET のフォームは formData が null で、今までどおり SPA の遷移
    if (navEvent.formData != null) {
      this._confirmUnload(navEvent);
      return;
    }
    // 書いたままの href がフラグメントだけのリンク（スキップリンク）。sourceElement はこの文書のリンクだけ見る
    const source = navEvent.sourceElement;
    const fragment = source?.ownerDocument === document ? fragmentHref(source) : null;
    if (fragment !== null) {
      this._onFragmentLinkNavigate(navEvent, fragment);
      return;
    }
    // フラグメントのナビゲーションはブラウザのもの: フラグメントだけ変わる（戻る / 進むも）、今の URL のフラグメントへ
    // もう一度（同じ URL へは hashChange が false で来る — 受けると、2 度目のスキップリンクがスクロールしなかった）
    if (navEvent.hashChange || (navEvent.destination.url.includes("#") && isCurrentPage(navEvent.destination.url))) {
      return;
    }
    const url = new URL(navEvent.destination.url);
    const fullPath = this._normalizePathname(url.pathname);
    // basename 配下でない URL は受けない（マルチ Router 対応）。どの router も受けないもの（別の
    // オリジン、basename の外 — 言語を basename に持つページの言語の切り替え）はページを離れる:
    // leaveConfirm の文言で聞く（docs/seam-apps.md、router-admin）
    if (!navEvent.canIntercept || !this._isOwnPath(fullPath)) {
      if (!navEvent.canIntercept || !this._ownedByAnotherRouter(fullPath)) this._confirmUnload(navEvent);
      return;
    }
    // 取り消せなかった戻る / 進むを止めた項目へ戻す遷移（下）: 画面は変わっていないので描き直さない
    if (this._revertingTo !== null && navEvent.destination.key === this._revertingTo) {
      this._revertingTo = null;
      navEvent.intercept({ handler: async () => {}, scroll: "manual", focusReset: "manual" });
      return;
    }
    // leaveHold: 別のルートへ出るナビゲーションを止め、行き先を leaving に出す。自分の navigate() / replace()
    // からのものは止めるかを確かめ済み
    if (!this._leaveChecked && this._shouldHold(fullPath)) {
      const traverseKey = navEvent.navigationType === "traverse" ? navEvent.destination.key : undefined;
      const held: HeldNavigation = {
        path: this._leavingPath(fullPath, url.search, url.hash),
        history: navEvent.navigationType === "replace" ? "replace" : "push",
        ...(traverseKey !== undefined ? { traverseKey } : {}),
      };
      if (navEvent.cancelable !== false) {
        navEvent.preventDefault?.();
        this._setHeld(held);
        return;
      }
      // 取り消せない戻る / 進む: URL は先に変わる。描かずに受け、止めた項目へ戻る（作者が手で書く history.go(1)）
      const fromKey = getNavigation()?.currentEntry?.key;
      if (traverseKey !== undefined && fromKey !== undefined) {
        this._setHeld(held);
        navEvent.intercept({
          handler: async () => {
            this._revertingTo = fromKey;
            setTimeout(() => void getNavigation()?.traverseTo?.(fromKey)?.finished?.catch(() => {}), 0);
          },
          scroll: "manual",
          focusReset: "manual",
        });
        return;
      }
    }
    // 別のルートへ出る前の確認（leaveConfirm）。取り消せないナビゲーション（一部の戻る / 進む）では
    // 聞けない。自分の navigate() / replace() からのものは確認済み
    if (!this._leaveChecked && navEvent.cancelable !== false && !this._confirmLeave(fullPath)) {
      navEvent.preventDefault?.();
      return;
    }
    // same-match 判定は applyRoute 内の分岐と同じ共有実装（§4.4: スライス後比較）。
    // intercept オプションは applyRoute 実行前に決める必要があるためここでも判定する。
    const sameMatch = this.isSameMatch(sliceBasename(fullPath, this._basename));
    // scroll は navigationType で分岐する: push / replace の same-match は "manual"
    // （検索ボックスにバインドした書き込みの 1 打鍵ごとにスクロールがトップへ戻る
    // 事故の防止）。traverse（戻る/進む）は仕様既定 = ブラウザのスクロール位置復元を
    // 維持する — ?page=2 から戻る操作でスクロールが固定される事故を防ぐ。
    const sameMatchScrollManual =
      sameMatch &&
      (navEvent.navigationType === "push" || navEvent.navigationType === "replace");
    const search = url.search;
    const routesNode = this;
    navEvent.intercept({
      handler: async () => {
        try {
          await applyRoute(routesNode, routesNode.outlet, fullPath, routesNode.path, search);
        } catch (err) {
          console.error(`${config.tagNames.router} applyRoute failed:`, err);
          throw err;
        }
      },
      // 仕様既定の明示（same-match 以外は挙動変更なし）。scroll: push はトップへ /
      // traverse はスクロール位置復元、focusReset: [autofocus] か body へ。この委譲が
      // router のアクセシビリティ契約であり、ここを "manual" に変える変更は
      // 契約の変更にあたる（docs/a11y-design.md §3-1）。same-match の扱いは
      // docs/router-state-contract-design.md §4.4 / D6b。
      scroll: sameMatchScrollManual ? "manual" : "after-transition",
      // focus= が有効値のときのみ manual。渡さないと router のフォーカス移動と
      // ブラウザの after-transition リセットが二重処理になる（docs/a11y-design.md §3-5）。
      // focusPolicy は正規化済み getter — 空文字・未知値は null になり仕様既定へ
      // 委譲されるため、「manual だけ渡して何もしない」状態は構造的に生じない。
      // same-match は常に manual — 1 打鍵ごとにフォーカスが body へ飛ぶ事故の防止。
      focusReset: sameMatch || routesNode.focusPolicy !== null ? "manual" : "after-transition",
    });
  }

  private _onNavigate = this._onNavigateFunc.bind(this) as unknown as EventListener;

  private _onPopState = async () => {
    // back/forward for environments without Navigation API
    const fullPath = this._normalizePathname(window.location.pathname);
    // basename 配下でない URL は無視（マルチ Router 対応）
    if (!this._isOwnPath(fullPath)) return;
    // search は明示引数で供給（§3.6）。mock / 特殊環境で欠ける場合は "" 扱い
    await applyRoute(this, this.outlet, fullPath, this._path, window.location.search || "");
    this._notifyLocationChange();
  };

  /**
   * 素のフラグメントへのリンクを click で拾う — navigate イベントでリンクが分からないブラウザ（Navigation API
   * が無い、NavigateEvent に sourceElement が無い）の経路。navigate イベントの経路と同じく、今のページの
   * そのフラグメントへ移す（docs/seam-apps.md、city-library）。修飾キー・中ボタン・`download`・別の
   * ウィンドウで開くリンク・ページが取り消したクリックはブラウザに任せる。window で聞くので、ページ自身の
   * click リスナーはこれより先に走る。
   */
  private _onClick = (e: MouseEvent): void => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    // クリックを受けるリンク: 合成パスの最初の a / area（href のあるもの）。open な shadow root の中も
    const link = e.composedPath().find(
      (node): node is Element => node instanceof Element && (node.localName === "a" || node.localName === "area") && node.hasAttribute("href"),
    );
    const fragment = fragmentHref(link);
    if (fragment === null || link!.hasAttribute("download") || !opensInThisWindow(link!) || !this._ownsCurrentPage()) return;
    e.preventDefault();
    navigateToFragment(fragment);
  };

  private async _initialize(): Promise<void> {
    this._initializing = true;
    try {
      const ssr = inSsr();
      this._basename = this._normalizeBasename(
        this.getAttribute("basename") || this._getBasename() || ""
      );
      const hasBaseTag = document.querySelector('base[href]') !== null;
      const url = new URL(window.location.href);
      if (this._basename === "" && !hasBaseTag && url.pathname !== "/") {
        raiseError(`${config.tagNames.router} basename is empty, but current path is not "/".`);
      }
      // basename の属性も <base href> も無いと、basename は今のページの URL から導かれる — アプリの根でない
      // URL（ディープリンク・再読み込み）では、そのページのパスが basename になり、根のルートが表示され、
      // リンクもその下で解決される。lint と同じ code で知らせる（docs/mistake-catalogue.md）
      if (!ssr && this._basename !== "" && !hasBaseTag && !this.getAttribute("basename")) {
        console.warn(
          `[@wcstack/router] [wcs/base-href-missing] The basename "${this._basename}" was taken from this page's URL: ` +
          `the page has no <base href> and <${config.tagNames.router}> no basename, so routes and links resolve under it, ` +
          `and a deep link or a reload away from the app's root shows the wrong route. ` +
          `Add <base href="/"> (or the app's folder) to <head>. ` +
          `5.0 derives no basename: without either, it is empty (docs/migration-v5.md#base-href).`,
        );
      }

      this._outlet = this._getOutlet();
      this._outlet.routesNode = this;
      this._template = this._getTemplate();
      if (!this._template) {
        raiseError(`${config.tagNames.router} should have a <template> child element.`);
      }
      // SSR: parse は template.content を破壊的に消費する（route 要素は中身を
      // 移された抜け殻になり、非 route ノードは fragment へ移動する）。
      // シリアライズ出力に完全なルート定義を残してクライアントが従来どおり
      // 起動できるよう、退避してパース後に復元する（docs/ssr-router-design.md §3.2）。
      const templateSnapshot = ssr ? this._template.content.cloneNode(true) : null;
      const fragment = await parse(this);
      // クライアント側でサーバー描画済み outlet（data-wcs-ssr）を見つけたら
      // 採用（adoption）を試みる。fragment はまだ入れない — 採用が成立すれば
      // fresh クローンは不要で、失敗したときだけ従来どおり流し込む（§4）。
      const adoptable = !ssr &&
        (this._outlet as unknown as Element).hasAttribute(SSR_OUTLET_ATTR);
      if (!adoptable) {
        this._outlet.rootNode.appendChild(fragment);
      }
      if (templateSnapshot !== null) {
        const content = this._template.content;
        while (content.firstChild) {
          content.removeChild(content.firstChild);
        }
        content.appendChild(templateSnapshot);
      }
      if (this.routeChildNodes.length === 0) {
        raiseError(`${config.tagNames.router} has no route definitions.`);
      }
      if (!ssr) {
        // 最初のナビゲーションより十分前に accessibility tree へ載せておく。
        // サーバーでは作らない — 初回描画はアナウンスしない既存規則により不要で、
        // 作るとクライアントの初期化が二重生成する（docs/ssr-router-design.md §3.2）。
        this._ensureA11yRegion();
      }

      const fullPath = this._normalizePathname(window.location.pathname);
      if (ssr) {
        await this._renderForSsr(fullPath);
        this._initialized = true;
        return;
      }
      if (adoptable) {
        const hydrated = await this._hydrateFromSsr(fullPath);
        if (hydrated) {
          this._notifyLocationChange();
          this._initialized = true;
          return;
        }
        // 採用不能: サーバー DOM を破棄して従来経路で描き直す。安全側は常に CSR
        // （state の hydrateBindings →失敗→ buildBindings と同じ二段構え、§2-3）。
        const outletEl = this._outlet as unknown as Element;
        outletEl.removeAttribute(SSR_OUTLET_ATTR);
        const rootNode = this._outlet.rootNode;
        while (rootNode.firstChild) {
          rootNode.removeChild(rootNode.firstChild);
        }
        rootNode.appendChild(fragment);
      }
      await applyRoute(this, this.outlet, fullPath, this._path, window.location.search || "");
      if (adoptable || getBinder() !== null) {
        // 初期描画の内容を binder へ差し出す。
        // - adoptable（描き直し）: state がサーバー DOM を既にハイドレート済み（初期走査
        //   完了後）の場合、破棄と同時にそのバインドは死んでいる。
        // - binder が既に居る: state の初回走査が router の挿入より先に完了し得る
        //   （`json=` の state は I/O 無しで走査を終える。/auto の文書順ではなく
        //   bootstrap を先に済ませてから HTML を流し込むテストハーネス
        //   — @wcstack/testing の mount() — で起きる。_renderForSsr と同じ理由）。
        //   bind() は冪等なので、走査に間に合っていた分を再度渡しても壊れない。
        // binder が居なければ渡さない: state を読まないページで保留キューに
        // ノードを溜め続けないため（後から来る state は走査で拾う）。
        this._offerInitialContentToBinder();
      }
      this._notifyLocationChange();
      this._initialized = true;
    } finally {
      this._initializing = false;
    }
  }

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
  private async _hydrateFromSsr(fullPath: string): Promise<boolean> {
    const outletRoot = this.outlet.rootNode;

    // --- 検証相 ---

    // absolutePath → route の一意対応。重複定義（parse が警告するケース）は
    // マーカーの突合キーが曖昧になるため採用不能
    const routesByPath = new Map<string, IRoute>();
    let duplicated = false;
    this._forEachRoute((route) => {
      if (routesByPath.has(route.absolutePath)) {
        duplicated = true;
        return;
      }
      routesByPath.set(route.absolutePath, route);
    });
    if (duplicated) return false;

    // layout は採用の初版スコープ外 — slot 投影の状態はマーカーだけでは
    // 再構築できない（§4）。検出したらフォールバック
    if ((outletRoot as Element | ShadowRoot).querySelector(config.tagNames.layoutOutlet) !== null) {
      return false;
    }

    // マーカー走査（文書順の添字も記録し、start < end と範囲交差の検証に使う）
    const phByPath = new Map<string, Comment>();
    const startByPath = new Map<string, { comment: Comment, index: number }>();
    const endByPath = new Map<string, { comment: Comment, index: number }>();
    const walker = document.createTreeWalker(outletRoot, NodeFilter.SHOW_COMMENT);
    let index = 0;
    while (walker.nextNode()) {
      const comment = walker.currentNode as Comment;
      const data = comment.data;
      index++;
      if (data.startsWith(ROUTE_PH_PREFIX)) {
        const key = data.slice(ROUTE_PH_PREFIX.length);
        if (phByPath.has(key) || !routesByPath.has(key)) return false;
        phByPath.set(key, comment);
      } else if (data.startsWith(ROUTE_START_PREFIX)) {
        const key = data.slice(ROUTE_START_PREFIX.length);
        if (startByPath.has(key) || !routesByPath.has(key)) return false;
        startByPath.set(key, { comment, index });
      } else if (data.startsWith(ROUTE_END_PREFIX)) {
        const key = data.slice(ROUTE_END_PREFIX.length);
        if (endByPath.has(key) || !routesByPath.has(key)) return false;
        endByPath.set(key, { comment, index });
      }
    }
    // start / end は対で、同じ親の下で start が先。範囲同士は交差しない
    // （交差していると内容収集の兄弟走査が他ルートの領域へはみ出す）
    if (startByPath.size !== endByPath.size) return false;
    const ranges: { start: number, end: number }[] = [];
    for (const [key, start] of startByPath) {
      const end = endByPath.get(key);
      if (!end) return false;
      if (end.comment.parentNode !== start.comment.parentNode) return false;
      if (end.index <= start.index) return false;
      ranges.push({ start: start.index, end: end.index });
    }
    for (const a of ranges) {
      for (const b of ranges) {
        if (a.start < b.start && b.start < a.end && a.end < b.end) return false;
      }
    }

    // 現在 URL のマッチとマーカー集合の一致検証。サーバーが描いた集合と
    // クライアントが今マッチする集合が違えば、URL か template が変わっている
    const path = sliceBasename(fullPath, this._basename);
    let matchResult: IRouteMatchResult | null = matchRoutes(this, path);
    if (!matchResult) {
      if (this._fallbackRoute === null) return false;
      matchResult = {
        routes: [this._fallbackRoute],
        params: {},
        typedParams: {},
        path,
        lastPath: this._path,
      };
    }
    matchResult.lastPath = this._path;
    if (matchResult.routes.length !== startByPath.size) return false;
    for (const route of matchResult.routes) {
      if (!startByPath.has(route.absolutePath)) return false;
    }

    // placeholder の集合はサーバー出力の形と**完全一致**でなければならない。
    // serialize される placeholder = トップレベルルート + 各マッチルートの直接の子。
    // 不足を許すと、そのルートへの後続ナビゲーションが anchor を失って無言で
    // 空描画になる。過剰（非活性ルートの子孫の ph）を許すと、再設置がその
    // placeholder を fresh クローンの内容から奪い、当該ルートを到達不能にする
    const requiredPh = new Set<string>();
    for (const route of this.routeChildNodes) {
      requiredPh.add(route.absolutePath);
    }
    for (const matched of matchResult.routes) {
      for (const child of matched.routeChildNodes) {
        requiredPh.add(child.absolutePath);
      }
    }
    if (phByPath.size !== requiredPh.size) return false;
    for (const key of requiredPh) {
      if (!phByPath.has(key)) return false;
    }

    // --- 採用相（以後は成立が確定している） ---

    // placeholder をクライアント側インスタンスへ差し替える。以後のナビゲーションの
    // anchor がサーバーの位置にそのまま据わる
    for (const [key, comment] of phByPath) {
      const route = routesByPath.get(key)!;
      comment.parentNode!.replaceChild(route.placeHolder, comment);
    }

    // 各マッチルートの内容 = 自分の start/end マーカー間の兄弟ノード。ただし:
    // - 子ルートの範囲（start〜end）は**丸ごと除外**する — CSR で親の childNodeArray に
    //   入るのは子の placeholder だけで、子の内容は子が所有する（hideRoute の重複
    //   除去と showRoute の誤再挿入を防ぐ）
    // - Link が所有する anchor も除外する — CSR では anchor は Link の cc が後から
    //   生成する Link の所有物で、childNodeArray には決して入らない。入れると
    //   hide → show の往復で Link 自身の anchor 管理と二重になり anchor が重複する
    for (const route of matchResult.routes) {
      const start = startByPath.get(route.absolutePath)!.comment;
      const end = endByPath.get(route.absolutePath)!.comment;
      const nodes: Node[] = [];
      const linkOwnedAnchors = new Set<Node>();
      let node: Node | null = start.nextSibling;
      while (node !== null && node !== end) {
        if (node.nodeType === Node.COMMENT_NODE) {
          const data = (node as Comment).data;
          if (data.startsWith(ROUTE_START_PREFIX)) {
            const childKey = data.slice(ROUTE_START_PREFIX.length);
            node = endByPath.get(childKey)!.comment.nextSibling;
            continue;
          }
        }
        if (linkOwnedAnchors.has(node)) {
          node = node.nextSibling;
          continue;
        }
        if (node.nodeType === Node.ELEMENT_NODE &&
            (node as Element).tagName.toLowerCase() === config.tagNames.link) {
          // anchor は host より後ろに居るので、先に登録してから host を収集する
          const anchor = (node as unknown as ILink).anchorElement;
          if (anchor !== null) {
            linkOwnedAnchors.add(anchor);
          }
        }
        nodes.push(node);
        node = node.nextSibling;
      }
      // 終了マーカーは残し、以後このルートの範囲の終わりとして使う（hideRoute）
      route.adoptChildNodes(nodes, end);
    }

    // 開始マーカーの除去と目印の撤去（終了マーカーは各ルートの範囲の終わりとして残る）
    for (const { comment } of startByPath.values()) comment.remove();
    (this.outlet as unknown as Element).removeAttribute(SSR_OUTLET_ATTR);

    // 表示済み状態の確立。内容は既に見えているので挿入はしない — パラメータ
    // 配送（setParams / data-bind / active イベント）だけ CSR と同じ規則で行う。
    // lastRoutes を guard より先に立てるのは、guard 拒否後の fallback 遷移が
    // 採用済み内容を hideRoute できるようにするため（CSR と異なり、内容は
    // guard の結果を待たずにサーバーが既に見せている）
    for (const route of matchResult.routes) {
      assignRouteParams(route, matchResult);
    }
    this.outlet.lastRoutes = matchResult.routes;

    // guard 相 — 採用はレンダリング最適化であって認可のスキップではない（§4-3）。
    // 自前のサーバー出力は guard 付きルートを描かない（§2-4）ため通常は素通り
    // するが、手書きや他システム由来の SSR HTML に対する防衛として実行する
    if (!(await runGuardPhase(this, matchResult))) {
      // fallback へのナビゲーションが microtask で予約済み。lastRoutes は
      // 立っているので、その遷移が採用済み内容を隠す。commit はしない
      //（拒否されたパスでの path-changed 発火を防ぐ — applyRoute と同じ規範）
      return true;
    }

    // 観測面の commit（applyRoute と同じ規範・同じ順序）。
    // routes はマッチ結果か [fallback] で必ず非空（検証相で確定済み）
    this.commitNavigation({
      params: matchResult.params,
      typedParams: matchResult.typedParams,
      routeName: matchResult.routes[matchResult.routes.length - 1].name,
      data: matchResult.data ?? null,
      search: window.location.search || "",
      path,
    });
    return true;
  }

  /**
   * SSR モードの初期ルート描画（docs/ssr-router-design.md §3.2）。
   * 初回描画は transition arbiter に渡らない既存規則（showRouteContent）により
   * 常に同期適用される。navigate / popstate リスナ・a11y region・
   * `wcs:navigate` 通知はサーバーでは不要（connectedCallback 側で登録しない）。
   */
  private async _renderForSsr(fullPath: string): Promise<void> {
    // guard バリア: guard 付きルートを含むマッチはサーバーで描かない（§2-4）。
    // guard は進入を守る認可点で、サーバーには判断材料（cookie 等）を渡す設計が
    // 無い。outlet を空・マーカー無しのまま返し、クライアントが従来どおり guard を
    // 実行して描く。ハンドラのロードは待たず属性の有無（hasGuard）で判定する。
    const path = sliceBasename(fullPath, this._basename);
    const matchResult = matchRoutes(this, path);
    const routes = matchResult?.routes
      ?? (this._fallbackRoute !== null ? [this._fallbackRoute] : []);
    if (routes.length === 0) {
      // マッチ無しかつ fallback 無し: クライアント（applyRoute）と同じ loud failure
      raiseError(`${config.tagNames.router} No route matched for path: ${path}`);
    }
    if (routes.some((route) => route.hasGuard)) {
      return;
    }
    await applyRoute(this, this.outlet, fullPath, this._path, window.location.search || "");
    // 表示済みルート内容を binder へ差し出す。クライアント初回描画の
    // 「state の走査時に既に document に居る」前提はサーバーでは成立しない —
    // state のロード方式（json 属性は I/O 無し・inline script は dynamic import）と
    // 文書順次第で、state の初回走査が router の挿入より先に完了し得る。binder は
    // 「未構築なら保留して構築末尾で引き取る／構築済みなら同期バインド」の両側を
    // 吸収する。bindRouteContent（showRouteContent 側）は使わない — binder 不在の
    // 警告はサーバーでは誤誘導になるため、warn 無しで直接差し出す。
    this._offerInitialContentToBinder();
    // ハイドレーションマーカー（Phase 2 の入力、§3.3）。キーは placeholder の
    // UUID ではなく absolutePath — UUID はパースごとに再生成されクライアントと
    // 一致しない。absolutePath は同一 template から決定的に導ける。
    // placeholder コメントも同じ理由で安定キーへ書き換える — クライアントの採用は
    // これを自分の placeholder（クライアント側インスタンス）と差し替える。
    this._forEachRoute((route) => {
      route.placeHolder.data = `${ROUTE_PH_PREFIX}${route.absolutePath}`;
    });
    (this.outlet as unknown as Element).setAttribute(SSR_OUTLET_ATTR, '');
    for (const route of this.outlet.lastRoutes) {
      // 終了マーカーは showRoute が置いた route.endMarker をそのまま使う
      route.placeHolder.after(document.createComment(`${ROUTE_START_PREFIX}${route.absolutePath}`));
    }
  }

  /**
   * 初期表示ルートの内容を binder プロトコルへ差し出す。SSR 描画（_renderForSsr）と
   * ハイドレーション不能時の描き直し（state が先にハイドレートを終えている可能性が
   * ある）の両方から呼ぶ。bind() は冪等なので余分に差し出しても壊れない。
   */
  private _offerInitialContentToBinder(): void {
    for (const route of this.outlet.lastRoutes) {
      for (const node of route.childNodeArray) {
        // A node not in the document (a route inside a <wcs-layout> whose template is still
        // loading) is handed over by the layout outlet once placed, or found by state's first scan
        if (node.nodeType === Node.ELEMENT_NODE && node.isConnected) {
          bindSubtree(node, ROUTE_RANGE);
        }
      }
    }
  }

  /** ルートツリー全体（ネスト含む）への走査 */
  private _forEachRoute(
    callback: (route: IRoute) => void,
    container: IRouteChildContainer = this,
  ): void {
    for (const route of container.routeChildNodes) {
      callback(route);
      this._forEachRoute(callback, route);
    }
  }

  async connectedCallback() {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）。
    // await より前に同期で行い、初期化が古い値を読まないようにする。
    upgradeProperties(this);
    // マークアップに書いた leave-confirm も beforeunload で守る（初期化の成否によらず）
    this._syncBeforeUnload();
    // SSR モード（docs/ssr-router-design.md §3.2）:
    // - enable-ssr 無し → サーバーでは一切初期化しない（クライアント専用 = 部分 CSR）
    // - enable-ssr あり → SSR 初期化のみ。navigate / popstate リスナは登録しない
    // どちらも connectedCallbackPromise を必ず決着させる — reject を配管しないと
    // renderToString が mutex を握ったまま無言ハングする（state 側と同じ理由）。
    if (inSsr()) {
      try {
        // happy-dom のパーサは開始タグの時点で connectedCallback を呼ぶため、
        // この時点では子（<template>）がまだパースされていない。パース自体は
        // 同期完了するので、1 microtask 譲れば子が揃う。クライアントでは
        // deferred な auto バンドルの upgrade 時に子が揃っているため不要
        // （サーバー専用の待避、docs/ssr-router-design.md §3.2）。
        await Promise.resolve();
        if (this.hasAttribute('enable-ssr') && !this._initialized) {
          await this._initialize();
        }
      } catch (error) {
        this._rejectConnectedCallback?.(error);
        throw error;
      }
      this._resolveConnectedCallback?.();
      return;
    }
    if (!this._initialized) {
      this._disconnectedDuringInit = false;
      try {
        // ストリーミング型パーサ（happy-dom: `document.body.innerHTML = ...` の途中）は
        // 開始タグの時点で connectedCallback を呼び、子（<template>）がまだ無い。
        // SSR 経路と同じく 1 microtask 譲れば同期パースが完走して子が揃う。
        // ブラウザの deferred なバンドルでは upgrade 時に子が揃っているので、
        // template が既にあるときは譲らない（従来どおり）。
        if (this._getTemplate() === null) {
          await Promise.resolve();
        }
        await this._initialize();
      } catch (error) {
        // reject を配管しないと、初期化の失敗（template 無し・ルート定義無し・
        // basename 不整合 …）が connectedCallbackPromise を永久に未決着にし、
        // waitForReady（@wcstack/server / @wcstack/testing）が無言でハングする。
        // SSR 経路と同じ扱いにする。
        this._rejectConnectedCallback?.(error);
        throw error;
      }
      // 初期化中に disconnectedCallback が呼ばれた場合はイベントリスナを登録しない
      if (this._disconnectedDuringInit) {
        this._resolveConnectedCallback?.();
        return;
      }
    }
    // 再接続時は disconnect で撤去された live region を回復する
    // （初回接続では _initialize が生成済みなので no-op）
    if (this._initialized) {
      this._ensureA11yRegion();
    }
    const navigation = getNavigation();
    if (navigation && !this._listeningNavigate) {
      navigation.addEventListener("navigate", this._onNavigate);
      this._listeningNavigate = true;
    }
    // Fallback for browsers without Navigation API
    if (!navigation && !this._listeningPopState) {
      window.addEventListener("popstate", this._onPopState);
      this._listeningPopState = true;
    }
    // 素のフラグメントへのリンク: navigate イベントで見分けられなければ click で拾う
    if ((!navigation || !navigateEventHasSource()) && !this._listeningClick) {
      window.addEventListener("click", this._onClick);
      this._listeningClick = true;
    }
    this._resolveConnectedCallback?.();
  }

  disconnectedCallback() {
    // _initialize 中（await 中）に呼ばれた場合はフラグを立ててリスナ登録をスキップさせる
    if (this._initializing) {
      this._disconnectedDuringInit = true;
    }
    if (this._listeningNavigate) {
      getNavigation()?.removeEventListener("navigate", this._onNavigate);
      this._listeningNavigate = false;
    }
    if (this._listeningPopState) {
      window.removeEventListener("popstate", this._onPopState);
      this._listeningPopState = false;
    }
    if (this._listeningClick) {
      window.removeEventListener("click", this._onClick);
      this._listeningClick = false;
    }
    this._syncBeforeUnload();
    // live region は router の寿命に同期して撤去する（body 直下に置かない理由と同根）
    if (this._a11yRegion !== null) {
      this._a11yRegion.remove();
      this._a11yRegion = null;
    }
  }
}
