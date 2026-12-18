/**
 * element-inputs.test.ts — what the diagnostics add-on says about a binding to a custom element's member the element does not
 * declare (the music-room seam app, docs/seam-apps.md): #38, with the lint's code `wcs/tag-member-unknown` and the tag.
 * 5.0: the binding fails alone and the page initializes (#834) — up to 4.x the page failed to initialize when the element's
 * class was defined before the page was bound. (`undefined` after a value on an input is written since 5.0 —
 * undefined-input.test.ts; up to 4.x it was not, and the add-on said so.)
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, diagnostics, getBindingsReady, installFeatures } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([diagnostics]);
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The page, and what its bindings reported as they failed (`reportError()`). */
async function page(html: string, state: Record<string, any>) {
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  const h = document.createElement(`element-inputs-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  return { root, write, reported, errors: () => reported.mock.calls.map((c) => c[0] as Error) };
}

describe("宣言されていないメンバーへの束縛（#38 / wcs/tag-member-unknown）", () => {
  it("lint と同じ code とタグを名指し、属性の書き方・要素の作者への案内・lint の案内が付く", async () => {
    customElements.define("ei-env", class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "attack" }] };
    });
    const { errors } = await page(`<ei-env data-wcs="out: envOut"></ei-env>`, { envOut: "filter" });
    expect(errors().map((e) => (e.cause as Error).message)).toEqual([
      '[@wcstack/state] [wcs/tag-member-unknown] "out" is not a wcBindable member of <ei-env>. Bind a property or an input its static wcBindable declares; an attribute of the tag is written in the markup (out="…") or bound as attr.out:. ' +
      'If the element does take "out", its declaration is what lacks it: the element\'s author adds { name: "out" } to inputs. Validate statically: npx @wcstack/lint <file>.',
    ]);
    expect(errors()[0].message).toMatch(/^\[@wcstack\/state\] binding "prop: envOut" failed to apply\. Error: \[@wcstack\/state\] \[wcs\/tag-member-unknown\] "out" /);
  });

  // #834 のページ: <ai-agent> の宣言に prompt が無く、trigger は properties にしか無い。4.x はクラスが先に定義されていると
  // ページごと初期化に失敗し、無関係な <p> も描かれなかった
  it("宣言に無いメンバーが 1 つあっても、その束縛だけが失敗し、要素のほかの束縛と無関係な要素は描かれる。$errorCallback にも届く", async () => {
    const tag = `ei-agent-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "trigger", event: `${tag}:trigger` }],
        inputs: [{ name: "provider" }],
      };
      provider = "";
      trigger = false;
    });
    const heard: unknown[][] = [];
    const { root, write, errors } = await page(
      `<${tag} data-wcs="prompt: userInput; provider: provider; trigger: sendRequested"></${tag}><p data-wcs="textContent: other"></p>`,
      {
        userInput: "hello", provider: "local", sendRequested: null, other: "ok",
        $errorCallback(e: Error, info: { path: string; bindingType: string; node: Node }) { heard.push([e.message, info.path, info.bindingType, info.node]); },
      },
    );
    const agent = root.querySelector(tag) as any;
    expect(root.querySelector("p")!.textContent).toBe("ok");
    expect(agent.provider).toBe("local");
    // (the output is bound: the element's value reached the state)
    await write((s) => { s.other = "still drawn"; s.provider = "remote"; });
    expect(root.querySelector("p")!.textContent).toBe("still drawn");
    expect(agent.provider).toBe("remote");
    expect("prompt" in agent).toBe(false);
    expect(errors()).toHaveLength(1);
    expect((errors()[0].cause as Error).message).toContain(`[wcs/tag-member-unknown] "prompt" is not a wcBindable member of <${tag}>.`);
    expect(heard).toEqual([[expect.stringContaining(`[wcs/tag-member-unknown] "prompt"`), "userInput", "prop", agent]]);
  });
});
