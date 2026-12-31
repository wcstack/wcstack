// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/config-store.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * Shared configuration store helpers (`deepFreeze`, `deepClone`, `createConfigStore`)
 * used by @wcstack packages with `config`, `getConfig()`, and `setConfig()`.
 */
function deepFreeze(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
        deepFreeze(obj[key]);
    }
    return obj;
}
function deepClone(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    if (Array.isArray(obj))
        return obj.map((item) => deepClone(item));
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
/**
 * Creates a live mutable config store with cached frozen snapshot reads (`getConfig`)
 * and strict runtime option validation (`setConfig`).
 *
 * Undefined entries are ignored. Unknown options, wrong types (including `null` or
 * array/object mismatch), or unknown/non-string `tagNames` entries throw before
 * mutating any option.
 */
function createConfigStore(initial, label) {
    const _config = initial;
    let frozenConfig = null;
    const invalid = (key) => {
        throw new Error(`${label}: "${key}" is not one of its options, or not of the option's type.`);
    };
    return {
        config: _config,
        getConfig() {
            if (!frozenConfig) {
                frozenConfig = deepFreeze(deepClone(_config));
            }
            return frozenConfig;
        },
        setConfig(partialConfig) {
            const options = _config;
            const tags = _config.tagNames;
            const given = Object.entries(partialConfig).filter(([, value]) => value !== undefined);
            const givenTags = Object.entries(partialConfig.tagNames ?? {}).filter(([, tag]) => tag !== undefined);
            for (const [key, value] of given) {
                const current = options[key];
                if (!Object.hasOwn(options, key) || value === null || typeof value !== typeof current || Array.isArray(value) !== Array.isArray(current)) {
                    invalid(key);
                }
            }
            for (const [name, tag] of givenTags) {
                if (!Object.hasOwn(tags, name) || typeof tag !== "string")
                    invalid(`tagNames.${name}`);
            }
            for (const [key, value] of given) {
                if (key !== "tagNames") {
                    options[key] = value;
                }
            }
            for (const [name, tag] of givenTags)
                tags[name] = tag;
            frozenConfig = null;
        },
    };
}

const store = createConfigStore({
    tagNames: {
        route: "wcs-route",
        router: "wcs-router",
        outlet: "wcs-outlet",
        layout: "wcs-layout",
        layoutOutlet: "wcs-layout-outlet",
        link: "wcs-link",
        head: "wcs-head",
        guardHandler: "wcs-guard-handler"
    },
    enableShadowRoot: false,
    basenameFileExtensions: [".html"]
}, "[@wcstack/router] bootstrapRouter");
const config = store.config;

class GuardCancel extends Error {
    fallbackPath;
    /** guard 関数が投げた（または reject した）ときの、その中身。runGuardPhase が報告する */
    failure;
    constructor(message, fallbackPath, failure) {
        super(message);
        this.fallbackPath = fallbackPath;
        if (failure !== undefined)
            this.failure = failure;
    }
}

const builtinParamTypes = {
    "int": {
        typeName: "int",
        pattern: /^-?\d+$/,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            return parseInt(value, 10);
        }
    },
    "float": {
        typeName: "float",
        pattern: /^-?\d+(?:\.\d+)?$/,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            return parseFloat(value);
        }
    },
    "bool": {
        typeName: "bool",
        pattern: /^(true|false|0|1)$/,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            return value === "true" || value === "1";
        }
    },
    "uuid": {
        typeName: "uuid",
        pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            return value;
        }
    },
    "slug": {
        typeName: "slug",
        pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            return value;
        }
    },
    "isoDate": {
        typeName: "isoDate",
        pattern: /^\d{4}-\d{2}-\d{2}$/,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            const [year, month, day] = value.split("-").map(Number);
            const date = new Date(year, month - 1, day);
            // 元の値と一致するか確認（補正されていないか）
            if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
                return undefined;
            }
            return date;
        }
    },
    "any": {
        typeName: "any",
        // （値はデコード済み: `%0A` の改行も 1 文字として受ける。エンコードされたままだった頃は `.` が受けていた）
        pattern: /^.+$/s,
        parse(value) {
            if (!this.pattern.test(value)) {
                return undefined;
            }
            return value;
        }
    },
};

function raiseError(message, options) {
    throw new Error(`[@wcstack/router] ${message}`);
}

/**
 * searchParams の正規化（docs/router-state-contract-design.md §3.5）。
 *
 * - 読み取り形状は `Record<string, string>`。`URLSearchParams` の生ハンドルは
 *   露出しない（生ハンドルを state に入れない規範）。
 * - キー重複（`?tag=a&tag=b`）は **last-wins**。
 * - 値のデコードは `URLSearchParams` に委ねる（`+` → space を含む）。
 * - 露出オブジェクトは freeze したスナップショット（消費側の変異は loud failure）。
 */
function parseSearchParams(search) {
    const result = {};
    for (const [key, value] of new URLSearchParams(search)) {
        result[key] = value;
    }
    return Object.freeze(result);
}
/**
 * `<wcs-link to>` のクエリが今のページのクエリに含まれるか（active / aria-current の判定 — docs/seam-apps.md、
 * city-library）。`to` のクエリの各パラメータについて、今のクエリが同じ値（重複キーは同じ値の組、順序は
 * 問わない）を持てば true。今のページにある余分なパラメータは構わない。`to` にクエリが無ければ常に true。
 * 値は `URLSearchParams` でデコードして比べる（`+` と `%20` は同じ）。
 */
function queryIncludes(current, required) {
    const want = new URLSearchParams(required);
    const have = new URLSearchParams(current);
    for (const key of new Set(want.keys())) {
        const a = want.getAll(key).sort();
        const b = have.getAll(key).sort();
        if (a.length !== b.length || a.some((value, i) => value !== b[i]))
            return false;
    }
    return true;
}
/**
 * 2 つのクエリが同じパラメータを同じ値で持つか（順序は問わない — `queryIncludes` を両向きに）。`<wcs-link>` の
 * `aria-current="page"` は、`to` のクエリが今のページのクエリと等しいときだけ（docs/seam-apps.md、city-library の
 * 取り込み: `page` を省いた 1 ページ目へのリンクが、含む規則ではどのページでも現在のページだった）。
 */
function queryEquals(a, b) {
    return queryIncludes(a, b) && queryIncludes(b, a);
}
/**
 * 2 つのクエリが、名指したキーについてだけ同じ値を持つか（重複キーは同じ値の組、順序は問わない。どちらにも
 * 無いキーは等しい）。`<wcs-link query-keys>` の判定 — ページもクエリにある一覧の「すべて」のタブ
 * （`to="/notices?" query-keys="cat"`）が、どのページでも現在のタブになるように（docs/seam-apps.md、homeroom の取り込み）。
 */
function queryKeysEqual(a, b, keys) {
    const left = new URLSearchParams(a);
    const right = new URLSearchParams(b);
    return keys.every((key) => {
        const x = left.getAll(key).sort();
        const y = right.getAll(key).sort();
        return x.length === y.length && x.every((value, i) => value === y[i]);
    });
}

/**
 * guard 判定関数に渡す第 3 引数を組み立てる。
 *
 * `<wcs-router>` が commit 後に露出する観測面（params / typedParams / searchParams /
 * routeName）と同じ語彙・同じ正規化を、commit **前**の guard 相で読めるようにする。
 * guard がデータをロードしてから進入を許可する（loader）とき、ロードに要る
 * パラメータをここから取る。
 *
 * frozen スナップショット — 消費側の変異は loud failure（router 観測面と同じ規範）。
 * routeName は最深マッチルートの name（fallback 時は fallback の name、無名は ""）。
 */
function createGuardContext(matchResult) {
    return Object.freeze({
        params: Object.freeze({ ...matchResult.params }),
        typedParams: Object.freeze({ ...matchResult.typedParams }),
        searchParams: parseSearchParams(matchResult.search ?? ""),
        routeName: matchResult.routes[matchResult.routes.length - 1]?.name ?? "",
    });
}

// basenameFileExtensions ベースの正規表現をキャッシュ（config 変更時のみ再生成）。
let _cachedExtensions = null;
let _cachedExtPattern = null;
/**
 * config.basenameFileExtensions から拡張子削除用の正規表現を生成（キャッシュ付き）。
 * config 変更が検知された場合のみ再生成する。
 */
function getExtPattern() {
    const exts = config.basenameFileExtensions;
    if (exts.length === 0)
        return null;
    if (_cachedExtensions === exts && _cachedExtPattern) {
        return _cachedExtPattern;
    }
    _cachedExtensions = exts;
    _cachedExtPattern = new RegExp(`\\/[^/]+(?:${exts.map(e => e.replace(/\./g, '\\.')).join('|')})$`, 'i');
    return _cachedExtPattern;
}
// URL のパーサがパスの中でそのまま残す文字だけで、"." / ".." のセグメントも無い: もう location.pathname の形に
// なっているので、パーサを通さない（リンクが千個ある一覧は、ナビゲーションのたびにリンクごとに 2 つのパスを正規化する）
const PLAIN_PATH = /^(?!.*\/\.{1,2}(?:\/|$))[\w\-.~!$&'()*+,;=:@/%[\]|^]*$/;
/**
 * パスを、ブラウザが `location.pathname` に書く形にする: URL のパスに置けない文字はパーセントエンコードし
 * （`/café` → `/caf%C3%A9`、空白 → `%20`）、すでにあるエスケープはそのまま残す。
 *
 * アプリが渡すパス — `navigate("/café")`、`<wcs-link to="/users/€">`、`basename` 属性 — は書かれたままの文字列で、
 * URL から来るパスはエンコード済み。比べる所はどこもこの 1 つの形で比べる: 書かれたままの形で比べていたので、
 * `to="/users/€"` のリンクはそのページでも現在のページにならず、Navigation API の無い経路の `path` は読み込みの
 * ときと違う文字列になった（#694）。
 *
 * 渡すのは pathname だけ（クエリとフラグメントは呼び出し側が先に分ける）。先頭は "/" 1 つで、連続スラッシュは無い
 * こと。`?` と `#` はパスの文字として扱う。バックスラッシュのあるパスは、パーサがそれをスラッシュに読み替えるので
 * 触らない。
 */
function encodePathname(path) {
    if (PLAIN_PATH.test(path) || path.includes("\\"))
        return path;
    return new URL(path.replace(/\?/g, "%3F").replace(/#/g, "%23"), "http://localhost").pathname;
}
/**
 * URL のパスの 1 セグメントを、それが表す文字列にする（`caf%C3%A9` → `café`、`a%2Fb` → `a/b`）。
 * UTF-8 として正しくないエスケープ（`%E0%A4%A`）のあるセグメントは、そのまま返す。
 */
function decodeSegment(segment) {
    if (!segment.includes("%"))
        return segment;
    try {
        return decodeURIComponent(segment);
    }
    catch {
        return segment;
    }
}
/**
 * URL pathname を route path に正規化する。
 * - 先頭スラッシュを保証
 * - 連続スラッシュを単一化
 * - `location.pathname` の形にパーセントエンコード（encodePathname）
 * - 末尾のファイル拡張子（例: .html）をディレクトリルートとして扱う
 * - ルート以外の末尾スラッシュを除去
 */
function normalizePathname(path) {
    let p = path || "/";
    if (!p.startsWith("/"))
        p = "/" + p;
    p = encodePathname(p.replace(/\/{2,}/g, "/"));
    const extPattern = getExtPattern();
    if (extPattern) {
        p = p.replace(extPattern, "");
    }
    if (p === "")
        p = "/";
    if (p.length > 1 && p.endsWith("/"))
        p = p.slice(0, -1);
    return p;
}
/**
 * fullPath から basename を取り除いた route path を返す。
 *
 * applyRoute のマッチング入力と same-match 判定
 * （docs/router-state-contract-design.md §4.4）で共有する。same-match の比較は
 * **basename スライス後の path 同士**で行う規範 — `router.path` に格納されるのは
 * スライス後のパスであり、スライス前の fullPath と比較すると basename 運用で
 * same-match が決して成立しない。
 */
function sliceBasename(fullPath, basename) {
    let sliced = fullPath;
    if (basename !== "") {
        if (fullPath === basename) {
            sliced = "";
        }
        else if (fullPath.startsWith(basename + "/")) {
            sliced = fullPath.slice(basename.length);
        }
    }
    // when fullPath === basename (e.g. "/app"), treat it as root "/"
    return sliced === "" ? "/" : sliced;
}
/**
 * basename を正規化する。
 * - "" or "/" -> ""
 * - "/app/" -> "/app"
 * - "/app/index.html" -> "/app"
 */
function normalizeBasename(path) {
    let p = path || "";
    if (!p)
        return "";
    if (!p.startsWith("/"))
        p = "/" + p;
    // （`basename` 属性に書かれた ASCII でない文字も、URL のパスと同じ形で比べる）
    p = encodePathname(p.replace(/\/{2,}/g, "/"));
    const extPattern = getExtPattern();
    if (extPattern) {
        p = p.replace(extPattern, "");
    }
    if (p.length > 1 && p.endsWith("/"))
        p = p.slice(0, -1);
    if (p === "/")
        return "";
    return p;
}

const weights = {
    'static': 2,
    'param': 1,
    'catch-all': 0
};
/**
 * NOTE: RouteCore / Route は `static wcBindable` を**宣言しない**
 * （docs/router-state-contract-design.md §5.1 / D2）。
 *
 * `<wcs-route>` は parse 時に clone された detached コントローラであり、live DOM に
 * 入るのは placeholder コメントとスタンプされた子ノードだけ。data-wcs は live DOM
 * 上の属性走査で結線する仕組みなので、宣言しても構造的に到達不能な「果たせない
 * 約束」になる。params / typedParams / routeName の観測面は live DOM に居る
 * `<wcs-router>` に集約した（Router.wcBindable）。
 *
 * `wcs-route:params-changed` / `wcs-route:active-changed` の dispatch は存置する —
 * RouteCore は EventTarget であり、Core 直接消費（signals の正式推奨形）と
 * ユニットテストの観測面として生きている。
 */
class RouteCore extends EventTarget {
    _target;
    _parentCore = null;
    _path = '';
    _name = '';
    _isFallbackRoute = false;
    _segmentInfos = [];
    _absoluteSegmentInfos;
    _paramNames;
    _absoluteParamNames;
    _weight;
    _absoluteWeight;
    _segmentCount;
    _params = {};
    _typedParams = {};
    _active = false;
    // Guard
    _hasGuard = false;
    _guardHandler = null;
    _guardFallbackPath = '';
    _waitForSetGuardHandler = null;
    _resolveSetGuardHandler = null;
    _guardHandlerLoadFailed = false;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get parentCore() {
        return this._parentCore;
    }
    set parentCore(value) {
        this._parentCore = value;
    }
    get path() {
        return this._path;
    }
    get name() {
        return this._name;
    }
    get isFallbackRoute() {
        return this._isFallbackRoute;
    }
    get isRelative() {
        return !this._path.startsWith('/');
    }
    get segmentInfos() {
        return this._segmentInfos;
    }
    _checkParentCore(hasParentCallback, noParentCallback) {
        if (!this._isFallbackRoute) {
            if (this.isRelative && !this._parentCore) {
                raiseError(`${config.tagNames.route} is relative but has no parent route.`);
            }
            if (!this.isRelative && this._parentCore) {
                raiseError(`${config.tagNames.route} is absolute but has a parent route.`);
            }
        }
        if (this.isRelative && this._parentCore) {
            return hasParentCallback(this._parentCore);
        }
        else {
            return noParentCallback();
        }
    }
    get absolutePath() {
        return this._checkParentCore((parentCore) => {
            const parentPath = parentCore.absolutePath;
            return parentPath.endsWith('/')
                ? parentPath + this._path
                : parentPath + '/' + this._path;
        }, () => {
            return this._path;
        });
    }
    get absoluteSegmentInfos() {
        if (typeof this._absoluteSegmentInfos === 'undefined') {
            this._absoluteSegmentInfos = this._checkParentCore((parentCore) => {
                return [
                    ...parentCore.absoluteSegmentInfos,
                    ...this._segmentInfos
                ];
            }, () => {
                return [...this._segmentInfos];
            });
        }
        return this._absoluteSegmentInfos;
    }
    get params() {
        return this._params;
    }
    get typedParams() {
        return this._typedParams;
    }
    get active() {
        return this._active;
    }
    get paramNames() {
        if (typeof this._paramNames === 'undefined') {
            const names = [];
            for (const info of this._segmentInfos) {
                if (info.paramName) {
                    names.push(info.paramName);
                }
            }
            this._paramNames = names;
        }
        return this._paramNames;
    }
    get absoluteParamNames() {
        if (typeof this._absoluteParamNames === 'undefined') {
            this._absoluteParamNames = this._checkParentCore((parentCore) => {
                return [
                    ...parentCore.absoluteParamNames,
                    ...this.paramNames
                ];
            }, () => {
                return [...this.paramNames];
            });
        }
        return this._absoluteParamNames;
    }
    get weight() {
        if (typeof this._weight === 'undefined') {
            let weight = 0;
            for (const info of this._segmentInfos) {
                weight += weights[info.type];
            }
            this._weight = weight;
        }
        return this._weight;
    }
    get absoluteWeight() {
        if (typeof this._absoluteWeight === 'undefined') {
            this._absoluteWeight = this._checkParentCore((parentCore) => {
                return parentCore.absoluteWeight + this.weight;
            }, () => {
                return this.weight;
            });
        }
        return this._absoluteWeight;
    }
    get segmentCount() {
        if (typeof this._segmentCount === 'undefined') {
            let count = 0;
            for (const info of this._segmentInfos) {
                if (info.type !== 'catch-all') {
                    count++;
                }
            }
            this._segmentCount = this._path === "" ? 0 : count;
        }
        return this._segmentCount;
    }
    get absoluteSegmentCount() {
        return this._checkParentCore((parentCore) => {
            return parentCore.absoluteSegmentCount + this.segmentCount;
        }, () => {
            return this.segmentCount;
        });
    }
    parsePath(path, options = {}) {
        // 連続呼び出し時のセグメント累積を防ぐためリセット
        this._segmentInfos = [];
        this._absoluteSegmentInfos = undefined;
        this._paramNames = undefined;
        this._absoluteParamNames = undefined;
        this._weight = undefined;
        this._absoluteWeight = undefined;
        this._segmentCount = undefined;
        this._path = path;
        this._name = options.name || '';
        this._isFallbackRoute = options.isFallback || false;
        if (options.isIndex) {
            this._segmentInfos.push({
                type: 'static',
                segmentText: '',
                paramName: null,
                pattern: /^$/,
                isIndex: true
            });
        }
        const segments = path.split('/');
        for (let idx = 0; idx < segments.length; idx++) {
            const segment = segments[idx];
            // 末尾の空セグメントはスキップ（/parent/ のような場合）
            if (segment === '' && idx === segments.length - 1 && idx > 0) {
                continue;
            }
            if (segment === '*') {
                this._segmentInfos.push({
                    type: 'catch-all',
                    segmentText: segment,
                    paramName: '*',
                    // （セグメントはデコード済み: `%0A` の改行も受ける）
                    pattern: new RegExp('^(.*)$', 's')
                });
                // Catch-all: matches remaining path segments
                break; // Ignore subsequent segments
            }
            else if (segment.startsWith(':')) {
                const matchType = segment.match(/^:([^()]+)(\(([^)]+)\))?$/);
                let paramName;
                let typeName = 'any';
                if (matchType) {
                    paramName = matchType[1];
                    if (matchType[3] && Object.keys(builtinParamTypes).includes(matchType[3])) {
                        typeName = matchType[3];
                    }
                }
                else {
                    paramName = segment.substring(1);
                }
                this._segmentInfos.push({
                    type: 'param',
                    segmentText: segment,
                    paramName: paramName,
                    pattern: new RegExp('^([^\\/]+)$'),
                    paramType: typeName
                });
            }
            else if (segment !== '' || !options.isIndex) {
                // 空セグメントはindex以外の場合のみ追加（絶対パスの先頭 '' など）
                // 静的セグメントは書かれた文字そのもの: 正規表現の文字はエスケープする。そのまま正規表現にしていたので、
                // path="/v1.0" は /v1x0 に一致し、path="/c++" は SyntaxError で router ごと止まった（#694）。
                // 比べる相手はデコード済みの URL のセグメントなので（matchRoutes）、エンコードして書かれた path
                // （"/caf%C3%A9"）もデコードしておく
                this._segmentInfos.push({
                    type: 'static',
                    segmentText: segment,
                    paramName: null,
                    pattern: new RegExp(`^${decodeSegment(segment).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
                });
            }
        }
        this._hasGuard = false;
        if (options.hasGuard) {
            this._guardFallbackPath = options.guardFallback || '/';
            this.enableGuard();
        }
    }
    /**
     * guard を有効にする: guard 相がハンドラの設定を待つようにする。`guard` 属性（parsePath）と
     * `<wcs-guard-handler>`（parse）のどちらからも呼ばれる。リダイレクト先の既定は '/'。
     */
    enableGuard() {
        if (this._hasGuard)
            return;
        this._hasGuard = true;
        this._guardFallbackPath ||= '/';
        this._waitForSetGuardHandler = new Promise((resolve) => {
            this._resolveSetGuardHandler = resolve;
        });
    }
    setParams(params, typedParams) {
        const wasActive = this._active;
        this._params = params;
        this._typedParams = typedParams;
        this._active = true;
        this._target.dispatchEvent(new CustomEvent("wcs-route:params-changed", {
            detail: { params, typedParams },
            bubbles: true,
        }));
        if (!wasActive) {
            this._target.dispatchEvent(new CustomEvent("wcs-route:active-changed", {
                detail: true,
                bubbles: true,
            }));
        }
    }
    clearParams() {
        const wasActive = this._active;
        this._params = {};
        this._typedParams = {};
        this._active = false;
        if (wasActive) {
            this._target.dispatchEvent(new CustomEvent("wcs-route:active-changed", {
                detail: false,
                bubbles: true,
            }));
        }
    }
    shouldChange(newParams) {
        for (const key of this.paramNames) {
            if (this._params[key] !== newParams[key]) {
                return true;
            }
        }
        return false;
    }
    /**
     * guard 属性の有無（parsePath の options.hasGuard）。SSR の guard バリア
     * — guard 付きルートはサーバーで描かない（docs/ssr-router-design.md §2-4）—
     * がハンドラのロードを待たずに判定するために使う。
     */
    get hasGuard() {
        return this._hasGuard;
    }
    get guardHandler() {
        if (!this._guardHandler) {
            raiseError(`${config.tagNames.route} has no guardHandler.`);
        }
        return this._guardHandler;
    }
    set guardHandler(value) {
        this._guardHandler = value;
        this._resolveSetGuardHandler?.();
    }
    /**
     * Guardハンドラのロードに失敗したことを通知し、guardCheck の待ちを解除する。
     * 解除後の guardCheck は guardHandler が未設定のため fallback パスへリダイレクトする。
     */
    notifyGuardHandlerLoadFailed() {
        this._guardHandlerLoadFailed = true;
        this._resolveSetGuardHandler?.();
    }
    /**
     * guard 相（components/types.ts の GuardResult を参照）。
     * - 空でない文字列 → その絶対パスへ動的リダイレクト（`guard` 属性より優先）
     * - falsy（false / undefined / null / ""）→ `guard` 属性のパスへ
     * - オブジェクト → 許可し、ロード済みデータとして返す（runGuardPhase が集約）
     * - true → 許可（データ無し = null）
     * - 例外・reject → falsy と同じく `guard` 属性のパスへ（5.0 から。読み込めなかったガードと同じく閉じる側に倒す。
     *   それまでは遷移ごと失敗し、URL だけ変わって前の画面が残った — #1010）。報告は runGuardPhase
     */
    async guardCheck(matchResult) {
        if (this._hasGuard && this._waitForSetGuardHandler) {
            await this._waitForSetGuardHandler;
        }
        if (this._guardHandler) {
            const toPath = matchResult.path;
            const fromPath = matchResult.lastPath;
            let result;
            try {
                result = await this._guardHandler(toPath, fromPath, createGuardContext(matchResult));
            }
            catch (error) {
                throw new GuardCancel('Navigation cancelled: the guard failed.', this._guardFallbackPath, { error });
            }
            if (typeof result === 'string' && result !== '') {
                throw new GuardCancel('Navigation cancelled by guard.', result);
            }
            if (!result) {
                throw new GuardCancel('Navigation cancelled by guard.', this._guardFallbackPath);
            }
            return typeof result === 'object' ? result : null;
        }
        else if (this._hasGuard && this._guardHandlerLoadFailed) {
            // guardHandler のロードに失敗した場合は fallback パスへ
            throw new GuardCancel('Navigation cancelled: guard handler failed to load.', this._guardFallbackPath);
        }
        return null;
    }
}

function getUUID() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    // Simple UUID generator
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        const r = (Math.random() * 16) | 0, v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

function testPath(route, path, segments) {
    const params = {};
    const typedParams = {};
    let testResult = true;
    let catchAllFound = false;
    let i = 0, segIndex = 0;
    while (i < route.absoluteSegmentInfos.length) {
        const segmentInfo = route.absoluteSegmentInfos[i];
        // index属性のルートはセグメントを消費しないのでスキップ
        if (segmentInfo.isIndex) {
            i++;
            continue;
        }
        // 先頭の空セグメント（絶対パスの /）はsegmentsから除外されているのでスキップ
        if (i === 0 && segmentInfo.segmentText === '' && segmentInfo.type === 'static') {
            i++;
            continue;
        }
        const segment = segments[segIndex];
        if (segment === undefined) {
            // セグメントが足りない
            testResult = false;
            break;
        }
        let match = false;
        if (segmentInfo.type === "param") {
            const paramType = segmentInfo.paramType || 'any';
            const builtinParamType = builtinParamTypes[paramType];
            const value = builtinParamType.parse(segment);
            if (typeof value !== 'undefined') {
                if (segmentInfo.paramName) {
                    params[segmentInfo.paramName] = segment;
                    typedParams[segmentInfo.paramName] = value;
                }
                match = true;
            }
        }
        else {
            match = segmentInfo.pattern.exec(segment) !== null;
        }
        if (match) {
            if (segmentInfo.type === 'catch-all') {
                // Catch-all: match remaining segments
                const remainingSegments = segments.slice(segIndex).join('/');
                params['*'] = remainingSegments;
                typedParams['*'] = remainingSegments;
                catchAllFound = true;
                break; // No more segments to process
            }
        }
        else {
            testResult = false;
            break;
        }
        i++;
        segIndex++;
    }
    let finalResult = false;
    if (testResult) {
        if (catchAllFound) {
            // catch-all は残り全部マッチ済み
            finalResult = true;
        }
        else if (i === route.absoluteSegmentInfos.length && segIndex === segments.length) {
            // 全セグメントが消費された。
            // 末尾スラッシュ（例: /users/）は matchRoutes 側で処理済み: normalizePathname が
            // ルート以外の末尾スラッシュを除去し、matchRoutes の filter が末尾の空セグメントを
            // 落とすため、testPath に渡る segments に末尾 '' は含まれない。よってここで
            // 末尾スラッシュ用の分岐は不要（trailing-slash の結合テストは matchRoutes.test.ts 参照）。
            finalResult = true;
        }
    }
    if (finalResult) {
        return {
            path: path,
            routes: route.routes,
            params: params,
            typedParams: typedParams,
            lastPath: ""
        };
    }
    return null;
}

function _matchRoutes(routeNode, normalizedPath, segments, results) {
    const matchResult = testPath(routeNode, normalizedPath, segments);
    if (matchResult) {
        results.push(matchResult);
    }
    for (const childRoute of routeNode.routeChildNodes) {
        _matchRoutes(childRoute, normalizedPath, segments, results);
    }
}
function matchRoutes(routerNode, normalizedPath) {
    const topLevelRoutes = routerNode.routeChildNodes;
    const results = [];
    // セグメント配列を作成（先頭の/は除去せずにそのまま分割）
    // '/' => ['', ''] → filter → ['']
    // '/home' => ['', 'home']  → filter → ['home']
    // '/home/about' => ['', 'home', 'about'] → filter → ['home', 'about']
    // '' => ['']
    const rawSegments = normalizedPath.split('/');
    // 先頭の空セグメント（絶対パスの/）と末尾の空セグメント（/で終わるパス）を除去
    // 残ったセグメントは、分けた後でパーセントデコードする: ルートの静的セグメントとも、パラメータの値とも、
    // セグメントが表す文字列で比べる（`/caf%C3%A9` は path="/café" に一致し、`/users/%E2%82%AC` の id は "€"）。
    // エンコードされたスラッシュ（`%2F`）はセグメントを分けず、値の中の "/" になる（#694）
    const segments = rawSegments.filter((s, i) => {
        if (i === 0 && s === '')
            return false; // 先頭の空セグメントをスキップ
        if (i === rawSegments.length - 1 && s === '' && rawSegments.length > 1)
            return false; // 末尾の空セグメントをスキップ
        return true;
    }).map(decodeSegment);
    for (const route of topLevelRoutes) {
        _matchRoutes(route, normalizedPath, segments, results);
    }
    results.sort((a, b) => {
        const lastRouteA = a.routes.at(-1);
        const lastRouteB = b.routes.at(-1);
        const diffSegmentCount = lastRouteA.absoluteSegmentCount - lastRouteB.absoluteSegmentCount;
        if (diffSegmentCount !== 0) {
            return -diffSegmentCount;
        }
        const diffWeight = lastRouteA.absoluteWeight - lastRouteB.absoluteWeight;
        if (diffWeight !== 0) {
            return -diffWeight;
        }
        const diffIndex = lastRouteA.childIndex - lastRouteB.childIndex;
        return diffIndex;
    });
    if (results.length > 0) {
        return results[0];
    }
    return null;
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/input-attribute.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// 属性へ反映する wc-bindable 入力の producer 側（SPEC-extensions § Producer guidance for inputs の P1〜P3）。
// 入力の setter は属性をこの 2 関数で書く。それで次が揃う:
//   - `undefined` は「値が無い」（P1）: 属性を、この関数で最初に書く前の状態 — マークアップに書かれた値、
//     無ければ属性なし（= その入力の文書化した既定値）— へ戻す。applier プロファイルを宣言する binder は
//     値の後の `undefined` を書き（A2）、React 19 も書き、直接の代入でも届く。
//   - `null` はクリア（P2）: 属性なし、つまり文書化した既定値。
//   - どちらも文字列 "undefined" / "null" として属性に入らない。
//
// 「最初に書く前」は、その最初の書き込みのときに読む（遅延）。upgrade 前に代入されたプロパティは
// connectedCallback の upgradeProperties() が通し直すので、そのときにはパーサが書いた属性が揃っている。
// 要素自身が setter を通さずに書いた属性は、最初の書き込みより前なら「最初の状態」に含まれる。
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/input-attribute.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/inputAttribute.ts). Those copies are generated — do not edit them.
const initialAttributes = new WeakMap();
/** The attribute as it stood before the first write through these helpers. */
function initialAttribute(el, name) {
    let byName = initialAttributes.get(el);
    if (byName === undefined) {
        byName = new Map();
        initialAttributes.set(el, byName);
    }
    if (!byName.has(name))
        byName.set(name, el.getAttribute(name));
    return byName.get(name);
}
function writeAttribute(el, name, value) {
    if (value === null)
        el.removeAttribute(name);
    else
        el.setAttribute(name, value);
}
/**
 * A value attribute. `value` is written as `String(value)`; `null` removes the attribute;
 * `undefined` restores the attribute the element started with.
 */
function reflectAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value === null ? null : String(value));
}
/**
 * A boolean attribute, present while `value` is truthy (`null` and `false` remove it);
 * `undefined` restores the attribute the element started with.
 */
function reflectBooleanAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value ? "" : null);
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/string-elements.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * HTMLElement for an element that shows nothing itself (`<wcs-fetch>`): attributes, events, and the elements it holds. A
 * selector is one tag name. What is not here throws, and so is seen.
 *
 * It is no EventTarget: Node's takes only its own events, and while @wcstack/server renders in the same process the
 * global `CustomEvent` is its window's.
 */
class StringElement {
    localName = "";
    isConnected = false;
    parentNode = null;
    childNodes = [];
    ownerDocument = null;
    customElementRegistry = {
        get: () => this.constructor,
        upgrade: () => { },
        whenDefined: () => Promise.resolve(this.constructor),
    };
    #attributes = new Map();
    #listeners = new Map();
    addEventListener(type, call, options = false) {
        const { capture = false, once = false } = typeof options === "boolean" ? { capture: options } : options;
        const list = this.#listeners.get(type) ?? [];
        if (call === null || list.some((l) => l.call === call && l.capture === capture))
            return;
        this.#listeners.set(type, [...list, { call, capture, once }]);
    }
    removeEventListener(type, call, options = false) {
        const capture = typeof options === "boolean" ? options : options.capture ?? false;
        this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((l) => l.call !== call || l.capture !== capture));
    }
    /** At the element itself: no event of these elements is listened to further up. A listener that throws stops no other. */
    dispatchEvent(event) {
        for (const key of ["target", "currentTarget"])
            Object.defineProperty(event, key, { value: this, configurable: true });
        const list = this.#listeners.get(event.type) ?? [];
        for (const { call, capture, once } of [...list.filter((l) => l.capture), ...list.filter((l) => !l.capture)]) {
            if (once)
                this.removeEventListener(event.type, call, capture);
            try {
                if (typeof call === "function")
                    call.call(this, event);
                else
                    call.handleEvent(event);
            }
            catch (error) {
                console.error(error);
            }
        }
        return !event.defaultPrevented;
    }
    /** Puts the element in its page, not connected yet. */
    $place(localName, attributes, parent, document) {
        this.localName = localName;
        for (const [name, value] of attributes)
            this.#attributes.set(name, value);
        this.parentNode = parent;
        this.ownerDocument = document;
    }
    /** As the upgrade of an element of the page does. */
    $connect() {
        this.isConnected = true;
        for (const [name, value] of [...this.#attributes])
            this.#changed(name, null, value);
        this.connectedCallback?.();
    }
    $disconnect() {
        this.isConnected = false;
        this.disconnectedCallback?.();
    }
    #changed(name, before, value) {
        if (!this.constructor.observedAttributes?.includes(name))
            return;
        this.attributeChangedCallback?.(name, before, value);
    }
    get attributes() {
        return Array.from(this.#attributes, ([name, value]) => ({ name, value }));
    }
    getAttribute(name) {
        return this.#attributes.get(name.toLowerCase()) ?? null;
    }
    hasAttribute(name) {
        return this.#attributes.has(name.toLowerCase());
    }
    setAttribute(name, value) {
        const key = name.toLowerCase();
        const before = this.getAttribute(key);
        this.#attributes.set(key, String(value));
        this.#changed(key, before, String(value));
    }
    removeAttribute(name) {
        const key = name.toLowerCase();
        const before = this.getAttribute(key);
        if (this.#attributes.delete(key))
            this.#changed(key, before, null);
    }
    /** `style.display`, which is all these elements write. */
    get style() {
        const el = this;
        return {
            get display() {
                return /(?:^|;)\s*display\s*:\s*([^;]*)/.exec(el.getAttribute("style") ?? "")?.[1].trim() ?? "";
            },
            set display(value) {
                const rest = (el.getAttribute("style") ?? "").split(";").map((d) => d.trim()).filter((d) => d !== "" && !/^display\s*:/.test(d));
                el.setAttribute("style", [...rest, `display: ${value}`].map((d) => `${d};`).join(" "));
            },
        };
    }
    get classList() {
        return {
            toggle: (name, on) => {
                const names = new Set((this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));
                if (names.has(name) === on)
                    return;
                if (on)
                    names.add(name);
                else
                    names.delete(name);
                this.setAttribute("class", [...names].join(" "));
            },
        };
    }
    get children() {
        return this.childNodes.filter((n) => typeof n !== "string");
    }
    get textContent() {
        return this.childNodes.map((n) => (typeof n === "string" ? n : n.textContent)).join("");
    }
    querySelectorAll(tag) {
        return this.children.flatMap((el) => [...(el.localName === tag ? [el] : []), ...el.querySelectorAll(tag)]);
    }
    querySelector(tag) {
        return this.querySelectorAll(tag)[0] ?? null;
    }
    contains(node) {
        return node === this || this.children.some((el) => el.contains(node));
    }
    attachShadow() { }
    /** What a console shows of it. */
    [Symbol.for("nodejs.util.inspect.custom")]() {
        return `<${this.localName}${this.attributes.map((a) => ` ${a.name}="${a.value}"`).join("")}>`;
    }
}

/** What `<wcs-router>` declares: its class takes it, and so does the element drawn without a DOM (server-lite.ts). */
const routerBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
        { name: "navigateUrl", event: "wcs-router:navigate-url-changed", semantics: "state" },
        { name: "replaceUrl", event: "wcs-router:replace-url-changed", semantics: "state" },
        { name: "path", event: "wcs-router:path-changed", semantics: "state" },
        // 観測面（docs/router-state-contract-design.md §3.1）— output-only
        // （properties のみ・inputs に無い）。state 側の既存規範により authority は
        // element（attach 時に要素の現在値を読む）となり、state→element 書き込みは
        // 恒久ブロックされる。params-changed の detail は { params, typedParams }
        // なので、両プロパティとも getter で分派する。
        { name: "params", event: "wcs-router:params-changed", semantics: "state",
            getter: (e) => e.detail.params },
        { name: "typedParams", event: "wcs-router:params-changed", semantics: "state",
            getter: (e) => e.detail.typedParams },
        { name: "searchParams", event: "wcs-router:search-changed", semantics: "state" },
        { name: "routeName", event: "wcs-router:route-name-changed", semantics: "state" },
        // guard 関数がオブジェクトを返したナビゲーションのロード済みデータ（loader）。
        // output-only。データ無しのナビゲーションでは null に戻る
        { name: "data", event: "wcs-router:data-changed", semantics: "state" },
        // leaveHold が止めているナビゲーションの行き先（navigate() が受ける形 — basename の下のパスとクエリと
        // フラグメント）。止めていなければ null。output-only。ページはこれで自分のダイアログを出す（§5.28）
        { name: "leaving", event: "wcs-router:leaving-changed", semantics: "state" },
    ],
    // `navigateUrl` は observable output であると同時に settable な書き込み面でもある
    // （setter が navigate() を起動し、完了後に自分で null へ戻す）。properties にだけ
    // 宣言すると binding core は output-only とみなし、state → element の書き込みを
    // 抑止するため、state 経由のプログラム遷移が成立しなくなる。`path` は setter が
    // navigate せず内部値の反映だけなので、意図的に output のままにしている。
    inputs: [
        { name: "basename", attribute: "basename" },
        { name: "navigateUrl" },
        { name: "replaceUrl" },
        { name: "leaveConfirm", attribute: "leave-confirm" },
        { name: "leaveHold", attribute: "leave-hold" },
    ],
    commands: [
        { name: "navigate", async: true },
        { name: "replace", async: true },
        // leaving への答え: 止めたナビゲーションをそのまま行う / 捨てる
        { name: "proceed", async: true },
        { name: "stay" },
    ],
};
/** `leaveConfirm = true` で聞く文言（ページの言語で聞くなら文字列を束ねる） */
const DEFAULT_LEAVE_CONFIRM = "Leave this page? Changes you made may not be saved.";

function splitUrlTarget(to) {
    let rest = to;
    let hash = "";
    const hashIndex = rest.indexOf("#");
    if (hashIndex >= 0) {
        hash = rest.slice(hashIndex);
        rest = rest.slice(0, hashIndex);
    }
    let search = "";
    const searchIndex = rest.indexOf("?");
    if (searchIndex >= 0) {
        search = rest.slice(searchIndex);
        rest = rest.slice(0, searchIndex);
    }
    return { pathname: rest, search, hash };
}
/**
 * URL 再結合時の search。`?` 単独は「クエリの全消去」の合図なので "" にする。
 */
function effectiveSearch(search) {
    return search === "?" ? "" : search;
}

/**
 * SSR ハイドレーションマーカー（docs/ssr-router-design.md §3.3 / §4）。
 *
 * サーバー（_renderForSsr）が書き、クライアント（_hydrateFromSsr / Link の採用）が
 * 読む。キーは route の absolutePath — placeholder の UUID はパースごとに再生成され
 * サーバーとクライアントで一致しないため、同一 template から決定的に導ける
 * absolutePath だけが突合キーになれる（親と同じになるときの区別は routeKey）。
 */
/** サーバー描画済み outlet の目印（要素属性） */
const SSR_OUTLET_ATTR = 'data-wcs-ssr';
/** Link がサーバーで生成した anchor の目印（要素属性）。クライアントが採用して外す */
const SSR_LINK_ATTR = 'data-wcs-ssr-link';
/** route placeholder コメントの安定キー形式（`@@wcs-route-ph:<key>`） */
const ROUTE_PH_PREFIX = '@@wcs-route-ph:';
/** 表示中ルート内容の開始マーカー（`@@wcs-route-start:<key>`） */
const ROUTE_START_PREFIX = '@@wcs-route-start:';
/** 表示中ルート内容の終了マーカー（`@@wcs-route-end:<key>`） */
const ROUTE_END_PREFIX = '@@wcs-route-end:';
/**
 * マーカーに書く、ルートのキー: absolutePath。`/` の下の index ルートだけは親と同じパスになるので、
 * 親のキーに `/` を足して分ける（`/` と `//`。パスには現れない形）。
 */
function routeKey(route) {
    const parent = route.routeParentNode;
    return parent !== null && parent.absolutePath === route.absolutePath ? `${routeKey(parent)}/` : route.absolutePath;
}

var version = "5.5.0";
var pkg = {
	version: version};

const VERSION = pkg.version;

const TAGS = config.tagNames;
/** Link's MIRRORED_ATTRIBUTES. */
const MIRRORED = ["title", "rel", "target", "download", "hreflang", "lang", "dir"];
const attr = (n, name) => n.attrs.find((a) => a.name === name)?.value ?? null;
const has = (n, name) => attr(n, name) !== null;
const escape = (value) => value.replace(/&/g, "&amp;").replace(/\u00a0/g, "&nbsp;").replace(/"/g, "&quot;");
const open = (n, more = "") => `<${n.tagName}${n.attrs.map((a) => ` ${a.name}="${escape(a.value)}"`).join("")}${more}>`;
/** The elements of `tag` in `n`, a template's content aside. */
function all(n, tag, found = []) {
    for (const c of n.childNodes ?? []) {
        if (c.tagName === tag)
            found.push(c);
        all(c, tag, found);
    }
    return found;
}
const EMPTY = Object.freeze({});
const START = { path: "", params: EMPTY, typedParams: EMPTY, searchParams: EMPTY, routeName: "", data: null };
/** The routes of a router's template, as Router's parse() makes them. */
function routesOf(template) {
    const top = [];
    const byNode = new Map();
    let fallback = null;
    const walk = (n, parent) => {
        let before = null;
        for (const c of n.childNodes) {
            if (c.tagName === undefined || c.tagName === "template")
                continue;
            if (c.tagName === TAGS.guardHandler) {
                (parent ?? before)?.core.enableGuard();
                continue;
            }
            if (c.tagName !== TAGS.route) {
                walk(c, parent);
                continue;
            }
            const path = attr(c, "path");
            const isIndex = path === null && has(c, "index");
            const isFallback = path === null && !isIndex && has(c, "fallback");
            if (path === null && !isIndex && !isFallback)
                throw new Error(`a <${TAGS.route}> without path, index or fallback`);
            if (isFallback && (parent !== null || fallback !== null))
                throw new Error(`a fallback <${TAGS.route}> in a route, or a second one`);
            const core = new RouteCore();
            core.parentCore = parent?.core ?? null;
            core.parsePath(path ?? "", { isIndex, isFallback, hasGuard: has(c, "guard"), guardFallback: attr(c, "guard"), name: attr(c, "name") ?? "" });
            const siblings = parent?.routeChildNodes ?? top;
            const route = {
                core, routes: [], routeParentNode: parent, routeChildNodes: [], childIndex: siblings.length,
                absolutePath: core.absolutePath, absoluteSegmentInfos: core.absoluteSegmentInfos,
                absoluteSegmentCount: core.absoluteSegmentCount, absoluteWeight: core.absoluteWeight,
            };
            route.routes = [...(parent?.routes ?? []), route];
            if (isFallback)
                fallback = route;
            siblings.push(route);
            byNode.set(c, route);
            before = route;
            walk(c, route);
        }
    };
    walk(template.content, null);
    return { top, byNode, fallback };
}
/** What a page holds is the same for every request: read once. */
const known = new WeakMap();
function read(page) {
    const before = known.get(page);
    if (before !== undefined)
        return before;
    const routers = all(page, TAGS.router);
    if (routers.length > 1)
        throw new Error(`a second <${TAGS.router}>`);
    let found = null;
    if (routers.length === 1) {
        const router = routers[0];
        const siblings = router.parentNode.childNodes;
        const next = siblings.slice(siblings.indexOf(router) + 1).find((c) => c.tagName !== undefined);
        // (without enable-ssr the router starts in the browser alone)
        const starts = has(router, "enable-ssr");
        const template = all(router, "template")[0] ?? null;
        if (starts && template === null)
            throw new Error(`a <${TAGS.router}> without a <template>`);
        found = { router, template, outlet: starts && next?.tagName === TAGS.outlet ? next : null, routes: starts ? routesOf(template) : null };
    }
    known.set(page, found);
    return found;
}
function prepare(page, { url, baseHref }) {
    const found = read(page);
    if (found === null)
        return { key: "", reading: null, request: null };
    if (url === null)
        throw new Error(`a <${TAGS.router}>, and no "url" option to choose its route by`);
    if (found.routes === null)
        return { key: "client", reading: { ...found, basename: "", shown: null }, request: START };
    const basename = normalizeBasename(attr(found.router, "basename") || new URL(baseHref ?? "/", url).pathname.replace(/^\/$/, ""));
    const path = sliceBasename(normalizePathname(url.pathname), basename);
    const { top, fallback } = found.routes;
    const match = matchRoutes({ routeChildNodes: top }, path);
    const shown = match?.routes ?? (fallback === null ? [] : [fallback]);
    if (shown.length === 0)
        throw new Error(`no route of the <${TAGS.router}> for the path "${path}", and no fallback`);
    const reading = (routes) => ({ ...found, basename, shown: routes });
    if (shown.some((r) => r.core.hasGuard))
        return { key: JSON.stringify([basename]), reading: reading(null), request: START };
    return {
        // (a route and its index child have one path: the places tell them apart)
        key: JSON.stringify([basename, ...shown.map((r) => [...found.routes.byNode.values()].indexOf(r))]),
        reading: reading(new Set(shown)),
        request: {
            path, data: null, routeName: shown[shown.length - 1].core.name, searchParams: parseSearchParams(url.search),
            params: Object.freeze({ ...match?.params }), typedParams: Object.freeze({ ...match?.typedParams }),
        },
    };
}
/** `<wcs-router>` for its bindings: the route is chosen already, and it goes nowhere else. */
class LiteRouter extends StringElement {
    render;
    static wcBindable = routerBindable;
    path;
    params;
    typedParams;
    searchParams;
    routeName;
    data;
    leaving = null;
    constructor(render) {
        super();
        this.render = render;
        Object.assign(this, render.request);
    }
    needsDom(what) {
        this.render.refuse(new Error(`[@wcstack/router] ${what} during the render, and the page was drawn for the route of its url: render it with @wcstack/server and renderer: "dom", or go there in the browser (redirect on the server).`));
    }
    get navigateUrl() {
        return null;
    }
    set navigateUrl(value) {
        if (value)
            this.needsDom(`navigateUrl became "${value}"`);
    }
    get replaceUrl() {
        return null;
    }
    set replaceUrl(value) {
        if (value)
            this.needsDom(`replaceUrl became "${value}"`);
    }
    get basename() {
        return this.getAttribute("basename") ?? "";
    }
    set basename(value) {
        if (value != null)
            this.needsDom("basename was bound");
    }
    // (as Router's: they do nothing here, and the attribute is in the page)
    get leaveConfirm() {
        return this.getAttribute("leave-confirm") || null;
    }
    set leaveConfirm(value) {
        reflectAttribute(this, "leave-confirm", value === true ? DEFAULT_LEAVE_CONFIRM : value === false ? null : value);
    }
    get leaveHold() {
        return this.hasAttribute("leave-hold");
    }
    set leaveHold(value) {
        reflectBooleanAttribute(this, "leave-hold", value);
    }
    navigate() {
        this.needsDom("navigate() was called");
    }
    replace() {
        this.needsDom("replace() was called");
    }
    // (nothing is held)
    proceed() { }
    stay() { }
}
/** The router's content: its template's, with the routes of the url. */
function fill(drawing, reading) {
    drawing.contents(reading.template);
}
function drawRouter(n, drawing, reading) {
    drawing.live(n, (render) => new LiteRouter(render), { content: () => drawing.contents(n) });
    if (reading.routes === null || reading.outlet !== null)
        return;
    // (the router puts its outlet right after itself)
    drawing.html(reading.shown ? `<${TAGS.outlet} ${SSR_OUTLET_ATTR}="">` : `<${TAGS.outlet}>`);
    fill(drawing, reading);
    drawing.html(`</${TAGS.outlet}>`);
}
function drawOutlet(n, drawing, reading) {
    if (has(n, "enable-shadow-root"))
        drawing.refuse(`a <${TAGS.outlet}> in a shadow root`);
    const mine = reading !== null && n === reading.outlet;
    drawing.html(open(n, mine && reading.shown ? ` ${SSR_OUTLET_ATTR}=""` : ""));
    drawing.contents(n);
    if (mine)
        fill(drawing, reading);
    drawing.html(`</${TAGS.outlet}>`);
}
function drawRoute(n, drawing, reading) {
    const route = drawing.inPage ? reading?.routes?.byNode.get(n) : undefined;
    if (route === undefined)
        return drawing.refuse(`a <${TAGS.route}> that is not in a router's <template>`);
    if (reading.shown === null) {
        // (its placeholder, which the client does not take over)
        drawing.html(() => `<!--@@route:${getUUID()}-->`);
        return;
    }
    drawing.html(`<!--${ROUTE_PH_PREFIX}${routeKey(route)}-->`);
    if (!reading.shown.has(route))
        return;
    drawing.html(`<!--${ROUTE_START_PREFIX}${routeKey(route)}-->`);
    drawing.contents(n);
    drawing.html(`<!--${ROUTE_END_PREFIX}${routeKey(route)}-->`);
}
/** A copy of a layout's template, with what the slots take in their places. */
function filled(template, places) {
    const copy = (n, parentNode) => {
        if (n.tagName === "slot") {
            const put = places.get(attr(n, "name") ?? "");
            if (put !== undefined)
                return put;
        }
        const to = { ...n, parentNode };
        // (a template's content is another tree: its slots are not the layout's)
        if (n.childNodes)
            to.childNodes = n.childNodes.flatMap((c) => copy(c, to));
        return [to];
    };
    const to = { ...template.content };
    to.childNodes = template.content.childNodes.flatMap((c) => copy(c, to));
    return to;
}
function drawLayout(n, drawing) {
    if (has(n, "src"))
        drawing.refuse(`a <${TAGS.layout} src>`);
    if (has(n, "enable-shadow-root"))
        drawing.refuse(`a <${TAGS.layout}> in a shadow root`);
    const id = attr(n, "layout");
    const template = id ? all(drawing.page, "template").find((t) => attr(t, "id") === id) : undefined;
    if (template === undefined)
        return drawing.refuse(`a <${TAGS.layout}> whose template is not in the page`);
    const names = all(template.content, "slot").map((s) => attr(s, "name") ?? "");
    if (new Set(names).size !== names.length)
        drawing.refuse(`a layout with two slots of one name`);
    if (!names.includes(""))
        drawing.refuse("a layout without a default <slot>");
    const places = new Map([["", []]]);
    for (const c of n.childNodes) {
        const slot = (c.tagName !== undefined && attr(c, "slot")) || "";
        const name = names.includes(slot) ? slot : "";
        if (!places.has(name))
            places.set(name, []);
        places.get(name).push(c);
    }
    drawing.html(`<${TAGS.layoutOutlet} name="${escape(attr(n, "name") ?? "")}">`);
    drawing.contents(filled(template, places));
    drawing.html(`</${TAGS.layoutOutlet}>`);
}
/** The `<a>` of a link in this page, or null when `to` is no url (Link says so and draws nothing). */
function anchor(host, url, basename) {
    const to = host.get("to") ?? "";
    const target = splitUrlTarget(to);
    const here = normalizePathname(url.pathname);
    let href = null;
    let path = "/";
    if (to.startsWith("/") || to.startsWith("?")) {
        const inside = normalizePathname(target.pathname);
        // (Link's _joinInternalPath; a query alone is of this page)
        const joined = target.pathname === "" ? url.pathname : basename && inside === "/" ? `${basename}/` : basename + inside;
        href = joined + effectiveSearch(target.search) + target.hash;
        path = normalizePathname(joined);
    }
    else if (to !== "") {
        if (!URL.canParse(to)) {
            console.error(new Error(`[@wcstack/router] [${TAGS.link}] Invalid URL in 'to' attribute: ${to}`));
            return null;
        }
        href = new URL(to).href;
        path = normalizePathname(target.pathname);
    }
    // Link's _updateActiveState
    const wanted = effectiveSearch(target.search);
    const keys = (host.get("query-keys") ?? "").split(/[\s,]+/).filter((key) => key !== "");
    const prefix = host.get("match") === "prefix";
    const same = to !== "" && here === path;
    const below = to !== "" && prefix && here.startsWith(`${path}/`);
    const exact = same && ((target.search === "" && keys.length === 0) || queryEquals(url.search, wanted));
    const within = !exact && (same || below) && (keys.length > 0 ? queryKeysEqual(url.search, wanted, keys) : prefix && queryIncludes(url.search, wanted));
    let html = "<a";
    const write = (name, value) => {
        html += ` ${name}="${escape(value)}"`;
    };
    if (href !== null)
        write("href", href);
    for (const [name, value] of host.attributes)
        if (name.startsWith("aria-") || MIRRORED.includes(name))
            write(name, value);
    if (exact || within) {
        write("class", "active");
        write("aria-current", host.get("current") || (exact ? "page" : "true"));
    }
    write(SSR_LINK_ATTR, "");
    return `${html}>`;
}
function drawLink(n, drawing, reading) {
    if (reading === null)
        return drawing.refuse(`a <${TAGS.link}> in a page without a <${TAGS.router}>`);
    const { basename } = reading;
    drawing.host(n, {
        inputs: { to: "to" },
        attributes: ["to", "match", "query-keys", "current", ...MIRRORED],
        after(host, inner, { url }) {
            const a = anchor(host, url, basename);
            return a === null ? null : `${a}${inner()}</a>`;
        },
    });
}
/** The elements of @wcstack/router, for `renderToString({ url, elements })` of @wcstack/server-lite and @wcstack/server. */
const routerElements = {
    protocol: "wcstack-string-elements",
    package: "@wcstack/router",
    release: VERSION,
    tagNames: Object.values(TAGS),
    prepare,
    draw(n, drawing, given) {
        const reading = given;
        switch (n.tagName) {
            case TAGS.router:
                return drawRouter(n, drawing, reading);
            case TAGS.outlet:
                return drawOutlet(n, drawing, reading);
            case TAGS.route:
                return drawRoute(n, drawing, reading);
            case TAGS.layout:
                return drawLayout(n, drawing);
            case TAGS.link:
                return drawLink(n, drawing, reading);
            case TAGS.guardHandler:
                // (taken out of its route as the router reads it)
                return;
            default:
                // <wcs-head>: its markup stays in the route, where the client reads it
                drawing.html(open(n));
                drawing.contents(n);
                drawing.html(`</${n.tagName}>`);
        }
    },
    // (dist/index.esm.js, evaluated where the page's HTMLElement is)
    async bootstrap() {
        (await import('./index.esm.js')).bootstrapRouter();
    },
};

export { routerElements };
//# sourceMappingURL=server-lite.js.map
