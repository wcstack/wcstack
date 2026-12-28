const _config = {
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
};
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
    // basenameFileExtensions is an array: clone it as one, or getConfig() would hand out
    // { "0": ".html" }, which for…of cannot iterate. deepFreeze freezes it like any object.
    if (Array.isArray(obj))
        return obj.map((item) => deepClone(item));
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
let frozenConfig = null;
// 後方互換のため config もエクスポート（読み取り専用として使用）
const config = _config;
function getConfig() {
    if (!frozenConfig) {
        frozenConfig = deepFreeze(deepClone(_config));
    }
    return frozenConfig;
}
/** A misspelt option would otherwise do nothing: `bootstrapRouter` refuses it. */
function invalid(key) {
    throw new Error(`[@wcstack/router] bootstrapRouter: "${key}" is not one of its options, or not of the option's type.`);
}
/**
 * Applies the options given; an undefined value is left out. An option this package does not
 * have, a value of another type than its default (null, or an array for an object, included) or
 * a tag name it does not define throws, and then nothing is applied.
 */
function setConfig(partialConfig) {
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
}

var name = "@wcstack/router";
var version = "5.2.1";
var pkg = {
	name: name,
	version: version};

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

function raiseError(message, options) {
    if (options && 'cause' in options) {
        throw new Error(`[@wcstack/router] ${message}`, { cause: options.cause });
    }
    throw new Error(`[@wcstack/router] ${message}`);
}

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
 * Record の shallow 比較。params の変化判定（§3.3: 文字列値の shallow 比較）と
 * searchParams の変化判定（§3.5: キーをソートした pair 列の比較 = 順序非依存）に
 * 共通で使う。
 */
function shallowEqualRecords(a, b) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length)
        return false;
    for (const key of aKeys) {
        if (!Object.prototype.hasOwnProperty.call(b, key))
            return false;
        if (a[key] !== b[key])
            return false;
    }
    return true;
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

// NOTE: `static wcBindable` は宣言しない — RouteCore.ts 冒頭の NOTE を参照
// （docs/router-state-contract-design.md §5.1 / D2）。
class Route extends HTMLElement {
    _core;
    _routeParentNode = null;
    _routeChildNodes = [];
    _routerNode = null;
    _uuid = getUUID();
    _placeHolder = document.createComment(`@@route:${this._uuid}`);
    _childNodeArray;
    _endMarker;
    /** 隠している間の内容（IRoute.held） */
    held = null;
    _childIndex = 0;
    _initialized = false;
    _routes;
    constructor() {
        super();
        this._core = new RouteCore(this);
    }
    // Shell-only properties
    get routeParentNode() {
        return this._routeParentNode;
    }
    get routeChildNodes() {
        return this._routeChildNodes;
    }
    get routerNode() {
        if (!this._routerNode) {
            raiseError(`${config.tagNames.route} has no routerNode.`);
        }
        return this._routerNode;
    }
    get uuid() {
        return this._uuid;
    }
    get placeHolder() {
        return this._placeHolder;
    }
    /** ルートの内容の終わり（IRoute.endMarker。文面は SSR の終了マーカーと同じ） */
    get endMarker() {
        if (typeof this._endMarker === 'undefined') {
            this._endMarker = document.createComment(`${ROUTE_END_PREFIX}${routeKey(this)}`);
        }
        return this._endMarker;
    }
    get childNodeArray() {
        if (typeof this._childNodeArray === 'undefined') {
            this._childNodeArray = Array.from(this.childNodes);
        }
        return this._childNodeArray;
    }
    /**
     * SSR ハイドレーションの採用（docs/ssr-router-design.md §4）。
     * サーバー描画済みの DOM ノード列をこのルートの内容として引き取る。
     * 以後の hideRoute / showRoute は採用ノードに対して従来どおり動く。
     * template 由来の fresh クローン（自身の childNodes）は不要になるため破棄する。
     * `endMarker`（サーバーの終了マーカー）は、以後このルートの範囲の終わりになる。
     */
    adoptChildNodes(nodes, endMarker) {
        this._childNodeArray = [...nodes];
        if (endMarker) {
            this._endMarker = endMarker;
        }
        while (this.firstChild) {
            this.removeChild(this.firstChild);
        }
    }
    get routes() {
        // matchRoutes / testPath のホットパスで再帰的に呼ばれるため遅延キャッシュする。
        // initialize 後は routeParentNode が固定されるためキャッシュしても安全。
        if (typeof this._routes === 'undefined') {
            this._routes = this.routeParentNode
                ? this.routeParentNode.routes.concat(this)
                : [this];
        }
        return this._routes;
    }
    get childIndex() {
        return this._childIndex;
    }
    // Core delegates
    get path() {
        return this._core.path;
    }
    get name() {
        return this._core.name;
    }
    get isRelative() {
        return this._core.isRelative;
    }
    get absolutePath() {
        return this._core.absolutePath;
    }
    get segmentInfos() {
        return this._core.segmentInfos;
    }
    get absoluteSegmentInfos() {
        return this._core.absoluteSegmentInfos;
    }
    get params() {
        return this._core.params;
    }
    get typedParams() {
        return this._core.typedParams;
    }
    get paramNames() {
        return this._core.paramNames;
    }
    get absoluteParamNames() {
        return this._core.absoluteParamNames;
    }
    get weight() {
        return this._core.weight;
    }
    get absoluteWeight() {
        return this._core.absoluteWeight;
    }
    get segmentCount() {
        return this._core.segmentCount;
    }
    get absoluteSegmentCount() {
        return this._core.absoluteSegmentCount;
    }
    get fullpath() {
        return this.absolutePath;
    }
    get hasGuard() {
        return this._core.hasGuard;
    }
    get guardHandler() {
        return this._core.guardHandler;
    }
    set guardHandler(value) {
        this._core.guardHandler = value;
    }
    setParams(params, typedParams) {
        this._core.setParams(params, typedParams);
    }
    clearParams() {
        this._core.clearParams();
    }
    shouldChange(newParams) {
        return this._core.shouldChange(newParams);
    }
    async guardCheck(matchResult) {
        return this._core.guardCheck(matchResult);
    }
    notifyGuardHandlerLoadFailed() {
        this._core.notifyGuardHandlerLoadFailed();
    }
    enableGuard() {
        this._core.enableGuard();
    }
    /**
     * Shell（Route）の routeParentNode を辿って祖先関係を判定する。
     *
     * 責務の分担:
     * - Route（このクラス）は DOM ツリー上の親子関係（routeParentNode）を管理する。
     * - RouteCore はパスやパラメータといった論理的な親子関係（parentCore）を管理する。
     * DOM ツリーは Shell 層、論理ツリーは Core 層という分離のため、両者を独立に保持する。
     */
    testAncestorNode(ancestorNode) {
        let currentNode = this._routeParentNode;
        while (currentNode) {
            if (currentNode === ancestorNode) {
                return true;
            }
            currentNode = currentNode.routeParentNode;
        }
        return false;
    }
    initialize(routerNode, routeParentNode) {
        if (this._initialized) {
            return;
        }
        this._initialized = true;
        // 属性からパス情報を読み取り
        let path;
        let isIndex = false;
        let isFallback = false;
        if (this.hasAttribute('path')) {
            path = this.getAttribute('path') || '';
        }
        else if (this.hasAttribute('index')) {
            path = '';
            isIndex = true;
        }
        else if (this.hasAttribute('fallback')) {
            path = '';
            isFallback = true;
        }
        else {
            raiseError(`${config.tagNames.route} should have a "path" or "index" attribute.`);
        }
        // ルートツリーの構築
        this._routerNode = routerNode;
        this._routeParentNode = routeParentNode;
        const routeChildContainer = routeParentNode || routerNode;
        routeChildContainer.routeChildNodes.push(this);
        this._childIndex = routeChildContainer.routeChildNodes.length - 1;
        // Fallback検証
        if (isFallback) {
            if (routeParentNode) {
                raiseError(`${config.tagNames.route} with fallback attribute must be a direct child of ${config.tagNames.router}.`);
            }
            if (routerNode.fallbackRoute) {
                raiseError(`${config.tagNames.router} can have only one fallback route.`);
            }
            routerNode.fallbackRoute = this;
        }
        // 親CoreをCoreに設定
        if (routeParentNode) {
            this._core.parentCore = routeParentNode._core;
        }
        // Coreでパス解析
        this._core.parsePath(path, {
            isIndex,
            isFallback,
            hasGuard: this.hasAttribute('guard'),
            guardFallback: this.getAttribute('guard'),
            name: this.getAttribute('name') || '',
        });
        this.setAttribute('fullpath', this.absolutePath);
    }
}

/**
 * Trusted Types (`require-trusted-types-for 'script'`) 対応。正本は docs/csp.md §7。
 *
 * router が HTML sink に流すのは `<wcs-layout>` のテンプレート、つまり **作者が書いた
 * マークアップ**（同一文書の `<template>` か `src` で取りに行くアプリの資産）であって、
 * ユーザー入力ではない。Lit がテンプレートリテラルにだけ policy を当てているのと同じ
 * 立て付けで、ここは identity policy で署名してよい層に当たる。
 *
 * policy 名は全 @wcstack パッケージで単一の `wcstack` に固定する。利用側の CSP に
 * 書く行を 1 本に固定できるほうが、パッケージごとに名前を分けて最小権限にするより
 * 導入摩擦が小さいため（署名対象がどれも作者制御の値なので、分割しても守るものが
 * 増えない）。生成結果はグローバルスロットで共有し、複数パッケージが同居しても
 * `createPolicy` は 1 回だけ走らせる — `trusted-types` ディレクティブがある場合、
 * `'allow-duplicates'` 無しの重複生成は例外になるため。
 *
 * **利用側が注入した policy はここでは優先しない。** 注入口は「信頼できない値に対する
 * sanitizer」として使われる想定で（fetch のレスポンス、state の値）、実際に案内している
 * 設定も DOMPurify である。作者が書いたレイアウトを sanitizer に通すと、既定でカスタム
 * 要素が除去されて `<wcs-link>` などがレイアウトから消える——例外も警告も無しに。
 * よってここは identity policy を優先し、**それを作れなかったときだけ**利用側 policy に
 * 落ちる（その場合は 1 度警告する）。
 */
/** 利用側が policy を差し込むグローバルスロット（全 @wcstack パッケージ共通）。 */
const TRUSTED_TYPES_POLICY_SLOT = Symbol.for("wcstack.trustedTypes.policy");
/** wcstack が生成した identity policy を共有するスロット（内部用）。 */
const INTERNAL_POLICY_SLOT = Symbol.for("wcstack.trustedTypes.internal");
const POLICY_NAME = "wcstack";
/** 利用側が注入した policy。 */
function getTrustedTypesPolicy() {
    const value = globalThis[TRUSTED_TYPES_POLICY_SLOT];
    if (value === null || typeof value !== "object")
        return null;
    return value;
}
/** 利用側 policy を設定する（`null` で解除）。 */
function setTrustedTypesPolicy(policy) {
    globalThis[TRUSTED_TYPES_POLICY_SLOT] = policy;
}
/**
 * 作者制御の文字列に署名するための共有 identity policy。TT 非対応ブラウザでは
 * null（呼び出し側は生文字列のまま進む）。生成失敗も null をキャッシュして、
 * 診断は 1 度だけ出す。
 */
function getInternalPolicy() {
    const holder = globalThis;
    const cached = holder[INTERNAL_POLICY_SLOT];
    if (cached !== undefined)
        return cached;
    const factory = globalThis.trustedTypes;
    let policy = null;
    if (factory && typeof factory.createPolicy === "function") {
        try {
            policy = factory.createPolicy(POLICY_NAME, {
                createHTML: (input) => input,
                createScriptURL: (input) => input,
            });
        }
        catch (error) {
            // 利用側 policy に落ちられるなら、報告は初回使用時の 1 回の warn（trustAuthoredHTML）
            // に任せる — docs/csp.md §7 の「フォールバックと一度きりの warn」。error まで
            // 出すと、既に policy を注入した利用者へ「注入せよ」と言うことになる（実 Chromium の
            // e2e で確認）。落ちる先が無いときだけ、直し方付きで error にする
            if (typeof getTrustedTypesPolicy()?.createHTML !== "function") {
                console.error(`[@wcstack/router] Could not create the Trusted Types policy "${POLICY_NAME}". `
                    + `Allow it in the CSP (\`trusted-types ${POLICY_NAME};\`), or inject your own policy `
                    + `at globalThis[Symbol.for("wcstack.trustedTypes.policy")]. See docs/csp.md section 7.`, error);
            }
        }
    }
    holder[INTERNAL_POLICY_SLOT] = policy;
    return policy;
}
let _fallbackWarned = false;
/**
 * 作者が書いたマークアップを TrustedHTML に変換する。
 *
 * 解決順は 共有 identity policy > （TT はあるが identity policy を作れなかった場合のみ）
 * 利用側 policy > 生文字列。TT 非対応ブラウザでは署名自体が不要なので、利用側 policy が
 * 入っていても素通しする——作者のレイアウトを sanitizer に通す理由はどこにも無い。
 */
function trustAuthoredHTML(html) {
    const internal = getInternalPolicy();
    const internalCreateHTML = internal?.createHTML;
    if (typeof internalCreateHTML === "function") {
        return internalCreateHTML.call(internal, html);
    }
    if (!("trustedTypes" in globalThis))
        return html;
    const adopted = getTrustedTypesPolicy();
    const adoptedCreateHTML = adopted?.createHTML;
    if (typeof adoptedCreateHTML === "function") {
        if (!_fallbackWarned) {
            _fallbackWarned = true;
            console.warn(`[@wcstack/router] Falling back to the injected Trusted Types policy to expand a layout `
                + `template, because the "${POLICY_NAME}" policy could not be created. If that policy `
                + `sanitizes (e.g. DOMPurify), custom elements in the layout may be stripped. `
                + `Allow \`trusted-types ${POLICY_NAME};\` in the CSP to avoid this. See docs/csp.md section 7.`);
        }
        return adoptedCreateHTML.call(adopted, html);
    }
    return html;
}

/**
 * 読み込んだレイアウトのファイル（`src` → 中身）。文書ごとに持つ: サーバーは描画ごとに文書を作り、同じ `src` が
 * 指すファイルは、ページの URL（ホスト）やリクエストの時刻で変わる。プロセスに 1 つだったときは、後のページが
 * 最初に描いたページのレイアウトになった。
 */
const caches = new WeakMap();
function layoutCache() {
    let cache = caches.get(document);
    if (cache === undefined) {
        cache = new Map();
        caches.set(document, cache);
    }
    return cache;
}
class Layout extends HTMLElement {
    _uuid = getUUID();
    constructor() {
        super();
    }
    async _loadTemplateFromSource(source, cache) {
        try {
            const response = await fetch(source);
            if (!response.ok) {
                raiseError(`${config.tagNames.layout} failed to fetch layout from source: ${source}, status: ${response.status}`);
            }
            const templateContent = await response.text();
            cache.set(source, templateContent);
            return templateContent;
        }
        catch (error) {
            // 元の例外を cause として伝播し、スタックトレースを保持する
            raiseError(`${config.tagNames.layout} failed to load layout from source: ${source}, error: ${error}`, { cause: error });
        }
    }
    _loadTemplateFromDocument(id) {
        const element = document.getElementById(`${id}`);
        if (element) {
            if (element instanceof HTMLTemplateElement) {
                return element.innerHTML;
            }
        }
        return null;
    }
    async loadTemplate() {
        const source = this.getAttribute('src');
        const layoutId = this.getAttribute('layout');
        if (source && layoutId) {
            console.warn(`${config.tagNames.layout} have both "src" and "layout" attributes.`);
        }
        const template = document.createElement('template');
        // Trusted Types: ここに流れるのは作者が書いたレイアウトのマークアップなので、
        // 共有 identity policy で署名してよい層（docs/csp.md §7）。利用側が独自 policy を
        // 注入していればそちらが優先される。
        if (source) {
            const cache = layoutCache();
            if (cache.has(source)) {
                template.innerHTML = trustAuthoredHTML(cache.get(source) || '');
            }
            else {
                // _loadTemplateFromSource は内部で cache.set を実行する
                template.innerHTML = trustAuthoredHTML(await this._loadTemplateFromSource(source, cache) || '');
            }
        }
        else if (layoutId) {
            const templateContent = this._loadTemplateFromDocument(layoutId);
            if (templateContent) {
                template.innerHTML = trustAuthoredHTML(templateContent);
            }
            else {
                console.warn(`${config.tagNames.layout} could not find template with id "${layoutId}".`);
            }
        }
        return template;
    }
    get uuid() {
        return this._uuid;
    }
    get enableShadowRoot() {
        if (this.hasAttribute('enable-shadow-root')) {
            return true;
        }
        else if (this.hasAttribute('disable-shadow-root')) {
            return false;
        }
        return config.enableShadowRoot;
    }
    get name() {
        // Layout 要素が DOM に挿入されないケース（parseで置換）でも name を取れるようにする
        return this.getAttribute('name') || '';
    }
}

class Outlet extends HTMLElement {
    _routesNode = null;
    _lastRoutes = [];
    _initialized = false;
    constructor() {
        super();
    }
    get routesNode() {
        if (!this._routesNode) {
            raiseError(`${config.tagNames.outlet} has no routesNode.`);
        }
        return this._routesNode;
    }
    set routesNode(value) {
        this._routesNode = value;
    }
    get rootNode() {
        if (this.shadowRoot) {
            return this.shadowRoot;
        }
        return this;
    }
    get lastRoutes() {
        return this._lastRoutes;
    }
    set lastRoutes(value) {
        this._lastRoutes = [...value];
    }
    /**
     * shadowRoot 有効化判定。Layout と挙動を揃え、属性で個別オーバーライド可能にする。
     * - `enable-shadow-root` 属性あり → true
     * - `disable-shadow-root` 属性あり → false
     * - いずれもなし → config.enableShadowRoot を尊重
     */
    _resolveEnableShadowRoot() {
        if (this.hasAttribute('enable-shadow-root')) {
            return true;
        }
        if (this.hasAttribute('disable-shadow-root')) {
            return false;
        }
        return config.enableShadowRoot;
    }
    _initialize() {
        if (this._resolveEnableShadowRoot()) {
            this.attachShadow({ mode: 'open' });
        }
        this._initialized = true;
    }
    connectedCallback() {
        if (!this._initialized) {
            this._initialize();
        }
    }
    /**
     * Outlet が disconnect された際の状態クリーンアップ。
     *
     * `_lastRoutes` をクリアすることで、再接続後の applyRoute における diff
     * （既に show 済みのルートは show を skip する判定）が、切断中に外部から
     * 操作された DOM と整合しなくなる事故を防ぐ。
     *
     * 仕様前提として Outlet は Router と一体運用される（Router が `_getOutlet()` で
     * 自身の兄弟に Outlet を配置・参照する）。それでも単独で再接続される
     * エッジケースに備える防衛的措置として `_lastRoutes` のみクリアする。
     * `_initialized` と shadowRoot は維持し、再 attachShadow による
     * InvalidStateError を回避する。
     */
    disconnectedCallback() {
        this._lastRoutes = [];
    }
}
function createOutlet() {
    return document.createElement(config.tagNames.outlet);
}

function getCustomTagName(element) {
    const tagName = element.tagName.toLowerCase();
    if (tagName.includes("-")) {
        return tagName;
    }
    const isAttr = element.getAttribute("is");
    if (isAttr && isAttr.includes("-")) {
        return isAttr;
    }
    return null;
}

const bindTypeSet = new Set(["props", "states", "attr", ""]);
function _assignParams(element, params, bindType) {
    for (const [key, value] of Object.entries(params)) {
        switch (bindType) {
            case "props":
                element.props = {
                    ...element.props,
                    [key]: value
                };
                break;
            case "states":
                element.states = {
                    ...element.states,
                    [key]: value
                };
                break;
            case "attr":
                // null/undefined は属性削除として扱う（文字列 "null"/"undefined" になる事故を防ぐ）。
                // boolean/number は setAttribute の標準挙動に従って文字列化される。
                if (value === null || value === undefined) {
                    element.removeAttribute(key);
                }
                else {
                    element.setAttribute(key, String(value));
                }
                break;
            case "":
                element[key] = value;
                break;
        }
    }
}
function assignParams(element, params) {
    if (!element.hasAttribute('data-bind')) {
        raiseError(`${element.tagName} has no 'data-bind' attribute.`);
    }
    const bindTypeText = element.getAttribute('data-bind') || '';
    if (!bindTypeSet.has(bindTypeText)) {
        raiseError(`${element.tagName} has invalid 'data-bind' attribute: ${bindTypeText}`);
    }
    const bindType = bindTypeText;
    const customTagName = getCustomTagName(element);
    if (customTagName && customElements.get(customTagName) === undefined) {
        // 注意: customElements.whenDefined(tag) は当該タグが define されるまで pending のままになる。
        // element が削除されてもこの Promise は GC されず、closure に保持される element/params は
        // 解放されない（弱い参照を持つ手段がないため）。define されないまま要素のみが大量に作られる
        // ようなケースではリークになりうるが、通常の Web Components 利用では autoloader が
        // 一括 define するため実用上問題にならない。明示的にキャンセルしたい場合は将来 AbortSignal を
        // サポートすることを検討する。
        customElements.whenDefined(customTagName).then(() => {
            if (element.isConnected) {
                // 要素が削除されていない場合のみ割り当てを行う
                _assignParams(element, params, bindType);
            }
        }).catch(() => {
            raiseError(`Failed to define custom element: ${customTagName}`);
        });
    }
    else {
        _assignParams(element, params, bindType);
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/binder.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// binder protocol — how a package that inserts DOM hands those nodes to whoever
// owns data bindings on the page.
//
// The dual of transition-runner: that one hands a *mutation* to whoever animates
// it, this one hands *new nodes* to whoever binds them.
//
// A `data-wcs` binding exists only for nodes @wcstack/state walked when it built
// its bindings. Nodes that arrive later — the content of a route that was not
// active at that moment, a <wcs-head> child reflected into <head> — were never
// walked, so their bindings silently do nothing, however often they are inserted.
// @wcstack/router must not depend on @wcstack/state (zero runtime dependencies,
// independently publishable), so state installs a binder on a well-known global
// symbol and inserters look it up lazily.
//
// No binder installed means nothing happens — byte-for-byte the behavior these
// packages had before the protocol existed.
//
// docs/binder-protocol-design.md is the normative description.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/binder.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/binder.ts). Those copies are generated — do not edit them.
/**
 * Global key the binder installs itself under. `Symbol.for` so independently
 * loaded copies of this file (two CDN bundles on one page) still agree.
 */
const BINDER_KEY = Symbol.for("wcstack.binder");
/**
 * The installed binder, or null when there is none or it speaks a version this
 * reader does not.
 *
 * Looked up on every call rather than cached, for the same reason
 * transition-runner does: the page's composition can change at any point, and a
 * stale cache would keep calling into a binder that is no longer there.
 */
function getBinder() {
    const candidate = globalThis[BINDER_KEY];
    if (candidate === undefined || candidate === null)
        return null;
    if (candidate.protocol !== "wcs-binder")
        return null;
    if (typeof candidate.version !== "number" || candidate.version < 1)
        return null;
    if (typeof candidate.bind !== "function")
        return null;
    return candidate;
}
/**
 * Subtrees offered before a binder existed, and the set of everything a binder
 * has taken. Both live on global symbols so that independently loaded copies of
 * this file — the router's and state's — share one queue.
 *
 * The queue is needed because of load order: the router's auto bundle runs
 * before state's, so `<wcs-head>` reflects its children into `<head>` while
 * there is still nothing to bind them. Offering them to a binder that arrives
 * later is the difference between working and silently blank.
 */
const PENDING_KEY = Symbol.for("wcstack.binder.pending");
const TAKEN_KEY = Symbol.for("wcstack.binder.taken");
function pendingQueue() {
    const globals = globalThis;
    let queue = globals[PENDING_KEY];
    if (queue === undefined) {
        queue = [];
        globals[PENDING_KEY] = queue;
    }
    return queue;
}
function takenSet() {
    const globals = globalThis;
    let taken = globals[TAKEN_KEY];
    if (taken === undefined) {
        taken = new WeakSet();
        globals[TAKEN_KEY] = taken;
    }
    return taken;
}
/**
 * Hand `subtree` to the installed binder, or hold it for one that arrives later.
 *
 * Returns whether a binder took it *now*. A `false` does not yet mean the markup
 * is doomed — check {@link wasBoundBy} once module scripts have run.
 *
 * `options` goes to the binder with the subtree. A subtree held for a later binder
 * is handed over without it: that binder's first walk of the page binds what is
 * still in place there.
 *
 * The queue holds what is in the document, each subtree once. The router offers a
 * route's content on every placement, so on a page that never loads a binder the
 * queue grew by every navigation, and kept the content of routes hidden since
 * (docs/formal-methods-study.md §8). A subtree that has left is dropped here: one
 * that comes back is offered again by whoever put it back.
 */
function bindSubtree(subtree, options) {
    const binder = getBinder();
    if (binder === null) {
        const queue = pendingQueue();
        for (let i = queue.length - 1; i >= 0; i--) {
            if (!queue[i].isConnected)
                queue.splice(i, 1);
        }
        if (!queue.includes(subtree))
            queue.push(subtree);
        return false;
    }
    takenSet().add(subtree);
    binder.bind(subtree, options);
    return true;
}
/** Whether any binder has taken this subtree. */
function wasBoundBy(subtree) {
    return takenSet().has(subtree);
}

/**
 * SSR モード判定。@wcstack/server の renderToString がレンダリング中の document
 * 要素へ `data-wcs-server` 属性を設定する。state 側（packages/state/src/config.ts の
 * inSsr）と同じ規約 — パッケージ間 import はせず、属性規約で合意する
 * （docs/ssr-router-design.md §3.2）。
 *
 * キャッシュしない: SSR モードはプロセスの属性ではなく「現在の document」の属性。
 * サーバーレンダリングの後、同一プロセスでクライアント側の起動（SSR→hydrate の
 * e2e）が走り得るため、呼び出しごとに現在の document を見る。
 */
function inSsr() {
    const html = document.documentElement;
    return html ? html.hasAttribute('data-wcs-server') : false;
}

/**
 * binder への宣言: router はルートの範囲（placeholder 〜 終了マーカー）を持ち運ぶ
 * （hideRoute / showRoute）。範囲の中に描かれたもの（直下の構造テンプレートの行・枝）も
 * 一緒に出入りするので、binder はそうしたテンプレートを描いてよい（docs/binder-protocol-design.md §2）。
 */
const ROUTE_RANGE = { range: true };
/** state が束縛に置き換えるコメント（`<!--@@: path-->` / `<!--@@wcs-text: path-->`）。router の印（`@@route:`）は当たらない */
const COMMENT_BINDING = /^\s*@@\s*(?:wcs-text)?\s*:/;
/** 要素に包まれていない、束縛を書いたノード（`{{ }}` のあるテキスト、束縛のコメント）か */
function isBareBinding(node) {
    return node.nodeType === 3 ? node.data.includes("{{")
        : node.nodeType === 8 && COMMENT_BINDING.test(node.data);
}
/**
 * 文書に置いた 1 ノードを、範囲を持ち運ぶ宣言付きで binder へ渡す（文書に居なければ渡さない）。
 *
 * サーバーでは、要素に包まれていないテキストの `{{ }}` も渡す。クライアントの着地のルートでは state の最初の
 * 走査が束ねるが、サーバーではその走査が router の挿入より先に終わり、波括弧のまま出力された。binder が
 * 受け取るのは要素だけなので、渡す間だけ要素で包む。クライアントでは渡さない（ナビゲーションでは
 * 束ねられない — README「Where route content lives」）。
 *
 * 二度は束ねない: state は束ねたノードを新しいノードで置き換えるので、元のノードは文書に居ない（値に
 * `{{` があっても、マークアップとして読まれない）。state がまだマウントしていなければ、包みは外れた後で
 * 捨てられ、テキストは最初の走査が拾う。
 */
function offerNode(node) {
    if (!node.isConnected)
        return;
    if (node.nodeType === 1) {
        bindSubtree(node, ROUTE_RANGE);
    }
    else if (inSsr() && isBareBinding(node) && getBinder() !== null) {
        const wrapper = document.createElement("span");
        node.parentNode.replaceChild(wrapper, node);
        wrapper.appendChild(node);
        bindSubtree(wrapper);
        wrapper.replaceWith(...Array.from(wrapper.childNodes));
    }
}
/**
 * 文書に置いたノードを binder へ渡す（挿入の後に渡す — D5）。
 * binder が居なければ渡さない: 保留キューに溜めず、後から来る state の最初の走査が拾う。
 */
function offerToBinder(nodes) {
    if (getBinder() === null)
        return;
    for (const node of nodes) {
        offerNode(node);
    }
}
/** The placeholders and end marks of a route's descendants */
function innerMarks(route, marks) {
    for (const child of route.routeChildNodes) {
        marks.add(child.placeHolder).add(child.endMarker);
        innerMarks(child, marks);
    }
    return marks;
}
/**
 * The nodes between a route's placeholder and its end mark, in order. When the end mark is not
 * after the placeholder (other code moved or removed it), the range ends at the last of the route's
 * own nodes still beside the placeholder, and never runs past another route's mark (a sibling's
 * placeholder, a parent's end mark): what follows cannot be told from what is not the route's, and
 * an own node beyond goes back as one moved out of the range. Read in full before anything is
 * moved: moving runs disconnectedCallback, which may change what follows the placeholder.
 */
function rangeOf(route) {
    const placeHolder = route.placeHolder;
    const end = route.endMarker;
    const marked = end.parentNode !== null && end.parentNode === placeHolder.parentNode &&
        (placeHolder.compareDocumentPosition(end) & 4 /* DOCUMENT_POSITION_FOLLOWING */) !== 0;
    const inner = marked ? null : innerMarks(route, new Set());
    const nodes = [];
    let length = 0;
    for (let node = placeHolder.nextSibling; node !== null && node !== end; node = node.nextSibling) {
        if (inner !== null && node.nodeType === 8 && /^@@(route:|wcs-route-)/.test(node.data) && !inner.has(node)) {
            break;
        }
        nodes.push(node);
        if (marked || route.childNodeArray.includes(node)) {
            length = nodes.length;
        }
    }
    nodes.length = length;
    return nodes;
}
/**
 * Moves `nodes` into `target` in order. Each move may run a disconnectedCallback, which may move or
 * remove a node that comes later in the list (a `<wcs-link>` removes its anchor): such a node is
 * left where that callback put it.
 */
function moveInto(target, nodes) {
    const from = nodes.map((node) => node.parentNode);
    for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].parentNode === from[i]) {
            target.appendChild(nodes[i]);
        }
    }
}

/**
 * `<wcs-router>` の直後に無い `<wcs-outlet>` を loud に報告する
 * （docs/router-outlet-placement.md）。
 *
 * router が使う outlet は、自分の直後の兄弟要素だけである（マルチ Router で router と
 * outlet を 1 対 1 に結ぶための規則。SSR の採用経路もこの位置を前提にする）。直後に
 * 無ければ、router は outlet を作って自分の直後に置く。そのとき別の場所に置かれた
 * `<wcs-outlet>` は使われず、ページは router の直後に描かれ、置いた outlet は空のまま
 * になる — これまでは何も報告されなかった。
 *
 * **挙動は変えない。** 変えるのは「黙って別の場所に描く」を「原因を指す警告」にする
 * ことだけ。outlet を探す範囲を広げる案・属性で明示的に結ぶ案は、実需が出てから決める。
 *
 * router が outlet を自分のものにするのは「直後にある」か「直後に作った」かのどちら
 * かなので、直前の要素が router でない outlet は、どの router にも使われない。その判定
 * だけで足り、ほかの router の初期化の順番を待つ必要は無い。
 *
 * レイアウトのテンプレートが持ち込んだ outlet（スロットの代わりに置いた形）は、router が outlet を
 * 作った後で文書に入るので、レイアウトを置いたところでも同じ判定をする（docs/seam-apps.md、router-admin）。
 */
const warned$2 = new WeakSet();
/**
 * 直後に outlet を持たない router が outlet を作る直前に呼ぶ。同じ root（document か
 * shadow root）に、どの router にも使われない `<wcs-outlet>` があれば 1 回だけ警告する。
 */
function warnMisplacedOutlet(router) {
    const root = router.getRootNode();
    // 文書に入っていない router（root は自分自身）には、比べる相手のページが無い
    if (root.nodeType !== Node.DOCUMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
        return;
    }
    warnStrayOutlets(root);
}
/** scope の中の、どの router にも使われない `<wcs-outlet>` を 1 回だけ警告する。 */
function warnStrayOutlets(scope) {
    const routerTag = config.tagNames.router;
    const outletTag = config.tagNames.outlet;
    for (const outlet of scope.querySelectorAll(outletTag)) {
        if (warned$2.has(outlet) || outlet.previousElementSibling?.matches(routerTag)) {
            continue;
        }
        warned$2.add(outlet);
        console.warn(`[@wcstack/router] [wcs/router-outlet-misplaced] A <${routerTag}> uses only the element right after it ` +
            `as its outlet, and this page has a <${outletTag}> that no router uses. The router makes an outlet of ` +
            `its own right after itself, so the routes render there and the <${outletTag}> you placed stays empty. ` +
            `Move the <${outletTag}> right after the <${routerTag}>.`, outlet);
    }
}

/** 何かを置くノードか（空白だけのテキストとコメントは置かない） */
const hasContent = (nodes) => {
    for (const node of nodes) {
        if (node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''))
            return true;
    }
    return false;
};
/**
 * 既定の `<slot>` の無いテンプレートに、名前付きのスロットの外の子（入れ子のルートとそのページ）を
 * 渡した: 子は表示されない — これまでは何も報告されなかった（docs/seam-apps.md、router-admin）。
 */
function warnNoDefaultSlot(outlet) {
    console.warn(`[@wcstack/router] [wcs/layout-slot-missing] This layout's template has no default <slot>, so what its ` +
        `<${config.tagNames.layout}> holds outside the named slots — the nested routes and their pages — is not shown. ` +
        `Put a <slot></slot> where the page goes.`, outlet);
}
class LayoutOutlet extends HTMLElement {
    /**
     * readiness プロトコルの「接続の後に始めた仕事」: `src` のレイアウトの読み込み。サーバーはこれを待ってから
     * 直列化する（@wcstack/server の README「Custom Element Waiting」）。以前は待たず、outlet は空のまま出力された。
     * 読み込みの失敗は待ち終わりで、outlet は空のまま。
     */
    static hasPendingPromise = true;
    _pending = null;
    _layout = null;
    _initialized = false;
    _initializing = false;
    _disconnectedDuringInit = false;
    _layoutChildNodes = [];
    constructor() {
        super();
    }
    get layout() {
        if (!this._layout) {
            raiseError(`${config.tagNames.layoutOutlet} has no layout.`);
        }
        return this._layout;
    }
    set layout(value) {
        this._layout = value;
        this.setAttribute('name', value.name);
    }
    get name() {
        return this.layout.name;
    }
    /** 実行中のレイアウトの読み込みと配置。無ければ null */
    get pendingPromise() {
        return this._pending;
    }
    async _initialize() {
        this._initializing = true;
        try {
            this._initialized = true;
            // attachShadow は冪等にする: 一度 await loadTemplate() 中に切断されると
            // _initialized = false で戻され、再 connect 時に _initialize() が再度走るが、
            // その時点で shadowRoot は既に存在しているため、再度 attachShadow すると
            // InvalidStateError になる。
            if (this.layout.enableShadowRoot && !this.shadowRoot) {
                this.attachShadow({ mode: 'open' });
            }
            const template = await this.layout.loadTemplate();
            // await 中に切断された場合は DOM 副作用を残さず、次回再接続時に再初期化させる
            if (!this.isConnected) {
                this._initialized = false;
                return;
            }
            if (this.shadowRoot) {
                this.shadowRoot.appendChild(template.content.cloneNode(true));
                const unslotted = [];
                for (const childNode of Array.from(this.layout.childNodes)) {
                    this._layoutChildNodes.push(childNode);
                    if (!(childNode instanceof Element) || !childNode.getAttribute('slot'))
                        unslotted.push(childNode);
                    this.appendChild(childNode);
                }
                if (!this.shadowRoot.querySelector('slot:not([name]), slot[name=""]') && hasContent(unslotted))
                    warnNoDefaultSlot(this);
                warnStrayOutlets(this.shadowRoot);
            }
            else {
                const fragmentForTemplate = template.content.cloneNode(true);
                const slotElementBySlotName = new Map();
                fragmentForTemplate.querySelectorAll('slot').forEach((slotElement) => {
                    const slotName = slotElement.getAttribute('name') || '';
                    if (!slotElementBySlotName.has(slotName)) {
                        slotElementBySlotName.set(slotName, slotElement);
                    }
                    else {
                        console.warn(`${config.tagNames.layoutOutlet} duplicate slot name "${slotName}" in layout template.`);
                    }
                });
                const fragmentBySlotName = new Map();
                const fragmentForChildNodes = document.createDocumentFragment();
                for (const childNode of Array.from(this.layout.childNodes)) {
                    this._layoutChildNodes.push(childNode);
                    if (childNode instanceof Element) {
                        const slotName = childNode.getAttribute('slot') || '';
                        if (slotName.length > 0 && slotElementBySlotName.has(slotName)) {
                            if (!fragmentBySlotName.has(slotName)) {
                                fragmentBySlotName.set(slotName, document.createDocumentFragment());
                            }
                            fragmentBySlotName.get(slotName)?.appendChild(childNode);
                            continue;
                        }
                    }
                    fragmentForChildNodes.appendChild(childNode);
                }
                for (const [slotName, slotElement] of slotElementBySlotName) {
                    const fragment = fragmentBySlotName.get(slotName);
                    if (fragment) {
                        slotElement.replaceWith(fragment);
                    }
                }
                const defaultSlot = slotElementBySlotName.get('');
                if (defaultSlot) {
                    defaultSlot.replaceWith(fragmentForChildNodes);
                }
                else if (hasContent(fragmentForChildNodes.childNodes)) {
                    warnNoDefaultSlot(this);
                }
                this.appendChild(fragmentForTemplate);
                warnStrayOutlets(this);
            }
            // 置いた後で binder へ渡す（D5）。遷移で入ったルートの内容は router が渡す時点では文書の外で、
            // レイアウトのテンプレート自身の束縛もここでしか渡せない（shadow root の中は対象外）。light DOM は
            // 初期化の前は空なので、子が置いたもの。写して回す（渡した直下の for: が行を足すと番号がずれる）
            offerToBinder(Array.from(this.childNodes));
        }
        finally {
            this._initializing = false;
        }
    }
    async connectedCallback() {
        // レイアウトの無い outlet: サーバーが描いた <wcs-layout-outlet> がクライアントで upgrade された（router は
        // レイアウトを採用せず、内容を描き直して置き換える — README「Server-side rendering」）。何もしない。
        // 以前は `layout` の getter が throw し、深いリンクのたびに捕まらないエラーが出ていた（docs/seam-apps.md、
        // ssr-news）。outlet は router が作るもので、ページには書かない
        if (this._layout === null)
            return;
        if (!this._initialized) {
            this._disconnectedDuringInit = false;
            this._pending = this._initialize();
            try {
                await this._pending;
            }
            finally {
                this._pending = null;
            }
            // 初期化中（await 中）に切断された場合は副作用を残さない
            if (this._disconnectedDuringInit || !this.isConnected) {
                return;
            }
        }
    }
    disconnectedCallback() {
        // _initialize 中（await 中）に呼ばれた場合はフラグを立てて再 connect 時に init を許可する
        if (this._initializing) {
            this._disconnectedDuringInit = true;
        }
    }
    assignParams(params) {
        for (const childNode of this._layoutChildNodes) {
            if (childNode instanceof Element) {
                childNode.querySelectorAll('[data-bind]').forEach((e) => {
                    // 子要素にパラメータを割り当て
                    assignParams(e, params);
                });
                if (childNode.hasAttribute('data-bind')) {
                    // 子要素にパラメータを割り当て
                    assignParams(childNode, params);
                }
            }
        }
    }
}
function createLayoutOutlet() {
    return document.createElement(config.tagNames.layoutOutlet);
}

const CSP_GUIDE = "https://github.com/wcstack/wcstack/blob/main/docs/csp.md";
/**
 * ガードスクリプトの評価失敗を、原因の分かるメッセージに変換する。
 *
 * CSP にブロックされた動的 import の rejection は CSP に一切言及しないため、
 * ブロックされた事実は securitypolicyviolation の観測（`cspBlocked`）でしか取れない。
 * 真ならブロック確定として対処方法を書き、偽なら構文エラー等と区別できないので
 * 元のエラーを主にして CSP は参照先を添えるに留める。
 *
 * blob: の import は、router を読み込んだ `<script>` の nonce を引き継ぐので、そこに nonce を
 * 付ければ通る（docs/csp.md §5）。nonce を付けられない構成なら、`src=` で外部ファイルに出せば
 * blob: を経由しない（5.0、#1003）。
 */
function describeImportFailure(error, firstError, cspBlocked) {
    if (cspBlocked) {
        return `The guard <script> was blocked by Content-Security-Policy. ` +
            `An inline guard script is evaluated through a blob: URL: move it to a file ` +
            `(<${config.tagNames.guardHandler} src="./guard.js">), give the page's nonce to the <script> that loads @wcstack/router, ` +
            `or allow blob: in script-src. See ${CSP_GUIDE}`;
    }
    const detail = `loadGuardHandler: failed to import guard script. ` +
        `data: URL error: ${error?.message ?? String(error)}` +
        (firstError ? `. Blob URL error: ${firstError?.message ?? String(firstError)}` : '');
    // 解決できない import（Chromium "Failed to resolve module specifier"、Firefox "… specifier …"、
    // WebKit "does not resolve"）: blob: URL が基準なので相対パスは解決できない。CSP は関係しない
    // （docs/seam-apps.md、ekiden-entry。state のインラインと同じ — community-hall）
    if (/specifier|does not resolve/i.test(detail)) {
        return `${detail}. A guard <script> is evaluated from a blob: URL, against which a relative or ` +
            `root-relative import ("./x.js", "/js/x.js") does not resolve: import a full URL inside the guard function — ` +
            `await import(new URL("/js/x.js", location.href).href) — or a name the page's import map gives ` +
            `({ "imports": { "@app/": "/js/" } }) — or move the guard to a file (<${config.tagNames.guardHandler} src="./guard.js">), ` +
            `whose imports resolve against it.`;
    }
    return `${detail}. If this page sets a Content-Security-Policy, see ${CSP_GUIDE}`;
}
/**
 * `src=` のガード: `<wcs-state src>` と同じく、文書の基準 URL で解決して import する。サーバーでは、
 * レンダラーがその URL に当てるローカルのモジュールを読む（Node のローダーは http: を読めない）。
 */
async function importFile(src) {
    const url = new URL(src, document.baseURI).href;
    const target = globalThis[Symbol.for("wcstack.ssr.resolveModule")]?.(url) ?? url;
    let mod;
    try {
        mod = await import(/* @vite-ignore */ target);
    }
    catch (e) {
        raiseError(`loadGuardHandler: failed to import "${src}" (${url}): ${e?.message ?? String(e)}`, { cause: e });
    }
    return typeof mod.default === "function" ? mod.default : null;
}
async function importModule(script, route) {
    let scriptModule = null;
    let firstError = null;
    // devtools での識別用 sourceURL suffix。
    // uuid を使う: Route インスタンスでは constructor で getUUID() により必ず設定される。
    // partial mock 等で undefined の可能性に備えて空文字列フォールバックを置く。
    const routeTag = route.uuid || "";
    const sourceURL = routeTag ? `wcs-guard-handler:${routeTag}` : `wcs-guard-handler`;
    const sourceComment = `\n//# sourceURL=${sourceURL}\n`;
    const scriptText = script.text + sourceComment;
    // import() の失敗が CSP 由来かを判別するため、評価の間だけ違反を購読する。
    // blob: と data: はどちらも script-src で拒否されるので、両分岐を1つの観測で覆える。
    let cspBlocked = false;
    const onViolation = (event) => {
        if (event.effectiveDirective.startsWith("script-src")) {
            cspBlocked = true;
        }
    };
    document.addEventListener("securitypolicyviolation", onViolation);
    try {
        if (typeof URL.createObjectURL === 'function') {
            const blob = new Blob([scriptText], { type: "application/javascript" });
            const url = URL.createObjectURL(blob);
            try {
                scriptModule = await import(url);
            }
            catch (e) {
                // Blob URL import failed (e.g. happy-dom), fall through to data: URL
                firstError = e;
            }
            finally {
                URL.revokeObjectURL(url);
            }
        }
        if (!scriptModule) {
            // Fallback: Base64 data: URL (for test environments). The bytes go into the binary string in chunks: spread
            // into one call (String.fromCodePoint(...bytes)), every byte was an argument, and a script past some tens of
            // kilobytes went over the engine's limit — a RangeError, and the guard never loaded (5.0)
            const bytes = new TextEncoder().encode(scriptText);
            let binary = "";
            for (let i = 0; i < bytes.length; i += 0x8000)
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            const b64 = btoa(binary);
            try {
                scriptModule = await import(`data:application/javascript;base64,${b64}`);
            }
            catch (e) {
                // Firefox は違反イベントを import の失敗より後（次のタスク）に出す（Chromium と WebKit は先）。
                // 判定の前に 1 タスク待って、どのエンジンでも CSP を観測できるようにする
                await new Promise((resolve) => setTimeout(resolve));
                // 両 import が失敗した場合、Blob URL 側の元エラーを cause として失わないように包む
                // （Blob URL も失敗していなければ firstError は null）
                raiseError(describeImportFailure(e, firstError, cspBlocked), { cause: firstError ?? e });
            }
        }
    }
    finally {
        document.removeEventListener("securitypolicyviolation", onViolation);
    }
    if (scriptModule && typeof scriptModule.default === 'function') {
        return scriptModule.default;
    }
    return null;
}
function loadGuardHandler(source, route) {
    (typeof source === "string" ? importFile(source) : importModule(source, route)).then(handler => {
        if (handler) {
            route.guardHandler = handler;
        }
        else {
            // default export が関数でない: 黙ってリダイレクトに倒すと理由が分からないので知らせる
            console.error(`${config.tagNames.guardHandler}: ${typeof source === "string" ? `"${source}"` : `the <script type="module">`} has no default-exported function, so the route's guard redirects every navigation.`);
            // ハンドラが取得できなかった場合は guardCheck の待ちを解除する
            route.notifyGuardHandlerLoadFailed();
        }
    }).catch(err => {
        console.error('loadGuardHandler failed:', err);
        // import 失敗時も guardCheck の待ちを解除する
        route.notifyGuardHandlerLoadFailed();
    });
}

/**
 * 同一の絶対パスを持つ Route が複数定義された場合に警告を出力する。
 *
 * 仕様: 同一 absolutePath ごとに 1 回だけ警告する（複数重複でも警告は 1 件）。
 * これは過剰なログを避けるための意図的な設計。
 * テストでは Vitest の console.warn spy で 1 回出力を確認する。
 */
function _duplicateCheck(routesByPath, route) {
    let routes = routesByPath.get(route.absolutePath);
    if (!routes) {
        routes = [];
    }
    for (const existingRoute of routes) {
        if (!route.testAncestorNode(existingRoute)) {
            console.warn(`Duplicate route path detected: '${route.absolutePath}' (defined as '${route.path}')`);
            break;
        }
    }
    routes.push(route);
    if (routes.length === 1) {
        routesByPath.set(route.absolutePath, routes);
    }
}
/**
 * `routeParentNode` は `node` を囲む最も内側の `<wcs-route>`（無ければ null）。再帰の引数で渡す —
 * それまでに解析したルートの一覧の最後で決めると、前の兄弟（とその子孫）が親に化けた: `<div>` や
 * `<wcs-layout>` の中のルートが前のルートの下のパスになるか、絶対パスなら「親がある」で落ち、
 * 入れ子のルートの後に置いた `<wcs-guard-handler>` は外側でなく子のルートを守った
 * （docs/mistake-catalogue.md）。
 */
async function _parseNode(routerNode, node, routeParentNode, routesByPath) {
    const fragment = document.createDocumentFragment();
    // the last <wcs-route> among node's children so far: the route an outside <wcs-guard-handler> after it guarded
    let previousRoute = null;
    const childNodes = Array.from(node.childNodes);
    for (const childNode of childNodes) {
        if (childNode.nodeType === Node.ELEMENT_NODE) {
            let appendNode = childNode;
            let element = childNode;
            // the route the children are parsed under: this one when it is a <wcs-route>, else the enclosing one
            let childParent = routeParentNode;
            const tagName = element.tagName.toLowerCase();
            if (tagName === config.tagNames.route) {
                const childFragment = document.createDocumentFragment();
                // Move child nodes to fragment to avoid duplication of
                for (const childNode of Array.from(element.childNodes)) {
                    childFragment.appendChild(childNode);
                }
                const cloneElement = document.importNode(element, true);
                customElements.upgrade(cloneElement);
                cloneElement.appendChild(childFragment);
                const route = cloneElement;
                route.initialize(routerNode, routeParentNode);
                _duplicateCheck(routesByPath, route);
                appendNode = route.placeHolder;
                element = route;
                childParent = route;
                previousRoute = route;
            }
            else if (tagName === config.tagNames.guardHandler) {
                // 囲むルートを守る（子のルートの前でも後でも）。ルートの外のものは、同じ階層の直前のルートを守る —
                // 以前は「直前に解析したルート」に付いたので、その形で守ってきたページを、更新で黙って開けないため
                // （README は外に置けば無視されると書いていた）。どちらでもない形と、守れない形は黙らない — その
                // ルートは守られず、保護したページが見えるので console.error（docs/mistake-catalogue.md）
                const route = routeParentNode ?? previousRoute;
                // `src` が先、無ければ中のスクリプト（`<wcs-state>` と同じ順）。空の `src` は無いのと同じ
                const source = element.getAttribute("src") || element.querySelector('script[type="module"]');
                if (route === null) {
                    console.error(`[@wcstack/router] [wcs/guard-handler-ignored] A <${config.tagNames.guardHandler}> outside a <${config.tagNames.route}> guards nothing: put it inside the route it guards.`);
                }
                else if (!source) {
                    // スクリプトの無いハンドラは、読み込めなかったハンドラと同じく閉じる側に倒す: 守るはずのページを開けない。
                    // バンドラが HTML のインラインスクリプトを取り去ると、この形になる。以前は「守られない」と知らせて開け、
                    // `guard` 属性があれば知らせとは逆に、来ないハンドラを待って描かなかった（docs/seam-apps.md、prod-booking）
                    route.enableGuard();
                    route.notifyGuardHandlerLoadFailed();
                    console.error(`[@wcstack/router] [wcs/guard-handler-ignored] The <${config.tagNames.guardHandler}> of route "${route.absolutePath}" has no src and no <script type="module">, so its guard cannot run: every navigation into the route is redirected to "${route.getAttribute("guard") || "/"}".`);
                }
                else {
                    if (routeParentNode === null) {
                        console.error(`[@wcstack/router] [wcs/guard-handler-ignored] A <${config.tagNames.guardHandler}> outside a <${config.tagNames.route}> guards the route before it, "${route.absolutePath}": put it inside that route.`);
                    }
                    // ハンドラがあれば guard を有効にする（`guard` 属性が無くても）。読み込みより前に —
                    // 最初のナビゲーションの guard 相がハンドラを待てるように。属性が無いと待たずに通し、
                    // 最初の表示だけ守られなかった（docs/seam-apps.md、router-auth）
                    route.enableGuard();
                    loadGuardHandler(source, route);
                }
                continue;
            }
            else if (tagName === "template") {
                // 不透明な葉として扱う。<template> の子は childNodes ではなく .content に
                // 居るため、汎用の再構築（_parseNode → innerHTML = "" → appendChild）に
                // 通すと content が空になり、ルート内容に書かれた state の構造テンプレート
                // （for / if）を黙って破壊する。route 定義は template の中には置けない
                // （inert）ので、中を辿る理由も無い。
                fragment.appendChild(element);
                continue;
            }
            else if (tagName === config.tagNames.layout) {
                // <wcs-layout> は他の case と異なり element と appendNode が別物になる。
                // - element: cloneElement (Layout 本体)。後続の `element.innerHTML = ""; element.appendChild(children)`
                //   で再帰結果が Layout 内に流し込まれる。Layout はそれを slot 投影に使う。
                // - appendNode: layoutOutlet。最終的に fragment へ挿入されるのは layoutOutlet で、
                //   layoutOutlet が element (Layout) を参照して投影を行う。
                const childFragment = document.createDocumentFragment();
                // Move child nodes to fragment to avoid duplication of
                for (const childNode of Array.from(element.childNodes)) {
                    childFragment.appendChild(childNode);
                }
                const cloneElement = document.importNode(element, true);
                customElements.upgrade(cloneElement);
                cloneElement.appendChild(childFragment);
                const layout = cloneElement;
                const layoutOutlet = createLayoutOutlet();
                layoutOutlet.layout = layout;
                appendNode = layoutOutlet;
                element = cloneElement;
            }
            const children = await _parseNode(routerNode, element, childParent, routesByPath);
            // 空文字の innerHTML 代入は Trusted Types 下でも通る実装が多いが、その細目に
            // 寄りかからずノード操作で書く（docs/csp.md §7）。意図としても「子を全消しして
            // 差し替える」のほうが直接的。
            element.replaceChildren();
            element.appendChild(children);
            fragment.appendChild(appendNode);
        }
        else {
            fragment.appendChild(childNode);
        }
    }
    return fragment;
}
async function parse(routerNode) {
    const routesByPath = new Map();
    const fr = await _parseNode(routerNode, routerNode.template.content, null, routesByPath);
    return fr;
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

/**
 * route commit 後のオプトイン a11y ポリシー適用（docs/a11y-design.md §3-4 / D1〜D3）。
 *
 * 呼び出しは applyRoute の committed 判定後・mutate() の外・初回描画
 * （lastRoutes が空）を除く。guard 拒否はここに到達しない（D4）。
 *
 * - `announce="title"`: commit 時点の document.title のスナップショットを
 *   live region へ書き込む（D2）。<wcs-head> の静的 title は mutate() 内で同期に
 *   差し替わるため、ここでは必ず新ルートの値が読める。バインド title の遅延窓・
 *   ナビゲーション外の title 変化・同一 title 連続遷移の再読み上げには追従しない
 *   （README の明記された制限）。
 * - `focus="heading"`: リーフ route が挿入した内容の最初の可視 h1〜h6 に
 *   tabindex="-1" を付けて focus() する。可視見出しが無ければ、仕様既定の
 *   focusReset（after-transition）を自前で再現する — [autofocus] があればそこへ、
 *   無ければ blur で body へ落とす（§3-4 の規定）。focus= オプトインは Navigation
 *   API 経路で focusReset: "manual" を渡してブラウザ既定を止めているため、旧
 *   フォーカス要素（永続ナビのリンク等）が遷移後も生き残るケースでは、ここで
 *   落とさない限りフォーカスが前画面に取り残される。
 */
function applyA11yPolicies(routerNode, matchResult) {
    if (routerNode.announcePolicy === "title") {
        const region = routerNode.a11yRegion;
        if (region !== null) {
            region.textContent = document.title;
        }
    }
    if (routerNode.focusPolicy === "heading") {
        // matchRoutes / fallbackRoute の構成上 routes は常に 1 件以上
        const leaf = matchResult.routes[matchResult.routes.length - 1];
        const heading = findFirstHeading(leaf.childNodeArray);
        if (heading !== null) {
            if (!heading.hasAttribute("tabindex")) {
                heading.setAttribute("tabindex", "-1");
            }
            heading.focus();
        }
        else {
            // 仕様既定の focusReset の再現（優先順も仕様と同じ: [autofocus] → body）。
            // フォールバック経路（pushState）にはブラウザのリセットが元々無いため、
            // ここで両経路の挙動が揃う（§3-2 の scroll と同じ構図）。
            const autofocus = document.querySelector("[autofocus]");
            if (autofocus !== null) {
                autofocus.focus();
            }
            else if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
            }
        }
    }
}
/**
 * リーフ route のトップレベルノード列を document order で走査し、最初の可視の
 * 見出しを返す。祖先 route の内容へは遡らない — 読者が「新しい画面」と認識する
 * 単位はリーフである（docs/a11y-design.md §3-4）。ルート内容は Comment placeholder
 * の兄弟として挿入されるため安定した「箱」が無く、内容から探すのが唯一の現実解。
 *
 * 非表示（hidden / display:none 等）の見出しへの focus() は no-op になるため、
 * checkVisibility でスキップする。未実装環境（happy-dom）では可視扱い。
 */
function findFirstHeading(nodes) {
    for (const node of nodes) {
        if (node.nodeType !== Node.ELEMENT_NODE)
            continue;
        const element = node;
        if (/^H[1-6]$/.test(element.tagName)) {
            if (isVisible(element)) {
                return element;
            }
            continue;
        }
        for (const descendant of element.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
            if (isVisible(descendant)) {
                return descendant;
            }
        }
    }
    return null;
}
function isVisible(element) {
    return element.checkVisibility?.() !== false;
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

/**
 * ルートの内容を `route.held` へ持ち出す: placeholder から `route.endMarker` までの範囲。
 * state が描いた行・枝とアンカーは childNodeArray に無いので、範囲で持つ。範囲の外へ
 * 移された自分のノード（body のダイアログ）は元の順の位置で持ち、親の無いもの
 * （アンカーに置き換えられた template）は戻さない。すでに持っていれば何もしない
 * （重なったナビゲーションが二度隠しても、持っている内容を失わない）。
 */
function holdRoute(route) {
    if (route.held !== null) {
        return;
    }
    // Decide which nodes go, and in which order, before moving any: a move runs disconnectedCallback.
    const nodes = rangeOf(route);
    const top = new Set(nodes);
    const outer = [...nodes, ...route.childNodeArray];
    let prev = null;
    for (const node of route.childNodeArray) {
        if (top.has(node)) {
            prev = node;
        }
        else if (node.parentNode !== null && !outer.some((other) => other !== node && other.contains(node))) {
            // an own node moved out of the range goes back where it was written (one inside another goes with it)
            nodes.splice(prev === null ? 0 : nodes.indexOf(prev) + 1, 0, node);
            top.add(node);
            prev = node;
        }
    }
    const held = document.createDocumentFragment();
    moveInto(held, nodes);
    held.appendChild(route.endMarker);
    route.held = held;
}
/** ルートの内容を隠す: パラメータを消し、内容を持ち出す */
function hideRoute(route) {
    route.clearParams();
    holdRoute(route);
}

/**
 * ルートへのパラメータ割り当て（setParams + 内容ノードへの data-bind /
 * LayoutOutlet 配送）。挿入とは独立に呼べるよう showRoute から抽出 —
 * SSR ハイドレーション（採用時は内容が既に DOM に居るため挿入しない）が
 * 同じ配送規則を共有する（docs/ssr-router-design.md §4）。
 *
 * connectedCallback が呼ばれる前に、プロパティにパラメータを割り当てる必要が
 * あるため（挿入時にパラメータはすでに設定されている必要がある）、showRoute は
 * これを挿入より先に呼ぶ。
 */
function assignRouteParams(route, matchResult) {
    const params = {};
    const typedParams = {};
    for (const key of route.paramNames) {
        params[key] = matchResult.params[key];
        typedParams[key] = matchResult.typedParams[key];
    }
    route.setParams(params, typedParams);
    for (const node of route.childNodeArray) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node;
            element.querySelectorAll('[data-bind]').forEach((e) => {
                assignParams(e, route.typedParams);
            });
            if (element.hasAttribute('data-bind')) {
                assignParams(element, route.typedParams);
            }
            element.querySelectorAll(config.tagNames.layoutOutlet).forEach((layoutOutlet) => {
                layoutOutlet.assignParams(route.typedParams);
            });
            if (element.tagName.toLowerCase() === config.tagNames.layoutOutlet) {
                element.assignParams(route.typedParams);
            }
        }
    }
}
/** Routes placed at least once: their written nodes are never placed again */
const placed = new WeakSet();
/**
 * ルートの内容を placeholder の後ろへ置く: `route.held` があればそれを、初めてなら元のノードと
 * `route.endMarker` を。表示中のルート（パラメータの変化）は、隠すときと同じく持ち出してすぐ戻す。
 * パラメータは先に割り当てておく（assignRouteParams）。
 */
function placeRoute(route) {
    const placeHolder = route.placeHolder;
    if (placeHolder.parentNode === null)
        return;
    if (placed.has(route) || route.endMarker.parentNode !== null) {
        // Shown before (again on a parameter change, or back from held): take it out as hiding does —
        // nothing to do when it is held — and put it back, so its custom elements reconnect and read the
        // new params. Never its written nodes again, even when other code removed the end mark: a
        // template the state replaced with its anchor would come back.
        holdRoute(route);
        placeHolder.after(route.held);
        route.held = null;
    }
    else {
        placeHolder.after(...route.childNodeArray, route.endMarker);
    }
    placed.add(route);
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/transition-runner.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// transition-runner protocol — how a package that mutates the DOM hands that
// mutation to whoever is arbitrating view transitions on the page.
//
// @wcstack/state and @wcstack/router must not depend on @wcstack/view-transition
// (zero runtime dependencies, independently publishable), so the arbiter installs
// itself on a well-known global symbol and the participants look it up lazily.
// No arbiter installed means the mutation is invoked directly, synchronously —
// byte-for-byte the behavior these packages had before the protocol existed.
//
// docs/view-transition-design.md §4 is the normative description.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/transition-runner.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/transitionRunner.ts). Those copies are generated — do not edit them.
/**
 * Global key the arbiter installs itself under. `Symbol.for` so independently
 * loaded copies of this file (two CDN bundles on one page) still agree.
 */
const TRANSITION_RUNNER_KEY = Symbol.for("wcstack.transition-runner");
/**
 * The installed arbiter, or null when there is none, it speaks a version this
 * reader does not, or it does not accept this participant.
 *
 * Looked up on every call rather than cached: the tag can be added, removed, or
 * reconfigured at any point in a page's life, and a stale cache would either
 * animate what the author just switched off or miss what they switched on.
 */
function getTransitionRunner(source) {
    const candidate = globalThis[TRANSITION_RUNNER_KEY];
    if (candidate === undefined || candidate === null)
        return null;
    if (candidate.protocol !== "wcs-transition-runner")
        return null;
    if (typeof candidate.version !== "number" || candidate.version < 1)
        return null;
    if (typeof candidate.run !== "function")
        return null;
    if (typeof candidate.accepts !== "function" || !candidate.accepts(source))
        return null;
    return candidate;
}
/**
 * Run `mutate` under the installed arbiter, or directly when there is none.
 *
 * Returns `undefined` in the no-arbiter case instead of a resolved promise: the
 * state drain calls this on every batch, and awaiting is a caller's choice, not
 * an allocation the common path should pay for. `await` accepts both.
 */
function runTransition(source, mutate, types) {
    const runner = getTransitionRunner(source);
    if (runner === null) {
        mutate();
        return undefined;
    }
    return runner.run(mutate, { source, types });
}

/**
 * 「後から差し込んだノードのバインドは効かない」ことを loud に報告する。
 *
 * `data-wcs` のバインドは、`@wcstack/state` がバインドを構築した時点で document に
 * 居たノードにしか作られない。router が後から差し込むノード —— 非活性ルートの内容
 * （`hideRoute` が切り離しているので走査されない）と `<wcs-head>` が head へ映す
 * クローン（元ノードとは別物）—— はどちらもその時点に存在せず、バインドは決して
 * 届かない。何度ナビゲーションを往復しても回復しない。
 *
 * **挙動は変えない。** 変えるのは「黙って空になる」を「原因を指す警告」にすること
 * だけである。症状（見出しが空・`<title>` が消える）は原因（バインド構築の時点）から
 * 遠く、しかも例外も出ないため、これまで気づく手立てが無かった。
 *
 * 恒久的な解決は binder プロトコル（docs/binder-protocol-design.md）で別途決める。
 *
 * 警告は要素ごとに 1 回。壊れている場合にのみ走るので、正常系のコストはゼロ。
 */
const warned$1 = new WeakSet();
/** `data-wcs`。router は state の config を読めないので既定名を直接持つ */
const BIND_ATTRIBUTE = "data-wcs";
function hasBinding(element) {
    return element.hasAttribute(BIND_ATTRIBUTE) || element.querySelector(`[${BIND_ATTRIBUTE}]`) !== null;
}
/**
 * @param element 差し込まれるサブツリーの根
 * @param where   利用者が原因を特定できる位置の説明（例: `<wcs-route path="/about">`）
 * @param remedy  その位置に固有の回避策
 */
function warnUnboundMarkup(element, where, remedy) {
    if (warned$1.has(element) || !hasBinding(element)) {
        return;
    }
    warned$1.add(element);
    // 判定は **DOMContentLoaded まで**遅らせる。router の auto バンドルは state の
    // ものより先に走るので、`<wcs-head>` が差し出す時点では binder がまだ居ない。
    // そこで即断すると、この直後に正しく束ねられるノードを「壊れている」と報告する。
    //
    // タイマーでは足りない。deferred な module script はパース完了後に実行されるので、
    // `setTimeout(0)` は state の auto バンドルより**先に発火しうる**（実測）。
    // DOMContentLoaded は全 deferred script の実行後に発火するので、そこでは決着している。
    //
    // 見るのは「束ね終わったか」ではなく **binder が居るか**。バインド構築は
    // インライン state モジュールの読み込みを挟むので完了はさらに後になりうるが、
    // binder が居るなら保留キューはいずれ引き取られるので報告する理由が無い。
    whenLoadOrderSettled(() => {
        if (getBinder() !== null || wasBoundBy(element)) {
            return;
        }
        console.warn(`[@wcstack/router] ${where} contains ${BIND_ATTRIBUTE} bindings that will never be applied. ` +
            `A binding exists only for nodes that were in the document when @wcstack/state built its ` +
            `bindings, and these nodes were not. They will render empty. ${remedy}`);
    });
}
function whenLoadOrderSettled(check) {
    if (document.readyState !== "complete") {
        // `load` を待つ。`DOMContentLoaded` では足りない —— deferred script の実行中は
        // readyState が既に `"interactive"` なので「まだ loading か」では判別できず、
        // DOMContentLoaded を待つつもりが即断になる（実測）。`load` は必ず発火し、
        // 全 deferred script より確実に後に来る。診断なので多少遅くて構わない。
        window.addEventListener("load", check, { once: true });
        return;
    }
    // 起動後の挿入（ナビゲーション）。読み込み順はとうに決着している。
    check();
}

/**
 * A navigation another one took over — a guard's redirect, a newer navigation — rejects with an
 * `AbortError` (Navigation API). That is the designed outcome, not a failure: the write surfaces
 * (`navigateUrl` / `replaceUrl`) and the guard's fallback do not report it (docs/seam-apps.md,
 * router-auth — `navigateUrl` to a guarded page logged "navigate failed: AbortError").
 */
function isAbortError(error) {
    return error?.name === "AbortError";
}

/** 続けて起きた guard のリダイレクトの数（guard 相を通った遷移で数え直す） */
const redirectCounts = new WeakMap();
/** これを超えて続くリダイレクトはループとして止める（docs/seam-apps.md、router-auth） */
const MAX_GUARD_REDIRECTS = 10;
/**
 * 差し込んだルート内容を binder へ渡す。binder が居なければ、バインドが効かない
 * ことを 1 回だけ報告する。
 *
 * 挿入の**後**に呼ぶ。`bind()` は初期値の適用まで同期で行うので、挿入前に呼ぶと
 * まだ document に居ないノードを走査することになる。
 *
 * binder が居ないのは state を読み込んでいないページで、そこでは `data-wcs` が
 * そもそも動かない。報告に直し方まで書くのは、これが仕様の穴ではなく**分担の
 * 境界**だからである（examples/router-spa と examples/router-i18n が同じ分担）。
 */
function bindRouteContent(route) {
    for (const node of route.childNodeArray) {
        if (node.nodeType !== 1)
            continue;
        if (node.isConnected) {
            if (bindSubtree(node, ROUTE_RANGE))
                continue;
        }
        else if (getBinder() !== null) {
            // Not in the document: the content of a route inside a <wcs-layout> whose template is still
            // loading. A binder must not take a detached subtree (3.x binds it detached, and its event
            // bindings fail as disconnected); the layout outlet hands it over once it has placed it.
            continue;
        }
        warnUnboundMarkup(node, `<${node.tagName.toLowerCase()}> inside a route`, `Load @wcstack/state on this page, or render data-driven markup outside ` +
            `<wcs-router> — bind the router's \`path\` into state and gate the markup ` +
            `with <template data-wcs="if: …">. See examples/router-i18n.`);
    }
}
/**
 * ガード相の単独実装。何も触らずに全ルートの guardCheck を待ち、GuardCancel なら
 * フォールバックへの再ナビゲートを予約して false を返す。
 *
 * リダイレクトは設計どおりの使い方なので、コンソールには何も出さない（ガードが例外を投げたときだけ、それを報告する）。履歴は**置き換える** —
 * 守られた URL は表示されていないので「戻る」の行き先にしない（push だと、戻るたびに同じ
 * リダイレクトへ戻される）。初期化（connectedCallbackPromise）の後で行う — 初期化中の遷移は
 * navigate リスナに捕まらず、文書ごと読み直される。guard 同士が送り合うループは
 * MAX_GUARD_REDIRECTS 回で止めてエラーにする。
 *
 * showRouteContent の相 1 であると同時に、SSR ハイドレーション
 * （docs/ssr-router-design.md §4 — 採用はレンダリング最適化であって認可の
 * スキップではない）からも同じ規則で呼ばれるため抽出した。
 *
 * `superseded` が真なら（ガードを待つ間に次のナビゲーションが始まった）、結果が通過でも
 * 拒否でも false を返し、リダイレクトもしない — 利用者はもう別の場所へ向かっている。
 */
async function runGuardPhase(routerNode, matchResult, superseded = () => false) {
    try {
        // guard がオブジェクトを返したルートのデータを親→子の順で浅くマージし、
        // matchResult.data に載せる（applyRoute / SSR 採用が commit へ運ぶ）。
        // 何も返らなければ null — 「このナビゲーションにデータ無し」を明示する
        let data = null;
        for (const route of matchResult.routes) {
            const routeData = await route.guardCheck(matchResult);
            if (routeData) {
                data = data === null ? routeData : Object.assign({}, data, routeData);
            }
        }
        if (superseded())
            return false;
        matchResult.data = data;
        redirectCounts.delete(routerNode);
    }
    catch (e) {
        if (e instanceof GuardCancel) {
            if (superseded())
                return false;
            if (e.failure !== undefined) {
                console.error(`[@wcstack/router] [wcs/guard-failed] A guard failed on the way to "${matchResult.path}": the route is not entered, ` +
                    `and the navigation redirects to "${e.fallbackPath}", as when a guard returns false.`, e.failure.error);
            }
            const count = (redirectCounts.get(routerNode) ?? 0) + 1;
            if (count > MAX_GUARD_REDIRECTS) {
                redirectCounts.delete(routerNode);
                console.error(`${config.tagNames.router}: guard redirect loop — stopped after ${MAX_GUARD_REDIRECTS} redirects in a row ` +
                    `(the last: ${matchResult.path} → ${e.fallbackPath}). The guards of these routes send each other back and forth.`);
                return false;
            }
            redirectCounts.set(routerNode, count);
            routerNode.connectedCallbackPromise
                .catch(() => { })
                .then(() => routerNode.guardRedirect(e.fallbackPath))
                .catch((err) => {
                if (!isAbortError(err))
                    console.error('Fallback navigation failed:', err);
            });
            return false;
        }
        else {
            throw e;
        }
    }
    return true;
}
/**
 * ルートコンテンツを表示する。
 *
 * 二相構成（docs/view-transition-design.md §7.1）:
 *   1. ガード相 — 何も触らずに全ルートの guardCheck を待つ。
 *   2. 変更相 — 旧ルートの hide と新ルートの show を「ひとまとまりの DOM 変更」
 *      として transition arbiter に渡す。arbiter が居なければ同期実行され、
 *      従来と同じ挙動になる。ただし初回描画は渡さない（下記）。
 *
 * ガードを変更相の中に入れないのは、更新コールバックの中で任意の await を
 * 走らせると遷移が開きっぱなしになるため（ブラウザの猶予は約 4 秒）。
 * 相を分けたことで「ガードが拒否したのに旧ルートだけ先に消えている」という
 * 順序の歪みも同時に解消している。
 *
 * `beforeChange` はガード相を通った後、変更相の前に呼ぶ（applyRoute はここで commit する）。
 *
 * `displayed` は画面に出ているルートの持ち主（applyRoute は outlet を渡す）。変更相はこれと
 * **当てる時点で**比べ、当てたらこれを書き換える。遷移に渡した変更は後で当たるので、
 * `lastRoutes`（呼んだ時点のルート）と比べると、前の遷移が当たる前に始まった次の
 * ナビゲーションは前の遷移の前のルートと比べてしまう — 戻るの 1 フレーム以内の進むは
 * 自分のルートを「もう出ている」と読んで何も置かず、URL と画面が食い違った
 * （docs/seam-apps.md、homeroom の取り込み）。裁定者は変更を渡された順に当てる。
 *
 * `superseded` はこのナビゲーションが後のナビゲーションに追い越されたか（runGuardPhase）。
 *
 * @returns ガードチェックを通過してコンテンツ表示が成立した場合 true、
 *          GuardCancel により中断（フォールバックへ再ナビゲート）した場合と、ガードを待つ間に
 *          追い越された場合は false。
 *          呼び出し側（applyRoute）は false の場合、router.path / outlet.lastRoutes を
 *          更新しないことで「拒否されたパスでの path-changed 発火」を防ぐ。
 */
async function showRouteContent(routerNode, matchResult, lastRoutes, beforeChange, displayed = { lastRoutes }, superseded) {
    // --- ガード相 ---
    if (!(await runGuardPhase(routerNode, matchResult, superseded))) {
        return false;
    }
    // 中身を描く前（applyRoute の commit — 中身のバインディングがこの遷移の出力を読めるように）
    beforeChange?.();
    // --- 変更相 ---
    const routesSet = new Set(matchResult.routes);
    const mutate = () => {
        // 当てる時点で出ているルートと比べる（上の `displayed`）
        const previous = displayed.lastRoutes;
        const lastRouteSet = new Set(previous);
        // Hide previous routes
        for (const route of previous) {
            if (!routesSet.has(route)) {
                hideRoute(route);
            }
        }
        // The routes to show (new ones, ones whose params changed, and every one under the first of
        // them) get their params first, all of them: putting a parent back moves its children's content
        // too, and their connectedCallback must already see the new params.
        const shown = [];
        for (const route of matchResult.routes) {
            if (shown.length > 0 || !lastRouteSet.has(route) || route.shouldChange(matchResult.params)) {
                shown.push(route);
                assignRouteParams(route, matchResult);
            }
        }
        let moved = false;
        for (const route of shown) {
            const again = lastRouteSet.has(route);
            // A route shown again under one shown again was moved along with it: not twice.
            if (!(again && moved)) {
                placeRoute(route);
            }
            moved ||= again;
            // 挿入の後。出ているルートが無いところへ置く内容（初回描画、どのルートにも
            // 当たらなかった後の最初のルート）は、binder がまだ居なければ渡さない: state の
            // 最初の走査がそのとき document に居るものを拾うので、渡す必要も報告する必要も無い。
            // binder がもう居るなら、その走査は済んでいるかもしれない — 時間のかかるガード
            // （`await import()`）がページを読み込むナビゲーションをリダイレクトすると、行き先の
            // 内容は走査の後に置かれ、何も束縛されなかった（docs/seam-apps.md、ekiden-entry）。
            // `bind()` は冪等なので、走査に間に合っていた分を渡しても壊れない。
            if (!again && (previous.length > 0 || getBinder() !== null)) {
                bindRouteContent(route);
            }
        }
        displayed.lastRoutes = matchResult.routes;
    };
    // 初回描画（＝置き換える旧ルートが無い）は遷移に渡さない。state 側の
    // 「初期レンダリングは決して包まない、包むのは drain だけ」と同じ規則で、
    // 理由も同じ: 差し替えではなく入場であり、対比すべき旧状態が無い。入場は
    // @starting-style の担当（docs/view-transition-design.md §1）。
    //
    // これは好みの問題ではない。router の初期化は最初のルート適用を await するが、
    // その時点のドキュメントはまだ最初の描画を終えていない。そこで開始した遷移は
    // Chromium で更新コールバックが呼ばれないまま留まることがあり、_initialize が
    // 永久に解決しなくなる（ページが白いまま・path が空のまま）。実ブラウザでのみ
    // 再現するので e2e/tests/view-transition.spec.ts が唯一の回帰テストになる。
    let pending;
    if (lastRoutes.length === 0) {
        mutate();
    }
    else {
        pending = runTransition("router", mutate);
    }
    // arbiter が居ないときは同期適用済みで undefined が返る。そこで await すると
    // 無条件に 1 tick 増えて、既存のナビゲーション完了タイミングが変わってしまう。
    if (pending !== undefined) {
        await pending;
    }
    return true;
}

/** router ごとの、最後に始まったナビゲーションの番号（追い越されたナビゲーションを見分ける） */
const latestNavigation = new WeakMap();
/**
 * ルートを適用する。返り値は committed — guard 拒否（GuardCancel）で中断された
 * 場合のみ false。呼び出し側はこれで commit 後の処理（フォールバック経路の
 * スクロール等）をゲートできる（docs/a11y-design.md §3-2 / D4）。
 *
 * `search` は現在 URL のクエリ（"?k=v" 形式または ""）。隠れた `window.location`
 * 読みにせず呼び出し元が明示供給する（docs/router-state-contract-design.md §3.6 —
 * テスト容易性と権威の明示のため）。
 */
async function applyRoute(routerNode, outlet, fullPath, lastPath, search = "", 
/** appended to the "No route matched" error (the router's first navigation: a missing basename) */
hint = "") {
    const path = sliceBasename(fullPath, routerNode.basename);
    // このナビゲーションの番号。ガードを待つ間に次のナビゲーションが始まったら（読み込み中に別のリンク）、
    // ガード相の後で何もせずに降りる — 当てると、URL は後のナビゲーションのまま前のルートが画面に出た
    // （4.11 までは両方のルートが出た。docs/seam-apps.md、homeroom の取り込み）。クエリだけの
    // ナビゲーションも追い越す
    const navigation = (latestNavigation.get(routerNode) ?? 0) + 1;
    latestNavigation.set(routerNode, navigation);
    const superseded = () => latestNavigation.get(routerNode) !== navigation;
    // same-match 高速パス（docs/router-state-contract-design.md §4.4）。
    // guard はルートへの進入を守るものであり、クエリ変化は進入ではない —
    // matchRoutes / guard 相 / showRouteContent をスキップし、transition-runner にも
    // 渡さず（DOM mutation が無いのに arbiter へ空遷移を依頼しない）、a11y の
    // 再アナウンスもしない。search を commit し、§3.4 の規範で発火する
    // （この場合 search-changed のみが発火し得る）。
    if (routerNode.isSameMatch(path)) {
        routerNode.commitNavigation({
            params: routerNode.params,
            typedParams: routerNode.typedParams,
            routeName: routerNode.routeName,
            // guard 相を通らないので data も据え置き（同一性を保ち data-changed を発火させない）
            data: routerNode.data,
            search,
            path,
        });
        return true;
    }
    let matchResult = matchRoutes(routerNode, path);
    if (!matchResult) {
        if (routerNode.fallbackRoute) {
            matchResult = {
                routes: [routerNode.fallbackRoute],
                params: {},
                typedParams: {},
                path: path,
                lastPath: lastPath
            };
        }
        else {
            raiseError(`${config.tagNames.router} No route matched for path: ${path}${hint}`);
        }
    }
    matchResult.lastPath = lastPath;
    // guard 相の第 3 引数（IGuardContext.searchParams）が commit と同じクエリを読めるように供給する
    matchResult.search = search;
    const lastRoutes = outlet.lastRoutes;
    // guard 相を通ったら、中身を描く前に commit する（path-changed だけ描いた後）。中身の
    // バインディングが最初からこの遷移の params / data を読めるように（Router.commitNavigation）。
    // GuardCancel で中断された場合は commit しない（拒否されたパスでの発火を防ぐため）。
    // outlet.lastRoutes は変更相が当てたときに書き換える（遷移を待った後のここではない — 遷移の中で
    // 待つ間に次のナビゲーションが当てたルートを、前のナビゲーションが古い値で上書きする）
    const committed = await showRouteContent(routerNode, matchResult, lastRoutes, () => {
        // routeName は最深マッチの name。fallback 時は fallback ルートの name（D8）。
        routerNode.commitNavigation({
            params: matchResult.params,
            typedParams: matchResult.typedParams,
            routeName: matchResult.routes[matchResult.routes.length - 1]?.name ?? "",
            // guard 相（runGuardPhase）が集めたロード済みデータ。無ければ null に戻る
            data: matchResult.data ?? null,
            search,
            path,
        }, true);
    }, outlet, superseded);
    if (!committed)
        return false;
    routerNode.releasePath();
    // 遷移を待つ間に追い越された（戻るの直後の進む）: 変更は当たっているが、フォーカスとアナウンスは
    // 後のナビゲーションのもの
    if (superseded())
        return true;
    // オプトインの focus/announce は commit 直後・mutate() の外で適用する（D3）。
    // 初回描画（lastRoutes が空）では動かない — ページロードはブラウザの担当で、
    // view-transition の「初回は包まない」と同じ判定・同じ理由（§3-5）。
    // guard 拒否は上の return false で既に抜けている（D4）。
    if (lastRoutes.length > 0) {
        applyA11yPolicies(routerNode, matchResult);
    }
    return true;
}

function getNavigation() {
    const nav = window.navigation;
    if (!nav) {
        return null;
    }
    if (typeof nav.addEventListener !== "function" || typeof nav.removeEventListener !== "function") {
        return null;
    }
    return nav;
}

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

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/upgrade-properties.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
function hasAccessorOnPrototype(target, name) {
    let proto = Object.getPrototypeOf(target);
    while (proto !== null) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (descriptor !== undefined) {
            return typeof descriptor.get === "function" || typeof descriptor.set === "function";
        }
        proto = Object.getPrototypeOf(proto);
    }
    return false;
}
// 属性になってしまったオブジェクトの入力（`files="[object File]"`）を、要素ごとに 1 回だけ言う。
// React 19 は定義前の要素にプロパティが無いのでオブジェクトを属性に書き、Vue の `.attr` も
// 書く。要素はその入力をプロパティでしか読まないので、何も受け取らず、何も言わなかった
// （docs/seam-apps.md、fw-inventory）。
const toldObjectAttribute = new WeakSet();
function warnObjectAttribute(element, name, value) {
    if (toldObjectAttribute.has(element))
        return;
    toldObjectAttribute.add(element);
    const tag = element.localName ?? "element";
    console.warn(`[wcs/input-as-attribute] <${tag}> has the attribute ${name}="${value}": an object was written as an ` +
        `attribute, so the element did not receive it. A framework does that when the property is set before the ` +
        `element's definition loads (React 19), or when told to (Vue's .attr). Load the definition before rendering, ` +
        `or assign the property through a ref (Vue: .prop). (Said once per element.)`, element);
}
/**
 * `connectedCallback` の先頭で呼ぶ。宣言済み input のうち upgrade 前の代入で
 * accessor をシャドウしている own プロパティを、delete → 再代入で setter に通し直す。
 *
 * - 冪等: 再代入は accessor を通るので own プロパティは残らず、2 回目以降は no-op。
 * - 宣言に `inputs` が無い要素、`wcBindable` を持たない要素では何もしない。
 * - 値の意味は変えない。今まで捨てられていた代入が届くようになる一方向の変化。
 * - 値が `[object …]` の属性（属性に書かれてしまったオブジェクトの入力）は、要素ごとに 1 回警告する。
 */
function upgradeProperties(element) {
    const declaration = element.constructor?.wcBindable;
    const inputs = declaration?.inputs;
    if (inputs === undefined)
        return;
    const getAttribute = element.getAttribute;
    for (const input of inputs) {
        const name = input.name;
        const attribute = typeof getAttribute === "function" ? getAttribute.call(element, name.toLowerCase()) : null;
        if (attribute !== null && attribute.startsWith("[object "))
            warnObjectAttribute(element, name, attribute);
        if (!Object.prototype.hasOwnProperty.call(element, name))
            continue;
        if (!hasAccessorOnPrototype(element, name))
            continue;
        const record = element;
        const value = record[name];
        delete record[name];
        record[name] = value;
    }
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

/**
 * 素のフラグメントへのリンク（`<a href="#main">` — スキップリンク）は、ページの中の移動
 * （docs/seam-apps.md、city-library）。
 *
 * SPA は `<base href="/">`（多言語なら `<base href="/ja/">`）を置くので、`#main` は
 * `/#main` へ解決される: `/search?q=a` で押すと、router がそれを受けてホームのルートへ
 * 移っていた。書いたままの `href` がフラグメントだけのリンクは、今のページのそのフラグメントへ
 * 移る — `<base>` の無いページでブラウザがするのと同じナビゲーションで。
 */
/**
 * `a` / `area` の、書いたままの `href` がフラグメントだけ（`#…`、`#` 単独も）ならその値。
 * そうでなければ null（`/faq#x`・`?q=b#x` は別のページへのリンク）。
 */
function fragmentHref(element) {
    if (!element || (element.localName !== "a" && element.localName !== "area"))
        return null;
    // URL の解析と同じく、前後の空白は除く
    const href = element.getAttribute("href")?.trim();
    return href !== undefined && href.startsWith("#") ? href : null;
}
/**
 * HTML の "find a potential indicated element": その id を持つ要素、無ければその name を持つ `<a>`。
 * 書いたままの値で探し、見つからなければパーセントデコードした値で探す（"select the indicated part"）。
 */
function findIndicatedElement(fragment) {
    if (fragment === "")
        return null;
    const find = (value) => document.getElementById(value) ??
        Array.from(document.getElementsByName(value)).find((el) => el.localName === "a") ??
        null;
    const found = find(fragment);
    if (found !== null)
        return found;
    let decoded;
    try {
        decoded = decodeURIComponent(fragment);
    }
    catch {
        return null;
    }
    return decoded === fragment ? null : find(decoded);
}
/** URL がフラグメントを除いて今のページの URL と同じか（そこへのナビゲーションはフラグメントのナビゲーション） */
function isCurrentPage(url) {
    const here = new URL(window.location.href);
    const there = new URL(url);
    here.hash = "";
    there.hash = "";
    return here.href === there.href;
}
/**
 * リンクがこのウィンドウで開くか（`target` も `<base target>` も無い、または `_self`）。
 * 別のウィンドウ・タブで開くリンクは、そこでのナビゲーション（ブラウザに任せる）。
 */
function opensInThisWindow(link) {
    const target = link.getAttribute("target") ?? document.querySelector("base[target]")?.getAttribute("target") ?? "";
    return target === "" || target.toLowerCase() === "_self";
}
/**
 * NavigateEvent が sourceElement（ナビゲーションを起こしたリンク）を持つか。Chromium・Firefox・
 * Safari の今の版は持つ。持たない（古い Chromium の Navigation API）なら、リンクは click で拾う。
 */
function navigateEventHasSource() {
    const ctor = globalThis.NavigateEvent;
    return typeof ctor === "function" && "sourceElement" in ctor.prototype;
}
/** 自分でフォーカスを受ける要素（tabindex を足すとタブ順から外れてしまうもの） */
const FOCUSABLE = "a[href], area[href], button, input, select, textarea, iframe, summary, [contenteditable], audio[controls], video[controls], [tabindex]";
/**
 * フラグメントが指す要素へフォーカスを移す。フォーカスできない要素（`<main>`・見出し・`<a name>`）には
 * `tabindex="-1"` を足す（`focus="heading"` と同じ）。スクロールはフラグメントのナビゲーション
 * （ブラウザ）がする: ここでは動かさない — `scroll-margin` も `scroll-behavior: smooth` も効いたまま。
 */
function focusFragmentTarget(fragment) {
    const target = findIndicatedElement(fragment);
    if (target === null)
        return;
    if (!target.matches(FOCUSABLE)) {
        target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
}
/**
 * ページの中の移動: URL を今のパスとクエリ＋そのハッシュにする。`<base>` の無いページで
 * ブラウザがするのと同じフラグメントのナビゲーション（`location.assign`）— 履歴は push、
 * 今と同じ URL なら replace、スクロールは指す要素へ（`#` / `#top` は先頭へ）、`hashchange`
 * と `:target` もそのまま。ルートの遷移ではないので、どの router も受けない。
 */
function navigateToFragment(href) {
    // 解決の基準は文書の URL（<base> ではない）
    const url = new URL(href, window.location.href);
    window.location.assign(url.href);
    focusFragmentTarget(url.hash.slice(1));
}

const EMPTY_RECORD = Object.freeze({});
/**
 * AppRoutes - Root component for @wcstack/router
 *
 * Container element that manages route definitions and navigation.
 */
class Router extends HTMLElement {
    /**
     * @wcstack/server の待機プロトコル（docs/ssr-router-design.md §3.2）。
     * renderToString はこのフラグを持つ要素の connectedCallbackPromise を待って
     * からシリアライズする — 初期ルート適用の完了がサーバー出力に反映される。
     */
    static hasConnectedCallbackPromise = true;
    static wcBindable = routerBindable;
    _outlet = null;
    _template = null;
    _routeChildNodes = [];
    _basename = '';
    _path = '';
    _initialized = false;
    _fallbackRoute = null;
    _listeningPopState = false;
    _listeningNavigate = false;
    _listeningClick = false;
    _navigateUrl = null;
    _replaceUrl = null;
    _disconnectedDuringInit = false;
    _initializing = false;
    _a11yRegion = null;
    // 観測面の内部値（docs/router-state-contract-design.md §3）。露出オブジェクトは
    // frozen スナップショット — params は router の所有物であり、消費側の変異は
    // silent corruption ではなく loud failure にする。
    _params = EMPTY_RECORD;
    _typedParams = EMPTY_RECORD;
    _searchParams = EMPTY_RECORD;
    _routeName = '';
    // guard 相のロード済みデータ。frozen にしない — 作者が返したオブジェクトをそのまま
    // 露出する（state 側で保持・変異されうる作者所有の値。params とは所有者が違う）
    _data = null;
    /** 最初の成功 commit を通過したか（§4.4 の初回ガード） */
    _hasCommitted = false;
    /** commitNavigation(…, true) が path-changed の発火を保留している（releasePath で発火） */
    _pathHeld = false;
    /** 自分の navigate() / replace() が離脱の確認を済ませて navigation.navigate() を呼んでいる間 */
    _leaveChecked = false;
    /** 離脱が確認された: 次の commit まで（その遷移の guard のリダイレクトで聞き直さない） */
    _leaveConfirmed = false;
    /** ページを離れるナビゲーションが確認された: beforeunload で二度聞かない（次のタスクで戻す） */
    _unloadConfirmed = false;
    /** leaveHold が止めているナビゲーション（leaving はその path）。止めていなければ null */
    _held = null;
    /** proceed() が始めたナビゲーション: 次の commit まで止めない（その遷移の guard のリダイレクトも） */
    _proceeding = false;
    /** 取り消せなかった戻る / 進むを、止めた項目へ戻している: その項目の key（戻る遷移は描き直さない） */
    _revertingTo = null;
    /** guardRedirect() が replace() を呼んでいる間（_performNavigation が同期の頭で読む） */
    _redirecting = false;
    _listeningUnload = false;
    _connectedCallbackPromise;
    _resolveConnectedCallback = null;
    _rejectConnectedCallback = null;
    constructor() {
        super();
        this._connectedCallbackPromise = new Promise((resolve, reject) => {
            this._resolveConnectedCallback = resolve;
            this._rejectConnectedCallback = reject;
        });
        // 初期化の失敗は reject として配管するが、この Promise は readiness プロトコルの
        // 消費者（renderToString / @wcstack/testing の mount）が居るときだけ await される。
        // 誰も await しない通常のページやユニットテストで reject を「未処理」として
        // 報告させないよう、ここで観測済みにしておく。await する側には従来どおり
        // reject が届く（別の consumer が付いても settled 結果は共有される）。
        this._connectedCallbackPromise.catch(() => { });
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    get a11yRegion() {
        return this._a11yRegion;
    }
    /**
     * `focus=` / `announce=` は有効値の union へ正規化して露出する。空文字やタイポは
     * 「ポリシーなし」= null — intercept の focusReset 決定（_onNavigateFunc）と
     * applyA11yPolicies の適用判定が同じ値を見るため、「manual だけ渡して実フォーカス
     * 移動が無い」不整合が構造的に起きない（docs/a11y-design.md §3-5）。
     */
    get focusPolicy() {
        return this.getAttribute('focus') === 'heading' ? 'heading' : null;
    }
    get announcePolicy() {
        return this.getAttribute('announce') === 'title' ? 'title' : null;
    }
    /**
     * `announce=` 用 live region を <wcs-router> 直下に空のまま用意する
     * （docs/a11y-design.md §3-4）。
     * - 告知より**前**から DOM に居ないと SR に読まれないため、announce 時の
     *   遅延生成はできない。
     * - outlet 配下はナビゲーションごとに破棄され、オプトインで shadow root にも
     *   なる。document.body 直下は router の寿命を超えて漏れ、マルチ router で
     *   競合する。よって配置は <wcs-router> 直下の一択。
     * - display:none は live region を殺すため、sr-only クリップで隠す。
     */
    _ensureA11yRegion() {
        if (this._a11yRegion !== null) {
            return;
        }
        const region = document.createElement('div');
        region.setAttribute('role', 'status');
        region.style.position = 'absolute';
        region.style.width = '1px';
        region.style.height = '1px';
        region.style.overflow = 'hidden';
        region.style.clipPath = 'inset(50%)';
        region.style.whiteSpace = 'nowrap';
        this.appendChild(region);
        this._a11yRegion = region;
    }
    /**
     * Normalize a URL pathname to a route path.
     * 共通実装は normalizePathname.ts を参照（Link との挙動整合のため）。
     */
    _normalizePathname(_path) {
        return normalizePathname(_path);
    }
    /**
     * Normalize basename.
     * 共通実装は normalizePathname.ts を参照。
     */
    _normalizeBasename(_path) {
        return normalizeBasename(_path);
    }
    _joinInternalPath(basename, to) {
        const base = this._normalizeBasename(basename);
        // accept "about" as "/about"
        let path = to.startsWith("/") ? to : "/" + to;
        path = this._normalizePathname(path);
        if (!base)
            return path;
        // keep "/app/" for root
        if (path === "/")
            return base + "/";
        return base + path;
    }
    _notifyLocationChange() {
        // For environments without Navigation API (and for Link active-state updates)
        window.dispatchEvent(new CustomEvent("wcs:navigate"));
    }
    _getBasename() {
        const base = new URL(document.baseURI);
        let path = base.pathname || "/";
        if (path === "/") {
            return "";
        }
        return this._normalizeBasename(path);
    }
    // 使われている basename（初期化で確定。初期化前は ""）。
    get basename() {
        return this._basename;
    }
    // `basename` は input（wcBindable.inputs）。値は basename 属性に書き、初期化（_initialize）が一度だけ
    // 読む — 初期化の後に書いても、ルーティングの基準は変わらない（属性を直接書き換えたときと同じ）。
    // undefined は最初の属性へ戻し、null は属性を外す（wc-bindable の producer ガイダンス P1 / P2）。
    // setter が無いと、プロパティへの代入（state 4.0 の書き込み、upgrade 前の代入の取り込み直し）が
    // TypeError になり、後者では connectedCallbackPromise が決着しなくなる。
    set basename(value) {
        reflectAttribute(this, "basename", value);
    }
    // `leaveConfirm` は input（属性は leave-confirm）。空でない文字列の間、別のルートへ出るナビゲーション
    // （リンク・戻る / 進む・navigate()）と、ページを離れる取り消せるナビゲーション（basename の外・別の
    // オリジンへのリンク、フォームの送信）の前に confirm(値) を出し、断られたら出ない。ページを閉じる・
    // 読み直すとき（と Navigation API の無いブラウザでページを離れるとき）はブラウザ自身の確認（beforeunload）。未保存の変更を守る口（docs/seam-apps.md、
    // router-admin — Navigation API を直接使うしかなかった）。null は属性を外し、undefined は最初の属性へ戻す。
    // 真偽値（`leaveConfirm: dirty`）は、true なら既定の文言で聞き、false なら聞かない — 文字列にすると
    // confirm("false") が遷移のたびに出ていた（docs/seam-apps.md、family-ledger）。
    get leaveConfirm() {
        return this.getAttribute("leave-confirm") || null;
    }
    set leaveConfirm(value) {
        reflectAttribute(this, "leave-confirm", value === true ? DEFAULT_LEAVE_CONFIRM : value === false ? null : value);
        this._syncBeforeUnload();
    }
    // `leaveHold` は input（属性は leave-hold、真偽値）。真の間、別のルートへのナビゲーション — リンク、戻る /
    // 進む、navigate() / navigateUrl — を確定させずに止め、行き先を `leaving` に出す。ページは自分のダイアログを
    // 出し、`proceed()`（行く）か `stay()`（留まる）で答える。leaveConfirm（ブラウザの confirm()）の、ページが
    // 答える形（React の useBlocker に当たる。docs/seam-apps.md の street-reports、v4-direction §5.28）。クエリだけの
    // ナビゲーション・最初の表示・proceed() の遷移（その guard のリダイレクトも）は止めない。ページを離れる
    // ナビゲーション（basename の外、読み直し、閉じる）は待てないので leaveConfirm / beforeunload のまま。
    get leaveHold() {
        return this.hasAttribute("leave-hold");
    }
    set leaveHold(value) {
        reflectBooleanAttribute(this, "leave-hold", value);
    }
    /** leaveHold が止めているナビゲーションの行き先（navigate() が受ける形）。止めていなければ null */
    get leaving() {
        return this._held?.path ?? null;
    }
    _setHeld(held) {
        if ((this._held?.path ?? null) === (held?.path ?? null) && this._held?.traverseKey === held?.traverseKey) {
            this._held = held;
            return;
        }
        this._held = held;
        this.dispatchEvent(new CustomEvent("wcs-router:leaving-changed", { detail: this.leaving, bubbles: true }));
    }
    /**
     * 止めるか: leaveHold が真で、最初の表示の後、proceed() の遷移でなく、別のルートへ出るもの。今の URL と同じ
     * パスへのもの（クエリだけ）は止めない — 前のナビゲーションの guard を待つ間は、URL は進み、ルートはまだ前の
     * もの（全数テストの [link(/g), hold, query]）。
     */
    _shouldHold(fullPath) {
        const normalized = this._normalizePathname(fullPath);
        return this.leaveHold && this._hasCommitted && !this._proceeding &&
            normalized !== this._normalizePathname(window.location.pathname) &&
            !this.isSameMatch(sliceBasename(normalized, this._basename));
    }
    /** leaving に出す形: basename の下のパス + クエリ + フラグメント（navigate() にそのまま渡せる） */
    _leavingPath(fullPath, search, hash) {
        return sliceBasename(this._normalizePathname(fullPath), this._basename) + search + hash;
    }
    /**
     * 止めたナビゲーションを行う（leaving への「行く」）。同じ種類で: リンク・navigate() は push、replace() /
     * replaceUrl は replace、戻る / 進むはその項目へ辿り直す。leaveHold のままでも止めない（その遷移の guard の
     * リダイレクトも）。止めていなければ何もしない。
     */
    async proceed() {
        const held = this._held;
        if (held === null)
            return;
        this._setHeld(null);
        this._proceeding = true;
        const navigation = getNavigation();
        if (held.traverseKey !== undefined && navigation?.traverseTo) {
            await navigation.traverseTo(held.traverseKey)?.finished;
            return;
        }
        await this._performNavigation(held.path, held.history === "replace");
    }
    /** 止めたナビゲーションを捨てる（leaving への「留まる」）。URL も画面も今のまま */
    stay() {
        this._setHeld(null);
    }
    _onBeforeUnload = (e) => {
        if (this.leaveConfirm !== null && !this._unloadConfirmed)
            e.preventDefault();
    };
    /** beforeunload は leaveConfirm がある間だけ聞く（リスナーがあるだけで bfcache を外すブラウザがある） */
    _syncBeforeUnload() {
        const want = this.isConnected && this.leaveConfirm !== null && !inSsr();
        if (want === this._listeningUnload)
            return;
        this._listeningUnload = want;
        if (want)
            window.addEventListener("beforeunload", this._onBeforeUnload);
        else
            window.removeEventListener("beforeunload", this._onBeforeUnload);
    }
    /**
     * 別のルートへ出る前の確認。断られたら false。leaveConfirm が無い・最初の表示の前・同じルート
     * （クエリだけの遷移）・確認済みの遷移の続き（guard のリダイレクト）では聞かない。
     */
    _confirmLeave(fullPath) {
        const message = this.leaveConfirm;
        if (message === null || !this._hasCommitted || this._leaveConfirmed ||
            this.isSameMatch(sliceBasename(this._normalizePathname(fullPath), this._basename))) {
            return true;
        }
        return (this._leaveConfirmed = window.confirm(message));
    }
    /**
     * ページを離れるナビゲーション（どの router も受けない）の確認。leaveConfirm の文言で聞き、断られたら
     * 取り消す。受け入れたら、そのナビゲーションの beforeunload で二度聞かない（Chromium では navigate の
     * 直後、次のタスクより前に来る。遅れて来るブラウザでは二度聞くだけ）。取り消せないもの（別の文書への
     * 戻る / 進む）と最初の表示の前は聞かない — beforeunload の側に任せる。
     */
    _confirmUnload(navEvent) {
        const message = this.leaveConfirm;
        if (message === null || navEvent.cancelable === false || !this._hasCommitted || this._unloadConfirmed)
            return;
        if (!window.confirm(message)) {
            navEvent.preventDefault?.();
            return;
        }
        this._unloadConfirmed = true;
        setTimeout(() => {
            this._unloadConfirmed = false;
        }, 0);
    }
    /** 同じ文書の別の router が受ける URL か（マルチ Router: そちらの遷移はページを離れない） */
    _ownedByAnotherRouter(fullPath) {
        for (const node of document.querySelectorAll(config.tagNames.router)) {
            if (node !== this && node instanceof Router && node._isOwnPath(fullPath))
                return true;
        }
        return false;
    }
    _getOutlet() {
        // outlet は自身の直後の兄弟だけ（docs/router-outlet-placement.md）。マルチ Router で router と
        // outlet を 1 対 1 に結ぶための規則で、SSR の採用経路もこの位置を前提にする。
        const next = this.nextElementSibling;
        if (next && next.matches(config.tagNames.outlet)) {
            return next;
        }
        // なければ新規作成して自身の直後に挿入する。別の場所に置かれた <wcs-outlet> は使わないので、
        // それがあれば黙って見過ごさずに警告する（ページは直後に描かれ、置いた outlet は空のまま）。
        warnMisplacedOutlet(this);
        const outlet = createOutlet();
        if (this.parentNode) {
            this.parentNode.insertBefore(outlet, this.nextSibling);
        }
        else {
            document.body.appendChild(outlet);
        }
        return outlet;
    }
    _getTemplate() {
        const template = this.querySelector("template");
        return template;
    }
    get outlet() {
        if (!this._outlet) {
            raiseError(`${config.tagNames.router} has no outlet.`);
        }
        return this._outlet;
    }
    get template() {
        if (!this._template) {
            raiseError(`${config.tagNames.router} has no template.`);
        }
        return this._template;
    }
    get routeChildNodes() {
        return this._routeChildNodes;
    }
    get path() {
        return this._path;
    }
    /**
     * applyRoute 内で設定される値です。
     */
    set path(value) {
        const changed = this._path !== value;
        this._path = value;
        if (changed) {
            this.dispatchEvent(new CustomEvent("wcs-router:path-changed", {
                detail: value,
                bubbles: true,
            }));
        }
    }
    get params() {
        return this._params;
    }
    get typedParams() {
        return this._typedParams;
    }
    get searchParams() {
        return this._searchParams;
    }
    get routeName() {
        return this._routeName;
    }
    get data() {
        return this._data;
    }
    /**
     * same-match 判定（docs/router-state-contract-design.md §4.4）。
     *
     * 比較は **basename スライス後の path 同士**（`_path` はスライス後で保存済み）。
     * 判定が必要な地点は 2 箇所 — `_onNavigateFunc` の intercept オプション決定時と
     * `applyRoute` の入口分岐 — で、両方がこの単一実装を呼ぶ。
     *
     * 初回ガード: 最初の成功 commit より前には適用しない。初期 `_path = ""` が
     * 正規化後パス（常に `/` 始まり）と一致しないため偶然安全だが、
     * normalizePathname の実装詳細に依存させず規範として明示する。
     */
    isSameMatch(path) {
        if (!this._hasCommitted)
            return false;
        return this._path === path;
    }
    /**
     * 観測面のコミットと発火（docs/router-state-contract-design.md §3.4）。
     *
     * 全内部値を先にコミットし、その後で初めてイベントを発火する — どのイベントの
     * リスナーから要素プロパティを読んでも、遷移後スナップショットの一貫した値が
     * 見える。発火順序は data → params → route-name → search → path。`data` を
     * 先頭に置くのは、params のリスナーがロード済みデータを読めるようにするため。
     * `path` を最後に置くのは、既存例で `path` が「ナビゲーション完了」の信号として
     * 使われているため。各イベントは変化した commit のみ発火する。
     *
     * `holdPath` は path-changed だけを `releasePath()` まで保留する。applyRoute はルートの中身を
     * 描く前にこれで commit する — 中身のバインディング（state）が、その遷移の params / data を
     * 最初から読めるように。保留しないと、中身は前のルートの値で一度評価され、getter や
     * フィルタが例外を出しうる（docs/seam-apps.md、router-auth）。path は中身を描いた後に発火し、
     * 「ナビゲーション完了」の意味を保つ。
     */
    commitNavigation(commit, holdPath = false) {
        const nextParams = Object.freeze({ ...commit.params });
        const nextTypedParams = Object.freeze({ ...commit.typedParams });
        const nextSearchParams = parseSearchParams(commit.search);
        // data は同一性で比較する（guard は遷移ごとに新しいオブジェクトを返す。
        // same-match は前の参照をそのまま渡すので発火しない）
        const nextData = commit.data ?? null;
        const dataChanged = this._data !== nextData;
        const paramsChanged = !shallowEqualRecords(this._params, nextParams);
        const routeNameChanged = this._routeName !== commit.routeName;
        const searchChanged = !shallowEqualRecords(this._searchParams, nextSearchParams);
        const pathChanged = this._path !== commit.path;
        // --- 先に全内部値をコミット ---
        // 変化した面だけ差し替える（ナビゲーションごとに新しいオブジェクトになるので
        // state の same-value guard を正しく通過する。不変の面は同一性を保つ）。
        if (dataChanged) {
            this._data = nextData;
        }
        if (paramsChanged) {
            this._params = nextParams;
            this._typedParams = nextTypedParams;
        }
        if (routeNameChanged) {
            this._routeName = commit.routeName;
        }
        if (searchChanged) {
            this._searchParams = nextSearchParams;
        }
        this._path = commit.path;
        this._hasCommitted = true;
        this._leaveConfirmed = false;
        this._proceeding = false;
        // 別のルートへ移った（止めずに通った戻る / 進む、leaveHold を外した後のリンク）: 止めていた行き先は古い
        if (pathChanged && this._held !== null)
            this._setHeld(null);
        // --- その後で発火（順序規範: data → params → route-name → search → path） ---
        if (dataChanged) {
            this.dispatchEvent(new CustomEvent("wcs-router:data-changed", {
                detail: this._data,
                bubbles: true,
            }));
        }
        if (paramsChanged) {
            this.dispatchEvent(new CustomEvent("wcs-router:params-changed", {
                detail: { params: this._params, typedParams: this._typedParams },
                bubbles: true,
            }));
        }
        if (routeNameChanged) {
            this.dispatchEvent(new CustomEvent("wcs-router:route-name-changed", {
                detail: this._routeName,
                bubbles: true,
            }));
        }
        if (searchChanged) {
            this.dispatchEvent(new CustomEvent("wcs-router:search-changed", {
                detail: this._searchParams,
                bubbles: true,
            }));
        }
        this._pathHeld = pathChanged && holdPath;
        if (pathChanged && !holdPath) {
            this._firePathChanged();
        }
    }
    releasePath() {
        if (this._pathHeld) {
            this._pathHeld = false;
            this._firePathChanged();
        }
    }
    _firePathChanged() {
        this.dispatchEvent(new CustomEvent("wcs-router:path-changed", {
            detail: this._path,
            bubbles: true,
        }));
    }
    get fallbackRoute() {
        return this._fallbackRoute;
    }
    /**
     * Routeのfallback属性がある場合にそのルートを設定します。
     */
    set fallbackRoute(value) {
        this._fallbackRoute = value;
    }
    get navigateUrl() {
        return this._navigateUrl;
    }
    set navigateUrl(value) {
        if (value === null || value === undefined || value === "")
            return;
        // 既に同一 URL の navigate 中なら再起動しない
        if (this._navigateUrl === value)
            return;
        this._navigateUrl = value;
        this.navigate(value).catch((err) => {
            if (!isAbortError(err))
                console.error(`${config.tagNames.router} navigate failed:`, err);
        }).finally(() => {
            this._navigateUrl = null;
            this.dispatchEvent(new CustomEvent("wcs-router:navigate-url-changed", {
                detail: null,
                bubbles: true,
            }));
        });
    }
    get replaceUrl() {
        return this._replaceUrl;
    }
    /**
     * navigateUrl と完全同型の null-idle transient（docs/router-state-contract-design.md §4.2）。
     * null は待機・書き込みで replace() を起動・完了で自己リセットして
     * `wcs-router:replace-url-changed`（detail: null）を発火する。
     */
    set replaceUrl(value) {
        if (value === null || value === undefined || value === "")
            return;
        // 既に同一 URL の replace 中なら再起動しない
        if (this._replaceUrl === value)
            return;
        this._replaceUrl = value;
        this.replace(value).catch((err) => {
            if (!isAbortError(err))
                console.error(`${config.tagNames.router} replace failed:`, err);
        }).finally(() => {
            this._replaceUrl = null;
            this.dispatchEvent(new CustomEvent("wcs-router:replace-url-changed", {
                detail: null,
                bubbles: true,
            }));
        });
    }
    async navigate(path) {
        await this._performNavigation(path, false);
    }
    /**
     * navigateUrl（push）の対になる replace 遷移（docs/router-state-contract-design.md §4.2）。
     * Navigation API では `navigation.navigate(url, { history: "replace" })`、
     * フォールバックでは `history.replaceState` + applyRoute + 通知。
     */
    async replace(path) {
        await this._performNavigation(path, true);
    }
    /**
     * guard のリダイレクト（showRouteContent）。replace() と同じだが、すでに通したナビゲーションの続きなので
     * leaveHold は止めない — 止めると URL だけが guard のルートに進み、画面は前のまま残る。replace() を通すのは、
     * それを差し替えたテストがそのまま効くように。
     */
    guardRedirect(path) {
        this._redirecting = true;
        try {
            return this.replace(path);
        }
        finally {
            this._redirecting = false;
        }
    }
    async _performNavigation(path, replace) {
        // (read before the first await: guardRedirect() sets it around its synchronous call)
        const redirect = this._redirecting;
        // クエリ / ハッシュ込みターゲットの受理（docs/router-state-contract-design.md §4.1）。
        // normalizePathname / basename 結合は pathname にのみ適用し、search / hash は
        // 再結合して URL に渡す。pathname 空（"?k=v" / "?" / "#x"）は現在の pathname を
        // 維持する。search / hash まで空（navigate("")）は従来どおりルート扱い。
        const target = splitUrlTarget(path);
        const fullPath = target.pathname === "" && (target.search !== "" || target.hash !== "")
            ? window.location.pathname
            : this._joinInternalPath(this._basename, target.pathname);
        const url = fullPath + effectiveSearch(target.search) + target.hash;
        if (this.leaveConfirm !== null || this.leaveHold) {
            // 1 マイクロタスク待ってから確かめる: 保存のハンドラが leaveConfirm / leaveHold を外すバインディングと
            // navigateUrl を同じ drain で書いたとき、どちらが先に適用されても外れた後の値を見る
            await Promise.resolve();
            if (!redirect && this._shouldHold(fullPath)) {
                this._setHeld({ path: this._leavingPath(fullPath, effectiveSearch(target.search), target.hash), history: replace ? "replace" : "push" });
                return;
            }
            if (!this._confirmLeave(fullPath))
                return;
        }
        const navigation = getNavigation();
        if (navigation?.navigate) {
            // Navigation API は { committed, finished } を返す。
            // finished を await することで、navigate() の Promise が
            // 実際のナビゲーション完了まで pending となり、_navigateUrl / _replaceUrl の
            // 二重起動ガード (setter 内の同一値チェック) が適切な時間ウィンドウで機能する。
            // Polyfill や mock 環境で undefined / 戻り値なしのケースもあるため optional chaining。
            // navigate イベントは navigate() の中で同期に来る: そこでの確認は済ませた
            this._leaveChecked = true;
            let result;
            try {
                result = replace
                    ? navigation.navigate(url, { history: "replace" })
                    : navigation.navigate(url);
            }
            finally {
                this._leaveChecked = false;
            }
            await result?.finished;
        }
        else {
            if (replace) {
                history.replaceState(null, '', url);
            }
            else {
                history.pushState(null, '', url);
            }
            // セグメントマッチにはクエリ・ハッシュを渡さない（渡すと 404 に落ちる —
            // §1.1 欠陥 6 の修理）。search は明示引数で供給する（§3.6）。
            const normalizedFullPath = this._normalizePathname(fullPath);
            const sameMatch = this.isSameMatch(sliceBasename(normalizedFullPath, this._basename));
            const committed = await applyRoute(this, this.outlet, normalizedFullPath, this._path, effectiveSearch(target.search));
            // 修理・既定オン（docs/a11y-design.md §3-2）: Navigation API 経路の仕様既定
            // （scroll: "after-transition" — push はトップへ）とフォールバック経路を揃える。
            // guard 拒否（committed === false）では動かさない。_onPopState 側は
            // history.scrollRestoration によるブラウザ復元が正解なので、決してスクロールしない。
            // same-match（クエリのみ遷移）でも動かさない — 1 打鍵ごとにトップへ戻る事故の
            // 防止（docs/router-state-contract-design.md §4.4）。
            if (committed && !sameMatch) {
                window.scrollTo(0, 0);
            }
            this._notifyLocationChange();
        }
    }
    /**
     * basename 配下の URL かどうかを判定する。
     * basename が空の場合はすべての URL にマッチする。
     */
    _isOwnPath(fullPath) {
        if (this._basename === "")
            return true;
        return fullPath === this._basename || fullPath.startsWith(this._basename + "/");
    }
    /** 今のページ（URL）がこの router の basename の下か — ページの中の移動を受け持つのはこの router */
    _ownsCurrentPage() {
        return this._isOwnPath(this._normalizePathname(window.location.pathname));
    }
    /**
     * 素のフラグメントへのリンク（`href="#main"`）の navigate イベント: ページの中の移動であり、どの router の
     * ルートの遷移でもない（docs/seam-apps.md、city-library）。今のページを受け持つ router だけが動く:
     * ブラウザが今のページのフラグメントへ移すもの（`<base>` が無い、今のページを指す）はそのまま通して
     * フォーカスだけ移し、`<base>` が別のページへ解決したもの（`/#main`）は取り消して、今のページの
     * そのフラグメントへ移し直す。
     */
    _onFragmentLinkNavigate(navEvent, href) {
        if (!this._ownsCurrentPage())
            return;
        const destination = navEvent.destination.url;
        if (isCurrentPage(destination)) {
            focusFragmentTarget(new URL(destination).hash.slice(1));
            return;
        }
        navEvent.preventDefault?.();
        navigateToFragment(href);
    }
    _onNavigateFunc(navEvent) {
        if (
        // ページ側が取り消したナビゲーション（未保存の確認など）に intercept() を呼ぶと
        // InvalidStateError が投げられる（docs/seam-apps.md、router-admin）
        navEvent.defaultPrevented ||
            navEvent.downloadRequest !== null ||
            // 読み直し（location.reload() / history.go(0) / navigation.reload()）は文書を読み直す。受けると同じ
            // 文書でルートを描き直すだけになり、更新を促す「再読み込み」も Service Worker の更新も効かなかった
            // （docs/seam-apps.md、prod-booking）。未保存の変更の確認は beforeunload の側（leaveConfirm）
            navEvent.navigationType === "reload") {
            return;
        }
        // POST のフォーム送信はサーバーへ送る — basename の内側への送信も、ページを離れるナビゲーション。受ける
        // （intercept() する）と同じ文書の遷移になり、要求は送られず、項目は捨てられた: URL だけが action に変わって
        // そのパスのルート（無ければ fallback）が描かれ、Navigation API の無いブラウザではサーバーへ届いた（#829）。
        // leaveConfirm の文言で聞く。GET のフォームは formData が null で、今までどおり SPA の遷移
        if (navEvent.formData != null) {
            this._confirmUnload(navEvent);
            return;
        }
        // 書いたままの href がフラグメントだけのリンク（スキップリンク）。sourceElement はこの文書のリンクだけ見る
        const source = navEvent.sourceElement;
        const fragment = source?.ownerDocument === document ? fragmentHref(source) : null;
        if (fragment !== null) {
            this._onFragmentLinkNavigate(navEvent, fragment);
            return;
        }
        // フラグメントのナビゲーションはブラウザのもの: フラグメントだけ変わる（戻る / 進むも）、今の URL のフラグメントへ
        // もう一度（同じ URL へは hashChange が false で来る — 受けると、2 度目のスキップリンクがスクロールしなかった）
        if (navEvent.hashChange || (navEvent.destination.url.includes("#") && isCurrentPage(navEvent.destination.url))) {
            return;
        }
        const url = new URL(navEvent.destination.url);
        const fullPath = this._normalizePathname(url.pathname);
        // basename 配下でない URL は受けない（マルチ Router 対応）。どの router も受けないもの（別の
        // オリジン、basename の外 — 言語を basename に持つページの言語の切り替え）はページを離れる:
        // leaveConfirm の文言で聞く（docs/seam-apps.md、router-admin）
        if (!navEvent.canIntercept || !this._isOwnPath(fullPath)) {
            if (!navEvent.canIntercept || !this._ownedByAnotherRouter(fullPath))
                this._confirmUnload(navEvent);
            return;
        }
        // 取り消せなかった戻る / 進むを止めた項目へ戻す遷移（下）: 画面は変わっていないので描き直さない
        if (this._revertingTo !== null && navEvent.destination.key === this._revertingTo) {
            this._revertingTo = null;
            navEvent.intercept({ handler: async () => { }, scroll: "manual", focusReset: "manual" });
            return;
        }
        // leaveHold: 別のルートへ出るナビゲーションを止め、行き先を leaving に出す。自分の navigate() / replace()
        // からのものは止めるかを確かめ済み
        if (!this._leaveChecked && this._shouldHold(fullPath)) {
            const traverseKey = navEvent.navigationType === "traverse" ? navEvent.destination.key : undefined;
            const held = {
                path: this._leavingPath(fullPath, url.search, url.hash),
                history: navEvent.navigationType === "replace" ? "replace" : "push",
                ...(traverseKey !== undefined ? { traverseKey } : {}),
            };
            if (navEvent.cancelable !== false) {
                navEvent.preventDefault?.();
                this._setHeld(held);
                return;
            }
            // 取り消せない戻る / 進む: URL は先に変わる。描かずに受け、止めた項目へ戻る（作者が手で書く history.go(1)）
            const fromKey = getNavigation()?.currentEntry?.key;
            if (traverseKey !== undefined && fromKey !== undefined) {
                this._setHeld(held);
                navEvent.intercept({
                    handler: async () => {
                        this._revertingTo = fromKey;
                        setTimeout(() => void getNavigation()?.traverseTo?.(fromKey)?.finished?.catch(() => { }), 0);
                    },
                    scroll: "manual",
                    focusReset: "manual",
                });
                return;
            }
        }
        // 別のルートへ出る前の確認（leaveConfirm）。取り消せないナビゲーション（一部の戻る / 進む）では
        // 聞けない。自分の navigate() / replace() からのものは確認済み
        if (!this._leaveChecked && navEvent.cancelable !== false && !this._confirmLeave(fullPath)) {
            navEvent.preventDefault?.();
            return;
        }
        // same-match 判定は applyRoute 内の分岐と同じ共有実装（§4.4: スライス後比較）。
        // intercept オプションは applyRoute 実行前に決める必要があるためここでも判定する。
        const sameMatch = this.isSameMatch(sliceBasename(fullPath, this._basename));
        // scroll は navigationType で分岐する: push / replace の same-match は "manual"
        // （検索ボックスにバインドした書き込みの 1 打鍵ごとにスクロールがトップへ戻る
        // 事故の防止）。traverse（戻る/進む）は仕様既定 = ブラウザのスクロール位置復元を
        // 維持する — ?page=2 から戻る操作でスクロールが固定される事故を防ぐ。
        const sameMatchScrollManual = sameMatch &&
            (navEvent.navigationType === "push" || navEvent.navigationType === "replace");
        const search = url.search;
        const routesNode = this;
        navEvent.intercept({
            handler: async () => {
                try {
                    await applyRoute(routesNode, routesNode.outlet, fullPath, routesNode.path, search);
                }
                catch (err) {
                    console.error(`${config.tagNames.router} applyRoute failed:`, err);
                    throw err;
                }
            },
            // 仕様既定の明示（same-match 以外は挙動変更なし）。scroll: push はトップへ /
            // traverse はスクロール位置復元、focusReset: [autofocus] か body へ。この委譲が
            // router のアクセシビリティ契約であり、ここを "manual" に変える変更は
            // 契約の変更にあたる（docs/a11y-design.md §3-1）。same-match の扱いは
            // docs/router-state-contract-design.md §4.4 / D6b。
            scroll: sameMatchScrollManual ? "manual" : "after-transition",
            // focus= が有効値のときのみ manual。渡さないと router のフォーカス移動と
            // ブラウザの after-transition リセットが二重処理になる（docs/a11y-design.md §3-5）。
            // focusPolicy は正規化済み getter — 空文字・未知値は null になり仕様既定へ
            // 委譲されるため、「manual だけ渡して何もしない」状態は構造的に生じない。
            // same-match は常に manual — 1 打鍵ごとにフォーカスが body へ飛ぶ事故の防止。
            focusReset: sameMatch || routesNode.focusPolicy !== null ? "manual" : "after-transition",
        });
    }
    _onNavigate = this._onNavigateFunc.bind(this);
    _onPopState = async () => {
        // back/forward for environments without Navigation API
        const fullPath = this._normalizePathname(window.location.pathname);
        // basename 配下でない URL は無視（マルチ Router 対応）
        if (!this._isOwnPath(fullPath))
            return;
        // search は明示引数で供給（§3.6）。mock / 特殊環境で欠ける場合は "" 扱い
        await applyRoute(this, this.outlet, fullPath, this._path, window.location.search || "");
        this._notifyLocationChange();
    };
    /**
     * 素のフラグメントへのリンクを click で拾う — navigate イベントでリンクが分からないブラウザ（Navigation API
     * が無い、NavigateEvent に sourceElement が無い）の経路。navigate イベントの経路と同じく、今のページの
     * そのフラグメントへ移す（docs/seam-apps.md、city-library）。修飾キー・中ボタン・`download`・別の
     * ウィンドウで開くリンク・ページが取り消したクリックはブラウザに任せる。window で聞くので、ページ自身の
     * click リスナーはこれより先に走る。
     */
    _onClick = (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
            return;
        // クリックを受けるリンク: 合成パスの最初の a / area（href のあるもの）。open な shadow root の中も
        const link = e.composedPath().find((node) => node instanceof Element && (node.localName === "a" || node.localName === "area") && node.hasAttribute("href"));
        const fragment = fragmentHref(link);
        if (fragment === null || link.hasAttribute("download") || !opensInThisWindow(link) || !this._ownsCurrentPage())
            return;
        e.preventDefault();
        navigateToFragment(fragment);
    };
    async _initialize() {
        this._initializing = true;
        try {
            const ssr = inSsr();
            // 5.0: with neither the attribute nor a <base href>, the basename is empty (the app's root). Up to 4.x it was taken
            // from the page's URL: a deep link or a reload made the page's own path the basename, and routes and links resolved
            // under it (docs/migration-v5.md#base-href)
            this._basename = this._normalizeBasename(this.getAttribute("basename") || (document.querySelector('base[href]') !== null ? this._getBasename() : ""));
            this._outlet = this._getOutlet();
            this._outlet.routesNode = this;
            this._template = this._getTemplate();
            if (!this._template) {
                raiseError(`${config.tagNames.router} should have a <template> child element.`);
            }
            // SSR: parse は template.content を破壊的に消費する（route 要素は中身を
            // 移された抜け殻になり、非 route ノードは fragment へ移動する）。
            // シリアライズ出力に完全なルート定義を残してクライアントが従来どおり
            // 起動できるよう、退避してパース後に復元する（docs/ssr-router-design.md §3.2）。
            const templateSnapshot = ssr ? this._template.content.cloneNode(true) : null;
            const fragment = await parse(this);
            // クライアント側でサーバー描画済み outlet（data-wcs-ssr）を見つけたら
            // 採用（adoption）を試みる。fragment はまだ入れない — 採用が成立すれば
            // fresh クローンは不要で、失敗したときだけ従来どおり流し込む（§4）。
            const adoptable = !ssr &&
                this._outlet.hasAttribute(SSR_OUTLET_ATTR);
            if (!adoptable) {
                this._outlet.rootNode.appendChild(fragment);
            }
            if (templateSnapshot !== null) {
                const content = this._template.content;
                while (content.firstChild) {
                    content.removeChild(content.firstChild);
                }
                content.appendChild(templateSnapshot);
            }
            if (this.routeChildNodes.length === 0) {
                raiseError(`${config.tagNames.router} has no route definitions.`);
            }
            if (!ssr) {
                // 最初のナビゲーションより十分前に accessibility tree へ載せておく。
                // サーバーでは作らない — 初回描画はアナウンスしない既存規則により不要で、
                // 作るとクライアントの初期化が二重生成する（docs/ssr-router-design.md §3.2）。
                this._ensureA11yRegion();
            }
            const fullPath = this._normalizePathname(window.location.pathname);
            if (ssr) {
                await this._renderForSsr(fullPath);
                this._initialized = true;
                return;
            }
            if (adoptable) {
                const hydrated = await this._hydrateFromSsr(fullPath);
                if (hydrated) {
                    this._notifyLocationChange();
                    this._initialized = true;
                    return;
                }
                // 採用不能: サーバー DOM を破棄して従来経路で描き直す。安全側は常に CSR
                // （state の hydrateBindings →失敗→ buildBindings と同じ二段構え、§2-3）。
                const outletEl = this._outlet;
                outletEl.removeAttribute(SSR_OUTLET_ATTR);
                const rootNode = this._outlet.rootNode;
                while (rootNode.firstChild) {
                    rootNode.removeChild(rootNode.firstChild);
                }
                rootNode.appendChild(fragment);
            }
            // 5.0 derives no basename: an app served from a folder, with no <base href>, has no route for its first URL
            const hint = this._basename === "" && fullPath !== "/" && document.querySelector("base[href]") === null
                ? ` — the basename is empty, as this page has no <base href> and <${config.tagNames.router}> no basename: an app served ` +
                    `from a folder names it (<base href="/folder/">, or basename="/folder"). 5.0 derives none (docs/migration-v5.md#base-href)`
                : "";
            await applyRoute(this, this.outlet, fullPath, this._path, window.location.search || "", hint);
            if (adoptable || getBinder() !== null) {
                // 初期描画の内容を binder へ差し出す。
                // - adoptable（描き直し）: state がサーバー DOM を既にハイドレート済み（初期走査
                //   完了後）の場合、破棄と同時にそのバインドは死んでいる。
                // - binder が既に居る: state の初回走査が router の挿入より先に完了し得る
                //   （`json=` の state は I/O 無しで走査を終える。/auto の文書順ではなく
                //   bootstrap を先に済ませてから HTML を流し込むテストハーネス
                //   — @wcstack/testing の mount() — で起きる。_renderForSsr と同じ理由）。
                //   bind() は冪等なので、走査に間に合っていた分を再度渡しても壊れない。
                // binder が居なければ渡さない: state を読まないページで保留キューに
                // ノードを溜め続けないため（後から来る state は走査で拾う）。
                this._offerInitialContentToBinder();
            }
            this._notifyLocationChange();
            this._initialized = true;
        }
        finally {
            this._initializing = false;
        }
    }
    /**
     * サーバー描画済み outlet の採用（docs/ssr-router-design.md §4）。
     *
     * 検証（一意なキー・マーカーの整合・現在 URL のマッチとの一致）を
     * **すべて DOM 変更の前に**行い、途中で断念しても半採用状態を残さない。
     * 成立すれば DOM 変更ゼロで「すでにナビゲート済み」の状態を確立する —
     * state がハイドレートしたバインディングは採用ノード上で生きたままになる。
     *
     * @returns 採用が成立した場合 true。false は呼び出し側（_initialize）が
     *          サーバー DOM を破棄して従来描画にフォールバックする。
     */
    async _hydrateFromSsr(fullPath) {
        const outletRoot = this.outlet.rootNode;
        // --- 検証相 ---
        // キー（routeKey）→ route の一意対応。重複定義（parse が警告するケース）は
        // マーカーの突合キーが曖昧になるため採用不能
        const routesByPath = new Map();
        let duplicated = false;
        this._forEachRoute((route) => {
            if (routesByPath.has(routeKey(route))) {
                duplicated = true;
                return;
            }
            routesByPath.set(routeKey(route), route);
        });
        if (duplicated)
            return false;
        // layout は採用の初版スコープ外 — slot 投影の状態はマーカーだけでは
        // 再構築できない（§4）。検出したらフォールバック
        if (outletRoot.querySelector(config.tagNames.layoutOutlet) !== null) {
            return false;
        }
        // マーカー走査（文書順の添字も記録し、start < end と範囲交差の検証に使う）
        const phByPath = new Map();
        const startByPath = new Map();
        const endByPath = new Map();
        const walker = document.createTreeWalker(outletRoot, NodeFilter.SHOW_COMMENT);
        let index = 0;
        while (walker.nextNode()) {
            const comment = walker.currentNode;
            const data = comment.data;
            index++;
            if (data.startsWith(ROUTE_PH_PREFIX)) {
                const key = data.slice(ROUTE_PH_PREFIX.length);
                if (phByPath.has(key) || !routesByPath.has(key))
                    return false;
                phByPath.set(key, comment);
            }
            else if (data.startsWith(ROUTE_START_PREFIX)) {
                const key = data.slice(ROUTE_START_PREFIX.length);
                if (startByPath.has(key) || !routesByPath.has(key))
                    return false;
                startByPath.set(key, { comment, index });
            }
            else if (data.startsWith(ROUTE_END_PREFIX)) {
                const key = data.slice(ROUTE_END_PREFIX.length);
                if (endByPath.has(key) || !routesByPath.has(key))
                    return false;
                endByPath.set(key, { comment, index });
            }
        }
        // start / end は対で、同じ親の下で start が先。範囲同士は交差しない
        // （交差していると内容収集の兄弟走査が他ルートの領域へはみ出す）
        if (startByPath.size !== endByPath.size)
            return false;
        const ranges = [];
        for (const [key, start] of startByPath) {
            const end = endByPath.get(key);
            if (!end)
                return false;
            if (end.comment.parentNode !== start.comment.parentNode)
                return false;
            if (end.index <= start.index)
                return false;
            ranges.push({ start: start.index, end: end.index });
        }
        for (const a of ranges) {
            for (const b of ranges) {
                if (a.start < b.start && b.start < a.end && a.end < b.end)
                    return false;
            }
        }
        // 現在 URL のマッチとマーカー集合の一致検証。サーバーが描いた集合と
        // クライアントが今マッチする集合が違えば、URL か template が変わっている
        const path = sliceBasename(fullPath, this._basename);
        let matchResult = matchRoutes(this, path);
        if (!matchResult) {
            if (this._fallbackRoute === null)
                return false;
            matchResult = {
                routes: [this._fallbackRoute],
                params: {},
                typedParams: {},
                path,
                lastPath: this._path,
            };
        }
        matchResult.lastPath = this._path;
        if (matchResult.routes.length !== startByPath.size)
            return false;
        for (const route of matchResult.routes) {
            if (!startByPath.has(routeKey(route)))
                return false;
        }
        // placeholder の集合はサーバー出力の形と**完全一致**でなければならない。
        // serialize される placeholder = トップレベルルート + 各マッチルートの直接の子。
        // 不足を許すと、そのルートへの後続ナビゲーションが anchor を失って無言で
        // 空描画になる。過剰（非活性ルートの子孫の ph）を許すと、再設置がその
        // placeholder を fresh クローンの内容から奪い、当該ルートを到達不能にする
        const requiredPh = new Set();
        for (const route of this.routeChildNodes) {
            requiredPh.add(routeKey(route));
        }
        for (const matched of matchResult.routes) {
            for (const child of matched.routeChildNodes) {
                requiredPh.add(routeKey(child));
            }
        }
        if (phByPath.size !== requiredPh.size)
            return false;
        for (const key of requiredPh) {
            if (!phByPath.has(key))
                return false;
        }
        // --- 採用相（以後は成立が確定している） ---
        // placeholder をクライアント側インスタンスへ差し替える。以後のナビゲーションの
        // anchor がサーバーの位置にそのまま据わる
        for (const [key, comment] of phByPath) {
            const route = routesByPath.get(key);
            comment.parentNode.replaceChild(route.placeHolder, comment);
        }
        // 各マッチルートの内容 = 自分の start/end マーカー間の兄弟ノード。ただし:
        // - 子ルートの範囲（start〜end）は**丸ごと除外**する — CSR で親の childNodeArray に
        //   入るのは子の placeholder だけで、子の内容は子が所有する（hideRoute の重複
        //   除去と showRoute の誤再挿入を防ぐ）
        // - Link が所有する anchor も除外する — CSR では anchor は Link の cc が後から
        //   生成する Link の所有物で、childNodeArray には決して入らない。入れると
        //   hide → show の往復で Link 自身の anchor 管理と二重になり anchor が重複する
        for (const route of matchResult.routes) {
            const start = startByPath.get(routeKey(route)).comment;
            const end = endByPath.get(routeKey(route)).comment;
            const nodes = [];
            const linkOwnedAnchors = new Set();
            let node = start.nextSibling;
            while (node !== null && node !== end) {
                if (node.nodeType === Node.COMMENT_NODE) {
                    const data = node.data;
                    if (data.startsWith(ROUTE_START_PREFIX)) {
                        const childKey = data.slice(ROUTE_START_PREFIX.length);
                        node = endByPath.get(childKey).comment.nextSibling;
                        continue;
                    }
                }
                if (linkOwnedAnchors.has(node)) {
                    node = node.nextSibling;
                    continue;
                }
                if (node.nodeType === Node.ELEMENT_NODE &&
                    node.tagName.toLowerCase() === config.tagNames.link) {
                    // anchor は host より後ろに居るので、先に登録してから host を収集する
                    const anchor = node.anchorElement;
                    if (anchor !== null) {
                        linkOwnedAnchors.add(anchor);
                    }
                }
                nodes.push(node);
                node = node.nextSibling;
            }
            // 終了マーカーは残し、以後このルートの範囲の終わりとして使う（hideRoute）
            route.adoptChildNodes(nodes, end);
        }
        // 開始マーカーの除去と目印の撤去（終了マーカーは各ルートの範囲の終わりとして残る）
        for (const { comment } of startByPath.values())
            comment.remove();
        this.outlet.removeAttribute(SSR_OUTLET_ATTR);
        // 表示済み状態の確立。内容は既に見えているので挿入はしない — パラメータ
        // 配送（setParams / data-bind / active イベント）だけ CSR と同じ規則で行う。
        // lastRoutes を guard より先に立てるのは、guard 拒否後の fallback 遷移が
        // 採用済み内容を hideRoute できるようにするため（CSR と異なり、内容は
        // guard の結果を待たずにサーバーが既に見せている）
        for (const route of matchResult.routes) {
            assignRouteParams(route, matchResult);
        }
        this.outlet.lastRoutes = matchResult.routes;
        // guard 相 — 採用はレンダリング最適化であって認可のスキップではない（§4-3）。
        // 自前のサーバー出力は guard 付きルートを描かない（§2-4）ため通常は素通り
        // するが、手書きや他システム由来の SSR HTML に対する防衛として実行する
        if (!(await runGuardPhase(this, matchResult))) {
            // fallback へのナビゲーションが microtask で予約済み。lastRoutes は
            // 立っているので、その遷移が採用済み内容を隠す。commit はしない
            //（拒否されたパスでの path-changed 発火を防ぐ — applyRoute と同じ規範）
            return true;
        }
        // 観測面の commit（applyRoute と同じ規範・同じ順序）。
        // routes はマッチ結果か [fallback] で必ず非空（検証相で確定済み）
        this.commitNavigation({
            params: matchResult.params,
            typedParams: matchResult.typedParams,
            routeName: matchResult.routes[matchResult.routes.length - 1].name,
            data: matchResult.data ?? null,
            search: window.location.search || "",
            path,
        });
        return true;
    }
    /**
     * SSR モードの初期ルート描画（docs/ssr-router-design.md §3.2）。
     * 初回描画は transition arbiter に渡らない既存規則（showRouteContent）により
     * 常に同期適用される。navigate / popstate リスナ・a11y region・
     * `wcs:navigate` 通知はサーバーでは不要（connectedCallback 側で登録しない）。
     */
    async _renderForSsr(fullPath) {
        // guard バリア: guard 付きルートを含むマッチはサーバーで描かない（§2-4）。
        // guard は進入を守る認可点で、サーバーには判断材料（cookie 等）を渡す設計が
        // 無い。outlet を空・マーカー無しのまま返し、クライアントが従来どおり guard を
        // 実行して描く。ハンドラのロードは待たず属性の有無（hasGuard）で判定する。
        const path = sliceBasename(fullPath, this._basename);
        const matchResult = matchRoutes(this, path);
        const routes = matchResult?.routes
            ?? (this._fallbackRoute !== null ? [this._fallbackRoute] : []);
        if (routes.length === 0) {
            // マッチ無しかつ fallback 無し: クライアント（applyRoute）と同じ loud failure
            raiseError(`${config.tagNames.router} No route matched for path: ${path}`);
        }
        if (routes.some((route) => route.hasGuard)) {
            return;
        }
        await applyRoute(this, this.outlet, fullPath, this._path, window.location.search || "");
        // 表示済みルート内容を binder へ差し出す。クライアント初回描画の
        // 「state の走査時に既に document に居る」前提はサーバーでは成立しない —
        // state のロード方式（json 属性は I/O 無し・inline script は dynamic import）と
        // 文書順次第で、state の初回走査が router の挿入より先に完了し得る。binder は
        // 「未構築なら保留して構築末尾で引き取る／構築済みなら同期バインド」の両側を
        // 吸収する。bindRouteContent（showRouteContent 側）は使わない — binder 不在の
        // 警告はサーバーでは誤誘導になるため、warn 無しで直接差し出す。
        this._offerInitialContentToBinder();
        // ハイドレーションマーカー（Phase 2 の入力、§3.3）。キーは placeholder の
        // UUID ではなく routeKey（absolutePath から決まる）— UUID はパースごとに再生成されクライアントと
        // 一致しない。absolutePath は同一 template から決定的に導ける。
        // placeholder コメントも同じ理由で安定キーへ書き換える — クライアントの採用は
        // これを自分の placeholder（クライアント側インスタンス）と差し替える。
        this._forEachRoute((route) => {
            route.placeHolder.data = `${ROUTE_PH_PREFIX}${routeKey(route)}`;
        });
        this.outlet.setAttribute(SSR_OUTLET_ATTR, '');
        for (const route of this.outlet.lastRoutes) {
            // 終了マーカーは showRoute が置いた route.endMarker をそのまま使う
            route.placeHolder.after(document.createComment(`${ROUTE_START_PREFIX}${routeKey(route)}`));
        }
    }
    /**
     * 初期表示ルートの内容を binder プロトコルへ差し出す。SSR 描画（_renderForSsr）と
     * ハイドレーション不能時の描き直し（state が先にハイドレートを終えている可能性が
     * ある）の両方から呼ぶ。bind() は冪等なので余分に差し出しても壊れない。
     */
    _offerInitialContentToBinder() {
        for (const route of this.outlet.lastRoutes) {
            for (const node of route.childNodeArray) {
                // A node not in the document (a route inside a <wcs-layout> whose template is still
                // loading) is handed over by the layout outlet once placed, or found by state's first scan
                offerNode(node);
            }
        }
    }
    /** ルートツリー全体（ネスト含む）への走査 */
    _forEachRoute(callback, container = this) {
        for (const route of container.routeChildNodes) {
            callback(route);
            this._forEachRoute(callback, route);
        }
    }
    async connectedCallback() {
        // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）。
        // await より前に同期で行い、初期化が古い値を読まないようにする。
        upgradeProperties(this);
        // マークアップに書いた leave-confirm も beforeunload で守る（初期化の成否によらず）
        this._syncBeforeUnload();
        // SSR モード（docs/ssr-router-design.md §3.2）:
        // - enable-ssr 無し → サーバーでは一切初期化しない（クライアント専用 = 部分 CSR）
        // - enable-ssr あり → SSR 初期化のみ。navigate / popstate リスナは登録しない
        // どちらも connectedCallbackPromise を必ず決着させる — reject を配管しないと
        // renderToString が mutex を握ったまま無言ハングする（state 側と同じ理由）。
        if (inSsr()) {
            try {
                // happy-dom のパーサは開始タグの時点で connectedCallback を呼ぶため、
                // この時点では子（<template>）がまだパースされていない。パース自体は
                // 同期完了するので、1 microtask 譲れば子が揃う。クライアントでは
                // deferred な auto バンドルの upgrade 時に子が揃っているため不要
                // （サーバー専用の待避、docs/ssr-router-design.md §3.2）。
                await Promise.resolve();
                if (this.hasAttribute('enable-ssr') && !this._initialized) {
                    await this._initialize();
                }
            }
            catch (error) {
                this._rejectConnectedCallback?.(error);
                throw error;
            }
            this._resolveConnectedCallback?.();
            return;
        }
        if (!this._initialized) {
            this._disconnectedDuringInit = false;
            try {
                // ストリーミング型パーサ（happy-dom: `document.body.innerHTML = ...` の途中）は
                // 開始タグの時点で connectedCallback を呼び、子（<template>）がまだ無い。
                // SSR 経路と同じく 1 microtask 譲れば同期パースが完走して子が揃う。
                // ブラウザの deferred なバンドルでは upgrade 時に子が揃っているので、
                // template が既にあるときは譲らない（従来どおり）。
                if (this._getTemplate() === null) {
                    await Promise.resolve();
                }
                await this._initialize();
            }
            catch (error) {
                // reject を配管しないと、初期化の失敗（template 無し・ルート定義無し・
                // basename 不整合 …）が connectedCallbackPromise を永久に未決着にし、
                // waitForReady（@wcstack/server / @wcstack/testing）が無言でハングする。
                // SSR 経路と同じ扱いにする。
                this._rejectConnectedCallback?.(error);
                throw error;
            }
            // 初期化中に disconnectedCallback が呼ばれた場合はイベントリスナを登録しない
            if (this._disconnectedDuringInit) {
                this._resolveConnectedCallback?.();
                return;
            }
        }
        // 再接続時は disconnect で撤去された live region を回復する
        // （初回接続では _initialize が生成済みなので no-op）
        if (this._initialized) {
            this._ensureA11yRegion();
        }
        const navigation = getNavigation();
        if (navigation && !this._listeningNavigate) {
            navigation.addEventListener("navigate", this._onNavigate);
            this._listeningNavigate = true;
        }
        // Fallback for browsers without Navigation API
        if (!navigation && !this._listeningPopState) {
            window.addEventListener("popstate", this._onPopState);
            this._listeningPopState = true;
        }
        // 素のフラグメントへのリンク: navigate イベントで見分けられなければ click で拾う
        if ((!navigation || !navigateEventHasSource()) && !this._listeningClick) {
            window.addEventListener("click", this._onClick);
            this._listeningClick = true;
        }
        this._resolveConnectedCallback?.();
    }
    disconnectedCallback() {
        // _initialize 中（await 中）に呼ばれた場合はフラグを立ててリスナ登録をスキップさせる
        if (this._initializing) {
            this._disconnectedDuringInit = true;
        }
        if (this._listeningNavigate) {
            getNavigation()?.removeEventListener("navigate", this._onNavigate);
            this._listeningNavigate = false;
        }
        if (this._listeningPopState) {
            window.removeEventListener("popstate", this._onPopState);
            this._listeningPopState = false;
        }
        if (this._listeningClick) {
            window.removeEventListener("click", this._onClick);
            this._listeningClick = false;
        }
        this._syncBeforeUnload();
        // live region は router の寿命に同期して撤去する（body 直下に置かない理由と同根）
        if (this._a11yRegion !== null) {
            this._a11yRegion.remove();
            this._a11yRegion = null;
        }
    }
}

// 生成 anchor へミラーする固定属性（docs/a11y-design.md §5）。`lang` / `dir` は SR の
// 読み上げ言語・方向に直結するため含める（多言語ナビで anchor 側に届かないと
// 読み上げが崩れる）。`aria-*` は開集合なので observedAttributes には載せられず、
// anchor 生成時の一括コピーのみ（接続後の動的 aria-* 変更 — data-wcs バインド経由を
// 含む — には追従しない。`for:` の行・`if:` の枝の中のリンクは接続前に束ねられるので、
// その時の値はコピーされる。README の明記された制限）。
const MIRRORED_ATTRIBUTES = ['title', 'rel', 'target', 'download', 'hreflang', 'lang', 'dir'];
/** `href` を渡されたリンクの警告を出したか（1 ページに 1 回 — `for:` の行が同じことを言い続けない） */
let hrefWarned = false;
class Link extends HTMLElement {
    static get observedAttributes() {
        return ['to', 'href', 'match', 'query-keys', 'current', ...MIRRORED_ATTRIBUTES];
    }
    _childNodeArray = [];
    _uuid = getUUID();
    _path = "";
    _router = null;
    _anchorElement = null;
    _initialized = false;
    _onClick;
    _href = undefined;
    constructor() {
        super();
    }
    get uuid() {
        return this._uuid;
    }
    /**
     * The destination, as a property: it writes the `to` attribute (`null` removes it, `undefined` puts back what
     * the markup had). A binding that writes the property — `data-wcs="to: .href"` in place of `attr.to:` — left an
     * own property on the element that nothing read: the `<a>` had no `href`, and nothing said so
     * (docs/seam-apps.md, town-archive).
     */
    get to() {
        return this.getAttribute("to") ?? "";
    }
    set to(value) {
        reflectAttribute(this, "to", value);
    }
    /**
     * Not the destination: `to` is. Kept as it was written, so that a link given `href` in place of `to`
     * (`data-wcs="href: .detailUrl"`, the way an `<a>` is written) can say so — its `<a>` had no `href`, a click did
     * nothing, and nothing said why (issue #1006, the recipe app a person wrote).
     */
    get href() {
        return this._href;
    }
    set href(value) {
        this._href = value;
        this._checkHref();
    }
    /** Warns once per page about a link in the page that has an `href` and, once its bindings are applied, no `to`. */
    _checkHref() {
        if (hrefWarned || this.hasAttribute('to') || inSsr())
            return;
        setTimeout(() => {
            if (hrefWarned || !this.isConnected || this.hasAttribute('to'))
                return;
            hrefWarned = true;
            console.warn(`[@wcstack/router] [wcs/link-href] A <${config.tagNames.link}> was given "href" and has no "to": its destination is ` +
                `"to", so its <a> has no href and a click does nothing. Write to="/path", or bind data-wcs="to: …".`, this);
        });
    }
    /**
     * 最寄りの Router を返す。
     *
     * 注意: この getter は DOM 走査で Router を探すため、
     * Router がまだ upgrade されていない場合は HTMLElement として返る可能性がある。
     * 通常は registerComponents() で Router を Link より先に upgrade することを推奨する。
     */
    get router() {
        return this._findRouter() ?? raiseError(`${config.tagNames.link} is not connected to a router.`);
    }
    _findRouter() {
        if (this._router) {
            return this._router;
        }
        // DOM 祖先走査で最寄りの Router を探す（マルチ Router 対応）
        // 祖先にない場合は ownerDocument 内の Router を探す
        const found = this.closest(config.tagNames.router)
            ?? this.getRootNode().querySelector?.(config.tagNames.router)
            ?? null;
        return found === null ? null : (this._router = found);
    }
    _initialize() {
        // サーバーでは書かない: 直列化されると style 属性になり、厳しい style-src が拒む（docs/seam-apps.md、
        // ssr-news）。サーバーのホストは子を anchor へ移して空なので、隠さなくても見えない。
        // クライアントは upgrade でここを通り、CSSOM で書く
        if (!inSsr())
            this.style.display = "none";
        this._childNodeArray = Array.from(this.childNodes);
        this._path = this.getAttribute('to') || '';
        this._initialized = true;
    }
    /**
     * URL pathname を正規化する。Router と共通実装を使うことで
     * basenameFileExtensions の取り扱いを揃え、active 判定の取りこぼしを防ぐ。
     */
    _normalizePathname(path) {
        return normalizePathname(path);
    }
    _joinInternalPath(basename, to) {
        // Router._joinInternalPath と挙動を揃える
        const base = normalizeBasename(basename);
        const internal = to.startsWith("/") ? to : "/" + to;
        const path = this._normalizePathname(internal);
        if (!base)
            return path;
        if (path === "/")
            return base + "/";
        return base + path;
    }
    /**
     * router が扱う内部ターゲットか。`/` 始まりに加え、`?` 始まり（クエリのみ遷移 —
     * docs/router-state-contract-design.md §4.1）も内部ターゲットとして受理する。
     */
    _isInternalTarget(path) {
        return path.startsWith('/') || path.startsWith('?');
    }
    _setAnchorHref(anchor, path) {
        if (path === '') {
            // 行き先がまだ無い: `attr.to:` の束縛が書く前に接続した（router を state より先に読むページ、
            // SSR の描き直す行 — docs/seam-apps.md、ssr-news）。href の無い <a> にして、`to` が来たら
            // attributeChangedCallback が書く。以前は外部 URL として throw し、anchor を作らずに終わっていた
            anchor.removeAttribute('href');
            return;
        }
        if (this._isInternalTarget(path)) {
            // basename 結合・正規化は pathname にのみ適用し、search / hash は再結合する。
            // pathname 空（to="?k=v"）は「現在 pathname + 指定クエリ」で組み立てる。
            const { pathname, search, hash } = splitUrlTarget(path);
            const joined = pathname === ""
                ? window.location.pathname
                : this._joinInternalPath(this.router.basename, pathname);
            const href = joined + effectiveSearch(search) + hash;
            // 書くのは変わったときだけ: _updateActiveState がロケーションの変化のたびに引き直す
            if (anchor.getAttribute('href') !== href)
                anchor.href = href;
        }
        else {
            try {
                anchor.href = new URL(path).toString();
            }
            catch {
                raiseError(`[${config.tagNames.link}] Invalid URL in 'to' attribute: ${path}`);
            }
        }
    }
    connectedCallback() {
        if (inSsr()) {
            // SSR（docs/ssr-router-design.md §3.2 / §4）: happy-dom のパーサは開始タグ
            // 時点で cc を呼ぶため、同期のまま進めると静的 Link の子が空のまま
            // anchor 化される。パースは同期完了するので 1 microtask 譲る。
            // renderToString は待機プロトコル要素（state / router）の await で
            // microtask を消化するため、serialize より先にこの初期化は完了する。
            // microtask の中では投げない: 捕まえる者がいないので、Node ではプロセスが落ちる — router の無い
            // ページ、URL として読めない `to` で（docs/seam-apps.md、ssr-news）。サーバーのコンソールに報告し、
            // リンクは描かない（ホストが子を持ったまま出力される。クライアントでは従来どおり throw する）
            queueMicrotask(() => {
                if (this.isConnected) {
                    try {
                        this._connect();
                    }
                    catch (error) {
                        console.error(error);
                    }
                }
            });
            return;
        }
        // ルーターがまだ文書に無い: リンクをルーターより前に書いたページを、タグを定義した後で流し込んだ
        // （happy-dom の innerHTML は開始タグの時点で接続を呼ぶ — @wcstack/testing の mount()）。流し込みは同期で
        // 終わるので、1 microtask 譲ってから組み立てる。子もそのときに揃う。譲っても無ければ従来どおり投げる。
        // 以前はその場で投げ、mount() が失敗した（Advent Calendar の制作の記録、docs/v4-direction-2026-10.md §5.27）
        this._adoptOwnTo();
        if (!this._initialized && this._isInternalTarget(this.to) && this._findRouter() === null) {
            queueMicrotask(() => {
                if (this.isConnected && !this._initialized)
                    this._connect();
            });
            return;
        }
        this._connect();
    }
    /**
     * a `to` (or an `href`) assigned before the element was defined (state loaded before the router) is an own property that
     * hides the accessor: take it in through the setter
     */
    _adoptOwnTo() {
        if (Object.prototype.hasOwnProperty.call(this, "to")) {
            const value = this.to;
            delete this.to;
            this.to = value;
        }
        // (an `href` written then is one too; the accessor says so — its own reader finds it as it was)
        if (Object.prototype.hasOwnProperty.call(this, "href")) {
            const value = this.href;
            delete this.href;
            this.href = value;
        }
    }
    /**
     * サーバーが生成した目印付き anchor（直後の兄弟）。クライアントの採用対象
     */
    _findSsrAnchor() {
        const next = this.nextElementSibling;
        if (next !== null && next.tagName === 'A' && next.hasAttribute(SSR_LINK_ATTR)) {
            return next;
        }
        return null;
    }
    _connect() {
        this._adoptOwnTo();
        if (!this._initialized) {
            this._initialize();
        }
        const parentNode = this.parentNode;
        if (!parentNode) {
            // should not happen if connected
            return;
        }
        const ssrAnchor = this._findSsrAnchor();
        let link;
        if (ssrAnchor !== null) {
            // SSR 採用: サーバーの anchor をそのまま自分の anchor にする。
            // 生成経路（cc）でホストの子は anchor へ移動済みなので、子の正本は anchor 側
            link = ssrAnchor;
            link.removeAttribute(SSR_LINK_ATTR);
            this._childNodeArray = Array.from(link.childNodes);
            // href はクライアント側の解決で引き直す（basename / config の検算）
            this._setAnchorHref(link, this._path);
        }
        else {
            const nextSibling = this.nextSibling;
            link = document.createElement('a');
            this._setAnchorHref(link, this._path);
            // ホスト属性の転送: `aria-*` prefix + 固定 7 名の一括コピー。
            // to / style / class は除外 — ホストは display:none であり、class は active 契約を持つ。
            for (const attr of Array.from(this.attributes)) {
                if (attr.name.startsWith('aria-') || MIRRORED_ATTRIBUTES.includes(attr.name)) {
                    link.setAttribute(attr.name, attr.value);
                }
            }
            for (const childNode of this._childNodeArray) {
                link.appendChild(childNode);
            }
            if (nextSibling) {
                parentNode.insertBefore(link, nextSibling);
            }
            else {
                parentNode.appendChild(link);
            }
        }
        this._anchorElement = link;
        if (inSsr()) {
            // サーバー: リスナは登録しない（レンダリングウィンドウは serialize 後に
            // 閉じる）。active 状態は SSR 出力に載せ、クライアントの採用が引き取る
            // 目印を付ける
            this._updateActiveState();
            link.setAttribute(SSR_LINK_ATTR, '');
            return;
        }
        // ロケーション変更を監視
        getNavigation()?.addEventListener('currententrychange', this._updateActiveState);
        window.addEventListener('wcs:navigate', this._updateActiveState);
        window.addEventListener('popstate', this._updateActiveState);
        // Navigation API が無い場合は、クリックで router.navigate にフォールバック
        // （`?` 始まりのクエリのみリンクも対象 — 素の href だとフルページ遷移になる）
        // （`to` がまだ空のリンクも: 後から来る行き先は内部のことが多い。外部ならクリック時に素通しする）
        if ((this._path === '' || this._isInternalTarget(this._path)) && !getNavigation()?.navigate) {
            this._onClick = async (e) => {
                // only left-click without modifiers
                if (e.defaultPrevented)
                    return;
                if (e.button !== 0)
                    return;
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
                    return;
                // 動的に外部URLに変わった場合はブラウザのデフォルト挙動に委ねる
                if (!this._isInternalTarget(this._path))
                    return;
                e.preventDefault();
                await this.router.navigate(this._path);
                // 遷移がこのリンクを取り外したとき（離れるルートの中のリンク）は、もう更新する anchor が無い。
                // 取り外されたリンクは router を見つけられず、ここで throw していた — クリックのたびに捕まえる者の
                // いない例外になった（遷移そのものは済んでいる。docs/seam-apps.md、garden-plots）
                if (this.isConnected)
                    this._updateActiveState();
            };
            link.addEventListener('click', this._onClick);
        }
        this._updateActiveState();
    }
    disconnectedCallback() {
        getNavigation()?.removeEventListener('currententrychange', this._updateActiveState);
        window.removeEventListener('wcs:navigate', this._updateActiveState);
        window.removeEventListener('popstate', this._updateActiveState);
        const anchor = this._anchorElement;
        if (anchor) {
            if (this._onClick) {
                anchor.removeEventListener('click', this._onClick);
                this._onClick = undefined;
            }
            anchor.remove();
            this._anchorElement = null;
        }
        // anchor 配下のままだった子要素のみ取り除く（別の親に移動されていた場合に誤って strip しないため）
        for (const childNode of this._childNodeArray) {
            if (anchor && childNode.parentNode === anchor) {
                anchor.removeChild(childNode);
            }
        }
        // Router キャッシュをクリア。別の Router 配下に動的に移動された場合や
        // Router 自体が入れ替わった場合に古い参照を返さないようにする。
        this._router = null;
    }
    attributeChangedCallback(name, oldValue, newValue) {
        if ((name === 'match' || name === 'query-keys' || name === 'current') && oldValue !== newValue) {
            // anchor 生成前（upgrade の属性の通知 — まだ router の下に居ないことがある）は接続時の判定に任せる
            if (this._anchorElement) {
                this._updateActiveState();
            }
            return;
        }
        if (name === 'href') {
            if (newValue !== null)
                this._checkHref();
            return;
        }
        if (name === 'to' && oldValue !== newValue) {
            this._path = newValue || '';
            if (this._anchorElement) {
                this._setAnchorHref(this._anchorElement, this._path);
                this._updateActiveState();
            }
        }
        else if (MIRRORED_ATTRIBUTES.includes(name)) {
            // 固定名のみ接続後も追従する。anchor 生成前（upgrade 前発火）は何もしない。
            const anchor = this._anchorElement;
            if (anchor) {
                if (newValue === null) {
                    anchor.removeAttribute(name);
                }
                else {
                    anchor.setAttribute(name, newValue);
                }
            }
        }
    }
    _updateActiveState = () => {
        // 内部の行き先の href は、active 判定と同じリスナー経路で引き直す。クエリのみリンク（to="?k=v"）の href は
        // 現在 pathname に依存し（§4.1）、ルーターの初期化より先に接続したリンクは basename をまだ知らなかった —
        // `/app/next` が `/next` になった（ルーターは初期化の終わりにこの通知を出す。Advent Calendar の制作の記録）
        if (this._anchorElement && this._isInternalTarget(this._path)) {
            this._setAnchorHref(this._anchorElement, this._path);
        }
        // active 判定は pathname の比較（§1.1 欠陥 7 の修理）に、`to` のクエリを足す（`to` にクエリが無ければ
        // pathname だけ）。そのページ（aria-current="page"）は今のページのクエリが `to` のクエリと等しいとき、
        // match="prefix" なら含むときも（"true"、パスの「下」と同じ）。`/search?q=a` の「次のページ」
        // （`?q=a&page=2`）が「現在のページ」と読み上げられ（docs/seam-apps.md、city-library）、含む規則では
        // `page` を省いた 1 ページ目へのリンクがどのページでもそうだった（city-library の取り込み）。
        // `?` で終わる `to`（`to="/notices?"`、`to="?"` — 明示した空のクエリ）もクエリのある `to` で、そのページは
        // クエリの無いページだけ（href からは `?` を落とす）。クエリの無い `to` と同じに pathname だけで比べていたので、
        // 「すべて」のタブが `/notices?cat=event` でも現在のページで、現在のリンクが 2 つになった（docs/seam-apps.md、homeroom）
        //
        // `query-keys` はクエリのうち比べるキーを名指す。そのページそのもの（"page"）は今までどおりクエリ全体が等しいとき、
        // 名指したキーだけが等しければ "true"（どちらにも無いキーは等しい）。クエリの無い `to` もキーで比べる。ページも
        // クエリにある一覧では、`to="/notices?"` の「すべて」のタブは 1 ページ目でしか現在にならず、`match="prefix"` なら
        // どの区分でも現在だった — `query-keys="cat"` ならどのページでも「すべて」だけ（docs/seam-apps.md、homeroom の取り込み）
        const current = new URL(window.location.href);
        const currentPath = this._normalizePathname(current.pathname);
        const { pathname, search } = splitUrlTarget(this._path);
        const wanted = effectiveSearch(search);
        const keys = (this.getAttribute('query-keys') ?? '').split(/[\s,]+/).filter((key) => key !== '');
        const queryIncluded = queryIncludes(current.search, wanted);
        const queryEqual = (search === '' && keys.length === 0) || queryEquals(current.search, wanted);
        const linkPath = this._normalizePathname(this._isInternalTarget(this._path)
            ? (pathname === ""
                ? window.location.pathname
                : this._joinInternalPath(this.router.basename, pathname))
            : pathname);
        // match="prefix": 下のパスでも、`to` のクエリを含む余分なパラメータ付きのクエリでも active（サイドナビの
        // 「商品」が /products/3 でも印を付ける — docs/seam-apps.md、router-admin）。そのページそのものではないので
        // aria-current は "true"
        // 行き先の無いリンク（`to` が空）はどこでも active ではない（空のパスは "/" に正規化される）
        const samePath = currentPath === linkPath;
        const prefix = this.getAttribute('match') === 'prefix';
        const below = prefix && currentPath.startsWith(linkPath + '/');
        const exact = this._path !== '' && samePath && queryEqual;
        const within = !exact && this._path !== '' && (samePath || below) && (keys.length > 0
            ? queryKeysEqual(current.search, wanted, keys)
            : prefix && queryIncluded);
        if (this._anchorElement) {
            if (exact || within) {
                this._anchorElement.classList.add('active');
                // 修理・既定オン（docs/a11y-design.md §3-3）: active class と同じ事実の ARIA 表現。
                // 鮮度保証は active class と同一（同じ分岐・同じ呼び出し経路）。
                // `current`: active のときに付ける aria-current の値を名指す（"page" なら、下のパスでも「現在のページ」—
                // 「一覧」のリンクを詳細のページでもそう読ませたいナビ。docs/seam-apps.md、street-reports）。無ければ
                // 今までどおり: そのページそのものは "page"、下のパスや query-keys の一致は "true"
                this._anchorElement.setAttribute('aria-current', this.getAttribute('current') || (exact ? 'page' : 'true'));
            }
            else {
                this._anchorElement.classList.remove('active');
                this._anchorElement.removeAttribute('aria-current');
            }
        }
    };
    get anchorElement() {
        return this._anchorElement;
    }
}

/**
 * 文書ごとに持つ。サーバーは描画ごとに文書を作るので、プロセスに 1 つだと、後のページの `<base>` が最初に
 * 描いたページのものに置き換わり、同時に描くページの `<title>` や `<meta>` が互いの `<head>` に入った。
 */
const headStates = new WeakMap();
function headState() {
    let state = headStates.get(document);
    if (state === undefined) {
        state = { stack: [], initial: new Map(), captured: false };
        headStates.set(document, state);
    }
    return state;
}
/**
 * 要素ごとの `_getKey` 結果のキャッシュ。
 * 初期化時/キャプチャ時に算出し、以降の `_reapplyHead` ループで再計算しないようにする。
 * 要素の属性変更には追随しない（Head 内要素は初期化時に固定される前提）。
 */
const keyCache = new WeakMap();
/**
 * 束縛を持つ子ごとに、head へ入れる束ねたクローンを 1 つだけ持つ。
 * binder には束縛を解く口が無く（docs/binder-protocol-design.md §6-2）、state は束ねたノードを
 * エンジンの寿命まで持つ。遷移のたびに新しいクローンを束ねさせると、外したクローンが 1 つずつ
 * 残った（束ねた `<title>` で遷移ごとに 2 ノード — docs/seam-apps.md、shift-desk）。同じクローンを
 * 入れ直せば、bind は冪等で、外れている間も値は届いている。
 */
const boundClones = new WeakMap();
class Head extends HTMLElement {
    _initialized = false;
    _childElementArray = [];
    constructor() {
        super();
    }
    _initialize() {
        if (this._initialized) {
            return;
        }
        this._initialized = true;
        this._childElementArray = Array.from(this.children);
        // サーバーでは子を残す: レンダリングの document.head は直列化されない（@wcstack/server は body だけを
        // 返す）ので、子を移すと出力から消え、クライアントが採用したルートの <wcs-head> は空のまま —
        // そのセッションの間 <title> が二度と変わらなかった（docs/seam-apps.md、ssr-news）。残した子は
        // クライアントの upgrade がここで引き取る。<title> / <meta> は既定で表示されない。
        // 隠すのもクライアントだけ（サーバーで書くと style 属性になり、厳しい style-src が拒む）
        if (inSsr())
            return;
        this.style.display = 'none';
        for (const child of this._childElementArray) {
            this.removeChild(child);
        }
    }
    connectedCallback() {
        this._initialize();
        // 初回のみ初期状態を保存
        const state = headState();
        if (!state.captured) {
            this._captureInitialHead();
            state.captured = true;
        }
        // スタックに追加
        state.stack.push(this);
        // headを再適用
        this._reapplyHead();
    }
    disconnectedCallback() {
        // スタックから削除
        const { stack } = headState();
        const index = stack.indexOf(this);
        if (index !== -1) {
            stack.splice(index, 1);
        }
        // headを再適用（スタックが空なら初期状態に戻す）
        this._reapplyHead();
    }
    get childElementArray() {
        if (!this._initialized) {
            raiseError('Head component is not initialized yet.');
        }
        return this._childElementArray;
    }
    /**
     * head へ入れる子のクローン。束縛を持つ子は、束ねたクローンを使い回す（boundClones）
     */
    _cloneOf(child) {
        if (!hasBinding(child)) {
            return child.cloneNode(true);
        }
        let clone = boundClones.get(child);
        if (clone === undefined) {
            clone = child.cloneNode(true);
            boundClones.set(child, clone);
        }
        return clone;
    }
    /**
     * 要素の一意キーを生成（WeakMap でキャッシュ）
     */
    _getKey(el) {
        const cached = keyCache.get(el);
        if (cached !== undefined) {
            return cached;
        }
        const key = this._computeKey(el);
        keyCache.set(el, key);
        return key;
    }
    /**
     * 要素の一意キーを計算（実体）
     */
    _computeKey(el) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'title') {
            return 'title';
        }
        if (tag === 'meta') {
            const name = el.getAttribute('name') || '';
            const property = el.getAttribute('property') || '';
            const httpEquiv = el.getAttribute('http-equiv') || '';
            const charset = el.hasAttribute('charset') ? 'charset' : '';
            const media = el.getAttribute('media') || '';
            return `meta:${name}:${property}:${httpEquiv}:${charset}:${media}`;
        }
        if (tag === 'link') {
            const rel = el.getAttribute('rel') || '';
            const href = el.getAttribute('href') || '';
            const media = el.getAttribute('media') || '';
            // hreflang もキーに含める。含めないと、代表ロケールと `x-default` を同じ
            // href で併記する `rel="alternate"` の組が同一キーになり、片方が落ちる。
            // これは i18n の標準的な書き方（x-default は既定言語版を指す）なので、
            // 「同じ href の link は 1 本」という仮定はここで破れる。
            const hreflang = el.getAttribute('hreflang') || '';
            return `link:${rel}:${href}:${media}:${hreflang}`;
        }
        if (tag === 'base') {
            return 'base';
        }
        if (tag === 'script') {
            const src = el.getAttribute('src') || '';
            const id = el.getAttribute('id') || '';
            const type = el.getAttribute('type') || '';
            if (src || id) {
                return `script:${src}:${id}:${type}`;
            }
            // インライン script はおおまかな先頭で識別（同等性は完全一致でなく簡易判定）
            return `script::${type}:${el.outerHTML.slice(0, 100)}`;
        }
        if (tag === 'style') {
            const id = el.getAttribute('id') || '';
            const media = el.getAttribute('media') || '';
            if (id) {
                return `style:${id}:${media}`;
            }
            // インライン style はおおまかな先頭で識別（同等性は完全一致でなく簡易判定）
            return `style::${media}:${el.outerHTML.slice(0, 100)}`;
        }
        // その他要素はおおまかに識別（同等性は完全一致でなく簡易判定）
        return `${tag}:${el.outerHTML.slice(0, 100)}`;
    }
    /**
     * head 内の要素を key で引ける Map を構築する。
     * `_reapplyHead` のループ前に一度だけ呼び出し、O(N) lookup に置き換えるためのヘルパ。
     *
     * 設計仕様: 同一 key の要素が複数 `document.head` 内に存在する場合は **first-wins**
     * （DOM 順で最初の要素のみ採用）。これは `_captureInitialHead` および
     * `HeadState.initial` の挙動とも整合する。
     * 重複は基本的にユーザーの記述ミスだが、_getKey の粒度（href/name 等の主要属性のみ）に
     * よる「論理的重複」もあり得るため、サイレントに first-wins とする。
     * 厳密な重複検出が必要な場合は呼び出し側で行う。
     */
    _buildHeadElementMap() {
        const map = new Map();
        for (const el of Array.from(document.head.children)) {
            const key = this._getKey(el);
            if (!map.has(key)) {
                map.set(key, el);
            }
        }
        return map;
    }
    /**
     * 初期の<head>状態をキャプチャ
     * document.head内の全ての要素をスキャンして保存する
     */
    _captureInitialHead() {
        const { initial } = headState();
        for (const child of Array.from(document.head.children)) {
            const key = this._getKey(child);
            if (!initial.has(key)) {
                initial.set(key, child.cloneNode(true));
            }
        }
    }
    /**
     * スタック全体からheadを再構築
     * 後のHeadが優先される（上書き）
     */
    _reapplyHead() {
        const { stack, initial } = headState();
        // 全スタックのHeadが扱うキーを収集
        const allKeys = new Set();
        for (const head of stack) {
            for (const child of head._childElementArray) {
                allKeys.add(this._getKey(child));
            }
        }
        // 初期値にあるキーも追加
        for (const key of initial.keys()) {
            allKeys.add(key);
        }
        // 現在のheadにある要素のキーも追加（管理下から外れたものを削除するため）
        // 同時に key -> Element の lookup map も構築する（O(N²) を避けるため）
        const headElementMap = this._buildHeadElementMap();
        for (const key of headElementMap.keys()) {
            allKeys.add(key);
        }
        // 各キーについて、最も優先度の高い値を決定
        for (const key of allKeys) {
            // スタックを逆順に見て、最初に見つかった値を使用
            let targetElement = null;
            for (let i = stack.length - 1; i >= 0; i--) {
                const head = stack[i];
                for (const child of head._childElementArray) {
                    if (this._getKey(child) === key) {
                        targetElement = this._cloneOf(child);
                        break;
                    }
                }
                if (targetElement)
                    break;
            }
            // スタックに該当がなければ初期値を使用
            if (!targetElement) {
                targetElement = initial.get(key)?.cloneNode(true) ?? null;
            }
            // headを更新
            const current = headElementMap.get(key) ?? null;
            // 束ねたクローンが既に入っている（同じ Head の再適用）
            if (targetElement !== null && current === targetElement) {
                continue;
            }
            // 同じ要素は入れ直さない。入れ直すとスタイルシートを取り直し、<base> の差し替えは base-uri の
            // CSP を毎回検査させる（WebKit は遷移ごとに違反を報告した — docs/seam-apps.md、prod-booking）。
            // 束縛を持つ要素は、束ねたクローン（boundClones）が入っていれば上で残した。別の要素が入っていれば入れ直す
            if (targetElement && current?.isEqualNode(targetElement) && !hasBinding(targetElement)) {
                continue;
            }
            if (targetElement) {
                if (current) {
                    current.replaceWith(targetElement);
                }
                else {
                    document.head.appendChild(targetElement);
                }
                // map を新しい要素に更新（後続の同 key 処理に備える）
                headElementMap.set(key, targetElement);
                // head へ入れたのは cloneNode なので、元ノードのバインドは引き継がれない。
                // `<title data-wcs="…">` はページからタイトルを消すという、未翻訳より
                // 悪い形で失敗する。クローンを binder に渡して、そこで初めて束ねる。
                // 挿入後に呼ぶのは、`bind()` が初期値の適用まで同期で行うため。
                if (!bindSubtree(targetElement)) {
                    warnUnboundMarkup(targetElement, `<${targetElement.tagName.toLowerCase()}> inside <${config.tagNames.head}>`, `<${config.tagNames.head}> reflects its children into <head> with cloneNode, ` +
                        `so the clone is not the node that was bound. Load @wcstack/state on this ` +
                        `page, or write the value statically here.`);
                }
            }
            else {
                // 初期値もスタックにもない場合は削除
                current?.remove();
                headElementMap.delete(key);
            }
        }
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/define-element.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * One copy of each package on a page (docs/timing-and-firing-contract.md §24). The first copy the
 * page evaluates defines the tags and a second one does nothing, so a copy that finds its tag defined
 * by another copy of the package — not its class, not a subclass of it, not the same version — warns
 * `[wcs/package-twice]` once per registry, naming both versions. The classes it defines carry
 * `"<package>@<version>"` under `Symbol.for("wcstack.package")`; a class without it is named
 * "another copy of <package> that does not name its version" (an older copy, or one loaded through
 * an entry that does not stamp).
 */
/** The static a class defined through this helper carries: `"@wcstack/fetch@<version>"`. */
const PACKAGE_STAMP = Symbol.for("wcstack.package");
/** The registries this copy warned about: one warning per package per registry. */
const warned = new WeakSet();
/**
 * Marks `cls` as defined by `pkg` (`"@wcstack/fetch@<version>"`). A subclass inherits the mark, and
 * `defineProperty` writes it even where a parent's mark is read-only.
 */
function stampPackage(cls, pkg) {
    Object.defineProperty(cls, PACKAGE_STAMP, { value: pkg, configurable: true });
}
/**
 * Warns when `tag` is defined as `existing` by another copy of the package `pkg` names: `existing`
 * is neither `own` nor a subclass of it (omit `own` when the copy has no class to compare with), and
 * carries another version or none. Once per registry.
 */
function warnIfAnotherCopy(registry, tag, existing, own, pkg) {
    if (own !== undefined && (existing === own || existing.prototype instanceof own))
        return;
    const theirs = existing[PACKAGE_STAMP];
    if (theirs === pkg || warned.has(registry))
        return;
    warned.add(registry);
    const name = pkg.slice(0, pkg.lastIndexOf("@"));
    console.warn(`[${name}] [wcs/package-twice] <${tag}> is already defined by ` +
        `${theirs ?? `another copy of ${name} that does not name its version`}; ` +
        `this copy, ${pkg}, does nothing. Load each package once.`);
}
/**
 * Defines each `[tag, class]` in `registry` unless the tag is already defined, stamping the class
 * with `pkg` (`"@wcstack/fetch@<version>"`). A tag another copy of the package defined first is left
 * as it is, with the warning above.
 */
function defineElements(registry, pkg, definitions) {
    for (const [tag, cls] of definitions) {
        const existing = registry.get(tag);
        if (existing === undefined) {
            stampPackage(cls, pkg);
            registry.define(tag, cls);
        }
        else {
            warnIfAnotherCopy(registry, tag, existing, cls, pkg);
        }
    }
}

/**
 * Register this package's tags. Pass a scoped `CustomElementRegistry` to define
 * them for a single shadow tree -- scoped registries do not inherit the global
 * one, so a tree using one needs its own definitions.
 */
function registerComponents(registry = customElements) {
    // Register custom element
    defineElements(registry, `${pkg.name}@${pkg.version}`, [
        [config.tagNames.layout, Layout],
        [config.tagNames.layoutOutlet, LayoutOutlet],
        [config.tagNames.outlet, Outlet],
        [config.tagNames.route, Route],
        [config.tagNames.router, Router],
        [config.tagNames.link, Link],
        [config.tagNames.head, Head],
    ]);
}

/**
 * Initialize the router with optional configuration.
 * This is the main entry point for setting up the router.
 * @param config - Optional partial configuration to override defaults
 */
function bootstrapRouter(config, registry) {
    if (config) {
        setConfig(config);
    }
    registerComponents(registry);
}

const VERSION = pkg.version;

export { Route, RouteCore, Router, TRUSTED_TYPES_POLICY_SLOT, VERSION, bootstrapRouter, getConfig, getTrustedTypesPolicy, setTrustedTypesPolicy };
//# sourceMappingURL=index.esm.js.map
