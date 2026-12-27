// <org-node> — one node of the plan's tree, drawn by itself for each child (the self-referential component of
// state-binding.md §14 "Rendering the tree"). It is mounted on its row with `state: .`, so every path inside is one
// level deep (`name`, `headcount`, `children`) and resolves on the root state's recursive getters (`tree.**.…`).
// It declares NO data keys of its own: an own key would hide the tree's value (wcs/mount-own-key-shadow).


// The template is ONE string literal with no ${…}: the lint reads a component template only in that form (F15).
const TEMPLATE = `
  <style>
    /* touch-action: a finger scrolls the tree (<wcs-pointer-drag> would take it for a drag) */
    :host { display: block; outline: none; touch-action: pan-x pan-y pinch-zoom; }
    .row {
      display: flex; align-items: center; gap: .45rem; min-height: 1.9rem; padding: .1rem .5rem .1rem 0;
      border-radius: 6px; cursor: default; user-select: none; border: 1px solid transparent;
    }
    :host(:focus-visible) > .row { outline: 2px solid var(--focus, #2463eb); outline-offset: -2px; }
    .row:hover { background: var(--hover, #eef3ff); }
    .row.selected { background: var(--sel, #dbe7ff); border-color: var(--sel-border, #93b4f5); }
    .row.match .name { background: #fff1a8; border-radius: 3px; box-shadow: 0 0 0 2px #fff1a8; }
    .row.target { background: #d8f5df; border-color: #2f9e57; }
    .row.refused { background: #fde2e2; border-color: #d33; cursor: not-allowed; }
    .row.cut { opacity: .55; border-style: dashed; border-color: #888; }
    .twisty { width: 1.2rem; height: 1.2rem; flex: none; display: inline-grid; place-items: center; cursor: pointer; color: #555; border-radius: 4px; }
    .twisty::before { content: "▸"; transition: transform .1s; }
    .twisty.open::before { transform: rotate(90deg); }
    .twisty.leaf { cursor: default; }
    .twisty.leaf::before { content: "·"; color: #aaa; }
    .kind { font-size: .7rem; color: #fff; background: #6b7280; border-radius: 4px; padding: 0 .3rem; flex: none; }
    .row[data-kind="office"] .kind { background: #374151; }
    .row[data-kind="dept"] .kind { background: #2563eb; }
    .row[data-kind="section"] .kind { background: #0f766e; }
    .row[data-kind="unit"] .kind { background: #7c3aed; }
    .row[data-kind="staff"] .kind { background: #9ca3af; }
    .name { font-weight: 600; }
    .row[data-kind="staff"] .name { font-weight: 400; }
    .title { color: #555; font-size: .85rem; }
    .count { color: #374151; font-size: .8rem; font-variant-numeric: tabular-nums; }
    .badge { font-size: .72rem; border-radius: 999px; padding: 0 .45rem; font-weight: 600; }
    .badge[data-badge="under"] { background: #fff4d6; color: #8a5a00; border: 1px solid #e3b341; }
    .badge[data-badge="over"] { background: #ffe1e1; color: #9b1c1c; border: 1px solid #e88; }
    .mark { font-size: .7rem; border-radius: 4px; padding: 0 .35rem; background: #fde68a; color: #713f12; }
    [hidden] { display: none !important; }
    .group { margin-left: 1.25rem; border-left: 1px dotted #c5cbd6; padding-left: .25rem; }
  </style>
  <wcs-state bind-component="state"></wcs-state>
  <div class="row" data-wcs="class.selected: selected; class.match: match; class.target: dropTarget; class.refused: dropRefused; class.cut: isCut; attr.data-kind: kind; attr.data-mark: changeMark">
    <span class="twisty" aria-hidden="true" data-wcs="class.leaf: isLeaf; class.open: expanded"></span>
    <span class="kind" aria-hidden="true" data-wcs="textContent: kindLabel"></span>
    <span class="name" data-wcs="textContent: name"></span>
    <span class="title" data-wcs="textContent: title"></span>
    <span class="count" data-wcs="textContent: countText"></span>
    <span class="badge" data-wcs="hidden: badge|falsy; textContent: badge; attr.data-badge: badgeKind"></span>
    <span class="mark" data-wcs="hidden: changeLabel|falsy; textContent: changeLabel"></span>
  </div>
  <template data-wcs="if: expanded">
    <div class="group" role="group">
      <template data-wcs="for: children">
        <org-node role="treeitem" data-wcs="state: .; attr.data-id: .id; attr.aria-expanded: .ariaExpanded; attr.aria-selected: .ariaSelected; attr.tabindex: .tabIndex; attr.aria-label: .ariaLabel"></org-node>
      </template>
    </div>
  </template>
`;

class OrgNode extends HTMLElement {
  // No data keys: name / kind / children / headcount / … all come from the node this element is mounted on.
  state = {};

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    // Build the shadow here, not in the constructor (the template holds <org-node> itself).
    if (this.shadowRoot.childNodes.length === 0) this.shadowRoot.innerHTML = TEMPLATE;
  }
}

if (!customElements.get("org-node")) customElements.define("org-node", OrgNode);
