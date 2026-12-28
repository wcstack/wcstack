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

import { DevtoolsCore, IRosterEntry, IWiringEntry } from "../core/DevtoolsCore";
import { formatValue } from "../core/formatValue";
import { scanDeclaredBindings } from "../core/declaredScan";
import { STYLE_TEXT } from "./styles";
import {
  coerceInput,
  isExpandable,
  ITreeNodeRef,
  nodeKeyOf,
  renderCanonicalDeclaredRow,
  renderCoverageRow,
  renderDeclaredRow,
  renderEmptyRow,
  renderKeyedRow,
  renderOverlayRow,
  renderTimelineRow,
  renderWiringRow,
} from "./renderers";

type PaneName = "state" | "wiring" | "timeline";

/** タイムラインの DOM 描画上限（buffer とは別。§3.3 のバースト圧縮の一部） */
const TIMELINE_RENDER_LIMIT = 200;
/** リスト展開の 1 階層あたり表示件数上限 */
const LIST_CHILD_LIMIT = 20;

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
      body.append(renderEmptyRow("no <wcs-state> elements observed"));
      return;
    }
    this._selectedRosterKey = this._rosterKey(selected);
    const keys = core.keysOf(selected);
    if (keys.length === 0) {
      body.append(renderEmptyRow("no readable keys (runtime without keys() API?)"));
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
      body.append(renderKeyedRow(summary));
    }
  }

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
      body.append(renderOverlayRow(overlay));
    }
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
          const more = renderEmptyRow(`…(${value.length} items)`);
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

    const onHighlight = (nodes: readonly Node[]): void => this._highlightNodes(nodes);
    if (entries.length > 0) {
      for (const entry of entries) {
        body.append(renderWiringRow(entry, core.getUnresolvedReport(entry), onHighlight));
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
      body.append(renderEmptyRow("no bindings observed"));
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
        body.append(renderCanonicalDeclaredRow(entry, onHighlight));
      }
    } else {
      for (const entry of legacy) {
        body.append(renderDeclaredRow(entry, onHighlight));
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
    const sinceLabel = since === null
      ? null
      : new Date(Date.now() - (performance.now() - since)).toLocaleTimeString();
    info.textContent = sinceLabel === null
      ? "not observing"
      : `observing since ${sinceLabel} (declared vs measured after this point)`;
    body.append(info);

    const selected = this._selectedRoster();
    const report = core.getCoverageReport(selected?.summary.element);
    if (report.length === 0) {
      body.append(renderEmptyRow("nothing declared to cover"));
      return;
    }
    for (const entry of report) {
      body.append(renderCoverageRow(entry));
    }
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
    const entries = failuresOnly ? core.getFailures() : core.getTimeline();
    const start = Math.max(0, entries.length - TIMELINE_RENDER_LIMIT);
    const earlier = failuresOnly ? core.failureCount - (entries.length - start) : start;
    const rows: HTMLElement[] = [];
    if (earlier > 0) {
      rows.push(renderEmptyRow(`…(${earlier} earlier ${failuresOnly ? "failures" : "entries"})`));
    }
    for (let index = start; index < entries.length; index++) {
      rows.push(renderTimelineRow(entries[index]));
    }
    if (rows.length === 0) {
      rows.push(renderEmptyRow(failuresOnly ? "no failures recorded" : "no activity yet"));
    }
    this._timelineHeading!.textContent = failuresOnly ? "Timeline — failures only" : "Timeline";
    body.replaceChildren(...rows);
    body.scrollTop = body.scrollHeight;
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
