import { AsyncLocalStorage } from 'node:async_hooks';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { rmSync, copyFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as vm from 'node:vm';
import { parse } from 'acorn';

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/recent.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
/** 覚えるものの数の上限。HTML も inline の本文も、リクエストごとに違うことがある（テンプレートが値を埋める） */
const KEPT = 200;
/** 作ったものを、使われた順に {@link KEPT} 個まで覚える */
function recent() {
    const kept = new Map();
    return (key, make) => {
        let value = kept.get(key);
        if (value === undefined)
            value = make();
        else
            kept.delete(key);
        kept.set(key, value);
        if (kept.size > KEPT)
            kept.delete(kept.keys().next().value);
        return value;
    };
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/stateModule.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
const META = new Set(['url', 'filename', 'dirname']);
/** パターンが宣言する名前 */
function declare(pattern, into) {
    switch (pattern?.type) {
        case 'Identifier':
            into.add(pattern.name);
            break;
        case 'ObjectPattern':
            for (const p of pattern.properties)
                declare(p.type === 'RestElement' ? p.argument : p.value, into);
            break;
        case 'ArrayPattern':
            for (const e of pattern.elements)
                declare(e, into);
            break;
        case 'AssignmentPattern':
            declare(pattern.left, into);
            break;
        case 'RestElement':
            declare(pattern.argument, into);
            break;
    }
}
/** 文の並びが、そのブロックに宣言する名前（`var` は関数のもの: {@link declareVars}） */
function declareLexical(statements, into) {
    for (const s of statements) {
        if (s.type === 'VariableDeclaration') {
            if (s.kind !== 'var')
                for (const d of s.declarations)
                    declare(d.id, into);
        }
        else if (s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') {
            // （`export default function () {}` に名前は無い）
            if (s.id)
                into.add(s.id.name);
        }
    }
}
function children(node) {
    const out = [];
    for (const key of Object.keys(node)) {
        const value = node[key];
        if (Array.isArray(value))
            out.push(...value.filter((v) => typeof v?.type === 'string'));
        else if (typeof value?.type === 'string')
            out.push(value);
    }
    return out;
}
const isFunction = (node) => /Function/.test(node.type);
/** `var` の名前。内側の関数とクラスの static ブロックへは入らない */
function declareVars(node, into) {
    if (node.type === 'VariableDeclaration' && node.kind === 'var')
        for (const d of node.declarations)
            declare(d.id, into);
    for (const child of children(node))
        if (!isFunction(child) && child.type !== 'StaticBlock')
            declareVars(child, into);
}
/** `$behavior: { enableMustache: false }` の値。値がそこに書いていないもの（変数など）は null */
function mustacheOf({ key, value, computed }) {
    if (computed || (key.name ?? key.value) !== '$behavior' || value.type !== 'ObjectExpression')
        return null;
    const [option, ...rest] = value.properties;
    if (option === undefined)
        return true;
    const known = rest.length === 0 && option.type === 'Property' && !option.computed && (option.key.name ?? option.key.value) === 'enableMustache';
    return known && typeof option.value.value === 'boolean' ? option.value.value : null;
}
/**
 * モジュールの本文を、関数の本文に書き換える。行の番号は変えない。書き換えられなければ null。
 *
 * - `import` は消し、名前の参照を名前空間の読み取りにする。値を写さないのは、import した名前が輸出側の今の値を
 *   読む（live binding）から。隠している宣言（引数・内側の `const`）のある所では書き換えない。
 * - `export` は外す。`export default` は受け皿への代入に。
 * - `import()` と `import.meta` は、このモジュールのファイルのものに。
 */
function rewrite(source, reading) {
    let program;
    try {
        program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    }
    catch (error) {
        reading.error = error;
        return null;
    }
    // モジュールの一番上で宣言した名前
    const own = new Set();
    declareLexical(program.body.map((node) => node.declaration ?? node), own);
    declareVars(program, own);
    // 本文のどこにも無い名前を 1 つだけ足す
    let scope = '$wcs';
    while (source.includes(scope))
        scope += '$';
    const edits = [];
    const replace = (start, end, text) => { edits.push({ start, end, text }); };
    /** 消した所の改行は残す（エラーの行の番号） */
    const lines = (start, end) => source.slice(start, end).replace(/[^\r\n\u2028\u2029]+/g, '');
    /** 文を消す。前後の文は `;` が無くても文が区切っていたので、`;` を残す */
    const remove = (node) => replace(node.start, node.end, `;${lines(node.start, node.end)}`);
    const requested = [];
    const imported = new Map();
    const nameOf = (n) => n.type === 'Literal' ? n.value : n.name;
    const request = (node, names) => {
        const attributes = node.attributes ?? [];
        const options = attributes.length === 0 ? undefined : { with: Object.fromEntries(attributes.map((a) => [nameOf(a.key), a.value.value])) };
        reading.specifiers.push(node.source.value);
        return requested.push({ specifier: node.source.value, options, names }) - 1;
    };
    const read = ({ from, name }) => `${scope}.modules[${from}]${name === null ? '' : `[${JSON.stringify(name)}]`}`;
    let supported = true;
    /** `export default` の値: 本文の最後に読むもの（`export { x as default }` など） */
    let exported = null;
    let hasDefault = false;
    for (const node of program.body) {
        if (node.type !== 'ImportDeclaration')
            continue;
        const names = node.specifiers.map((s) => s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportSpecifier' ? nameOf(s.imported) : null);
        const from = request(node, names.filter((n) => n !== null));
        node.specifiers.forEach((s, i) => imported.set(s.local.name, { from, name: names[i] }));
    }
    const refer = (node, shadowed) => {
        if (shadowed.has(node.name))
            return undefined;
        const ref = imported.get(node.name);
        if (ref === undefined && !own.has(node.name))
            reading.globals.push({ name: node.name, start: node.start, variable: true });
        return ref;
    };
    /** メンバーとキーの名前。`globalThis.document` は `document` と同じもの */
    const name = (key, computed, object) => {
        const text = key.type === 'Literal' ? key.value : computed ? undefined : key.name;
        if (typeof text !== 'string')
            return;
        (object?.type === 'Identifier' && object.name === 'globalThis' ? reading.globals : reading.members).push({ name: text, start: key.start });
    };
    const widen = (shadowed, add) => {
        const names = new Set();
        add(names);
        return names.size === 0 ? shadowed : new Set([...shadowed, ...names]);
    };
    function walkFunction(node, shadowed) {
        const inner = widen(shadowed, (names) => {
            if (node.type === 'FunctionExpression' && node.id)
                names.add(node.id.name);
            for (const p of node.params)
                declare(p, names);
        });
        for (const p of node.params)
            walk(p, inner);
        if (node.body.type !== 'BlockStatement')
            walk(node.body, inner);
        else
            walkAll(node.body.body, widen(inner, (names) => { declareVars(node.body, names); declareLexical(node.body.body, names); }));
    }
    function walkAll(nodes, shadowed) {
        for (const node of nodes)
            if (node)
                walk(node, shadowed);
    }
    function walk(node, shadowed) {
        if (isFunction(node))
            return walkFunction(node, shadowed);
        switch (node.type) {
            case 'Identifier': {
                const ref = refer(node, shadowed);
                if (ref)
                    replace(node.start, node.end, read(ref));
                return;
            }
            case 'CallExpression':
            case 'TaggedTemplateExpression': {
                const callee = node.callee ?? node.tag;
                const ref = callee.type === 'Identifier' ? refer(callee, shadowed) : undefined;
                // 名前空間のメンバーとして呼ぶと `this` が名前空間になる。`(0, f)()` にしないのは、`;` の無い前の行と
                // つながって、その呼び出しになるから
                if (ref)
                    replace(callee.start, callee.end, `${scope}.get(${ref.from}, ${JSON.stringify(ref.name)})`);
                else
                    walk(callee, shadowed);
                walkAll(node.arguments ?? [node.quasi], shadowed);
                return;
            }
            case 'MemberExpression':
                walk(node.object, shadowed);
                name(node.property, node.computed, node.object);
                if (node.computed)
                    walk(node.property, shadowed);
                return;
            case 'Property': {
                const mustache = reading.mustache === null ? mustacheOf(node) : null;
                if (mustache !== null) {
                    reading.mustache = mustache;
                    return;
                }
                name(node.key, node.computed);
                if (node.computed)
                    walk(node.key, shadowed);
                if (node.shorthand) {
                    // `{ a }` は `{ a: … }` に
                    const id = node.value.type === 'AssignmentPattern' ? node.value.left : node.value;
                    const ref = refer(id, shadowed);
                    if (ref)
                        replace(id.start, id.end, `${id.name}: ${read(ref)}`);
                    if (id !== node.value)
                        walk(node.value.right, shadowed);
                    return;
                }
                walk(node.value, shadowed);
                return;
            }
            case 'MethodDefinition':
            case 'PropertyDefinition':
                if (node.computed)
                    walk(node.key, shadowed);
                if (node.value)
                    walk(node.value, shadowed);
                return;
            case 'ClassDeclaration':
            case 'ClassExpression': {
                const inner = widen(shadowed, (names) => { if (node.id)
                    names.add(node.id.name); });
                if (node.superClass)
                    walk(node.superClass, inner);
                walk(node.body, inner);
                return;
            }
            case 'BlockStatement':
                return walkAll(node.body, widen(shadowed, (names) => declareLexical(node.body, names)));
            case 'StaticBlock':
                return walkAll(node.body, widen(shadowed, (names) => { for (const s of node.body)
                    declareVars(s, names); declareLexical(node.body, names); }));
            case 'SwitchStatement':
                walk(node.discriminant, shadowed);
                return walkAll(node.cases, widen(shadowed, (names) => { for (const c of node.cases)
                    declareLexical(c.consequent, names); }));
            case 'ForStatement':
            case 'ForInStatement':
            case 'ForOfStatement':
                return walkAll(children(node), widen(shadowed, (names) => { const head = node.init ?? node.left; if (head)
                    declareLexical([head], names); }));
            case 'CatchClause': {
                const inner = widen(shadowed, (names) => declare(node.param, names));
                return walkAll(children(node), inner);
            }
            case 'LabeledStatement':
                return walk(node.body, shadowed);
            case 'BreakStatement':
            case 'ContinueStatement':
                return;
            case 'ImportExpression':
                if (typeof node.source.value === 'string')
                    reading.specifiers.push(node.source.value);
                replace(node.start, node.start + 'import'.length, `${scope}.import`);
                return walkAll(children(node), shadowed);
            case 'MetaProperty':
                // new.target はそのまま。import.meta は、上の MemberExpression から来たものだけ（下で見る）
                if (node.meta.name === 'import')
                    replace(node.start, node.end, `${scope}.meta`);
                return;
            default:
                return walkAll(children(node), shadowed);
        }
    }
    const none = new Set();
    for (const node of program.body) {
        switch (node.type) {
            case 'ImportDeclaration':
                remove(node);
                break;
            case 'ExportAllDeclaration':
                request(node, []);
                remove(node);
                break;
            case 'ExportNamedDeclaration':
                if (node.declaration) {
                    replace(node.start, node.declaration.start, lines(node.start, node.declaration.start));
                    walk(node.declaration, none);
                    break;
                }
                {
                    const from = node.source ? request(node, node.specifiers.map((s) => nameOf(s.local))) : null;
                    for (const s of node.specifiers) {
                        if (nameOf(s.exported) !== 'default')
                            continue;
                        hasDefault = true;
                        const ref = from === null ? imported.get(s.local.name) : { from, name: nameOf(s.local) };
                        exported = ref ? read(ref) : s.local.name;
                    }
                }
                remove(node);
                break;
            case 'ExportDefaultDeclaration': {
                hasDefault = true;
                const value = node.declaration;
                if (/Declaration$/.test(value.type) && value.id) {
                    replace(node.start, value.start, lines(node.start, value.start));
                    exported = value.id.name;
                }
                else {
                    // 前の文に `;` が無くても、つながらないように
                    replace(node.start, value.start, `;${scope}.default = ${lines(node.start, value.start)}`);
                    if (/Declaration$/.test(value.type))
                        replace(value.end, value.end, ';');
                }
                walk(value, none);
                break;
            }
            default:
                walk(node, none);
        }
    }
    // import.meta の、ランタイムごとに違うもの（resolve・main・env・dir など）は作らない
    (function checkMeta(node) {
        for (const child of children(node)) {
            if (child.type === 'MetaProperty' && child.meta.name === 'import' && !(node.type === 'MemberExpression' && !node.computed && META.has(node.property.name)))
                supported = false;
            checkMeta(child);
        }
    })(program);
    if (!supported || !hasDefault)
        return null;
    // 同じ所から始まる編集は、挿し込みが先
    edits.sort((a, b) => a.start - b.start || a.end - b.end);
    let code = '';
    let at = 0;
    for (const { start, end, text } of edits) {
        code += source.slice(at, start) + text;
        at = end;
    }
    code += source.slice(at);
    // 最後の行が `//` の注釈でも、続きは次の行から
    if (exported !== null)
        code += `\n;${scope}.default = ${exported};`;
    return { code, requested, scope };
}
/** 相対か、絶対パスか、URL（`node:`・`npm:` も）の指定 */
const LOCATED = /^(?:\.{0,2}\/|[a-z][a-z\d+.-]*:)/i;
const load = (specifier, options) => options === undefined ? import(/* @vite-ignore */ specifier) : import(/* @vite-ignore */ specifier, options);
/**
 * `file` のモジュールの `import()`。パッケージの名前と `#…` は、そのファイルから探さないと別のものになるので、
 * ファイル名を付けてコンパイルした `import()` に任せる。ほかは自分で解決する — Node（22 で確かめた）は、その形の
 * `import()` を最初に使ったとき ExperimentalWarning を 1 回出すので。
 */
function importFrom(file) {
    let native;
    return async (specifier, options) => {
        const name = String(specifier);
        if (LOCATED.test(name))
            return load(new URL(name, file).href, options);
        native ??= vm.compileFunction('return import(specifier, options)', ['specifier', 'options'], {
            filename: fileURLToPath(file),
            importModuleDynamically: vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER,
        });
        return native(name, options);
    };
}
let dataImport;
/** inline のモジュールの `import()`: これまでと同じく、data: URL のモジュールから import する */
const importFromData = async (specifier, options) => {
    dataImport ??= load(dataUrl('export default (specifier, options) => import(specifier, options);')).then((m) => m.default);
    return (await dataImport)(String(specifier), options);
};
const dataUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64');
function compile(source, file, rewritten) {
    const { code, requested, scope } = rewritten;
    const body = `"use strict"; return (async () => { ${code}\n})();`;
    // inline の本文は間接の eval で。vm.compileFunction がコンパイルしたものは、関数が要らなくなっても V8 が本文の約 3 倍を
    // 持ち続け（ヒープの上限が近づくまで）、inline の本文はリクエストごとに違うことがある（テンプレートが値を埋める）— #901。
    // Function も持ち続けないが、本文の前に 2 行を足すので、スタックの行がずれる。eval は書いた行のまま。
    // ファイルは、スタックがファイルの名前を言うように vm.compileFunction で（本文はファイルが変わるまで同じ）
    const build = (...names) => (file ? vm.compileFunction(body, names, { filename: fileURLToPath(file) }) : (0, eval)(`(function (${names}) { ${body} })`));
    let run;
    try {
        run = build(scope);
    }
    catch {
        return null;
    }
    /** `location` を渡すときのもの。渡さないとき（happy-dom で描くとき）は、引数がグローバルを隠さないように分ける */
    let located;
    const importModule = file ? importFrom(file) : importFromData;
    async function link() {
        const modules = [];
        // 1 つずつ: 評価の順は、書かれた順
        for (const { specifier, options, names } of requested) {
            const module = await importModule(specifier, options);
            for (const name of names) {
                if (!(name in module))
                    throw new SyntaxError(`The requested module '${specifier}' does not provide an export named '${name}'`);
            }
            modules.push(module);
        }
        return modules;
    }
    let linked;
    return {
        async evaluate(location) {
            linked ??= link();
            let modules;
            try {
                modules = await linked;
            }
            catch (error) {
                // 次の描画は、もう一度試す
                linked = undefined;
                throw error;
            }
            const held = {};
            await (location === undefined ? run : located ??= build(scope, 'location'))(Object.assign(held, {
                modules,
                get: (from, name) => name === null ? modules[from] : modules[from][name],
                import: importModule,
                meta: file
                    ? { url: file.href, filename: fileURLToPath(file), dirname: dirname(fileURLToPath(file)) }
                    : { get url() { return dataUrl(source); } },
            }), location);
            return held.default ?? {};
        },
    };
}
const kept = recent();
/** `file` は読んだファイル。null は inline の本文 */
function readStateModule(source, file) {
    return kept(`${file?.href ?? ''}\n${source}`, () => {
        const reading = { globals: [], members: [], mustache: null, specifiers: [], error: null };
        const rewritten = rewrite(source, reading);
        return { reading, module: rewritten && compile(source, file, rewritten) };
    });
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/ssr-snapshot.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// ssr-snapshot protocol — how the SSR renderer asks whoever owns reactive
// state to build hydration snapshots (<wcs-ssr>) as a final pass, after every
// DOM inserter (router route content, late custom elements) has settled.
//
// Without this, the snapshot is built inside <wcs-state>'s connectedCallback
// and races DOM inserted by other packages: whether a route's structural
// templates make it into the snapshot depends on document order and state's
// load mechanism (docs/ssr-router-design.md §5).
//
// The provider (@wcstack/state) installs itself on a well-known global symbol
// at bootstrap. The renderer (@wcstack/server) looks the builder up after
// running bootstraps: if present it announces orchestration by setting
// `data-wcs-server="orchestrated"` on the document element BEFORE parsing, and
// calls build() right before serialization. The provider keeps its inline
// per-element fallback whenever the attribute value is anything else, so:
//   - old renderer + new provider  -> inline build, yesterday's behavior
//   - new renderer + old provider  -> no builder found, attribute stays "",
//     the old provider builds inline as before
//   - new renderer + new provider  -> orchestrated: snapshots are built last
//     and therefore always see settled DOM
//
// The symbol (rather than a package import) also pins the builder to the state
// copy that actually runs on the page — its module-scoped fragment registries
// are the ones the snapshot must read.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/ssr-snapshot.ts), then
// run `node scripts/sync-protocol-types.mjs` to regenerate the per-package
// copies (packages/<pkg>/src/protocol/ssrSnapshot.ts). Those copies are
// generated — do not edit them.
/**
 * Global key the snapshot builder installs itself under. `Symbol.for` so
 * independently loaded copies of this file (state's and server's) still agree.
 */
const SSR_SNAPSHOT_BUILDER_KEY = Symbol.for("wcstack.ssr.snapshotBuilder");
/**
 * `data-wcs-server` attribute value announcing that the renderer will call the
 * builder as a final pass. Providers must skip their inline per-element build
 * when they see this value, and keep it for any other value (including "").
 */
const SSR_ORCHESTRATED_VALUE = "orchestrated";
/**
 * Global key the renderer installs a module resolver under, for the length of one render:
 * `(url: string) => string | null`, the specifier to import instead of `url` for a
 * `<wcs-state src>` module (Node's loader reads `file:` and `data:` URLs, not the `http:` URL a
 * page names), or null to import `url` as it is. It may throw to say why the URL cannot be
 * rendered. The renderer maps the URL to a local file and makes each render's module its own, so
 * a state object is not shared between requests. A provider reads it where it imports a `src`
 * module; with no resolver installed (the browser), it imports `url`.
 */
const SSR_MODULE_RESOLVER_KEY = Symbol.for("wcstack.ssr.resolveModule");
/**
 * Global key the renderer installs a state loader under, for the length of one render. A provider
 * asks it, before it loads the state itself, for the state of a `<wcs-state>` whose source is a
 * module: a `src`, or an inline `<script type="module">`.
 *
 * A module system keeps every module it imported for the life of the process, with the object the
 * module exports — the state, and so what a render wrote into it. A server that imports the state
 * anew for each render grows by one module, and one request's data, per render. The renderer's
 * loader evaluates the module for the render without leaving it behind.
 *
 *   - old renderer + new provider  -> no loader found, the provider loads the state itself
 *   - new renderer + old provider  -> the provider does not ask; it imports what
 *     SSR_MODULE_RESOLVER_KEY names, as before
 */
const SSR_STATE_LOADER_KEY = Symbol.for("wcstack.ssr.loadState");
/**
 * The installed builder, or null when there is none or it speaks a shape this
 * reader does not.
 */
function getSsrSnapshotBuilder() {
    const candidate = globalThis[SSR_SNAPSHOT_BUILDER_KEY];
    if (candidate === undefined || candidate === null)
        return null;
    if (candidate.protocol !== "wcs-ssr-snapshot")
        return null;
    if (typeof candidate.version !== "number" || candidate.version < 1)
        return null;
    if (typeof candidate.build !== "function")
        return null;
    return candidate;
}

/**
 * サーバーのランタイムが、描画に要る 2 つのものを持っているか。Node・Bun・Deno は両方持つ。Cloudflare Workers の
 * workerd はどちらも持たない（#852）— `node:vm` はスタブ（`Script.runInContext` が必ず投げる）で、data: URL も
 * import しない（読めるのは Worker と一緒にアップロードしたモジュールだけで、eval も無い）。どちらもプロセスで
 * 1 回だけ確かめて覚える。テストはこのモジュールを差し替えて、workerd の道を Node で通す。
 */
let vmRuns;
/** `node:vm` がコードを実行できるか（happy-dom の Window は、作るたびに VM の文脈で組み込みの値を写す） */
function vmRunsCode() {
    if (vmRuns === undefined) {
        try {
            vmRuns = new vm.Script('1').runInContext(vm.createContext({})) === 1;
        }
        catch {
            vmRuns = false;
        }
    }
    return vmRuns;
}
let dataUrlImports;
/** data: URL のモジュールを import できるか（inline の `<wcs-state>` は、描画の間 base64 の data: URL から読まれる） */
function importsDataUrls() {
    // `export default 1`。変数で渡すのは、バンドラーに解決させないため
    const url = 'data:text/javascript;base64,ZXhwb3J0IGRlZmF1bHQgMQ==';
    dataUrlImports ??= import(/* @vite-ignore */ url).then((mod) => mod.default === 1, () => false);
    return dataUrlImports;
}

/**
 * 表の中の `<template>` を、ブラウザと同じ所に置く innerHTML。
 *
 * happy-dom（21.0.4 で確認）のパーサは、`<table>` / `<thead>` / `<tbody>` / `<tfoot>` / `<tr>` /
 * `<colgroup>` の直下の `<template>` を「表に置けない要素」として表の前へ追い出し、空のまま残す。その中身
 * （`<tr>` / `<td>` / `<col>`）は表の中に残る。ブラウザは HTML の仕様どおり、そこに `<template>` を置き、
 * 中身をその content に入れる — `<tbody>` の中の `<template data-wcs="for: rows">` は表の行の一覧の典型の
 * 形なのに、happy-dom の上では行の束縛（`.name`）が囲む for を失い、`renderToString` は投げ、
 * `@wcstack/testing` の `mount()` は `[wcs/wildcard-rank]` で失敗していた（seam app lending-desk）。
 * 表の外でも、通常のパースでは `<template>` の中の `<tr>` / `<td>` が落ちる（template.innerHTML なら残る）。
 *
 * 回避: 危ない `<template>` — 表の要素の中にあるもの、または中身に表の要素を持つもの — を、パーサに
 * 渡す前に文字列から抜き、表の中でも動かされないコメントを代わりに置く。パースの後、そのコメントを
 * 本物の `<template>` に置き換える。開始タグは happy-dom 自身に読ませ（属性の読みが変わらない）、中身は
 * `template.innerHTML`（template の中身として読む。`<tr>` / `<td>` / `<col>` を最上位に置ける）で、
 * 入れ子の `<template>` にも同じことをする。置き換えはパースと同じ同期の区間で終わる（要素の
 * connectedCallback の続き — マイクロタスク — より前）。
 *
 * 表の要素を 1 つも含まない HTML と、危ない `<template>` の無い HTML は、そのまま innerHTML に渡す —
 * 結果はこれまでと 1 バイトも変わらない。
 */
/** 表の要素の開始・終了タグ。これが 1 つも無ければ、危ない `<template>` は無い */
const TABLE_MARKUP = /<\/?(?:table|caption|colgroup|col|thead|tbody|tfoot|tr|td|th)[\s/>]/i;
/** 直下の `<template>` を happy-dom が表の前へ追い出す要素 */
const TABLE_CONTEXT = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup']);
/**
 * 中身をタグとして読まない（読まないことのある）要素。その中の `<template>` は文字なので、抜かずに
 * そのまま渡す（happy-dom が中身をタグとして読む要素 — `<textarea>` など — でも、抜かなければ
 * これまでどおり）
 */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext']);
const TAG_NAME = /[A-Za-z][^\s/>]*/y;
const END_TAG = /<\/([A-Za-z][^\s/>]*)\s*>/y;
const COMMENT_END = /--!?>/g;
/** 開始タグの `>` の次の位置（属性値の引用符の中の `>` は飛ばす） */
function startTagEnd(html, from) {
    for (let i = from; i < html.length; i++) {
        const c = html[i];
        if (c === '>')
            return i + 1;
        if (c === '=') {
            let j = i + 1;
            while (j < html.length && /\s/.test(html[j]))
                j++;
            const quote = html[j];
            if (quote === '"' || quote === "'") {
                const k = html.indexOf(quote, j + 1);
                if (k === -1)
                    return html.length;
                i = k;
            }
        }
    }
    return html.length;
}
/**
 * `html[at]`（`<`）から 1 つのマークアップを読む。タグでもコメントでもない `<` は 1 文字の文字。
 *
 * 読み方は happy-dom（21）に合わせる: コメントは次の `-->` か `--!>` まで（happy-dom は `<!-->` で
 * 終わらせない）、生のテキストは `</script>` の形（`</script` と `>` の間は空白だけ）の終了タグまで、
 * 終了タグも同じ形のものだけを数える。コメントと生のテキストは HTML の仕様より長いか同じなので、仕様に
 * 近づいた happy-dom とずれても、ずれるのは「抜かずに渡す」側 — これまでどおりに読まれる側になる。
 */
function readMarkup(html, at) {
    if (html.startsWith('<!--', at)) {
        COMMENT_END.lastIndex = at + 4;
        return { end: COMMENT_END.exec(html) === null ? html.length : COMMENT_END.lastIndex };
    }
    if (html[at + 1] === '/') {
        END_TAG.lastIndex = at;
        const match = END_TAG.exec(html);
        return match === null ? { end: at + 1 } : { end: END_TAG.lastIndex, name: match[1].toLowerCase(), close: true };
    }
    TAG_NAME.lastIndex = at + 1;
    const match = TAG_NAME.exec(html);
    if (match === null) {
        if (html[at + 1] === '!' || html[at + 1] === '?') {
            // doctype・処理命令 — 次の `>` まで
            const k = html.indexOf('>', at);
            return { end: k === -1 ? html.length : k + 1 };
        }
        return { end: at + 1 };
    }
    const name = match[0].toLowerCase();
    const end = startTagEnd(html, TAG_NAME.lastIndex);
    if (!RAW_TEXT.has(name))
        return { end, name };
    // 生のテキストの要素: 中身は飛ばし、その終了タグから読み続ける
    const closing = new RegExp(`</${name}\\s*>`, 'ig');
    closing.lastIndex = end;
    const found = closing.exec(html);
    return { end: found === null ? html.length : found.index, name };
}
/**
 * `html` の最上位の危ない `<template>` を抜き、`<!--${mark}${番号}-->` に置き換える。
 * 抜いたものが無ければ null。終了タグの無い `<template>` は抜かない（これまでどおりに読まれる）。
 */
function cutTemplates(html, mark) {
    const cuts = [];
    let out = '';
    // out へ写し終えた位置
    let copied = 0;
    // 開いている表の要素（終了タグはそれより内側のものも閉じる — happy-dom と同じ）。終了タグを省いた
    // 表では多めに数えるが、抜きすぎても害は無い（中身を template の中身として読むだけ）
    const open = [];
    // 開いている `<template>` の数と、最上位の `<template>` の開始タグの位置
    let level = 0;
    let start = 0;
    let startEnd = 0;
    let at = html.indexOf('<');
    while (at !== -1) {
        const markup = readMarkup(html, at);
        if (markup.name === 'template') {
            if (!markup.close) {
                if (level++ === 0) {
                    start = at;
                    startEnd = markup.end;
                }
            }
            else if (level > 0 && --level === 0) {
                const inner = html.slice(startEnd, at);
                if (open.length > 0 || TABLE_MARKUP.test(inner)) {
                    out += `${html.slice(copied, start)}<!--${mark}${cuts.length}-->`;
                    cuts.push({ start: html.slice(start, startEnd), inner });
                    copied = markup.end;
                }
            }
        }
        else if (level === 0 && markup.name !== undefined && TABLE_CONTEXT.has(markup.name)) {
            if (!markup.close) {
                open.push(markup.name);
            }
            else if (open.lastIndexOf(markup.name) !== -1) {
                open.length = open.lastIndexOf(markup.name);
            }
        }
        at = html.indexOf('<', markup.end);
    }
    return cuts.length === 0 ? null : { html: out + html.slice(copied), cuts };
}
/** `root` の下（`<template>` の中身は除く）の、印で始まるコメント */
function findPlaceholders(root, mark) {
    const found = [];
    const stack = [root];
    while (stack.length > 0) {
        const node = stack.pop();
        if (node.nodeType === 8 && node.data.startsWith(mark)) {
            found.push(node);
        }
        for (let child = node.lastChild; child !== null; child = child.previousSibling) {
            stack.push(child);
        }
    }
    return found;
}
let marks = 0;
/**
 * `target.innerHTML = html` と同じ（`target` の子を `html` をパースしたものに置き換える）。ただし、表の
 * 中の `<template>` は happy-dom が動かさずに、ブラウザと同じ所に置く（このファイルの冒頭を参照）。
 * `target` が `<template>` なら、その中身を置き換える。`renderToString` が body に、`@wcstack/testing` の
 * `mount()` がページに使う。
 */
function setInnerHTML(target, html) {
    const mark = `wcs-template-${(++marks).toString(36)}-${Math.random().toString(36).slice(2)}:`;
    const cut = TABLE_MARKUP.test(html) ? cutTemplates(html, mark) : null;
    if (cut === null) {
        target.innerHTML = html;
        return;
    }
    target.innerHTML = cut.html;
    const document = target.ownerDocument;
    const root = target.localName === 'template' ? target.content : target;
    for (const placeholder of findPlaceholders(root, mark)) {
        const { start, inner } = cut.cuts[Number(placeholder.data.slice(mark.length))];
        // 開始タグは happy-dom 自身に読ませる（属性の読みがこれまでと同じ）
        const holder = document.createElement('template');
        holder.innerHTML = `${start}</template>`;
        const template = holder.content.firstChild;
        setInnerHTML(template, inner);
        placeholder.parentNode.replaceChild(template, placeholder);
    }
}

/**
 * globalThis を差し替える renderToString の並列実行を防止する Mutex。
 * 同一 Node プロセス内で複数リクエストが同時に renderToString を呼んでも
 * シリアライズされ、グローバル状態の衝突を防ぐ。
 */
class Mutex {
    _queue = [];
    _locked = false;
    async acquire() {
        if (this._locked) {
            await new Promise(resolve => this._queue.push(resolve));
        }
        this._locked = true;
        return () => {
            this._locked = false;
            this._queue.shift()?.();
        };
    }
}
const renderMutex = new Mutex();
const renderScope = new AsyncLocalStorage();
let switching = false;
/** アクセサが描画の外のコードに返す、プロセスの値（描画の外で代入されたものを含む） */
const outside = {};
/** スコープにまだ値が無い */
const UNSET = Symbol('unset');
/**
 * `globalThis` の、描画が置く名前を、いまの描画の値を返すアクセサにする（プロセスで一度）。描画の外では、
 * プロセスのもとの値（その後に代入されたものを含む）を返す。アクセサは描画の外で作る — 描画の中で作った関数を
 * グローバルに置くと、その関数が描画のスコープを閉じ込め、描画のウィンドウを持ち続ける。
 */
function installSwitching() {
    if (switching)
        return;
    switching = true;
    const g = globalThis;
    const switchName = (key, inside) => {
        const original = Object.getOwnPropertyDescriptor(g, key);
        // workerd は `fetch` や `CustomEvent` を globalThis のプロトタイプに持つ: 自分のものでなくても、いま読める値を覚える
        outside[key] = original && 'value' in original ? original.value : g[key];
        Object.defineProperty(g, key, {
            configurable: true,
            enumerable: original?.enumerable ?? true,
            get() {
                const scope = renderScope.getStore();
                const value = scope ? inside(scope) : UNSET;
                return value === UNSET ? outside[key] : value;
            },
            set(value) {
                if (!renderScope.getStore())
                    outside[key] = value;
            },
        });
    };
    for (const key of GLOBALS_KEYS) {
        // Node が自分で持つものは、DOM の無い描画にも見せる
        const own = key === 'Event' || key === 'CustomEvent';
        switchName(key, (scope) => {
            if (scope.reads !== undefined && !own) {
                scope.reads.push(key);
                return undefined;
            }
            return scope.window ? scope.window[key] : UNSET;
        });
    }
    switchName('URL', (scope) => scope.URL ?? UNSET);
    switchName('Blob', (scope) => scope.Blob ?? UNSET);
    switchName('fetch', (scope) => scope.fetch ?? UNSET);
    switchName(SSR_MODULE_RESOLVER_KEY, (scope) => scope.resolver ?? UNSET);
    switchName(SSR_STATE_LOADER_KEY, (scope) => scope.loadState ?? UNSET);
}
/**
 * 最初の `concurrent` の描画がアクセサを置く。mutex を取ってから — `concurrent` の無い描画がグローバルを
 * 差し替えている最中に置くと、その描画の値をプロセスの値として覚え、その描画の後始末（状態の口は
 * defineProperty と delete で戻す）がアクセサを消す。
 */
async function installSwitchingBetweenRenders() {
    const releaseMutex = await renderMutex.acquire();
    try {
        installSwitching();
    }
    finally {
        releaseMutex();
    }
}
/**
 * 同時に進む描画の値をスコープに置く（installRenderGlobals と installModuleResolver の代わりで、グローバルには
 * 触れない）。返す関数はスコープを空にし、Bun で書いた状態のファイルの写しを消す。
 */
function enterRenderScope(scope, window, refuseInlineModules, resolve) {
    const loaders = moduleLoaders(resolve);
    const inline = inlineModuleUrls(refuseInlineModules, outside.Blob, outside.URL);
    scope.window = window;
    scope.Blob = inline.Blob;
    scope.URL = scopedURL(inline, undefined);
    scope.inline = inline;
    scope.resolver = loaders.resolver;
    scope.loadState = loaders.loadState;
    return () => {
        scope.window = scope.URL = scope.Blob = scope.fetch = scope.inline = scope.resolver = scope.loadState = undefined;
        loaders.removeCopies();
    };
}
/** 同時に進む描画の `URL`（installInlineModuleUrls と installBaseUrl の両方を、プロセスの `URL` に触れずに） */
function scopedURL(inline, base) {
    const Scoped = urlAgainst(outside.URL, base);
    Scoped.createObjectURL = inline.createObjectURL;
    Scoped.revokeObjectURL = inline.revokeObjectURL;
    return Scoped;
}
/**
 * DOM を作らずに描く（`renderer: "auto"`）。描けなければ理由を返す。`concurrent` の描画と同じアクセサを通し、隣で進む
 * happy-dom の描画の `document` や `fetch` を見ない。グローバルに触れないので、mutex は待たない。
 */
async function renderWithoutDom(html, options) {
    if (!vmRunsCode())
        return { reasons: [{ message: 'this runtime cannot evaluate the state (node:vm runs no code)', line: null, column: null }] };
    const { renderText } = await import('./text.js');
    if (!switching)
        await installSwitchingBetweenRenders();
    const reads = [];
    const scope = { reads };
    const base = options.baseUrl ?? (options.url === undefined ? undefined : new URL(options.url).origin);
    if (base) {
        scope.URL = urlAgainst(outside.URL, base);
        if (typeof outside.fetch === 'function')
            scope.fetch = fetchAgainst(outside.fetch, outside.URL, base);
    }
    try {
        return await renderScope.run(scope, () => renderText(html, options, reads));
    }
    finally {
        scope.reads = scope.URL = scope.fetch = undefined;
    }
}
/** 同時に進む描画の installBaseUrl */
function scopeBaseUrl(scope, base) {
    scope.URL = scopedURL(scope.inline, base);
    const origFetch = outside.fetch;
    if (typeof origFetch === 'function') {
        scope.fetch = fetchAgainst(origFetch, outside.URL, base);
    }
}
const GLOBALS_KEYS = [
    'document', 'customElements', 'HTMLElement',
    'DocumentFragment', 'Node', 'NodeFilter', 'Comment', 'Text',
    'MutationObserver', 'ShadowRoot', 'Element', 'HTMLTemplateElement',
    // URL を持つコンポーネント（@wcstack/router 等）が window.location /
    // history を読めるようにする（docs/ssr-router-design.md §3.1）。
    'window', 'location', 'history',
    // コンポーネントが発火するイベントをレンダリングウィンドウの realm に揃える。
    // Node ネイティブの CustomEvent は happy-dom の EventTarget に拒否される
    // （"parameter 1 is not of type 'Event'"）。vitest の happy-dom 環境では
    // グローバルが happy-dom 側なので隠れ、素の Node サーバーでだけ顕在化する
    'Event', 'CustomEvent',
];
/**
 * happy-dom の Window が、VM の文脈（`node:vm`）で window に写す名前（`@wcstack/happy-dom` の
 * `lib/window/VMGlobalPropertyScript.js` の `this.X = globalThis.X;`。happy-dom 21.0.4 と同じ）。__tests__ が、
 * 入っているもののスクリプトと突き合わせる。
 */
const WINDOW_INTRINSICS = [
    'ArrayBuffer', 'Boolean', 'DataView', 'Date', 'Error', 'EvalError', 'Float32Array', 'Float64Array',
    'GLOBAL', 'Infinity', 'Int16Array', 'Int32Array', 'Int8Array', 'Intl', 'JSON', 'Map', 'Math', 'NaN',
    'Number', 'Promise', 'RangeError', 'ReferenceError', 'RegExp', 'Reflect', 'Set', 'Symbol', 'SyntaxError',
    'String', 'TypeError', 'URIError', 'Uint16Array', 'Uint32Array', 'Uint8Array', 'Uint8ClampedArray',
    'WeakMap', 'WeakSet', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'eval',
    'escape', 'global', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'root', 'undefined', 'unescape',
    'AbortController', 'AbortSignal', 'Array', 'Object', 'Function',
];
/**
 * 描画の window のクラス。描画に使う DOM（`@wcstack/happy-dom` — happy-dom の、描画のために速くした fork）は、
 * このモジュールの import ではなく、最初の描画がここで読む: 読むのに数百 ms かかり、`@wcstack/testing` の
 * `mount()` のように `waitForReady` / `setInnerHTML` / `installGlobals` だけを使う側は、自分の happy-dom の
 * ほかに 2 つめを、テストファイルごとに読むことになるので。どの描画も始める前に読み終わるのを待つので、描画が
 * グローバルを差し替えている間に読むことは無い。
 *
 * `node:vm` がコードを実行できるランタイム（Node・Bun・Deno）では happy-dom の Window そのもの。
 * できないランタイム（Cloudflare Workers の workerd — `node:vm` がスタブで、`Script.runInContext` が必ず投げる）
 * では、happy-dom が VM の文脈で window に写す組み込みの値を、この realm から直接写す（happy-dom 自身の
 * GlobalWindow と同じ形）。以前は workerd では `new Window()` が投げ、どの描画も失敗した（#852）。VM の文脈は
 * この写しのためだけに作られていた — happy-dom に JavaScript を評価させない（enableJavaScriptEvaluation は
 * 既定の false）ので。写すのは関数とオブジェクトで、この realm の global（Node の `global`）は写さない: VM の
 * 文脈を通した window でも、`global` / `GLOBAL` / `root` と `Infinity` / `NaN` / `undefined` は undefined のまま。
 */
async function defineRenderWindow() {
    const { PropertySymbol, Window } = await import('@wcstack/happy-dom');
    return class RenderWindow extends Window {
        [PropertySymbol.setupVMContext]() {
            if (vmRunsCode()) {
                super[PropertySymbol.setupVMContext]();
                return;
            }
            const window = this;
            const realm = globalThis;
            for (const name of WINDOW_INTRINSICS) {
                const value = realm[name];
                if ((typeof value === 'function' || (typeof value === 'object' && value !== null)) && value !== globalThis) {
                    window[name] = value;
                }
            }
        }
    };
}
let renderWindow;
/** `installGlobals` に最後に渡された happy-dom の window のクラス */
let installedWindowClass;
/** happy-dom の window なら、そのクラス */
function happyDomWindowClass(window) {
    return window && 'happyDOM' in window ? window.constructor : undefined;
}
/**
 * グローバルに置かれた happy-dom の文書の window。`document.defaultView` は使えない: vitest の環境は、globalThis を
 * 返すように書き換える。happy-dom は、文書のクラスの prototype に、内部のシンボル（`Symbol('window')`）で持つ
 */
function globalHappyDomWindow() {
    const document = globalThis.document;
    for (let holder = document ?? null; holder; holder = Object.getPrototypeOf(holder)) {
        const key = Object.getOwnPropertySymbols(holder).find((symbol) => symbol.description === 'window');
        if (key)
            return document[key];
    }
    return undefined;
}
/**
 * 描画の window のクラス（プロセスで 1 つ。最初の描画が決める）。
 *
 * プロセスがすでに happy-dom の window を使っていれば — vitest の `environment: 'happy-dom'`、`installGlobals()` —
 * そのライブラリで描く。要素のクラス（`WcsState extends HTMLElement`）は、パッケージが評価されたときの
 * `HTMLElement` を継ぎ、あるライブラリのものを別のライブラリの文書は作れない（`TypeError: Illegal constructor`）。
 * 利用者のテストが bootstrapState() を済ませてから renderToString() を呼ぶと、そうなる。
 */
function loadRenderWindow() {
    if (!renderWindow) {
        const inUse = happyDomWindowClass(globalHappyDomWindow()) ?? installedWindowClass;
        renderWindow = inUse ? Promise.resolve(inUse) : defineRenderWindow();
    }
    return renderWindow;
}
function installGlobals(window) {
    installedWindowClass = happyDomWindowClass(window) ?? installedWindowClass;
    return installRenderGlobals(window, false);
}
/**
 * installGlobals の中身。`refuseInlineModules`: data: URL を import できないランタイム（workerd）の描画 — inline
 * の状態は、読めない data: URL を渡さず、理由を言う例外で初期化を失敗させる（installInlineModuleUrls）。
 */
function installRenderGlobals(window, refuseInlineModules) {
    const saved = {};
    for (const key of GLOBALS_KEYS) {
        saved[key] = globalThis[key];
        globalThis[key] = window[key];
    }
    const restoreInlineModules = installInlineModuleUrls(refuseInlineModules);
    return () => {
        restoreInlineModules();
        for (const key of GLOBALS_KEYS) {
            globalThis[key] = saved[key];
        }
    };
}
/** `installInlineModuleUrls` の Blob が覚えている、作られたときの中身 */
const blobParts = new WeakMap();
/** inline の状態を読んだ回数（data: URL を読み込みごとに別にする） */
let inlineLoads = 0;
/** data: URL を import できないランタイムで、inline の状態を読もうとしたとき */
const INLINE_STATE_UNSUPPORTED = '[@wcstack/server] An inline <script type="module"> state cannot be evaluated in this runtime, which imports no data: URL ' +
    '(Cloudflare Workers, which refuses eval as well). Put the state in a file — <wcs-state src="./state.js"> — and map it with ' +
    'renderToString({ resolveModule }) to a module the runtime can load (on Cloudflare Workers, one uploaded with the Worker).';
/**
 * inline の `<wcs-state>`（`<script type="module">`）は、その Blob に `URL.createObjectURL` が付けた URL から
 * import される。blob: URL はサーバーのランタイム（Node・Bun・Deno）が import しないので、この間だけ
 * JavaScript の Blob には base64 の data: URL を返す。percent-encoding ではなく base64 なのは、Bun（1.4.5）が
 * 本文に `.` のある percent-encoded の data: URL を JavaScript として読まず、`default` が URL の文字列の
 * モジュールを返すから — 4.34 までは createObjectURL を外して state の percent-encoded のフォールバックに
 * 任せていて、Bun では inline の状態がほとんど初期化に失敗した（#850）。読み込みごとに末尾の注釈で URL を
 * 変え、描画の間でモジュールを共有しない。中身は同期で要るので、この間の `Blob` は作られたときの中身を覚える
 * （`instanceof Blob` は元の Blob のものに従う）。ほかの Blob は元の createObjectURL に渡す。
 *
 * `refuse`: data: URL を import できないランタイム（Cloudflare Workers の workerd。eval も無く、実行時に文字列から
 * モジュールを作る道が無い）。inline の状態には URL を渡さず、何をすればよいかを言って投げる — 以前は data: URL を
 * 渡し、state の「Module not found: data:…」に CSP の案内が付いた（#852）。
 */
function installInlineModuleUrls(refuse) {
    const NativeBlob = globalThis.Blob;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const urls = inlineModuleUrls(refuse, NativeBlob, URL);
    globalThis.Blob = urls.Blob;
    URL.createObjectURL = urls.createObjectURL;
    URL.revokeObjectURL = urls.revokeObjectURL;
    return () => {
        globalThis.Blob = NativeBlob;
        URL.createObjectURL = origCreateObjectURL;
        URL.revokeObjectURL = origRevokeObjectURL;
    };
}
/**
 * installInlineModuleUrls が置くもの。`NativeBlob` と `OrigURL` はプロセスのもの。同時に進む描画（concurrent）は、
 * グローバルに置かずに描画のスコープに持つ。
 */
function inlineModuleUrls(refuse, NativeBlob, OrigURL) {
    const origCreateObjectURL = OrigURL.createObjectURL;
    const origRevokeObjectURL = OrigURL.revokeObjectURL;
    class RememberingBlob extends NativeBlob {
        constructor(parts, options) {
            super(parts, options);
            if (parts)
                blobParts.set(this, parts);
        }
        static [Symbol.hasInstance](value) {
            return value instanceof NativeBlob;
        }
    }
    return {
        Blob: RememberingBlob,
        createObjectURL: (obj) => {
            const parts = blobParts.get(obj);
            if (parts && /^(?:application|text)\/javascript\b/.test(obj.type) && parts.every((p) => typeof p === 'string')) {
                if (refuse)
                    throw new Error(INLINE_STATE_UNSUPPORTED);
                return 'data:text/javascript;base64,' + Buffer.from(`${parts.join('')}\n//${++inlineLoads}`, 'utf8').toString('base64');
            }
            return origCreateObjectURL.call(OrigURL, obj);
        },
        revokeObjectURL: (url) => {
            if (!url.startsWith('data:'))
                origRevokeObjectURL.call(OrigURL, url);
        },
    };
}
/**
 * `"/"` で始まる URL を `baseUrl` で解決させる。`URL` のコンストラクタ（`new URL("/x")`）と `fetch("/x")` の
 * 両方 — `URL` を差し替えるだけでは、それを内部で使う Node の fetch（undici）にしか効かず、Bun と Deno の
 * fetch は相対 URL で失敗していた（#850）。fetch は文字列の URL だけを解決して渡す（`URL` と `Request` は
 * そのまま）。
 */
function installBaseUrl(baseUrl) {
    const OrigURL = globalThis.URL;
    globalThis.URL = urlAgainst(OrigURL, baseUrl);
    // 静的メソッドを引き継ぐ
    globalThis.URL.createObjectURL = OrigURL.createObjectURL;
    globalThis.URL.revokeObjectURL = OrigURL.revokeObjectURL;
    const origFetch = globalThis.fetch;
    if (typeof origFetch === 'function') {
        globalThis.fetch = fetchAgainst(origFetch, OrigURL, baseUrl);
    }
    return () => {
        globalThis.URL = OrigURL;
        globalThis.fetch = origFetch;
    };
}
/**
 * `"/"` で始まる文字列を `base` で解決する `URL`（`base` が無ければ `OrigURL` と同じに解決する）。
 * 基底に `about:blank` を渡されたときも `base` で解決する: `url` の無い描画では `document.baseURI` が
 * それで、`<wcs-state src>` の相対の URL は `baseUrl` を渡しても `Invalid URL` で失敗していた。
 */
function urlAgainst(OrigURL, base) {
    return class extends OrigURL {
        constructor(input, inputBase) {
            if (base !== undefined && (inputBase === undefined ? typeof input === 'string' && input.startsWith('/') : String(inputBase) === 'about:blank')) {
                super(input, base);
            }
            else {
                super(input, inputBase);
            }
        }
    };
}
/** `"/"` で始まる文字列の URL を `base` で解決してから `origFetch` に渡す fetch（`URL` と `Request` はそのまま） */
function fetchAgainst(origFetch, OrigURL, base) {
    return ((input, init) => origFetch(typeof input === 'string' && input.startsWith('/') ? new OrigURL(input, base).href : input, init));
}
/** 既定のレンダリング上限（ms）。`RenderOptions.timeoutMs` で変えられる。 */
const DEFAULT_RENDER_TIMEOUT_MS = 30_000;
/**
 * `setTimeout` が受け付ける最大 delay（2^31−1）。これを超える値は Node が 1 ms に丸めるので、
 * 「上限を上げたつもりが即時タイムアウト」になる前に無制限へ倒す。
 */
const MAX_RENDER_TIMEOUT_MS = 2_147_483_647;
/** `finally` の後始末に必ず与える最低の上限（ms）。予算を使い切っていても mutex は解放する。 */
const CLEANUP_MIN_TIMEOUT_MS = 1_000;
/**
 * `RenderOptions.timeoutMs` を内部表現（`0` = 無制限、それ以外は有効な delay）へ畳む。
 * 無効値（`NaN` / 負 / 2^31−1 超 / `Infinity`）はすべて無制限に倒す。
 */
function normalizeRenderTimeout(value) {
    const ms = value ?? DEFAULT_RENDER_TIMEOUT_MS;
    return Number.isFinite(ms) && ms > 0 && ms <= MAX_RENDER_TIMEOUT_MS ? ms : 0;
}
/**
 * `promise` を上限つきで待つ。時間切れは `onTimeout()` の値で決着させる
 * （`reject` を渡せば reject、`resolve` を渡せば「諦めて先へ進む」）。
 * 勝敗にかかわらずタイマーは必ず解除する（サーバープロセスを生かし続けない）。
 * `ms` は `normalizeRenderTimeout` を通した値（`0` = 無制限）であること。
 */
function withDeadline(promise, ms, onTimeout) {
    if (!(ms > 0)) {
        return promise;
    }
    let timer;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            try {
                resolve(onTimeout());
            }
            catch (error) {
                reject(error);
            }
        }, ms);
        // Node のイベントループをこのタイマーだけで生かし続けない
        timer.unref?.();
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer !== undefined)
            clearTimeout(timer);
    });
}
async function loadDefaultBootstraps() {
    const { bootstrapState } = await import('@wcstack/state');
    return [bootstrapState];
}
/**
 * `root`（document / ShadowRoot）配下のカスタム要素が readiness プロトコルに従って
 * 初期化を終えるまで待つ。renderToString がシリアライズ前に行う待機と同じ手順で、
 * `@wcstack/testing` の `mount()` もこれを呼ぶ（docs/app-testing-and-typescript-impl-plan.md D11）。
 *
 * 1. `static hasConnectedCallbackPromise = true` を持つ全要素の `connectedCallbackPromise`
 *    を待つ。待っている間に追加された要素も拾う（安定化ループ）。
 *    `<wcs-router>` の初期ルート適用・`<wcs-state>` の状態ロードはここで完了する。
 * 2. `static getBindingsReady(root)` を持つクラス（`<wcs-state>`）の、この root に対する
 *    バインディング構築完了を待つ。Promise の取得はループの後 — 実体は各要素の
 *    connectedCallback 内・最初の await より後に登録されるため、先に掴むと「まだ
 *    登録前」の即時解決 Promise を取り逃す。
 *
 * バインディング初期化の失敗は reject として伝わる（state v1.26+）。
 */
async function waitForReady(root, options) {
    const maxIterations = options?.maxIterations ?? 10;
    const awaitedElements = new WeakSet();
    const readyCtors = new Set();
    for (let i = 0; i < maxIterations; i++) {
        const connectedPromises = [];
        for (const el of root.querySelectorAll('*-*')) {
            if (awaitedElements.has(el))
                continue;
            const ctor = el.constructor;
            if (ctor.hasConnectedCallbackPromise) {
                awaitedElements.add(el);
                connectedPromises.push(el.connectedCallbackPromise);
            }
            if (typeof ctor.getBindingsReady === 'function') {
                readyCtors.add(ctor);
            }
        }
        if (connectedPromises.length === 0)
            break;
        await Promise.all(connectedPromises);
    }
    await Promise.all(Array.from(readyCtors, (ctor) => ctor.getBindingsReady(root)));
}
/**
 * 要素が接続の後に始めた仕事を待つ（readiness プロトコルの任意の段）。`static hasPendingPromise = true`
 * を持つ要素の `pendingPromise`（実行中の仕事。無ければ null）— state が束縛で `url` を書いた
 * `<wcs-fetch>` の要求、ボリューム（`<wcs-state mount>`）の `$connectedCallback` など。その結果は状態へ届き、それが描いたもの（行と、その中の要素）も続けて待つ
 * （waitForReady をもう一度）。以前は待たず、ページは値の無いまま（「Loading…」で）直列化された
 * （docs/seam-apps.md、ssr-news。著者の決定は docs/v4-direction-2026-10.md §5.1）。仕事の失敗は待ち終わりと
 * して扱う（要素が自分の error に出す）。
 */
async function settlePendingWork(root, maxIterations = 10) {
    for (let i = 0; i < maxIterations; i++) {
        const pending = [];
        for (const el of root.querySelectorAll('*-*')) {
            if (!el.constructor.hasPendingPromise)
                continue;
            const p = el.pendingPromise;
            if (p)
                pending.push(Promise.resolve(p).catch(() => undefined));
        }
        if (pending.length === 0)
            return;
        await Promise.all(pending);
        await waitForReady(root, { maxIterations });
    }
}
/**
 * HTML 文字列を SSR レンダリングして返す。
 *
 * ## 入力 HTML のルール
 * - `<body>` の中身だけを渡す（`<html>`, `<head>`, `<body>` タグは含めない）
 * - `<script>` / `<link>` による外部リソース読み込みは実行されない
 *   → 必要なパッケージは `options.bootstraps` で明示的に渡す
 *
 * ## SSR でできること
 *
 * ### 状態の初期化とデータ取得
 * - `<wcs-state>` の状態ロード（json 属性, src 属性 — `resolveModule` でローカルのファイルへ写す —, inline `<script type="module">`）
 * - `$connectedCallback` でのサーバーサイド fetch（API 呼び出し、DB 問い合わせ等）
 *
 * ```html
 * <!-- JSON 直接指定 -->
 * <wcs-state enable-ssr json='{"title":"Hello"}'></wcs-state>
 *
 * <!-- $connectedCallback で API からデータ取得 -->
 * <!-- $connectedCallback は状態オブジェクトのメソッドとして定義し、this が state proxy -->
 * <wcs-state enable-ssr>
 *   <script type="module">
 *     export default {
 *       async $connectedCallback() {
 *         const res = await fetch('/api/users');
 *         this.users = await res.json();
 *       }
 *     };
 *   </script>
 * </wcs-state>
 * ```
 *
 * ### wcs-fetch を使ったサーバー通信
 * - `<wcs-fetch>` の auto-fetch（`manual` なし）はサーバーでも実行される
 * - `manual` + `$connectedCallback` で明示的に制御する場合:
 *
 * ```html
 * <wcs-fetch id="api" url="/api/users" manual></wcs-fetch>
 * <wcs-state enable-ssr>
 *   <script type="module">
 *     export default {
 *       async $connectedCallback() {
 *         const el = document.getElementById('api');
 *         this.users = await el.fetch();
 *       }
 *     };
 *   </script>
 * </wcs-state>
 * ```
 * ※ `bootstraps` に `bootstrapFetch` を含める必要あり
 *
 * ### バインディングと構造レンダリング
 * - `data-wcs` バインディングの適用（text, attribute, class, style, property）
 * - `<template data-wcs="for:">` / `if:` / `elseif:` / `else:` の構造レンダリング
 *   （表の中の `<template>` — `<tbody>` の行の for: など — も。happy-dom が表の外へ追い出すのを setInnerHTML が置き直す）
 *
 * ```html
 * <ul>
 *   <template data-wcs="for: users">
 *     <li data-wcs="textContent: .name"></li>
 *   </template>
 * </ul>
 * <template data-wcs="if: isAdmin">
 *   <div class="admin-panel">...</div>
 * </template>
 * ```
 *
 * ### ハイドレーション
 * - `enable-ssr` 付き `<wcs-state>` の `<wcs-ssr>` メタデータ自動生成
 * - クライアント側でのハイドレーション（再レンダリングなしでバインディング復元）
 * - `enable-ssr` を外した `<wcs-state>` はクライアントのみで動作（部分 CSR）
 *
 * ### カスタム要素の待機
 * - `static hasConnectedCallbackPromise = true` プロトコル準拠の全カスタム要素を自動待機
 * - `$connectedCallback` 中に動的追加されたカスタム要素も安定化ループで検出・待機（最大 10 回）
 *
 * ### router SSR
 * - `<wcs-router enable-ssr>` + `url` オプションで初期ルートをサーバー描画。
 *   クライアント側 router は描画済み DOM を採用（adopt）する。
 *   詳細は README「Router SSR」/ docs/ssr-router-design.md
 *
 * ## SSR でできないこと
 * - `<head>` 内の `<script src="...">` や `<link>` の自動実行
 * - ブラウザ固有 API（localStorage, sessionStorage, navigator 等）
 * - Shadow DOM のレンダリング（Declarative Shadow DOM 非対応）
 * - イベントハンドラの登録（クライアント側のハイドレーションで復元）
 * - `<wcs-autoloader>` による動的コンポーネント読み込み
 * - data: URL を import しないランタイム（Cloudflare Workers）での inline の状態（`src` のファイルにする — README「Cloudflare Workers」）
 * - guard 付きルートのサーバー描画（設計上・クライアントで guard 実行）、
 *   `<wcs-layout>` ルートの採用（クライアント描画へフォールバック）、
 *   `<wcs-head>` のサーバー反映（body のみの出力に head は載らない）
 *
 * ## HTML の分割パターン
 * ```
 * // server.js
 * const ssrBody = await renderToString(template, { ... });
 * const page = `<!DOCTYPE html>
 * <html lang="ja">
 * <head>
 *   <script type="module" src="/packages/state/dist/auto.min.js"></script>
 * </head>
 * <body>${ssrBody}</body>
 * </html>`;
 * ```
 * `renderToString` には `<body>` の中身だけを渡し、
 * `<head>` や `<script>` タグは外側のテンプレートで囲む。
 */
async function renderToString(html, options) {
    const renderer = options?.renderer ?? 'dom';
    if (renderer !== 'dom' && renderer !== 'auto') {
        throw new TypeError(`[@wcstack/server] renderer is "dom" or "auto", not ${JSON.stringify(renderer)}.`);
    }
    if (options && renderer === 'auto') {
        const text = options.bootstraps
            ? { reasons: [{ message: '"bootstraps" was given, whose elements need a DOM: pass "elements" in its place', line: null, column: null }] }
            : await renderWithoutDom(html, options);
        if ('html' in text) {
            options.onDecision?.({ renderer: 'string', reasons: [] });
            return text.html;
        }
        options.onDecision?.({ renderer: 'dom', reasons: text.reasons });
    }
    return renderWithDom(html, options);
}
/** happy-dom で描く */
async function renderWithDom(html, options) {
    const timeoutMs = normalizeRenderTimeout(options?.timeoutMs);
    // 最初の描画だけが読むのを待つ。描画の時間切れには数えず、描画のスコープ（AsyncLocalStorage）の外で読む
    const RenderWindow = await loadRenderWindow();
    if (options?.concurrent) {
        if (!switching)
            await installSwitchingBetweenRenders();
        return renderScope.run({}, () => renderInWindow(RenderWindow, html, options, timeoutMs));
    }
    // globalThis を差し替えるため、同時に1つしか実行できない（同時に進む描画が一度でもあった後は、アクセサを通る）
    const releaseMutex = await renderMutex.acquire();
    // **acquire() と releaseMutex() の間に、try の外で throw しうる文を 1 つも置かないこと。**
    // ここは 2 文（呼び出しと try）だけで、レンダリングの本体も後始末も内側に閉じている。
    // 以前は `new Window({ url })` と `installGlobals()` が try の前にあり、不正な `url`
    // （オリジンを付け忘れた `"/products/1"`）の `TypeError: Invalid URL` が mutex を握ったまま
    // 抜けて、**以後そのプロセスの全レンダリングが永久 pending** になっていた（実測・サイクル 5 指摘 2）。
    // 番人は __tests__/render.test.ts の「mutex を try の外で漏らさない」。
    try {
        return await (switching
            ? renderScope.run({}, () => renderInWindow(RenderWindow, html, options, timeoutMs))
            : renderInWindow(RenderWindow, html, options, timeoutMs));
    }
    finally {
        releaseMutex();
    }
}
/**
 * 1 回分のレンダリング（window の生成・globals の差し替え・後始末）。mutex の外側から
 * 呼ばれ、**この関数から抜けた時点でグローバルは必ず元に戻っている**。
 */
async function renderInWindow(RenderWindow, html, options, timeoutMs) {
    // ready 待ちと後始末は同じ予算を共有する（JSDoc 参照）。起点は window を作る前に取る
    const startedAt = Date.now();
    let window = null;
    let restoreGlobals = null;
    let restoreBaseUrl = null;
    let restoreResolver = null;
    let documentOrNull = null;
    try {
        // data: URL を import できないランタイム（workerd）では、inline の状態を理由を言って失敗させる（プロセスで 1 回確かめる）
        const refuseInlineModules = !(await importsDataUrls());
        window = options?.url ? new RenderWindow({ url: options.url }) : new RenderWindow();
        // アクセサがあれば（同時に進む描画が一度でもあった後）、グローバルを差し替えずに描画のスコープに置く
        const scope = renderScope.getStore();
        if (scope) {
            restoreGlobals = enterRenderScope(scope, window, refuseInlineModules, options?.resolveModule);
        }
        else {
            restoreGlobals = installRenderGlobals(window, refuseInlineModules);
            restoreResolver = installModuleResolver(options?.resolveModule);
        }
        const document = window.document;
        documentOrNull = document;
        // url 指定時は <base href> を注入する（既定 "/"）。ブラウザで <base> を置く
        // SPA と同じ条件を再現する — 深い URL でも、相対 URL と router の basename は
        // ここから決まる（docs/ssr-router-design.md §3.1）。
        if (options?.url !== undefined || options?.baseHref !== undefined) {
            const base = document.createElement('base');
            base.setAttribute('href', options.baseHref ?? '/');
            document.head.appendChild(base);
        }
        // 相対 URL を baseUrl で解決する URL コンストラクタパッチをインストール。
        // baseUrl 省略時は url の origin を既定にする。
        const effectiveBaseUrl = options?.baseUrl ?? (options?.url ? new URL(options.url).origin : undefined);
        if (scope) {
            if (effectiveBaseUrl)
                scopeBaseUrl(scope, effectiveBaseUrl);
        }
        else {
            restoreBaseUrl = effectiveBaseUrl
                ? installBaseUrl(effectiveBaseUrl)
                : null;
        }
        // bootstrap の解決。非同期ローダー（BootstrapFunction 参照）を許容するため
        // await する。try 内で行うのは、throw 時にもグローバル復元を保証するため。
        const bootstraps = options?.bootstraps ?? await loadDefaultBootstraps();
        for (const bootstrap of bootstraps) {
            await bootstrap();
        }
        for (const element of options?.elements ?? []) {
            await element.bootstrap();
        }
        // ここでジョブを終える（Node のマクロタスクを 1 つ譲る）。V8 は `WeakRef` の deref() が返した値を、そのジョブが
        // 終わるまで回収しない。以前の `@wcstack/state` の define()（bootstrapState）は、自分を定義したすべての
        // CustomElementRegistry — まだ回収されていない、前の描画のもの — を deref() していた。レジストリはその描画の
        // ウィンドウを、ウィンドウはそのページを持つ。譲らないと、描画はここから後始末の setImmediate まで 1 つのジョブで
        // 進み、その間の GC はそれらを回収できず、次の描画の define() が、GC より先にまた deref() した — 描画を続けると、
        // 前の描画はページごと 1 つも回収されなかった（実測: ウィンドウを閉じても、ヒープの上限 512 MB のプロセスが
        // 1,000 行の一覧を描き続けるとメモリを使い切って落ちた）。state の define() はもう deref() しないが、ほかの
        // bootstrap が同じことをしても守れるよう、譲る処理は残す。
        // **ここより後で、前の描画のものを deref() しないこと**
        await new Promise((resolve) => setImmediate(resolve));
        // SSR モードを html 要素に設定。snapshot builder（bootstraps の実行が
        // 登録し得る — ssr-snapshot プロトコル）が居れば orchestrated を宣言し、
        // <wcs-ssr> 生成をサーバー主導の最終パスへ回す（docs/ssr-router-design.md §5）。
        // 値の宣言はパースより前 — 各要素は connectedCallback で値を読むため
        const snapshotBuilder = getSsrSnapshotBuilder();
        document.documentElement.setAttribute('data-wcs-server', snapshotBuilder !== null ? SSR_ORCHESTRATED_VALUE : '');
        // HTML をパース
        // connectedCallback が自動発火 → state ロード → $connectedCallback 実行。
        // 表の中の <template> は happy-dom が表の外へ追い出すので、ブラウザと同じ所に置き直す（setInnerHTML.ts）
        setInnerHTML(document.body, html);
        // connectedCallbackPromise / getBindingsReady プロトコルを自動検出して待つ
        // （安定化ループ + バインディング構築。取り逃すと構築の続きがグローバル復元後に
        // 走り、document 消失でクラッシュする — 手順の詳細は waitForReady 参照）
        await withDeadline(waitForReady(document), timeoutMs, () => {
            throw new Error(`[@wcstack/server] renderToString timed out after ${timeoutMs} ms waiting for the page to become ready. ` +
                `A custom element's connectedCallbackPromise or getBindingsReady never settled. ` +
                `Raise or disable the limit with the "timeoutMs" option.`);
        });
        // 接続の後に要素が始めた仕事（束縛が url を書いた <wcs-fetch> の要求）も、残りの時間の範囲で待つ。
        // 使い切ったら、それ抜きで描く（初期化と違って、ページはそれが無くても成り立つ）— 黙らずに言う
        await withDeadline(settlePendingWork(document).then(() => true), 
        // （0 は無制限なので、使い切った予算は 0 ではなく 1 ms）
        timeoutMs <= 0 ? 0 : Math.max(1, timeoutMs - (Date.now() - startedAt)), () => {
            console.warn(`[@wcstack/server] [wcs/ssr-pending-timeout] Work an element started during the render (the request of a <wcs-fetch> whose url a binding set, a volume's $connectedCallback) ` +
                `did not finish within ${timeoutMs} ms: the page is rendered without its result, which loads on the client. ` +
                `Raise or disable the limit with the "timeoutMs" option.`);
            return false;
        });
        // スナップショット最終パス（orchestrated）: 全要素の完了とバインディング構築の
        // 後に <wcs-ssr> を生成する。inline 生成（connectedCallback 内）が取り逃がす
        // 「後から挿入されたルート内容の構造テンプレート」も、この時点なら確定している
        snapshotBuilder?.build(document);
        return document.body.innerHTML;
    }
    finally {
        // エラー経路でも進行中のバインディング構築を待ってから globals を戻す。
        // 構築は要素の connectedCallback とは独立した microtask 連鎖で走るため、
        // 待たずに戻すと続きが document 消失で unhandled になりプロセスを落とす。
        // 後始末はベストエフォート（rejected も含めて待つだけ待つ）
        try {
            const readyPending = [];
            for (const el of documentOrNull?.querySelectorAll('*-*') ?? []) {
                const ctor = el.constructor;
                if (typeof ctor.getBindingsReady === 'function') {
                    readyPending.push(ctor.getBindingsReady(documentOrNull));
                }
            }
            // **必ず上限を付ける**。裸で待つと、ready 待ちが時間切れで抜けてきた経路がそのまま
            // 後始末で止まり、下の restore と（呼び出し元の）mutex 解放に到達しない — 防波堤が
            // 素通しになる。予算は ready 待ちと共有（残り時間）だが、使い切っていても
            // CLEANUP_MIN_TIMEOUT_MS は与える（0 は「上限なし」と同義になってしまう）
            await withDeadline(Promise.allSettled(readyPending), cleanupTimeout(timeoutMs, startedAt), () => []);
        }
        catch { /* best effort */ }
        // binder プロトコルの保留キュー（Symbol.for なので installGlobals の restore
        // 対象外＝プロセス寿命）を空にする。state を読み込まないページで挿入側
        // （router 等）が差し出したノードは引き取り手が現れないまま蓄積するため、
        // レンダリングごとに後始末する（docs/ssr-router-design.md §3.1）。
        // これはプロトコルの公開シンボル面であり、パッケージ内部への依存ではない。
        const pendingBinds = globalThis[Symbol.for('wcstack.binder.pending')];
        if (Array.isArray(pendingBinds)) {
            pendingBinds.length = 0;
        }
        // 後始末の各段は**それぞれ独立に**守る。1 本が投げても残りを飛ばさない
        // （飛ばすとグローバルが差し替わったまま残り、次のレンダリングが別 realm の
        // document を掴む）。呼び出し元の releaseMutex はこの finally の外なので、
        // ここから投げても mutex は必ず解放される
        for (const step of [
            // 描画の中で始まった非同期の仕事を、グローバルを戻す**前に**止める。要素が呼ぶ fetch とタイマーは
            // Node のもの（happy-dom のものに差し替えていない）なので、描画の後も生き続け、その続きが Node の
            // グローバルの CustomEvent を happy-dom の要素に dispatch して投げた — state から url を束ねた
            // <wcs-fetch> の要求が描画の後に失敗したとき、描画の中で始まった <wcs-timer> の刻みごとに、捕まらない
            // 例外でプロセスを落とした（seam app ssr-news）。グローバルを差し替えて追跡するのではなく（描画の間も
            // 同じプロセスのほかの処理が走る）、文書の中身を外して各要素に自分の後始末（disconnectedCallback:
            // 要求の中断・タイマーの停止）をさせ、その続きが happy-dom のグローバルのまま走り終えるよう、Node の
            // マクロタスクを 1 つ譲ってから戻す。happy-dom 自身の非同期の仕事は、ウィンドウを閉じて止める（closeWindow）
            () => {
                emptyOut(documentOrNull?.body);
                emptyOut(documentOrNull?.head);
            },
            () => new Promise((resolve) => setImmediate(resolve)),
            // **グローバルを戻す前に**閉じる。閉じると、文書に残っている要素（body と head の外に置かれたもの）の
            // disconnectedCallback が走り、それはまだグローバルの document や CustomEvent を読む
            () => closeWindow(window),
            () => restoreBaseUrl?.(),
            () => restoreResolver?.(),
            () => restoreGlobals?.(),
            // スナップショット提供側（state）がこのレンダリングのために貯めたモジュール大域を
            // 捨てさせる（ssr-snapshot プロトコルの任意メンバ）。構造テンプレートの台帳は
            // モジュール寿命で削除の口が無く、放っておくと 1 プロセスで描くたびに積み上がる。
            // **ここが最後**なのは、直前の ready 待ちで進行中のバインディング構築がまだその
            // 台帳を読むから — 途中で消すと描画中の for が自分のテンプレートを見失う。
            // 出力の正しさは提供側が文書ごとにスナップショットを閉じることで担保されており、
            // これは純粋にメモリの口。古い提供側には reset が無いので `?.` で素通しする
            () => getSsrSnapshotBuilder()?.reset?.(),
        ]) {
            try {
                await step();
            }
            catch (error) {
                console.error('[@wcstack/server] renderToString cleanup step failed.', error);
            }
        }
    }
}
/** 描画の番号（`resolveModule` のモジュールを描画ごとに分ける） */
let renders = 0;
/** 状態のモジュールを import した回数（同じ描画の 2 度目の読み込みも、別のモジュールにする） */
let stateImports = 0;
/**
 * import した状態の、一番上の層の写し。モジュールは自分のオブジェクトをプロセスの終わりまで持つので、描画が書いた値
 * （`this.user = …`）は写しのほうに置いて、描画と一緒に回収させる。ゲッター・セッター・メソッドはそのまま移る。
 * 中のオブジェクトと配列を写さないのは、モジュールの中のコードが同じものを手元の名前で読み書きしていることが
 * あるから（`const rows = []; export default { rows, … }`）— 描画がその中へ書いた値は残る。
 */
function ownState(state) {
    return typeof state !== 'object' || state === null || Array.isArray(state)
        ? state
        : Object.create(Object.getPrototypeOf(state), Object.getOwnPropertyDescriptors(state));
}
/**
 * 状態のモジュールを読む 2 つの口（ssr-snapshot プロトコル）を、この描画の間だけ置く。
 *
 * **SSR_STATE_LOADER_KEY**（`@wcstack/state` 4.35 から）— 状態そのものを渡す。モジュールは import せずに評価する
 * （stateModule.ts）: ランタイムは import したモジュールを、描画が状態に書いた値ごと、プロセスの終わりまで持つので、
 * 描画ごとに import すると描画のたびに 1 つ残った（#876）。評価できないものは、下の URL から import して、状態の
 * 一番上の層を写して渡す — コードを実行できないランタイム（workerd）、JavaScript のファイルでないもの（`.ts`）、
 * 書き換えられないもの。inline でそうなるものは null を返して state に任せる（構文の誤りは、state が今までどおり
 * 言う。workerd では installInlineModuleUrls が断る）。
 *
 * **SSR_MODULE_RESOLVER_KEY**（前の state が読む）— `<wcs-state src>` の読み先の URL。`file:` / `data:` はそのまま
 * 読ませる。ほかの URL は `resolve` が返すファイルへ — Node と Deno と
 * workerd（Cloudflare Workers。Worker と一緒にアップロードしたモジュールを `/bundle` に置く）はモジュールを
 * URL ごとに持ち続けるので、描画の番号を問い合わせに付けて、その描画だけのモジュールにする
 * （付けないと、状態のオブジェクトがリクエストの間で共有される）。Bun（1.4.5）はモジュールをファイルの
 * パスごとに持ち、問い合わせも断片（state が同じ描画の 2 度目の読み込みに付ける `#n`）も別のモジュールに
 * しないので、読み込みのたびにファイルの写しを隣に作ってそれを読ませ（相対の import は同じに解決する）、
 * 描画の後で消す — 4.34 までは Bun ですべての描画が 1 つの状態を共有した（#850）。`resolve` が無いか何も
 * 返さなければ、何をすればよいかを言って投げる（以前は Node の ERR_UNSUPPORTED_ESM_URL_SCHEME だけだった）。
 */
function installModuleResolver(resolve) {
    const g = globalThis;
    const keys = [SSR_MODULE_RESOLVER_KEY, SSR_STATE_LOADER_KEY];
    const previous = keys.map((key) => Object.getOwnPropertyDescriptor(g, key));
    const loaders = moduleLoaders(resolve);
    g[SSR_MODULE_RESOLVER_KEY] = loaders.resolver;
    g[SSR_STATE_LOADER_KEY] = loaders.loadState;
    return () => {
        keys.forEach((key, i) => {
            if (previous[i])
                Object.defineProperty(g, key, previous[i]);
            else
                delete g[key];
        });
        loaders.removeCopies();
    };
}
/** 状態のモジュールを読む 2 つの口（installModuleResolver が置き、同時に進む描画はスコープに持つ）と、Bun で書いた写しを消す関数 */
function moduleLoaders(resolve) {
    const render = ++renders;
    const onePerPath = typeof globalThis.Bun !== 'undefined';
    const written = [];
    /** `url` のモジュールのファイル */
    const locate = (u) => {
        const local = resolve?.(u);
        if (local === null || local === undefined) {
            throw new Error(`[@wcstack/server] <wcs-state src> names ${u.href}, which Node cannot import (its loader reads file: and data: URLs). ` +
                (resolve === undefined
                    ? 'Pass renderToString({ resolveModule }) to map it to a local file, or write the state inline.'
                    : 'resolveModule returned no file for it.'));
        }
        return local instanceof URL ? new URL(local.href) : /^file:/i.test(local) ? new URL(local) : pathToFileURL(local);
    };
    /** `file` を、この描画だけのモジュールにする URL */
    const ownUrl = (file) => {
        if (onePerPath) {
            const path = fileURLToPath(file);
            // 名前はプロセスをまたいで一意に（同じフォルダのファイルを、いくつものプロセスが描く）
            const copy = join(dirname(path), `.wcs-render-${randomUUID()}-${basename(path)}`);
            try {
                copyFileSync(path, copy);
            }
            catch (error) {
                throw new Error(`[@wcstack/server] Bun loads a module once per file, so each render of <wcs-state src> imports a copy of ${path} ` +
                    `written next to it (so that no state object is shared between requests); writing ${copy} failed: ` +
                    (error instanceof Error ? error.message : String(error)), { cause: error });
            }
            written.push(copy);
            return pathToFileURL(copy);
        }
        const own = new URL(file.href);
        own.searchParams.set('wcs-render', String(render));
        return own;
    };
    const loadFile = async (file) => {
        if (vmRunsCode() && /\.m?js$/i.test(file.pathname)) {
            // 読めなければ、import に言わせる（無いファイルの名前と、それを import したもの）
            const source = await readFile(fileURLToPath(file), 'utf8').catch(() => null);
            const module = source === null ? null : readStateModule(source, file).module;
            if (module !== null)
                return module.evaluate();
        }
        const url = ownUrl(file);
        if (!onePerPath)
            url.hash = String(++stateImports);
        const { default: state } = await import(/* @vite-ignore */ url.href);
        return ownState(state ?? {});
    };
    const resolver = (url) => {
        const u = new URL(url);
        return u.protocol === 'file:' || u.protocol === 'data:' ? null : ownUrl(locate(u)).href;
    };
    const loadState = (url, text) => {
        if (text !== undefined) {
            const module = vmRunsCode() ? readStateModule(text, null).module : null;
            return module && module.evaluate().catch((error) => {
                throw new Error(`[@wcstack/server] Failed to evaluate the inline <script type="module"> of <wcs-state>: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
            });
        }
        // state が自分で読むもの: JSON（fetch で。element.ts の loadSrc と同じ見分け方）と、data: URL
        if (/\.json(?:[?#]|$)/.test(url) || url.startsWith('data:'))
            return null;
        const u = new URL(url);
        return loadFile(u.protocol === 'file:' ? u : locate(u));
    };
    const removeCopies = () => {
        for (const copy of written) {
            try {
                rmSync(copy, { force: true });
            }
            catch (error) {
                console.error(`[@wcstack/server] could not remove ${copy}, the copy of a <wcs-state src> module a render imported on Bun.`, error);
            }
        }
    };
    return { resolver, loadState, removeCopies };
}
/**
 * 描画のウィンドウを閉じる（`happyDOM.close()`）。ウィンドウのタイマーや fetch など happy-dom 自身の非同期の
 * 仕事を止め、文書を壊し、happy-dom がプロセスの寿命で持つ表（ウィンドウ → ブラウザの枠）から外す。
 *
 * - **`window.close()` ではない。** あちらはブラウザと同じく、スクリプトが開いたウィンドウ（opener のあるもの）
 *   しか閉じず、`new Window()` で作ったものには何もしない。以前はそれを呼んでいたので、描画のたびにウィンドウが
 *   1 つ表に残り、プロセスのメモリが描画の回数だけ増えた（実測: 最小のページで 1 回 約 250 KB、1,000 行の一覧で
 *   約 22 MB）。
 * - **返る Promise は待たない。** 上の仕事は呼び出しの中で同期に終わる。Promise は 1 ms のタイマーの後に解決
 *   するが（happy-dom は「マイクロタスクが尽きた」ことをタイマーで知る）、その後に残っているのは枠からウィンドウ
 *   への参照を切ることだけで、描画の結果にも次の描画にも関わらない。待てば、その間 `renderMutex` を握ったまま
 *   描画 1 回ごとにタイマー 1 回分（1 ms 以上。Windows ではタイマーの刻みの都合で約 15 ms を実測）を足すことに
 *   なる — 以前は `happyDOM.abort()` を待って、そうなっていた。
 *
 * 待たないので、失敗は自分で受ける（放っておくと捕まらない reject がプロセスを落とす）。
 */
function closeWindow(window) {
    window?.happyDOM.close().catch((error) => {
        console.error('[@wcstack/server] renderToString cleanup step failed.', error);
    });
}
/**
 * 要素を文書順の後ろから 1 つずつ外す（子は親より先、後の兄弟は前の兄弟より先）。各要素の
 * disconnectedCallback が走る。replaceChildren() でまとめて外さないのは、happy-dom が外した部分木を
 * 子の写しで辿る途中で callback を呼ぶため: 切断で兄弟を外す要素（`<wcs-link>` は自分の `<a>` を外す）が
 * あると、外された兄弟を辿って TypeError で止まり、その先の要素は切断されず後始末もされなかった
 * （段落の中のリンク — ナビゲーションの典型の形）。1 つずつなら、外す要素の下には子が無い。
 */
function emptyOut(parent) {
    if (!parent) {
        return;
    }
    for (const el of Array.from(parent.querySelectorAll('*')).reverse()) {
        el.remove();
    }
    parent.replaceChildren();
}
/**
 * `finally` の後始末に与える上限。ready 待ちと予算を共有し（残り時間）、
 * 使い切っていても {@link CLEANUP_MIN_TIMEOUT_MS} は確保する。無制限（`0`）は無制限のまま。
 */
function cleanupTimeout(timeoutMs, startedAt) {
    if (timeoutMs <= 0) {
        return 0;
    }
    return Math.max(CLEANUP_MIN_TIMEOUT_MS, timeoutMs - (Date.now() - startedAt));
}

var version = "5.6.0";
var pkg = {
	version: version};

const VERSION = pkg.version;

class RenderCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "html", event: "wcs-render:html-changed", semantics: "state" },
            { name: "loading", event: "wcs-render:loading-changed", semantics: "state" },
            { name: "error", event: "wcs-render:error", semantics: "state" },
        ],
    };
    _html = null;
    _loading = false;
    _error = null;
    get html() {
        return this._html;
    }
    get loading() {
        return this._loading;
    }
    get error() {
        return this._error;
    }
    _setLoading(loading) {
        this._loading = loading;
        this.dispatchEvent(new CustomEvent("wcs-render:loading-changed", {
            detail: loading,
        }));
    }
    _setHtml(html) {
        this._html = html;
        this.dispatchEvent(new CustomEvent("wcs-render:html-changed", {
            detail: html,
        }));
    }
    _setError(error) {
        this._error = error;
        this.dispatchEvent(new CustomEvent("wcs-render:error", {
            detail: error,
        }));
    }
    async render(html) {
        this._setLoading(true);
        this._setError(null);
        try {
            const result = await renderToString(html);
            this._setHtml(result);
            this._setLoading(false);
            return this._html;
        }
        catch (e) {
            this._setError(e instanceof Error ? e : new Error(String(e)));
            this._setLoading(false);
            return null;
        }
    }
}

export { GLOBALS_KEYS, RenderCore, VERSION, installBaseUrl, installGlobals, renderToString, setInnerHTML, waitForReady };
//# sourceMappingURL=index.esm.js.map
