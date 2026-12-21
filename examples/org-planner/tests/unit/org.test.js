import { describe, it, expect } from "vitest";
import { generateOrg, validateTree } from "../../server/data.js";
import { prepareTree, checkMove, findIndexPath, computeDiff, indexTree, stripTree, cloneTree } from "../../public/js/lib/org.js";

const root = () => prepareTree(generateOrg("normal"));

describe("org helpers (no wcstack)", () => {
  it("the data is deterministic and valid", () => {
    expect(JSON.stringify(generateOrg("normal"))).toBe(JSON.stringify(generateOrg("normal")));
    expect(validateTree(generateOrg("normal"))).toBeNull();
    expect(validateTree(generateOrg("large"))).toBeNull();
  });

  it("refuses the moves that cannot be", () => {
    const r = root();
    expect(checkMove(r, "u0001", "s0002")).toBeNull();            // 係 → 課
    expect(checkMove(r, "p00002", "u0005")).toBeNull();           // 職員 → 係
    expect(checkMove(r, "p00002", "s0003")).toBeNull();           // 職員 → 課
    expect(checkMove(r, "u0001", "p00002")).toMatch(/職員の下/);  // 係 onto a 職員
    expect(checkMove(r, "u0001", "u0001")).toMatch(/自分自身/);   // onto itself
    expect(checkMove(r, "u0001", "u0002")).toMatch(/課の下/);     // 係 onto a 係
    expect(checkMove(r, "s0001", "d002")).toMatch(/課は移動できません/);
    const parentOfU1 = "s0001";
    expect(checkMove(r, "u0001", parentOfU1)).toMatch(/すでに/);
  });

  it("a node below itself is refused", () => {
    // a 係 cannot go below one of its own 職員 (and a 職員 has no children) — build a case with a nested path
    const r = root();
    const staffOfU1 = r.children[0].children[0].children.find((c) => c.id === "u0001").children[0].id;
    expect(checkMove(r, "u0001", staffOfU1)).toMatch(/職員の下|自分の下/);
  });

  it("computes the 差分", () => {
    const base = root();
    const plan = cloneTree(base);
    // move u0001 under s0002, rename s0003, change a capacity, delete u0003
    const s1 = plan.children[0].children[0];
    const u1 = s1.children.find((c) => c.id === "u0001");
    s1.children = s1.children.filter((c) => c.id !== "u0001");
    plan.children[0].children[1].children.push(u1);
    plan.children[0].children[2].name = "新しい課";
    u1.capacity = 99;
    const d = computeDiff(indexTree(base), indexTree(plan));
    const types = d.map((x) => `${x.type}:${x.id}`).sort();
    expect(types).toContain("moved:u0001");
    expect(types).toContain("capacity:u0001");
    expect(types).toContain(`renamed:${plan.children[0].children[2].id}`);
    expect(d).toHaveLength(3);
  });

  it("strips UI flags for the API", () => {
    const r = root();
    const s = stripTree(r);
    expect(s.open).toBeUndefined();
    expect(validateTree(s)).toBeNull();
    expect(findIndexPath(r, "u0001")).toEqual([0, 0, expect.any(Number)]);
  });
});
