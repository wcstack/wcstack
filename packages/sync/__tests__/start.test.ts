import { afterEach, describe, expect, it } from "vitest";
import { ACCESS, endAll, fails, ORIGIN, serve, STATE } from "./support";

afterEach(endAll);
const why = (more: any = {}, access: any = {}): Promise<string | null> => fails(() => serve(more, access));
const load = () => "",
  save = () => {};

describe("足りないものがあると始まらない", () => {
  it("揃っていれば始まる", async () => {
    expect(await why()).toBeNull();
  });
  it("規則: 確認・部屋・形のどれが無くても、読まれない名前があっても", async () => {
    expect(await why({}, { authenticate: undefined })).toMatch(/authenticate is needed/);
    expect(await why({}, { room: undefined })).toMatch(/room is needed/);
    expect(await why({}, { shape: undefined })).toMatch(/shape is needed/);
    expect(await why({}, { wirte: {} })).toMatch(/"wirte" is not read here/);
    expect(await why({}, { days: 3 })).toMatch(/"days" is not read here/);
    expect(await why({}, { mode: "shared" })).toMatch(/there is only "single"/);
    expect(await why({ access: { ...ACCESS, mode: "single" } })).toMatch(/"room" is not read here/);
  });
  it("だれでもない人を何と答えるかは、始めに見る", async () => {
    expect(await why({}, { authenticate: () => ({ id: "x" }) })).toMatch(/authenticate gives/);
    expect(await why({}, { authenticate: async () => ({ user: {} }) })).toMatch(/authenticate gives/);
    expect(await why({}, { authenticate: () => ({ user: { id: 1 }, expires: "soon" }) })).toMatch(/expires is a number/);
    expect(await why({}, { authenticate: () => undefined })).toBeNull();
    expect(await why({}, { authenticate: () => false })).toBeNull();
  });
  it("つないでよいページ", async () => {
    expect(await why({ origins: undefined })).toMatch(/origins is needed/);
    expect(await why({ origins: [] })).toMatch(/origins is needed/);
    expect(await why({ origins: [ORIGIN, "shop.example"] })).toMatch(/"shop.example" is not an origin/);
    expect(await why({ origins: [`${ORIGIN}/`] })).toMatch(/is not an origin/);
  });
  it("共有するパスは、保存先か unsaved のどちらかに、ひとつだけある", async () => {
    expect(await why({ stores: { title: { load, save } } })).toMatch(/"items" is shared and nothing keeps it/);
    expect(await why({ stores: { title: { load, save } }, unsaved: ["items"] })).toBeNull();
    expect(await why({ unsaved: ["title"] })).toMatch(/unsaved: "title"/);
    expect(await why({ stores: { title: { load, save }, items: { load } } })).toMatch(/"items" needs save\(\)/);
    expect(await why({ stores: { title: { load, save }, items: null } })).toMatch(/"items" needs load\(\)/);
    expect(await why({ stores: { title: { load, save }, items: { load, save }, titel: { load, save } } })).toMatch(/"titel" is not a shared path/);
    const state = { ...STATE, user: { name: "" }, $remote: { ...STATE.$remote, paths: ["title", "items", "user"] } };
    const shape = (t: any) => ({ ...ACCESS.shape(t), user: { name: t.text(9) } });
    const both = { title: { load, save }, items: { load, save }, user: { load: () => ({ name: "" }), save } };
    expect(await why({ state, stores: both }, { shape })).toBeNull();
    expect(await why({ state, stores: { ...both, "user.name": { load, save } } }, { shape })).toMatch(/"user.name"/);
  });
  it("大きな表の保存先は find / get / save", async () => {
    const state = { ...STATE, $remote: { windows: { items: { query: "ask" } } }, ask: {} };
    const access = { shape: (t: any) => ({ items: t.table({ id: t.id() }, { where: {}, order: ["id"], limit: 5 }) }), write: {}, commands: {} };
    expect(await why({ state, stores: { items: { load, save } } }, access)).toMatch(/"items" needs find\(\)/);
  });
  it("数", async () => {
    for (const bad of [{ recheck: 0 }, { recheck: Infinity }, { idle: -1 }, { patience: 0 }, { patience: Infinity }, { most: 0 }, { recheck: "1s" }]) expect(await why(bad)).toMatch(/are numbers/);
    expect(await why({ access: { mode: "single", shape: ACCESS.shape, days: 0 } })).toMatch(/days is a number/);
    expect(await why({ access: { mode: "single", shape: ACCESS.shape, authenticate: () => null, days: 3 } })).toMatch(/not read with authenticate/);
  });
  it("部屋が無い（room: false）なら、読めない保存先も始めに分かる", async () => {
    const stores = { title: { load: () => Promise.reject(new Error("no database")), save }, items: { load: () => [], save } };
    expect(await why({ stores }, { room: false })).toBe("no database");
    expect(await why({ stores })).toBeNull();
  });
});
