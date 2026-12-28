/**
 * shell/WcsDevtools.ts
 *
 * `<wcs-devtools>` — ページ内オーバーレイ DevTools 本体（devtools-tag-design.md）。
 *
 * - ShadowRoot 内で完結（ページの CSS/DOM を変更しない）
 * - ハイライトはページ要素の style/class を触らず、fixed 配置の
 *   オーバーレイ枠で描く（devtools-tag-design.md §2）
 * - UI レンダリングは vanilla DOM（記録済み決定: inspected ランタイムの
 *   updater キューに devtools 描画負荷を混ぜない = 観測者効果の排除。
 *   wcs-state ドッグフーディングは Phase 2 で再評価）
 * - 描画は Core の change 通知を rAF で 1 回に合流（イベント毎 DOM 追加禁止、
 *   devtools-tag-design.md §3.3）
 */

import { DevtoolsCore, IRosterEntry, ITimelineEntry, IWiringEntry } from "../core/DevtoolsCore";
import { formatValue } from "../core/formatValue";
import { IDeclaredBinding, scanDeclaredBindings } from "../core/declaredScan";
import { IDeclaredBindingLike, IKeyedSubscriptionSummaryLike, IMountOverlaySummaryLike } from "../protocol/types";

const STYLE_TEXT = /* css */ `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  inset: auto 0 0 auto;
}
* { box-sizing: border-box; }
.badge {
  position: fixed;
  right: 12px;
  bottom: 12px;
  width: 40px;
  height: 40px;
  border-radius: 20px;
  border: 1px solid #2b4f78;
  background: #10263f;
  color: #9fd0ff;
  font-weight: 700;
  cursor: pointer;
}
/* Failures since the panel started observing (or since 🗑): a red count on the badge's corner.
   With none the badge stays as it always was. */
.badge.has-failures { border-color: #c0563f; }
.badge-count {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 9px;
  background: #c0392b;
  color: #fff;
  font-size: 10px;
  line-height: 18px;
  text-align: center;
}
.badge-count[hidden] { display: none; }
.panel {
  position: fixed;
  display: flex;
  flex-direction: column;
  background: #0d1b2a;
  color: #d7e3f4;
  border: 1px solid #2b4f78;
  box-shadow: 0 0 24px rgba(0,0,0,.5);
}
.panel.dock-bottom { left: 0; right: 0; bottom: 0; height: 45vh; }
.panel.dock-right { top: 0; right: 0; bottom: 0; width: 420px; }
.panel[hidden] { display: none; }
header {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 6px 8px;
  border-bottom: 1px solid #2b4f78;
  background: #10263f;
}
/* The header never grows wider than the panel: the title and the middle group shrink (the
   group scrolls sideways when even that is not enough), so dock and × always stay in view —
   the right dock is only 420px wide. */
header .title {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
  color: #9fd0ff;
  margin-right: 4px;
}
header .tools {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  gap: 6px;
  align-items: center;
  overflow-x: auto;
}
header .tools select { flex: 0 1 auto; min-width: 6em; text-overflow: ellipsis; }
header .tools button, header > button { flex: none; white-space: nowrap; }
header select, header button {
  font: inherit;
  background: #16324f;
  color: #d7e3f4;
  border: 1px solid #2b4f78;
  border-radius: 4px;
  padding: 2px 8px;
  cursor: pointer;
}
header button[aria-pressed="true"] { background: #2b5d8f; }
/* The failure count, which also toggles the timeline to failures only. Dim with none, red with some. */
header > button.failures { opacity: .7; }
header > button.failures.has-failures { opacity: 1; background: #6a3326; color: #ffb3a0; border-color: #a0503a; }
header > button.failures[aria-pressed="true"] { box-shadow: inset 0 0 0 1px #ffb3a0; }
.panes { display: flex; flex: 1; min-height: 0; }
.pane { flex: 1; min-width: 0; overflow: auto; padding: 6px 8px; border-right: 1px solid #1d3a5c; }
.pane:last-child { border-right: none; }
.pane h3 {
  margin: 0 0 6px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: .08em;
  color: #7ba7d4;
}
.tree-row { display: flex; gap: 6px; padding: 1px 0; align-items: baseline; white-space: nowrap; }
.tree-row .toggle { width: 14px; cursor: pointer; color: #7ba7d4; user-select: none; }
.tree-row .key { color: #9fd0ff; cursor: pointer; }
.tree-row .value { color: #ffd9a0; overflow: hidden; text-overflow: ellipsis; }
.tree-row .value.editable { cursor: pointer; }
.tree-row input { font: inherit; background: #16324f; color: #ffd9a0; border: 1px solid #2b4f78; }
.badge-tag {
  display: inline-block;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 10px;
  background: #26456a;
  color: #a8c6e8;
}
.badge-tag.warn { background: #6a3326; color: #ffb3a0; }
.badge-tag.declared { background: #4a4426; color: #efe3a0; }
.wiring-row, .timeline-row { padding: 1px 0; white-space: nowrap; }
.wiring-row .prop { color: #b7f0c0; }
.wiring-row .path { color: #9fd0ff; }
.timeline-row .t { color: #6f88a3; }
.timeline-row .label { color: #9fd0ff; }
.timeline-row .detail { color: #ffd9a0; }
.timeline-row .kind { display: inline-block; min-width: 52px; text-align: center; }
.empty { color: #6f88a3; font-style: italic; padding: 4px 0; }
.notice { color: #efe3a0; padding: 2px 0 6px; }
.notice button { font: inherit; margin-left: 6px; cursor: pointer; }
.wiring-row .detail { color: #6f88a3; }
.overlays-heading { margin-top: 10px; }
.overlay-row { padding: 1px 0; white-space: nowrap; }
.overlay-row .prop { color: #b7f0c0; }
.overlay-row .path { color: #9fd0ff; }
.overlay-row .detail { color: #6f88a3; }
.keyed-row { padding: 1px 0; white-space: nowrap; }
.keyed-row .path { color: #9fd0ff; }
.keyed-row .detail { color: #6f88a3; }
.wiring-tabs { padding: 0 0 4px; }
.wiring-tabs button { font: inherit; cursor: pointer; margin-right: 4px; opacity: 0.6; }
.wiring-tabs button.active { opacity: 1; font-weight: bold; }
.hl-box {
  position: fixed;
  pointer-events: none;
  border: 1px solid #58c2ff;
  background: rgba(88,194,255,.18);
}
`;

type PaneName = "state" | "wiring" | "timeline";

/** タイムラインの DOM 描画上限（buffer とは別。§3.3 のバースト圧縮の一部） */
const TIMELINE_RENDER_LIMIT = 200;
/** リスト展開の 1 階層あたり表示件数上限 */
const LIST_CHILD_LIMIT = 20;

interface ITreeNodeRef {
  readonly path: string;
  readonly indexes: number[];
}

function nodeKeyOf(ref: ITreeNodeRef): string {
  return `${ref.path}#${ref.indexes.join(",")}`;
}

function isExpandable(value: unknown): boolean {
  if (Array.isArray(value)) {
    return true;
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function coerceInput(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    return text;
  }
}

export class WcsDevtools extends HTMLElement {
  static get observedAttributes(): string[] {
    return ["open", "dock", "hotkey"];
  }

  private _core: DevtoolsCore | null = null;
  private _removeCoreListener: (() => void) | null = null;
  private _panel: HTMLElement | null = null;
  private _badge: HTMLButtonElement | null = null;
  private _stateSelect: HTMLSelectElement | null = null;
  private _paneElements: Partial<Record<PaneName, HTMLElement>> = {};
  /** Wiring ペインの表示モード（配線一覧 / カバレッジ突合）。 */
  private _wiringView: "wiring" | "coverage" = "wiring";
  /** Timeline ペインを失敗の行（isFailureKind）だけに絞っているか。 */
  private _failuresOnly: boolean = false;
  /** バッジ右上の失敗の数（無ければ hidden）。 */
  private _badgeCount: HTMLElement | null = null;
  /** ヘッダーの失敗の数（押すと失敗だけの表示に切り替わる）。 */
  private _failuresButton: HTMLButtonElement | null = null;
  private _timelineHeading: HTMLElement | null = null;
  private _highlightLayer: HTMLElement | null = null;
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private _dirtyPanes: Set<PaneName> = new Set();
  private _renderScheduled: boolean = false;
  private _selectedRosterKey: string | null = null;
  private _selectedPath: string | null = null;
  private _pickedNode: Node | null = null;
  private _pickMode: boolean = false;
  private _expanded: Set<string> = new Set();
  private _hotkeyHandler: ((event: KeyboardEvent) => void) | null = null;
  private _pickHandler: ((event: MouseEvent) => void) | null = null;
  /** State ペインで開いているインライン編集の入力欄（無ければ null）。 */
  private _editInput: HTMLInputElement | null = null;
  /** State ペインの中でポインタが押されている間 true（離すまで再描画を待つ）。 */
  private _statePointerDown: boolean = false;

  get core(): DevtoolsCore | null {
    return this._core;
  }

  connectedCallback(): void {
    // SSR では不活性（protocol 原則 6）
    if (document.documentElement.hasAttribute("data-wcs-server")) {
      return;
    }
    if (this.shadowRoot === null) {
      this._buildShadow();
    }
    const capacity = Number(this.getAttribute("buffer") ?? "");
    this._core = new DevtoolsCore({
      timelineCapacity: Number.isFinite(capacity) && capacity > 0 ? capacity : undefined,
    });
    this._removeCoreListener = this._core.onChange((kind) => {
      if (kind === "roster" || kind === "sources") {
        this._markDirty("state");
        this._markDirty("wiring");
      } else if (kind === "wiring") {
        this._markDirty("wiring");
      } else if (kind === "coverage") {
        // カバレッジは Wiring ペインのタブとして描画される
        if (this._wiringView === "coverage") {
          this._markDirty("wiring");
        }
      } else if (kind === "values") {
        // 値が変わった: State ペインを丸ごと読み直す（devtools-tag-design.md §10 G-U1）。
        // 閉じている間は読まない — 開いたときに _applyOpen が描き直す
        if (this.open) {
          this._markDirty("state");
        }
      } else {
        this._markDirty("timeline");
      }
    });
    this._core.connect();
    this._applyDock();
    this._applyOpen();
    this._installHotkey();
    this._markDirty("state");
    this._markDirty("wiring");
    this._markDirty("timeline");
  }

  disconnectedCallback(): void {
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    this._removeCoreListener?.();
    this._removeCoreListener = null;
    this._core?.disconnect();
    this._core = null;
    this._uninstallHotkey();
    this._exitPickMode();
  }

  attributeChangedCallback(name: string): void {
    if (this.shadowRoot === null) {
      return;
    }
    if (name === "open") {
      this._applyOpen();
    } else if (name === "dock") {
      this._applyDock();
    } else if (name === "hotkey") {
      this._uninstallHotkey();
      this._installHotkey();
    }
  }

  /** テスト用: rAF を待たずに保留中の描画を実行する */
  __flushRenderForTest(): void {
    this._renderDirty();
  }

  // --- shadow construction ---

  private _buildShadow(): void {
    const shadow = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE_TEXT;
    shadow.append(style);

    const badge = document.createElement("button");
    badge.className = "badge";
    badge.title = "wcstack DevTools";
    badge.textContent = "WCS";
    const badgeCount = document.createElement("span");
    badgeCount.className = "badge-count";
    badgeCount.hidden = true;
    badge.append(badgeCount);
    badge.addEventListener("click", () => this.toggle());
    shadow.append(badge);
    this._badge = badge;
    this._badgeCount = badgeCount;

    const panel = document.createElement("div");
    panel.className = "panel dock-bottom";
    panel.hidden = true;

    const header = document.createElement("header");
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = "wcstack devtools";
    header.append(title);

    // 失敗の数。tools の外に置くのは、右ドック（420px）で tools が横スクロールに縮んでも
    // 見えているため。押すと Timeline が失敗の行だけになる（もう一度押すと戻る）
    const failuresButton = this._headerButton(header, "0 failures", "show only failures in the timeline");
    failuresButton.classList.add("failures");
    failuresButton.dataset["role"] = "failures";
    failuresButton.addEventListener("click", () => {
      this._failuresOnly = !this._failuresOnly;
      failuresButton.setAttribute("aria-pressed", String(this._failuresOnly));
      this._markDirty("timeline");
    });
    this._failuresButton = failuresButton;

    // 中間のグループ（ツリー選択・pick・⏸・🗑）。幅が足りないときはここが縮んで横に
    // スクロールし、dock と × はヘッダーの右端に残る
    const tools = document.createElement("div");
    tools.className = "tools";
    header.append(tools);

    const stateSelect = document.createElement("select");
    stateSelect.title = "state element";
    stateSelect.addEventListener("change", () => {
      this._selectedRosterKey = stateSelect.value || null;
      this._selectedPath = null;
      this._expanded.clear();
      this._markDirty("state");
      this._markDirty("wiring");
    });
    tools.append(stateSelect);
    this._stateSelect = stateSelect;

    const pickButton = this._headerButton(tools, "⌖ pick", "pick a page element");
    pickButton.addEventListener("click", () => {
      if (this._pickMode) {
        this._exitPickMode();
      } else {
        this._enterPickMode();
      }
      pickButton.setAttribute("aria-pressed", String(this._pickMode));
    });
    pickButton.dataset["role"] = "pick";

    const pauseButton = this._headerButton(tools, "⏸", "pause timeline");
    pauseButton.addEventListener("click", () => {
      const core = this._core;
      if (core === null) {
        return;
      }
      core.paused = !core.paused;
      pauseButton.setAttribute("aria-pressed", String(core.paused));
    });
    pauseButton.dataset["role"] = "pause";

    const clearButton = this._headerButton(tools, "🗑", "clear timeline");
    clearButton.addEventListener("click", () => {
      this._core?.clearTimeline();
    });
    clearButton.dataset["role"] = "clear";

    const dockButton = this._headerButton(header, "dock", "toggle dock position");
    dockButton.addEventListener("click", () => {
      const next = (this.getAttribute("dock") ?? "bottom") === "bottom" ? "right" : "bottom";
      this.setAttribute("dock", next);
    });
    dockButton.dataset["role"] = "dock";

    const closeButton = this._headerButton(header, "×", "close");
    closeButton.addEventListener("click", () => this.toggle(false));
    closeButton.dataset["role"] = "close";

    panel.append(header);

    const panes = document.createElement("div");
    panes.className = "panes";
    for (const [name, heading] of [
      ["state", "State"],
      ["wiring", "Wiring"],
      ["timeline", "Timeline"],
    ] as const) {
      const pane = document.createElement("section");
      pane.className = `pane pane-${name}`;
      const h3 = document.createElement("h3");
      h3.textContent = heading;
      const body = document.createElement("div");
      body.className = "pane-body";
      pane.append(h3, body);
      panes.append(pane);
      this._paneElements[name] = body;
      if (name === "timeline") {
        this._timelineHeading = h3;
      }
    }
    // 押している間に State ペインを描き直すと、押した行が消えてクリックが成立しない
    // （値が毎フレーム変わるページ）。離すまで待つ
    this._paneElements["state"]!.parentElement!.addEventListener("pointerdown", () => {
      this._holdStateWhilePressed();
    });
    panel.append(panes);
    shadow.append(panel);
    this._panel = panel;

    const highlightLayer = document.createElement("div");
    highlightLayer.className = "hl-layer";
    shadow.append(highlightLayer);
    this._highlightLayer = highlightLayer;
  }

  private _headerButton(container: HTMLElement, label: string, title: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.textContent = label;
    button.title = title;
    button.setAttribute("aria-pressed", "false");
    container.append(button);
    return button;
  }

  // --- open/close/dock/hotkey ---

  get open(): boolean {
    return this.hasAttribute("open");
  }

  toggle(force?: boolean): void {
    const next = force ?? !this.open;
    if (next) {
      this.setAttribute("open", "");
    } else {
      this.removeAttribute("open");
    }
  }

  private _applyOpen(): void {
    // shadowRoot 構築後にしか呼ばれない（attributeChangedCallback 側でガード済み）
    this._panel!.hidden = !this.open;
    this._badge!.hidden = this.open;
    if (this.open) {
      this._markDirty("state");
      this._markDirty("wiring");
      this._markDirty("timeline");
    }
  }

  private _applyDock(): void {
    // shadowRoot 構築後にしか呼ばれない（attributeChangedCallback 側でガード済み）
    const dock = this.getAttribute("dock") === "right" ? "right" : "bottom";
    this._panel!.classList.toggle("dock-right", dock === "right");
    this._panel!.classList.toggle("dock-bottom", dock === "bottom");
  }

  private _installHotkey(): void {
    const spec = this.getAttribute("hotkey") ?? "Alt+Shift+D";
    if (spec === "none") {
      return;
    }
    const parts = spec.split("+").map((part) => part.trim().toLowerCase());
    const key = parts[parts.length - 1];
    const alt = parts.includes("alt");
    const shift = parts.includes("shift");
    const ctrl = parts.includes("ctrl");
    const meta = parts.includes("meta");
    this._hotkeyHandler = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() === key &&
        event.altKey === alt &&
        event.shiftKey === shift &&
        event.ctrlKey === ctrl &&
        event.metaKey === meta
      ) {
        event.preventDefault();
        this.toggle();
      }
    };
    window.addEventListener("keydown", this._hotkeyHandler);
  }

  private _uninstallHotkey(): void {
    if (this._hotkeyHandler !== null) {
      window.removeEventListener("keydown", this._hotkeyHandler);
      this._hotkeyHandler = null;
    }
  }

  // --- pick mode ---

  private _enterPickMode(): void {
    // 呼び出し元（pick ボタン）が toggle 済みのため、ここでは常に開始でよい
    this._pickMode = true;
    // click を capture で奪う（誤操作防止、devtools-tag-design.md G-U2 の既定側）
    this._pickHandler = (event: MouseEvent) => {
      const target = event.target as Node;
      // devtools 自身（実ブラウザでは retarget されて host、shadow 非 retarget 環境では
      // shadow 内ノード）は pick 対象外
      if (target.getRootNode() === this.shadowRoot || target === this) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this._pickedNode = target;
      this._selectedPath = null;
      this._exitPickMode();
      this._markDirty("wiring");
    };
    document.addEventListener("click", this._pickHandler, { capture: true });
  }

  private _exitPickMode(): void {
    if (this._pickHandler !== null) {
      document.removeEventListener("click", this._pickHandler, { capture: true });
      this._pickHandler = null;
    }
    this._pickMode = false;
    const pickButton = this.shadowRoot?.querySelector('button[data-role="pick"]');
    pickButton?.setAttribute("aria-pressed", "false");
  }

  // --- rendering ---

  private _markDirty(pane: PaneName): void {
    this._dirtyPanes.add(pane);
    if (this._renderScheduled) {
      return;
    }
    this._renderScheduled = true;
    requestAnimationFrame(() => {
      this._renderDirty();
    });
  }

  private _renderDirty(): void {
    this._renderScheduled = false;
    if (this._core === null || this.shadowRoot === null) {
      this._dirtyPanes.clear();
      return;
    }
    const dirty = this._dirtyPanes;
    this._dirtyPanes = new Set();
    if (dirty.has("state")) {
      if (this._stateHeld()) {
        // 編集中・押下中は今の DOM のまま。印だけ残し、終わったときに描く（_releaseState）
        this._dirtyPanes.add("state");
      } else {
        this._renderStatePane();
      }
    }
    if (dirty.has("wiring")) {
      this._renderWiringPane();
    }
    if (dirty.has("timeline")) {
      // 数はパネルが閉じていても描く — 閉じたバッジに出すのが目的
      this._renderFailureCount();
      this._renderTimelinePane();
    }
  }

  /**
   * State ペインの描き直しを待つべきか: インライン編集の入力欄にフォーカスがあるか、
   * ペインの中でポインタが押されている。描き直すと入力欄（打ちかけの値）や押した行が消える。
   * フォーカスで見るのは、パネルを閉じる・ノードを外すなど blur の来ない抜け方でも
   * 待ち続けないため。
   */
  private _stateHeld(): boolean {
    if (this._statePointerDown) {
      return true;
    }
    // 外れた（描き直しで消えた）入力欄はフォーカスを持てないので、これだけで足りる
    return this._editInput !== null && this.shadowRoot!.activeElement === this._editInput;
  }

  /** 待たせていた State ペインの描き直しを流す（保留が無ければ何もしない）。 */
  private _releaseState(): void {
    if (this._dirtyPanes.has("state")) {
      this._markDirty("state");
    }
  }

  private _holdStateWhilePressed(): void {
    this._statePointerDown = true;
    // 離した場所はペインの外かもしれない（ドラッグ）。window で受けて、受けたら外す
    const release = (): void => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      this._statePointerDown = false;
      this._releaseState();
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
  }

  private _rosterKey(entry: IRosterEntry): string {
    return `${entry.sourceId}:${entry.label}`;
  }

  private _selectedRoster(): IRosterEntry | null {
    const core = this._core!;
    const roster = core.getRoster();
    if (roster.length === 0) {
      return null;
    }
    const found = roster.find((entry) => this._rosterKey(entry) === this._selectedRosterKey);
    return found ?? roster[0];
  }

  private _renderStatePane(): void {
    // 描き直しで今の入力欄は消える（編集中ならここへは来ない — _stateHeld）
    this._editInput = null;
    const body = this._paneElements["state"]!;
    // スクロール位置は描き直しの前後で保つ。中身を空にした瞬間にレイアウトが走ると
    // （値の読み出しがページの getter を通る）スクロールが 0 に詰められうる
    const scroller = body.parentElement!;
    const scrollTop = scroller.scrollTop;
    this._renderStateBody(body);
    scroller.scrollTop = scrollTop;
  }

  private _renderStateBody(body: HTMLElement): void {
    const core = this._core!;
    const select = this._stateSelect!;
    const roster = core.getRoster();
    const selected = this._selectedRoster();

    select.replaceChildren(
      ...roster.map((entry) => {
        const option = document.createElement("option");
        option.value = this._rosterKey(entry);
        option.textContent = `${entry.label} (${entry.sourceId.slice(0, 12)})`;
        option.selected = selected !== null && this._rosterKey(entry) === this._rosterKey(selected);
        return option;
      })
    );

    body.replaceChildren();
    if (selected === null) {
      body.append(this._emptyRow("no <wcs-state> elements observed"));
      return;
    }
    this._selectedRosterKey = this._rosterKey(selected);
    const keys = core.keysOf(selected);
    if (keys.length === 0) {
      body.append(this._emptyRow("no readable keys (runtime without keys() API?)"));
      // keys が読めないランタイムでも overlays は独立に読める可能性があるため出す
      this._renderOverlaysSection(body, selected);
      this._renderKeyedSection(body, selected);
      return;
    }
    for (const key of keys) {
      this._renderTreeNode(body, selected, { path: key, indexes: [] }, key, 0);
    }
    this._renderOverlaysSection(body, selected);
    this._renderKeyedSection(body, selected);
  }

  /**
   * 選択ツリーの鍵付き購読セクション（keyedSubscriptions — protocol v2 追補・要件 D17）。
   * `$eq` / `$eqPath` / `$eqIndex` の購読は依存グラフの動的な変化で、上の状態ツリーにも
   * Wiring の台帳にも現れない。path ごとに購読の数と最後の値を出し、getter 由来の path で
   * 追跡付きの読みに落ちたもの（変わるたびに読む getter が全部再評価される）を warn で目立たせる。
   * 未提供の旧ランタイム（null）と `$eq` 系が一度も評価されていないツリー（空配列）では出さない。
   * pull の時機は Overlays と同じく State ペインの再描画に乗る。
   */
  private _renderKeyedSection(body: HTMLElement, entry: IRosterEntry): void {
    const summaries = this._core!.keyedSubscriptionsOf(entry);
    if (summaries === null || summaries.length === 0) {
      return;
    }
    const heading = document.createElement("h3");
    heading.className = "overlays-heading";
    heading.textContent = `Keyed selection (${summaries.length} path${summaries.length === 1 ? "" : "s"})`;
    body.append(heading);
    for (const summary of summaries) {
      body.append(this._keyedRow(summary));
    }
  }

  /** 鍵付き購読 1 path の描画（path・購読の数・最後の値、または追跡付きへの落ち）。 */
  private _keyedRow(summary: IKeyedSubscriptionSummaryLike): HTMLElement {
    const row = document.createElement("div");
    row.className = "keyed-row";
    const path = document.createElement("span");
    path.className = "path";
    path.textContent = summary.path;
    row.append(path);
    if (summary.tracked) {
      const badge = document.createElement("span");
      badge.className = "badge-tag warn";
      badge.textContent = "tracked";
      badge.title = "the path is a getter or under one, so $eq cannot subscribe by key: every getter that reads it re-evaluates when it changes";
      row.append(document.createTextNode(" "), badge);
    }
    const details: string[] = [];
    // 空になった鍵は台帳から消えるので、鍵があれば行もある
    if (summary.rows > 0) {
      details.push(`rows ${summary.rows} · keys ${summary.keys}`);
    }
    if (summary.lists > 0) {
      details.push(`list watchers ${summary.lists}`);
    }
    if (!summary.tracked) {
      details.push(`last ${formatValue(summary.lastValue, 1)}`);
    }
    const detail = document.createElement("span");
    detail.className = "detail";
    detail.textContent = details.length > 0 ? ` ${details.join(" · ")}` : "";
    row.append(detail);
    return row;
  }

  /**
   * 選択ツリーのマウント記録セクション（overlays — protocol v2・D20 の可視化）。
   * マウントの私有キー・getter はオーバーレイ専用アドレス空間（マーカー `#m<id>`）に
   * 住み、上の状態ツリー（keys/read）には現れないため、ここが唯一の可視面。
   * overlays 未提供の旧ランタイム（null）ではセクションごと出さない（後方互換）。
   * マウント無し（空配列）も見出しだけ残さない。pull は State ペインの再描画
   * （roster / sources 変更・ツリー切替）にそのまま乗る — 専用 polling は足さない
   * （観測者効果の排除、devtools-tag-design.md の rAF 合流と同じ姿勢）。
   */
  private _renderOverlaysSection(body: HTMLElement, entry: IRosterEntry): void {
    const overlays = this._core!.overlaysOf(entry);
    if (overlays === null || overlays.length === 0) {
      return;
    }
    const heading = document.createElement("h3");
    heading.className = "overlays-heading";
    heading.textContent = `Overlays (${overlays.length} mount${overlays.length === 1 ? "" : "s"})`;
    body.append(heading);
    for (const overlay of overlays) {
      body.append(this._overlayRow(overlay));
    }
  }

  /** マウント記録 1 件の描画（マーカー・コンポーネント・マウント表・私有面）。 */
  private _overlayRow(overlay: IMountOverlaySummaryLike): HTMLElement {
    const row = document.createElement("div");
    row.className = "overlay-row";
    const marker = document.createElement("span");
    marker.className = "badge-tag";
    marker.textContent = overlay.marker;
    const tag = document.createElement("span");
    tag.className = "prop";
    tag.textContent = `<${overlay.componentTag}>`;
    const prop = document.createElement("span");
    prop.className = "path";
    // stateProp はホスト側の `state[.sub]:` 宣言の書き手語彙
    prop.textContent = overlay.stateProp;
    row.append(marker, document.createTextNode(" "), tag, document.createTextNode(" "), prop);
    const details: string[] = [];
    for (const entry of overlay.mountTable) {
      // 内側接頭辞が空 = ルートエントリ。外側パスへの対応で読ませる
      details.push(`${entry.inner === "" ? "(root)" : entry.inner} → ${entry.outer}`);
    }
    if (overlay.delta > 0) {
      details.push(`Δ${overlay.delta}`);
    }
    if (overlay.privateKeys.length > 0) {
      details.push(`private: ${overlay.privateKeys.join(", ")}`);
    }
    // 公開 getter の公開パス。オーバーレイ export より前の v2 ランタイムは
    // フィールドを持たないので `?? []` で受ける（protocol §3）
    const exports = overlay.exports ?? [];
    if (exports.length > 0) {
      details.push(`exports: ${exports.join(", ")}`);
    }
    if (overlay.getterKeys.length > 0) {
      details.push(`getters: ${overlay.getterKeys.join(", ")}`);
    }
    if (details.length > 0) {
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = ` ${details.join(" · ")}`;
      row.append(detail);
    }
    return row;
  }

  private _renderTreeNode(
    container: HTMLElement,
    entry: IRosterEntry,
    ref: ITreeNodeRef,
    label: string,
    depth: number
  ): void {
    const core = this._core!;
    let value: unknown;
    let readable = true;
    try {
      value = core.readValue(entry, ref.path, ref.indexes);
    } catch {
      readable = false;
    }

    const row = document.createElement("div");
    row.className = "tree-row";
    row.style.paddingLeft = `${depth * 14}px`;

    const expandable = readable && isExpandable(value);
    const key = nodeKeyOf(ref);
    const expanded = expandable && this._expanded.has(key);

    const toggle = document.createElement("span");
    toggle.className = "toggle";
    toggle.textContent = expandable ? (expanded ? "▾" : "▸") : "";
    if (expandable) {
      toggle.addEventListener("click", () => {
        if (this._expanded.has(key)) {
          this._expanded.delete(key);
        } else {
          this._expanded.add(key);
        }
        this._markDirty("state");
      });
    }
    row.append(toggle);

    const keySpan = document.createElement("span");
    keySpan.className = "key";
    keySpan.textContent = `${label}:`;
    keySpan.title = ref.path;
    keySpan.addEventListener("click", () => {
      this._selectedPath = ref.path;
      this._pickedNode = null;
      this._markDirty("wiring");
      this._highlightPath(entry, ref.path);
    });
    row.append(keySpan);

    const valueSpan = document.createElement("span");
    valueSpan.className = "value";
    if (!readable) {
      valueSpan.textContent = "(unreadable getter)";
    } else {
      valueSpan.textContent = formatValue(value, 1);
      const editable = value === null || typeof value !== "object";
      if (editable && typeof value !== "function") {
        valueSpan.classList.add("editable");
        valueSpan.title = "click to edit";
        valueSpan.addEventListener("click", () => {
          this._beginEdit(row, valueSpan, entry, ref, value);
        });
      }
    }
    row.append(valueSpan);
    container.append(row);

    if (expanded) {
      if (Array.isArray(value)) {
        const limit = Math.min(value.length, LIST_CHILD_LIMIT);
        for (let index = 0; index < limit; index++) {
          this._renderTreeNode(
            container,
            entry,
            { path: `${ref.path}.*`, indexes: [...ref.indexes, index] },
            `[${index}]`,
            depth + 1
          );
        }
        if (value.length > limit) {
          const more = this._emptyRow(`…(${value.length} items)`);
          more.style.paddingLeft = `${(depth + 1) * 14}px`;
          container.append(more);
        }
      } else {
        for (const childKey of Object.keys(value as Record<string, unknown>)) {
          this._renderTreeNode(
            container,
            entry,
            { path: `${ref.path}.${childKey}`, indexes: ref.indexes },
            childKey,
            depth + 1
          );
        }
      }
    }
  }

  private _beginEdit(
    row: HTMLElement,
    valueSpan: HTMLElement,
    entry: IRosterEntry,
    ref: ITreeNodeRef,
    current: unknown
  ): void {
    const input = document.createElement("input");
    input.value = typeof current === "string" ? current : String(current);
    const commit = (): void => {
      this._editInput = null;
      // 編集は通常のリアクティブパイプラインを通る（devtools-tag-design.md §3.1）
      this._core?.writeValue(entry, ref.path, coerceInput(input.value), ref.indexes);
      this._markDirty("state");
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        commit();
      } else if (event.key === "Escape") {
        this._editInput = null;
        this._markDirty("state");
      }
    });
    // フォーカスが外れたら、待たせていた描き直しを流す（入力欄はそれで消える = 取り消し）。
    // 待たせていなければ入力欄はそのまま残る（従来どおり）
    input.addEventListener("blur", () => {
      this._releaseState();
    });
    row.replaceChild(input, valueSpan);
    this._editInput = input;
    input.focus();
  }

  private _renderWiringPane(): void {
    const core = this._core!;
    const body = this._paneElements["wiring"]!;
    body.replaceChildren();

    // 配線一覧 / カバレッジのビュートグル（devtools-tag-design.md §3.2 / 設計 §4）
    const tabs = document.createElement("div");
    tabs.className = "wiring-tabs";
    for (const [view, label] of [["wiring", "wiring"], ["coverage", "coverage"]] as const) {
      const button = document.createElement("button");
      button.textContent = label;
      if (this._wiringView === view) {
        button.classList.add("active");
      }
      button.addEventListener("click", () => {
        this._wiringView = view;
        this._markDirty("wiring");
      });
      tabs.append(button);
    }
    body.append(tabs);

    if (this._wiringView === "coverage") {
      this._renderCoverageView(body);
      return;
    }

    let entries: IWiringEntry[];
    let contextLabel: string;
    if (this._pickedNode !== null) {
      entries = core.getWiringForNode(this._pickedNode);
      const target = this._pickedNode;
      contextLabel =
        target instanceof Element ? `<${target.tagName.toLowerCase()}>` : target.nodeName;
    } else if (this._selectedPath !== null) {
      const selected = this._selectedRoster();
      // 選択中のツリーでスコープ（複数ツリーの同名パスを混ぜない）
      entries =
        selected !== null ? core.getWiringForPath(this._selectedPath, selected.summary.element) : [];
      contextLabel = this._selectedPath;
    } else {
      entries = core.getAllWiring();
      contextLabel = "all";
    }

    const info = document.createElement("div");
    info.textContent = `context: ${contextLabel} — ${entries.length} live binding${entries.length === 1 ? "" : "s"}`;
    body.append(info);

    if (entries.length > 0) {
      for (const entry of entries) {
        body.append(this._wiringRow(entry));
      }
      return;
    }

    // ライブ台帳が空 → declared ビューへフォールバック（protocol §6）。
    // ランタイムが getDeclaredBindings を実装していれば正本パーサの宣言集合を使い、
    // 旧ランタイムだけ簡易パーサ（declaredScan — bindTextParser 非追随）に落ちる。
    const canonical = core.getCanonicalDeclared();
    const selected = this._selectedRoster();
    const legacy =
      canonical === null && selected !== null ? scanDeclaredBindings(this._scanRootOf(selected)) : [];
    if ((canonical?.length ?? 0) === 0 && legacy.length === 0) {
      body.append(this._emptyRow("no bindings observed"));
      return;
    }
    const notice = document.createElement("div");
    notice.className = "notice";
    const tag = document.createElement("span");
    tag.className = "badge-tag declared";
    tag.textContent = canonical !== null ? "declared (canonical)" : "declared";
    notice.append(tag, document.createTextNode(" attached late — reload to capture live bindings "));
    const reload = document.createElement("button");
    reload.textContent = "reload";
    reload.addEventListener("click", () => {
      location.reload();
    });
    notice.append(reload);
    body.append(notice);
    if (canonical !== null) {
      for (const entry of canonical) {
        body.append(this._canonicalDeclaredRow(entry));
      }
    } else {
      for (const entry of legacy) {
        body.append(this._declaredRow(entry));
      }
    }
  }

  /**
   * カバレッジビュー: 宣言（watchPaths / token 宣言 / canonical declared）×
   * 実測（発火・emit・attach）の突合表。観測開始以降の実測であることを常時明示する
   * （protocol §6 — 台帳の過去は再構成できない）。
   */
  private _renderCoverageView(body: HTMLElement): void {
    const core = this._core!;
    const since = core.observingSince;
    const info = document.createElement("div");
    // 壁時計表示（performance.now 原点からの換算）。「ページ内経過秒」だと
    // devtools を後から開いたときに観測開始点として読めない。
    const sinceLabel = since === null
      ? null
      : new Date(Date.now() - (performance.now() - since)).toLocaleTimeString();
    info.textContent = sinceLabel === null
      ? "not observing"
      : `observing since ${sinceLabel} (declared vs measured after this point)`;
    body.append(info);

    // 選択中のツリーでスコープ（複数ツリーの同名 watch パス / token 名を混ぜない —
    // wiring のパス文脈と同じ流儀。protocol v2 追補のツリー識別が実測面を分ける）
    const selected = this._selectedRoster();
    const report = core.getCoverageReport(selected?.summary.element);
    if (report.length === 0) {
      body.append(this._emptyRow("nothing declared to cover"));
      return;
    }
    for (const entry of report) {
      const row = document.createElement("div");
      row.className = "wiring-row";
      const kind = document.createElement("span");
      kind.className = "badge-tag";
      kind.textContent = entry.kind;
      const status = document.createElement("span");
      status.className = "badge-tag";
      status.textContent = entry.count > 1 ? `${entry.status} ×${entry.count}` : entry.status;
      if (entry.status === "never" || entry.status === "never-attached"
        || entry.status === "emitted-unheard") {
        // 「宣言したのに一度も効いていない」= このビューの主役。空撃ちも同列の warn
        status.classList.add("warn");
      } else if (entry.status === "prerequisite-missing") {
        // 発火前提が未成立（未発火とは別問題）— declared 系の淡色で区別
        status.classList.add("declared");
      }
      const label = document.createElement("span");
      label.className = "path";
      label.textContent = ` ${entry.name} `;
      row.append(kind, document.createTextNode(" "), label, status);
      if (entry.note !== null) {
        // note はホバー頼み（title）にせず常時表示する — 前提未成立の理由は
        // このビューの本文情報で、ツールチップだと存在に気づけない
        const note = document.createElement("span");
        note.className = "detail";
        note.textContent = ` ${entry.note}`;
        row.append(note);
      }
      body.append(row);
    }
  }

  /** canonical declared（正本パーサ由来・宣言集合）の 1 行。 */
  private _canonicalDeclaredRow(entry: IDeclaredBindingLike): HTMLElement {
    const row = document.createElement("div");
    row.className = "wiring-row";
    const type = document.createElement("span");
    type.className = "badge-tag declared";
    type.textContent = entry.origin;
    const prop = document.createElement("span");
    prop.className = "prop";
    prop.textContent = entry.propName;
    const path = document.createElement("span");
    path.className = "path";
    const filters = entry.outFilters.map((f) => ` | ${f.filterName}(${f.args.join(",")})`).join("");
    path.textContent = `${entry.statePathName}${filters}`;
    row.append(type, document.createTextNode(" "), prop, document.createTextNode(" ← "), path);
    if (entry.node !== null) {
      const target = entry.node;
      row.addEventListener("click", () => {
        this._highlightNodes([target]);
      });
    }
    return row;
  }

  private _scanRootOf(entry: IRosterEntry): ParentNode {
    // instanceof はテスト環境（happy-dom）の Document 実体と一致しないことがあるため
    // nodeType で判定する（DOCUMENT_FRAGMENT_NODE は ShadowRoot を含む）
    const rootNode = entry.rootNode;
    if (
      rootNode.nodeType === Node.DOCUMENT_NODE ||
      rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE
    ) {
      return rootNode as unknown as ParentNode;
    }
    return document;
  }

  private _wiringRow(entry: IWiringEntry): HTMLElement {
    const row = document.createElement("div");
    row.className = "wiring-row";
    const prop = document.createElement("span");
    prop.className = "prop";
    prop.textContent = entry.propName;
    const arrow = document.createTextNode(" ← ");
    const path = document.createElement("span");
    path.className = "path";
    path.textContent = entry.path;
    const type = document.createElement("span");
    type.className = "badge-tag";
    type.textContent = entry.bindingType;
    row.append(type, document.createTextNode(" "));
    // ランタイムが「解決しない」と報告したパスなら印を付ける（ledger-repair: pick が
    // `textContent ← rows.*.amountLabl` を印なしで並べ、配線が死んでいると読めなかった）。
    // 行は折り返さず狭いペインでは右が切れるので、型バッジのすぐ後ろに置く
    const unresolved = this._core!.getUnresolvedReport(entry);
    if (unresolved !== null) {
      const mark = document.createElement("span");
      mark.className = "badge-tag warn";
      mark.textContent = "unresolved";
      mark.title = `"${unresolved.path}" does not resolve on the state: "${unresolved.missingSegment}" is not declared`
        + ` (reported by the runtime for a ${unresolved.source}). Updates to this path are dropped.`;
      row.append(mark, document.createTextNode(" "));
    }
    row.append(prop, arrow, path);
    row.addEventListener("click", () => {
      const binding = entry.bindingRef.deref();
      if (binding !== undefined) {
        this._highlightNodes([binding.node, binding.replaceNode]);
      }
    });
    return row;
  }

  private _declaredRow(entry: IDeclaredBinding): HTMLElement {
    const row = document.createElement("div");
    row.className = "wiring-row";
    const type = document.createElement("span");
    type.className = "badge-tag declared";
    type.textContent = entry.origin;
    const prop = document.createElement("span");
    prop.className = "prop";
    prop.textContent = entry.propName;
    const path = document.createElement("span");
    path.className = "path";
    path.textContent = entry.path;
    row.append(type, document.createTextNode(" "), prop, document.createTextNode(" ← "), path);
    row.addEventListener("click", () => {
      this._highlightNodes([entry.element]);
    });
    return row;
  }

  /**
   * 失敗の数をバッジとヘッダーに描く（ledger-repair: 72 行の timeline に埋もれた 2 行の失敗が
   * 「失敗は出ない」と読まれた）。数が 0 ならバッジは従来どおりの見た目のまま。
   */
  private _renderFailureCount(): void {
    const count = this._core!.failureCount;
    const label = `${count} failure${count === 1 ? "" : "s"}`;
    const badge = this._badge!;
    const badgeCount = this._badgeCount!;
    badgeCount.hidden = count === 0;
    badgeCount.textContent = count === 0 ? "" : count > 99 ? "99+" : String(count);
    badge.classList.toggle("has-failures", count > 0);
    badge.title = count === 0 ? "wcstack DevTools" : `wcstack DevTools — ${label}`;
    badge.setAttribute("aria-label", badge.title);
    const button = this._failuresButton!;
    button.textContent = count === 0 ? label : `⚠ ${label}`;
    button.classList.toggle("has-failures", count > 0);
  }

  private _renderTimelinePane(): void {
    const core = this._core!;
    const body = this._paneElements["timeline"]!;
    const failuresOnly = this._failuresOnly;
    // 失敗だけの表示は失敗の ring buffer から描く（timeline から押し出された失敗も残っている）
    const entries = failuresOnly ? core.getFailures() : core.getTimeline();
    const start = Math.max(0, entries.length - TIMELINE_RENDER_LIMIT);
    // 描かない分。失敗は failureCount が buffer から落ちた分も数えているので、そこから引く
    const earlier = failuresOnly ? core.failureCount - (entries.length - start) : start;
    const rows: HTMLElement[] = [];
    if (earlier > 0) {
      rows.push(this._emptyRow(`…(${earlier} earlier ${failuresOnly ? "failures" : "entries"})`));
    }
    for (let index = start; index < entries.length; index++) {
      rows.push(this._timelineRow(entries[index]));
    }
    if (rows.length === 0) {
      rows.push(this._emptyRow(failuresOnly ? "no failures recorded" : "no activity yet"));
    }
    this._timelineHeading!.textContent = failuresOnly ? "Timeline — failures only" : "Timeline";
    body.replaceChildren(...rows);
    body.scrollTop = body.scrollHeight;
  }

  private _timelineRow(entry: ITimelineEntry): HTMLElement {
    const row = document.createElement("div");
    row.className = "timeline-row";
    const time = document.createElement("span");
    time.className = "t";
    time.textContent = `${(entry.time / 1000).toFixed(3)}s `;
    const kind = document.createElement("span");
    kind.className = "badge-tag kind";
    kind.textContent = entry.kind;
    // subscriber 0 の command/event 空撃ちは警告表示（devtools-tag-design.md §3.2）
    if (entry.subscriberCount === 0) {
      kind.classList.add("warn");
      kind.title = "emitted with no subscribers";
    }
    // `$watch` の失敗はランタイムが握って drain を守るため、ここが唯一の
    // 「気づける場所」になる。空撃ちと同じ warn 表示に乗せる。
    if (entry.kind === "watch-error" || entry.kind === "watch-chain-limit") {
      kind.classList.add("warn");
      kind.title = entry.kind === "watch-error"
        ? "a $watch or $scan failure (read, handler, fold or write — see the phase in the detail); the runtime isolated it (console.error only)"
        : "a $watch write chain hit the depth limit and was cut off";
    }
    // 描画の循環の打ち切り（#338）もランタイムは console に出すだけで続行する（バッチの binding は未適用）
    if (entry.kind === "render-chain-limit") {
      kind.classList.add("warn");
      kind.title = "writes made while rendering kept starting new batches; the chain hit the depth limit and this batch was not rendered";
    }
    // 配線の死（解決しないパス）と隔離された適用失敗も、ランタイムが console に
    // 出すだけで続行する ＝ 見ていなければ気づけない種類なので warn に乗せる。
    if (entry.kind === "path-unresolved" || entry.kind === "binding-apply-error") {
      kind.classList.add("warn");
      kind.title = entry.kind === "path-unresolved"
        ? "a wired path does not resolve on the state; its updates are dropped"
        : "a binding threw while applying; the runtime isolated it (console.error only)";
    }
    // 伝播の打ち切りと契約 drift も「黙って起きる異常」なので warn に乗せる。
    // suppressed / coalesced は定常動作（エコー抑止・合流）のため通常表示。
    if (entry.kind === "propagation-hop-limit" || entry.kind === "contract-drift") {
      kind.classList.add("warn");
      kind.title = entry.kind === "propagation-hop-limit"
        ? "a two-way propagation chain hit the hop limit and was cut off"
        : "sidecar manifest drifted from the live wcBindable declaration (live wins)";
    }
    const label = document.createElement("span");
    label.className = "label";

    label.textContent = ` ${entry.label} `;
    const detail = document.createElement("span");
    detail.className = "detail";
    detail.textContent = entry.detail;
    row.append(time, kind, label, detail);
    return row;
  }

  private _emptyRow(text: string): HTMLElement {
    const row = document.createElement("div");
    row.className = "empty";
    row.textContent = text;
    return row;
  }

  // --- highlight ---

  private _highlightPath(entry: IRosterEntry, path: string): void {
    const core = this._core!;
    const nodes: Node[] = [];
    for (const wiring of core.getWiringForPath(path, entry.summary.element)) {
      const binding = wiring.bindingRef.deref();
      if (binding !== undefined) {
        nodes.push(binding.node, binding.replaceNode);
      }
    }
    this._highlightNodes(nodes);
  }

  private _highlightNodes(nodes: readonly Node[]): void {
    // shadowRoot 構築後にしか呼ばれない（各リスナーは _buildShadow 内で配線される）
    const layer = this._highlightLayer!;
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    layer.replaceChildren();
    const seen = new Set<Element>();
    for (const node of nodes) {
      const element = node instanceof Element ? node : node.parentElement;
      if (element === null || seen.has(element) || !element.isConnected) {
        continue;
      }
      seen.add(element);
      const rect = element.getBoundingClientRect();
      const box = document.createElement("div");
      box.className = "hl-box";
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      layer.append(box);
    }
    // 2 秒後に自動で消す（追従はしない — クリック時スナップショット表示）
    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null;
      layer.replaceChildren();
    }, 2000);
  }
}
