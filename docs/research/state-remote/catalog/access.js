// runs on the server; never sent to a browser
export default {
  authenticate: () => ({ user: { id: "guest" }, expires: Infinity }),
  rooms: false,
  shape: (t) => ({
    // what a row is, and what a page may ask: nothing else can be searched or sorted by
    items: t.table({ id: t.text(64), name: t.text(100), kind: t.text(20), stock: t.integer(0, 99999) }, { where: { name: "contains", stock: ["from", "to"], kind: "is" }, order: ["name", "stock"], limit: 100 }),
  }),
  write: { "items.*": { add: true, change: true, remove: ({ row }) => row.stock === 0 || "在庫のある商品は消せません" }, "items.*.kind": false },
  commands: {
    restock: { allow: true, returns: (t) => t.integer(), run(state) {
      const items = state.$remoteRows("items"), out = items.find({ where: { stock: { to: 0 } } });
      items.change(out.map((r) => ({ id: r.id, stock: 100 })));
      return out.length;
    } },
  },
};
