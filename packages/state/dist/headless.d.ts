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
 * `@wcstack/state/headless` — a page's state object without a page (docs/headless-state-design.md):
 *
 *   import { createHeadlessState } from "@wcstack/state/headless";
 *   import definition from "./state.js";
 *   const state = createHeadlessState(definition);   // one per request
 *   state.write((s) => { s.price = 100; });
 *   state.read((s) => s.total);
 *
 * The engine with the add-ons that need no DOM and the diagnostics' sentences, as a bundle of its own
 * (dist/headless.js): an entry in the split build would cut the core's chunks differently and make
 * every `/core` page download more. No element connects, so `$watch` / `$stream` never start and no
 * lifecycle callback runs.
 */

/** A state made by `createHeadlessState`. The callbacks receive what `this` is in the state's methods. */
interface HeadlessState<T> {
    /** Runs `fn` (synchronous) with the state read-only, and returns its result: a write in it throws. */
    read<R>(fn: (state: WcsThis<T>) => R): R;
    /** Runs `fn` with the state writable, and returns its result. */
    write<R>(fn: (state: WcsThis<T>) => R): R;
    /**
     * Calls `fn` after a change, until the returned function is called: once before a `write` that changed something
     * returns, and once per microtask for what a method writes after an `await`. For a UI library's store
     * (React's `useSyncExternalStore`).
     */
    subscribe(fn: () => void): () => void;
    /**
     * Another value after each change, to compare only (`===`). The engine changes arrays and objects in place, so
     * their references do not tell.
     */
    readonly version: object;
}
/**
 * Makes a state from a copy of `definition` — the object a `<wcs-state>` would load. The engine writes
 * into its state object, and a server's requests share the module it comes from: without the copy, what
 * one request wrote would be there for the next.
 */
declare function createHeadlessState<T extends Record<string, any>>(definition: T): HeadlessState<T>;

export { createHeadlessState };
export type { HeadlessState };
