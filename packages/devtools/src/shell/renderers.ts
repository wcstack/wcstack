/**
 * shell/renderers.ts
 *
 * `<wcs-devtools>` の各ペインの行・値レンダリングと純粋なデータヘルパー。
 */

import { ICoverageEntry, ITimelineEntry, IUnresolvedPath, IWiringEntry } from "../core/DevtoolsCore";
import { formatValue } from "../core/formatValue";
import { IDeclaredBinding } from "../core/declaredScan";
import { IDeclaredBindingLike, IKeyedSubscriptionSummaryLike, IMountOverlaySummaryLike } from "../protocol/types";

export interface ITreeNodeRef {
  readonly path: string;
  readonly indexes: number[];
}

export function nodeKeyOf(ref: ITreeNodeRef): string {
  return `${ref.path}#${ref.indexes.join(",")}`;
}

export function isExpandable(value: unknown): boolean {
  if (Array.isArray(value)) {
    return true;
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function coerceInput(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    return text;
  }
}

export function renderEmptyRow(text: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "empty";
  row.textContent = text;
  return row;
}

/** 鍵付き購読 1 path の描画（path・購読の数・最後の値、または追跡付きへの落ち）。 */
export function renderKeyedRow(summary: IKeyedSubscriptionSummaryLike): HTMLElement {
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

/** マウント記録 1 件の描画（マーカー・コンポーネント・マウント表・私有面）。 */
export function renderOverlayRow(overlay: IMountOverlaySummaryLike): HTMLElement {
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
  prop.textContent = overlay.stateProp;
  row.append(marker, document.createTextNode(" "), tag, document.createTextNode(" "), prop);
  const details: string[] = [];
  for (const entry of overlay.mountTable) {
    details.push(`${entry.inner === "" ? "(root)" : entry.inner} → ${entry.outer}`);
  }
  if (overlay.delta > 0) {
    details.push(`Δ${overlay.delta}`);
  }
  if (overlay.privateKeys.length > 0) {
    details.push(`private: ${overlay.privateKeys.join(", ")}`);
  }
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

/** カバレッジビューの 1 行。 */
export function renderCoverageRow(entry: ICoverageEntry): HTMLElement {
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
    status.classList.add("warn");
  } else if (entry.status === "prerequisite-missing") {
    status.classList.add("declared");
  }
  const label = document.createElement("span");
  label.className = "path";
  label.textContent = ` ${entry.name} `;
  row.append(kind, document.createTextNode(" "), label, status);
  if (entry.note !== null) {
    const note = document.createElement("span");
    note.className = "detail";
    note.textContent = ` ${entry.note}`;
    row.append(note);
  }
  return row;
}

/** canonical declared（正本パーサ由来・宣言集合）の 1 行。 */
export function renderCanonicalDeclaredRow(
  entry: IDeclaredBindingLike,
  onHighlight: (nodes: readonly Node[]) => void,
): HTMLElement {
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
      onHighlight([target]);
    });
  }
  return row;
}

/** ライブ配線の 1 行。 */
export function renderWiringRow(
  entry: IWiringEntry,
  unresolved: IUnresolvedPath | null,
  onHighlight: (nodes: readonly Node[]) => void,
): HTMLElement {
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
      onHighlight([binding.node, binding.replaceNode]);
    }
  });
  return row;
}

/** レガシー declaredScan の 1 行。 */
export function renderDeclaredRow(
  entry: IDeclaredBinding,
  onHighlight: (nodes: readonly Node[]) => void,
): HTMLElement {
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
    onHighlight([entry.element]);
  });
  return row;
}

const TIMELINE_WARN_TITLES: Readonly<Record<string, string>> = {
  "watch-error": "a $watch or $scan failure (read, handler, fold or write — see the phase in the detail); the runtime isolated it (console.error only)",
  "watch-chain-limit": "a $watch write chain hit the depth limit and was cut off",
  "render-chain-limit": "writes made while rendering kept starting new batches; the chain hit the depth limit and this batch was not rendered",
  "path-unresolved": "a wired path does not resolve on the state; its updates are dropped",
  "binding-apply-error": "a binding threw while applying; the runtime isolated it (console.error only)",
  "propagation-hop-limit": "a two-way propagation chain hit the hop limit and was cut off",
  "contract-drift": "sidecar manifest drifted from the live wcBindable declaration (live wins)",
};

/** タイムラインの 1 行。 */
export function renderTimelineRow(entry: ITimelineEntry): HTMLElement {
  const row = document.createElement("div");
  row.className = "timeline-row";
  const time = document.createElement("span");
  time.className = "t";
  time.textContent = `${(entry.time / 1000).toFixed(3)}s `;
  const kind = document.createElement("span");
  kind.className = "badge-tag kind";
  kind.textContent = entry.kind;
  if (entry.subscriberCount === 0) {
    kind.classList.add("warn");
    kind.title = "emitted with no subscribers";
  }
  const warnTitle = TIMELINE_WARN_TITLES[entry.kind];
  if (warnTitle !== undefined) {
    kind.classList.add("warn");
    kind.title = warnTitle;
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
