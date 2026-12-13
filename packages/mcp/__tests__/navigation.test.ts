import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageHost, type PageHost } from "../src/host";
// @ts-expect-error — plain JavaScript: the same functions run in a real browser (fixtures/navigation/record.mjs)
import { BODY, prelude, SCENARIOS } from "./fixtures/navigation/scenarios.js";
import { copySite, type Site } from "./site";

type Traces = Record<string, string[]>;
const recorded = (browser: string): Traces =>
  JSON.parse(readFileSync(new URL(`./fixtures/navigation/${browser}.json`, import.meta.url), "utf8")) as Traces;
const chromium = recorded("chromium");
const firefox = recorded("firefox");

/** Where the two differ and the host does as Firefox, which has the standard's way. */
const AS_FIREFOX = [
  // no `popstate` for a fragment that was taken over
  "linkFragmentIntercepted", "hrefHashThenPush", "stopped",
  // `history.state` stays through a reload
  "stateKept",
];

let site: Site;

beforeAll(() => {
  site = copySite();
  mkdirSync(join(site.root, "app"));
  writeFileSync(join(site.root, "app/a.html"), `<!DOCTYPE html><html lang="en"><body>${BODY}</body></html>`);
});

afterAll(() => {
  site.remove();
});

/** What the page hears in a scenario, here. */
async function trace(run: () => Promise<void>): Promise<string[]> {
  const host = await createPageHost({ root: site.root, stderr: () => undefined });
  const said: string[] = [];
  try {
    await host.open("app/a.html", { url: "/app/a" });
    Object.assign(globalThis, { say: (text: unknown) => { said.push(String(text)); }, start: history.length });
    prelude();
    await run();
  } finally {
    await host.close();
  }
  return said;
}

describe("どこかへ行くとき、ページに起きることは実ブラウザの記録と同じ", () => {
  it.each(Object.keys(SCENARIOS))("%s", async (name) => {
    const expected = (AS_FIREFOX.includes(name) ? firefox : chromium)[name];
    expect(await trace(SCENARIOS[name])).toEqual(expected);
  });
});

describe("記録のない所", () => {
  interface PageNavigation extends EventTarget { reload(): unknown; entries(): unknown[] }
  const navigationOf = (): PageNavigation => (window as unknown as { navigation: PageNavigation }).navigation;
  let host: PageHost;

  beforeEach(async () => {
    host = await createPageHost({ root: site.root, stderr: () => undefined });
    await host.open("app/a.html", { url: "/app/a" });
  });

  afterEach(async () => {
    await host.close();
  });

  it("進む先の履歴が、前の移動を打ち切ったところで消えても、ページはそのまま続く", async () => {
    history.pushState(null, "", "/b");
    history.pushState(null, "", "/c");
    await host.go(-1);
    navigationOf().addEventListener("navigate", (event) => {
      const { navigationType, intercept } = event as unknown as { navigationType: string; intercept(options: object): void };
      if (navigationType === "reload") intercept.call(event, { handler: () => new Promise(() => undefined) });
    });
    navigationOf().reload();
    navigationOf().addEventListener("navigateerror", () => { history.pushState(null, "", "/d"); }, { once: true });
    expect(await host.go(1)).toEqual({ location: "/d", back: 2, forward: 0 });
    expect(navigationOf().entries()).toHaveLength(3);
  });

  it("precommitHandler は動かないと、console で言う", () => {
    navigationOf().addEventListener("navigate", (event) => {
      (event as unknown as { intercept(options: object): void }).intercept({ precommitHandler: async () => undefined });
    });
    history.pushState(null, "", "/b");
    expect(host.takeConsole().map(({ text }) => text)).toEqual([expect.stringMatching(/precommitHandler .* not run/)]);
    expect(host.takeWhereabouts()).toEqual({ location: "/b" });
  });
});
