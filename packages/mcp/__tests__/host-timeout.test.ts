import { createPageHost, type PageHost } from "../src/host";
import { copySite, type Site } from "./site";

let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  host = await createPageHost({ root: site.root, timeout: 300, stderr: () => undefined });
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
