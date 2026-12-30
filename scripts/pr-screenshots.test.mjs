// node --test scripts/pr-screenshots.test.mjs
//
// The requests scripts/pr-screenshots.mjs makes, against a stand-in for GitHub's git data API.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, publish } from "./pr-screenshots.mjs";

function github(refs = {}) {
  const calls = [];
  let n = 0;
  const api = (method, path, body) => {
    calls.push({ method, path, body });
    if (path.startsWith("git/matching-refs/")) {
      const prefix = `refs/${path.slice("git/matching-refs/".length)}`;
      return Object.entries(refs).filter(([ref]) => ref.startsWith(prefix)).map(([ref, sha]) => ({ ref, object: { sha } }));
    }
    if (method === "POST" && path === "git/refs") refs[body.ref] = body.sha;
    if (method === "PATCH") refs[`refs/${path.slice("git/refs/".length)}`] = body.sha;
    return { sha: `${path.slice(4)}-${++n}` };
  };
  return { api, calls, refs };
}
const image = (name) => ({ name, data: Buffer.from(name) });

describe("pr-screenshots", () => {
  it("最初の実行: 親の無いコミットを作り、refs/screenshots/pr-<番号> を作る", () => {
    const { api, calls, refs } = github();
    const lines = publish("12", [image("before.png"), image("after.png")], api);
    const commit = calls.find((c) => c.path === "git/commits");
    assert.deepEqual(commit.body.parents, []);
    const sha = refs["refs/screenshots/pr-12"];
    assert.deepEqual(lines, [
      `![before](https://raw.githubusercontent.com/wcstack/wcstack/${sha}/before.png)`,
      `![after](https://raw.githubusercontent.com/wcstack/wcstack/${sha}/after.png)`,
    ]);
    assert.equal(calls.find((c) => c.path === "git/blobs").body.content, Buffer.from("before.png").toString("base64"));
  });

  it("2 回目: 前のコミットを親にして、前に貼った画像を残す", () => {
    const { api, calls, refs } = github({ "refs/screenshots/pr-12": "old" });
    publish("12", [image("a.png")], api);
    assert.deepEqual(calls.find((c) => c.path === "git/commits").body.parents, ["old"]);
    assert.notEqual(refs["refs/screenshots/pr-12"], "old");
  });

  it("番号の頭が同じ別の PR の置き場には触らない", () => {
    const { api, calls, refs } = github({ "refs/screenshots/pr-123": "other" });
    publish("12", [image("a.png")], api);
    assert.deepEqual(calls.find((c) => c.path === "git/commits").body.parents, []);
    assert.equal(refs["refs/screenshots/pr-123"], "other");
  });

  it("引数: 番号・ファイル・名前の形を確かめる", () => {
    assert.deepEqual(parseArgs(["--pr", "12", "/tmp/a.png"]), { pr: "12", files: ["/tmp/a.png"] });
    for (const argv of [[], ["--pr", "x", "a.png"], ["--pr", "12"], ["--pr", "12", "a b.png"], ["--pr", "12", "a.jpg"], ["--pr", "12", "x/a.png", "y/a.png"]]) {
      assert.throws(() => parseArgs(argv));
    }
  });
});
