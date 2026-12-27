import { IWcBindable, WcsSseMessage } from "../types.js";
import { SseCore } from "../core/SseCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

// beforeunload で閉じた後、pagehide が来ないままこれだけ経ったら、文書は残ったとみなして開き直す
// （離脱の確認で「留まる」、ダウンロードだったリンク、mailto: のリンク）。
const UNLOAD_REOPEN_DELAY = 1000;
// beforeunload の後、これだけの間に navigate が来たら「beforeunload が先に来るブラウザ」とみなす（WebKit では
// 同じタスクの中で続く。規格どおりのブラウザでは navigate が先で、beforeunload の後には来ない）
const EARLY_UNLOAD_WINDOW = 50;
// 文書（その navigation オブジェクト）ごとに: beforeunload が navigate より先に来ると分かったか、navigate より先に
// 来た beforeunload を聞いた時刻（直前に navigate があった beforeunload は規格の順なので数えない）、最後に navigate を
// 聞いた時刻。先に来ると分かった文書では、beforeunload は「離れる」の知らせにならない — 文書が残る遷移
// （@wcstack/router の <wcs-link>）でも出るので、閉じるのは pagehide
interface PageOrder { early: boolean; before: number; navigate: number }
const pageOrders = new WeakMap<object, PageOrder>();
const pageNavigation = (): EventTarget | undefined => (globalThis as { navigation?: EventTarget }).navigation;
const pageOrder = (): PageOrder | undefined => {
  const n = pageNavigation();
  if (n === undefined) return undefined;
  let o = pageOrders.get(n);
  if (o === undefined) pageOrders.set(n, o = { early: false, before: -Infinity, navigate: -Infinity });
  return o;
};
// WebKit（Safari、iOS のブラウザ）か。beforeunload が navigate より先に来るのは WebKit だけで、それは最初の
// beforeunload の時点では観察できない（navigate がまだ来ていない）ので、ここだけは名前で見分ける。待つのは WebKit
// だけでよい: Firefox は待つと、まれにメッセージを出す（_onBeforeUnload）
const isWebKit = (): boolean => /^Apple/.test(navigator.vendor);
// EventSource.CLOSED（Core と同じく、モジュールの読み込み時に EventSource を要らない）
const SSE_CLOSED = 2;

export class WcsSse extends HTMLElement {
  // SSR (§4.1/§4.4): wc-bindable アダプタはこのフラグを見て connectedCallbackPromise を
  // 待ってからスナップショットを取る。SSE には同期接続しか無いが、骨格を全 IO ノードで
  // 揃えるため observe() の戻り（即解決）を connectedCallbackPromise として公開する。
  static hasConnectedCallbackPromise = true;
  static wcBindable: IWcBindable = {
    ...SseCore.wcBindable,
    properties: [
      ...SseCore.wcBindable.properties,
      { name: "trigger", event: "wcs-sse:trigger-changed", semantics: "state" },
    ],
    inputs: [
      { name: "url", attribute: "url" },
      { name: "withCredentials", attribute: "with-credentials" },
      { name: "events", attribute: "events" },
      { name: "raw", attribute: "raw" },
      { name: "endData", attribute: "end-data" },
      { name: "autoReconnect", attribute: "auto-reconnect" },
      { name: "reconnectInterval", attribute: "reconnect-interval" },
      { name: "reconnectJitter", attribute: "reconnect-jitter" },
      { name: "reconnectBackoff", attribute: "reconnect-backoff" },
      { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
      { name: "maxReconnects", attribute: "max-reconnects" },
      { name: "staleAfter", attribute: "stale-after" },
      { name: "manual", attribute: "manual" },
      // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
      // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
      { name: "trigger", initial: "target" },
    ],
    // Core の commands をそのまま継承（単一情報源）。<wcs-broadcast>/<wcs-worker> と
    // 同型。spread でも継承されるが、Core に command 追加時の追従漏れを防ぐため明示参照する。
    commands: SseCore.wcBindable.commands,
  };
  // 接続を張り直す価値があるのは url 変更のみ。with-credentials/events/raw/end-data/manual と
  // auto-reconnect/reconnect-interval/max-reconnects/stale-after は
  // 「初回接続時に評価される接続オプション」であり、observedAttributes に含めない＝
  // 後から属性を変えても既存接続には反映されない（再接続したい場合は close()→connect()）。
  static get observedAttributes(): string[] { return ["url"]; }

  private _core: SseCore;
  private _trigger: boolean = false;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  // _scheduleConnect のマイクロタスクが待っている間 true
  private _connectPending = false;
  private _internals: ElementInternals | null = null;
  // ページが離れるとき（_onBeforeUnload ほか）: beforeunload で閉じたストリームを、文書が残れば開き直す
  // 間 true。その期限のタイマー。pagehide で閉じ、persisted の pageshow で開き直す間 true
  private _closedForUnload = false;
  private _reopenTimer: ReturnType<typeof setTimeout> | null = null;
  // a beforeunload in a document whose order is not known yet: the close waits for the next task (_onBeforeUnload)
  private _closeTimer: ReturnType<typeof setTimeout> | null = null;
  private _reopenOnShow = false;
  // beforeunload を聞いている間 true（_syncUnloadListener）
  private _unloadListening = false;

  constructor() {
    super();
    this._core = new SseCore(this);
    this._internals = this._initInternals();
    this._wireStates({
      "wcs-sse:connected-changed": (d) => ({ connected: d === true }),
      "wcs-sse:loading-changed":   (d) => ({ loading: d === true }),
      "wcs-sse:error":             (d) => ({ error: d != null }),
    });
    // ストリームが開く・閉じるたびに、beforeunload を聞くかどうかを合わせる
    this.addEventListener("wcs-sse:readystate-changed", this._syncUnloadListener);
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
  // wc-bindable (not a bind target); see README "CSS styling with :state()".
  // MUST NOT return the live CustomStateSet (that would let callers write
  // states from outside, defeating the point of :state() being read-only).
  get debugStates(): string[] {
    return this._internals ? [...this._internals.states] : [];
  }

  private _initInternals(): ElementInternals | null {
    // never-throw (async-io-node-guidelines.md §3.6): attachInternals is absent
    // in happy-dom / older environments, and pre-125 Chromium rejects
    // non-dashed state names from states.add() (probed and discarded here).
    // Either case silently disables reflection — the component still works,
    // it just doesn't expose :state() selectors.
    try {
      if (typeof this.attachInternals !== "function") return null;
      const internals = this.attachInternals();
      internals.states.add("wcs-probe");
      internals.states.delete("wcs-probe");
      return internals;
    } catch {
      return null;
    }
  }

  private _wireStates(map: Record<string, (detail: any) => Record<string, boolean>>): void {
    if (this._internals === null) return;
    const states = this._internals.states;
    for (const [event, toStates] of Object.entries(map)) {
      this.addEventListener(event, (e) => {
        const debug = this.hasAttribute("debug-states");
        for (const [name, on] of Object.entries(toStates((e as CustomEvent).detail))) {
          try {
            if (on) { states.add(name); } else { states.delete(name); }
          } catch { /* never-throw */ }
          if (debug) this.toggleAttribute(`data-wcs-state-${name}`, on);
        }
      });
    }
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Attribute accessors ---
  //
  // setter は null / undefined を setAttribute に文字列化させない（"undefined" の url は
  // attributeChangedCallback が EventSource を /undefined へ張ってしまう）。`null` は属性を
  // 外して既定値へ、`undefined` は要素が最初に持っていた属性へ戻す（wc-bindable producer
  // guidance P1。@wcstack/state、React 19、直接の代入は undefined を書く）。

  get url(): string {
    return this.getAttribute("url") || "";
  }

  set url(value: string | null | undefined) {
    reflectAttribute(this, "url", value);
  }

  get withCredentials(): boolean {
    return this.hasAttribute("with-credentials");
  }

  set withCredentials(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "with-credentials", value);
  }

  // Shell の events は CSV 文字列（DOM 属性そのまま）。connect() で split して
  // SseCore.connect の string[] options.events に変換する（Core 側は配列）。
  get events(): string {
    return this.getAttribute("events") || "";
  }

  set events(value: string | null | undefined) {
    reflectAttribute(this, "events", value);
  }

  get raw(): boolean {
    return this.hasAttribute("raw");
  }

  set raw(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "raw", value);
  }

  // この文字列を data に持つイベントが来たら、ストリームは終わり: close() と同じに閉じる（空・未指定は見ない）。
  // JSON として読む前の、届いたままの文字列と比べる。接続オプションの 1 つで、接続するときに読む。
  get endData(): string {
    return this.getAttribute("end-data") || "";
  }

  set endData(value: string | null | undefined) {
    reflectAttribute(this, "end-data", value);
  }

  // auto-reconnect / reconnect-interval / max-reconnects は <wcs-ws> と同じ名前・同じ解釈
  // （既定 false / 3000 / Infinity、数でない値は既定）。接続オプションで、接続するときに読む。
  // 開き直すのはブラウザが諦めたストリーム（恒久エラー）だけ。
  get autoReconnect(): boolean {
    return this.hasAttribute("auto-reconnect");
  }

  set autoReconnect(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "auto-reconnect", value);
  }

  get reconnectInterval(): number {
    const attr = this.getAttribute("reconnect-interval");
    const parsed = attr ? parseInt(attr, 10) : 3000;
    return Number.isNaN(parsed) ? 3000 : parsed;
  }

  set reconnectInterval(value: number | null | undefined) {
    reflectAttribute(this, "reconnect-interval", value);
  }

  // reconnect-jitter: the share of reconnect-interval the wait varies by (0 – 1, default 0.5; 0 for an exact wait)
  get reconnectJitter(): number {
    const attr = this.getAttribute("reconnect-jitter");
    const parsed = attr ? Number(attr) : 0.5;
    return Number.isNaN(parsed) ? 0.5 : parsed;
  }

  set reconnectJitter(value: number | null | undefined) {
    reflectAttribute(this, "reconnect-jitter", value);
  }

  // reconnect-backoff: what each further wait is multiplied by (1 or more, default 1: a fixed interval), up to
  // max-reconnect-interval ms (default: none)
  get reconnectBackoff(): number {
    const parsed = Number(this.getAttribute("reconnect-backoff"));
    return parsed >= 1 ? parsed : 1;
  }

  set reconnectBackoff(value: number | null | undefined) {
    reflectAttribute(this, "reconnect-backoff", value);
  }

  get maxReconnectInterval(): number {
    const parsed = Number(this.getAttribute("max-reconnect-interval"));
    return parsed > 0 ? parsed : Infinity;
  }

  set maxReconnectInterval(value: number | null | undefined) {
    reflectAttribute(this, "max-reconnect-interval", value);
  }

  get maxReconnects(): number {
    const attr = this.getAttribute("max-reconnects");
    const parsed = attr ? parseInt(attr, 10) : Infinity;
    return Number.isNaN(parsed) ? Infinity : parsed;
  }

  set maxReconnects(value: number | null | undefined) {
    reflectAttribute(this, "max-reconnects", value);
  }

  get manual(): boolean {
    return this.hasAttribute("manual");
  }

  set manual(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "manual", value);
  }

  // 何も届かない時間（ms）がこれを超えた開いているストリームを、失われたとみなして開き直す
  // （0・未指定・数でない値は見張らない）。接続オプションの 1 つで、接続するときに読む。
  get staleAfter(): number {
    const parsed = Number(this.getAttribute("stale-after"));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  set staleAfter(value: number | null | undefined) {
    reflectAttribute(this, "stale-after", value);
  }

  // --- Core delegated getters ---

  get message(): WcsSseMessage | null {
    return this._core.message;
  }

  get connected(): boolean {
    return this._core.connected;
  }

  get loading(): boolean {
    return this._core.loading;
  }

  get error(): Event | Error | null {
    return this._core.error;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  get readyState(): number {
    return this._core.readyState;
  }

  // --- Command properties ---

  get trigger(): boolean {
    return this._trigger;
  }

  set trigger(value: boolean) {
    const v = !!value;
    if (v) {
      this._trigger = true;
      // try/finally で connect() が将来例外を投げても _trigger 固着を防ぎ、
      // auto-reset と完了通知（wcs-sse:trigger-changed）を必ず実行する。
      try {
        this.connect();
      } finally {
        this._trigger = false;
        this.dispatchEvent(new CustomEvent("wcs-sse:trigger-changed", {
          detail: false,
          bubbles: true,
        }));
      }
    }
  }

  // --- Public methods ---

  connect(): void {
    // 明示の connect（trigger も）と close は、待っている接続時の判断を引き取る
    this._connectPending = false;
    // ページが離れるときに閉じた後の開き直しも引き取る
    this._cancelReopen();
    // Shell は宣言的サーフェス：url 未設定での connect()/trigger は静かに no-op する
    // （SseCore.connect("") は programmatic 誤用向けに throw するが、state 配線で trigger
    // が url より先に立っただけで例外が更新サイクルを壊すのは避ける。broadcast の
    // Broadcast.open() が `if (this.name)` でガードするのと同型）。
    if (!this.url) {
      return;
    }

    const events = this.events
      ? this.events.split(",").map(e => e.trim()).filter(Boolean)
      : undefined;

    this._core.connect(this.url, {
      withCredentials: this.withCredentials,
      events,
      raw: this.raw,
      endData: this.endData,
      staleAfter: this.staleAfter,
      autoReconnect: this.autoReconnect,
      reconnectInterval: this.reconnectInterval,
      reconnectJitter: this.reconnectJitter,
      reconnectBackoff: this.reconnectBackoff,
      maxReconnectInterval: this.maxReconnectInterval,
      maxReconnects: this.maxReconnects,
      // 開き直しは試行のときの url で（state の getter が url を作るなら、更新したトークンが入っている）。
      // 空なら何もしない。
      reconnectUrl: this._currentUrl,
    });
  }

  private _currentUrl = (): string => this.url;

  close(): void {
    this._connectPending = false;
    // ページが閉じたものは、ページが開くまで閉じたまま（離れるときの開き直しも、bfcache からの復元でも開かない）
    this._cancelReopen();
    this._reopenOnShow = false;
    this._core.close();
  }

  // --- Lifecycle ---

  attributeChangedCallback(name: string, _oldValue: string | null, _newValue: string | null): void {
    // url の変化は、空になる（null・""・属性の除去）のも含めてマイクロタスクで判断する。空の url は
    // ストリームを閉じる — 4.25 までは何もせず、サインアウトしたタブが前の利用者のイベントを受け続けた
    // （docs/seam-apps.md、lending-desk）。manual でも閉じる: 閉じることは接続ではない。
    if (name === "url" && this.isConnected) {
      this._scheduleConnect();
    }
  }

  // 接続の判断はマイクロタスクで、そのときの url / manual で 1 回だけ行う
  // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
  // params から state が url を書くのはマイクロタスク — その場で接続すると前の url を使う
  // （docs/seam-apps.md、shift-desk）。間の url の変化もここへまとまる: 空にして同じタスクで
  // 書き戻した url は、閉じも開き直しもしない（同じ url の開いているストリームへの connect() は何もしない）。
  private _scheduleConnect(): void {
    if (this._connectPending) return;
    this._connectPending = true;
    queueMicrotask(() => {
      if (!this._connectPending) return; // an explicit command took the decision meanwhile
      this._connectPending = false;
      if (!this.isConnected) return;
      if (!this.url) this.close();
      else if (!this.manual) this.connect();
    });
  }

  // --- The page leaving (timing-and-firing-contract §30) ---
  //
  // Firefox は、全体の遷移が始まるときに開いている EventSource ごとに「<url> への接続は、ページの読み込み中に
  // 中断されました。」をコンソールに出す。pagehide では遅く、beforeunload で閉じれば出ない。けれども WebKit は
  // Navigation API で横取りされた同じ文書の中の遷移（@wcstack/router の <wcs-link>、ガードのリダイレクト、
  // navigateUrl）でも beforeunload を出し、そこで閉じたストリームは閉じたままになった — ライブの更新が止まる
  // （docs/seam-apps.md、lending-desk）。だから要素が自分で: beforeunload で閉じ（connected は false になる）、
  // 文書が残れば開き直す — 同じ文書の遷移が確定した（navigation の currententrychange）か、pagehide が来ないまま
  // UNLOAD_REOPEN_DELAY ms 経った（「留まる」と答えた確認、ダウンロードだったリンク）。pagehide では閉じたまま、
  // persisted の pageshow（bfcache からの復元）で、閉じる前に開いていたなら開き直す（<wcs-ws> と同じ）。
  // 開き直すのは、要素がこうして自分で閉じたものだけ。そのときの url で（空なら開かない）。ページの close()、
  // connect() / trigger、url の変化がこの開き直しを引き取る。リスナは接続している間だけ、beforeunload は
  // さらに閉じるもの（開いている・開こうとしているストリーム）か開き直すものがある間だけ — リスナがあるだけで
  // ページを back/forward cache から外すブラウザがある（router の leaveConfirm と同じ）。auto-reconnect を待つ
  // 間は閉じるものが無い: 待っている開き直しはそのまま（同じ文書の遷移で WebKit が出しても、それで足りる）。
  //
  // 4.30 から: WebKit は beforeunload を navigate より先に出す（規格の順は navigate が先）。その順を一度見た文書
  // では、beforeunload で閉じるのをやめる — リンクの遷移のたびに閉じて開き直し、その間にサーバが送ったものを
  // 落としていた（docs/seam-apps.md、street-reports）。そこで閉じるのは pagehide（WebKit は Firefox の
  // メッセージを出さない）。
  //
  // 4.32 から: 順がまだ分からない文書で、直前に navigate の無い beforeunload は、閉じるのを次のタスクまで待つ。
  // WebKit の navigate は同じタスクの中で続くので、最初のリンクでも閉じない（4.31 までは閉じて開き直し、その
  // 間にサーバが送ったものを落としていた — v4-direction §5.28）。直前に navigate があれば規格の順（ページが
  // 離れる）なのですぐ閉じる。
  //
  // 5.0 から: 待つのは WebKit だけ（isWebKit）。ほかのブラウザの beforeunload は、navigate が無くても（アドレスバー、
  // タブを閉じる）ページが離れる知らせなので、すぐ閉じる。次のタスクまで待つと、Firefox が先に接続を中断して
  // メッセージを出すことがまれにあった（CI の lending-desk、2026-12-24）。

  private _onBeforeUnload = (): void => {
    // (a document where beforeunload comes before navigate: it does not mean the page goes — pagehide closes)
    const order = pageOrder();
    if (order !== undefined && isWebKit()) {
      if (order.early) return;
      const now = performance.now();
      if (now - order.navigate >= EARLY_UNLOAD_WINDOW) {
        // (no navigate just before: the order is not known yet. The browser sends its navigate in this same task, and
        // then the document may stay — so the close waits for the next task, and does not happen if it came)
        order.before = now;
        if (this._closeTimer === null) this._closeTimer = setTimeout(this._closeAfterBeforeUnload, 0);
        return;
      }
      order.before = -Infinity;
    }
    this._closeForUnload();
  };

  private _closeAfterBeforeUnload = (): void => {
    this._closeTimer = null;
    if (pageOrder()?.early !== true) this._closeForUnload();
  };

  private _closeForUnload(): void {
    // (it listens only while there is a stream to close or one it closed: a second beforeunload while it is
    // closed — a guard's redirect in WebKit — keeps it closed and waits again)
    this._closedForUnload = true;
    this._core.suspend();
    this._clearReopenTimer();
    this._reopenTimer = setTimeout(this._reopenAfterUnload, UNLOAD_REOPEN_DELAY);
  }

  private _syncUnloadListener = (): void => {
    const want = this.isConnected && pageOrder()?.early !== true && (this._core.readyState !== SSE_CLOSED || this._closedForUnload);
    if (want === this._unloadListening) return;
    this._unloadListening = want;
    if (want) window.addEventListener("beforeunload", this._onBeforeUnload);
    else window.removeEventListener("beforeunload", this._onBeforeUnload);
  };

  // A same-document navigation committed: the document stays. Opened in a microtask, so a url the
  // navigation makes the page write (a route's params) is the one opened.
  private _onSameDocumentNavigation = (): void => {
    if (this._closedForUnload) queueMicrotask(this._reopenAfterUnload);
  };

  // A navigate event right after a beforeunload: this browser asks before it knows whether the document stays.
  private _onNavigate = (): void => {
    const order = pageOrder()!;
    order.navigate = performance.now();
    if (order.navigate - order.before < EARLY_UNLOAD_WINDOW) order.early = true;
  };

  private _reopenAfterUnload = (): void => {
    // (connect() clears the flag and the timer; nothing to do when something took the reopen meanwhile)
    if (this._closedForUnload) this.connect();
  };

  private _onPageHide = (event: Event): void => {
    const live = this._core.suspend() || this._closedForUnload;
    this._cancelReopen();
    // the document goes away (or into the back/forward cache): it stays closed until it comes back
    this._reopenOnShow = live && (event as PageTransitionEvent).persisted;
  };

  private _onPageShow = (event: Event): void => {
    if (!(event as PageTransitionEvent).persisted || !this._reopenOnShow) return;
    this._reopenOnShow = false;
    // (with no url now, connect() does nothing)
    this.connect();
  };

  private _cancelReopen(): void {
    this._closedForUnload = false;
    this._clearReopenTimer();
    if (this._closeTimer !== null) {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
    }
    this._syncUnloadListener();
  }

  private _clearReopenTimer(): void {
    if (this._reopenTimer !== null) {
      clearTimeout(this._reopenTimer);
      this._reopenTimer = null;
    }
  }

  private _listenToPage(on: boolean): void {
    const method = on ? "addEventListener" : "removeEventListener";
    window[method]("pagehide", this._onPageHide);
    window[method]("pageshow", this._onPageShow);
    // the Navigation API, where the browser has it
    const navigation = pageNavigation();
    navigation?.[method]("currententrychange", this._onSameDocumentNavigation);
    navigation?.[method]("navigate", this._onNavigate);
  }

  connectedCallback(): void {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
    upgradeProperties(this);
    this.style.display = "none";
    // §4.4: observe() の戻り（即解決の ready）を connectedCallbackPromise として保持。
    // SSE は command-driven なので observe() 自体は監視を張らず、実際の接続は
    // _scheduleConnect が行う（観測 surface の確立だけを SSR 契約として公開する）。
    this._connectedCallbackPromise = this._core.observe();
    this._listenToPage(true);
    this._scheduleConnect();
  }

  // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
  // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
  // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._listenToPage(false);
    // (isConnected is false now: this stops listening to beforeunload too)
    this._cancelReopen();
    this._reopenOnShow = false;
    // §3.5/§4.4: dispose() は _gen を進めて進行中リスナを無効化しつつ接続を閉じる
    // （待っている auto-reconnect のタイマーも外す）。
    this._core.dispose();
  }
}
