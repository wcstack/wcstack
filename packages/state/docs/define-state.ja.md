# `defineState()` — 型付き状態定義

## 概要

`defineState()` は `@wcstack/state` の状態オブジェクトに TypeScript の型サポートを追加するユーティリティ関数です。ランタイムでは**アイデンティティ関数**（引数をそのまま返す）としてのみ動作し、オーバーヘッドはゼロです。すべての型付けは `ThisType<>` による型レベルの処理です。

`defineState()` でラップすることで、以下が得られます:

- **型付き `this`** — メソッドや getter 内でのプロパティアクセスが型チェックされる
- **ドットパス自動補完** — `this["users.*.name"]` が IDE で `string` として解決される
- **State Proxy API の型** — `$getAll`, `$postUpdate`, `$1`〜`$9` 等が `this` 上で型付け

import 元は **`@wcstack/state/define`** にしてください: このエントリは `defineState` と型だけを持ち、ランタイムを含みません。`@wcstack/state` から `defineState` を import しても動きますが、エンジン全体が一緒に読み込まれます。

## 基本的な使い方

### TypeScript

```typescript
import { defineState } from '@wcstack/state/define';

export default defineState({
  count: 0,
  users: [] as { name: string; age: number }[],

  increment() {
    this.count++;            // ✅ number
    this["users.*.name"];    // ✅ string
  },

  get "users.*.ageCategory"() {
    return this["users.*.age"] < 25 ? "Young" : "Adult";
  }
});
```

### JavaScript（JSDoc / `checkJs`）

```javascript
import { defineState } from '@wcstack/state/define';

export default defineState({
  count: 0,
  increment() {
    this.count++;  // ✅ checkJs 有効時に型チェック
  }
});
```

bare specifier `@wcstack/state/define` を解決するのはバンドラか import map です。どちらも無いページは、下の URL の形を使います。

### ビルドの無いページの state ファイル

ビルドの無いページの `<wcs-state src="./state.js">` のファイルでは、`@wcstack/state/define` を解決できるのは import map だけで、厳しい CSP のページではインラインの import map にハッシュか nonce が要ります。代わりに `defineState` をファイルの URL から import し —— `define.js` はランタイムを持ちません —— tsconfig の `paths` で同じ URL をインストールしたパッケージの型に写します:

```javascript
// public/state.js
import { defineState } from "https://cdn.jsdelivr.net/npm/@wcstack/state@4.32.0/dist/define.js";

export default defineState({
  question: "",
  clear() {
    this.questoin = "";   // TS2551: Property 'questoin' does not exist … Did you mean 'question'?
  },
});
```

```json
{
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "allowJs": true,
    "checkJs": true,
    "noEmit": true,
    "paths": {
      "https://cdn.jsdelivr.net/npm/@wcstack/state@4.32.0/dist/define.js": ["./node_modules/@wcstack/state/dist/define.d.ts"]
    }
  },
  "include": ["public/**/*.js"]
}
```

インストールするのは URL に固定したのと同じ版です（`npm install -D @wcstack/state@4.32.0 typescript`）。これで `tsc --noEmit` —— または [`wcs-tsc`](../../typescript/README.ja.md)。ページのインラインスクリプトも検査し、この URL は `paths` で解決したままです —— がファイルの `this` に型を付けます。import が無ければ、コンパイラにとってファイルはただの JavaScript です: オブジェクトリテラルは開いていて、`this.questoin = ""` が通ります。

**何も import できないファイル** —— サーバーも読むファイルや、ほかのサイトに取りに行かせたくないファイル —— には、関数そのものを書きます。`defineState` は渡されたものを返すだけなので、要るのは型だけで、それはコメントで名指せます。

```javascript
// public/state.js
/** @type {typeof import("@wcstack/state/define").defineState} */
const defineState = (state) => state;

export default defineState({
  // …
});
```

名前は `defineState` のままにしてください。`wcs-schema`・`wcs-validate`・VS Code 拡張はこの名前を探します。

### HTML インラインスクリプト

```html
<wcs-state>
  <script type="module">
    import { defineState } from '@wcstack/state/define';
    export default defineState({
      count: 0,
      increment() { this.count++; }
    });
  </script>
</wcs-state>
```

ブラウザでは bare specifier に import map のエントリが必要です — たとえば `"@wcstack/state/define": "https://cdn.jsdelivr.net/npm/@wcstack/state@4/dist/define.js"`（jsDelivr の `/npm/` パスは `exports` を読まないので、ファイル名まで書きます）。

インラインスクリプトは JavaScript です — ブラウザは JavaScript として実行します。4.26から、`wcs-tsc` と VS Code 拡張も JavaScript として検査します: JSDoc の型が効き（`/** @type {Reservation[]} */ pickups: []`、`/** @param {number} n */`、`/** @typedef {import("./api").Reservation} Reservation */`）、TypeScript の構文 — `const n: number`・`set(v: string)`・`items: [] as string[]`・`import type` — はエラー（TS8010 など）になります。ブラウザでは `SyntaxError` になるからです。4.25 までは TypeScript として読んでいたので、JSDoc は無視され、TypeScript の構文が通っていました。JSDoc のコメントは独立した行に書いてください: TypeScript は、同じ行の `{` や `,` に続くコメントを次の宣言の JSDoc にしません。（[docs/typescript.ja.md](../../../docs/typescript.ja.md) §4）

## 仕組み

`defineState<T>()` は渡されたオブジェクトリテラルから型 `T` を推論します。`ThisType<WcsThis<T>>` を適用することで、メソッドや getter 内の `this` が以下の型になります:

```
WcsThis<T, N> = T & WcsStateApi<N> & WcsPathAccessor<T>
```

| レイヤー | 提供する型 |
|---|---|
| `T` | 直接プロパティ — `this.count`, `this.users`, `this["users.*.ageCategory"]` |
| `WcsStateApi<N>` | Proxy API — `this.$getAll()`, `this.$postUpdate()`, `this.$1`〜`$9`, `this["$streamStatus.<name>"]`, `this.$command.<name>` |
| `WcsPathAccessor<T>` | ドットパス解決 — `this["users.*.name"]`, `this["cart.items.*.price"]` |

`N` は `$commandTokens` に書いた名前の union です（4.26から）。`defineState` が推論するので、`this.$command` は宣言した token だけを持ちます。`$commandTokens` が無いとき、または型引数を `<T>` だけ渡したとき（`defineState<MyState>({ … })`）は `N` が `string` で、`$command` は今までどおり `Record<string, …>` です。3 つ目の型引数 `S` は `$on` のハンドラに型を付けるためのもので（[event token のハンドラ（`$on`）](#event-token-のハンドラon)）、書くことはありません。

何でも受け付ける索引シグネチャはありません: ブラケットアクセスに型が付くのは、キーが上のいずれかのパスであるときだけです。そのため存在しないパス（`this["users.*.nmae"]`）は型エラーになり、動的パスも同様です（[動的パスには型が付かない](#動的パスには型が付かない)）。例外が 1 つあります: 戻り値の型が推論される getter の中では、戻り値が依存する読みが `any` になります（[戻り値の型が推論される getter](#戻り値の型が推論される-getter)）。

## ドットパス型解決

### `WcsPaths<T>` — パス生成

`WcsPaths<T>` は型からドット区切りの全パスを union として生成します。配列は `*` をワイルドカードとして使用します。

```typescript
import type { WcsPaths } from '@wcstack/state/define';

type AppState = {
  count: number;
  users: { name: string; age: number }[];
  cart: { items: { price: number }[] };
};

type Paths = WcsPaths<AppState>;
// = "count"
// | "users" | "users.*" | "users.*.name" | "users.*.age"
// | "cart" | "cart.items" | "cart.items.*" | "cart.items.*.price"
```

**ルール:**

| プロパティ型 | 生成されるパス |
|---|---|
| プリミティブ (`string`, `number` 等) | `key` のみ |
| プレーンオブジェクト | `key` + 再帰的サブパス (`key.subKey`) |
| プレーンオブジェクトの配列 | `key`, `key.*` + 再帰的サブパス (`key.*.subKey`) |
| プリミティブの配列 | `key`, `key.*` |
| 組み込みオブジェクト (`Date`, `Map`, `Set`, `RegExp` 等) | `key` のみ（再帰なし） |
| 関数（メソッド） | 完全に除外 |
| `$` で始まるキー（`$stream`, `$watch`, `$connectedCallback` など） | 完全に除外 |

**再帰の深さ制限:** 最大4レベル（コンパイル性能の確保）。

### `WcsPathValue<T, P>` — パス値解決

`WcsPathValue<T, P>` は指定されたドットパスの値の型を解決します。

```typescript
import type { WcsPathValue } from '@wcstack/state/define';

type AppState = {
  cart: { items: { price: number; qty: number }[] };
};

type A = WcsPathValue<AppState, "cart.items.*.price">; // number
type B = WcsPathValue<AppState, "cart.items.*">;        // { price: number; qty: number }
type C = WcsPathValue<AppState, "cart">;                 // { items: { price: number; qty: number }[] }
```

**解決順序:**

1. `T` の直接キー（computed getter 含む。例: `"users.*.ageCategory"`）
2. `K.*` — 配列要素型
3. `K.rest` — オブジェクト/配列の再帰的走査

### 多重ワイルドカード

ネストされた配列の複数ワイルドカードに完全対応:

```typescript
type State = {
  categories: {
    label: string;
    products: { name: string; price: number }[];
  }[];
};

type Paths = WcsPaths<State>;
// 含まれるパス:
// "categories.*.products.*.name"
// "categories.*.products.*.price"
// "categories.*.label"
// 等

type V = WcsPathValue<State, "categories.*.products.*.name">; // string
```

### 再帰パス（`**`）

`$recursion` を宣言した state では、`this` 経由で再帰パスを読めます。`**` は深さの族そのものを
表し、有限のパスのユニオンでは列挙できないので、これらのパスはパターン索引シグネチャで
`any` になります:

```typescript
export default defineState({
  nodes: [] as { value: number; children: any[] }[],
  $recursion: { "nodes.*": "children.*" },
  get "nodes.**.total"(): number {
    return (this["nodes.**.value"] as number)
      + (this.$getAll("nodes.**.children.*.total") as number[]).reduce((a, b) => a + b, 0);
  },
});
```

`any` になるのは実際に `**` を含むキーだけです（再帰 getter の中でノード自身に束縛される素の
`this["nodes.**"]` も含みます）。通常のドットパスは解決された値の型を保ち、綴り間違いは従来どおり
型エラーになります。VS Code 拡張の preamble も同じシグネチャを宣言しているので、エディタと `tsc` の
判定は一致します。README の [再帰パス](../README.ja.md#再帰パスrecursion) 節と
[state-recursive-path-design.md](../../../docs/state-recursive-path-design.md) も参照してください。

## State Proxy API (`WcsStateApi`)

`defineState()` 内の `this` で利用できるプロパティとメソッド:

### メソッド

| API | シグネチャ | 説明 |
|---|---|---|
| `$getAll` | `$getAll<V = any>(path: string, indexes?: number[]): V[]` | ワイルドカードパスにマッチする全値を取得。`indexes` はワイルドカードに対する前方一致の接頭辞（`[]` = 全件）。省略時はループ文脈から取る |
| `$setAll` | `$setAll<V = any>(path: string, indexes: number[], value: V \| ((current: V, ...indexes: number[]) => V \| undefined)): number` | ワイルドカードパスにマッチする全アドレスへ書き込む（ブロードキャストまたは mapper）。配列と `{ spread: true }` を取る 2 つ目のオーバーロードは、各アドレスに 1 件ずつ配る。戻り値は書き込んだアドレス数 |
| `$postUpdate` | `$postUpdate(path: string): void` | パスの更新を手動トリガー |
| `$resolve` | `$resolve(path: string, indexes: number[], value?: any): any` | ワイルドカードを特定インデックスで解決して読む（引数 2 つ）・書く（引数 3 つ） |
| `$dependOn` | `$dependOn(path: string): void` | 依存関係を手動登録 |
| `$untracked` | `$untracked<T>(fn: () => T): T` | fn 実行中の依存追跡（動的依存・`$1` インデックス依存）を抑止して値を読む |
| `$eq` | `$eq(path: string, key: unknown): boolean` | 鍵付き選択: `path` の値が `key` と等しいか |
| `$eqPath` | `$eqPath(path: string, keyPath: string): boolean` | 鍵を `keyPath`（ワイルドカードは評価中の行で解決）から読む `$eq` |
| `$eqIndex` | `$eqIndex(path: string, level?: number): boolean` | 評価中の行の index を鍵にする `$eq` |

挙動は README の [Proxy API](../README.ja.md#proxy-api) 節と [鍵付き選択](../README.ja.md#鍵付き選択eq--eqpath--eqindex) 節にあります。3.x の名前 `$trackDependency` / `$untrackDependency` は型にありません。ランタイムでは、`diagnostics` アドオンが入っていれば（`@wcstack/state`・`/auto`）読んだ時点で `[wcs/name-alias]` を throw し、入っていなければ `undefined` を読みます。

### プロパティ

| API | 型 | 説明 |
|---|---|---|
| `$stateElement` | `HTMLElement` | `<wcs-state>` 要素への参照 |
| `$command` | `Record<N, { emit(...args: any[]): any }>` | `$commandTokens` で宣言した command token。4.26から `N` は宣言した名前: token の綴りの誤りは型エラーになり、`noUncheckedIndexedAccess` でも `this.$command.reload` は「undefined かもしれない」になりません。`$commandTokens` が無ければ `Record<string, …>` |
| `$streamStatus` / `$streamError` | `Record<string, …>` | `$stream` のコンパニオン名前空間（このオブジェクト経由の読みは依存を登録しない） |
| `this["$streamStatus.<name>"]` / `this["$streamError.<name>"]` | `"idle" \| "active" \| "done" \| "error"` / `unknown` | getter 内で使う、追跡される形 |
| `$1` 〜 `$9` | `number` | ループインデックス変数（値は0始まり、名前は1始まり）。ランタイムは `$128` まで解決しますが、型は `$9` までです |

### ライフサイクルコールバック

状態オブジェクトのメソッドとして定義:

```typescript
defineState({
  data: null as string | null,

  async $connectedCallback() {
    this.data = await fetch('/api/data').then(r => r.json());
  },

  $disconnectedCallback() {
    this.data = null;
  },

  $renderedCallback() {
    console.log('DOM updated');
  }
});
```

3.x の名前 `$updatedCallback` は状態の読み込み時に throw します。`$renderedCallback` と書いてください。

### event token のハンドラ（`$on`）

`$on` のハンドラは `handler(state, event, ...listIndexes)` と呼ばれます — state の Proxy、`eventToken.<property>:` の結び付けで要素が発火したイベント、続いてループのインデックス — そして中の `this` は `undefined` です。4.26から `defineState` がこれらの引数に型を付けるので、`strict` でもハンドラに注釈は要りません:

```typescript
export default defineState({
  count: 0,
  $commandTokens: ["reload"],
  $eventTokens: ["picked", "loaded"],
  add(n: number) { this.count += n; },
  $on: {
    picked(state, event, index) {          // state: state、event: CustomEvent、index: number
      state.count = index;                 // 型が付く。state.cuont はエラー
      state.add(1);
      state.$command.reload.emit(event.detail);
    },
    loaded: (state, event: CustomEvent<{ total: number }>) => {   // event を絞る注釈も書ける
      state.count = event.detail.total;
    },
  },
});
```

- `state` は state のデータの型・getter・Proxy API・ドットパスを持ちます。メソッドは呼べますが型は `any` で、そこでは引数を検査しません（state 全体から `state` の型を作ると、TypeScript が state の型を推論できなくなるため。メソッドと getter の `this` は完全な型のままです）。
- `event` は `detail` が `any` の `CustomEvent` です — wc-bindable の既定の getter が読むものです。絞るには注釈を書きます（`CustomEvent<{ total: number }>`、ふつうのイベントを発火する要素なら `Event`）。
- `this` は `void` です: 使うと型エラーになります。実行時には throw するからです（diagnostics の後付けは `[wcs/on-handler-this]` と言います）。
- 4.25 までは引数が暗黙の `any` で、定義そのものから `state` の型を作る（`WcsThis<typeof state>`）と循環します（TS7022）。

## `$stream` 宣言

`$commandTokens` / `$eventTokens` / `$on` と並んで、状態オブジェクトは `$stream` 宣言マップを認識します。各エントリは非同期プロデューサー（async iterable / async generator / `ReadableStream`）を単一のリアクティブプロパティに畳み込みます:

```typescript
import { defineState } from '@wcstack/state/define';

// (args, AbortSignal) => AsyncIterable | ReadableStream のプロデューサーなら何でもよい
declare function llmStream(prompt: string, signal: AbortSignal): AsyncIterable<string>;

export default defineState({
  draft: "",
  prompt: null as string | null,  // null: まだ何も尋ねていない —— 実行しない（4.33から）
  answer: "",  // ランタイムでは stream の所有物。先に宣言しておくと `this.answer` が string 型になる

  ask() { this.prompt = this.draft; },

  $stream: {
    answer: {
      args:    (state) => state.prompt,                          // ここで読んだパスが restart を駆動する
      source:  (prompt: string, signal) => llmStream(prompt, signal),
      fold:    (acc: string, token: string) => acc + token,
      initial: "",
    },
  },
});
```

stream は `$connectedCallback` の後に起動し、各チャンクを `this.answer` に畳み込み、`args` 内で読んだパスが変化するたびに restart（abort → `initial` リセット → 新 run）します。ランタイム状態は読み取り専用のコンパニオンパス `$streamStatus.answer` / `$streamError.answer` として公開されます。

4.33から、`defineState` は宣言に型を付けます:

- **エントリの関数。** `args` は state を受け取り、その型は `$on` ハンドラの `state` と同じです。`source` は第 2 引数に `AbortSignal` を受け取り、第 1 引数 —— `args` の戻り値 —— は `any`、`fold` の引数も `any` です: 狭めるには注釈してください。`strict` の下でも、注釈の要る引数はありません。`source` は必須です。
- **`this` の上の値。** stream の値はその名前で `this` から読めます。型は `any`、または状態が同じ名前で宣言したプロパティの型です（上の `answer: ""`）。宣言した値は、stream の起動時に `initial` で上書きされます。
- **コンパニオン。** `this.$streamStatus` / `this.$streamError` と、ドット形の `this["$streamStatus.answer"]` / `this["$streamError.answer"]` は、`$stream` に宣言した名前だけを取ります: 宣言していない名前は型エラーです。status は `"idle" | "active" | "done" | "error"`、error は `unknown` です。`WcsStateApi` は stream の名前を第 2 型引数（既定は `string`）に取る型エイリアスになり、`interface` の宣言とは併合できません。

4.32 までは、エントリの関数に文脈型が無く（`strict` の下ではどの引数にも注釈が要りました）、状態が `answer` を宣言していなければ `this.answer` は型エラーで、コンパニオンはどんな名前でも取りました。

完全な契約 — 協調キャンセル・有界 fold 規範・バリデーション・ライフサイクル — は [Streams](./streams.ja.md) を参照してください。

## 使用例

### カウンター

```typescript
import { defineState } from '@wcstack/state/define';

export default defineState({
  count: 0,
  increment() { this.count++; },
  decrement() { this.count--; },
});
```

### ユーザーリストと computed プロパティ

```typescript
import { defineState } from '@wcstack/state/define';

export default defineState({
  users: [
    { name: "Alice", age: 30 },
    { name: "Bob", age: 25 },
  ] as { name: string; age: number }[],

  get "users.*.ageCategory"() {
    const age = this["users.*.age"]; // number（WcsPathAccessor 経由）
    if (age < 25) return "Young";
    if (age < 35) return "Adult";
    return "Senior";
  },
});
```

### ショッピングカートと getter チェーン

```typescript
import { defineState } from '@wcstack/state/define';

type CartItem = { productId: number; quantity: number; unitPrice: number };

export default defineState({
  taxRate: 0.1,
  cart: {
    items: [] as CartItem[],
  },

  get "cart.items.*.subtotal"() {
    return this["cart.items.*.unitPrice"] * this["cart.items.*.quantity"];
  },

  get "cart.totalPrice"() {
    const prices = this.$getAll("cart.items.*.subtotal", []) as number[];
    return prices.reduce((sum, v) => sum + v, 0);
  },

  get "cart.tax"() {
    return this["cart.totalPrice"] * this.taxRate;
  },

  get "cart.grandTotal"() {
    return this["cart.totalPrice"] + this["cart.tax"];
  },

  onDeleteItem(_event: Event) {
    const index = this.$1; // number — ループインデックス
    this["cart.items"] = this["cart.items"].toSpliced(index, 1);
  },
});
```

### イベントハンドラとループインデックス

```typescript
import { defineState } from '@wcstack/state/define';

export default defineState({
  items: [] as { name: string }[],

  onDelete(_event: Event) {
    const index = this.$1; // ループインデックス（0始まり）
    this.items = this.items.toSpliced(index, 1);
  },
});
```

ハンドラはイベントの後ろにループインデックスも受け取ります（`onDelete(event, index)`）。型は `number` にしてください。

### 非同期データ読み込み

```typescript
import { defineState } from '@wcstack/state/define';

export default defineState({
  loading: false,
  error: null as string | null,
  users: [] as { id: number; name: string }[],

  async $connectedCallback() {
    this.loading = true;
    try {
      const res = await fetch('/api/users');
      this.users = await res.json();
    } catch (e) {
      this.error = String(e);
    } finally {
      this.loading = false;
    }
  },
});
```

## 既知の制限事項

### 戻り値の型が推論される getter

getter の型は `T` の一部で、`this` の型を決めるのはその `T` です — そのため戻り値の型注釈が無い getter では、TypeScript はこの循環を断つために、戻り値が依存する `this` の読みを `any` にします。そのような getter の中では、その依存の連鎖にある綴り間違いのパスは報告されず、`this` のメソッドに型引数を付けるとエラーになります:

```typescript
defineState({
  items: [] as { price: number }[],
  get total() {
    // ❌ this.$getAll<number>(...) — TS2347「Untyped function calls may not accept type arguments」
    // ✅ 代わりに結果をアサーションする:
    const prices = this.$getAll("items.*.price", []) as number[];
    return prices.reduce((s, v) => s + v, 0);
  },
  get checked(): number {
    // ✅ 戻り値の型を注釈すれば `this` は完全に型付けされる（綴り間違いもエラー）
    return this.$getAll<number>("items.*.price", []).length;
  },
});
```

メソッドは影響を受けません。戻り値が依存しない読みも同様です。getter の本体を型チェックさせたいときは、戻り値の型を注釈してください — JavaScript では JSDoc で（`/** @returns {number} */ get total() { … }`）。インラインの `<wcs-state>` のスクリプトでは書かなくてもかまいません: 4.6.2 から、`wcs-tsc` と VS Code 拡張は、検査するコードの中で `this` を読み JSDoc の戻り値の型を持たない getter の戻り値の型を `any` にするので（4.26からは JSDoc の `/** @returns {any} */`）、その本体も検査されます（[docs/typescript.ja.md](../../../docs/typescript.ja.md) §4）。

### 動的パスには型が付かない

`WcsThis<T>` には何でも受け付ける索引シグネチャが無いため、実行時に組み立てたパスは型付きのキーになりません。`strict` では `` this[`items.${i}.name`] `` はエラーです（TS7053「Element implicitly has an 'any' type」）。そのようなアドレスは、インデックスを別に渡す `$resolve`（戻り値は `any`）で読み書きするか、キャストしてください:

```typescript
defineState({
  items: [] as { name: string }[],
  rename(i: number, name: string) {
    // ❌ this[`items.${i}.name`] = name;             — TS7053
    this.$resolve("items.*.name", [i], name);         // ✅
    // (this as Record<string, any>)[`items.${i}.name`] = name;   // ✅ これも可
  },
});
```

### 再帰の深さ制限

`WcsPaths<T>` はコンパイル時間の増大を防ぐため、再帰を4レベルに制限しています。極端に深い構造では、第4ネストレベルを超えるパスは生成されません。

## HTML に届ける: `wcs-schema` → `wcs-validate`

`defineState` が型を付けるのは state ファイルです。それをバインドする HTML には何も伝わりません — 静的検証器（`wcs-validate`・VS Code 拡張）は state を型チェッカーでなく正規表現アナライザで読むので、`users: [] as { name: string }[]` の `users.*.name` はそこでは解決できません。型を向こう側へ渡すには、同じファイルから [`@wcstack/typescript`](../../typescript/README.ja.md) で sidecar の `stateSchema` を生成します:

```bash
npx wcs-schema emit src/state.ts        # TS の型から wcstack.manifest.json を書く
npx wcs-validate --strict index.html    # 型に無いパスは error に、偽警告は消える
```

`wcs-schema check src/state.ts` は manifest が型から乖離すると CI を落とします。wcstack アプリの TypeScript の話全体は [docs/typescript.ja.md](../../../docs/typescript.ja.md) にまとめています。

## エクスポートされる型

`@wcstack/state/define` は関数と下の型をエクスポートします。`@wcstack/state` と `@wcstack/state/core` も同じ名前をエクスポートします。

| 型 | 説明 |
|---|---|
| `defineState<T, N, S>(definition): T` | `ThisType<WcsThis<T, N>>` 付きアイデンティティ関数。`N`（`$commandTokens` の名前）と `S`（`$on` のハンドラ用）は推論される — 型引数を渡すなら `<T>` だけ |
| `WcsThis<T, N = string>` | state メソッド/getter 内の `this` の型 |
| `WcsStateApi<N = string>` | Proxy API インターフェース（`$getAll`, `$postUpdate`, `$1`〜`$9`, `$command` 等） |
| `WcsPaths<T>` | 型 `T` の全ドットパスの union |
| `WcsPathValue<T, P>` | 型 `T` のパス `P` における値の型 |
