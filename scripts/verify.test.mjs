// node --test scripts/verify.test.mjs
//
// The dists a run of scripts/verify.mjs puts back. Each test makes a small repository: packages `a` and `b`
// with a committed dist, where the build of `a` also rewrites the dist of `b` — as @wcstack/testing's build
// rewrites those of state, router and server.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { allPackages, dirtyDists, putBackDists, select, staleDists } from "./verify.mjs";

const SCRIPT = join(import.meta.dirname, "verify.mjs");

const BUILD_A = `import { writeFileSync } from "node:fs";
writeFileSync("dist/index.js", "a, built\\n");
writeFileSync("../b/dist/index.js", "b, built by a\\n");
writeFileSync("../b/dist/chunk-NEW.js", "a chunk of b, built by a\\n");
`;
const BUILD_B = `import { writeFileSync } from "node:fs";
writeFileSync("dist/index.js", "b, built\\n");
`;
const BUILD_C = `import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("dist", { recursive: true });
writeFileSync("dist/index.js", "c, built\\n");
`;

function repo() {
  const root = mkdtempSync(join(tmpdir(), "wcs-verify-"));
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const pkg = (name, scripts = {}) => JSON.stringify({ name, scripts, devDependencies: {} });
  git("init", "-q");
  for (const [key, value] of [["user.name", "test"], ["user.email", "test@example.invalid"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git("config", key, value);
  write("packages/wcstack/package.json", pkg("wcstack"));
  write("packages/a/package.json", pkg("@wcstack/a", { build: "node build.mjs" }));
  write("packages/a/build.mjs", BUILD_A);
  write("packages/a/src/index.ts", "export const a = 1;\n");
  write("packages/a/dist/index.js", "a, committed\n");
  write("packages/b/package.json", pkg("@wcstack/b", { build: "node build.mjs" }));
  write("packages/b/build.mjs", BUILD_B);
  write("packages/b/src/index.ts", "export const b = 1;\n");
  write("packages/b/dist/index.js", "b, committed\n");
  write("packages/b/dist/chunk-OLD.js", "a chunk of b, committed\n");
  // a package that never committed a dist
  write("packages/c/package.json", pkg("@wcstack/c", { build: "node build.mjs" }));
  write("packages/c/build.mjs", BUILD_C);
  write("packages/c/src/index.ts", "export const c = 1;\n");
  copyFileSync(SCRIPT, (mkdirSync(join(root, "scripts")), join(root, "scripts/verify.mjs")));
  git("add", "-A");
  git("commit", "-q", "-m", "the packages");
  return {
    root,
    git,
    write,
    read: (file) => readFileSync(join(root, file), "utf8"),
    has: (file) => existsSync(join(root, file)),
    remove: (file) => rmSync(join(root, file)),
    status: () => git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).map((l) => l.slice(3)).sort(),
    /** scripts/verify.mjs of the repository, run over it */
    verify: (...args) => {
      const r = spawnSync(process.execPath, ["scripts/verify.mjs", ...args], { cwd: root, encoding: "utf8" });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    },
    drop: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** Run `body` over a new repository, and remove it. */
function withRepo(body) {
  const r = repo();
  try {
    return body(r);
  } finally {
    r.drop();
  }
}

describe("dirtyDists", () => {
  it("names the packages whose dist has a file rewritten, removed or new, and no other change", () => withRepo((r) => {
    assert.deepEqual([...dirtyDists(r.root)], []);
    r.write("packages/a/dist/index.js", "a, rewritten\n");
    r.write("packages/a/src/index.ts", "export const a = 2;\n");
    assert.deepEqual([...dirtyDists(r.root)], ["a"]);
    r.remove("packages/b/dist/chunk-OLD.js");
    r.write("packages/c/dist/deep/index.js", "c, built\n");
    r.write("packages/c/src/dist/x.ts", "a folder named dist that is not the package's\n");
    assert.deepEqual([...dirtyDists(r.root)].sort(), ["a", "b", "c"]);
  }));
});

describe("putBackDists", () => {
  it("puts back every dist rewritten since the start — the files rewritten, removed and new — and nothing else", () => withRepo((r) => {
    const before = dirtyDists(r.root);
    r.write("packages/a/dist/index.js", "a, built\n");
    r.write("packages/b/dist/index.js", "b, built by a\n");
    r.write("packages/b/dist/chunk-NEW.js", "new\n");
    r.remove("packages/b/dist/chunk-OLD.js");
    r.write("packages/a/src/index.ts", "export const a = 2;\n");
    r.write("packages/a/notes.txt", "not in a dist\n");
    assert.deepEqual(putBackDists(before, r.root).sort(), ["a", "b"]);
    assert.equal(r.read("packages/a/dist/index.js"), "a, committed\n");
    assert.equal(r.read("packages/b/dist/index.js"), "b, committed\n");
    assert.equal(r.read("packages/b/dist/chunk-OLD.js"), "a chunk of b, committed\n");
    assert.equal(r.has("packages/b/dist/chunk-NEW.js"), false);
    assert.deepEqual(r.status(), ["packages/a/notes.txt", "packages/a/src/index.ts"]);
  }));

  it("leaves a dist that was rewritten before the start: it is the author's build", () => withRepo((r) => {
    r.write("packages/b/dist/index.js", "b, the author's build\n");
    const before = dirtyDists(r.root);
    r.write("packages/a/dist/index.js", "a, built\n");
    r.write("packages/b/dist/index.js", "b, built by a\n");
    assert.deepEqual(putBackDists(before, r.root), ["a"]);
    assert.equal(r.read("packages/a/dist/index.js"), "a, committed\n");
    assert.equal(r.read("packages/b/dist/index.js"), "b, built by a\n");
  }));

  it("leaves the dist a build made in a package that never committed one: it has nothing to go back to", () => withRepo((r) => {
    const before = dirtyDists(r.root);
    r.write("packages/c/dist/index.js", "c, built\n");
    r.write("packages/a/dist/index.js", "a, built\n");
    assert.deepEqual(putBackDists(before, r.root), ["a"]);
    assert.equal(r.read("packages/c/dist/index.js"), "c, built\n");
    assert.equal(r.read("packages/a/dist/index.js"), "a, committed\n");
  }));
});

describe("the heavy tier", () => {
  it("puts back the dist of another package that a build rewrote, and names a commit without changes", () => withRepo((r) => {
    r.write("packages/a/src/index.ts", "export const a = 2;\n");
    r.git("commit", "-qam", "a change of a");
    const { code, out } = r.verify("--base", "HEAD~1", "--head", "HEAD", "--heavy");
    assert.equal(code, 0, out);
    assert.match(out, /\[verify\] heavy tier for: a\n/);
    assert.equal(r.read("packages/b/dist/index.js"), "b, committed\n");
    assert.deepEqual(r.status(), []);
    assert.match(out, /Verified: heavy \(passed\) a @ [0-9a-f]+\n/);
  }));

  it("puts back the dist of a package whose turn comes after the build that rewrote it", () => withRepo((r) => {
    r.write("packages/a/src/index.ts", "export const a = 2;\n");
    r.write("packages/b/src/index.ts", "export const b = 2;\n");
    const { code, out } = r.verify("--base", "HEAD", "--worktree", "--heavy");
    assert.equal(code, 0, out);
    assert.match(out, /\[verify\] heavy tier for: a, b\n/);
    assert.equal(r.read("packages/a/dist/index.js"), "a, committed\n");
    assert.equal(r.read("packages/b/dist/index.js"), "b, committed\n");
    assert.deepEqual(r.status(), ["packages/a/src/index.ts", "packages/b/src/index.ts"]);
  }));

  it("leaves a dist the author had rebuilt before the run, also when another package's build rewrites it", () => withRepo((r) => {
    r.write("packages/a/src/index.ts", "export const a = 2;\n");
    r.git("commit", "-qam", "a change of a");
    r.write("packages/b/dist/index.js", "b, the author's build\n");
    const { code, out } = r.verify("--base", "HEAD~1", "--head", "HEAD", "--heavy");
    assert.equal(code, 0, out);
    assert.match(out, /\[verify\] heavy tier for: a\n/);
    assert.equal(r.read("packages/a/dist/index.js"), "a, committed\n");
    assert.equal(r.read("packages/b/dist/index.js"), "b, built by a\n");
    assert.equal(r.has("packages/b/dist/chunk-NEW.js"), true);
  }));

  it("passes over a package that never committed a dist, and leaves the one its build made", () => withRepo((r) => {
    r.write("packages/c/src/index.ts", "export const c = 2;\n");
    const { code, out } = r.verify("--base", "HEAD", "--worktree", "--heavy");
    assert.equal(code, 0, out);
    assert.match(out, /\[verify\] heavy tier for: c\n/);
    assert.equal(r.read("packages/c/dist/index.js"), "c, built\n");
  }));
});

describe("the packages a change selects", () => {
  it("a configuration every package reads selects every package", () => {
    for (const file of ["tsconfig.json", ".oxlintrc.json"]) assert.deepEqual(select([file]), allPackages(), file);
  });

  it("a change in fetch or router selects server, whose tests draw their elements without a DOM", () => {
    for (const pkg of ["fetch", "router"]) assert.ok(select([`packages/${pkg}/src/server-lite.ts`]).includes("server"), pkg);
    assert.deepEqual(select(["packages/server-lite/src/page.ts"]), ["server-lite", "server"]);
    assert.ok(!select(["packages/share/src/exports.ts"]).includes("server"));
  });

  it("a file of test-support/ selects the packages whose tests import it", () => {
    const users = select(["test-support/io-patterns/explore.ts"]);
    for (const pkg of ["fetch", "share", "upload", "wakelock"]) assert.ok(users.includes(pkg), pkg);
    for (const pkg of ["state", "signals", "wcstack"]) assert.ok(!users.includes(pkg), pkg);
  });
});

describe("staleDists", () => {
  it("state が先、ほかは名前の順。dist の無いパッケージも、src が dist より新しいものも入る", () => {
    const { root, git, write } = repo();
    try {
      write("packages/state/package.json", JSON.stringify({ name: "@wcstack/state" }));
      write("packages/state/src/index.ts", "export const s = 1;\n");
      write("packages/b/src/index.ts", "export const b = 2;\n");
      git("add", "-A");
      git("commit", "-q", "-m", "a change");
      assert.deepEqual(staleDists("HEAD", root), ["state", "b", "c"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
