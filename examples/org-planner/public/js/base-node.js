// <base-node> — one node of 現行, drawn in 比較 next to the plan. 現行 is outside the recursion anchor (`tree.*`; a
// state has exactly one), so this component's derived values are its own getters, exported at its mount point.
// The page hands it two keys of the root: `marks` (the 差分 marks, id → type) and `sel` (the chosen id).

const TEMPLATE = `
  <style>
    :host { display: block; }
    .row { display: flex; align-items: center; gap: .45rem; min-height: 1.8rem; padding: .1rem .5rem .1rem 0; border-radius: 6px; border: 1px solid transparent; user-select: none; }
    .row:hover { background: #eef3ff; }
    .row.selected { background: #dbe7ff; border-color: #93b4f5; }
    .twisty { width: 1.2rem; height: 1.2rem; display: inline-grid; place-items: center; cursor: pointer; color: #555; }
    .twisty::before { content: "▸"; }
    .twisty.open::before { transform: rotate(90deg); }
    .twisty.leaf::before { content: "·"; color: #aaa; }
    .kind { font-size: .7rem; color: #fff; background: #6b7280; border-radius: 4px; padding: 0 .3rem; }
    .name { font-weight: 600; }
    .title { color: #555; font-size: .85rem; }
    .count { color: #374151; font-size: .8rem; }
    .mark { font-size: .7rem; border-radius: 4px; padding: 0 .35rem; background: #fde68a; color: #713f12; }
    [hidden] { display: none !important; }
    .group { margin-left: 1.25rem; border-left: 1px dotted #c5cbd6; padding-left: .25rem; }
  </style>
  <wcs-state bind-component="state"></wcs-state>
  <div class="row" data-wcs="class.selected: selected; attr.data-mark: mark">
    <span class="twisty" aria-hidden="true" data-wcs="class.leaf: leaf; class.open: open"></span>
    <span class="kind" data-wcs="textContent: kindLabel"></span>
    <span class="name" data-wcs="textContent: name"></span>
    <span class="title" data-wcs="textContent: title"></span>
    <span class="count" data-wcs="textContent: countText"></span>
    <span class="mark" data-wcs="hidden: markLabel|falsy; textContent: markLabel"></span>
  </div>
  <template data-wcs="if: showChildren">
    <div class="group" role="group">
      <template data-wcs="for: children">
        <base-node role="treeitem" data-wcs="state: .; state.marks: marks; state.sel: sel; attr.data-id: .id"></base-node>
      </template>
    </div>
  </template>
`;

const KIND_LABEL = { office: "市長", dept: "部", section: "課", unit: "係", staff: "職員" };
const MARK_LABEL = { moved: "移動", renamed: "名称変更", added: "追加", deleted: "削除", capacity: "定員変更" };

class BaseNode extends HTMLElement {
  state = {
    get leaf() { return this["children.length"] === 0; },
    get showChildren() { return this.open && this["children.length"] > 0; },
    get kindLabel() { return KIND_LABEL[this.kind]; },
    get selected() { return this.sel === this.id; },
    get mark() { return this.marks?.[this.id] ?? ""; },
    get markLabel() { const m = this.mark; return m ? m.split(" ").map((t) => MARK_LABEL[t]).join("・") : ""; },
    get countText() { return this.kind === "staff" ? "" : `現員 ${this.hc}`; },
  };

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    if (this.shadowRoot.childNodes.length === 0) this.shadowRoot.innerHTML = TEMPLATE;
  }
}

if (!customElements.get("base-node")) customElements.define("base-node", BaseNode);
