# WcStack IntelliSense

[@wcstack/state](https://github.com/wcstack/wcstack) 5.0 用の VSCode 拡張。HTML 内の `<wcs-state>` インラインスクリプトと `data-wcs` 属性にTypeScript 言語機能を提供します。

> **@wcstack/state 5.0。** 同梱のパーサと manifest は 5.0 のもので、検査は 5.0 の規則に従います: 5.0 で外れたもの（`#sync=`・`$behavior` の `sameValueGuard` / `enableDirectionalInitialSync`・後付け `v5-migration`・`<wcs-storage key>`・`attr.on*:`）は、書き換え先を添えて error で報告します。5.0 が既定にしたもの（`#prevent` の無い送信・URL から導かれる basename・`value:` より前の `radio:`・イベントに直結したコマンド）の警告は外れました。`on…#delegate:` を理解します。4.x のプロジェクトでは拡張 2.27.x を使ってください（2.27.0 は 4.34 を同梱し、5.0 で変わる形を `wcs/v5-migration` の案内で知らせます）。3.x では 1.21.x です。

## Features

### Inline Script Type Support

`<wcs-state>` 内の `<script type="module">` で TypeScript の型補完が動作します。`import` や `defineState()` の記述は不要です。

```html
<wcs-state>
  <script type="module">
export default {
  count: 0,
  users: [{ name: "Alice", age: 30 }],

  increment() {
    this.count++;              // number
    this["users.*.name"];      // string
    this["users.*.age"];       // number
    this.$getAll("users.*.age"); // WcsStateApi
  },

  get "users.*.ageCategory"() {
    return this["users.*.age"] < 25 ? "Young" : "Adult";
  }
};
  </script>
</wcs-state>
```

**TypeScript 7.1。** `@wcstack/typescript` 5.0（experimental）から、このパッケージはこの拡張の言語プラグインから作った TypeScript 7.1 の content mapper でもあります（[`docs/typescript-content-mapper.ja.md`](../../docs/typescript-content-mapper.ja.md)）。ワークスペースの `tsconfig.json` がそれを名指し、信頼したワークスペースで TypeScript 7 の VS Code 拡張が動いていると、`<wcs-state>` のスクリプトにはこの拡張の隣で TypeScript 自身のサーバーも答え、同じ診断が 2 つ並びます。この拡張のものだけにするには `"js/ts.contentMappers.enabled": false` を設定してください。この拡張の振る舞いはまだ変えていません。

### Attribute Binding Completions

`data-wcs` 属性値でプロパティ名、状態パス、フィルタ名の補完候補が表示されます。

- `data-wcs="` → `textContent`, `class.`, `style.`, `onclick`, `for`, `if` ...
- `data-wcs="textContent: ` → `count`, `users`, `users.*.name` ...
- `data-wcs="textContent: count|` → `gt`, `eq`, `upper`, `trim` ...
- `data-wcs="onclick#` → `prevent`, `stop`, `ro`, `direct`, `delegate`（`direct` は 4.0 の修飾子。`on*:` を root へ委譲せず、その要素に直接リスナーを付ける — 5.0からはどの `on*:` もそうする。`delegate` は 5.0から、root の 1 つの聞き手からハンドラを走らせる — delegation の後付け）
- `data-wcs="for: ` → 配列型のパスのみ表示
- `data-wcs="onclick: ` → メソッドと `$command.<name>` のみ表示
- `data-wcs="command.play: ` → `$command.<name>`（`$commandTokens` 宣言由来）のみ表示
- `data-wcs="eventToken.value: ` → `$eventTokens` 宣言のトークン名のみ表示

#### for コンテキスト補完

`<template data-wcs="for: items">` 内では、省略パス（`.name`, `.age`）の補完候補が自動生成されます。

```html
<wcs-state>
  <script type="module">
export default {
  items: [{ name: "Alice", age: 30 }]
};
  </script>
</wcs-state>

<template data-wcs="for: items">
  <!-- data-wcs="textContent: " で .name, .age が候補に表示 -->
  <span data-wcs="textContent: .name"></span>
</template>
```

パターンパス（`items.*.name`）や省略パス（`.name`）は `<template for>` の外側では補完候補に含まれません。

パス候補は `<wcs-state>` スクリプト（と JSON state）から導出します。入れ子の配列も辿り（`a.*.b.*.c`）、`$stream` のエントリは値プロパティと `$streamStatus.<name>` / `$streamError.<name>` に、`$listKeys` の宣言は初期値が `[]` のリストパス（リスト自体・`.*`・`.length`・キーフィールド。それ以外の行フィールドは含まない）になります。

初期値が `[]` のリストの**行の形**は、行を足す / 置き換える代入式の行リテラルから読みます — `this.items = this.items.concat({ id, kind: "general" })`、`.toSpliced(i, n, { … })`、`.with(i, { … })`、`[...this.items, { … }]` / `[{ … }, ...this.items]` — スクリプト内のどこにあっても（メソッド・getter・`$connectedCallback`・`$watch` ハンドラ）対象です。行を作り直す代入は、行を返す getter と同じく読みます: `this.rows = [...this.items].map((c) => ({ id: c.id, label: c.name }))`・`this.rows = this.items.filter(Boolean).map((c) => { return { … }; })`・`this.rows = (await res.json()).map((r) => ({ … }))` はコールバックのリテラルを行とし、`this.visible = this.items.filter(…)` は `items` の行を写します。`Array.from({ length: n }, (_, i) => ({ … }))` / `Array.from(source, (x) => ({ … }))` の mapper と、`[...Array(n).keys()]` に続く `map` も同じです。本体から結果を読めない getter（`return buildRows(this.sound)`）は、前に JSDoc の `@returns {T}` か `@type {T}` を書いて宣言します — どちらも TypeScript と同じく getter の結果の型です。オブジェクトリテラルを種にしたキー（`fieldErrors: {}`）には、そこへ代入したオブジェクトリテラルのキーを足します（`this.fieldErrors = { date: "…" }` → `fieldErrors.date`。種のキーとの和。リテラルの中の spread は追いません）。既に配列と分かっているパスか、オブジェクトを種にしたパスにだけフィールドを足し、明示的な初期値を上書きしません。`$listKeys` の宣言は「これはリストである」と伝えるもう一つの手段で、`$listKeys: { items: "id" }` だけで解析器は `items`・`items.*`・`items.length` とキーフィールド `items.*.id` を知ります —— 行についてそれ以上は知りません。変数で渡した行（`concat(row)`）は読めないので、その場合は `stateSchema` を宣言してください。

### wcs-* タグ補完（HTML Custom Data）

拡張は [`wcs.html-data.json`](./wcs.html-data.json) を同梱します — 各 I/O パッケージの
`static wcBindable` サーフェスと `observedAttributes` から生成される
[VS Code HTML custom data](https://github.com/microsoft/vscode-custom-data) です
（`npm run emit:builtin-tags` で再生成。コミット済みバンドルとの鮮度は CI がゲートします）。
`<wcs-state>` の無い HTML ファイルでも次が効きます:

- 全 `wcs-*` 要素のタグ名補完（`<wcs-f` → `<wcs-fetch>`）
- タグ hover で契約面を表示 — バインド可能プロパティ・input・`command.*` 名 —
  パッケージ README へのリンク付き
- 属性補完（observedAttributes と input のミラー属性）
- `data-wcs` をグローバル属性として宣言（バインディング構文の要約付き）

標準の HTML 言語サービスを使う他エディタ（およびこの拡張を入れていない VS Code）でも、
ファイルをプロジェクトにコピーして `html.customData` 設定から参照すれば同じ補完が得られます:

```json
{ "html.customData": ["./wcs.html-data.json"] }
```

#### ステート名補完

`@` の後にステート名の補完が動作します。`data-wcs`、`{{ }}`、`<!--@@:-->` のすべての構文で利用可能です。

```html
<span data-wcs="textContent: count@"></span>  <!-- @の後にステート名候補 -->
<span>{{ count@ }}</span>                      <!-- 同様 -->
```

### Template Syntax Support

Mustache 構文 `{{ }}` とコメントバインディング構文 `<!--@@:-->` でも補完と診断が動作します。

```html
<!-- Mustache 構文 — パス・フィルタ・ステート名の補完が動作 -->
<p>{{ count|gt(0) }}</p>

<!-- コメントバインディング構文 — FOUC なし -->
<p><!--@@:count|gt(0)--></p>
<p><!--@@wcs-text:count--></p>
```

@wcstack/state 4.0 もコメントバインディングを束ねます（`$behavior: { enableMustache: false }` のページでも）。SSR の無いページで `<template>` の外の FOUC を避ける書き方として、引き続き勧めます。どちらの形も式は複数行にまたがってよく、拡張も複数行の式を検証します。`<textarea>` と `<title>` の中のコメントはブラウザが文字にするので束縛ではなく、検証もしません（その中の `{{ }}` はテキストノードなので束ねられ、そこでの FOUC の案内はコメントの形ではなく要素への束縛 — `<title data-wcs="textContent: …">`・`<textarea data-wcs="value: …">` — を勧めます）。

`{{ }}` はランタイムが束ねる場所でだけ読みます: テキストの中で、属性の値（`aria-current="{{ x }}"`）や HTML コメントの中ではありません。`<wcs-state>` が束ねるのは文書の `<body>`（とシャドウルート）で、`<head>` ではありません: 文書の `<head>` の `{{ }}` やコメント束縛（`<title>{{ pageTitle }}</title>`）は `wcs/template-syntax` の warning で、パスは検査しません（ルートの `<wcs-head>` は router を通して束ねられます）。ページの root の state が `$behavior: { enableMustache: false }` を宣言していれば — アイランドの横の CMS やサーバーのテンプレートの `{{ }}` — `{{ }}` はどれも束縛として検証しません。コメント束縛は検証します。設定は、拡張が読める場所の state から読みます（インライン・`json=`・`state=`・`src=` のファイル）。読めない state なら、`{{ }}` は従来どおり検証します。

### Hover・定義へ移動・参照の検索・インレイヒント

バインディングパスは HTML に直接書かれた実行時識別子なので、ソースマップ無しでナビゲーションが成立します。4 機能とも診断と同じ位置付き参照インデックスへのクエリです。

- **Hover**: バインディングパスに種別（data / computed / list / メソッド / command トークン / event トークン）・推定型・所属 state・宣言行を表示。`for` 短縮パスは展開後（`` `.name` → `users.*.name` ``）を表示。フィルタ名にはシグネチャ・説明・型変換（`number → string`）、修飾子（`#prevent` / `#ro` / `#direct` / `#delegate` / `#init=` / `#on<event>`）には意味説明（5.0 で外れた `#sync=` には出さない — `wcs/template-syntax` が言う）。4.0 で外れたフィルタ名（`uc`・`fix`・`substr` など）には書き換え先を表示。解決できないパスには何も出しません（誤ヒントゼロ）— ただし `src` 外部 state は「外部定義」と明示します。
- **定義へ移動**（F12）: `data-wcs` / `{{ }}` / `<!--@@:-->` のパスからインライン `<wcs-state>` スクリプト内の宣言へジャンプ。ドットパスは第 1 セグメントへフォールバック。`$command.<name>` は `$commandTokens` へ、event-token 配線は `$eventTokens` へ。`src` 外部 state のパスは `<wcs-state src=…>` タグへジャンプします。
- **参照の検索**（Shift+F12）: 双方向。バインディングパスから全チャネルの出現へ（短縮形は展開後パスと統合）、state スクリプト内の宣言名からそれを読む全バインディングへ（配下パス含む）。
- **インレイヒント**: `for` 短縮パスの後ろに展開後パス（`.name` `= users.*.name` — ランタイムが実際に行う属性書き換えと同一）、フィルタ鎖の末尾に結果型（`→ string`）、spread（`...: target`）に展開規模（`→ 13 props` — 組み込み wcs-* タグ限定。ユーザー定義タグは静的展開不能）。型が静的に決まらない場合はヒントを出しません。

Hover 本文の言語は `wcstack.messageLanguage` に従います（既定: VS Code の表示言語）。

### Binding Diagnostics

`data-wcs` 属性、`{{ }}` 構文、`<!--@@:-->` 構文のリアルタイム検証:

`data-wcs-ignore`（バインド属性の名前 + `-ignore`）の付いた要素の中は、要素自身の属性も含めて報告しません。ランタイムも、そのマークアップを束縛として読みません。

重大度の方針: **error** = ランタイムが throw する・束縛がけっして動かない、**warning** = 動くが黙って違うことをする、**info** = 助言。意図した例外: `wcs/wildcard-rank`（`for` の外のパターンパス・省略パス・ループの添字 #1401 / #1402、段数の不足 #1401、別のリストの `*` #1403）は、4.0 のランタイムでは初期化で throw しますが **warning** です — `for` のスコープはマークアップから組み立て直すので、どの形でも厳密とは限らないためです。CI で落としたいときは `wcs-validate --strict` を使ってください。（存在しないフィルタ `wcs/filter-unknown` は 2.0.0 まで「ページが実行時に自前のフィルタを登録できる」という理由で warning でしたが、それをする公開 API は 4.0 にも 3.x にもありません。組み込みに無いフィルタは必ず state を止めるので error です。）

`outerHTML:` / `outerText:` の検査（#203）は、state が束ねる `for` / `if` テンプレートを見ます: 文書の中のものと、文書の直下の構造でない `<template>` の中のものはその中身を state が束ねるときだけ — `<wcs-router>` の中の route の雛形と、`<wcs-layout layout="id">` が指すレイアウトの雛形（指す `<wcs-layout>` がどれも `enable-shadow-root` なら対象外 — 雛形は outlet の shadow root に置かれ、ページの state は束ねない）。アプリの JS が複製するだけの最上位の `<template id="tpl">` と、自前の `<wcs-state>` を持つ `<template>`（宣言的 shadow root・DCC）の中は見ません。`wcs/delegated-current-target` も同じ範囲です。どちらも router の既定（スクリプトでしか変えられない）を前提にします: タグ名が `wcs-router` / `wcs-layout`（`config.tagNames`）で、レイアウトが light DOM（`config.enableShadowRoot: false` — `true` にすると、ページの state が束ねないレイアウトの雛形も検査の対象になります）。`src` と `layout` を両方持つ `<wcs-layout>` は、router が `src` を読みますが、`layout` の雛形を数えます。生のマークアップから要素の入れ子を組み立て直します。終了タグの省略（`<li>…<li>`・`<p>…<div>`・表の行とセル）は直前に開いた要素だけを見て閉じる近似で（HTML のパーサの scope の規則のすべてではない）、`/>` は void 要素と `<svg>` / `<math>` の中だけで閉じたとみなします。引用符の無い `data-wcs` は、囲むテンプレートと要素の判定には読みますが、束縛そのものの検証は引用符付きの属性だけです。

| チェック | 例 | 診断 |
|---|---|---|
| 存在しないパス（パスの候補が取れないとき、拡張が読めない state の持ち分は黙る — 読めないボリューム `<wcs-state mount="cart" src="./cart.js">` のマウントパスの下とその祖先（`shop.cart` の `shop`）、ページの root の state が読めないときのボリュームの外。「読めない」は、読めない `src=`（reader が無い・URL・先頭 `/`・無いファイル）、素の `export default { … }` でない・トップレベルに spread のあるスクリプト、読み込み元の無い `<wcs-state>`（`setInitialState()` を待つ）。読めた空の state（`json='{}'`・`export default {}`）は読めたので報告する。`<template>` の中・`bind-component` の `<wcs-state>` は別の木で、ページの root の判定に数えない。読める `src=` は中身のキーとメソッドをマウントパスの下に足す — `.js` は同名の `.ts` を先に読む。4.0 はメソッドも接ぎ木する: `onclick: cart.add`。`stateSchema` があれば schema で判定するが、読めない state のイベント束縛のハンドラは除く — schema はメソッドを持たない。schema が何も言わない所（素の `{}`・行に型の無い一覧の `items: {}`）は、4.31 から schema が無いときと同じに検査する。無い名前の近くに名前があれば、ランタイムと同じく名指す — `for: rows` の `.amountLabl` に `もしかして: "amountLabel"`、トップレベルの getter の `dependentsDeductio` にも（4.30 までは行のフィールドだけ）。行の形はどこから読んだものでもよい: データのリストの行・getter や代入の map のリテラル・JSDoc の型。スクリプトがその場で変えるリスト（`this.rows.splice(0, n, ...rows)`・`push(row)`・`this.rows[i] = row` — 変更は `wcs/array-mutation` / `wcs/array-index-assign` が報告する）の行は、リテラルや JSDoc の型からフィールドが読めなければ検査しない — 形が読めず、フィールドごとに誤報になるため。値を読めないキーの下も検査しない — 辿れない名前（計算した `t` の `{ t }`）と、その場に書いたリテラルでない式: 読めない値のメンバー（`const init = emptyEntry()` の `team: init.team`）・呼び出し（`errs: emptyErrs()`）・条件式・呼び出しを続けたリテラル（`[1, 2].map(…)`）、先頭の行を書いていない配列（`[newRunner()]`）の行。その下を束ねていれば、キーの上で 1 回だけそう言う（`wcs/path-dynamic-unknown`、info。JSDoc の `@type` か `stateSchema` があれば検査する）。カスタム要素の出力だけのメンバーが書くスロットの下も同じ — `<wcs-contacts data-wcs="value: picked">` の `picked`、`<wcs-fetch data-wcs="value: users">` の `users`、spread が書く `<パス>.value`: 中身は要素が渡すもので、種（`picked: null`・`users: []`）からは形が読めない。その下を束ねていれば、スロットのキーの上で 1 回だけ言う（JSON の state では束縛の上）。双方向のメンバー（`<wcs-storage>` の `value`）・アクセサ・要素が書かない束縛（`#ro,init=none`）・宣言を読めない要素のパスは、今までどおり検査する。オブジェクトリテラルを束縛する `const` のメンバー（`team: DEFAULTS.team`）は、そのキーの形を読む） | `textContent: typo` | ⚠ warning |
| ループの添字でも状態のパスでもない `$0`・`$01`・`$1000`（`wcs/binding-path-missing`。ランタイムは同じコードで束縛を失敗させる） | `textContent: $0` | ❌ error |
| `for` の中の範囲の外の添字（`wcs/index-param-range`。添字は `$1`〜`$128`、上限は manifest の `syntax.indexParam.maxDepth`。`for` の外は「for の外のループ添字」— `wcs/wildcard-rank`） | `textContent: $129` | ❌ error |
| 存在しないフィルタ（4.0 で外れた旧名 `uc` / `fix` … と `substr` を含む。書き換え先を案内 — `substr(2, 3)` → `slice(2, 5)`） | `textContent: count\|fake` | ❌ error |
| `for:` に非配列 | `for: count` | ❌ error |
| `class.` に非 boolean | `class.active: count` | ⚠ warning |
| `attr.`/`style.` に非 string | `attr.href: count` | ⚠ warning |
| `attr.<名前>:` に boolean（ランタイムは `String(value)` を書く — `"true"` / `"false"`。属性を外すのは `null` / `undefined` だけ）。値がその語の属性 — ARIA の状態（`attr.aria-invalid: flag\|truthy`・`aria-busy`・`aria-expanded` など）と `contenteditable`・`draggable`・`spellcheck` — には何も言わない。ネイティブ要素の論理属性（`disabled`・`hidden`・`required`・`readonly`・`checked`・`open`・`inert` など）は在るだけで効くので `disabled="false"` でも無効のまま: そう言い、束ねるプロパティを言う（`disabled: flag`）。ほかの属性（`data-*`・カスタム要素の属性）は文字として書かれ、外れない（CSS の `[data-open]`・`hasAttribute()` にはどちらでも在る）: false の間は外す `\|defaults(null)` と、文字が意図のときの `\|string` を言う（どちらも報告しない） | `attr.disabled: flag`・`attr.data-open: flag` | ⚠ warning |
| `for:` の行の中の、`name` をリテラルで書いたラジオ（`wcs/radio-name-shared`。どの行のラジオも同じ name になり、ブラウザは全部の行を 1 つのグループにする — ページ全体で 1 つしか選ばれた状態にならず、表示は最初の描画から行ごとの値と食い違う。ブラウザの規則なので実行時は何も言わない。行ごとに違う name を束ねる（`attr.name: .<行のフィールド>`）か、name を外す — `radio:` は name が無くても同じパスのラジオを選択に合わせる。リストと name ごとに 1 回、`name` 属性の上に出す。name を束ねてあるとき・行のものでないパス（`value: .id; radio: selectedId` — 行をまたぐ 1 つの選択）・行ごとに `<form>` があるときは言わない） | `<template data-wcs="for: rows"><input type="radio" name="sex" data-wcs="radio: .sex">` | ⚠ warning |
| ネイティブ要素の真偽値のプロパティに文字列か配列、数値のプロパティに文字列（`wcs/binding-type-expectation`。5.1 から。`"false"` も空の配列も true。型はフィルタの後のもの — `disabled: title\|truthy` は正しい。数値として読める初期値と `\|toFixed` の結果は言わない） | `disabled: title`・`valueAsNumber: title` | ⚠ warning |
| ネイティブ要素に無く、近い名前のあるプロパティ（`wcs/property-unknown`。5.1 から。値はその名前の新しいプロパティに入り、画面は変わらない。近い名前の無いもの — `record: .` — とカスタム要素は言わない。4 文字以下は 1 文字違いだけ） | `<input data-wcs="valeu: title">` | ⚠ warning |
| 右辺が、関数でないと分かっている値の `on*:`（`wcs/handler-not-method`。5.1 から。イベントのたびに `"title" is not a method`。getter・`null`・読めない値は判定しない） | `onclick: title` | ❌ error |
| 束縛の右辺（最初の `\|` より前）が式（`wcs/binding-expression`。`hidden: !loading`・`textContent: count + 1`・`class.active: status === 'new'`・`` attr.href: `/r/${id}` ``・`{{ count + 1 }}`・`<!--@@: a ? b : c -->` — 空白か `` ! ? = < > + ( ) ' " ` & , `` を含む）。その名前のパスとして引かれる。形にフィルタがあればそれを示し（`!x` → `x\|not`・`x > 0` → `x\|gt(0)`・`x === 'new'` → `x\|eq(new)`・`x + 1` → `x\|add(1)`）、無ければ getter。呼び出しやアロー関数の `on…:`（`onclick: remove(.id)`）には、ハンドラはメソッドの名前で `(event, ...ループの添字)` で呼ばれると言う。同じ文字列のパスの検査（`wcs/binding-path-missing`・`wcs/path-nonexistent` …）は重ねない。`<wcs-state>` の無いファイルの `{{ }}`（サーバーのテンプレートの `{{#each}}`）は読まない） | ❌ error |
| 束縛属性以外の属性の値の `{{ }}`（`wcs/attribute-mustache`。`href="/reports/{{ id }}"`・`<wcs-link to="/r/{{ .id }}">`。`{{ }}` はテキストでしか読まれず、属性には波括弧が残る。属性を束ねる（`attr.href: <パス>` — 文字列を組み立てる getter で）。サーバーのテンプレートが埋めることがあるので warning。`<wcs-state>` のあるファイル（DCC の定義）だけで、state が `$behavior: { enableMustache: false }` を宣言していれば黙る。属性ごとに 1 回） | ⚠ warning |
| `<template>` でない要素の束縛属性に単独で書いた `if:` / `elseif:` / `else:` / `for:`（`wcs/structural-element`。`<li data-wcs="for: items">`。ランタイムはその名前のプロパティを書くだけで、要素は常に表示され、一覧は 1 つの要素。`<template data-wcs="…">` の中に入れる。ほかの束縛と並べたものは `wcs/template-syntax` が言う） | ❌ error |
| `for:` の行の要素のリテラルの `id` で、束縛（`attr.id:` / `id:`）が与えないもの（`wcs/row-id-shared`。すべての行が同じ id になり、`<label for>` / `aria-labelledby` は最初の行にしか届かない。ループと id ごとに 1 回。行の中の `if:` の枝の下（1 行だけで描かれることがある）と shadow root の中は黙る） | ⚠ warning |
| `on` の直後が大文字のイベントの束縛（`wcs/event-name-case`。`onSubmit:` / `onClick:` — JSX の綴り。`Submit` という名前のイベントを待ち、それを送るものは無い。`onsubmit:` と書く。部品のコールバックは部品が送るイベント（`eventToken.<メンバー>:`）） | ⚠ warning |
| ネイティブ要素の `key:`（`wcs/key-binding`。React の key。`key` という名前のプロパティを書くだけで何もしない。行は行のオブジェクトで、5.0からはどの行も重ならない `id` を持てばその `id` で突き合わされる。別のフィールドで見分けるなら `$listKeys`。カスタム要素には言わない — `<wcs-storage>` の `key` は入力） | ⚠ warning |
| HTML の書き込み先（`html:`・`innerHTML:`・`outerHTML:`・`srcdoc:`）に、ページのフォームの部品が双方向の `value:` で書き戻すパスを束ねた（`wcs/html-sink-input`。利用者が打った文字がマークアップとしてページに入る — `<b>` は太字に、`<img onerror>` は走る — フィルタが消毒するのでなければ。テキストとして束ねる（`textContent:`）。パスは state のパスとして比べる（`for: turns` の行の `.q` は `turns.*.q`）。書き込み先のフィルタでは黙らない。文字を打たない `<input>`（選択・ボタン・ファイル・数値・スライダー・ピッカー）・`#ro`・カスタム要素・別のパスを通って届く文字（メソッドが写す）には言わない。書き込み先の束縛ごとに 1 回） | `<textarea data-wcs="value: question">` と `<p data-wcs="html: question">` | ⚠ warning |
| `<wcs-storage>` のキーを、5.0 が読まない `key` で渡した（`wcs/storage-key-removed`。属性・`attr.key:`・state に `<パス>.key` があって `<パス>.storageKey` が無いスプレッド。要素にはキーが無く、何も読み込まず、何も保存しない。`key:` の束縛は `wcs/tag-member-unknown`。`@wcstack/storage` か `wcstack` の束を 5 より前の major に固定したページと、`storage-key` と同じ値の `key` には言わない。4.34 が予告した `wcs/v5-migration` は 5.0 の lint には無い） | `<wcs-storage key="cart">` | ❌ error |
| `<wcs-storage>` の `validate:` を `value:` の後に書いた（`wcs/storage-validate-after-value`。最初に読み込んだ値は、確かめる前に state に入る。`manual` の要素には言わない） | `data-wcs="value: tasks; validate: isTasks"` | ⚠️ warning |
| 自分で始まる I/O ノード — リテラルの `url` の `<wcs-sse>` / `<wcs-ws>`、リテラルの `name` の `<wcs-broadcast>` — の、`semantics: "event"` の出力への `eventToken.<出力>:`（`wcs/event-before-binding`。要素は state のファイルが読み込まれてトークンを束ねるより前に接続し、最初のイベント — SSE のスナップショット — は失われる。呼び出し表示は 8 人待ちで 0 人と出た。始める属性を state から与える（`url: streamUrl`）か、出力をプロパティとしても束ねる（`message: lastEvent`、または spread）。`manual`・`<template>` の中（挿入と同時に束ねる）・`<wcs-state>` の無いファイルでは言わない。ランタイムの同じ code の警告の静的な対） | `<wcs-sse url="/api/queue/stream" data-wcs="eventToken.message: queueEvent">` | ⚠ warning |
| state の `new Set(…)` / `new Map(…)` のキーをその場で変える（`wcs/collection-mutation`。`this.selected.add(id)`・`.delete(…)`・`.clear()`・`this.byId.set(k, v)`。state はそれを見ない。新しいものを代入する（`this.selected = new Set([...this.selected, id])`）か、配列 / オブジェクトで持つ。同じメソッドがキーを代入し直すときは黙る） | ❌ error |
| インラインの `<wcs-state>` / `<wcs-guard-handler>` のスクリプトの静的な `import … from "./x.js"`（`../`・`/`）（`wcs/inline-import`。`blob:` URL から評価されるので解決せず、state（ガード）は読み込みに失敗する。完全な URL・裸の指定子（import map が与えうる）・`src=` の state には言わない） | ❌ error |
| オブジェクトリテラルで書いた `$stream` のエントリに `source` が無い、または `fold` があって `initial` が無い（`wcs/stream-declaration`。ランタイムは state を取り込むときに拒み — `$stream entry "answer": fold needs an initial value.` — ページは初期化に失敗して何も束ねられない。`initial: undefined` もランタイムと同じく初期値。名前や呼び出しのエントリ・spread か計算されたキーのあるエントリ・後に書いた spread が置き換えうるエントリ・ボリューム（`wcs/volume-declaration`）・`bind-component` の state には言わない。`src=` のファイルの state はそのファイルに報告する） | `$stream: { answer: { source, fold: foldAnswer } }` | ❌ error |
| 1 つのページに `@wcstack/signals` のリアクティブなコアが 2 つできる読み込み（`wcs/signals-dual-entry`。片方の effect はもう片方の signal を追わない — 呼び出し表示の時計が止まった。2 つのエントリ（`.` と `./dom`）で、片方がエントリごとに束ねる CDN（`esm.run`・jsDelivr の `…/+esm`・`esm.sh`）から来るか、両方がビルドの違う `dist` のファイル（`.esm.js` と `.esm.min.js` はコアのチャンクが別）。または、どこからでも 2 つの版。数えるのは `<script src>`・インラインのスクリプトの import・それらが走らせるローカルの module の import（裸の名前は import map を通して。どのエントリも与えない名前はバンドラのもの）。1 つのビルドのファイルとして配る 2 つのエントリは 1 つのコアを共有するので言わない。後の読み込みに — ローカルの module の中ならその module に — 報告する。すべての名前を `@wcstack/signals/dom` から import する。両方のエントリを CDN に割り当てた import map は、ページが片方しか import しなくても warning） | `…/@wcstack/signals@4.32.0/+esm` と `…/dist/dom.esm.min.js` | ❌ error |
| 数値のパスに、変換の無い双方向の `value:`（`wcs/number-written-as-string`。state が数値で持つデータのパス — 種 `count: 0`・JSDoc の `@type {number}`・`stateSchema`、行のフィールド `value: .qty` も。要素の `value` は文字列なので、5 と入力した後の state は `"5"` で、`count + 1` は `"51"` になる — 何も知らせない。書く束縛を言う: `valueAsNumber: count`（`type="number"`・`range`・日付と時刻の型）か、左辺の入力フィルタ `value\|number: count`（`\|int`・`\|float`）。数値にする入力フィルタ・`#ro`・アクセサペア（setter が変換しうる）・文字列も取ると宣言したパス・値を入力しない入力（`checkbox`・`radio`・`hidden`・ボタン）・カスタム要素では言わない。5.0から、数値を書く `<input type="number">` でも言わない） | `<input inputmode="numeric" data-wcs="value: count">` | ⚠ warning |
| 双方向の `value:` / `valueAsNumber:` の出力フィルタ（`wcs/two-way-output-filter`。打つ欄を `input`（既定）で書き戻す束縛では、フィルタが 1 打鍵ごとに state の値を整形して欄へ書き直す — 入力中の欄が書き換わり、キャレットは末尾へ飛び、IME の変換は途切れる。state が受け取るのも整形済みの文字（出力フィルタは書き戻しで元に戻らない）。整形した文字は別の要素に表示する・欄の確定で書き戻して setter で整形する（`value#onchange:`）・一方向にする（`value#ro:`）。確定した値を書き戻す束縛（`#onchange`・スライダー・`<select>`）は入力中に書き換わらないので、戻り道の入力フィルタが無いときだけ報告する — `value#onchange\|number: price\|toFixed(2)` は言わない。要素の書いた文字をそのまま返すフィルタ（`string`・`nullIfEmpty`・`coalesce(…)`・`defaults('')`）・`#ro`・カスタム要素では言わない。報告した束縛に `wcs/number-written-as-string` は重ねない） | `<input data-wcs="value: code\|upper">` | ⚠ warning |
| フィルタ入力型不一致（`wcs/filter-input-type`。型はリテラルの種・JSDoc の `@type`（getter の `@returns`）・`stateSchema`（getter・入れ子のパスも）から取る。行のパス（`for: rows` の中の `.label`）は展開した行のフィールドの型 — 4.25 までは書き切ったパスだけを見ていた。日付のフィルタ `date`・`time`・`datetime`・`ymd`・`hms` は `Date` だけを受け（ほかはランタイムが throw。null は通す）、文字列・数値・真偽値・リストと分かる値を報告する） | `count\|upper`・`.at\|date`（ISO の文字列） | ⚠ warning |
| 比較のフィルタ（`eq` / `ne`）のリテラルの引数が、値の取りうる有限の値に無い（`wcs/filter-arg-enum`。`stateSchema` の `enum` / `const` / `anyOf` の const、JSDoc のリテラルの合併 — `@typedef` や別モジュールの型を通しても。`eq` は決して真にならず、`ne` はいつも真。引数はランタイムと同じに比べる: 引用符を外した文字列を文字列と、数値を数値と、引用符なしの `true` / `false` / `null` を真偽値・null と。取りうる値と綴りの近い値を挙げる） | `class.st-approved: .status\|eq('aproved')` | ⚠ warning |
| フィルタ引数不足 | `count\|mul` | ❌ error |
| 数値の引数が数値として読めない（ランタイムは束縛の計画で #27 を投げる。引用符付きの `gt('5')` は 5 と読む — ランタイムと同じ） | `count\|gt(abc)` | ❌ error |
| 文字列の引数に数値（ランタイムは文字列として通す） | `items\|join(1)` | ⚠ warning |
| イベント+フィルタ | `onclick: fn\|gt(10)` | ⚠ warning |
| ネイティブ要素の `command.<method>:` で、メソッドが manifest の `nativeCommands`（`native-commands` 機能の表。`<dialog>` の `showModal`、全要素の `focus` など）に無い（`wcs/token-misconfigured`。「もしかして」付き。ランタイムは初期化で #1205 を投げる） | `<div data-wcs="command.showModal: $command.open">` | ❌ error |
| `command.<method>:` の右辺が `$command.<name>` でない（`wcs/token-misconfigured`。ランタイムは束縛の計画で #1201 を投げる） | `command.play: count` | ❌ error |
| `command.<method>:` の右辺の `$command.<name>` が `$commandTokens` に無い（`wcs/token-undeclared`。ランタイムは取り付けで #1302 を投げ、state の初期化が失敗する。`on*: $command.<name>` はイベントのたびに #1302、`eventToken.<メンバー>: <名前>` はイベントのたびに #1301 を報告する — warning。`on*:` のものは 2.19 まで `wcs/binding-path-missing` で出ていた。スクリプトの `this.$command.<名前>` と、`$eventTokens` に無い `$on` のエントリ（state が読み込みで失敗する）は error。state に `$commandTokens` / `$eventTokens` そのものが無いときも同じに報告する — トークンが 1 つも無い、いちばん確かな場合で、2.19 までは黙っていた。「無い」と言うのは宣言を全部読める state だけ: トップレベルに spread の無い `export default { … }` か JSON の state で、キーが無いか空のリスト。リテラルでないリスト・読めないファイル・`setInitialState()` を待つ state・`bind-component` の state・アプリのコードだけが複製する `<template>` の中の束縛では黙る） | `command.play: $command.typo`・`$commandTokens` の無い state の `command.select: $command.select` | ❌ / ⚠ |
| 準備の前に拒まれるコマンドを、条件を見ずに出す（`wcs/command-not-ready`、5.0から。`requires` — wc-bindable 0.11。実行するのに値が真でなければならないメンバー — を宣言したコマンドで、要素はそれまで呼び出しを拒み、運んだものは失われる — 実行時の `[wcs/command-not-ready]`。要る入力を束ねもマークアップに書きもしない `command.<method>:` 束縛 — スクリプトが設定しない限り、呼び出しはすべて拒まれる — は info。要素が束ねた要る出力を見ずに出す emit — そのパスを読まない root の state のメソッド、何も止めない `on*: $command.<name>`（`disabled:` / `hidden:` の束縛が無く、`if:` の枝の中でもない）— は warning。追えないときは黙る: getter を読む・ほかのメソッドや `$` の API を呼ぶ・`this` を分けて読むメソッド、`for:` の行の中の要素、要素が束ねていない要る出力（同じ信号を別のメンバーや別の要素から見ていることがある — `<wcs-notify>` の `permission`、`<wcs-permission>`）。組み込みタグの `requires` は 5.0 のリリースで lint に届く。ページが自分で定義する要素は、リテラルの `static wcBindable` から読む） | `<wcs-ws data-wcs="connected: online; command.sendMessage: $command.send">` と `post() { this.$command.send.emit(this.draft); }` | ℹ / ⚠ |
| `wcs-*` のタグが宣言しないメンバー（`wcs/tag-member-unknown`。ランタイムは #38・#1203・#1204 で拒み、その束縛が失敗して報告される。4.x までは、ページを束ねるより前に要素のクラスが定義されていると state の初期化が失敗した。`hidden`・`title`・`textContent` などの DOM のプロパティも同じで、宣言なしで書けるのは HTML の書き込み先 — `html:`・`innerHTML:`・`outerHTML:`・`srcdoc:` — だけ。ページが自分で定義する要素（リテラルの `static wcBindable`）も同じに検査し、TypeScript のモジュール — `<script type="module" src="./main.ts">` とそれが import する `.ts`。`./x.js` の import は `.js` が無ければ `./x.ts`、拡張子の無い import は `./x.ts` → `./x.js` — は型を消して読む（`as const satisfies Decl` もリテラル。4.25 までは `.js` / `.mjs` だけを読んでいた）） | `<wcs-fetch data-wcs="hidden: busy">` | ❌ error |
| 定義を読めていないカスタム要素（`wcs/tag-definition-unread`、5.0から。定義 — クラスと、その `static wcBindable` — を validator が読めていない要素: CDN から読み込むパッケージの要素、import map が / から始まるパスで名指す部品のファイル（`--root` の無い実行）、spread で組み立てた宣言。その束縛は宣言と照らしていない、とタグごとに 1 回、最初の束縛の上で言い、検査していない束縛 — プロパティ・`command.`・`eventToken.`・スプレッド — を挙げる。実行時は、要素が宣言していないメンバーの束縛が失敗し（`#38`）、出力だけのメンバーに束ねたパスへ書いても要素には届かない。言わないもの: 組み込みの `wcs-*` タグ、ページのスクリプトがリテラルの宣言で定義する要素、Declarative Custom Component、`HTMLElement` まで辿っても `static wcBindable` の無いページのクラス（実行時も照らさない）、クラスの部品の state のプロパティ（`state: user`）、ファイルを読まない実行。validator が読めていないクラスの部品のテンプレート —— `${…}` で組み立てたもの（`` `<style>${STYLE}</style><wcs-state bind-component="state">…` ``）、または `<wcs-state bind-component>` を持つ文字列が部品のモジュールに複数あるもの —— も言う。その中のパスは検査していない: 部品ごとに 1 回、部品のファイルのテンプレートの位置に（エディタではマウントする要素の上に）。`--strict` でも info のまま。lint の限界で、作者の誤りではない） | CDN から読み込む `<ai-agent data-wcs="prompt: userInput">` | ℹ info |
| タグが `semantics: "handle"` と宣言する出力（`<wcs-camera>` の `streamReady` ＝ 生きた `MediaStream`）を state のパスに束ねる（`wcs/handle-bound-as-value`。ページが `semantics: "handle"` とリテラルで宣言した要素も。`@wcstack/state` 5.0 は束縛を拒む — `#55`。その束縛が失敗して報告される。スプレッドはその出力を除く。4.x では動き、スナップショット・DevTools・SSR に載らないオブジェクトが state に入った。`eventToken.streamReady:` で受け、コマンドの引数として次の要素へ渡す。入力でもある出力は、入力として束ねられる） | `<wcs-camera data-wcs="streamReady: cam.stream">` | ❌ error |
| `<template for>` 外のパターンパス・省略パス・ループの添字（`wcs/wildcard-rank`。4.0 は初期化で #1401 / #1402 を投げる — code はランタイムと同じ） | `textContent: items.*.name`・`.name`・`$1` | ⚠ warning |
| 行の中で別のリストの `*` を読む（4.0 の #1403） | `for: a` の中の `textContent: b.*.y` | ⚠ warning |
| `for` / `if` テンプレートの中の `outerHTML:` / `outerText:`（4.0 は初期化で throw — #203。route・レイアウトの雛形の中も対象、アプリの JS が複製するだけの最上位の `<template>` の中は対象外） | `<template data-wcs="for: items"><div data-wcs="outerHTML: h">` | ❌ error |
| ハンドラを文字列で書く `attr.on*:`（`wcs/template-syntax`。5.0の state は束縛を計画するときに拒み、ページの初期化が失敗する。4.34 は `wcs/v5-migration` の info で言った） | `<button data-wcs="attr.onclick: code">` | ❌ error |
| 5.0で外れた修飾子 `#sync=`（`call` / `connect`。`wcs/template-syntax`。要素は、行や枝の中でも束ねる時には接続済みで、値はその時に読まれる。5.0 の state は知らない修飾子として拒み — `#33` — ページの初期化が失敗する。外す） | `value#init=element,sync=connect: draft` | ❌ error |
| イベント束縛以外の `#direct` と、5.0からの `#delegate`（無視される） | `value#direct: name` | ⚠ warning |
| root へ委譲するイベント（`click`・`input`・`submit` など 11 種 — 5.0からは `on*#delegate:` と書いたもの。4.x はこの型の `on*:` のすべて）のハンドラ（root の state のメソッド `pick`、またはボリュームのメソッド `cart.pick` — 4.0 はボリュームのメソッドも接ぎ木して同じく呼ぶ）が、イベント引数の `currentTarget` を最初の `await` の前に読む（`wcs/delegated-current-target`。そこでは要素ではなく root になる — `#delegate` を外す（4.x では `on*#direct:`）か `event.target.closest(…)`。ハンドラに入れ子にした関数の中の読み（`this.items.find((x) => String(x.id) === event.currentTarget.closest(".card").dataset.id)`）も数える — 引数を影にする関数と、dispatch の後に走る関数（`setTimeout`・`requestAnimationFrame`・`.then(…)`・`addEventListener` に渡したもの、オブジェクトに置いたもの `img.onload = () => …`。そこでは `currentTarget` はどちらにしても `null`）は除く。`#delegate` の無い束縛（4.x では `#direct` 付き）・カスタム要素の `input` / `change` / `submit`・自前の `<wcs-state>` を持つ `<template>` の中・state が束ねない最上位の `<template>`（アプリの JS が複製するだけの雛形）の中は出さない。router の route と `<wcs-layout layout>` が指すレイアウトの雛形の中は出す — #203 と同じ範囲） | `onclick#delegate: pick` で `pick(e) { e.currentTarget.dataset.id }` | ⚠ warning |
| パスの `__proto__` / `prototype` の段（4.0 の #120） | `textContent: a.__proto__.x` | ❌ error |
| `<template>` 外の `{{ }}` (FOUC。`<title>` / `<textarea>` の中では要素への束縛を勧める — そこではコメント束縛は束ねられない) | `<p>{{ count }}</p>` | ℹ info |
| 文書の `<head>` の `{{ }}`・コメント束縛（`wcs/template-syntax`。`<wcs-state>` が束ねるのは `<body>` だけ） | `<head><title>{{ pageTitle }}</title></head>` | ⚠ warning |
| ネストされたプロパティへの代入 | `this.user.name = "..."` | ⚠ warning |
| ページが読み込まないパッケージの `wcs-*` のタグ（`wcs/tag-package-missing`。要素は定義されず、束縛は待ち続ける。wcstack を自分で読み込むページだけ。必ず不具合なので error — 2.15.0 までは warning） | `@wcstack/clipboard/auto` なしの `<wcs-clipboard>` | ❌ error |
| `<wcs-guard-handler>` のモジュールのトップレベル（export する関数の外）での `localStorage` / `sessionStorage` / `document.cookie` の読み（`wcs/session-read-at-module-top`。モジュールは 1 回だけ評価され、関数が遷移のたびに走るので、ガードは読み込みの時点のセッションで決め続ける — error。`<wcs-state>` のモジュール（インライン・`src=`）のトップレベルは warning。関数・getter・メソッドの中の読みと、書き込みは言わない） | `const s = localStorage.getItem("session"); export default () => !!s;` | ❌ / ⚠ |
| `$eventTokens` に宣言したのに、どの `eventToken.<メンバー>:` 束縛も出さない名前（`wcs/event-token-unbound`。`$on` のハンドラは走らない。`wcs/command-token-unbound` の逆。root の state だけ。ファイルから読むレイアウト `<wcs-layout src>`・`eventToken.` の束縛を書くスクリプトがあるページでは言わない。`@wcstack/app-server` のアプリでは、同じ state のファイルを読む `server.html` と `index.html` の、もう片方の束縛も数える） | `$eventTokens: ["deleteDone"]` だけで束縛が無い | ⚠ warning |
| 配列と分からない値への添字の形の代入（`wcs/array-index-assign`。`budgetErrors: {}` の `this.budgetErrors[id] = …` はオブジェクトのキーへの代入として言う — それを読むものは変わらない。新しいオブジェクトを代入するか、ドットパス `this["budgetErrors.<id>"]` で書く。配列と分かる値・数値の添字は従来どおり「配列の添字」） | `this.budgetErrors[id] = msg` | ❌ error |
| 束縛があるのに `<wcs-state>` の無いファイル（`wcs/state-absent`。CMS の部分テンプレート・ファイルに分けたルートの中身 — パスは検査しない、と最初の束縛の上で 1 回だけ言う。`stateSchema` があれば言わない。テキストの束縛が `{{ }}` だけのファイルも言わない） | `<span data-wcs="textContent: booking.totl"></span>` だけのファイル | ℹ info |
| オブジェクトでない状態（`wcs/state-not-object`、5.0から。`null` —— サーバーがログインしていない利用者に出すもの —— ・一覧・数値・文字列を、実行時が読む渡し方で: `state=` が指す JSON の script、読める `.json` の `src`、`json=`。`@wcstack/state` 5.0 は要素の初期化を `#56` で失敗させる。4.x は `null` を `$stream` / `$features` の TypeError で落とし、配列をオブジェクトとして載せた。値が無いときも項目をそろえ、一覧は包む。モジュールの `export default` は評価しない） | `<wcs-state mount="user" json='null'>` | ❌ error |
| JSON で渡す状態が JSON として読めない（`wcs/state-json-invalid`、5.0から。`state=` が指す script・`json=`・`.json` の `src`。引用符の無いキー・単一引用符・コメント・末尾のカンマ・`export default` を見分け、書き間違えた所で言う） | `<wcs-state json="{ items: [] }">` | ❌ error |
| `<wcs-state>` の中に直接書いた JSON（`wcs/state-content-ignored`、5.0から。`state=` / `src=` / `json=` も module の script も無い要素の中の、JSON の script か JSON・`export default` の文字。どれも読まれず、`setInitialState()` を待ち続ける） | `<wcs-state>{ "count": 0 }</wcs-state>` | ⚠ warning |
| `mount=` と同じパスの値を持つルートの state（`wcs/mount-path-taken`、5.0から。`[]`・`null`・オブジェクト。実行時はボリュームを拒む。キーを書かないか `undefined` にする。読めない値と getter は言わない） | `<wcs-state mount="recipes">` と `export default { recipes: [] }` | ❌ error |
| router を読み込むのに `<wcs-router>` の無いページの `<wcs-link to="/…">`（`wcs/link-router-missing`。接続で投げ、リンクは隠れる。ページに 1 回。wcstack を自分で読み込むページだけ — 断片・ルートの中身・レイアウトのファイルは言わない。URL・クエリの `to` も言わない） | `<wcs-link to="/events/1">` | ⚠ warning |
| `<body>` / `<html>` に書いた束縛の属性（`wcs/body-binding`。`<wcs-state>` が束ねるのは `<body>` の中で、`<body>` と `<html>` そのものは束ねない — そこに書いた束縛は何もしない: ハンドラは走らず、`class.` / `attr.` は書かれない。束縛を `<body>` の中の要素（包む要素・`<main>`）へ移すか、値を `$connectedCallback` や `$watch` のハンドラから書く（`document.documentElement.lang = …`）。属性の上に出す。文書の開始タグだけ — コメント・スクリプト・ほかの raw text・`<template>` の中のものは言わない） | `<body data-wcs="onkeydown: onKey; class.dark: dark">` | ❌ error |
| `<wcs-link>` の束縛に書いた `on*:`（`wcs/link-handler`。リンクのホストは `display: none` で、利用者がクリックするのはリンクが自分の隣に作る `<a>` なので、イベントはホストに届かず、ハンドラは走らない。ハンドラはリンクの中の要素（子は `<a>` の中へ移る）か囲む要素に書く。ハンドラから遷移するなら router の `navigateUrl` に書く。`on*` の名前ごとに、state がリンクを束ねる場所で出す — アプリの JS が複製するだけの `<template>` の中は言わない。明示のプロパティ形 `.onclick:` はプロパティの束縛なので言わない） | `<wcs-link data-wcs="attr.to: .href; onclick: openPhoto">` | ❌ error |
| `to` が無く `href` を渡した `<wcs-link>`（`wcs/link-href`、5.0から。属性・`href:`・`attr.href:`。生成される `<a>` に `href` が付かず、押しても何も起きない） | `<wcs-link data-wcs="href: .url">` | ❌ error |
| `<svg>` / `<math>` の中（そこの `<template>` の中も）に書いた HTML の要素のうち、ブラウザの HTML パーサが外へ出すもの（`wcs/html-in-foreign-content`、5.0から。仕様の一覧 —— `<div>`・`<p>`・`<span>`・`<table>`・`<ul>`・`<li>`・`<h1>`〜`<h6>`・`<img>`・`<br>` など、`color` / `face` / `size` を持つ `<font>`。パーサはその前で `<svg>` を閉じ、要素を、その後ろから `</svg>` までと一緒に SVG の外・`<template>` の外に置く: `{{ .name }}` はページの直下で読まれ、state は別の話の文面（`[wcs/wildcard-rank]`）で初期化に失敗する。`<svg>` / `<math>` ごとに最初の 1 つに出す。中身が HTML の要素 —— SVG の `<foreignObject>`・`<desc>`・`<title>`、MathML の `<mi>` / `<mo>` / `<mn>` / `<ms>` / `<mtext>`・`<annotation-xml encoding="text/html">` —— の中、コメント・raw text の中は言わない。SVG の要素（`<text>`・`<tspan>`・`<g>`）を書くか、HTML は `<foreignObject>` に入れる） | `<svg><template data-wcs="for: items"><g><div>{{ .name }}</div></g></template></svg>` | ⚠ warning |
| `<wcs-intersect>` / `<wcs-infinite-scroll>` の、`IntersectionObserver` が拒むリテラルの `root-margin`（`wcs/root-margin-unit`。受けるのは 1〜4 個の値で、それぞれ `px` か `%` の付いた数値。`0` にも単位が要る — `"0 0 900px 0"` も Chromium と Firefox で拒まれる: `rootMargin must be specified in pixels or percent`。ほかの単位（`1em`）と 5 個目の値も拒まれる。そのとき `<wcs-intersect>` は何も監視せず `observing` が `false` のまま、`<wcs-infinite-scroll>` は次のページを読み込まない。文面は単位の無い数値に `px` を足した書き方（`root-margin="0px 0px 900px 0px"`）を言う。空の値（既定の `0px`）・サーバーテンプレートが埋める値（`{{ }}`）・`data-wcs` で `rootMargin:` を束ねた要素は検査しない） | `<wcs-intersect root-margin="200">`・`<wcs-infinite-scroll root-margin="0 0 900 0">` | ⚠ warning |
| カスタム要素が書くメンバー（`wcBindable.properties` のメンバー — 組み込みの `wcs-*` タグと、ページがリテラルの `static wcBindable` で定義する要素）を、setter の無い getter に束ねた（`wcs/path-readonly`。出力だけのメンバーは束ねた時点で要素の値を書くので、**state の初期化が失敗する** — `#ro` でも変わらない。`#init=none` ならイベントのたびに失敗し、要素が何も書かないのは `#ro,init=none` だけ。入力でもあるメンバー（`<wcs-storage>` の `value`・`trigger`）は要素が値を知らせるたびに失敗する — 要素に渡すだけの getter は `#ro` で一方向にする — `#init=element` なら束ねた時点。spread もメンバーごとに同じ（`...: lock` と `get "lock.held"()`）。入力だけのメンバー・アクセサペア・宣言を読めない要素には出さない。ネイティブ要素の双方向の束縛（`value:` / `checked:` / `radio:` / `checkbox:`）とスクリプトの書き込みは今までどおり） | `<wcs-wakelock data-wcs="held: keepAwake">` と `get keepAwake() { … }` | ❌ error |
| センサーのタグ（`<wcs-accelerometer>` / `<wcs-gyroscope>` / `<wcs-magnetometer>` / `<wcs-ambient-light-sensor>`）の、正の有限の数値でないリテラルの `frequency`（`wcs/frequency-invalid`。要素はそれを「指定なし」として読み — 判定は同じ `Number(value)` — センサーはブラウザの既定の頻度で黙って動く。4.25 からは要素も同じ code で警告する。数値で始まる値には、その数値を言う。空の値（指定なし）・ブラウザが上限で切る正の数値（`"1000"`）・サーバーテンプレートが埋める値・`frequency:` を束ねた要素は検査しない） | `<wcs-accelerometer frequency="60hz">`・`frequency="0"` | ⚠ warning |
| `target` を CSS セレクタとして読むタグ（`<wcs-fullscreen>` / `<wcs-pip>` / `<wcs-pointer-lock>` / `<wcs-intersect>` / `<wcs-resize>`）の、裸の語のリテラルの `target`（`wcs/target-selector`。英数字・`-`・`_` だけの語で `self` でないもの。文書にその `id` の要素があり、そのタグ名の要素が無いとき: `target="viewer"` は `<viewer>` 要素を選び、何も見つからない — `#viewer` のつもり。全画面・小窓・ポインターロックのコマンドは失敗し、それを知らせるのは `error` の出力だけ。監視の 2 つは何も監視しない。その id の要素を持つ文書でだけ（`<template>` の中も数える）。サーバーテンプレートが埋める値・`target:` を束ねた要素は検査しない） | `<wcs-fullscreen target="viewer">` と `<div id="viewer">` | ⚠ warning |
| 出力に束ねたパスへ、スクリプトがリテラルの `true` を代入する（`wcs/output-path-written`。出力は要素が書くもので、代入は要素に届かない — 全画面にはならず、その値を読むものだけがそうなったことにする。要素とメンバー、頼むためのコマンドを言う。メソッド・setter・`$watch` のハンドラ・`$on` のハンドラ（state 引数）の中を読む。ほかに表示するだけの束縛（`class.fullscreen: viewerFs`・`attr.`・`textContent:`・`{{ }}`・`if:`）があっても報告する — ページが、要素のしていないことを言うことになる。わざと狭い: `= true` だけ（`false` / `null` / 値に戻すのは、使い終えた出力を消す普通の書き方）。state の値を自分のものとして受け取る束縛にも束ねたパスには言わない — カスタム要素の入力・双方向のメンバー（`trigger: flag`）・ネイティブ要素の双方向の束縛（チェックボックスの `checked: flag`）・宣言を読めないカスタム要素のメンバー。アクセサのあるパス（setter が要素に頼める）も言わない。出力の要素は宣言を読めるもの — 組み込みタグか、リテラルの `static wcBindable` を持つページの要素） | `<wcs-fullscreen data-wcs="active: viewerFs">` と `this.viewerFs = true` | ⚠ warning |
| getter の中のウィンドウと文書の読み（`wcs/getter-untracked-read`。`innerWidth` / `innerHeight` / `outerWidth` / `outerHeight`・`devicePixelRatio`・`scrollX` / `scrollY` / `pageXOffset` / `pageYOffset`・`matchMedia(…)` の呼び出し・`navigator.onLine`・`document.documentElement` / `document.body` / `document.scrollingElement` の `clientWidth` / `clientHeight` / `scrollTop` / `scrollLeft`・`document.visibilityState` / `document.hidden` — `window.` / `globalThis.` の有無によらない。どれも state ではないので、キャッシュされた getter は最初の値を持ち続ける（リサイズ・スクロール・オフラインで再評価されない）。文面は代わりに束ねるものを言う — `<wcs-resize>` の `width` / `height`、`<wcs-media-query>` の `matched`（`matchMedia`・ブレークポイント・解像度のしきい値）、`<wcs-network>` の `offline`、`<wcs-scroll>` の `top` / `left`。ページの可視性は、出す要素が無いので、state に置いてイベントハンドラから書く。getter やモジュールが束縛する名前（`const innerWidth = …`・引数・import）と state の同名のキー（`this.innerWidth`）は言わない。getter の中の `location`・時刻（`Date.now()`）の読みと同じ code） | `get cols() { return innerWidth > 900 ? 4 : 2; }` | ⚠ warning |
| getter が一覧を読み、行のオブジェクトから項目を読む（`wcs/getter-untracked-read`。4.31 から。`this.incomes.reduce((t, row) => t + row.amount, 0)`・`this.todos.filter((t) => !t.done)`・`filter` / `slice` / `toSorted` の後・`for…of`、5.0からは一覧を渡した `Object.groupBy` / `Map.groupBy` / `Array.from` とイテレータのメソッド（`.values()`・`Iterator.from`）も。追跡されるのは一覧だけなので、その項目をパスで書いても getter は走り直さない。ページの束縛が書けば error、契約の無いカスタム要素かスクリプトが書けば warning。書き込みが無ければ黙る。`this.$getAll("incomes.*.amount", [])` で読む） | `get total() { return this.incomes.reduce((t, r) => t + r.amount, 0); }` | ❌ / ⚠ |

`if:`・`elseif:` には型を求めません。4.0 は条件の値（フィルタを通した後）の真偽で、最初に成り立つ枝を選びます。

数値の添字のパス（`items.0.name`・`groups.0.items.1.v`・行の中の `groups.*.sel.0.id`）は報告しません — 4.0 は添字の数によらず、いまその位置にある行を読んで書き込みに追従します。存在は添字を `*` に読み替えて確かめます（`items.0.nmae` は存在しないパスとして報告）。`stateSchema` では、数値の段を `*` に読み替えるのは schema のその位置が配列のときだけで、オブジェクトの下（数値のキーを持つオブジェクト `sales.2024`）はランタイムと同じく素のキーとして引きます（`sales.2024.totl`・宣言の無い `sales.2025.total` は `wcs/path-nonexistent`）。

#### `<wcs-state>` スクリプト（4.0 で外れた名前・4.0 の設定）

| チェック | 例 | 診断 |
|---|---|---|
| 4.0 で外れた API の旧名（`wcs/name-alias`。ランタイムの `diagnostics` 機能があれば読んだ時点で throw） | `this.$trackDependency("a")` → `$dependOn` | ❌ error |
| 4.0 で外れた宣言キー（`wcs/declaration-alias`。ランタイムの `diagnostics` 機能があれば読み込み時に throw — ボリュームは接ぎ木を拒んで console.error） | `$streams` → `$stream`、`$updatedCallback` → `$renderedCallback` | ❌ error |
| 4.0 で外れた宣言キーの読み出し（`wcs/declaration-alias-read`。黙って undefined） | `this.$streams` | ⚠ warning |
| 4.0 で外れた `$scan`（`wcs/scan-declaration-invalid`。ランタイムの `diagnostics` 機能があれば読み込み時に throw — ボリュームは接ぎ木を拒んで console.error） | `$scan: { … }` → `$watch` / `$on` で畳む | ❌ error |
| `$behavior` のキー・値・形、ボリュームの `$behavior`（`wcs/behavior-invalid`。キーと値の型は manifest の `behaviorOptions` — 5.0から `enableMustache` だけ。5.0 で外れた `sameValueGuard` / `enableDirectionalInitialSync` には、外れたことと何が常に有効かを言う） | `$behavior: { enableMustach: false }` | ❌ error |
| `$features` / root の `features=` の知らない名前（`wcs/feature-unknown`。名前は manifest の `features`。4.34 が 5.0 を予告した `v5-migration` には、5.0で外れたと言う） | `$features: ["temporl"]` | ❌ error |
| 配列でない・ボリュームの `$features`（error）、root 以外の `<wcs-state>` の `features=`（読まれない — warning）（`wcs/features-invalid`） | `<wcs-state mount="x" features="formats">` | ❌ / ⚠ |
| 範囲の外の添字の読み出し（`wcs/index-param-range`。読んだ時点で throw。class 構文の state は warning） | `get "items.*.x"() { return this.$129; }` | ❌ error |
| ボリュームが拒む宣言（`wcs/volume-declaration`。4.0 の scopes/volume.ts。`$stream`・`$watch`・`$renderedCallback` は接ぎ木を拒んで console.error — error。`$commandTokens`・`$eventTokens`・`$on`・`$errorCallback` は console.warn で知らせて無視 — warning。class 構文の state は 1 段下げる） | `<wcs-state mount="cart">` の `$watch: { … }` | ❌ / ⚠ |
| 読み込みと併記した `bind-component`（`wcs/bind-component-source`。state はホスト要素のプロパティだけで、ランタイムは読み込みを拒んで console.error — コンポーネントはマウントされない。中のスクリプトはランタイムが読まないので、ほかの検査を重ねない） | `<wcs-state bind-component="state" json='{}'>` | ❌ error |
| 同じ root の 2 つ目の `<wcs-state>`（`wcs/second-root`。state の木は root ごとに 1 つで、後から読み込んだ方は拒まれる） | `<wcs-state>` を `mount` なしで 2 つ | ❌ error |
| 実行時が拒む DCC の定義（`wcs/dcc-declaration`。リストでない `$bindables` / `$commands`、空・`$` で始まる・2 回書いた・state のメンバーでない項目、`$bindables` のメソッド、`$commands` の値、定義の中の `<wcs-state bind-component>` と 2 つ目の `<wcs-state>`。そのタグはどのページでも定義されない。確かなとき — リテラルのリスト、`export default { … }` のリテラル — だけ言う） | ❌ error |
| `$bindables` のメンバーを属性で書いた DCC のインスタンス（`wcs/dcc-attribute`。`<my-pager total="120">`。DCC の入力はプロパティで、属性は読まれない。実行時も同じ code で警告する。タグと名前ごとに 1 回） | ⚠ warning |
| ランタイムが読み込みで拒む `$subsets`（`wcs/subset-declaration`。`@wcstack/state` 5.8。`{ items: ["filtered"] }` でない形、`$listKeys` の無い元の一覧、自分自身の部分集合は error。状態に無い一覧は、宣言が効かないので warning） | `$subsets: { filtered: "items" }` | ❌ / ⚠ |
| `$watch` のキーが状態に無い（`wcs/watch-path-missing`。ハンドラは黙って一度も発火しない。`stateSchema` があれば束縛と同じく schema が決める — schema が持つキーは報告せず、確かに持たないキーだけ。4.25 までは schema を見ていなかった。`.ts` の state のハンドラの引数 `count(cur: number): void { … }` をキーと読まない） | `$watch: { cuont() {} }` | ⚠ warning |
| このページに当てた `stateSchema` と root の state のスクリプトのトップレベルのキーの食い違い（`wcs/drift-state-key`。スクリプトにあって schema に無いキー、schema にあってスクリプトに無いキーを `<wcs-state>` の上で 1 回挙げ、`wcs-schema emit` での作り直しと CI の `wcs-schema check` を案内する。schema はスクリプトの派生物で、古いと schema が勝つ — 名前を変えたキーへの束縛の取り残しが通り、新しいキーは `wcs/path-nonexistent` になっていた。読み切れるスクリプト（spread・計算したキー・`$stream` / `$scan` が無い）と schema のトップレベルの properties だけを比べ、ボリュームのマウントの根は除く） | `.ts` で `headerName` を `displayName` に変え、manifest を作り直していない | ⚠ warning |
| 読めない別モジュールの型・`[]` の分岐の getter の行（`wcs/path-dynamic-unknown`。JSDoc の `import("./api.ts").Reservation[]` のファイルや名前が読めないキー、`return this.counter ? this.counter.pickups : []`・`X ?? []`・`X \|\| []`・早い `return []` で、もう一方の形が読めない getter の行 — その下のパスは検査せず、キー / getter の上で 1 回言う。4.25 までは `[]` から読んで行のフィールドを 1 件ずつ `wcs/binding-path-missing` にしていた） | `get pickups() { return this.counter ? this.counter.pickups : []; }` | ℹ info |

診断のコードはランタイムと同じです。4.0 のランタイムは、診断の後付けが無いと `[@wcstack/state] #203 "outerHTML"` のように番号と値だけを出し（番号の百の位が code を表す — 2xx は `wcs/template-syntax`）、全部入りの `auto` は code と文を出します。どの入口を読んだか（`wcs/feature-not-installed`）など、ページを動かさないと分からないものは静的には出しません。マウントしたコンポーネントで `$watch`・`$stream`・`$renderedCallback` が動かないという警告（`wcs/mount-dollar-declaration`）も出しません — その state はコンポーネントの JavaScript のプロパティにあり、拡張は読みません（`<wcs-state bind-component>` の中に書いたスクリプトはランタイムが読まない — `wcs/bind-component-source`）。ボリュームの `$watch` は接ぎ木ごと拒まれるので、キーの存在（`wcs/watch-path-missing`）は検査しません。ページの root の `$watch` のキーはボリュームの配下（`"cart.total"` — 接ぎ木された state への書き込みで発火する）も指せるので、ボリュームのキーと照合し、ボリュームの state が読めないときは束縛と同じく報告しません。ボリュームは、root の `<wcs-state>` を持つ最も内側の `<template>`（宣言的 shadow root・DCC）の root のもので、その root の `$watch` が照合します。それ以外のボリューム（文書の中、route・レイアウトの雛形の中）はページの root のものです。

### JSDoc Type Validation

`@type` アノテーションと初期値の整合性を検証:

```javascript
/** @type {string} */
label: null,        // ⚠ 型 "null" は @type {string} と互換性がありません

/** @type {string|null} */
label: null,        // ✅ OK
```

同じ `@type` は**形**の宣言にもなります。`null`（または `[]`）で始まり `<wcs-fetch>` や `<wcs-storage>` が埋めるリストには、フィールドを読む行がないので、行の束縛は `wcs/binding-path-missing` になります。行をオブジェクトの型で書けば `catalog.*.id`・`catalog.*.name` が（型付きで）存在し、その下の打ち間違いは引き続き報告されます。行の型には同じスクリプトの `@typedef` で名前を付けてもかまいません:

```javascript
/** @typedef {{ id: number, name: string, price: number }} Product */
export default {
  /** @type {Product[] | null} */
  catalog: null,                           // for: catalog → .id / .name / .price
  get products() { return this.catalog ?? []; },   // getter の結果も形を引き継ぐ
};
```

読む型は TypeScript の JSDoc の部分集合です: 名前、オブジェクト型（`{ a: T; b?: U }`）、`T[]` / `Array<T>`、合併、`?T`、`@typedef` の名前（1 つのコメントに書いた `@typedef` はすべて読む。自己参照する typedef は入れ子の上限で止まる）。5.0から、`@property` / `@prop` の行を持つ `@typedef {object} Name`（`{Object}`、型の無いものも）は、そのフィールドを持つオブジェクトを宣言します —— 省略可能な `[name]` / `[name=default]` も、ドットの名前はドットの前のフィールドのフィールドとして（`object` のフィールドの下の `owner.name`、`object[]` の下の `members[].id`）。読めない型の `@property` がある `@typedef` は読みません。5.0.0-rc.2 までは、その名前は素の `object` のままで、`/** @type {Name[]} */` の行のフィールドがどれも `wcs/binding-path-missing` の誤報でした。索引シグネチャ — `{ [key: string]: T }`・`Record<string, T>`・Closure の `Object<string, T>` / `Object.<string, T>` — は任意のキーのオブジェクトを宣言します: その下のパスは開いていて報告しません（`stateSchema` の開いたオブジェクトの下と同じ — `/** @returns {Record<string, boolean>} */ get soldOut()` と `soldOut.e12`）。`Record<"a" | "b", T>` はフィールド `a` と `b` を、`Readonly<T>` / `Partial<T>` / `Required<T>` は `T` の形を宣言します。読めない型（関数型・ほかの総称）は形を宣言しません。`any` / `unknown` / `*` は初期値と照合しません。

別モジュールの型 — `/** @type {import("./api.ts").Reservation[]} */`、getter の `@returns`、`@typedef`（`@typedef {import("./api").Reservation} Reservation`）— は、それを書いたスクリプトからの相対でそのファイルを読みます（`<wcs-state src>` と同じ reader。`.js` の指定は `.ts` → `.d.ts`、拡張子の無い指定は `.ts`・`.d.ts`・`.js`・`/index.*` を読む）: そのファイルのトップレベルの `interface`（`extends`・`readonly`・メソッドの宣言・改行だけで区切ったメンバーも読む）と `type`（export していなくても）、`.js` の `@typedef`。`import type` / `export … from` は先のモジュールへ辿ります。メンバーの中の名前は、それを書いたファイルで解決し、どこにも無い名前（型引数・知らない大域の型）の下は開いています。読めない型のキーのパスは検査せず、1 回だけ言います（`wcs/path-dynamic-unknown`）— 分からないのであって、無いのではありません。リテラル型（`"pending" | "approved"`・`1 | 2`・`true`）はその値の型を持ち、リテラルの合併は `wcs/filter-arg-enum` が比較を照らす値の集合です。

### Nested Property Assignment Warning

`<wcs-state>` スクリプト内でネストされたプロパティへの代入を検出し、リアクティブ更新がトリガーされない旨を警告します。

```javascript
// ⚠ ネストされたプロパティへの代入はリアクティブ更新をトリガーしません
this.user.name = "Bob";

// ✅ ドットパス記法を使用してください
this["user.name"] = "Bob";
```

### Sidecar Manifest 検証と CLI

静的契約の sidecar ファイル（`wcstack.manifest.json`）を、サポートする JSON-Schema
サブセットに対して検証します: envelope / `kind` チェック、ファイル横断の package 解決、
同名 tag/filter 衝突、衝突後 override の禁止、稼働中の `static wcBindable` サーフェスとの
drift。診断には安定コード（例 `manifest-schema-version` / `manifest-kind-invalid`）が付きます。

単一の `validateDocument` 入口が IDE 診断と CLI の両方を駆動するため、同じ入力に対して
エディタと CI で結果が一致します。`<wcs-state src="...">` の外部 state（root もボリュームも）と最寄りの
`wcstack.manifest.json` は、どちらも同じ reader で HTML ファイル相対に読みます。IDE が読むのはディスクに
保存した文書（`file:` の URI）のときで、未保存（untitled）や仮想ファイルシステムの文書は `src` を読みません
（読めない `src` と同じく、そのパスは報告しません）。外部 state のファイルを編集中で保存していないときは、
ディスク上の内容で検証します。`.ts` の state は TypeScript として読みます: getter・メソッド・`$watch` / `$on` の
ハンドラの戻りの型（`get total(): number {`・`count(cur: number): void {`・`{ a: number } | null`・`Promise<void>`・型引数）で
メンバーが隠れなくなり（4.25 までは無いと報告し、引数の `cur:` をキーと読んでいた）、TypeScript の構文のある本体
（`x as T`・`y!`・型付きの局所変数）・state が import する TypeScript のモジュール・ページの `.ts` のモジュールは型を消して読みます
（Node の `module.stripTypeScriptTypes`。それの無い実行環境 — Node 22.13 より前 — では、その本体は従来どおり検査しません）。
最寄りの manifest が stateSchema を作った state のファイルを記していれば（`wcstack.application.stateSource`、manifest からの
相対 — `wcs-schema emit` が書く）、schema はそのファイルを root の `<wcs-state src>` で読むページにだけ当てます（同じパスの
`.js` と `.ts`、`.mjs` と `.mts` は同じファイル）。インラインの state や別のファイルのページは manifest が無いものとして検査します
（4.25 までは、隣のページ — 自前のインラインの state を持つ受付画面 — の正しいパスが `wcs/path-nonexistent` の error になっていた）。
`stateSource` の無い manifest（手書き・それより前に作ったもの）は、これまでどおりすべてのページに当てます。5.4 から、サーバーが `src` を書くテンプレートをそのまま検査するとき（`{{ asset('orders.js') }}`・`<%= asset_path "orders.js" %>`・`{% static 'shop/orders.js' %}`）にも当たります: 中に書かれた名前が、そのファイルのパスの終わりと同じなら、そのファイルとみなします。変数が作る名前は比べられないので、manifest が無いものとして検査します。コマンドラインに
渡した manifest は発見を置き換え、そのうち 2 つが両方 `stateSchema` を宣言すると `wcs/manifest-state-collision`（error）です
—— ただし 2.25.0 から、それぞれが違う state のファイルを名指すなら衝突せず、各ページには root の state が読む
ファイルの schema を当てます。同梱の **`wcs-validate`** CLI は同じ検査を—— `wcstack.manifest.json`
sidecar および／または HTML の `data-wcs` バインディングに対して——ヘッドレスに CI 実行します。
CLI は npm では [**`@wcstack/lint`**](https://www.npmjs.com/package/@wcstack/lint)
として配布されています（同一の CLI バンドルを同梱する依存ゼロのラッパー）:

```bash
npx @wcstack/lint [--attr=data-wcs] [--state-tag=wcs-state] [--errors-only] <file> [<file> ...]
```

validator 自体を開発する場合や、このリポジトリの CI（`wcs-validate` job はまさに
この起動方法です）では、ソースからビルドして `node` で起動します:

```bash
# 初回のみビルド（リポジトリルートから）
cd packages/vscode-wcs && npm ci && npm run build && cd ../..

node packages/vscode-wcs/dist/cli.cjs [--attr=data-wcs] [--state-tag=wcs-state] [--errors-only] <file> [<file> ...]
```

`--errors-only`（別名 `--quiet`）は表示を error severity の行だけに絞ります。warning/info の
件数集計と exit code は変わりません。exit code は error が 1 件でもあれば `1`、引数不正・
ファイル読み取り失敗・何にも当たらないパターンは `2`、それ以外は `0` です。

在るファイルを名指さず、`*`・`**`・`?`・`[…]`・`{a,b}` を持つ `<file>` の引数は CLI が自分で展開します —
cmd.exe と PowerShell（と Windows の npm scripts）はパターンをそのまま渡すためです。`*` は 1 つのディレクトリの中だけで
`.` で始まる名前には当たらず、`**` はディレクトリをまたぎますが `node_modules` と `.` で始まるディレクトリには入りません。

sidecar は**ツール専用**です: 稼働中の `static wcBindable` 宣言を上書きすることはなく、
ファイルの欠落や陳腐化がランタイム挙動を変えることもありません。規範的なスキーマと解決
規則は `docs/wcstack-manifest-schema.md` にあります。

## Settings

| 設定 | デフォルト | 説明 |
|---|---|---|
| `wcstack.bindAttributeName` | `"data-wcs"` | バインド属性名 |
| `wcstack.stateTagName` | `"wcs-state"` | ステート定義のカスタム要素タグ名 |

## Requirements

- VSCode 1.95+
- HTML ファイル内に `<wcs-state>` 要素があること

## License

MIT
