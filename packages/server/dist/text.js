import { compilePage, drawPage, UnsupportedPageError } from '@wcstack/state/string';
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFragment } from 'parse5';
import { Buffer as Buffer$1 } from 'node:buffer';
import { dirname } from 'node:path';
import * as vm from 'node:vm';
import { parse as parse$1 } from 'acorn';

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/budget.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
/** 描画の時間の上限 */
class Budget {
    ms;
    ends;
    timer;
    constructor(ms) {
        this.ms = ms;
        this.ends = ms > 0 && ms <= MAX_TIMEOUT_MS ? Date.now() + ms : Infinity;
    }
    /** `promise` が時間の内に終わらなければ失敗する。{@link wait} が呼ばれた後は、止めない */
    async within(promise) {
        if (this.ends === Infinity)
            return promise;
        try {
            return await Promise.race([
                promise,
                new Promise((_resolve, reject) => {
                    this.timer = setTimeout(() => reject(new Error(`[@wcstack/server] The render timed out after ${this.ms} ms: the state did not load, or its $connectedCallback did not end. ` +
                        'Raise or disable the limit with the "timeoutMs" option.')), this.ms);
                    this.timer.unref?.();
                }),
            ]);
        }
        finally {
            clearTimeout(this.timer);
        }
    }
    /** 要素が始めた仕事を、残りの時間だけ待つ。使い切ったら、それ抜きで描く（`@wcstack/server` と同じ） */
    wait = async (work) => {
        clearTimeout(this.timer);
        if (this.ends === Infinity)
            return work.then(() => true);
        let timer;
        const done = await Promise.race([
            work.then(() => true),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(false), Math.max(1, this.ends - Date.now()));
            }),
        ]);
        clearTimeout(timer);
        if (!done) {
            console.warn(`[@wcstack/server] [wcs/ssr-pending-timeout] Work an element started during the render (the request of a <wcs-fetch>, a volume's $connectedCallback) did not finish within ${this.ms} ms: ` +
                'the page is rendered without its result, which loads on the client. Raise or disable the limit with the "timeoutMs" option.');
        }
        return done;
    };
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/dataBlocks.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
const MARK = '\uE000wcs';
/** 番号と紛れるものがページにあるか（文字参照でも） */
const MARKED = /\uE000|&#(?:x0*e000|0*57344)/i;
// （HTML の解析が書き換える文字のあるものは、外さない）
const BLOCK = /(<script\b[^<>]*\btype="application\/json"[^<>]*>)([^<\0\r]+)(?=<\/script>)/g;
const HTML = 'http://www.w3.org/1999/xhtml';
const HOLE = /^\uE000wcs\d+\uE001$/;
const HOLES = /\uE000wcs(\d+)\uE001/g;
/** 外すものが無ければ null */
function takeApart(html) {
    if (MARKED.test(html))
        return null;
    const data = [];
    const markup = html.replace(BLOCK, (_all, open, text) => `${open}${MARK}${data.push(text) - 1}\uE001`);
    return data.length === 0 ? null : { markup, data };
}
/** 番号だけを中身に持つ、JSON の `<script>` の数。コメントや `<textarea>` の中に書かれたものは要素ではなく、`<svg>` の中のものは文字参照を読む */
function countBlocks(n) {
    const isBlock = n.nodeName === 'script' && n.namespaceURI === HTML && HOLE.test(n.childNodes[0]?.value ?? '') && n.attrs.some((a) => a.name === 'type' && a.value === 'application/json');
    return (n.childNodes ?? []).reduce((sum, child) => sum + countBlocks(child), isBlock ? 1 : 0);
}
/** 番号の所に、外したものを戻す。`filled` は、戻すたびに呼ぶ */
const putBack = (text, data, filled) => text.replace(HOLES, (_hole, i) => {
    filled?.();
    return data[Number(i)];
});

var version = "5.4.0";
var pkg = {
	version: version};

const VERSION = pkg.version;

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/plan.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
/** 解析したページ（`root`）を、このリクエストで描く要素とともに読む。作った描き方は `compiled` が覚える */
function planPage(root, parseContent, compiled, { elements = [], url, baseHref }) {
    const request = { url: url === undefined ? null : new URL(url), baseHref: baseHref ?? null };
    const unread = [];
    const prepared = elements.map((given) => {
        accept(given);
        try {
            return given.prepare?.(root, request) ?? NOTHING;
        }
        catch (error) {
            unread.push({ message: error.message, line: null, column: null });
            return null;
        }
    });
    // 読めなかったパッケージの要素は、ここでは描かない（理由が 1 つはあるので、このページは出ない）
    const read = elements.flatMap((given, i) => (prepared[i] === null ? [] : [{ elements: given, reading: prepared[i].reading }]));
    const key = elements.map((given, i) => [given.package, prepared[i]?.key ?? null]);
    return {
        requests: prepared.map((p) => p?.request),
        unread,
        compile: (mustache) => compiled(JSON.stringify([mustache, key]), () => compilePage(root, parseContent, read, mustache)),
    };
}
const NOTHING = { key: '', reading: undefined, request: undefined };
/** 版の major.minor */
const line = (version) => version.split('.', 2).join('.');
/** 要素の約束は公開の API ではなく、版とともに変わる。同じ版（major.minor）のものだけを受け取る */
function accept(given) {
    if (given?.protocol !== 'wcstack-string-elements') {
        throw new TypeError('[@wcstack/server] "elements" takes what @wcstack/fetch/server-lite and @wcstack/router/server-lite export (fetchElements, routerElements).');
    }
    if (line(given.release) !== line(VERSION)) {
        throw new Error(`[@wcstack/server] ${given.package} is ${given.release} and @wcstack/server is ${VERSION}: install the same version of both.`);
    }
}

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
function mustacheOf$1({ key, value, computed }) {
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
        program = parse$1(source, { ecmaVersion: 'latest', sourceType: 'module' });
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
                const mustache = reading.mustache === null ? mustacheOf$1(node) : null;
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
    dataImport ??= load(dataUrl$1('export default (specifier, options) => import(specifier, options);')).then((m) => m.default);
    return (await dataImport)(String(specifier), options);
};
const dataUrl$1 = (source) => 'data:text/javascript;base64,' + Buffer$1.from(source, 'utf8').toString('base64');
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
                    : { get url() { return dataUrl$1(source); } },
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
// Generated from /packages/server-lite/src/page.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
const parse = (html) => parseFragment(html, { sourceCodeLocationInfo: true });
const parseContent = (context, html) => parseFragment(context, html, {});
/** 読んだページと、その描き方。描き方は、同じ HTML でも、出すルートごとに違う */
const pages = recent();
/** DOM の名前: `@wcstack/server` が描画の間だけグローバルに置くもの。Node が自分で持つ `Event` と `CustomEvent` は除く */
const DOM_NAMES = new Set([
    'document', 'customElements', 'HTMLElement', 'DocumentFragment', 'Node', 'NodeFilter', 'Comment', 'Text',
    'MutationObserver', 'ShadowRoot', 'Element', 'HTMLTemplateElement', 'window', 'location', 'history',
]);
/** `this.$stateElement` は `<wcs-state>` の要素。ほかは、描き方を変えるか、描いた後に動く宣言（drawPage も断る） */
const MEMBERS = new Set(['$stateElement', '$behavior', '$features', '$renderedCallback']);
/** volume の宣言は、接ぎ木する所（scopes/volume.ts）が、ブラウザーと同じ言葉で断る */
const VOLUME_MEMBERS = new Set(['$stateElement']);
const isScript = (url) => /\.m?js$/i.test(url.pathname);
/** ページと状態のコードを、どちらも動かさずに読む */
async function prepare(html, options) {
    const apart = takeApart(html);
    if (apart !== null) {
        const prepared = await read(apart.markup, apart.data, options);
        // （理由の場所は、渡した HTML の中の位置で言う）
        if (prepared !== null && prepared.reasons.length === 0)
            return prepared;
    }
    return (await read(html, null, options));
}
/** `data` は、`html` から外したデータブロック（null は、外していない）。戻せない所にあれば null を返す */
async function read(html, data, options) {
    const { requests, unread, blocks, compile } = readPage(html, options);
    if (data !== null && blocks !== data.length)
        return null;
    const whole = (from) => (data === null || from.json === null ? from : { ...from, json: putBack(from.json, data) });
    const found = [];
    // 状態のありかは、`{{ }}` を読むかどうかでは変わらない
    const { source, volumes } = compile(true);
    const root = await readSource(whole(source), options, MEMBERS, found);
    const mounted = [];
    for (const from of volumes)
        mounted.push(await readSource(whole(from), options, VOLUME_MEMBERS, found));
    let page = compile(mustacheOf(root));
    if (data !== null) {
        let filled = 0;
        page = { ...page, ops: page.ops.map((op) => (typeof op === 'string' ? putBack(op, data, () => filled++) : op)) };
        // （束縛のある要素の中のものは、`ops` の関数の中にある）
        if (filled !== data.length)
            return null;
    }
    return { page, requests, reasons: [...unread, ...page.reasons, ...found], root, volumes: mounted };
}
/** 状態の `$behavior.enableMustache`。読み取れなければ既定の値で読み、違えば drawPage が断る */
function mustacheOf({ from, code }) {
    if (from.json === null)
        return code?.reading.mustache ?? true;
    try {
        return JSON.parse(from.json).$behavior?.enableMustache !== false;
    }
    catch {
        // 描くときに、読めない JSON だと言う
        return true;
    }
}
async function readSource(from, options, members, reasons) {
    const { src, inline, at } = from;
    const out = { from, src: null, code: null, file: null };
    // `url` があれば、評価するときに `location` を渡せる（import するものには渡せない）
    const given = (code) => options.url !== undefined && code.module !== null;
    if (src !== null) {
        out.src = resolveSrc(src, options);
        if (!isJson(out.src) && out.src.protocol !== 'data:') {
            out.file = locate(out.src, options.resolveModule);
            const source = isScript(out.file) ? await readText(out.file) : null;
            if (source !== null) {
                out.code = { ...readStateModule(source, out.file), file: out.file };
                check(out.code.reading, source, null, out.file, members, given(out.code), reasons);
            }
        }
    }
    else if (inline !== null) {
        out.code = { ...readStateModule(inline, null), file: null };
        check(out.code.reading, inline, at, null, members, given(out.code), reasons);
    }
    if (out.file !== null && out.code !== null)
        await follow(out.code.reading, out.file, reasons, new Set([out.file.href]));
    return out;
}
function readPage(html, options) {
    const { root, blocks, compiled } = pages(html, () => {
        const root = parse(html);
        return { root, blocks: countBlocks(root), compiled: recent() };
    });
    return { blocks, ...planPage(root, parseContent, compiled, options) };
}
const isJson = (url) => /\.json(?:[?#]|$)/.test(url.href);
function resolveSrc(src, { url, baseUrl, baseHref }) {
    const outer = url ?? baseUrl;
    const base = url !== undefined || baseHref !== undefined ? new URL(baseHref ?? '/', outer).href : outer;
    if (!URL.canParse(src, base)) {
        throw new Error(`[@wcstack/server] <wcs-state src="${src}"> is relative: pass renderToString({ url }) or { baseUrl } to resolve it.`);
    }
    return new URL(src, base);
}
function locate(url, resolve) {
    if (url.protocol === 'file:')
        return url;
    const local = resolve?.(url);
    if (local === null || local === undefined) {
        throw new Error(`[@wcstack/server] <wcs-state src> names ${url.href}, which Node cannot import (its loader reads file: and data: URLs). ` +
            (resolve === undefined
                ? 'Pass renderToString({ resolveModule }) to map it to a local file, or write the state inline.'
                : 'resolveModule returned no file for it.'));
    }
    return local instanceof URL ? new URL(local.href) : /^file:/i.test(local) ? new URL(local) : pathToFileURL(local);
}
/** 読んだファイルの本文と、読んだときのファイルの印 */
const texts = recent();
/** ファイルの本文。前に読んだものは、ファイルが変わるまで使う。読めなければ null: import に言わせる（無いファイルの名前と、それを import したもの） */
async function readText(file) {
    const path = fileURLToPath(file);
    try {
        const { mtimeNs, ctimeNs, size } = statSync(path, { bigint: true });
        const stamp = `${mtimeNs} ${ctimeNs} ${size}`;
        const known = texts(path, () => ({ stamp: '', text: '' }));
        if (known.stamp === stamp)
            return known.text;
        const text = await readFile(path, 'utf8');
        Object.assign(known, { stamp, text });
        return text;
    }
    catch {
        return null;
    }
}
/** 本文が使う名前から、描けない理由を足す。`members` は、断るメンバーの名前（状態そのもののファイルだけ）。`location` は、その変数を渡せるか */
function check(reading, source, at, file, members, location, reasons) {
    const told = new Set();
    const add = (what, start) => {
        const before = source.slice(0, start).split(/\r\n|[\r\n\u2028\u2029]/);
        const line = before.length;
        const column = before[line - 1].length + 1;
        // ページの中の位置か、ファイルの中の位置
        if (file !== null)
            reasons.push({ message: `${what} (${fileURLToPath(file)}:${line}:${column})`, line: null, column: null });
        else
            reasons.push({ message: what, line: at.line + line - 1, column: line === 1 ? at.column + column - 1 : column });
    };
    if (reading.error !== null) {
        add(`the state's code does not parse: ${reading.error.message.replace(/ \(\d+:\d+\)$/, '')}`, reading.error.pos);
        return;
    }
    const uses = [
        ...reading.globals.filter(({ name, variable }) => DOM_NAMES.has(name) && !(location && variable && name === 'location')),
        ...reading.members.filter(({ name }) => members.has(name)),
    ];
    for (const { name, start } of uses.sort((a, b) => a.start - b.start)) {
        // 同じ名前は 1 度だけ
        if (told.has(name))
            continue;
        told.add(name);
        add(`the state's code uses "${name}"`, start);
    }
}
/** import したファイルは、Node がプロセスの終わりまで持つ。読んで分かったことも同じだけ持つ */
const imports = new Map();
/** 状態のモジュールが相対で import するファイルも、同じように読む。パッケージの中は見ない */
async function follow(reading, file, reasons, seen) {
    for (const specifier of reading.specifiers) {
        if (!/^(?:\.{0,2}\/|file:)/.test(specifier))
            continue;
        const url = new URL(specifier, file);
        if (seen.has(url.href) || !isScript(url))
            continue;
        seen.add(url.href);
        if (!imports.has(url.href)) {
            imports.set(url.href, readText(url).then((source) => (source === null ? null : { source, reading: readStateModule(source, url).reading })));
        }
        const found = await imports.get(url.href);
        // 無いファイルは覚えない（後で置かれるかもしれない）。import が、無いと言う
        if (found === null) {
            imports.delete(url.href);
            continue;
        }
        check(found.reading, found.source, null, url, new Set(), false, reasons);
        await follow(found.reading, url, reasons, seen);
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/location.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
/** `location` のうち、URL から作れるもの */
const FIELDS = ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'];
/**
 * 状態のモジュールに渡す `location`: `url` から作る。グローバルには置かないので、同時に描くページと混ざらない。
 *
 * 書くと（`location.href = …`・`assign`・`replace`）、`@wcstack/server` と同じく、この描画の URL だけが変わる。
 */
function locationOf(url) {
    const at = new URL(url);
    const move = (to) => { at.href = new URL(String(to), at).href; };
    const location = { assign: move, replace: move, reload() { }, toString: () => at.href, get origin() { return at.origin; } };
    for (const field of FIELDS) {
        Object.defineProperty(location, field, {
            enumerable: true,
            get: () => at[field],
            set: field === 'href' ? move : (value) => { at[field] = String(value); },
        });
    }
    return location;
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/loadState.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================
/** 描画ごとに違う URL にする番号 */
let loads = 0;
const messageOf = (error) => (error instanceof Error ? error.message : String(error));
/**
 * 状態を読む（@wcstack/state の element.ts loadState と、@wcstack/server の moduleLoaders）。返すのは、この描画だけのもの:
 * モジュールは描画ごとに評価し直し、評価できないもの（`.ts`、書き換えられないもの）は、描画ごとに違う URL で import する。
 */
async function loadState({ from, src, code, file }, url) {
    if (from.json !== null)
        return JSON.parse(from.json);
    if (src !== null && isJson(src)) {
        const response = await fetch(src.href);
        if (!response.ok)
            throw new Error(`[@wcstack/server] <wcs-state src="${from.src}"> failed to load: HTTP ${response.status}.`);
        return await response.json();
    }
    if (code?.module) {
        const location = url === undefined ? undefined : locationOf(url);
        if (code.file !== null)
            return code.module.evaluate(location);
        try {
            return await code.module.evaluate(location);
        }
        catch (error) {
            throw new Error(`[@wcstack/server] Failed to evaluate the inline <script type="module"> of <wcs-state>: ${messageOf(error)}`, { cause: error });
        }
    }
    const module = new URL(file?.href ?? src?.href ?? dataUrl(from.inline));
    if (module.protocol === 'file:') {
        // Bun はファイルのパスごとに 1 度しか読まないので、状態がリクエストの間で共有されてしまう
        if ('Bun' in globalThis) {
            throw new Error(`[@wcstack/server] ${module.pathname} cannot be evaluated for each render, and Bun imports a file once per process: write the state as a .js file with an \`export default\`.`);
        }
        module.searchParams.set('wcs-render', String(++loads));
    }
    else
        module.hash = String(++loads);
    const { default: state } = await import(/* @vite-ignore */ module.href);
    return own(state ?? {});
}
/** ルートと volume の状態。volume の失敗はページを止めない: 描く所が知らせ、それ抜きで描く（ブラウザーと同じ） */
async function loadStates({ root, volumes }, url) {
    const [state, ...loaded] = await Promise.all([
        loadState(root, url),
        ...volumes.map((v) => loadState(v, url).then((state) => ({ state }), (error) => ({ error }))),
    ]);
    return { state, volumes: loaded };
}
/** 状態の写し。import したモジュールはプロセスの終わりまで残るので、描画が書いた値はそこへ残さない */
const own = (state) => 
// （オブジェクトでない状態は、エンジンが断る）
typeof state !== 'object' || Array.isArray(state) ? state : Object.create(Object.getPrototypeOf(state), Object.getOwnPropertyDescriptors(state));
const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;

const because = (message) => ({ message, line: null, column: null });
/** Bun は、import するファイルをパスごとに 1 度しか読まない。happy-dom の描画は、写しを作って読む（moduleLoaders） */
const needsCopy = ({ file, src, code }) => 'Bun' in globalThis && file !== null && !isJson(src) && !code?.module;
/**
 * `reads`: この描画の中でコードが読んだ DOM の名前。呼び出し側が、読まれるたびに足す（`typeof document` も、
 * パッケージの中も、try の中も分かる）。
 */
async function renderText(html, options, reads) {
    const { url, baseUrl, baseHref, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
    const budget = new Budget(timeoutMs);
    const draw = async () => {
        const prepared = await prepare(html, options);
        if (prepared.reasons.length > 0)
            return { reasons: prepared.reasons };
        if ([prepared.root, ...prepared.volumes].some(needsCopy))
            return { reasons: [because("the state's file has to be imported, which Bun does once per process")] };
        // ここまでに読んだのは、ページのコードではない（resolveModule など）
        reads.length = 0;
        let loaded;
        let failure = null;
        try {
            loaded = await loadStates(prepared, url);
        }
        catch (error) {
            failure = { error };
        }
        if (reads.length > 0)
            return { reasons: [because(`the state's code read "${reads[0]}" as it was evaluated`)] };
        if (failure !== null)
            throw failure.error;
        const { state, volumes } = loaded;
        // 描く間に動くものが無ければ（getter とフィルタだけ）、描き直しても、2 度行われることは無い
        const starts = prepared.page.lives.length > 0 || [state, ...volumes.map((v) => ('state' in v ? v.state : null))].some((s) => typeof s?.$connectedCallback === 'function');
        let drawn;
        try {
            drawn = {
                html: await drawPage(prepared.page, state, {
                    url: url === undefined ? null : new URL(url),
                    base: baseUrl ?? (url === undefined ? undefined : new URL(url).origin),
                    baseHref,
                    requests: prepared.requests,
                    volumes,
                    wait: budget.wait,
                }),
            };
        }
        catch (error) {
            // （状態の宣言を見て断る。まだ何も動いていない）
            if (error instanceof UnsupportedPageError)
                return { reasons: error.reasons };
            failure = { error };
        }
        if (reads.length > 0) {
            if (!starts)
                return { reasons: [because(`the state's code read "${reads[0]}"`)] };
            throw new Error(`[@wcstack/server] The page's code read "${reads[0]}" after its $connectedCallback, or the work of an element, had started, and renderer: "auto" was drawing it without a DOM. ` +
                'Drawing it again with one would do that work twice: pass renderer: "dom" for this page.', failure === null ? undefined : { cause: failure.error });
        }
        if (failure !== null)
            throw failure.error;
        return drawn;
    };
    return budget.within(draw());
}

export { renderText };
//# sourceMappingURL=text.js.map
