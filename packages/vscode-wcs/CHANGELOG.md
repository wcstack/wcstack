# Changelog

この拡張は npm パッケージ群（`@wcstack/*`）とは独立に版数を振る。1.11.0 より前の版数（0.1.0 / 1.10.0）は Marketplace に公開していない内部版で、その経緯は git 履歴にある。

## 未リリース

- `wcs/subset-declaration`（新しい code）: `@wcstack/state` 5.8 の `$subsets` を調べる。形の誤り、元の一覧に `$listKeys` が無い、自分自身の部分集合は error（ランタイムは読み込みで throw する）。状態定義に無い一覧は warning。
- `this.$indexOf()` に型を付け、`$subsets` を予約名として扱う。

## 3.5.0 — 2027-01-02

`@wcstack/state` 5.7.0 と一緒に出す。新しい code は無い。

- `wcs/volume-declaration`: ボリュームの `$listKeys` を言わない。`@wcstack/state` 5.7 から、ボリュームのものとして動く（5.6 までのランタイムは接ぎ木を拒む）。
- `wcs/event-token-unbound`・`wcs/command-token-unbound`: `@wcstack/app-server` のアプリでは、同じ state のファイルを読む `server.html` と `index.html` の、もう片方の束縛も数える。サーバーだけが出すトークン（`<wcs-server-schedule>`・`<wcs-server-webhook>`）を「出すものが無い」と言い、正しいアプリが `--strict` で失敗していた。

## 3.4.0 — 2027-01-01

`@wcstack/state` 5.5.0 と一緒に出す。新しい code は無い。

- `$remote` を予約名として扱い、`this.$remoteCall()` と `this.$remoteRows()` に型を付ける（`@wcstack/state` 5.5 の実験的な機能）。

## 3.3.0 — 2026-12-30

`@wcstack/state` 5.4.0 と一緒に出す。新しい code は無い。次の変更で、今まで通っていたサーバーのテンプレートに `wcs/path-nonexistent`（error）が出ることがある。

- サーバーのテンプレートが root の `src` を書くページ（`{{ asset('orders.js') }}`・`<%= asset_path "orders.js" %>`）にも、`stateSource` のある manifest の schema を当てる。中に書かれた名前が、そのファイルのパスの終わりと同じときに当て、`wcs/state-src-unread` は言わない。今までは当たらず、パスの打ち間違いを見つけなかった。

## 3.2.0 — 2026-12-29

`@wcstack/state` 5.2.1 と一緒に出す（5.2.0 は欠番）。新しい error と warning は無い。5.0・5.1 のページにもそのまま使える。

- `wcs/path-dynamic-unknown`（info）: サーバーのテンプレートが JSON を書く state（`<%= … %>`・`@json(…)`・指す script がこのファイルに無い `state=`）の下のパスは検査していないと、その `<wcs-state>` の上で言う。`stateSchema` があれば言わず、パスを照合する（#1041）。
- `enable-ssr="markup-1"` の印の間にサーバーが描いた行と枝を、その前のテンプレートの中として読む。行の `.name` や `$1` を「`for:` の外」（`wcs/wildcard-rank`）と言っていた。行の誤字は、テンプレートの行と同じに見つける（#1042）。
- `wcs/write-path-missing`: ページにあるボリュームのパスへの代入（`<wcs-state mount="saved">` と `this.saved = reply`）を、近い名前のキーの誤字と言わない（#1042）。
- `wcs/binding-path-missing`: 空で始まるオブジェクトの id のキー（`seen: {}` と `checked: seen.12`）には言わない（#1042）。

## 3.1.0 — 2026-12-28

`@wcstack/state` 5.1.0 と一緒に出す。規則は 5.0 のものに、次を足した。5.0 のページにもそのまま使える。

- `wcs/property-unknown`（新規、warning）: ネイティブ要素に無く、近い名前のあるプロパティ（`<input>` の `valeu:`、`textcontent:`、`disabeld:`）。値はその名前の新しいプロパティに入り、画面は変わらない。近い名前の無いもの（行のデータを置く `record: .`）とカスタム要素は言わない。表は TypeScript の `lib.dom.d.ts` から作る（`scripts/emit-dom-properties.mjs`）。5.1 の state の diagnostics も同じ code で知らせる（#954・#957）。
- `wcs/handler-not-method`（新規、error）: 右辺が関数でないと分かっている値の `on*:`（`title: "abc"` のときの `onclick: title`）。getter・`null`・読めない値は判定しない（#954）。
- `wcs/storage-validate-after-value`（新規、warning）: `<wcs-storage>` の `validate:` を `value:` の後に書いた。束縛は書いた順に当たるので、最初に読み込んだ値は確かめる前に state に入る（#945）。
- `wcs/getter-untracked-read`: スクロール位置を読む getter に、`<wcs-scroll>` の `top` / `left` を束ねるよう言う（#946）。
- `<wcs-state>` のスクリプトの型に `this.$afterRender(fn)` を足した（#944）。
- `wcs/binding-type-expectation`: 真偽値のプロパティに渡した文字列と配列（`disabled: title`）、数値のプロパティに渡した文字列（`valueAsNumber: title`）も warning で言う。型はフィルタの後のもの。数値として読める初期値と `|toFixed` の結果は言わない（#954）。リポジトリの 244 ページで、3 つとも 0 件。

## 3.0.0 — 2026-12-27

`@wcstack/state` 5.0 の規則で検証する。`@wcstack/state` 5.0.0 と一緒に出す（docs/v5-direction-2026-11.md §7）。4.x のプロジェクトは 2.27.x に留まる。

- `$behavior` の `sameValueGuard` / `enableDirectionalInitialSync`（5.0 で外れた。常に有効）は `wcs/behavior-invalid`（error）で、`true` でも報告し、5.0 で外れたことと何が常に有効かを言う。`wcs/v5-migration` はこの 2 つを言わなくなった。
- `wcs/path-readonly`: `$behavior: { enableDirectionalInitialSync: false }` のページを読み分けない（出力は束ねた時点で書かれる、と常に判定する）。
- `$behavior` の型（preamble）は manifest から作るので、5.0 の state を同梱すると `enableMustache` だけになる。
- `wcs/v5-migration` は、リテラルのパスに `*` を含む `$postUpdate` を言わなくなった（5.0 は `*` をすべての行にした）。
- `wcs/storage-key-removed`（新規、error）: `<wcs-storage>` のキーを `key` で渡した形 — 属性、`attr.key:`、state に `<パス>.key` があって `<パス>.storageKey` が無いスプレッド。5.0 の要素は `key` を読まない（何も読み込まず、何も保存しない）。`key:` の束縛は `wcs/tag-member-unknown`。`@wcstack/storage` か `wcstack` の束を 5 より前の major に固定したページには言わない。
- `wcs/v5-migration`（info）を外した: 残っていたのは `<wcs-storage>` の `key` だけで、5.0 では上の error になった。
- `wcs/handle-bound-as-value` を error にした: 5.0 の state は、`semantics: "handle"` と宣言された出力をパスに束ねるのを拒む（#55）。ページが定義した要素の、リテラルで書いた `semantics: "handle"` も読む。入力でもある handle は言わない。スプレッドの展開（書き込みの検査・`→ N props` の表示）は、state と同じく handle を除く。
- `wcs/base-href-missing`（warning）を外した: 5.0 の router は basename を導かない。根で配るページには `<base href>` が要らず、名指さずにサブフォルダで配ったページは、実行時のエラーが basename が空だと言う。
- `wcs/radio-before-value`（warning）を外し、`wcs/v5-migration` は入力より前に書いた `trigger:` を言わなくなった: 5.0 の state は要素の `radio:` / `checkbox:` / `trigger` を、ほかの束縛の後に当てる（束ねるときも更新でも）。
- `wcs/command-event-argument`（warning）を外した: 5.0 の state は `on*: $command.x` の直結を引数なしで emit するので、データを取るコマンドがイベントを受け取ることはもう無い。
- `wcs/number-written-as-string` は `<input type="number">` を言わなくなった（5.0 の state は、その双方向の `value:` に数値を書かせ、空欄は `null`）。文字の入力・range・`<select>`・`<textarea>` は今までどおり言う。文面の最後は、5.0 からは `<input type="number">` がそれだけで数値を書く、と言う。
- `attr.on*:`（文字列で書いたハンドラ）は `wcs/template-syntax` の error になった。5.0 の state は束縛を計画するときに拒み、ページの初期化が失敗する（全部入りの入口が入れる script-guard の後付け）。4.34 の `wcs/v5-migration`（info）はこれを言わなくなった。判定は今までどおり、`attr.` の後が `on` と文字だけの名前。
- `wcs/getter-untracked-read` の一覧の形が、一覧を渡した `Object.groupBy` / `Map.groupBy` / `Array.from` と、行のイテレータのメソッド（`this.list.values().filter(…)`・`Iterator.from(this.list)`。ES2024・ES2025）も読む。行の項目で分ける・合計する getter が、行の項目の書き込みで古いまま黙っていた（docs/es20xx-adoption-study.md §2.2）。
- `onsubmit:` が既定で送信を止める（5.0。`action` も `method` も無く、送ったボタンに `formaction` も `formmethod` も無いフォーム）: `wcs/submit-without-prevent`（error）を外した。5.0 では報告するものが残らない —— どれも無いフォームは実行時が止め、どれかを書いたフォームは送るためのもの。
- 行は `id` でも突き合わされる（5.0）: `wcs/key-binding` の文面が、key は要らない理由に、どの行も重ならない `id` を持てばその `id` で突き合わされることを足し、`$listKeys` は別のフィールドで見分けるときのものと言う。
- 後付け `v5-migration`（4.34 の予告）は 5.0 で外れた: `features=` / `$features` のその名前は `wcs/feature-unknown`（error。後付けの名前は今までどおり manifest の `features`）になり、文面は 5.0 で外れたことを言う（`$behavior` の外れたキーと同じ形）。
- 最初の同期は要素が勝つ（5.0。入力の `initial: "target"` — `<wcs-storage>` の `value` と、`trigger` を持つ要素）: `wcs/storage-seed-clobber`・`wcs/storage-init-seed`・`wcs/trigger-seeded-truthy` は、state かその要素のパッケージ（か `wcstack` の束）を 5 より前の major に固定したページにだけ言う。5.0 のページではどれも起きない。固定の判定は `wcs/storage-key-removed` と同じもの（`pinnedRelease.ts`）。
- `wcs/tag-definition-unread`（新規、info）: 定義（クラスと、その `static wcBindable`）を lint が読めていないカスタム要素の束縛は、`wcs/tag-member-unknown` の検査をしていない。それをタグごとに 1 回、最初の束縛の上で言い、検査していない束縛を挙げる。CDN から読み込むパッケージの要素、import map が / から始まるパスで名指す部品（`--root` の無い実行）、spread で組み立てた宣言が当たる。これまでは何も言わず、宣言に無い `prompt` と出力だけの `trigger` を束ねた `<ai-agent>` のページが 0 errors で通って、動かなかった（#834）。lint の限界の告知で、`--strict` でも info のまま。ページのクラスに `static wcBindable` が無いと確かなとき、クラスの部品の state のプロパティ、ファイルを読まない実行では言わない。リポジトリのページでは 28 件（例の 3 本 — どれも部品を / から始まるパスで名指していて、`--root` を付けると 26 件は消える）。
- `wcs/tag-member-unknown`・`wcs/handle-bound-as-value`・`<wcs-storage>` の `key:` の文面: 5.0 の state は、カスタム要素が拒んだ束縛をその 1 本だけ失敗させて報告する（#834）。「ページの初期化が失敗する」と言っていた所を直した。
- `wcs/command-not-ready`（新規、info / warning）: 準備の前に拒まれるコマンドを、条件を見ずに出す形。wc-bindable 0.11 の `requires`（実行するのに値が真でなければならない、宣言したメンバー）を読む — 5.0 の `<wcs-ws>` の `sendMessage`（`connected`）、`<wcs-worker>` の `post`（`running`）、`<wcs-notify>` の `notify`（`granted`）、`<wcs-storage>` の `load` / `save` / `remove`（`storageKey`）、`<wcs-upload>` の `upload`（`url`・`files`）、`<wcs-broadcast>` の `post`（`name`）。要る入力を束ねもマークアップに書きもしない `command.<method>:` 束縛は info。要素が束ねた要る出力を見ずに出す emit（そのパスを読まない root の state のメソッド、何も止めない `on*: $command.x`）は warning。getter を読む・ほかのメソッドや `$` の API を呼ぶ・`this` を分けて読むメソッドと、`for:` の行の中の要素では黙る。要素が束ねていない要る出力も言わない: 5.0 の宣言でリポジトリの全ページにかけると、出力も言う初めの版は `<wcs-notify>` の 3 ページすべてに誤報を出した（`permission` か `<wcs-permission>` で許可を見ていた）。code は実行時の `[wcs/command-not-ready]` と同じ。組み込みタグの宣言はコミット済みの dist から生成するので、効くのは 5.0 のリリースから（`emit-builtin-tags.mjs` は `commandRequires` を書く）。ページが自分で定義する要素は、リテラルの `requires: ["…"]` を読む。
- 修飾子 `#sync=`（`call` / `connect`）は 5.0 で外れた: `wcs/template-syntax` の error になった。要素は、行や枝の中でも束ねる時には接続済みで、値はその時に読まれるので、選ぶ時点が残っていない。5.0 の state は知らない修飾子（`#33`）として束縛を計画するときに拒み、ページの初期化が失敗する。4.34 は予告していない（取り外しは 4.34 の後に決めた）。hover は `#sync=` を説明しなくなった。修飾子を取らない左辺（構造の `for:` など・spread）では、今までどおり `wcs/binding-syntax` だけが言う。
- イベントの委譲は書いたときだけ（5.0。`on…#delegate:` — delegation の後付け）: `wcs/delegated-current-target` は `#delegate` の束縛だけを見て、`#delegate` を外した左辺を案内する（`onclick#prevent,delegate` → `onclick#prevent`）。`#delegate` の無い `on*:` は要素で聞くので、`currentTarget` を読んでも報告しない（4.x はこの型の `on*:` をすべて委譲し、`#direct` を案内した）。イベント束縛以外の `#delegate` は `#direct` と同じく「無視される」warning（`wcs/template-syntax`）。補完と hover が `delegate` を知り、`direct` の説明は 5.0 の既定であることを言う。
- `wcs/state-not-object`（新規、error）: オブジェクトでない状態 —— サーバーがログインしていない利用者に出す `null`・一覧・数値・文字列 —— を、実行時が読む渡し方（`state=` が指す JSON の script、読める `.json` の `src`、`json=`）で渡した形。5.0 の state は要素の初期化を `#56` で失敗させる（#867）。モジュールの `export default` は評価しないので言わない。
- `wcs/html-in-foreign-content`（新規、warning）: `<svg>` / `<math>` の中（そこの `<template>` の中も）に書いた HTML の要素のうち、ブラウザの HTML パーサが外へ出すもの（仕様の一覧 —— `<div>`・`<p>`・`<span>`・`<table>`・`<ul>` など、`color` / `face` / `size` を持つ `<font>`）。パーサはその前で `<svg>` を閉じ、要素を、その後ろから `</svg>` までと一緒に SVG の外 —— そこの `<template>` の外 —— に置く。`<svg><template data-wcs="for: items"><g><div>{{ .name }}</div></g></template></svg>` の `{{ .name }}` はページの直下で読まれ、state は別の話の文面（`[wcs/wildcard-rank]`）で初期化に失敗したが、拡張は書いたとおりに読むので何も言わなかった（継ぎ目アプリ org-planner）。`<svg>` / `<math>` ごとに最初の 1 つ。中身が HTML の要素（SVG の `<foreignObject>`・`<desc>`・`<title>`、MathML の `<mi>`・`<mo>`・`<mn>`・`<ms>`・`<mtext>`・`<annotation-xml encoding="text/html">`）の中は言わない。
- `wcs/tag-definition-unread`: 読めていないクラスの部品のテンプレートも言う —— `${…}` で組み立てたもの、または `<wcs-state bind-component>` を持つ文字列が部品のモジュールに複数あるもの。その中のパスは検査していない。部品ごとに 1 回、部品のファイルのテンプレートの位置に（エディタではマウントする要素の上に）。継ぎ目アプリ org-planner: そこの打ち間違いは通り、1 つの文字列で書いたテンプレートの同じ打ち間違いは報告された。
- JSDoc の `@typedef {object} Name` と `@property` の行の形を読む（`{Object}`・型の無い `@typedef`・`@prop`・省略可能な `[name]` / `[name=default]`・ドットの名前 —— `object` のフィールドの下の `owner.name`、`object[]` の下の `members[].id`）。`@typedef {{ … }} Name` の形しか読まず、`Name` を素の `object` として、`/** @type {Node[]} */ items: []` の行のフィールドを `wcs/binding-path-missing` と誤報していた（継ぎ目アプリ org-planner）。読めない型の `@property` がある `@typedef` は、今までどおり読まない。
- `wcs/recursion-unsupported`: `$eqPath` の鍵のパスと `$eqIndex` のパスの `**` を言う（error）。どちらもパスをそのままパターンにするので、呼ぶたびに `**` を拒む: 再帰 getter の `this.$eqPath("selectedId", "tree.**.id")` はどの行でも失敗し、拡張は何も言わなかった（継ぎ目アプリ org-planner）。文面は動く形 `this.$eq(path, this["tree.**.id"])` を案内する。`$eq` / `$eqPath` のパスは `this[…]` と同じに読まれる（`**` は深さに束縛される）ので、`$getAll` のパスと同じに検査する —— `$recursion` の無い `**`、アンカーに合わない `**` を言う。
- 人が手で書いたレシピ帳アプリ（5.0.0-rc.4）から:
  - `wcs/state-json-invalid`（新規、error）: JSON で渡す状態（`state=` が指す script・`json=`・`.json` の `src`）が JSON として読めない。引用符の無いキー・単一引用符・コメント・末尾のカンマ・`export default` を見分けて、その場所で言う（#1011）。
  - `wcs/state-content-ignored`（新規、warning）: 読む元の無い `<wcs-state>` の中に直接書いた JSON・`export default`（#1005）。
  - `wcs/link-href`（新規、error）: `to` が無く `href` を渡した `<wcs-link>`（#1006）。
  - `wcs/mount-path-taken`（新規、error）: `mount=` と同じパスの値を持つルートの state（#1008）。
  - 結果を読めない getter の下のパスは `wcs/binding-path-missing` / `wcs/watch-path-missing` にせず、getter の上で 1 回 `wcs/path-dynamic-unknown`（info）を言う（#1007）。

## 2.27.0 — 2026-11-29

`@wcstack/state` 4.34.0 から作った（npm の `@wcstack/lint` 4.34.0・`@wcstack/typescript` 4.34.0 と同じ判定）。5.0 の予告（著者の決定 2026-11-29 — docs/v4-direction-2026-10.md §5.31、手引きは docs/migration-v5.ja.md）。`@wcstack/state` 4.34 の `v5-migration` の後付けが実行時に言うものの、静的な対。

- `wcs/v5-migration`（新規、info）: 5.0 で変わるもののうち、マークアップとスクリプトから読めるもの — リテラルのパスに `*` を含む `$postUpdate`（4.x は呼んだ側の行、5.0 はすべての行）、`<wcs-storage key="…">` とその `key:` の束縛（5.0 は `storage-key` / `storageKey:` だけ）、`attr.on*:`（5.0 は拒む）、同じ要素のほかの入力より前に書いた `trigger:`（5.0 は入力を先に当てる）、`$behavior` の `sameValueGuard: false` / `enableDirectionalInitialSync: false`（5.0 で無くなる）。断定できる形だけを読む: リテラルのパス、書き下した束縛、宣言を知っている要素、リテラルの `false`。
- 5.0 が設計で消す罠をすでに名指している 10 の規則（`wcs/submit-without-prevent`・`wcs/storage-seed-clobber`・`wcs/storage-init-seed`・`wcs/trigger-seeded-truthy`・`wcs/number-written-as-string`・`wcs/radio-before-value`・`wcs/command-event-argument`・`wcs/handle-bound-as-value`・`wcs/delegated-current-target`・`wcs/base-href-missing`）の文面に、5.0 がどうするかと手引きの節を足した。

## 2.26.0 — 2026-11-29

`@wcstack/state` 4.33.0 から作った（npm の `@wcstack/lint` 4.33.0・`@wcstack/typescript` 4.33.0 と同じ判定）。継ぎ目アプリ counter-assist（LLM の回答を `$stream` で流すコンソール・ワーカーでの CSV の取り込み・1 本の SSE を読む呼び出し表示 — 片方のページは `@wcstack/signals`、片方は state）から。作者がわざとした 25 の誤りに lint は何も言わなかった（2026-11-28 の著者の決定 — docs/v4-direction-2026-10.md §5.29）。

- `wcs/stream-declaration`（新規、error）: オブジェクトリテラルで書いた `$stream` のエントリに、`fold` があって `initial` が無い、または `source` が無い。ランタイムは state を取り込むときに拒み（`$stream entry "answer": fold needs an initial value.`）、ページは初期化に失敗する。`initial: undefined` は初期値（ランタイムの `"initial" in def`）。spread・計算されたキーのあるエントリ、名前や呼び出しのエントリ、後に書いた spread が置き換えうるエントリ、ボリューム・`bind-component` の state は見ない。`src=` のファイルの state はそのファイルに報告する。
- `wcs/html-sink-input`（新規、warning）: HTML の書き込み先（`html:`・`innerHTML:`・`outerHTML:`・`srcdoc:`）に、ページのフォームの部品（文字を打つ `<input>`・`<textarea>`・`<select>`）が双方向の `value:` で書き戻すパスを束ねた。`for:` の中の `.x` は `list.*.x` に読み替えて比べる。書き込み先のフィルタでは黙らない（「フィルタが消毒するのでなければ」と言う）。書き込み先の束縛ごとに 1 回。
- `wcs/signals-dual-entry`: ページが走らせるローカルの module（とその import 先）の import も数え、URL が運ぶもので判断する — 2 つのエントリ（`.` と `./dom`）で片方がエントリごとに束ねる CDN（esm.run・jsDelivr の `+esm`・esm.sh）から来るか、両方がビルドの違う `dist` のファイル（`.esm.js` と `.esm.min.js`）、または 2 つの版（error）。1 つのビルドのファイルとして配る 2 つのエントリと、import map の与えない裸の名前（バンドラ）は通す。module の中の所見はその module に報告する（CLI はそのファイルの行、IDE はページの読み込みの上）。ページの所見の検査は `packageLoadValidator.ts` に移った。
- `wcs/lint-version-behind`: ページが走らせるローカルの module の固定も読む。そうした module が `@wcstack/signals` を読み込むか版を固定するページは、CLI の `nothing to check:` に載せない（signals のページが載っていた）。
- `wcs/event-before-binding`（新規、warning）: リテラルの `url` の `<wcs-sse>` / `<wcs-ws>`、リテラルの `name` の `<wcs-broadcast>` の、`semantics: "event"` の出力への `eventToken.<出力>:`。要素は state を束ねる前に接続し、最初のイベントは失われる。始める属性を束ねる（`url:` / `attr.url:`）・出力をプロパティとしても束ねる（`message:` / spread）・`manual`・`<template>` の中・`<wcs-state>` の無いファイルでは黙る。生成カタログ（`builtinTags.generated.ts`）に `events`（`semantics: "event"` の出力）を足した。
- `wcs/input-nested-write`: 直し方に 2 つ目を足した — 要素には別のキーを束ねて、保存したいときにそのキーへコピーを代入する（勧めていた getter は下への書き込みのたびに読み直され、`<wcs-storage>` はそのたびに保存する — counter-assist ではトークンごと）。
- インラインの state の型（`defineState`）が `$stream` を知る（`@wcstack/state` の `defineState` と対。2026-11-28 の著者の決定、docs/v4-direction-2026-10.md §5.29）: `$streamStatus` / `$streamError` を `$stream` に書いた名前に絞る（オブジェクトの形も dotted の形 `this["$streamStatus.<name>"]` も。宣言していない名前は型エラー）。エントリの関数の引数に型が付く（`args` の state・`source` の `AbortSignal`。注釈なしで `noImplicitAny` を通る）。`source` は必須。
- `$stream` を宣言した state で、`$on` のハンドラの state のどの名前も `any` になっていた（typo が型エラーにならなかった）のを直した。

## 2.25.0 — 2026-11-28

`@wcstack/state` 4.32.0 から作った（npm の `@wcstack/lint` 4.32.0・`@wcstack/typescript` 4.32.0 と同じ判定）。2026-11-28 の著者の決定（docs/v4-direction-2026-10.md §5.28）から。

- コマンドラインに渡した application manifest の 2 つが両方 `stateSchema` を宣言しても、それぞれが違う state のファイル（`stateSource`、`wcs-schema emit` が書く）を名指すなら `wcs/manifest-state-collision` にしない。各ページには、ルートの `<wcs-state src>` が読むファイルの schema を当て、どちらのファイルも読まないページには当てない。同じファイル（`.ts` と `.js` も同じ）を名指す 2 つ・名指さないものがある組・比べられない組（絶対と相対のパス）は今までどおり衝突し、衝突が 1 つでもあればどの schema も使わない。生成した schema を持つアプリ 2 つ（このリポジトリの examples/lending-desk と street-reports）を、1 回の実行で検査できる（2026-11-28 の著者の決定、docs/v4-direction-2026-10.md §5.28）。IDE はページごとに最も近い manifest を発見するので、もとから衝突しなかった。

## 2.24.0 — 2026-11-27

`@wcstack/state` 4.31.0 から作った（npm の `@wcstack/lint` 4.31.0・`@wcstack/typescript` 4.31.0 と同じ判定）。外部の評価 — wcstack 4.28.0 でビルドなしの確定申告の下書きツールを 25 日で作る Advent Calendar の連載の記録 — から（2026-11-27 の著者の決定、docs/v4-direction-2026-10.md §5.27）。

- `stateSchema` が何も言わない所（素の `{}` — 行に型の無い一覧の `items: {}`・`null` の型・`any`）のパスは、schema が無いときと同じに検査する（`wcs/binding-path-missing`、warning。data-wcs・`{{ }}`・コメントの束縛）。schema を足しても検査は弱くならない。これまでは沈黙し、空で始まる一覧に `wcs-schema` が書いた schema を置くと、その下の綴り違い（`.deductio`）が何も言わずに通った。スコープの開いたパス（spread）は今までどおり黙る。リポジトリのページの診断は変わらない。
- `wcs/getter-untracked-read`: getter が `this.<一覧>` を読み、配列のメソッド（`reduce` / `filter` / `map` / `some` …。`filter` / `slice` / `toSorted` の後・`[...this.list]` も）の callback か `for…of` で行のオブジェクトから項目を読み、その項目がパスで書かれるとき。ページの束縛が書けば error（`#ro` と書き戻さない要素は数えない）、契約の無いカスタム要素の `value:` / `checked:` かスクリプトの書き込みなら warning。直し方は `this.$getAll("incomes.*.amount", [])`。§5.26 で未決だった形（継ぎ目アプリ street-reports の `filter`）。リポジトリの例への新しい報告は 0 件（作る途中で、`checked#ro` とハンドラで一覧を置き換える state-cross-tab-todo と、`<option>` の `value:` の music-room への誤報を潰した）。
- 「もしかして」を、行のフィールドだけでなく、無いパスのどの段にも（トップレベルのキーと getter・オブジェクトのメンバー）。ランタイムと同じ。

## 2.23.0 — 2026-11-26

`@wcstack/state` 4.30.0 から作った（npm の `@wcstack/lint` 4.30.0・`@wcstack/typescript` 4.30.0 と同じ判定）。継ぎ目アプリ street-reports（初めての作者が React のアプリを wcstack に移した）から、ほかのフレームワークの癖の規則（2026-11-25 の著者の決定: ランタイムが拒むか黙って落とすものは error、ほかは warning。確かなことだけを言う）。リポジトリのすべてのページで error は 0 件のまま。

- `wcs/binding-expression`（新規、error）: 束縛の右辺（最初の `|` より前）が式 — `hidden: !loading`・`textContent: count + 1`・`class.active: status === 'new'`・`` attr.href: `/r/${id}` ``・`{{ count + 1 }}`・`<!--@@: … -->`。空白か `` ! ? = < > + ( ) ' " ` & , `` を含む右辺を式とする（パスはどれも持てない）。形にフィルタがあればそれを示す（`!x` → `x|not`・`x > 0` → `x|gt(0)`・`x === 'new'` → `x|eq(new)`・`x + 1` → `x|add(1)`）。呼び出しやアロー関数の `on…:` には、ハンドラはメソッドの名前で `(event, ...ループの添字)` で呼ばれると言う。同じ文字列の `wcs/binding-path-missing` / `wcs/path-nonexistent` は重ねない。これまでは「存在しないパス」と言い、引用符やバッククォートで始まるものと、読めないキー（`new Set()`）の下では何も言わなかった。`a || b`（既に `wcs/binding-syntax`）と `<wcs-state>` の無いファイルの `{{ }}`（Handlebars の `{{#each}}`）には言わない。
- `wcs/attribute-mustache`（新規、warning）: 束縛属性以外の属性の値の `{{ }}`（`href="/reports/{{ id }}"`）。属性には書いたまま残る。サーバーのテンプレートが埋めるなら正しいので warning。`<wcs-state>` のあるファイルだけで、state が `enableMustache: false` を宣言していれば黙る。
- `wcs/structural-element`（新規、error）: `<template>` でない要素に単独で書いた `if:` / `elseif:` / `else:` / `for:`。ランタイムはその名前のプロパティを書くだけ。
- `wcs/collection-mutation`（新規、error）: state のリテラルで `new Set(…)` / `new Map(…)` を初期値に持つキーへの `this.selected.add(id)`・`.delete`・`.clear`・`this.byId.set`（`wcs/array-mutation` と同じ所を見る）。同じメソッドでキーを代入し直すときは黙る。
- `wcs/row-id-shared`（新規、warning）: `for:` の行の要素のリテラルの `id`（束ねていないもの）。ループと id ごとに 1 回。行の中の `if:` の枝の下は黙る（`examples/homeroom` の `if: .answering` は 1 行だけで描かれる）。
- `wcs/event-name-case`（新規、warning）: `onSubmit:` / `onClick:`（`on` の直後が大文字）。
- `wcs/inline-import`（新規、error）: インラインの `<wcs-state>` / `<wcs-guard-handler>` のスクリプトの相対・ルート相対の静的 import（blob: URL から評価されるので解決しない）。完全な URL・裸の指定子・`src=` の state には言わない。
- `wcs/key-binding`（新規、warning）: ネイティブ要素の `key:`（React の key）。カスタム要素には言わない（`<wcs-storage>` の `key` は入力）。
- CLI の `--strict`: state をまるごと読めなかったと言う info（`wcs/state-src-unread` と、state の先頭の `...spread` の `wcs/path-dynamic-unknown`）を warning と同じく数え（exit 1。値を読めないキーの `wcs/path-dynamic-unknown` は今までどおり通す）、summary 行（`(strict; N unchecked counted as warnings)`）と `strict:` の注記でそう言う。`--errors-only` でもその行を出す。`--strict` なしでは info のまま。これまでは `--strict` でも、そうした state を検査しないまま exit 0 だった。

## 2.22.0 — 2026-11-25

`@wcstack/state` 4.29.0 から作った（npm の `@wcstack/lint` 4.29.0・`@wcstack/typescript` 4.29.0 と同じ判定）。継ぎ目アプリ garden-plots（部品で組み立てるページ）から、著者が決めた 2 点（docs/v4-direction-2026-10.md §5.25）: lint は部品を読む・`radio:` の順序は lint が知らせる。

- `wcs/radio-before-value`（新規、warning）: `radio:` / `checkbox:` を、その要素に値を与える束縛（`attr.value:` / `value:`）より前に書いた（`<input type="radio" data-wcs="radio: theme; attr.value: .value">`）。束縛は書いた順に当たり、`radio:` は当たるときに要素の `value` を比べるので、まだブラウザの既定の `"on"` と比べる: 最初の描画ではどれも選ばれず、実行時は何も言わない（後から state に書くと正しいものが選ばれる）。`radio` / `checkbox` の上で報告し、直した順を言う。値の束縛が前にあるとき・値がマークアップのリテラルだけのときは黙る。
- **宣言的カスタムコンポーネント（`data-wc-definition`）を読む。** 4.28 までは DCC を知らなかった（作者がわざとした 45 通りの間違いのうち、捕まえたのは 2 つ）。
  - 定義は、それ自身の範囲: テンプレートの中のマークアップは定義の `<wcs-state>` に、ページのマークアップはページの state に対して検査する。両方のキーを 1 つの集合として見ていたので、部品だけが持つキーへのページの束縛も、その逆も通っていた。部品のファイル単体も同じに検査する。
  - `wcs/dcc-declaration`（新規、error）: 実行時がタグを定義するときに拒む定義（リストでない `$bindables` / `$commands`、空・`$` で始まる・2 回書いた・state に無い項目、`$bindables` のメソッド、`$commands` の値、定義の中の `bind-component` と 2 つ目の `<wcs-state>`）。確かなときだけ言う。
  - `wcs/tag-member-unknown`: ページが DCC に束ねるメンバー（`<my-pager data-wcs="totl: n">`・`command.nxt:`）を、定義の `$bindables` / `$commands` と突き合わせる。定義は、ページの中か、import map が autoloader の `dcc` ローダーに名指すファイル（`.html` か `|dcc` の eager のキー、`|dcc/` の名前空間）から読む。読めないファイルは黙る。
  - `wcs/dcc-attribute`（新規、warning）: `$bindables` のメンバーを属性で書いたインスタンス（`<my-pager total="120">`）。実行時の 4.28 の警告と同じ code。
- **クラスの部品（`bind-component`）を読む。** クラスは、import map が autoloader に名指すファイル（eager のキー・名前空間）と、ページが読み込むモジュールの `customElements.define` から見つける。部品のテンプレートの中の部品も辿る。`state = { … }` がオブジェクトリテラルのときだけ読む。
  - 部品が公開する getter を、マウントした所のパスとして知る（`user.display`、行の `.display`）。それを読むページへの誤報 `wcs/binding-path-missing` が消え、ページの JSDoc の型に getter を手で宣言する回避策が要らなくなる（その宣言は、部品での改名を隠していた）。
  - 部品のメソッドに `wcs/nested-assign` と `wcs/array-mutation` を当てる（ページと同じ誤りで、同じく error）。所見は部品のファイルの位置で、エディタではページの import map の値（無ければ要素のタグ名）の上に出る。
  - 部品のテンプレートのパスを、先頭のキーで検査する（`wcs/binding-path-missing`、warning）: 部品自身のキーでも、ページが渡したキー（`state.view:`）でも、マウント先のオブジェクトのキーでもないとき。実行時の 4.28 の報告と同じ基準。マウント先の形が分からないとき（空で始まるリストの行）は黙る。ページの最上位のパスなら、渡し方を言う。

## 2.21.0 — 2026-11-19

`@wcstack/state` 4.26.0 から作った（npm の `@wcstack/lint` 4.26.0・`@wcstack/typescript` 4.26.0 と同じ判定）。継ぎ目アプリ lending-desk（TypeScript のチームが書く備品の貸出 — strict・共有の型・本番のビルド）が見つけた道具の穴を直した。作者がわざとした 20 の間違いのうち 3 つは、どの検査も通っていた。

- **ページ内の `<wcs-state>` のスクリプトを JavaScript として検査する。** 仮想コードは `.js`（`// @ts-check`）、前置きの型は JSDoc。JSDoc の型が効き（`/** @type {Item[]} */ items: []` が `never[]` にならない）、TypeScript の構文（`const n: number`・`as`・`!`・`import type`）はその場所でエラーになる — ブラウザでは構文エラーになる書き方。TypeScript として検査していた 2.20.0 までは、JSDoc を無視し、型の注釈を通していた。getter の戻り値の `any` は `/** @returns {any} */` の JSDoc で入れ、自分の JSDoc を持つ getter には入れない。`import { defineState } from "@wcstack/state/define"` を書いたページの TS2440 も直した。
- `$on` のハンドラの引数に型が付き（`state`・`event`・添字、`this` はエラー）、`this.$command` は `$commandTokens` の名前に絞られる（`defineState` と同じ）。
- **`.ts` の state の戻り値の型を読む。** `get total(): number {`・`save(): void {`・`$watch` の `count(cur: number): void {` が見えず、誤報の `wcs/binding-path-missing`（作者のアプリで 143 件）、スキーマがあれば `wcs/path-nonexistent` のエラー、引数の `cur` を `$watch` のキーと読んでいた。スクリプトの規則（`wcs/getter-untracked-read` など）もそうした getter を飛ばしていた。本体やモジュールの TypeScript は Node の型の除去（`module.stripTypeScriptTypes`、Node 22.13 以降）を通して読む。
- `.ts` のモジュールで定義した自作要素を検査する（`wcs/tag-member-unknown`）。`.js` / `.mjs` しか辿っていなかった。
- JSDoc の `import("./api.ts").Item` を辿る（ローカルの `interface` / `type` / `@typedef`）。読めない型と、`cond ? x : []` の getter の行は「存在しない」でなく「わからない」（`wcs/path-dynamic-unknown` の info 1 件）。
- `$watch` はスキーマを見る。`wcs/filter-input-type` は行のフィールドとスキーマの型も見る（日付のフィルタは `Date` だけ）。
- `wcs/filter-arg-enum`（新規、warning）: リテラルの集合の型（スキーマの `enum` / `const`、JSDoc の union）のパスを、その外の値と比べる（`status|eq('aproved')`）。
- `wcs/drift-state-key`（新規、warning）: 当てたスキーマの最上位のキーが、state のスクリプトと食い違う — スキーマが古いか、別のページのもの。古いマニフェストのままでは、`.ts` だけの改名が lint を通っていた。
- **`stateSource` のあるマニフェストは、ルートの `<wcs-state src>` がそのファイルのページにだけ当てる**（`.js` ≡ `.ts`、`.mjs` ≡ `.mts`）。ページ内に state を持つ 2 枚目のページが、1 枚目のスキーマで `wcs/path-nonexistent` のエラーを受けていた。

## 2.20.0 — 2026-11-17

`@wcstack/state` 4.25.0 から作った（npm の `@wcstack/lint` 4.25.0・`@wcstack/typescript` 4.25.0 と同じ判定）。継ぎ目アプリ stamp-rally（画面とセンサーの API のスタンプラリー — 全画面・画面の向き・傾きとセンサー・共有・連絡先・資格情報・スリープの抑止）が見つけた lint の穴を直した。作者がわざとした 20 の間違いに、lint は 1 つも報告しなかった。著者が lint の検査にすると決めた 7 つ:

- `wcs/path-readonly`: カスタム要素が書くメンバー（`wcBindable.properties` のメンバー）を、setter の無い getter に束ねた形も報告する（error）— `<wcs-wakelock data-wcs="held: keepAwake">` と `get keepAwake()`。出力だけのメンバーは束ねた時点で要素の値を書くので、ランタイムはページごと初期化を拒む。lint は 0 件だった。判定はランタイム（state の `attachProperty`）と同じ: 出力だけのメンバーは `#ro` でも束ねた時点で書かれ、`#init=none` ならイベントのたび、`#ro,init=none` だけが何も書かない。入力でもあるメンバー（`<wcs-storage>` の `value`・`trigger`）はイベントのたび（`#ro` なら書かない）と `#init=element` の束ねた時点。spread が束ねるメンバーも同じ。組み込みの `wcs-*` タグと、ページがリテラルの `static wcBindable` で定義する要素が対象。
- `wcs/token-undeclared`: state に `$commandTokens` / `$eventTokens` **そのものが無い**ときも報告する — `command.<method>: $command.x`（error）・スクリプトの `this.$command.x`（error）・`on*: $command.x` と `eventToken.<member>: name`（warning）。宣言したリストに名前が無いときだけ報告していて、トークンが 1 つも無い state（contacts の README の Quick Start を写したページ）では黙っていた。「無い」と言うのは宣言を全部読める state だけ（トップレベルに spread の無い `export default { … }` か JSON で、キーが無いか空のリスト）。`$eventTokens` に無い `$on` のエントリも報告する（error — ランタイムは state の読み込みを拒む）。
- `wcs/token-undeclared`: 未宣言の `on*: $command.x` を、`wcs/binding-path-missing` ではなくこの code で報告する（warning のまま — ランタイムはイベントのたびに `[wcs/token-undeclared]` を報告し、初期化は通る）。
- `wcs/command-event-argument`（新規、warning）: `on*: $command.x` を、引数を取る組み込みタグのコマンドに直結した。トークンは `(event, ...添字)` で emit され、`<wcs-screen-orientation>` の `lock(event)`・`<wcs-share>` の `share(event)` はブラウザの TypeError が `error` に出るだけ、`<wcs-credential>` の `get(event)` は何も言わず `null` になる。state のメソッドから emit する形を言う。組み込みタグの目録が、各コマンドのメソッドの宣言引数の数（`commandArity`）を持つようになった。引数の無いコマンド・ネイティブ要素のコマンドと、受け取る種類でない第 1 引数を無視する 4 つのコマンド — `<wcs-fetch>` の `fetch`・`<wcs-ws>` の `close`・`<wcs-idle>` の `start`・`<wcs-notify>` の `close` — には出さない。
- `wcs/frequency-invalid`（新規、warning）: センサーのタグ（`<wcs-accelerometer>` / `<wcs-gyroscope>` / `<wcs-magnetometer>` / `<wcs-ambient-light-sensor>`）の、正の数値でないリテラルの `frequency`（`"60hz"`・`"0"`・`"-5"`）。要素はそれを「指定なし」として読み、センサーは既定の頻度で黙って動く。
- `wcs/output-path-written`（新規、warning）: 出力に束ねたパスへ、スクリプトがリテラルの `true` を代入する（`<wcs-fullscreen data-wcs="active: viewerFs">` と `this.viewerFs = true`）。代入は要素に届かず、その値を表示する束縛（`class.fullscreen: viewerFs`）だけが変わる — ページが、要素のしていないことを言う。わざと狭い: `true` の代入だけ。state の値を自分のものとして受け取る束縛 — カスタム要素の入力・双方向のメンバー、ネイティブ要素の双方向の束縛（`checked: flag`）、宣言を読めないカスタム要素のメンバー — にも束ねたパスと、アクセサのあるパスには言わない。
- `wcs/target-selector`（新規、warning）: `target` を CSS セレクタとして読むタグ（`<wcs-fullscreen>` / `<wcs-pip>` / `<wcs-pointer-lock>` / `<wcs-intersect>` / `<wcs-resize>`）の、裸の語の `target`（`target="viewer"`）。文書にその id の要素があり、そのタグ名の要素が無いとき — `#viewer` のつもり。
- `wcs/input-nested-write`: 文面の直し方を、`wcs/path-readonly` にならない形で言う — setter を添えたアクセサペア（`value#init=element: <getter>`）か、保存した値を戻さないなら一方向の `value#ro: <getter>`。「getter を束ねる」とだけ言っていて、そのとおりに setter も `#ro` も無い getter を束ねると、要素が知らせる値（別のタブでのキーの変更）の書き戻しが拒まれた。報告する条件は変えていない。
- 出力だけのメンバーが書くスロットの下のパスを「存在しない」と言わない。`picked: null` と `<wcs-contacts data-wcs="value: picked">` の `picked.0.name.0`（contacts の README の例そのもの）、`<wcs-fetch>` の `value:` や spread が書く `<パス>.value` の下が、1 件ずつ偽の `wcs/binding-path-missing` になっていた。値を読めないキーと同じく、その下を束ねていればスロットのキーの上に `wcs/path-dynamic-unknown`（info）を 1 回出す。キーに JSDoc の `@type` があれば、その形で検査する。リポジトリの例のページでは、13 件の warning が 4 件の info になる。

## 2.19.0 — 2026-11-15

`@wcstack/state` 4.24.0 から作った（npm の `@wcstack/lint` 4.24.0・`@wcstack/typescript` 4.24.0 と同じ判定）。継ぎ目アプリ town-archive（写真 12,000 点のアーカイブ — 無限スクロールの長い一覧と、職員の表）が見つけた lint の穴を直した。作者がわざとした 25 の間違いに、lint は 1 つも報告しなかった。

- 1 つの JSDoc コメントに書いた複数の `@typedef` をすべて読む。最初の 1 つしか読まず、残りの型で宣言したリストの行のフィールドが `wcs/binding-path-missing` になっていた（誤報）。
- `wcs/delegated-current-target`: ハンドラの中の入れ子の関数（`this.items.find((x) => … event.currentTarget …)`）での読みも報告する。dispatch の後に走る関数（`setTimeout`・`.then` などに渡したもの）は今までどおり黙る。
- `wcs/getter-untracked-read`: getter の中のウィンドウと文書の読み — `innerWidth` / `innerHeight`・`devicePixelRatio`・`scrollX` / `scrollY`・`matchMedia(…)`・`navigator.onLine`・`document.documentElement.clientWidth`・`document.visibilityState` など — も報告する（`Date.now()` と `location.*` に加えて）。getter は最初の値のままになる。文面は、束ねる先の要素（`<wcs-resize>`・`<wcs-media-query>`・`<wcs-network>`）を言う。
- `wcs/body-binding`（新規、error）: `<body>` / `<html>` に書いた `data-wcs`。`<wcs-state>` が束ねるのは `<body>` の中で、この 2 つの要素そのものは束ねられない。4.24 からは実行時（diagnostics の後付け）も同じ code で警告する。
- `wcs/link-handler`（新規、error）: `<wcs-link>` の `data-wcs` に書いた `on*:`。ホストは `display: none` で、クリックは隣に作られる `<a>` で起きるので、ハンドラは一度も走らない。
- `wcs/root-margin-unit`（新規、warning）: `<wcs-intersect>` / `<wcs-infinite-scroll>` のリテラルの `root-margin` に、`px` も `%` も付かない長さがある（`200`、`0 0 900 0`。`0` だけでもブラウザは拒む）。束ねた `rootMargin:` は検査しない。

## 2.18.0 — 2026-11-15

`@wcstack/state` 4.23.0 から作った（npm の `@wcstack/lint` 4.23.0・`@wcstack/typescript` 4.23.0 と同じ判定）。継ぎ目アプリ ekiden-entry（入力の重い申し込みウィザード — IME・オートフィル・行の中の入力・フォーム連携のカスタム要素）が見つけた lint の穴を直した。作者のページでは、仕込んだ誤り 21 件に何も言わず、偽の warning を 91 件出していた:

- 値を読めないキーの下を「存在しない」と言わない。その場に書いたリテラルでない式 — 読めない値のメンバー（`const init = emptyEntry()` の `team: init.team`）・呼び出し（`errs: emptyErrs()`）・条件式・呼び出しを続けたリテラル（`[1, 2].map(…)`）— と、先頭の行を書いていない配列（`[newRunner()]`）の行は、辿れない名前と同じく中身の分からないキーとして読み、その下を束ねていればキーの上に `wcs/path-dynamic-unknown`（info）を 1 回出す。以前は、その下のパスが 1 件ずつ偽の `wcs/binding-path-missing` になった。`for:` の行のパス（`.name`）も「その下に束ねたパス」に数え、ほかの宣言（行の getter・`$recursion`）で分かるパスは数えない。オブジェクトリテラルを束縛する `const` のメンバー（`team: DEFAULTS.team`、import したものも）は、そのキーの形を読んで検査する。
- `wcs/radio-name-shared`（新規、warning）: `for:` の行の中の、`name` をリテラルで書いたラジオ（`name="sex"` と `radio: .sex`）。どの行のラジオも同じ name になり、ブラウザは全部の行を 1 つのグループにする — ページ全体で 1 つしか選ばれた状態にならない。name を束ねてある・行のものでないパス（`radio: selectedId`）・行ごとに `<form>` がある、では言わない。
- `wcs/number-written-as-string`（新規、warning）: 変換の無い双方向の `value:` が、state が数値で持つパス（種・JSDoc の `@type`・stateSchema。行のフィールドも）を指す。要素は文字列を書くので、`count + 1` が `"51"` になる。`valueAsNumber:` と入力フィルタ（`value|number:`）を言う。
- `wcs/two-way-output-filter`（新規、warning）: 双方向の `value:` / `valueAsNumber:` の出力フィルタ（`value: code|upper`・`value: price|locale`）。打つ欄では 1 打鍵ごとに欄が書き換わり、キャレットが末尾へ飛び、IME の変換が途切れ、state は整形済みの文字を受け取る。確定した値を書き戻す束縛（`#onchange`・スライダー・`<select>`）は、戻り道の入力フィルタが無いときだけ報告する。要素の書いた文字をそのまま返すフィルタ（`string`・`nullIfEmpty`・`coalesce(…)`・`defaults('')`）と `#ro` では言わない。
- `wcs/binding-type-expectation`: `attr.*` に boolean を束ねたときの文面を、起きることで言う（ランタイムは `String(value)` を書き、属性を外すのは `null` / `undefined` だけ）。値が `true` / `false` の属性 — ARIA の状態（`attr.aria-invalid: flag|truthy`）と `contenteditable`・`draggable`・`spellcheck` — には何も言わない（誤報だった）。ネイティブ要素の論理属性（`attr.disabled: flag`）は「`disabled="false"` でも効く」と言い、束ねるプロパティを言う。ほかの属性は「文字の `"true"` / `"false"` になり、外れない」と言い、`|defaults(null)`（false の間は外す）と `|string`（文字が意図）を言う。

## 2.17.0 — 2026-11-12

`@wcstack/state` 4.22.0 から作った（npm の `@wcstack/lint` 4.22.0・`@wcstack/typescript` 4.22.0 と同じ判定）。4.22 のスクリプトの 2 つの書き方に対応した:

- **行からの相対パス**（`this[".name"]`・`this["."]`）: 行のアクセサ（`get "users.*.fullName"()`）の本体では、その行の下のパスとして読む。スクリプトのパスを読む規則 — `wcs/read-path-missing`・`wcs/write-path-missing`・`wcs/getter-write`・`wcs/path-readonly`・`wcs/setter-cycle`・`wcs/setter-unobserved`・`wcs/getter-cycle` — は、展開したパスで検査する。メソッドの中の相対パスは検査しない（行は呼び出し側で決まる）。`wcs/index-arity` は相対パスの `*` を数えない。
- **カンマ列挙のキー**（`get "users.*.fullName,employees.*.fullName"()`）: 列挙したパスのそれぞれを宣言として読む。束縛の存在検査・補完・hover・定義へ移動・参照の検索は、キーの中のそのパスに当たる。本体の相対パスは、列挙したリストごとに検査する。
- `wcs/accessor-list-syntax`（新規、error）: 列挙のキーの、カンマの前後の空白・空の項目・再帰のパス（`**`）。
- `wcs/accessor-list-path`（新規、error）: 複数のリストに宣言したアクセサの本体が、そのうち 1 つのリストの行を絶対パスで読み書きしている。書くべき相対パスを言う。
- `wcs/wildcard-rank`: 行のものでないアクセサ（キーに `*` が無い）の中の相対パスは error（実行時は評価のたびに #1402）。添字を引数で受ける `$resolve`・`$setAll`・`$update` に渡した相対パスも error（どの本体でも。実行時は展開せず、呼び出しが例外になる）。マークアップでは warning のまま。
- 型: `this` は相対パスを `any` で通し、カンマ列挙のキーの各パスをそのアクセサの型で読める（`@wcstack/state` の `defineState` と対）。

## 2.16.0 — 2026-11-11

`@wcstack/state` 4.21.0 から作った（npm の `@wcstack/lint` 4.21.0・`@wcstack/typescript` 4.21.0 と同じ判定）。継ぎ目アプリ ledger-repair（目録の誤りを仕込んだ家計簿を、書いていない保守担当が直す）が見つけた lint の穴を直した:

- `wcs/session-read-at-module-top`（新規）: `<wcs-guard-handler>` のモジュールの最上位で `localStorage` / `sessionStorage` / `document.cookie` を読むと error。モジュールは 1 回しか評価されないので、ガードはページを開いたときのセッションで毎回の移動を決めていた。state のモジュールの最上位なら warning。
- `wcs/event-token-unbound`（新規、warning）: `$eventTokens` に宣言したのに、どの `eventToken.<member>:` 束縛も出さない名前。その `$on` のハンドラーは走らない。
- `wcs/submit-without-prevent` と `wcs/tag-package-missing` を error に上げた。どちらも報告されるところでは必ず欠陥で、warning のままでは `--errors-only` が隠した。
- 行のフィールドの打ち間違いに、いちばん近いフィールドを添える（`Did you mean "amountLabel"?`）。
- その場で変えたリスト（`splice`・`push`・`this.rows[i] =`）の行は、形が読めないときにフィールドごとに「無い」と報告しない。本物の打ち間違いと同じ code の誤報だった。
- オブジェクトのキーへの代入の `wcs/array-index-assign` は、「配列の添字」ではなくキーへの代入と言う。

## 2.15.0 — 2026-11-09

`@wcstack/state` 4.20.0 から作った（npm の `@wcstack/lint` 4.20.0・`@wcstack/typescript` 4.20.0 と同じ判定）。継ぎ目アプリ community-hall（htmx の CMS のサイトの上の wcstack のアイランド）が見つけた lint の穴を直した:

- `{{ }}` は実行時が束縛するところだけを束縛として読む。属性値・HTML のコメント・文書の `<head>` の中は束縛ではない。`<head>` の `{{ }}` とコメントの束縛は `wcs/template-syntax` の warning（決して束縛されない）。ページの状態が `$behavior: { enableMustache: false }` を宣言していれば `{{ }}` について何も言わない。`<title>` / `<textarea>` の中では、そこで束縛されないコメントの形を勧めない。コメントの束縛ごとの info をやめた。
- `wcs/state-absent`（info）: 束縛はあるが `<wcs-state>` の無いファイル（CMS の部分テンプレート）。パスは検査されていなかった。
- `wcs/link-router-missing`（warning）: `<wcs-router>` の無いページの `<wcs-link to="/…">`（リンクは投げて自分を隠す）。
- getter やキーの JSDoc の添字の型（`Record<string, T>`・`{ [key: string]: T }`・`Object<string, T>`）は、stateSchema と同じく下のパスを開く。

## 2.14.2 — 2026-11-08

`@wcstack/state` 4.19.0 から作り直した（npm の `@wcstack/lint` 4.19.0・`@wcstack/typescript` 4.19.0 と同じ判定）。4.19.0 は state の検査を変えていない（変わったのは `@wcstack/signals`）ので、規則は 2.14.1 と同じ。4.19.0 に固定したページに `wcs/lint-version-behind` を出さないための版。

## 2.14.1 — 2026-11-08

`@wcstack/state` 4.18.0 から作り直した（npm の `@wcstack/lint` 4.18.0・`@wcstack/typescript` 4.18.0 と同じ判定）。拡張は組み込んだ state の版を自分の版として読むので、4.17.0 から作った 2.14.0 は、4.18.0 に固定したページ（`@wcstack/state@4.18.0` など）に `wcs/lint-version-behind` を出していた。4.18.0 は state の検査を変えていないので、規則は 2.14.0 と同じ。

## 2.14.0 — 2026-11-07

`@wcstack/state` 4.17.0 のパーサと manifest、4.17.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.17.0・`@wcstack/typescript` 4.17.0 と同じ判定）。新しい規則 3 つと、`wcs/path-readonly` の範囲の広がり、誤報の直しで minor。

- **getter・setter・メソッドが書くものを、本体ごとの書き込み集合として読む**（docs/script-write-checks.ja.md）— 代入・複合代入・増減・`$setAll`・`$update`・値を渡す `$resolve` と、呼ぶメソッドの書き込み。リポジトリのページはどれも報告されない。
  - **getter の評価中の書き込みを告げる**（`wcs/getter-write`、error、新規）— 本体の中、または getter が呼ぶメソッドの中（呼び出しに、メソッドを名指して）。ランタイムは評価のたびに投げる。入れ子の関数の中（getter が返すハンドラ・後で走るコールバック）は数えない。
  - **スクリプトが setter の無い getter に書くのを告げる**（`wcs/path-readonly`、error）— メソッド・setter の `this.total = 0`・`$setAll("items.*.subtotal", …)`。双方向の束縛だけを見ていた。トップレベルに spread のある state（setter を持ち込みうる）では言わない。
  - **書き合う setter を告げる**（`wcs/setter-cycle`、新規）— 自分のパスに書く setter は error（setter のパスはアクセサそのものなので、書けば setter がまた呼ばれ、スタックが溢れるまで続く）、互いに書く setter は循環の全員に warning（条件で止まりうる）。同期の書き込みだけ。
  - **getter が読まないものを書く setter を告げる**（`wcs/setter-unobserved`、warning、新規）— `get celsius() { return (this.f - 32) * 5 / 9 }` の横の `set celsius(v) { this.c = v }`。書いた後も getter は元の値を返し、双方向の入力はそこへ戻る。呼ぶ getter・メソッド・`$untracked` の中まで読む。同じパス・その上（`user.name` に対する `user`）・その下の読みは届く。何も書かない setter（値を捨てる）・state を何も読まない getter・追えない読み書き（`this[key]`・関数に渡した `this`・リテラルでないパス・state が宣言しないメソッド）では黙る。
- **継ぎ目アプリ music-room が lint を黙らせるためだけに書いた 3 つの回避策を要らなくする** — どれも `wcs/binding-path-missing` か `wcs/path-dynamic-unknown` の誤報で、リポジトリのページの件数は変わらない。
  - **getter の JSDoc `@type` を、`@returns` と同じく結果の型として読む** — `/** @type {{ label: string }[]} */ get rows() { return helper(); }` の `for: rows` の `.label` が誤報だった（`@returns` なら効いた）。データのキーに書く `@type` を getter にも書くのは自然で、TypeScript も getter の型として読むのに、黙って効かなかった。両方あれば `@returns` が勝つ。
  - **`Array.from` と `[...Array(n).keys()]` で作る行を読む** — `Array.from({ length: n }, (_, i) => ({ … }))`・`Array.from(source, (x) => ({ … }))` の mapper は `map` と同じに読み（`...x` があれば元の行も写す）、`[...x]` は形の分からない元（`Array(n).keys()`・モジュールの定数）でも続く `map` のリテラルを行にする。getter の戻り値でも代入の右辺でも。
  - **名前空間の import のメンバーを辿る** — `import * as M from "./lib/music.js"` の `sound: { ...M.DEFAULT_SOUND }`・`sound: M.DEFAULT_SOUND` を、名前付きの import の `const` と同じに読む（読めないファイルなら、どこから import したかを info で言う）。
- **`wcs/command-token-unbound` の直し方の例でメソッドを決め打ちしない** — 例が `command.focus: $command.midiRequest` に固定されていて、`focus` を持たない `<wcs-midi>` にもそう書かせていた。`command.<method>: $command.midiRequest`（ja は `command.<メソッド>: …`）と書き、`<method>` はその要素のメソッドの名前と言う。

## 2.13.0 — 2026-11-04

`@wcstack/state` 4.16.0 のパーサと manifest、4.16.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.16.0・`@wcstack/typescript` 4.16.0 と同じ判定）。`$update` を知り、`wcs/write-path-missing` と `wcs/read-path-missing` の読む範囲が広がったので minor。

- **`$update(path, indexes, fn)`（`@wcstack/state` 4.16）を知る** — インラインスクリプトの型に加え、`wcs/index-arity` は `$resolve` と同じく `*` 1 本につき 1 つの添字を求める（不足も超過も error）。`**` を渡すと `wcs/recursion-unsupported`（全深さへは `$setAll(path, [], value)`）、再帰 getter の展開形へ書くと `wcs/recursion-readonly`。`$update` の書き込みは `wcs/getter-untracked-read` と `wcs/input-nested-write` の入れ子書き込みの証拠にも数える。
- **スクリプトが書く入れ子のパスを確かめる**（`wcs/write-path-missing`、warning）— `this["items.*.nmae"] = …`・複合代入・`` this[`items.${i}.nmae`] = … ``・`$setAll` / `$update` のパスが state に無く、近い名前があるとき。トップレベルの `this.<key> = …` だけを見ていた。入れ子の書き込みは行のオブジェクトに新しいキーを作るだけで、宣言したパスの束縛には届かない。パスは読みと同じく引く（候補・`stateSchema`・ボリュームのマウントパス）。近い名前の無いキーは報告しない。
- **テンプレートで組み立てた読みのパスも確かめる**（`wcs/read-path-missing`）— 式がリストの下のセグメントを丸ごと埋める `` this[`items.${i}.nmae`] `` を `items.*.nmae` として引く。リストでないオブジェクトの下では式はキー（`` `drafts.${key}` ``）なので黙る。

## 2.12.0 — 2026-11-03

`@wcstack/state` 4.15.0 のパーサと manifest、4.15.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.15.0・`@wcstack/typescript` 4.15.0 と同じ判定）。新しい規則 1 つで minor。

- **`query-keys` が `to` のキーをどれも比べない `<wcs-link>` を告げる**（`wcs/link-query-key-ignored`、warning、新規）— `to="/notices?cat=event" query-keys="page"` のように、`to` が付けるキーがどれも `query-keys` に無い。`query-keys` のあるリンクは名指したキーだけを比べるので、リンク自身のクエリは判定に効かず、名指したキーが合えばどの区分でも現在（`active` と `aria-current`）になり、こう書いたタブは同時にすべて現在になる。`to` のキーの一部を外すのは意図した形（1 ページ目へ飛ぶカテゴリのタブ `to="?cat=a&page=1" query-keys="cat"`）なので報告しない。`to` のクエリはルーターと同じく `#` の前・最初の `?` の後で読む。リンクの現在判定の述語を構成と URL の組み合わせで列挙して見つかった（docs/formal-methods-study.ja.md §4.2）。

## 2.11.0 — 2026-11-01

`@wcstack/state` 4.11.0 のパーサと manifest、4.11.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.11.0・`@wcstack/typescript` 4.11.0 と同じ判定）。新しい規則 2 つと誤報の直しで minor。

- **パッケージを読み込まずに書いた `wcs-*` のタグを告げる**（`wcs/tag-package-missing`、warning、新規）— wcstack を自分で読み込むページが、あるパッケージのタグ（組み込みのタグの目録の I/O ノード — `<wcs-upload>` とそのヘルパー `<wcs-upload-header>` — と、`@wcstack/state`・`router`・`autoloader`・`devtools` のタグ）を書くのに、そのパッケージのスクリプトを読み込んでいない。要素は定義されず、束縛は待ち続けて何も起きず、コンソールにも何も出ない。継ぎ目アプリ homeroom は `@wcstack/upload/auto` を読み込まず、保存が「送信中 0%」で止まった。パッケージごとに 1 回、最初のタグに、読み込む `/auto` を挙げて報告する（ページがほかの wcstack の URL をすべて 1 つの版に固定していれば、その版で）。読み込んだと数えるのは、`<script src>`・`<link rel="modulepreload">`・import map のキーか値・インラインのスクリプトの import か文字列が、`@wcstack/<pkg>`（版・CDN・ローカルのパスを問わない）・`/packages/<pkg>/dist/`・一括バンドル `wcstack`（state・router・fetch・storage・autoloader）を名指すもの。ローカルのスクリプト（`./app.js`・`../../dist/auto.min.js`、autoloader がいれば `@components/` の項目がページのカスタム要素に読み込むモジュールも）は読み、それが import する相対のモジュールも読む: 名指すものと、文字列の中の `wcs-*` のタグ（それを定義するバンドル）を数える。wcstack を自分で読み込まないページ（断片・バンドラのページ）、autoloader がいて `@components/` の import map が覆うタグ、読めないローカルのスクリプトがあるページ（それがパッケージを読み込むかもしれない）では報告しない。
- **lint の規則より新しい minor を固定したページを告げる**（`wcs/lint-version-behind`、warning、新規）— ページの URL（`<script src>`・import map・インラインのスクリプトの import）が、検証器の規則と同じ major で、検証器を作った `@wcstack/state` より新しい minor の `@wcstack/<pkg>@X.Y[.Z]` / `wcstack@X.Y[.Z]` を固定している。その版は `@wcstack/lint` の版（lockstep で出る）で、この拡張も同じものを持つ。古い検証器は新しい minor で加わった規則を知らず、その正しい書き方を error にもする — 継ぎ目アプリ homeroom は 4.10.1 に上げたページを `@wcstack/lint@4.2.0` で検査し続け、4.10 の `datetime(ja-JP,short,Asia/Tokyo)` が `wcs/filter-arity` になった。ページに 1 回、いちばん新しい固定に、`@wcstack/lint` をその版に上げるよう言う。版の無い URL・major だけの固定（`@4`）・検証器の方が新しいときは報告しない。
- **種のオブジェクトリテラルの spread を読む** — `const EMPTY_DRAFT = { title: "", … }` と `draft: { ...EMPTY_DRAFT }` で、`draft.title` などの束縛がすべて `wcs/binding-path-missing` の誤報になり、本当の打ち間違い（`draft.titel`）も同じ警告で見分けられなかった（継ぎ目アプリ homeroom）。オブジェクトリテラルを種にしたキーの spread が、オブジェクトリテラルを束縛する `const`（モジュールのもの・読めるファイルから import したもの・`Object.freeze(…)`・別の名前・spread の中の spread）なら、そのリテラルのキーをその場所に書いたものとして読む（入れ子のリテラルも。同じ名前は後に書いた方が勝つ — オブジェクトを作るときと同じ）。リストの種の最初の行の spread も同じ。読めない spread（呼び出し・`let`・読めない import）があれば、そのキーの下は検査せず、ページがその下を束ねていれば `wcs/path-dynamic-unknown`（info）がキーの上で件数とともに 1 回だけそう言う（名前で書いたキーの値が読めないときと同じ）。書いたキーは読む。キーに JSDoc の `@type` があればその形で検査する。

## 2.10.0 — 2026-10-30

`@wcstack/state` 4.10.0 のパーサと manifest、4.10.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.10.0・`@wcstack/typescript` 4.10.0 と同じ判定）。新しい規則 1 つと誤報の直しで minor。`date` / `time` / `datetime` は引数 0〜3（3 つ目はタイムゾーン — state 4.10）を受け、`wcs/filter-arity` はそれに従う。

- **文と一緒に挿入されるライブリージョンを告げる**（`wcs/live-region-inserted`、warning、新規）— マークアップに書いたライブリージョン（`polite` / `assertive` の `aria-live`、`role="status"` / `"log"`）が、`if:` / `elseif:` / `else:` の枝・`for:` の行・`<wcs-route>` の中身と一緒に、文ごと挿入される。スクリーンリーダーが読み上げるのはページにあるリージョンの文が変わったときなので、文ごと入ったものは読まれない。挿入したときに読み上げられるのは `role="alert"` だけ（user agent が alert のイベントを出す）なので alert は報告しない。聞かせたい状態の知らせは、常にページにあるリージョンに置く。継ぎ目アプリ city-library がわざと作った形 — ルートの `role="status"`、検索の件数 — に、コンソールも lint も axe も何も言わなかった。文がリージョンと一緒に入るとマークアップから分かる所で報告する: リージョン自身の文（束縛で置き換えられないもの）、`if:` / `elseif:` の枝で条件が読むものに束ねた文（そのパス・その上下・条件か文の getter が読むパス）。別のものに束ねた文（ルートの中のフォームのエラー）はその文が変わる前からページにあるので報告しない。直し方（リージョンは外に置いて常にページに置き、`textContent:` を知らせる文に束ね、知らせることが無いときは空にする）を文面で言う。
- **名前で書いたキーは、その名前が束縛する値の形を持つ — 辞書のボリュームを読む** — state の README と `examples/router-i18n` が勧めるボリューム `<wcs-state mount="i18n" src="../i18n/state.js">` は `import { lang, t } from "./catalog.js"; export default { lang, t };` で、解析は短縮プロパティのキーをまったく読まなかったので、継ぎ目アプリ city-library の `i18n.t.*` の束縛はすべて `wcs/binding-path-missing` の誤報だった（108 件中 103 件。`--strict` はそれで落ちた）。短縮プロパティ（`{ lang, t }`、入れ子も）をキーとして読み、名前で書いたキー（`items: ITEMS`）はその名前が束縛するものを辿る: モジュールの `const`（`Object.freeze(…)` も通す）か、相対パスからの import（import するファイルからの相対で読む — ボリュームの `src` のファイル・それが import するモジュール・再 export の `export { a as b } from` / `export * from`。無い `.js` は `.ts` を読む）。キーか宣言の JSDoc `@type {typeof import("./en.js").default}` は、それが表す値を指す: ロケールの辞書から計算した辞書（`mergeAndFreeze(fallback, current)`）は、そうして既定の言語の辞書で検査する。リテラルまで辿れない名前（計算した値・`let`・名前空間や素の指定子の import・読めない／パースできないファイル）のキーは、その下のパスを検査せず、ページがその下を束ねていれば `wcs/path-dynamic-unknown`（info）がキーの上で件数とともに 1 回だけそう言う。プリミティブの定数の型は取らない（`attr.min: minQuantity` は今までどおり）。`packages/state` の e2e の `data-fetch` の短縮プロパティ、examples の `cart` / `calendar` の定数 `products` / `dayNames` の下も誤報だった。
- **`<head>` の同期スクリプトが作る `<base>` を `wcs/base-href-missing` が数える** — `examples/router-i18n` は router の README §1.4 のとおり（ロケールを basename に置く形）`<base href="/<lang>/">` を `<head>` の同期スクリプトから書くが、lint はそのページに「`<base href="/">` が要る」と警告していた。`<head>` の中の `src` の無い classic のスクリプト（module でない）が `document.createElement("base")` を呼ぶか、`document.write` / `writeln` / `insertAdjacentHTML` に `<base` を渡すなら、`<base>` があるものとする。文面もこの形を挙げる。継ぎ目アプリ city-library が見つけた。
- **ブロック本体で `map` する getter は、そのコールバック自身の `return` から行の形を読む** — `get hoursTables() { return IDS.map((id) => { const days = (…).map((d) => { … return { dayText, … }; }); return { id, name, caption, days }; }); }` は最初に出会った `return { … }`（内側のコールバックのもの）を読み、`for: hoursTables` の `.name` / `.caption` / `.days` が `wcs/binding-path-missing` の誤報になっていた。読むのはコールバック自身の `return`（`if` の中も含めてすべて。入れ子の関数のものは読まない）で、getter 自身の `return` も同じ。同じ関数の別名を指す行のフィールド（上の `days`）はその別名の形を持つので、`for: .days` の `.dayText` も分かる。名前のメンバーへの `map`（`r.tags.map(…)`）もリテラルから行の形を持つ。継ぎ目アプリ city-library が見つけた。
- **`wcs/updated-callback-unbound` は `$renderedCallback` が受け取ったパスとの比較だけを読む** — `$renderedCallback(paths)` の中の `const first = FIELDS.find((k) => errs[k]); if (first === "branch") …` をパスの判定と読み、`"branch"` は `paths` に入らない（`"branches"` では？）と警告していた。パスの判定と読むのは、コールバックの引数と比べた文字列だけ: `paths.includes("x")` / `.indexOf` / `.has`（別名 `new Set(paths)`・`[...paths]`・`Array.from(paths)` を通しても）、その要素 — コールバックの引数（`paths.some((p) => p === "x")`）・ループの変数（`for (const p of paths)`）— との `===` / `!==`・`switch (p)` の `case "x":`・前置（`p.startsWith("form.")`。その下のどれかが束ねられていれば満たす）。継ぎ目アプリ city-library が見つけた。
- `wcs-validate`（`@wcstack/lint`）の `--root=<dir>`（`/` から始まる `<wcs-state src>` をサイトのルートの下で読む）は CLI だけのもの。拡張はサイトのルートを知らないので、今までどおり読まず `wcs/state-src-unread`（info）で言う。その文面は `--root` を挙げる。

## 2.9.0 — 2026-10-28

`@wcstack/state` 4.9.0 のパーサと manifest、4.9.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.9.0・`@wcstack/typescript` 4.9.0 と同じ判定）。誤報の直しと、確実なものを error にした規則と、タグの目録の追加なので minor。

- **`map` で行を作り直す代入から行の形を読む** — メソッドの `this.rows = [...this.items].map((c) => ({ id: c.id, label: c.name }))`・`this.rows = this.items.filter(Boolean).map((c) => { return { … }; })` の `for: rows` の行の `.label` が `wcs/binding-path-missing` の偽陽性になっていた（読んでいたのは `concat` / `toSpliced` / `with` / spread の行リテラルと、`map` する getter だけ）。代入の右辺（`this.x = …`・`this["x"] = …`、スクリプトのどこでも）を getter の戻り値と同じく読む: コールバックのリテラル、絞り込み・並べ替えた元のリストの行（`this.visible = this.items.filter(…)`）、同じメソッドの別名、`(await res.json()).map(…)`。リストと分かっていないパスには何も足さない。継ぎ目アプリ family-ledger（wcstack-app スキルだけから書いたアプリ）は、動いたページで 22 件の誤報をすべて書き換えて消していた。
- **`{}` を種にしたキーへ代入したオブジェクトリテラルのキーを読む** — `fieldErrors: {}` と `this.fieldErrors = { date: "bad" }` で `fieldErrors.date` が `wcs/binding-path-missing` の偽陽性になっていた。オブジェクトリテラルを種にしたキーは、スクリプトのどこかでそこへ代入したオブジェクトリテラルのキーを持つ（種のキーとの和）。リテラルの中の spread（`{ ...noErrors(), ...parse(e) }`）は追わず、持ち込むキーは今までどおり分からないまま。`null` を種にしたキーには足さない。
- **`wcs/getter-untracked-read` は、getter が読むパスをページの束縛が書くとき error** — `<wcs-fetch data-wcs="...: monthFetch">` は `monthFetch.value` をパスで書くので、`monthFetch` だけを追跡する `get monthData() { const v = this.monthFetch.value; … }` は走り直さず、family-ledger のページは「読み込み中…」のまま止まった。lint は warning（exit 0）で言い、スキルの完了の関門 `--errors-only` を通った。そのパス（かその上の段）を書くのが、組み込みタグの spread（各出力。spread の後で明示した束縛は除く）・書き戻す束縛（`<input>` の `value:` / `valueAsNumber:` / `valueAsDate:`、checkbox・radio の `checked:`、`<select>` / `<textarea>` の `value:`、`radio:` / `checkbox:`）・組み込みタグの出力への束縛（どれも `#ro` なし）なら error で、その束縛を名指す。スクリプトだけが書くときは warning のまま（ルートも置き換えるなら getter は走り直す）。ボリュームの getter はマウントパスの下のパスで照合する。あわせて `wcs/path-readonly` は `value#ro,init=none:` を書き戻しと数えない。
- **`<wcs-upload-header>` と `<wcs-sse>` の `autoReconnect` / `reconnectInterval` / `maxReconnects` を知る** — 4.9 で足したタグと入力（`auto-reconnect` / `reconnect-interval` / `max-reconnects`）。綴り違いは今までどおり error で、近い名前を挙げる。

## 2.8.0 — 2026-10-26

`@wcstack/state` 4.8.0 のパーサと manifest、4.8.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.8.0・`@wcstack/typescript` 4.8.0 と同じ判定）。誤報の直しと、タグの目録に入力が増えるので minor。

- **getter の `@returns {T}` が戻りの形を宣言する** — 本体から形を読めない getter（`{ ...r, ...live }`、早い `return []` の後の `[x].map(…)`）の下の束縛が、すべて `wcs/binding-path-missing` の誤報になっていた。`@returns` はデータの `@type` と同じく読む。JSDoc の交差型 `A & B` はフィールドを合わせて読む。継ぎ目アプリ shift-desk のアプリの警告 10 件（すべて誤報）と、examples/prod-booking の 5 件が消えた。
- **既定引数が呼び出しのメソッドを見失わない** — `enqueue(id, text, clientId = crypto.randomUUID()) { … }` はメソッドとして読まれず、本体の中のオブジェクトリテラルのキーをトップレベルのキーと読むことがあった。
- **`<wcs-sse>` / `<wcs-ws>` の `staleAfter`（`stale-after`）を知る** — 4.8 で足した入力。綴り違いは今までどおり error で、近い名前を挙げる。

## 2.7.0 — 2026-10-25

`@wcstack/state` 4.7.0 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.7.0・`@wcstack/typescript` 4.7.0 と同じ判定）。新しい info の規則（`wcs/state-src-unread`）と、行の形の偽陽性の直しなので minor。

- **読めない `<wcs-state src>` を告げる**（`wcs/state-src-unread`、info、新規）— `/` から始まるパス（`docs/csp.md` が `<base>` の下で勧める形）・URL・無いファイルを指す `src` の state は、パスもスクリプトの規則も検査されず、ページは何も言われずに通っていた。それを属性の上で 1 回だけ言う（`wcs/path-dynamic-unknown` と同じく lint の限界の告知）。`examples/router-i18n` の 2 つの state がこれだった。
- **`null` を種にしたリストと、括弧の中の `?? []` から `map` する getter の行の形を読む** — `get rows() { return (this.myBookings ?? []).map((b) => ({ title: b.title })); }` の `for: rows` の行の `.title` が `wcs/binding-path-missing` の偽陽性になっていた。`fetch` が埋めるまで `null` のリストへの `map` も、リテラルから行の形を読む。

## 2.6.1 — 2026-10-24

`@wcstack/state` 4.6.2 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.6.2・`@wcstack/typescript` 4.6.2 と同じ判定）。新しい規則は無く、`<wcs-state>` のスクリプトの型検査の直しなので patch。

- **getter の本体を型検査する** — `this` を読む getter（`get first() { return this.items[0].nmae; }`）の本体は `this` が `any` のままで、打ち間違いに下線が引かれなかった。`defineState` の型の推論が getter の型から state に戻ってくる TypeScript の振る舞いで、メソッドは影響を受けない。検査するコードの中でそうした getter の戻り値の型を `any` にし（getter の型はもともと `any` だった）、本体を state の `this` で検査する。`wcs-tsc` 4.6.2 と同じ判定。

## 2.6.0 — 2026-10-24

`@wcstack/state` 4.6.0 のパーサと manifest、4.6.0 の dist から作り直した組み込みのタグの目録で検証する（npm の `@wcstack/lint` 4.6.0・`@wcstack/typescript` 4.6.0 と同じ判定）。タグの目録に入力が増えるので minor。

- **`<wcs-storage>` の `storage-key` / `storageKey` を知る** — 4.6 で足した `key` の別名（React と Vue は `key` を自分のものとして取る）。`data-wcs="storageKey: …"` を `wcs/tag-member-unknown` にしない。綴り違い（`storgeKey`）は今までどおり error で、近い名前を挙げる。
- `wcs-validate`（`@wcstack/lint`）が読まなかったファイルを件数の後に挙げる注（`not read:` / `nothing to check:`）は CLI だけのもので、拡張の表示は変わらない。

## 2.5.0 — 2026-10-20

`@wcstack/state` 4.5.0 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.5.0・`@wcstack/typescript` 4.5.0 と同じ判定）。新しい warning の規則（`wcs/handle-bound-as-value`）と、state の外のリストを `map` する getter の行の形が入るので minor。

- **state の外のリストを `map` する getter の行の形を読む** — `get permRows() { return PERMS.map((p) => ({ name: p.name, label: p.label })); }` の `for: permRows` の行の `.label` が `wcs/binding-path-missing` の偽陽性になっていた（`this.items.map(…)` は読めていた）。元がモジュールの定数・関数の結果・`Object.entries(…)`・`this.$getAll(…)` でも、`map` のコールバックが返すリテラルから行の形を作る。分割代入の引数（`([key, value]) => ({ … })`）も読む。継ぎ目アプリ state-field-report が見つけた（作者は `stateSchema` を作るまで警告を消せなかった）。
- **ハンドルを値として束ねた束縛を警告する**（`wcs/handle-bound-as-value`、warning、新規）— `<wcs-camera data-wcs="streamReady: cam.stream">` のように、タグが `semantics: "handle"` と宣言する出力をパスに束ねる。生きた `MediaStream` が state に入り、スナップショット・DevTools・SSR に載らない。組み込みタグの目録に `handles` を足した。同じアプリで、どちらの形も動き、何も言わなかった。

## 2.4.0 — 2026-10-18

`@wcstack/state` 4.4.0 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.4.0・`@wcstack/typescript` 4.4.0 と同じ判定）。新しい error の規則（`wcs/path-readonly`、スクリプトの `wcs/token-undeclared`、ページで定義した要素の `wcs/tag-member-unknown`、`stateSchema` があるときの `wcs/read-path-missing`）と、`src=` の state へのスクリプトの規則が入るので minor。

- **getter・メソッドの中で読むパスを検査する**（`wcs/read-path-missing`、warning。`stateSchema` が「無い」と言うときは error）— `this["items.*.amout"]`・`this.totl`・`this.$getAll("items.*.amout", [])`（`$resolve`・`$dependOn` も、パスがリテラルのとき）が state に無く、近い名前があるもの。束縛のパスと同じ規則で引き、ボリュームのスクリプトはマウントパスの下で引く。実行時に作るパス（`this[key]`・`${…}` を含むテンプレート）は見ない。確定申告の下書きツールの評価（4.2.0、getter 96 本）: lint が見るのは HTML のパスだけで、getter の中の打ち間違いは `undefined` と違う金額になるだけだった。ランタイムの diagnostics も同じ code で警告する。
- **トップレベルの spread がある state で、spread が持ち込むキーを「存在しない」と言わない** — `export default { ...sanitizeInputs({}).inputs, get total() { … } }` は、spread の横に何か 1 つでもあると読めた state として扱われ、spread のキーへの束縛がすべて `wcs/binding-path-missing` になっていた（上の評価で 79 件。作者は manifest を手で書いて黙らせた）。spread のある state は、文書どおり読めない state として扱う: `stateSchema` があれば schema で引き、無ければ検査しない。無いときは spread の上で 1 回 `wcs/path-dynamic-unknown`（info、予約だけだった code）を出し、検査を入れる手段（`stateSchema`・`wcs-schema`）を示す。`$watch` のキーも同じ。
- **ページで定義した自作要素の `static wcBindable` を読み、その要素への束縛を照合する**（`wcs/tag-member-unknown`、error）— インラインのスクリプト・`src=` のモジュールとそこからの相対の import の中の `customElements.define("tag", Class)` で、クラス（かページの中の親クラス）が `static wcBindable` を字面で宣言しているもの。`eventToken.` / `command.` / プロパティの名前の打ち間違いを、近い名前付きで報告する。7GUIs の評価では、`<listbox-nav>` の `eventToken.mov` と `command.` の打ち間違いを lint が見逃し、近い名前を示さない実行時の初期化の失敗だけが知らせていた。宣言が計算・spread・ページの外の継承のもの、ドット付きのプロパティ（コンポーネントの `state.x:` の配線）は照合しない。
- **7GUIs の評価で、実行時も lint も黙っていた（または汎用の TypeError だけだった）形を報告する**:
  - `wcs/path-readonly`（error。予約だけだった code）— 書き戻す束縛（`<input>`・`<select>`・`<textarea>` の `value:`、checkbox・radio の `checked:`、`radio:` / `checkbox:`。`#ro` なし）が setter の無い getter を指す。入力のたびに `"celsius" is a getter without a setter` を投げていた。
  - `wcs/command-token-unbound`（warning、新規）— 宣言したコマンドトークンを emit する（スクリプトの `.emit()`、マークアップの `on*: $command.<名前>`）のに、ドキュメントのどの `command.<メソッド>:` 束縛も受けない。emit は誰にも届かず、何も言わなかった。
  - `wcs/write-path-missing`（warning、新規）— state が宣言していないキーへの `this.<キー> = …` で、近い宣言済みのキーがあるもの（`this.selectedID` と `selectedId`）。新しいキーができるだけで、宣言したキーに束ねたものは変わらなかった。近い名前の無い新しいキーは報告しない。
  - `wcs/token-undeclared` がスクリプトも見る — `$commandTokens` に無い名前の `this.$command.<名前>`（error）。`.emit()` は何も名指さない TypeError を投げていた。
  - `wcs/getter-untracked-read` が時刻を読む getter も見る（`Date.now()`・引数の無い `new Date()`・`performance.now()`）。キャッシュされた getter は最初の値のままで、Timer の経過時間は 0.0s から動かなかった。
  - `wcs/updated-callback-unbound` が、`$renderedCallback` で調べる state に無いパスも、近いパスがあれば報告する（`paths.includes("labell")` と `label`）。
- **外部 state（`<wcs-state src>` の `.js` / `.ts`）にもスクリプトの規則をかける** — `wcs/nested-assign`・`wcs/array-mutation`・`wcs/on-handler-this`・`wcs/updated-callback-unbound` などは `<wcs-state>` の中のスクリプトしか見ず、`src=` の state ではパスだけを検査していた（7GUIs の評価: 同じスクリプトがインラインなら error 3・warning 1、`src="./state.js"` では 0 件）。ページを、読めた state のスクリプトを要素の中に置いた形でもう一度検査し、ファイルの中の指摘はそのファイルの位置へ、ページの指摘はページへ戻す。CLI はファイルの中の指摘をそのファイルで報告し（`state.js:12:5 error wcs/nested-assign …`）、何ページから読まれても 1 回だけ数える。IDE はページの `src` の値の上に出し、文面の頭にファイルの位置を、関連情報にファイルへのリンクを付ける。ページの側でも、ファイルのハンドラが見えて初めて分かるもの（`wcs/submit-without-prevent`・`wcs/delegated-current-target`）が出るようになる。
- **`wcs/updated-callback-unbound` が、入れ子の相対 `for:` の中の束縛を数える** — `for: rows` の中の `for: .cells` の中の `if: .editing`（`rows.*.cells.*.editing`）を「どこにも束縛されていない」と誤って報告していた。相対の `for:` を外側から合成して展開する。

## 2.3.0 — 2026-10-18

`@wcstack/state` 4.3.0 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.3.0・`@wcstack/typescript` 4.3.0 と同じ判定）。lint の重大度と文面を 4.0 のランタイムに合わせる（docs/mistake-catalogue.ja.md の「目録を作る中で見つけたもの」）。warning だった形のうち 8 つを error にするので minor。

- **ランタイムが初期化か束縛を失敗させる形を error に**:
  - `wcs/tag-member-unknown`（#38・#1203・#1204）
  - `wcs/getter-cycle`（#701）
  - `wcs/index-arity`（#901・#902）
  - `wcs/token-misconfigured` の右辺（#1201）
  - `wcs/token-undeclared` の `command.`（#1302）
  - `wcs/recursion-unsupported` の、宣言の無い `**` の getter のキー（#1101）
  - `wcs/filter-arg-type` の、数値として読めない数値の引数（#27）

  どれも 3.x の実行時に合わせた warning だった。`wcs/wildcard-rank` と `wcs/binding-path-missing` は、検出が確実でないので warning のまま。
- **`wcs/input-nested-write` を error に** — データを失い、実行時は何も言わない。warning のままでは、スキルの `--errors-only` の関門を通った。
- **`wcs/tag-member-unknown` が DOM のプロパティも見る** — `hidden`・`title`・`id`・`textContent` などを `wcs-*` のタグに束ねると、4.0 は宣言に無いメンバーとして #38 で拒む。宣言なしで書けるのは、HTML の書き込み先（`html:`・`innerHTML:`・`outerHTML:`・`srcdoc:`）だけ。
- **`wcs/filter-arg-type`** — 数値の引数は、ランタイムと同じく引用符を外して読む（`gt('5')` は通る）。文字列の引数に数値を渡す形（`join(1)`）は warning のまま。
- **`wcs/mount-path-invalid` が、ランタイムと同じ形を拒む** — 段の中の `*`（`mount="a*"`）と空白（`mount="a b"`）も。
- **`wcs/binding-type-expectation` が、`else:` 付きの `if:` に boolean を求めない** — 3.x の規則だった。4.0 は条件の値の真偽で枝を選ぶ。
- **`wcs/script-order` を info に** — 4.0 は後から付いた DevTools に既存の束縛を送り直すので、欠けるのは付く前のタイムラインだけ。文面も 4.0 に合わせた。
- **文面**:
  - `wcs/declaration-alias-read` は、効かない書き換え（正式名を読む）を勧めない。宣言は `this` から読めない。
  - `wcs/scan-declaration-invalid` は、throw するのは diagnostics の後付けがあるときだけだと言う。
  - `wcs/tag-member-unknown` と `wcs/recursion-unsupported` の「黙って無視される」は 3.x のことだったので直した。
- **`data-wcs-ignore` の中は報告しない** — `@wcstack/state` 4.3 の印。その要素も中身も、ランタイムは束縛として読まない。
- **`@wcstack/state` の manifest** — `lt`・`le`・`gt`・`ge` は数値だけを受ける。`filterMeta` は 3.x から「文字列も」と書いていたが、ランタイムは数値以外に #28 を投げる。次の state のビルドで lint に届く。

## 2.2.0 — 2026-10-17

`@wcstack/state` 4.2.0 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.2.0・`@wcstack/typescript` 4.2.0 と同じ判定）。継ぎ目アプリ（docs/seam-apps.ja.md）で未着手だったもの。新しい規則と、error で報告する形が増えたので minor。

- **`wcs/submit-without-prevent`（warning・新設）** — `<form>` の `onsubmit:` に `#prevent` が無く、ハンドラも `preventDefault` を呼ばない。ブラウザがフォームも送るので、ページが読み直されるか、router があれば GET が欄の値（パスワードも）を URL と履歴に載せる。`action` 付きのフォームと、読めないハンドラでは黙る。
- **`wcs/route-bare-mustache`（warning・新設）** — `<wcs-route>`（またはレイアウトのテンプレート）の直下のテキストの `{{ }}`。最初に着いたルートでしか束ねられない。
- **`wcs/layout-slot-missing`（warning・新設）** — 既定の `<slot>` の無いレイアウトのテンプレートに、入れ子のルートを渡している（表示されない）。router も実行時に同じ code で警告する。
- **その場の変更を、別名・`Object.assign`・`$on` の state 引数を通したものも報告する** — `const cards = this.cards; cards[i] = card`、`Object.assign(this.form, v)`、`state.board.cards.push(x)` を、形ごとに `wcs/nested-assign` / `wcs/array-index-assign` / `wcs/array-mutation`（error）で。同じ配列を書き戻しても一覧の行は追加・置き換えされない。
- **`wcs/getter-untracked-read`** — `$on` のハンドラの `state["a.b"] = …` も証拠に数え、`location` の `pathname` / `search` / `hash` / `href` を読む getter を報告する（`protocol` / `host` は数えない）。
- **`wcs/signals-dual-entry`** — 両方のエントリを CDN に割り当てた import map を warning にする（別ファイルの module がコアを import すると 2 つ目のコアになる）。
- フィルタ: `currency` と、`date` / `time` / `datetime` の 2 つ目の引数（書式）を知る（`wcs/filter-arity`・補完）。

## 2.1.1 — 2026-10-14

`@wcstack/state` 4.1.1 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.1.1・`@wcstack/typescript` 4.1.1 と同じ判定）。

- **`wcs/on-handler-this` が別名も報告する** — `$on` のハンドラの中の `const state = this` も同じ間違い（state-collab-board の作者の最初の形）。ハンドラ自身の `this` はどう使っても報告する。
- 組み込みのタグの一覧（`<wcs-network>` の `offline` を含む）は、npm の `@wcstack/lint` / `@wcstack/typescript` 4.1.0 では古いままだった（リリースの順序。拡張 2.1.0 は main から作ったので新しい一覧を持つ）。

## 2.1.0 — 2026-10-14

`@wcstack/state` 4.1.0 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.1.0・`@wcstack/typescript` 4.1.0 と同じ判定）。継ぎ目アプリ（docs/seam-apps.ja.md）で見つけたもの。新しい error が 2 つある（`wcs/on-handler-this`、error に上げた `wcs/storage-seed-clobber`）ので minor。

- **`wcs/on-handler-this`（error・新設）** — `$on` のハンドラの中の `this.…`。ランタイムは `$on` のハンドラを `handler(state, event)` と呼ぶので `this` は undefined で、呼ばれたときに例外になる。router-auth と state-collab-board の初めての作者がどちらも `$watch` の書き方で書いた。
- **`wcs/base-href-missing` が import map 経由の router も見る** — インラインの module script の `import "@wcstack/router/auto"`（signals のページの読み込み方）を数える（`<wcs-router>` のあるページで）。
- **`wcs/storage-seed-clobber` が中身のあるリテラルのシードも報告し、error になった** — 空の値（`''` / `null` / `[]` / `{}`）しか見ておらず、`#init=element` なしの `<wcs-storage>` の `value` に `session: { token: "", user: {…} }` を束ねると、2 つ目のタブを開くたびに全タブがログアウトするのに黙っていた。どのリテラルのシードも読み込みのたびに保存値を上書きする（データの消失）ので error にする — warning では AI 向けスキルの完了条件（`--errors-only`）をすり抜けた。`undefined` のシードと式は対象外のまま。継ぎ目アプリ router-auth で見つけた（docs/seam-apps.ja.md）。

## 2.0.4 — 2026-10-13

`@wcstack/state` 4.0.4 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.0.4・`@wcstack/typescript` 4.0.4 と同じ判定）。

- **`wcs/router-outlet-misplaced`（warning・新設）** — `<wcs-router>` の直後に無い `<wcs-outlet>`（直後に outlet を持たない router があるページで）。router が使うのは自分のすぐ後の要素だけで、無ければそこに自前の outlet を作るので、ルートはそこに描かれ、置いた outlet は空のまま（エラーも警告も出なかった）。チュートリアル Part 3 の試作で、router を `<body>` の先頭、outlet を `<main>` の中に置いてページがヘッダーの上に描かれた形。規則と経緯は docs/router-outlet-placement.ja.md。router も実行時に同じ code で警告する。

## 2.0.3 — 2026-10-12

`@wcstack/state` 4.0.3 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.0.3・`@wcstack/typescript` 4.0.3 と同じ判定）。

- **`wcs/storage-seed-clobber` が `#init=element` なしで束ねたアクセサペアも報告する** — `<wcs-storage data-wcs="value: savedCart">` に getter / setter の `savedCart` を束ねると、読み込みのたびに getter の最初の値（空のカートの `[]`）が保存値の上に保存され、setter は保存値を受け取れない（チュートリアルのステップ 11 で「検査器には見えない」としていた形）。setter の無い getter は保存専用の設計がありうるので報告しない。
- **`wcs/base-href-missing` と `wcs/script-order` が版を付けた URL を見る** — どちらも版の無い `@wcstack/<pkg>/auto` しか wcstack の script と認めず、`@wcstack/router@4/auto`、jsDelivr の `@wcstack/router@4.0.2/dist/auto.min.js`（SRI に要る形）、一括バンドル `wcstack/auto` で黙っていた。一括バンドルは state と router を含むものとして数え、`<base href>` は `<wcs-router>` のあるページでだけ求める。
- **`wcs/input-nested-write` が `<wcs-fetch>` の `body` も対象にする**（`manual` でも）— `body` は使い捨てで要求のたびに `null` へ戻るので、`body: newUser` と `value: newUser.name` の組み合わせは 1 回目だけ本文を送り、2 回目は本文なしになる。直し方は「要求を始めるハンドラで新しいオブジェクトを作る」。

## 2.0.2 — 2026-10-12

`@wcstack/state` 4.0.2 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.0.2・`@wcstack/typescript` 4.0.2 と同じ判定）。チュートリアル Part 2（`<wcs-fetch>` で読む商品一覧・`<wcs-storage>` に残すカート）の試作で見つけたもの。

- **JSDoc の `@type` で形を宣言できる** — `null` で始まり `<wcs-fetch>` / `<wcs-storage>` が埋めるリストは、フィールドを読む行が無く、行の `{{ .name }}` が `wcs/binding-path-missing` になっていた。`/** @type {{ id: number, name: string }[] | null} */ catalog: null` で `catalog.*.id`・`catalog.*.name` が（型付きで）存在し、`this.catalog ?? []` を返す getter も形を引き継ぐ。同じスクリプトの `@typedef` の名前も解決する（`@type {Product[] | null}`）。読む型は TypeScript の JSDoc の部分集合（名前・オブジェクト型・`T[]` / `Array<T>`・合併・`?T`）。説明文を含む複数行の JSDoc も読む。
- **`wcs/input-nested-write`（warning・新設）** — `manual` でない `<wcs-storage>` の `value` を束ねたパスの下へページが書き込む形（`value: cart` と `` this[`cart.${i}.quantity`] += 1 ``・`for: cart` の行の `value: .quantity`）。束縛はそのパス自身への代入でしか当て直されないので、下への書き込みは保存されない（エラーは出ず、再読み込みで古い数量に戻る）。フィールドをパスで読む getter（行 getter と `$getAll`）を束ねるか、配列を差し替える。`manual` は対象外（`trigger` の保存が今のオブジェクトを読む — storage の README §2）。
- **`wcs/storage-init-seed`（warning・新設）** — `null` 以外のリテラルでシードしたスロットへの `value#init=element:`（`cart: []`）。空のキーは `null` を読み、引き込みがそれを書くので、初回はシードが消える（`this.cart.findIndex(…)` が投げる）。
- **`wcs/storage-seed-clobber` の直し方を `#init=element` と `null` のシードに** — 「undefined でシードするか manual を付ける」と言っていた。storage の README は `undefined` のシードを、`enableDirectionalInitialSync` を切ったページの代わりとしてだけ挙げている。
- **`wcs/getter-untracked-read` の証拠を広げた** — テンプレートリテラルのキーでの書き込み（`` this[`form.${key}`] = … ``）と、`for:` の行の中の双方向の束縛も、ルートの下への書き込みに数える。
- **`wcs/type-annotation` が読み飛ばしていた型を読む** — 入れ子の波括弧を含む型（`{{ id: number }[] | null}`）と説明文付きの複数行の JSDoc は検査されていなかった。`@typedef` の名前を未知の名前として比べていた（オブジェクトの typedef にオブジェクトの値で警告）。`any` / `unknown` / `*` も比べていた（`@type {any}` の `null` で警告）。

## 2.0.1 — 2026-10-12

`@wcstack/state` 4.0.1 のパーサと manifest で検証する（npm の `@wcstack/lint` 4.0.1・`@wcstack/typescript` 4.0.1 と同じ判定）。

- **getter の戻り値の下で `wcs/binding-path-missing` の偽陽性を出さない** — getter の `return` 式を読み、既知のリストから導いたリスト（`this.todos.filter(…)`・`toSorted`・`slice`・`[...this.items]`。`const` の別名・三項演算子・`||` / `??` を通しても）はそのリストの行の形を持つ。`for: visible` の行は報告ではなく検査の対象になる。`find` / `findLast` / `at` は行 1 つの形、`map(t => ({ … }))` はリテラルの形（`...t` があれば元の行も）、オブジェクトリテラルはそのフィールド（`summary.total`）。写すのはデータだけ — 元のリストのパス getter（`todos.*.upper`）は getter が返した行には無いので、今までどおり報告する。`wcstack` の README の Todo アプリが出していた 3 件の警告が消える。
- **`wcs/filter-unknown` は error** — ランタイムは初期化で throw する。「ページが実行時に自前のフィルタを登録できる」として warning にしていたが、それをする公開 API は 4.0 にも 3.x にも無い。
- **名前の無い `class:` / `attr:` は `wcs/binding-syntax`（error）** — `@wcstack/state` のパーサが `#122` で拒否するようになった（lint は同じパーサを通す）。要素の存在しないプロパティへ黙って書くだけの束縛だった。

## 2.0.0 — 2026-10-11

`@wcstack/state` 4.0 のパーサと manifest（`@wcstack/state/parser`・`/manifest`）で検証する。3.x のページには当てはまらない規則なので、メジャーを上げた 2.0.0 として `@wcstack/state` 4.0.0 と同時に出す（R11）。3.x のプロジェクトは 1.21.x のまま。

### 4.0 で外れた名前

- **フィルタの旧名（`uc` / `fix` …）と `substr` は `wcs/filter-unknown`（warning）** — 4.0 のランタイムと同じ code。文面は書き換え先を言う（`"uc" は 4.0 で外れました … "upper"`）。`substr(start, length)` には `slice(start, start + length)` を案内し、引数が 0 以上のリテラルなら具体形も示す（`substr(2, 3)` → `slice(2, 5)`）。正式名の検査（引数・型）へ読み替えるのはやめた。hover も書き換え先を言う。拡張にコードアクションの仕組みが無いので、クイックフィックスは付けていない。
- **`wcs/name-alias` は error** — `$trackDependency` / `$untrackDependency` は 4.0 では読んだ時点で `[wcs/name-alias]`（#1701）で throw する。3.x の「3.x の間は動き、4.0 で外れる」info をやめた。
- **`wcs/declaration-alias` は旧名の宣言キーそのもの（error）** — `$streams` / `$updatedCallback` は 4.0 では読み込み時に `[wcs/declaration-alias]`（#1601）で throw する。3.x は「旧名と正式名を両方書いた」形だけが error で、旧名だけなら `wcs/name-alias`（info）だった。class 構文の state（宣言が静的に読めない形）は warning。`wcs/declaration-alias-read` の文面も 4.0 に合わせた（宣言キーが無いので `undefined`）。
- **`$scan` は 1 件の `wcs/scan-declaration-invalid`（error）** — 4.0 は読み込み時に `$scan was removed (use $watch or $on)` で throw する（ボリューム・マウントしたコンポーネントでも）。3.x のエントリの検査（形・`from` / `resetOn`・`wcs/scan-source-computed`・`wcs/scan-path-missing`）は外した。
- **preamble** から `$trackDependency` / `$untrackDependency`・`$scan` / `$streams` の型を外した（書けば型エラー）。`wcs/updated-callback-unbound` は `$renderedCallback` だけを見る。

### 4.0 の新しい規則

- **数値の添字のパス（#355・#383）** — 4.0 は添字の数によらず、いまその位置にある行を読んで書き込みに追従する（F17）。`items.0.name`・`groups.0.items.1.v`・行の中の `groups.*.sel.0.id`・`for: groups.0.items` に `wcs/template-syntax`（「解決済みパス」）を出さない。存在は書いたままの形、なければ添字を `*` に読み替えた形で確かめる（`items.0.nmae` は `wcs/binding-path-missing`。`stateSchema` の state も同じ規則で `wcs/path-nonexistent`）。 (With a `stateSchema`, a numeric segment is read as `*` only where the schema has an array — see "Fixes from the review of the 4.0 lint" below.)型（`class.x: items.0.done`）も読み替えた候補から引く。`$watch` のキー（`"items.0.v"`）の存在も同じ規則で確かめる。hover も読み替えた候補の種別と型を出す。
- **`wcs/wildcard-rank` に「行の中の別のリストの `*`」（#1403・F32）** — `for: a` の行の中の `b.*.y` は、4.0 がバインド確立時に投げる。囲む `for:` の一覧と段ごとに比べる（相対 `for:`・数値の添字のリスト・`for:` の右辺も）。warning。
- **`wcs/template-syntax` に `for` / `if` テンプレートの中の `outerHTML:` / `outerText:`（#203、error）** — 行や枝はノードを位置で持つので、4.0 は初期化で拒む。 (Scope: the templates the state binds — see "Fixes from the review of the 4.0 lint" below.)
- **`wcs/binding-syntax` に `__proto__` / `prototype` の段（#120）** — 4.0 の正本パーサがパスを指す右辺で拒む形を、そのまま報告する（`$command.<名前>`・イベントトークン・単独のメソッド名は対象外。実行時と同じ範囲）。
- **`$behavior` / `$features` / `features=`（新設 `wcs/behavior-invalid`・`wcs/feature-unknown`・`wcs/features-invalid`）** — `$behavior` のキー（3 つ）と boolean の値・オブジェクトでない形・ボリュームの宣言（error）。`$features` と root の `features=` の後付けの名前（8 つ、did-you-mean 付き、error）、配列でない `$features`・ボリュームの `$features`（error）、文書の root 以外の `<wcs-state>` の `features=`（読まれないので warning）。preamble は `$behavior` と `$features` を型付けする。キーと値の型・名前は 4.0 の manifest（新しい項目 `behaviorOptions`・`features`）から読む — 拡張は自分の表を持たない（文面・preamble の型・did-you-mean の候補も manifest から作る）。値が `undefined` のリテラルなら、ボリュームでも宣言なし扱い（ランタイムは `state[key] !== undefined` で拒む）。
- **ループの添字の範囲（新設 `wcs/index-param-range`、error）** — 添字は `$1`〜`$128`（上限は manifest の `syntax.indexParam.maxDepth`、添字の形はランタイムの `INDEX_PARAM` とテストで突き合わせる）。`for` の中のマークアップの `$129`〜`$999`（属性・mustache・コメント束縛 — ランタイムはバインディングを同じ code で失敗させる。段数の `wcs/wildcard-rank` は重ねない）と、スクリプトの `this.$0` / `this.$129` / `this["$1000"]`（getter・メソッド・`$watch` のハンドラ。読んだ時点で throw。class 構文の state は正規表現で拾って warning）。`for` の外の `$129` はランタイムが先に #1401 で投げるので「for の外のループ添字」（`wcs/wildcard-rank`、warning — 下）。
- **マークアップの `$0`・`$01`・`$1000` は `wcs/binding-path-missing`（error）** — 添字の形でなく、`$` の名前空間に状態のパスも無い。ランタイムは同じ code でバインディングを失敗させる（`for` の中でも外でも）。候補集合によらず断定できるので error（存在しないふつうのパスは warning のまま）。これまでは `$0` を「for の外のループ添字」と扱い、`for` の中では黙っていた。
- **`for` の外のパターンパス・省略パス・ループの添字は `wcs/wildcard-rank`（warning のまま）** — これまでは `wcs/template-syntax` だった。4.0 は初期化で `[wcs/wildcard-rank]` #1401 / #1402 を投げるので、code をランタイムに揃えた（重大度は README の例外のとおり warning）。mustache・コメント束縛の `{{ $1 }}` も、属性と同じく for の外で報告する（これまでは黙っていた）。
- **ボリュームが受け付けない宣言（新設 `wcs/volume-declaration`）** — 表は 4.0 の `scopes/volume.ts`（テストで突き合わせる）。`$stream`・`$watch`・`$listKeys`・`$renderedCallback` は接ぎ木を拒んで `console.error`（その state は木に載らない — error）。`$commandTokens`・`$eventTokens`・`$on`・`$errorCallback` は `console.warn` で知らせて無視（warning）。class 構文の state は 1 段下げる。ほかの検査が自分の code で報告するもの（`$scan`・`$recursion`・`$behavior`・`$features`・旧名の `$streams` / `$updatedCallback`）は重ねない。ボリュームの `$watch` のキーの存在（`wcs/watch-path-missing`）は検査しない（宣言ごと動かない）。
- **読み込みと併記した `bind-component`（新設 `wcs/bind-component-source`、error）** — `<wcs-state bind-component>` の state はホスト要素のプロパティだけで、`state` / `src` / `json` 属性や中の `<script type="module">` と併記すると、ランタイムは読み込みを拒む（コンポーネントはマウントされない。3.x も同じ）。マウントしたコンポーネントで動かない `$watch`・`$stream`・`$renderedCallback`（`[wcs/mount-dollar-declaration]` の警告）は、その state がコンポーネントの JavaScript にあるので静的には出さない（HTML の中に書いたスクリプトは読まれない — この診断で報告する）。その中のスクリプトには、ほかの宣言・スクリプトの検査を重ねない（`$recursion`・`$scan`・`$watch`・`$behavior`・配列の変更など。これまでは `$recursion` を「マウントしたコンポーネントでは `wcs/mount-dollar-declaration` で拒まれる」と報告していたが、ランタイムはその手前で読み込みごと拒む）。
- **文書の `<wcs-state>` だけを数える** — `<script>` / `<style>` / `<textarea>` / `<title>` の中身（JS で作る shadow DOM の `innerHTML` の文字列など）の `<wcs-state>` は文書の要素ではない。`<wcs-state>` の走査（`parseWcsStateElements`）がこれらを飛ばすようにした（mustache・コメント束縛の走査と同じ要素）。`<wcs-state>` の中のスクリプトの文字列にある `</wcs-state>` も要素の終わりと読まない。root の判定（`<template>` の中か）も、文字列の中の `<template>` を数えない。
- **同じ root の 2 つ目の `<wcs-state>`（新設 `wcs/second-root`、error）** — 文書（`<template>` の外）で `mount` も `bind-component` も持たない `<wcs-state>` が 2 つ以上あると、ランタイムは後から読み込んだ方を拒む（4.0 の #47。v2 から同じ規則）。部分木は `<wcs-state mount="path">` で接ぎ木する。
- **修飾子 `#direct`** — 補完の候補・hover の説明に足した。イベント束縛（`on*:`）以外に付けると無視されるので `wcs/template-syntax`（warning）。
- **コメント束縛** — 4.0 も束ねる（`enableMustache: false` のページでも）。式が複数行にまたがる `<!--@@: … -->` と `{{ … }}` を拾うようにした（これまでは 1 行だけで、複数行の式は検証されなかった）。`<textarea>` / `<title>` の中のコメントは束縛として扱わない（ブラウザが文字にする）。`<script>` / `<style>` の中のコメントも拾わない。式の位置を区切りの文字列と取り違える癖（`<!--@@wcs-text: wcs-text-->`）も直した。4.0 に無い設定 `commentTextPrefix` の引数は外した。
- **ネイティブ要素の `command.<method>:`（`wcs/token-misconfigured`、error）** — 4.0 の `native-commands` 後付けが呼ぶのは、manifest の `nativeCommands`（要素ごとのメソッドの表）にあるメソッドだけ。表に無いメソッドは、ランタイムが初期化を #1205 で失敗させるので、メソッド名の位置に error で報告する（その要素のメソッドの一覧と did-you-mean 付き）。表を持たない manifest（後付けより古い state の dist）では検査しない。

### そのほか

- HTML の属性の hover: wc-bindable の入力の `attribute` ヒントの属性は「`Markup attribute of the <input> input.`」と説明する（これまでは「Attribute mirror of …」）。4.0 の state は入力のプロパティだけを書き、属性は要素自身が反映するため（wc-bindable-protocol 0.10.0 の applier プロファイル A1）。

- `__tests__/nameAliases.drift.test.ts` は、凍結した 3.x の旧名の表が 4.0 の manifest（旧名の表は空・旧名は組み込みに無い）とランタイムの src（拒む宣言キーと API）に矛盾しないことを確かめる。`$behavior` のキーと後付けの名前は manifest から読む（manifest がランタイムの表 — engine.ts の `BEHAVIOR_KEYS`・`load.ts` の `FEATURE_NAMES` — と一致することは、`@wcstack/state` の `public-surface.test.ts` が固定する）。ボリュームの表（`REJECTED` / `NOT_RUN`）と bind-component と併記できない読み込みは、ランタイムの src とテストで突き合わせる。
- ボリューム（`mount=`）の文面: 4.0 のボリュームは読み込み（#1601 などの throw）を通らず、接ぎ木を拒んで `console.error` で報告する。`wcs/declaration-alias`（旧名の宣言キー）・`$scan`・`$behavior` / `$features`・`$recursion` のボリュームの文面をそれに合わせた（重大度は error のまま — その state は木に載らない）。
- #203 の判定を HTML のパーサに寄せた: 構造テンプレートの値の末尾の `;`、終了タグの省略（`<li>…<li>`・`<p>…<div>`・表）、void でない要素の `/>`（無視する。svg / math の中だけ閉じる）、`<textarea>` / `<title>` の中（束縛ではない）、引用符の無い属性値。
- #203 の誤検出を外した: 行の中でも、構造でない `<template>` の中と、`textContent:` / `innerHTML:` などの中身を置き換える束縛を持つ要素の子孫（と `<noscript>` / `<iframe>` の中）は、ランタイムが束縛として読まないので報告しない。
- #120 で拒まれたパス（`a.__proto__.x`・`{{ obj.prototype }}`）に `wcs/binding-path-missing` を重ねない。
- `$features` の要素・`$behavior` の値の隣のコメントで判定を落とさない。`$scan: undefined` は宣言なし扱い（ランタイムと同じ）。
- 重大度の例外を README に書いた: `wcs/filter-unknown`（外れた名前・`substr` を含む）と `wcs/wildcard-rank`（#1401・#1403）は 4.0 では初期化で throw するが warning（実行時のフィルタ登録が見えない・for のスコープの再構成が厳密でないため）。
- 文書走査のコストを足さない: mustache / コメント束縛の走査は `<template>` の深さと raw text の範囲を 1 回だけ集める（これまでは式ごとに文書の頭から数え直していた）。

### Fixes from the review of the 4.0 lint (2026-10-03)

- **Paths under a volume loaded with `src=`.** A root `$watch` key (`"cart.total"` — 4.0 fires it on writes to the grafted state) and a binding (attribute, mustache, comment binding) under `<wcs-state mount="cart" src="./cart.js">` got `wcs/watch-path-missing` ("it will never fire", which is false) or `wcs/binding-path-missing`, so `--strict` failed on a correct page. `$watch` keys did not see any volume (an inline volume's `inl.x` was reported too), and bindings reported the paths under a volume whose `src=` could not be read. Now the keys of the volumes the validator can read (an inline script, `json`, `state`, an `src=` the file reader reads — `.js` tries the same-named `.ts` first) are known paths under their mount path. Under a volume whose state cannot be read — an `src=` that cannot be read (no file reader on the IDE path, a URL, a leading-`/` path, a missing file), a script that is not a plain `export default { … }` literal or has a top-level spread, a `<wcs-state>` with no source (it waits for `setInitialState()`) — and on the ancestors of its mount path (`shop` of `shop.cart`), nothing is reported. An empty state that was read (`json='{}'`, `export default {}`) counts as read: its paths are reported. The same holds outside every volume when the page's root state cannot be read; a `<wcs-state>` inside a `<template>` (a declarative shadow root, a DCC) or with `bind-component` is another tree and takes no part in that decision. A document with no page root (a component file) is still matched against the candidates, and its missing paths are reported. With a `stateSchema` the schema decides (it is the contract of the whole tree, volume subtrees included — `wcs-schema --mount`), except for an event handler in a state that cannot be read: the schema carries no methods, so `onclick: inc` / `onclick: cart.add` are no longer `wcs/path-nonexistent` errors there. A root `$watch` is checked against the volumes of its own tree: a volume belongs to the innermost enclosing `<template>` that holds a root `<wcs-state>` (a declarative shadow root, a DCC), and any other volume — in the document, or in a route or layout template, which the router inserts into the page — to the page's root. `validateWatchDeclarations` takes the `fileReader` (`validateDocument` passes the bindings' reader). `statePathResolver.ts`'s `getStatePathIndex` / `isUnresolvedPath`; the `<wcs-state>` elements are scanned once. The `<template>` tags are scanned only where needed: by the path index when a root state cannot be read, by the `$watch` check when a root `$watch` has keys and the document has volumes, and by the `currentTarget` check when a state's script contains the spelling `currentTarget`. Two lint smoke cases. In the repository, the two `wcs/binding-path-missing` warnings of `e2e/fixtures/mount-volume.html` (`i18n.t.title`, `i18n.lang` — the volume's `src="/…"` is not read) are gone: the intended removal of false positives.
- **Volume methods.** 4.0 grafts a volume's methods at `<mount>.<name>`, bound to the mount path (`onclick: cart.add` works); 3.x did not, so the candidates dropped them and `onclick: cart.add` was a false `wcs/binding-path-missing`. The methods of an inline-script or readable-`src=` volume are now candidates under the mount path (the validation-only `method` kind, which the completion offers for event bindings). A volume's `$commandTokens` / `$eventTokens` / `$on` do not run in 4.0 (`wcs/volume-declaration`), so `$command.*` and event tokens stay out.
- **`wcs/delegated-current-target` checks volume methods.** `onclick: cart.pick` is invoked like a root method, so under delegation `currentTarget` is the root there too. The methods of inline-script and readable-`src=` volumes are read and matched as dotted handler names (the 1.21.0 exception "volume methods are silent" assumed 3.x, which did not graft them). The root's `src=` is still not read for this check.
- **The scope of #203 and `wcs/delegated-current-target`.** Inside a top-level non-structural `<template>`, only the content a state binds counts: a template with its own `<wcs-state>`, a route template (inside `<wcs-router>`), or a layout template a `<wcs-layout layout="id">` names (unless every such layout has `enable-shadow-root`, which puts the template into the outlet's shadow root). A `<template id="tpl">` that only app code clones, and a declarative shadow root without its own state, are not checked (`IElementContext.bound`). Layout references may come before or after their template; they are collected during the same single scan. The router's defaults are assumed (tag names, `enableShadowRoot: false`; README).
- **`stateSchema` and a numeric key under a non-array parent.** A numeric segment descends into the items only where the schema has an array there, and is a plain key otherwise — as 4.0 reads it (`engine.ts`'s markupAccessor) and as main's 1.20.0 rule ("a numeric key under a non-array parent is a plain key"). `sales.2024.totl`, an undeclared `sales.2025.total` and `stats.0.byYear.2024.m` are now `wcs/path-nonexistent`; before, `sales.*.totl` fell to unknown on the object. `resolveSchemaPath` takes the index-segment predicate and decides per segment (one walk). Test inputs ported from main.
- **`wcs-schema` (`@wcstack/typescript`): an index signature is open.** A type with an index signature (`interface ByYear { [year: number]: Sale }`, `{ [key: string]: T }`) was emitted as a closed `{ "type": "object", "properties": {} }`, so `idx.2024.total` / `inline.foo.total` were `wcs/path-nonexistent` errors (the numeric case became one with the rule above; the string case already was). It is now a bare `{}` (unknown), like `Record<number, T>`. So is a type that mixes declared properties with an index signature (`{ label: string; [key: string]: string }`): its declared members are lost too, and a typo under it (`mixed.lable`) is no longer reported.
- **README: the IDE reads `src=`.** The "the IDE skips `src`" asymmetry was stale: both the IDE (for a document saved on disk — a `file:` URI) and the CLI read `src=` and discover `wcstack.manifest.json` through the same reader.
- **A `for:` the parser refuses gets `wcs/binding-syntax` only.** 4.0's parser refuses output filters on `for:` (`for: items|take(2)` — #121), and the lint reports that through the parser, but it also stacked follow-on diagnostics on the same broken `for:`: `wcs/filter-unknown` / `wcs/filter-input-type` / `wcs/binding-type-expectation` (an error — "`for` requires an array-typed path (current type: string)" for `slice(0,2)`) on its filters, and a false `wcs/binding-path-missing` on every row shorthand, expanded against the raw attribute text (`expanded: items|take(2).*.n`). A `for:` the parser refuses with `[wcs/binding-syntax]` (#121, an unclosed quote, a modifier on `for`, …) now gets no path, filter or type check, and the row shorthands under it — at any depth, in `data-wcs` and in `{{ }}` / comment bindings — are not checked: the runtime refuses the whole template, so its rows never exist (the same policy as #120). Bindings in that template that do not use a row shorthand are checked as before; valid `for:` forms and the filters of `if:` / `elseif:` are unchanged. `forContext.ts`'s `isForBindingRefused` / `getRowShorthandForPath` reuse the existing for-context scan (no extra document scan).

### main の 3.4 / 3.5 から移したもの（2026-10-03、main の 3.5.0 を取り込んだとき）

1.20.0（3.4 の数値添字のパス）と 1.21.0（3.x の利用者への `wcs/v4-migration` の案内）は 3.x の規則なので、このブランチの 4.0 の規則をそのまま使う（数値添字のパスは添字の数によらず行として読む・`$scan` / `substr` は error / warning — 4.0 では案内ではなくその場で壊れる）。`wcs/v4-migration` の code は持ち込まない。3.x 向けに作られた部品のうち、4.0 でも成り立つものを移した:

- **委譲されるイベントのハンドラが読む `event.currentTarget`（新設 `wcs/delegated-current-target`、warning）** — 1.21.0 の `wcs/v4-migration`（info）の判定を移した。4.0 が root へ委譲するイベント（`dom/view.ts` の `BUBBLING` の 11 種。写しはテストで src と突き合わせる）の `on*:` で、`#direct` が無く、ハンドラが root の state のメソッドで、第 1 引数の `currentTarget` を最初に中断する `await` の前に読む（acorn — `scriptAst.ts` の `readsEventCurrentTarget`。`await` の被演算子の中の読みは拾う）とき。4.0 ではそこが root なので、`setPointerCapture`・`getBoundingClientRect`・`new FormData(e.currentTarget)` がその場で壊れる（`examples/state-tilt-maze` が 3.5 で `#direct` に直した形）。文面は書かれた修飾子に `direct` を足した左辺（`onclick#prevent,direct:`）か `event.target.closest(...)` を案内する。黙る形は 1.21.0 と同じ（`#direct` 付き・委譲されないイベント・カスタム要素の `input` / `change` / `submit`・自前の `<wcs-state>` を持つ `<template>` の中・ボリューム / マウントのメソッド・入れ子の関数や `await` の後の読み・引数の束縛し直し）。 (Volume methods are checked now, and the scope follows #203 — see "Fixes from the review of the 4.0 lint".)
- **要素の置かれた文脈を 1 回の走査で（`forContext.ts` の `analyzeElementContexts`）** — `isRowOrBranchContent`（束縛ごとに文書の頭から数え直していた）を置き換え、#203 の `outerHTML:` / `outerText:` と上の検査の候補をループの後でまとめて判定する。判定も 1.21.0 に合わせた: 文書の直下の `<template>`（router の route）は差し込まれた先で束縛されるので、その中の `for` / `if` の `outerHTML:` も #203 として報告する（これまでは構造でない `<template>` の中をすべて飛ばしていた）。 (Narrowed to the templates the state binds — see "Fixes from the review of the 4.0 lint".)別の `<template>` の中に入れ子にした構造でない `<template>` の中、自前の `<wcs-state>` を持つ `<template>`（宣言的 shadow root・DCC）の中は報告しない。`isRowOrBranchContent` はその薄い包み。
- **`for: items;`（末尾の `;`）** — for の右辺は引用符の外の最初の `;` までを読む（`getEnclosingFors` の `firstExpressionOf`）。`items;` を for のリストのパスとして合成すると、行の `items.*.name` を別のリストの `*`（#1403）と取り違え、省略パス（`.name` → `items;.*.name`）も偽の `wcs/binding-path-missing` になっていた。
- **`substr` の書き換え先は 0 以上の整数リテラルだけ具体形にする** — 負の length（`substr(2, -3)` は空文字列）を `slice(2, -1)`（末尾を削った文字列）と案内していた（`removedNames.ts` の `substrRewrite`）。一般形だけを案内する。
- **raw text 要素の表を 1 つに（`language/htmlParse.ts` の `RAW_TEXT_ELEMENTS`）** — `<wcs-state>` の走査・`createTemplateTester`・`analyzeElementContexts` が同じ集合を使う。`<noscript>` / `<iframe>` / `<xmp>` / `<noembed>` / `<noframes>` / `<plaintext>` の中身も文字として飛ばす（それらの中の `<wcs-state>` を `wcs/second-root` と数えていた）。1.21.0 の `asciiLowerCase`・`createTemplateTester` はこのブランチに同じものがあるので、このブランチの方を使う。
- テスト: `__tests__/delegatedCurrentTarget.test.ts`（1.21.0 の `v4Migration.test.ts` の該当する入力を 4.0 の期待に直したもの）。`watchDeclarationValidator.test.ts` の 1.20.0 の数値添字のキーの入力は 4.0 の期待（実在するキーは黙る）に直した。1.20.0 の `indexPath.test.ts` は 3.x の `indexPath.ts` の API のテストなので持ち込まない（このブランチの `indexPath.ts` は 4.0 の別の実装）。

## 1.21.0 — 2026-10-02

`@wcstack/state` 3.5.0 の dist を同梱。3.5 は 3.x の最後の minor で、実行時も `[wcs/v4-migration]` で同じ形を知らせる。

`@wcstack/state` 4.0 で外れる・読み方が変わる書き方を、3.x のうちに知らせる（2.6 の `wcs/v3-migration` と同じ運用）。3.x では動く形は **`wcs/v4-migration`（info）** — 既定の CLI でも `--strict` でも CI を落とさない。3.x でも既に正しく動かない形（4.0 は初期化で拒む）は、その形の code の **warning**。error は 1 件も足さない。

### 4.0 への準備（`wcs/v4-migration`、新設、info）

文面は「4.0 への準備（3.x ではこのまま動きます）」（en: "Preparing for 4.0 (this still runs on 3.x)"）で始まり、3.x のままで書ける書き換え先を言う。

- **root の state の `$scan`** — 4.0 は読み込み時に throw する。パスの変化は `$watch`、イベントは `$on` のハンドラで畳むよう案内する。値が `undefined` のリテラルは宣言なし扱い。ボリューム・マウントしたコンポーネントの `$scan` は 3.x でも動かず既存の `wcs/scan-declaration-invalid` が報告するので重ねない。宣言の形の検査（3.x の事実）とは別の関数（`validateScanV4Migration`）で、`$scan` の綴りが無い文書は `<wcs-state>` を読まない。
- **フィルタ `substr`**（`data-wcs`・入力フィルタ・`{{ }}`・`<!--@@:-->`） — `slice(start, start + length)` を案内し、引数が 0 以上の整数リテラルなら具体形も示す（`substr(2, 3)` → `slice(2, 5)`）。負の数・引用符付き・識別子の引数は一般形だけ（負の数は文字列の長さで `slice` の結果が変わるので、具体形にすると意味が変わる）。
- **4.0 が root へ委譲するイベントのハンドラが読む `event.currentTarget`** — `click`・`dblclick`・`input`・`change`・`submit`・`keydown`・`keyup`・`mousedown`・`mouseup`・`pointerdown`・`pointerup`（state-next の `BUBBLING` の写し）の `on*:` で、`#direct` が無く、ハンドラが root の state のメソッドで、第 1 引数の `currentTarget` を読む（`e.currentTarget`・`e["currentTarget"]`・`const { currentTarget } = e`・引数の分割代入）とき。4.0 ではそこが要素ではなく root になる。書き換え先は書かれた修飾子に `direct` を足した左辺（`onclick#prevent:` → `onclick#prevent,direct:`）か `event.target.closest(...)`。最初に中断する `await` の**被演算子の中**の読みは中断の前なので拾う（`await fetch(url, { body: new FormData(e.currentTarget) })` — よくある async の submit）。router の route の `<template>` の中の束縛も文書の root の state の束縛として扱う。誤報を避けて黙る形: 中断した後・入れ子の関数の中の読み（3.x でも dispatch 後は null）、引数の名前の束縛し直し、カスタム要素の `input` / `change` / `submit`（コンポーネントが bubbles しない dispatch をすると 4.0 は要素で聞く — ネイティブの bubbling はカスタム要素でも 4.0 は root で聞くので `click` などは出す）、自前の `<wcs-state>` を持つ `<template>`（宣言的 shadow root・DCC）の中の束縛と、その `<wcs-state>` のメソッド、ボリュームのメソッド・データプロパティに置いた関数・外部ファイルの state。判定は acorn（`scriptAst.ts` の `readsEventCurrentTarget`）で、`currentTarget` の綴りがあるメソッドだけを解析する。

### 3.x でも既に壊れている形（warning）

3.x の実行時の挙動を確かめたうえで、4.0 の予告ではなく 3.x の不具合として、その形の code の warning にした。

- **for / if / elseif / else テンプレートの中の `outerHTML:` / `outerText:`（`wcs/template-syntax`）** — 3.x は描けるが、行や枝は元のノードを持ち続けるので、行が外れる・リストが置き換わる・枝が閉じると、置き換えた中身がページに取り残される（実測）。4.0 は初期化で拒む（#203）。明示のプロパティ形 `.outerHTML:` も対象、`class.outerHTML:` は対象外。別の `<template>` の中に入れ子にした構造でない `<template>`（行や枝の中の template、route の中に置いたアプリの雛形 `<template id="row-tpl">` など — 中身が差し込まれても入れ子の template は inert のまま）の中、中身を置き換える束縛（`textContent:` / `innerHTML:` など）を持つ要素の子孫、raw text 要素（`<noscript>` / `<iframe>` を含む）の中は束縛として読まれないので報告しない。文書の直下の `<template>`（router の route そのもの）は差し込まれた先で束縛されるので、その中の for / if も対象。自前の `<wcs-state>` を持つ `<template>`（宣言的 shadow root・DCC）の中は検査しない — `<wcs-state>` の持ち主は最も内側の構造でない template で、for / if の枝を越えて上へは探さない（route の中の `if:` の枝に置いた `<wcs-state>` で route 全体が黙らないように）。終了タグの省略（`<li>…<li>`・`<p>…<div>`・表）は HTML のパーサに合わせて閉じる。
- **行の中の別のリストの `*`（`wcs/wildcard-rank`）** — `for: a` の行の中の `b.*.y`。3.x はループ文脈とパスのワイルドカードの接頭辞の共通部分だけ添字を渡すので、添字が null のまま解決に進み、囲む `for` ごと描けない（`Cannot resolve state address for binding with wildcard statePathName "b.*.y" because list index is null.`、実測）。囲む for の一覧と段ごとに比べる（相対 `for:`・絶対 `for:`・`for:` の右辺・mustache / コメント束縛も）。4.0 は #1403 で拒む。
- **ループの添字の表の外の `$` ＋数字** — マークアップの `$0` / `$01` / `$129` / `$1000` は、ランタイムの表（`$1`〜`$128`）に無いので状態のパスとして読まれ、`[wcs/binding-path-missing]` で束縛（for の中では囲む for ごと）が失敗する（実測）。同じ code（`wcs/binding-path-missing`、warning）で報告する。黙るのは、文書の root の state（`<template>` の外）がそのキーを宣言していると**確かめられた**ときだけ（宣言していれば 3.x はそのキーを読む）。宣言は `state=` / `json=`・`src=`（CLI と IDE が `fileReader` で読めたとき — `.js` は同名の `.ts` を先に読む）・中のスクリプトのトップレベルから集める。読めない `src=`・宣言の無い class 構文・状態の候補が 1 つも無い文書でも報告する（これまでの「for の外のループ添字」「129 段のループが要る」も候補によらず出ていた）。宣言的 shadow root の `<wcs-state>` のキーは数えない。これまで for の中の `$129` は「129 段のループが要る」（`wcs/wildcard-rank`）、for の外の `$0` は「for の外のループ添字」（`wcs/template-syntax`）と言っていたのを改めた。スクリプトの `this.$0` / `this.$129` / `this["$01"]`（getter・メソッド・`$watch` のハンドラ）は、ランタイムが読んだ時点で `[wcs/index-param-range]` を投げるので、**`wcs/index-param-range`（新設、warning）**。読みだけ — 単純代入・分割代入の左辺（`this.$0 = v`）は set トラップしか通らず投げないので報告しない（複合代入 `+=` は先に読むので報告する）。AST で読めた state だけ（class 構文は黙る）。旧名の宣言キーの読み（`wcs/declaration-alias-read`）と同じ 1 回の AST 走査で集める。
- **同じ root の 2 つ目の `<wcs-state>`（`wcs/second-root`、新設、warning）** — `mount` も `bind-component` も `name` も無い（`name=` の要素は登録の前に初期化で失敗するので root を占めない）`<wcs-state>` が文書（`<template>`・コメント・`<script>` / `<style>` / `<textarea>` / `<title>` などの中身の外）に 2 つ以上。ランタイムは後から登録しに来た方を拒む（"A state tree is already registered on this root"）。v2 からの規則で 3.x の lint は報告していなかった。router の route（`<wcs-router><template>` の中）・宣言的 shadow root・JS の `innerHTML` の文字列は数えない。`<wcs-state` の開始タグが 2 つ以上ある文書だけを 1 回走査する。

### そのほか

- **`wcs/name-alias` の文面** — 「4.0 で外れる」（en: "goes in 4.0"）を「4.0 で削除される」（en: "is removed in 4.0"）に。フィルタの旧名の hover、`wcs/declaration-alias-read` の class 構文向けの文面も同じ。
- **修飾子 `#direct`** — 補完の候補と hover に足した（4.0 で効く・3.x はもともと要素にリスナーを付けるので変わらない、と説明する）。3.x のランタイムは知らない修飾子を無視し（`event/handler.ts` は `prevent` / `stop` だけを見る）、正本パーサも受け付けるので、`onclick#direct:` に診断は出ない（テストで固定）。
- **`for: items;`（末尾の `;`）** — for の右辺は引用符の外の最初の `;` までを読む（`forContext.ts` の `getEnclosingFors`）。`items;` を for のリストのパスとして合成すると、行の `items.*.name` を別のリストの `*` と取り違えていた（今回の検査）。同じ原因で以前から出ていた、行の省略パス（`.name` → `items;.*.name`）の偽の `wcs/binding-path-missing` も消えた。
- **preamble** — 旧名 API（`$trackDependency` / `$untrackDependency`）の `@deprecated` も「4.0 で削除される / removed in 4.0」に揃えた。
- **文書走査のコストを足さない** — 要素の置かれた文脈（行・枝の中か・自前の state を持つ template の中か）は、候補（`outerHTML:` / `outerText:` と委譲されるイベントの束縛）を集めてからループの後で 1 回だけ走査する（`forContext.ts` の `analyzeElementContexts`。template が自前の `<wcs-state>` を持つかは offset より後ろで分かることがあるので、文書の終わりまで 1 回走査してから決める）。`asciiLowerCase`・raw text 要素の表・template の判定（`createTemplateTester`）は `language/htmlParse.ts` に 1 つだけ置いた。別のリストの `*` の判定は、段数の検査がもともと束縛ごとに引いていた囲む for のリスト（`getAvailableWildcardRank` を `getResolvedForListPath` ＋ `rankOfForList` に分けた）をそのまま使う — 呼び出しの回数は変わらない。スクリプトの `this.$129` は旧名の読みと同じ 1 回の AST 走査で集める。
- 予告しないもの: `<textarea>` / `<title>` の中のコメント束縛は、ブラウザのパーサが文字にするので 3.x でも 4.0 でも束縛されない（4.0 でも変わらない — mustache は両方とも束縛する）。`$behavior` / `$features` には触れていない。
- リポジトリの examples / packages の HTML（`wcs-validate` を全件に）: 0 error / 102 warning / 27 info → 0 error / 102 warning / 29 info。増えたのは `wcs/v4-migration` の 2 件だけ（`examples/state-intersect-scroll` の `$scan`、`examples/state-tilt-maze` の `onpointerdown: dragStart` — `dragStart` が `e.currentTarget.setPointerCapture` / `getBoundingClientRect` を読む。4.0 ではそのまま壊れる）。

## 1.20.0 — 2026-10-02

`@wcstack/state` 3.4.0 の dist を同梱。3.4.0 から実行時が数値添字が 1 つのパスの束縛（`items.0.v`）をその位置の行として読むので、診断もその読み方に揃える。

### 修正

- **数値添字のパスの束縛（`textContent: items.0.v`・`{{ items.1.v }}`・行 getter の `items.0.double`）の診断を、`@wcstack/state` の実行時の読み方に揃えた**（#355）。`@wcstack/state` は #332（3.4.0）から、数値添字が 1 つのパスを「いまその位置にある行」として読み、書き込みに追従し、行 getter も読む（実行時の警告も出ない）。拡張は存在判定が候補集合との完全一致で（`items.0.double` は行 getter `items.*.double` に当たらない）、`wcs/template-syntax` は数値のセグメントがあれば一律に「解決済みパスは UI バインディングでは使用できません」と言っていたので、束縛 1 つに warning が 2 件出ていた（Issue のページで 10 件 → いまは `groups.0.items.0.v` の `wcs/template-syntax` 1 件だけ）。判定は `service/indexPath.ts` に置き、実行時の `isIndexPath`（`address/indexPathAccessor.ts`）と `resolvePathExistence`（`diagnostics/pathChecks.ts`）に合わせた。
  - **数値添字が 1 つのパス**（`*` を持たず、先頭が数値でなく、親がリスト）は、添字を `*` に読み替えて照合する: `items.01.v` / `items.1e0.v` も行 1、オブジェクトの数値キー（`sales.2024.total`）は素のキーのまま、`items.-1.v` と `items.0.nope` は従来どおり `wcs/binding-path-missing`。拡張できない state（`Object.freeze` など）では実行時は素のパスになるが、静的には見ない。型の検査（`class.` / `for:` の型・フィルタの入力型）も読み替えた形の型で行う — `class.on: items.0.name`（文字列。実行時は `binding "prop: items.0.name" failed to apply`）・`textContent: items.0.tags|upper`・`for: items.0.name` に、パターンパス（`items.*.name` など）と同じ診断が出る。
  - **添字が 2 つ以上のパス・`*` と混ざるパス**（`groups.0.items.0.v`・`for` の行の `.tags.0`）は実行時も素のパスで、添字を通した書き込みが届かないので `wcs/template-syntax` を残し、文面をそのとおりに改めた。存在は実行時と同じく配列の上の添字（`"0"` のような配列のキーの綴りだけ）を要素として辿り、要素の形（`*`）のデータの候補と照合するので、`groups.0.items.0.v`・`.tags.0` の偽の `wcs/binding-path-missing` は消えた。素のパスは行を持たないので、行 getter をこの形で読むと実行時は空で描く — `wcs/binding-path-missing` のまま（`groups.01.items.0.v` も同じ）。要素の個数は静的に見ないので、その位置に要素があるものとして扱う。
  - **`for:` の対象が数値の添字を持つリスト**（`for: groups.0.items`・`for: items.0.tags`）には、添字が 1 つでも `wcs/template-syntax`（warning）を出す。実行時は初期表示とリストの置き換えには追従するが、行が `groups.0.items.*.…` として解決され、行への双方向束縛（`value: .v`）は `Partial wildcard type is not supported yet`、添字のパスへの書き込み（`this["groups.0.items.0.v"] = 5`）は `[wcs/wildcard-rank]` で投げる（`@wcstack/state` #363）。文面は `for: groups` の中に `for: .items` を入れ子にする形を勧める。行の中の省略パス（`.v` → `groups.0.items.*.v`）は上の素のパスとして存在するので、警告は `for:` の 1 か所に出る。
  - **`stateSchema` を宣言したページ**では、schema の解決も読み替えた形で行う。行の下の打ち間違い（`items.0.nmae`）、素のパスの打ち間違い（`groups.0.items.0.nmae`、`for: groups.0.items` の中の `.nmae`、`$ref` で再帰する `nodes.0.children.0.valu`）が `wcs/path-nonexistent`（error・CLI は exit 1）になる — これまでは `0` のまま配列の上で property を探して判定不能に倒れ、存在の検査は無言だった。
  - **`$watch` の数値添字が 1 つのキー**（`"items.0.v"`・`"items.0.double"`）の `wcs/watch-path-missing` は、文面を「一度も発火しない」から「リストが丸ごと置き換わると発火するが、添字を通した書き込みでは発火しない（同じパスをマークアップで束縛していれば発火する）」に改めた（実行時の実測どおり。code・severity は同じ）。キーの打ち間違い（`"items.0.nmae"`）は従来の文面のまま。
  - リポジトリの examples / packages の HTML 全体では、修正前後で診断の出力は変わらない。

## 1.19.0 — 2026-09-24

`@wcstack/state` 3.3.0 の dist を同梱。3.2（名前の正典化）の追随漏れと、分割規則の二重実装を潰す。3.3 が新たに拒否する形（`.state:`、右辺の空セグメント、フィルタの閉じ括弧より後ろの残余、プロパティ名の無い左辺）は同梱した正本パーサがそのまま `wcs/binding-syntax` として報告する。

### 検証

- **`wcs/declaration-alias`（新設、error）** — 旧名と正式名の宣言キーを**両方**書いた state（`$streams` と `$stream`、`$updatedCallback` と `$renderedCallback`）。ランタイムはどちらが効くか推測せず読み込み時に throw する（ページ初期化ごと止まる）のに、拡張は `wcs/name-alias`（info）を 2 件出すだけだった。3.2 への移行中（新名を足して旧名を消し忘れる）にちょうど起きる形。
- **`wcs/declaration-alias-read`（新設、warning / info）** — 宣言キーを旧名で**読んだ**（`this.$streams`）。宣言と違い 3.x でも動かない — 正規化が正式名へ写したあと旧名の自前プロパティを `delete` するので、読み出しは例外も出さずに `undefined` になる。「動くが 4.0 で外れる」という `wcs/name-alias` とは別の事実なので code を分けた（移行中に `wcs/name-alias` を抑制したチームが、この「今日すでに壊れている」まで一緒に消さないため）。検出は AST（`this` のスコープを追い、文字列リテラルの中や他オブジェクトのプロパティには当たらない）で、断定できた場合は warning。`export default class …` のように静的に読めない形だけ正規表現へ落として info に留める。文言も経路で分ける — ランタイムの `delete` は**自前プロパティ**のときだけなので、オブジェクトリテラル（AST 経路）は必ず `undefined` と断定でき、class 構文（フォールバック経路）は**プロトタイプ**に置いたメソッド / アクセサなら今も読める（4.0 で外れる）と両方を説明する。走査対象は**ランタイムが `this` を state に束縛して呼ぶ関数だけ** — トップレベルの getter / メソッドと `$watch` のハンドラ（`watchRuntime.ts` の `handler.call(state, …)`）。**宣言面のうち**再束縛するのは `$watch` だけで、`$scan` の `fold`・`$stream` の `source`・`$on` のハンドラ・`$listKeys` のキー関数は素の関数呼び出しなので対象外（`$on` は `processOnDeclaration.ts` が「`this` 束縛は行わず引数で state を渡す」と明記しており、そこでの旧名読みは TypeError でこの診断の文言が当たらない）。なお宣言面の外では、イベント束縛が解決した関数も `this` が state になる（`event/handler.ts` の `Reflect.apply(handler, state, …)`）— 通常はトップレベルのメソッドなので走査済みだが、入れ子のパス（`onclick: handlers.click`）は追わない（限界として `collectDeclarationAliasReads` の JSDoc に明記）。

### 修正

- **`$dependOn` に `wcs/recursion-unsupported` が出ていなかった** — 呼び出し検出の API 一覧に正式名が無く、旧名 `$trackDependency` を書いた人だけが守られていた（ランタイムはどちらでも throw する）。文言も旧名を直書きしていたので、書かれた名前が出るようにした（ランタイムと同じ）。
- **フィルタの旧名で型検査が黙っていた** — エイリアスの正規化がフィルタ 1 件の検査にしか入っておらず、フィルタ鎖の型検査 2 か所が正式名キーだけの表を旧名で引いて中断していた。`count|uc` で `wcs/filter-input-type` / `wcs/binding-type-expectation` / `wcs/path-type-mismatch` が消えていた。
- **コメントバインディング `<!--@@:…-->` が `wcs/binding-syntax` の対象から落ちていた** — v2 移行 validator の撤去に伴う退行。ランタイムは mustache と同じ経路で throw するのに lint だけが黙っていた。
- **式の分割規則が拡張内で 2 つに割れていた** — 契約検査（`ioNodeValidator` / `bindingValidator` / `ariaValidator` / `namedStateValidator`）だけが括弧深度を見る独自実装のままで、引用符を見ていなかった。`interval: 'a;b'` を 2 式に割って偽の `wcs/tag-member-unknown` を出していた。正本（`@wcstack/state/parser` の `splitBindTexts`）へ委譲する。
- **バインド属性の走査が、HTML コメントの中の説明文とエスケープ済みテキストを実属性として拾っていた** — `findAllBindAttributes`（診断・参照インデックス・配線レンズの 6 経路が共有する単一の走査）が HTML 全体を素の正規表現で走っていたため、`examples/router-i18n` の `<!-- <template data-wcs="for:"> は … -->`（コメント）と `examples/router-spa` の `<code>&lt;template data-wcs="if: ..."&gt;</code>`（`&lt;` でエスケープされたテキスト ＝ タグですらない）を属性として正本パーサに通していた。どちらも**説明として正しく書かれた散文**で、直すべきは走査側。`<script>` / `<style>` 本体の文字列も同様。`language/htmlParse.ts` に `findStartTagRegions`（開始タグの属性領域だけを返す走査。コメント・DOCTYPE・終了タグを飛ばし、タグ終端は引用符を跨がずに探し、raw text 要素は本体ごと飛ばす）を置き、探索をそこに限定した。右辺の空セグメントを拒否する変更がランタイムへ入ると偽の `wcs/binding-syntax`（error）になり CI の `wcs-validate` が落ちる形で、実際に state を新しくビルドした dist で再現・修正後に解消を確認した。
- **`<wcs-state>` スクリプトの検査が、コメント・文字列リテラルに書いた「例示」を実コードとして検出していた** — リポジトリ自身の e2e フィクスチャが 7 件 **error**（`wcs/nested-assign`）で落ちていた。落ちていたのは「`this.rows[0].name = ...` は set トラップを通らない」という**注意書き**で、直下には推奨形が書いてある ＝ **正解を書いた注意書きを error にしていた**。`AGENTS.md` は `--errors-only` が exit 0 になるまで回すよう指示しているので、偽 error はエージェントを正しいコードを壊す方向へ誘導する。`scriptPatterns.ts` に `execAllMasked`（コメント・文字列の中身を空白へ潰した**長さを保つ鏡像**で走査し、キャプチャは原文から切り出す）を置き、同じ欠陥クラスを全数で潰した: `wcs/nested-assign` / `wcs/array-mutation` / `wcs/array-index-assign`（error）、`wcs/recursion-unsupported`（**error** — 文字列の中の `$resolve("nodes.**.x")`）、`wcs/index-arity`（warning — コメント・文字列の両方）、`wcs/name-alias`（info）。`$renderedCallback` の `paths.includes("…")` 検査だけは**文字列リテラルそのものが検査対象**なので従来どおりコメントだけを潰す（理由をコメントに明記）。
- **明示のプロパティ形の拒否語に `state` が無かった** — ランタイムの `EXPLICIT_PROPERTY_REJECTED_HEADS` は 6 語（`VOLUME_INJECTION_PROP` = `state` を含む）なのに拡張は 5 語で、dist が src に追いつくと `.state.x:` に `wcs/binding-syntax`(error) と `wcs/tag-member-unknown`(warning) が同じ 1 か所へ二重に出る。5 語を manifest から導出し、`state` だけ手書きにしたうえで、正本（state の src）とのずれを `__tests__/explicitPropertyHeads.drift.test.ts` が固定する。
- **旧名テーブルのドリフト番人を置いた** — フィルタの別名は manifest 導出で止まっているのに、API（`$trackDependency` → `$dependOn`）と宣言キー（`$streams` → `$stream`）の別名は手書きでテストが 0 件だった。正本は `manifest.ts` の `STATE_API_ALIASES` と `declarationAliases.ts` の `DECLARATION_ALIASES` だが**コミット済み dist がまだ export していない**ので、`quoteAware.ts` と同じ形の TODO を置き、state の src を読んで突き合わせるテストを追加した。
- **補完の修飾子 `textEdit` が、リストの 2 個目を補完すると先に書いた修飾子を消していた** — `value#ro,w` で `wo` を選ぶと「カーソル前の最後の `#`」から置換して `value#wo` になっていた。置換開始を「最後の `#` **または** `,` の次」にする。あわせて `provideCompletionItems`（**拡張が生成する唯一のテキスト編集経路**）のテストを新設した（これまで 0 件で、引用符対応を素の `lastIndexOf` に戻しても全テストが緑だった）。
- **兄弟ボリュームでマウント接頭辞が重複候補になっていた** — `mount="shop.cart"` と `mount="shop.user"` で `shop` が 2 回載り、パス補完に同じ項目が並んでいた。
- **`state: cart`（ボリュームの根へのマウント）が `wcs/binding-path-missing` に誤報されていた** — ボリューム（`mount=`）の候補が接頭辞付きの子パス（`cart.total`）だけで、**マウントパスそのもの**を積んでいなかった。`state: cart` は `@wcstack/state` の README に載っている正規の書き方で、ランタイムは解決する。ネストしたマウント（`mount="deep.vol"`）では途中の `deep` も載せる。子パスを 1 つも解決できなかったとき（IDE が読まない `src=` 外部 state など）は足さない — 存在の根拠が無いので `cart.total` と同じく黙る側に揃える。
- **補完の文脈判定に残っていた引用符を見ない区切り走査を潰した** — `data-wcs` の値をカーソル位置で読む経路（`bindingContext` / mustache の補完）だけ素の `split` / `indexOf` / `lastIndexOf` が残っており、`textContent: items|join('|')` の末尾で「フィルタ名を入力中」と誤判定して `')` を候補の前方一致に使い、`textContent: 'a;b'` では引用符の中の `;` で式を割って別のバインディングを見ていた（どちらも実測）。診断ではないので false error にはならないが、補完が的外れになる。入力途中で引用符が開きっぱなしの形（`join('`）は、その先が全部「引用符の中」になるので手前の実区切りが選ばれ、従来どおり「引数の中なので補完しない」に落ちる。修飾子の区切り `#` も同じで、`value|defaults('#')` の引数の `#` を修飾子帯の開始と読んでプロパティ補完の代わりにイベント修飾子を出し、置換範囲もその引数の中から取っていた（選ぶと引数を壊す編集になる）。あわせて残りの区切り走査（`forContext` / `namedStateValidator` / `wiringLens` / `positionalParser`）も `quoteAware` へ寄せ、**拡張内にバインディング構文の素の区切り走査を 0 件**にした。`core/parser/quoteAware.ts` の JSDoc に、**この構文で区切りになる文字の全数**（`; : # | , ( )` が引用符の影響を受ける／`. * $ @ ...` と修飾子リストの `,` は受けない、それぞれ理由付き。`@wcstack/state` の `define.ts` と manifest と突き合わせ済み）と、対象外と判定した走査の一覧（`parseBindingExpression` 後の `property` に対する `#`・JS ソースの実引数分割・マスク済み鏡像に対する走査・JSON 字句解析・型ユニオンの `|`）を残した。
- **左辺と右辺を分ける `:` を引用符対応にした** — 入力（左辺）フィルタの引数に `:` があると左辺が `value|defaults('` で切れ、引数が消えて `wcs/filter-arity`（「引数 0 個」）を**誤報**していた（`value|defaults(':'): name` / `value|truncate(3,':'): name`）。パスも取り違えるので `wcs/binding-path-missing` まで巻き添えになる。走査は `core/parser/quoteAware.ts` に 1 本だけ置き、契約検査（`bindingValidator` / `namedStateValidator`）・補完文脈（`bindingContext`）・配線レンズ（`wiringLens`）・位置付きパーサの全消費者が同じものを使う（拡張内に素の `indexOf(':')` による左右分割は 1 つも残っていない）。
- **フィルタ引数の区切り `,` を引用符対応にし、空引数の扱いをランタイムに合わせた** — 素の `split(',')` + 空引数の一括除去だったため、`items|join(', ')`（要件 B1 の代表例）・`join(',')` / `join('a,b')` / `defaults('a,b')` が「引数 2 個」に、`defaults(,)` が「引数 0 個」に数えられ、**正しい式に error 重大度の `wcs/filter-arity` を誤報**していた。`validateBindings` は `wcs-validate` CLI にも載るので、そのままでは正しいページで CI が exit 1 になる。ランタイムの規則（引用符の外の `,` だけで区切る／落とすのは**末尾の空引数だけ**で先頭・中間は位置を保つ）に揃えた。
- **フィルタの区切り `|` と引数の終端 `)` も正本と同値にした** — `|` は括弧深度ではなく引用符で判定する（`join('(')|upper` で後続フィルタを見失っていた）。引数の終端はランタイムと同じく**最後の** `)`（`[^)]*` だと `join('a)b','x')` の 2 個目の引数ごと消えて arity 超過を見逃す）。mustache / コメントバインディング側の `|` 分割も同様で、`{{ items|join('|') }}` の後片を未知フィルタと誤報していた。
- **宣言キーの旧名の走査を宣言側の正本に寄せた** — 正規表現ベースだったため文字列リテラルの中（`{ msg: "see $streams: docs" }`）で誤検出し、引用符付きキー（`"$streams": { … }`）を取りこぼしていた。宣言が静的に読めない形（class 構文の state — ボリューム（`mount=`）の通常形）では従来の正規表現へフォールバックして info を出す（class フィールドの `$streams = …` も見る）。フォールバック経路は誤検出しうるので `wcs/declaration-alias`（error）へは昇格させない。
- **旧名の宣言キーの「読み出し」を宣言側と分けた** — 文言（「3.x の間は動きます」→「読み出しは動かないので正式名を読むこと」）に加え、code と severity も分けた（上記 `wcs/declaration-alias-read`）。
- **同じフィルタを 2 回書いたとき、mustache の報告範囲が 2 件とも 1 個目を指していた**（`{{ name | uc | uc }}`）。
- **`wcs/on-prefixed-member` の提案文が修飾子を落としていた** — `once#ro:` に対して `.once#ro:` と言う。また、正本パーサが `wcs/binding-syntax` で落とす形（`..once:` / `.:`）に `wcs/tag-member-unknown` を重ねない。
- **旧名のフィルタの hover が「旧名である」ことを言わなかった** — 正式名の説明を出すだけだった。

### ドキュメント

- README の例と診断表に残っていた旧名（`count|uc` / `$streams` / `$updatedCallback`）を正式名に揃えた（旧名の説明が目的の `wcs/name-alias` の行は除く）。補完候補の例と組み込みフィルタ数（48）も正本に合わせた。

## 1.18.0 — 2026-09-22

`@wcstack/state` 3.2.0 の dist を同梱。3.2（名前の正典化）に追随する。

### 検証

- **`wcs/name-alias`（新設、info）** — `@wcstack/state` 3.2 で正式名を改めた旧名に付く。フィルタ（`uc` → `upper` など）、依存 API（`this.$trackDependency(` → `$dependOn`）、宣言キー（`$streams` → `$stream`、`$updatedCallback` → `$renderedCallback`）が対象で、正式名を提案する。旧名は 3.x の間は動くので info（`--strict` でも落ちない）。
- **正式名を旧名と同じに解析する** — 旧名のフィルタは正式名の引数個数・型で検査する。`$dependOn` / `$untracked` は依存の読みの解析と `**` の拒否に、`$stream` は値プロパティの実体化・`this` の型・配線レンズに、`$renderedCallback` は updated-callback-unbound の検査に、それぞれ旧名と同じに入る。補完は正式名だけを出す。mustache のフィルタの報告範囲が `|` の後の空白から始まっていた癖も直した。

## 1.17.0 — 2026-09-22

`@wcstack/state` 3.1.0 の dist を同梱。3.1（明示のプロパティ形・ボリュームの注入口）に追随する。

### 検証

- **`wcs/on-prefixed-member`（新設、warning）** — 組み込みタグのメンバーのうち名前が `on` で始まるもの（`<wcs-timer>` などの入力 `once`）を先頭ドット無しで束縛した形。ランタイムはイベント束縛にして "ce" イベントを待ち、値は届かない。`.once:` と書くよう提案する（3.x 計画 D36）。
- **明示のプロパティ形 `.name:` を契約検査で照合する** — ドットを外した名前でメンバーを引く。未知の名前は `wcs/tag-member-unknown`、ドットの後の名前空間の語は正本パーサの `wcs/binding-syntax` に任せる。

## 1.16.0 — 2026-09-22

`@wcstack/state` 3.0.0 の dist を同梱。3.0 の文法の厳格化に追随する（1.15.0 の後の 2.5 / 2.6 の変更も、この版で初めて拡張に届く）。

### 型

- **プリアンブルに `$eq` / `$eqPath` / `$eqIndex`（`@wcstack/state` 2.6.0 の鍵付き選択）** — インラインスクリプトの `this.$eqPath(…)` が型エラーにならなくなった（1.15.0 は宣言より前の版）。

### 検証

- **`wcs/binding-syntax`（新設、error）** — ランタイムの正本パーサが `[wcs/binding-syntax]` で拒否する書き方を、同じ判定で報告する: フィルタ引数の閉じていない引用符／2 つ目の `#`（`value#ro#wo` — `value#ro,wo` と書く）／`else:` の後ろの値／`for`・`if`・`elseif`・`else`・`...` の左辺の修飾子やフィルタ／空のフィルタ（`x|`・`x||y`）。属性と mustache の両方。判定は `@wcstack/state/parser` に委ね、ここでは複製しない（`service/bindingSyntaxValidator.ts`）。

### 修正

- **式の区切りをランタイムと同じにした** — 位置付きパーサ（参照インデックス・配線レンズ）は `;` を無条件に区切っていたが、ランタイムは 3.0 から引用符の中の `;` を区切らない（`join(';')`）。正本が公開する `splitBindTexts` をそのまま使う。
- **`{{ count | }}` のような空のフィルタが参照インデックスの problems に載らなくなっていた** — `@wcstack/state` がフィルタ関数の解決を束縛計画の段へ移した（D16）ことで、空の名前がパースを通っていた。正本が空のフィルタを文法の誤りとして拒否するようになり、元に戻った（CI の wcs-validate の失敗の原因）。

## 1.15.0 — 2026-09-15

`@wcstack/state` 2.4.0 の dist を同梱。

### 検証

- **`$scan` 宣言の静的検証（新設）** — `@wcstack/state` の `$scan`（時間軸方向の累積・`docs/state-scan-design.md`）に追随する。code はランタイムと同じ語彙で 3 つ。

  - **`wcs/scan-declaration-invalid`**（error） — 出力名が平坦でない（`.` / `*` / `$` 始まり）・`Object.prototype` の継承名・getter / setter や `$streams` 名との衝突／エントリがオブジェクトでない／`from` と `on` が 0 本か 2 本／`initial` の欠落・`fold` の欠落や非関数リテラル／`on` が `$eventTokens` に無い／出力名が空・同名のメソッドと衝突／`from`・`on` が空でない文字列でない・`resetOn` に文字列でない要素／`from`・`resetOn` のパスの形（`$` 始まり・`@`・空セグメント・`Object.prototype` の継承名）／`from` が自分の出力を読む／`resetOn` の `*`・自分の `from` かその配下・scan 出力の読み／scan 同士が `from` の根を辿って循環する／`$scan` の値やエントリが配列リテラル／`from` が getter の無い setter（その配下を含む。`resetOn` の setter は引き金として通す）／ボリューム（`mount=`）の `$scan`（マウントされたコンポーネント（`bind-component`）の `$scan` は warning。どちらも中身は検証しない）
  - **`wcs/scan-source-computed`**（error） — `from`・`resetOn` が getter（その配下を含む）／`from` が `$recursion` の `**` getter の展開形（`nodes.*.total`・その値の内側）
  - **`wcs/scan-path-missing`**（warning） — `from`・`resetOn` のパスが状態定義に無い（`wcs/watch-path-missing` と同じ severity。`$recursion` の展開形は `$watch` と同じく宣言済みとみなす）

  `from`・`resetOn` の `**` はランタイムと同じく `wcs/recursion-unsupported`（error）で報告する。識別子参照・計算キー・spread で中身が読めないエントリと、配列リテラルでない `$eventTokens` では断定しない。stream との前進ループ（`wcs/scan-feedback-loop`）は getter が何を読むかという依存グラフが要るので runtime 専用。ワイルドカード段数の上限（128）は `$watch` と同じく静的には見ない。

- **`$scan` の出力を候補パスとして実体化** — `$streams` の値プロパティと同じ規則で、`initial` のリテラルから子パスも展開する（`for: feed.items` が `wcs/binding-path-missing` にならない）。明示宣言された同名プロパティが優先する。`$eventTokens` と同じ名前の出力と `$streams` の値も実体化する（トークン名はパスではないが、同名の候補とみなして子パスを展開せず、`for: message.items` に偽の `wcs/binding-path-missing` を出していた。`$streams` の値にも以前からあった穴）

- **プリアンブル** — `defineState` の宣言に `$scan?:` を追加（`fold` の引数に文脈型を与える）。`fold` は `this: void` で型付けする（ランタイムは `this` 無しで呼ぶので、メソッド形の `fold` で `this` を読むと型エラーになる）。getter やメソッドの `this` から `$scan` の出力と `$streams` の値を読めるようにした（型は `any`。`$streams` の値を `this` から読むと型エラーになっていた既存の穴も同時に塞ぐ。同名のプロパティを明示的に事前宣言していれば、その型を保つ）

- **`bind-component` の判定を属性名で行う** — `$scan` と `$recursion` の検証が、`<wcs-state>` の開始タグ全体に対する正規表現で `bind-component` を探していたため、属性値の中の文字列（`data-note="no bind-component here"`）でもルートの state をマウント扱いにし、warning を出して中身の検証を飛ばしていた。開始タグの属性を先頭から読んだ属性名で判定する

## 1.14.0 — 2026-09-12

`@wcstack/state` 2.3.0 の dist を同梱。

### 検証

- **`$recursion` 宣言と `**` の静的検証（新設）** — ランタイムと同じ code 語彙で、パス文字列と宣言だけで決まるものを先に出す。データを見ないと決まらない共有配列・循環・深さ超過（`wcs/recursion-shared-list` / `-cycle` / `-depth-exceeded`）と、評価時の呼び出し文脈で決まる `wcs/recursion-context` は runtime 専用で、静的側は出さない。code ごとの最終的な判定範囲は次のとおり。

  - **`wcs/recursion-declaration-invalid`**（error） — `$recursion` の値がオブジェクトでない（関数・配列リテラルを含む）／アンカーが 1 本でない／アンカー・反復サブパスの形が不正（`.*` で終わらない・空セグメント・途中の `*`・`**`・`$` 始まり・`#` セグメント・**途中の添字セグメント**）／反復サブパスが文字列でないと断定できる（数値・真偽値・null・配列・オブジェクト・関数）。`**` を含むキーの宣言も同じ code —— setter・getter でない・ノード自身を名指す `get "nodes.**"`・接尾辞が構造そのもの（`get "nodes.**.children"()` / `.children.*` / `.children.length` / 多段なら `.branch`。添字綴り `nodes.**.children.0` も畳んでから見る）・同じ具体パス族へ展開する 2 本の getter・`**` getter の展開形と同名の具体 getter / データプロパティ（`get "nodes.*.children.*.total"()`）。ボリューム（`mount=`）の `$recursion` / `**` getter も同 code の error（ランタイムは接ぎ木前に throw）、マウントされたコンポーネント（`bind-component`）のそれは同 code の warning（ランタイムは `wcs/mount-dollar-declaration` で警告して捨てる）
  - **`wcs/recursion-unsupported`**（error） — `**` を解釈しない消費者に `**` が渡った: `data-wcs` / mustache / `$watch` のキー / `$listKeys` のキー / `$resolve` / `$postUpdate` / `$trackDependency` / 代入（複合代入・`++` / `--` 含む）。宣言が無いのに `**` を使った場合も同じ（ただし `**` getter のキーだけは warning — ランタイムは宣言の無い `**` getter を黙って無視するので落ちない）。代入の走査は文字列・テンプレートリテラルの中身を見ない
  - **`wcs/recursion-anchor`**（error） — 宣言と合わない `**`（綴り違い・2 つ目の `**`）と、`**` の後ろが整形されていない形（空セグメント `nodes.**.` / `nodes.**..x`、`**` 直後の素の `*` `nodes.**.*`）。getter キーと `$getAll` / `$setAll` のパス引数の両方で見る（ランタイムの `splitRecursivePath` と同じ判定）
  - **`wcs/recursion-getall-form`** / **`wcs/recursion-setall-form`**（error） — `**` に対して定義できない添字・値の形。`$getAll` は非空の接頭辞と配列でないリテラルの添字（`undefined` は束縛形なので黙る）、`$setAll` は非空の接頭辞・添字省略・mapper・`{ spread: true }`
  - **`wcs/recursion-structural-write`**（error） — 再帰 `$setAll` がノード自身・子リスト・子ノード・子リストの `length`・多段の反復サブパスなら子リストへ至る途中のオブジェクトを名指す。接尾辞は添字を畳んでから見るので、`nodes.**.children.0` は子ノード、`nodes.**.children.0.children` と `nodes.**.children.length` はリスト（とその length）として報告する
  - **`wcs/recursion-readonly`**（error） — 再帰 getter とその展開形（添字綴り `nodes.1.total` / `nodes.*.children.0.total` を含む）、およびその値の内側への書き込み: `$setAll` / 値付き `$resolve` / `this["…"] = …`（複合代入・`++` / `--` 含む）。反復語ぶんずれた形（`nodes.**.children.*.total.x` と `get "nodes.**.total"()`）も接尾辞の `.` 境界ごとに族を照合して報告する（ランタイムも列挙より前に同じ判定で落とす）

- **パスの存在検査が `$recursion` の展開形を認める** — `nodes.*.children.*.children.*.total` のような具体パスは、反復語を剥がして深さ 0 の形へ畳んでから候補集合に当てる（ランタイムの `checkDeclaredPath` と同じ規則）。接尾辞に反復語を含む `**` getter（`get "nodes.**.children.*.total"()`）の展開形も、オブジェクトを返す `**` getter の値の内側（`nodes.*.stats.count`）も存在扱いで、`**` getter の下は「評価しないと分からない」として黙る。宣言だけから確定する構造パス（`nodes` / `nodes.*.children` / …）も候補になる。`**` を含む getter のキーは候補に載るが補完には出さない

- **既存 code の境界** — `wcs/index-arity` は `**` を含むパスを判定しない（固定本数の `*` ではないため。形の判定は上の 2 code が担う）。`wcs/getter-cycle` は再帰 getter を「文字列上の自己参照」という理由では循環扱いしない —— 深さが進む読み（`nodes.**.total` の中の `nodes.**.children.*.total`）は辺にならず、深さ差 0 の辺だけが循環になる

- **宣言を静的に読めない形では断定しない** — 識別子参照（`$recursion: REC` / `{ "nodes.*": REPEAT }`）・spread（`{ ...REC }` / `export default { ...tree, … }`）・計算キー（`{ ["nodes.*"]: … }`）・class 構文・`${}` 付きテンプレートのときは、宣言も `**` の使い方も報告しない（ランタイムは正当に動く）。「未宣言」と報告するのは `export default { … }` のオブジェクトリテラルが読めて、トップレベルに spread が無く、そこに `$recursion` が無いときだけ。`${}` の無いテンプレートリテラルは綴りが確定するので、宣言の値でも API のパス引数でも文字列として読む

- **`${}` の無いテンプレートリテラルを API のパス引数として読む** — `` $getAll(`items.*.price`, [0]) `` のようなバッククォート綴りのパスは、これまで `wcs/index-arity` ほかの判定対象外だった（宣言の値側だけが受理していた）。綴りが確定するので文字列リテラルと同じに扱う（`${}` 付きは従来どおり黙る）

- **preamble** — `$recursion?: Record<string, string>` と、`**` を含むキーの読みを許す索引シグネチャ（`@wcstack/state` の `defineState` が公開する型面と同じ形）

## 1.13.0 — 2026-09-08

`@wcstack/state` 2.2.0 の dist を同梱。

### 検証

- **`wcs/getter-untracked-read`（warning・新設）** — getter の中の `this.form.name` を報告する。追跡されるのは `form` だけなので、`form.name` が書き換わってもその getter は再評価されない（`@wcstack/state` README「依存追跡の境界」規則 1。症状は「値が更新されない・エラーは出ない」で、ランタイムは素のプロパティアクセスと区別できない）。提案は `this["form.name"]`。報告するのは、ルートがオブジェクトリテラル初期値の宣言済みパスで、かつドキュメントのどこかに `form.name` への**入れ子書き込みの証拠**（`value:` / `checked:` / `radio:` / `checkbox:` バインド、spread、組み込み wcs-* タグの出力プロパティ、スクリプトの `this["form.name"] = …` / `$setAll` / 値付き `$resolve`、`mount=` ボリューム）があるときだけ。router の `typedParams: params` や `$streams` の fold のようにルートが丸ごと置換されるだけの設計では黙る。配列ルート（`this.items[0].name`）は `items` の依存で足りるので対象外。`this.form.validate()` のようなルートのメソッド呼び出し、setter・メソッド・`$watch` ハンドラの中、`$untrackDependency` の中、入れ子 `function` の中、代入の左辺（`wcs/nested-assign` の担当）も報告しない
- **`wcs/getter-cycle` の読み取り収集を正規表現から AST（acorn）に置き換えた。** 分割代入（`const { b } = this`）・`this` エイリアス（`const self = this`）・`$trackDependency("b")` 経由の循環を検出するようになり、`$untrackDependency` の中・入れ子 `function` の `this`・単純代入の左辺・setter の中の読みは辺にしなくなった（ランタイムが依存に登録しない読み）。複合代入・増減（`++this.a`）は get → set の順に動くので読みとして辺になる。エイリアスは関数スコープ単位で解き（引数や再代入が影にする・クロージャ越しの通常 `function` でも生きる）、曖昧なら辺にしない。get/set ペアは get 側の名前にだけ報告する。診断コード・severity・文言は不変
- getter 本体は 1 本ずつパースするので、編集中に壊れている getter があっても他の getter の診断は出続ける。パースできない本体は「断定できない」として黙る（構文エラー自体は TypeScript 側が報告する）

### 内部

- validator core に acorn を同梱（esbuild で inline。`typescript` は `@wcstack/lint` の `cli.cjs` に同梱できないため — 依存ゼロの単一ファイル契約）。`cli.cjs` は 254 KB → 467 KB。runtime dependencies は不変

## 1.12.0 — 2026-09-06

`@wcstack/state` 2.1.1 の dist を同梱。

### 補完・検証

- 初期値が `[]` のリストの**行の形**を、行を足す / 置き換える代入式の行リテラルから読むようになった（[#239](https://github.com/wcstack/wcstack/issues/239)）。`this.items = this.items.concat({ id, kind: "general" })` / `.toSpliced(i, n, { … })` / `.with(i, { … })` / `[...this.items, { … }]` の行リテラルにあるフィールドが `items.*.<field>` の候補になり、`for` 行内の `.kind` が `wcs/binding-path-missing` にならない。対象は既に配列と分かっているパスだけで、明示的な初期値・`$listKeys` の候補は上書きしない。変数で渡した行（`concat(row)`）は読めないので、その場合は従来どおり `stateSchema` を使う。

## 1.11.0 — Initial Marketplace release

`@wcstack/state` **v2** 対応の初公開版。以下は本版に含まれる機能の全量。見出しと診断コードの並びは README と同じ順（README とこの節を突き合わせれば差分が見える）。

### インラインスクリプトの型サポート

- `<wcs-state>` 内 `<script type="module">` を `defineState()` で包み、`this` にドットパス型（`this["users.*.age"]` → `number`）を与える。import 不要
- preamble はランタイム API を型で持つ: `$getAll(path, indexes?)` / `$setAll` / `$resolve`、`$command.<name>`、`$streamStatus.<name>` / `$streamError.<name>`、`$watch` ハンドラと `$listKeys` キー関数の文脈型（`noImplicitAny` 下で偽エラーにならない）
- `wcs-tsc` モード（`@wcstack/typescript` が同梱）— Language Plugin を `LanguagePlugin<URI | string>` に一般化し、全 `<wcs-state>` ブロックを 1 本の仮想 TS に合成してプロジェクト単位で型検査する。`stripWcsImport` は CDN URL 指定（`https://esm.run/@wcstack/state`・jsDelivr の `@version/+esm`）も剥がす

### 補完

- プロパティ名（`textContent` / `class.` / `style.` / `attr.` / イベント / `for` / `if` / `...` / `radio` / `checkbox` / `command.` / `eventToken.`）、state パス、修飾子（`#` の後に `prevent` / `stop` / `ro`）、フィルタ 46 種、prop 側 input フィルタ（`value|int`）
- 文脈絞り込み: `for:` は配列パスのみ、`onclick:` はメソッドと `$command.<name>`、`command.<method>:` は `$command.<name>` のみ、`eventToken.<prop>:` は `$eventTokens` の宣言名のみ
- `<template for>` 内の省略パス（`.name`）を生成。外では省略パス・パターンパスを候補から除外
- パス候補の導出: 入れ子配列への再帰（`a.*.b.*.c`）、`$streams` エントリの値化＋`$streamStatus.*` / `$streamError.*`、`$listKeys` 宣言による空配列リストの実体化（`<listPath>` / `.*` / `.length` / 文字列キーなら `.*.<field>`）
- mustache `{{ }}` / コメントバインド `<!--@@:-->` でも同じ補完。text チャネルはランタイムと同じ `parseBindTextForEmbeddedNode` 経路（`;` 無分割）
- `wcs.html-data.json`（HTML custom data）を同梱 — 全 `wcs-*` タグ名・属性の補完と、契約（bindable / input / `command.*`）の hover。`<wcs-state>` の無い HTML でも動く。他エディタは `html.customData` から同ファイルを参照できる。生成は `npm run emit:builtin-tags`、鮮度は CI ゲート

### hover / 定義へ移動 / 参照の検索 / インレイヒント

- 位置情報付き参照インデックス（`core/index/referenceIndex`）への 4 つのクエリ（`core/navigation/wiringLens` + `wcs-navigation` Volar プラグイン）
- hover: 種別・推定型・所属 state・宣言行。`for` 省略パスは展開後。フィルタはシグネチャと型変換、修飾子は意味説明。解決不能なパスには出さない（`src` 外部 state だけ「外部定義」と明示）
- 定義へ移動: 第 1 セグメントへフォールバック。`$command.<name>` → `$commandTokens`、`$streamStatus.*` / `$streamError.*` → `$streams`、event-token → `$eventTokens`、`src` 外部 state → `<wcs-state src>` タグ
- 参照の検索: 双方向。省略形は展開後パスで統合。`$1`〜`$9` は for テンプレート単位でスコープ
- インレイ: 省略パスの展開後、フィルタ鎖の結果型、spread の展開規模（組み込み `wcs-*` のみ）
- hover の言語は `wcstack.messageLanguage` に従う

### 診断（コード付き・IDE と CLI で同一の code / range・メッセージは ja / en）

severity の方針: error = ランタイムが raise するか配線が成立しない、warning = 動くが黙って間違う、info = 助言。

- バインディング式: `wcs/binding-path-missing`（warning）・`wcs/path-nonexistent`（error・stateSchema 宣言時）・`wcs/path-type-mismatch`（error）・`wcs/binding-type-expectation`（`for:` 非配列は error、`if:` / `class.` 非 boolean と `attr.` / `style.` 非 string は warning）・`wcs/filter-unknown`（warning）・`wcs/filter-arity`（error）・`wcs/filter-arg-type`（warning）・`wcs/filter-input-type`（warning）・`wcs/token-undeclared`（warning）・`wcs/token-misconfigured`（warning）・`wcs/template-syntax`（構造ディレクティブの併記と spread のフィルタ/ターゲット違反は error、`<template for>` 外のパターン/省略パスと数値解決パスとイベントハンドラへのフィルタは warning、`{{ }}` の FOUC と `<!--@@:-->` 可視化は info）・`wcs/wildcard-rank`（warning）・`wcs/index-arity`（warning）・`wcs/aria-attr-unknown`（warning・WAI-ARIA 1.2 全項目＋1.3 先行分・編集距離 2 の候補提示）
- 組み込み `wcs-*` タグ契約: `wcs/tag-member-unknown`（warning）・`wcs/spread-no-bindable`（error）・`wcs/trigger-seeded-truthy`（warning）・`wcs/storage-seed-clobber`（warning）
- `<wcs-state>` スクリプト: `wcs/nested-assign`（**error**・`+=` / `++` / 式添字チェーンも検出・識別子添字は `a.<i>.b` で提示）・`wcs/array-mutation`（**error**・破壊的メソッド 9 種・非破壊代替を提示）・`wcs/array-index-assign`（**error**・複合代入 15 種・`++` `--`・bracket ルート形・式添字・`this["items.0"]` と `with()` を提示。ドットアクセス混在チェーンは `nested-assign` の担当で二重報告なし）・`wcs/getter-cycle`（warning）・`wcs/updated-callback-unbound`（warning）・`wcs/watch-declaration-invalid`（error）・`wcs/watch-path-missing`（warning・候補ゼロのスクリプトでは照合しない）・`wcs/type-annotation`（warning・JSDoc `@type` と初期値の整合、union 対応）
- ページ設定: `wcs/script-order`（warning）・`wcs/base-href-missing`（warning）・`wcs/signals-dual-entry`（error）
- v2 移行: `wcs/named-state-deprecated`（**error** — 名前付き State `<wcs-state name>` / `path@name` / `{{ path@name }}` は v2 で撤去。`<wcs-state mount="x">` と接頭辞付きパス `x.path` を案内）・`wcs/mount-path-invalid`（error — runtime の `validateVolumeMountPath` と同条件・同文言）
- sidecar: `wcs/manifest-*` 12 種と `wcs/drift-*` 2 種（`manifest-namespace-version` は warning、`manifest-override` は info、他は error）。`wcs/manifest-state-collision` は同名 state の `stateSchema` が複数 application manifest に宣言された場合（勝者なし）
- 予約のみ（未発行）: `wcs/path-readonly` / `wcs/path-reserved-name` / `wcs/path-dynamic-unknown`

解析の堅牢性（偽陽性を消すために入っているもの）: コメント・文字列・テンプレートリテラルの中身を潰した鏡像に対する走査、getter / setter 本体のスキップと `set "ws.message"(v)` 形式の認識、引用符付きメソッド短縮記法 `"items.*.price"(cur, prev, i) {}` の認識、`<script type>` の ASCII case-insensitive 判定、入れ子 `<template>` の深度カウント、単独省略パス `.` の `<forPath>.*` 展開、トップレベル `$` 予約キーの候補除外、言語サーバー常駐時のパーサキャッシュ解放

### sidecar manifest / `stateSchema` / CLI

- `wcstack.manifest.json` を JSON-Schema サブセットで検査（envelope / `kind` / 越境参照 / 同名衝突 / override 後勝ち禁止 / live `wcBindable` との drift）。sidecar は tooling-only でランタイムに影響しない
- application manifest の `stateSchema` を消費: HTML から最も近い `wcstack.manifest.json` を自動発見（1 つ・合成なし）。宣言された state の未存在パスは error に昇格。存在判定は `resolveSchemaPath` の三値（素の `{}` の下は沈黙）、script 由来のメソッド / getter / `$listKeys` は schema に無くても存在扱い
- `wcs-validate` CLI（`@wcstack/lint` として npm 配布・同一バンドル）: `--attr=` / `--state-tag=` / `--lang=ja|en` / `--errors-only`（別名 `--quiet`）/ `--strict`（warning でも exit 1。severity は不変）。exit code は `0` / `1`（error、`--strict` なら warning も）/ `2`（usage・読み取り失敗）。`*.manifest.json` 引数は sidecar として検査
- IDE / CLI の非対称は 1 点のみ: `<wcs-state src>` の外部 state は CLI だけが解決する

### 設定

- `wcstack.bindAttributeName`（既定 `data-wcs`）・`wcstack.stateTagName`（既定 `wcs-state`）・`wcstack.messageLanguage`（`auto` / `ja` / `en`。診断と hover の言語。code / range は不変）

### パッケージング

- VS Code `^1.110.0`
- Marketplace メタデータ: `icon.png`（`assets/logo/wcstack-icon-black-512.png` の複製）と `galleryBanner`、`bugs.url` / `qna`（拡張専用 Issue Form `.github/ISSUE_TEMPLATE/vscode-wcs.yml` へ直リンク・ラベル `@wcstack/vscode-wcs` 自動付与）、`homepage` / `repository.directory`
- `vsce package` に `--baseContentUrl` / `--baseImagesUrl` を渡す（vsce は `repository.directory` を読まず、README の相対リンクをリポジトリルートへ書き換えるため）
