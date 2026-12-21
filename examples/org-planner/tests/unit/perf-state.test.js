import { it } from "vitest";
import { mountState } from "./helpers.js";
it.each(["normal", "large"])("state-only costs (%s)", async (size) => {
  const { read, write, app } = await mountState(size);
  const t = async (name, fn) => { const a = performance.now(); await fn(); console.log(size, name, (performance.now() - a).toFixed(0), "ms"); };
  await t("first union read (headcount at root)", () => read((s) => s["tree.0.headcount"]));
  await t("planIndex", () => read((s) => s.planIndex.size));
  await t("search: write query + union of match", async () => { await write((s) => { s.query = "翔太"; }); read((s) => s.searchCount); });
  await t("search again (other query)", async () => { await write((s) => { s.query = "佐藤"; }); read((s) => s.searchCount); });
  await t("expandAll ($setAll ** open)", () => write((s) => s.expandAll()));
  await t("expanded union", () => read((s) => s.$getAll("tree.**.expanded", []).length));
  await t("one move + headcount at root + diff", async () => { await write((s) => s.moveNode("u0001", "s0007")); read((s) => [s["tree.0.headcount"], s.diffList.length]); });
  await t("chart layout (no staff)", () => read((s) => s.chartLayout.boxes.length));
  await t("chart layout (staff)", async () => { await write((s) => { s.showStaff = true; }); read((s) => s.chartLayout.boxes.length); });
  await t("one move with staff layout", async () => { await write((s) => s.moveNode("u0002", "s0007")); read((s) => s.chartLayout.boxes.length); });
  app.unmount();
}, 300000);
