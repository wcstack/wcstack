var pkg = {"name":"@wcstack/devtools","version":"5.0.0-rc.1"};

/**
 * protocol/types.ts
 *
 * DevTools Hook Protocol (docs/devtools-hook-protocol.md) の devtools 側型定義。
 *
 * ランタイム（@wcstack/state）側の内部型は import しない — プロトコルは
 * 「文書化された構造」への構造的型付けで両側が独立に実装する（protocol §2）。
 * そのためランタイム内部オブジェクトは *Like インターフェースとして、
 * devtools が実際に触るプロパティだけを宣言する。
 */
/** グローバル registry のプロパティ名 */
const DEVTOOLS_HOOK_GLOBAL = "__WCSTACK_DEVTOOLS_HOOK__";
/** プロトコル版。additive change では上げない（protocol §2） */
const DEVTOOLS_PROTOCOL_VERSION = 2;

/**
 * protocol/registry.ts
 *
 * registry 最小実装の devtools 側コピー（protocol §2）。
 * ロード順非依存にするため、ランタイム側（@wcstack/state の bridge）と
 * devtools 側の両方が同一仕様の最小実装を持ち、先にロードされた方が
 * globalThis に置く（先勝ち・振る舞い差し替えなし）。
 */
function createMinimalRegistry() {
    const sources = new Map();
    const listeners = new Set();
    const applySink = (source) => {
        if (listeners.size === 0) {
            source._setSink(null);
            return;
        }
        const sourceId = source.id;
        source._setSink((event) => {
            for (const listener of listeners) {
                listener.onEvent?.(sourceId, event);
            }
        });
    };
    return {
        version: DEVTOOLS_PROTOCOL_VERSION,
        sources,
        register(source) {
            if (sources.has(source.id)) {
                return;
            }
            sources.set(source.id, source);
            applySink(source);
            for (const listener of listeners) {
                listener.onSourceRegistered?.(source);
            }
        },
        unregister(sourceId) {
            const source = sources.get(sourceId);
            if (source === undefined) {
                return;
            }
            source._setSink(null);
            sources.delete(sourceId);
            for (const listener of listeners) {
                listener.onSourceUnregistered?.(sourceId);
            }
        },
        addListener(listener) {
            listeners.add(listener);
            for (const source of sources.values()) {
                applySink(source);
                listener.onSourceRegistered?.(source);
            }
            return () => {
                if (!listeners.delete(listener)) {
                    return;
                }
                for (const source of sources.values()) {
                    applySink(source);
                }
            };
        },
    };
}
function getOrCreateHookRegistry() {
    const globals = globalThis;
    const existing = globals[DEVTOOLS_HOOK_GLOBAL];
    if (existing !== undefined) {
        if (existing.version !== DEVTOOLS_PROTOCOL_VERSION) {
            // 先勝ち固定。振る舞いは差し替えない（protocol §2）
            console.warn(`[wcstack/devtools] hook registry version mismatch: found ${existing.version}, expected ${DEVTOOLS_PROTOCOL_VERSION}. Keeping the existing registry (first-wins).`);
        }
        return existing;
    }
    const registry = createMinimalRegistry();
    globals[DEVTOOLS_HOOK_GLOBAL] = registry;
    return registry;
}

/**
 * core/formatValue.ts
 *
 * 値フォーマッタ（devtools-tag-design.md §6）。
 *
 * 規範:
 * - primitive はそのまま（文字列は引用 + 80 文字上限）
 * - 配列 / plain object は深さ制限 + 要素数制限つきの要約
 * - それ以外（MediaStream, Blob, Element, class インスタンス等）は
 *   `[[ClassName]]` タグ表示のみ
 * - structuredClone / JSON.stringify を全値に無差別適用しない
 *   （生ハンドル・循環・巨大値対策。camera G1 との共存）
 */
const MAX_STRING = 80;
const MAX_ITEMS = 3;
function isPlainObject(value) {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
function className(value) {
    const ctor = value.constructor;
    const name = ctor?.name;
    return typeof name === "string" && name.length > 0 ? name : "Object";
}
/**
 * 任意の値を表示用の短い文字列へ変換する。
 * @param value 対象値
 * @param depth 再帰許容深さ（既定 2。0 で複合値は要約タグのみ）
 */
function formatValue(value, depth = 2) {
    switch (typeof value) {
        case "string": {
            const body = value.length > MAX_STRING ? value.slice(0, MAX_STRING) + "…" : value;
            return `"${body}"`;
        }
        case "number":
        case "boolean":
        case "bigint":
            return String(value);
        case "symbol":
            return value.toString();
        case "undefined":
            return "undefined";
        case "function":
            return "[[Function]]";
    }
    if (value === null) {
        return "null";
    }
    const objectValue = value;
    if (Array.isArray(objectValue)) {
        if (depth <= 0) {
            return `[[Array(${objectValue.length})]]`;
        }
        const shown = objectValue.slice(0, MAX_ITEMS).map((item) => formatValue(item, depth - 1));
        const rest = objectValue.length > MAX_ITEMS ? `, …(${objectValue.length})` : "";
        return `[${shown.join(", ")}${rest}]`;
    }
    if (isPlainObject(objectValue)) {
        if (depth <= 0) {
            return "[[Object]]";
        }
        const keys = Object.keys(objectValue);
        const shown = keys.slice(0, MAX_ITEMS).map((key) => `${key}: ${formatValue(objectValue[key], depth - 1)}`);
        const rest = keys.length > MAX_ITEMS ? `, …(${keys.length})` : "";
        return `{${shown.join(", ")}${rest}}`;
    }
    // DOM ノード・生ハンドル・class インスタンス等はタグ表示のみ
    return `[[${className(objectValue)}]]`;
}
/**
 * throw された値の要約。
 *
 * `formatValue` は class インスタンスを `[[ClassName]]` に畳むため、Error に
 * そのまま使うと **最も知りたい message が消える**（`[[Error]]` だけになる）。
 * Error 形（name / message を持つ）だけは `Name: message` に開く。
 * 非 Error の throw（文字列・オブジェクト等）は通常の要約へ倒す。
 */
function formatError(error) {
    if (error !== null && typeof error === "object") {
        const { name, message } = error;
        if (typeof message === "string") {
            const label = typeof name === "string" && name.length > 0 ? name : className(error);
            const body = message.length > MAX_STRING ? message.slice(0, MAX_STRING) + "…" : message;
            return body.length > 0 ? `${label}: ${body}` : label;
        }
    }
    return formatValue(error, 1);
}
/**
 * token 引数の要約（先頭 3 引数 × 各 80 文字上限、devtools-tag-design.md §6）。
 */
function formatArgs(args) {
    if (args.length === 0) {
        return "";
    }
    const shown = args.slice(0, MAX_ITEMS).map((arg) => {
        const text = formatValue(arg, 1);
        return text.length > MAX_STRING ? text.slice(0, MAX_STRING) + "…" : text;
    });
    const rest = args.length > MAX_ITEMS ? `, …(${args.length})` : "";
    return `${shown.join(", ")}${rest}`;
}

/**
 * core/DevtoolsCore.ts
 *
 * hook client（devtools-tag-design.md §1）。DOM 非依存の純ロジック層。
 *
 * - registry への addListener / 解除（connect / disconnect）
 * - source 管理と roster（state 要素一覧）の維持
 * - 配線台帳（binding-added/removed イベントから構築。binding は WeakRef 保持）
 * - タイムライン ring buffer（既定 500 件 FIFO）と、失敗の行だけの ring buffer（isFailureKind）
 * - 解決しないと報告されたパスの台帳（配線の行の印 — getUnresolvedReport）
 * - 予約 prefix `wcs-devtools` の自己除外（protocol §5）
 *
 * 台帳はすべて devtools 側に置く（protocol 原則 2）。disconnect で
 * sources / roster / wiring をクリアし、残留参照を持たない。
 */
const DEFAULT_TIMELINE_CAPACITY = 500;
/**
 * 失敗の種別。どれもランタイムが console に出すだけで続行する種類 — 握った throw（watch / binding の
 * 適用）、打ち切った連鎖、解決しないパス、実物とずれた契約。ledger-repair（継ぎ目アプリ）では、ログイン
 * から月のページまでの 72 行の中に `binding-apply-error` が 2 行あり、write / batch に埋もれて
 * 「失敗は出ない」と読まれた。そこで shell はこれを数えてバッジとヘッダーに出し、timeline を失敗だけに
 * 絞れるようにする。購読者 0 の command / event（空撃ち）は warn 表示のままで数えない — 誰も聞いて
 * いない event は意図どおりのことが多く、種別でもない（subscriberCount の性質）。
 */
const FAILURE_KINDS = new Set([
    "watch-error",
    "watch-chain-limit",
    "render-chain-limit",
    "path-unresolved",
    "binding-apply-error",
    "propagation-hop-limit",
    "contract-drift",
]);
/** timeline のこの種別が失敗か（バッジの数・失敗だけの表示の対象）。 */
function isFailureKind(kind) {
    return FAILURE_KINDS.has(kind);
}
/** 台帳キーの区切り文字（state 名・パスに現れ得ない NUL）。
 *  エスケープ表記でなく生成式にしているのは、ツーリングがソース中の
 *  `エスケープ列` リテラルを生バイトへ壊す事故が実際に起きたため。 */
const NUL = String.fromCharCode(0);
function pathKeyOf(path) {
    return path;
}
function tokenKeyOf(kind, name) {
    return kind + NUL + name;
}
/** 宣言（path+propName）単位の attach キー。NUL 区切りは tokenKeyOf と同じ理由 */
function attachKeyOf(path, propName) {
    return path + NUL + propName;
}
/** roster 表示用のルート由来ラベル（v2: name 次元が無いのでルートで識別する） */
function rootLabelOf(rootNode) {
    if (typeof ShadowRoot !== "undefined" && rootNode instanceof ShadowRoot) {
        return `<${rootNode.host.tagName.toLowerCase()}>`;
    }
    if (rootNode.nodeType === 9 /* DOCUMENT_NODE */) {
        return "document";
    }
    return rootNode.nodeName.toLowerCase();
}
/**
 * Whether list writes reach a wildcard row watch of this runtime only when each list it ranges
 * over is bound by a `for` (`paths.list`) or declared in `$listKeys` (`keyedListPaths`).
 *
 * That is @wcstack/state 3.x (state-watch-hook-design.md §6-3). 4.0 keeps the lists a row watch
 * ranges over synced itself, so its row watches fire on list writes without either
 * (packages/state/src/temporal/watch.ts) — the prerequisite does not exist there, and a row watch
 * that has not fired is plain `never`. (A 4.0 summary's `paths.list` also holds the lists of every
 * declared path, the `$watch` keys' own included, so it never reads as "no for binding" anyway.)
 *
 * Decided by the major of the source's `packageVersion`: a devtools 4.x can meet a 3.x runtime on a
 * page that pinned `@wcstack/state@3` while migrating. A version that does not parse is taken as an
 * old runtime, which keeps the report as cautious as it was before 4.0.
 */
function rowWatchNeedsListBinding(packageVersion) {
    return !(Number.parseInt(String(packageVersion), 10) >= 4);
}
/** token カバレッジ 1 行の判定（§4: 空撃ちのみ / 一部空撃ち / 正常 / 未発火） */
function tokenCoverageOf(kind, name, stat) {
    if (stat === undefined) {
        return { kind, name, status: "never", count: 0, note: null };
    }
    if (stat.zeroSubscriberCount === stat.count) {
        return {
            kind, name, status: "emitted-unheard", count: stat.count,
            note: `all ${stat.count} emit(s) had 0 subscribers`,
        };
    }
    return {
        kind, name, status: "emitted", count: stat.count,
        note: stat.zeroSubscriberCount > 0
            ? `${stat.zeroSubscriberCount}/${stat.count} emit(s) had 0 subscribers`
            : null,
    };
}
class DevtoolsCore {
    _timelineCapacity;
    _removeListener = null;
    _sources = new Map();
    _roster = new Map();
    _wiringByPathKey = new Map();
    _wiringEntryByBinding = new WeakMap();
    _timeline = [];
    /**
     * 失敗の行（isFailureKind）だけの ring buffer（容量は timeline と同じ）。timeline からは write /
     * batch の流れで押し出される（毎フレーム書くページなら数秒で）が、失敗は失敗にしか押し出されない。
     * ⏸ の間も記録する — 止めるのは活動の記録で、失敗を黙らせることではない（カバレッジの実測と同じ）。
     */
    _failures = [];
    /** 観測開始（または 🗑）以降の失敗の数。_failures から押し出された分も数える。 */
    _failureCount = 0;
    /** 解決しないと報告されたパス（パス → 報告の列）。配線の行の印に使う。 */
    _unresolved = new Map();
    _seq = 0;
    _paused = false;
    _changeListeners = new Set();
    /** 観測開始時刻（connect 時の performance.now。未接続は null）。 */
    _observingSince = null;
    /** watch 発火実測（path → ツリー別区分列）。カバレッジの実測面。
     *  protocol v2 追補で payload がツリー識別（stateElement）を持つようになり、
     *  複数ツリーが同名 watch パスを宣言するページでもツリー別に数えられる。
     *  識別の無い旧 payload は null 区分に積み、どのツリーの照会にも合算で残す
     *  （slice 29 non-blocking 記録の解消）。 */
    _watchFiredStats = new Map();
    /** token emit 実測（kind + NUL + name → ツリー別区分列）。上の追補注記と同じ。 */
    _tokenEmitStats = new Map();
    /** 観測開始以降に一度でも attach を観測した宣言キー（attachKeyOf）。
     *  live 配線台帳は WeakRef pruning / binding-removed で縮むため、binding
     *  カバレッジの attached 判定はこちらで行う（瞬間値で判定すると行の
     *  破棄・GC のたびに attached が never-attached へ逆戻りする）。 */
    _everAttachedKeys = new Set();
    constructor(options) {
        this._timelineCapacity = options?.timelineCapacity ?? DEFAULT_TIMELINE_CAPACITY;
    }
    get connected() {
        return this._removeListener !== null;
    }
    get paused() {
        return this._paused;
    }
    set paused(value) {
        this._paused = value;
    }
    connect() {
        if (this._removeListener !== null) {
            return;
        }
        // カバレッジは「観測開始以降」の実測。台帳の過去は再構成できない（protocol §6）
        // ため、UI はこの時刻を常時表示して非対称を明示する。
        this._observingSince = performance.now();
        const registry = getOrCreateHookRegistry();
        this._removeListener = registry.addListener({
            onSourceRegistered: (source) => {
                this._sources.set(source.id, source);
                this._refreshRosterOf(source);
                this._notify("sources");
            },
            onSourceUnregistered: (sourceId) => {
                this._sources.delete(sourceId);
                this._roster.delete(sourceId);
                this._notify("sources");
                this._notify("roster");
            },
            onEvent: (sourceId, event) => {
                this._ingest(sourceId, event);
            },
        });
    }
    /** 購読解除 + 台帳クリア（タイムラインは保持。protocol §7-2 の残留ゼロ） */
    disconnect() {
        if (this._removeListener === null) {
            return;
        }
        this._removeListener();
        this._removeListener = null;
        this._sources.clear();
        this._roster.clear();
        this._wiringByPathKey.clear();
        this._wiringEntryByBinding = new WeakMap();
        this._observingSince = null;
        this._watchFiredStats.clear();
        this._tokenEmitStats.clear();
        this._everAttachedKeys.clear();
        this._unresolved.clear();
        this._notify("sources");
        this._notify("roster");
        this._notify("wiring");
        this._notify("coverage");
    }
    /** 観測開始時刻（performance.now 基準。未接続は null）。 */
    get observingSince() {
        return this._observingSince;
    }
    onChange(listener) {
        this._changeListeners.add(listener);
        return () => {
            this._changeListeners.delete(listener);
        };
    }
    getSources() {
        return [...this._sources.values()];
    }
    getRoster() {
        const entries = [];
        for (const list of this._roster.values()) {
            entries.push(...list);
        }
        return entries;
    }
    /** 全 source の state 要素一覧を pull で取り直す */
    refreshRoster() {
        for (const source of this._sources.values()) {
            this._refreshRosterOf(source);
        }
        this._notify("roster");
    }
    getTimeline() {
        return this._timeline;
    }
    /** 失敗の行（新しいものから timeline の容量まで。write / batch には押し出されない）。 */
    getFailures() {
        return this._failures;
    }
    /** 観測開始（または clearTimeline）以降の失敗の数。getFailures() から押し出された分も含む。 */
    get failureCount() {
        return this._failureCount;
    }
    /** timeline と失敗の行をクリアする（解決しないパスの台帳は残す — IUnresolvedPath を参照）。 */
    clearTimeline() {
        this._timeline = [];
        this._failures = [];
        this._failureCount = 0;
        this._notify("timeline");
    }
    /**
     * 配線 1 行のパスが「解決しない」と報告されていれば、その報告（無ければ null）。突き合わせは
     * 報告されたままのパス（ワイルドカード形 `rows.*.amountLabl` — 配線の path と同じ形）と、報告した
     * source。報告と配線の両方がツリーの識別を持つときはツリーも合わせる（複数ツリーの同名パスを
     * 混ぜない — getWiringForPath と同じ流儀）。
     *
     * ランタイムの検査は控えめで（getter が返したリストの行・空のリスト・null の親は黙る —
     * protocol §4.3.2）、ここに無いことは配線が正しいことを意味しない。
     */
    getUnresolvedReport(entry) {
        const records = this._unresolved.get(pathKeyOf(entry.path));
        if (records === undefined) {
            return null;
        }
        const tree = entry.stateElementRef?.deref();
        for (const record of records) {
            if (record.sourceId !== entry.sourceId) {
                continue;
            }
            if (record.stateElementRef !== null && tree !== undefined && record.stateElementRef.deref() !== tree) {
                continue;
            }
            return record;
        }
        return null;
    }
    /**
     * 指定パスに束縛された配線（生存している binding のみ）。
     * stateElement を渡すとそのツリーの配線だけに絞る（v2 は名前次元が無いため、
     * 複数ツリーの同名パスは要素同一性で区別する）。stateElement を持たない
     * 旧 payload 由来の entry は絞り込みでも残す（欠測を欠落にしない）。
     */
    getWiringForPath(path, stateElement) {
        const set = this._wiringByPathKey.get(pathKeyOf(path));
        if (set === undefined) {
            return [];
        }
        const alive = this._collectAlive(set);
        if (stateElement === undefined) {
            return alive;
        }
        return alive.filter((entry) => entry.stateElementRef === null || entry.stateElementRef.deref() === stateElement);
    }
    /** 全配線のスナップショット（生存している binding のみ） */
    getAllWiring() {
        const result = [];
        for (const set of this._wiringByPathKey.values()) {
            result.push(...this._collectAlive(set));
        }
        return result;
    }
    /** 指定ノード（またはその子孫のバインドノード）に載る配線 */
    getWiringForNode(node) {
        const result = [];
        for (const set of this._wiringByPathKey.values()) {
            for (const entry of this._collectAlive(set)) {
                const binding = entry.bindingRef.deref();
                if (binding.node === node ||
                    binding.replaceNode === node ||
                    node.contains(binding.node) ||
                    node.contains(binding.replaceNode)) {
                    result.push(entry);
                }
            }
        }
        return result;
    }
    /**
     * ランタイム正本パーサによる宣言バインディング集合（protocol v1 追補）。
     * getDeclaredBindings を実装した source が 1 つも無ければ null（消費側は
     * declaredScan の簡易パーサへフォールバックする）。root は roster の rootNode
     * を source ごとに重複排除して渡す。
     */
    getCanonicalDeclared() {
        let supported = false;
        const out = [];
        // source をまたぐ重複（同じ root を複数 source が走査した場合）を宣言タプルで排除
        const seen = new Set();
        for (const [sourceId, source] of this._sources) {
            if (typeof source.getDeclaredBindings !== "function") {
                continue;
            }
            supported = true;
            const roots = new Set();
            for (const entry of this._roster.get(sourceId) ?? []) {
                roots.add(entry.rootNode);
            }
            for (const root of roots) {
                for (const declared of source.getDeclaredBindings(root)) {
                    const key = [declared.statePathName, declared.propName,
                        declared.bindingType, declared.origin, declared.raw].join(NUL);
                    if (seen.has(key)) {
                        continue;
                    }
                    seen.add(key);
                    out.push(declared);
                }
            }
        }
        return supported ? out : null;
    }
    /**
     * 配線カバレッジ（§4）: 宣言面（watchPaths / token 宣言 / canonical declared）と
     * 実測面（watch-fired・token-emit の台帳・live 配線台帳）の突合。
     * 「観測開始以降」の実測であることは observingSince を UI が常時表示して明示する。
     *
     * watch / token の実測は各行の属するツリー（roster entry の element）でスコープする
     * （protocol v2 追補 — 複数ツリーの同名宣言を合算しない）。ツリー識別の無い
     * 旧 payload 由来の実測はどの行にも合算で残す（欠測を欠落にしない）。
     * stateElement を渡すとそのツリーの宣言行だけに絞る（getWiringForPath と同じ流儀）。
     * binding 節（canonical declared × ever-attach）は宣言・実測ともツリー識別を
     * 持たないため絞り込みの対象外。
     */
    getCoverageReport(stateElement) {
        const out = [];
        for (const entry of this.getRoster()) {
            const summary = entry.summary;
            if (stateElement !== undefined && summary.element !== stateElement) {
                continue;
            }
            // a roster entry exists only while its source is registered (onSourceUnregistered drops both)
            const needsListBinding = rowWatchNeedsListBinding(this._sources.get(entry.sourceId).packageVersion);
            // --- watch: 宣言（watchPaths）× 実測（watch-fired 台帳・自ツリー + 旧 payload 合算） ---
            for (const path of summary.watchPaths ?? []) {
                const count = this._measuredFor(this._watchFiredStats, pathKeyOf(path), summary.element)?.count ?? 0;
                if (count > 0) {
                    out.push({ kind: "watch", name: path, status: "fired", count, note: null });
                    continue;
                }
                // 4.0: a row watch keeps its lists synced itself — nothing to be missing
                if (!needsListBinding) {
                    out.push({ kind: "watch", name: path, status: "never", count: 0, note: null });
                    continue;
                }
                // (@wcstack/state 3.x) ワイルドカード行 watch に**リスト書き込み**が届く前提 = 各 `.*` 階層の
                // リストが「for バインド（paths.list）or `$listKeys` 宣言（keyedListPaths）」
                // されていること（watch 設計 §6-3）。未成立は「未発火」と区別する。
                // 前提はリスト置換経路に限る主張 — 明示 index 書き込み（`$resolve` /
                // `items.0.price` 代入。$getAll で listIndex 台帳が生えた後）は前提に
                // 依らず発火し得るため、「一度も発火しない」とは断定できない（実測済み）。
                // keyedListPaths は protocol v1 追補 — フィールドを持たない旧ランタイム
                // では $listKeys 側が観測できないため、note はさらに観測形に落とす 2 段。
                const keyedKnown = summary.keyedListPaths !== undefined;
                let missingList = null;
                for (let star = path.indexOf(".*"); star !== -1; star = path.indexOf(".*", star + 2)) {
                    const listPath = path.slice(0, star);
                    const satisfied = summary.paths.list.has(listPath)
                        || (summary.keyedListPaths?.has(listPath) ?? false);
                    if (!satisfied) {
                        missingList = listPath;
                        break;
                    }
                }
                if (missingList !== null) {
                    out.push({
                        kind: "watch", name: path, status: "prerequisite-missing", count: 0,
                        note: keyedKnown
                            ? `list "${missingList}" has no for binding and no $listKeys declaration — list writes never reach its rows (only explicit-index writes can fire this watch)`
                            : `no for binding observed for list "${missingList}" (a $listKeys declaration would still let list writes fire it)`,
                    });
                    continue;
                }
                out.push({ kind: "watch", name: path, status: "never", count: 0, note: null });
            }
            // --- token: 宣言（commandTokenNames / eventTokenNames）× 実測（emit 台帳）。
            // subscriberCount 0 = 空撃ち（§4）: 全 emit が空撃ちなら emitted-unheard として
            // 警告する（emit 側だけ配線されて受け手が一つも居ない構成ミスの検出）。 ---
            for (const name of summary.commandTokenNames) {
                out.push(tokenCoverageOf("command", name, this._measuredFor(this._tokenEmitStats, tokenKeyOf("command", name), summary.element)));
            }
            for (const name of summary.eventTokenNames) {
                out.push(tokenCoverageOf("eventToken", name, this._measuredFor(this._tokenEmitStats, tokenKeyOf("event", name), summary.element)));
            }
        }
        // --- binding: canonical declared（宣言）× live 配線台帳（実測）。canonical が
        // 取れないランタイムではこの節を出さない（declaredScan は集合でないため突合しない）。
        const declared = this.getCanonicalDeclared();
        if (declared !== null) {
            const seen = new Set();
            for (const decl of declared) {
                // 構造ディレクティブは行の実体化そのもの・eventToken は token 節が担当
                if (decl.bindingType === "for" || decl.bindingType === "if"
                    || decl.bindingType === "elseif" || decl.bindingType === "else")
                    continue;
                if (decl.propName.startsWith("eventToken."))
                    continue;
                const key = attachKeyOf(decl.statePathName, decl.propName);
                if (seen.has(key))
                    continue;
                seen.add(key);
                // 「一度でも attach を観測したか」で判定（ever 台帳）。live 台帳は行の
                // 破棄や GC（WeakRef pruning）で縮むため、瞬間値だと逆戻りする。
                const attached = this._everAttachedKeys.has(key);
                out.push({
                    kind: "binding",
                    name: `${decl.propName} ← ${decl.statePathName}`,
                    status: attached ? "attached" : "never-attached",
                    count: attached ? 1 : 0,
                    note: decl.origin === "fragment" ? "template interior (attaches when rows materialize)" : null,
                });
            }
        }
        return out;
    }
    /** roster entry の state からトップレベルキーを列挙（keys 未実装ランタイムは空） */
    keysOf(entry) {
        const source = this._sources.get(entry.sourceId);
        if (source === undefined || typeof source.keys !== "function") {
            return [];
        }
        return source.keys(entry.rootNode);
    }
    /**
     * roster entry のツリーに載るマウント記録（overlays — protocol v2・D20 の可視化）。
     * overlays を実装しないランタイム（v2 より前）では null — UI はセクションごと
     * 出さない（後方互換）。マウントが無いツリーは空配列。
     */
    overlaysOf(entry) {
        const source = this._sources.get(entry.sourceId);
        if (source === undefined || typeof source.overlays !== "function") {
            return null;
        }
        return source.overlays(entry.rootNode);
    }
    /**
     * roster entry のツリーの鍵付き購読（keyedSubscriptions — protocol v2 追補・要件 D17）。
     * 実装しないランタイム（3.0 より前の state）では null — UI はセクションごと出さない。
     */
    keyedSubscriptionsOf(entry) {
        const source = this._sources.get(entry.sourceId);
        if (source === undefined || typeof source.keyedSubscriptions !== "function") {
            return null;
        }
        return source.keyedSubscriptions(entry.rootNode);
    }
    readValue(entry, path, indexes) {
        const source = this._sources.get(entry.sourceId);
        if (source === undefined) {
            return undefined;
        }
        return source.read(entry.rootNode, path, indexes);
    }
    writeValue(entry, path, value, indexes) {
        const source = this._sources.get(entry.sourceId);
        if (source === undefined) {
            return;
        }
        source.write(entry.rootNode, path, value, indexes);
    }
    // --- internal ---
    _notify(kind) {
        for (const listener of this._changeListeners) {
            listener(kind);
        }
    }
    _refreshRosterOf(source) {
        const entries = [];
        const labelCounts = new Map();
        for (const summary of source.getStateElements()) {
            const base = rootLabelOf(summary.rootNode);
            const seen = (labelCounts.get(base) ?? 0) + 1;
            labelCounts.set(base, seen);
            entries.push({
                sourceId: source.id,
                label: seen === 1 ? base : `${base}#${seen}`,
                rootNode: summary.rootNode,
                summary,
            });
        }
        this._roster.set(source.id, entries);
    }
    /**
     * key の実測台帳から stateElement 区分の stat を探すか作る（ingest 用）。
     * payload の stateElement がオブジェクトでない（旧 payload / 直接生成 token）
     * ときは null 区分 = 全ツリー合算面に積む。
     */
    _statFor(map, key, stateElement) {
        let entries = map.get(key);
        if (entries === undefined) {
            entries = [];
            map.set(key, entries);
        }
        const element = typeof stateElement === "object" && stateElement !== null ? stateElement : null;
        for (const entry of entries) {
            if (element === null ? entry.stateElementRef === null : entry.stateElementRef?.deref() === element) {
                return entry;
            }
        }
        const created = {
            stateElementRef: element === null ? null : new WeakRef(element),
            count: 0,
            zeroSubscriberCount: 0,
        };
        entries.push(created);
        return created;
    }
    /**
     * key の実測を element のツリーへスコープして集計する（照会用）。
     * null 区分（ツリー識別の無い旧 payload）は常に合算に含める。GC 済みツリーの
     * 区分は遅延剪定（wiring 台帳の WeakRef pruning と同じ）。実測ゼロは undefined
     * （= 宣言だけあって一度も観測していない）に畳む。
     */
    _measuredFor(map, key, element) {
        const entries = map.get(key);
        if (entries === undefined) {
            return undefined;
        }
        let count = 0;
        let zeroSubscriberCount = 0;
        for (let i = entries.length - 1; i >= 0; i--) {
            const ref = entries[i].stateElementRef;
            if (ref !== null && ref.deref() === undefined) {
                entries.splice(i, 1);
                continue;
            }
            if (ref === null || ref.deref() === element) {
                count += entries[i].count;
                zeroSubscriberCount += entries[i].zeroSubscriberCount;
            }
        }
        if (entries.length === 0) {
            map.delete(key);
        }
        return count === 0 ? undefined : { count, zeroSubscriberCount };
    }
    _collectAlive(set) {
        const alive = [];
        for (const entry of set) {
            if (entry.bindingRef.deref() === undefined) {
                // GC 済み binding は遅延剪定（detach 漏れで DOM を残さないための WeakRef 側）
                set.delete(entry);
                continue;
            }
            alive.push(entry);
        }
        return alive;
    }
    _appendTimeline(entry) {
        const failure = isFailureKind(entry.kind);
        // ⏸ が止めるのは活動の記録。失敗は止めない（_failures の注記）
        if (this._paused && !failure) {
            return;
        }
        const full = {
            ...entry,
            seq: this._seq++,
            time: performance.now(),
        };
        if (failure) {
            this._failureCount++;
            this._pushBounded(this._failures, full);
        }
        if (!this._paused) {
            this._pushBounded(this._timeline, full);
        }
        this._notify("timeline");
    }
    _pushBounded(buffer, entry) {
        buffer.push(entry);
        const overflow = buffer.length - this._timelineCapacity;
        if (overflow > 0) {
            buffer.splice(0, overflow);
        }
    }
    _recordUnresolved(sourceId, event) {
        const key = pathKeyOf(event.path);
        // GC 済みツリーの報告はここで落とす（部品を作っては捨てるページで同じパスの報告が溜まらない）
        const records = (this._unresolved.get(key) ?? []).filter((record) => record.stateElementRef === null || record.stateElementRef.deref() !== undefined);
        const element = event.stateElement;
        records.push({
            sourceId,
            source: event.source,
            path: event.path,
            missingSegment: event.missingSegment,
            stateElementRef: typeof element === "object" && element !== null ? new WeakRef(element) : null,
        });
        this._unresolved.set(key, records);
    }
    _labelOf(address) {
        const indexes = address.listIndex?.indexes;
        const path = address.absolutePathInfo.pathInfo.path;
        return indexes !== undefined ? `${path}[${indexes.join(",")}]` : path;
    }
    _ingest(sourceId, event) {
        switch (event.type) {
            case "state:element-registered": {
                const source = this._sources.get(sourceId);
                if (source !== undefined) {
                    this._refreshRosterOf(source);
                    this._notify("roster");
                }
                this._appendTimeline({
                    sourceId,
                    kind: "element-registered",
                    label: rootLabelOf(event.rootNode),
                    detail: "",
                    subscriberCount: null,
                });
                return;
            }
            case "state:element-unregistered": {
                const source = this._sources.get(sourceId);
                if (source !== undefined) {
                    this._refreshRosterOf(source);
                    this._notify("roster");
                }
                this._appendTimeline({
                    sourceId,
                    kind: "element-unregistered",
                    label: rootLabelOf(event.rootNode),
                    detail: "",
                    subscriberCount: null,
                });
                return;
            }
            case "state:write": {
                const detail = event.hasOldValue
                    ? `${formatValue(event.value)} (was ${formatValue(event.oldValue)})`
                    : formatValue(event.value);
                this._appendTimeline({
                    sourceId,
                    kind: "write",
                    label: this._labelOf(event.absoluteAddress),
                    detail,
                    subscriberCount: null,
                });
                return;
            }
            case "state:update-batch": {
                const labels = [];
                let total = 0;
                for (const address of event.addresses) {
                    total++;
                    if (labels.length < 3) {
                        labels.push(this._labelOf(address));
                    }
                }
                if (total === 0) {
                    return;
                }
                // 値の変化の合図（State ペインの丸ごとの再読 — devtools-tag-design.md §10 G-U1）。
                // timeline の行より先に、一時停止中でも流す
                this._notify("values");
                const rest = total > labels.length ? `, …(${total})` : "";
                this._appendTimeline({
                    sourceId,
                    kind: "batch",
                    label: `${total} address${total === 1 ? "" : "es"}`,
                    detail: `${labels.join(", ")}${rest}`,
                    subscriberCount: null,
                });
                return;
            }
            case "state:binding-added": {
                const path = event.absoluteAddress.absolutePathInfo.pathInfo.path;
                const key = pathKeyOf(path);
                let set = this._wiringByPathKey.get(key);
                if (set === undefined) {
                    set = new Set();
                    this._wiringByPathKey.set(key, set);
                }
                const stateElement = event.absoluteAddress.absolutePathInfo.stateElement;
                const entry = {
                    sourceId,
                    path,
                    propName: event.binding.propName,
                    bindingType: event.binding.bindingType,
                    bindingRef: new WeakRef(event.binding),
                    stateElementRef: typeof stateElement === "object" && stateElement !== null
                        ? new WeakRef(stateElement)
                        : null,
                };
                set.add(entry);
                this._wiringEntryByBinding.set(event.binding, entry);
                // カバレッジの実測面（B2）: attach の観測を ever 台帳へ積む（remove では消さない）
                this._everAttachedKeys.add(attachKeyOf(path, event.binding.propName));
                this._notify("wiring");
                this._notify("coverage");
                return;
            }
            case "state:binding-removed": {
                const entry = this._wiringEntryByBinding.get(event.binding);
                if (entry === undefined) {
                    return;
                }
                this._wiringEntryByBinding.delete(event.binding);
                const key = pathKeyOf(entry.path);
                const set = this._wiringByPathKey.get(key);
                if (set !== undefined) {
                    set.delete(entry);
                    if (set.size === 0) {
                        this._wiringByPathKey.delete(key);
                    }
                }
                this._notify("wiring");
                return;
            }
            case "state:binding-cleared": {
                const path = event.absoluteAddress.absolutePathInfo.pathInfo.path;
                const key = pathKeyOf(path);
                if (this._wiringByPathKey.delete(key)) {
                    this._notify("wiring");
                }
                return;
            }
            case "state:token-emit": {
                // カバレッジの実測面: emit 回数と空撃ち回数を、発火元ツリー
                // （payload の stateElement — protocol v2 追補）別の区分に積む（§4）。
                // 識別の無い旧 payload は null 区分 = 全ツリー合算面へ。
                const stat = this._statFor(this._tokenEmitStats, tokenKeyOf(event.kind, event.tokenName), event.stateElement);
                stat.count += 1;
                if (event.subscriberCount === 0) {
                    stat.zeroSubscriberCount += 1;
                }
                this._notify("coverage");
                this._appendTimeline({
                    sourceId,
                    kind: event.kind,
                    label: event.tokenName,
                    detail: formatArgs(event.args),
                    subscriberCount: event.subscriberCount,
                });
                return;
            }
            case "state:watch-fired": {
                // timeline 行にはしない（発火は高頻度になりうる活動でありカバレッジが受け皿）。
                // 発火元ツリー（payload の stateElement — protocol v2 追補）別に数える。
                this._statFor(this._watchFiredStats, pathKeyOf(event.path), event.stateElement).count += 1;
                this._notify("coverage");
                return;
            }
            case "state:watch-error": {
                // ランタイム側は例外を握って drain を守るため、ここに出ないと失敗が
                // どこにも現れない（console を見ていない限り）。phase を detail の先頭に
                // 置くのは、getter の評価失敗とハンドラの失敗で直し方が違うため。
                this._appendTimeline({
                    sourceId,
                    kind: "watch-error",
                    label: event.path,
                    detail: `${event.phase}: ${formatError(event.error)}`,
                    subscriberCount: null,
                });
                return;
            }
            case "state:watch-chain-limit": {
                this._appendTimeline({
                    sourceId,
                    kind: "watch-chain-limit",
                    // 打ち切りはバッチ単位（複数ツリーのアドレスが載りうる）— 行の主語は深さ上限
                    label: `depth > ${event.maxDepth}`,
                    detail: event.paths.join(", "),
                    subscriberCount: null,
                });
                return;
            }
            case "state:render-chain-limit": {
                // 描画の循環（#338）。watch-chain-limit と同じくバッチ単位の打ち切りなので同じ形で並べる
                this._appendTimeline({
                    sourceId,
                    kind: "render-chain-limit",
                    label: `depth > ${event.maxDepth}`,
                    detail: event.paths.join(", "),
                    subscriberCount: null,
                });
                return;
            }
            case "state:path-unresolved": {
                // ランタイムは warn で続行する（既存ページを止めないため）。lint を
                // 走らせていない相手には、ここが「配線が死んでいる」唯一の可視面になる。
                // timeline の行とは別に台帳へ積み、Wiring ペイン（pick）の行に印を付ける
                // （ledger-repair: pick が `textContent ← rows.*.amountLabl` を印なしで並べた）。
                this._recordUnresolved(sourceId, event);
                this._notify("wiring");
                this._appendTimeline({
                    sourceId,
                    kind: "path-unresolved",
                    label: event.path,
                    detail: `${event.source}: "${event.missingSegment}" is not declared`,
                    subscriberCount: null,
                });
                return;
            }
            case "state:binding-apply-error": {
                // 隔離された適用失敗。bindingType を detail 先頭に置くのは、構造
                // （for / if）の失敗と値の失敗で影響範囲が違うため。
                this._appendTimeline({
                    sourceId,
                    kind: "binding-apply-error",
                    label: event.path,
                    detail: `${event.bindingType}: ${formatError(event.error)}`,
                    subscriberCount: null,
                });
                return;
            }
            case "propagation:suppressed": {
                // two-way エコーの辺単位抑止（主語は node + member — パスではない）
                this._appendTimeline({
                    sourceId,
                    kind: "propagation-suppressed",
                    label: event.member,
                    detail: `${event.reason} (tx ${event.transactionId}, edge ${event.edgeId})`,
                    subscriberCount: null,
                });
                return;
            }
            case "propagation:coalesced": {
                this._appendTimeline({
                    sourceId,
                    kind: "propagation-coalesced",
                    label: this._labelOf(event.absoluteAddress),
                    detail: `tx ${event.droppedTransactionId} dropped (winner tx ${event.winnerTransactionId})`,
                    subscriberCount: null,
                });
                return;
            }
            case "propagation:hop-limit": {
                this._appendTimeline({
                    sourceId,
                    kind: "propagation-hop-limit",
                    label: this._labelOf(event.absoluteAddress),
                    detail: `hop ${event.hop} (tx ${event.transactionId})`,
                    subscriberCount: null,
                });
                return;
            }
            case "contract:drift": {
                // sidecar と live wcBindable の乖離。live が正本（wcstack-manifest-schema.md）。
                // sidecarEvent / liveEvent は型上 optional（reason と結合されていない構造的
                // 型付け）のため、欠落 payload でも "undefined" を表示しない防御を入れる。
                const memberPart = event.member !== undefined ? `: ${event.member}` : "";
                const eventPart = event.reason === "event-mismatch"
                    ? ` (sidecar ${event.sidecarEvent ?? "?"} / live ${event.liveEvent ?? "?"})`
                    : "";
                this._appendTimeline({
                    sourceId,
                    kind: "contract-drift",
                    label: event.tag,
                    detail: `${event.reason}${memberPart}${eventPart}`,
                    subscriberCount: null,
                });
                return;
            }
            case "contract:manifest-read":
            case "contract:unsupported-extension": {
                // 情報イベント。contract analyzer の戻り値 API から取得でき、timeline は
                // 活動ログに絞る（static-wiring-dx-design.md §6 の行 4 種）。union に
                // 載せることで「型に無いイベントを黙って捨てる」状態だけを解消する。
                return;
            }
        }
    }
}

/**
 * core/declaredScan.ts
 *
 * 遅延アタッチ時の declared ビュー（protocol §6）。
 *
 * binding 台帳はフック接続前の分を復元できないため、DOM に残っている
 * `data-wcs` 属性と `<!--wcs-*: -->` コメントを再スキャンして
 * 「宣言レベルの配線ビュー」を組む。ライブ台帳と違い binding 実体・
 * 接続状態は分からない（UI では "declared" バッジで区別する）。
 *
 * パースは表示目的の簡易版（`prop[#mod]: path[|filters]` を
 * `;` 区切りで分解するだけ）。正確なセマンティクスの正本は
 * @wcstack/state の bindTextParser であり、ここでは追随しない。
 */
const DEFAULT_BIND_ATTRIBUTE = "data-wcs";
const COMMENT_PREFIXES = ["wcs-text", "wcs-for", "wcs-if", "wcs-elseif", "wcs-else"];
function parseEntry(element, raw, origin) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
        return null;
    }
    const colon = trimmed.indexOf(":");
    if (colon < 0) {
        return null;
    }
    const propName = trimmed.slice(0, colon).trim();
    const rhs = trimmed.slice(colon + 1).trim();
    if (propName.length === 0 || rhs.length === 0) {
        return null;
    }
    const [pathPart, ...filterParts] = rhs.split("|").map((part) => part.trim());
    // v2: `@name` セレクタは撤去済み（ランタイムは parse error にする）。
    // 簡易パーサはパスをそのまま流す — 壊れた宣言の可視化はランタイム側の役目。
    const path = pathPart;
    return {
        element,
        propName,
        path,
        filters: filterParts.filter((part) => part.length > 0),
        origin,
        raw: trimmed,
    };
}
/**
 * rootNode 配下の宣言配線を列挙する。
 * @param root 走査起点（Document / ShadowRoot / Element）
 * @param bindAttributeName バインド属性名（既定 data-wcs。setConfig で変えたページ用）
 */
function scanDeclaredBindings(root, bindAttributeName = DEFAULT_BIND_ATTRIBUTE) {
    const result = [];
    // data-wcs 属性（template の for/if 宣言もこの属性に載る）
    for (const element of root.querySelectorAll(`[${bindAttributeName}]`)) {
        // querySelectorAll の一致条件上、属性は必ず存在する
        const raw = element.getAttribute(bindAttributeName);
        for (const part of raw.split(";")) {
            const entry = parseEntry(element, part, "attribute");
            if (entry !== null) {
                result.push(entry);
            }
        }
    }
    // <!--wcs-text: path--> 等のコメントノード（mustache 展開後の姿）
    const document = root.ownerDocument ?? root;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    let comment = walker.nextNode();
    while (comment !== null) {
        // コメントノードの textContent は常に文字列
        const text = comment.textContent.trim();
        const prefix = COMMENT_PREFIXES.find((candidate) => text === candidate || text.startsWith(candidate + ":"));
        if (prefix !== undefined) {
            const parentElement = comment.parentNode instanceof Element ? comment.parentNode : null;
            if (parentElement !== null) {
                const body = text === prefix ? "" : text.slice(prefix.length + 1).trim();
                if (body.length > 0) {
                    const propName = prefix === "wcs-text" ? "textContent" : prefix.slice("wcs-".length);
                    // propName / body とも非空のため parseEntry は必ず成功する
                    result.push(parseEntry(parentElement, `${propName}: ${body}`, "comment"));
                }
            }
        }
        comment = walker.nextNode();
    }
    return result;
}

/**
 * shell/WcsDevtools.ts
 *
 * `<wcs-devtools>` — ページ内オーバーレイ DevTools 本体（devtools-tag-design.md）。
 *
 * - ShadowRoot 内で完結（ページの CSS/DOM を変更しない）
 * - ハイライトはページ要素の style/class を触らず、fixed 配置の
 *   オーバーレイ枠で描く（devtools-tag-design.md §2）
 * - UI レンダリングは vanilla DOM（記録済み決定: inspected ランタイムの
 *   updater キューに devtools 描画負荷を混ぜない = 観測者効果の排除。
 *   wcs-state ドッグフーディングは Phase 2 で再評価）
 * - 描画は Core の change 通知を rAF で 1 回に合流（イベント毎 DOM 追加禁止、
 *   devtools-tag-design.md §3.3）
 */
const STYLE_TEXT = /* css */ `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  inset: auto 0 0 auto;
}
* { box-sizing: border-box; }
.badge {
  position: fixed;
  right: 12px;
  bottom: 12px;
  width: 40px;
  height: 40px;
  border-radius: 20px;
  border: 1px solid #2b4f78;
  background: #10263f;
  color: #9fd0ff;
  font-weight: 700;
  cursor: pointer;
}
/* Failures since the panel started observing (or since 🗑): a red count on the badge's corner.
   With none the badge stays as it always was. */
.badge.has-failures { border-color: #c0563f; }
.badge-count {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 9px;
  background: #c0392b;
  color: #fff;
  font-size: 10px;
  line-height: 18px;
  text-align: center;
}
.badge-count[hidden] { display: none; }
.panel {
  position: fixed;
  display: flex;
  flex-direction: column;
  background: #0d1b2a;
  color: #d7e3f4;
  border: 1px solid #2b4f78;
  box-shadow: 0 0 24px rgba(0,0,0,.5);
}
.panel.dock-bottom { left: 0; right: 0; bottom: 0; height: 45vh; }
.panel.dock-right { top: 0; right: 0; bottom: 0; width: 420px; }
.panel[hidden] { display: none; }
header {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 6px 8px;
  border-bottom: 1px solid #2b4f78;
  background: #10263f;
}
/* The header never grows wider than the panel: the title and the middle group shrink (the
   group scrolls sideways when even that is not enough), so dock and × always stay in view —
   the right dock is only 420px wide. */
header .title {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
  color: #9fd0ff;
  margin-right: 4px;
}
header .tools {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  gap: 6px;
  align-items: center;
  overflow-x: auto;
}
header .tools select { flex: 0 1 auto; min-width: 6em; text-overflow: ellipsis; }
header .tools button, header > button { flex: none; white-space: nowrap; }
header select, header button {
  font: inherit;
  background: #16324f;
  color: #d7e3f4;
  border: 1px solid #2b4f78;
  border-radius: 4px;
  padding: 2px 8px;
  cursor: pointer;
}
header button[aria-pressed="true"] { background: #2b5d8f; }
/* The failure count, which also toggles the timeline to failures only. Dim with none, red with some. */
header > button.failures { opacity: .7; }
header > button.failures.has-failures { opacity: 1; background: #6a3326; color: #ffb3a0; border-color: #a0503a; }
header > button.failures[aria-pressed="true"] { box-shadow: inset 0 0 0 1px #ffb3a0; }
.panes { display: flex; flex: 1; min-height: 0; }
.pane { flex: 1; min-width: 0; overflow: auto; padding: 6px 8px; border-right: 1px solid #1d3a5c; }
.pane:last-child { border-right: none; }
.pane h3 {
  margin: 0 0 6px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: .08em;
  color: #7ba7d4;
}
.tree-row { display: flex; gap: 6px; padding: 1px 0; align-items: baseline; white-space: nowrap; }
.tree-row .toggle { width: 14px; cursor: pointer; color: #7ba7d4; user-select: none; }
.tree-row .key { color: #9fd0ff; cursor: pointer; }
.tree-row .value { color: #ffd9a0; overflow: hidden; text-overflow: ellipsis; }
.tree-row .value.editable { cursor: pointer; }
.tree-row input { font: inherit; background: #16324f; color: #ffd9a0; border: 1px solid #2b4f78; }
.badge-tag {
  display: inline-block;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 10px;
  background: #26456a;
  color: #a8c6e8;
}
.badge-tag.warn { background: #6a3326; color: #ffb3a0; }
.badge-tag.declared { background: #4a4426; color: #efe3a0; }
.wiring-row, .timeline-row { padding: 1px 0; white-space: nowrap; }
.wiring-row .prop { color: #b7f0c0; }
.wiring-row .path { color: #9fd0ff; }
.timeline-row .t { color: #6f88a3; }
.timeline-row .label { color: #9fd0ff; }
.timeline-row .detail { color: #ffd9a0; }
.timeline-row .kind { display: inline-block; min-width: 52px; text-align: center; }
.empty { color: #6f88a3; font-style: italic; padding: 4px 0; }
.notice { color: #efe3a0; padding: 2px 0 6px; }
.notice button { font: inherit; margin-left: 6px; cursor: pointer; }
.wiring-row .detail { color: #6f88a3; }
.overlays-heading { margin-top: 10px; }
.overlay-row { padding: 1px 0; white-space: nowrap; }
.overlay-row .prop { color: #b7f0c0; }
.overlay-row .path { color: #9fd0ff; }
.overlay-row .detail { color: #6f88a3; }
.keyed-row { padding: 1px 0; white-space: nowrap; }
.keyed-row .path { color: #9fd0ff; }
.keyed-row .detail { color: #6f88a3; }
.wiring-tabs { padding: 0 0 4px; }
.wiring-tabs button { font: inherit; cursor: pointer; margin-right: 4px; opacity: 0.6; }
.wiring-tabs button.active { opacity: 1; font-weight: bold; }
.hl-box {
  position: fixed;
  pointer-events: none;
  border: 1px solid #58c2ff;
  background: rgba(88,194,255,.18);
}
`;
/** タイムラインの DOM 描画上限（buffer とは別。§3.3 のバースト圧縮の一部） */
const TIMELINE_RENDER_LIMIT = 200;
/** リスト展開の 1 階層あたり表示件数上限 */
const LIST_CHILD_LIMIT = 20;
function nodeKeyOf(ref) {
    return `${ref.path}#${ref.indexes.join(",")}`;
}
function isExpandable(value) {
    if (Array.isArray(value)) {
        return true;
    }
    if (value === null || typeof value !== "object") {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
function coerceInput(text) {
    const trimmed = text.trim();
    try {
        return JSON.parse(trimmed);
    }
    catch {
        return text;
    }
}
class WcsDevtools extends HTMLElement {
    static get observedAttributes() {
        return ["open", "dock", "hotkey"];
    }
    _core = null;
    _removeCoreListener = null;
    _panel = null;
    _badge = null;
    _stateSelect = null;
    _paneElements = {};
    /** Wiring ペインの表示モード（配線一覧 / カバレッジ突合）。 */
    _wiringView = "wiring";
    /** Timeline ペインを失敗の行（isFailureKind）だけに絞っているか。 */
    _failuresOnly = false;
    /** バッジ右上の失敗の数（無ければ hidden）。 */
    _badgeCount = null;
    /** ヘッダーの失敗の数（押すと失敗だけの表示に切り替わる）。 */
    _failuresButton = null;
    _timelineHeading = null;
    _highlightLayer = null;
    _dirtyPanes = new Set();
    _renderScheduled = false;
    _selectedRosterKey = null;
    _selectedPath = null;
    _pickedNode = null;
    _pickMode = false;
    _expanded = new Set();
    _hotkeyHandler = null;
    _pickHandler = null;
    /** State ペインで開いているインライン編集の入力欄（無ければ null）。 */
    _editInput = null;
    /** State ペインの中でポインタが押されている間 true（離すまで再描画を待つ）。 */
    _statePointerDown = false;
    get core() {
        return this._core;
    }
    connectedCallback() {
        // SSR では不活性（protocol 原則 6）
        if (document.documentElement.hasAttribute("data-wcs-server")) {
            return;
        }
        if (this.shadowRoot === null) {
            this._buildShadow();
        }
        const capacity = Number(this.getAttribute("buffer") ?? "");
        this._core = new DevtoolsCore({
            timelineCapacity: Number.isFinite(capacity) && capacity > 0 ? capacity : undefined,
        });
        this._removeCoreListener = this._core.onChange((kind) => {
            if (kind === "roster" || kind === "sources") {
                this._markDirty("state");
                this._markDirty("wiring");
            }
            else if (kind === "wiring") {
                this._markDirty("wiring");
            }
            else if (kind === "coverage") {
                // カバレッジは Wiring ペインのタブとして描画される
                if (this._wiringView === "coverage") {
                    this._markDirty("wiring");
                }
            }
            else if (kind === "values") {
                // 値が変わった: State ペインを丸ごと読み直す（devtools-tag-design.md §10 G-U1）。
                // 閉じている間は読まない — 開いたときに _applyOpen が描き直す
                if (this.open) {
                    this._markDirty("state");
                }
            }
            else {
                this._markDirty("timeline");
            }
        });
        this._core.connect();
        this._applyDock();
        this._applyOpen();
        this._installHotkey();
        this._markDirty("state");
        this._markDirty("wiring");
        this._markDirty("timeline");
    }
    disconnectedCallback() {
        this._removeCoreListener?.();
        this._removeCoreListener = null;
        this._core?.disconnect();
        this._core = null;
        this._uninstallHotkey();
        this._exitPickMode();
    }
    attributeChangedCallback(name) {
        if (this.shadowRoot === null) {
            return;
        }
        if (name === "open") {
            this._applyOpen();
        }
        else if (name === "dock") {
            this._applyDock();
        }
        else if (name === "hotkey") {
            this._uninstallHotkey();
            this._installHotkey();
        }
    }
    /** テスト用: rAF を待たずに保留中の描画を実行する */
    __flushRenderForTest() {
        this._renderDirty();
    }
    // --- shadow construction ---
    _buildShadow() {
        const shadow = this.attachShadow({ mode: "open" });
        const style = document.createElement("style");
        style.textContent = STYLE_TEXT;
        shadow.append(style);
        const badge = document.createElement("button");
        badge.className = "badge";
        badge.title = "wcstack DevTools";
        badge.textContent = "WCS";
        const badgeCount = document.createElement("span");
        badgeCount.className = "badge-count";
        badgeCount.hidden = true;
        badge.append(badgeCount);
        badge.addEventListener("click", () => this.toggle());
        shadow.append(badge);
        this._badge = badge;
        this._badgeCount = badgeCount;
        const panel = document.createElement("div");
        panel.className = "panel dock-bottom";
        panel.hidden = true;
        const header = document.createElement("header");
        const title = document.createElement("span");
        title.className = "title";
        title.textContent = "wcstack devtools";
        header.append(title);
        // 失敗の数。tools の外に置くのは、右ドック（420px）で tools が横スクロールに縮んでも
        // 見えているため。押すと Timeline が失敗の行だけになる（もう一度押すと戻る）
        const failuresButton = this._headerButton(header, "0 failures", "show only failures in the timeline");
        failuresButton.classList.add("failures");
        failuresButton.dataset["role"] = "failures";
        failuresButton.addEventListener("click", () => {
            this._failuresOnly = !this._failuresOnly;
            failuresButton.setAttribute("aria-pressed", String(this._failuresOnly));
            this._markDirty("timeline");
        });
        this._failuresButton = failuresButton;
        // 中間のグループ（ツリー選択・pick・⏸・🗑）。幅が足りないときはここが縮んで横に
        // スクロールし、dock と × はヘッダーの右端に残る
        const tools = document.createElement("div");
        tools.className = "tools";
        header.append(tools);
        const stateSelect = document.createElement("select");
        stateSelect.title = "state element";
        stateSelect.addEventListener("change", () => {
            this._selectedRosterKey = stateSelect.value || null;
            this._selectedPath = null;
            this._expanded.clear();
            this._markDirty("state");
            this._markDirty("wiring");
        });
        tools.append(stateSelect);
        this._stateSelect = stateSelect;
        const pickButton = this._headerButton(tools, "⌖ pick", "pick a page element");
        pickButton.addEventListener("click", () => {
            if (this._pickMode) {
                this._exitPickMode();
            }
            else {
                this._enterPickMode();
            }
            pickButton.setAttribute("aria-pressed", String(this._pickMode));
        });
        pickButton.dataset["role"] = "pick";
        const pauseButton = this._headerButton(tools, "⏸", "pause timeline");
        pauseButton.addEventListener("click", () => {
            const core = this._core;
            if (core === null) {
                return;
            }
            core.paused = !core.paused;
            pauseButton.setAttribute("aria-pressed", String(core.paused));
        });
        pauseButton.dataset["role"] = "pause";
        const clearButton = this._headerButton(tools, "🗑", "clear timeline");
        clearButton.addEventListener("click", () => {
            this._core?.clearTimeline();
        });
        clearButton.dataset["role"] = "clear";
        const dockButton = this._headerButton(header, "dock", "toggle dock position");
        dockButton.addEventListener("click", () => {
            const next = (this.getAttribute("dock") ?? "bottom") === "bottom" ? "right" : "bottom";
            this.setAttribute("dock", next);
        });
        dockButton.dataset["role"] = "dock";
        const closeButton = this._headerButton(header, "×", "close");
        closeButton.addEventListener("click", () => this.toggle(false));
        closeButton.dataset["role"] = "close";
        panel.append(header);
        const panes = document.createElement("div");
        panes.className = "panes";
        for (const [name, heading] of [
            ["state", "State"],
            ["wiring", "Wiring"],
            ["timeline", "Timeline"],
        ]) {
            const pane = document.createElement("section");
            pane.className = `pane pane-${name}`;
            const h3 = document.createElement("h3");
            h3.textContent = heading;
            const body = document.createElement("div");
            body.className = "pane-body";
            pane.append(h3, body);
            panes.append(pane);
            this._paneElements[name] = body;
            if (name === "timeline") {
                this._timelineHeading = h3;
            }
        }
        // 押している間に State ペインを描き直すと、押した行が消えてクリックが成立しない
        // （値が毎フレーム変わるページ）。離すまで待つ
        this._paneElements["state"].parentElement.addEventListener("pointerdown", () => {
            this._holdStateWhilePressed();
        });
        panel.append(panes);
        shadow.append(panel);
        this._panel = panel;
        const highlightLayer = document.createElement("div");
        highlightLayer.className = "hl-layer";
        shadow.append(highlightLayer);
        this._highlightLayer = highlightLayer;
    }
    _headerButton(container, label, title) {
        const button = document.createElement("button");
        button.textContent = label;
        button.title = title;
        button.setAttribute("aria-pressed", "false");
        container.append(button);
        return button;
    }
    // --- open/close/dock/hotkey ---
    get open() {
        return this.hasAttribute("open");
    }
    toggle(force) {
        const next = force ?? !this.open;
        if (next) {
            this.setAttribute("open", "");
        }
        else {
            this.removeAttribute("open");
        }
    }
    _applyOpen() {
        // shadowRoot 構築後にしか呼ばれない（attributeChangedCallback 側でガード済み）
        this._panel.hidden = !this.open;
        this._badge.hidden = this.open;
        if (this.open) {
            this._markDirty("state");
            this._markDirty("wiring");
            this._markDirty("timeline");
        }
    }
    _applyDock() {
        // shadowRoot 構築後にしか呼ばれない（attributeChangedCallback 側でガード済み）
        const dock = this.getAttribute("dock") === "right" ? "right" : "bottom";
        this._panel.classList.toggle("dock-right", dock === "right");
        this._panel.classList.toggle("dock-bottom", dock === "bottom");
    }
    _installHotkey() {
        const spec = this.getAttribute("hotkey") ?? "Alt+Shift+D";
        if (spec === "none") {
            return;
        }
        const parts = spec.split("+").map((part) => part.trim().toLowerCase());
        const key = parts[parts.length - 1];
        const alt = parts.includes("alt");
        const shift = parts.includes("shift");
        const ctrl = parts.includes("ctrl");
        const meta = parts.includes("meta");
        this._hotkeyHandler = (event) => {
            if (event.key.toLowerCase() === key &&
                event.altKey === alt &&
                event.shiftKey === shift &&
                event.ctrlKey === ctrl &&
                event.metaKey === meta) {
                event.preventDefault();
                this.toggle();
            }
        };
        window.addEventListener("keydown", this._hotkeyHandler);
    }
    _uninstallHotkey() {
        if (this._hotkeyHandler !== null) {
            window.removeEventListener("keydown", this._hotkeyHandler);
            this._hotkeyHandler = null;
        }
    }
    // --- pick mode ---
    _enterPickMode() {
        // 呼び出し元（pick ボタン）が toggle 済みのため、ここでは常に開始でよい
        this._pickMode = true;
        // click を capture で奪う（誤操作防止、devtools-tag-design.md G-U2 の既定側）
        this._pickHandler = (event) => {
            const target = event.target;
            // devtools 自身（実ブラウザでは retarget されて host、shadow 非 retarget 環境では
            // shadow 内ノード）は pick 対象外
            if (target.getRootNode() === this.shadowRoot || target === this) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            this._pickedNode = target;
            this._selectedPath = null;
            this._exitPickMode();
            this._markDirty("wiring");
        };
        document.addEventListener("click", this._pickHandler, { capture: true });
    }
    _exitPickMode() {
        if (this._pickHandler !== null) {
            document.removeEventListener("click", this._pickHandler, { capture: true });
            this._pickHandler = null;
        }
        this._pickMode = false;
        const pickButton = this.shadowRoot?.querySelector('button[data-role="pick"]');
        pickButton?.setAttribute("aria-pressed", "false");
    }
    // --- rendering ---
    _markDirty(pane) {
        this._dirtyPanes.add(pane);
        if (this._renderScheduled) {
            return;
        }
        this._renderScheduled = true;
        requestAnimationFrame(() => {
            this._renderDirty();
        });
    }
    _renderDirty() {
        this._renderScheduled = false;
        if (this._core === null || this.shadowRoot === null) {
            this._dirtyPanes.clear();
            return;
        }
        const dirty = this._dirtyPanes;
        this._dirtyPanes = new Set();
        if (dirty.has("state")) {
            if (this._stateHeld()) {
                // 編集中・押下中は今の DOM のまま。印だけ残し、終わったときに描く（_releaseState）
                this._dirtyPanes.add("state");
            }
            else {
                this._renderStatePane();
            }
        }
        if (dirty.has("wiring")) {
            this._renderWiringPane();
        }
        if (dirty.has("timeline")) {
            // 数はパネルが閉じていても描く — 閉じたバッジに出すのが目的
            this._renderFailureCount();
            this._renderTimelinePane();
        }
    }
    /**
     * State ペインの描き直しを待つべきか: インライン編集の入力欄にフォーカスがあるか、
     * ペインの中でポインタが押されている。描き直すと入力欄（打ちかけの値）や押した行が消える。
     * フォーカスで見るのは、パネルを閉じる・ノードを外すなど blur の来ない抜け方でも
     * 待ち続けないため。
     */
    _stateHeld() {
        if (this._statePointerDown) {
            return true;
        }
        // 外れた（描き直しで消えた）入力欄はフォーカスを持てないので、これだけで足りる
        return this._editInput !== null && this.shadowRoot.activeElement === this._editInput;
    }
    /** 待たせていた State ペインの描き直しを流す（保留が無ければ何もしない）。 */
    _releaseState() {
        if (this._dirtyPanes.has("state")) {
            this._markDirty("state");
        }
    }
    _holdStateWhilePressed() {
        this._statePointerDown = true;
        // 離した場所はペインの外かもしれない（ドラッグ）。window で受けて、受けたら外す
        const release = () => {
            window.removeEventListener("pointerup", release, true);
            window.removeEventListener("pointercancel", release, true);
            this._statePointerDown = false;
            this._releaseState();
        };
        window.addEventListener("pointerup", release, true);
        window.addEventListener("pointercancel", release, true);
    }
    _rosterKey(entry) {
        return `${entry.sourceId}:${entry.label}`;
    }
    _selectedRoster() {
        const core = this._core;
        const roster = core.getRoster();
        if (roster.length === 0) {
            return null;
        }
        const found = roster.find((entry) => this._rosterKey(entry) === this._selectedRosterKey);
        return found ?? roster[0];
    }
    _renderStatePane() {
        // 描き直しで今の入力欄は消える（編集中ならここへは来ない — _stateHeld）
        this._editInput = null;
        const body = this._paneElements["state"];
        // スクロール位置は描き直しの前後で保つ。中身を空にした瞬間にレイアウトが走ると
        // （値の読み出しがページの getter を通る）スクロールが 0 に詰められうる
        const scroller = body.parentElement;
        const scrollTop = scroller.scrollTop;
        this._renderStateBody(body);
        scroller.scrollTop = scrollTop;
    }
    _renderStateBody(body) {
        const core = this._core;
        const select = this._stateSelect;
        const roster = core.getRoster();
        const selected = this._selectedRoster();
        select.replaceChildren(...roster.map((entry) => {
            const option = document.createElement("option");
            option.value = this._rosterKey(entry);
            option.textContent = `${entry.label} (${entry.sourceId.slice(0, 12)})`;
            option.selected = selected !== null && this._rosterKey(entry) === this._rosterKey(selected);
            return option;
        }));
        body.replaceChildren();
        if (selected === null) {
            body.append(this._emptyRow("no <wcs-state> elements observed"));
            return;
        }
        this._selectedRosterKey = this._rosterKey(selected);
        const keys = core.keysOf(selected);
        if (keys.length === 0) {
            body.append(this._emptyRow("no readable keys (runtime without keys() API?)"));
            // keys が読めないランタイムでも overlays は独立に読める可能性があるため出す
            this._renderOverlaysSection(body, selected);
            this._renderKeyedSection(body, selected);
            return;
        }
        for (const key of keys) {
            this._renderTreeNode(body, selected, { path: key, indexes: [] }, key, 0);
        }
        this._renderOverlaysSection(body, selected);
        this._renderKeyedSection(body, selected);
    }
    /**
     * 選択ツリーの鍵付き購読セクション（keyedSubscriptions — protocol v2 追補・要件 D17）。
     * `$eq` / `$eqPath` / `$eqIndex` の購読は依存グラフの動的な変化で、上の状態ツリーにも
     * Wiring の台帳にも現れない。path ごとに購読の数と最後の値を出し、getter 由来の path で
     * 追跡付きの読みに落ちたもの（変わるたびに読む getter が全部再評価される）を warn で目立たせる。
     * 未提供の旧ランタイム（null）と `$eq` 系が一度も評価されていないツリー（空配列）では出さない。
     * pull の時機は Overlays と同じく State ペインの再描画に乗る。
     */
    _renderKeyedSection(body, entry) {
        const summaries = this._core.keyedSubscriptionsOf(entry);
        if (summaries === null || summaries.length === 0) {
            return;
        }
        const heading = document.createElement("h3");
        heading.className = "overlays-heading";
        heading.textContent = `Keyed selection (${summaries.length} path${summaries.length === 1 ? "" : "s"})`;
        body.append(heading);
        for (const summary of summaries) {
            body.append(this._keyedRow(summary));
        }
    }
    /** 鍵付き購読 1 path の描画（path・購読の数・最後の値、または追跡付きへの落ち）。 */
    _keyedRow(summary) {
        const row = document.createElement("div");
        row.className = "keyed-row";
        const path = document.createElement("span");
        path.className = "path";
        path.textContent = summary.path;
        row.append(path);
        if (summary.tracked) {
            const badge = document.createElement("span");
            badge.className = "badge-tag warn";
            badge.textContent = "tracked";
            badge.title = "the path is a getter or under one, so $eq cannot subscribe by key: every getter that reads it re-evaluates when it changes";
            row.append(document.createTextNode(" "), badge);
        }
        const details = [];
        // 空になった鍵は台帳から消えるので、鍵があれば行もある
        if (summary.rows > 0) {
            details.push(`rows ${summary.rows} · keys ${summary.keys}`);
        }
        if (summary.lists > 0) {
            details.push(`list watchers ${summary.lists}`);
        }
        if (!summary.tracked) {
            details.push(`last ${formatValue(summary.lastValue, 1)}`);
        }
        const detail = document.createElement("span");
        detail.className = "detail";
        detail.textContent = details.length > 0 ? ` ${details.join(" · ")}` : "";
        row.append(detail);
        return row;
    }
    /**
     * 選択ツリーのマウント記録セクション（overlays — protocol v2・D20 の可視化）。
     * マウントの私有キー・getter はオーバーレイ専用アドレス空間（マーカー `#m<id>`）に
     * 住み、上の状態ツリー（keys/read）には現れないため、ここが唯一の可視面。
     * overlays 未提供の旧ランタイム（null）ではセクションごと出さない（後方互換）。
     * マウント無し（空配列）も見出しだけ残さない。pull は State ペインの再描画
     * （roster / sources 変更・ツリー切替）にそのまま乗る — 専用 polling は足さない
     * （観測者効果の排除、devtools-tag-design.md の rAF 合流と同じ姿勢）。
     */
    _renderOverlaysSection(body, entry) {
        const overlays = this._core.overlaysOf(entry);
        if (overlays === null || overlays.length === 0) {
            return;
        }
        const heading = document.createElement("h3");
        heading.className = "overlays-heading";
        heading.textContent = `Overlays (${overlays.length} mount${overlays.length === 1 ? "" : "s"})`;
        body.append(heading);
        for (const overlay of overlays) {
            body.append(this._overlayRow(overlay));
        }
    }
    /** マウント記録 1 件の描画（マーカー・コンポーネント・マウント表・私有面）。 */
    _overlayRow(overlay) {
        const row = document.createElement("div");
        row.className = "overlay-row";
        const marker = document.createElement("span");
        marker.className = "badge-tag";
        marker.textContent = overlay.marker;
        const tag = document.createElement("span");
        tag.className = "prop";
        tag.textContent = `<${overlay.componentTag}>`;
        const prop = document.createElement("span");
        prop.className = "path";
        // stateProp はホスト側の `state[.sub]:` 宣言の書き手語彙
        prop.textContent = overlay.stateProp;
        row.append(marker, document.createTextNode(" "), tag, document.createTextNode(" "), prop);
        const details = [];
        for (const entry of overlay.mountTable) {
            // 内側接頭辞が空 = ルートエントリ。外側パスへの対応で読ませる
            details.push(`${entry.inner === "" ? "(root)" : entry.inner} → ${entry.outer}`);
        }
        if (overlay.delta > 0) {
            details.push(`Δ${overlay.delta}`);
        }
        if (overlay.privateKeys.length > 0) {
            details.push(`private: ${overlay.privateKeys.join(", ")}`);
        }
        // 公開 getter の公開パス。オーバーレイ export より前の v2 ランタイムは
        // フィールドを持たないので `?? []` で受ける（protocol §3）
        const exports = overlay.exports ?? [];
        if (exports.length > 0) {
            details.push(`exports: ${exports.join(", ")}`);
        }
        if (overlay.getterKeys.length > 0) {
            details.push(`getters: ${overlay.getterKeys.join(", ")}`);
        }
        if (details.length > 0) {
            const detail = document.createElement("span");
            detail.className = "detail";
            detail.textContent = ` ${details.join(" · ")}`;
            row.append(detail);
        }
        return row;
    }
    _renderTreeNode(container, entry, ref, label, depth) {
        const core = this._core;
        let value;
        let readable = true;
        try {
            value = core.readValue(entry, ref.path, ref.indexes);
        }
        catch {
            readable = false;
        }
        const row = document.createElement("div");
        row.className = "tree-row";
        row.style.paddingLeft = `${depth * 14}px`;
        const expandable = readable && isExpandable(value);
        const key = nodeKeyOf(ref);
        const expanded = expandable && this._expanded.has(key);
        const toggle = document.createElement("span");
        toggle.className = "toggle";
        toggle.textContent = expandable ? (expanded ? "▾" : "▸") : "";
        if (expandable) {
            toggle.addEventListener("click", () => {
                if (this._expanded.has(key)) {
                    this._expanded.delete(key);
                }
                else {
                    this._expanded.add(key);
                }
                this._markDirty("state");
            });
        }
        row.append(toggle);
        const keySpan = document.createElement("span");
        keySpan.className = "key";
        keySpan.textContent = `${label}:`;
        keySpan.title = ref.path;
        keySpan.addEventListener("click", () => {
            this._selectedPath = ref.path;
            this._pickedNode = null;
            this._markDirty("wiring");
            this._highlightPath(entry, ref.path);
        });
        row.append(keySpan);
        const valueSpan = document.createElement("span");
        valueSpan.className = "value";
        if (!readable) {
            valueSpan.textContent = "(unreadable getter)";
        }
        else {
            valueSpan.textContent = formatValue(value, 1);
            const editable = value === null || typeof value !== "object";
            if (editable && typeof value !== "function") {
                valueSpan.classList.add("editable");
                valueSpan.title = "click to edit";
                valueSpan.addEventListener("click", () => {
                    this._beginEdit(row, valueSpan, entry, ref, value);
                });
            }
        }
        row.append(valueSpan);
        container.append(row);
        if (expanded) {
            if (Array.isArray(value)) {
                const limit = Math.min(value.length, LIST_CHILD_LIMIT);
                for (let index = 0; index < limit; index++) {
                    this._renderTreeNode(container, entry, { path: `${ref.path}.*`, indexes: [...ref.indexes, index] }, `[${index}]`, depth + 1);
                }
                if (value.length > limit) {
                    const more = this._emptyRow(`…(${value.length} items)`);
                    more.style.paddingLeft = `${(depth + 1) * 14}px`;
                    container.append(more);
                }
            }
            else {
                for (const childKey of Object.keys(value)) {
                    this._renderTreeNode(container, entry, { path: `${ref.path}.${childKey}`, indexes: ref.indexes }, childKey, depth + 1);
                }
            }
        }
    }
    _beginEdit(row, valueSpan, entry, ref, current) {
        const input = document.createElement("input");
        input.value = typeof current === "string" ? current : String(current);
        const commit = () => {
            this._editInput = null;
            // 編集は通常のリアクティブパイプラインを通る（devtools-tag-design.md §3.1）
            this._core?.writeValue(entry, ref.path, coerceInput(input.value), ref.indexes);
            this._markDirty("state");
        };
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                commit();
            }
            else if (event.key === "Escape") {
                this._editInput = null;
                this._markDirty("state");
            }
        });
        // フォーカスが外れたら、待たせていた描き直しを流す（入力欄はそれで消える = 取り消し）。
        // 待たせていなければ入力欄はそのまま残る（従来どおり）
        input.addEventListener("blur", () => {
            this._releaseState();
        });
        row.replaceChild(input, valueSpan);
        this._editInput = input;
        input.focus();
    }
    _renderWiringPane() {
        const core = this._core;
        const body = this._paneElements["wiring"];
        body.replaceChildren();
        // 配線一覧 / カバレッジのビュートグル（devtools-tag-design.md §3.2 / 設計 §4）
        const tabs = document.createElement("div");
        tabs.className = "wiring-tabs";
        for (const [view, label] of [["wiring", "wiring"], ["coverage", "coverage"]]) {
            const button = document.createElement("button");
            button.textContent = label;
            if (this._wiringView === view) {
                button.classList.add("active");
            }
            button.addEventListener("click", () => {
                this._wiringView = view;
                this._markDirty("wiring");
            });
            tabs.append(button);
        }
        body.append(tabs);
        if (this._wiringView === "coverage") {
            this._renderCoverageView(body);
            return;
        }
        let entries;
        let contextLabel;
        if (this._pickedNode !== null) {
            entries = core.getWiringForNode(this._pickedNode);
            const target = this._pickedNode;
            contextLabel =
                target instanceof Element ? `<${target.tagName.toLowerCase()}>` : target.nodeName;
        }
        else if (this._selectedPath !== null) {
            const selected = this._selectedRoster();
            // 選択中のツリーでスコープ（複数ツリーの同名パスを混ぜない）
            entries =
                selected !== null ? core.getWiringForPath(this._selectedPath, selected.summary.element) : [];
            contextLabel = this._selectedPath;
        }
        else {
            entries = core.getAllWiring();
            contextLabel = "all";
        }
        const info = document.createElement("div");
        info.textContent = `context: ${contextLabel} — ${entries.length} live binding${entries.length === 1 ? "" : "s"}`;
        body.append(info);
        if (entries.length > 0) {
            for (const entry of entries) {
                body.append(this._wiringRow(entry));
            }
            return;
        }
        // ライブ台帳が空 → declared ビューへフォールバック（protocol §6）。
        // ランタイムが getDeclaredBindings を実装していれば正本パーサの宣言集合を使い、
        // 旧ランタイムだけ簡易パーサ（declaredScan — bindTextParser 非追随）に落ちる。
        const canonical = core.getCanonicalDeclared();
        const selected = this._selectedRoster();
        const legacy = canonical === null && selected !== null ? scanDeclaredBindings(this._scanRootOf(selected)) : [];
        if ((canonical?.length ?? 0) === 0 && legacy.length === 0) {
            body.append(this._emptyRow("no bindings observed"));
            return;
        }
        const notice = document.createElement("div");
        notice.className = "notice";
        const tag = document.createElement("span");
        tag.className = "badge-tag declared";
        tag.textContent = canonical !== null ? "declared (canonical)" : "declared";
        notice.append(tag, document.createTextNode(" attached late — reload to capture live bindings "));
        const reload = document.createElement("button");
        reload.textContent = "reload";
        reload.addEventListener("click", () => {
            location.reload();
        });
        notice.append(reload);
        body.append(notice);
        if (canonical !== null) {
            for (const entry of canonical) {
                body.append(this._canonicalDeclaredRow(entry));
            }
        }
        else {
            for (const entry of legacy) {
                body.append(this._declaredRow(entry));
            }
        }
    }
    /**
     * カバレッジビュー: 宣言（watchPaths / token 宣言 / canonical declared）×
     * 実測（発火・emit・attach）の突合表。観測開始以降の実測であることを常時明示する
     * （protocol §6 — 台帳の過去は再構成できない）。
     */
    _renderCoverageView(body) {
        const core = this._core;
        const since = core.observingSince;
        const info = document.createElement("div");
        // 壁時計表示（performance.now 原点からの換算）。「ページ内経過秒」だと
        // devtools を後から開いたときに観測開始点として読めない。
        const sinceLabel = since === null
            ? null
            : new Date(Date.now() - (performance.now() - since)).toLocaleTimeString();
        info.textContent = sinceLabel === null
            ? "not observing"
            : `observing since ${sinceLabel} (declared vs measured after this point)`;
        body.append(info);
        // 選択中のツリーでスコープ（複数ツリーの同名 watch パス / token 名を混ぜない —
        // wiring のパス文脈と同じ流儀。protocol v2 追補のツリー識別が実測面を分ける）
        const selected = this._selectedRoster();
        const report = core.getCoverageReport(selected?.summary.element);
        if (report.length === 0) {
            body.append(this._emptyRow("nothing declared to cover"));
            return;
        }
        for (const entry of report) {
            const row = document.createElement("div");
            row.className = "wiring-row";
            const kind = document.createElement("span");
            kind.className = "badge-tag";
            kind.textContent = entry.kind;
            const status = document.createElement("span");
            status.className = "badge-tag";
            status.textContent = entry.count > 1 ? `${entry.status} ×${entry.count}` : entry.status;
            if (entry.status === "never" || entry.status === "never-attached"
                || entry.status === "emitted-unheard") {
                // 「宣言したのに一度も効いていない」= このビューの主役。空撃ちも同列の warn
                status.classList.add("warn");
            }
            else if (entry.status === "prerequisite-missing") {
                // 発火前提が未成立（未発火とは別問題）— declared 系の淡色で区別
                status.classList.add("declared");
            }
            const label = document.createElement("span");
            label.className = "path";
            label.textContent = ` ${entry.name} `;
            row.append(kind, document.createTextNode(" "), label, status);
            if (entry.note !== null) {
                // note はホバー頼み（title）にせず常時表示する — 前提未成立の理由は
                // このビューの本文情報で、ツールチップだと存在に気づけない
                const note = document.createElement("span");
                note.className = "detail";
                note.textContent = ` ${entry.note}`;
                row.append(note);
            }
            body.append(row);
        }
    }
    /** canonical declared（正本パーサ由来・宣言集合）の 1 行。 */
    _canonicalDeclaredRow(entry) {
        const row = document.createElement("div");
        row.className = "wiring-row";
        const type = document.createElement("span");
        type.className = "badge-tag declared";
        type.textContent = entry.origin;
        const prop = document.createElement("span");
        prop.className = "prop";
        prop.textContent = entry.propName;
        const path = document.createElement("span");
        path.className = "path";
        const filters = entry.outFilters.map((f) => ` | ${f.filterName}(${f.args.join(",")})`).join("");
        path.textContent = `${entry.statePathName}${filters}`;
        row.append(type, document.createTextNode(" "), prop, document.createTextNode(" ← "), path);
        if (entry.node !== null) {
            const target = entry.node;
            row.addEventListener("click", () => {
                this._highlightNodes([target]);
            });
        }
        return row;
    }
    _scanRootOf(entry) {
        // instanceof はテスト環境（happy-dom）の Document 実体と一致しないことがあるため
        // nodeType で判定する（DOCUMENT_FRAGMENT_NODE は ShadowRoot を含む）
        const rootNode = entry.rootNode;
        if (rootNode.nodeType === Node.DOCUMENT_NODE ||
            rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
            return rootNode;
        }
        return document;
    }
    _wiringRow(entry) {
        const row = document.createElement("div");
        row.className = "wiring-row";
        const prop = document.createElement("span");
        prop.className = "prop";
        prop.textContent = entry.propName;
        const arrow = document.createTextNode(" ← ");
        const path = document.createElement("span");
        path.className = "path";
        path.textContent = entry.path;
        const type = document.createElement("span");
        type.className = "badge-tag";
        type.textContent = entry.bindingType;
        row.append(type, document.createTextNode(" "));
        // ランタイムが「解決しない」と報告したパスなら印を付ける（ledger-repair: pick が
        // `textContent ← rows.*.amountLabl` を印なしで並べ、配線が死んでいると読めなかった）。
        // 行は折り返さず狭いペインでは右が切れるので、型バッジのすぐ後ろに置く
        const unresolved = this._core.getUnresolvedReport(entry);
        if (unresolved !== null) {
            const mark = document.createElement("span");
            mark.className = "badge-tag warn";
            mark.textContent = "unresolved";
            mark.title = `"${unresolved.path}" does not resolve on the state: "${unresolved.missingSegment}" is not declared`
                + ` (reported by the runtime for a ${unresolved.source}). Updates to this path are dropped.`;
            row.append(mark, document.createTextNode(" "));
        }
        row.append(prop, arrow, path);
        row.addEventListener("click", () => {
            const binding = entry.bindingRef.deref();
            if (binding !== undefined) {
                this._highlightNodes([binding.node, binding.replaceNode]);
            }
        });
        return row;
    }
    _declaredRow(entry) {
        const row = document.createElement("div");
        row.className = "wiring-row";
        const type = document.createElement("span");
        type.className = "badge-tag declared";
        type.textContent = entry.origin;
        const prop = document.createElement("span");
        prop.className = "prop";
        prop.textContent = entry.propName;
        const path = document.createElement("span");
        path.className = "path";
        path.textContent = entry.path;
        row.append(type, document.createTextNode(" "), prop, document.createTextNode(" ← "), path);
        row.addEventListener("click", () => {
            this._highlightNodes([entry.element]);
        });
        return row;
    }
    /**
     * 失敗の数をバッジとヘッダーに描く（ledger-repair: 72 行の timeline に埋もれた 2 行の失敗が
     * 「失敗は出ない」と読まれた）。数が 0 ならバッジは従来どおりの見た目のまま。
     */
    _renderFailureCount() {
        const count = this._core.failureCount;
        const label = `${count} failure${count === 1 ? "" : "s"}`;
        const badge = this._badge;
        const badgeCount = this._badgeCount;
        badgeCount.hidden = count === 0;
        badgeCount.textContent = count === 0 ? "" : count > 99 ? "99+" : String(count);
        badge.classList.toggle("has-failures", count > 0);
        badge.title = count === 0 ? "wcstack DevTools" : `wcstack DevTools — ${label}`;
        badge.setAttribute("aria-label", badge.title);
        const button = this._failuresButton;
        button.textContent = count === 0 ? label : `⚠ ${label}`;
        button.classList.toggle("has-failures", count > 0);
    }
    _renderTimelinePane() {
        const core = this._core;
        const body = this._paneElements["timeline"];
        const failuresOnly = this._failuresOnly;
        // 失敗だけの表示は失敗の ring buffer から描く（timeline から押し出された失敗も残っている）
        const entries = failuresOnly ? core.getFailures() : core.getTimeline();
        const start = Math.max(0, entries.length - TIMELINE_RENDER_LIMIT);
        // 描かない分。失敗は failureCount が buffer から落ちた分も数えているので、そこから引く
        const earlier = failuresOnly ? core.failureCount - (entries.length - start) : start;
        const rows = [];
        if (earlier > 0) {
            rows.push(this._emptyRow(`…(${earlier} earlier ${failuresOnly ? "failures" : "entries"})`));
        }
        for (let index = start; index < entries.length; index++) {
            rows.push(this._timelineRow(entries[index]));
        }
        if (rows.length === 0) {
            rows.push(this._emptyRow(failuresOnly ? "no failures recorded" : "no activity yet"));
        }
        this._timelineHeading.textContent = failuresOnly ? "Timeline — failures only" : "Timeline";
        body.replaceChildren(...rows);
        body.scrollTop = body.scrollHeight;
    }
    _timelineRow(entry) {
        const row = document.createElement("div");
        row.className = "timeline-row";
        const time = document.createElement("span");
        time.className = "t";
        time.textContent = `${(entry.time / 1000).toFixed(3)}s `;
        const kind = document.createElement("span");
        kind.className = "badge-tag kind";
        kind.textContent = entry.kind;
        // subscriber 0 の command/event 空撃ちは警告表示（devtools-tag-design.md §3.2）
        if (entry.subscriberCount === 0) {
            kind.classList.add("warn");
            kind.title = "emitted with no subscribers";
        }
        // `$watch` の失敗はランタイムが握って drain を守るため、ここが唯一の
        // 「気づける場所」になる。空撃ちと同じ warn 表示に乗せる。
        if (entry.kind === "watch-error" || entry.kind === "watch-chain-limit") {
            kind.classList.add("warn");
            kind.title = entry.kind === "watch-error"
                ? "a $watch or $scan failure (read, handler, fold or write — see the phase in the detail); the runtime isolated it (console.error only)"
                : "a $watch write chain hit the depth limit and was cut off";
        }
        // 描画の循環の打ち切り（#338）もランタイムは console に出すだけで続行する（バッチの binding は未適用）
        if (entry.kind === "render-chain-limit") {
            kind.classList.add("warn");
            kind.title = "writes made while rendering kept starting new batches; the chain hit the depth limit and this batch was not rendered";
        }
        // 配線の死（解決しないパス）と隔離された適用失敗も、ランタイムが console に
        // 出すだけで続行する ＝ 見ていなければ気づけない種類なので warn に乗せる。
        if (entry.kind === "path-unresolved" || entry.kind === "binding-apply-error") {
            kind.classList.add("warn");
            kind.title = entry.kind === "path-unresolved"
                ? "a wired path does not resolve on the state; its updates are dropped"
                : "a binding threw while applying; the runtime isolated it (console.error only)";
        }
        // 伝播の打ち切りと契約 drift も「黙って起きる異常」なので warn に乗せる。
        // suppressed / coalesced は定常動作（エコー抑止・合流）のため通常表示。
        if (entry.kind === "propagation-hop-limit" || entry.kind === "contract-drift") {
            kind.classList.add("warn");
            kind.title = entry.kind === "propagation-hop-limit"
                ? "a two-way propagation chain hit the hop limit and was cut off"
                : "sidecar manifest drifted from the live wcBindable declaration (live wins)";
        }
        const label = document.createElement("span");
        label.className = "label";
        label.textContent = ` ${entry.label} `;
        const detail = document.createElement("span");
        detail.className = "detail";
        detail.textContent = entry.detail;
        row.append(time, kind, label, detail);
        return row;
    }
    _emptyRow(text) {
        const row = document.createElement("div");
        row.className = "empty";
        row.textContent = text;
        return row;
    }
    // --- highlight ---
    _highlightPath(entry, path) {
        const core = this._core;
        const nodes = [];
        for (const wiring of core.getWiringForPath(path, entry.summary.element)) {
            const binding = wiring.bindingRef.deref();
            if (binding !== undefined) {
                nodes.push(binding.node, binding.replaceNode);
            }
        }
        this._highlightNodes(nodes);
    }
    _highlightNodes(nodes) {
        // shadowRoot 構築後にしか呼ばれない（各リスナーは _buildShadow 内で配線される）
        const layer = this._highlightLayer;
        layer.replaceChildren();
        const seen = new Set();
        for (const node of nodes) {
            const element = node instanceof Element ? node : node.parentElement;
            if (element === null || seen.has(element) || !element.isConnected) {
                continue;
            }
            seen.add(element);
            const rect = element.getBoundingClientRect();
            const box = document.createElement("div");
            box.className = "hl-box";
            box.style.left = `${rect.left}px`;
            box.style.top = `${rect.top}px`;
            box.style.width = `${rect.width}px`;
            box.style.height = `${rect.height}px`;
            layer.append(box);
        }
        // 2 秒後に自動で消す（追従はしない — クリック時スナップショット表示）
        setTimeout(() => {
            layer.replaceChildren();
        }, 2000);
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

const TAG_NAME = "wcs-devtools";
/**
 * `<wcs-devtools>` を `registry` に定義する（定義済みなら何もしない。別のコピーが定義していれば
 * 版を名指しして 1 回警告する — docs/timing-and-firing-contract.md §24）。
 */
function registerComponents(registry = customElements) {
    defineElements(registry, `${pkg.name}@${pkg.version}`, [
        [TAG_NAME, WcsDevtools],
    ]);
}

/**
 * bootstrapDevtools.ts
 *
 * `<wcs-devtools>` の登録と自動挿入（devtools-tag-design.md §2）。
 * - 既に定義済みなら再定義しない（別のコピーが定義していれば 1 回警告する — registerComponents.ts）
 * - ページに `<wcs-devtools>` が無ければ body 末尾に 1 つ挿入
 *   （手動で書かれていれば挿入しない）
 * - SSR では何もしない
 */
function insertIfAbsent() {
    if (document.querySelector(TAG_NAME) !== null) {
        return;
    }
    document.body.appendChild(document.createElement(TAG_NAME));
}
function bootstrapDevtools() {
    if (document.documentElement.hasAttribute("data-wcs-server")) {
        return;
    }
    registerComponents();
    if (document.body !== null) {
        insertIfAbsent();
    }
    else {
        document.addEventListener("DOMContentLoaded", insertIfAbsent, { once: true });
    }
}

export { DEVTOOLS_HOOK_GLOBAL, DEVTOOLS_PROTOCOL_VERSION, DevtoolsCore, WcsDevtools, bootstrapDevtools, formatArgs, formatValue, getOrCreateHookRegistry, isFailureKind, scanDeclaredBindings };
//# sourceMappingURL=index.esm.js.map
