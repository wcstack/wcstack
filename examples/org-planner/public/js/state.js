// みどり市 組織再編プランナー — the root state.
// Loaded with <wcs-state src="./js/state.js"> (a file, not an inline script, so that it can import ./lib/org.js:
// an inline state is imported from a blob:/data: URL and a relative import does not resolve there).
import {
  prepareTree, stripTree, cloneTree, findIndexPath, statePath, nodeAt, ancestorIds, checkMove,
  indexTree, indexFromColumns, computeDiff, normalizeQuery, KIND_LABEL, DIFF_LABEL,
  BOX, STAFF_BOX, GAP_X, GAP_Y,
} from "./lib/org.js";

/** @typedef {{ id: string, kind: string, name: string, capacity: number|null, title: string|null, open: boolean, chartOpen: boolean, hc?: number, children: OrgNode[] }} OrgNode */
/** @typedef {{ type: string, id: string, label?: string, fromParent?: string, fromIndex?: number, toParent?: string, toIndex?: number, before?: any, after?: any, node?: any, staffIds?: string[] }} Op */
/** @typedef {{ id: string, kind: string, staff: boolean, name: string, line2: string, badge: string, badgeKind: string, foldable: boolean, folded: boolean, x: number, y: number, w: number, h: number }} ChartBox */
/** @typedef {{ id: string, x1: number, y1: number, x2: number, y2: number, ym: number }} ChartLine */
/** @typedef {{ id: string, key: string, type: string, typeLabel: string, kind: string, kindLabel: string, name: string, detail: string }} DiffRow */
/** @typedef {{ id: string, name: string, title: string, kindLabel: string, where: string }} SearchRow */
/** @typedef {{ id: string, name: string, kindLabel: string, title: string, count: string }} MemberRow */

const HISTORY_LIMIT = 200;
const DRAFT_KEY_VERSION = 1;

// ---- per-page plumbing that is not state: pointer bookkeeping between frames, type-ahead buffer ----
// (methods only; no getter reads these)
let pending = null;      // the last pointer position not yet applied: { x, y }
let gesture = null;      // { mode: "pan"|"drag"|"maybe-drag", source, id, startX, startY, viewX, viewY, pointerId }
let typeahead = { text: "", at: 0 };
let suppressClick = false;

function deepTreeHit(x, y) {
  // The tree is nested shadow roots (one <org-node> per node): walk down while the hit is another <org-node>.
  let el = document.elementFromPoint(x, y);
  let host = el?.closest?.("org-node") ?? null;
  while (host && host.shadowRoot) {
    const inner = host.shadowRoot.elementFromPoint(x, y);
    const next = inner?.closest?.("org-node");
    if (!next || next === host) break;
    host = next;
  }
  return host?.getAttribute("data-id") ?? null;
}

function chartHit(x, y) {
  const el = document.elementFromPoint(x, y);
  const g = el?.closest?.("g.box");
  if (!g || g.classList.contains("staff")) return null;
  return g.getAttribute("data-id");
}

/** Find the <org-node> element of a node in one tree container, through the shadow roots of its ancestors. */
export function findNodeElement(container, chain) {
  let scope = container;
  let el = null;
  for (const id of chain) {
    el = scope?.querySelector(`org-node[data-id="${CSS.escape(id)}"]`);
    if (!el) return null;
    scope = el.shadowRoot;
  }
  return el;
}

export default {
  $recursion: { "tree.*": "children.*" },

  // ---------------------------------------------------------------- data
  /** @type {OrgNode[]} the tree on screen: [the plan's root] or [a copy of 現行] */
  tree: [],
  /** @type {OrgNode[]} 現行, for 比較 */
  base: [],
  /** @type {Record<string, {parentId: string|null, name: string, capacity: number|null, kind: string}>} */
  baseFacts: {},
  size: "normal",
  orgVersion: "",
  /** @type {{id: string|null, name: string, version: number, basedOn: string}} */
  plan: { id: null, name: "", version: 0, basedOn: "normal" },
  /** @type {{id: string, name: string, basedOn: string, version: number, updatedAt: string}[]} */
  plans: [],
  loading: true,
  message: "",
  errorText: "",
  dirty: false,

  /** @type {Op[]} */
  history: [],
  /** @type {Op[]} */
  future: [],

  // ---------------------------------------------------------------- UI
  routeName: "",
  /** @type {{id?: string}} */
  routeParams: {},
  routePath: "",
  navigateUrl: null,
  queryInput: "",
  query: "",
  selectedId: null,
  focusId: "o1",
  cutId: null,
  /** @type {{active: boolean, id: string|null, label: string, x: number, y: number, targetId: string|null, valid: boolean, reason: string, source: string}} */
  drag: { active: false, id: null, label: "", x: 0, y: 0, targetId: null, valid: false, reason: "", source: "" },
  showStaff: false,
  view: { x: 20, y: 20, k: 0.5 },
  panning: false,
  /** the drawn window of the chart, in chart units, snapped: "x0,y0,x1,y1" ("" = draw everything) */
  chartWin: "",
  renameText: "",
  capacityText: "",
  newUnitName: "",
  newPlanName: "",
  planNameText: "",
  conflict: null,
  saving: false,
  offline: false,
  /** @type {any} what <wcs-storage> keeps: the unsaved plan of this browser */
  draftSaved: null,
  /** what <wcs-storage> keeps: "<size>:<plan id>" of the plan open last, "" for 現行 */
  lastPlan: "",
  ready: false,

  // ---------------------------------------------------------------- I/O node slots
  orgUrl: null,
  plansFetch: { value: null, loading: false, error: null, status: 0 },
  saveFetch: { loading: false, error: null, status: 0 },
  $commandTokens: ["loadPlans", "loadPlan", "createPlan", "putPlan", "deletePlan", "frameStart", "frameStop"],
  $eventTokens: ["orgArrived", "planArrived", "planCreated", "planPut", "planDeleted", "plansArrived", "frame"],

  // ================================================================ recursive getters: one definition, every depth
  get "tree.**.isStaff"() { return this["tree.**.kind"] === "staff"; },
  get "tree.**.isLeaf"() { return this["tree.**.children"].length === 0; },
  get "tree.**.kindLabel"() { return KIND_LABEL[this["tree.**.kind"]]; },

  /** 現員: everyone under the node, at any depth (a 職員 counts 1). */
  get "tree.**.headcount"() {
    if (this["tree.**.kind"] === "staff") return 1;
    return this.$getAll("tree.**.children.*.headcount").reduce((a, b) => a + b, 0);
  },
  get "tree.**.countText"() {
    const kind = this["tree.**.kind"];
    if (kind === "staff") return "";
    const h = this["tree.**.headcount"];
    return kind === "unit" ? `現員 ${h} / 定員 ${this["tree.**.capacity"]}` : `現員 ${h}`;
  },
  get "tree.**.badgeKind"() {
    if (this["tree.**.kind"] !== "unit") return "";
    const d = this["tree.**.headcount"] - this["tree.**.capacity"];
    return d < 0 ? "under" : d > 0 ? "over" : "";
  },
  get "tree.**.badge"() {
    if (this["tree.**.kind"] !== "unit") return "";
    const d = this["tree.**.headcount"] - this["tree.**.capacity"];
    return d < 0 ? `欠員 ${-d}` : d > 0 ? `超過 ${d}` : "";
  },

  // search
  get "tree.**.match"() {
    const q = this.queryNorm;
    if (!q) return false;
    if (normalizeQuery(this["tree.**.name"]).includes(q)) return true;
    const t = this["tree.**.title"];
    return !!t && normalizeQuery(t).includes(q);
  },
  get "tree.**.descMatch"() {
    if (!this.queryNorm) return false;
    const m = this.$getAll("tree.**.children.*.match");
    if (m.some(Boolean)) return true;
    return this.$getAll("tree.**.children.*.descMatch").some(Boolean);
  },
  /** what the tree shows: opened by the user, or opened because a match is below it while a search is on */
  get "tree.**.expanded"() {
    if (this["tree.**.children"].length === 0) return false;
    return this["tree.**.open"] || this["tree.**.descMatch"];
  },

  // selection & focus & cut & drop target — keyed, so one change re-evaluates two nodes, not every node
  get "tree.**.selected"() { return this.$eq("selectedId", this["tree.**.id"]); },
  get "tree.**.focused"() { return this.$eq("focusId", this["tree.**.id"]); },
  get "tree.**.isCut"() { return this.$eq("cutId", this["tree.**.id"]); },
  get "tree.**.dropTarget"() { return this.$eq("drag.targetId", this["tree.**.id"]) && this["drag.valid"]; },
  get "tree.**.dropRefused"() { return this.$eq("drag.targetId", this["tree.**.id"]) && !this["drag.valid"]; },

  // ARIA on the <org-node role="treeitem"> host
  get "tree.**.ariaExpanded"() {
    if (this["tree.**.children"].length === 0) return null;
    return this["tree.**.expanded"] ? "true" : "false";
  },
  get "tree.**.ariaSelected"() { return this["tree.**.selected"] ? "true" : "false"; },
  get "tree.**.tabIndex"() { return this["tree.**.focused"] ? "0" : "-1"; },
  get "tree.**.ariaLabel"() {
    const kind = this["tree.**.kind"];
    const name = this["tree.**.name"];
    if (kind === "staff") return `${name}（${this["tree.**.title"]}）`;
    const b = this["tree.**.badge"];
    return `${KIND_LABEL[kind]} ${name} ${this["tree.**.countText"]}${b ? " " + b : ""}`;
  },

  // 差分 marks
  get "tree.**.changeMark"() {
    const marks = this.diffMarks;
    return marks[this["tree.**.id"]] ?? "";
  },
  get "tree.**.changeLabel"() {
    const m = this["tree.**.changeMark"];
    return m ? m.split(" ").map((t) => DIFF_LABEL[t]).join("・") : "";
  },

  /** the direct children's ids (used to rebuild parent links from the union of every depth) */
  get "tree.**.childIds"() { return this.$getAll("tree.**.children.*.id"); },

  // ---------------------------------------------------------------- chart layout, bottom up
  /**
   * The chart of this node's subtree, relative to its own top left: { w, h, boxes, lines }.
   * Each level reads only its own children's layouts, so a change re-lays out the nodes above it, not the tree.
   */
  get "tree.**.layout"() {
    const kind = this["tree.**.kind"];
    if (kind === "staff") return null;
    const id = this["tree.**.id"];
    const size = BOX[kind];
    const open = this["tree.**.chartOpen"];
    const kids = this.$getAll("tree.**.children.*.kind");
    const foldable = kind !== "office" && kind !== "unit" && kids.length > 0;
    const self = {
      id, kind, x: 0, y: 0, w: size.w, h: size.h,
      name: this["tree.**.name"],
      line2: this["tree.**.countText"],
      badge: this["tree.**.badge"],
      badgeKind: this["tree.**.badgeKind"],
      foldable, folded: foldable && !open, staff: false,
    };
    if (!open && foldable) return { w: size.w, h: size.h, boxes: [self], lines: [] };

    // the 職員 directly under this node, as a block of small boxes
    let staffW = 0;
    let staffH = 0;
    const staffBoxes = [];
    if (this.showStaff) {
      const ids = this.$getAll("tree.**.children.*.id");
      const names = this.$getAll("tree.**.children.*.name");
      let n = 0;
      for (let i = 0; i < kids.length; i++) {
        if (kids[i] !== "staff") continue;
        const col = Math.floor(n / STAFF_BOX.perColumn);
        const row = n % STAFF_BOX.perColumn;
        staffBoxes.push({
          id: ids[i], kind: "staff", staff: true, name: names[i], line2: "", badge: "", badgeKind: "",
          foldable: false, folded: false,
          x: col * (STAFF_BOX.w + STAFF_BOX.gap), y: row * (STAFF_BOX.h + STAFF_BOX.gap),
          w: STAFF_BOX.w, h: STAFF_BOX.h,
        });
        n++;
      }
      if (n) {
        const cols = Math.ceil(n / STAFF_BOX.perColumn);
        const rows = Math.min(n, STAFF_BOX.perColumn);
        staffW = cols * (STAFF_BOX.w + STAFF_BOX.gap) - STAFF_BOX.gap;
        staffH = rows * (STAFF_BOX.h + STAFF_BOX.gap) - STAFF_BOX.gap;
      }
    }

    const childLayouts = this.$getAll("tree.**.children.*.layout").filter(Boolean);
    if (kind === "section") {
      // 係 under a 課: a column, indented, joined by elbows on the left (a real 組織図's shape; a row would be 200 係 wide)
      const INDENT = 22;
      const top = size.h + (staffH ? staffH + 20 : 0);
      const W = Math.max(size.w, staffW, INDENT + childLayouts.reduce((a, l) => Math.max(a, l.w), 0));
      const boxes = [self];
      const lines = [];
      for (const b of staffBoxes) { b.y += size.h + 10; boxes.push(b); }
      let y = top + 14;
      for (const l of childLayouts) {
        for (const b of l.boxes) boxes.push({ ...b, x: b.x + INDENT, y: b.y + y });
        for (const ln of l.lines) lines.push({ ...ln, x1: ln.x1 + INDENT, y1: ln.y1 + y, x2: ln.x2 + INDENT, y2: ln.y2 + y, ym: ln.ym + y });
        const c = l.boxes[0];
        const mid = y + c.h / 2;
        lines.push({ id: `l-${c.id}`, x1: INDENT / 2, y1: top, ym: mid, x2: INDENT + c.x, y2: mid });
        y += l.h + 12;
      }
      return { w: W, h: childLayouts.length ? y - 12 : top, boxes, lines };
    }
    const childrenW = childLayouts.reduce((a, l) => a + l.w, 0) + GAP_X * Math.max(0, childLayouts.length - 1);
    const W = Math.max(size.w, staffW, childrenW);
    self.x = (W - size.w) / 2;
    const boxes = [self];
    const lines = [];
    const staffY = size.h + 10;
    const sx = (W - staffW) / 2;
    for (const b of staffBoxes) { b.x += sx; b.y += staffY; boxes.push(b); }
    const childY = size.h + (staffH ? staffH + 20 : 0) + GAP_Y;
    let cx = (W - childrenW) / 2;
    let maxH = 0;
    for (const l of childLayouts) {
      for (const b of l.boxes) boxes.push({ ...b, x: b.x + cx, y: b.y + childY });
      for (const ln of l.lines) lines.push({ ...ln, x1: ln.x1 + cx, y1: ln.y1 + childY, x2: ln.x2 + cx, y2: ln.y2 + childY, ym: ln.ym + childY });
      const top = l.boxes[0];
      lines.push({
        id: `l-${top.id}`,
        x1: W / 2, y1: size.h + (staffH ? staffH + 20 : 0),
        x2: cx + top.x + top.w / 2, y2: childY, ym: childY - GAP_Y / 2,
      });
      cx += l.w + GAP_X;
      maxH = Math.max(maxH, l.h);
    }
    return { w: W, h: childLayouts.length ? childY + maxH : size.h + (staffH ? staffH + 20 : 0), boxes, lines };
  },

  // ================================================================ the whole tree, read at once (union of every depth)
  /** a flat index of the plan, rebuilt from union reads: id → { parentId, kind, name, capacity, title, order } */
  get planIndex() {
    if (this.tree.length === 0) return new Map();
    return indexFromColumns(
      this.$getAll("tree.**.id", []),
      this.$getAll("tree.**.childIds", []),
      this.$getAll("tree.**.kind", []),
      this.$getAll("tree.**.name", []),
      this.$getAll("tree.**.capacity", []),
      this.$getAll("tree.**.title", []),
    );
  },
  get headcounts() {
    const ids = this.$getAll("tree.**.id", []);
    const hc = this.$getAll("tree.**.headcount", []);
    const m = new Map();
    for (let i = 0; i < ids.length; i++) m.set(ids[i], hc[i]);
    return m;
  },
  get totalStaff() { return this.tree.length ? this["tree.0.headcount"] : 0; },

  // ---------------------------------------------------------------- 差分
  /** @returns {DiffRow[]} */
  get diffList() {
    if (!this.isPlan || this.base.length === 0) return [];
    const baseIdx = new Map(Object.entries(this.baseFacts));
    return computeDiff(baseIdx, this.planIndex)
      .sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id))
      .map((d) => ({
        ...d,
        key: `${d.type}:${d.id}`,
        typeLabel: DIFF_LABEL[d.type],
        kindLabel: KIND_LABEL[d.kind],
        detail: d.type === "moved" ? `${d.from} → ${d.to}`
          : d.type === "renamed" ? `${d.before} → ${d.after}`
          : d.type === "capacity" ? `定員 ${d.before} → ${d.after}`
          : d.type === "added" ? `${d.to} に追加`
          : `${d.from} から削除`,
      }));
  },
  get diffMarks() {
    /** @type {Record<string, string>} */
    const m = {};
    for (const d of this.diffList) m[d.id] = m[d.id] ? `${m[d.id]} ${d.type}` : d.type;
    return m;
  },
  get diffCounts() {
    const c = { moved: 0, renamed: 0, added: 0, deleted: 0, capacity: 0 };
    for (const d of this.diffList) c[d.type]++;
    return c;
  },
  get diffSummary() {
    const c = this.diffCounts;
    return `移動 ${c.moved}・名称変更 ${c.renamed}・追加 ${c.added}・削除 ${c.deleted}・定員変更 ${c.capacity}`;
  },
  get diffEmpty() { return this.diffList.length === 0; },
  get "diffList.*.selected"() { return this.$eqPath("selectedId", "diffList.*.id"); },

  // ---------------------------------------------------------------- search results
  get queryNorm() { return normalizeQuery(this.query); },
  get searching() { return this.queryNorm !== ""; },
  /** @returns {SearchRow[]} */
  get searchResults() {
    if (!this.queryNorm) return [];
    const ids = this.$getAll("tree.**.id", []);
    const match = this.$getAll("tree.**.match", []);
    const idx = this.planIndex;
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      if (!match[i]) continue;
      const e = idx.get(ids[i]);
      const parent = e?.parentId ? idx.get(e.parentId) : null;
      out.push({ id: ids[i], name: e?.name ?? "", title: e?.title ?? "", kindLabel: KIND_LABEL[e?.kind] ?? "", where: parent?.name ?? "" });
    }
    return out;
  },
  get searchCount() { return this.searchResults.length; },
  /** @returns {SearchRow[]} */
  get searchShown() { return this.searchResults.slice(0, 100); },
  get searchMore() { return Math.max(0, this.searchCount - 100); },
  get searchSummary() {
    return this.searching ? `${this.searchCount} 件見つかりました` + (this.searchMore ? `（先頭 100 件を表示）` : "") : "";
  },
  get "searchShown.*.selected"() { return this.$eqPath("selectedId", "searchShown.*.id"); },

  // ---------------------------------------------------------------- side panel (the chosen node)
  get panel() {
    const id = this.selectedId;
    if (!id) return null;
    const idx = this.planIndex;
    const e = idx.get(id);
    if (!e) return { id, missing: true, name: "", kindLabel: "", pathText: "", headcount: 0, capacity: null, badge: "", members: [], isUnit: false, canEdit: false, canRename: false, canMove: false, title: "" };
    const chain = [];
    let p = e.parentId;
    while (p) { const pe = idx.get(p); if (!pe) break; chain.unshift(pe.name); p = pe.parentId; }
    const hc = this.headcounts;
    const members = [];
    for (const [cid, ce] of idx) {
      if (ce.parentId === id) members.push({ id: cid, name: ce.name, kindLabel: KIND_LABEL[ce.kind], title: ce.title ?? "", count: ce.kind === "staff" ? "" : `${hc.get(cid)} 人` });
    }
    const head = hc.get(id) ?? 0;
    const d = e.kind === "unit" ? head - (e.capacity ?? 0) : 0;
    const editable = this.isPlan;
    return {
      id, missing: false, name: e.name, kindLabel: KIND_LABEL[e.kind], title: e.title ?? "",
      pathText: chain.concat(e.name).join(" › "),
      headcount: head, capacity: e.capacity, isUnit: e.kind === "unit", isStaff: e.kind === "staff",
      isSection: e.kind === "section",
      badge: d < 0 ? `欠員 ${-d}` : d > 0 ? `超過 ${d}` : "", badgeKind: d < 0 ? "under" : d > 0 ? "over" : "",
      members,
      canRename: editable && e.kind !== "staff" && e.kind !== "office",
      canMove: editable && (e.kind === "unit" || e.kind === "staff"),
      canDelete: editable && e.kind === "unit",
      canAddUnit: editable && e.kind === "section",
      canCapacity: editable && e.kind === "unit",
      change: this.diffMarks[id] ? this.diffMarks[id].split(" ").map((t) => DIFF_LABEL[t]).join("・") : "",
    };
  },
  /** @returns {MemberRow[]} */
  get panelMembers() { return this.panel?.members ?? []; },
  get "panelMembers.*.selected"() { return this.$eqPath("selectedId", "panelMembers.*.id"); },
  get hasPanel() { return this.panel !== null; },
  get panelMissing() { return !!this.panel?.missing; },

  // ---------------------------------------------------------------- the chart
  get chartLayout() { return this.tree.length ? this["tree.0.layout"] : { w: 0, h: 0, boxes: [], lines: [] }; },
  /** @returns {ChartBox[]} */
  get chartBoxes() { return this.chartLayout.boxes; },
  /** @returns {ChartLine[]} */
  get chartLines() { return this.chartLayout.lines; },
  get chartCount() { return this.chartBoxes.length; },
  /**
   * The boxes and lines inside the visible part of the chart (plus a margin): what is drawn. The window is written
   * by the pan / zoom methods, snapped to a grid, so most frames of a pan do not change it (life-events.md).
   * @returns {ChartBox[]}
   */
  get chartShown() {
    const w = this.chartWin;
    // below 20 % a 職員 box is a few pixels: not drawn (the 係 above it shows the count)
    const all = this.chartTiny ? this.chartBoxes.filter((b) => !b.staff) : this.chartBoxes;
    if (!w) return all;
    const [x0, y0, x1, y1] = w.split(",").map(Number);
    return all.filter((b) => b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0);
  },
  /** @returns {ChartLine[]} */
  get chartLinesShown() {
    const w = this.chartWin;
    const all = this.chartLines;
    if (!w) return all;
    const [x0, y0, x1, y1] = w.split(",").map(Number);
    return all.filter((l) => Math.min(l.x1, l.x2) < x1 && Math.max(l.x1, l.x2) > x0 && Math.min(l.y1, l.y2) < y1 && Math.max(l.y1, l.y2) > y0);
  },
  get shownCount() { return this.chartShown.length; },
  get "chartBoxes.*.tr,chartShown.*.tr"() { return `translate(${this[".x"]},${this[".y"]})`; },
  get "chartShown.*.selected"() { return this.$eqPath("selectedId", "chartShown.*.id"); },
  get "chartShown.*.dropTarget"() { return this.$eqPath("drag.targetId", "chartShown.*.id") && this["drag.valid"]; },
  get "chartShown.*.dropRefused"() { return this.$eqPath("drag.targetId", "chartShown.*.id") && !this["drag.valid"]; },
  get "chartBoxes.*.cx,chartShown.*.cx"() { return this[".w"] / 2; },
  get "chartBoxes.*.foldLabel,chartShown.*.foldLabel"() { return this[".folded"] ? "＋" : "－"; },
  get "chartBoxes.*.cls,chartShown.*.cls"() {
    return `box ${this[".kind"]}${this[".staff"] ? " staff" : ""}${this[".badgeKind"] ? " " + this[".badgeKind"] : ""}`;
  },
  get "chartLines.*.d,chartLinesShown.*.d"() {
    return `M${this[".x1"]},${this[".y1"]} V${this[".ym"]} H${this[".x2"]} V${this[".y2"]}`;
  },
  get viewTransform() { return `translate(${this["view.x"]},${this["view.y"]}) scale(${this["view.k"]})`; },
  /** below this zoom the 12px labels are under 6px: not drawn (each pan frame would repaint them) */
  get chartFar() { return this["view.k"] < 0.5; },
  get chartTiny() { return this["view.k"] < 0.2; },
  get chartNear() { return this["view.k"] >= 0.9; },
  get zoomText() { return `${Math.round(this["view.k"] * 100)}%`; },

  // ---------------------------------------------------------------- plan / mode
  get isPlan() { return this["plan.id"] !== null; },
  get readOnly() { return !this.isPlan; },
  get modeText() { return this.isPlan ? `再編案「${this["plan.name"]}」` : "現行（読み取り専用）"; },
  get canUndo() { return this.isPlan && this.history.length > 0; },
  get canRedo() { return this.isPlan && this.future.length > 0; },
  get cannotUndo() { return !this.canUndo; },
  get cannotRedo() { return !this.canRedo; },
  get undoTitle() { return this.history.length ? `元に戻す: ${this.history[this.history.length - 1].label}` : "元に戻す"; },
  get redoTitle() { return this.future.length ? `やり直す: ${this.future[this.future.length - 1].label}` : "やり直す"; },
  get historyText() { return `${this.history.length} 件の編集`; },
  get cannotSave() { return !this.isPlan || this.saving || this.offline; },
  get unsavedText() { return this.dirty ? "未保存の編集があります" : ""; },
  get planOptions() { return this.plans.map((p) => ({ id: p.id, label: `${p.name}（v${p.version}）` })); },
  get currentPlanValue() { return this["plan.id"] ?? ""; },
  get hasConflict() { return this.conflict !== null; },
  get conflictText() { return this.conflict ? `この案は別のタブまたは別の人が先に保存しました（サーバーの版: v${this.conflict.version}、手元の版: v${this["plan.version"]}）。` : ""; },
  get cutText() {
    if (!this.cutId) return "";
    const e = this.planIndex.get(this.cutId);
    return e ? `切り取り中: ${e.name}（貼り付け先を選んで Ctrl+V）` : "";
  },

  // ---------------------------------------------------------------- views (route → which view is shown)
  get viewName() { return (this.routeName || "tree").replace(/Node$/, ""); },
  get notTree() { return this.viewName !== "tree"; },
  get notChart() { return this.viewName !== "chart"; },
  get notDiff() { return this.viewName !== "diff"; },
  get notCompare() { return this.viewName !== "compare"; },
  get viewBase() { return this.viewName === "tree" ? "" : `/${this.viewName}`; },
  get dragTransform() { return `translate(${this["drag.x"] + 14}px, ${this["drag.y"] + 10}px)`; },
  get dragHidden() { return !this["drag.active"]; },
  get dragText() { return this["drag.reason"] ? `${this["drag.label"]} — ${this["drag.reason"]}` : this["drag.label"]; },
  get chartCursor() { return this.panning ? "grabbing" : "grab"; },

  // ================================================================ lifecycle
  async $connectedCallback() {
    const params = new URLSearchParams(location.search);
    // ?size=large chooses the large data set for this tab; in-app links drop the query, so the tab remembers it
    const asked = params.get("size") ?? sessionStorage.getItem("midori-org-planner.size");
    this.size = asked === "large" ? "large" : "normal";
    sessionStorage.setItem("midori-org-planner.size", this.size);
    this.orgUrl = `/api/org?size=${this.size}`;
    document.addEventListener("keydown", (e) => this.globalKey(e)); // workaround: no wcstack binding reaches a keydown that lands on <body>
  },

  $errorCallback(error, { path }) {
    this.errorText = `表示の更新に失敗しました: ${path}: ${error?.message ?? error}`;
  },

  $watch: {
    "routeParams.id"(id) {
      const next = id ?? null;
      if (next === this.selectedId) return;
      this.selectedId = next;
      if (next) this.reveal(next);
    },
    routeName(name) {
      if (String(name).startsWith("chart")) requestAnimationFrame(() => this.updateChartWindow());
      if (this["drag.active"] || gesture) this.cancelGesture();
    },
    viewTransform() { this.updateChartWindow(); },
    focusId(id) {
      if (id) this.focusTreeItem(id);
    },
  },

  // ================================================================ loading
  $on: {
    orgArrived(state, event) {
      const { status, value } = event.detail;
      if (status !== 200 || !value) { state.errorText = `組織データを読み込めませんでした（${status}）`; state.loading = false; return; }
      const base = prepareTree(value.root);
      (function hc(n) { n.hc = n.kind === "staff" ? 1 : n.children.reduce((a, c) => a + hc(c), 0); n.open = n.kind === "office"; return n.hc; })(base);
      const facts = {};
      for (const [id, e] of indexTree(base)) facts[id] = { parentId: e.parentId, name: e.name, capacity: e.capacity, kind: e.kind };
      state.orgVersion = value.version;
      state.baseFacts = facts;
      state.base = [base];
      state.restoreOrStart();
    },
    plansArrived(state, event) {
      const { status, value } = event.detail;
      if (status === 200 && Array.isArray(value)) state.plans = value.filter((p) => p.basedOn === state.size);
    },
    planArrived(state, event) {
      const { status, value } = event.detail;
      if (status !== 200 || !value) {
        state.errorText = status === 404 ? "その案はありません（削除された可能性があります）" : `案を読み込めませんでした（${status}）`;
        state.loading = false;
        if (state.tree.length === 0) state.startGenkou();
        return;
      }
      state.openPlan(value);
    },
    planCreated(state, event) {
      const { status, value } = event.detail;
      if (status !== 201 || !value) { state.errorText = `案を作れませんでした（${status}）`; return; }
      state.$command.loadPlans.emit();
      state.$command.loadPlan.emit(`/api/plans/${encodeURIComponent(value.id)}`);
    },
    planPut(state, event) {
      const { status, value } = event.detail;
      state.saving = false;
      if (status === 200 && value) {
        state["plan.version"] = value.version;
        state.dirty = false;
        state.conflict = null;
        state.draftSaved = null;
        state.message = `保存しました（v${value.version}）`;
        state.errorText = "";
        state.$command.loadPlans.emit();
        return;
      }
      if (status === 409) {
        state.conflict = { version: event.detail.value?.version ?? state.saveConflictVersion() };
        return;
      }
      state.errorText = status === 0 ? "保存できませんでした（ネットワークに接続できません）。編集はこのブラウザに残っています。" : `保存できませんでした（${status}）。編集はこのブラウザに残っています。`;
    },
    planDeleted(state, event) {
      const { status } = event.detail;
      if (status !== 204) { state.errorText = `案を削除できませんでした（${status}）`; return; }
      state.message = "案を削除しました";
      state.draftSaved = null;
      state.dirty = false;
      state.startGenkou();
      state.$command.loadPlans.emit();
    },
    frame(state) { state.applyFrame(); },
  },

  saveConflictVersion() {
    // workaround: the 409 body is { error, version }, but <wcs-fetch> resets `value` to null on an HTTP error and keeps the body
    // as text in `error.body` (packages/fetch/README.md "Field errors from the server").
    try { return JSON.parse(this["saveFetch.error"]?.body ?? "{}").version ?? null; } catch { return null; }
  },

  restoreOrStart() {
    const d = this.draftSaved;
    if (d && d.v === DRAFT_KEY_VERSION && d.size === this.size && d.plan?.id && d.root) {
      this.plan = { ...d.plan };
      this.setTree(prepareTreeKeepFlags(d.root));
      this.history = Array.isArray(d.history) ? d.history : [];
      this.future = Array.isArray(d.future) ? d.future : [];
      this.dirty = true;
      this.planNameText = d.plan.name;
      this.message = "保存されていない編集を復元しました";
      this.loading = false;
      return;
    }
    const [lastSize, lastId] = String(this.lastPlan || "").split(":");
    if (lastId && lastSize === this.size) {
      this.$command.loadPlan.emit(`/api/plans/${encodeURIComponent(lastId)}`);
      return;
    }
    this.startGenkou();
  },

  startGenkou() {
    this.plan = { id: null, name: "", version: 0, basedOn: this.size };
    this.setTree(cloneTree(this.base[0]));
    this.history = [];
    this.future = [];
    this.dirty = false;
    this.cutId = null;
    this.planNameText = "";
    this.loading = false;
    this.lastPlan = "";
  },

  openPlan(value) {
    this.plan = { id: value.id, name: value.name, version: value.version, basedOn: value.basedOn };
    this.setTree(prepareTree(value.root));
    this.history = [];
    this.future = [];
    this.dirty = false;
    this.cutId = null;
    this.conflict = null;
    this.draftSaved = null;
    this.planNameText = value.name;
    this.lastPlan = `${value.basedOn}:${value.id}`;
    this.loading = false;
    this.message = `「${value.name}」を開きました（v${value.version}）`;
  },

  /**
   * Put a new tree on screen (another plan, 現行, a restored draft). Rows are matched by id: a node the new root
   * keeps keeps its <org-node>, which shows the new object.
   */
  setTree(root) {
    this.tree = [root];
    this.afterLoad();
  },

  afterLoad() {
    this.ready = true;
    // The $watch on "routeParams.id" chooses the node the URL names, a deep link's too — often before the tree has
    // arrived, when there is nothing to open yet: open the tree down to it now.
    if (this.selectedId) this.reveal(this.selectedId);
  },

  // ================================================================ selection, opening, revealing
  select(id) {
    if (!id) return;
    this.focusId = id;
    if (id === this.selectedId) return;
    this.navigateUrl = `${this.viewBase}/node/${encodeURIComponent(id)}`;
  },
  /** open the tree (and the chart, and 現行 in 比較) down to a node */
  reveal(id) {
    const root = this.tree[0];
    if (!root) return;
    const chain = ancestorIds(root, id);
    if (chain) {
      let path = [];
      for (const aid of chain) {
        path = findIndexPath(root, aid);
        const p = statePath(path);
        if (!this[`${p}.open`]) this[`${p}.open`] = true;
        if (!this[`${p}.chartOpen`]) this[`${p}.chartOpen`] = true;
      }
      this.focusId = id;
    }
    const b = this.base[0];
    const bchain = b ? ancestorIds(b, id) : null;
    if (bchain) {
      for (const aid of bchain) {
        const ip = findIndexPath(b, aid);
        let p = "base.0";
        for (const i of ip) p += `.children.${i}`;
        if (!this[`${p}.open`]) this[`${p}.open`] = true;
      }
    }
  },
  toggle(id) {
    const ip = findIndexPath(this.tree[0], id);
    if (!ip) return;
    const p = statePath(ip);
    const node = nodeAt(this.tree[0], ip);
    if (node.children.length === 0) return;
    const shown = this[`${p}.expanded`];
    this[`${p}.open`] = !shown;
  },
  setOpen(id, open) {
    const ip = findIndexPath(this.tree[0], id);
    if (!ip) return;
    this[`${statePath(ip)}.open`] = open;
  },
  expandAll() { this.$setAll("tree.**.open", [], true); },
  collapseAll() { this.$setAll("tree.**.open", [], false); this.focusId = this.tree[0]?.id ?? null; },
  /** open to a depth: 1 = 部まで, 2 = 課まで, 3 = 係まで. Each depth is a fixed path, so one write per level. */
  openToDepth(depth) {
    this.$setAll("tree.**.open", [], false);
    this.$setAll("tree.*.open", [], true);
    if (depth >= 2) this.$setAll("tree.*.children.*.open", [], true);
    if (depth >= 3) this.$setAll("tree.*.children.*.children.*.open", [], true);
  },
  openDept() { this.openToDepth(1); },
  openSection() { this.openToDepth(2); },
  openUnit() { this.openToDepth(3); },
  clearSearch() { this.queryInput = ""; this.query = ""; },
  toggleBase(id) {
    const b = this.base[0];
    const ip = b ? findIndexPath(b, id) : null;
    if (!ip) return;
    let p = "base.0";
    for (const i of ip) p += `.children.${i}`;
    this[`${p}.open`] = !this[`${p}.open`];
  },

  // ---------------------------------------------------------------- tree events: one listener on the tree container
  treeClick(event) {
    if (suppressClick) { suppressClick = false; return; }
    const hit = pathHit(event);
    if (!hit) return;
    if (hit.twisty) { this.toggle(hit.id); this.focusId = hit.id; return; }
    this.select(hit.id);
  },
  compareClick(event) {
    const hit = pathHit(event, "base-node");
    if (hit) {
      if (hit.twisty) { this.toggleBase(hit.id); return; }
      this.select(hit.id);
      return;
    }
    const hit2 = pathHit(event);
    if (!hit2) return;
    if (hit2.twisty) { this.toggle(hit2.id); return; }
    this.select(hit2.id);
  },
  treeKey(event) {
    const k = event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    const id = this.focusId;
    if (ctrl && (k === "x" || k === "X")) { event.preventDefault(); this.cut(); return; }
    if (ctrl && (k === "v" || k === "V")) { event.preventDefault(); this.paste(); return; }
    if (ctrl) return;
    const order = this.visibleNodes();
    const i = order.findIndex((n) => n.id === id);
    const cur = order[i];
    const go = (n) => { if (n) { event.preventDefault(); this.focusId = n.id; } };
    switch (k) {
      case "ArrowDown": go(order[i + 1]); return;
      case "ArrowUp": go(order[i - 1]); return;
      case "Home": go(order[0]); return;
      case "End": go(order[order.length - 1]); return;
      case "ArrowRight":
        event.preventDefault();
        if (!cur?.hasChildren) return;
        if (!cur.expanded) this.setOpen(cur.id, true);
        else go(order[i + 1]);
        return;
      case "ArrowLeft":
        event.preventDefault();
        if (cur?.hasChildren && cur.expanded) this.setOpen(cur.id, false);
        else if (cur?.parentId) this.focusId = cur.parentId;
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        if (cur) this.select(cur.id);
        return;
      case "Escape":
        if (this.cutId) { this.cutId = null; this.message = "切り取りをやめました"; }
        return;
      case "*": {
        // open every sibling of the current node (WAI-ARIA tree pattern)
        event.preventDefault();
        for (const n of order) if (n.parentId === cur?.parentId && n.hasChildren) this.setOpen(n.id, true);
        return;
      }
      default:
        if (k.length === 1 && !event.altKey) {
          const now = Date.now();
          typeahead = now - typeahead.at < 700 ? { text: typeahead.text + k, at: now } : { text: k, at: now };
          const q = normalizeQuery(typeahead.text);
          const start = typeahead.text.length === 1 ? i + 1 : i;
          for (let j = 0; j < order.length; j++) {
            const n = order[(start + j) % order.length];
            if (normalizeQuery(n.name).startsWith(q)) { go(n); break; }
          }
        }
    }
  },
  /** the rows the tree shows, in order — rebuilt from union reads of the recursive getters (no second copy of the "is it open" rule) */
  visibleNodes() {
    const ids = this.$getAll("tree.**.id", []);
    const childIds = this.$getAll("tree.**.childIds", []);
    const expanded = this.$getAll("tree.**.expanded", []);
    const names = this.$getAll("tree.**.name", []);
    const at = new Map(ids.map((id, i) => [id, i]));
    const out = [];
    const walk = (i, parentId) => {
      const exp = expanded[i];
      out.push({ id: ids[i], name: names[i], parentId, hasChildren: childIds[i].length > 0, expanded: exp });
      if (exp) for (const c of childIds[i]) walk(at.get(c), ids[i]);
    };
    if (ids.length) walk(0, null);
    return out;
  },
  focusTreeItem(id) {
    // Move DOM focus to the tree item that now has tabindex=0 — only when focus is already in the tree.
    const container = document.getElementById("tree");
    // document.activeElement is the outermost <org-node> (focus inside shadow roots is retargeted to the host)
    if (!container || !container.contains(document.activeElement)) return;
    const chain = (ancestorIds(this.tree[0], id) ?? []).concat(id);
    let tries = 0;
    const attempt = () => {
      // workaround: the <org-node> of a node that was just opened is built by its own bind-component scope after
      // the update that opened it; try again on the next frames until it is there.
      const el = findNodeElement(container, chain);
      if (el) { el.focus(); el.scrollIntoView({ block: "nearest" }); return; }
      if (++tries < 10) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  },

  // ================================================================ edits (every edit is an Op: applied, recorded, undoable)
  apply(op, recordIt = true) {
    const root = this.tree[0];
    switch (op.type) {
      case "move": {
        // One update: the node leaves its old list and enters its new one in the same synchronous method, so
        // no batch ever sees it in two lists (or in none).
        const srcPath = findIndexPath(root, op.id);
        const fromPath = srcPath.slice(0, -1);
        const fromIndex = srcPath[srcPath.length - 1];
        const fromNode = nodeAt(root, fromPath);
        const node = fromNode.children[fromIndex];
        const toPathIdx = findIndexPath(root, op.toParent);
        const toNode = nodeAt(root, toPathIdx);
        const fromList = fromNode.children.toSpliced(fromIndex, 1);
        const toIndex = op.toIndex ?? toNode.children.length;
        if (fromNode === toNode) {
          this[`${statePath(fromPath)}.children`] = fromList.toSpliced(toIndex, 0, node);
        } else {
          this[`${statePath(fromPath)}.children`] = fromList;
          this[`${statePath(toPathIdx)}.children`] = toNode.children.toSpliced(Math.min(toIndex, toNode.children.length), 0, node);
        }
        op.fromParent = fromNode.id;
        op.fromIndex = fromIndex;
        op.toIndex = Math.min(toIndex, toNode.children.length);
        break;
      }
      case "rename": {
        const p = statePath(findIndexPath(root, op.id));
        this[`${p}.name`] = op.after;
        break;
      }
      case "capacity": {
        const p = statePath(findIndexPath(root, op.id));
        this[`${p}.capacity`] = op.after;
        break;
      }
      case "add": {
        const pp = findIndexPath(root, op.toParent);
        const parent = nodeAt(root, pp);
        const idx = Math.min(op.toIndex ?? parent.children.length, parent.children.length);
        this[`${statePath(pp)}.children`] = parent.children.toSpliced(idx, 0, prepareTreeKeepFlags(op.node));
        op.toIndex = idx;
        break;
      }
      case "delete": {
        // the 係 goes; its 職員 move to the 課 above it (appended at the end, in their order)
        const sp = findIndexPath(root, op.id);
        const pp = sp.slice(0, -1);
        const parent = nodeAt(root, pp);
        const i = sp[sp.length - 1];
        const unit = parent.children[i];
        op.node = stripKeepFlags(unit);
        op.fromParent = parent.id;
        op.fromIndex = i;
        op.staffIds = unit.children.filter((c) => c.kind === "staff").map((c) => c.id);
        const rest = parent.children.toSpliced(i, 1);
        this[`${statePath(pp)}.children`] = rest.concat(unit.children.filter((c) => c.kind === "staff"));
        if (this.selectedId === op.id) this.navigateUrl = `${this.viewBase}/node/${encodeURIComponent(parent.id)}`;
        if (this.focusId === op.id) this.focusId = parent.id;
        if (this.cutId === op.id) this.cutId = null;
        break;
      }
    }
    if (recordIt) {
      this.history = this.history.concat(op).slice(-HISTORY_LIMIT);
      this.future = [];
    }
    this.markDirty();
  },
  /** the inverse of an applied op */
  revert(op) {
    const root = this.tree[0];
    switch (op.type) {
      case "move": {
        const cur = findIndexPath(root, op.id);
        const curParentPath = cur.slice(0, -1);
        const curParent = nodeAt(root, curParentPath);
        const node = curParent.children[cur[cur.length - 1]];
        const fromPath = findIndexPath(root, op.fromParent);
        const fromNode = nodeAt(root, fromPath);
        const without = curParent.children.toSpliced(cur[cur.length - 1], 1);
        if (curParent === fromNode) {
          this[`${statePath(curParentPath)}.children`] = without.toSpliced(op.fromIndex, 0, node);
        } else {
          this[`${statePath(curParentPath)}.children`] = without;
          this[`${statePath(fromPath)}.children`] = fromNode.children.toSpliced(op.fromIndex, 0, node);
        }
        break;
      }
      case "rename": this[`${statePath(findIndexPath(root, op.id))}.name`] = op.before; break;
      case "capacity": this[`${statePath(findIndexPath(root, op.id))}.capacity`] = op.before; break;
      case "add": {
        const sp = findIndexPath(root, op.node.id);
        const pp = sp.slice(0, -1);
        this[`${statePath(pp)}.children`] = nodeAt(root, pp).children.toSpliced(sp[sp.length - 1], 1);
        if (this.selectedId === op.node.id) this.navigateUrl = `${this.viewBase}/node/${encodeURIComponent(op.toParent)}`;
        break;
      }
      case "delete": {
        const pp = findIndexPath(root, op.fromParent);
        const parent = nodeAt(root, pp);
        const moved = new Set(op.staffIds);
        const staff = parent.children.filter((c) => moved.has(c.id));
        const rest = parent.children.filter((c) => !moved.has(c.id));
        const unit = prepareTreeKeepFlags({ ...op.node, children: [] });
        unit.children = staff;
        this[`${statePath(pp)}.children`] = rest.toSpliced(op.fromIndex, 0, unit);
        break;
      }
    }
    this.markDirty();
  },
  undo() {
    if (!this.canUndo) return;
    const op = this.history[this.history.length - 1];
    this.revert(op);
    this.history = this.history.slice(0, -1);
    this.future = this.future.concat(op);
    this.message = `元に戻しました: ${op.label}`;
  },
  redo() {
    if (!this.canRedo) return;
    const op = this.future[this.future.length - 1];
    this.apply({ ...op }, false);
    this.future = this.future.slice(0, -1);
    this.history = this.history.concat(op);
    this.message = `やり直しました: ${op.label}`;
  },
  markDirty() {
    this.dirty = true;
    this.draftSaved = {
      v: DRAFT_KEY_VERSION, size: this.size, savedAt: Date.now(),
      plan: { ...this.plan }, root: stripKeepFlags(this.tree[0]),
      history: this.history, future: this.future,
    };
  },

  // ---- the edits the UI asks for
  moveNode(id, targetId) {
    if (this.readOnly) { this.errorText = "現行は読み取り専用です。「新しい案」で案を作ってください。"; return false; }
    const reason = checkMove(this.tree[0], id, targetId);
    if (reason) { this.errorText = `移動できません: ${reason}`; return false; }
    const idx = this.planIndex;
    const label = `${idx.get(id)?.name} を ${idx.get(targetId)?.name} へ移動`;
    this.apply({ type: "move", id, toParent: targetId, label });
    this.errorText = "";
    this.message = label;
    return true;
  },
  renameSelected() {
    const id = this.selectedId;
    const p = this.panel;
    const name = this.renameText.trim();
    if (!id || !p?.canRename || !name || name === p.name) return;
    this.apply({ type: "rename", id, before: p.name, after: name, label: `${p.name} を ${name} に名称変更` });
    this.message = `名称を変更しました: ${name}`;
  },
  setCapacity() {
    const id = this.selectedId;
    const p = this.panel;
    const v = Number(this.capacityText);
    if (!id || !p?.canCapacity || !Number.isInteger(v) || v < 0 || v === p.capacity) {
      if (!Number.isInteger(v) || v < 0) this.errorText = "定員は 0 以上の整数で入力してください";
      return;
    }
    this.apply({ type: "capacity", id, before: p.capacity, after: v, label: `${p.name} の定員を ${v} に変更` });
    this.message = `定員を変更しました: ${v}`;
  },
  addUnit() {
    const parentId = this.selectedId;
    const p = this.panel;
    const name = this.newUnitName.trim();
    if (!parentId || !p?.canAddUnit || !name) return;
    const id = `u-new-${Date.now().toString(36)}`;
    this.apply({ type: "add", id, toParent: parentId, node: { id, kind: "unit", name, capacity: 0, children: [] }, label: `${p.name} に ${name} を追加` });
    this.newUnitName = "";
    this.message = `係を追加しました: ${name}`;
  },
  deleteSelected() {
    const id = this.selectedId;
    const p = this.panel;
    if (!id || !p?.canDelete) return;
    if (!confirm(`${p.name} を削除します。所属の職員は上の課に移ります。よろしいですか？`)) return;
    this.apply({ type: "delete", id, label: `${p.name} を削除` });
    this.message = `${p.name} を削除しました`;
  },
  cut() {
    const id = this.focusId;
    const e = this.planIndex.get(id);
    if (!this.isPlan || !e || (e.kind !== "unit" && e.kind !== "staff")) {
      this.errorText = this.isPlan ? "切り取れるのは係と職員だけです" : "現行は読み取り専用です";
      return;
    }
    this.cutId = id;
    this.message = `${e.name} を切り取りました。移動先で Ctrl+V`;
  },
  cutSelected() { this.focusId = this.selectedId; this.cut(); },
  paste() {
    if (!this.cutId) return;
    const target = this.focusId;
    if (this.moveNode(this.cutId, target)) this.cutId = null;
  },
  pasteToSelected() { this.focusId = this.selectedId; this.paste(); },

  // ================================================================ pointer: pan, zoom, drag — applied once a frame
  treePointerDown(event) {
    if (event.button !== 0) return;
    const hit = pathHit(event);
    if (!hit || hit.twisty) return;
    this.beginGesture(event, "tree", hit.id);
  },
  chartPointerDown(event) {
    if (event.button !== 0) return;
    const g = event.target.closest?.("g.box");
    if (g && g.closest(".fold")) return;
    if (event.target.closest?.(".fold")) return;
    const id = g?.getAttribute("data-id") ?? null;
    if (id) this.beginGesture(event, "chart", id);
    else {
      gesture = { mode: "pan", source: "chart", id: null, startX: event.clientX, startY: event.clientY, viewX: this["view.x"], viewY: this["view.y"], pointerId: event.pointerId };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      this.panning = true;
      this.$command.frameStart.emit();
    }
  },
  beginGesture(event, source, id) {
    const e = this.planIndex.get(id);
    const draggable = this.isPlan && e && (e.kind === "unit" || e.kind === "staff");
    gesture = { mode: draggable ? "maybe-drag" : "click", source, id, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId };
    if (draggable) event.currentTarget.setPointerCapture?.(event.pointerId);
  },
  pointerMove(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    pending = { x: event.clientX, y: event.clientY };
    if (gesture.mode === "maybe-drag") {
      if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 5) return;
      gesture.mode = "drag";
      const e = this.planIndex.get(gesture.id);
      this.drag = { active: true, id: gesture.id, label: `${KIND_LABEL[e.kind]} ${e.name}`, x: event.clientX, y: event.clientY, targetId: null, valid: false, reason: "", source: gesture.source };
      this.$command.frameStart.emit();
    }
  },
  applyFrame() {
    if (!gesture) { this.$command.frameStop.emit(); return; }
    const p = pending;
    if (!p) return;
    pending = null;
    if (gesture.mode === "pan") {
      this["view.x"] = gesture.viewX + (p.x - gesture.startX);
      this["view.y"] = gesture.viewY + (p.y - gesture.startY);
      return;
    }
    if (gesture.mode !== "drag") return;
    this["drag.x"] = p.x;
    this["drag.y"] = p.y;
    const target = gesture.source === "tree" ? deepTreeHit(p.x, p.y) : chartHit(p.x, p.y);
    if (target !== this["drag.targetId"]) {
      const reason = target ? checkMove(this.tree[0], gesture.id, target) : null;
      this["drag.valid"] = !!target && !reason;
      this["drag.reason"] = target ? (reason ?? "ここに移動") : "";
      this["drag.targetId"] = target;
    }
  },
  pointerUp(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const g = gesture;
    if (g.mode === "drag") {
      pending = { x: event.clientX, y: event.clientY };
      this.applyFrame();
      const target = this["drag.targetId"];
      const valid = this["drag.valid"];
      this.endGesture();
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (target && valid) this.moveNode(g.id, target);
      else if (target) this.errorText = `移動できません: ${checkMove(this.tree[0], g.id, target)}`;
      return;
    }
    if (g.mode === "pan") {
      const moved = Math.hypot(event.clientX - g.startX, event.clientY - g.startY) > 3;
      if (moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); }
    }
    this.endGesture();
    if (g.mode === "maybe-drag") {
      // A press that never became a drag is a click. With the pointer captured for a possible drag, the browser sends
      // the click to the capturing container, not to the node — so choose the node here and drop that click.
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      this.select(g.id);
    }
  },
  cancelGesture() { this.endGesture(); },
  endGesture() {
    gesture = null;
    pending = null;
    this.panning = false;
    if (this["drag.active"]) this.drag = { active: false, id: null, label: "", x: 0, y: 0, targetId: null, valid: false, reason: "", source: "" };
    this.$command.frameStop.emit();
  },
  chartWheel(event) {
    const svg = event.currentTarget;
    const r = svg.getBoundingClientRect();
    const px = event.clientX - r.left;
    const py = event.clientY - r.top;
    const k0 = this["view.k"];
    const k = Math.min(4, Math.max(0.03, k0 * Math.exp(-event.deltaY * 0.0015)));
    // keep the point under the pointer where it is
    this.view = { x: px - (px - this["view.x"]) * (k / k0), y: py - (py - this["view.y"]) * (k / k0), k };
  },
  zoomIn() { this.zoomBy(1.25); },
  zoomOut() { this.zoomBy(0.8); },
  zoomBy(f) {
    const svg = document.getElementById("chart-svg");
    const r = svg.getBoundingClientRect();
    const px = r.width / 2, py = r.height / 2;
    const k0 = this["view.k"];
    const k = Math.min(4, Math.max(0.03, k0 * f));
    this.view = { x: px - (px - this["view.x"]) * (k / k0), y: py - (py - this["view.y"]) * (k / k0), k };
  },
  fitChart() {
    const svg = document.getElementById("chart-svg");
    const r = svg.getBoundingClientRect();
    const L = this.chartLayout;
    if (!L.w || !r.width) return;
    const k = Math.min(4, Math.max(0.03, Math.min((r.width - 40) / L.w, (r.height - 40) / L.h)));
    this.view = { x: (r.width - L.w * k) / 2, y: 20, k };
  },
  /** the drawn window: the visible rectangle of the chart, one screen-cell of margin around it, snapped to that cell */
  updateChartWindow() {
    const svg = document.getElementById("chart-svg");
    const r = svg?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return; // hidden: keep the last window
    const k = this["view.k"];
    const cell = 400 / k;
    const snap = (v, d) => (Math.floor(v / cell) + d) * cell;
    const x0 = snap(-this["view.x"] / k, -1);
    const y0 = snap(-this["view.y"] / k, -1);
    const x1 = snap((r.width - this["view.x"]) / k, 2);
    const y1 = snap((r.height - this["view.y"]) / k, 2);
    this.chartWin = `${Math.round(x0)},${Math.round(y0)},${Math.round(x1)},${Math.round(y1)}`;
  },
  chartBoxClick(event, i) {
    if (suppressClick) return;
    const id = this.chartShown[i]?.id;
    if (id) this.select(id);
  },
  chartFold(event, i) {
    const b = this.chartShown[i];
    if (!b) return;
    const ip = findIndexPath(this.tree[0], b.id);
    if (!ip) return;
    const p = statePath(ip);
    this[`${p}.chartOpen`] = !this[`${p}.chartOpen`];
  },
  chartExpandAll() { this.$setAll("tree.**.chartOpen", [], true); },
  chartCollapseAll() {
    this.$setAll("tree.**.chartOpen", [], false);
    this.$setAll("tree.*.chartOpen", [], true);
  },
  toggleStaff() { this.showStaff = !this.showStaff; },

  // ---------------------------------------------------------------- lists: diff, search, panel members
  pickDiff(event, i) { const d = this.diffList[i]; if (d && d.type !== "deleted") this.select(d.id); else if (d) this.message = `${d.name} は案から削除されています`; },
  pickSearch(event, i) { const r = this.searchShown[i]; if (r) this.select(r.id); },
  pickMember(event, i) { const m = this.panelMembers[i]; if (m) this.select(m.id); },

  // ================================================================ plans and saving
  choosePlan(event) {
    const id = event.target.value;
    if (this.dirty && !confirm("保存していない編集があります。破棄して切り替えますか？")) {
      event.target.value = this["plan.id"] ?? "";
      return;
    }
    this.draftSaved = null;
    this.dirty = false;
    if (!id) { this.startGenkou(); return; }
    this.loading = true;
    this.$command.loadPlan.emit(`/api/plans/${encodeURIComponent(id)}`);
  },
  newPlan() {
    if (this.dirty && !confirm("保存していない編集があります。破棄して新しい案を作りますか？")) return;
    const name = this.newPlanName.trim() || `再編案 ${new Date().toLocaleDateString("ja-JP")}`;
    this.draftSaved = null;
    this.dirty = false;
    this.newPlanName = "";
    this.$command.createPlan.emit("/api/plans", { method: "POST", body: { name, basedOn: this.size } });
  },
  renamePlan() {
    const name = this.planNameText.trim();
    if (!this.isPlan || !name || name === this["plan.name"]) return;
    this["plan.name"] = name;
    this.markDirty();
    this.message = "案の名前を変えました（保存すると反映されます）";
  },
  deletePlan() {
    if (!this.isPlan) return;
    if (!confirm(`案「${this["plan.name"]}」を削除しますか？`)) return;
    this.$command.deletePlan.emit(`/api/plans/${encodeURIComponent(this["plan.id"])}`, { method: "DELETE" });
  },
  save(overwriteVersion) {
    if (!this.isPlan || this.saving) return;
    this.saving = true;
    this.errorText = "";
    const version = typeof overwriteVersion === "number" ? overwriteVersion : this["plan.version"];
    this.$command.putPlan.emit(`/api/plans/${encodeURIComponent(this["plan.id"])}`, {
      method: "PUT",
      body: { version, name: this["plan.name"], root: stripTree(this.tree[0]) },
    });
  },
  saveClick() { this.save(); },
  conflictOverwrite() {
    const v = this.conflict?.version;
    this.conflict = null;
    if (typeof v === "number") this.save(v);
  },
  conflictLoad() {
    this.conflict = null;
    this.draftSaved = null;
    this.dirty = false;
    this.loading = true;
    this.$command.loadPlan.emit(`/api/plans/${encodeURIComponent(this["plan.id"])}`);
  },
  dismissMessage() { this.message = ""; this.errorText = ""; },

  // ================================================================ global keys (undo / redo)
  globalKey(event) {
    const t = event.target;
    const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.key === "Escape" && (gesture || this["drag.active"])) { this.cancelGesture(); return; }
    if (!ctrl || typing) return;
    const k = event.key.toLowerCase();
    if (k === "z" && !event.shiftKey) { event.preventDefault(); this.undo(); }
    else if (k === "y" || (k === "z" && event.shiftKey)) { event.preventDefault(); this.redo(); }
  },
};

// ---- helpers that need the DOM (methods call them; no getter does) ----
function pathHit(event, tag = "org-node") {
  // One listener on the tree container: the event comes from inside the nodes' shadow roots, so read its composed path.
  const path = event.composedPath();
  let twisty = false;
  for (const el of path) {
    if (!(el instanceof Element)) continue;
    if (el.classList?.contains("twisty")) twisty = true;
    if (el.localName === tag) return { id: el.getAttribute("data-id"), twisty };
    if (el.id === "tree" || el.id === "compare") break;
  }
  return null;
}
function prepareTreeKeepFlags(n) {
  return {
    id: n.id, kind: n.kind, name: n.name,
    capacity: n.kind === "unit" ? Number(n.capacity ?? 0) : null,
    title: n.kind === "staff" ? String(n.title ?? "") : null,
    open: n.open ?? false, chartOpen: n.chartOpen ?? true,
    children: (n.children || []).map(prepareTreeKeepFlags),
  };
}
function stripKeepFlags(n) {
  return {
    id: n.id, kind: n.kind, name: n.name, capacity: n.capacity, title: n.title, open: n.open, chartOpen: n.chartOpen,
    children: n.children.map(stripKeepFlags),
  };
}
