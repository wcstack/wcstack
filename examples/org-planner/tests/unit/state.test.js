import { describe, it, expect, afterEach } from "vitest";
import { mountState, at, parentOf } from "./helpers.js";

let current;
afterEach(() => { current?.app.unmount(); current = null; });

describe("the state (mounted with @wcstack/testing)", () => {
  it("counts everyone under a node, at any depth", async () => {
    current = await mountState();
    const { read } = current;
    const r = read((st) => ({
      total: st["tree.0.headcount"],
      d1: at(st, "d001", "headcount"),
      s1: at(st, "s0001", "headcount"),
      u1: at(st, "u0001", "headcount"),
      u1Badge: at(st, "u0001", "badge"),
      staffCount: st.$getAll("tree.**.kind", []).filter((k) => k === "staff").length,
    }));
    expect(r.total).toBe(r.staffCount);
    expect(r.d1).toBeGreaterThan(r.s1);
    expect(r.s1).toBeGreaterThan(r.u1);
    expect(r.u1).toBe(10);
    expect(r.u1Badge).toBe("超過 1"); // 定員 9
  });

  it("moves a 係 and the counts follow, at every level above both places", async () => {
    current = await mountState();
    const { read, write } = current;
    const before = read((st) => ({ s1: at(st, "s0001", "headcount"), s2: at(st, "s0002", "headcount"), d1: at(st, "d001", "headcount"), total: st["tree.0.headcount"] }));
    await write((st) => { expect(st.moveNode("u0001", "s0007")).toBe(true); });
    const after = read((st) => ({
      s1: at(st, "s0001", "headcount"), s7: at(st, "s0007", "headcount"), d1: at(st, "d001", "headcount"), d2: at(st, "d002", "headcount"),
      total: st["tree.0.headcount"], parent: parentOf(st.tree[0], "u0001"), history: st.history.length, dirty: st.dirty,
    }));
    expect(after.parent).toBe("s0007");
    expect(after.s1).toBe(before.s1 - 10);
    expect(after.total).toBe(before.total);
    expect(after.history).toBe(1);
    expect(after.dirty).toBe(true);
    // s0007 is in 企画政策部 (d002): d001 lost 10
    expect(after.d1).toBe(before.d1 - 10);
  });

  it("refuses a move that cannot be, and changes nothing", async () => {
    current = await mountState();
    const { read, write } = current;
    await write((st) => { expect(st.moveNode("u0001", "u0002")).toBe(false); });
    const r = read((st) => ({ parent: parentOf(st.tree[0], "u0001"), history: st.history.length, err: st.errorText }));
    expect(r.parent).toBe("s0001");
    expect(r.history).toBe(0);
    expect(r.err).toMatch(/移動できません/);
  });

  it("undo and redo every kind of edit, 60 steps deep", async () => {
    current = await mountState();
    const { read, write } = current;
    const snapshot = () => read((st) => JSON.stringify(st.tree[0], ["id", "name", "capacity", "children"]));
    const start = await snapshot();
    // 60 moves of 職員 back and forth plus one of each other kind
    await write((st) => {
      for (let i = 0; i < 30; i++) {
        st.moveNode(`p${String(i * 7 + 3).padStart(5, "0")}`, "s0002");
      }
      st.apply({ type: "rename", id: "s0003", before: st.planIndex.get("s0003").name, after: "改名課", label: "r" });
      st.apply({ type: "capacity", id: "u0002", before: st.planIndex.get("u0002").capacity, after: 20, label: "c" });
      st.apply({ type: "add", id: "u-new", toParent: "s0004", node: { id: "u-new", kind: "unit", name: "新設係", capacity: 3, children: [] }, label: "a" });
      st.apply({ type: "delete", id: "u0005", label: "d" });
      for (let i = 30; i < 56; i++) st.moveNode(`p${String(i * 7 + 3).padStart(5, "0")}`, "u0010");
    });
    const edited = await snapshot();
    const n = read((st) => st.history.length);
    expect(n).toBeGreaterThanOrEqual(56);
    expect(edited).not.toBe(start);
    for (let i = 0; i < n; i++) await write((st) => st.undo());
    expect(await snapshot()).toBe(start);
    expect(read((st) => st.diffList.length)).toBe(0);
    for (let i = 0; i < n; i++) await write((st) => st.redo());
    expect(await snapshot()).toBe(edited);
    expect(read((st) => st.$getAll("tree.**.id", []).length)).toBe(read((st) => new Set(st.$getAll("tree.**.id", [])).size));
  });

  it("the 差分 lists every change against 現行, with counts", async () => {
    current = await mountState();
    const { read, write } = current;
    await write((st) => {
      st.moveNode("u0001", "s0002");
      st.apply({ type: "rename", id: "s0003", before: st.planIndex.get("s0003").name, after: "改名課", label: "r" });
      st.apply({ type: "capacity", id: "u0002", before: st.planIndex.get("u0002").capacity, after: 20, label: "c" });
      st.apply({ type: "add", id: "u-new", toParent: "s0004", node: { id: "u-new", kind: "unit", name: "新設係", capacity: 3, children: [] }, label: "a" });
      st.apply({ type: "delete", id: "u0005", label: "d" });
    });
    const r = read((st) => ({ counts: { ...st.diffCounts }, rows: st.diffList.map((d) => `${d.type}:${d.id}`), marks: st.diffMarks }));
    expect(r.counts.renamed).toBe(1);
    expect(r.counts.capacity).toBe(1);
    expect(r.counts.added).toBe(1);
    expect(r.counts.deleted).toBe(1);
    // u0001 moved + the 職員 of the deleted u0005 moved to its 課
    expect(r.rows).toContain("moved:u0001");
    expect(r.counts.moved).toBeGreaterThan(1);
    expect(r.marks.u0001).toBe("moved");
  });

  it("deleting a 係 moves its 職員 to the 課 above it, and undo puts them back", async () => {
    current = await mountState();
    const { read, write } = current;
    const before = read((st) => ({ s: at(st, "s0002", "headcount"), staff: st.tree[0].children[0].children[1].children.find((c) => c.id === "u0005")?.children.map((c) => c.id) }));
    await write((st) => st.apply({ type: "delete", id: "u0005", label: "d" }));
    const after = read((st) => ({ s: at(st, "s0002", "headcount"), parentOfFirst: parentOf(st.tree[0], before.staff?.[0] ?? "x"), u5: parentOf(st.tree[0], "u0005") }));
    expect(after.s).toBe(before.s);
    expect(after.u5).toBeNull();
    await write((st) => st.undo());
    expect(read((st) => parentOf(st.tree[0], "u0005"))).toBe("s0002");
  });

  it("lays the chart out: children below their parent, siblings apart, staff only when asked", async () => {
    current = await mountState();
    const { read, write } = current;
    const L = read((st) => st.chartLayout);
    const byId = new Map(L.boxes.map((b) => [b.id, b]));
    const root = byId.get("o1");
    const d1 = byId.get("d001");
    const d2 = byId.get("d002");
    expect(d1.y).toBeGreaterThan(root.y + root.h);
    expect(d1.x + d1.w).toBeLessThanOrEqual(d2.x);
    // no two boxes overlap
    const boxes = L.boxes;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      if (overlap) throw new Error(`${a.id} overlaps ${b.id}`);
    }
    expect(boxes.some((b) => b.staff)).toBe(false);
    await write((st) => { st.showStaff = true; });
    const L2 = read((st) => st.chartLayout);
    expect(L2.boxes.filter((b) => b.staff).length).toBe(read((st) => st["tree.0.headcount"]));
    // folding 総務部 hides what is under it
    await write((st) => { st["tree.0.children.0.chartOpen"] = false; });
    const L3 = read((st) => st.chartLayout);
    expect(L3.boxes.find((b) => b.id === "s0001")).toBeUndefined();
    expect(L3.boxes.find((b) => b.id === "d001").folded).toBe(true);
  });

  it("the chart follows a move", async () => {
    current = await mountState();
    const { read, write } = current;
    await write((st) => st.moveNode("u0001", "s0007"));
    const L = read((st) => st.chartLayout);
    const u = L.boxes.find((b) => b.id === "u0001");
    const s7 = L.boxes.find((b) => b.id === "s0007");
    expect(u.y).toBeGreaterThan(s7.y);
    expect(u.x).toBeGreaterThanOrEqual(s7.x);
    expect(u.x).toBeLessThan(s7.x + s7.w + 30);
  });
});
