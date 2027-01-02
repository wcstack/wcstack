import { drawPage, compilePage, UnsupportedPageError, copyState } from '@wcstack/state/string';
export { UnsupportedPageError } from '@wcstack/state/string';
import { AsyncLocalStorage } from 'node:async_hooks';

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
                    this.timer = setTimeout(() => reject(new Error(`[@wcstack/server-lite] The render timed out after ${this.ms} ms: the state did not load, or its $connectedCallback did not end. ` +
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
            console.warn(`[@wcstack/server-lite] [wcs/ssr-pending-timeout] Work an element started during the render (the request of a <wcs-fetch>, a volume's $connectedCallback) did not finish within ${this.ms} ms: ` +
                'the page is rendered without its result, which loads on the client. Raise or disable the limit with the "timeoutMs" option.');
        }
        return done;
    };
}

/**
 * 描画の間だけ、`fetch("/api/…")` をそのリクエストの origin で解決する。
 *
 * Node の `fetch` は相対 URL を受け取らない。グローバルを差し替えると、同時に進むほかの描画や、描画の外のコードにも
 * 見えてしまうので、読むたびに「いまの描画」の `fetch` を返すアクセサを 1 度だけ置く（描画の外では元の `fetch`）。
 */
const base = new AsyncLocalStorage();
let installed = null;
function install() {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    // （後から誰かが置き直していたら、その上に置く）
    if (installed !== null && before?.get === installed)
        return;
    // （workerd は `fetch` を globalThis のプロトタイプに持つ）
    let value = before ? before.value : globalThis.fetch;
    const outside = () => (before?.get ? before.get.call(globalThis) : value);
    installed = () => {
        const origin = base.getStore();
        const real = outside();
        if (origin === undefined || typeof real !== 'function')
            return real;
        return (input, init) => real.call(globalThis, typeof input === 'string' && input.startsWith('/') ? new URL(input, origin).href : input, init);
    };
    Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        enumerable: before?.enumerable ?? true,
        get: installed,
        set(next) {
            if (before?.set)
                before.set.call(globalThis, next);
            else
                value = next;
        },
    });
}
/** `run` の中の `fetch` は、`/` で始まる URL を `origin` で解決する */
function withRequestFetch(origin, run) {
    if (origin === undefined)
        return run();
    install();
    return base.run(origin, run);
}

/** `prepare` が用意したものを、時間の上限と、リクエストの origin へ向けた `fetch` の中で描く */
function draw({ url, baseUrl, baseHref, timeoutMs = DEFAULT_TIMEOUT_MS }, prepare) {
    const origin = baseUrl ?? (url === undefined ? undefined : new URL(url).origin);
    const budget = new Budget(timeoutMs);
    return budget.within(withRequestFetch(origin, async () => {
        const { page, state, requests, volumes } = await prepare();
        return drawPage(page, state, { url: url === undefined ? null : new URL(url), base: origin, baseHref, requests, volumes, wait: budget.wait });
    }));
}

var version = "5.7.0";
var pkg = {
	version: version};

const VERSION = pkg.version;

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
        throw new TypeError('[@wcstack/server-lite] "elements" takes what @wcstack/fetch/server-lite and @wcstack/router/server-lite export (fetchElements, routerElements).');
    }
    if (line(given.release) !== line(VERSION)) {
        throw new Error(`[@wcstack/server-lite] ${given.package} is ${given.release} and @wcstack/server-lite is ${VERSION}: install the same version of both.`);
    }
}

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

const HTML = 'http://www.w3.org/1999/xhtml';
const hole = (i) => `\uE000wcs${i}\uE001`;
const HOLES = /\uE000wcs(\d+)\uE001/g;
/** `<wcs-state>` の JSON が、まるごとデータブロックのもの */
const HOLE = /^\uE000wcs(\d+)\uE001$/;
/** 読んだ木からページを作る。`parseContent` が無ければ、`html:` の束縛のあるページは断る */
function pageOf(root, parseContent, { states = {}, elements = [] }) {
    for (const [src, state] of Object.entries(states))
        checkState(src, state);
    // （ルートの中のものは描くまで読まれないので、ここで探す）
    refuse(htmlBindings(root));
    const blocks = openBlocks(root);
    const compiled = recent();
    const plan = (options) => planPage(root, parseContent, compiled, { ...options, elements });
    /** データを書き入れたページ。描けなければ理由を投げる。`texts` は、データブロックごとの JSON */
    const fill = ({ unread, compile }, mustache, texts) => {
        const page = compile(mustache);
        const filled = blocks.map(() => 0);
        // （番号がブロックより大きいものは、ページがたまたま書いた文字）
        const ops = page.ops.map((op) => (typeof op !== 'string' ? op : op.replace(HOLES, (mark, i) => (filled[i]++, texts[i]?.replace(/</g, '\\u003c') ?? mark))));
        // （束縛のある要素の中のものは、`ops` の関数の中にある）
        refuse([...unread, ...page.reasons, ...misplaced(blocks.filter((_block, i) => filled[i] !== 1))]);
        return { ...page, ops };
    };
    /** 描画 1 回分の状態 */
    const load = ({ json, src }, texts) => {
        if (json === null)
            return copyState(states[src]);
        const block = HOLE.exec(json);
        return JSON.parse(block === null ? json : texts[Number(block[1])]);
    };
    // 起動時に分かることは、ここで調べる。残りは描くときに: ルートで描き方の変わるページと、ルートの状態がデータの
    // ページの `{{ }}`（読むかを、データの `$behavior` が決める）
    const first = plan({});
    const { source, volumes } = first.compile(true);
    const reasons = [...[source, ...volumes].flatMap((from) => unreadable(from, states)), ...undrawable(source, states), ...misplaced(blocks.filter(({ writable }) => !writable))];
    // （状態のありかが分からない理由は、描き方のほうにある）
    if (reasons.length > 0 || (source.json === null && source.src === null))
        refuse([...first.compile(false).reasons, ...reasons]);
    if (elements.every((given) => given.prepare === undefined)) {
        fill(first, !HOLE.test(source.json ?? '') && mustacheOf(load(source, [])), blocks.map(() => ''));
    }
    return {
        async render(data = {}, options = {}) {
            const texts = textsOf(blocks, data);
            return draw(options, async () => {
                const at = plan(options);
                const state = load(source, texts);
                return {
                    page: fill(at, mustacheOf(state), texts), requests: at.requests, state,
                    // volume の失敗はページを止めない（`renderToString` と同じ）
                    volumes: volumes.map((from) => {
                        try {
                            return { state: load(from, texts) };
                        }
                        catch (error) {
                            return { error };
                        }
                    }),
                };
            });
        },
        toJSON: () => ({ release: VERSION, root: save(root) }),
    };
}
/** 木を、JSON で書けるものにする。親への参照と、元の HTML の中の位置と、`treeOf` が分かるもの（要素の名前、HTML の名前空間）を除く */
function save({ parentNode: _parent, sourceCodeLocation: _at, tagName: _name, namespaceURI, childNodes, content, ...own }) {
    return {
        ...own, ...(namespaceURI !== HTML && { namespaceURI }), ...(childNodes && { childNodes: childNodes.map(save) }), ...(content && { content: save(content) }),
    };
}
/** 保存したページの木。渡したもの（import した JSON は共有される）は変えない */
function treeOf(saved) {
    if (typeof saved?.release !== 'string' || !Array.isArray(saved.root?.childNodes))
        throw new TypeError('[@wcstack/server-lite] revive() takes the parsed JSON of a page that compile() read: JSON.parse(text).');
    if (line(saved.release) !== line(VERSION)) {
        throw new Error(`[@wcstack/server-lite] the page was saved by ${saved.release} and this is ${VERSION}: save it again with the same version.`);
    }
    return (function link(n, parentNode) {
        const to = { ...n, parentNode };
        if (n.attrs)
            Object.assign(to, { tagName: n.nodeName, namespaceURI: n.namespaceURI ?? HTML });
        if (n.childNodes)
            to.childNodes = n.childNodes.map((c) => link(c, to));
        if (n.content)
            to.content = link(n.content, null);
        return to;
    })(saved.root, null);
}
function checkState(src, state) {
    if (state === null || typeof state !== 'object' || Array.isArray(state)) {
        throw new TypeError(`[@wcstack/server-lite] states["${src}"] is not an object: pass what the file exports as default.`);
    }
    if (state[Symbol.toStringTag] === 'Module') {
        throw new TypeError(`[@wcstack/server-lite] states["${src}"] is the module, not its state: import the default export (import state from "…").`);
    }
}
function refuse(reasons) {
    if (reasons.length > 0)
        throw new UnsupportedPageError(reasons);
}
const mustacheOf = (state) => state?.$behavior?.enableMustache !== false;
/** `<wcs-state>` の状態が、渡されたものに無い理由 */
function unreadable({ json, src, inline, at }, states) {
    if (inline !== null)
        return [{ message: 'an inline state: write it in a file, name it with src= and pass what it exports in "states"', line: at?.line ?? null, column: at?.column ?? null }];
    if (json !== null || src === null || Object.hasOwn(states, src))
        return [];
    return [{ message: `no state for <wcs-state src="${src}">: pass what the file exports as states["${src}"]`, line: null, column: null }];
}
/** 描画が断るメンバー（drawPage）のうち、渡された状態で分かるもの */
function undrawable({ src }, states) {
    const state = src !== null && Object.hasOwn(states, src) ? states[src] : {};
    return ['$features', '$renderedCallback'].filter((key) => state[key] !== undefined).map((key) => ({ message: `the state's ${key}`, line: null, column: null }));
}
/** 値を HTML として解析する束縛 */
function htmlBindings(n) {
    const own = (n.attrs ?? []).filter(({ name, value }) => name === 'data-wcs' && /(?:^|;)\s*(?:html|innerHTML)\s*[#:]/.test(value));
    return [
        ...own.map(({ value }) => ({ message: `<${n.nodeName} data-wcs="${value}"> needs an HTML parser, and a saved page has none: use compile()`, line: null, column: null })),
        ...(n.childNodes ?? []).flatMap(htmlBindings), ...(n.content ? htmlBindings(n.content) : []),
    ];
}
const misplaced = (blocks) => blocks.map(({ id, line, column }) => ({
    message: `the data of <script id="${id}"> cannot be written there: put it outside <template>, <svg> and elements with a binding`, line, column,
}));
/** 空の（保存したページでは、番号の書いてある）`<script type="application/json" id="…">` を集め、書き入れられるものの中身に番号を書いておく */
function openBlocks(root) {
    const blocks = [];
    (function walk(n, outside) {
        const attr = (name) => n.attrs?.find((a) => a.name === name)?.value;
        const id = attr('id');
        if (n.nodeName === 'script' && attr('type') === 'application/json' && id && n.childNodes.every((c) => c.value?.trim() === '' || HOLE.test(c.value ?? ''))) {
            // （`<svg>` の中の script は、中身を文字参照で書くので、JSON を書き入れられない）
            const writable = outside && n.namespaceURI === HTML;
            if (writable)
                n.childNodes = [{ nodeName: '#text', value: hole(blocks.length), parentNode: n }];
            blocks.push({ id, writable, line: n.sourceCodeLocation?.startLine ?? null, column: n.sourceCodeLocation?.startCol ?? null });
        }
        n.childNodes?.forEach((c) => walk(c, outside));
        if (n.content)
            walk(n.content, false);
    })(root, true);
    return blocks;
}
/** データブロックごとの JSON。渡し忘れも、ページに無い id も、黙って空のページにしない */
function textsOf(blocks, data) {
    for (const id of Object.keys(data)) {
        if (!blocks.some((block) => block.id === id)) {
            throw new TypeError(`[@wcstack/server-lite] render() was given data for "${id}", and the page has no empty <script type="application/json" id="${id}">.`);
        }
    }
    return blocks.map(({ id }) => {
        const value = Object.hasOwn(data, id) ? data[id] : undefined;
        // （Promise の JSON は `{}`: 何も無いページになる）
        const text = value instanceof Promise ? undefined : JSON.stringify(value);
        if (text === undefined)
            throw new TypeError(`[@wcstack/server-lite] render() needs the data of <script type="application/json" id="${id}">: a value JSON can hold (not a promise), as data["${id}"].`);
        return text;
    });
}

/**
 * 保存したページ（`JSON.stringify(compile(html, …))` を読み直したもの）を、もう 1 度描けるようにする。HTML の解析器も、
 * コードの解析器も読み込まない。`html:` の束縛は描くときに HTML を解析するので、そのあるページは断る。
 */
function revive(saved, options = {}) {
    return pageOf(treeOf(saved), null, options);
}

export { revive };
//# sourceMappingURL=compiled.esm.js.map
