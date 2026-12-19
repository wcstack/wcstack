/**
 * A volume with no root `<wcs-state>` to graft onto (#893): it waits for one and draws nothing. 3.5.4 reported it
 * (D11, `reportVolumeWithoutRoot`); 4.x did not. The diagnostics add-on says it once per root node after the page's
 * `load`, when that node has no root `<wcs-state>` and has bindings — a layout's volume on a page with nothing to draw
 * waits quietly. The add-ons are installed scopes first here; volume-without-root.order.test.ts installs them the other
 * way round.
 */
import { describe, it, expect, beforeAll, afterEach, vi, type MockInstance } from "vitest";
import { bootstrapState, diagnostics, installFeatures, scopes } from "../src/index";
import { pageOf, settle } from "./helpers/volumeWithoutRoot";

beforeAll(() => {
  installFeatures([scopes, diagnostics]);
  bootstrapState();
});

let warn: MockInstance;
afterEach(() => warn?.mockRestore());
const told = () => warn.mock.calls.filter(([m]) => String(m).includes("[wcs/volume-without-root]"));

describe("ルートの無いボリューム（#893）", () => {
  it("ルートの <wcs-state> が無く、束縛があるページでは、ボリュームを名指して 1 回言う（ボリュームが 2 つでも 1 回）", async () => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    pageOf(`<wcs-state mount="user" json='{"name":"A"}'></wcs-state><wcs-state mount="cart" json='{"n":1}'></wcs-state><p data-wcs="textContent: user.name">…</p>`);
    await settle();
    expect(told()).toEqual([['[@wcstack/state] [wcs/volume-without-root] <wcs-state mount="user"> has no root <wcs-state> to graft onto: nothing is drawn until one is added.']]);
  });

  it("束縛の無いページ（レイアウトが全ページに置くボリューム）では言わない", async () => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    pageOf(`<wcs-state mount="user" json='{"name":"A"}'></wcs-state><p>static</p>`);
    await settle();
    expect(told()).toEqual([]);
  });

  it("ルートの <wcs-state> があれば言わない（ボリュームが先に書かれていても）", async () => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const root = pageOf(`<wcs-state mount="user" json='{"name":"A"}'></wcs-state><wcs-state></wcs-state><p data-wcs="textContent: user.name">…</p>`, {});
    await settle();
    expect(told()).toEqual([]);
    expect(root.querySelector("p")!.textContent).toBe("A");
  });

  it("言った後でも、ルートが来れば今までどおり接ぎ木して描く", async () => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const root = pageOf(`<wcs-state mount="user" json='{"name":"A"}'></wcs-state><p data-wcs="textContent: user.name">…</p>`);
    await settle();
    expect(told()).toHaveLength(1);
    const el = document.createElement("wcs-state") as any;
    el.setInitialState({});
    root.prepend(el);
    await el.connectedCallbackPromise;
    await settle();
    expect(root.querySelector("p")!.textContent).toBe("A");
  });
});
