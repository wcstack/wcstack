import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageHost, type PageHost } from "../src/host";
import { copySite, reopeningHost, type Site } from "./site";

let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  host = await reopeningHost({ root: site.root, timeout: 300, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
});

describe("open の時間切れ", () => {
  it("準備が終わらないページは timeout で失敗し、ページは開いていない", async () => {
    const started = Date.now();
    await expect(host.open("hang/index.html")).rejects.toThrow(/"hang\/index\.html" did not become ready within 300 ms/);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(host.page).toBeNull();
    expect(document.body.innerHTML).toBe("");
  });

  it("時間切れの後も、別のページは開ける", async () => {
    const opened = await host.open("inline.html");
    expect(opened.page).toBe("inline.html");
    expect(host.read("title")).toBe("Hello");
  });
});

describe("call の時間切れ", () => {
  it("いつまでも終わらないメソッドは timeout で pending になり、次の操作は動く", async () => {
    writeFileSync(join(site.root, "forever.html"), `<body><wcs-state><script type="module">export default {
      n: 0, answer: null,
      wait() { return new Promise((done) => { this.answer = done; }).then((v) => { this.n = v; }); },
      finish(v) { this.answer(v); },
    };</script></wcs-state></body>`);
    await host.open("forever.html");
    expect(await host.call("wait")).toEqual({ pending: true });
    expect(await host.write("n", 1)).toBe(1);
    // 待っていたものが来れば、続きは動く
    expect(await host.call("finish", [7])).toEqual({ result: undefined });
    expect(host.read("n")).toBe(7);
  });
});
