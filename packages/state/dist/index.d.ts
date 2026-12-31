type BindingType = 'text' | 'prop' | 'event' | 'for' | 'if' | 'elseif' | 'else' | 'radio' | 'checkbox' | 'spread';

/**
 * The public types of @wcstack/state (the same names as 3.x). The engine's own classes stay
 * internal: a page reaches `<wcs-state>` through `IStateElement`.
 */

interface IWritableTagNames {
    state?: string;
    ssr?: string;
}
/** `bootstrapState(config)`: every option is optional (README "Configuration"). */
interface IWritableConfig {
    bindAttributeName?: string;
    commentForPrefix?: string;
    commentIfPrefix?: string;
    commentElseIfPrefix?: string;
    commentElsePrefix?: string;
    tagNames?: IWritableTagNames;
    locale?: string;
    enableContractAnalyzer?: boolean;
}
/** What `$errorCallback(error, info)` receives about the binding that failed. */
interface IBindingErrorInfo {
    /** The bound state path as written in `data-wcs` (wildcards intact). */
    readonly path: string;
    /** The binding's type as the parser classifies it. */
    readonly bindingType: BindingType;
    /**
     * The node the binding is on (the Text node for a text binding); null for a list no `for:`
     * renders (one only `$getAll` or `$watch` keeps) that failed to read.
     */
    readonly node: Node | null;
}
/** `<wcs-state>` (README "IStateElement"). */
interface IStateElement extends HTMLElement {
    /** Resolves when the state is loaded and the page bound — also when initialization fails. */
    readonly initializePromise: Promise<void>;
    /**
     * Resolves once `connectedCallback` completed (`$connectedCallback` run); a root that fails to
     * initialize rejects it, and so does one whose `$connectedCallback` rejects (its page is bound), a
     * DCC definition and a component mount (`bind-component`) that fail — a volume that fails resolves it.
     */
    readonly connectedCallbackPromise: Promise<void>;
    /** Runs `callback` with a state proxy; its writes are applied in the next drain. */
    createState(mutability: "readonly" | "writable", callback: (state: Record<string, any>) => void): void;
    /** `createState` whose callback may await; a readonly proxy stays readonly across its awaits. */
    createStateAsync(mutability: "readonly" | "writable", callback: (state: Record<string, any>) => Promise<void>): Promise<void>;
    /**
     * Before initialization: the initial state. After: replaces the whole state and re-applies every
     * binding — also on a root whose `$connectedCallback` rejected. Throws on a root that failed to
     * initialize (#14), and on a loaded volume, component (`bind-component`) or DCC definition.
     */
    setInitialState(state: Record<string, any>): void;
}

/**
 * Resolves when the bindings of `root` are built — by any `<wcs-state>` in it now, whatever its
 * `$connectedCallback` does then, as 3.x — and rejects, with the first failure, only when every one
 * failed before building them. A stray one (a second root, #47; one that fails to load) changes
 * nothing while another binds the root; one taken out of the page (or moved to another root) counts
 * no more (a root replaced: the new one decides). With none in it — none ever, or only ones that left —
 * it resolves at once: there is nothing to wait for (a page without state).
 */
declare function getBindingsReady(root: Node): Promise<void>;
/**
 * The base of the package's elements: HTMLElement, or — where there is none (Node without a DOM)
 * — an inert class, so the entries can be imported headless (a tool reading the manifest, a
 * server framework importing at the top level), as 3.x. Making an element stays a browser's.
 */
declare const HTMLElementBase: typeof HTMLElement;
/**
 * Waits for the bindings under `root` (3.x built them here; the new engine builds them when the
 * root's `<wcs-state>` loads its state, so this only waits — the same as getBindingsReady).
 */
declare const buildBindings: (root: Document | ShadowRoot) => Promise<void>;

interface ISsrElement {
    /** The @wcstack/state version that rendered the page. */
    readonly version: string;
    /** The state's data the server rendered with. */
    readonly stateData: Record<string, any>;
    /** The page-level templates, by id. */
    readonly templates: Map<string, HTMLTemplateElement>;
    /** Always empty: every binding is applied when the client adopts the server's DOM (3.x kept a value table here). */
    readonly hydrateProps: Record<string, Record<string, unknown>>;
    getTemplate(id: string): HTMLTemplateElement | null;
    /** The snapshot is adoptable: the same major.minor as this build. */
    verifyVersion(): boolean;
}
declare class Ssr extends HTMLElementBase implements ISsrElement {
    /** The first snapshot element under `root`, or null. */
    static find(root: Node): ISsrElement | null;
    get version(): string;
    get stateData(): Record<string, any>;
    get templates(): Map<string, HTMLTemplateElement>;
    get hydrateProps(): Record<string, Record<string, unknown>>;
    getTemplate(id: string): HTMLTemplateElement | null;
    verifyVersion(): boolean;
}

/**
 * Page-wide configuration (`bootstrapState(config)`): how this page spells wcstack markup (the tag
 * names, the binding attribute, the anchor comments — fixed before the first definition, the same
 * on the server) and the locale default. How a state tree behaves is its own `$behavior` (engine.ts).
 */
interface Config {
    bindAttributeName: string;
    /** The text of a `for` template's anchor comment. */
    commentForPrefix: string;
    /** The texts of an `if` / `elseif` / `else` chain's anchor comments. */
    commentIfPrefix: string;
    commentElseIfPrefix: string;
    commentElsePrefix: string;
    tagNames: {
        state: string;
        ssr: string;
    };
    locale: string;
    /** Opt-in `analyzeContract()` (dev time); off, it returns at once. */
    enableContractAnalyzer: boolean;
}
/** The current configuration (read-only view). */
declare const getConfig: () => Readonly<Config>;

/**
 * Trusted Types for the HTML sinks (`html:`, `innerHTML:`, `outerHTML:`, `srcdoc:`).
 * The policy lives on the same global slot as @wcstack/state, so a page that installed
 * one for the current engine keeps working:
 *   globalThis[Symbol.for("wcstack.trustedTypes.policy")] = trustedTypes.createPolicy(…)
 * No identity policy is ever created here — that would defeat the CSP.
 */
interface TrustedTypesPolicy {
    createHTML?(input: string): unknown;
}
declare const TRUSTED_TYPES_POLICY_SLOT: unique symbol;
declare function getTrustedTypesPolicy(): TrustedTypesPolicy | null;
declare function setTrustedTypesPolicy(policy: TrustedTypesPolicy | null): void;

/**
 * defineState.ts
 *
 * 状態オブジェクトに型付けを提供するためのユーティリティ。
 * defineState() はアイデンティティ関数で、ThisType<> を付与することで
 * メソッド・computed getter 内の this に型補完を提供する。
 *
 * テンプレートリテラル型によるドットパスの型解決:
 * - WcsPaths<T>      : T から生成される全ドットパスの union
 * - WcsPathValue<T,P>: パス P に対応する値の型
 * - WcsPathAccessor<T>: ブラケットアクセス用マップ型
 */
/**
 * `any` 型を検出する。
 * `0 extends (1 & T)` は T が `any` の場合のみ true になる。
 */
type IsAny<T> = 0 extends (1 & T) ? true : false;
/**
 * T がドットパス再帰の対象となる「プレーンなデータオブジェクト」かどうかを判定する。
 * プリミティブ、組み込みオブジェクト (Date, Map 等)、関数、配列、any は除外。
 */
type IsPlainObject<T> = IsAny<T> extends true ? false : T extends string | number | boolean | null | undefined | symbol | bigint | ((...args: any[]) => any) | Date | RegExp | Error | Map<any, any> | Set<any> | WeakMap<any, any> | WeakSet<any> | Promise<any> | readonly any[] ? false : T extends Record<string, any> ? true : false;
/**
 * T のキーのうち、関数でないもの（データプロパティ・computed getter）を抽出する。
 * メソッド（イベントハンドラ等）はドットパスの対象外。
 * `$` プレフィックスキー（$streams / $commandTokens / $on 等の予約宣言）もドットパスにならない。
 * any 型のプロパティは除外せず保持する。
 */
type DataKeys<T> = {
    [K in keyof T & string]: K extends `$${string}` ? never : IsAny<T[K]> extends true ? K : T[K] extends (...args: any[]) => any ? never : K;
}[keyof T & string];
/**
 * 型 T から生成される全てのドットパスの union。
 * 配列プロパティはワイルドカード `*` を使用: `items.*.name`
 *
 * 再帰の深さは最大4レベルに制限（コンパイル性能の確保）。
 *
 * @example
 * ```ts
 * type S = {
 *   count: number;
 *   users: { name: string; age: number }[];
 *   cart: { items: { price: number }[] };
 * };
 * type P = WcsPaths<S>;
 * // = "count" | "users" | "users.*" | "users.*.name" | "users.*.age"
 * //   | "cart" | "cart.items" | "cart.items.*" | "cart.items.*.price"
 * ```
 */
type WcsPaths<T, Depth extends readonly any[] = []> = Depth["length"] extends 4 ? never : {
    [K in DataKeys<T>]: K | (T[K] extends readonly (infer E)[] ? IsPlainObject<E> extends true ? `${K}.*` | WcsSubPaths<E, `${K}.*.`, [...Depth, 0]> : `${K}.*` : IsPlainObject<T[K]> extends true ? WcsSubPaths<T[K], `${K}.`, [...Depth, 0]> : never);
}[DataKeys<T>];
/** @internal プレフィックス付きサブパスの生成ヘルパー */
type WcsSubPaths<T, Prefix extends string, Depth extends readonly any[]> = WcsPaths<T, Depth> extends infer P extends string ? `${Prefix}${P}` : never;
/**
 * ドットパス P に対応する値の型を T から解決する。
 *
 * 解決順序:
 * 1. T の直接キー（computed getter 含む）
 * 2. `K.*` → 配列要素型
 * 3. `K.rest` → オブジェクト/配列のネストを再帰的に辿る
 *
 * @example
 * ```ts
 * type S = { cart: { items: { price: number; qty: number }[] } };
 * type V1 = WcsPathValue<S, "cart.items.*.price">; // number
 * type V2 = WcsPathValue<S, "cart.items.*">;        // { price: number; qty: number }
 * type V3 = WcsPathValue<S, "cart">;                 // { items: ... }
 * ```
 */
type WcsPathValue<T, P extends string> = P extends keyof T ? T[P] : P extends `${infer K}.*` ? K extends keyof T ? T[K] extends readonly (infer E)[] ? E : never : never : P extends `${infer K}.${infer Rest}` ? K extends keyof T ? T[K] extends readonly (infer E)[] ? Rest extends `*.${infer SubRest}` ? WcsPathValue<E, SubRest> : Rest extends "*" ? E : never : T[K] extends Record<string, any> ? WcsPathValue<T[K], Rest> : never : never : never;
/**
 * 全ドットパスに対する型付きブラケットアクセスを提供するマップ型。
 *
 * `this["users.*.name"]` のようなアクセスに対して、
 * WcsPaths で生成されたパスに対応する値の型を返す。
 */
type WcsPathAccessor<T> = {
    [P in WcsPaths<T>]: WcsPathValue<T, P>;
};
/** `$stream` の 1 エントリの状態。 */
type WcsStreamStatus = "idle" | "active" | "done" | "error";
/**
 * `<wcs-state>` の Proxy 経由で提供されるAPIメソッド。
 * state定義オブジェクト内のメソッド・getter で `this.` 経由で利用可能。
 * `N` は `$commandTokens` の名前、`SN` は `$stream` の名前（4.33。推論できなければどちらも `string`）。
 */
type WcsStateApi<N extends string = string, SN extends string = string> = WcsStateApiMembers<N, SN> & WcsStreamPaths<SN>;
/**
 * @internal `$stream` の状態の dotted パス（`this["$streamStatus.<name>"]` — computed getter 内での依存追跡付き読み取りの
 * 正規形、docs/state-streams-design.md §4-3）。`SN` が `string` なら `$streamStatus.${string}` の索引になる。
 */
type WcsStreamPaths<SN extends string> = {
    readonly [K in SN as `$streamStatus.${K}`]: WcsStreamStatus;
} & {
    readonly [K in SN as `$streamError.${K}`]: unknown;
};
/** @internal {@link WcsStateApi} のメンバー（dotted パスの索引は型引数から作るので {@link WcsStreamPaths} に分けた）。 */
interface WcsStateApiMembers<N extends string, SN extends string> {
    /**
     * ワイルドカードを含むパスにマッチする全要素を配列で取得する。
     *
     * @param path - ワイルドカードを含むパス
     * @param indexes - 各ワイルドカード階層のインデックス（前方一致の接頭辞。`[]` は全階層を展開）。
     *   省略時はループ文脈の添字（`[$1..$n]` 相当）のうち path と共有するワイルドカード連鎖の
     *   分が接頭辞として敷かれる（文脈が path より深い分は切り詰め）。共有が無いのに文脈が
     *   添字を持つ場合は throw する — 異なる文脈の添字は流用しない。
     *
     * @example
     * ```ts
     * get "cart.totalPrice"() {
     *   return this.$getAll("cart.items.*.price").reduce((sum, v) => sum + v, 0);
     * }
     * ```
     */
    $getAll<V = any>(path: string, indexes?: number[]): V[];
    /**
     * ワイルドカードを含むパスにマッチする**全アドレスへ一括で書き込む**（`$getAll` の対称形）。
     *
     * 配列を作り直さずに一括更新するための API。`this.users = this.users.map(...)` は
     * ListIndex・行 getter キャッシュ・差分描画をまとめて作り直すが、`$setAll` は
     * in-place な個別書き込みに分解するのでリストの同一性が保たれる。
     *
     * - `indexes` は `$getAll` と同じ**前方一致の接頭辞**（`[]` で全階層を展開）。省略は不可。
     * - 関数を渡すと **mapper**（`(current, ...indexes) => next`）として要素ごとに評価される。
     *   mapper は書き込む行の文脈で走る（4.16）: その中の `this.$1` や `this["users.*.name"]` は呼び手の行
     *   ではなく、その行を指す（アロー関数でも）。
     * - 配列は既定でブロードキャストされる。1 件ずつ配るには `{ spread: true }` を明示する。
     * - `undefined` を書こうとした要素はスキップされる（クリアは `null`）。
     *
     * @returns 実際に書き込んだ件数（`undefined` でスキップした分を含まない）
     *
     * @example
     * ```ts
     * toggleAll(e: Event) {
     *   this.$setAll("users.*.selected", [], (e.target as HTMLInputElement).checked);
     * }
     * invertAll() {
     *   this.$setAll("users.*.selected", [], cur => !cur);
     * }
     * ```
     */
    $setAll<V = any>(path: string, indexes: number[], value: V | ((current: V, ...indexes: number[]) => V | undefined)): number;
    $setAll<V = any>(path: string, indexes: number[], values: readonly V[], options: {
        spread: true;
    }): number;
    /**
     * 1 つのアドレスを、今の値から書き換える（4.16）。`$resolve(path, indexes)` と同じアドレスを読み、
     * `fn(current, ...indexes)` の戻り値を書く。
     *
     * - `indexes` は `$resolve` と同じく `*` 1 本につき 1 つ（本数が違えば throw）。リストの末尾より先の
     *   添字は `fn` を呼ぶ前に `no row` で throw する。
     * - `fn` はその行の文脈で走る: その中の `this.$1` や `this["items.*.id"]` は呼び手の行ではなく、
     *   書き換える行を指す（アロー関数でも）。
     * - `fn` が `undefined` を返すと何も書かない。関数でない値を渡すと、その値を書く。
     * - パスの文字列を組み立てる `` this[`items.${i}.label`] += "!" `` と違い、パスを解析しない。
     *
     * @example
     * ```ts
     * onUpdate() {
     *   for (let i = 0; i < this.items.length; i += 10) this.$update("items.*.label", [i], (v) => v + " !!!");
     * }
     * ```
     */
    $update<V = any>(path: string, indexes: number[], fn: V | ((current: V, ...indexes: number[]) => V | undefined)): void;
    /**
     * 指定パスの更新を手動でトリガーする。
     * Proxy の set トラップを経由せずに内部状態を変更した場合に使用。
     */
    $postUpdate(path: string): void;
    /**
     * この更新で書いたものが画面に出た後に、`fn` を 1 回だけ呼ぶ（5.1、after-render の後付け）。同じ値を書いて画面が
     * 変わらない更新でも呼ぶ。`$renderedCallback`・`$watch` の後で、それらが書いたものも画面に出てから走る。
     * 要素が外れるか、更新のループが打ち切られると、待っている `fn` は捨てる。サーバーでの描画では呼ばない。
     *
     * @example
     * ```ts
     * edit() {
     *   this.editing = true;                      // <template data-wcs="if: editing"> の中に入力欄がある
     *   this.$afterRender(() => this.$command.focusTitle.emit());
     * }
     * ```
     */
    $afterRender(fn: () => unknown): void;
    /**
     * `$remote` の状態で、サーバー側の access の `commands` にあるコマンドを呼ぶ（5.5、remote の後付け）。サーバーの状態で走り、
     * 変えたものが保存された後に、その戻り値で解決する。断られたときと、つながっていないときは、理由を持って reject する。
     *
     * @example
     * ```ts
     * async checkout() {
     *   this.orderNo = await this.$remoteCall("checkout", this.coupon);
     * }
     * ```
     */
    $remoteCall<R = any>(name: string, ...args: unknown[]): Promise<R>;
    /**
     * `$remote.windows` の表の行を、サーバーのコードから読み書きする（5.5、`@wcstack/state/hub`）。表の行はストアにだけあり、
     * サーバーの状態にも無いので、ここから読む。ページでは `undefined`。
     */
    $remoteRows<R = any>(list: string): {
        find(query?: unknown): R[] | Promise<R[]>;
        put(...rows: R[]): unknown;
        change(...rows: Partial<R>[]): unknown;
        remove(...keys: unknown[]): unknown;
    };
    /**
     * パスとインデックス配列を指定して、ワイルドカードを解決した値を取得・設定する。
     *
     * @param path - ワイルドカードを含むパス
     * @param indexes - 各ワイルドカード階層のインデックス
     * @param value - 設定する値（省略時は取得）
     */
    $resolve(path: string, indexes: number[], value?: any): any;
    /**
     * 指定パスへの依存関係を明示的に登録する。
     * computed getter 内で動的にパスを組み立てる場合に使用。
     */
    $dependOn(path: string): void;
    /**
     * コールバック実行中の依存追跡（動的依存・`$1` インデックス依存の登録）を
     * 抑止して fn を実行し、その戻り値を返す。
     * リスト行 getter が「行外の単一値」を読みたいが、その値の変更で全行を
     * 再評価させたくない場合に使う（該当行へ直接書き込む設計と組で用いる）。
     */
    $untracked<T>(fn: () => T): T;
    /**
     * 鍵付き購読: `path` の現在値が `key` に等しいかを返し、評価中のリスト行 getter を
     * その鍵で購読する。`path` への書き込みは旧値・新値の鍵の行だけを再評価する
     * （パターン依存なら全行）。`path` 自体は依存として追跡しない。
     * 例: `get "items.*.selected"() { return this.$eq("selectedId", this.$untracked(() => this["items.*.id"])); }`
     */
    $eq(path: string, key: unknown): boolean;
    /**
     * `$eq` の鍵を `keyPath`（ワイルドカードは評価中の行で解決）から依存を張らずに読む形。
     * 例: `get "items.*.selected"() { return this.$eqPath("selectedId", "items.*.id"); }`
     */
    $eqPath(path: string, keyPath: string): boolean;
    /**
     * `$eq` の鍵を評価中の行の index（`$1` 相当。`level` でワイルドカード段を選ぶ）にする形。
     * getter を index 依存には記録せず、行の移動時はリスト差分が鍵を付け替えるので、
     * 1 行削除で再評価されるのは高々 2 行。
     * 例: `get "items.*.selected"() { return this.$eqIndex("selectedIndex"); }`
     */
    $eqIndex(path: string, level?: number): boolean;
    /** `<wcs-state>` 要素への参照 */
    readonly $stateElement: HTMLElement;
    /**
     * `$commandTokens` で宣言した command token の名前空間。
     * `this.$command.<name>` で token を解決できる（バインディングでは
     * `onclick: $command.<name>` / `command.<method>: $command.<name>`）。
     * `N` は `defineState` が `$commandTokens` から推論した名前（4.26）: 宣言していない名前は型エラーになり、
     * `noUncheckedIndexedAccess` でも `undefined` を含まない。推論できなければ `string`。
     */
    readonly $command: Record<N, {
        emit(...args: any[]): any;
    }>;
    /**
     * `$stream` 各エントリの状態（"idle" | "active" | "done" | "error"）を返す読み取り専用名前空間。
     * `SN` は `defineState` が `$stream` から推論した名前（4.33）: 宣言していない名前は型エラーになる。
     */
    readonly $streamStatus: Record<SN, WcsStreamStatus>;
    /** `$stream` 各エントリの直近エラーを返す読み取り専用名前空間（名前は `$streamStatus` と同じ） */
    readonly $streamError: Record<SN, unknown>;
    readonly $1: number;
    readonly $2: number;
    readonly $3: number;
    readonly $4: number;
    readonly $5: number;
    readonly $6: number;
    readonly $7: number;
    readonly $8: number;
    readonly $9: number;
    readonly [key: `${string}.**.${string}`]: any;
    readonly [key: `${string}.**`]: any;
    [key: `.${string}`]: any;
}
/**
 * state定義オブジェクト内の `this` の型。
 *
 * - `T` のプロパティに型付きでアクセス可能（直接キー）
 * - `WcsPathAccessor<T>` によるネストされたドットパスの型付きアクセス
 * - `WcsStateApi` のメソッド ($getAll, $postUpdate 等) にアクセス可能
 * - `WcsListedAccessors<T>` によるカンマ列挙のアクセサ（`"a.*.x,b.*.x"`）の各パス
 * - 動的パス (`this[\`items.${i}.name\`]`) は型チェック対象外（キャストが必要）
 *
 * @example
 * ```ts
 * defineState({
 *   count: 0,
 *   users: [] as { name: string; age: number }[],
 *   increment() {
 *     this.count++;                // number
 *     this["users.*.name"];        // string (パス型解決)
 *     this.$getAll("users.*.age"); // API
 *   }
 * });
 * ```
 */
/** @internal `"a.*.x,b.*.x"` → `"a.*.x" | "b.*.x"` */
type WcsListedPaths<K extends string> = K extends `${infer Head},${infer Rest}` ? Head | WcsListedPaths<Rest> : K;
/**
 * 1 つのアクセサを複数のパスに宣言したキー（`get "users.*.fullname,employees.*.fullname"()`、4.22）の
 * 各パス。どれもそのアクセサの型を持つ。
 */
type WcsListedAccessors<T> = {
    [K in keyof T & `${string},${string}` as WcsListedPaths<K>]: T[K];
};
/**
 * @internal `$stream` の名前（宣言が無ければ `string` — 今までどおり）。`$on` / `args` の state は引数から部分的に推論した
 * 写しで、その `$stream` は any（{@link WcsOnValue}）: any からは名前を取らない。
 */
type WcsStreamNames<T> = T extends {
    $stream: infer D;
} ? (IsAny<D> extends true ? string : keyof D & string) : string;
/**
 * @internal `$stream` の値（4.33）: ランタイムが宣言キーの名前で実体化するプロパティ。T には宣言オブジェクトの中にしか
 * 現れないので、getter やメソッドの this から読めるよう any で写す。initial の型は使わない — 空配列の initial が
 * never[] になり、正しい読み（要素のプロパティ）まで型エラーになるため。T に同名のプロパティを事前宣言していれば
 * 写さない（交差でその型まで any に潰さないため）。`$stream` が any（`$on` / `args` の state）なら写さない — 写すと
 * どの名前も any の索引になり、state の typo が型エラーにならない。VS Code 拡張の preamble の _WcsDeclaredValues と対。
 */
type WcsDeclaredValues<T> = T extends {
    $stream: infer D;
} ? (IsAny<D> extends true ? unknown : {
    [K in Exclude<keyof D & string, keyof T>]: any;
}) : unknown;
type WcsThis<T, N extends string = string> = T & WcsStateApi<N, WcsStreamNames<T>> & WcsPathAccessor<T> & WcsDeclaredValues<T> & WcsListedAccessors<T>;
/**
 * @internal `$on` のハンドラが受け取る state。ランタイムは `handler(state, event, ...listIndexes)` と呼ぶ
 * （src/token.ts・engine.ts の deliverFn。`this` は undefined）。
 *
 * 型は `T` ではなく `S`（引数から推論した `T` の写し）から作る: ハンドラの引数の型が `T` を参照すると、
 * TypeScript は注釈の無いハンドラの引数に型を与える時点で `T` を確定させ — まだ推論の候補が無いので
 * 制約の `Record<string, any>` に — state 全体の型付け（メソッドの `this` も）が消える。`S` はマップ型
 * `{ [K in keyof S]: S[K] }` から推論されるので、関数を含む引数からも部分的に推論できる（データの型は
 * そのまま、関数は `unknown`）。ここではその `unknown` を `any` に読む — メソッドは呼べるが引数は検査されない。
 * `T` はハンドラと関わらずに推論されるので、`this` と戻り値の型は損なわない。
 */
type WcsOnState<S, N extends string> = WcsThis<{
    [K in keyof S]: WcsOnValue<S[K]>;
}, N>;
/**
 * @internal `S` の 1 つの値の型。関数（部分的な推論で `unknown`）は `any`。`null` / `undefined` で初期化した値は、
 * strictNullChecks が無ければ `any`（`T` がそう広げるのと同じ。部分的な推論は広げないので、広げないと
 * `state.x = "…"` だけが偽のエラーになる）。`null extends string` は strictNullChecks が無いときだけ真。
 */
type WcsOnValue<V> = unknown extends V ? any : [V] extends [null | undefined] ? (null extends string ? any : V) : V;
/**
 * @internal `$on` の 1 エントリ。`this: void`（ランタイムの `this` は undefined。`this` を使うハンドラは
 * 型エラーになる — diagnostics の `[wcs/on-handler-this]` と同じ場所）。`event` は要素が発火したイベント:
 * wc-bindable の既定の getter が `detail` を読むとおり `CustomEvent`（`detail` は any）。メソッドの形（双変）
 * なので、`(state, e: CustomEvent<Detail>) => …` や `(state, e: Event) => …` のような注釈も通る。
 */
type WcsOnHandler<S> = {
    bivarianceHack(this: void, state: S, event: CustomEvent, ...indexes: number[]): unknown;
}["bivarianceHack"];
/**
 * @internal `$stream` の 1 エントリ（4.33）。関数の引数に文脈の型を与える（noImplicitAny 下の偽エラーを避ける）: `args` の
 * state は `$on` と同じ形、`signal` は AbortSignal。`source` は必須（無ければランタイムも state の初期化に失敗する）。
 */
type WcsStreamEntry<S> = {
    args?: (state: S) => unknown;
    source: (args: any, signal: AbortSignal) => unknown;
    fold?: (acc: any, chunk: any) => unknown;
    initial?: unknown;
};
/** @internal 宣言のキーのうち、`defineState` が型を与えるもの。 */
type WcsDeclarations<N extends string, S> = {
    $commandTokens?: readonly N[];
    $on?: Record<string, WcsOnHandler<WcsOnState<S, N>>>;
    $stream?: Record<string, WcsStreamEntry<WcsOnState<S, N>>>;
};
/**
 * `<wcs-state>` 用の型付き状態オブジェクトを定義する。
 *
 * ランタイムではアイデンティティ関数（引数をそのまま返す）として動作し、
 * コストはゼロ。TypeScript の `ThisType<>` を利用して、メソッド・getter 内の
 * `this` に型補完を提供する。
 *
 * ### 基本的な使い方 (TypeScript)
 * ```ts
 * import { defineState } from '@wcstack/state/define';
 *
 * export default defineState({
 *   count: 0,
 *   users: [] as { name: string; age: number }[],
 *
 *   increment() {
 *     this.count++;            // ✅ number
 *     this["users.*.name"];    // ✅ string (ドットパス型解決)
 *   },
 *
 *   get "users.*.ageCategory"() {
 *     return this["users.*.age"] < 25 ? "Young" : "Adult";
 *   }
 * });
 * ```
 *
 * ### JavaScript (JSDoc)
 * ```js
 * import { defineState } from '@wcstack/state/define';
 *
 * export default defineState({
 *   count: 0,
 *   increment() {
 *     this.count++;  // ✅ JSDoc + tsconfig checkJs で型補完
 *   }
 * });
 * ```
 *
 * ### HTML インラインスクリプト
 * ```html
 * <wcs-state>
 *   <script type="module">
 *     import { defineState } from '@wcstack/state/define';
 *     export default defineState({
 *       count: 0,
 *       increment() { this.count++; }
 *     });
 *   </script>
 * </wcs-state>
 * ```
 *
 * ### ライフサイクルコールバック
 * ```ts
 * export default defineState({
 *   data: null,
 *   async $connectedCallback() {
 *     this.data = await fetch('/api/data').then(r => r.json());
 *   },
 *   $disconnectedCallback() {
 *     // cleanup
 *   },
 *   $renderedCallback() {
 *     // called after the bindings are applied
 *   }
 * });
 * ```
 *
 * ### `$commandTokens` と `$on`（4.26）
 * `N` は `$commandTokens` の名前から推論する（`this.$command.<name>` を宣言した名前に絞る）。`$on` の
 * ハンドラは `(state, event, ...indexes)` に型が付く — `state` は state、`event` は `CustomEvent`、`this` は void。
 * 型引数を `<T>` だけ渡すと `N` は `string`（`$command` は今までどおり `Record<string, …>`）、`S` は `T`。
 * ```ts
 * export default defineState({
 *   count: 0,
 *   $commandTokens: ["reload"],
 *   $eventTokens: ["picked"],
 *   $on: {
 *     picked(state, event) { state.count++; state.$command.reload.emit(); },
 *   },
 * });
 * ```
 */
declare function defineState<T extends Record<string, any>, N extends string = string, S = T>(definition: T & {
    [K in keyof S]: S[K];
} & WcsDeclarations<N, S> & ThisType<WcsThis<T, N>>): T;

/** The package version: stamped into `<wcs-ssr>`, compared on hydration (major.minor), shown by DevTools. */
declare const VERSION: string;

/**
 * filterMeta.ts — 組み込みフィルタの構造化メタデータ（単一正本・route-a A2-1）。
 *
 * これまで vscode-wcs（completionData.ts BUILTIN_FILTERS）が手で持っていたフィルタの
 * 引数仕様・型・説明を、実装側（@wcstack/state）に**正本として移設**したもの。
 * manifest.ts がこれを公開し、vscode-wcs はそれを消費して手リストを撤去できる。
 *
 * 完全性は __tests__/manifest.test.ts のドリフト検出が保証する
 * （filterMeta のキー集合 == builtinFilters のキー集合）。フィルタを追加して meta を
 * 書き忘れると CI が落ちる。
 */
type FilterResultType = "boolean" | "number" | "string" | "passthrough";
type FilterArgType = "number" | "string" | "any";
interface IFilterMeta {
    /** 説明（補完・ホバー用） */
    description: string;
    /** 引数を取るか */
    hasArgs: boolean;
    /** 適用後の結果型（passthrough は入力型をそのまま返す） */
    resultType: FilterResultType;
    /** 受け入れ可能な入力型（'any' は任意） */
    acceptTypes: "any" | readonly string[];
    /** 引数の最小数 */
    minArgs: number;
    /** 引数の最大数 */
    maxArgs: number;
    /** 各引数の期待型（省略時はチェックしない） */
    argTypes?: readonly FilterArgType[];
}
/** 組み込みフィルタ名 → 構造化メタデータ。キー集合は builtinFilters と一致しなければならない。 */
declare const builtinFilterMeta: Record<string, IFilterMeta>;

/** The manifest's shape version (the same shape as 3.x). */
declare const WCS_MANIFEST_VERSION = 2;
/** Filter old names → canonical (3.2): removed in 4.0. */
declare const builtinFilterAliases: Readonly<Record<string, string>>;
interface IWcsManifest {
    version: number;
    syntax: {
        bindAttribute: string;
        tagName: string;
        pathDelimiter: string;
        wildcard: string;
        delimiters: {
            binding: string;
            propValue: string;
            modifier: string;
            filter: string;
        };
        structuralDirectives: readonly string[];
        modifiers: {
            flags: readonly string[];
            keyValue: readonly string[];
            eventNamePrefix: string;
        };
        indexParam: {
            prefix: string;
            maxDepth: number;
        };
        bindingTypes: {
            elseKeyword: string;
            spread: string;
            eventPropertyPrefix: string;
            explicitPropertyPrefix: string;
            propNamespaces: {
                eventToken: string;
                command: string;
                class: string;
                attr: string;
                style: string;
            };
        };
    };
    /** The built-in filter names: the core set, then the formats add-on's. */
    filters: string[];
    filterMeta: Record<string, IFilterMeta>;
    filterAliases: Readonly<Record<string, string>>;
    declarationAliases: Readonly<Record<string, string>>;
    apiAliases: Readonly<Record<string, string>>;
    /** Reserved lifecycle hooks. */
    reservedLifecycle: readonly string[];
    /** Reserved state keys and `$` namespaces. */
    reservedStateApi: readonly string[];
    /** A state's `$behavior` options (4.0): each key, the type of its value and its value when left out. */
    behaviorOptions: Readonly<Record<string, {
        type: "boolean";
        default: boolean;
    }>>;
    /** The add-on names `$features` and the root `<wcs-state features>` take (4.0). */
    features: readonly string[];
    /** What a native element's `command.<method>:` may call, by tag; `*` is every element's (4.0, the native-commands add-on). */
    nativeCommands: Readonly<Record<string, readonly string[]>>;
}
declare function getWcsManifest(): IWcsManifest;

interface IContractObservable {
    readonly event?: string;
}
interface IContractComponent {
    readonly observables?: Readonly<Record<string, IContractObservable>>;
    readonly inputs?: Readonly<Record<string, unknown>>;
    readonly commands?: Readonly<Record<string, unknown>>;
}
interface IContractManifest {
    readonly manifestExtensions?: {
        readonly "wcstack.types"?: {
            readonly components?: Readonly<Record<string, IContractComponent>>;
        };
        readonly [namespace: string]: unknown;
    };
}
type ContractEvent = {
    /** One component's contract was read from the manifest; `loaded`: its tag is registered. */
    readonly type: "contract:manifest-read";
    readonly tag: string;
    readonly loaded: boolean;
} | {
    /** A manifest namespace the runtime does not interpret. */
    readonly type: "contract:unsupported-extension";
    readonly namespace: string;
} | {
    /** The manifest and the live declaration disagree (the live one is authoritative). */
    readonly type: "contract:drift";
    readonly reason: "component-not-loaded" | "missing-member" | "event-mismatch";
    readonly tag: string;
    readonly member?: string;
    readonly sidecarEvent?: string;
    readonly liveEvent?: string;
};
declare function analyzeContract(manifest: IContractManifest): readonly ContractEvent[];

/**
 * Installs every add-on, applies `config` and registers `<wcs-state>` (in `registry`, the global one
 * by default). When another copy of @wcstack/state, of another version, defined `<wcs-state>` first,
 * this copy does nothing and warns `[wcs/package-twice]` once (`/core`'s bootstrapState does not check).
 */
declare function bootstrapState(config?: IWritableConfig, registry?: CustomElementRegistry): void;

declare global {
    interface HTMLElementTagNameMap {
        "wcs-state": IStateElement;
        "wcs-ssr": Ssr;
    }
}

export { Ssr, TRUSTED_TYPES_POLICY_SLOT, VERSION, WCS_MANIFEST_VERSION, analyzeContract, bootstrapState, buildBindings, builtinFilterAliases, builtinFilterMeta, defineState, getBindingsReady, getConfig, getTrustedTypesPolicy, getWcsManifest, setTrustedTypesPolicy };
export type { ContractEvent, FilterArgType, FilterResultType, IBindingErrorInfo, IContractManifest, IFilterMeta, ISsrElement, IStateElement, IWcsManifest, TrustedTypesPolicy as IWcsTrustedTypesPolicy, IWritableConfig, IWritableTagNames, WcsPathValue, WcsPaths, WcsStateApi, WcsThis };
