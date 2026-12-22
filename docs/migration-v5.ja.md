# 5.0 への準備（4.x から）

- **状態**: 下書き。5.0 はまだ出ていない。**5.0.0-rc.3 が npm の `next` にある**（2026-12-23 から。rc.1 は 2026-12-06。`npm install @wcstack/state@next`、または `https://esm.run/@wcstack/state@next/auto`）ので、ページを試せる。4.34 が予告するもの — 5.0 が変える既定、ページがそれに当たると分かる方法、変わる前と後で同じに動く書き方 — をまとめる。決定は [v5-direction-2026-11.md](./v5-direction-2026-11.md) の §8。「未確定」と書いた節は、まだ動くことがある。
- **English**: [migration-v5.md](./migration-v5.md)

5.0 は機能を足さず、エンジンも書き直さない。[誤りの目録](./mistake-catalogue.ja.md)が示す、作者がはまる既定を変える — いちばん普通に書いたページが、動くページになるように。罠をすでに避けて書いたページ（`#prevent`・`#init=element`・`$listKeys`）は、その変更の影響を受けない。

## 準備のしかた

1. **4.34 の全部入りの入口でページを動かす**（`@wcstack/state` か `/auto`）。コンソールを読む。5.0 で変わることをしたページには、それをしたときに 1 回、`[wcs/v5-migration]` が出る。文の最後が、この手引きの節の名前。`/core` のページは、後付けを入れると出る:

   ```js
   import { installFeatures } from "@wcstack/state/core";
   import v5Migration from "@wcstack/state/features/v5-migration";
   installFeatures([v5Migration]);
   ```

2. **lint を流す**（`npx @wcstack/lint`、または VS Code 拡張）。マークアップとスクリプトだけから読めるものは `wcs/v5-migration`（info）で報告され、罠をすでに名指している規則は、5.0 で変わると言う。
3. **どちらでも動く形に書く。** 下の節ごとに 1 つある。どれも 5.0 を待たない: 今の 4.x で正しい書き方である。

後付けはページの動きを何も変えず、core にも何も足さない（`core.min.js` は同じ大きさ）。5.0 で後付けごと無くなる: 名指して入れたページは、上げる前に外す（[v5-migration-removed](#v5-migration-removed)）。

後付けに見えないもの: 要素の束縛についての知らせ（保存値、`trigger`、handle、`attr.on*:`）は、ページの要素と、router や binder が後から渡した内容の要素を見る。`for:` や `if:` の中の要素は見ない。また、知らせるのは、ページが今日ちがう書き方をできるものだけ — それで外れる場合（getter が返す一覧、setter のあるパス）は、各節に書いてある。

## 変わること

| 5.0 の変更 | 実行時に知らせるとき | 節 |
|---|---|---|
| 行を `id` で合わせる | 代入される一覧に、行が持っていた id の別のオブジェクトを渡した | [rows-by-id](#rows-by-id) |
| 最初の同期は保存値が勝つ。保存の無いキーは種を残す | 最初の同期が `<wcs-storage>` を上書きした。最初の同期が種を `null` に置き換えた | [storage-first-sync](#storage-first-sync)、[storage-missing-key](#storage-missing-key) |
| `trigger` の最初の同期は要素が勝つ | 束ねた時点で真のスロットに束ねた `trigger:` | [trigger-first-sync](#trigger-first-sync) |
| `action` も `method` も無いフォームの `onsubmit:` は送信を止める | 何も止めなかったので、ブラウザがフォームを送った | [submit-default](#submit-default) |
| `$postUpdate` の `*` はすべての行 | `*` を含むパスで `$postUpdate` を呼んだ | [post-update-wildcard](#post-update-wildcard) |
| 数値の入力の双方向の `value:` は数値を書く | 数値の入力が、数値を文字列に書き換えた | [number-input](#number-input) |
| `javascript:` の URL と `attr.on*:` を拒む | 束ねた `href` / `src` が `javascript:` の URL を受け取った。`attr.on*:` を束ねた | [javascript-url](#javascript-url)、[attr-on](#attr-on) |
| handle を state のパスに束ねない | `semantics: "handle"` の出力をパスに束ねた | [handle-as-value](#handle-as-value) |
| `$errorCallback` があっても、束縛の失敗は `reportError()` に届く | `$errorCallback` のある state で束縛が失敗した | [error-callback](#error-callback) |
| カスタム要素が拒んだ束縛は、クラスがいつ届いても、その 1 本だけが失敗する | — | [binding-fails-alone](#binding-fails-alone) |
| `$behavior` の `sameValueGuard` と `enableDirectionalInitialSync` を外す | どちらかを `false` にした state | [behavior-removed](#behavior-removed) |
| 要素の入力に `undefined` を書く | `[wcs/input-undefined]`（4.17 から） | [undefined-input](#undefined-input) |
| `on*:` のハンドラは要素で聞く。委譲は書いたときだけ | `[wcs/delegated-current-target]`（ハンドラが throw したとき） | [event-delegation](#event-delegation) |
| router は basename を導かない | `[wcs/base-href-missing]` | [base-href](#base-href) |
| router の basename の内側へ POST するフォームは、サーバーへ送られる（4.35 から） | — | [post-form](#post-form) |
| `<wcs-storage>` のキーは `storage-key` だけ | `<wcs-storage>` に `key` を渡した | [storage-key](#storage-key) |
| `<wcs-ws>` と `<wcs-sse>` は、再接続の前の待ちを ±50% 揺らす | — | [reconnect-jitter](#reconnect-jitter) |
| 要素の入力を、`trigger:` と `radio:` より先に当てる。コマンドは、その前に書いた入力を持って呼ばれる | —（lint） | [inputs-before-commands](#inputs-before-commands) |
| `on…: $command.x` は引数なしで出す | —（lint） | [command-event-argument](#command-event-argument) |
| 投げたコマンドは、`emit()` の結果に reject した promise を残す | — | [command-completion](#command-completion) |
| 行・枝の中のカスタム要素は、接続された後に入力を受け取る | — | [input-after-connect](#input-after-connect) |
| `#sync=` を外す | —（lint） | [sync-removed](#sync-removed) |
| オブジェクトでない状態は、要素の初期化を失敗させる | 何を受け取ったかを言う `#56` | [state-object](#state-object) |
| サーバーでは、描画ごとに設定とレイアウトのファイルを持つ | — | [server-per-render](#server-per-render) |
| Node で走るパッケージは Node 22 以降を宣言する | npm（インストール時） | [node-22](#node-22) |
| 後付け `v5-migration` を外す | —（lint） | [v5-migration-removed](#v5-migration-removed) |

---

<a id="rows-by-id"></a>
## 行を `id` で合わせる

- **4.x**: 行は、その項目そのもの（参照）で見分ける。取り直した一覧は新しいオブジェクトなので、すべての行が作り直される: 束縛が書いていない行の状態 — 入力中の文字、フォーカス、開いた `<details>` — は消える。`$listKeys: { items: "id" }` は、*代入した*一覧の行を残す（新しいオブジェクトを古いものに混ぜる）。getter が返す一覧には効かない。
- **5.0**: 新しい一覧のどの項目も `id` を持つ plain なオブジェクトで、`id` の重複が無ければ、古い行と同じ `id` の項目はその行を引き継ぐ — DOM も、ページがそこに置いたものも。代入した一覧でも、getter の一覧でも。state に入るのは新しいオブジェクト。`id` の無い項目・重複する `id`・plain でない項目が 1 つでもある一覧は、今までどおり参照で合わせる（エラーにしない）。明示の `$listKeys` は今までどおり働く。この既定を外す書き方は作らない。
- **影響を受けるページ**: 行が作り直されることに頼るページ — `connectedCallback` でやり直す要素、行が入るときに走るアニメーション。新しい行にしたいときは、新しい `id` を与える。
- **知らせ**: 代入される一覧に、行が持っていた id の別のオブジェクトを渡したとき、`[wcs/v5-migration]`。getter が返す一覧には言わない: 4.x には書けるものが無い。
- **どちらでも動く形**: 一覧を代入する所に `$listKeys: { "<一覧>": "id" }`。getter が返す一覧には、この形が無い — getter への `$listKeys` は何もしない（`[wcs/list-keys-getter]`）: 行は 4.x では作り直され、5.0 では残る。getter が代入される一覧をそのまま渡しているだけなら（`get orders() { return this.fetched ?? []; }`）、その一覧にキーを付ける。

<a id="storage-first-sync"></a>
## 最初の同期は保存値が勝つ

- **4.x**: 双方向のメンバの最初の同期は、束縛が `#init=element` と言わないかぎり state が勝つ。`<wcs-storage>` は、ページが束ねられる時点で保存値を読み込み済み。そこへ state がパスの初期値を書き、要素がそれを保存値の上に保存する — 読み込みのたびに。lint が報告する（`wcs/storage-seed-clobber`、error）。
- **5.0**: `<wcs-storage>` の `value` の最初の同期は、要素が勝つ。要素が入力に `initial: "target"` を宣言し、state がそれを読む —— wc-bindable のプロトコルに提案したヒント（[wc-bindable-protocol#67](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/67)。[spec-proposal-initial-authority-and-command-conditions.md](./spec-proposal-initial-authority-and-command-conditions.md)）で、自作の要素も宣言できる。state に勝たせたい束縛は `#init=state` と書く。lint の `wcs/storage-seed-clobber` は、state か `@wcstack/storage` を 4.x に固定したページにだけ言う。
- **知らせ**（4.34）: 要素がパスの初期値と違う保存値を持っていたとき、`[wcs/v5-migration]` — ページを束ねるとき。パッケージがその後に読み込まれる要素については、要素が定義されたとき（state の束縛は定義を待つので、まだ何も書かれていない）。
- **どちらでも動く形**: `value#init=element: <パス>`。パスは `null` で始める。

<a id="storage-missing-key"></a>
## 保存の無いキーは種を残す

- **4.x**: `value#init=element` では、保存の無いキーは `null` を読み、最初の同期がその `null` をパスの初期値の上に置く: `cart: []` は `null` になり、`for: cart` は何も描かず、`this.cart.length` を読むコードは throw する。lint が報告する（`wcs/storage-init-seed`、warning）。
- **5.0**: 保存の無いキーは `undefined` を読み、種はそのまま残る。そのあと最初の同期が種を要素に書き、要素はそれを保存する（4.x の既定と同じ）。`remove()` と、ほかのタブでの削除も `undefined` を読む。書いた `null` は、次に読み込むまで `null` のまま。lint の `wcs/storage-init-seed` は、4.x に固定したページにだけ言う。
- **知らせ**（4.34）: 最初の同期が、`null` でない種の上に `null` を書いたとき、`[wcs/v5-migration]`。getter と setter の対のパス — いくつかの欄を 1 つの値として保存する、storage の README の書き方 — には言わない: `null` をどうするかは setter が決める。取り合わない setter（`if (v) { … }`）は、`null` が届かない 5.0 でも同じに動く。`null` で何かをする setter は見直す。
- **どちらでも動く形**: パスを `null` で始め、読む所で既定値を補う（`this.cart ?? []`）。

<a id="trigger-first-sync"></a>
## `trigger` の最初の同期は要素が勝つ

- **4.x**: 束ねた時点で真のスロットに束ねた `trigger:` は、最初の同期で書かれる: `<wcs-fetch>` は `manual` でも読み込みで要求を送り、`<wcs-storage manual>` は持っている値を保存する。lint が報告する（`wcs/trigger-seeded-truthy`、warning）。
- **5.0**: `trigger` の最初の同期は要素が勝つ。何も走らず、スロットは `false` になる。`trigger` を持つ wcstack の要素は、どれも上と同じヒント `initial: "target"` を宣言する。lint の `wcs/trigger-seeded-truthy` は、state かその要素のパッケージを 4.x に固定したページにだけ言う。
- **影響を受けるページ**: 読み込みで走らせるために、わざとスロットを `true` で始めるページ —— オブジェクトに `trigger: true` を入れて作る行も（ファイルごとの `<wcs-upload>` を、行を作るときに始める形）: 5.0 では始まらない。
- **知らせ**（4.34）: そのスロットが真のままページを束ねたとき、`[wcs/v5-migration]`。
- **どちらでも動く形**: スロットを `false` で始め、走らせたい所で `true` を書く（`$connectedCallback`、ハンドラ）。5.0 では、state が読み込まれた後に書いたパスは種ではないので、要素のパッケージがその後に届いても、実行は消えない。行は `trigger: false` で作り、新しい行の `trigger` を後から書く（`this["uploads.3.trigger"] = true`）。

<a id="submit-default"></a>
## `onsubmit:` は送信を止める

- **4.x**: `onsubmit:` はハンドラを走らせ、その後ブラウザがフォームを送る — 束縛が `#prevent` と言うか、ハンドラが `preventDefault()` を呼ばないかぎり。`action` の無いフォームはページ自身の URL へ送られる: ページが読み直されるか、router があれば欄 — パスワードも — が URL と履歴に載る。lint が報告する（`wcs/submit-without-prevent`、error）。
- **5.0**: `action` も `method` も無い `<form>` の `onsubmit:` は、送信を止める。どちらかを持つフォームは今までどおり送られる（`<form method="dialog">` はダイアログを閉じる）。そうしたフォームには `#prevent` が今までどおり効く。
- **影響を受けるページ**: どちらの属性も無く、ブラウザに送らせたいフォーム。`method="get"` か `action` を書く。
- **ボタンも数える**: 送信ボタンの `formaction` / `formmethod` は、フォームの属性と同じく送り先か送り方を書いている —— そうしたボタンで送ったフォームは送られる（4.34 の予告も、すでにそう数えていた）。
- **知らせ**: そうしたフォームが送られたとき、`[wcs/v5-migration]`。読み直されたページはコンソールを失うので、同じタブの次の読み込みでも言う。
- **どちらでも動く形**: `onsubmit#prevent:`。

<a id="post-update-wildcard"></a>
## `$postUpdate` の `*` はすべての行

- **4.x**: `$postUpdate("rows.*.label")` の `*` は、getter と同じく、呼んだ側のいる行。行のハンドラから呼べばその行だけが更新され、行の外から呼ぶと何も更新されず、何も言わない。
- **5.0**: `*` はすべての行。添字と `*` が混ざるパス（`rows.3.cells.*.text`）は、`*` の段だけがすべての行になる。
- **知らせ**: `*` を含むパスで `$postUpdate` を呼んだとき、`[wcs/v5-migration]`。lint はリテラルのものを報告する（`wcs/v5-migration`）。
- **どちらでも動く形**: 1 行だけなら添字を書く: `` this.$postUpdate(`rows.${index}.label`) ``。その行のハンドラからなら、行からの相対パスでもよい: `this.$postUpdate(".label")`（4.22 から。4.x でも 5.0 でも呼んだ行）。すべての行なら一覧を名指す: `this.$postUpdate("rows")`。

<a id="number-input"></a>
## 数値の入力は数値を書く

- **4.x**: 要素の `value` は文字列なので、`<input type="number">` の双方向の `value:` は、最初の入力で state の数値を文字列に変える: `count + 1` は `"51"` になり、足し算は連結になる。lint は、パスが数値だと分かる所で報告する（`wcs/number-written-as-string`、warning）。
- **5.0**: `<input type="number">` の双方向の `value:` は数値を書き、数値を持たない間（空欄、まだ数でない文字）は `null` を書く。入力フィルタはその数値を受け取る。書いた値を表示している欄には書き直さない（打っている途中の `1.0` は `1.0` のまま）。ほかの部品 —— 文字の入力・range・`<select>` —— は今までどおり文字列を書く。
- **影響を受けるページ**: 文字列として読むページ（`value.length`、パターンの検査）。読み込んだ文字列と比べるページ（`original.price` が文字列の `draft.price !== original.price` は、変えて戻した欄も違うと判定する —— 例の router-admin は文字として比べるようにした）。
- **知らせ**: 数値の入力が数値を文字列に書き換えたとき、`[wcs/v5-migration]`。
- **どちらでも動く形**: `valueAsNumber: <パス>`、または入力の側のフィルタ（`value|number: <パス>`）。

<a id="javascript-url"></a>
## `javascript:` の URL を拒む

- **4.x**: `href:` と `src:` は、パスが持つものをそのまま書く。利用者が決められる値から来た `javascript:` の URL は、CSP が止めなければスクリプトの注入になる。
- **5.0**: 束縛は、`href` と `src` に `javascript:` の URL を書かない —— プロパティでも、`attr.` でも、その名前のカスタム要素の入力でも。ブラウザの URL の読み方で読む（大文字小文字、先頭の空白と制御文字、途中のタブと改行）。値は `undefined` と同じに扱い（ネイティブ要素のプロパティは持っている値を残し、カスタム要素が宣言した入力は要素が始めに持っていたものに戻り、`attr.` は属性を外す）、拒んだことを書いた束縛ごとに 1 回報告する（`reportError()` に `[wcs/javascript-url]`）。全部入りの入口が入れる後付け `script-guard` の仕事で、`/core` のページは `@wcstack/state/features/script-guard` を入れる。入れなければ 4.x のとおり書く。
- **知らせ**: 束ねた `href` / `src` がそれを持ったとき、`[wcs/v5-migration]`。
- **どちらでも動く形**: イベントを束ねる（`onclick:` に state のメソッド）。または本物の URL を渡す。

<a id="attr-on"></a>
## `attr.on*:` を拒む

- **4.x**: `attr.onclick: code` はハンドラを文字列で書き、ブラウザがそれをコードとして実行する。
- **5.0**: `attr.on*:` は、束縛を計画するときに拒まれる。ページの初期化が失敗する（`[wcs/template-syntax]`）。`for:` / `if:` の中でも同じ。同じ後付け `script-guard` の仕事。
- **知らせ**: ページの要素がそれを束ねていたら `[wcs/v5-migration]`。lint はすべてを報告する（`wcs/v5-migration`。5.0 の lint は `wcs/template-syntax` の error）。
- **どちらでも動く形**: `onclick:` に state のメソッド。

<a id="handle-as-value"></a>
## handle を state のパスに束ねない

- **4.x**: `semantics: "handle"` と宣言された出力（生きた `MediaStream` など）を、パスに束ねられる。動くが、スナップショットも DevTools も SSR も運べない。lint が報告する（`wcs/handle-bound-as-value`、warning）。
- **5.0**: そうした出力をパスに束ねるのを拒む（`#55`、`[wcs/handle-bound-as-value]`）: その束縛が失敗して報告され、ページの残りは束ねられる（[binding-fails-alone](#binding-fails-alone)）。スプレッドはその出力を除く。`eventToken.<出力>:` では、4.x と同じく受け取れる。入力でもある出力は、入力として束ねる。lint の `wcs/handle-bound-as-value` は error になる。
- **影響を受けるページ**: それを束ねるページと、スプレッドが state に入れた handle（`cam.streamReady`）を読むページ。
- **知らせ**: ページの要素がそれを束ねていたら `[wcs/v5-migration]`（スプレッドには言わない）。lint の warning。
- **どちらでも動く形**: handle を、使う要素に渡す。パッケージの README に形がある（`<wcs-camera>` → `<video>`・`<wcs-recorder>`）: `eventToken.streamReady:` で受け、`$on` のハンドラからストリームを引数にコマンドを出す。

<a id="error-callback"></a>
## 束縛の失敗は `reportError()` にも届く

- **4.x**: 束縛の失敗は `reportError()` — `window.onerror`、`error` のリスナー、コンソール — に渡る。ただし state に `$errorCallback` があると、コールバックだけが受け取る。
- **5.0**: 失敗は、コールバックにも `reportError()` にも届く。
- **影響を受けるページ**: コールバックの中で `reportError(error)` を呼んでいるページは、2 回報告する。コールバックを静かな boundary として使っていたページは、失敗が聞こえるようになる: エラーの報告係や、ページの捕まえられないエラーを 0 件に保つテストが、その失敗を見る（例の street-reports の boundary のテストは、5.0 からそれを期待する）。
- **知らせ**: `$errorCallback` のある state で束縛が失敗したとき、`[wcs/v5-migration]`。
- **どちらでも動く形**: 今はコールバックの中で `reportError(error)` を呼び、5.0 でその行を外す。

<a id="binding-fails-alone"></a>
## カスタム要素が拒んだ束縛は、その 1 本だけが失敗する

- **4.x**: 要素のクラスがそろって初めて分かる誤り —— `wcBindable` が宣言していないメンバー（`#38`）、メンバーの形が許さない `#init=`（`#39`）、宣言の無い要素や、そのコマンド・プロパティを宣言していない要素への `command.`・`eventToken.`・スプレッド（`#1202`〜`#1204`、`#1501`）、state が宣言していない token を右辺に書いた `command.`（`#1302`）—— は、ページを束ねるより前にクラスが定義されていると、ページの初期化ごと失敗する: その要素より後ろは、無関係な要素も含めて何も束ねられない。クラスが後から定義される（autoloader、遅れて届くスクリプト）ときと、`for:` / `if:` の中では、その束縛だけが失敗する。2 つのスクリプトが届く順で、ページが描かれるかどうかが決まる。
- **5.0**: どの順でも、どこでも —— ページの直下でも、`for:` / `if:` の中でも、ルートの内容でも —— その束縛だけが失敗する。失敗は報告され（`reportError()`、`$errorCallback`）、要素のほかの束縛とページの残りは束ねられ、`connectedCallbackPromise` は resolve する。パスに束ねた handle も同じように拒む（[handle-as-value](#handle-as-value)）。マークアップだけで決まる誤り —— 構文エラー、未知の修飾子やフィルター —— と、ページの直下でネイティブ要素が拒んだ束縛は、今までどおり初期化を失敗させる。
- **影響を受けるページ**: そうした束縛でページが失敗することを期待するテスト —— reject する `connectedCallbackPromise` と、それを待つもの（`getBindingsReady()`、`@wcstack/testing` の `mount()`、`@wcstack/server` の `renderToString()`）。報告された失敗を読む形に直す。何も描かなかったページが、その束縛が運ぶはずだった分だけを欠いて描かれるので、誤りに気づきにくくなる: エラーの報告係を聞かせておき、ビルドに lint を入れておく。
- **どちらでも動く形**: 束縛を直す —— 要素が宣言しているメンバーを束ねる。ほかの人が書いた要素なら、その作者にメンバーを宣言してもらう。lint は、宣言を読める要素について報告する（`wcs/tag-member-unknown`）。

<a id="behavior-removed"></a>
## `$behavior` の 2 つを外す

- **5.0** は `sameValueGuard` と `enableDirectionalInitialSync` を外す。どちらも常に有効になる。`enableMustache` は残る。
- **知らせ**: どちらかを `false` にした state に `[wcs/v5-migration]`。lint も報告する（`wcs/v5-migration`）。
- **5.0 では**: どちらかを書いた state は初期化に失敗する —— 4.34 が言わなかった `true` も（`#44`。diagnostics の後付けがあると `… 5.0 removed it: the same-value guard is always on. Take it out.`）。
- **どちらでも動く形**: そのオプションを外して、ページを確かめる。

<a id="undefined-input"></a>
## 要素の入力に `undefined` を書く

- **4.x**: state は、値の後でも、カスタム要素の入力に `undefined` を書かない。要素は前の値を持ち続ける。`[wcs/input-undefined]` が束縛ごとに 1 回そう言う（4.17 から）。
- **5.0**: 値の後の `undefined` はそのまま書き、要素は始めに持っていたものに戻る — 5.0 が名乗る wc-bindable の applier profile。wcstack の I/O ノードは始めに持っていた属性（無ければ文書化した既定値）に、DCC は自分の state が宣言した値に、ページの自作要素は setter が `undefined` をどう扱うかに従う。要素が戻るときに dispatch するイベントは state に書かれず、パスは `undefined` のまま。値の前の `undefined` は今までどおり書かない。ネイティブ要素のプロパティ（`value:`・`href:`）と、カスタム要素が宣言していないプロパティにも書かない。`[wcs/input-undefined]` は無くなった。
- **影響を受けるページ**: 要素が値を持ち続けることに頼るページ —— `<wcs-fetch>` が最後の url を保つように、ほかのページでは `undefined` を返す url の getter: 5.0 では url が取り除かれ、次の訪問で取り直す（例の router-spa がそうだった）。setter が `undefined` を受け取れない自作要素（`set label(v) { this.textContent = v.trim(); }`）: その束縛が失敗する。コードが `undefined` を代入する DCC の bindable は、宣言した値に戻る（4.x では `undefined` になった）。
- **知らせ**: 入力の束縛が値の後に `undefined` になったとき、束縛ごとに 1 回 `[wcs/input-undefined]`。
- **どちらでも動く形**: 入力を消すには `null` を書く。要素に値を保たせたい所では、その値を state が持つ: 例の router-spa の url は、ページが表示している商品ではなく、最後に開いた商品（`$watch` が覚える `openedId`）から導く。自作要素では `undefined` を「値が無い」として受け取る: React 19 も届ける。

<a id="event-delegation"></a>
## ハンドラは要素で聞く。委譲は書いたときだけ

- **4.x**: バブルするイベントの `on*:` のハンドラは委譲される — root にリスナーが 1 つ。そのため `event.currentTarget` は root で、要素と root の間でページ自身が呼ぶ `stopPropagation()` はハンドラを走らせず、ページが行に差し込んだノードは、その後ろのハンドラをずらす。`#direct` はリスナーを要素に付ける。
- **5.0**: どの `on*:` も、今の `#direct` と同じく要素で聞く。`#direct` は書いたままでよい。委譲は後付けになり、束縛ごとに `#delegate` で頼む。
- **影響を受けるページ**: ハンドラが `event.currentTarget` を root として読むページ。ハンドラが、囲む要素のリスナーの後に走ることに頼るページ。行ごとにハンドラを持つ長い一覧 — 作るのに 12〜20 % 長くかかる（計測: 1,000 行、行ごとにハンドラ 2 つ）。そこには `#delegate` を書く。
- **知らせ**: `currentTarget` を読む委譲されたハンドラが throw したとき、`[wcs/delegated-current-target]`。lint は、それを読むハンドラを報告する（`wcs/delegated-current-target`、warning）。
- **どちらでも動く形**: ハンドラが自分の要素を要る所は `on…#direct:`。または `event.target.closest(…)`。長い一覧は `on…#delegate:` — 4.x はこの修飾子を無視し、今までどおり委譲する。

<a id="base-href"></a>
## router は basename を導かない

- **4.x**: `<base href>` も `basename` も無いと、router はページを開いた URL から basename を導く: ディープリンクや再読み込みでは、深いパスが basename になる。`[wcs/base-href-missing]` が導いた値を言い、lint もそのページを報告する（`wcs/base-href-missing`、warning）。
- **5.0**: 何も導かない。どちらも無ければ basename は空で、ルートはオリジンの根から当てる。警告も、lint の `wcs/base-href-missing` も無くなる。
- **影響を受けるページ**: 導出に頼る、サブフォルダで配るアプリ。最初の URL に合うルートが無いので `fallback` のルートが表示される。それが無ければ、エラー `No route matched for path: …` が、basename が空であることを言う。オリジンの根にあるアプリは、ディープリンクが正しく動くようになる。
- **どちらでも動く形**: `<base href="/app/">` か、`<wcs-router>` の `basename="/app"` を書く。相対 URL のあるページは、どのみち `<base href>` を書く: 無いと、ディープリンクのパスの下で解決される。

<a id="post-form"></a>
## POST するフォームは、サーバーへ送られる

- **4.34 まで**: Navigation API のあるブラウザでは、`action` が basename の内側にある `<form method="post">` を、router がルートの遷移として受ける: 要求は送られず、項目は捨てられ、URL だけが `action` に変わって、そのパスのルート（無ければ fallback）が描かれる。何も知らせない。Navigation API の無いブラウザは、フォームを送る。
- **4.35 から**（5.0 でも）: どのブラウザでもフォームはサーバーへ送られ、サーバーの返した文書がページを置き換える。`leaveConfirm` があれば、ページを離れるリンクと同じく、router が先に聞く。basename の内側への `method="get"` のフォームは、今までどおり SPA の遷移。
- **影響を受けるページ**: POST するフォームでルートが変わることに頼っていたページ —— ハンドラが項目を控え、送信をそのまま「ありがとう」のルートへ進ませる形。4.35 からはその送信がサーバーに届くので、サーバーが答えなければならない。
- **どちらでも動く形**: 送信を止め、ハンドラからナビゲーションする（`onsubmit#prevent:` で受けて `navigateUrl` を書く）。ナビゲーションするだけのフォームは `method="get"` にできる。

<a id="storage-key"></a>
## `<wcs-storage>` のキーは `storage-key`

- **4.x**: `key` と `storage-key`（プロパティは `storageKey`。4.6 から）は同じ入力の名前。React と Vue は `key` を自分のものとして取るので、JSX に `<wcs-storage key="cart">` と書いた要素にはキーが無い。
- **5.0**: `key` を外す。名前は `storage-key` だけになる。`key` を渡された要素（属性でも、プロパティでも）にはキーが無く、何も読み込まず、何も保存せず、1 回そう言う（`[wcs/storage-key-removed]`）。`key:` の束縛は拒まれ（`#38`）、スプレッドは `<パス>.storageKey` を読む。lint はどれも error で報告する（`wcs/storage-key-removed`。`key:` は `wcs/tag-member-unknown`）。`@wcstack/storage` を 4.x に固定したページには言わない。ヘッドレスの `StorageCore` は今までどおり `key` を取る。
- **影響を受けるページ**: ストレージに `key` で名前を付けているすべてのページ —— 保存したものは、同じキーの下に残っている: 同じ値で `storage-key` を書く。両方に違う値を書いたページ: 4.x は `key` を、5.0 は `storage-key` を使う。
- **知らせ**: `key` を渡された `<wcs-storage>` が 1 回警告する（`[wcs/v5-migration]`）。lint も報告する（`wcs/v5-migration`）。
- **どちらでも動く形**: `storage-key="cart"`。束縛では `storageKey: <パス>`。スプレッドの下のスロットは `storageKey`。

<a id="reconnect-jitter"></a>
## 再接続の待ちは ±50% 揺れる

- **4.x**: `<wcs-ws auto-reconnect>` と `<wcs-sse auto-reconnect>` は、試すたびに、ちょうど `reconnect-interval` だけ待つ。同時に切れた接続 —— デプロイ、proxy の切り替え、再起動 —— は、毎回同じ瞬間に試し直す: 10 タブで測ったデプロイでは、すべてのハンドシェイクが 0.01 秒の幅に集まった（#856）。
- **5.0**: 待ちは `reconnect-interval` × (1 ± `reconnect-jitter`) の中で無作為に揺れる。既定は `0.5` で、最初の 1 回にも掛かる: 既定の 3000 ms なら 1.5 秒から 4.5 秒。測ると、10 本のハンドシェイクは 0.95 秒の幅に散り、最後のタブが戻る時刻は変わらなかった（1.67 秒と 1.71 秒）。`stale-after` の開き直しも同じに待つ。
- **影響を受けるページ**: 待ちをミリ秒で数える試験と、次の試行までの残りを表示するページ。
- **知らせ**: —（時間の話）。
- **どちらでも動く形**: `reconnect-jitter="0"` は 4.x と同じく、ちょうど `reconnect-interval` 待つ。4.x はこの属性を無視する。試験では `Math.random` を固定する（`0.5` でちょうどの間隔）。

<a id="inputs-before-commands"></a>
## 入力が先、命令が後

- **4.x**: 1 つの `data-wcs` の束縛は書いた順に当たり、コマンドのトークンはその場で要素を呼ぶ。そのため `trigger: go; url: listUrl` は url が無いうちに発火し、`radio: theme; attr.value: .value` は値が入る前に比べ、`this.payload = entry; this.$command.post.emit()` は、その更新の束縛が payload を運ぶ前に要求を送る。
- **5.0**: 要素の入力を、その `trigger:`・`radio:`・`checkbox:` より先に当てる —— 束ねるときも、更新のたびのパスでも（パスでは、それより後に積まれたその要素自身の束縛のすぐ後に。ほかの要素の束縛は、補助の子も含め、書いた順のまま）。コマンドのトークンは今までどおりその場で要素を呼ぶが、その要素について更新がすでに書いたものを先に当てる: 要素の束縛、その中のもの（補助の子、フォームの欄）の束縛、それを囲むもの（包む要素の `hidden:`）の束縛。だから `this.payload = entry; this.$command.post.emit()` は新しい本文を送る。emit の後に書いたものは見ず、更新の残り —— ほかの要素、`for:` や `if:` が描くもの —— は今までどおり更新を待つ。
- **影響を受けるページ**: 同じ要素の後ろの束縛より先に、または更新の中で後に書いた入力より先に、`trigger:` が走ることに頼るページ。コマンドが要るものを、emit の前に消すハンドラのページ: `this.session = null; this.$command.logout.emit()` は、4.x では前の `Authorization` ヘッダでログアウトを送った（ヘッダの子の束縛が後だった）が、5.0 ではヘッダ無しで送る。
- **選ばなかった形**: コマンドを更新の束縛の後に届ける（4.34 が予告した文言）。それだと `emit()` は要素の結果をその場で返せず、emit の後の書き込みも見えてしまう —— 例の `shift-desk` は、ストリームを開き直す trigger の前に `close` を出していて、新しいストリームの方を閉じた。
- **知らせ**: lint（`wcs/radio-before-value`、warning。要素のほかの入力より前に書いた `trigger:` には `wcs/v5-migration` —— どちらも 5.0 の lint には無い）。url を見つけられなかった trigger は `[wcs/command-not-ready]` が言う。
- **どちらでも動く形**: 入力を先に、`trigger:` / `radio:` を最後に書く。ハンドラでは、コマンドを、それが要る書き込みの後、それを取り去る書き込みの前に出す。4.x でも同じに動かすには、要るものを引数で渡すか（`<wcs-fetch>` の `fetch(url, init)`）、要求を `trigger:` で始める。

<a id="command-event-argument"></a>
## `on…: $command.x` は引数なしで出す

- **4.x**: コマンドのトークンに直結したイベントの束縛は `(event, ...行の添字)` を出すので、データを受け取るコマンドが DOM のイベントを受け取る。lint が報告する（`wcs/command-event-argument`、warning）。
- **5.0**: 直結の形は、引数なしで出す。コマンドは引数なしで呼ばれたのと同じに動く。lint の `wcs/command-event-argument` は外れる。
- **影響を受けるページ**: イベントや添字を読む受け手。
- **どちらでも動く形**: state のメソッドから、コマンドが受け取るデータを付けて出す。

<a id="command-completion"></a>
## コマンドの完了を呼び手に返す

- **4.x**: `emit()` は購読者をそれぞれ呼び、それぞれが返したものを購読した順に返す。throw した購読者は報告され、その位置は `undefined` で、ほかの購読者は呼ばれる。
- **5.0**: 同じだが、throw した購読者の位置には、投げたもので reject した `Promise` が入る: 完了が呼び手に届く（wc-bindable の applier profile の A3 が求める形。5.0 はこのプロファイルを名乗る）。今までどおり token 名つきで報告し、処理済みの印を付けるので、見ない呼び手に 2 度知らせることはない。返した promise は同じオブジェクト。
- **影響を受けるページ**: そこで `undefined` を読む呼び手。`await Promise.all(token.emit(...))` は、解決していた所で reject するようになる。
- **どちらでも動く形**: 要素は throw せず、値を返すか reject する。結果を待つ所で reject を扱う。

<a id="input-after-connect"></a>
## 行・枝の中のカスタム要素は、接続された後に入力を受け取る

- **4.x**: `for:` の行と `if:` の枝は挿入する前に束ねるので、その中のカスタム要素は `connectedCallback` が走る前に入力を受け取る —— ページの要素は先に接続されている。`connectedCallback` で既定値から描く要素は、行の中では既定値を見せ、持っていたが未採用だった入力を失う。`#sync=call` は行の要素を接続の前に読み、`#sync=connect` は待つ。
- **5.0**: 行や枝の中のカスタム要素の入力 —— プロパティの束縛とスプレッド —— は、行や枝がページに入った後に当たる: `connectedCallback` の後、同じ更新の中で `$renderedCallback` より前。ページの要素と同じ。要素が持っているメンバー（`initial: "target"`）は、行の中でも、接続したときに読み込んだ値を取り、`#init=element` は接続後の要素を読む —— `#sync=` には選ぶものが残らないので、外した（[sync-removed](#sync-removed)）。ほかの束縛（`attr.`・`class.`・イベント・`command.`）は、今までどおり行を組むときに作る。
- **影響を受けるページ**: 入力を `connectedCallback` でだけ読み、setter では描かない要素: 4.x の行では動き、5.0 の行では既定値を見せる。ページの直下では、どちらの版でもそうなる。接続する前の値を読むために、行の要素を読んでいた（`#init=element`・出力）ページ。
- **どちらでも動く形**: 今のプロパティから描く —— `connectedCallback` だけでなく setter でも。ページの要素は、どちらの版でもそれが要る。

<a id="sync-removed"></a>
## `#sync=` を外す

- **4.x**: `#sync=` は、要素の値を取る束縛（`#init=element`・`#init=auto`・出力）がそれを読む時点を選んだ: `call`（既定）は束縛を作るとき、`connect` は要素が接続されてから —— 行の要素はまだ接続されていなかった。出力でないメンバーへの `#sync=connect` は拒まれた（`#40`）。
- **5.0**: 要素は、行や枝の中でも、束縛を作るときには接続済みで（[input-after-connect](#input-after-connect)）、そのとき読まれる: 選ぶ時点が残らない。修飾子を外し、`#40` も一緒に外した。
- **影響を受けるページ**: `#sync=call` か `#sync=connect` を書いたページ。その束縛は知らない修飾子として拒まれ（`#33`。diagnostics の後付けがあると `… 5.0 removed it: … Take it out.`）、ページの初期化が失敗する。
- **知らせ**: 5.0 の lint が報告する（`wcs/template-syntax`、error）。4.34 は知らせない —— 外すと決めたのは 4.34 の後。
- **どちらでも動く形**: 外す。`#sync=call` は既定だったので、4.x でも同じに動く。`#sync=connect` を外すと、4.x は行の要素を接続の前に読む: その行に両方で動く形は無い —— 接続の前から値を持つ要素（constructor で持つ）か、値を得たときにそれを dispatch する要素は、どちらの版でも何も書かずに同じに読まれる。

<a id="state-object"></a>
## 状態はオブジェクト

- **4.x**: オブジェクトでない状態は、置き場所しだいで失敗するか、違う形で載った。`null` —— ログインしていない利用者にサーバーが出すもの —— は、`null` ではなく `$stream`（ボリューム）や `$features`（ルート）を名指す TypeError で失敗した。数値と文字列は、ルートでは失敗し（`Invalid value used as weak map key`）、ボリュームでは何も言わずに載った。配列は、`0`・`1` … と `length` をキーに持つオブジェクトとして載った: `for: user` は配列でないと言い、`user.name` は無かった。
- **5.0**: 要素は `#56` で初期化に失敗する —— `the state must be an object, got null: …`、`got an array: …`。渡し方によらない: `json=`、`state=` が指す JSON の script、`src`（`.json`、またはモジュールの `export default`）、中に書いたモジュールの `export default`。ボリュームは報告して `connectedCallbackPromise` を resolve するので、ルートとページの残りは束ねられる（失敗するほかのボリュームと同じ）。ルートは、`null` のときと同じく、ページの初期化を失敗させる。
- **影響を受けるページ**: 無い値をサーバーが `null` で出すページ、状態の全体を一覧（`[…]`）で渡すページ、値をそのまま渡すページ。
- **知らせ**: 実行時の `#56`。5.0 の lint は、読める JSON の渡し方を報告する（`wcs/state-not-object`、error）。4.34 は知らせない —— 決めたのは 4.34 の後。
- **どちらでも動く形**: オブジェクトを渡す。値が無いときも項目をそろえ（`null` ではなく `{"name": "", "roles": []}`）、一覧は包む（`{"items": […]}`）。4.x でも同じに動く。

<a id="server-per-render"></a>
## サーバーでは、描画ごとに設定とレイアウトのファイルを持つ

- **4.x**（4.35 まで）: `@wcstack/server` では、`bootstrapState()` に渡したオプションがプロセスに残り、オプションなしで描くページは、その前に描いたページのオプションで描かれる。router は `<wcs-layout src>` のファイルをプロセスで 1 度だけ読み、その後のすべてのページに —— 別のホストのページにも —— それを渡す。読み込みは待たないので、最初のページは outlet が空のまま送られる。
- **5.0**: 描画は既定値から始まり、自分の `bootstraps` が渡すオプションだけを持つ（全部入りの入口に入っている `ssr` add-on の働き）。レイアウトのファイルは描画ごとに読み、サーバーはそれを待つ。
- **影響を受けるもの**: オプションを 1 回の描画（最初の描画など）にだけ渡しているサーバー —— ほかのページは既定値で描かれる。レイアウトのファイルに、ページ自身のオリジンから届かないサーバー —— 要求が失敗するか `timeoutMs` を使い切るまで待ってから、4.x がすぐに送っていた空の outlet を送る。ブラウザのページは変わらない。
- **どちらでも動く形**: 描画ごとの `bootstraps` でオプションを渡す。レイアウトのテンプレートはページの中に置く（`layout="id"`）。要求は要らない。

<a id="node-22"></a>
## Node で走るパッケージは Node 22 以降を宣言する

- **4.x**: `@wcstack/server`・`@wcstack/lint`・`@wcstack/typescript`・`@wcstack/testing` は Node の版を宣言していない。
- **5.0**: Node 22 以降を宣言する（`engines`）。そのコードは Node 22 にあるものを使ってよい。ブラウザ向けのパッケージは変わらない。
- **影響を受けるもの**: Node 20 以前で走らせるサーバー・CI・テスト（Node 20 のサポートは 2026 年 4 月に終わった）。
- **知らせ**: 古い Node にインストールすると npm が警告する。
- **どちらでも動く形**: Node 22 以降。

<a id="v5-migration-removed"></a>
## 後付け `v5-migration` を外す

- **4.34**: 5.0 の変更をページに知らせる後付けは、全部入りの入口に入っている。`/core` のページは名指して入れる —— `@wcstack/state/features/v5-migration`、`@wcstack/state` の export `v5Migration`、`features=` / `$features` の `v5-migration`。
- **5.0**: 予告どおり無くなる。知らせることが残っていないので、モジュールも、export も、名前も無い。
- **影響を受けるページ**: 名指して入れているページ。モジュールや export の import は失敗し、ページのモジュールも読み込めない。名前は、後付けでないほかの名前と同じに失敗する: `features=` では分割版の auto エントリが `<wcs-state>` を定義する前に失敗し（`[wcs/feature-unknown]`）、`$features` ではその state が失敗する（分割版の auto エントリでは `[wcs/feature-unknown]`、それ以外では `[wcs/feature-not-installed]`）。全部入りの入口のページには、外すものが無い。
- **知らせ**: 5.0 の lint が、`features=` / `$features` の名前を報告し（`wcs/feature-unknown`、error）、5.0 で外れたと言う。
- **どちらでも動く形**: 4.34 がそのページに言うことが無くなったら、外す。

---

## まだ決まっていないこと

- **1 つのオブジェクトが 2 つの一覧にある形**（#401）: まず実行時に知らせる —— 5.0 から、もう片方の一覧に届かない最初の書き込みで、`diagnostics` add-on が言う（`[wcs/shared-object-two-arrays]`）。後の版で閉じるか、その形を拒むかは後で決める。5.0 の条件ではない。
