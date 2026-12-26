/**
 * command-direct.test.ts — 5.0: an event binding wired straight to a command token (`onclick: $command.x`) emits it
 * with no arguments (dom/plan.ts; docs/v5-direction-2026-11.md §8 の 15、2026-11-28 の著者の決定。
 * docs/migration-v5.md#command-event-argument)。4.x は (event, ...行の添字) を渡し、データを受け取るコマンドが DOM の
 * イベントをデータとして受け取った（`<wcs-ws>` の close が code としてイベントを受け取り、`InvalidAccessError` で閉じなかった）。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

/** A wc-bindable element whose command records what it was called with. */
function receiver(): string {
  const tag = `direct-receiver-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], commands: [{ name: "run" }] };
    calls: unknown[][] = [];
    run(...args: unknown[]): void {
      this.calls.push(args);
    }
  });
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`direct-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  return { root };
}

describe("on…: $command.x の直結（5.0）", () => {
  it("引数なしでコマンドを出す（行の中のボタンからも）", async () => {
    const tag = receiver();
    const { root } = await page(
      `<${tag} data-wcs="command.run: $command.go"></${tag}><button id="page" data-wcs="onclick: $command.go">go</button>` +
      `<ul><template data-wcs="for: rows"><li><button data-wcs="onclick: $command.go">{{ . }}</button></li></template></ul>`,
      { $commandTokens: ["go"], rows: ["a", "b"] },
    );
    (root.querySelector("#page") as HTMLElement).click();
    root.querySelectorAll("li button")[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect((root.querySelector(tag) as any).calls).toEqual([[], []]);
  });

  it("修飾子はそのまま効き、メソッドから出す emit はデータを渡す", async () => {
    const tag = receiver();
    const { root } = await page(
      `<form data-wcs="onsubmit#prevent: $command.go"><button>send</button></form><button id="m" data-wcs="onclick: send">m</button>` +
      `<${tag} data-wcs="command.run: $command.go"></${tag}>`,
      { $commandTokens: ["go"], send() { this.$command.go.emit({ id: 7 }, "x"); } },
    );
    const submitted = new Event("submit", { cancelable: true });
    root.querySelector("form")!.dispatchEvent(submitted);
    expect(submitted.defaultPrevented).toBe(true);
    (root.querySelector("#m") as HTMLElement).click();
    expect((root.querySelector(tag) as any).calls).toEqual([[], [{ id: 7 }, "x"]]);
  });
});
