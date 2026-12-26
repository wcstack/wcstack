// smoke-test.mjs — 配布物 dist/cli.cjs の実行スモークテスト。
//
// validator core のロジックは packages/vscode-wcs 側のユニットテスト一式が
// 担保する。ここで検査するのは「npm で配る単一ファイル CLI が、node 直叩きで
// CLI 契約(exit code / 出力形式 / 安定 diagnostic code)どおりに動くこと」だけ。
//
// fixture は一時ディレクトリに生成する。リポジトリ内に *.html / *.manifest.json
// として置くと、CI の wcs-validate job(repo 全体を error severity で gate)が
// 意図的に壊した fixture を拾って build を落とすため、コミットしてはならない。

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(pkgRoot, "dist", "cli.cjs");

if (!existsSync(cli)) {
  console.error("dist/cli.cjs not found — run `npm run build` first.");
  process.exit(1);
}

const workDir = mkdtempSync(join(tmpdir(), "wcstack-lint-smoke-"));
const cleanHtml = join(workDir, "clean.html");
const brokenManifest = join(workDir, "broken.manifest.json");
const mutationHtml = join(workDir, "mutation.html");
const namedStateHtml = join(workDir, "named-state.html");
const missingPathHtml = join(workDir, "missing-path.html");
const untrackedReadHtml = join(workDir, "untracked-read.html");
const untrackedBoundHtml = join(workDir, "untracked-bound.html");
const recursionOkHtml = join(workDir, "recursion-ok.html");
const recursionBadHtml = join(workDir, "recursion-bad.html");
const recursionSpreadHtml = join(workDir, "recursion-spread.html");
const indexPathHtml = join(workDir, "index-path.html");
const currentTargetHtml = join(workDir, "current-target.html");
const scanHtml = join(workDir, "scan.html");
const removedNamesHtml = join(workDir, "removed-names.html");
const v4CleanHtml = join(workDir, "v4-clean.html");
const v4ScopesHtml = join(workDir, "v4-scopes.html");
// stateSchema 発見（D8）: HTML と同じディレクトリの wcstack.manifest.json を自動で読み、
// 宣言済み state の未存在パスは error に上がる（D6）。tmp 下なので repo の CI gate は走査しない。
const schemaDir = join(workDir, "schema");
mkdirSync(schemaDir);
const schemaHtml = join(schemaDir, "index.html");
writeFileSync(join(schemaDir, "wcstack.manifest.json"), JSON.stringify({
  schemaVersion: 2,
  kind: "application",
  manifestExtensions: {
    "wcstack.application": {
      version: 2,
      stateSchema: { type: "object", properties: { message: { type: "string" } } },
    },
  },
}));
writeFileSync(schemaHtml, `<!doctype html>
<wcs-state json='{"message": "hi"}'></wcs-state>
<div data-wcs="textContent: message"></div>
<div data-wcs="textContent: mesage"></div>
`);
writeFileSync(namedStateHtml, `<!doctype html>
<html><body><wcs-state name="cart" json='{"total":1}'></wcs-state><p data-wcs="textContent: x@cart"></p></body></html>
`);
writeFileSync(cleanHtml, "<!doctype html>\n<html><body><p>hello</p></body></html>\n");
writeFileSync(untrackedReadHtml, `<!doctype html>
<html><body>
<wcs-state><script type="module">
export default { form: { name: "" }, get label() { return this.form.name; }, rename(v) { this["form.name"] = v; } };
</script></wcs-state>
</body></html>
`);
writeFileSync(untrackedBoundHtml, `<!doctype html>
<html><body>
<wcs-state><script type="module">
export default { form: { name: "" }, get label() { return this.form.name; } };
</script></wcs-state>
<input data-wcs="value: form.name">
</body></html>
`);
// $recursion（再帰パス）。`**` はオーサリング層だけの記号なので、
// 「展開形の具体パスは何段でも通る」と「data-wcs の `**` は error」を対で固定する。
writeFileSync(recursionOkHtml, `<!doctype html>
<html><body>
<wcs-state><script type="module">
export default {
  $recursion: { "nodes.*": "children.*" },
  nodes: [{ value: 1, children: [] }],
  get "nodes.**.total"() {
    return this["nodes.**.value"] + this.$getAll("nodes.**.children.*.total").reduce((a, b) => a + b, 0);
  },
};
</script></wcs-state>
<template data-wcs="for: nodes">
  <b data-wcs="textContent: nodes.*.total"></b>
  <template data-wcs="for: nodes.*.children">
    <b data-wcs="textContent: nodes.*.children.*.total"></b>
  </template>
</template>
</body></html>
`);
writeFileSync(recursionBadHtml, `<!doctype html>
<html><body>
<wcs-state><script type="module">
export default {
  $recursion: { "nodes.*": "children.*" },
  nodes: [],
  get "nodes.**.total"() { return 0; },
};
</script></wcs-state>
<b data-wcs="textContent: nodes.**.total"></b>
</body></html>
`);
// spread で宣言を持ち込む state（`...tree` の中身は静的に読めない）。「未宣言」と断定して
// error（exit 1）にしてはならない — 正当なコードで CI が赤になる形（第 2 サイクルで実測）。
writeFileSync(recursionSpreadHtml, `<!doctype html>
<html><body>
<wcs-state><script type="module">
const tree = { $recursion: { "nodes.*": "children.*" } };
export default {
  ...tree,
  nodes: [],
  get "nodes.**.total"() { return 0; },
  get treeTotal() { return this.$getAll("nodes.**.value", []).reduce((a, b) => a + b, 0); },
};
</script></wcs-state>
</body></html>
`);
writeFileSync(brokenManifest, "{ this is not json\n");
writeFileSync(mutationHtml, `<!doctype html>
<wcs-state><script type="module">
export default {
  items: [],
  add(item) { this.items.push(item); },
};
</script></wcs-state>
`);
// 数値添字のパスの束縛（#355・#383）。runtime は「いまその位置にある行」を読み、行 getter も
// 読める（@wcstack/state の #332）ので、添字を `*` に読み替えて存在を判定する。数値の for の行の
// 省略パス（`.v` → `groups.0.items.*.v`）は素のパスで、runtime は要素を辿って読む（存在する）。
// 4.0 は `for: groups.0.items` も描くので無診断（3.x の lint は #363 の warning を 1 件出す）。
writeFileSync(indexPathHtml, `<!doctype html>
<wcs-state><script type="module">
export default {
  items: [{ v: 1 }, { v: 2 }],
  groups: [{ items: [{ v: 1 }] }],
  get "items.*.double"() { return this["items.*.v"] * 2; },
};
</script></wcs-state>
<p data-wcs="textContent: items.0.v"></p>
<p data-wcs="textContent: items.0.double"></p>
<template data-wcs="for: items"><li>{{ items.1.double }}</li></template>
<template data-wcs="for: groups.0.items"><li data-wcs="textContent: .v"></li></template>
`);
writeFileSync(missingPathHtml, `<!doctype html>
<wcs-state><script type="module">
export default { message: "hi" };
</script></wcs-state>
<div data-wcs="textContent: missingPath"></div>
`);

// @wcstack/state 4.0 は $scan を外した（読み込み時に throw）。宣言のキーに error を 1 件だけ出す。
writeFileSync(scanHtml, `<!doctype html>
<wcs-state><script type="module">
export default {
  page: 1,
  $scan: { total: { from: "page", initial: 0, fold: (acc, cur) => acc + cur } },
};
</script></wcs-state>
`);
// 4.0 で外れた API の旧名（ランタイムは読んだ時点で [wcs/name-alias] で throw）と、4.0 の $behavior の知らないキー。
writeFileSync(removedNamesHtml, `<!doctype html>
<wcs-state><script type="module">
export default {
  a: 1,
  $behavior: { enableMustach: false },
  get x() { this.$trackDependency("a"); return this.a; },
};
</script></wcs-state>
`);
// 4.0 の書き方は無診断: 数値の添字のパス（#355）・$behavior・$features・#direct・複数行のコメント束縛。
writeFileSync(v4CleanHtml, `<!doctype html>
<wcs-state features="formats"><script type="module">
export default {
  $behavior: { enableMustache: false },
  $features: ["formats"],
  groups: [{ items: [{ v: 1 }] }],
  save() {},
};
</script></wcs-state>
<p data-wcs="textContent: groups.0.items.0.v"></p>
<button data-wcs="onclick#direct: save"></button>
<p><!--@@:
  groups.0.items.0.v
--></p>
`);
// 4.0 のスコープと添字: ボリュームが拒む $watch（接ぎ木ごと拒まれる）・for の中の $129（添字は $1〜$128）・
// 同じ root の 2 つ目の <wcs-state>（state の木は root ごとに 1 つ）。
// 5.0 は `#delegate` を書いた click などを root へ委譲するので、そのハンドラが読む event.currentTarget は要素ではなく
// root になる。warning（wcs/delegated-current-target）— 既定では exit 0、--strict で exit 1。`#delegate` の無い on*: は
// 要素で聞くので黙る（4.x はこれも委譲した）。
writeFileSync(currentTargetHtml, `<!doctype html>
<wcs-state><script type="module">
export default {
  picked: "",
  pick(e) { this.picked = e.currentTarget.dataset.id; },
};
</script></wcs-state>
<button data-id="a" data-wcs="onclick#delegate: pick"></button>
<button data-id="b" data-wcs="onclick: pick"></button>
`);
// A live region inserted with its text by an if: branch (its text is what the condition reads) is never announced:
// warning (wcs/live-region-inserted, since 4.10) — exit 0 by default. The region kept in the page says nothing.
const liveRegionHtml = join(workDir, "live-region.html");
writeFileSync(liveRegionHtml, `<!doctype html>
<wcs-state><script type="module">
export default { notice: "" };
</script></wcs-state>
<template data-wcs="if: notice"><p role="status" data-wcs="textContent: notice"></p></template>
<p role="status" data-wcs="textContent: notice"></p>
`);
writeFileSync(v4ScopesHtml, `<!doctype html>
<wcs-state><script type="module">
export default { items: [1, 2] };
</script></wcs-state>
<wcs-state mount="cart"><script type="module">
export default { total: 0, $watch: { total() {} } };
</script></wcs-state>
<template data-wcs="for: items"><p data-wcs="textContent: $129"></p></template>
<wcs-state json="{}"></wcs-state>
`);

// Paths under a volume loaded with src= (<wcs-state mount="cart" src="./cart.js">): the root's $watch and the
// bindings read cart.total. The CLI reads src= relative to the HTML (.js tries the same-named .ts first). It checks
// nothing under a volume it cannot read (missing.js) and, since 4.7, says so once at the src (wcs/state-src-unread,
// info) — a correct page still passes --strict. A typo under a volume it read is still a warning.
const volumeDir = join(workDir, "volume");
mkdirSync(volumeDir);
const volumeHtml = join(volumeDir, "index.html");
const volumeTypoHtml = join(volumeDir, "typo.html");
writeFileSync(join(volumeDir, "cart.js"), "export default { items: [], total: 0 };\n");
const volumePage = (key) => `<!doctype html>
<wcs-state mount="cart" src="./cart.js"></wcs-state>
<wcs-state mount="ext" src="./missing.js"></wcs-state>
<wcs-state><script type="module">
export default { count: 0, $watch: { "${key}"() {}, "ext.total"() {} } };
</script></wcs-state>
<p data-wcs="textContent: ${key}"></p>
<p data-wcs="textContent: ext.total"></p>
`;
writeFileSync(volumeHtml, volumePage("cart.total"));
writeFileSync(volumeTypoHtml, volumePage("cart.totl"));

// The dictionary volume (examples/router-i18n, the city-library seam app): the page in site/, the volume's src in
// ../i18n/, its keys shorthand names imported from ./catalog.js — read relative to state.js, not to the page. The
// dictionary is computed at run time, so the paths under i18n.t are not checked: since 4.10 a correct page passes
// --strict and the key says so once (wcs/path-dynamic-unknown, info). With a JSDoc typeof import("./en.js").default
// on the declaration, a typo under i18n.t is a warning.
const i18nDir = join(workDir, "i18n");
const siteDir = join(workDir, "site");
mkdirSync(i18nDir);
mkdirSync(siteDir);
const i18nHtml = join(siteDir, "index.html");
const i18nTypoHtml = join(siteDir, "typo.html");
writeFileSync(join(i18nDir, "state.js"), `import { lang, t } from "./catalog.js";\nexport default { lang, t };\n`);
writeFileSync(join(i18nDir, "en.js"), `export default { site: { name: "City Library" } };\n`);
const catalog = (jsdoc) => `import { mergeAndFreeze } from "./merge.js";
export const lang = document.documentElement.lang || "en";
const [current] = await Promise.all([import(\`./\${lang}.js\`)]);
${jsdoc}export const t = mergeAndFreeze(current.default, current.default);
`;
writeFileSync(join(i18nDir, "catalog.js"), catalog(""));
const i18nPage = (path) => `<!doctype html>
<p data-wcs="textContent: ${path}"></p>
<p data-wcs="textContent: i18n.lang"></p>
<wcs-state mount="i18n" src="../i18n/state.js"></wcs-state>
<wcs-state><script type="module">export default { count: 0 };</script></wcs-state>
`;
writeFileSync(i18nHtml, i18nPage("i18n.t.site.name"));
// a second, typed copy of the volume for the typo case
mkdirSync(join(workDir, "i18n-typed"));
writeFileSync(join(workDir, "i18n-typed", "state.js"), `import { lang, t } from "./catalog.js";\nexport default { lang, t };\n`);
writeFileSync(join(workDir, "i18n-typed", "en.js"), `export default { site: { name: "City Library" } };\n`);
writeFileSync(join(workDir, "i18n-typed", "catalog.js"), catalog(`/** @type {typeof import("./en.js").default} */\n`));
writeFileSync(i18nTypoHtml, i18nPage("i18n.t.site.nmae").replace("../i18n/state.js", "../i18n-typed/state.js"));

// A root-absolute src under a <base> below the root (docs/csp.md, examples/router-i18n): not read by itself
// (wcs/state-src-unread, info); since 4.10, --root=<the site's root> reads it there, and a typo under it is a warning.
const rootSite = join(workDir, "rootsite");
mkdirSync(join(rootSite, "site"), { recursive: true });
const rootHtml = join(rootSite, "site", "index.html");
writeFileSync(join(rootSite, "app.js"), "export default { count: 0 };\n");
writeFileSync(rootHtml, `<!doctype html>
<base href="/ja/">
<wcs-state src="/app.js"></wcs-state>
<p data-wcs="textContent: count"></p>
<p data-wcs="textContent: cuont"></p>
`);

// A framework app: its page holds only the root element, its components are .tsx / .vue. The counts alone
// said "0 error(s)" as if they had been checked (docs/seam-apps.md, fw-inventory).
const frameworkHtml = join(workDir, "framework.html");
const frameworkTsx = join(workDir, "App.tsx");
writeFileSync(frameworkHtml, `<!doctype html>\n<div id="root"></div>\n<script type="module" src="/src/main.tsx"></script>\n`);
writeFileSync(frameworkTsx, `export const App = () => <wcs-storage key="cart"></wcs-storage>;\n`);

// From the homeroom seam app (since 4.11). A key seeded with a spread of a module constant is read (only the typo is
// reported); a page that writes <wcs-upload> without loading @wcstack/upload gets wcs/tag-package-missing — an error
// since 4.21 (the ledger-repair seam app: as a warning, --errors-only hid it), so --errors-only fails on it too; a page
// that pins a newer minor than this lint gets wcs/lint-version-behind, a warning: --strict fails, --errors-only not.
const spreadSeedHtml = join(workDir, "spread-seed.html");
writeFileSync(spreadSeedHtml, `<!doctype html>
<wcs-state><script type="module">
const EMPTY_DRAFT = { title: "", body: "", cat: "general" };
export default { draft: { ...EMPTY_DRAFT }, reset() { this.draft = { ...EMPTY_DRAFT }; } };
</script></wcs-state>
<input data-wcs="value: draft.title">
<input data-wcs="value: draft.titel">
`);
const tagPackageHtml = join(workDir, "tag-package.html");
writeFileSync(tagPackageHtml, `<!doctype html>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
<wcs-state><script type="module">export default { url: "/api/notes" };</script></wcs-state>
<wcs-upload data-wcs="url: url"><wcs-upload-header name="X-Token" value="t"></wcs-upload-header></wcs-upload>
`);
// From the ledger-repair seam app (since 4.21): a guard that reads the session at its module's top level keeps the value
// from page load — an error (wcs/session-read-at-module-top), so --errors-only fails on it.
const guardTopHtml = join(workDir, "guard-top.html");
writeFileSync(guardTopHtml, `<!doctype html><base href="/">
<script type="module" src="https://esm.run/@wcstack/router/auto"></script>
<wcs-router><template><wcs-route path="/" guard="/login"><wcs-guard-handler><script type="module">
const session = localStorage.getItem("session");
export default function () { return session !== null; }
</script></wcs-guard-handler></wcs-route></template></wcs-router>
`);
// From the ekiden-entry seam app (since 4.23). A key seeded with a member of a value the lint cannot read
// (`team: init.team`) is unknown, not missing: one info at the key, and --strict passes (up to 4.22 each path under it
// was a false wcs/binding-path-missing). `attr.aria-invalid:` takes "true" / "false" as written and is not reported.
// A data-entry form's three silent mistakes are warnings: every row's radios sharing a literal name, a string
// written into a number (by a text field: since 5.0 a number input writes a number), an output filter on a field the
// user types in — --strict fails, --errors-only prints none.
const memberSeedHtml = join(workDir, "member-seed.html");
writeFileSync(memberSeedHtml, `<!doctype html>
<wcs-state><script type="module">
const init = load();
export default { team: init.team, flag: false };
</script></wcs-state>
<input data-wcs="value: team.name; attr.aria-invalid: flag|truthy">
<input data-wcs="value: team.kana">
`);
const formInputHtml = join(workDir, "form-input.html");
writeFileSync(formInputHtml, `<!doctype html>
<wcs-state><script type="module">
export default { count: 0, code: "", rows: [{ id: 1, sex: "m" }] };
</script></wcs-state>
<input inputmode="numeric" data-wcs="value: count">
<input data-wcs="value: code|upper">
<template data-wcs="for: rows">
  <input type="radio" name="sex" value="m" data-wcs="radio: .sex">
  <input type="radio" name="sex" value="f" data-wcs="radio: .sex">
</template>
`);
// From the town-archive seam app (since 4.24). Bindings written where they never take effect are errors, so
// --errors-only shows them: data-wcs on <body> (the state binds what is inside it) and an on*: handler on a <wcs-link>
// (its host is display: none). A root-margin without px or % (the browser refuses it) and a getter reading the window
// (innerWidth) are warnings; so is event.currentTarget read in a function nested in a `#delegate` handler (the row's
// `<img>` asks for delegation, as a long list does on 5.0). A row typed with the
// second @typedef of one JSDoc block is clean (up to 4.23 its fields were false wcs/binding-path-missing).
const longListHtml = join(workDir, "long-list.html");
writeFileSync(longListHtml, `<!doctype html>
<body data-wcs="onkeydown: onKey">
<wcs-state><script type="module">
/**
 * @typedef {{ id: number, href: string }} Photo
 * @typedef {{ code: string, name: string }} Area
 */
export default {
  /** @type {Photo[]} */ photos: [],
  /** @type {Area[]} */ areas: [],
  get cols() { return innerWidth > 900 ? 4 : 2; },
  onKey() {},
  open(event) { return this.photos.find((p) => String(p.id) === event.currentTarget.dataset.id); },
};
</script></wcs-state>
<template data-wcs="for: areas"><p data-wcs="textContent: .name"></p></template>
<template data-wcs="for: photos">
  <wcs-link data-wcs="attr.to: .href; onclick: open"><img data-wcs="onclick#delegate: open"></wcs-link>
</template>
<wcs-intersect root-margin="0 0 900 0"></wcs-intersect>
</body>
`);
// the lint's version is the engine's (released in lockstep): a page pinning the next minor
const [lintMajor, lintMinor] = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")).version.split(".").map(Number);
const nextMinor = `${lintMajor}.${lintMinor + 1}.0`;
const versionHtml = join(workDir, "version-behind.html");
writeFileSync(versionHtml, `<!doctype html>
<script type="module" src="https://cdn.jsdelivr.net/npm/@wcstack/state@${nextMinor}/dist/auto.min.js"></script>
<wcs-state><script type="module">export default { count: 0 };</script></wcs-state>
<p data-wcs="textContent: count"></p>
`);

const failures = [];
let caseCount = 0;

/**
 * CLI を起動し、期待 exit code と stdout/stderr の包含を検査する。
 * expect: { exit, stdout?: (string|RegExp)[], stderr?: (string|RegExp)[] }
 */
function check(title, args, expect) {
  caseCount++;
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  const problems = [];
  if (result.status !== expect.exit) {
    problems.push(`exit code: expected ${expect.exit}, got ${result.status}`);
  }
  for (const [stream, patterns] of [["stdout", expect.stdout], ["stderr", expect.stderr]]) {
    for (const pattern of patterns ?? []) {
      const text = result[stream] ?? "";
      const hit = pattern instanceof RegExp ? pattern.test(text) : text.includes(pattern);
      if (!hit) problems.push(`${stream}: expected ${pattern}, got:\n${text || "(empty)"}`);
    }
  }
  if (problems.length > 0) {
    failures.push(`✗ ${title}\n    ${problems.join("\n    ")}`);
    console.error(`✗ ${title}`);
  } else {
    console.log(`✓ ${title}`);
  }
}

check("no args → usage on stderr, exit 2", [], {
  exit: 2,
  stderr: ["usage: wcs-validate"],
});

check("clean HTML → exit 0, zero errors/warnings", ["--lang=en", cleanHtml], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s)"],
});

check("broken manifest JSON → exit 1, stable code + source:line:col", ["--lang=en", brokenManifest], {
  exit: 1,
  stdout: [/broken\.manifest\.json:\d+:\d+ error wcs\/manifest-broken /],
});

check("diagnostic code is language-independent (--lang=ja)", ["--lang=ja", brokenManifest], {
  exit: 1,
  stdout: ["error wcs/manifest-broken"],
});

check("--errors-only keeps error lines visible", ["--lang=en", "--errors-only", brokenManifest], {
  exit: 1,
  stdout: ["error wcs/manifest-broken"],
});

check("unreadable file → exit 2", ["--lang=en", join(workDir, "no-such-file.html")], {
  exit: 2,
  stderr: ["cannot read"],
});

// error severity は exit code を 1 にする(CLI 契約)。この family は非リアクティブ
// 代入 = DOM が黙って更新されない欠陥なので error（docs/array-mutation-diagnostic-design.md）。
check("destructive array mutation → error wcs/array-mutation, exit 1", ["--lang=en", mutationHtml], {
  exit: 1,
  stdout: [/error wcs\/array-mutation /, "1 error(s), 0 warning(s)"],
});

// v2: 名前次元は撤去 — name 属性 / @name は runtime の fail-fast と同じ文言の error。
// severity を warning に戻すと release スモークが契約ドリフトとして落ちる（#183 の教訓）。
check("named state (name= / @name) → error wcs/named-state-deprecated, exit 1", ["--lang=en", namedStateHtml], {
  exit: 1,
  stdout: [/error wcs\/named-state-deprecated /],
});

// 対になる検査: warning severity は exit code を変えない(CLI 契約)。上のケースが
// error に上がった際、この契約の検査が道連れで消えかけた。severity を動かすときは
// error/warning 両側のケースが残っているかを確かめること。
check("unresolvable path → warning wcs/binding-path-missing, exit 0", ["--lang=en", missingPathHtml], {
  exit: 0,
  stdout: [/warning wcs\/binding-path-missing /, "0 error(s), 1 warning(s)"],
});

// getter 本体の AST 解析に依存する唯一の診断。acorn が cli.cjs に同梱されていなければ
// この診断は出ない(typescript と違い external ではなく inline — esbuild.config.js)。
// 書き込みがスクリプトの this["form.name"] = … なら warning: ルートを丸ごと置換する設計なら壊れない条件付きの欠陥。
// 読んだパスをページの束縛（value: form.name）が書くなら error（4.9 — 継ぎ目アプリ family-ledger）。両側を残す。
check("nested read inside a getter, written by the script → warning wcs/getter-untracked-read, exit 0", ["--lang=en", untrackedReadHtml], {
  exit: 0,
  stdout: [/warning wcs\/getter-untracked-read /, "0 error(s), 1 warning(s)"],
});
check("nested read inside a getter, written by a binding → error wcs/getter-untracked-read, exit 1", ["--lang=en", untrackedBoundHtml], {
  exit: 1,
  stdout: [/error wcs\/getter-untracked-read /, "1 error(s), 0 warning(s)"],
});

// $recursion の展開形は何段でも「存在する」— 深さを畳んで候補に当てる規則が
// バンドルに載っていないと、深い具体パスが binding-path-missing で warning に化ける。
check("recursive tree: expanded concrete paths are clean, exit 0", ["--lang=en", recursionOkHtml], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s)"],
});

// 数値添字のパスを実行時と同じに読む規則がバンドルに載っていないと、binding-path-missing と
// template-syntax の warning に化ける（#355）。
check("numeric-index bindings (items.0.v, row getter items.0.double, .v in for: groups.0.items) resolve, exit 0", ["--lang=en", indexPathHtml], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s)"],
});

// `**` はオーサリング層だけの記号。data-wcs に書くと runtime は PathInfo の不変条件で
// throw する ＝ ページごと止まるので error(exit 1)。
check("`**` in data-wcs → error wcs/recursion-unsupported, exit 1", ["--lang=en", recursionBadHtml], {
  exit: 1,
  stdout: [/error wcs\/recursion-unsupported /, "1 error(s), 0 warning(s)"],
});
check("$recursion brought in by a spread is not reported as undeclared, exit 0", ["--lang=en", recursionSpreadHtml], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s)"],
});

// --strict は exit code の閾値だけを warning に下げる(severity は不変)。error 側 /
// warning 側 / clean の三点で固定する: severity を動かす変更が strict の契約を道連れに
// しないよう、上の error/warning ペアと同じ対称性をここでも保つ。
check("--strict: warning → exit 1, severity label unchanged, summary marked (strict)", ["--lang=en", "--strict", missingPathHtml], {
  exit: 1,
  stdout: [/warning wcs\/binding-path-missing /, "0 error(s), 1 warning(s), 0 info (strict)"],
});

check("--strict: error → exit 1 as before", ["--lang=en", "--strict", brokenManifest], {
  exit: 1,
  stdout: [/error wcs\/manifest-broken /, "(strict)"],
});

check("--strict: clean HTML → still exit 0", ["--lang=en", "--strict", cleanHtml], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s), 0 info (strict)"],
});

check("--strict + --errors-only: warning hidden from output but still fails", ["--lang=en", "--strict", "--errors-only", missingPathHtml], {
  exit: 1,
  stdout: ["0 error(s), 1 warning(s), 0 info (strict)"],
});

// stateSchema が宣言された state（同ディレクトリの wcstack.manifest.json を自動発見）では、
// 同じ typo が warning でなく error になり exit 1（D6 / D8）。manifest は引数に渡していない。
check("nearest wcstack.manifest.json declares stateSchema → typo is error wcs/path-nonexistent, exit 1", ["--lang=en", schemaHtml], {
  exit: 1,
  stdout: [/index\.html:\d+:\d+ error wcs\/path-nonexistent .*"mesage"/, "1 error(s), 0 warning(s)"],
});

check("$scan (removed in 4.0) → error wcs/scan-declaration-invalid, exit 1", ["--lang=en", scanHtml], {
  exit: 1,
  stdout: [/error wcs\/scan-declaration-invalid .*removed in 4\.0/, "1 error(s), 0 warning(s)"],
});

check("4.0 removed API name + unknown $behavior key → errors wcs/name-alias and wcs/behavior-invalid, exit 1", ["--lang=en", removedNamesHtml], {
  exit: 1,
  stdout: [/error wcs\/name-alias /, /error wcs\/behavior-invalid /, "2 error(s), 0 warning(s)"],
});

check("4.0 forms (numeric index paths, $behavior, $features, #direct, multi-line comment binding) are clean, exit 0", ["--lang=en", v4CleanHtml], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s)"],
});

check("4.0 scopes and loop indexes → errors wcs/volume-declaration, wcs/index-param-range and wcs/second-root, exit 1", ["--lang=en", v4ScopesHtml], {
  exit: 1,
  stdout: [/error wcs\/volume-declaration .*mount="cart"/, /error wcs\/index-param-range .*\$129/, /error wcs\/second-root /, "3 error(s), 0 warning(s)"],
});

check("a #delegate handler reading event.currentTarget → warning wcs/delegated-current-target (not without #delegate), exit 0", ["--lang=en", currentTargetHtml], {
  exit: 0,
  stdout: [/warning wcs\/delegated-current-target A "click" binding with #delegate .*Take #delegate out — write "onclick:"/, "0 error(s), 1 warning(s)"],
});

check("a live region inserted with its text by an if: branch → warning wcs/live-region-inserted (not the one kept in the page), exit 0", ["--lang=en", liveRegionHtml], {
  exit: 0,
  stdout: [/:5:36 warning wcs\/live-region-inserted This live region \(role="status"\) is inserted with its text/, "0 error(s), 1 warning(s), 0 info"],
});

check("a key seeded with a spread of a module constant → only the typo is reported (wcs/binding-path-missing), exit 0", ["--lang=en", spreadSeedHtml], {
  exit: 0,
  stdout: [/:7:25 warning wcs\/binding-path-missing Path "draft\.titel"/, "0 error(s), 1 warning(s), 0 info"],
});

check("a tag whose package the page never loads → error wcs/tag-package-missing once for the package, exit 1", ["--lang=en", tagPackageHtml], {
  exit: 1,
  stdout: [/:4:2 error wcs\/tag-package-missing <wcs-upload>, <wcs-upload-header> are tags of @wcstack\/upload/, /src="https:\/\/esm\.run\/@wcstack\/upload\/auto"/, "1 error(s), 0 warning(s), 0 info"],
});

check("wcs/tag-package-missing is an error (since 4.21): --errors-only shows it and exits 1", ["--lang=en", "--errors-only", tagPackageHtml], {
  exit: 1,
  stdout: [/:4:2 error wcs\/tag-package-missing /, "1 error(s), 0 warning(s)"],
});

check("a guard reading localStorage at its module's top level → error wcs/session-read-at-module-top, --errors-only exit 1", ["--lang=en", "--errors-only", guardTopHtml], {
  exit: 1,
  stdout: [/:4:17 error wcs\/session-read-at-module-top The guard's module reads localStorage\.getItem at its top level/, "1 error(s), 0 warning(s)"],
});

check(`a page pinning a newer minor than the lint (@wcstack/state@${nextMinor}) → warning wcs/lint-version-behind, exit 0; --strict exit 1`, ["--lang=en", versionHtml], {
  exit: 0,
  stdout: [new RegExp(`:2:57 warning wcs/lint-version-behind This page pins @wcstack/state@${nextMinor.replace(/\./g, "\\.")}, a newer minor than the rules of this lint`), `Upgrade @wcstack/lint to ${nextMinor}`, "0 error(s), 1 warning(s), 0 info"],
});

check("wcs/lint-version-behind under --strict → exit 1", ["--lang=en", "--strict", versionHtml], {
  exit: 1,
  stdout: ["0 error(s), 1 warning(s), 0 info (strict)"],
});

// (since 4.30 a state the lint could not read at all fails --strict: the gate does not pass on what it did not check)
check("paths under a volume loaded with src= (readable or not) are clean, the unreadable src said once (info), exit 0", ["--lang=en", volumeHtml], {
  exit: 0,
  stdout: [/info wcs\/state-src-unread "\.\/missing\.js" cannot be read/, "0 error(s), 0 warning(s), 1 info"],
});

check("the same page under --strict: the unreadable src counts like a warning, exit 1, and the output says so", ["--lang=en", "--strict", volumeHtml], {
  exit: 1,
  stdout: [/info wcs\/state-src-unread "\.\/missing\.js" cannot be read/, "0 error(s), 0 warning(s), 1 info (strict; 1 unchecked counted as warnings)", /strict: 1 info about a state that was not read at all/],
});

check("a typo under a readable src= volume → warnings wcs/watch-path-missing and wcs/binding-path-missing, --strict exit 1", ["--lang=en", "--strict", volumeTypoHtml], {
  exit: 1,
  stdout: [/warning wcs\/watch-path-missing .*"cart\.totl"/, /warning wcs\/binding-path-missing .*"cart\.totl"/, "0 error(s), 2 warning(s), 1 info (strict; 1 unchecked counted as warnings)"],
});

check("the dictionary volume (shorthand keys imported from ./catalog.js, computed there) is clean under --strict, the key said once (info), exit 0", ["--lang=en", "--strict", i18nHtml], {
  exit: 0,
  stdout: [/i18n[\\/]state\.js:2:24 info wcs\/path-dynamic-unknown The value of "i18n\.t" \(t, imported from "\.\/catalog\.js"\)/, "0 error(s), 0 warning(s), 1 info (strict)"],
});

check("a typo under a dictionary typed with typeof import(\"./en.js\").default → warning wcs/binding-path-missing, --strict exit 1", ["--lang=en", "--strict", i18nTypoHtml], {
  exit: 1,
  stdout: [/warning wcs\/binding-path-missing Path "i18n\.t\.site\.nmae"/, "0 error(s), 1 warning(s), 0 info (strict)"],
});

check("a root-absolute src → not read, said once (wcs/state-src-unread, info), exit 0", ["--lang=en", rootHtml], {
  exit: 0,
  stdout: [/info wcs\/state-src-unread "\/app\.js" cannot be read/, "0 error(s), 0 warning(s), 1 info"],
});

check("--root=<site root> reads a root-absolute src: the typo under it → warning wcs/binding-path-missing, no info, exit 0", ["--lang=en", `--root=${rootSite}`, rootHtml], {
  exit: 0,
  stdout: [/warning wcs\/binding-path-missing Path "cuont"/, "0 error(s), 1 warning(s), 0 info"],
});

check("a key seeded with a member of an unread value (team: init.team) → no wcs/binding-path-missing, said once (info), --strict exit 0", ["--lang=en", "--strict", memberSeedHtml], {
  exit: 0,
  stdout: [/:4:18 info wcs\/path-dynamic-unknown The value of "team" \(init\.team\) cannot be read statically, so the 2 paths bound under it are not checked/, "0 error(s), 0 warning(s), 1 info (strict)"],
});

check("a data-entry form → warnings wcs/number-written-as-string, wcs/two-way-output-filter and wcs/radio-name-shared (once), exit 0", ["--lang=en", formInputHtml], {
  exit: 0,
  stdout: [
    /:5:45 warning wcs\/number-written-as-string "count" is a number in the state, but value: writes back what the element holds, a string/,
    /:6:30 warning wcs\/two-way-output-filter value: is two-way and writes back on every keystroke, and the output filter "\|upper"/,
    /:8:23 warning wcs\/radio-name-shared Every row's radios get name="sex"/,
    "0 error(s), 3 warning(s), 0 info",
  ],
});

check("the data-entry form's warnings under --strict → exit 1; --errors-only prints none of them", ["--lang=en", "--strict", "--errors-only", formInputHtml], {
  exit: 1,
  stdout: [/^\n?0 error\(s\), 3 warning\(s\), 0 info \(strict\)/],
});

check("a long list's page → errors wcs/body-binding and wcs/link-handler, warnings wcs/getter-untracked-read (innerWidth), wcs/delegated-current-target (nested) and wcs/root-margin-unit, no wcs/binding-path-missing, exit 1", ["--lang=en", longListHtml], {
  exit: 1,
  stdout: [
    /:2:7 error wcs\/body-binding data-wcs on <body> is never bound/,
    /:11:23 warning wcs\/getter-untracked-read This getter reads innerWidth, which is not state/,
    /:18:39 error wcs\/link-handler "onclick:" on <wcs-link> never runs "open"/,
    /:18:69 warning wcs\/delegated-current-target A "click" binding with #delegate is run by the root's listener, so event\.currentTarget in "open" is the root/,
    /:20:29 warning wcs\/root-margin-unit The browser refuses root-margin="0 0 900 0" .*Write root-margin="0px 0px 900px 0px"/,
    "2 error(s), 3 warning(s), 0 info",
  ],
});

check("the long list's page with --errors-only → the two errors only, exit 1", ["--lang=en", "--errors-only", longListHtml], {
  exit: 1,
  stdout: [/^[^\n]*:2:7 error wcs\/body-binding [^\n]*\n[^\n]*:18:39 error wcs\/link-handler [^\n]*\n\n2 error\(s\), 3 warning\(s\), 0 info/],
});

check("a framework app's page and component → named as nothing to check / not read, also with --errors-only, exit 0", ["--lang=en", "--errors-only", frameworkHtml, frameworkTsx], {
  exit: 0,
  stdout: ["0 error(s), 0 warning(s)", /not read: .*App\.tsx — /, /nothing to check: .*framework\.html — /],
});

rmSync(workDir, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`\n${failures.length}/${caseCount} smoke case(s) failed:\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`\nall ${caseCount} smoke cases passed`);
