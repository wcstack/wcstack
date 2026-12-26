import { mount, settle } from "@wcstack/testing";
import { generateOrg } from "../../server/data.js";
import { prepareTree, indexTree } from "../../public/js/lib/org.js"; // the pure helpers of the real app (the copies change the state and pages)

// The page's state, mounted alone (no router, no I/O nodes): the tests drive it through its methods.
export async function mountState(size = "normal") {
  const app = await mount(`<wcs-state src="/js/state.js"></wcs-state><div id="tree"></div><svg id="chart-svg"></svg>`, {
    resolveModule: (url) => new URL("../../" + (process.env.APP_DIR || "public") + url.pathname, import.meta.url),
  });
  const s = app.state();
  const base = prepareTree(generateOrg(size));
  const facts = {};
  for (const [id, e] of indexTree(base)) facts[id] = { parentId: e.parentId, name: e.name, capacity: e.capacity, kind: e.kind };
  await s.write((st) => {
    st.base = [base];
    st.baseFacts = facts;
    st.plan = { id: "plan-test", name: "テスト", version: 1, basedOn: size };
    st.tree = [prepareTree(generateOrg(size))];
  });
  await settle();
  return { app, s, read: (fn) => s.read(fn), write: async (fn) => { await s.write(fn); await settle(); } };
}

/** read a recursive getter at a node, by id */
export function at(st, id, key) {
  const path = pathOf(st.tree[0], id);
  return st[`${path}.${key}`];
}
export function pathOf(root, id) {
  const walk = (n, p) => {
    if (n.id === id) return p;
    for (let i = 0; i < n.children.length; i++) { const r = walk(n.children[i], `${p}.children.${i}`); if (r) return r; }
    return null;
  };
  return walk(root, "tree.0");
}
export function parentOf(root, id) {
  const walk = (n) => { for (const c of n.children) { if (c.id === id) return n.id; const r = walk(c); if (r) return r; } return null; };
  return walk(root);
}
