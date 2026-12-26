// Pure helpers for the organization tree. No wcstack here: these work on plain objects and are unit-tested directly.
// The state (../state.js) calls them from methods (never from getters that would read untracked data).

/** @typedef {"office"|"dept"|"section"|"unit"|"staff"} Kind */
/**
 * @typedef {object} OrgNode
 * @property {string} id
 * @property {Kind} kind
 * @property {string} name
 * @property {number|null} capacity
 * @property {string|null} title
 * @property {boolean} open       tree view: this node's children are shown
 * @property {boolean} chartOpen  chart view: this node's children are drawn
 * @property {OrgNode[]} children
 */

export const KIND_LABEL = { office: "市長", dept: "部", section: "課", unit: "係", staff: "職員" };
export const KIND_DEPTH = { office: 0, dept: 1, section: 2, unit: 3, staff: 4 };

/**
 * Turn an API node into a state node: every node gets the same keys (so every path exists on every node) and its
 * own `children` array (the recursion refuses a list reached twice).
 * @param {any} n
 * @param {number} depth
 * @returns {OrgNode}
 */
export function prepareTree(n, depth = 0) {
  return {
    id: String(n.id),
    kind: n.kind,
    name: String(n.name ?? ""),
    capacity: n.kind === "unit" ? Number(n.capacity ?? 0) : null,
    title: n.kind === "staff" ? String(n.title ?? "") : null,
    open: depth < 1,
    chartOpen: true,
    children: n.kind === "staff" ? [] : (n.children || []).map((c) => prepareTree(c, depth + 1)),
  };
}

/** The API form of a state node (no UI flags). */
export function stripTree(n) {
  /** @type {any} */
  const out = { id: n.id, kind: n.kind, name: n.name };
  if (n.kind === "unit") out.capacity = n.capacity;
  if (n.kind === "staff") out.title = n.title;
  else out.children = n.children.map(stripTree);
  return out;
}

/** Deep copy of a state node, UI flags included (a plan never shares an object or an array with 現行). */
export function cloneTree(n) {
  return { ...n, children: n.children.map(cloneTree) };
}

/**
 * Index path of a node: [] for the root, [i, j] for root.children[i].children[j].
 * @returns {number[]|null}
 */
export function findIndexPath(root, id) {
  if (root.id === id) return [];
  const stack = [[root, []]];
  while (stack.length) {
    const [node, path] = stack.pop();
    const kids = node.children;
    for (let i = 0; i < kids.length; i++) {
      const p = path.concat(i);
      if (kids[i].id === id) return p;
      if (kids[i].children.length) stack.push([kids[i], p]);
    }
  }
  return null;
}

/** The state path of the node at an index path, under the list `tree` (tree.0 is the root). */
export function statePath(indexPath) {
  let p = "tree.0";
  for (const i of indexPath) p += `.children.${i}`;
  return p;
}

export function nodeAt(root, indexPath) {
  let n = root;
  for (const i of indexPath) n = n.children[i];
  return n;
}

/** Ids of the ancestors of a node, root first (the node itself not included). */
export function ancestorIds(root, id) {
  const p = findIndexPath(root, id);
  if (!p) return null;
  const out = [];
  let n = root;
  for (const i of p) { out.push(n.id); n = n.children[i]; }
  return out;
}

export function isDescendant(root, ancestorId, id) {
  const a = ancestorIds(root, id);
  return !!a && a.includes(ancestorId);
}

/**
 * Can `id` be moved under `targetId`? Returns null when it can, else the reason (Japanese, shown to the user).
 * Rules: a 係 goes under a 課; a 職員 goes under a 課 or a 係; nothing onto itself, below itself, or onto its own parent.
 */
export function checkMove(root, id, targetId) {
  if (!id || !targetId) return "移動先がありません";
  if (id === targetId) return "自分自身には移動できません";
  const srcPath = findIndexPath(root, id);
  const dstPath = findIndexPath(root, targetId);
  if (!srcPath || !dstPath) return "ノードが見つかりません";
  const src = nodeAt(root, srcPath);
  const dst = nodeAt(root, dstPath);
  if (src.kind !== "unit" && src.kind !== "staff") return `${KIND_LABEL[src.kind]}は移動できません`;
  if (dst.kind === "staff") return "職員の下には移動できません";
  if (src.kind === "unit" && dst.kind !== "section") return "係は課の下にだけ移動できます";
  if (src.kind === "staff" && dst.kind !== "section" && dst.kind !== "unit") return "職員は課か係の下にだけ移動できます";
  if (isDescendant(root, id, targetId)) return "自分の下には移動できません";
  const parentPath = srcPath.slice(0, -1);
  if (nodeAt(root, parentPath).id === targetId) return "すでにその下にあります";
  return null;
}

/**
 * A flat index of a tree: id → { parentId, kind, name, capacity, title, order }.
 * @returns {Map<string, {parentId: string|null, kind: Kind, name: string, capacity: number|null, title: string|null, order: number}>}
 */
export function indexTree(root) {
  const map = new Map();
  let order = 0;
  (function walk(n, parentId) {
    map.set(n.id, { parentId, kind: n.kind, name: n.name, capacity: n.capacity ?? null, title: n.title ?? null, order: order++ });
    for (const c of n.children || []) walk(c, n.id);
  })(root, null);
  return map;
}

/**
 * Build the same index from parallel arrays (what the state's union getters give, pre-order).
 */
export function indexFromColumns(ids, childIds, kinds, names, capacities, titles) {
  const map = new Map();
  for (let i = 0; i < ids.length; i++) {
    map.set(ids[i], { parentId: null, kind: kinds[i], name: names[i], capacity: capacities[i] ?? null, title: titles[i] ?? null, order: i });
  }
  for (let i = 0; i < ids.length; i++) {
    for (const c of childIds[i] || []) {
      const e = map.get(c);
      if (e) e.parentId = ids[i];
    }
  }
  return map;
}

/**
 * Every change of a plan against 現行.
 * @param {Map} base index of 現行
 * @param {Map} plan index of the plan
 * @returns {{id: string, type: "moved"|"renamed"|"added"|"deleted"|"capacity", kind: Kind, name: string, from?: string, to?: string, before?: any, after?: any}[]}
 */
export function computeDiff(base, plan) {
  const out = [];
  const nameOf = (idx, id) => (id && idx.get(id)?.name) || "—";
  for (const [id, p] of plan) {
    const b = base.get(id);
    if (!b) { out.push({ id, type: "added", kind: p.kind, name: p.name, to: nameOf(plan, p.parentId) }); continue; }
    if (b.parentId !== p.parentId) {
      out.push({ id, type: "moved", kind: p.kind, name: p.name, from: nameOf(base, b.parentId), to: nameOf(plan, p.parentId) });
    }
    if (b.name !== p.name) out.push({ id, type: "renamed", kind: p.kind, name: p.name, before: b.name, after: p.name });
    if (p.kind === "unit" && b.capacity !== p.capacity) {
      out.push({ id, type: "capacity", kind: p.kind, name: p.name, before: b.capacity, after: p.capacity });
    }
  }
  for (const [id, b] of base) {
    if (!plan.has(id)) out.push({ id, type: "deleted", kind: b.kind, name: b.name, from: nameOf(base, b.parentId) });
  }
  return out;
}

export const DIFF_LABEL = { moved: "移動", renamed: "名称変更", added: "追加", deleted: "削除", capacity: "定員変更" };

/** Normalize text for search: NFKC, lower case, no spaces. */
export function normalizeQuery(s) {
  return String(s ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

/** Visible nodes of the tree in display order, given a predicate that says whether a node shows its children. */
export function visibleOrder(root, isExpanded) {
  const out = [];
  (function walk(n, level, parentId) {
    out.push({ id: n.id, name: n.name, level, parentId, hasChildren: n.children.length > 0 });
    if (n.children.length && isExpanded(n)) for (const c of n.children) walk(c, level + 1, n.id);
  })(root, 1, null);
  return out;
}

// ---- chart layout constants (the layout itself is the state's recursive getter) ----
export const BOX = {
  office: { w: 168, h: 52 },
  dept: { w: 148, h: 52 },
  section: { w: 136, h: 52 },
  unit: { w: 128, h: 52 },
};
export const STAFF_BOX = { w: 60, h: 18, gap: 3, perColumn: 10 };
export const GAP_X = 14;
export const GAP_Y = 56;
