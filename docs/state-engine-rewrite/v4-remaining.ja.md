# state エンジン再設計 — v4.0 までの残り
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

作成 2026-09-26。対象は `research/state-engine` の `faddc735`（main `a796d712` = 3.3.0 から 14 コミット、未 push）。

## 0. 前提

- 4.0 について文書で決まっているのは、3.2 で改名した旧名（エイリアス）を外すことだけ（要件 D4・B12。[state-3x-naming.ja.md](../state-3x-naming.ja.md)、CHANGELOG 3.2.0）。
- 新エンジン（`packages/state-next`）は「4.0 相当の範囲」で作った（[scope-classification.ja.md](./scope-classification.ja.md) §4.1）。これまでの記録は「state-next が現行を置き換える」ことを前提にしている（[addons-plan.ja.md](./addons-plan.ja.md) §6）。
- `docs/state-next-major-*.md` の「次期メジャー」は、2.5.1 の時点で書かれた 3.0 のこと。3.0〜3.3 は出荷済みで、4.0 の計画書ではない。
- GitHub にマイルストーンと開いている PR は無い。
- この文書は、置き換えに要るものを実物で確かめて拾った一覧。決定ではない。§1 の判断が §2〜§5 の前提になる。

**新エンジンの現状**（詳しくは [addons-plan.ja.md](./addons-plan.ja.md) §6）
- コアと後付け 8 つ（formats・diagnostics・temporal・list-keys・scopes・recursion・ssr・devtools）を実装済み。
- テスト 1,302 件（通過 1,301・スキップ 1）。リポジトリの e2e は 131/131（2026-09-27）。
- core 19,434B gzip（`dist/core.min.js`。上限 20,000B まで 566B。2026-10-03、main の 3.5.0 の取り込みの後の作業ツリーをビルドして測った）、全部入りの `auto` 45,651B（3.3.0 は 80.9KB）。2026-09-27 から terser を後段に通す（§8）。上限を確かめる検査は無い — `build.mjs` がサイズを表示するだけで、テストにも CI にもしきい値は無い（§4）。
- 公式 js-framework-benchmark の CPU 加重幾何平均は 1.08〜1.11（signals 1.21〜1.25、3.3.0 1.51）。

## 1. 決めてほしいこと

| # | 論点 | 選択肢 | 根拠・状況 |
|---|---|---|---|
| R1 | 置き換えの形 | (a) `packages/state` の中身を state-next に差し替え、`@wcstack/state` 4.0 として出す (b) 別の名前のパッケージのまま出す | **決定（2026-09-26）: (a)**。**済み（2026-10-03）**: 差し替えた — `packages/state` が 4.0 のエンジンで、`packages/state-next` は無い（dist はコミット済み、版は 4.0 のリリースまで 3.5.4）。ブランチを main に入れるのは 4.0.0 のとき（§6） |
| R2 | 4.0 の公開 API の範囲 | 現行の公開物を、残す・落とす・後付けへ、のどれにするか | **済み（2026-09-26）**: 3.3 の公開面にそろえた（§2.3、§8）。内部の部品は公開しない |
| R3 | 3.x の最後の minor | (a) 最後の minor で、旧名にランタイムの警告を出す (b) 約束を取り下げる | **決定（2026-10-02、ユーザー）: (a) 約束を守る**。3.4.0（2026-10-02、main）は不具合の修正だけで警告は入っていないので、3.5 を最後の minor として出す。CHANGELOG 3.2.0／state-3x-naming D39 の「ランタイムの警告は 3.x の最後の minor でだけ出す」。3.5 には旧名のほか、4.0 で消える・throw するもの（`$scan`・`substr`・`bootstrapState` の消える／`$behavior` へ移るキー、全パッケージの `bootstrapXxx` の知らないオプション、autoloader の `scanImportmap`）の警告と、lint の 4.0 への案内（info）も入れる。lint と VS Code 拡張の通知（`wcs/name-alias`）は 3.2 からある |
| R4 | `substr` | 残す・外す・改名する | **決定（2026-09-27）: 外して `slice` に一本化する**。state-next から外した（§8）。[state-3x-naming.ja.md](../state-3x-naming.ja.md) V10 で「4.0 で考える」としていたもの |
| R5 | 現行の未解決 Issue | 3.x で直す、または 4.0 で解決として閉じる | #2・#258・#319〜#324 は、どれも state-next で起きない（#258 の行の中のコンポーネントは `faddc735` で直した。#2 は 2026-09-27 に確かめた、§8）。#330〜#338（2026-09-26 登録）は #332 だけが state-next でも起きていた（§2.5 の F17 として直した、§8）。#347〜#368（2026-09-27 登録）は #353・#354・#357・#362・#365 と、#347・#349・#356・#363 の一部の形が state-next でも起きる（§2.5 の F20〜F30、§8）。#372〜#391（2026-09-27 登録）は、#377・#382・#388・#389 の一部の形だけが state-next でも起きる。確かめる途中で、別の不具合を 8 つ見つけた（§2.5 の F31〜F38、§8。F31 の `<select>` の初期値は 3.3 からの退行）。F31〜F33・F35〜F37 は直した（#377・#388 の形を含む）。F34（#382）・F38 と #389 の性能は残り |
| R6 | 後回しにした機能 | 4.0 に入れる、または 4.0 の後 | **済み（2026-09-27）**: コンポーネントの mount の `#ro` と「エクスポートした getter」を入れた（§8） |
| R7 | 3.x のコメント束縛（`<!--@@: path-->`・`<!--@@wcs-text:path-->`）の扱い | (a) 廃止する（4.0 は束縛しない。検出は lint／vscode-wcs） (b) 支える（core +50〜80 B の見込み、未計測） | **決定（2026-10-02、ユーザー）: (b) 支える**。vscode-wcs の lint は `<template>` の外の `{{ }}` を FOUC の原因として報告し、代わりにコメント束縛を勧めている（README でも「Comment binding syntax — no FOUC」）。SSR の無いページで要素を足さずに FOUC を避ける書き方なので、廃止すると lint の勧めどおりに書いたページが黙って空になる。実装は core +81 B（計測。`<textarea>`・`<title>` の中を除く検査を含む）。ページの走査とテンプレートの計画の両方で `{{ }}` と同じテキスト束縛にし、コメントはテキストノードに置き換える（3.x と同じ DOM）。`enableMustache` によらず束ねる。SSR はサーバで値を描き、クライアントはコメント束縛として戻して束ね直す（§5 の移行ガイドの行） |
| R8 | 4.0 の出し方 | (a) 4.0.0-rc を npm の `next` タグで先に出し、試してから 4.0.0 を `latest` で出す (b) いきなり 4.0.0 | **決定（2026-10-03、ユーザー）: (a) rc を先に出す**。`release.yml` は patch / minor / major だけなので、プレリリース（`4.0.0-rc.N`、`npm publish --tag next`、GitHub Release の prerelease）の対応を足す。rc の間、README の CDN の固定は最新の安定版（3.5.x）のまま。**経路は済み（2026-10-03）**: §4・§6 |
| R9 | 4.0.0 の前に片付ける範囲 | (a) 必須だけ（差し替え・CI ゲート・周辺パッケージ・文書） (b) 既知の後続もすべて | **決定（2026-10-03、ユーザー）: (a) 必須だけ**。§3.2 の「3.x の修正の確認」の行の後続（終わりの無い値の `$watch` の循環、mount の前に外したコンポーネントが待ち続ける、など）は 4.0.x で直す |
| R10 | 利用者のコンテンツを束縛として読ませない印の属性（`data-wcs-ignore`、§2.4 の CSTI） | (a) 4.0 に入れる (b) 文書で注意するだけ | **決定（2026-10-03、ユーザー）: (b)**。4.0 の README に危険と書き方の注意を書く。属性は 4.x で足す（足すのは互換を壊さない） |
| R11 | 4.0 の規則を載せた VS Code 拡張の版 | (a) 2.0.0 で 4.0.0 と同時 (b) 1.22.0 | **決定（2026-10-03、ユーザー）: (a) 2.0.0**。3.x の利用者は 1.21.x に留まる |

## 2. エンジン（state-next）の残り

### 2.1 旧名の受け口を外す

**済み（2026-09-27）**。詳細は §8。
- engine は `$trackDependency`・`$untrackDependency` を受け付けない。読むと `[wcs/name-alias]`（#1701）で、正式名を示して投げる。
- 宣言キーの `$streams`・`$updatedCallback` は、core が `[wcs/declaration-alias]`（#1601）で、正式名を示して投げる（これまで `$updatedCallback` は黙って無視され、`$streams` は temporal の後付けが入っているときだけ失敗した）。
- manifest の旧名の表は 3 つとも空。
- ベンチページのフィクスチャ（`packages/state/__e2e__/benchmark/index.html`）の getter を `$untracked` にし、それを文字列置換する計測スクリプト 9 本の目印を同じコミットでそろえた。
- 残り: 旧フィルタ名（`uc`・`fix` など）は `[wcs/filter-unknown]` で失敗する（did-you-mean は診断の後付け）。旧名から正式名を案内するかは決めていない。

### 2.2 配布物の形

| 項目 | 現行 3.3.0 | state-next |
|---|---|---|
| 型定義（`.d.ts`） | `dist/index.d.ts`、`split/*.d.ts` など | **済み**（同じ 13 ファイル。rollup-plugin-dts） |
| `package.json` の `exports` | `.`・`./auto`・`./core`・`./features/*`・`./define`・`./manifest`・`./parser`・`./wcs-manifest.json` | **済み**（同じ表と同じファイルの配置。名前と版は置き換えのときに変える） |
| `.` の入口 | `dist/index.esm.js`（最小化、要件 N1） | **済み**（`bootstrapState()` がすべての後付けを入れる） |
| `/parser`・`/manifest` | ある | **済み**（`/parser` の結果の形と誤りの文面は 3.3 と同じ。`/manifest` は 3.3 の形に `behaviorOptions`（`$behavior` のキーと型）・`features`（後付けの名前）を足した（2026-10-02、lint と VS Code 拡張が読む）。旧名の表は空、予約名から `$scan` が外れた） |
| ESLint | `npm run lint` | **済み**（共通のひな形から生成。`sync-package-configs.mjs` に state-next の Rollup の例外を登録） |
| カバレッジ | `npm run test:coverage`（3.3 の基準 statements 99.5・branches 98.5・functions 100・lines 99.5） | **済み**（同じ基準。99.75・99.11・100・99.95、2026-09-27 の不具合の修正の後） |

- `/parser` と `/manifest` は、vscode-wcs が import している（`@wcstack/state/parser` 4 か所、`/manifest` 2 か所）。lint（vscode-wcs のビルド経由）と `@wcstack/typescript` も、ビルド時に `dist/parser.esm.js` と `dist/manifest.esm.js` を取り込む（`.github/workflows/release.yml` の注記）。
- manifest の旧名の表: `filterAliases`・`declarationAliases` は空にした（ランタイムが受け付けないため）。`apiAliases` も、§2.1 で engine が旧名を受け付けなくなったときに空にした（3 つとも空）。

### 2.3 公開 API の差（R2 の材料）

**済み（2026-09-26）**。入口ごとの export（値と型）が 3.3 と同じことを `__tests__/public-surface.test.ts` が確かめる（3.3 側はコミット済みの配布物の `.d.ts`）。詳細は §8。

意図して残した差（移行ガイドに書く）:
- `IStateElement` の `listPaths`・`getterPaths`・`setterPaths`・`nextVersion` は無い（2026-09-26 の決定。要るなら DevTools の後付けで出す）。
- `Ssr`（`<wcs-ssr>`）: `hydrateProps` は常に空（値の表は承認済みの削除）。3.3 の内部の静的メソッド（`extractStateData`・`buildContent` など、`ISsrElement` に無いもの）は無い。
- パース結果の `uuid` は無い（新エンジンは構造の束縛に id を使わない）。
- `$listKeys` は後付け `features/list-keys` に移った（3.3 は core に持っていた）。`.` と `/auto` は入れるので、`/core` だけのページで使うときだけ install が要る。
- 分割ビルドの `chunks/` のファイル名にハッシュが付く（3.3 は名前だけ。esbuild では名前だけだと衝突する）。
- 設定の `commentTextPrefix`・`enablePropagationContext`・`debug` は消した（渡すと throw）。`enableMustache`・`sameValueGuard`・`enableDirectionalInitialSync` は状態の `$behavior` へ移った（2026-09-30、§8）。
- `installFeatures` は同じ名前の後付けを 2 回目から飛ばす（3.3 は毎回 `install()` を呼ぶ。どちらも冪等なので結果は同じ）。
- `.` は型 `IStateElement` を足した（README の表を型にしたもの）。

### 2.4 その他

- ~~#2（リスト要素 getter の隣接項目問題）を state-next で確かめる（R5）~~ 済み（§8）。
- エラー番号の一覧を、利用者が引ける場所に置く（README か docs）。番号と文面の正本は `src/diagnostics/messages.ts`。
- ~~分割エントリと設定を、root の `<wcs-state>` の属性や状態の宣言キーで指定する案~~ 済み（2026-09-30、§8）: 属性＋`$behavior`／`$features`。検討は [root-attributes.ja.md](./root-attributes.ja.md)、計画と計測は [config-impl-plan.ja.md](./config-impl-plan.ja.md)。
- ~~`config.debug` がどこからも読まれていない~~ 済み（2026-09-30）: 消した（渡すと throw）。
- ~~CSP の診断（docs/csp §9）が state-next に無い~~ 済み（§8 の 2026-09-28）。
- `<wcs-state>` の中の `<script type="module">` はブラウザも評価するので、CSP が無いページではトップレベルのコードが 2 回走る（3.x も同じ）。README と docs/csp に書いた。挙動を変えるかは決めていない（§8 の 2026-09-28）。
- ~~判断事項（2026-10-02、品質改善のサイクル 3 の F4）: `on*:` を委譲せず要素に直接付ける、要素ごとの opt-out の修飾子を足すか~~ **決定（2026-10-02、ユーザー）: ② `#direct`**。`on*#direct:` は委譲せず、その要素に直接 `addEventListener` する（`currentTarget` は要素。行・枝の中でも行ごとに付け、行・枝の後始末で外す。`#prevent`・`#stop` と組み合わせられる）。委譲（2026-09-25 の決定）で困る 3 つの形 — (a) `#stop` でページ側のコードが祖先に付けたリスナーを止める、(b) 祖先が `stopPropagation()` しても中の `onclick:` が呼ばれる、(c) 別の root へ移した要素でも呼ばれる（F38）— を、その束縛だけ 3.x と同じにする。core +46 B（計測。修飾子の無い束縛の経路には足していない）。組み合わせの注意は仕様として文書化する（§5 の移行ガイドの行）: 外側が `#direct` で内側が委譲だと、外側が先に走り、内側の `#stop` で外側を止められない（DOM の順のとおり。委譲のハンドラはルートで走る）。止めたいときは内側にも `#direct` を付ける。
- 後続作業（2026-10-02、サイクル 3 の E2 の補足）: SSR でないサーバのテンプレートに埋めた利用者のコンテンツも、ページの走査で束縛として読まれる（CSTI。`{{ … }}`、`data-wcs`、コメント束縛 `<!--@@: x-->`・`<!--@@wcs-text: x-->`）。コメント束縛は `$behavior.enableMustache: false` でも束ねる（R7）ので、mustache を切っても防げない。走査しない印の属性（Vue の `v-pre` にあたる `data-wcs-ignore`）を足すかを決める（対象は 3 つの書き方すべて）。それまでは README で注意する（§5）。

### 2.5 カバレッジの作業で見つかった不具合（2026-09-27）

テストを足す途中で見つかったもの。**すべて直した**（2026-09-27、§8。再現のテストは `__tests__/fixes.test.ts`・`fixes-late-install.test.ts`・`fixes-diagnostics.test.ts`）。

| # | 場所 | 内容 | 重さ | 状態 |
|---|---|---|---|---|
| F1 | `engine.ts` `resolve` | 行の中で、別のリストのワイルドカードのパス（`a.*` の行で `this["b.*.y"]`）が、今いる行（`a` の行）に解決される。読みは違う値を返し、書きは `a` のデータを壊す。3.3 は `ListIndex not found` で投げる | 高 | 済み |
| F2 | `scopes/component.ts` `wire()` | `made`（`patterns.all()` のイテレータ）を 2 回回すので 2 回目が空。マウントした入れ子のパスの下の getter（`info.sub.upper`）が `UNDEFINED` になる | 高 | 済み |
| F3 | `engine.ts` `rekeyEqIndex` | `$eqIndex(path, level)` の level が 1 でないとき、また入れ子の行の getter の中の `$eqIndex` が、書き込みで評価し直されない（`spike: root lists only` のまま） | 中 | 済み |
| F4 | `engine.ts` drain の打ち切り（32 回） | 打ち切りのあと、getter のキャッシュが DIRTY のまま残り、以後の書き込みがその getter の束縛と上の `for` に届かない（読めば直る） | 中 | 済み |
| F5 | `scopes/component.ts` `crossed()` | 1 つのコンポーネントで重なる 2 つの対応（`state.addr` と `state.city`）の一方に書くと、もう一方が古い値のまま | 中 | 済み |
| F6 | `element.ts` | 中身が空の JSON の `<script>` で初期化に失敗する（3.3 は `{}`） | 中 | 済み |
| F7 | `dom/wc.ts`・`plan.ts` | `#init=`・`#sync=` の検査が無い。出力専用メンバーへの `init=auto`／`init=state`、イベントへの `init=`、未知の修飾子（`#foo=1`）、`wcBindable` に無いメンバーを、3.3 と README は投げるが、4.0 は黙って受け入れる | 中 | 済み |
| F8 | `engine.ts`・`recursion/recursion.ts` | README は `$resolve`・`$postUpdate`・`$dependOn`・直接の代入での `**` を `wcs/recursion-unsupported` で拒むと定めるが、4.0 はノードの行の中で通す（行の深さに束ねる）。`$resolve` は族の getter があると黙って undefined | 中 | 済み |
| F9 | `scopes/component.ts` | 丸ごとのマウントに深い部分対応を足すと、その頭のキーが丸ごとのマウントから外れる（`state: user; state.a.b: outer.b` で `a.c` が undefined）。3.x の README は「最も長い接頭辞が勝つ」 | 要判断 | 済み（3.x に合わせた） |
| F10 | `scopes/component.ts` | コンポーネント側にワイルドカードのある対応（`state.list.*: items`）は、何もマウントせず、エラーも出さない | 要判断 | 済み（投げる） |
| F11 | `features/diagnostics` | README の `wcs/default-getter-mismatch` の警告が無い | 低 | 済み |
| F12 | `features/temporal.ts` | エンジンを作った後に temporal を install すると、切断・再接続で TypeError（約束は「定義の前に install」） | 低 | 済み |
| F13 | `dom/view.ts` | 行の構築中に wc-bindable の初期化が届いたスロットの反映が失敗すると、同じ失敗が `$errorCallback` に 2 回届く | 低 | 済み |
| F14 | `dom/binder.ts` | 状態を受け取った後の bind-component のホストに、後から結線（`state.a: x`）を足して binder に渡すと、黙って捨てられる | 低 | 済み（投げる。binder 経由は 2026-10-02 から `console.error` に報告する） |
| F15 | `dom/mount.ts`・`plan.ts` | 構造でない `data-wcs` を持つ `<template>`（`attr.id: x`）は丸ごと無視される（README に記述なし） | 低 | 済み（3.3 と同じく普通の要素として束縛） |
| F16 | `dom/view.ts`・`mount.ts` | wcBindable の無い要素（ネイティブ要素と、宣言の無いカスタム要素）の `#init=` は、検査だけで効き目が無い。3.3 は `init=element`／`none` で初期の state → 要素の書き込みを止め、`init=auto` は状態に値が無ければ止める（F7 を直すときに見つけた） | 要判断 | 済み（3.3 に合わせた） |

- F9・F10・F16 の決定（2026-09-27）: F9 は 3.x に合わせる、F10 は投げる、F16 は入れる。

**Issue #330〜#338 の確認で見つかったもの（2026-09-27）**

| # | 場所 | 内容 | 重さ | 状態 |
|---|---|---|---|---|
| F17 | `dom/plan.ts`（`boundPattern`） | #332 と同じ。マークアップに書いた数値添字のパス（`items.0.v`）は字面どおりのパターンになり、添字のパスへの書き込み（`items.*.v` の行 0 に届く）でも、要素の差し替え（`items.0 = {…}`）でも描き直されない。一覧を丸ごと置き換えたときだけ描き直される。数値添字の getter（`items.0.double`）は `items.*.double` の getter に当たらず、初期から空（`this["items.0.double"]` で読めば値が返る） | 中 | 済み |
| F18 | `dom/plan.ts` | マークアップの `$1`（`{{ $1\|add(1) }}`、`textContent: $1`）が `binding-path-missing` で束縛に失敗する。README（3.3）は「テンプレートでループの添字を直接表示できる」と定める | 中 | 済み |
| F20 | `dom/view.ts`（`buildBlock` の `plan.single`）・`dom/plan.ts` | テンプレートの直下が構造のテンプレート 1 つだけ（行が `if:` だけの `for:`、中身が `if:`／`for:` だけの `if:`）だと何も描かれない（`#12` … `Cannot read properties of null (reading 'insertBefore')`）。単独で複製したアンカーのコメントに親が無い。#347・#356・#363 の一部の形 | 高 | 済み |
| F21 | `dom/view.ts`（`Block.removeNodes`・`insertBefore`） | 要素で包まない位置（ブロックの直下）の入れ子の `if:` の枝・`for:` の行が、外側の行と一緒に動かず、行を消しても残る（`<template for: items><b>…</b><template if: .x>…</template></template>` を反転すると枝が元の位置に残る）。ブロックは作った時の直下のノードしか持たない。#347・#349・#356 の一部の形 | 高 | 済み |
| F22 | `dom/plan.ts`（`compilePlan` の `walk`） | `if:` の枝・`for:` の行のテンプレートの中の Light DOM の `bind-component` の子の中身を、ページの側が束ねる（`mount.ts` の走査と違い `componentScope` を見ない）。子の `if: x` がページの `x` を読む。#348 の周辺 | 中 | 済み |
| F23 | `ssr/ssr.ts`（`snapshot`・`build`） | サーバ描画で、ページの直下の Light DOM の `bind-component` の子の `if:` のテンプレートが出力から失われ、クライアントで追従しない（ページのエンジンのアンカーだけを変換する）。#348 の周辺 | 中 | 済み |
| F24 | `engine.ts`（`walkChange`・`sync`） | #362。元の配列をそのまま返す getter を `for:` で描くと、元のパスへの要素・葉の書き込みで行が描き直されない（同じ配列なので `sync` が何もしない）。別名の getter（#363 の `for: current`）も同じ | 中 | 済み |
| F25 | `engine.ts`（`markupAccessor`・`resolve`） | #363 の周辺。数値添字のパスの `for:`（`for: groups.0.items`）の行の `{{ .v }}` が空になる（F17 の accessor が行の文脈を `groups.*.items` の行として解こうとする）。#363 が訴える `[wcs/wildcard-rank]` の例外は起きない | 中 | 済み |
| F26 | `engine.ts`（`write` の葉の分岐・`walkChange`） | #365。同じオブジェクトをリストの 2 つの行に置くと、片方の行への葉の書き込みが、もう片方の行の束縛と行の getter に届かない（読みと、ルートの getter・`$getAll` は新しい値） | 中 | getter が結び付ける形（写しを返す絞り込み・並べ替え・切り出し・連鎖・volume の中）は 2026-10-05 に直した（research/kl-lists、`mirror` の別名の辿り。作られた行への記帳なし、getter が関わる一覧だけが辿る）。1 つの一覧の中の重複と、普通のキーの 2 本の配列（#378・#401）は 4.0 の既知の制限のまま |
| F27 | `engine.ts`（`drain`・`schedule`） | #353。drain の打ち切り（32 回）は 1 回の drain の中しか数えないので、drain をまたぐ無限ループ（microtask で値を出す要素、`$renderedCallback` から書く）は止まらず、ページが固まる（3.3.x の修正後は `$renderedCallback` の連鎖を 100 段で止める）。`$watch` を挟む循環は止まって報告される | 高 | 済み（async の `$renderedCallback` も止める） |
| F28 | `temporal/watch.ts`（`WatchRuntime.drained`） | #354。32 段を超える有限の描画の連鎖に `$watch`（ハンドラが書く）を足すと、`the chain is cut` が誤って出て、ハンドラが 1 回飛ぶ。連鎖の深さが、そのバッチがハンドラの書き込みから来たかを見ない | 中 | 済み |
| F29 | `dom/wc.ts`（`whenDefined`）・`scopes/component.ts`・`public/contract.ts` | #357。スコープ付きの CustomElementRegistry の shadow root の中の要素は、定義を global の登録簿で待つので、束縛が掛からない（行だけでなくルートも）。happy-dom は scoped registry を持たないので、コード読みと模擬テストで判定 | 中 | 済み（Chromium の e2e で確認） |
| F30 | `scopes/component.ts`（`mountKey` の setter） | #367 の周辺。ホストの行が消えた後のコンポーネントの書き込みは、消えた行の元のオブジェクトに黙って入る（別の行には着地しない）。3.3.x の修正後は `The host row of <x> was removed.` で拒む | 低 | 済み |
| F19 | `dom/view.ts`（`applyTo`） | 表示のプロパティ（`textContent`・`innerText`）に数値をそのまま書いていた。ブラウザは文字列にするが、happy-dom（`@wcstack/server` のサーバの DOM）は 0 を空にし、`innerText` に数値を書くと投げる。サーバ描画で `textContent: count` の 0 が消える（F18 を直すときに見つけた） | 中 | 済み |

**Issue #372〜#391 の確認で見つかったもの（2026-09-28）**

| # | 場所 | 内容 | 重さ | 状態 |
|---|---|---|---|---|
| F31 | `dom/plan.ts`（`compilePlan`）・`dom/mount.ts`・`dom/view.ts`（`buildBlock`） | `<select>` の `value:`／`selectedIndex:` を、中の `for:` が `<option>` を作る前に当てるので、初期表示が先頭の選択肢になる（ルートの `<select>`、行の中の `<select>`、#376 の行ごとの `<select>`）。後から値を書けば合う。選択肢を後から読み込む形（空から 3 つ）も同じ。束縛は文書の順に当てるため。3.3 は `<select>` の `value`／`selectedIndex` を選択肢の後に当てる（`packages/state/src/apply/applyChange.ts:146-152`）ので、3.3 からの退行 | 高 | 済み |
| F32 | `dom/view.ts`（`rowAt`） | F1 のマークアップ側。行の中の束縛の、別のリストのワイルドカードのパス（`for: a` の行の `{{ b.*.y }}`）が、今の行（`a` の行）に解ける。表示は `a` の行の値になり、双方向の書き戻し（`value: b.*.y`）は `a` のデータを壊す。#376 の形で、内側の行から `g.*.n` を読むと tags の行の値になる。F1 はプロキシの `resolve` だけを直していた | 中 | 済み |
| F33 | `ssr/ssr.ts`（`prepare`・`hydrated`）・`scopes/component.ts`（`start`） | SSR で、ページの直下の Light DOM の `bind-component` の子の `if:` の枝・`for:` の行を、ハイドレーションで引き取らない。子のエンジンがマウントするのは、ページが引き取りを終えた後なので、サーバの描いたノードを捨てて描き直す。子のクラスがハイドレーションの後に定義されると（autoloader）、定義までの間、子の `{{ x }}` が生の `{{x}}` で見え、枝と行が消える。#372・#374 の確認で見つけた | 中 | 済み |
| F34 | `engine.ts`（`resolve`）・`pattern.ts`（`parsePath`）・`list.ts` | #382 の形 2。数値キーのオブジェクト（`sales = {2024: {total: 10}}`）の `sales.2024.total` を、スクリプトで読むと undefined になり、`$eq` は常に偽になる。書き込みと双方向の書き戻しは `no row for "sales.*.total"` で投げる。数値の段を、入れ物の型によらず `*` と添字にするため。マークアップの読みは F17 の accessor で 10 を描く。3.3 もスクリプト側では投げるので退行ではない。ただ 4.0 は黙って undefined や偽になるので、見つけにくい（`usersById.42.name` のような ID の辞書にも当たる） | 中 | 直した（2026-10-05、research/kl-core。配列でないオブジェクトの下の数値の段は、書いたとおりの綴りのキー） |
| F35 | `engine.ts`（`postUpdateFn`・`enqueueBound`） | 行の値をその場で書き換え、一覧のパスで知らせる形（`s.todos[0].done = true; s.$postUpdate("todos")`）が、`for: todos` の行の束縛に届かない。届くのはルートの束縛と行の getter だけで、配列が同じなので `sync` も働かない。#377 の確認で見つけた | 中 | 済み |
| F36 | `engine.ts`（`postUpdateFn`） | #377 の `$postUpdate` の形。同じ配列を持つ 2 つの一覧（元の配列を返す getter の `for: shown` と、`for: todos`）で、`$postUpdate("todos.0.done")`・`$postUpdate("todos.1")` が片方の一覧にしか届かない。F24 の `mirror` を `write()` からしか呼んでいない | 低〜中 | 済み |
| F37 | `features/diagnostics.ts`（`missing` の `named`） | #388。数値添字のパスの `for:`（`for: groups.0.items`）の行で、行 getter（`{{ .double }}`、`groups.*.items.*.double`）が空で描かれ、警告も出ない。診断の後付けは、F17 の読み替えで getter に当たったとして警告を止める。一方 core は F25 で accessor を付けないので、getter に届かない。打ち間違い（`.nmae`）は警告する | 低〜中 | 済み |
| F38 | `dom/view.ts`（`attachEvent`）・`engine.ts`（`delegate`） | 束縛を持つ要素を別の root（別の shadow root）へ移すと、その要素のバブリングするイベント（`onclick:`）のハンドラが呼ばれない。委譲のリスナーが元の root にあるため。双方向の入力は要素に直接付くので動く。shadow の中のダイアログを body へ移す形も同じはず（未確認）。#387 の確認で見つけた | 低 | |

**使われていないコード**: `dom/wc.ts` の `isCustomTag`、`list.ts` の `StateRow.parent`／`depth`、`pattern.ts` の `PatternTable.has`、`scopes/volume.ts` の `fail()` の第 3 引数は、2026-10-01（品質改善のサイクル 1）に 4 つとも削除した（直接呼んでいたテストも直した）。テストの届いていない分岐（多くは届かない防御）は、行番号が編集でずれるので関数名で書く（2026-10-02 のカバレッジ）: `engine.ts` の `sharing`・`mirror`・`forAllLists`・`report`、`dom/view.ts` の `attachCustomOrPlain`・`IfView`／`ForView` の `headAt` と `dispose`、`dom/plan.ts` の `isTwoWay`、`dom/wc.ts` の `whenDefined`・`attachProperty`、`strategy/dirty.ts` の `dropped`、`config.ts` の `locale` の既定値（document の無い環境）、`scopes/component.ts` の `mountKey`・`answer`（setter）・`touch`・`crossed`、`ssr/ssr.ts` の `adoptScope`、`devtools.ts` の `snapshot`、`temporal/stream.ts` の `consume`・`untrack`、`temporal/watch.ts` の `compareRows`、`recursion.ts` の `wrap`（族の行の getter の枠）、`features/diagnostics.ts` の `check`・`detail`。

## 3. 周辺パッケージと道具

| 対象 | やること |
|---|---|
| vscode-wcs・lint（`wcs-validate`） | **済み（2026-10-03、差し替えまで）**: 依存は `"@wcstack/state": "file:../state"` に戻り（4.0 のエンジン）、CI の state-next の扱い・`ensure-state-dist.mjs`・`release.yml` の「vscode-wcs が state-next を指す間は止まる」ガードは差し替えで外れた（release.yml のガードは §4 の rc の経路に置き換わった）。`emit-builtin-tags.mjs` の SKIP には state-next を残した（差し替えより前にビルドしたチェックアウトに、git の外の `packages/state-next/dist` が残るため）。CHANGELOG の Unreleased は 2.0.0 の中身として書き直した（版は 4.0.0 と同時に上げる、R11）。以下は差し替えの前の記録。**済み（2026-10-02、未コミット）**。**このブランチは state-next を `@wcstack/state` に差し替えるまで release しない** — `@wcstack/lint` と `@wcstack/typescript` は毎回のリリースで vscode-wcs から作り直して公開されるので、差し替えの前に出すと 4.0 の規則が 3.x の版番号で配られ、3.x の利用者の CI が落ちる（`release.yml` のガードが止める。下の CI）。拡張の版は上げていない — 4.0 の規則は 3.x の利用者を壊すので、4.0 と同時に出す（vscode-wcs の CHANGELOG の「Unreleased」に記録。3.x のプロジェクトは 1.21.x のまま — 2026-10-03 に main の 3.5.0 を取り込み、package.json は main が 3.x 向けに公開した 1.21.0。4.0 のリリースで上げる）。**依存の形**: `"@wcstack/state": "file:../state-next"`（`node_modules/@wcstack/state` が state-next を指すので、import は `@wcstack/state/parser`・`/manifest` のまま）。4.0 で `packages/state` の中身と差し替えたら `file:../state` に戻し、下の CI の state-next の扱いを外す。state-next は dist をコミットしないので、vscode-wcs の `npm test`・`npm run build` は dist が無ければ先にビルドする（`scripts/ensure-state-dist.mjs`、Vitest の globalSetup と esbuild の前。古い dist はそのまま使う）。**CI**: ci.yml の `wcs-validate` は `packages/state` の代わりに `packages/state-next` を src からビルドしてから、vscode-wcs・lint・typescript を回す（ci の lint・typescript の matrix の job は `ensure-state-dist.mjs` が dist を作る）。`release.yml` は (1) vscode-wcs の依存が `file:../state-next` を指している間は、bump の種類によらず最初のステップで止まる（major でも、`packages/state` の 3.x のコードを 4.0.0 として出してしまうため）、(2) `private: true` のパッケージ（state-next）をビルド・テスト・版の更新・コミット・公開の対象から外す。`scripts/generate-sri.mjs` も private のパッケージを外し、`emit-builtin-tags.mjs` の SKIP に state-next を足した（state-next の dist があるとカタログに wcs-state・wcs-ssr が混ざり `--check` が落ちていた）。CLAUDE.md の依存とリリースの段落も直した。**直したもの**: #355・#383 — 数値の添字のパス（`items.0.name`・`groups.0.items.1.v`・行の中の `groups.*.sel.0.id`・`for: groups.0.items`）に `wcs/template-syntax` を出さない。存在は書いたままの形、なければ添字を `*` に読み替えた形で照合（`stateSchema` も同じ。型・hover も読み替えた候補から引く。`$watch` のキーも同じ）。`[wcs/wildcard-rank]` #1403 — 検出する: 束縛のパスの各 `*` の手前を、囲む `for:` の段ごとのリスト（相対 `for:` を合成した形）と比べる（属性・mustache・コメント束縛・`for:` の右辺。warning）。`substr` と 3.x のフィルタの旧名（`uc`・`fix` …）— ランタイムと同じ `wcs/filter-unknown`（warning）で、文面が書き換え先を言う（`substr(2, 3)` には `slice(2, 5)`、負・非リテラルの引数は一般形 `slice(start, start + length)`）。hover も同じ。拡張にコードアクションの仕組みが無いので、クイックフィックスは付けない。`wcs/name-alias` — API の旧名（`$trackDependency`・`$untrackDependency`）を error（4.0 は読んだ時点で #1701）。宣言キーの旧名（`$streams`・`$updatedCallback`）は単独でも `wcs/declaration-alias`（error、#1601。class 構文の state は warning）。`wcs/declaration-alias-read` の文面も 4.0 に。`$scan` は 1 件の `wcs/scan-declaration-invalid`（error。4.0 は読み込み時に throw）にし、3.x のエントリの検査と `wcs/scan-source-computed`・`wcs/scan-path-missing` は外した。`$behavior`・`$features`・root の `features=` — 新設 `wcs/behavior-invalid`（キー・boolean・オブジェクトでない・ボリューム）・`wcs/feature-unknown`（8 つの名前、did-you-mean。分割 auto のランタイムと同じ code）・`wcs/features-invalid`（配列でない・ボリューム。root 以外の `features=` は warning）。キーと値の型・名前は manifest（`behaviorOptions`・`features` — 下の (b)）から読み、拡張は自分の表を持たない。#203 — `for:`・`if:`・`elseif:`・`else:` のテンプレートの中の `outerHTML:`・`outerText:`（明示のプロパティ形も）を `wcs/template-syntax`（error）。#204 は実行時にしか分からないので静的には出さない。#120 — 新しいパーサがそのまま `wcs/binding-syntax`（error）で報告する（属性・mustache・コメント束縛。パスを指さない右辺は対象外）。テストを足した。コメント束縛 — 有効な束縛のまま（FOUC の勧めも同じ）。`findAllCommentBindings`・`findAllMustacheSyntax` は複数行の式を拾う（コメントの終わり・タグの始まりはまたがない）。`<textarea>`・`<title>`（と `<script>`・`<style>`）の中のコメントは束縛として扱わない。4.0 に無い `commentTextPrefix` の引数は外した。走査は `<template>` の深さと raw text の範囲を 1 回だけ集める（式ごとの全文走査をやめた）。`#direct` — 補完の候補と hover に足し、イベント束縛（`on*:`）以外では無視されるので `wcs/template-syntax`（warning）。preamble — `$trackDependency`・`$untrackDependency`・`$scan`・`$streams` の型を外し（書けば型エラー）、`$behavior`（boolean の 3 キー）と `$features`（名前）を型付けする。語彙 — 上のほか、マウントしたコンポーネントの `$recursion` を error に（4.0 は `[wcs/mount-dollar-declaration]` で拒む。code は `wcs/recursion-declaration-invalid` のまま）。`wcs/updated-callback-unbound` は `$renderedCallback` だけを見る。`wcs/feature-not-installed`・`wcs/recursion-context`・#204 は実行時だけのもの（README に書いた）。検証の指摘（2026-10-02）で直したもの: ボリュームの文面（4.0 のボリュームは読み込みを通らず、接ぎ木を拒んで `console.error` — `wcs/declaration-alias`・`$scan`・`$behavior` / `$features`・`$recursion`）、#203 の誤検出（行の中の構造でない `<template>` の中・`textContent:` / `innerHTML:` などを束縛した要素の子孫は報告しない）、#120 で拒まれたパスに `wcs/binding-path-missing` を重ねない、`$features` の要素・`$behavior` の値の隣のコメント、`$scan: undefined` を宣言なし扱い、`features=` の検査の早期 return、README の重大度の例外（`wcs/filter-unknown`・`wcs/wildcard-rank` は 4.0 では throw するが warning — 実行時のフィルタ登録が見えない・for のスコープの再構成が厳密でないため）と「47 の組み込みフィルタ」、`ensure-state-dist.mjs`（古いリンクの検出・`.d.ts` の確認・並行ビルドのロック）。**テスト**: vscode-wcs 1,089 件（型検査も通過。カバレッジは閾値なし、全体 92 / 86 / 88 / 95 — (b)(c) の前の計測）、lint の smoke 22 件、typescript 56 件。リポジトリの HTML への `wcs-validate` の結果は切り替えの前後で同じ（0 error・102 warning・26 info）。vsix のパッケージも作れる（公開はしていない）。**決めたこと**: `#番号` のメッセージの解読はしない — 文は diagnostics の後付け（`src/diagnostics/messages.ts`）にだけあり、`/parser`・`/manifest` は文を出さない。出すには state-next の公開面を足すことになり、3.3 にそろえた `public-surface.test.ts` に当たる。README には「番号の付いた文面のコードは lint と同じ。文は全部入りの `auto` が出す」と書いた。**残り（判断が要る）**: ~~(a) 実行時の文面の lint への誘導 — `src/diagnostics/explain.ts` は #1403（`ranges over the rows of`）と #203（`replaces its element`）を「lint が検出しないもの」として `LINT_HINT` を付けない。lint が検出するようになったので外すか~~ 済み（2026-10-02）: 除外から外し、#1403 と #203 の実行時の文面にも lint への誘導を付ける（diagnostics の後付けだけの変更。#117 のパスの段の上限、#204、formats の後付けの壁は lint が検出しないので、引き続き付けない）。~~(b) manifest に `$behavior` のキーと後付けの名前を載せるか（config-impl-plan §4 段 4 の未決）。(c) lint が見ていない 4.0 の形: ボリュームが拒む `$watch`・`$listKeys`・`$renderedCallback`・`$stream`、マウントしたコンポーネントで走らない `$watch`・`$stream`・`$renderedCallback`（`[wcs/mount-dollar-declaration]` の警告）、`$0`・`$129`（`[wcs/index-param-range]`。`$129` は段数の `wcs/wildcard-rank` になる）。~~ 済み（2026-10-02、ユーザーの決定で両方やった）: (b) state-next の manifest に `behaviorOptions`（キーごとに `{ type: "boolean", default: true }`）と `features`（8 つの名前）を足した。`features` は `load.ts` の許可リスト（`FEATURE_NAMES` として出した）から作り、`behaviorOptions` は engine.ts の `BEHAVIOR_KEYS` の写し（manifest は engine を import しない。表を config.ts へ移して共有する形は core +4 B・auto +19 B だったのでやめ、core は 0 B）。添字の上限 `MAX_INDEX_PARAM` と `INDEX_PARAM` は `parser/define.ts` に移して engine と manifest が共有（費用 0）。`public-surface.test.ts` は 3.3 との差を「4.0 が足した 2 項目」として固定し、manifest＝engine の `BEHAVIOR_KEYS`＝ランタイムの表＝分割ビルドの `FEATURES`（`build.mjs`）を突き合わせる。`bundle.test.ts`（最小化した manifest）も新しい項目を見る（mangle の対象外の名前なので引用は要らない）。vscode-wcs は `configDeclarationValidator`・preamble・文面をこの manifest から作り、src の表と突き合わせていたテストは「拡張の表＝manifest」に置き換えた。(c) 新設 `wcs/volume-declaration`（ボリュームが拒む `$stream`・`$watch`・`$listKeys`・`$renderedCallback` は error、実行しない `$commandTokens`・`$eventTokens`・`$on`・`$errorCallback` は warning。表は `scopes/volume.ts` とテストで突き合わせる。ほかの code が報告するキーは重ねない）、新設 `wcs/index-param-range`（`for` の中の `$129`〜`$999` と、スクリプトの `this.$0`・`this.$129`・`this["$1000"]`。error。上限は manifest から）、マークアップの `$0`・`$01`・`$1000` は実行時と同じ `wcs/binding-path-missing`（ただし error — 実行時にバインディングが失敗する）。`for` の外の `$129` は実行時が #1401 なので従来どおり。マウントしたコンポーネントで動かない宣言（`INERT`）は静的には出せない: 4.0 のコンポーネントの state はホスト要素のプロパティ（JS）だけで、`<wcs-state bind-component>` の中のスクリプトや `state`/`src`/`json` はランタイムが拒む（3.x も同じ）。代わりにその併記を新設 `wcs/bind-component-source`（error）で報告し、その中のスクリプトにはほかの宣言・スクリプトの検査を重ねない（`parseLoadedScriptBlocks`。それまでの「マウントしたコンポーネントの `$recursion` は `wcs/mount-dollar-declaration` で拒まれる」報告は外した）。検証の指摘（2026-10-02、指摘者 K）で直したもの: `<wcs-state>` の走査が `<script>`・`<style>`・`<textarea>`・`<title>` の中身（JS で作る shadow DOM の `innerHTML` の文字列など）の `<wcs-state>` を数え、`wcs/second-root` を誤報していた（走査が raw text を飛ばすようにした。`<wcs-state>` の中のスクリプトの文字列の `</wcs-state>`、root の判定の文字列の `<template>` も）。for の外のパターンパス・省略パス・ループの添字を、ランタイムと同じ `wcs/wildcard-rank`（#1401 / #1402。warning のまま）にした（それまでは `wcs/template-syntax`。mustache の `{{ $1 }}` も報告する）。(c) の残りの洗い出しで、小さいので足したもの: 同じ root の 2 つ目の `<wcs-state>`（新設 `wcs/second-root`、error。4.0 の #47）。ボリュームの `$watch` のキーの存在（`wcs/watch-path-missing`）は検査しないようにし、ボリュームの `$behavior: undefined`・`$features: undefined` を宣言なし扱いにした（ランタイムは `!== undefined` で拒む）。どれも throwaway の happy-dom のテストで state-next の実際の挙動を確かめた。リポジトリの HTML への `wcs-validate` は変わらず 0 error・102 warning・26 info（新しい code の検出 0 件）。**見ていない 4.0 の形（静的に見られるが小さくないもの）**: ページのスクリプトの `bootstrapState({ … })` の知らないキー・移ったキー（`enableMustache` などは `$behavior` へ）・消えたキー（`debug`・`commentTextPrefix`・`enablePropagationContext`）— 設定のキーと型の表が manifest に無く、`<wcs-state>` の外のスクリプトを読む仕組みも要る。`bind-component` の置き場所（カスタム要素の直下でない・配線の無い Light DOM）— 親の判定に宣言的 Shadow DOM の組み立て直しが要る。DCC の `$bindables`・`$commands` の要素（存在しない・メソッドとデータの取り違え・`$` 始まり・重複）。 (d) `quoteAware.ts` の写しは、4.0 の `/parser` が `indexOfOutsideQuotes`・`splitOutsideQuotes` を出しているので正本へ委譲できる（未着手）。 |
| `@wcstack/typescript` | 前置きの型から旧名（`$trackDependency`・`$untrackDependency` など）を外す。`WcsThis` などの型の出所を R2 に合わせる |
| `@wcstack/testing` | `file:../state` で state を使う。state-next でテストを流す（`createStateAsync` は足し済み） |
| `@wcstack/server` | 依存 `^3.3.0` を `^4` へ。SSR の出力は 3.3 と互換が無い（版の検査でクライアント描画に倒れる）ので、移行ガイドに書く。server 自身の変更は不要（後付け 5 で確認） |
| `wcstack`（入口パッケージ） | state の `/auto` を取り込むので、新しい auto で作り直し、サイズを記録する |
| `@wcstack/router`（N1 の (a)、2026-10-02） | **済み（2026-10-02）**。**2026-10-03 に main の 3.5.0 を取り込み、router の src とテストは main の #404（このブランチの 45861afb を 3.x に移すときに硬くしたもの）に置き換わった — 下の「表示中のルートの再表示は内容を動かさない」は #404 で「持ち出してすぐ戻す」に変わった（§3.2）。** 退出したルートが state の描いた行・枝を残す穴を直した（router が着地のルートを先に挿入し、state が後からマウントしてページの走査で `<wcs-route>` の直下の構造テンプレートを描く形。CDN の auto でふつうの順序。3.x の state でも同じく残り、戻ると束縛の適用の失敗を出していた）。`showRoute` は初めての表示で内容の後ろに終了の印 `<!--@@wcs-route-end:<absolutePath>-->`（SSR の終了マーカーと同じ文面）を置き、`hideRoute` は placeholder からその印までの範囲（元のノード・アンカー・描いた行・枝）を DocumentFragment に移して `route.held` に持ち、`showRoute` はそれを戻す。`childNodeArray` は binder に渡すために元のまま残す。範囲の外へ移された自分のノード（body へ移したダイアログ）は従来どおり外し、内容の中の元の位置で持つ。親を持たない元のノード（state がアンカーに置き換えた template）は戻さない。表示中のルートの再表示（パラメータの変化）は内容を動かさない。SSR: サーバーは終了の印を二重に置かず（`showRoute` が置いたものを使う）、開始の印を placeholder の直後に置く。クライアントの採用は終了の印を残してルートの範囲の終わりとして使う。確かめたもの: 入れ子のルートとレイアウト、outlet の `:empty`（印はコメント）、view transition（範囲の移動は arbiter に渡す変更の中）、3.x の state（`packages/state/dist`）と state-next の両方の結合テスト、router の単体テスト 791 件と e2e 135 件（router の dist を一時的に作り直して流し、コミット済みの dist に戻した）。サイズ（gzip）: `auto.min.js` 13,251 → 13,367 B（+116）、`index.esm.js` 48,257 → 48,951 B（+694。最小化しない ESM で、コメントを含む）。どちらもワーキングツリーの src を一時の出力先で作って測った（コミット済みの dist は古い）。後から binder に渡されたルートの直下の構造テンプレート（ナビゲーションで入ったルート、state が先に束ねたページ）: **決定（2026-10-02、ユーザー）: 指摘者 D の案で #204 を緩めた**。binder プロトコルの `bind(subtree, options?)` に省略できる第 2 引数 `IWcsBindOptions` を足し（正本 `/protocol/binder.ts`、写しは `scripts/sync-protocol-types.mjs`。版は 1 のまま）、`{ range: true }` は「呼ぶ側が範囲を持ち運ぶ」の宣言。この router は `bindRouteContent` と `_offerInitialContentToBinder` で宣言を渡し、`<wcs-head>` は渡さない（要素 1 つだけを追う）。state-next は宣言があるときだけ #204 の確認を飛ばして描く（別々に渡された `if:`／`else:` は 1 つの連鎖）。宣言の無い呼び出し（古い router、`<wcs-head>`、ほかの挿入元）は従来どおり #204。3.x の state は第 2 引数を無視する（描かず、束縛の適用の失敗のまま）。確かめたもの: 遷移で入ったルートと入れ子のルートの直下の `for:`／`if:`+`else:`、state が先に束ねたページ、SSR の往復、3.x との組み合わせ、e2e 135 件。サイズ: state core +10 B（core.min.js、単独で測った差）、router `auto.min.js` 13,367 → 13,383 B（+16）。レイアウト（`<wcs-layout>`）の中のルート（2026-10-02 に直した。指摘者 D の調べ）: 遷移で入ると、`bindRouteContent` の時点では内容がまだレイアウトの outlet に入っていない（`LayoutOutlet` は `await layout.loadTemplate()` の後で中身を移す）。(a) 初めて入ったときのルートの内容が束ねられなかった（2 回目からは束ねる。3.x も同じ）。(b) **4.0 の退行**: レイアウトのテンプレート自身の束縛（`<b>{{ msg }}</b>` など）が、遷移で入ると二度と束ねられなかった（1 回目に空の outlet の要素が渡されて走査済みになり、後から入った中身が飛ばされる。3.x は 2 回目から束ねた）。直し方（router 側。binder プロトコルの D5「挿入の後に渡す」を守る）: `LayoutOutlet._initialize` が、中身を自分の light DOM に置いた後で、置いた要素を範囲を持ち運ぶ宣言付きで binder へ渡す（shadow の分岐は light DOM の子、shadow でない分岐はテンプレートを置いた直下の要素。binder が居なければ渡さない — `src/routeRange.ts` の `offerToBinder`）。3.x の state でも同じく直る。shadow root の中のテンプレートはページの state の対象外のまま。確かめたもの: 3.x と state-next で、初めての入場からルートの内容とテンプレートの束縛を束ね往復で重ならない、shadow／非 shadow、入れ子のレイアウト、着地、e2e 135 件。サイズ: router `auto.min.js` 13,383 → 13,413 B（+30。渡す箇所を 1 つにまとめた後）。既存の制限（3.x も同じ。README に書いた）: router と outlet が binder に渡すのは要素だけなので、ルート本文やレイアウトのテンプレートの直下の（要素に包まれていない）テキストの `{{ }}` は、遷移で入ると束ねられない（着地では state の最初の走査が束ねる）。要素で包めば束ねる。テキストノードも渡す形は採らない（テキストノードには走査済みの印が無く、再入場で描いた値〔`{{` を含みうる〕を束縛として解釈し直してしまうため） |
| `@wcstack/devtools` | **済み（2026-10-03）**: プロトコル v2 のままで、改修は不要（後付け 6 で確認）。型のずれを見るテスト（`packages/devtools/__tests__/protocol.typesDrift.test.ts`）は、v2 の型宣言を 3.5.4 の写し（`__tests__/fixtures/state-3.5.4-devtools-types.ts.txt`、凍結）と突き合わせ、4.0 のランタイムとは実物の形を突き合わせる — happy-dom の上で全部入りの入口を入れ、送られたイベント（4.0 が送る種別をすべて起こす）・要約・鍵付き購読・ソース・レジストリのキーが、消費側の宣言するメンバ（`absoluteAddress`・`binding`・`listIndex` の参照先と、聞き手の呼び出しも）を含むかを見る。4.0 が持たないもの（`getDeclaredBindings`・`listIndex.index`・`state:binding-cleared`・`propagation:*`・overlays の中身）は理由つきの表にし、現れたら落ちる。ci.yml は `packages/state` の変更で devtools と router（`routeRange.state.test.ts` も state の src を流す）も選ぶ |
| I/O パッケージ（41）の bootstrap | **済み（2026-10-01、§8）**: `setConfig` を state-next と同じ規則にした（知らないキー・型の違う値・定義していないタグ名で throw、何も当てない。undefined は飛ばす）。autoloader の読まれていない `scanImportmap` を消した。残り: 各 README の設定の節と移行ガイド（§5） |
| wcstack-skill（別リポジトリ） | `$scan` の削除、旧名の削除、`substr` の削除（`slice` へ）、イベントの委譲（バブリングするイベントの `currentTarget` がルート）と、委譲しない修飾子 `on*#direct:`（要素に直接付く。`#stop` で祖先のページ側のリスナーを止める、祖先の `stopPropagation()` に影響されない、外側の `#direct` は中の委譲のハンドラより先に走る）、コメント束縛（`<!--@@: path-->`）は 4.0 も支える（`enableMustache: false` のページでも束ねる。`<textarea>`・`<title>` の中は束ねない）こと、エラーの番号、`bootstrapState` から `$behavior` へ移った 3 キー、`$features`・root の `features=`・分割 auto（`dist/split/auto.js`）、全パッケージの `bootstrapXxx` が知らないキーで throw すること、autoloader の `scanImportmap` の削除などを反映し、プラグインの版を上げる。CSP の記述の誤りも直す（§3.1。4.0 を待たずに直せる） |

### 3.1 wcstack-skill の CSP の記述（2026-09-28）

docs/csp（ja / en）と README で直した誤り 2 つ（§8 の 2026-09-28）が、wcstack-skill にも残っている。3.x の挙動についての記述なので、4.0 を待たずに直せる。正本は docs/csp（ja / en）。

- 誤り 1: 「ページの nonce では救えない」。実際は、state／router を読み込む `<script>` に nonce を付ければ、blob: の import はその nonce を引き継いで通る。nonce を付けられないときだけ `script-src blob:` か `src=` が要る（ガードには `src=` が無いのはそのまま）。
- 誤り 2 は skill には書かれていないが、足すべき事実: `<wcs-state>` の中の `<script type="module">` はブラウザも評価するので、トップレベルのコードが 2 回走る（CSP の有無によらない）。トップレベルに副作用を置かない。

手元の写し（`~/.claude/skills/wcstack-app`）で見つけた、直す場所:

| ファイル | 行 | 今の記述 | 直す向き |
|---|---|---|---|
| `SKILL.md` | 58 | 本番／CSP の項: 「a page nonce does not help」「Route guards are blob:-only with no `src=` escape」 | state／router を読み込む `<script>` に nonce を付ければ blob: は要らない |
| `SKILL.md` | 196 | 落とし穴の表: 「the page nonce does not carry over」 | 同上 |
| `references/state-binding.md` | 77 | 表: 内包 `<script>` の要求が `script-src blob:` だけ | 「state を読み込む `<script>` に nonce、または `script-src blob:`」 |
| `references/state-binding.md` | 79 | 「The page's nonce cannot rescue method 5」 | nonce で救える。`src=` は引き続き推奨（blob: も nonce の受け渡しも要らず、2 回の実行も起きない） |
| `references/state-binding.md` | 81 | 「`<wcs-guard-handler>` is blob:-only with no escape hatch」 | router を読み込む `<script>` に nonce を付ければ通る。`src=` が無いのはそのまま |
| `references/state-binding.md` | 630 | まとめの 16: 「the page nonce does not carry over」 | 誤り 1 と同じ |
| `references/router-and-scaffold.md` | 180 | 「Guards force `script-src blob:` under a CSP」 | 81 行目と同じ |
| `references/router-and-scaffold.md` | 434 | まとめの 10: 「Route guards require `script-src blob:`」 | 81 行目と同じ |

あわせて足すとよいもの:
- 分割エントリの CSP（docs/csp §2.1）: 要るのはホストの許可だけ。README の例（import map とインラインの起動スクリプト）は、2 つに nonce かハッシュが要る。
- Firefox では、3.x の state と 3.3.0 までの router が CSP を断定できない（非断定の文面になる。docs/csp §9）。

### 3.2 3.5 の準備で見つかった 4.0 側の課題（2026-10-02）

R3 の決定（3.5 を最後の minor にする）に沿って、main から 6 つの PR を出した（wcstack#403 CSP の文書、#404 router の範囲の移植、#405 state の `[wcs/v4-migration]` 警告、#406 全パッケージの bootstrap の警告、#407 lint の 4.0 への案内、#408 移行ガイド。wcstack-skill#27 は CSP の記述）。その検証で見つかった、このブランチ側で直すもの:

2026-10-03 に main の 3.5.0（`dda6320c`）を取り込んだ（§8 の「main の 3.5.0 の取り込み」）。**済み** はその取り込みで片付いたもの。

| 対象 | 内容 |
|---|---|
| SSR（高） | **済み（2026-10-03、research/fix-runtime）**: 版の違う出力（3.x の `@wcstack/server` のもの）はスナップショットを捨て、`legacy()` が 3.x の印を外して（行・枝を除き、テキストの印をコメント束縛に、テンプレートの印を戻し、`data-wcs-ssr-id` を外す）クライアントで描く。ページから配線した Light DOM のコンポーネント（丸ごと・部分マウント・私有のキー・入れ子）は、ホストの配線を通してパスを戻す。印の正規表現は 3.x と同じ `^@@wcs-(?:for\|if\|elseif\|else):`、終わりの印が無い始まりは触らない。テンプレートの外のテキストはフィルタを失う（警告と移行ガイド §3.6）。**3.5.3 の版の門（2026-10-03、research/ssr-3x-353）**: `<wcs-ssr version>` が 3.5.3 以上（プレリリース・読めない版は前と数える）なら、テキストの印は 3.x の #373 でフィルタ込みの式（Light DOM の子では子の語彙）なので `own()` を通さずそのままコメント束縛にし（`state.x: v; state.v: w` の子が `host-v / host-v` になる読み違えを直す）、コメントに入らない式（`--`）でパスに戻った印は私有のキー（`#mN.`）だけ配線で戻し（配線したキーは子の語彙として読む制限、§3.6）、警告のフィルタの文は 3.5.2 までの出力にだけ付ける（ssr の後付け +52 B）。ゴールデンは `scripts/ssr-3x.mjs`：`ssr-3x.json`（3.5.0 の dist で生成、凍結）と `ssr-3x-353.json`（3.5.3 の dist）・`__tests__/ssr-3x.test.ts`。**3.5.4 の出力（2026-10-03、research/ssr-3x-354）**: 3.x の #427 でコメントに入らない式の印は Light DOM の子が書いたパス（3.5.3 は `#mN.other`・`user.name` とページのパス）になり、上のそのまま読む扱いで値がフィルタ抜きで出るので、配線したキーが空のままになる制限は 3.5.3 の出力だけに残る（`legacy()` の変更なし・サイズ不変、`#mN.` の戻しは 3.5.3 のために残す。ゴールデンは `ssr-3x-353.json` も凍結し、3.5.4 の dist で `ssr-3x-354.json` を足した）。逆（server 4.0 ＋ client 3.x）は実測して移行ガイドに書いた（テンプレートの外の `data-wcs` 属性の束縛だけが追従し、テキスト・行・枝はサーバの HTML のまま）。ssr の後付けは 3,703 → 5,071 B（2026-10-03、3.5.3 の版の門まで） |
| 旧フィルタ名（中） | **済み（2026-10-03、research/fix-runtime）**: 診断の後付けに旧名の表（`diagnostics/explain.ts` の `RENAMED_FILTERS`。3.x の `builtinFilterAliases` の 10 項目）を持たせ、`"uc" was renamed "upper" in 3.2 and removed in 4.0 — write "upper".` と案内する。旧名と `substr` には did-you-mean を出さない。ページが旧名を自分で登録すれば、それが使われる |
| lint（中） | **済み（2026-10-03、research/fix-lint）**: 読める `src=`（`.js` は `.ts` を先に）とインラインのボリュームのキー・メソッドを、root の `$watch` と束縛の既知のパスに足す。読めない state（読めない `src=`・素のリテラルでない／spread・読み込み元の無い要素。読めた空の state は「読めた」）のマウントパスの下とその祖先、読めないページの root の持ち分は黙る（`<template>` の中と `bind-component` はページの root の判定に数えない）。root の `$watch` は自分の木のボリュームと照合する（自前の root を持つ最も内側の `<template>`。route・レイアウトの雛形の中のボリュームはページの root）。stateSchema があれば schema で判定するが、読めない state のハンドラは除く。`wcs/delegated-current-target` もボリュームのメソッドを見る。`wcs-schema` はインデックスシグネチャの型を `{}` にする（main も #421／#422 で同じ修正）。リポジトリの `wcs-validate` は CI の 76 件で変わらず、e2e を含む 89 件では `e2e/fixtures/mount-volume.html` の誤検出 2 件が消えた。既知の制限: ページの root が読めるかの判定は文書全体に効く（読めないページの root があると、読める宣言的 shadow root の中の打ち間違いも黙る。逆も）。計算キーだけのリテラルは「読めたが空」。3.x の lint にも `src=` の同じ穴があるが、そのまま移せるのは `statePathResolver.ts` だけ（ボリュームの `$watch` が相対で動く、メソッドを接ぎ木しないなど、規則が違う） |
| lint | **済み（2026-10-03）**: `substrRewrite` は 2 つとも 0 以上の整数リテラルのときだけ具体形を出す（負の length は一般形だけ）。`bindingValidator.test.ts` に `2,-3`・`2, -1`・`1.5,2` を足した。元の指摘: `substrRewrite`（`removedNames.ts:71-77`）が負の length を許し、`substr(2,-3)` を `slice(2,-1)` と案内する。具体形は 0 以上の整数リテラルだけにする（3.x の #407 はそうした） |
| lint | **済み（2026-10-03）**: 新設 `wcs/delegated-current-target`（warning）。#407 の判定（`scriptAst.ts` の `readsEventCurrentTarget` — acorn、最初の `await` の被演算子まで）と、要素の文脈を 1 回の走査で決める `forContext.ts` の `analyzeElementContexts`（router の route の `<template>` は対象、自前の `<wcs-state>` を持つ `<template>` は対象外）を移した。委譲されるイベントの表（`bindingValidator.ts` の `DELEGATED_EVENTS`）は `dom/view.ts` の `BUBBLING` とテストで突き合わせる。#203 の `outerHTML:` もこの走査に載せ、route の中の `for` / `if` も報告するようにした。テストは `__tests__/delegatedCurrentTarget.test.ts`、lint の smoke に 1 件。`examples/state-tilt-maze` は main の `on*#direct:` の形を取り込んだので、リポジトリの `wcs-validate` は 0 error・102 warning・26 info のまま。元の指摘: 委譲されるイベントのハンドラが `event.currentTarget` を読む形を、4.0 の lint は検出しない |
| router | **済み（2026-10-03）**: router の src とテストは main の #404 を取った（45861afb を置き換える）。binder への `{ range: true }`（`ROUTE_RANGE`）も #404 にある。このブランチに残したのは `routeRange.stateNext.test.ts`（state-next との結合。パラメータの変化で表示中のルートを持ち出して戻しても、直下の `for:` / `if:`+`else:` の行と枝が並びを保ち重ならないテストを 1 件足して 10 件）と、`routeRange.state.shared.ts` の「両方のエンジンで流す」の注記。router は 825 件すべて通過。元の指摘: #404 で 3.x に移植するときに直した点を、このブランチの router にも入れる: 表示中のルートの再表示（パラメータの変化）は範囲を取り出して戻す（45861afb は「動かさない」ので、実ブラウザで直下のカスタム要素が再接続せず、`connectedCallback` で新しいパラメータを読めない）／表示するすべてのルートにパラメータを割り当ててから置き、再表示の子は親と一緒にだけ動かす（入れ子の子が古いパラメータで一度つながる）／`hideRoute` を冪等に（2 回で描いた行を失う）／動かすノードを先に決める（移動中の `disconnectedCallback` で無限ループや `appendChild(null)`）／一度置いたルートは書かれたノードから置き直さない（終了の印を消されると、state がアンカーに置き換えた template が戻る）／印が無いときの範囲はほかのルートの印で止める |
| router | **済み（2026-10-03）**: main の `deepClone` の配列の扱いを、このブランチの（投げる）`config.ts` に入れた。main の `config.test.ts` のテストがそのまま通る。元の指摘: `getConfig().basenameFileExtensions` が配列でなく `{ "0": ".html" }`（`deepClone` が配列を扱わない。cda5f99c の router にも同じ）。#406 で 3.x は直した |
| 例 | **済み（2026-10-03）**: main の書き換え（`state-intersect-scroll` の `$watch`、`state-tilt-maze` の `on*#direct:`）を取った。元の指摘: `examples/state-intersect-scroll` の `$scan`（4.0 では読み込みで throw）。#405 で `$watch` に書き換えた。このブランチの例も同じ形に |
| 文書 | マウントしたコンポーネントの `$commandTokens`・`$eventTokens`・`$on`・`$errorCallback` は 4.0 では動く（3.x は動かさず警告した）。移行ガイド（`docs/migration-v4(.ja).md`、2026-10-03 の取り込みでこのブランチにも入った）に書いた。README は残り |
| 初期化の失敗 | **済み（2026-10-03、research/fix-runtime）**: (a) 失敗の見出しは要素とソースを名指す（`[@wcstack/state] <wcs-state src="…"> failed to initialize.`、#49。1 回だけ）。束縛を組み上げた後の失敗は `$connectedCallback failed.`（#50）として出し、`connectedCallbackPromise` は reject、`getBindingsReady` は resolve。(b) DCC の定義と `bind-component` の失敗は reject する（ボリュームは 3.x と同じく resolve — `Claimed.lenient`）。引き取られた要素も、組み上げた時点で `getBindingsReady` が resolve する（`Claimed.start(state, built)`）。根が失敗したときに配線していたコンポーネントは、3.x では `connectedCallbackPromise` が決着しなかったが、4.0 は reject する（`@wcstack/server` の `renderToString()`・`@wcstack/testing` の `mount()` も reject）。移行ガイド §3.4・§3.5・§4.2 |
| lint（取り込みのレビューで見つけたもの） | **済み（2026-10-03、research/fix-lint）**: (a) schema の数値の段は、親が配列のときだけ `*`、そうでなければ素のキー。(b) #203 と `wcs/delegated-current-target` は、中身を束ねる state がある template の中だけを見る（自前の state・`<wcs-router>`・`<wcs-layout layout>`。router の既定のタグ名と `enableShadowRoot: false` を前提とし、README に書いた） |
| main との統合 | **取り込んだ（2026-10-03、3.5.0）**: vscode-wcs は 4.0 の規則を基にした（`indexPath.ts` はこのブランチの版。1.20.0 / 1.21.0 の 3.x の規則と `wcs/v4-migration` は持ち込まず、4.0 でも成り立つ部品だけを移した — vscode-wcs の CHANGELOG の Unreleased）。`public-surface.test.ts` の比較元（`packages/state/dist`）は main の 3.5.0 の dist になり、手を入れずに通る。**済み（2026-10-03）**: 3.4 / 3.5 の state の修正が state-next でも成り立つかの確認は、下の「3.x の修正の確認」の行。元の指摘: main は 3.4.0（#379・#393・#394 など）と上の 3.5 の PR で進む。取り込むときに、vscode-wcs の 1.20.0 と 4.0 への切り替えがぶつかる（`indexPath.ts` は両側で新規）、3.4 の修正が state-next でも成り立つかの確認、`public-surface.test.ts` の比較元を 3.4 の dist に |
| 3.x の修正の確認（2026-10-03） | 3.4.0〜3.5.1 の state の修正のシナリオ 676 件を state-next に移した（`__tests__/regression-3x-*.test.ts` の 10 ファイル）。643 件はそのまま成り立ち、成り立たなかった 33 件は次で直した（意図した失敗は 46 → 15 件。残りは 3.x 由来ではない既知の制限）。**engine**（research/fix-engine）: #332 先頭が数値のキー、#388 字面どおりの getter の誤報、#366 getter・数値のパスの `$eqIndex`、#362 写しから元の配列に戻ったときの保った行、#370 `for:` のフィルタは正本パーサが `[wcs/binding-syntax]` #121 で拒む（lint も報告し、後続の診断は重ねない）。**temporal**（research/fix-chains）: #354 `$stream` の再開を含む循環でページが固まる（打ち切って報告）・打ち切りの遅れ・3.x と同じ 33 段、#338 打ち切りの DevTools のイベントと遅れた適用の循環（`carried`）、#389 残った行の行 getter の `$watch`（値が変わったときと、行の外で読んだものが変わったときだけ）。**components**（research/fix-components）: #367・#368 消えた行のコンポーネントが別の行を読む、#331 切り離したメソッド、3.x の #417・#419（`<wcs-state>` だけの差し替えは古いエンジンを引き継ぐ）、cc／dc の対。**SSR**（research/fix-ssr-hydrate）: #258-5 ハイドレーションで行・枝の中のカスタム要素を切断しない。**runtime**（research/fix-runtime）: #411 の見出し・DCC と `bind-component` の reject、#361。方針の決定: #379 は 4.0 の振る舞い（配列を持つ外側の行ごとに発火）を移行ガイドに書いた／#361 は投げる setter でも知らせる／#338 の遅れた適用は「数え直さない」ではなく `carried`（正当な形を打ち切ったため）。残り（後続）: なし（2026-10-05 の既知の制限の作業で、ここに挙げていた 6 つをすべて直した。#362 の `was` の判定は書き込みの時点で行をそろえる形に置き換えて外した — §8「既知の制限の解消」）|

3.x 側で見つかったが 3.5 の PR に入れていないもの（起票の候補）: 3.x の state の binder の `bindNow`（`bindings/binder.ts:57,69-72`）は、自分に `data-wcs` を持つ要素の後ろの兄弟の構造テンプレートを、集める前に普通の束縛として登録するので、ナビゲーションで入ったルートでその `for:` が描かれない（回避はルートの本文を 1 つの要素で包む。router の README に書いた）。

## 4. ビルド・CI・サイズ・計測

- **済み（2026-10-03、research/gates-4x）**: 4 つの検査を 2 つにまとめて作り直した。`scripts/check-state-size.mjs` は dist だけを読み、相対の上限（基準値＋3 %＋任意の slack）と絶対の上限 2 つ（`dist/core.min.js` ≤ 20,000 B、`dist/define.js` ≤ 1,024 B）を見る。`scripts/check-state-coupling.mjs` は src を esbuild でメモリ上に束ね、metafile から次を確かめる: 後付けが自分以外のコードを持たないこと、core の入口が後付けに届かないこと、core ↔ 後付けの import の一覧、評価時に処理を走らせるモジュールの一覧。`check-state-split.mjs`・`audit-state-tech-coupling.mjs`・`audit-state-tech-helper-import.mjs` と `state-split-baseline.json` は外した。helper の検査は `/define` を測る。4.0 の `.` は、`defineState` だけを import しても約 21 KB（gzip）が残り、tree-shake されない（`element.ts` が import だけで残る）ため。数値と規則は CLAUDE.md。以下は元の記述。
- 3.x の `@wcstack/state` の CI の検査 4 つを、新しい出力の形に合わせて作り直す（`--update` で基準値を取り直すだけでは足りない。どれも `packages/state` の 3.x のビルドを前提にしていて、今は state-next を測らない）。
  - サイズの検査（`scripts/check-state-size.mjs`・`scripts/check-state-split.mjs`）と基準値（`scripts/state-size-baseline.json`・`scripts/state-split-baseline.json`）。`check-state-split.mjs` は `dist/split/**.js.map` を読み、3.x の src のディレクトリを後付けに割り当てる（`FEATURE_BY_DIR`）が、state-next はソースマップを出さない。
  - 結合の検査（`scripts/audit-state-tech-coupling.mjs --check`、基準値 `scripts/state-coupling-baseline.json`）。パッケージの `tsconfig.json` で tsc に出力させて import のグラフを読むが、state-next の tsconfig は `noEmit: true`。
  - helper だけの import のサイズの検査（`scripts/audit-state-tech-helper-import.mjs --check --max-gzip 1024`）。パッケージの `rollup.config.js` を import して組むが、state-next には無い（esbuild の `build.mjs`）。
  - core の上限（`dist/core.min.js` の gzip ≤ 20,000B）を確かめる検査も、今は無い（`build.mjs` が表示するだけ）。作り直すときに検査に入れるかを決める。
- **済み（2026-10-03、research/release-4x）: rc のリリースの経路（R8）。** `release.yml` の `version_type` に `premajor-rc`（3.5.4 → 4.0.0-rc.1）・`prerelease-rc`（4.0.0-rc.N → rc.N+1）・`release`（4.0.0-rc.N → 4.0.0）を足した。版の計算とガードは `scripts/compute-next-version.mjs`（semver の順序で計算する。それまでの `sort -V` と `IFS=. read` はプレリリースの後ろの部分を読めなかった）、テストは `scripts/compute-next-version.test.mjs`（`node --test`。ci.yml の `release-plan` と、release.yml の「Plan the release」の最初で流す — research には CI が走らないため）。rc は `npm publish --tag next`、GitHub Release は prerelease（リリースノートの起点は上げる前の版のタグ）、版を上げたコミットとタグは実行したブランチへ push する（`git push origin "HEAD:refs/heads/$GITHUB_REF_NAME"`。ブランチ名は環境変数で渡し、`${{ }}` では埋め込まない — git の ref は `$(...)` を含められるため）。安定版（patch / minor / major / release）は従来どおり `latest` で、main からだけ、main へ push。**ガード**（どれも install・build の前に止める）: (a) state の dist が 4.0 のエンジン（`wcs-manifest.json` の `behaviorOptions`）なら major < 4 を拒む（逆に 3.x のエンジンで 4 以上も拒む。ビルドの後に新しい manifest でもう一度確かめる）／(b) 安定版は main 以外から拒む（4.x に限らない — それまでの `git push origin HEAD:main` は、ほかのブランチから実行するとそのブランチを main に push していた）／(c) プレリリースは main から拒む（main は安定版だけを持つ。rc のコミットが main に入ると、main の次の 3.x の patch が rc から計算される。main の 3.x のコードを 4.0.0-rc として出すこともない。4.0.0 の後に rc が要るときは main から切ったブランチで出す）／タグの ref は拒む／今の版に合わない bump（rc に patch / minor / major — `release` を使う、安定版に `prerelease-rc` / `release`）も拒む。**内部の依存の範囲**（`scripts/align-internal-dep-ranges.mjs`）: 安定版は `^X.Y.Z`、rc は rc の版そのもの（`4.0.0-rc.1`）。`^4.0.0-rc.1` は以後の 4.0.0-rc.N と 4.x に合うので、server rc.1 が state rc.3 と組める（semver で確かめた）— rc どうしは互換を壊しうるし、SSR の版の門は major.minor しか見ない。rc はそろって出るので、`@next` を入れれば同じ rc の組になる。**npm の trusted publishing**: 登録はリポジトリと workflow のファイル名だけ（`scripts/npm-trust-setup.mjs`、`environment` なし。npm にブランチの制限は無い）で、GitHub 側も environment・ブランチの保護・ruleset は無い（2026-10-03 に API で確かめた）ので、research から実行しても公開でき、push も通る。provenance には research のコミットが載る。SRI（`generate-sri.mjs`）は版の文字列を URL に入れるだけで、rc でもそのまま動く（`--version 4.0.0-rc.1` で確かめた）。**レビューの指摘で足したもの（2026-10-04）**: 新しい major が `latest` に載るのは `release`（rc の列の終わり）だけで、`major` はいつも拒む（research を最初の rc の前に main へ入れても、main の `major` で 3.5.4 → 4.0.0 を `latest` に出せない）／プレリリースは `research/state-engine` と `release/*` からだけ／`v<X.Y.Z>` のタグがあれば `prerelease-rc` を拒む・目標の版のタグが既にあれば拒む／Plan と公開の直前で、ブランチがディスパッチの時点の SHA（`$GITHUB_SHA`）から動いていないことを `git ls-remote` で確かめる／目標の版が npm にあるのにタグが無い（前の実行が公開して push の前に止まった、部分的なリリース）なら Plan で拒む — 戻すのは人の判断／`concurrency: release`（途中で取り消さない）／リリースノートの起点（`previous_tag_name`）は計画が決める — 安定版は rc でない最後の安定版のタグ、rc は上げる前の版のタグ。rc のノートの先頭に `npm i @wcstack/state@next`・CHANGELOG の `[Unreleased]`・移行ガイドへの案内。テストは 3.x の木でも通る（エンジンの判定は木がビルドするエンジンと突き合わせる）。dry run は npm・gh・`git ls-remote` / `push` をスタブにして（PATH の先頭にあることを `command -v` で確かめ、本物の npm は届かないレジストリに向ける）、research と main の木で流した。**main への移植**（同日）: main の release.yml にはガードが無く、`major` で 3.x のエンジンが 4.0.0 として `latest` に出る（4.0.0 は二度と使えなくなる）、ほかの ref から実行するとその HEAD を main に push する。`origin/main` から切った `chore/release-guards` に、同じスクリプト・テスト・`align-internal-dep-ranges.mjs`（どれも同じファイル）と Plan の段・再確認・ブランチの確認・`concurrency`・ci.yml の `release-plan` を移した。入力は patch / minor / major のままで、research の写しとの違いは入力と private のパッケージを外す段だけ（4.0 のマージで機械的に合わさる）。main の patch / minor は従来の計算と同じ版になる（dry run で確かめた）。PR は調整役が開く。
- `release.yml` と `ci.yml` のビルド手順を合わせる。state-next は `tsc`＋Rollup ではなく esbuild（`build.mjs`、短縮名の表 `mangle.mjs`）と、その後段の terser（`minify.mjs`）。state を最初にビルドする順序（lint と typescript が取り込むため）は変わらない。
- 4.0 の成果物で、性能とサイズを記録し直す（公式 js-framework-benchmark、DOM 直接との比、`bench/run-all.sh`）。

## 5. 文書

| 文書 | やること |
|---|---|
| `packages/state/README.md`・`README.ja.md` | 新エンジンの規範文書として書き直す。変わった約束: `$scan` の削除、旧名の削除、イベントの委譲（と、委譲しない修飾子 `on*#direct:`。2026-10-02）、要素への書き込みの位置モデル、無いキーへの書き込み、再セットで無いパスは空、エラーの番号、後付けの入口と「状態を定義する前に install する」。「設定」を bootstrap（表記: タグ名・束縛の属性名・コメントの接頭辞・`locale`・`enableContractAnalyzer`）と状態の `$behavior`（振る舞い）に分ける。「分割エントリ」に分割 auto（`dist/split/auto.js`、import map 無しの 1 行）と、`features=`（定義の前に要る scopes・開発環境の diagnostics／devtools）と `$features`（その状態が要る後付け）の役割の違い。品質改善のサイクル 3（2026-10-02）で書くこと: 安全の方針（E13）— state は値をサニタイズしない。`href:`・`src:`・`attr.href:` に入る `javascript:` の URL、`attr.on*:` に入るハンドラの文字列は、CSP（`script-src` から `unsafe-inline` を外す）と作者の検証で防ぐ（`attr.on*:` は拒まない。2026-10-02 にコア担当が決めた。CSP の下ではどのみち動かず、書かれにくい形で、拒む検査はサイズに見合わない）。利用者の HTML は `textContent:` か、サニタイズした上で `innerHTML:`／`html:` に入れる／利用者のコンテンツをサーバのテンプレート（SSR でないもの）やページのマークアップに直接埋めない。ページの走査がその中の `{{ … }}`・`data-wcs`・コメント束縛 `<!--@@: x-->` を束縛として読む（CSTI。コメント束縛は `enableMustache: false` でも束ねるので、mustache を切っても防げない。後続の `data-wcs-ignore` は §2.4）／SSR の制限（E11）: スナップショットは JSON なので、`Date`・`Set`・`Map`・クラスのインスタンスは文字列か素のオブジェクトになって、クライアントの値を上書きする（3.x も同じ）。SSR する状態には JSON の値を置き、`Date` などは getter で組み立てる（`get created() { return new Date(this.createdIso); }`）／SSR の出力のコメントを取り除かないこと（html-minifier の `removeComments` など、後段の HTML の圧縮を含む）。テキストの束縛と行・枝の印はコメントなので、取り除くと注入とハイドレーションの崩れの原因になる（値の中の `{{ }}` がクライアントで束縛として読まれ、行や枝の引き取りも崩れる） |
| 移行ガイド（`docs/migration-v4.md`・`.ja.md`） | **済み（2026-10-04、research/guide-4x）: rc / 4.0 のガイドに仕上げた。** プレビューの断り書きを rc（`next` タグ）の案内に替え、「マークアップの誤りで初期化が止まる」は 4.0 の挙動として確定（コードで確認）、§5 を「既知の制限」として R9 の後続（コードで確認したもの）と回避策で書き直した。`$watch` の行の発火（`for:` / `$listKeys` 不要・行 getter の先行評価・丸ごとの代入は入ってきた行だけ）、`wcs/delegated-current-target`、ボリュームの `data-wcs`・既存パスへのマウント・`mount` の変更、`/core` の 24 フィルタ、`/define`（A1）、レイアウトの先頭の `for:` / `if:` を足した。以下は元の記述。main から入った（#408、3.x の利用者向けのプレビュー）。残りは 4.0 の実装に合わせて仕上げること。 当初の計画: 新しく作る。承認済みの簡素化（volume の注入、volume に書いた `$watch` などがエラー、SSR のインライン snapshot と値の表、`listPaths` などを core に入れない、私有データは要素ごと）と、3.3.0 の不具合を直した差（#319〜#324 など）を並べる。設定の 3 キーが `bootstrapState` から状態の `$behavior` へ移る（切り貼りで済む）、`debug`・`commentTextPrefix`・`enablePropagationContext` が消える、`bootstrapState` が知らないキー・型の違う値で throw するようになる。全パッケージの `bootstrapXxx` も同じ規則で throw する（これまでは黙って無視。`tagNames` の中の知らない名前・文字列でない値も）。autoloader の `scanImportmap` が消える（渡しても効果が無かった）。品質改善のサイクル 1（2026-10-01）で足す差: マウントした部品の `$recursion` は警告ではなくエラー（`[wcs/mount-dollar-declaration]`）／`$listKeys` は部品自身の一覧に効く（3.x は動かず警告）／volume のメソッドをパスで呼べる（`onclick: p.m`、`this["p.m"]`。3.x はメソッドをツリーに出さなかった。4.0 はパスの accessor なので、`Object.keys(p)` には出ない）／カスタム要素の `on*:` も、バブルするイベントは委譲する（`currentTarget` はルート。ハンドラは内側から順に呼ばれ、内側の `#stop` で外側が止まる）。バブルしないで dispatch されたイベント（`bubbles: false` の `CustomEvent` など）だけは要素の上で拾い、その `currentTarget` は要素／同じオブジェクト・配列を表示する束縛は、`$postUpdate` や同じ参照の再代入で描き直される／制限: 再セットの後、`Object.keys(this)`・`in`・`delete`・`JSON.stringify(this)` は古い状態を見る／行の中の委譲イベントで、要素かその祖先の手前に構造のアンカー（`if:`／`for:`）があるとき、または要素がカスタム要素の中にあるときは、ハンドラを要素に置く（`currentTarget` はほかの委譲と同じくルート。要素に置いたハンドラも、ルートの委譲のリスナーから呼ばれる）／`textContent:`・`innerHTML:` の値の中の `{{ }}` や `data-wcs` は束縛として解釈しない（3.x と同じ）／`createStateAsync("readonly")` は `$setAll` と書き込みの `$resolve` を拒む／中身を束縛する要素（`textContent:`・`text:`・`innerText:`・`innerHTML:`・`html:`）の子は、ページでもテンプレートの中でも束縛しない。中の `{{ }}`・`data-wcs`・構造のテンプレートは文字どおりに残る（制限: `#init=element`・`#init=none` で最初の値を当てずに残した子も同じで、作者が書いた子の `{{ }}`・`data-wcs` は束縛されない。SSR でサーバが後から値を書いた中身を束ねないため。中身を束縛する要素の中にマークアップを書くときは、別の要素に分ける）／束縛した要素の子は、束縛の前からあったノードだけを走査する（要素の中で移ったものを含む）。束縛（カスタム要素のプロパティの setter など）が足したノードは走査しない／行の中で束縛を付けるときに失敗すると（未宣言のトークンやメンバー、`#init=auto` の読みの失敗など）、行全体ではなく、その束縛の失敗として `$errorCallback` に届き、行は組み上がる。`info.path` はふつう束縛のパスで、`command.` の束縛では `"$command.<名前>"`（3.x と同じ）、eventToken の束縛ではトークン名。ただし同じ設定の誤りでも、ページの直下（根の mount の走査）では今も例外で、根の要素ごと初期化に失敗する（行の中との食い違いが残る）／1 つの要素に複数のハンドラがあるとき、2 つ目以降は 1 つ目が `stopPropagation` しても呼ばれる（DOM と同じ）。外側の要素のハンドラは呼ばれない／HTML の書き込み先（`html:`・`innerHTML:`・`outerHTML:`・`srcdoc:`）は、同じオブジェクトが来ても書き直さない（上の「同じオブジェクトは描き直す」の例外）／SSR の `outerHTML:`・`outerText:` は、サーバでは当てず、クライアントで当てる。サーバの出力には要素が書いたまま（`data-wcs` 付き、値なし）で載るので、その値は SEO や JavaScript の無い表示には出ない／`for:`・`if:` のテンプレートの中の `outerHTML:`・`outerText:` は、初期化のときに `[wcs/template-syntax] #203` で失敗する（3.x は 1 回だけ当てていた。行と枝はノードを位置で持つため）。代わりに、包む要素に `innerHTML:` を付ける。ページの直下では従来どおり使える。lint・VS Code 拡張も静的に検出する（4.0 に切り替えた lint。実行時の文面にも lint への誘導が付く。§3）／binder プロトコルの `bind()` は、渡されたサブツリーのマークアップの誤り（#101・#203・部品に後から届いた結線など）で投げず、誤りを `console.error` に出す。誤りより前の部分は束ねられ、後ろは束ねられない。誤りを含む要素（祖先）の束縛は付く。router のナビゲーションや `<wcs-head>` の更新は途中で止まらない。ページの初回マウントでの誤りは、従来どおり `<wcs-state>` の初期化を失敗させる。初期構築の前に binder に渡された、誤りを含むサブツリーも、初期化を失敗させない（console に報告する）／ページの直下の `outerHTML:`・`outerText:` の要素の中に作者が書いた子は束縛しない（置き換えでページから外れるため。表示は変わらない）。差ではないもの（3.x と同じ挙動。4.0 の開発中に壊れていたのを直した）: SSR で、スナップショットを持つ根では、volume がマウントパスのサーバのデータを採用する（D14）。品質改善のサイクル 2（2026-10-02）で足す差（後付け）: `$listKeys` の取り直しで、1 段のパスにならないフィールド名（`@odata.etag`・`2fa`・`a.b`）と行の getter と同じ名前のフィールドは、残した行にそのまま入り、行がまるごと描き直される（以前はパスとして書き、`__proto__.x` のような名前で `Object.prototype` を汚せた・途中で投げた）。JSON の自前の `__proto__` キーは写さない／`$watch` の getter の下のパス（`current.name`、`items.*.info.label`）が、getter の変化で発火する（以前は発火しなかった）。行の getter への watch は、行のオブジェクトの差し替え・`$postUpdate("items.1")` でも発火する／SSR の引き取りで、サーバの行の形が計画と合わない行（Light DOM の要素が子を先頭に足す、`<tbody>` を書かない表の `<tr>`）は、引き取らずにクライアントで作り直す。隣り合う別々の `if:` の連鎖も、それぞれの枝を引き取る（以前は取り違えた）。同じくサイクル 2 の差（core）: `$postUpdate` は、その下の `$eq`／`$eqIndex` の購読にも届く（3.x と同じ。前の値が分からないので、全キー・全行を無効化する）／`$eqIndex` の元のパスが getter かその下にあるときは、追跡付きの読みとして振る舞い、祖先のオブジェクトを置き換えても選択が動く／再セットした状態に、描いている一覧のキーが無くても、再セットは途中で止まらない（`for` の失敗として報告し、その一覧は前の行を残す）／binder（router のルート内容、`<wcs-head>`）に直接渡された構造のテンプレート（`for:`・`if:`・`elseif:`・`else:`）は、呼ぶ側が範囲を持ち運ぶと宣言したとき（`bind(subtree, { range: true })`。この版の router が渡す）だけ描き、宣言が無ければ描かずに `[wcs/template-syntax]` #204 として console に報告する（2026-10-02 に緩めた。§3 の router の行）。要素で包めば描く（3.x はこの形を一度も描かなかった。直下の `if:`／`else:` を 1 つの連鎖として描くとした前回の記述は、この拒否で置き換えた）。binder の `bind()` は、文書に接続していないサブツリーを無視する／ネイティブ要素の `command.`・`eventToken.`・`...:` は、定義を待たずにその場で #1202／#1501 として拒む（ページでは初期化の失敗、行では束縛の失敗）／遅れて定義された要素の束縛の失敗と適用の失敗は、定義された時点で `$errorCallback`（無ければ console）に届き、`$renderedCallback` も呼ばれる。定義の遅れたタグを持つ行が多くても、定義されたときの `$renderedCallback` は 1 回にまとまる／定義されないタグを持つ行を消すと、その行は GC される（3.x の DefinitionCoordinator と同じ性質）。品質改善のサイクル 3（2026-10-02）で足す差: イベントの委譲（2026-09-25 の決定）で起きる 2 つの形（F4）— (a) `onclick#stop:` の `stopPropagation` はルートで呼ばれるので、ページ側のコードが祖先の要素に付けたリスナーを止められない（クリックできるカードの中の `#stop` のボタン）。(b) ページ側のコードが祖先で `stopPropagation()` を呼ぶと、その中の `onclick:` は一度も呼ばれない（モーダルの中身がオーバーレイへのクリックを止める形）。双方向の入力は要素に直接付くので動く。3.x は (a) で止まり (b) で呼ばれた。その束縛だけ 3.x と同じにするには `on*#direct:` を書く（サイクル 5 の項。§2.4 の決定）／4.0 は `for:` の行と `if:` の枝の要素から `data-wcs` を外す（3.x は展開したパス付きで残していた）。`[data-wcs…]` で行を選ぶ CSS や e2e のセレクタは、クラスなど別の印に替える（F8）／SSR（後付け）: ページの直下で束縛した Light DOM のカスタム要素が値から描いた子は、サーバの出力に入れない（クライアントで描く）。クライアントがそれをページのマークアップとして読み、利用者の `{{ … }}` や `data-wcs` を束縛してしまうため（E2）。作者が書いた子の中（`.slot` など）に値から描いたものも同じ（サイクル 3 の再検証、R3-5）。作者が書いた子（`{{ }}`・`for:`・`if:` を含む）と、`{{` を含まない文字は残る。中身を束縛するカスタム要素（`innerHTML:`・`textContent:` など）の値は、ネイティブの要素と同じく残る（R3-6）。子を自分で包み直す要素は、包んだ要素ごと外れるので SSR と併用しない／SSR（後付け）: `<textarea>`・`<title>` の中の `{{ }}` は、サーバでは値を出し、元のテンプレートを `data-wcs-raw` 属性で運んでクライアントで束ね直す（以前は印のコメントが文字として見え、値の中の `{{ }}` が束縛された。E5）。同じくサイクル 3 の差（core）: HTML の書き込み先（`innerHTML`・`outerHTML`・`srcdoc`・`html:`）に配列や TrustedHTML でないオブジェクトを渡すと、文字列にして、注入した policy に通す（以前は素通し）。本物の TrustedHTML だけはそのまま通す／`<iframe>` の `attr.srcdoc:` は `srcdoc` プロパティとして policy を通して書く。iframe 以外の要素の `attr.srcdoc:` は属性として書く（`attributeChangedCallback` に届き、null・undefined なら属性を外す）。カスタム要素の `innerHTML:`・`outerHTML:`・`srcdoc:` は、定義を待たずにその場で（policy を通して）書く。接続したときに自分の中身を描く要素では、束縛が書いた中身と要素が描いた中身が混ざりうる（`<i>shell</i><b>bound</b>`）／同じ root に 2 本目の `<wcs-state>` があると、その要素は #47 で初期化に失敗する（3.x と同じく `connectedCallbackPromise` が reject）。v1 の `name="…"` は無いので、部分木は `mount="path"` で接ぎ木する。取り外した後の付け替えは通る。#47 のとき `getBindingsReady(root)` は、束ねた方の結果を返す（#47 で失敗した方の結果ではない）。束ね終えた根は、`$connectedCallback` が reject しても失敗した根とみなさない。その横の 2 本目は #47 で拒み（部品の shadow root の中でも同じ）、その root で待つ volume や、結線を待つ部品も、根の失敗として拒まれない／`state="id"` は、その id の `<script type="application/json">` だけを読む（同じ id の別の要素は無視する。DOM clobbering の対策）／パスに `__proto__`・`prototype` の段があると、#120 `[wcs/binding-syntax]` で失敗する（束縛・代入・`$resolve`／`$setAll`。`this.__proto__` の読みも含む）／formats を入れると、既定のロケールは Intl が受け取る値で使う。`getConfig().locale` は設定した値のまま返す（Intl に合わせて正した値ではない）。フィルタは値が変わったときだけ確かめ、受け取られない値（`<html lang="en_US">` など）なら #48 で 1 回警告して `"en"` を使う（3.x と同じ）。正しい locale を明示すれば、`<html lang>` が不正でも警告しない（3.x と同じ）。既知の差: `<html lang>` を読むのは、3.x（`bootstrapState` の時点）と違い、モジュールを評価した時点のまま／`getBindingsReady(root)` は、その root に接続した `<wcs-state>` で決まる（外したものは、次に `<wcs-state>` が接続するまで数に入る）。どれかが束縛を作った時点で resolve する。`$connectedCallback` は待たない（遅くても、終わらなくても、投げても resolve する。3.x の README の契約と同じ）。reject するのは、その root に接続した `<wcs-state>` がすべて束縛の前に失敗したときだけで、最初の要素の失敗を理由にする。迷い込んだ要素（状態を受け取らないもの、読み込みに失敗するもの、#47 で負けるもの）は、ほかの要素が束ねれば結果に影響しない。尋ねた後に接続した要素も待つ対象に含める。根の `<wcs-state>` を差し替えたとき（外して新しい `<wcs-state>` を足したとき）は、新しい要素が失敗すれば reject、状態を待つ間は pending、束ねれば resolve する。外した方が以前に束ねていたかどうかは関係しない（3.x の README の復旧の手順と同じ）。外した `<wcs-state>` は、次に同じ root に `<wcs-state>` が接続した時点で一覧から外れるので、root の内容を出し入れするたびに要素や状態が溜まることはない。外して戻した `<wcs-state>` は、また数に入る。状態を受け取らない `<wcs-state>` しか無い root では、pending のまま（束縛ができるのを待つ）。制限: その root の `<wcs-state>` がどれも束縛を作れず、そのうちの 1 つが状態（`setInitialState`）を待ち続けている間は、決着しない（状態を待つ要素は、後から状態を受け取る正規の根かもしれず、外からは区別できないため）。状態を与えれば決着する。その要素を外しただけでは決着しない。後から同じ root に接続した `<wcs-state>` が束ねた後に尋ね直した呼び出しは resolve する（それより前に得た Promise は pending のまま）。`connectedCallbackPromise` と `initializePromise` の挙動は変わらない／ページの走査は、要素の子を先に束ねてから、要素自身の束縛を付ける（後順）。要素の束縛がその中のどこに描いた値も、束縛として解釈しない（値の中の `{{ }}`・`data-wcs`、壊れた束縛による初期化の失敗を含む）。テンプレートの中身（行・枝）の束縛は、これまでどおり文書順。そのためページの直下では、要素の束縛が子孫の束縛の後に当たり、カスタム要素の最初の書き込みの順も、`$errorCallback` に届く順も 3.x と逆になる（子が先。3.x と行の中は文書順）。既知の制限: 束縛をきっかけに自分の直下へ `<wcs-state bind-component>` を足す要素では、作者が書いた子をページのエンジンも束ねる（コンポーネントかどうかの判定が束縛より前になったため。想定外の形）／`srcdoc:`・`attr.srcdoc:` の null・undefined は、`srcdoc` 属性を外す（iframe は `src` に戻る）／再接続のときに `$connectedCallback` が reject しても、未処理の reject にならず console.error に出る／`<noscript>` と `<iframe>` の中身（子）は、ページの走査でもテンプレートの計画でも束縛しない。中の `{{ }}` は文字のまま残る。要素自身の `data-wcs`（`srcdoc:`、`attr.src:` など）は、これまでどおり束ねる（3.x の除外は script と style だけだった。廃止済みの noembed・noframes・xmp は対象外）。差ではないもの（3.x と同じ挙動。4.0 の開発中に壊れていたのを直した）: SSR で `<svg>` の中に置いた `for:`／`if:` のテンプレートは、入れ子のテンプレートを含めて、client で SVG の文脈のまま戻る。サーバの行はそのまま採用され、client で作る行も SVG の要素になる。サーバはテンプレートの中身を `<svg>` で包んで出し（中の SVG のテンプレートは HTML の `<template>` にして出す）、client はパーサが SVG として読んだ中身から SVG の `<template>` を組み立てる。文字列を解析しないので、Trusted Types の sink を使わない（R3-7・R3-8）。`<foreignObject>` の中（HTML に戻る文脈）のテンプレートは、HTML のテンプレートのまま戻り、行も HTML の要素になる。サーバはアンカーの祖先を名前で見て（`svg` と `foreignObject` の近い方。サーバの DOM が統合点を知らなくてもよいように）SVG の文脈かを決め、テンプレートの id（`wcs-s…`）で client に伝える（S3-3）。Chromium（Playwright）で、svg の入れ子の `for:`、`foreignObject` の直下と、その中の要素の中の `for:`、svg の行の中の `foreignObject` の `if:` を、サーバの出力からの引き取りと以後の書き込みまで確かめた（2026-10-02。e2e への組み込みはまだ）／品質改善のサイクル 4（2026-10-02）で足す差: 拒まれた再セット（接ぎ木した volume・マウントした部品のある根、形の誤った `$commandTokens`／`$eventTokens`／`$on`）は、古い状態を一切変えずに投げる（`$watch`・`$stream`・`$listKeys` も古い状態のまま動き続ける。以前は後付けの入れる順によって、拒んだ後の `$watch` が二度と発火せず、stream は止まったまま `$streamStatus` が `active` だった）。既知の制限（開発時の誤り）: 再セットした状態の `$listKeys`／`$recursion` の宣言の誤りで投げると、古い状態の `$watch` と `$stream` は止まる（temporal が先に新しい状態のものへ差し替えるため。後付けの入れる順で変わり、全部入りの順で起きる）。拒まれた状態の `$watch`・`$stream` は、残った状態の上では動かない（切断・再接続でも、`$stream` の args が読むパスが変わっても。要素を外したときも、残った状態の `$streamStatus` に書かない）。古い状態の `$listKeys` は効き続ける（`$recursion` の誤りのときも）。直して再セットすれば戻る／結線した部品（`data-wcs="state…"` でホストに結線した部品）の shadow root の中の `<wcs-state mount>` は、読み込みの順に関係なく接ぎ木せず、`will not graft: its component is wired to its host.` を `console.error` に出して決着する（`connectedCallbackPromise` は解決する）。結線した部品はホストの木を読むので、接ぎ木する木が無い。データはホストの状態に置く。3.x は接ぎ木せず pending のままだった。4.0 の開発中は順によって部品の木に接ぎ木したり、丸ごとの結線（`state: user`）ではホストの木に書き込んだりした。結線しない部品の中の volume は、これまでどおり部品の木に接ぎ木する。部品がマウントされないとき（ページの根の初期化の失敗、部品の状態がオブジェクトでない、など）は、その shadow root の中の volume は `will not graft: the root state failed to initialize.` と報告して決着する（後から読み込むものも同じ）。差ではないもの（3.x と同じ挙動。4.0 の開発中に壊れていたのを直した）: SSR で、volume の `$connectedCallback` は、読み込みの順や後付けの入れる順に関係なく、スナップショットの上で走る（V7・D14。以前は volume が根より先に読み込まれると、クライアントでの書き込みがスナップショットで消えた）。`$watch` は、活性化の後に getter になったパス（後から定義した部品のエクスポートした getter、根の接続の後に接ぎ木した volume の getter）でも発火する。診断（diagnostics）は、ページの `<wcs-state mount>` のマウントパスの配下では、volume の読み込みが終わるまでは `binding-path-missing` を出さず、終わった後に宣言の無いパスを警告する（D22）／品質改善のサイクル 5（2026-10-02）で足す差: 差ではないもの（3.x と同じ。R7 の決定、2026-10-02、ユーザー）— 3.x のコメント束縛（`<!--@@: expr-->`・`<!--@@wcs-text: expr-->`）を 4.0 も束ねる。`expr` は `{{ }}` と同じテキスト束縛の式（フィルタを含む）。ページの直下でも `for:`・`if:` のテンプレートの中でも束ね、コメントは同じ位置のテキストノードに置き換わる（3.x と同じ DOM）。`$behavior.enableMustache: false` のページでも束ねる（テキストを束ねる、要素を足さず FOUC の無い書き方。vscode-wcs の lint が `<template>` の外の `{{ }}` の代わりに勧める形）。キーワードは空か `wcs-text` だけで、ほかのコメント（router の `@@route:`、3.x の SSR の印、ふつうのコメント、式の無い `<!--@@:-->`）は束ねずに残す。束縛の値の中のコメント（`innerHTML:` の値、カスタム要素が中に描いた値）、中身を束縛する要素の子、`<noscript>`・`<iframe>` の中は、`{{ }}` と同じく束ねない。SSR では、サーバで値を描き、クライアントはテキストの束縛の印をコメント束縛として戻して束ね直す（`{{ }}` も同じ印で、`enableMustache: false` の往復でも束ねる）。差（3.x との違い）: `<textarea>`・`<title>` の中のコメントは束ねない（ブラウザのパーサはそこを文字にする。サーバの DOM〔happy-dom〕はコメントにするので、SSR とクライアントの描画をそろえるため）。式は複数行でもよい（3.x は 1 行だけ）。3.x は内部のアンカーのキーワード（`<!--@@wcs-for: x-->`・`<!--@@wcs-if: x-->` など）のコメントもテキスト束縛として描いていた（値を文字にした `[object Object],…`・`true` などが出た）が、4.0 は束ねずに残す（作者が頼る形ではない）。設定キー `commentTextPrefix`（キーワードの別名）は無い（渡すと throw）。／`on*#direct:`（F4 の決定、2026-10-02、ユーザー）— 委譲せず、その要素に直接リスナーを付ける（`currentTarget` は要素。3.x と同じ）。`#prevent`・`#stop` と組み合わせられる（`onclick#direct,stop: save`）。行・枝の中でも行ごとに付き、行・枝の後始末で外れる。委譲で困る形をその束縛だけ 3.x と同じにする: `#stop` でページ側のコードが祖先に付けたリスナーを止める（クリックできるカードの中のボタン）／祖先が `stopPropagation()` しても呼ばれる（オーバーレイへのクリックを止めるモーダルの中身）／別の root へ移した要素でも呼ばれる。組み合わせの注意（仕様）: 外側の要素が `#direct` で、内側が委譲（修飾子なし）だと、外側が先に走る（委譲のハンドラはルートで走るため。DOM の順のとおり）ので、内側の `#stop` で外側は止まらない。止めたいときは内側にも `#direct` を付ける（`onclick#direct,stop:`）。知らない修飾子（`#foo`）は、これまでどおり報告せずに無視する（3.x と同じ）。書式フィルタの壁（formats の後付けを入れずに書式フィルタを書いた）の文面は、`installFeatures([formats])`（`@wcstack/state/features/formats` から。分割 auto では root の `features="formats"` か状態の `$features`）を案内する（分割 auto の書き方は diagnostics が足す。以前は、どの入口からも export されていない `installFormats()` を案内していた）。この文面と、書式フィルタが 1 つも無いページでの打ち間違いへの案内には、lint への誘導を付けない（lint の manifest は書式フィルタを知っているので報告しない。I4）。束ね終えた根は、`$connectedCallback` が reject しても、`setInitialState()` で再セットできる（3.x と同じ。I2。`connectedCallbackPromise` は reject する）。`$errorCallback` の `info.node` は、表示する `for` の無い一覧（`$getAll`・`$watch` が保つもの）の失敗では `null`（型も `Node | null`。I8）。パーサの束縛の解析（`@wcstack/state/parser` の `parseBindTexts*`）も、パスを指す右辺の `__proto__`・`prototype` の段を #120 で拒む（I6。`$command.<名前>`・eventToken・単独のメソッド名は対象外で、実行時と同じ範囲。`getPathInfo` 自体は拒まない。lint が報告できるようになる）。差ではないもの（3.x と同じ。4.0 の開発中に壊れていたのを直した）: DOM のグローバル（`HTMLElement`）が無い Node でも、`.` と `/core` を import できる（I1）。DevTools のプロトコル v2 の `state:watch-fired`・`state:watch-error`（`phase` は `prime`・`evaluate`・`handler`）・`state:watch-chain-limit`・`state:path-unresolved`（diagnostics を入れたとき）を送る（I3。どれにも発火元の `stateElement` を付ける。DevTools が付いている間だけペイロードを作る）。DevTools を外して付け直すと、残っている束縛を `binding-added` で送り直す（I7）。活性化（接続・再セット）で、watch した getter を前もって評価したときに投げても、`$watch initial evaluation of "…" threw.` を出して続ける（その watch の `prev` は最初の発火で undefined。接続は失敗せず、ほかの `$watch`・stream も動き、後付けの接続の処理も走る。行の watch は行ごと。行の watch が読む一覧そのものが getter で投げたときも同じ。サイクルより前からの不具合、R6・R8）／router（2026-10-02、§3 の N1 の (a)）: 表示中のルート本文の終わりにコメントの印 `<!--@@wcs-route-end:<path>-->`（SSR の終了マーカーと同じ文面）が入る（outlet の `childNodes` が増える。コメントなので `:empty` は変わらない）。退場では placeholder からこの印までをまとめて持ち出し、次の入場で戻すので、その間に描かれたもの（`<wcs-route>` の直下の構造テンプレートが state の最初の走査で描いた行・枝など）や作者のコードが差し込んだノードも、ルートと一緒に出入りする（以前は元のノードだけを出し入れし、それ以外は outlet に残った）。表示中のルートをもう一度表示するとき（パラメータの変化）は内容を動かさない（以前は元のノードを placeholder の後ろへ並べ直した）。SSR の採用の後も終了の印は残る（開始の印は外れる）／lint・VS Code 拡張（4.0 の規則。拡張は 4.0 と同時に出し、3.x のプロジェクトは拡張 1.19.x のまま）: 4.0 で外れた名前（3.2 の旧名・`$scan`・`substr`）は書き換え先を添えて報告する（フィルタは `wcs/filter-unknown`、API は `wcs/name-alias`、宣言キーは `wcs/declaration-alias`、`$scan` は `wcs/scan-declaration-invalid`）。数値の添字のパスは警告しない。`$behavior`・`$features`・root の `features=` を検査する（§3 の vscode-wcs の行）。／vscode-wcs の 4.0 切り替えの検証で直した差（2026-10-02、指摘者 K）: volume に書いた `$updatedCallback`（3.x の名前。3.x は volume の中でも相対配送で走らせていた）は、黙って捨てず、`$renderedCallback` と同じく `console.error` で接ぎ木を拒む（根の状態では `[wcs/declaration-alias]` #1601 で `$renderedCallback` へ改名を案内する）／#203 で拒むのは要素を置き換えるプロパティの束縛（`outerHTML:`・`outerText:`・`.outerHTML:`）だけで、同じ名前の `class.outerHTML:`・`attr.outerText:`・`onouterHTML:` は `for:`・`if:` の中でも拒まない（以前は名前だけで拒み、ページでも要素の子の走査を止め、SSR のサーバはその束縛を外していた）／数値の添字のキーの `$watch`（`"items.0.v": fn`）は、その添字の値が変わったときだけ発火する（以前は別の行への書き込みや値の変わらない一覧の差し替えでも、`cur === prev` のまま発火した。3.x は添字のパスへの書き込みでは発火せず、一覧の差し替えでは値が同じでも発火していた）。getter のキーの `$watch` は従来どおり、変化が届けば値が同じでも発火する／`<wcs-route>` の直下の構造テンプレート（2026-10-02、ユーザーの決定。§3 の router の行）: この版の router と 4.0 では、着地でも遷移で入ったルートでも描かれ、描いた行・枝はルートと一緒に出入りする（router が binder に `{ range: true }` を宣言して渡す）。古い router・`<wcs-head>`・3.x の state との組み合わせでは、遷移で入ったときは描かれない（4.0 は #204、3.x は束縛の適用の失敗）。要素で包めば、どの版でも描かれる |
| I/O パッケージの README（ja・en） | 設定の節に「知らないキー・既定値と型の違う値・定義していないタグ名は throw し、何も当てない。undefined は飛ばす」を足す。storage の README に「`tagNames` の文字列でない値は無視する」旨があれば直す。main（3.5、#406）から、設定の節を持つ 12 パッケージの README に「3.5 は警告し、4.0 は throw する」の 1 行が入った。4.0 では「throw する」に書き換える |
| [docs/sri.ja.md](../sri.ja.md)・[docs/csp.ja.md](../csp.ja.md)（英語版も） | sri の分割エントリの節と csp §2.1 の表に分割 auto の行: 動的 import は `<script integrity>` の範囲の外、要るのは配信元ホストの許可だけ、起動の `<script>` の nonce で `'strict-dynamic'` でも通る（[root-attributes.ja.md](./root-attributes.ja.md) §4、2026-09-30 に 3 ブラウザで確かめた） |
| `CHANGELOG.md` | 4.0.0 の項 |
| [timing-and-firing-contract.ja.md](../timing-and-firing-contract.ja.md)（英語版も） | §3 の見出しの `$streams`、§4.3 の機構の順序（`$scan` → `$watch` → `$streams` restart、`$updatedCallback`）を 4.0 に直す。新エンジンの順序は `$renderedCallback` → `$watch` → stream の再開。§4.3 の「arbiter がある間は順序が反転する」が新エンジンでも成り立つかを確かめる |
| `CLAUDE.md` | State の構成の説明（`proxy/`・`binding/`・`structural/` など 3.x の構成）と、サイズの検査の記述を直す |

## 6. リリース

- 全パッケージを 4.0.0 にそろえる（版をそろえる方針）。vscode-wcs は別の版。
- **リリースの実行中はブランチを凍結する**: release.yml はディスパッチの後にブランチが動いていれば公開の前に止まり、公開の間に push されると最後の push が失敗する（npm には版が出たのにタグが無い状態になり、次の実行は拒む — 戻すのは人）。rc の間は research へのマージ、4.0.0 の間は main へのマージを止める。
- CHANGELOG: 4.0 の下書きは rc の間ずっと `[Unreleased]` に置き、rc ごとの見出しは作らない（rc の GitHub Release が `[Unreleased]` を案内する）。rc で変わったことは下書きに書き足す。`[4.0.0] — 日付` に改めるのは最終版のときだけ（CHANGELOG の `[Unreleased]` の注記と CLAUDE.md にも書いた）。
- rc（R8、経路は §4）: `research/state-engine` で release.yml を `premajor-rc` で実行する（`gh workflow run release.yml --ref research/state-engine -f version_type=premajor-rc`）。次の rc は `prerelease-rc`（rc.1 は部分リリースになったので、rc.2 から — §8「4.0.0-rc.1 の部分リリース」）。npm の `next` に載り、main は 3.x のまま（3.x の patch は main から従来どおり出せる）。`@wcstack/lint` / `@wcstack/typescript` も rc と一緒に `next` に載る。拡張は出さない（R11）。
- **CDN のピン**: state の README（en/ja）の分割エントリーの URL は版を名指しする（import map の例と `dist/split/auto.js`。どちらも 3.5.4 では 4.0 のファイルにならない — `split/auto.js` は 3.5.4 に無い）。rc を出す前の準備で、その rc の版（`4.0.0-rc.N`）に合わせて commit する。4.0.0 の準備では `4.0.0` に改め、ほかのパッケージの README の 3.x の手順どおりのピン（media-query など）も 4.0.0 に上げる。`docs/sri(.ja).md` の 3.5.4 の例は 3.x の説明なので変えない。
- 4.0.0: ブランチを push し、PR とレビューを経て main に入れてから、main で `release` を実行する（`latest`。`major` は拒むので、rc を経ずに 4.0.0 は出ない）。拡張の 2.0.0 を同時に出す。その後、npm の `next` は最後の rc を指したまま残る（workflow の OIDC の資格は publish にしか使えないので、揃えるなら手で `npm dist-tag add <pkg>@4.0.0 next`）。4.0.0 の後の 3.x の修正は、この経路では出せない（安定版は main からだけで、main は 4.0 のエンジン）。

## 7. 進め方の案

1. §1 の R1 と R2 を決める（配布の形と公開範囲が §2.2・§2.3・§3 の前提）。
2. §2（旧名の受け口、配布物の形、型定義、`/parser`・`/manifest`、ESLint とカバレッジ）。
3. §3 の周辺パッケージを、state-next の入口に向けて流し直す。
4. §4 のビルドと CI、§5 の文書。
5. R3 は決めた（2026-10-02: 3.5 を最後の minor として、警告と lint の案内を入れる）。3.5 の作業は main から切ったブランチで進める（router の範囲の修正の移植、CSP の文書、移行ガイド、state の警告、全パッケージの bootstrap の警告、lint の 4.0 への案内）。

## 8. 記録

### 公開面を 3.3 にそろえた（2026-09-26）

R1（state-next で `@wcstack/state` を置き換える）の決定を受けて、3.3 の公開面との差を埋めた。

**入口と配布物**
- `package.json` の `exports`・`main`・`module`・`types` を 3.3 と同じにした。ファイルの配置も同じ（`dist/index.esm.js`・`dist/auto.min.js`・`dist/split/core.js`・`dist/split/features/*.js`・`dist/define.js`・`dist/manifest.esm.js`・`dist/parser.esm.js`・`dist/wcs-manifest.json`）。名前と版は、置き換えのときに変える。
- `.`（`src/exports.ts`）: `bootstrapState()` がすべての後付けを入れてから `<wcs-state>` を登録する（3.3 と同じ）。後付けの一覧は `src/features/all.ts`（`auto` も使う）。
- `/core`（`src/core.ts`）・`/features/*`: 3.3 と同じ export。後付けは 3.3 の 7 つに `list-keys` を足した 8 つ。
- 型定義: `build.mjs` が rollup-plugin-dts で 13 の `.d.ts` を書く。README の書き方（`defineState`・`document.querySelector("wcs-state")`・分割の入口・`/parser`・`/manifest`）を、配布物の `.d.ts` に対して `skipLibCheck: false` で型検査して通ることを確かめた。
- 道具の入口（`/define`・`/manifest`・`/parser`）は、内部名を短縮せずにビルドする。外から名前で読まれるため（パース結果の `statePathName` など）。

**足した公開物**
- `getConfig()` と設定のキー 10（`tagNames.ssr`、コメントの接頭辞 5 つ、`enableDirectionalInitialSync`・`enablePropagationContext`・`enableContractAnalyzer`・`sameValueGuard`）。既定値は 3.3 と同じ。
  - `sameValueGuard: false`: 同じ値のプリミティブの書き込みも通し、`$watch` の `prev` は undefined。
  - `enableDirectionalInitialSync: false`: すべてのメンバーで状態が初期同期に勝ち、出力専用の扱いもしない。`#init=`・`#sync=` は `init=/sync= modifiers require enableDirectionalInitialSync.`（メッセージ番号 #31）で投げる。
  - コメントの接頭辞は、`for` と `if` / `elseif` / `else` の連鎖のアンカーの文字になる。SSR の後付けは 3 つの接頭辞を連鎖のアンカーとして読む。
  - `tagNames.ssr` は SSR の後付けが使う。
  - `commentTextPrefix`・`enablePropagationContext` は受け取るが効果は無い（§2.3）。
- `bootstrapState(config, registry)`: 渡した登録簿に `<wcs-state>` と後付けのタグ（`<wcs-ssr>`）を定義する。後から install した後付けも、定義済みの登録簿に追いつく（core の受け口 `tags`）。登録簿は `WeakRef` で持つ（サーバは描画ごとに登録簿を作るため。3.3 と同じ理由）。
- `defineState` と型（`WcsThis`・`WcsPaths`・`WcsPathValue`・`WcsStateApi`）。3.3 から写し、4.0 で外す旧名（`$trackDependency`・`$untrackDependency`）は型から外した。
- 型 `IWritableConfig`・`IWritableTagNames`・`IBindingErrorInfo`・`IStateFeature`・`IWcsTrustedTypesPolicy`、`HTMLElementTagNameMap` の補強（`wcs-state` は `IStateElement`、`wcs-ssr` は `Ssr`）。
- `buildBindings(root)`: 根の束ねを待つ（新エンジンは `<wcs-state>` が状態を読み込んだときに束ねるので、`getBindingsReady` と同じ）。
- `VERSION`（`package.json` の版）、`TRUSTED_TYPES_POLICY_SLOT`。
- `Ssr`（`<wcs-ssr>` の要素クラス）と `ISsrElement`: `version`・`stateData`・`templates`・`getTemplate`・`verifyVersion`・`hydrateProps`（常に空）・`Ssr.find(root)`。SSR の後付けが定義する。
- manifest（`getWcsManifest`・`WCS_MANIFEST_VERSION`・`builtinFilterMeta`・`builtinFilterAliases` ほか）と `dist/wcs-manifest.json`。
- `analyzeContract()`（`enableContractAnalyzer` で有効。DevTools が付いていればそこへも流す）。
- `/parser`: 3.3 と同じ export。パース結果に `statePathInfo`（`getPathInfo`）を付ける。`clearParserCaches()` はパスの intern とフィルタのパース結果を捨てる。

**直したこと**
- `$errorCallback` の `info.bindingType`・console・DevTools に出す束縛の種類を、3.3 と同じパーサの分類に戻した（`class.`・`attr.`・`style.`・`command.`・HTML は `prop`、`eventToken.` は `event`）。これまでは細かい種類（`class` など）を出していた。
- パーサの誤りの文面を、3.3 と同じにした（14 種類の文面。確かめた 25 通りの入力のうち 18 通りが違っていた）。段 8 で助言を診断の後付けへ移したときに、文面の一部（「— write "for:"」など）が落ちたり別の文になったりしていた。文面と助言はどちらも診断の後付けにあるので、文を 3.3 のとおりに書き、重なる助言を外した。`@name` 選択子の誤りは 3.3 と同じくコード無しにした（番号 #118 → #32）。パスの長さの上限の誤りには lint への誘導を付けない（3.3 と同じ）。
- `/parser` の入口は、自分のバンドルの中で文面と助言を有効にする。道具（VS Code 拡張）が 3.3 と同じ文面を表示できる。

**確かめたこと**
- `__tests__/public-surface.test.ts`（19 件）: 入口ごとの export（名前と値／型の別）が 3.3 のコミット済みの `.d.ts` と一致（足した `IStateElement` と `features/list-keys` を除く）、`package.json` の `exports` が一致、manifest が一致（旧名の表と `$scan` を除く）、フィルタのメタデータの引数の数が実装と一致、パース結果（`statePathInfo` を含む）・`splitBindTexts`・`getPathInfo`・誤りの文面 25 通りが 3.3 のパーサと一致。
- `__tests__/public-api.test.ts`（13 件）: `.` の `bootstrapState` が後付けを入れる、登録簿の引数、設定の既定値と 4 つの切り替え、`<wcs-ssr>` の読み出しと `tagNames.ssr` での SSR、`buildBindings`、`VERSION`、`analyzeContract`、`bindingType`。
- テスト 871 件（通過 870・スキップ 1）。e2e 131/131（SSR の e2e のプロキシを `dist/split/` に合わせた）。
- 性能（全部入りの `auto`、直前のコミット `706a61dc` と同じ回で交互に 4 周・各 24 サンプル、順序を入れ替えて 2 回、`research/state-engine/addons/surface-targets-ab{,2}/`）: ウォーム 1,000 行 5.50ms 対 5.70ms、コールド 10,000 行 68.30ms 対 71.65ms（各 48 サンプル）。後退は無い。

**サイズ（gzip）**

| 入口 | 3.3.0 | 4.0（state-next） |
|---|---:|---:|
| `.`（`index.esm.js`） | 83,423B | 42,539B |
| `/auto` | 80,860B | 39,819B |
| `/parser` | 16,128B | 8,697B |
| `/manifest` | 14,059B | 6,366B |
| core だけ（サイズ目標の計測、`core.min.js`） | — | 19,305B（上限 20,000B まで 695B） |

- core は 19,000 → 19,305B（+305B）。設定のキー、`sameValueGuard` と初期同期の opt-out、アンカーの接頭辞、登録簿の扱いの分。

### 旧名の扱い・ESLint とカバレッジ・#2（2026-09-27）

**#2（リスト要素 getter の隣接項目）**: state-next では起きない。前の行の getter を読む累計（数値のパスでも `$resolve` でも）は、葉の書き込みで後ろの行がすべて計算し直され、行の追加・並べ替え・削除にも追従する。行 0 に守りの無い原文でも、無限ループにならず一覧は描かれる（3.3 は `ListIndex not found` で一覧ごと止まる）。`__tests__/issues.test.ts` に 3 件。

**旧名**（§2.1）
- engine から `$trackDependency`・`$untrackDependency` を外した。読むと `[wcs/name-alias]` #1701（例: `$trackDependency was removed: write $dependOn.`）。
- `$streams`・`$updatedCallback` の宣言は、core が `[wcs/declaration-alias]` #1601 で投げる（temporal の後付けの `$streams` の検査は core へ移した）。
- manifest の旧名の表は 3 つとも空。`scopes/volume.ts` のパス API の一覧からも旧名を外した。
- ベンチページのフィクスチャの getter を `$untracked` にし、計測スクリプト 9 本の目印をそろえた。9 本とも目印がフィクスチャにちょうど 1 回あることと、`select10k.mjs` が 3.3 と state-next の両方で変種を作れることを確かめた。

**ESLint とカバレッジ**
- `eslint.config.js` は共通のひな形から生成した。`scripts/sync-package-configs.mjs` に、state-next の Rollup の例外（esbuild の `build.mjs`）を理由付きで登録した。ブランチの初めから CI の `--check` が state-next で落ちていたのも、これで直った。
- ESLint の指摘 4 件（`Function` 型 2・使っていない import と変数 2）を直した。
- カバレッジの基準は 3.3 と同じ（statements 99.5・branches 98.5・functions 100・lines 99.5）。除外は、再エクスポートと install だけの入口、型だけのファイル、生成したプロトコルの写し。
- 最初は 92.46・87.16・91.04・95.92。未カバーの項目を 5 つのグループ（engine・DOM・要素と公開 API・scopes・後付け）に分け、並行してテストを足した（`__tests__/coverage-*.test.ts` 21 ファイル）。
- 結果: **99.71・99.16・100・99.95**。テスト 876 → 1,242 件（通過 1,241・スキップ 1）。残る 40 項目は、届かない防御の分岐と、F1・F3 の誤った経路だけ（§2.5）。
- `public-surface.test.ts` の TypeScript の型検査を使うテストは、カバレッジの計測下では 5 秒を超えるので、60 秒にした。
- core 19,358B（旧名の検査を足した分 +53B）。e2e 131/131。

### 不具合の修正（2026-09-27）

§2.5 の F1〜F8・F12・F13 を直した。どれも再現のテストを先に書き、修正前に落ちることを確かめた（`__tests__/fixes.test.ts` 23 件、`fixes-late-install.test.ts` 1 件）。

- **F1**: 行の中で読み書きするワイルドカードのパスは、文脈の行が同じリストのときだけその行に解決する（`ctxRow`）。別のリストの行の中では、文脈が無いのと同じ（読みは undefined、書きは #3 `no row`）。
- **F2**: `wire()` は `patterns.all()` を配列に取ってから 2 回回す。
- **F3**: `$eqIndex` の選択の書き替えを、どの level・どの深さの getter にも届ける（`rekeyEqIndex` が level の親の行をすべて回り、深い getter には `forRowsUnder` で届ける）。同じ getter でも level が違えば別の購読にする。
- **F4**: 打ち切りで queue を捨てるとき、DIRTY のまま残ったキャッシュを FAILED に戻す（`Strategy.dropped`）。FAILED は「読まれたので、元の変化が届く必要がある」印で、次の書き込みで届き、読めば計算し直す。
- **F5**: コンポーネントの変更がホストへ渡るとき、通った対応（entry）を覚える（`Mount.from`）。同じコンポーネントのほかの対応には、その変更が届く。
- **F6**: `JSON.parse(script.textContent || "{}")`。空白だけの中身は、3.3 と同じく JSON の誤りで投げる。
- **F7**: 3.3 の `resolveInitialSyncPolicy` と同じ検査を足した。番号 #33〜#40（コード無し、文面は 3.3 と同じ）。
  - 束縛の文を読むとき（`plan.ts`）: 未知の `key=` の修飾子（#33）、`init`／`sync` の重複（#34）、値の誤り（#35）、イベントの `init=` は `none` だけ（#36）、radio／checkbox は `state`／`none` だけ（#37）。無効の設定（`enableDirectionalInitialSync: false`）での `=` の修飾子（#31）も、ここで要素の種類を問わず投げる（3.3 と同じ。これまではカスタム要素のときだけ）。
  - wcBindable の要素に付けるとき（`wc.ts`）: 宣言に無いメンバー（#38、修飾子が無くても。無効の設定では検査しない）、メンバーの形に合わない `init=`（#39。出力専用は `element`／`none`、入力専用は `state`／`none`）、出力の無いメンバーの `sync=connect`（#40）。
  - 出力専用 × `init=auto`／`state` を固定していた 2 件のテストは、検査のテスト（13 通り）と、許される組み合わせのテストに置き換えた。
  - 縮小の名前の置き換え（mangle）で `init`／`sync` のプロパティ名が変わるので、修飾子の名前をプロパティ名に使わない（最初の版はゴールデンで落ちた）。
  - 直す途中で F16 を見つけた（§2.5）。
- **F8**: 代入・`$resolve`・`$postUpdate`・`$dependOn` は、パスに `**` があれば core が #1101 で投げる（`unbound`）。読み・`$getAll`・`$setAll` はこれまでどおり。あわせて、パターンを作るときの検査を「最後の段が `**`」から「パスのどこかに `**`」に広げた。`$eqPath` の第 2 引数や `$eqIndex` のように、`**` のパスをそのまま引く API も拒む（族のひな形の下の新しいパスが黙って undefined になっていた）。recursion の後付けは、状態の登録中だけこの検査を通らずにひな形を作る。
- **F12**: temporal の `element` フックは、ランタイムの無いエンジン（install の前に作られたもの）では何もしない。
- **F13**: 行の構築中に変更が届いたスロットは、構築の場で適用したときに queue の印を外し、drain はその印の無い項目を飛ばす。同じ束縛の適用と失敗の報告は 1 回になる。最初に試した「報告の前に同じ束縛の失敗をまとめる」は、構築の場の失敗と drain の失敗が別の報告の回に入るので効かなかった。

| | 前（`a75fb849`） | 後 |
|---|---|---|
| テスト | 1,242 件（通過 1,241・スキップ 1） | 1,287 件（通過 1,286・スキップ 1） |
| カバレッジ | 99.71・99.16・100・99.95 | 99.75・99.11・100・99.95 |
| core（`core.min.js` gzip） | 19,358B | 19,716B（+358B。上限 20,000B まで 284B） |
| e2e | 131/131 | 131/131 |

- core の増分の大半は F7 の検査（約 190B）。ほかは F1・F3・F4・F8・F13 の分。
- ESLint と型検査は通る。性能の A/B は取っていない（hot path への変更は、drain の 1 項目ごとの印の確認と、代入ごとの `**` の確認だけ）。

### F9・F10・F16（2026-09-27）

- **F9**: 丸ごとのマウントの隣の部分対応は、最も長い接頭辞が勝つ（3.x の README と同じ）。`state: user; state.a.b: outer.b` では、コンポーネントの `a.b` とその下は `outer.b`、その隣の `a.c` は `user.a.c` を読み書きする。これまでは部分対応の先頭のキー（`a`）を丸ごとのマウントから外していた。
  - 丸ごとのマウントは、1 段の部分対応の無いキーをすべて受け持つ（`mountKey`）。ホストの変更を丸ごとのマウントからコンポーネントへ渡すとき、部分対応の内側のパスと同じか、その下のパスは渡さない（`into`）。コンポーネントからホストへは、これまでどおりパスを上へたどって最初に見つかる対応を通る（`up`）ので、長い方が勝つ。
  - コンポーネントが先頭のキーを自分で持つとき（`state = { a: … }`）は、これまでどおり `a` もその下も私有（README の R1）。
- **F10**: コンポーネント側のパスに `*` のある対応（`state.list.*: items`）は、読み込みで投げる。文面は `<tag> maps "state.list.*": the component-side path of a mount cannot contain "*" — map the list itself ("state.list: <the host's list>").`（`*` で始まるときは案内を付けない）。黙って無視する動きを固定していたテストは、投げるテストに置き換えた。
- **F16**: wcBindable の無い要素（ネイティブ要素と、宣言の無いカスタム要素）の `#init=none`／`element`、状態の値が undefined のときの `init=auto` は、初期の書き込みだけをしない（3.3 と同じ）。
  - 束縛の最初の値を印（`HOLD`）にし、最初の適用では値を読んで覚えるだけにする（`initialOf`、`Binding.apply`）。値は読むので、getter に束ねても次の変化が届く。適用をただ飛ばすと、getter のキャッシュが読まれないままで、次の変化が届かない。
  - `#init=` の付いた束縛は、行のスロットにしない（Binding にする）。
  - 名前空間（`class.`／`attr.`／`style.`）は、3.3 と同じく `#init=` を無視する。
  - radio／checkbox の `init=none` も、初めに `checked` を変えない。

| | 前（`d5c7fd54`） | 後 |
|---|---|---|
| テスト | 1,287 件（通過 1,286・スキップ 1） | 1,299 件（通過 1,298・スキップ 1） |
| カバレッジ | 99.75・99.11・100・99.95 | 99.73・99.09・100・99.95 |
| core（`core.min.js` gzip） | 19,716B | 19,769B（+53B。上限 20,000B まで 231B） |
| e2e | 131/131 | 131/131 |

### F11・F14・F15（2026-09-27）

§2.5 の不具合は、これで全部直した。

- **F11**: wcBindable のプロパティのイベントを既定の getter（`e.detail`）で読むとき、形の食い違いを要素 × プロパティごとに 1 回だけ警告する（`[wcs/default-getter-mismatch]`、文面は 3.3 と同じ）。見分けるのは 3.3 と同じ 2 つの形: detail が undefined なのに要素のプロパティに値がある、detail が `{ <prop>: … }` の包みなのにプロパティがオブジェクトでない。書き込みはそのまま行う。`semantics: "event"` のメンバーは見ない。
  - 3.3 は core で警告していた。4.0 は core が hook（`hooks.detail`）を呼ぶだけで、検査と文面は診断の後付けにある（`.` と `/auto` は入れる。`/core` だけのページでは警告しない）。
- **F14**: 状態を受け取った後のコンポーネントのホストに届いた結線（`state.a: x`）は、黙って捨てずに投げる（`<tag>.state has loaded its state: the wiring "state.a" added afterwards cannot reach it — bind the host's wiring before the component loads.`）。マウントを掛け直す仕組みは無い。
  - binder で後から渡したときは `bind()` から投げる。ページの状態が後から読み込まれ、そのとき初めて結線が付くときは、ページの束縛の誤りとして `<wcs-state>` の初期化が失敗する（4.0 のほかの束縛の誤りと同じ扱い）。
  - 2026-10-02 読み替え（品質改善のサイクル 1）: binder で後から渡したときも `bind()` からは投げず、`console.error` に報告する。プロトコルの契約（`protocol/binder.ts` の `bind` の doc と [binder-protocol-design.md](../binder-protocol-design.md) §2 の「Never throws for markup reasons」）を優先した。黙って捨てない点は変わらない。
  - 黙って捨てる動きを固定していた 2 件のテストは、投げるテストに置き換えた。
  - マークアップに最初から結線が書いてあれば、コンポーネントはその結線を待ってから状態を受け取るので、この誤りは起きない。
- **F15**: 構造の指示（`for`・`if`・`elseif`・`else`）の無い `data-wcs` を持つ `<template>` は、普通の要素として束縛する（3.3 と同じ）。`<template>` 自身の属性やプロパティが束縛され、中身は描かれない。ページの walker とプランの walker の両方。

| | 前（`1b669157`） | 後 |
|---|---|---|
| テスト | 1,299 件（通過 1,298・スキップ 1） | 1,301 件（通過 1,300・スキップ 1） |
| カバレッジ | 99.73・99.09・100・99.95 | 99.72・99.03・100・99.95 |
| core（`core.min.js` gzip） | 19,769B | 19,792B（+23B。上限 20,000B まで 208B） |
| 診断の後付け（core を除く） | — | 5,270B |
| e2e | 131/131 | 131/131 |

### サイズ: terser を後段に通す（2026-09-27）

esbuild の出力（実行時のバンドル 3 つと、分割ビルドのすべてのファイル）を terser にもう一度通す（`minify.mjs`）。あわせて、短縮名の表（`mangle.mjs`）に内部の名前を 11 個足した。

**何が効いたか**
- esbuild も局所の名前は短くしているので、「関数名を短くする」余地は、表に載っていない内部のプロパティ名だけだった（`invalidateUnder`・`checkArity`・`claimed` など 11 個で −55B。esbuild だけの出力で測った）。
- terser は名前を出現回数の順に付け直すので、gzip がよく効く。名前の付け直しだけで core が −719B、式の畳み込みを合わせて −1.2KB。
- terser の設定: `module: true`、`compress: { passes: 2 }`、`mangle: true`。プロパティ名は変えない（分割ビルドの後付けは、esbuild が付けた名前で core に届く）。export の名前も変えない。`unsafe` 系は使わない。
- 試して見送ったもの: 組み込みフィルタの表を配列の形にする（`{factory, arity}` を 24 回書いている）。約 −26B で、読む側のコードが増えるので正味はほぼ 0。
- 公開の型にある `hasConnectedCallbackPromise`（静的フラグ）は表に入れない。

| gzip | 前（esbuild だけ） | 後 |
|---|---|---|
| core（`core.min.js`） | 19,792B | 18,534B（−1,258B。上限 20,000B まで 1,466B） |
| `/auto`（`auto.min.js`） | 40,965B | 38,635B（−2,330B） |
| `.`（`index.esm.js`） | 43,656B | 41,466B（−2,190B） |
| 分割ビルドの core（`core.js`＋チャンク） | 23,984B | 22,620B（−1,364B） |

- 上限 20,000B は esbuild だけの出力で決めた目安。測る物（`core.min.js` の gzip）は同じで、配る物がそのまま小さくなった。
- 確かめたこと: 縮小バンドルと分割ビルドの突き合わせのテスト（`bundle.test.ts`・`split.test.ts`）は、同じ `minify.mjs` を通した出力で走る。全テスト 1,302 件（通過 1,301・スキップ 1）、e2e 131/131（dist を使う）。
- `bundle.test.ts` に、短くした名前が要素（`<wcs-state>` のクラスが継ぐ HTMLElement の鎖）と Object のプロパティ名に重ならないことのテストを足した。短くしたクラスのメンバーが、要素のプロパティを隠さないように。
- 性能: 目標の 2 項目を、同じセッションで順番を入れ替えながら 6 回（各 180 サンプル）測った。中央値は cold 10,000 行 75.3 → 75.2ms、warm 1,000 行 5.8 → 5.8ms、cold 1,000 行 11.0 → 11.3ms、warm 10,000 行 46.9 → 47.2ms で、差はばらつきの範囲。最初の 2 回（各 3 周）は、1 周ごとの中央値が 2 つの山（cold 10,000 行で 40〜56ms と 70〜80ms）のどちらに寄るかで大きく振れたので、周を増やした。
- ビルドは terser の分だけ遅くなる（24 ファイルで約 1.8 秒。`npm run build` 全体は約 9.5 秒）。devDependencies に `terser` を足した（3.3 のビルドも terser を使う）。

### Issue #330〜#338 の確認（2026-09-27）

2026-09-26 に登録された 9 件（どれも 3.3.x の修正の検証中に見つかったもの）を、Issue の再現手順のまま state-next で流した（`__tests__/issues.test.ts`）。

| Issue | state-next | 備考 |
|---|---|---|
| #330 for / if の中の spread が未定義の要素で失敗 | 起きない | 行の中・if の枝の中の spread も、要素の定義を待って展開する（`whenDefined`） |
| #331 コンポーネントのメソッドを `element.state` から呼ぶと、私有キーが描き直されず、ツリーのキーは readonly で投げる | 起きない | `element.state` はコンポーネントのエンジンのプロキシで、読み取り専用の文脈に束ねない |
| #332 マークアップの数値添字のパスが、添字のパスでの書き込みに追従しない | **起きていた**（2026-09-27 に修正） | §2.5 の F17 |
| #333 for で描いていないリストの要素を差し替えると、子のパスが古い値を返す | 起きない | 差し替えた行の子の読み・getter・`$getAll` が新しい値 |
| #334 SSR 中に空でないリストへ行を足すと境界が崩れ、ハイドレーション後に一覧を書き換えられない | 起きない | 1 行の一覧に 2 行足す形（`textContent:` とマスタッシュ）、空の一覧に 2 行ずつ 3 回足す形とも、サーバの行を引き取り、追加・削除・置き換えに追従する |
| #335 同じバッチで一覧を置き換えてから要素に書くと、for が壊れる | 起きない | 形 A・形 B とも、その後の並べ替え・追加・置き換えまで正しく、エラーも出ない |
| #336 SSR で if の中の if があると、外側の else が内側の if と組になる | 起きない | 内側に else がある形・無い形とも、外側の else が外側の if と組になる |
| #337 行の要素の出力を行そのものに束ね、同じ値を返すと幽霊行が残る | 起きない | `$1` は 0, 1, 2。一覧を縮めても空にしても行は残らない（state-next は値の `indexOf` で行を入れ替えない） |
| #338 行の要素の出力を一覧の元のキーへ束ねると、マイクロタスクの無限ループで固まる | 起きない（打ち切って報告する） | drain が 32 回で打ち切られ `#11`（`updates did not settle after 32 passes`）を報告する。評価は 33 回、ページは固まらない。Issue が望む「循環しているパスの名前」は報告に入らない |

- #337 のテストでは `$1` を行の getter から読んだ。マークアップの `$1` は state-next で束縛できない（§2.5 の F18。Issue とは別の、3.3 との差）。
- #334・#336 のテストは、`issues.test.ts` の SSR の補助（`serverRender` → スナップショット → `hydrate`）で流した。`serverRender` に、スナップショットの前に待つ時間を足した（`$connectedCallback` の `await` の後の書き込みを待つため）。

### F17・F18・F19（2026-09-27）

- **F17（#332）**: マークアップに書いた数値添字のパス（`items.0.v`、行の中の `.items.0.v`）は、`this["items.0.v"]` と同じく添字として読み書きする。数値の段を持つパターン（マークアップだけが作る。プロキシは添字を行に解く）に、プロキシを通して読み書きする accessor を付ける（`Engine.markupAccessor`、`onPatternCreated` から。再セットの後も付け直す）。読みは getter の読みとして追跡されるので、添字のパスへの書き込み・要素の差し替え・並べ替え・一覧の置き換えに追従する。行の getter（`items.0.double`）も読める。双方向の束縛の書き戻しは setter で添字のパスへ書く。
  - 一覧でない入れ物の数値のキー（`usersById.42.name`）は、添字で読むと undefined になるので、これまでどおり字面どおりに読む（3.3 のマークアップと同じ）。
  - 診断の後付けの `wcs/binding-path-missing` は、数値添字のパスを、それが指すパターン（`items.*.x`）で確かめる。行の getter を「宣言されていない」と誤って警告しなくなり（#332 の `.d` の警告）、打ち間違い（`items.0.doubel`）には行の getter も候補に挙げる。
  - #332 のテスト（`issues.test.ts`）の `it.fails` を外した。
- **F18**: マークアップの `$1`（`{{ $1|add(1) }}`、`textContent: $2`）は、最も内側のループの行のパターン（`items.*.$1`）の getter として読む。getter の中の `$k` の読みなので、添字の見張り（`indexWatchers`）に載り、行の追加・並べ替え・削除に追従する。ループの外の `$1` は `[wcs/wildcard-rank]` #1401 で投げる。
- **F19**: 表示のプロパティ（`textContent`・`innerText`・`innerHTML`）には文字列にしてから書く。

| | 前（`8a0af7fe`） | 後 |
|---|---|---|
| テスト | 1,302 件（通過 1,301・スキップ 1） | 1,326 件（通過 1,325・スキップ 1） |
| カバレッジ | — | 99.72・99.04・100・99.95 |
| core（`core.min.js` gzip） | 18,534B | 18,723B（+189B。上限 20,000B まで 1,277B） |
| e2e | 131/131 | 131/131 |

- 性能の A/B は取っていない。hot path への変更は、表示のプロパティへの書き込みの `String(v)` だけ（文字列ならそのまま返る）。数値の段の確かめはパターンを作るときだけ。

### コンポーネントのマウントの `#ro`（2026-09-27）

後回しにしていた R6 のうち `#ro` を入れた。これまでは黙って無視され、コンポーネントからの書き込みがそのままホストに届いていた（3.0 で入った約束に反する）。3.3 と同じ約束にした（README「`#ro` on a mount is honoured (3.0)」、docs/migration-v3.md）。

- `state#ro: user`・`state.title#ro: doc.title`・行の `state#ro: .` の対応を通る、コンポーネントのコードの書き込み（メソッドの `this.x = …`、`element.state.x = …`、入れ子の `this["addr.city"] = …`、`$setAll`／`$resolve`）は、書く前に投げる。文面は 3.3 と同じ: `[wcs/mount-readonly] <tag> cannot write "name": it is mounted read-only ("state#ro: user"). Write it on the host, or drop #ro from the mount.`
- コンポーネントの中の要素からの書き戻し（双方向の入力、radio／checkbox、wc-bindable のイベントと初期値）は、投げずに書かない（その束縛に `#ro` を付けたのと同じ。3.3 は束縛に `#ro` を足していた）。
- ホストからの書き込みは、これまでどおりコンポーネントに届く。`#ro` の無い対応と私有キーは書ける。
- 仕組み: core の `write` に「要素が書き戻した」の印（`element`）を足し、受け口 `beforeWrite` に渡す。受け口 `hostBinding` に結線の `#ro` を渡す。scopes の後付けが、書き込むパターンから上へたどって最初の対応（最も長い接頭辞）の `#ro` を見る（`guardReadonlyMount`）。
- 3.3 との差: 文面の書けないパスは、3.3 は具体的なパス（`items.0.v`）、4.0 はパターン（`items.*.v`）。
- テスト 5 件（`fixes.test.ts`）。core 18,740B（+17B）。テスト 1,331 件（通過 1,330・スキップ 1）、e2e 131/131。

### コンポーネントのマウントのエクスポートした getter（2026-09-27）

R6 の残り。3.3 の README「Exported getters」と同じ約束にした: ツリーに無いキーの読みは、その位置にマウントしたコンポーネントの accessor が答える。ツリーにあるキーはツリーが勝つ。私有キーとメソッドは見せない。

- エクスポートするのは丸ごとのマウント（`state: user`、行の `state: .`）の、コンポーネントの状態の accessor（getter／setter。プロトタイプの鎖も見る）。メソッド・私有データ・名前に `*` のある accessor はエクスポートしない。点を含む名前は、頭が私有データのとき（`form.label`）だけエクスポートする（頭がツリーのキーの `info.upper` はツリーの側の accessor）。
- 仕組み: コンポーネントが登録されたとき、ホストのエンジンの公開パスのパターン（`user.display`、`users.*.display`）に accessor を付ける。getter は、ツリーの親を追跡して読み、キーがあればツリーの値、無ければその行にマウントしたコンポーネントの accessor の値（無ければ undefined）。ホスト自身の accessor がそのパターンにあれば、そちらが勝つ。
- 依存: コンポーネントの accessor が変わりうるとき（受け口 `getterReached`）、ホストの公開パスを無効にする。登録・切断・再接続でも無効にする（切断中は undefined、再接続でまた読める）。行の `.display`・`$getAll("users.*.display", [])`・行の追加に追従する。
- 自己再帰のコンポーネント（行ごとに自分をマウントする木）で、各段の `total` が子の `total` を `$getAll("children.*.total", [])` で読み、深い葉の変更が根まで届く。
- 外からの書き込み: ツリーにキーがあればツリーへ、無ければコンポーネントの setter（getter だけなら 3.3 と同じ文面で投げる: `Cannot write to "display" on mounted <tag>: the accessor has no setter. …`）。コンポーネントがいなければツリーへ書く。
- 誤りと警告（文面は 3.3 と同じ）: ツリーにあるキーは登録時に一度 `[wcs/mount-export-shadowed]`。同じインスタンスに同じキーをエクスポートする 2 つのコンポーネントは、読んだときに `[wcs/mount-export-ambiguous]`。
- 3.3 との差: 初めの読みは、コンポーネントが登録される前なら undefined で、登録で収束する（3.3 と同じ）。`binding-path-missing` の遅延の検査（1 マクロタスク後）がそれより前に走ると、警告が出ることがある（3.3 の README と同じ注意）。
- テスト 11 件（`fixes.test.ts`）。happy-dom は `<template>` の中身の要素も生成するので、自己再帰のテストは中身を `connectedCallback` で入れる（README の user-card と同じ形）。
- core は変わらない（18,740B）。scopes の後付けが 6,903B → 7,679B（+776B）。テスト 1,342 件（通過 1,341・スキップ 1）、カバレッジ 99.72・99.03・100・99.95、e2e 131/131。

### `substr` を外して `slice` に一本化（2026-09-27、R4）

- formats の後付けから `substr` を外した（実装・組み込みの名前の一覧・メタデータ）。manifest の `filters`・`filterMeta` からも消える。
- `substr` を書いたページは `[wcs/filter-unknown] filter not found: substr.` で失敗する。診断の後付けは、書き換えを案内する: `"substr" was removed in 4.0 — write slice(start, start + length): slice takes the end index, not a length.`（第 2 引数の意味が違う — 長さと終わりの位置 — ので、名前の近さの候補では直し方が分からない）。
- 公開面のテスト（`public-surface.test.ts`）は、manifest の `filters`・`filterMeta` を 3.3 から `substr` を除いたものと比べる（意図した差）。
- リポジトリのページ・e2e のフィクスチャ・デモに `substr` の使用は無かった。
- 残り: lint・VS Code 拡張の案内（§3）、wcstack-skill の記述（§3）、4.0 の README と移行ガイド（§5）。
- core 18,736B（−4B）。テスト 1,340 件（通過 1,339・スキップ 1）、e2e 131/131。

### Issue #347〜#368 の確認（2026-09-27）

2026-09-27 に登録された 22 件を state-next で確かめた。#355 は vscode-wcs／lint の Issue で、実行時の確認の対象外（§3 に 4.0 での直し方を書いた）。残り 21 件を 3 つに分けて並行で流した（SSR 7 件・リストと行 8 件・コンポーネントなど 6 件）。再現のテストは `__tests__/tmp-issues-ssr.test.ts`・`tmp-issues-lists.test.ts`・`tmp-issues-misc.test.ts`（未コミット。起きる形は失敗するテストとして残してある）。

| Issue | state-next | 備考 |
|---|---|---|
| #347 SSR 後、行の直下に `if:`・`{{ }}` がある一覧を書き換えると崩れる | 一部起きる | SSR 固有の症状は無い。行が `if:` だけの形は F20、行の直下の `if`／`else` の並べ替え・先頭行の削除は F21（どちらも CSR でも同じ） |
| #348 SSR で Light DOM の `bind-component` の子の `if:` がページの `else:` と組になる | 起きない | Issue の形は期待どおり。周辺に F22（テンプレートの中の Light DOM の子）・F23（SSR で子の `if:` が失われる）。`else:` を `<ul>` の後に置く形は、4.0 では `#202`（`else:` は `if:` の直後） |
| #349 SSR 後、枝の中の連鎖や包まない 3 段の `if:` で 2 つの枝が同時に出る | 一部起きる | 連鎖と行の中の連鎖は期待どおり。包まない 3 段の `if:` は F21（CSR でも同じ） |
| #350 SSR 後、行の `{{ $1 }}` が空 | 起きない | |
| #351 SSR 後、同じ配列を `for: items` と getter の `for:` で描くと行が重複 | 起きない | |
| #352 定義待ちの間に要素を外して戻すと取り消される | 起きない | 定義待ちはブロックが破棄されたときだけ取り消す |
| #353 描画の連鎖の上限に掛からない無限ループ | 一部起きる | F27。microtask で値を出す要素・`$renderedCallback` の循環は止まらない。`$watch` を挟む循環は止まる。`$scan` は 4.0 で廃止 |
| #354 32 段を超える有限の連鎖に `$watch` を足すと上限が誤って出る | 起きる | F28 |
| #356 SSR の最後に隠れた `if:` の中身が包まない `if:`／`for:` | 起きる（原因は CSR 側） | 表示の症状は同じだが、F20・F21 による（CSR でも同じ）。SSR の出力に何かが残る問題は無い |
| #357 スコープ付き CustomElementRegistry | 起きる | F29（コード読みと模擬テスト。ルートも待ち続ける） |
| #358 SSR で作った行の spread | 起きない | |
| #359 入れ替えが揃わないうちに前の配列へ戻す | 起きない | 行が値と一緒に動かないのは 4.0 の意図した差（位置のモデル） |
| #360 外側を並べ替えても入れ子のテンプレートの `{{ $1 }}` が古い | 起きない | |
| #361 入れ替えを 2 つのバッチに分けると `$watch` が別の位置で呼ばれる | 起きない | `$watch` は書いた位置と値で呼ばれる |
| #362 元の配列を返す getter の `for:` が元のパスへの書き込みで描き直されない | 起きる | F24 |
| #363 深さ 1 の `for: groups.0.items` で 2 つの数値添字のパスが `[wcs/wildcard-rank]` | 一部起きる | 例外は起きず、書き込みも着地する。表示は F25（行が空）と F24（別名の getter）で期待に届かない。Issue の対照の形は F20 |
| #364 行の子のパスを描く for が無いと、要素の書き込み・`$postUpdate` が届かない | 起きない | |
| #365 同じオブジェクトを 2 つの行に置く | 一部起きる | F26（`for:` の行と行の getter だけ古い） |
| #366 `$eq` の path の数値添字 | 起きない | |
| #367 部分マウントの async メソッドの await の間に行が消える | 起きない | 別の行には着地しない。周辺に F30 |
| #368 プールから使い回した行のコンポーネントの `$connectedCallback` | 起きない | 4.0 は行の要素を使い回さない |

- happy-dom の癖（テストで吸収した）: 定義より前に作った要素を `cloneNode` で複製すると、文書に入るまで upgrade されない（Chromium は複製の時点で upgrade する）。

### F20〜F23・F27・F28・F30 の修正（2026-09-27）

§2.5 の F20〜F30 のうち、7 つを直した。Issue の再現のテストは `__tests__/issues-ssr.test.ts`・`issues-lists.test.ts`・`issues-misc.test.ts` に正式に置いた（一時ファイルから改名）。まだ直していない F24・F25・F26・F29 の形は `it.fails` で残し、`else:` を `if:` の直後に置かない #348 の形 3 は、4.0 では `#202` で失敗することを確かめる形にした。

- **F20・F21**（`dom/view.ts`・`plan.ts`）: ブロックの範囲を「先頭の直下ノード（そこをアンカーにする入れ子のビューがあれば、その描いた最初のノード）から、最後の直下ノードまで」として動かし、消す（`Block.head()`、`lead`、`headAt`）。入れ子のビューはアンカーの前に描くので、範囲は連続している。`for:` の行の並べ替えの基準も `head()` にした。直下が構造のアンカー 1 つだけのテンプレートは、単独で複製しない（`single` はコメントでないときだけ）。直下が要素 1 つのブロック（jsfb の行）は、これまでと同じ経路。
- **F22**（`dom/plan.ts`）: テンプレートの中の Light DOM の `bind-component` の子の中身は、ページの走査と同じく、コンポーネント自身のエンジンが束ねる（`componentScope`）。
- **F23**（`ssr/ssr.ts`）: サーバのアンカーをページのルートごとにも記録し、スナップショットで、同じルートの `bind-component` のエンジン（Light DOM のコンポーネント）のアンカーとビューも変換する。ほかのルート（別の `<wcs-state enable-ssr>`）のエンジンは含めない。
- **F27**（`engine.ts`）: 描画から続いた書き込み（要素の書き戻し、`$renderedCallback` の中の書き込み — async のものは Promise が終わるまで、`$watch` のハンドラの書き込み）だけで始まった drain が 100 回続いたら、そのバッチを適用せずに打ち切り、一度 `#41`（`render chain depth limit exceeded (100 drains that rendering itself started); bindings for this batch were not applied.`）とそのバッチのパスを `console.error` に出す。コードからの書き込み（ユーザーの操作、`await` の続き、`$stream`）で始まった drain と、マクロタスクをまたいだ drain で数え直す。上限 100 は 3.3.x の #338 の修正と同じ。3.3.x は「束縛を適用している間の同期の書き込み」だけを数え、microtask で値を出す要素・async の `$renderedCallback` は止めない（#353）。4.0 はこれらも止める。（2026-10-03 更新）DevTools へは `state:render-chain-limit`（`maxDepth: 100`・捨てた仕事の `paths`）を送り、`console.error` にも同じパスを添える。1 回の drain の中で落ち着かない打ち切り（`#11`）も、同じイベントを `maxDepth: 32` で送り、`#11` は連鎖ごとに 1 回だけ報告する。`$stream` の再開の書き込みも反応として数える。arbiter が適用を遅らせたときは、その適用が同期に書いた書き戻しが起こす drain（とその反応の drain）が、適用を出した drain の連鎖の続きを数える（`carried`。マクロタスクの区切りで戻すのはタスクの連鎖だけ）。適用の後に `await` を挟んで書く async の `$renderedCallback` は運ばれず、その循環は arbiter のタスクごとに 1 周して止まらない（固まりはしない）。
- **F28**（`temporal/watch.ts`・`stream.ts`、2026-10-03 更新）: `$watch` の連鎖は 3.4 と同じく書き込みごとの深さで数え、深さ 32 を超えた書き込みが起こしたハンドラは動かさない（3.x と同じく 33 段まで動く）。同じバッチに相乗りした描画の書き戻しは、連鎖を伸ばしも戻しもしない（#354）。打ち切るのは上限を超えたハンドラだけで、同じバッチのほかのハンドラは動く（3.x はバッチごと）。`$stream` の再開も段に数え（再開を起こした書き込みの深さ + 1）、実行を始めたタスクの中で届いた値が別の stream の args に届くと、その再開は実行と同じ深さで数える（すぐに値を出す source どうしが互いの args を読む循環も止まる。値が起こす `$watch` は数え直し）。打ち切りは `state:watch-chain-limit` で、同じタスクの中では新しいパスのときだけ報告する。行 getter の `$watch` は、リストが残した行で値が変わらず、同じバッチの書き込みが getter の読んだもの（行の外 — 直接、またはその getter が読む getter を通して）を変えていないときは発火しない（#389）。getter と args の深さは、最後に評価してから最初の書き込みのもの（届いた getter は読まれるまで届き直さない）、drain の中で同期し直した一覧が届けたときは 0 — それらを通る循環は F27 に任せる。ハンドラと再開の書き込みは描画の連鎖（F27）にも数えるので、`$watch` と描画が交互に回るループは F27 の上限で止まる。
- **F30**（`scopes/component.ts`）: ホストの行が消えた後のコンポーネントのコードの書き込みは `The host row of <tag> was removed.` で拒む（3.3.x と同じ文面）。要素からの書き込みは捨てる。
- **async のイベントハンドラ**（`dom/plan.ts`）: `onclick: method` の async のメソッドが拒否した Promise を `console.error` に報告する（これまでは未処理の拒否になっていた）。F30 の確認で見つけた。
- 番号 #41（`RenderChain`）を足した。

| | 前（`6c45352d`） | 後 |
|---|---|---|
| テスト | 1,340 件（通過 1,339・スキップ 1） | 1,522 件（通過 1,507・意図した失敗 14・スキップ 1） |
| カバレッジ | 99.72・99.03・100・99.95 | 99.71・98.99・100・99.93 |
| core（`core.min.js` gzip） | 18,736B | 19,070B（+334B。上限 20,000B まで 930B） |
| e2e | 131/131 | 131/131 |

### F24・F25・F29 と F26 の扱い（2026-09-27）

決定: F24（と同じ仕組みの F25）は「同じ配列を持つ一覧を結び付ける」、F26 は 4.0 の既知の制限として記録する、F29 は Chromium の e2e で確かめて入れる。

- **F24・F25**（`engine.ts`）: 一覧を同期するたびに、配列（本物の配列だけ）ごとにそれを持つ一覧を記録する（`listsByArray`）。同じ配列を持つ一覧が 2 つ以上になると、それらに `shared` の印が付く。印のある一覧の行への要素・葉の書き込みは、同じ配列を持つほかの一覧の同じ位置の行に届く（行の値の更新、子の一覧の同期、`written`、描き直し。`mirror`）。元の配列をそのまま返す getter の `for:`（#362）、別名の getter（#363 の `for: current`）、数値添字のパスの `for:`（`for: groups.0.items`、#363）が、どちら側から書いても追従する。印の無い一覧（ほとんど）は、書き込みの経路でフラグを 1 つ見るだけ。
  - F25: 数値添字の段の後ろにワイルドカードがあるパス（`groups.0.items.*.v`）には F17 の accessor を付けない。行は自分の値から読み、添字のパスからの書き込みは上の結び付けで届く。
- **F26**: 4.0 の既知の制限。同じオブジェクトを 1 つの一覧の 2 つの行に置くと、片方の行への葉の書き込みは、もう片方の行の束縛と行の getter に届かない（読み・ルートの getter・`$getAll` は新しい値）。直すには一覧を作るたびに重複を調べる必要があり、行の生成の費用に響くため。テスト（`issues-lists.test.ts` の #365）は `it.fails` で症状を残した。README（移行ガイド）に書く。
- **F29**（`dom/wc.ts`・`scopes/component.ts`）: 定義を待つ登録簿を、要素の `customElementRegistry`（スコープ付きの登録簿）から引く。行の要素は、テンプレートの中身を文書に取り込んだ時点で global の登録簿を持ち、shadow root に入った時点でスコープ付きのものに替わるので、文書に入っていない要素で、今の登録簿がタグを知らないときは、置かれた後まで 1 マイクロタスク待つ（`customElementRegistry` のあるブラウザだけ）。コンポーネントのホストの定義待ちも同じ登録簿で待つ。
  - Chromium 149 で確かめた（`e2e/tests/state-scoped-registry.spec.ts`・`e2e/fixtures/state-scoped-registry.html`）: 最初に描いた行・後から足した行・ルートのプロパティの束縛と spread、スコープ付きの登録簿に後から定義した要素。global の登録簿はタグを知らないまま。このテストは `STATE=next` のときだけ走る（3.3 は #357 のまま）。
  - happy-dom はスコープ付きの登録簿を持たないので、unit では要素に `customElementRegistry` を足して待ちの経路だけを確かめた。#357 の模擬テストは外した。

| | 前（F20〜F30 の修正の後） | 後 |
|---|---|---|
| テスト | 1,522 件（意図した失敗 14） | 1,523 件（通過 1,520・意図した失敗 2（F26）・スキップ 1） |
| カバレッジ | 99.71・98.99・100・99.93 | 99.66・98.87・100・99.93 |
| core（`core.min.js` gzip） | 19,070B | 19,368B（+298B。上限 20,000B まで 632B） |
| e2e | 131/131 | 132/132（スコープ付きの登録簿を足した） |

- 性能（F20〜F30 の修正をすべて入れた後。修正の前のコミット `0de3ec55` の src から同じ方法で作ったバンドルと、同じセッションで順番を入れ替えて 4 回・各 96 サンプル）: 中央値は warm 1,000 行作成 5.65 → 5.60ms、cold 10,000 行作成 70.55 → 69.55ms、warm 10,000 行作成 43.8 → 44.5ms、cold 1,000 行作成 10.25 → 10.5ms で、差はばらつきの範囲。F24・F29 を入れる前の計測で warm 10,000 行作成が 3ms 遅く出たが、この計測では消えた。

### CSP の診断の移植と CSP の文書の訂正（2026-09-28）

分割エントリと CSP の検討（[root-attributes.ja.md](./root-attributes.ja.md) §4）から始めた。実ブラウザ（Playwright の Chromium・Firefox・WebKit）で確かめたことと、直したこと。

**確かめたこと**
- 分割エントリの読み込み（静的 import と、`import.meta.url` からの相対の動的 import）は、ホストの許可だけ・nonce だけ・nonce と `'strict-dynamic'` のどれでも通る。
- モジュールの `import()` は、import を書いたモジュールを読み込んだ `<script>` の nonce を引き継ぐ。state（3.x・state-next）と router のバンドルを nonce 付きの `<script>` で読めば、blob: の import は `script-src blob:` なしで通る。docs/csp の「nonce では救えない」は誤りだった。
- `<wcs-state>` の中の `<script type="module">` はブラウザも評価する。CSP が無いか、その `<script>` に nonce があると、トップレベルのコードが 2 回走る（3.x も同じ）。docs/csp の「ブラウザからは実行されない」は誤りだった。
- Firefox は `securitypolicyviolation` を import の失敗より後（次のタスク）に出す。Chromium と WebKit は失敗より先に出す。

**直したこと**
- state-next に CSP の診断を移した（3.x の `stateLoader/loadFromInnerScript.ts` にあり、state-next に無かった。docs/csp §9 の約束）。`element.ts` の `loadInnerScript` が、読み込みの間だけ違反を購読する。失敗したら 1 タスク待ってから判定する（Firefox の順のため）。CSP を見たら #42（`M.InlineBlocked`）、見なければ元のエラーの文面を添えた #43（`M.InlineFailed`。元のエラーは `cause`）で投げる。文面は診断の後付けにあり、#42 の文面は nonce の手当ても案内する。
- テスト 7 件（`coverage-element-load.test.ts` に 5 件、文面の表に 2 件）。Firefox の順のテストは、待ちを外すと落ちることを確かめた。作り直した `auto.min.js` で、3 エンジンとも #42 の文面になり、構文エラーでは #43 の文面になることを確かめた。
- docs/csp（ja / en）: 冒頭・§0・§3 の表と本文・§3.3・§4・§5・§9 を直し、§2.1（分割エントリ）を足した。state・router・ルートの README（ja / en）の CSP の注記を直した。
- e2e: `e2e/tests/csp.spec.ts` と fixture 3 つ（nonce 付きで state のインラインが読める・nonce が無いと CSP を断定して失敗する・nonce 付きで router のガードが動く）。3.3 と state-next の両方で通る。

| | 前 | 後 |
|---|---|---|
| テスト | 1,523 件（通過 1,520・意図した失敗 2・スキップ 1） | 1,530 件（通過 1,527・意図した失敗 2・スキップ 1） |
| カバレッジ | 99.66・98.87・100・99.93 | 99.66・98.87・100・99.93（変えた 3 ファイルは 100） |
| core（`core.min.js` gzip） | 19,368B | 19,494B（+126B。上限 20,000B まで 506B） |
| 全部入りの `auto.min.js`（gzip） | 40,640B | 40,963B（+323B。文面を含む） |
| e2e | 132/132 | 135/135（CSP の 3 件を足した。3.3 では 134 件通過・スキップ 1） |

**残り**（state-next の外）
- 3.x の state（`stateLoader/loadFromInnerScript.ts`）は失敗の直後に判定するので、Firefox では CSP で止められても非断定の文面になる。文面も nonce の手当てを案内していない。3.4.0 には入らなかったので、3.5 で直す（R3。router は 85000a00 の移植で直す）。
- ~~router（`loadGuardHandler.ts`）も同じ~~ 済み（下の「router の CSP の診断」）。
- インラインの `<script>` が 2 回走る件の挙動は変えていない（§2.4）。
- wcstack-skill の CSP の記述に同じ誤りがある（§3.1）。

### router の CSP の診断（2026-09-28）

上の「残り」のうち、4.0 の後も残る router の分を直した。

- `packages/router/src/loadGuardHandler.ts`: blob: と data: の両方の import が失敗したあと、1 タスク待ってから CSP かどうかを判定する（state-next と同じ。Firefox の順のため）。CSP の文面に nonce の手当て（router を読み込む `<script>` に nonce）を足した。
- テスト: CSP の文面のテストを新しい文面に合わせ、Firefox の順のテストを 1 件足した（待ちを外すと落ちることを確かめた）。router は 764 件すべて通過、カバレッジ 100・99.5・100・100、lint と型検査も通過。
- 実ブラウザ（作り直した `auto.min.js`、各 5 回）: Firefox は修正前が 5 回とも非断定、修正後は 5 回とも断定。Chromium と WebKit は前後とも断定。
- router の `dist/` はリリースのときに作り直すので、コミット済みの dist はまだ修正前（e2e の router はこの dist で動く）。CHANGELOG もリリースのときに書く。
- docs/csp（ja / en）§9 の「router は待たない」を「3.3.0 より後の版は待つ」に直した。

### Issue #372〜#391 の確認（2026-09-28）

2026-09-27 に登録された 20 件を state-next で確かめた。4 つに分けて並行で流した（SSR 4 件、リストと行 6 件、添字のパスと性能 5 件、コンポーネントなど 5 件）。確かめた時点では、合わせて 183 件で、通過 153・失敗 30 だった（起きる形は、期待を書いた失敗するテスト）。すべて happy-dom で流し、Chromium の e2e では流していない。再現のテストは、直した後に `__tests__/issues2-ssr.test.ts`・`issues2-lists.test.ts`・`issues2-paths.test.ts`・`issues2-components.test.ts` に正式に置いた（下の「F31〜F33・F35〜F37 の修正」）。4.0 に無いフィルタ名は読み替えた（`uc` → `upper`、`inc(1)` → `add(1)`）。

| Issue | state-next | 備考 |
|---|---|---|
| #372 SSR 後、Light DOM の `bind-component` の子の `{{ }}`・`for:` が追従しない | 起きない | 別名・同名の配線、ホストと子の同名の一覧、子の私有リスト、ページの行の中の子とも期待どおり。目印は子の語彙の式のまま（`<!--wcs-t:x-->`）で、範囲はノードで引き当てる。周辺に F33 |
| #373 SSR 後、`{{ }}` が出力フィルタを失う | 起きない | 目印に式全体（`name\|upper`）が残り、行はテンプレートの計画から束ねる。ハイドレーションの間のちらつきも無い |
| #374 inline の SSR で、枝・行の中の Light DOM の子の `if:` がスナップショットに載らない | 対象外（orchestrated は起きない） | orchestrated は枝・行・`elseif:`・孫とも期待どおり（F23）。inline のスナップショットは 4.0 に無い。古いレンダラと組むと `<wcs-ssr>` が出ず、ページ全体が警告なしに固まる（下の「F 番号を付けないもの」） |
| #375 SSR 後、getter を条件にした `if:`／`elseif:` が追従しない | 起きない | 連鎖を組むときに条件を読む（引き取りでも同じ）ので、getter の依存ができる。行 getter・`$1` を読む getter・枝の中の連鎖も期待どおり。router の `get q()` は、query を状態のキーにした形で代用した |
| #376 行の中でトップレベルのリストを回す `for:` で、外側の一覧が消える | 起きない | CSR・SSR とも描け、`tags` の書き込みと外側の行の追加・削除に追従する（1 本のルートの一覧を、行ごとの `ForView` が `extra` として描く）。内側の行は親の行を持たない（下の「F 番号を付けないもの」）。`<select>` の形は初期値が F31、内側で外側のパス（`g.*.n`）を読むと F32 |
| #377 配列をそのまま返す getter の行から書くと、元のリスト・`$getAll`・`for:` が古い | 一部起きる | getter のパスへの書き込み、要素の差し替え、getter の連鎖、同じ配列を持つ普通のキーは、F24 の `mirror` で届く。`$postUpdate` の 2 形は起きる（F36）。写しを返す形（`filter = active`）の checkbox は F26 の系統（下の「F 番号を付けないもの」） |
| #378 退避したキーの添字のパスが、元のキーを絞り込んだ後に別の要素を指す | 起きない | 一覧はパターンごとに行を持ち、配列の台帳が無いので、`backup` は自分の配列から行を作る |
| #379 共有した内側の配列の要素の差し替えが、片方の外側の行にしか出ない | 起きない | 外側の行ごとの子の一覧が同じ配列を持つので `shared` になり、`mirror` で両方に届く。外側の一覧を写しても失敗しない |
| #380 入れ替えで `$watch("items.*")` の `prev` がずれる | 起きない | 位置のモデル（行は値と一緒に動かない）。`prev` は、書いた位置の行に最初の書き込みで記録される（#361 と同じ扱い） |
| #381 1 バッチで一覧を 2 回置き換えると、`$eqIndex` の行 getter が古い | 起きない | `$eqIndex` の付け替えは、`sync` のたびに一覧ごとの前の行と新しい行で行う。2 回・3 回の置き換えの総当たり（575 通り）で、表示と読みが正しい |
| #382 スクリプトで読む数値添字のパス（`$watch` のキー、数値キーのオブジェクト、空の一覧） | 一部起きる | `$watch("items.0.v")` と空の一覧は期待どおり。数値キーのオブジェクト（`sales.2024.total`）は F34 |
| #383 行 getter の中の、`*` と数値の添字が混ざったパス（`groups.*.sel.0.id`） | 起きない | 読み・`$eq`・`$resolve` とも期待どおり。葉・要素・一覧の書き込み、外側の並べ替え、行の追加に追従する。`*` は文脈の行、数字は添字として段ごとに解く（lint は §3） |
| #384 行の部品の shadow の中の、`for:` の外の `state: .` | 起きない（形を指す診断になる） | パースの段階で `[wcs/wildcard-rank] "." is relative: it needs an enclosing "for" template`（#1402）になる。`users.*..` などの書いていないパスは出ない。ただし文面に要素名が無く、走査が止まる（下の「F 番号を付けないもの」） |
| #385 完全マウントの行の部品で、リストの置き換えが行数の 2 乗以上に遅い | 起きない | 私有キーは部品の state（要素ごと）にあり、ホストの木にマーカーのパスを作らない。2 回目・3 回目の置き換えは 250〜2,000 行でほぼ比例し（2,000 行で 120〜240ms）、繰り返しても遅くならない。部分マウントと同じ程度 |
| #386 要素の書き込みで行を差し替えると、完全マウントの部品の私有キーが初期値に戻る | 起きない | 位置の行と要素がそのまま残り、私有キーは要素ごとにある（部分マウントと同じ）。行を消すと、`$disconnectedCallback` が控えた値（`tid`）を読める |
| #387 別の root へ移した要素の束縛が止まる（root の作成順で変わる） | 起きない | 4.0 は root ごとの MutationObserver を持たず、束縛は束ねたエンジンに属する。どちらの向きでも止まらず、元の root の state に追従する（行き先の state には追従しない）。定義待ちも取り消されない。周辺に F38 |
| #388 `for: groups.0.items` の行の、解決しないパスに診断が出ない | 一部起きる | 打ち間違い（`.nmae`）は警告する。行 getter（`.double`）は空で描かれ、警告も出ない（F37） |
| #389 要素の書き込みの費用が、行の下で読んだパスの種類の数に比例する | 一部起きる | 辺の登録は無い。ただ要素の書き込みが `forSubtree` で下の全パターンを辿るので、読んだ綴りの種類の数（K）に比例する（K = 10,000 で 0.1〜0.2ms、100,000 で 1.5〜2.8ms。happy-dom）。普通の形での上乗せは無い（×1.01〜1.14） |
| #390 外側の行の位置が変わる更新が、入れ子の行を辿る | 起きない | 位置の変化は、`$k` を読む getter（`indexWatchers`）にだけ届く。外側 3,000 行の先頭への追加・先頭の削除は、入れ子の行の数に比例しない（0.1〜0.4ms、happy-dom） |
| #391 自己再帰の部品の木（P2-5）のテストが重い | 対象外（3.3 のテストの Issue） | state-next に同じテストは無い。同じ木（深さ 5、364 個）で、エンジンの時間はマウント 107〜194ms、葉の 100 回の更新 7〜19ms（同じ機械で 3.3 は 319ms・123ms）。3.3 のテストの約 9 秒は、ほとんどが `setTimeout(0)` の待ち。同じ待ち方にすると、state-next も 4〜5.7 秒・1〜2.7 秒になる。再評価は祖先の経路だけ（各段 1 回） |

**F 番号を付けないもの**（どれも判断か文書が要る）
- **F26 の範囲**: 同じオブジェクトが別の配列の 2 つの一覧に載る形でも、F26 と同じことが起きる。TodoMVC の絞り込みの定番の形（写しを返す `get shown()` の `for: shown` の checkbox）で、`left`（`$getAll("todos.*.done")`）と `for: todos` の行が古いまま残り、入れた行が active の一覧から抜けない。#378 の、`backup` の行への葉の書き込みも同じ。Issue も #365 の系統として扱っていて、3.3 でも起きる。F26 を既知の制限と決めたとき（1 つの一覧の 2 つの行）より範囲が広いので、決定の見直しか、README での回避の案内が要る。
- **#376 の内側の行**: ルートの一覧の行なので、親の行を持たない。`$1` は内側の添字、`$2` は誤りを出さずに空、イベントに渡る添字も内側のものだけになる。外側の行が要るときは行 getter（`get "g.*.tagsHere"() { return this.tags; }`）で子の一覧にする。移行ガイドに書くかを決める。
- **#374 の inline**: 古いレンダラ（`data-wcs-server=""`）と組むと、4.0 は `<wcs-ssr>` を出さない。クライアントの `hydrate()` は黙って戻り、ページ全体がサーバの出力のまま固まる。案は、ssr の後付けで警告すること（サーバ側で `orchestrated` でないとき、クライアント側でサーバの目印があるのに `<wcs-ssr>` が無いとき）。core には響かない。
- **#384 の診断**: #1402 の文面に、要素名と束縛の文字列が無い。また 4.0 は束縛の構文の誤りが 1 つあると、root や部品の走査を止める（未知のフィルタや `:` の抜けでも同じ）。誤りより前の束縛だけが生き、その部品の `$connectedCallback` も走らない。ページの直下なら root の初期化が失敗する（3.3 は警告と、その束縛の失敗だけで済んでいた）。
- **#389 の性能**: 直すなら、パターンに「下に依存・ルートの束縛・`$eq` の購読がある」印を持たせ、`forSubtree` が印の無い部分木を飛ばす（core +50〜80B の見込み）。→ 2026-10-06 に別の形で直した: パスの読み書きだけが作ったパターンを drain の後に回収する（[scale-verification.ja.md](./scale-verification.ja.md) §3.2）。行の getter が動的なキーを読む形は残る。
- ルートの getter で、行の文脈なしにワイルドカードのパス（`this["items.*.v"]`）を読むと、黙って undefined になる。3.3 は投げる。
- `parsePath` のキャッシュ（`pattern.ts`）はモジュール単位で、上限が無い。動的なキーを大量に読むと増え続ける。パターン表も、エンジンが生きている間は減らない。→ 2026-10-06 に直した（キャッシュは 4,096 件で空にする。パターンは何も持たなければ回収する。[scale-verification.ja.md](./scale-verification.ja.md) §3.2）。
- getter の `$watch` は、値が同じでも呼ばれる（`[1, 1]`）。
- happy-dom の `Range.deleteContents()` は、ノードの数の 2 乗の時間が掛かる（部品の無い素の行でも、1,000 行を空にするのに 1.7 秒、2,000 行で 8.4 秒）。エンジンの不具合ではないが、happy-dom の上のテストと `@wcstack/server` の描画が遅くなる。

### F31〜F33・F35〜F37 の修正（2026-09-28）

Issue #372〜#391 の確認で見つけた F31〜F38 のうち、6 つを直した。F34（数値キーのオブジェクト）と F38（別の root へ移した要素の委譲されたイベント）は、直し方に判断が要るので残した（下の「残したもの」）。

- **F31**（`dom/view.ts`）: `<select>` の `value`／`selectedIndex` に当てた値を、要素に控える（`applyTo`、symbol のキー）。中の `for:`／`if:` が選択肢を描いた後（`ForView.update`・`IfView.update`）に、`<select>`（`<optgroup>` の中ならその親）へもう一度当てる（`reselect`）。束縛を当てる順は変えていない。選択肢を後から読み込む形・並べ替え・選択肢と値を同じバッチで書く形も合う。選んだ選択肢が消えると、ブラウザが先頭を選ぶ代わりに、何も選ばない（`selectedIndex` -1）。静的な選択肢に無い値を当てたときと同じで、state の値は変わらない。利用者が選んだ値は書き戻しで控え直すので、選択肢が変わっても保たれる。
  - Chromium で確かめた（`e2e/tests/state-select-options.spec.ts`・`e2e/fixtures/state-select-options.html`・`state-select-shared-options.html`）。最初の描画の形は 3.3 でも通る。選択肢が後から変わる形と #376 の行ごとの `<select>` は `STATE=next` のときだけ走る（3.3 はその形を描かない、または値を当て直さない）。
- **F32**（`dom/plan.ts` の `boundPattern`）: 束縛のパスの `*` の段ごとに、その段の囲む `for:` の一覧と同じかを、計画を作る時点で確かめる。別の一覧なら `[wcs/wildcard-rank]` #1403（`"b.*.y" ranges over the rows of "b", but the enclosing "for" template at that level renders "a".`）で投げる。段が足りなければ #1401（囲む段の数も示す: `the scope provides 1.`）。束縛（テキスト・プロパティ・spread）、`for:` の右辺、`if:` の条件がすべてここを通る。
  - ページの直下の #1401 の検査（`dom/mount.ts`）は、ここに移ったので外した。#1401・#1402 と同じく走査を止める（4.0 の「誤りは大きく失敗させる」）。3.3 は束縛ごとに `ListIndex not found` で失敗させていた。
  - #1403 の文面には直し方の案内（`$resolve(path, indexes)` で getter の中で読む）を付ける。lint への誘導は、lint が `*` の数しか見なかった間は付けなかったが、lint が 4.0 のパーサで #1403 を検出するようになったので付ける（2026-10-02、§3）。
- **F33**（`ssr/ssr.ts`・`scopes/component.ts`・`hooks.ts`）: ハイドレーションで、ページの側は Light DOM の `bind-component` の子の部分木に触らない（`prepare` と `holdRegions` が `componentScope` を飛ばし、その子を `deferred` に記録する）。子のエンジンがホストをマウントする直前（`start`）に、新しいフックの `adoptScope` がその部分木だけを戻して領域を預け、子のマウントの間だけ引き取りを有効にする。マウントの後は、そのマウントで預けた分の残りだけを捨てる（ほかのエンジンの領域は残す）。子のクラスがハイドレーションの後に定義されても、定義までサーバの描いた値・枝・行がそのまま見え、定義の後はサーバのノードを引き取る。ページの行の中の子、子の中の孫も同じ。core に増えたのはフックの欄だけ。
- **F35・F36**（`engine.ts`）: `$postUpdate(path)` は、`path` の下の一覧を書き込みと同じく同期し、それらの行（同じ配列を持つほかの一覧の行も）の束縛を積む（`touched`）。要素のパス（`$postUpdate("todos.1")`）は、行の値を配列の今の要素に取り直す。同じ配列を持つ一覧には `mirror` を通して届く（`direct` は false）。配列のその場の `push` は、これまでどおり検出しない（README の「新しい配列を代入する」）。`write()` の要素の分岐と葉の分岐は、一覧の同期と `mirror` を 1 か所にまとめた（動きは同じ）。
- **F37**（`features/diagnostics.ts`）: 診断の後付けの数値添字の読み替えを、core が accessor を付ける形（数値の添字の後ろに `*` が無い）だけに限った（`wildcardForm`）。`for: groups.0.items` の行の `{{ .double }}` は `binding-path-missing` で警告し、同じ形の行 getter（`groups.*.items.*.double`）が宣言されていれば、その getter がどの入れ子の `for:` の行に効くかを添える（`The getter "groups.*.items.*.double" is declared for the rows of for: groups → for: .items; a list named by an index has rows of its own.`）。core は変えていない。
- テスト: Issue の再現を `__tests__/issues2-ssr.test.ts`・`issues2-lists.test.ts`・`issues2-paths.test.ts`・`issues2-components.test.ts` に正式に置いた。まだ直していない形（F34 の 6 件、F38 の 1 件、F26 の系統の 3 件、#374 の inline の 1 件）は `it.fails` で残した。計測（#385・#389・#390・#391 の時間）は単体テストから外し、`bench/issues2.perf.test.ts` に置いた（`npx vitest run --config bench/vitest.perf.config.ts`、約 1 分）。単体テストには正しさ（再評価が祖先の経路だけ、入れ子の `$1` の追従など）だけを残した。

**残したもの**（判断が要る）
- **F34**: (1) `resolve` で、数値の段の入れ物が配列でなければ、その段を素のキーとして読み書きする（core +100〜200B の見込み。accessor の getter／setter がプロキシを通ると循環するので、データを直接読み書きする経路が要る）、(2) スクリプト側は形を指す誤りにし、`this.sales[2024].total` の書き方を案内する（+40〜80B の見込み）。
- **F38**: (1) ブロックの外（ページの直下）の要素のイベントだけ、要素に直接付ける（`event.currentTarget` が要素になり、ブロックの中の要素（ルート）と食い違う）、(2) 委譲のリスナーで `composedPath()` を見る。
- **F26 の範囲**（§8 の「Issue #372〜#391 の確認」の「F 番号を付けないもの」）: TodoMVC の絞り込み（写しを返す getter の行の checkbox）に当たる。決定の見直しか、README での回避の案内。
- **#389**: `forSubtree` が印の無い部分木を飛ばす案（core +50〜80B の見込み）。→ 2026-10-06 にパターンの回収で直した（§8「規模の検証」）。
- core の上限まで残り 287B（下の表）。F34 の (1) を入れると、ほぼ使い切る。[root-attributes.ja.md](./root-attributes.ja.md) §10 の計測は、この修正の前の core（19,494B、残り 506B）が基準なので、推奨の「属性＋`$config`／`$features`」（+314B）をそのまま入れると上限を 27B 超える。

| | 前（`5afa3976`） | 後 |
|---|---|---|
| テスト | 1,530 件（通過 1,527・意図した失敗 2・スキップ 1） | 1,715 件（通過 1,701・意図した失敗 13・スキップ 1） |
| カバレッジ | — | 99.65・98.86・100・99.93 |
| core（`core.min.js` gzip） | 19,494B | 19,713B（+219B。上限 20,000B まで 287B） |
| 全部入りの `auto`（gzip） | 40,963B | 41,581B（+618B。diagnostics +259B、ssr +134B、scopes +29B を含む） |
| e2e（`STATE=next`） | 135/135 | 138/138（`<select>` を足した） |

- 性能: 修正の前（`5afa3976` の src から同じ方法で作った `auto.min.js`）と後を、同じセッションで交互に 4 回ずつ（`scripts/audit-state-tech-warmth.mjs`、create1k・create10k・append1k・clear10k）。4 回の中央値の中央値は、warm 1,000 行作成 7.45 → 7.45ms、cold 1,000 行作成 11.8 → 11.95ms、warm 10,000 行作成 71.0 → 72.8ms、cold 10,000 行作成 80.2 → 81.7ms、append 1,000（warm）10.85 → 10.4ms、clear 10,000（warm）63.15 → 61.7ms で、差はばらつきの範囲（1 回ごとの幅は ±10ms を超える）。

### サイズの削減（2026-09-29）

core のサイズを減らす方策を試作して測り（候補ごとに core の gzip の差）、意味を変えない書き換えを採った。機能の置き場所を変える案（View Transition の自動命名を後付けへ −262B、formats の案内 −194B、コードの名前の表を診断の後付けへ −191B、CSP の診断 −85B、旧名の検査 −81B。どれも上限の見積もり）は、判断が要るので入れていない。

**効かないと分かったこと**: terser の設定の調整（−7B 以下）、よく出る名前（`index`・`getter` など）の短縮（各 0〜5B）、使われていないコードの削除（−6B）、重複を関数にまとめるだけの書き換え（gzip が繰り返しをほぼ只で縮めるので、減らないか増える）。減るのは、1 回しか出ない中身そのものを消したとき。

**入れたもの**
- engine 系（`engine.ts`・`pattern.ts`・`list.ts`・`strategy/dirty.ts`、約 30 件）: `$` 関数を名前をキーにした表（`api`）にする、`rootList`／`childList` を 1 つにする、`resolve` と `resolveApi` の行を降りるループを `rowOf` にまとめる、書くだけで読まれない欄（`Pattern.id`・`PatternTable.nextId`／`root`）を消す、`force` を `mark` にまとめる、setter・`invoke`・`callHook` の「文脈を差し替えて呼ぶ」を `callAt` にまとめる、など。`reconcile` の「全部挿入」「全部削除」の速い道を消す案（−38B）は入れていない（行の追加・削除の熱い経路のため）。
- DOM の層（`dom/view.ts`・`plan.ts`・`mount.ts`、15 件）: ページの走査と計画の走査を `walkBindings` 1 つにする、構造でない束縛を付ける処理（ページの直下と行）を `attachSpec` 1 つにする、コンストラクタで代入するフィールドを `declare` にする、フィルタのループを `pipe` にまとめる、届かない分岐を消す、など。
- element・wc・filters・parser（11 件）: 引用符の外を走査するループ 3 本を 1 本にする、束縛の文字列の解析の分岐を整理する、フィルタの登録の Map を 1 つにする、比較と算術のフィルタ 9 本を表にする、など。文面は変わらない。
- `tsconfig.json` に `useDefineForClassFields: false`（クラスのフィールドを定義でなく代入で作る。すべてのクラスに効く）。`HTMLElement` を継承するクラス（`WcsState` ほか）のフィールドに、DOM のアクセサと同じ名前は無い。
- `hooks.x !== null && hooks.x(...)` を `hooks.x?.(...)` にした（約 30 か所）。
- 後付けの受け口の名前を短縮した: `addHook(name, fn)`（名前を文字列で引く）をやめ、受け口に代入する形（`hooks.written = chain(hooks.written, fn)`、最初の答えが勝つ受け口は `first(handled | known | taken, hooks.x, fn)`）にした。`element`（DevTools に向けた欄と同名）と `detail`（DOM の名前）は短縮しない。

**性能**（この作業の大半）。入れた後で計ると、公式の js-framework-benchmark と同じ CPU 4 倍の減速の下で、いくつかの操作が遅く見えた。原因を切り分けて、次を直した。
- **呼ぶたびに closure を作る形**が熱い経路に入っていた。プロキシ経由の読み書きのたびに一覧を引く `childList`（`upsert(..., () => new StateList(p, row))`）、書き込みのたびの `syncListsUnder`（`forListsUnder(p, row, (l) => this.sync(l))`）、getter への書き込みの `enqueueBound`、行の位置が変わったときの `onIndexChange` と `invalidateUnder`（同じ深さの近道を消していた）。普通のループと同じ深さの近道に戻し、定数を作るだけの closure はモジュールの定数（`newSet`・`newArray`）にした。4 倍の減速の update10k は、直す前 HEAD と同じか +3〜13%、直した後 HEAD より 11% 速い（中央値、各 320 サンプル）。
- `$1` を読むたびに正規表現の test と `key.slice(1)` が走っていた（`$n` の 1 桁の速い道を消していた）。戻した。
- 委譲されるイベントでも、行ごとに `attachSpec` を呼んで何もせずに戻っていた（jsfb の行で 2 回）。行を組み立てるときに飛ばす。
- 4 倍の減速の create1k は、+1〜15% と回ごとに大きくぶれた。関数名を残したバンドルでプロファイルを取ると、コードの実行時間は HEAD と同じで、GC の時間だけが増えていた（割り当ての総量は HEAD より少ない）。毎回 GC を強制してから計ると、差は消える（HEAD の −2%）。GC がいつ起きるかの違いで、実行は遅くなっていない。追わなかった。
- 誤った警報: 同じページで繰り返す計測（`scripts/audit-state-tech-warmth.mjs`、1 回あたり 6 サンプル）で 3 回続けて「append（warm）+10%」と出たが、180 サンプルで計ると逆に 10% 速かった。jsfb の計測で出た update10k +5% も、240 サンプルでは 5% 速かった。途中で一度、プロファイラを付けたまま計っていた（引数の取り違え）ので、その回の数値は捨てた。
- 計り方: `e2e/bench/jsfb-verify.mjs`（公式と同じ 8 操作。作成・追加・全削除はページを毎回読み直す）と、`bench/inpage-ab.mjs`（ページの中で操作を続けて計り、バンドルを順番を入れ替えながら交互に開く。`--profile`・`--alloc`・`--gcbefore` で切り分ける）。このマシン（Windows のデスクトップ）は、ほかのアプリの負荷で周ごとの値が 30〜100% 揺れるので、1 回の比較の差が数%なら、順番を入れ替えた多数のサンプルで確かめる必要があった。
- 最後の確かめ（公式と同じ 8 操作、`jsfb-verify.mjs`、HEAD と交互に順番を入れ替えて。途中でマシンが眠ったので、4 倍の減速は 5 周、減速なしは組のそろった 4 周）: 4 倍の減速では、どの操作も有意な差が無い（|z| ≤ 1.3。中央値の比は create1k ×1.02、update10k ×0.91、append ×0.93、clear10k ×0.95、swap ×0.92）。減速なしでも、組のそろった周ごとに比べて差はばらつきの範囲（create1k 4.2/4.1・11.05/10.6・11.2/11.15・10.2/10.25ms）。まとめた値で遅く見えた回は、組の無い周がマシンの速い時間帯に入っていたため。

| | 前（`751cac99`） | 後 |
|---|---|---|
| core（`core.min.js` gzip） | 19,713B | 18,129B（−1,584B。上限 20,000B まで 1,871B） |
| 全部入りの `auto`（gzip） | 41,581B | 39,891B（−1,690B） |
| `index.esm.js`（gzip） | 44,390B | 42,623B（−1,767B） |
| 分割の core（`core.js` とチャンク） | 23,915B | 22,208B（−1,707B） |
| テスト | 1,715 件（通過 1,701・意図した失敗 13・スキップ 1） | 同じ |
| カバレッジ | 99.65・98.86・100・99.93 | 99.71・99.06・100・99.95 |
| e2e（`STATE=next`） | 138/138 | 138/138 |

- 試作の途中で入れていない案: `reconcile` の速い道の削除（上）、空の一覧に行を作るときの近道の削除を戻す案と `buildBlock` のノード探しのインライン化（どちらも計測で効果が見えず、バイトが増えるだけなので、削った形のまま）。
- [root-attributes.ja.md](./root-attributes.ja.md) の推奨（+314B）は、入れても上限まで 1,557B 残る。

### 設定の分割・`$behavior`・`$features`・分割 auto（2026-09-30）

[root-attributes.ja.md](./root-attributes.ja.md) の推奨（属性＋状態の宣言キー）を、[config-impl-plan.ja.md](./config-impl-plan.ja.md) の計画どおりに入れた。検討で `$config` と呼んでいたキーは、`bootstrapState(config)` と混ざらないように `$behavior` にした（root-attributes §13）。

- **設定の分割**（`config.ts`）: `bootstrapState` の設定はマークアップの表記（タグ名・束縛の属性名・コメントの接頭辞）と `locale`・`enableContractAnalyzer` だけにした。読まれていない `debug`・`commentTextPrefix`・`enablePropagationContext` を消した。知らないキー・型の違う値は `#44` で throw（これまでは黙って無視）。undefined の値は飛ばす。
- **`$behavior`**（`engine.ts`・`dom/plan.ts`・`dom/wc.ts`・`temporal/watch.ts`）: `enableMustache`・`sameValueGuard`・`enableDirectionalInitialSync` を状態の宣言にした。エンジンを作るときに読み、エンジンの欄（短縮名）に持つ。木ごとに違ってよい。コンポーネントの mount はホストから継がない。ボリュームに書くとエラー。再セットで変えると `#45`。SSR ではサーバも同じ状態を読むので、サーバとクライアントで食い違わない。
- **`$features`**（`hooks.ts`・`element.ts`・`scopes/component.ts`）: その状態が要る後付けの名前。エンジンを作る前に、足りない分を受け口 `hooks.load` で読み込む（分割 auto だけが埋める）。全部入り・バンドラでは検査だけ。読むものが無ければ待たない（起動の順番は変わらない）。`enable-ssr` の検査は読み込みの後へ移した。配列でなければ `#46`。
- **分割 auto**（`split-auto.ts`・`load.ts`・`build.mjs`）: `dist/split/auto.js`。import map 無しの 1 行で分割のビルドを使う。root の `<wcs-state>` の `features=` を定義の前に読む（scopes はここでしか入らない）。許可リストの 8 つだけを、自分の `import.meta.url` の隣の `features/` から読む。`exports` には載せない。
- テスト: `behavior-features.test.ts`・`split-auto.test.ts` を足し、`public-api`・`component`・`scopes` などに足した。実ブラウザ 3 つで、CSP（nonce＋`'strict-dynamic'`）の下の分割 auto を確かめた（[config-impl-plan.ja.md](./config-impl-plan.ja.md) §4）。
- 性能: `bench/inpage-ab.mjs`（CPU 4 倍の減速、ABBA、各 320 サンプル）で HEAD と有意な差なし（update10k ×1.019・t ≈ 1.4、create1k ×0.963）。
- カバレッジ付きの全体実行で `split.test.ts` の beforeAll が 60 秒を超える（HEAD でも 65 秒で落ちる。前からある問題）。`split-auto.test.ts` も同じくビルドと terser を回すので、並ぶと起きやすい。カバレッジは `split.test.ts` を除いて取った（src のカバレッジには効かないテスト）。

| | 前（`23debc13`） | 後 |
|---|---|---|
| テスト | 1,715 件（通過 1,701・意図した失敗 13・スキップ 1） | 1,749 件（通過 1,735・意図した失敗 13・スキップ 1） |
| カバレッジ | 99.71・99.06・100・99.95 | 99.71・99.05・100・99.95 |
| core（`core.min.js` gzip） | 18,129B | 18,369B（+240B。上限 20,000B まで 1,631B） |
| 全部入りの `auto`（gzip） | 39,891B | 40,208B（+317B） |
| `index.esm.js`（gzip） | 42,623B | 42,992B（+369B） |
| 分割の core（`core.js` とチャンク） | 22,208B | 22,328B（+120B） |
| 分割 auto（`auto.js` とチャンク） | — | 22,536B（`auto.js` の自分の分 602B） |
| e2e（`STATE=next`） | 138/138 | 138/138 |

### 全パッケージの bootstrap の設定の検査（2026-10-01）

state の `bootstrapState` と `$behavior` の分割（2026-09-30）の後、ほかのパッケージの bootstrap の設定にも同じ変更が要るかを調べた。state の問題の根（ページ全体の設定に、その木の振る舞いが入っていた）は、ほかには無い。I/O ノードの要素ごとの振る舞いは、最初から要素の属性（`manual`・`url` など）で書く。

| キー | パッケージ | 性質 |
|---|---|---|
| `tagNames.*` | 全部（25 はこれだけ） | 表記 |
| `triggerAttribute`（speech は `listenTriggerAttribute` も） | fetch・storage など 13 | 表記（`data-fetchtarget` の属性名） |
| `autoTrigger` | 同じ 13 | document に click の委譲を 1 本登録するかのスイッチ。発火させるかは要素の側（`data-xxxtarget` を書くか）で決まる |
| `enableShadowRoot` | router | ページの既定値。`<wcs-layout>`・outlet の `enable-shadow-root`／`disable-shadow-root` で要素ごとに上書きできる |
| `basenameFileExtensions` | router | URL の正規化（router と `<wcs-link>` が共有、router は複数置ける） |
| `loaders`・`observable` | autoloader | 関数の登録、ページ全体の MutationObserver |
| `createContext` | audio | 関数（AudioContext の生成を差し替える） |

どれも bootstrap に置いてよい。持ち込んだのは次の 2 つ。

- **読まれていないキー**: autoloader の `scanImportmap` は受け取るがどこからも読まれず、`false` でも import map を読んでいた（state の `debug` と同じ）。import map を読まない autoloader は何もしないので、実装せずに消した。
- **`setConfig` の検査**: 41 パッケージは知らないキー・型の違う値を黙って無視していた（storage だけは文字列でないタグ名を飛ばしていた。`{ storage: undefined }` が `customElements.define(undefined, …)` を落とした指摘への対処）。state-next と同じ規則にした: 知らないキー、既定値と型の違う値（`null`、オブジェクトに配列、も）、定義していないタグ名、文字列でないタグ名は `[@wcstack/<pkg>] bootstrapXxx: "<key>" is not one of its options, or not of the option's type.` で throw し、先に全部を確かめるので何も当てない。undefined の値は飛ばす（`tagNames` の中も）。autoloader の `loaders` はこれまでどおり足し合わせる。state-next も同じ形にした（それまでは当てながら確かめていて、`tagNames` の中は見ていなかった）。
- 各パッケージの `__tests__/config-options.test.ts` は同じ形で書いた（知らないキー・型・`null`・配列・タグ名、投げたときに当てないこと、undefined）。1 行に書いた `for (…) if (…) 文;` は、v8 のカバレッジが分岐の数を負に数える（`config.ts` の分岐が 95.83% に見えた）ので、ブロックに分けて書いた。
- テスト: 41 パッケージで 5,105 → 5,481 件、すべて通過。カバレッジのしきい値と lint も通る。storage の「文字列でないタグ名は無視する」テストは「undefined は飛ばし、ほかは投げる」に直した。state-next は 1,755 件（通過 1,741・意図した失敗 13・スキップ 1）。`split-auto.test.ts` の `DOMContentLoaded` の待ちのテストは、負荷の下で `import()` が遅れるとエントリが待ちを登録する前にイベントを出してしまう競合があったので、登録を見届けてから出すようにした。
- state-next のサイズ（gzip）: `core.min.js`・`auto.min.js` は変わらない（`setConfig` は `bootstrapState` からしか届かない）。`index.esm.js` 42,992 → 43,068B、分割の core 22,328 → 22,418B。
- 3.x の `packages/state` は 4.0 で state-next に置き換わるので、変えていない。
- テストを流すため、この worktree に無い依存を本体のチェックアウトの `node_modules` からジャンクションで借りた（git の対象外。作業の後に外した）。

### main の 3.5.0 の取り込み（2026-10-03）

main（3.3.0 の `a796d712` から 3.4.0・3.5.0 の `dda6320c` まで、78 コミット）をマージで取り込んだ。衝突は 134 ファイル。扱い:

- **`packages/state`**: 4.0 の差し替え（R1）まで 3.x のままなので main を取った（README も）。binder プロトコルの写しだけは正本（`/protocol/binder.ts`）から作り直した。正本の `IWcsBindOptions.range` の doc は main の「3.x は第 2 引数を読まない」とこのブランチの「4.0 は宣言が無ければ #204」を両方書いた（`scripts/sync-protocol-types.mjs` で router・state・state-next の写しへ）。
- **`packages/router`**: src とテストは main の #404 を基にした（§3.2）。`config.ts` はこのブランチの投げる版に、main の `deepClone` の配列の扱いを入れた。README・`docs/binder-protocol-design.md`・`docs/ssr-router-design.md` は 3.x と 4.0 の両方を書いた（router の README は直下の構造テンプレートを版ごとの箇条書きに、binder の文書は main の §9-5「ルートの範囲」の後ろに、このブランチの 4.0 の節を §9-6「マークアップの誤りの扱い」・§9-7「文書に接続していないサブツリー」として番号を付け直した）。
- **41 パッケージの bootstrap**: このブランチの throw する `setConfig` と `config-options.test.ts` を取った（3.5 の警告は 3.x のもの）。main のテストのうち 4.0 にも当てはまる「知らないキーでも値が undefined なら飛ばす」を各テストに 1 行足した。autoloader は `scanImportmap` を消したこのブランチの版。storage の「文字列でないタグ名」のテストもこのブランチの版。
- **vscode-wcs・lint・typescript**: 4.0 の規則を基にした（vscode-wcs の CHANGELOG の Unreleased「main の 3.4 / 3.5 から移したもの」）。`wcs/v4-migration` は持ち込まない。移したもの: `wcs/delegated-current-target`（warning）、`analyzeElementContexts`、`for: items;` の `firstExpressionOf`、`substrRewrite` の負の length、raw text 要素の表を `htmlParse.ts` の 1 つに。lint の smoke は 22 → 24 件（数値添字のパスの 4.0 版と `wcs/delegated-current-target`）。CHANGELOG はこのブランチの Unreleased を先頭に、main の 1.21.0・1.20.0 をその後ろに置いた。package.json は 1.21.0（main が 3.x 向けに公開した最新の版。取り込んだ `dda6320c` の後で main に入った #413 の版上げの中身を先に入れた）。
- **文書**: `docs/csp(.ja).md` は main の訂正版を取り、§9 の末尾に 4.0 の番号の文面（#42 / #43）の 1 段落を残した。`docs/migration-v4(.ja).md` は main から。CLAUDE.md は main の size gate の数字（3.5.0）とこのブランチの state-next・vscode-wcs・リリースの段落を両方。AGENTS.md の vscode-wcs の項はこのブランチの依存（`file:../state-next`）に直した。`examples/router-i18n` の README と index.html は 3.x と 4.0 を書き分けた。
- **例・e2e**: main の `state-intersect-scroll`（`$watch`）・`state-tilt-maze`（`#direct`）、main の CSP の spec と fixture を取った。

| | 結果 |
|---|---|
| state-next | 1,988 件（通過 1,974・意図した失敗 13・スキップ 1）、lint・型検査も通過 |
| router | 825 件すべて通過（state-next との結合 10 件、3.x との結合を含む） |
| vscode-wcs | 1,114 件すべて通過、型検査も通過 |
| lint の smoke | 24 件すべて通過 |
| typescript | 56 件すべて通過 |
| 3.x の state | 4,980 件すべて通過 |
| `wcs-validate`（リポジトリの HTML 76 件） | 0 error・102 warning・26 info（取り込みの前と同じ） |

- lint・typescript の dist はテストのために作り直し、コミット済みのもの（取り込みの結果 — main の 3.5.0 のビルド）に戻した。41 パッケージのコミット済みの dist も main の 3.5.0 のビルド（警告する版）で、このブランチの src（投げる版）とは違う — dist はリリースのときに作り直す。
- 41 パッケージのテストは、取り込みのレビューで流した（router 以外の 40 パッケージで lint・tsc・カバレッジ付きテスト、計 4,706 件すべて通過）。

### 4.0.0-rc.1 の部分リリース（2026-10-04）

- `premajor-rc` の実行（run 37151131398、6573b5cc）は、公開の段で router の `prepublishOnly`（build + test:coverage）が落ちて止まった。`__tests__/version.test.ts` が `VERSION` を `.` で割って先頭 3 つを数値として読み、`4.0.0-rc.1` の `0-rc` で落ちた。このテストは版を上げた後にしか落ちないが、release.yml の「Test all packages」は版上げの前に走っていたので見逃した。
- npm の `next` に出たのは 31 パッケージ（state と、アルファベット順で accelerometer〜resize）。router 以降の 18 パッケージ（wcstack を含む）は出ていない。`latest` は 3.5.4 のまま。タグも bump の commit も無い（runner の上にだけあった）。
- 復旧（ユーザーの決定）: rc.1 は欠けたまま残し、rc.2 に進む。
  - router のテストがプレリリースの後置を受け付けるようにした。
  - release.yml のテストを版上げと再ビルドの後（公開の前）に移した。
  - 全パッケージの版を手で `4.0.0-rc.1` にした（`npm version`。内部の `@wcstack/*` の範囲は ^3.5.4 のまま。rc.2 の実行が厳密な版にそろえる）。
  - 版を rc.2 に上げた状態で、全パッケージの `prepublishOnly` を手元で通してから `prerelease-rc` を実行する。
  - rc.2 を出した後、31 パッケージの rc.1 を deprecate する（npm のログインと OTP が要るので、ユーザーが実行する）。
- ドキュメントの rc の例と state README の CDN のピンは rc.2 に合わせた。
- rc.2 の 1 回目の実行（run 37154155325、385d5c2f）は「Install dependencies」で止まった（公開の前なので何も出ていない）。server の lockfile は `../state` へのリンクを記録しており（main でも同じ。公開後の lock の同期がそう書く）、`npm ci` はリンク先の版を範囲と突き合わせる。手で版だけを rc.1 にしたので、server の `^3.5.4` が state の 4.0.0-rc.1 を満たさなかった。workflow は版上げの前に `npm ci` するので、自分の実行ではこうならない。rc.1 の実行が公開の後にしたはずのこと（server と testing の内部の範囲を厳密な rc.1 にし、lockfile を同期する）を commit して、全パッケージのクリーンな `npm ci` を確かめてから再実行した。
- A1（`@wcstack/state`（`.`）から `defineState` だけを import してもエンジン、約 21 KB が残る）: 4.0 の仕様として受け入れる（2026-10-04、ユーザーの決定）。型だけが要る用途には `@wcstack/state/define`（40 B）を案内する（移行ガイド §3.7・state README）。

### 4.0.0-rc.2 の公開（2026-10-04）

- `prerelease-rc` の 2 回目の実行（run 37154825167、3b96e9ab）で公開した。全 49 パッケージが npm の `next` で 4.0.0-rc.2（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.2` と GitHub のプレリリース。bump の commit は 4436fa72。
- 確かめたこと: 全パッケージの dist-tag、server の依存と testing の peer が厳密な `4.0.0-rc.2`、state README の CDN のピン（`@4.0.0-rc.2/dist/split/…`）と `esm.run` の `/auto`（state・router・wcstack）がどれも 200。
- サイズと結合のゲートの基準値を rc.2 の dist で取り直した。core.min.js 19,530B（上限 20,000B）、split core 23,652B、`index.esm.js` 49,331B、`auto.min.js` 46,249B（gzip）。
- 残り: rc.1 の 31 パッケージの deprecate（ユーザー）。rc を試してもらった結果で必要なら rc.3。4.0.0 は §6 の手順（main へのマージ → main で `release`。拡張 2.0.0・スキル v4.0.0・CDN のピンを 4.0.0 に）。

### 既知の制限の解消（2026-10-05）

移行ガイド §5 の既知の制限 11 件を、領域ごとに 4 つのブランチで並行して直し、research にマージした。

- **research/kl-core**
  - 配列でないオブジェクトの下の数値キー（F34、#382 の形 2）: 書いたとおりの綴りのキーとして、読み・書き・`$eq`・双方向の書き戻し・`$watch` に効く。
  - 再セットの後の列挙: プロキシの target を空の `{}` にし、`has` / `ownKeys` / `deleteProperty` / `defineProperty` / `getPrototypeOf` をいまの state に転送する。記述子は `configurable: true` で返す。副作用として、`Object.isFrozen(this)` などは空の target について答える。
  - クラスの状態の getter を持たない state への再セット: ほかの落ちたキーと同じく空にする。
- **research/kl-life**
  - 後から入れたコンポーネントのホストを、`<wcs-state bind-component>` の接続で配線する（3.x も待ち続けた）。
  - 差し替えた `<wcs-state bind-component>` を戻すと、スコープを引き取る。
  - ルートの `<wcs-state>` を戻すと、その間に接続した volume を接ぎ、その間に binder に渡された内容を（range ごと）束ねる。
  - ルートの `$connectedCallback`（入れ直し）と `$disconnectedCallback` の失敗を `console.error` で報告する（新しいメッセージ #51）。
  - ルートの `<wcs-state>` が切り離されたら、登録を外す（つなぎ直せば戻す）。内容ごと外したルートの状態と DOM は回収される。
- **research/kl-temporal-ssr**
  - `$stream` の実行がそのタスクの中で書くもの（値・`done` / `error`）が、起こす `$watch` にも実行の連鎖を引き継ぐ。すぐに値を出す source の `$watch` → `$stream` の循環は、約 16 周で切れて止まる。
  - トレードオフ: そうした source で回す、終わる自動ページ送りも 16 ページほどで止まる（3.x と rc.2 は最後まで回した）。ユーザーの決定でこのまま採用した（2026-10-05）。
  - SSR: 連鎖のテンプレートの間のコメント（とコメントの束縛）を越えて、サーバーの枝を引き取る。
- **research/kl-lists**（F26）
  - 行の下への書き込みが、getter が結び付ける配列（写しを返す絞り込み・並べ替え・切り出し・連鎖・volume の中）の、オブジェクトを持つ行に届く。その配列がオブジェクトを持つ getter は評価し直す（`Engine.mirror`）。
  - 行を作るときの記帳は無い。共有・getter・依存のある一覧だけが辿る。
  - #362 の「戻ったときの描き直し」（`was`）は外した（−41B）。書き込みの時点で行をそろえるので要らなくなった。ただ、次の狭い場合は rc.2 より後退する。
    - 絞り込みの間に `$postUpdate("todos")`（一覧のパス）で知らせた変更
    - 普通のキーの別名の配列を通した書き込み
    - getter が生で読んだ入れ子の元を通した書き込み

    これらは、元の配列に戻ったときに描き直されない。戻すなら +41B。
- **残る既知の制限**（§5）: 1 つの一覧の中の同じオブジェクトの重複と、getter が結び付けない普通のキーの 2 本の配列（#378 の `backup`、#401）。どの形でも、共有していない一覧に費用がかかるので見送った（kl-lists の分析）。

**サイズ**（gzip、rc.2 → マージ後）

| | rc.2 | マージ後 |
|---|---:|---:|
| core.min.js | 19,530B | 19,930B（上限 20,000B まで 70B） |
| 分割の core（チャンク込み） | 23,652B | 24,121B（上限 24,362B） |
| `index.esm.js` | 49,331B | 49,916B |
| `auto.min.js` | 46,249B | 46,849B |
| scopes / temporal / ssr | 8,718 / 3,699 / 5,294B | 8,868 / 3,707 / 5,296B |

**テスト**
- state: 2,973 件が通過（意図した失敗 6、スキップ 1）。カバレッジ 99.78 / 99.28 / 100 / 99.95。
- router 822 件、server 100 件と e2e 18 件、testing 15 件、devtools 170 件が通過。

**性能**: `bench/inpage-ab.mjs`（CPU 4 倍の減速、ABBA、8 ページ×40 回、n=320）で rc.2 の `auto.min.js` とマージ後を比べた。中央値の比は次のとおり。
- update10k ×0.998
- create1k ×1.045（p25 は ×1.008。マージ後の 1 ページだけ 28.0ms に跳ねた）。16 ページ（n=640）で測り直すと ×0.981（p25 ×1.000）
- replace1k ×0.988
- append ×0.991
- clear10k ×0.977（p25 ×0.985）

どの操作も rc.2 から有意に遅くなっていない。

**残した小さな点**
- マウントしたコンポーネントの同期の `$disconnectedCallback` の throw は、まだ外へ漏れる（`scopes/component.ts`）。
- binder プロトコルの `flushPendingBinds` は range を落とす（生成されたコピーなので、正本 `/protocol/binder.ts` で直す）。
- `mangle.mjs` の `fed` は使われなくなった。

### 4.0.0-rc.3 の公開（2026-10-05）

- `prerelease-rc` の実行（run 37300105190、73c7a9e0）で公開した。中身は rc.2 の後の既知の制限の解消（上の節）。
  - 全 49 パッケージが npm の `next` で 4.0.0-rc.3（`latest` は 3.5.4 のまま）。
  - タグ `v4.0.0-rc.3` と GitHub のプレリリース。bump の commit は 144046ea。
  - テストを版上げの後・公開の前に走らせるようにしてから、初めての rc。部分リリースにはならなかった。
- 公開の前に確かめたこと:
  - e2e（Playwright）139 件
  - vscode-wcs 1,160 件、lint のスモーク 26 件
  - 手元で試算した版の計画（rc.2 → rc.3）
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（@wcstack/upload は数十秒遅れて見えた）
  - server の依存が厳密な `4.0.0-rc.3`
  - state README の CDN のピンと、`esm.run` の `/auto`（state・router・wcstack）がどれも 200
- サイズと結合のゲートの基準値を rc.3 の dist で取り直した。
  - core.min.js 19,930B（上限 20,000B まで 70B。core に足すものは、どこかで削って払う必要がある）
  - split core 24,121B、`index.esm.js` 49,916B、`auto.min.js` 46,849B（gzip）

### core の縮小（2026-10-06）

- rc.3 の後、`core.min.js` は上限 20,000B まで 70B しか残っていなかった。ユーザーが承認した 3 つの移動で、19,930 → 19,500B（−430B、余白 500B）にした（research/core-slim）。
- **算術・変換・欠損値のフィルタ 14 本**（`add sub mul div mod abs clamp int float number string defaults coalesce nullIfEmpty`）を、core から formats へ移した。−178B。
  - core に残るのは条件の 10 本（`eq ne not lt le gt ge truthy falsy boolean`）。`else:` の `not` もここにある。
  - `/core` で formats が無いとき、移した 14 本は、表示フィルタと同じ「formats を入れよ」の壁で落ちる。`FORMATS_FILTER_NAMES` に名前を足す費用は 56B。
  - did-you-mean の同じ距離の候補の順を rc.3 と同じに保つため、`installFormats` は core の 10 本も rc.3 の位置に登録する。formats 側に +67B かかる。
  - 後から読み込む split のページだけは、この順が rc.3 と変わり得る。
- **`[wcs/<code>]` のコード名**（`CODES` / `codeOf`）を diagnostics へ移した。−167B。
  - diagnostics が無いときのメッセージは `#<番号> <値>` になる。diagnostics があるときは変わらない。
  - 全文で残す 2 つの壁（feature-not-installed と formats の壁）は、コード付きのまま。
- **3.x の旧名の検出**を diagnostics の `hooks.declare`（ほかの後付けより先に走る）と `hooks.dollar` へ移した。−85B。
  - 対象は `$scan`（#1）、`$streams` / `$updatedCallback`（#1601）、`$trackDependency` / `$untrackDependency`（#1701）。
  - diagnostics があれば同じエラーが出る。無ければ、知らない `$` 名と同じく何もしない。
- 全部入りの `.` と `/auto` は動きが変わらない。変わるのは `/core` だけを使うページ。
- formats と diagnostics が意図して大きくなったので、サイズと結合の基準値を取り直した。
  - formats 1,084 → 1,387B、diagnostics 6,928 → 7,189B
  - `index.esm.js` 49,971B、`auto.min.js` 46,927B、split core 23,655B
- テスト: すべて通過。
  - state 2,979 件（カバレッジ 99.78 / 99.28 / 100 / 99.95）
  - router 822 件、server 100 件と e2e 18 件、vscode-wcs 1,160 件
  - lint のスモーク 26 件、e2e（Chromium）142 件
- 文書も合わせた: CHANGELOG・移行ガイド §2 / §3.1 / §3.8 / §4.2・state-errors・state README・streams / define-state・wcstack の AI ガイド・vscode-wcs README。
- スキル（wcstack-skill）の 4.0 版で、`/core` のフィルタの数と、`/core` のメッセージの形を直すこと。

### 4.0.0-rc.4 の公開（2026-10-06）

- `prerelease-rc` の実行（run 37351211073、5ad45acf）で公開した。中身は rc.3 の後の次の 3 つ。
  - core の縮小（上の節）
  - 新しいデモ `examples/state-intersect-fetch`
  - `state-intersect-scroll` の e2e の Firefox 対応
- 全 49 パッケージが npm の `next` で 4.0.0-rc.4（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.4` と GitHub のプレリリース。bump の commit は ae2be0ba。
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（`@wcstack/view-transition` と `wcstack` は、npm の表示が 2 分ほど遅れた。版は公開済みだった）
  - server の依存が厳密な `4.0.0-rc.4`
  - state README の CDN のピンと、`esm.run` の `/auto`（state・router・wcstack）がどれも 200
- ゲートの基準値を rc.4 の dist で取り直した（gzip は縮小の後の値と同じ）。core.min.js は 19,500B で、上限まで 500B。

### ネイティブ要素のコマンド（2026-10-06）

- `research/primitive-dom-commands`（`research/state-engine` の b135c762 から）。設計・調査・実装の記録は [native-commands.ja.md](./native-commands.ja.md)。
- 新しい後付け `native-commands`: ネイティブ要素の `command.<method>:` を、決まった表のメソッド（`<dialog>` の `showModal` / `close`、全要素の `focus`、`<video>` の `play` など）で呼ぶ。コアにはフック 1 本（`hooks.nativeCommand`）。第 1 引数が `Event` の emit（`onclick: $command.x`）は引数なしで呼ぶ。表に無いメソッドは `#1205`。完全版の入口は全部入りで、`/core` は後付けを入れなければ従来どおり `#1202`。
- core.min.js は 19,525B（+25B、上限まで 475B）、後付けは 499B。`split/auto.js` は 610B で上限 620B まで 10B。
- manifest に `nativeCommands`。vscode-wcs（`wcs-validate`）が表に無いメソッドを error にする。
- 残り: wcstack-skill の command-token の参照、VS Code 拡張の補完。

### 4.0.0-rc.5 の公開（2026-10-06）

- `research/primitive-dom-commands`（`native-commands` の後付け機能: ネイティブ要素の `command.<method>:`）を research に取り込み、`prerelease-rc`（run 37361706414、5f31f729）で公開した。
- 全 49 パッケージが npm の `next` で 4.0.0-rc.5（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.5` と GitHub のプレリリース。bump の commit は 276b6043。
- 取り込みの後、公開の前に確かめたこと:
  - state 3,002 件（カバレッジ 99.78 / 99.28 / 100 / 99.95、lint・型検査）、router 822 件、server 100 件と e2e 18 件
  - vscode-wcs 1,167 件、lint のスモーク 26 件、typescript 58 件、devtools 170 件、e2e 145 件
  - リポジトリ全体のバリデーターでエラー 0 件、生成ファイルの同期の検査 4 本、組み込みタグのカタログの検査
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（3 つが約 1 分遅れて見えた）
  - server の依存が厳密な `4.0.0-rc.5`
  - CDN（`split/features/native-commands.js` を含む）と `esm.run` の `/auto` が 200
- ゲートの基準値を rc.5 の dist で取り直した。
  - core.min.js 19,525B（上限まで 475B）、native-commands 499B
  - `index.esm.js` 50,306B、`auto.min.js` 47,329B

### 規模の検証（2026-10-06）

- 「4.0 のエンジンは大規模でも破綻しない」を示すための検証。設計・計測・修正の記録は [scale-verification.ja.md](./scale-verification.ja.md)。
- 試験的な計測（のちに `bench/scale/` のスイートに置き換えた）とスイートで、破綻する箇所を 3 つ見つけて直した。
  - 同じ値が並ぶ一覧の reconcile が O(n²)（バケットの `shift()`）で、1 セルの変更で後ろの行が全部動いていた。`pop()` にし、同じ位置に同じ値がある行をその場に残す。0/1 の盤面 90,000 セルで 4.6 s → 6 ms。
  - データから組み立てたパス（`this["usersById." + id]`）のパターンと依存の辺が残り続けていた。root の getter の依存を最後の評価の分にし（配列を持つ source は F26 のために残す）、drain の後に何も持たないパターンを回収する。`literalCache` は 4,096 件で空にする。#389 の主な形もこれで直った。
  - happy-dom（`@wcstack/testing` と SSR の DOM）で、一覧を空にするのが O(n²) だった（`Range.deleteContents()` が 2 乗。1,000 行で 15 s）。親の子が一覧とテキストだけなら `replaceChildren` の 1 回（テキストは付け直す）、それ以外はノードを順に消すループにした（5 ms。Chromium の clear10k は Range より 14% 速い）。
- 振る舞いの変化: 重複した値の一覧の全体の代入で使い回す行が変わる（#359 の `$watch` の発火位置は 3.x と同じになった）。root の getter は、前の評価でだけ読んだパスの変更で評価し直さない。
- core.min.js 19,525 → 19,921B（+396B、上限まで 79B）。テスト 3,020 件、カバレッジ 99.79 / 99.29 / 100 / 99.95。
- 検証のスイートは `packages/state/bench/scale/`（happy-dom の `npx vitest run --config bench/vitest.scale.config.ts`、Chromium の `node bench/scale/browser.mjs`、表の `node bench/scale/report.mjs`）。
- 結果（2026-10-07、[docs/research/state-engine/scale/2026-10-07/](../research/state-engine/scale/2026-10-07/README.md)）: happy-dom・Chromium とも 33 軸すべてが PASS。局所性（無関係な規模を 100 倍にしても書き込みの仕事は同じ）、線形性（一覧の操作は 16,000 行まで k 0.91〜1.04、Chromium）、有界性（表の大きさが一定、ヒープの増分は 1 周 260B 以下）、限界（getter 128 段で番号付きのエラー、入れ子 100 段・自己再帰 150 段で `RangeError` なし）、正しさ（ランダムな操作 2,500 回で食い違い 0）。

### 4.0.0-rc.6 の公開（2026-10-07）

- `research/scale-verification`（規模の検証と、規模で破綻する 3 箇所の修正）を PR #430 で research に取り込み（d14cf495）、`prerelease-rc`（run 37525045114、36 分）で公開した。
- 全 49 パッケージが npm の `next` で 4.0.0-rc.6（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.6` と GitHub のプレリリース。bump の commit は 83c95d35。
- 取り込みの前に確かめたこと（research への PR では CI が走らないので手元で）:
  - state 3,020 件（カバレッジ 99.79 / 99.29 / 100 / 99.95、lint・型検査、サイズとカップリングの検査）、router 822 件
  - 規模の検証のスイート: happy-dom 33 / 33、Chromium 33 / 33
  - 公式のベンチマークのページの A/B（CPU 4 倍の減速）: clear10k 0.861 倍、ほかは差がばらつきの範囲
  - src から作った state の dist の上で: e2e 145 件、server 100 件と e2e 18 件、testing 15 件、devtools 170 件、wcstack のスモーク 3 件（バンドルを作り直して）、vscode-wcs 1,167 件（manifest とパーサーの出力は変わらない）。確かめた後で dist は戻した。
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（2 つが約 1 分遅れて見えた。公開のログには 49 件すべての `+ name@4.0.0-rc.6` がある）
  - server の依存が厳密な `4.0.0-rc.6`
  - CDN（split の core・auto・features の 3 本と `native-commands`）と `esm.run` の `/auto`（state・router・wcstack）が 200
  - jsDelivr の `index.esm.js` がコミットされた rc.6 の dist と同一で、修正（`replaceChildren`、`literalCache` の上限）を含む
- ゲートの基準値を rc.6 の dist で取り直した（カップリングは基準値どおり）。
  - core.min.js 19,921B（上限まで 79B）
  - `index.esm.js` 50,689B、`auto.min.js` 47,744B、split の core 24,119B

### core の上限を 20 KiB に（2026-10-07）

- ユーザーの判断で、`dist/core.min.js` の絶対の上限を 20,000B から 20 KiB（20,480B）にした（`scripts/check-state-size.mjs` の `HARD_LIMITS`）。rc.6 の 19,921B で、残りは 79B から 559B になった。

### examples での rc の評価（2026-10-07）

利用者のアプリが少なく rc を評価できないので、リポジトリの examples（`examples/` と `packages/state/examples/`）を 4.0 の書き方で書けているか確かめ、実ブラウザの e2e で動きを確かめた。

- **4.0 の書き方**: rc.6 の dist から組み直した vscode-wcs の validator で、両方のディレクトリの HTML はどれも error 0。warning 53 件は、空の配列で始まる一覧・モジュールの const を指すキー・Map を返す getter の下のパスを lint が推論できないものと、router-i18n の `wcs/base-href-missing` だけ。lint が見ない書き方（`event.currentTarget`、`#stop` と `stopPropagation()`、`[data-wcs]` のセレクタ、`bootstrapXxx()` のオプション、並べ替えのための要素への書き込み）にも 3.x の形は無い。`currentTarget` を読む state-tilt-maze のドラッグは `#direct` 済み。
- **e2e**: 未対象だった examples 25 本の spec を足した（142 件）。対象外は `websocket-chat/react`・`/vue`（state を使わない Vite のアプリ）だけ。`e2e/serve.mjs` は esm.run の URL を各パッケージの `exports` で書き換えるようにした（`@wcstack/signals/dom` も届く）。オリジンのルートに置く SPA・チャンクの応答・SSR は、spec がデモのサーバーを `WCS_LOCAL=1` で立てる（router-i18n に加えて router-spa・ssr・streams）。足りないプラットフォームの API は `addInitScript` の差し替えか Chromium の機能（偽のカメラ、コンテキストの権限）で与える。全 287 件（既存 145 件＋新規 142 件）。4 つの修正の後の dist で `--repeat-each=3` の 861 件がすべて通る（検証の後、state と audio の dist はコミット済みの rc.6 に戻した）。
- **見つけた不具合と修正**（1〜3 は 3.x では起きず rc で入ったもの。4 は 3.x からあり、4.0 では読み込み直後から起きるようになったもの）:
  1. 消えた行のコンポーネントの中にマウントしたコンポーネント（行の `state: .`・行でない部分マウント）が描き続け、ホストの getter を読みに行って `The host row of <x> was removed.` を `console.error` に出す（recursive-tree で子を持つ節点を外したとき）。描画の結果は正しい。`scopes/component.ts` の drain の止め方が、自分の行しか見ていなかった。マウントの連鎖をルートまでたどって止める（`inPlace`）。
  2. 双方向の `value:`・`radio:` で、要素の書き戻しと、最後に当てた値へ戻す書き込み（送信の後のクリア、入力の検証）が同じ drain に入ると、要素が状態を映さない（state-testing-todo。デモ自身のヘッドレスの vitest も 5 件中 1 件落ちていた）。`Binding.writeBack()` が最後に当てた値を残し、apply が「変わっていない」と判断していた。書き戻した後の apply は必ず走らせる。radio は同じグループのほかの radio のチェックをブラウザが外すので、毎回当て直す。
  3. `style.<camelCase>:`（`style.backgroundColor:`）が黙って効かない（state-color-palette。eyedropper の README も同じ書き方）。4.0 は `style.setProperty()` だけで書いていた。`-` を含まない名前は 3.x と同じく `style[name]` に書く（ケバブケースとカスタムプロパティは `setProperty`）。
  4. boolean の属性ミラー。state は wc-bindable の `inputs[].attribute` に boolean を `String(value)` で写していた（README の表。3.x も同じ）。`false` が `active="false"` になり、属性の有無で真偽を決める I/O ノード（wakelock の `active`、camera の `keep-alive`、geolocation の `watch`、各 `manual` など 40 の入力）は真と読む。3.x では true → false に戻したときだけ起き、4.0 は初期の適用でも写すので読み込み直後から起きた（pomodoro・tilt-maze が読み込み直後から wake lock を取り、camera の `keepAlive: recording` が効かない）。**決定（2026-10-07、ユーザー）: state の写し方を変える** — HTML の真偽属性として写す（true は `""`、false は外す。`dom/wc.ts` の `mirrorAttribute`）。`"off"` でない限り on の `<wcs-audio>` の `limiter` / `resumeOnGesture` は、どちらの写し方でも false を書けないので、宣言から `attribute` を外した（setter が `"on"` / `"off"` を書く）。ほかの I/O ノードの入力は、属性の有無で読むもの（40）か文字列・数値で、`[x="false"]` を当てるスタイルも無い。README の表、移行ガイド §3.4・§4.1、CHANGELOG に書いた。
  - `packages/state/__tests__/fixes.test.ts` に 5 件、`coverage-element-wc.test.ts` に 1 件、audio に 1 件。state のテスト 3,026 件、カバレッジ 99.79 / 99.29 / 100 / 99.95。core.min.js 19,921 → 19,954B（+33B）、scopes +9B。audio 197 件。router 822 件、server 100 件と e2e 18 件、state-testing-todo の vitest 5 件。
- **examples の直し**: ssr（`@wcstack/server` の依存が `^1.15.0` のままで 4.0 を一度も通らなかった → `^4.0.0-rc.6`。`WCS_LOCAL=1`。README の SSR 出力の記述が 3.x の印のままだった）、router-spa（`WCS_LOCAL=1`。README の「router が後から刻むノードはバインドされない」は 3.x の制約）、state-devtools-playground の README（state の後に devtools を読むと declared の台帳に落ちる、は 3.x だけ）、state-camera-record-upload（`.rec { display: inline-flex }` が `[hidden]` に勝ち、REC が常に見えていた）、streams の README（実装の場所、ReadableStream の読み方）。
- **ほかのパッケージの直し**（examples の e2e で見つけたもの。ユーザーの指示で 2026-10-07 に直した）:
  - `@wcstack/devtools`: 開いたままの State ペインがページからの書き込みに追従しなかった（timeline の変化で timeline ペインしか描き直していなかった。devtools-tag-design §10 G-U1 と食い違い、2026-07 から）。空でない update-batch ごと（⏸ の間も）に読み直す。Core の変化の種類に `values` を足した。インライン編集の入力欄にフォーカスがある間とペインでポインタを押している間は待ち、展開した枝とスクロール位置は保つ。G-U1 の記述も訂正した。右ドック（420px）でヘッダーがはみ出し × が画面の外に出ていた: 選択と操作のボタンを縮んで横にスクロールするまとまりにし、ドックと × は常に右端に残す。README の「Late attach」を 3.x と 4.0 で書き分けた。テスト 181 件（+11）、カバレッジ 100 / 98.55 / 100 / 100。
  - `@wcstack/websocket`: `<wcs-ws>` が 1 回の接続で 2 本張っていた（3.x から）。`attributeChangedCallback` が同じ値でも繋ぎ直し（setter 自身の属性の書き込みに state の属性ミラーが続く）、upgrade では `attributeChangedCallback` と `connectedCallback` の両方が繋いでいた。url が変わったときだけ、`connectedCallback` が接続を判断した後に限って繋ぎ直す。テスト 162 件（+11）、カバレッジ 100%。
  - `examples/websocket-chat/react`・`/vue`: 依存を `@wcstack/websocket ^4.0.0-rc.6`、`@wc-bindable/react` / `vue ^0.9.0` にした（`^1.8.1` / `^0.8.0` のままで、lockfile は websocket 1.22.6 だった）。インストール・型検査・ビルドを通し、本物の WebSocket サーバーに対して接続・echo・broadcast を Playwright で確かめた。
  - wcstack-skill の `release/v4.0.0`（未コミット）: 真偽属性の写し方、`<wcs-audio>` の `limiter` を写さないこと、`style.PROP` の名前の書き方。
  - 4 つの修正の後の dist（state・audio・websocket・devtools）で e2e 289 件 × 3 回がすべて通り、`test.fail` は残っていない。検証の後、dist はコミット済みの rc.6 に戻した。
- **残したもの（ほかのパッケージ。直していない）**:
  - `<wcs-ws>` の書く順番: state が `url` を `manual` / `autoReconnect` より先に書くと、最初の接続は自動再接続なしで張られ、`manual: true` も効かない（修正前からの挙動）。`<wcs-fetch>` のようにマイクロタスクへ遅らせれば解消するが、接続が同期でなくなる。
  - `<wcs-storage>`: `key` の `attributeChangedCallback` に同値ガードが無く、upgrade で 2 回、同じ `key` の書き込みとミラーでも読み込み直し、loading と value を出し直す（読み込みは同期で結果は同じ）。
  - `<wcs-infinite-scroll>`: 監視する属性のどれでも、同じ値で IntersectionObserver を作り直す。番兵が見えていて fetch が止まっているときに同じ値の書き込みがあると、余分にページを取得しうる。
  - sse・worker・broadcast・media-query は同値ガードを持たないが、Core が同じ値の 2 回目を無視するので問題ない。
  - examples の CDN の URL は版を固定していない（R8 のとおり、rc の間は npm の `latest` の 3.5.x を読む）。4.0 の評価は e2e がローカルの dist に書き換えて行う。

### 4.0.0-rc.7 の公開（2026-10-07）

- `research/examples-eval`（examples での評価と、そこで見つけたものの修正）を PR #431 で research に取り込み（7ad8f932）、`prerelease-rc`（run 37543829812、33 分）で公開した。
- 全 49 パッケージが npm の `next` で 4.0.0-rc.7（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.7` と GitHub のプレリリース。bump の commit は 23114db6。
- 取り込みの前に確かめたこと（research への PR では CI が走らないので手元で）: state 3,026 件（カバレッジ 99.79 / 99.29 / 100 / 99.95、lint・型検査、サイズとカップリングの検査）、router 822 件、audio 197 件、websocket 162 件、devtools 181 件。src から作った dist の上で e2e 289 件 × 3 回、server 100 件と e2e 18 件、testing 15 件、wcstack のスモーク 3 件、vscode-wcs 1,167 件、state-testing-todo の vitest 5 件。確かめた後で dist は戻した。
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（3 つ — screen-orientation・websocket・wcstack — がレジストリに約 2 分遅れて見えた。公開のログには 49 件すべての `+ name@4.0.0-rc.7` がある）
  - server の依存が厳密な `4.0.0-rc.7`
  - CDN（split の core・auto・features の `scopes` と `native-commands`）と `esm.run` の `/auto`（state・router・wcstack）が 200
  - jsDelivr の `index.esm.js` がコミットされた rc.7 の dist と同一
  - コミットされた rc.7 の dist のまま（手元でビルドせずに）e2e 289 件がすべて通る
- ゲートの基準値を rc.7 の dist で取り直した（カップリングは基準値どおり）。
  - core.min.js 19,954B（上限 20,480B まで 526B）
  - `index.esm.js` 50,740B、`auto.min.js` 47,792B、split の core 24,156B、scopes 8,878B
- wcstack-skill の `release/v4.0.0` に、真偽属性の写し方などを入れた（f8dd5f4、push 済み）。main へのマージは 4.0.0 のとき。

### ソースマップを戻す（2026-10-08）

- 4.0 は `.map` を公開しないと決めていた（3.5.4 は 24 個で、展開後の 8.4 MB のうち 6.7 MB）。**決定（2026-10-08、ユーザー）: 戻す。TypeScript のソースをマップに埋め込む形（A）**。比べた形 B（ソースを入れずに `src/` をパッケージに含める）は 1.8 MB で済むが、マップ単体で完結しない。
- `build.mjs` が esbuild に `sourcemap: 'external'`（`sourcesContent: true`）を渡し、`minify.mjs` の terser が esbuild のマップを読んでつないだマップに置き換え、`//# sourceMappingURL=` を足す。対象は `index.esm.js`・`auto.min.js`・`dist/split` のすべてのファイル（24 個）。`core.min.js`（計測用で公開しない）とツールの入口（`define`・`manifest`・`parser`）には付けない。`package.json` の `files` は変えない（`dist` の下は全部入る）。
- マップは 2.25 MB、公開する dist は 0.58 → 2.83 MB。ビルドは決定的なまま（2 回の出力が同一）、`sources` は相対パス。
- 確かめたこと: Node の `--enable-source-maps` でスタックトレースが `src/config.ts:49:7`・`src/messages.ts`・`src/parser/raiseError.ts` と元の関数名で出る（マップが無いと `index.esm.js:1:2238` の `v`）。Chromium が `auto.min.js.map` を読む（`Debugger.scriptParsed` の `sourceMapURL`）。`wcstack/auto` は rollup が state の中のコメントを落とし、自分のマップの行だけを持つ。
- 各ファイルが `//# sourceMappingURL=` の 1 行（gzip で約 25B）ぶん大きくなり、小さな後付け（`native-commands` 498 → 526B、`split/auto.js` 613 → 636B）が 3% を超えたので、サイズの基準値を取り直した。core.min.js は変わらない（19,954B）。
- state 3,026 件（カバレッジ 99.79 / 99.29 / 100 / 99.95）、lint・型検査、カップリングの検査、server 100 件、wcstack のスモーク 3 件、vscode-wcs 1,167 件、e2e 289 件。確かめた後で dist は戻した（rc.8 の公開で作り直す）。
- CHANGELOG の Removed の「source maps」と、移行ガイド §3.8 の「ソースマップは入らない」を外した（3.x と同じく入る）。

### js-framework-benchmark を rc.7 で取り直す（2026-10-08）

- 公式のハーネス（`f2df01a`）で、4.0.0-rc.7・3.5.4・signals・vanillajs を 1 回のセッションで測った。Chrome 154、既定の回数と CPU スロットル。記録と表は [jsfb-official/README.md](../research/state-engine/jsfb-official/README.md) の「4.0.0-rc.7 の計測」、生の値は `results-rc7/`。
- CPU の加重幾何平均: vanillajs 1.02、**4.0 1.07**、signals 1.22、3.5.4 1.44（rc.2 は 1.02 / 1.06 / 1.20 / 1.44。揺れの範囲で同じ）。script だけの幾何平均は 4.0 2.03、signals 2.99、3.5.4 6.28。メモリの幾何平均は 4.0 1.95、signals 1.41、3.5.4 4.40。
- rc.2 からはっきり変わったのは clear（vanillajs との比 1.25 → 1.06）で、rc.6 の `Range` を使わない取り外しの効果。create 10k と replace は比が上がったが、vanillajs を超える script の時間はほぼ同じで、差は paint とセッションの速さ。
- state の README（英日）の Performance、CHANGELOG の Speed を、開発中の値（1.08〜1.11 など、2026-09）からこの値に替えた。§0 の値は作成時の記録として残す。

### 入力の属性ミラーをやめる（2026-10-08）

- rc.7 で、wc-bindable の入力の属性ミラーの boolean を真偽属性として写すようにした（「examples での rc の評価」の 4）。これに対し、書き方は state だけの約束で、プロトコルは値の書き方を定めていない、という評価が出た: `getAttribute(x) === "true"` で読む外部の要素が 4.0 で壊れ、ほかの binder は別の書き方をしうるし、`<wcs-audio>` の既定 on の入力は表せない。
- 確かめたこと: 公式の SPEC.md / SPEC-extensions.md は、`attribute` ヒントを「マークアップの属性がどの入力プロパティに対応するか」の宣言とし、core は解釈せず、属性の反映はコンポーネントの責任としている。consumer が属性を書くことは書かれていない — ミラーそのものが state 独自の振る舞いだった。ほかの consumer（signals の `bindNode`、`@wc-bindable/*` のアダプタ）はプロパティしか書かない。このリポジトリの I/O ノードの、ヒントを持つ 113 の入力のうち 103 は、setter が自分の書き方で属性を反映しており、ミラーはそれを上書きしていた（rc.6 の wake lock の不具合の原因）。
- **決定（2026-10-08、ユーザー）: ミラーをやめる**。状態は入力のプロパティだけを書く（`dom/wc.ts` の `mirrorAttribute` と `Binding.attribute` を外し、`Bindable.inputs` は名前の集合にした）。上流の仕様には「consumer はヒントの属性を書かない（SHOULD NOT）、反映はコンポーネントの責任」を足す提案を用意した（[spec-proposal-input-attribute-reflection.md](../spec-proposal-input-attribute-reflection.md)）。4.0.0 の前に提案を出す。
- `<wcs-audio>` の `limiter` / `resumeOnGesture` のヒントを戻した（rc.7 で外したもの）。setter が `"on"` / `"off"` を反映する。
- ミラーに隠れていた要素の側の不具合を 1 つ直した: audio のノードのタグの数値のパラメータ（`frequency` など）の setter は、渡された値をそのまま持っていたので、range の input の値（文字列）を束ねると文字列のまま読めた（3.x はミラーが属性を書き、`attributeChangedCallback` が数値にしていた）。文字列は属性と同じく `parseFloat` で読む（synth-playground の e2e で見つけた）。audio 198 件。e2e 289 件 × 3 回、testing 15 件、vscode-wcs 1,167 件、router 822 件、server 100 件と e2e 18 件。core.min.js 19,954 → 19,846B（−108B）。
- テスト: 3.x の出力と食い違う 6 つの場面（双方向・入力専用・`#init=`・command token・行の中・re-set）を意図した差（`differs`）にした。`coverage-element-wc.test.ts` は「ヒントの属性を書かない」「要素の setter の反映を上書きしない」の 2 件に替えた。state 3,026 件、カバレッジ 99.79 / 99.29 / 100 / 99.95。
- 文書: state の README（英日）の節を「Inputs and the `attribute` Hint」に書き直し、移行ガイド §3.4・§4.1、CHANGELOG、CLAUDE.md、wcstack-skill を合わせた。

### 4.0.0-rc.8 の公開（2026-10-08）

- `research/rc8-prep`（ソースマップ、入力の属性ミラーの廃止、rc.7 の js-framework-benchmark）を PR #432 で research に取り込み（5212e0ec）、`prerelease-rc`（run 37694886121、21 分）で公開した。
- 全 49 パッケージが npm の `next` で 4.0.0-rc.8（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.8` と GitHub のプレリリース。bump の commit は 61ebc46a。
- 取り込みの前に確かめたこと（research への PR では CI が走らないので手元で）: state 3,026 件（カバレッジ 99.79 / 99.29 / 100 / 99.95、lint・型検査、サイズとカップリングの検査）、audio 198 件、router 822 件。src から作った dist の上で e2e 289 件 × 3 回、server 100 件と e2e 18 件、testing 15 件、wcstack のスモーク 3 件、vscode-wcs 1,167 件。ソースマップは 2 回のビルドで同一、Node の `--enable-source-maps` と Chromium で src を指すこと。確かめた後で dist は戻した。
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（公開のログには 49 件すべての `+ name@4.0.0-rc.8` がある。名前順の後ろの 11 件がレジストリに数分遅れて見えた）
  - server の依存が厳密な `4.0.0-rc.8`
  - CDN（split の core・auto・features の `scopes` と `native-commands`、`auto.min.js.map`・`index.esm.js.map`・`split/core.js.map`）と `esm.run` の `/auto`（state・router）が 200
  - jsDelivr の `index.esm.js` がコミットされた rc.8 の dist と同一。`auto.min.js` は `//# sourceMappingURL=auto.min.js.map` で終わる
  - コミットされた rc.8 の dist のまま（手元でビルドせずに）e2e 289 件がすべて通る
- ゲートの基準値を rc.8 の dist で取り直した（カップリングは基準値どおり）。
  - core.min.js 19,846B（上限 20,480B まで 634B）
  - `index.esm.js` 50,654B、`auto.min.js` 47,715B、split の core 24,502B、scopes 8,909B
- wcstack-skill の `release/v4.0.0` に、入力をプロパティにだけ書くことを入れた（0cc3464、push 済み）。
- 上流の wc-bindable-protocol への提案（[spec-proposal-input-attribute-reflection.md](../spec-proposal-input-attribute-reflection.md)）は [#29](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/29) として出した（2026-10-08）。#27（undefined の書き込み）の提案文にあるミラーの一文は、これが通れば不要になる。

### wc-bindable-protocol 0.10.0 への追随（2026-10-10）

上流の 0.10.0 は、core と framework アダプタの挙動を変えていない（破壊的なのは `@wc-bindable/remote` の JsonValue 検証だけで、wcstack は remote も composite も使っていない）。仕様には Extension 1 の applier プロファイル（A1〜A3）と、入力についての producer ガイダンス（P1〜P4）が入った。wcstack が出した #27〜#29 への回答でもある。

- state（binding applier。プロファイルの宣言は任意）:
  - A1（ヒントの属性を書かない・upgrade 前に属性へ逃げない）は rc.8 から満たしている。
  - A2 は満たさない。state は前に値があっても `undefined` を書かない（B8）。A2 は値の後の `undefined` を書いて要素を初期状態に戻させる。4.0.0 は今の規則のまま、プロファイルを宣言しない（判断。根拠と差は [spec-proposal-undefined-write-skip.md](../spec-proposal-undefined-write-skip.md) §8）。`examples/router-spa` の詳細 url はこの規則に依存している。A2 に合わせるかは 4.0.0 の後に改めて決める。
  - A3 は引数の扱いは満たすが、`Token.emit` が購読者の同期 throw を報告して結果を `undefined` にすること、切り離された要素を呼ばないことが違う。
- I/O ノード（P1 / P2）: 入力の setter は `/protocol/input-attribute.ts`（`reflectAttribute` / `reflectBooleanAttribute`、各パッケージへ `src/protocol/inputAttribute.ts` として同期。33 パッケージ）を通して属性を書く。`null` は属性を外し（既定値）、`undefined` は最初の書き込みの前の属性（マークアップの値）に戻す。文字列 `"null"` / `"undefined"` は書かない。調べた時点では `String(value)` で `"undefined"` を書く setter が大半で、`<wcs-sse>` / `<wcs-ws>` / `<wcs-worker>` は `undefined` を開き、`target` のセレクタは監視を止め、`<wcs-audio>` の `limiter` は切れていた。state は `undefined` を書かないので表に出ていなかったが、React 19、signals の `bindInput`、直接の代入では起きる。各 README に `null` / `undefined` の段落を足した。
  - view-transition は全入力を属性へ反映するようにした（P3。`disabled` 以外は Core にだけ書き、接続のたびに古い属性で上書きされていた）。audio のノードタグの AudioParam 入力も属性へ反映する。storage の `value = undefined` は保存を消さない。
- ついでに見つかった不具合: router の `basename` に setter が無かった（4.0 の `basename:` バインディングが TypeError）。defined の `tags` / `mode` / `timeout` は接続時にしか読まず、バインドした値が効かなかった。throttle の `leading` プロパティが効かなかった。wakelock は `active` と `manual` があっても upgrade でロックを取っていた。
  - 調査で挙がった「`manual` より先に `url` が取り込まれて動き出す」（sse / worker / resize）は起きない: 取り込み直しの途中では、まだ取り込まれていない `manual` が own プロパティとして読める。
- 文書: 提案文書 4 本に上流の回答、framework-adapter-integration とルート README に 0.9 のアダプタ（`syncOn: "define"` が既定）、`protocol/wc-bindable.ts` のコメント、vscode-wcs の補完の文言（`Markup attribute of …`）、CHANGELOG、移行ガイド §3.9。React / Vue の例は `@wc-bindable/*` 0.10。wcstack-skill の `release/v4.0.0` にも反映した（未コミット）。
- 確かめたこと: 変更した 42 パッケージで test:coverage・lint・`tsc --noEmit`、vscode-wcs のテスト 1,167 件、`sync-protocol-types.mjs --check`。dist はビルドしていないので、e2e と lint / 補完のツールに I/O ノードの変更が届くのは次の rc のビルドから。
- 続き（同日）:
  - signals の `bindInput` を A2 に合わせた（最初の評価の `undefined` を書いて、要素の初期状態を上書きしていた）。binding を外したときに `undefined` を書くこと（SHOULD）は入れていない（取り外し中の要素で副作用を起こしうる）。`bindCommand` は戻り値を捨てるので、signals もプロファイルは宣言しない。
  - camera の `deviceId` は、決まった後は使っているデバイス（`wcs-camera:device-changed` と同じ値）を返す。要求（`device-id`）を返していたので、binder の初期同期がイベントと違う値を読んでいた。recorder の `mimeType` と同じ形。
  - `<wcs-voice>` の `poly` の setter も helper を通す（wc-bindable の入力ではないが、`"undefined"` で無駄な rebuild が走っていた）。
  - wcstack-skill の main（3.x 向け）にも、0.9 のアダプタの規則を入れた。I/O ノードの `null` / `undefined` と `basename` は 4.0 の変更なので main には入れない。

### 4.0.0-rc.9 の公開（2026-10-10）

- wc-bindable-protocol 0.10.0 への追随（上の節）を `prerelease-rc`（run 38019489462、34 分。publish に 14 分）で公開した。エンジン（`packages/state/src`）は rc.8 から変わっていない。版を名指す例（state README の split の URL、移行ガイド、examples/ssr）は先に rc.9 にした（84e225a9）。
- 全 49 パッケージが npm の `next` で 4.0.0-rc.9（`latest` は 3.5.4 のまま）。タグ `v4.0.0-rc.9` と GitHub のプレリリース。bump の commit は 3a6e6574。
- 公開の前に確かめたこと（この branch では CI が走らないので手元で）: release.yml と同じ手順の dry run（rc.9 への bump → 内部依存の範囲合わせ → 49 パッケージの build → 計画のやり直し → 全パッケージの typecheck と test:coverage → bindable の settable-surface → wcstack のスモーク → builtin-tags の再生成）、作り直した dist での e2e 289 件、再生成したカタログでの vscode-wcs のテスト 1,167 件（差分は `<wcs-defined>` の observedAttributes だけ）、wcs-validate（全ページ 0 error）、全パッケージの lint、sync スクリプト 4 本の `--check`、サイズとカップリングの検査。
- 公開の後に確かめたこと:
  - 全パッケージの dist-tag（公開のログには 49 件すべての `+ name@4.0.0-rc.9` がある。名前順で最後の `wcstack` がレジストリに数分遅れて見えた）
  - server の依存が厳密な `4.0.0-rc.9`
  - CDN（split の core・auto・features の `scopes` と `native-commands`、`auto.min.js.map`・`index.esm.js.map`・`split/core.js.map`、defined の `auto.min.js`）と `esm.run` の `/auto`（state・router）が 200
  - jsDelivr の state の `index.esm.js`・`auto.min.js`、defined と router の `auto.min.js` がコミットされた rc.9 の dist と同一
  - コミットされた rc.9 の dist のまま（手元でビルドせずに）e2e 289 件がすべて通る
- ゲートの基準値を rc.9 の dist で取り直した（カップリングは基準値どおり）。動いたのは 1〜2B だけ。
  - core.min.js 19,846B（上限 20,480B まで 634B。rc.8 と同じ）
  - `index.esm.js` 50,653B、`auto.min.js` 47,715B、split の core 24,500B、scopes 8,909B
- wcstack-skill の `release/v4.0.0` に 0.10.0 への追随を入れた（8409b10）。main（3.x 向け）には 0.9 のアダプタの規則だけを入れた（59835ca）。どちらも push 済み。

### 4.0.0 の前の点検（2026-10-11）

- rc.9 の後に、4.0.0 を止めるものが残っていないかを調べた。src は rc.9 から変わっていない。手元でゲート（sync の `--check` 5 本、`compute-next-version` のテスト、bindable の適合、サイズとカップリング、state の lint・型検査・test:coverage 3,026 件）がすべて通る。
- 開いている Issue 23 件の 4.0 での扱い: 21 件は 4.0 で直っているか対象外で、4.0.0 で閉じる（#2・#353・#363・#372・#374〜#378・#380〜#387・#391・#396〜#398）。#365・#401 は F26 の残りとして 4.0.x に残す。#378・#396・#398 を閉じるときに、この 2 件を案内する。
- **F26 は 3.4〜3.5.4 からの部分的な退行を含む**。3.4.0 の #399（`rowsByElement`）は、同じパターンの別の配列にある同じ要素の行の、葉の束縛を描き直す（外側の 2 つの行が、写し・逆順の写し・同じ要素で作った配列を持つ形）。#401 の形 A では、3.5.4 が `77,88`、4.0 が `77,20`。行 getter と `$getAll` は 3.x でも古い。移行ガイド §5 は「3.x はどの形でも届かない」と書いていたので、入れ子の形と回避（もう片方の一覧か外側の一覧の `$postUpdate`。もう片方の配列は古いオブジェクトを持つので、要素の差し替えは効かない — throwaway のテストで確かめた）を足し、3.4・3.5 との差を書いた。state の README（同じ形の 1 文）と CHANGELOG の「Not fixed」も合わせた。1 つの一覧の中の重複（#365）と `backup`（#378）は 3.5.4 も古いままで、退行ではない。
- #376 の形（行の中でトップレベルの一覧を回す `for:`）の添字を、README のループ添字の節に書いた（上の「#376 の内側の行」の未決）: `$1` は内側の添字、`$2` は空、ハンドラには内側の添字だけ。行 getter（`for: .tagsHere`）にすれば `$1` が外側、`$2` が内側（throwaway のテストで確かめた）。
- 文書: CHANGELOG のサイズを rc.9 の dist の値に直し、`wcstack/auto` を足した（109,793 → 69,627 B）。冒頭とルートの README の Versioning に v4 の移行ガイドへのリンク、README と wcstack の README の `wcstack/auto` のサイズ（218 KB min / 70 KB gzip）、AGENTS.md の版の記述、storage の README の `enableDirectionalInitialSync`（4.0 は `$behavior` のキー）、vscode-wcs の CHANGELOG（ネイティブ要素の `command.<method>:` の検査、属性の hover の文言）。
- リリースの手順で見つけたこと: main とのマージで `release.yml` が 3 か所衝突する（main の #429 のバックポート。どれも research 側を採る）。CHANGELOG の見出しの書き換えは release.yml がしないので、dispatch の前に main へ入れる。安定版のリリースノートには移行ガイドへの案内が入らない（rc のときだけ足す）。拡張の版は 1.21.0 のまま（2.0.0 は 4.0.0 と同時。公開する workflow は無く、手で出す）。

### 4.0.0 の公開（2026-10-11）

- 上の点検の書き換えと 4.0.0 の準備（版の固定・移行ガイドの文面・main 向けの CLAUDE.md / AGENTS.md）、CHANGELOG の `[4.0.0] — 2026-10-11`、拡張の 2.0.0 を research に入れ、main を取り込んで（`release.yml` の 3 か所は research 側）、PR #433 で main にマージした（merge commit、984f909a）。
- PR の CI の初回は、`ci` の matrix が 49 パッケージのうち 12 しか選ばなかった。`detect-changes` が `set -o pipefail` の下で `echo "$changed" | grep -q` を使っていたため: 変更の一覧（2,705 行）がパイプのバッファを超えると、`grep -q` が最初の一致で抜けた後に `echo` が SIGPIPE で落ち、パイプ全体が「一致なし」になる（一覧の後ろで一致するパッケージだけが残った）。here-string に替えて（db674d94）、49 パッケージすべてと e2e が通った。main の CI も同じ穴を持っていた（大きな PR でだけ表に出る）。
- main で `release`（run 38104459294）。49 パッケージが npm の `latest` で 4.0.0（`next` は下の公開後の作業で 4.0.0 へ）、タグ `v4.0.0`、GitHub Release（Latest）、版を上げた commit は 614714c3。server の依存は `^4.0.0`。CDN（`esm.run` の state・router・wcstack の `/auto`、jsDelivr の `auto.min.js`・`split/auto.js`・`split/core.js`、`wcstack@4.0.0`）が 200、jsDelivr の state の `auto.min.js` はコミットされた 4.0.0 の dist と同一。
- ゲートの基準値を 4.0.0 の dist で取り直した（カップリングは基準値どおり）。動いたのは版の文字列の数バイトだけ: `index.esm.js` 50,648B、`auto.min.js` 47,711B、split の core 24,496B、core.min.js 19,846B（上限 20,480B まで 634B）。
- 公開後の作業（同日）:
  - examples の依存（`examples/ssr` の `@wcstack/server`、`websocket-chat` の React / Vue の `@wcstack/websocket`）を `^4.0.0` にし、lockfile を 4.0.0 で取り直した（8de910cb。main と research は同じ commit）。
  - Issue: 21 件を閉じた（#374・#391 は 4.0 で対象外として not planned）。#365・#401 には 4.0.x で扱う既知の制限と回避をコメントした（#401 は 3.4〜3.5 との差も）。
  - wcstack-skill: `release/v4.0.0` の版の印（plugin・README・SKILL.md・references）と CDN の固定を 4.0.0 にし、PR #33 で main にマージしてタグ `v4.0.0` を付けた。devtools の行の watch についての注記（SKILL.md）は、devtools の変更を待つものなので残した。
  - npm の `next`: 49 パッケージとも 4.0.0 に付け替えた（ユーザーの端末で。npm のアカウントは書き込みに 2 要素認証を求めるので、セッションからは `EOTP` で通らない）。`latest` と `next` がどちらも 4.0.0 であることを確かめた。
  - VS Code 拡張 2.0.0: 8de910cb で `npm run package` した vsix（vscode-wcs のテスト 1,167 件）を、ユーザーが Marketplace に公開した（2026-10-11 03:00 UTC。`vsce show` で確認）。3.x のプロジェクトは 1.21.x のまま。

### 4.0.1 の公開（2026-10-12）

- 中身: LP のチュートリアル（`wcstack.github.io/tutorial/`、ショップを題材にした Part 1 の 7 ステップ、日英）を書く中で見つけた 3 件を、PR #434（merge commit bc02a211）で直した。lint が getter の `return` 式から戻り値の形を読む（`for: visible` の行・`summary.total` の偽陽性。写すのはデータだけで、元のリストのパス getter は写さない）、名前の無い `class:` / `attr:` をパーサが `[wcs/binding-syntax]` #122 で拒む（core +34B）、`wcs/filter-unknown` を error にした（warning の根拠「ページが自前のフィルタを登録できる」は、3.5.4 にも 4.0 にもその公開 API が無く、成り立っていなかった）。
- 準備: PR #435 で CHANGELOG を `[4.0.1] — 2026-10-12` に締め、CDN の固定 17 か所を 4.0.1 にした。パッチにしたのは、名前の無い `class:` が文書化された形ではなく、どの要素でも何も起きない書き方だったため。
- main で `release`（patch、run 38208134097、約 21 分）。49 パッケージが npm の `latest` で 4.0.1、来歴証明（SLSA provenance）も 49/49、タグ `v4.0.1`、GitHub Release（`sri.json` 付き）、版を上げた commit は 8e6033ce。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、README の固定 7 URL が 200。公開版の `npx @wcstack/lint@4.0.1` で、README の Todo は 0 警告、名前の無い `class:` と未知のフィルタは error になった。
- 公開後の作業（同日）:
  - ゲートの基準値を 4.0.1 の dist で取り直した（カップリングは基準値どおり）: `index.esm.js` 50,789B、`auto.min.js` 47,850B、split の core 24,511B、core.min.js 19,880B（上限 20,480B まで 600B）。CLAUDE.md / AGENTS.md の数値と、拡張の 2.0.1 も同じ PR #436（merge commit f90504d2）。
  - VS Code 拡張 2.0.1: f90504d2 で `npm run package` した vsix（vscode-wcs のテスト 1,177 件。server・cli・schema-core に #122 と getter の形が入っていることを確かめた）を、セッションから Marketplace に公開した（PAT はレジストリの `VSCE_PAT`）。タグ `vscode-wcs-v2.0.1`（f90504d2）。付け忘れていた `vscode-wcs-v2.0.0` を、その vsix をパッケージした 8de910cb に付けた。
  - wcstack-skill: PR #34 で版の印と CDN の固定を 4.0.1 にし、拒まれる書き方の表に #122 を、`wcs/filter-unknown` を error として書き直した。マージしてタグ `v4.0.1`。
  - LP: 版の参照を 4.0.1 にした（0ad4efd）。state ページに #122 と lint の重さ、チュートリアルのステップ 2（`class:` は名指しで拒まれる）とステップ 7（未知のフィルタは error）を 4.0.1 の挙動に合わせ、llms.txt / llms-full.txt を 4.0.1 と skill v4.0.1 から作り直した。チュートリアルのデモの操作と本文の主張は、4.0.1 の dist と lint で検証し直した。
  - examples の依存は `^4.0.0` のまま 4.0.1 を受ける（lockfile は 4.0.0）。npm の `next` は 4.0.0 のまま（付け替えは 2 要素認証が要るので、ユーザーの端末で行う）。

### 4.0.2 の公開（2026-10-12）

- 中身: LP のチュートリアル Part 2（`<wcs-fetch>` で読む商品一覧と `<wcs-storage>` に残すカート）の完成形を試作し、4.0.1 の dist の上で Chromium で動かして見つけた lint の穴を、PR #438（merge commit 6a7f4f16）で直した。JSDoc の `@type` / `@typedef` で形を宣言できる（新しい `jsdocType.ts`。`null` で始まるリストの行の形が読めず、完成形に `wcs/binding-path-missing` が 7 件出ていた）。`wcs/input-nested-write`（新設・warning）は、`manual` でない `<wcs-storage>` の `value` を束ねたパスの下への書き込み（`value: cart` と `` this[`cart.${i}.quantity`] += 1 ``）を報告する。表示は 2、保存は 1 で、再読み込みすると 1 に戻り、エラーは出ない。`wcs/storage-init-seed`（新設・warning）は、`null` 以外のシードと `#init=element` の組み合わせを報告する（初回は `null` が入り、`findIndex` が投げる）。`wcs/storage-seed-clobber` の直し方は `#init=element` と `null` のシードにした（`undefined` のシードと言っていた）。`wcs/type-annotation` は入れ子の型・`@typedef`・`any` を読むようにした。`wcs/getter-untracked-read` の証拠に、テンプレートリテラルのキーと行の中の双方向の束縛を加えた。runtime は 4.0.1 から変わらない。
- 準備: PR #439 で CHANGELOG を `[4.0.2] — 2026-10-12` に締め、CDN の固定 17 か所を 4.0.2 にした。
- main で `release`（patch、run 38222712176）。49 パッケージが npm の `latest` で 4.0.2、来歴証明も 49/49、タグ `v4.0.2`、GitHub Release（`sri.json` 付き）、版を上げた commit は e7e4ce50。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、固定 URL（7 種・17 か所）が 200。view-transition と websocket はレジストリに約 2 分遅れて見えた（公開のログには 49 件すべて）。
- 公開後の作業（同日）:
  - PR #440（merge commit 42d57c56）: ゲートの基準値を 4.0.2 の dist で取り直した（ssr の版の文字列の 1B だけ。カップリングは基準値どおり）。CLAUDE.md / AGENTS.md の版、拡張の 2.0.2。
  - VS Code 拡張 2.0.2: 42d57c56 で `npm run package` した vsix（vscode-wcs のテスト 1,212 件。server・cli・schema-core に新しい 2 規則と JSDoc の形が入っていることを確かめた）を、セッションから Marketplace に公開した。タグ `vscode-wcs-v2.0.2`（42d57c56）。
  - wcstack-skill: PR #35 で版の印と CDN の固定を 4.0.2 にした。storage の節は、`undefined` のシードではなく `#init=element` と `null` のシードを先に置き、リスト（カート）の形（行 getter と `$getAll` のアクセサペア、ID と数量だけ）、新しい 2 規則、fetch したリストの JSDoc、`body:` が使い捨てであること（下を参照）を書いた。マージしてタグ `v4.0.2`。
  - LP: チュートリアル Part 2（08-fetch〜12-lint、日英）と版の参照を 4.0.2 にし、llms.txt / llms-full.txt を 4.0.2 と skill v4.0.2 から作り直した（33ab0f3）。デモは公開版の `@wcstack/lint@4.0.2` で全部 0 件、本文の主張 24 件は Chromium で確かめた。
- 残したもの:
  - **`#init=element` を付け忘れたアクセサペア**（`<wcs-storage data-wcs="value: savedCart">`）は、再読み込みでカートを空にする（getter の `[]` が先に保存される。実測）。`wcs/storage-seed-clobber` はデータのスロットだけを見るので、lint は報告しない。`manual` でない `<wcs-storage>` の `value` を `#init` なしで getter に束ねた形を報告するのが候補（チュートリアルのステップ 11 と 12 は、今は「検査器に見えない」と書いている）。
  - **`<wcs-fetch>` の `body:` は使い捨て**: `body` は `fetch()` の後に `null` に戻り、束ねたパスの下への書き込み（`value: newUser.name`）では当て直されない。fetch の README §4 の POST の例は、2 回目の送信で本文が空になる（実測。1 回目は同じオブジェクトの参照で届く）。送信のハンドラで本文の新しいオブジェクトを代入すれば、何度でも届く（実測。束縛を書く順によらない）。README の例を直すか、`body` のリセットを見直すかは未決。
  - npm の `next` は 4.0.0 のまま（付け替えは 2 要素認証が要るので、ユーザーの端末で行う）。

### 4.0.3 の公開（2026-10-12）

- 中身: 4.0.2 の記録に残した 2 件と、LP のチュートリアル Part 3 の調査で見つけた 1 件を、PR #442（merge commit 80085992）で直した。`wcs/storage-seed-clobber` は、`#init=element` なしで `<wcs-storage>` に束ねたアクセサペア（getter と setter）も報告する（setter の無い getter は保存専用の設計がありうるので対象外。`PathCandidate.settable`）。`wcs/input-nested-write` は `<wcs-fetch>` の `body` も対象にする（`manual` でも。`body` は使い捨てで、直し方は「要求を始めるハンドラで新しいオブジェクトを作る」）。fetch の README §4 の POST の例をその形に直し、実物の state で両方の形を固定する統合テストを足した（fetch に `@wcstack/state` の `file:../state` の devDependency）。`wcs/base-href-missing` と `wcs/script-order` は版を付けた URL（`@wcstack/router@4/auto`・jsDelivr の `dist/auto.min.js`・`dist/split/auto.js`）と一括バンドル `wcstack/auto` を認める（バンドルでは `<wcs-router>` のあるページでだけ `<base href>` を求める）。本番の書き方でだけ黙っていた。runtime は 4.0.1 から変わらない。
- 準備: PR #443 で CHANGELOG を `[4.0.3] — 2026-10-12` に締め、CDN の固定 17 か所を 4.0.3 にした。
- main で `release`（patch、run 38249397898）。49 パッケージが npm の `latest` で 4.0.3、来歴証明も 49/49、タグ `v4.0.3`、GitHub Release（`sri.json` 付き）、版を上げた commit は 851d0c36。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、固定 URL（7 種）が 200。
- 公開後の作業（同日）:
  - PR #444（merge commit ff1f5291）: ゲートの基準値を 4.0.3 の dist で取り直した（版の文字列の数バイトだけ。カップリングは基準値どおり）。CLAUDE.md / AGENTS.md の版、拡張の 2.0.3。
  - VS Code 拡張 2.0.3: ff1f5291 で `npm run package` した vsix（vscode-wcs のテスト 1,221 件）を Marketplace に公開した。タグ `vscode-wcs-v2.0.3`（ff1f5291）。
  - wcstack-skill: PR #36 で版の印と CDN の固定を 4.0.3 にし、「アクセサペアは lint に見えない」の記述を外し、fetch の `body` の直し方を具体的にした。マージしてタグ `v4.0.3`。
  - LP: チュートリアル Part 3（13-router〜16-publish、日英）と、Part 2 のステップ 11・12 の 4.0.3 への追随、版の参照、llms の作り直し（777699f）。読者のファイル（`app/`、`<base href="/">`）から、サイトの中のフォルダを指す base に差し替えたデモ（`shop/`）を build-tutorial.mjs が書く。デモと読者のファイルは公開版の lint 4.0.3 で 0 件、テストは公開版 4.0.3＋vitest 5＋happy-dom 21 で 5 件通過、本文の主張は Chromium で確かめた。
- 書く中で見つけたこと（直していない）: `<wcs-router>` は outlet を**自分のすぐ次の兄弟要素**としてしか探さず、無ければ自分の直後に作る（`Router.ts` の `_getOutlet`）。router をページの上の方に置き、`<wcs-outlet>` を `<main>` の中に置くと、ページはヘッダーの上に描かれ、`<main>` の outlet は空のまま、何も報告されない。チュートリアルは router を outlet の直前（`<main>` の中）に置き、`wcs-router { display: contents; }` で格子に場所を取らせない形にし、この間違いを「よくある間違い」に書いた。lint で「router の直後に outlet が無いのに、別の場所に `<wcs-outlet>` がある」を報告するか、router が文書の中の自分用の outlet を探すかは未決。

### 4.0.4 の公開（2026-10-13）

- 中身: 4.0.3 の記録に残した outlet の穴を、PR #446（merge commit 2c76f847）で扱った。経緯を調べると、outlet を「router の次の兄弟要素だけ」で探すのは v1.8.6 のマルチ Router 対応（`15ac3bc4`）で `document.querySelector` から狭めた副産物で、規則はどこにも書かれていなかった。2026-10-13 に著者が **A**（規則は変えず、間違いを知らせ、規則を書き残す）を決めた: router は自前の outlet を作るときに、同じ root の「直前の兄弟が router でない `<wcs-outlet>`」を outlet ごとに 1 回 `[wcs/router-outlet-misplaced]` で警告する（`src/misplacedOutletWarning.ts`、挙動は変えない）。lint は同じ code を warning としてタグの並びから報告する（直後に outlet を持たない router があるページでだけ）。router の README（日英）に置き場所を書き、`examples/router-i18n` の outlet（router の中にあった）を外へ出した。規則・経緯・決定は docs/router-outlet-placement.md / `.ja.md`。探す範囲を広げる（B）と明示的に結ぶ属性（C）は実需が出るまで見送り、router の TODO.md に残した。リポジトリの HTML 115 ページで新しい警告が出たのは router-i18n だけだった。state の runtime は 4.0.1 から変わらない。
- 準備: PR #447 で CHANGELOG を `[4.0.4] — 2026-10-13` に締め、CDN の固定 17 か所を 4.0.4 にした。
- main で `release`（patch、run 38305339370）。49 パッケージが npm の `latest` で 4.0.4、来歴証明も 49/49、タグ `v4.0.4`、GitHub Release（`sri.json` 付き）、版を上げた commit は d4d9c691。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、固定 URL（skill の分を含め 9 種）が 200。jsDelivr の router 4.0.4 と lint 4.0.4 に `router-outlet-misplaced` が入っていることも確かめた。
- 公開後の作業（同日）:
  - PR #448（merge commit 1550d47d）: ゲートの基準値を 4.0.4 の dist で取り直した（版の文字列の数バイトだけ。`core.min.js` は 19,880 B のまま）。CLAUDE.md / AGENTS.md の版、拡張の 2.0.4。
  - VS Code 拡張 2.0.4: 1550d47d で `npm run package` した vsix（vscode-wcs のテスト 1,227 件）を Marketplace に公開した。タグ `vscode-wcs-v2.0.4`（1550d47d）。
  - wcstack-skill: PR #37 で版の印と CDN の固定を 4.0.4 にし、`references/router-and-scaffold.md` §1 に置き場所の規則（「書かなければ自動生成」だけだった）、SKILL.md に規則・lint の一覧・落とし穴の行を足した。マージしてタグ `v4.0.4`。
  - LP（2564628）: 版の参照と「Shipped in」の v4.0.4 の一文、state / signals のページの版、llms の作り直し。チュートリアルのステップ 13 の「ルーターから離れた outlet」は「コンソールには何も出ない」を 4.0.4 の警告に直し、ステップ 15 の依存を `^4.0.4`、ステップ 16 の固定を `wcstack@4.0.4` と v4.0.4 の `sri.json` の integrity にした。本番で 13・14・16 のデモ（outlet の位置・商品ページ・戻る・警告が出ないこと・16 は integrity 付きの 4.0.4）と、jsDelivr の router 4.0.4 が離れた outlet を 1 回警告することを Chromium で確かめた（9/9）。

### 4.1.0 の公開（2026-10-13）

- 中身: 継ぎ目アプリ（docs/seam-apps.ja.md — 公開文書だけを読む初めての作者のサブエージェントが、テストの見逃すものを見つけるために作るアプリ）4 本の発見を、PR #450（merge commit 846aedc2・方法の文書と router-auth）と PR #451（4bbdfde6・router-admin / state-collab-board / signals-shop）で直した。設計の決定は著者（2026-10-13）。新しい API（router の `leaveConfirm` と `<wcs-link match="prefix">`、`<wcs-network offline>`、signals の `For` の第 3 引数 `current()`、lint の `wcs/on-handler-this`）と挙動の変更（ガードのリダイレクトは履歴を置き換え・無言・10 回で打ち切り・ハンドラだけで有効、ルートの出力は中身の前・`path` は後、ビュー遷移は一覧と分岐の変化だけ、`$watch` は要素の初期値で 1 回、`h()` の `on…` はすべてリスナー、`wcs/storage-seed-clobber` は error）を含むので minor。core は 19,880 → 19,919 B、temporal +76 B。
- 準備: PR #452 で CHANGELOG を `[4.1.0] — 2026-10-13` に締め、CDN の固定 18 か所（signals の README の古い 1.25.0 が加わった）を 4.1.0 にした。
- main で `release`（minor、run 38402818289）。49 パッケージが npm の `latest` で 4.1.0、来歴証明も 49/49、タグ `v4.1.0`、GitHub Release（`sri.json` 付き）、版を上げた commit は 1eda9b4a。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、固定 URL（skill の分を含め 10 種）が 200。jsDelivr の router / network / lint / signals 4.1.0 に新しいもの（`leave-confirm`・`offline`・`on-handler-this`・`current`）が入っていることも確かめた。
- 公開後の作業（2026-10-14）:
  - PR #453（merge commit 12afd670）: サイズの基準値を 4.1.0 の dist で取り直した。CLAUDE.md / AGENTS.md の版とサイズ、拡張の 2.1.0（新しい error が 2 つあるので minor）。
  - VS Code 拡張 2.1.0: 12afd670 で `npm run package` した vsix を Marketplace に公開した。タグ `vscode-wcs-v2.1.0`（12afd670）。
  - wcstack-skill: PR #38 で版の印と CDN の固定を 4.1.0 にし、ガード（セッションは関数の中で `localStorage` から・モジュールは一度だけ評価・`toPath` にクエリ無し）、`leaveConfirm`、`$watch` の初期値、`$on` の `(state, event)`、`<wcs-network offline>`、構造だけのビュー遷移、`<wcs-fetch-header value:>` とトークンの要る要求の url、`For` の `current()` と signals の router・storage の書き方を足した。マージしてタグ `v4.1.0`。
  - LP（50d7c25）: 版の参照と「Shipped in」の v4.1.0 の一文、state / signals のページの版、llms の作り直し、チュートリアルのステップ 15 の `^4.1.0`、ステップ 16 の `wcstack@4.1.0` と integrity。本番で 13・14・16 のデモと jsDelivr の router 4.1.0 を Chromium で確かめた（9/9）。
- 残り: 4 本のアプリを回避策を外して `examples/` へ（e2e 付き）。seam-apps の表の未着手（lint 数件、レイアウトの既定 slot、ルート再入の fetch、`date` の書式、チュートリアルの読み込み順など）。

### 4.1.1 の公開（2026-10-14）

- 中身: 4.1.0 の記録に残した「4 本のアプリを `examples/` へ」を PR #455（merge commit a273cf66）で済ませた。同じ作者のサブエージェントが、4.1.0 で要らなくなった回避策を外してアプリを移し、意図を確かめる e2e の spec を書いた（router-auth 10 件・router-admin 15 件・state-collab-board 7 件・signals-shop 8 件、`WCS_LOCAL=1` で各例の `server.js` を起動）。そこで見つかったものも同じ PR で直した: 公開した `@wcstack/lint` / `@wcstack/typescript` 4.1.0 が `<wcs-network offline>` を知らなかった（`release.yml` が組み込みのタグの一覧を作り直す前に両方をビルドしていた。リリースは一覧の後に両方をビルドし直してテストする）、router の `navigateUrl` / `replaceUrl` がガードのリダイレクトで `AbortError` を報告していた（`src/isAbortError.ts`、報告しない）、`wcs/on-handler-this` が `const state = this` のような別名を見逃した（`findOwnThis`）、SSR の e2e が minor の `4.0.` を固定していた。examples/README（日英）に「継ぎ目アプリ」の節、docs/seam-apps に取り込みの表。state の runtime は 4.1.0 から変わらない（`core.min.js` は 19,919 B）。
- 準備: PR #456（merge commit a5e27be5）で CHANGELOG を `[4.1.1] — 2026-10-14` に締め、CDN の固定 18 か所を 4.1.1 にした。
- main で `release`（patch、run 38450629077）。49 パッケージが npm の `latest` で 4.1.1、来歴証明も 49/49、タグ `v4.1.1`、GitHub Release（`sri.json` 付き）、版を上げた commit は ca726e01。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、固定 URL（skill の分を含め 10 種）が 200。公開された lint / typescript 4.1.1 の一覧に `<wcs-network>` の `offline` があり、lint 4.1.1 の `--strict` で `examples/state-collab-board` が 0 件になることも確かめた（リリースの修正の確認）。
- 公開後の作業（同日）:
  - PR #457（merge commit 91d93c81）: サイズの基準値を 4.1.1 の dist で取り直した（版の文字列だけ）。CLAUDE.md / AGENTS.md の版、拡張の 2.1.1。
  - VS Code 拡張 2.1.1: 91d93c81 で `npm run package` した vsix（一覧に `offline` あり）を Marketplace に公開した。タグ `vscode-wcs-v2.1.1`（91d93c81）。
  - wcstack-skill: PR #39（merge commit d20c5ac5）で版の印と CDN の固定を 4.1.1 にし、lint の一覧の `wcs/on-handler-this` に別名を足した。タグ `v4.1.1`。
  - LP（ec36c4a）: 版の参照と「Shipped in」の v4.1.1 の一文、state / signals のページの版、llms の作り直し、チュートリアルのステップ 15 の `^4.1.1`、ステップ 16 の `wcstack@4.1.1` と integrity。本番で 13・14・16 のデモと jsDelivr の router 4.1.1 を Chromium で確かめた（9/9）。
- 残り: docs/seam-apps.ja.md の表の未着手 — 設計の問い 3 つ（言語の切り替えに `leaveConfirm` が効かない、兄弟のリンクがある `match="prefix"`、要素の最初の値での getter の `$watch`）、signals の遅れて定義される要素、lint の候補（`#prevent` の無い `onsubmit:`、`Object.assign` や別名を通したその場の変更、`$on` の書き込みを証拠にする `wcs/getter-untracked-read`、getter の中の `location`、ルート下の裸の `{{ }}`、別ファイルをまたぐ `signals-dual-entry`）、レイアウトの既定 slot、ルート再入の fetch、`date` の書式、チュートリアルの読み込み順。

### 4.2.0 の公開（2026-10-17）

- 中身: 4.1.1 の記録に残した「seam-apps の表の未着手」を PR #459（merge commit c3eb950d）で扱った。設計の問い 4 つは著者が 2026-10-14 に推奨どおり決めた: `leaveConfirm` はページを離れる取り消せるナビゲーション（basename の外・別のサイト・フォームの送信）でも自分の文言で聞く（Navigation API がある所。受け入れたらブラウザは聞き直さない — Chromium で `navigate` が `beforeunload` より先に来て取り消せることを確かめた）、`match="prefix"` が兄弟のリンクの下のパスでも印を付けるのは設計どおり（README に書いた）、要素が持ってきた最初の値で根の getter の `$watch` も 1 回発火する（`prev` は `undefined`）、`date` / `time` / `datetime` に書式（`date(en-US,medium)`）と新しい `currency(code, loc?)`（48 フィルタ）。ほかに: router の `[wcs/layout-slot-missing]` とレイアウトのテンプレートの outlet の警告、state の型エラーの文言と書いたとおりのバインディング名、signals の定義前の要素へのオブジェクトの保持・`UNTRACKED_COMPUTED` / `UNTRACKED_EFFECT`・定義前の `bindNode` の文言、lint の新しい warning 3 つ（`wcs/submit-without-prevent`・`wcs/route-bare-mustache`・`wcs/layout-slot-missing`）と、別名・`Object.assign`・`$on` の state を通したその場の変更（error）、`$on` の書き込みと `location` の `getter-untracked-read`、両方を割り当てた import map の `signals-dual-entry`。確かめる中で、同じ配列を書き戻しても `$postUpdate` しても一覧の行は追加・置き換えされない（新しい配列だけが行を合わせ直す — 設計どおり）ことが分かり、state の README を直した。ルートへ戻ったときの古い url での要求は 4.1.0 で消えていた（router-auth の e2e で押さえた）。サイズは core が 19,919 → 19,944 B、formats +260 B、diagnostics +321 B（PR の中で基準値を取り直した）。signals は文言を縮めても `.` +230 B・`./dom` +330 B（brotli）なので、size-limit を 3 / 6 kB から 3.1 / 6.2 kB に上げた（mountNode のときの前例に合わせた）。記録は docs/seam-apps.ja.md「残っていたもの（2026-10-14）」。サイトのチュートリアル（ステップ 8〜14）の読み込み順は 2026-10-14 に LP d6180d7 で直した。
- 準備: PR #460（merge commit 0094495c）で CHANGELOG を `[4.2.0] — 2026-10-17` に締め、CDN の固定 18 か所を 4.2.0 にした。
- main で `release`（minor、run 39006044502）。49 パッケージが npm の `latest` で 4.2.0、来歴証明も 49/49（`@wcstack/storage` だけ最初の照会で見えず、レジストリの反映待ちだった）、タグ `v4.2.0`、GitHub Release（`sri.json` 付き）、版を上げた commit は 2c8cde98。SRI は 44/44 が `sri.json`・タグの dist・jsDelivr で一致し、固定 URL（skill の分を含め 10 種）が 200。jsDelivr の state 4.2.0 に `currency`、router に `layout-slot-missing`、lint に `submit-without-prevent` と `currency`、signals のコアのチャンクに `UNTRACKED_EFFECT` が入っていることも確かめた。
- 公開後の作業（同日）:
  - PR #461（merge commit d720b975）: サイズと結合の基準値を 4.2.0 の dist で取り直した（数バイト。`core.min.js` は 19,944 B で残り 536 B）。CLAUDE.md / AGENTS.md の版・サイズと、SSR のスナップショットの規則（同じ major.minor だけ — 4.2 は 4.1 のものを捨てる）、拡張の 2.2.0（新しい規則と、error で報告する形が増えたので minor）。
  - VS Code 拡張 2.2.0: d720b975 で `npm run package` した vsix（vscode-wcs のテスト 1,256 件、`currency` と新しい code を含む）を Marketplace に公開した。タグ `vscode-wcs-v2.2.0`（d720b975）。
  - wcstack-skill: PR #40（merge commit 49c6a92）で版の印と CDN の固定を 4.2.0 にし、`leaveConfirm`・レイアウトの既定の slot・`match="prefix"`・日付の書式と `currency`（arity も）・getter の `$watch`・新しい lint と広げた検出・signals の 3 件を足した。4.1.0 の更新で「Since 4.0.4 the router warns」が版の一括置換で書き換わっていたのも戻した。タグ `v4.2.0`。
  - LP（c945adc）: 版の参照と「Shipped in」の v4.2.0 の一文、state / signals のページの版、llms の作り直し、チュートリアルのステップ 15 の `^4.2.0`、ステップ 16 の `wcstack@4.2.0` と integrity、sitemap の lastmod（ステップ 8〜14 は 2026-10-14）。本番で 13・14・16 のデモと jsDelivr の router 4.2.0 を Chromium で確かめた（9/9）。
- 残り: docs/seam-apps.ja.md の表に未着手は無い。npm の `next` は 4.0.0 のまま（著者の方針で動かさない）。

### 4.3.0 の公開（2026-10-18）

- 中身: 4.x の指針（[docs/v4-direction-2026-10.md](../v4-direction-2026-10.md)、2026-10-17 に著者が採択した「黙って壊れない」）の下での最初の minor。PR #463〜#478（2026-10-18 にマージ）:
  - 誤りの目録（#463）と、lint を 4.0 のランタイムに合わせる変更（#464 — 8 つの形を error に）。
  - router の囲むルート（#465）と、fetch / storage の警告（#466）。
  - `data-wcs-ignore`（#467）と、1 つの一覧の 2 つの位置の同じオブジェクト（#468、Fixes #365）。
  - 継ぎ目アプリ ssr-news（SSR × router × state）の発見の修正（#469〜#471・#475〜#477）と記録（#472・#478）。
  - 著者が 2026-10-18 に推奨どおり決めた 6 つ（指針の §5.1）の実装（#473〜#477）。リリースの workflow に、README の未リリースの印を外す段が加わった（#474）。
- 準備: PR #479（merge commit ac9499bd）で CHANGELOG を `[4.3.0] — 2026-10-18` に締め、CDN の固定 18 か所を 4.3.0 にした。印を外す段は、書き込まずに試してから走らせた（4.3.0 で問題 0、patch の版では止まる）。
- main で `release`（minor、run 39077407800）。
  - npm: 49 パッケージが `latest` で 4.3.0、来歴証明も 49/49（`@wcstack/media-query` の dist-tags だけ最初の照会で読めず、再照会で 4.3.0）。
  - タグ `v4.3.0` と GitHub Release（`sri.json` 付き）。版を上げたコミット f0fb286b は、7 つの README の 26 か所の印を外した（日本語は「4.3 から」に戻る）。npm の README に印は残っていない。
  - SRI 44/44（`sri.json`＝タグの dist＝jsDelivr）。文書の固定 URL 8 つがすべて 200。
  - jsDelivr の配布物に今回の変更（`resolveModule`・`data-wcs-ignore`・`[wcs/command-not-ready]`・`[wcs/fetch-auto-unsafe]`・`pendingPromise`・router の新しい報告・`[wcs/ssr-pending-timeout]`）がある。`@wcstack/server` 4.3.0 は `@wcstack/state` の `4.3.0` にちょうどで依存する。
- 公開後の作業（同日）:
  - PR #480（merge commit f2652f70）: サイズの基準値を 4.3.0 の dist で取り直した（`core.min.js` は 20,069 B で残り 411 B）。ssr の slack 256 B は、増えた分が基準に入ったので外した。CLAUDE.md / AGENTS.md の版・サイズと、SSR のスナップショットの規則も更新し、拡張を 2.3.0 にした。
  - VS Code 拡張 2.3.0: f2652f70 で `npm run package` した vsix（890 ファイル、vscode-wcs のテスト 1,264 件、4.3.0 の state を同梱）を Marketplace に公開した。タグ `vscode-wcs-v2.3.0`（f2652f70）。
  - wcstack-skill: PR #41（merge commit 9c74f68）で、版の印と CDN の固定を 4.3.0 にした。あわせて `data-wcs-ignore`・lint の重大度・ガードの囲むルート・`[wcs/base-href-missing]`・fetch の url の扱いと 2 つの警告・`[wcs/command-not-ready]`・SSR の変更を足した。タグ `v4.3.0`。
  - LP（1c08afd）:
    - 版の参照と、「Shipped in」の v4.3.0 の一文。state / signals のページの版。
    - チュートリアルのステップ 12 の lint の出力を、4.3.0 の実際の出力に直した。`wcs/input-nested-write` は 4.3 から error で、`wcs/storage-seed-clobber` は 4.1 から error なのに warning と書いてあった。
    - ステップ 15 の `^4.3.0`、ステップ 16 の `wcstack@4.3.0` と integrity（ショップとページの両方）。
    - llms の作り直しと、sitemap の lastmod。
    - 本番で 9/9。
- 残り:
  - ssr-news を examples/ に取り込み、e2e を付ける。
  - #24（古いクライアントが、初期化に失敗する前にサーバーの行を取り除く）。
  - npm の `next` は 4.0.0 のまま（著者の方針で動かさない）。

### 4.4.0 の公開（2026-10-18）

- 中身: 4.x の指針の下での 2 つ目の minor。PR #482〜#491（2026-10-18 にマージ）:
  - 4.3.0 の残り 2 件 — ssr-news を examples/ に取り込み e2e を付けた（#482）、版違いのクライアントはページを計画してからサーバーの行を外す（#483、#24）。
  - 外からの評価 7GUIs（誤りを 34 件わざと入れたもの）から: 外部 state（`src=`）へのスクリプトの規則（#484）、lint の規則 3 つと拡張 3 つ（#485）、diagnostics の警告 2 つ（#486）、著者の決定 2 つの実装（#487、指針の §5.2）、ページで定義した自作要素の `static wcBindable` の照合（#488）。
  - 外からの評価 確定申告の下書き（getter 96 本）から: getter が読むパスの検査（lint と diagnostics の `wcs/read-path-missing`）と、トップレベルの spread の誤報の修正（#489）、`wcs-schema` のスタック溢れと閉じた schema の修正（#490）、state の README の読む範囲の案内・書き戻しの規則・行の中の要素の初期化の順（#491）。
- 準備: PR #492（merge commit 65e59329）で CHANGELOG を `[4.4.0] — 2026-10-18` に締め、要約と **Upgrading** の節を書いた（lint が多く報告し一部は error になる — `src=` の state への規則と新しい規則で CI が落ちうる、spread のある state は少なく報告する、コンソールの警告が増える、`wcs-schema` が開いた schema を書く、SSR はサーバーとクライアントを同じ minor で）。CDN の固定 18 か所を 4.4.0 にした。印を外す段は書き込まずに試した（問題 0・8 ファイル・残り 0）。リリースの前に、main の state を作業ツリーの外でビルドして、サイズと結合のゲート・e2e 347 件を確かめた。
- main で `release`（minor、run 39113946327）。
  - npm: 49 パッケージが `latest` で 4.4.0、来歴証明も 49/49。
  - タグ `v4.4.0` と GitHub Release（`sri.json` 付き）。版を上げたコミット b3601c00 は、8 つの README の 26 か所の印を外した。npm の README に印は残っていない。
  - GitHub Release の本文の先頭に、CHANGELOG の要約と Upgrading の節を足した（本文は SRI と PR の一覧だけだったため）。
  - SRI 44/44（`sri.json`＝タグの dist＝jsDelivr）。文書の固定 URL 8 つがすべて 200（esm.run はリダイレクトの先で）。
  - jsDelivr の配布物に今回の変更（state と `wcstack` の `read-path-missing`、lint の `read-path-missing` と `path-dynamic-unknown`、typescript の worker と「ran out of stack」）がある。`@wcstack/server` 4.4.0 は `@wcstack/state` の `4.4.0` にちょうどで依存する。
- 公開後の作業（同日）:
  - PR #493（merge commit 2f2c9ee9）: サイズの基準値を 4.4.0 の dist で取り直した（`core.min.js` は 20,102 B で残り 378 B、diagnostics +780 B、ssr +121 B）。diagnostics の slack 768 B は外した。結合の基準は変わらない。CLAUDE.md / AGENTS.md を更新し、拡張を 2.4.0 にした。拡張の CHANGELOG は #484 で「2.3.0」の見出しが「Unreleased」に置き換わっていたので戻した。
  - VS Code 拡張 2.4.0: 2f2c9ee9 で `npm run package` した vsix（890 ファイル、4.4.0 の state を同梱、新しい規則を含むことを確かめた）を Marketplace に公開した（反映を `vsce show` で確認）。タグ `vscode-wcs-v2.4.0`（2f2c9ee9）。
  - wcstack-skill: PR #42（merge commit a0c2d82）で、版の印と CDN の固定を 4.4.0 にした。あわせて lint の 4.4 の規則と `src=` の state、spread と `stateSchema`、`wcs-schema` の JS と spread の型付け、実行時の新しい警告、`$postUpdate` の `*`、書き戻しの規則、行の中の自作要素の初期化の順を足した。タグ `v4.4.0`。
  - LP（3030317）:
    - 版の参照と、「Shipped in」の v4.4.0 の一文（lint を上げると CI が落ちうることと、リリースノートへのリンク）。state / signals のページの版。
    - state のページのフィルタが 4.1 のままだった: 48 個、`currency(code,loc?)`、日付のスタイル、v4.2.0 の注記。
    - チュートリアルのステップ 07: `currency` は 4.2 から組み込みのフィルタなので、「存在しないフィルタ」の例を `money` にした（lint とコンソールの出力は 4.4.0 で取り直した）。48 個。
    - ステップ 12: `@typedef` の打ち間違いで、4.4 の `wcs/read-path-missing` が検索の getter にも出る。
    - ステップ 15 の `^4.4.0`、ステップ 16 の `wcstack@4.4.0` と integrity（ショップとページの両方）とリリースへのリンク。
    - llms の作り直しと、sitemap の lastmod。
    - 本番で 9/9。
- 残り:
  - 長期サポート版は保留（著者の判断）。
  - npm の `next` は 4.0.0 のまま（著者の方針で動かさない）。

### 4.5.0 の公開（2026-10-20）

- 中身: 4.x の指針の下での 3 つ目の minor。継ぎ目アプリ `state-field-report`（デバイス系の I/O × 権限、docs/seam-apps.md）から。PR #495〜#500（2026-10-20 にマージ）:
  - camera: 切断で `active` / `recording` を知らせる、録画中に外れたら撮った分をクリップにして渡す（著者の決定）、`mime-type` が無くても型の付いたクリップ、CSP の下でのプレビューのスタイル、keep-alive なしの録画中の suspend の警告（#495）。
  - 切断は変える state の出力をすべて知らせる — 13 パッケージにあった無言のリセットと捨てた完了を、横断の契約にした（timing-and-firing-contract §22、著者の決定、#496）。
  - このページで使えない機能（安全でない origin・Permissions-Policy）は、見張り役も取りに行く側も `unsupported`、`errorInfo` は理由付きの `capability-missing`（著者の決定、#497）。
  - 黙って拒んでいた upload / fetch / notify の警告、storage の JSON が保てない値、聞き取り中の読み上げ（#498）。lint の `map` で作る行と `wcs/handle-bound-as-value`（#499）。記録（#500）。
  - `@wcstack/state` のソースは変えていない。
- 準備: PR #501（merge commit 79bc95d2）で CHANGELOG を `[4.5.0] — 2026-10-20` に締め、要約と **Upgrading** の節を書いた（切断が出すイベント、切断で残る録画、`granted` / `denied` が `unsupported` になる場合、recorder の型、新しいコンソールの警告、lint、SSR は同じ minor で）。文書の固定版 18 か所を 4.5.0 にした。
- main で `release`（minor、run 39289068647）。**部分リリースになった**:
  - npm への公開までは通った（49 パッケージが `latest` で 4.5.0、来歴証明 49/49）。その後の「Tag and push release」で、版を上げたコミットの main への push が `remote: fatal error in commit_refs`（GitHub 側のエラー）で拒まれ、タグも GitHub Release も作られなかった。コミットは runner にしか無かった。
  - 戻し方（著者の了承を得て）: workflow と同じ手順を 79bc95d2 から手元でたどった（各パッケージの `npm version 4.5.0`、`align-internal-dep-ranges`、`unreleased-marks --strip 4.5.0`、再ビルド、組み込みタグの目録、lint と typescript の道具、server と testing の lock の同期）。そのうえで、registry から落とした 49 本の tarball の全 460 ファイルと突き合わせた。JavaScript の束・README・package.json は一致し、source map と state の分割のチャンク名（手元のパスとハッシュ）だけが違ったので、dist は tarball のファイルそのものにした。npm に出ない `dist/core.min.js` だけは手元のビルドで、サイズの検査は通る。これを c72e28a0「chore: bump all packages to v4.5.0」として main に push し、タグ `v4.5.0` を付け、GitHub Release を `sri.json` 付きで作った（本文は workflow と同じ SRI と PR の一覧に、要約・Upgrading・手で作った経緯を足した）。
  - 罠: 手元の npm は公開から日の浅い版を取らない設定なので、`npm pack <pkg>@4.5.0` は何も取らない。設定は触らず、`https://registry.npmjs.org/<name>/-/<base>-4.5.0.tgz` を curl で取った。
  - SRI 44/44（`sri.json`＝タグの dist＝jsDelivr。公開直後の 1 回目は network だけ jsDelivr が 404、取り直して一致）。文書の固定 URL 7 つがすべて 200。npm の README に印は残っていない（16 ファイルの印は版を上げたコミットで外した）。`@wcstack/server` 4.5.0 は `@wcstack/state` の 4.5.0 にちょうどで依存する。
  - jsDelivr の配布物に今回の変更（camera の `camera-keep-alive-missing`、storage の `storage-unserializable`、speech の `speech-echo`、upload / fetch / notification の拒否の警告、permission のポリシーと安全なコンテキストの判定、geolocation の `capability-missing`、websocket の切断の `connected-changed`、lint の `handle-bound-as-value`）がある。
- 公開後の作業（同日）:
  - PR #502（merge commit fe72408d）: サイズの基準値を 4.5.0 の dist で取り直した（state のソースは変えていないので、版の文字列だけ — devtools と ssr が +1 B、`core.min.js` は 20,102 B のまま）。CLAUDE.md / AGENTS.md の版と数値、拡張を 2.5.0 に。
  - VS Code 拡張 2.5.0: fe72408d で `npm run package` した vsix（890 ファイル、4.5.0 の state を同梱、テスト 1,304 件）を Marketplace に公開した（反映は publish から十数分遅れ、gallery の照会 API で 2.5.0 を確認）。注釈付きのタグ `vscode-wcs-v2.5.0`（最初に軽量タグで付けてしまい、前回にそろえて付け直した）。
  - wcstack-skill: PR #43（merge commit c3c8480）で、版の印と CDN の固定を 4.5.0 にした。あわせて切断が出すイベント、使えない機能の `unsupported`、拒んだコマンドの警告、upload の `files` の使い切りと束縛の順、recorder の型と `mimeType#init=element`、keep-alive、`type="session"` の下書きと Blob、`wcs/handle-bound-as-value`、`map` で作る行を書いた。注釈付きのタグ `v4.5.0`。
  - LP（61bf612）:
    - 版の参照と、「Shipped in」の v4.5.0 の一文（上げるとイベントとコンソールの警告が増えうることと、リリースノートへのリンク）。state / signals のページの版。
    - ステップ 15 の `^4.5.0`、ステップ 16 の `wcstack@4.5.0` と integrity（ショップとページの両方）とリリースへのリンク。`wcstack/auto` は 73.0 KB gzip で「about 70 KB」のまま。
    - ステップ 07・12: それぞれの「わざと壊す」変更を 4.5.0 の lint で取り直した — 出力は変わらない。
    - llms の作り直しと、sitemap の lastmod。
    - 本番で 9/9。
- 残り:
  - `state-field-report` を examples/ へ取り込む（e2e には `channel: "chromium"` の Playwright の project が要る）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.6.0 の公開（2026-10-24）

- 中身: 4.x の指針の下での 4 つ目の minor。継ぎ目アプリ `fw-inventory`（フレームワークの中の `wcs-*` — React 19 と Vue 3 から `@wc-bindable` のアダプター越しに I/O ノードを使う、docs/seam-apps.md）から。PR #505〜#509（2026-10-21・24 にマージ）:
  - storage の `storage-key` / `storageKey`（React と Vue は `key` を取る。著者の決定）と key の無い操作の警告、url より先に来たファイルを url が来たら送る upload（著者の決定）、worker / broadcast の `[wcs/post-uncloneable]`、全 I/O ノードの `[wcs/input-as-attribute]`、fetch の補助タグのクラスの書き出しと `[wcs/fetch-helper-undefined]`（#505）。
  - どの `./auto` にも `dist/auto.d.ts`、`exports["./auto"]` は `{ types, import }`（著者の決定。JSX の宣言は記録だけ、#506）。lint は読まなかったファイルを `not read:` / `nothing to check:` で挙げる（#507）。文書と websocket-chat の例（#508）、examples/fw-inventory と e2e（Vite のビルドを e2e.yml に、#509）。
  - アダプター側の発見は wc-bindable-protocol#42 に提案した。`@wcstack/state` のソースは変えていない（`./auto` の型だけ）。
- 準備: PR #510（merge commit 87615378）で CHANGELOG を `[4.6.0] — 2026-10-24` に締め、要約と **Upgrading** の節を書いた（url より先のファイルを送るようになった upload、新しいコンソールの警告、lint の注、`./auto` の export がオブジェクトになったこと、SSR は同じ minor で）。文書の固定版 18 か所を 4.6.0 にした。README の印の剥がしは事前に試した（22 ファイル・42 行）。
- main で `release`（minor、run 40033140631）。成功した: 版を上げたコミット e38e6d7b、タグ `v4.6.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約と Upgrading を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。ただし `wcstack` だけ、公開（22:57 UTC）から registry に現れるまで約 15 分かかった（ほかは約 1 分）。npm の「処理中」の非同期の受け付けで、公開し直さずに待った。
  - SRI 44/44（1 回目は storage が jsDelivr の 502、wcstack が反映前の 404。取り直して一致）。文書の固定 URL（18 か所・8 本）がすべて 200。npm の README に印は残っていない。`@wcstack/server` 4.6.0 は `@wcstack/state` の 4.6.0 にちょうどで依存する。`wcstack/auto` 4.6.0 は 73.8 KB gzip、integrity は `sha384-0TjjA01DK4f0Mifl/Kf93JLUD/QM+koQyVquDIMwwTLmmW9Mh4oGGOQDSKI0sQyI`。
  - 配布物に今回の変更（storage の `storage-key`、worker / broadcast の `post-uncloneable`、upload ほかの `input-as-attribute`、44 個の `auto.d.ts`、lint の `not read:`、タグの目録の `storageKey`）がある。
- 公開後の作業（同日）:
  - PR #511（merge commit b3142f9c）: サイズの基準値を 4.6.0 の dist で取り直した（版の文字列だけ — `index.esm.js` と `auto.min.js` が +1 B、ssr が −1 B、`core.min.js` は 20,102 B のまま）。CLAUDE.md / AGENTS.md の版と数値、拡張を 2.6.0 に。
  - VS Code 拡張 2.6.0: b3142f9c で `npm run package` した vsix（890 ファイル、4.6.0 の state を同梱、テスト 1,309 件）。最初の公開は Marketplace の PAT の期限切れで止まった（`VSCE_PAT` も手元に保存した資格情報も同じ PAT）。著者が PAT を作り直し（Organization は All accessible organizations、スコープは Marketplace の Manage）、`vsce verify-pat` が通ってから同じ vsix を公開した（Marketplace の照会 API に 2.6.0 が出たのは公開から約 6 分後）。注釈付きのタグ `vscode-wcs-v2.6.0`（b3142f9c）。**global PAT は Azure DevOps で 2026-12-01 に廃止される**ので、その前に Microsoft Entra ID による公開（`vsce publish --azure-credential`）へ移る。
  - wcstack-skill: PR #44（merge commit bd90502）で、§5 の lint の門が覆う範囲、§6 のフレームワークの規則（深い写し、`event` の出力は要素で、要素を持つ ref と Vue の静的な ref、`trigger` でなく命令、`storage-key`、props の順、他のタブへの追随、付け直し、JSX のコロンのイベント、`/auto` の型、Vite の proxy）、失敗の表の 5 行、catalog を書き、版の印と CDN の固定を 4.6.0 にした。注釈付きのタグ `v4.6.0`。
  - LP（03eeace）:
    - 版の参照と、「Shipped in」の v4.6.0 の一文（上げるとコンソールの警告が増えうることと、リリースノートへのリンク）。state / signals のページの版。
    - ステップ 15 の `^4.6.0`、ステップ 16 の `wcstack@4.6.0` と integrity とリリースへのリンク。`wcstack/auto` は 73.8 KB gzip で「about 70 KB」のまま。
    - ステップ 07・12: それぞれの「わざと壊す」変更を 4.6.0 の lint で取り直した — 8 つの出力は一字一句変わらない。
    - llms の作り直しと、sitemap の lastmod。
    - 本番で 9/9。
- 残り:
  - 拡張の公開を、2026-12-01（global PAT の廃止）より前に Microsoft Entra ID の方法へ移す。
  - examples/fw-inventory の依存を `^4.6.0` にして lock を更新する（手元の npm は公開から 1 日たたない版を取らない設定）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.6.1 の公開（2026-10-24）

- 中身: patch。TypeScript 7.1 の content mapper の調査から。`npm i -D typescript` で入るのは TypeScript 7 になったが、7 には JavaScript のコンパイラ API が無い（`typescript` が公開するのは版だけで、`exports` に `./lib/tsc` も無い）。それなのに `@wcstack/typescript` の peer は `>=5.0` で 7 を受け入れていた。`wcs-tsc` は「typescript が要る: `npm i -D typescript`」と言い（入れ直すとまた 7 が入る）、`wcs-schema` は読み込みの時点で `TypeError` で落ちた。PR #514（merge commit 47e4e821）:
  - peer を `typescript >=5.0 <7` にした。`wcs-tsc`・`wcs-schema`・`loadStateFile` は版を名指しし、`npm i -D typescript@6` と言って exit 2。判定は `src/typescriptSupport.ts` にまとめた。
  - `DEFAULT_COMPILER_OPTIONS` は enum を `?.` で読む（TS 7 の下でもモジュールが読み込める）。README と docs/typescript.md のインストールの行は `typescript@6`。
  - ほかのパッケージは版だけ。content mapper そのもの（TS 7.1 の `tsc` が `.html` の `<wcs-state>` を検査する）は scratchpad で試作した。examples の 33 ページで `wcs-tsc`（TS 5.9）と診断 23 件が一致したが、パッケージには入れていない。
- 準備: PR #515（merge commit e0eabd29）で CHANGELOG を `[4.6.1] — 2026-10-24` として締め、要約と Upgrading（TS 7 のプロジェクトでは、install の時点で npm が peer の不一致を報告する）を書いた。文書の固定版 18 か所を 4.6.1 にした。
- main で `patch`（run 40045737516）。成功した: 版を上げたコミット ff8e5258、タグ `v4.6.1`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49（初回ですべてそろった）。SRI 44/44。文書の固定 URL 8 本がすべて 200。npm の README に印は残っていない。`@wcstack/server` 4.6.1 は `@wcstack/state` の 4.6.1 にちょうどで依存する。`@wcstack/typescript` 4.6.1 の peer は `>=5.0 <7`。`wcstack/auto` 4.6.1 は 73.8 KB gzip（4.6.0 と同じ大きさ）、integrity は `sha384-C9/GHL+ARs367PIKAIE2C3xVETLlQoAhvFZQtVXp2hV1WoJ9T6956yfBIHMZbj2m`。
  - 公開された tarball でも確かめた。TS 7.0.2 のプロジェクトでは npm が `ERESOLVE` を出し、`--force` で入れると 2 つのコマンドが版を名指しして exit 2。TS 6.0.3 では、`wcs-tsc` が型エラーを HTML の位置で報告し、`wcs-schema emit` が manifest を書く。
- 公開後の作業（同日）:
  - PR #516（merge commit 4fef6756）: サイズの基準値を 4.6.1 の dist で取り直した（版の文字列だけ — devtools と ssr が −1 B、`core.min.js` は 20,102 B のまま）。結合の基準値は変わらない。CLAUDE.md / AGENTS.md の版も直した。
  - VS Code 拡張は 2.6.0 のまま。4.6.1 は拡張が同梱するものを変えていないので、vsix は出していない。
  - wcstack-skill: PR #45（merge commit 7a178dc）で、§5 の `wcs-schema` / `wcs-tsc` の行に「TypeScript 5 か 6・`typescript@6` を入れる」と書き、版の印と CDN の固定を 4.6.1 にした（6 本とも 200）。注釈付きのタグ `v4.6.1`。
  - LP（2447ecb・bd221d8）:
    - 版の参照、「Shipped in」の v4.6.1 の一文、state / signals のページの版。
    - ステップ 15 の `^4.6.1`、ステップ 16 の `wcstack@4.6.1` と integrity とリリースへのリンク。llms の作り直し。sitemap の lastmod は既に 2026-10-24 だった。
    - 最初の commit がトップの v4.6.0 の一文とそのリンクまで v4.6.1 に置き換えていたので、bd221d8 で戻した。
    - lint は変えていないので、ステップ 07・12 の出力は取り直していない。
    - 手元で Chromium 7/7（ステップ 16 の integrity 付きの束で `wcs-state` が定義される）。本番の各ページに 4.6.0 の参照は残っていない。
- 残り:
  - content mapper を `@wcstack/typescript` に実験的に入れるか（著者の判断。TS 7.1 の stable を待つ案）。
  - 調査で見つけたもの（未修正）: `wcs-tsc` の設定の監査が、`include: ["src"]` のようなディレクトリだけの指定を「HTML を含まない」と誤って警告する。getter の中の `this.items[0].nmae` を `wcs-tsc` が見逃す（TS 5.9 でも 7.1 の試作でも同じ。メソッドの中なら報告する）。
  - 4.6.0 からの持ち越し: 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。examples/fw-inventory の依存を `^4.6.0` 以上にして lock を更新する。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.6.2 の公開（2026-10-24）

- 中身: patch。4.6.1 と同じ content mapper の調査で見つけた `wcs-tsc` の不具合 2 件と、TypeScript 7 への対応の設計。PR #518（merge commit 074398e1）:
  - getter の本体を検査する（`wcs-tsc` と VS Code 拡張）。`defineState` は T をオブジェクトから推論し、戻り値の型注釈の無い getter の型は本体から推論される。本体が `this` を読むとその推論が T に戻ってくるので、TypeScript（5.9 も 7.1 も）はその getter の `this` を `any` のままにする。最小の `f<T>(x: T & ThisType<T>)` でも再現する。
    - その結果、`get first() { return this.items[0].nmae; }` は報告されず、strict では getter の中のコールバックが TS7006、`this.$getAll<number>()` が TS2347 の偽陽性になっていた。
    - 制約の型を変えても、`NoInfer` でも、`_WcsThis` を削っても直らない。戻り値の型を注釈すれば直る。
    - そこで言語プラグインが、state の直下の getter のうち `this` を読むものの `)` の後ろに `: any` を挟む（`getterAnnotations.ts`、acorn。挟んだテキストに対応は無い）。両モードとも `VirtualCodeBuilder` で組む。
    - examples の 33 ページでは 23 件が 25 件になった。増えたのは router-spa の `routeParams: {}` / `query: {}` を読む getter で、メソッドなら前から報告される種類。CHANGELOG の Upgrading に書いた。
  - `include: ["src"]` を「HTML を含まない」と誤って警告していたのを直した（`includeCoversHtml`。tsc はディレクトリを `src/**/*` と読む）。
  - docs/typescript-content-mapper.md（日英）: TypeScript 7 の下で `<wcs-state>` を content mapper で検査する設計。プロトコル、試作で測ったこと（この修正込みで examples の 25 件が一致、TS18073、LSP の `runExternalCode`、CDN の import を supplemental の宣言で `any` に）、設計、エディタでの拡張との重なり、`wcs-schema` の別の移植、著者が決めること。未実装。
- 準備: PR #519（merge commit b36f6e18）で CHANGELOG を `[4.6.2] — 2026-10-24` として締め、固定版 18 か所を 4.6.2 にした。
- main で `patch`（run 40062903397）。成功した: 版を上げたコミット 595ae64b、タグ `v4.6.2`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。ただし `wcstack` だけ、公開（04:57 UTC）から registry に現れるまで約 10 分かかった（4.6.0 と同じ。公開し直さずに待った）。SRI 44/44（1 回目は storage が jsDelivr の 502。取り直して一致）。文書の固定 URL 8 本がすべて 200。`@wcstack/typescript` 4.6.2 の peer は `>=5.0 <7`。`wcstack/auto` 4.6.2 の integrity は `sha384-XkPudkLILZ2r27xNWb1Zex/AuqgRZGUBp52c8k9GPB16q86k2y/GkCnhDqv2VG2+`。
  - 公開された tarball で確かめた。strict の TS 6.0.3 のプロジェクトで、getter の typo を `getter.html(4,38)` で報告し、getter のコールバックに TS7006 は出ない。`include: ["src"]` の警告も出ない。
- 公開後の作業（同日）:
  - PR #520（merge commit 47d1e38a）: サイズの基準値を 4.6.2 の dist で取り直した（版の文字列だけ — ssr が +2 B、`core.min.js` は 20,102 B のまま）。結合の基準値は変わらない。CLAUDE.md / AGENTS.md の版と、拡張を 2.6.1 に。
  - VS Code 拡張 2.6.1: 47d1e38a で `npm run package` した vsix（890 ファイル、テスト 1,314 件、server に getter の注釈が入っている）を公開した。PAT は事前に `vsce verify-pat` で確かめた。Marketplace の照会 API に 2.6.1 が出たのは 05:21 UTC。注釈付きのタグ `vscode-wcs-v2.6.1`。
  - wcstack-skill: PR #46（merge commit 9006dfd）で、§5 の `wcs-tsc` の行に「4.6.2 から getter の本体も検査する（拡張 2.6.1 も同じ）」と書き、版の印と CDN の固定を 4.6.2 にした（6 本とも 200）。「since 4.6.1 npm refuses」は始まった版なので残した。注釈付きのタグ `v4.6.2`。
  - LP（8c73f51）:
    - トップは、pill と「Shipped in」の見出しだけを 4.6.2 にし、v4.6.1 の一文の後に v4.6.2 の一文を足した（4.6.1 のときの一括置換の罠を避けた）。
    - state / signals のページの版、ステップ 15 の `^4.6.2`、ステップ 16 の `wcstack@4.6.2` と integrity とリリースへのリンク、llms の作り直し。
    - 手元で Chromium 7/7。本番に残る 4.6.1 は、トップの v4.6.1 の一文（日英）と skill の「since 4.6.1」だけ。
- 残り:
  - content mapper の実装（著者の判断。docs/typescript-content-mapper.md §8）。
  - 4.6.0 からの持ち越し: 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。examples/fw-inventory の依存を更新する。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.7.0 の公開（2026-10-25）

- 中身: minor。docs/v4-direction-2026-10.md の下での 5 回目の minor で、§3.2 の最後の継ぎ目 — 本番の形 — の継ぎ目アプリ `prod-booking`（docs/seam-apps.md）から。作者の決定 5 件は v4-direction §5.5。PR #525〜#531（番号順に積み、番号順にマージ）:
  - #525 router: ページが求める読み直し（`location.reload()`・`history.go(0)`・`navigation.reload()`）を intercept しない（`navigationType === "reload"` をブラウザに任せる）。`<wcs-head>` は変わらない `<head>` の要素を入れ直さない（スタイルシートの取り直しと、WebKit の遷移ごとの `base-uri` 違反が消えた）。module のスクリプトの無い `<wcs-guard-handler>` はルートを閉じる（読み込めなかったハンドラと同じく guard のパスへ。`guard` 属性の無いルートも — 既存の「ハンドラはそれ自体で guard を有効にする」と一貫させた）。
  - #526 autoloader: どの名前空間にも属さないカスタム要素で走査を止めない（以前は最初の走査で投げると MutationObserver も張らず、ページの部品が 1 つも読まれなかった）。
  - #527 state: エンジンが報告するエラーをすべて `reportError()` で出す（`parser/raiseError.ts` の `report()`。happy-dom・Node では従来どおり `console.error`）。別のエンジンのコピーのアドオンを `installFeatures` が `[wcs/feature-foreign]` で拒む（どの add-on も自分のビルドの `hooks` を持ち、core が比べる。formats → `hooks.ts` の結合を記録し直した）。`core.min.js` は 20,102 → 20,163 B。
  - #528 formats: 日付の 5 つ（`date`・`time`・`datetime`・`ymd`・`hms`）は値が無いとき素通し。
  - #529 lint: `wcs/state-src-unread`（info、新規。読めない `<wcs-state src>`）と、`(x ?? []).map(…)`・`null` を種にしたリストの行の形。CI で lint のスモークテストの 2 件が「info 0 件」を完全一致で期待して落ちた — 手元では、まとめたコマンドの終了コードだけを見て通ったと誤認していた。期待を直して取り込んだ。
  - #530 docs と `scripts/generate-sri.mjs`: `sri.json` に `@wcstack/state` の `dist/split` のすべてのファイル、リリースノートに import map の `integrity` のブロック。csp.md / sri.md のブラウザ対応（Firefox の import map の integrity は 138、外部スクリプトの CSP ハッシュは 115、Safari も。Trusted Types は Safari 26 と Firefox）、部品自身の `shadowRoot.innerHTML` が Trusted Types の sink であること、自前配信（sri.md §7）、README 4 つ。
  - #531 記録: seam-apps（日英）、v4-direction §5.5、誤りの目録（108 項目）。
- 準備: PR #532（merge commit e3ad8ba8）で CHANGELOG を `[4.7.0] — 2026-10-25` として締め（要約と Upgrading 4 項目）、固定版 18 か所を 4.7.0 にした。印の除去は 8 README・16 行の見込み（ほかの版の印は無し）。
- main で `minor`（run 40143918670）。成功した: 版を上げたコミット cf3280ce、タグ `v4.7.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。**分割エントリのダイジェスト 22/22**（今回から `sri.json` に載る。jsDelivr が返すファイルと照合）。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。`@wcstack/server` の依存は `@wcstack/state` 4.7.0。公開物に `feature-foreign`・`state-src-unread`・読み直しの扱いが入り、autoloader の `No matching namespace` は消えた。`wcstack/auto` 4.7.0 の integrity は `sha384-xJE52u8ewAT7VeLCXj5a4Yg9dhGMDaH7i+zpsJR+D8b0TJeNzJBPPh9AqzlNxDU3`。
- 公開後の作業（同日）:
  - PR #533（merge commit f2d4012c）: サイズの基準値を 4.7.0 の dist で取り直した（`core.min.js` 20,163 B、残り 317 B。どの add-on も数 B 増 — 自分のビルドの `hooks` を持つため）。結合の基準値は変わらない。CLAUDE.md / AGENTS.md の版と数字、拡張を 2.7.0 に。
  - VS Code 拡張 2.7.0: f2d4012c で `npm run package` した vsix（890 ファイル、テスト 1,320 件）。作る途中で、未追跡の `packages/vscode-wcs/dist` に TypeScript 7.1 のブランチのビルドの残り（`content-mapper.cjs`）が入っていて 891 ファイルになっていた — 前の版の vsix と一覧を突き合わせて見つけ、外した。publish は著者が実行した（Marketplace 00:56 UTC）。Marketplace から取った vsix は手元のものと SHA-256 が一致。注釈付きのタグ `vscode-wcs-v2.7.0`（f2d4012c）。
  - wcstack-skill: PR #47（merge commit a682b58）で、`/core` の filter の一覧の誤り（算術・変換・既定値は formats）、add-on の名前に `native-commands`、`[wcs/feature-foreign]`、分割のダイジェストは `sri.json` から、ブラウザ対応、日付の素通し、ガード・読み直し・`basename`・autoloader、配備をまたぐ保存値、`wcs/state-src-unread`、`reportError()` を追随し、版の印と CDN の固定を 4.7.0 にした（6 本とも 200）。「Since 4.6.2 it checks getter bodies」は始まった版なので残した。注釈付きのタグ `v4.7.0`。
  - LP（7ddb32f）: トップの pill と「Shipped in」の見出しを 4.7.0 にし、v4.6.2 の一文の後に v4.7.0 の一文（日英）を足した。state / signals のページの版と分割の URL、ステップ 15 の `^4.7.0`、ステップ 16 の `wcstack@4.7.0` と integrity とリリースへのリンク、llms の作り直し。手元で Chromium 7/7、ステップ 07 / 12 の lint の出力は 4.7.0 の lint で 8 つとも不変。
  - examples への取り込み: PR #534（merge commit c51b590d）。`examples/prod-booking/` に v1（公開版 4.6.2、npm の別名）と v2（`WCS_LOCAL=1` の dist）を並べ、6 つのプロファイル。spec 11 件、`@browsers` の 2 件は新しい `firefox` の project でも走る（e2e.yml が firefox を入れる）。CI の e2e で 384 件が通過。取り込みで、その場の置き換えが拒まれるのは開いたタブが 4.7 以降のときだけ（4.6 の core に検査が無い）と分かり、記録した。
- 残り:
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す（4.6.0 からの持ち越し）。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.8.0 の公開（2026-10-26）

- 中身: minor。docs/v4-direction-2026-10.md の下での 6 回目の minor で、その 2 巡目（§3.2）の最初の継ぎ目アプリ `shift-desk` — シフトの間開いたままのサポート窓口の画面 — から（docs/seam-apps.md）。作者の決定 5 件は v4-direction §5.7。リリースの単位は「1 本で minor 1 回、そろったらすぐ出す」（§5.6 の 2、著者が推奨の「2 週間に 1 回」を退けた）。PR #536〜#543（番号順にマージ。CHANGELOG の `[Unreleased]` と `WebSocketCore` の `_onOpen` の衝突は両方を残して解いた）:
  - #536 方針: 2 巡目の候補と順、止める目安、1 本につき変える軸は 1 つ、core の予算（残り 317 B は後付けに置く）、§5.6。
  - #537 router: `<wcs-head>` の束ねた子のクローンを子ごとに 1 つ持ち、入れ直す。遷移のたびに新しいクローンを binder に渡していて、binder に解く口が無い（binder の設計書 §6-2 の未解決）ので、束ねた `<title>` で遷移ごとに 2 ノード残っていた。core は 0 B。
  - #538 I/O ノード（17 パッケージ）: 接続時の仕事は 1 つのマイクロタスクで、そのときの入力で決める（timing-and-firing-contract §23）。router が入れ直すルートの同じノードは、state が次のルートの入力を書く前に接続する — ルートの `<wcs-ws>` は前のチケットのチャットへつないでから閉じていた。最初の接続で結果を同じタスクで使う storage・broadcast・worker はその場のまま。明示のコマンドは判断を引き取る（停止は止めたまま、`pause()` は開始してから一時停止）。棚卸しとパッケージごとの実装は、サブエージェント 3 人で並行。
  - #539 lint: getter の `@returns` と JSDoc の交差型を読む。既定引数が呼び出しのメソッドを見失わない。アプリの誤報 10 件と examples/prod-booking の 5 件が消えた。
  - #540 `stale-after`（`<wcs-sse>` / `<wcs-ws>`、任意）と、`<wcs-ws>` の back/forward cache（persisted の `pagehide` で閉じてその場で知らせ、`pageshow` でつなぎ直す — `WebSocketCore.suspend()`）。sse の README の追いつきの作法（イベントごとに開き直していた）、諦めたストリームの見分け方（`errorInfo`）、URL のトークン。
  - #541 文書: docs/long-lived-pages.md（日英、新規）、存在しない `debounce` フィルタの例（notification・speech・I/O ノードの手引き）、idle の例。
  - #542 `[wcs/command-not-ready]` は不調 1 回につき 1 回、許可なしの `<wcs-idle>` の `start()` も警告（分離した作業ツリーのサブエージェント）。
  - #543 記録: seam-apps（日英）、v4-direction §5.7、誤りの目録（108 → 119 項目）。
- リリースの前: CI は PR でしか走らないので、衝突を解いた後の main の組み合わせを手元で確かめた — 全パッケージを src からビルドして e2e 384/384。`@wcstack/typescript` のビルドの rollup が出力の後に終わらず（CPU 0 のまま）、PID で止めた。この環境だけの症状で、CI の Linux では同じビルドが通る。
- 準備: PR #544（merge commit 4c82f23c）で CHANGELOG を `[4.8.0] — 2026-10-26` として締め（要約と Upgrading 3 項目）、固定版 18 か所を 4.8.0 にした。印の除去は 42 README・70 行の見込み（ほかの版の印は無し）。
- main で `minor`（run 40300636847）。成功した: 版を上げたコミット 08dbe832、タグ `v4.8.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed・Documentation を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。`@wcstack/server` の依存は `@wcstack/state` 4.8.0。公開物に `stale-after`・`pagehide`・idle の警告が入っている。`wcstack/auto` 4.8.0 の integrity は `sha384-luQNsFQ18iKvnjSBUHt/kYkc5VZk2c2WwfORG5JdTrWQDtS1JyntOHntZppHWyQn`。
- 公開後の作業（同日）:
  - PR #545（merge commit e10619a6）: サイズの基準値を 4.8.0 の dist で取り直した（state の src は 4.7.0 から変わっていない。devtools が版の文字列で 1 B、`core.min.js` は 20,163 B のまま、残り 317 B — 2 巡目の core の予算は使っていない）。結合の基準値は変わらない。CLAUDE.md / AGENTS.md の版、拡張を 2.8.0 に。
  - VS Code 拡張 2.8.0: e10619a6 から、リポジトリの隣の作業ツリーで `npm run package` した vsix（890 ファイル — 2.7.0 と一覧が同じ、テスト 1,323 件）。scratchpad の下では作業ツリーのファイル名が長すぎて作れなかった。publish は著者が実行した。Marketplace から取った vsix は手元のものと SHA-256 が一致（`5014efb4…`）。注釈付きのタグ `vscode-wcs-v2.8.0`（e10619a6）。
  - wcstack-skill: PR #48（merge commit 0578e98）で、接続時の判断のマイクロタスク、`stale-after`、`<wcs-ws>` と bfcache、不調 1 回につき 1 回、開いたままのページ、SSE の追いつきと諦めたストリーム、idle の `active`、失敗の一覧の 3 行（`debounce` フィルタ・`$connectedCallback` だけの取り直し・刻みで時間）を追随し、版の印と CDN の固定を 4.8.0 にした。注釈付きのタグ `v4.8.0`。
  - examples への取り込み: PR #546。`examples/shift-desk/`（自分の `server.js` と `ws`、`WCS_LOCAL=1`）。4.8.0 で要らなくなった回避策 5 つ（接続の見張り、チャットの開閉、静的な `<title>`、`readyState === 2`、idle の `active`）を外した。spec 12 件（ポート 5700 + 10 × index）、bfcache の試験はフル版の Chromium を試験の中で起動する。取り込みで見つかったもの: docs/ の未リリースの印はリリースで確かめられも外されもしない（`scripts/unreleased-marks.mjs` は README だけを読む）— framework-adapter-integration に 4.6 の印が 4.6.0 から残っていた。PR の中で外した。手引きの起き上がりの処理に、スリープ中に期限が来たタイマーは古いトークンで動くことを足した。
- 残り:
  - LP の追随（今回は頼まれていない）。
  - `scripts/unreleased-marks.mjs` を docs/ に広げるか（文書の中で印そのものを説明する文 — seam-apps・v4-direction — を除く工夫が要る）。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.9.0 の公開（2026-10-28）

- 中身: minor。docs/v4-direction-2026-10.md の下での 7 回目の minor で、その 2 巡目（§3.2）の 2 本目の継ぎ目アプリ `family-ledger` — 2 人で使う家計簿 — から（docs/seam-apps.md）。この回は継ぎ目ではなく作者を変えた: AI の作成スキル（v4.8.0）だけを入口にする、別のモデル（Sonnet 5.5）の初めての作者を、リポジトリと関係のないディレクトリの入れ子の `claude -p` で動かした（サブエージェントにはリポジトリのパスと CLAUDE.md が見える）。作者は lint を自分から回し、わざとした間違い 26 件のうち 6 件は何も知らせなかった。作者の決定 4 件は v4-direction §5.8。
  - #548 router: `leaveConfirm` が真偽値を受ける（`true` は英語の既定の文言、`false` は聞かない）。真偽値が文言になり、遷移のたびに `confirm("false")` が出ていた。
  - #549 state の診断: `$on` の `this` を宣言のときに（`[wcs/on-handler-this]`）、ルートが 2 つの `<wcs-state>` の両方を名指す（`[wcs/second-root]` — 状態が先にそろった方がルートを取り、文書で先の本物が拒まれていた）、日付だけの文字列には `new Date(y, m - 1, d)` と言う。core は 0 B、diagnostics +563 B（リリースまで slack 512 B）。
  - #550 fetch の文書: `value` は新しい url の間も空の url の後も前の応答のまま、`value` / `status` は同じ値では発火しない — 応答のイベントで完了を知る。
  - #551 testing: `mount(html, { resolveModule })`（`src` の state）、読み込み元の無い `<wcs-state>` は挿入の前に断る（無言の時間切れだった）。
  - #552 upload: `<wcs-upload-header>`。vscode-wcs の tagNameMap の試験に「config にあり、コミット済みの dist にまだ無いタグ」の除外（リリースで dist とカタログが作り直されると自然に消える）。
  - #553 sse: `auto-reconnect` / `reconnect-interval` / `max-reconnects`（ws と同じ名前、opt-in）。3 本の継ぎ目アプリが同じタイマーを自前で書いていた。諦めた通知の途中のリスナーが `connect()` すると新しいストリームを見失う再入の欠陥も直した。Firefox の「接続が中断された」は README に 1 行。
  - #554 lint: メソッドで `map` から代入した行と、`{}` の種に代入したオブジェクトリテラルのキーを読む。束縛が書くパスを getter が入れ子で読むと `wcs/getter-untracked-read` は error（ボリュームの照合と `value#ro,init=none` の誤報も直した）。リポジトリのページの出力は 4.8.0 と同一。
  - #555 記録: seam-apps（日英）、v4-direction §5.8、誤りの目録（119 → 125 項目）。
  - 4 本（#551〜#554）は分離した作業ツリーのサブエージェントが作り、差分を見てから push した。
- リリースの前: 衝突を解いた後の main の組み合わせを手元で確かめた — 全パッケージを src からビルドして e2e 396/396。rollup が出力を書き終えた後に終わらないことが、typescript だけでなく gyroscope でも起きた（PID で止めた。この環境だけの症状）。
- 準備: PR #556（merge commit 143d0cdc）で CHANGELOG を `[4.9.0] — 2026-10-28` として締め（要約と Upgrading 4 項目）、固定版 18 か所を 4.9.0 にした。印の除去は 12 README・44 行の見込み（ほかの版の印は無し）。
- main で `minor`（run 40549727479）。成功した: 版を上げたコミット 2087829c、タグ `v4.9.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Fixed・Documentation を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。`@wcstack/server` の依存は `@wcstack/state` 4.9.0。最初の照合では websocket だけがレジストリにまだ見えなかった（`npm view` では公開済み）— 反映を待って照合し直した。公開物に `<wcs-upload-header>`・`auto-reconnect`・二つの診断・router の既定の文言・testing の `resolveModule` が入り、公開版の lint は family-ledger の再現で誤報が消え、束縛の書くパスの読みを error にした。
- 公開後の作業（同日）:
  - PR #557（merge commit c3c826cf）: サイズの基準値を 4.9.0 の dist で取り直した（`core.min.js` は 20,163 B のまま、残り 317 B — 2 巡目の core の予算は 2 本とも使っていない。diagnostics は 9,186 B、slack を外した）。CLAUDE.md / AGENTS.md の版、docs/long-lived-pages の 4.9 の印（リリースは README の印しか外さない）、拡張を 2.9.0 に。docs/csp.md（日英）の「`<base>` の下ではルート絶対で書く」を「ルートより下の base のとき」に直した — スキルの同じ助言の元で、`<base href="/">` では相対で同じ URL になり、lint はルート絶対の `src` を読まない。
  - VS Code 拡張 2.9.0: c3c826cf から、リポジトリの隣の作業ツリーで `npm run package` した vsix（890 ファイル — 2.8.0 と一覧が同じ、テスト 1,346 件）。publish は著者が実行した。Marketplace から取った vsix は手元のものと SHA-256 が一致（`664e1b3c…`）。注釈付きタグ `vscode-wcs-v2.9.0`（c3c826cf）。
  - wcstack-skill: PR #49（merge commit 2b7e5ef）で、`<base href="/">` の下の相対の `src`、別のタブのログアウト、真偽値の `leaveConfirm`、`<wcs-upload-header>`、sse の `auto-reconnect` と `message` の形、fetch の `value` と完了の知り方、testing の `resolveModule`、4.9 の lint と診断、失敗の一覧の 7 行を追随し、注釈付きタグ `v4.9.0`。
  - examples への取り込み: PR #558。`examples/family-ledger/`（Node の組み込みだけのサーバー、`WCS_LOCAL=1`）。4.9.0 で要らなくなった回避策 5 つ（CDN の `UploadCore`、ストリームを開き直すタイマー、`loading` の端で知る削除、`budgetRows` の JSDoc、試験で `lib.js` をインラインに貼ること）を外し、それぞれ外すと spec が落ちることを確かめた。spec 14 件（ポート 5900 + 10 × index）。取り込みで 2 件見つけた: 4.9 の lint が受け入れる `{}` の種の代入を、診断の後付けは読み込みの時点の値で `[wcs/binding-path-missing]` と警告し「silently dropped」と言う（未決）、`wcs-link.btn a` の CSS はどこにも当たらない（`<a>` はホストの次の兄弟）。
- 残り:
  - 診断の後付けの `{}` の種への警告を lint にそろえる（次の minor の候補）。
  - 2 巡目の 3 本目（アクセシビリティと言語 — §3.2）。止める目安には当たっていない（重い実行時の欠陥と新しい種類の発見が出た）。
  - LP の追随（今回は頼まれていない）。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.10.0 の公開（2026-10-30）

- 中身: minor。docs/v4-direction-2026-10.md の下での 8 回目の minor で、その 2 巡目（§3.2）の 3 本目の継ぎ目アプリ `city-library` — キーボードとスクリーンリーダーで使う、日本語・英語・アラビア語の図書館の利用者サイト — から（docs/seam-apps.md）。この回は作者を 1 巡目の設定（公開文書・スキル v4.9.0・公開版 4.9.0）に戻し、継ぎ目をアクセシビリティと言語に変えた。わざとした間違い 20 件のうち 16 件は何も知らせず、公開版の lint はアプリに 108 件の誤報を出した。作者の決定 4 件は v4-direction §5.9。
  - #560 state の診断: 空の `{}` の種の下のキーを報告しない（family-ledger の取り込みで見つけた）。diagnostics +8 B。
  - #561 state: `<wcs-view-transition>` があっても `$watch` と `$stream` の再開は、トランジションが適用するバインディングを待つ（決定 Q1）。文書のログインがタグを足すと 3 回中 0 回になっていた — `$watch` の画面移動が `<wcs-storage>` の保存より先に走り、ガードが読み手を戻した。core +39 B。
  - #562 state の診断: 要素が書くオブジェクトの下のキー（router の `searchParams: query` の `query.next`）を報告しない。
  - #563 router: 素のフラグメントへのリンクはページの中に留まり、指す要素へフォーカスを移す（決定 Q2）。クエリ付きの `<wcs-link>` はそのクエリのときだけ current（Q3）。同じフラグメントの 2 回目がスクロールしない既存の欠陥、接続前の `match` のエラーも直した。router の文書（ルートの中身の状態のリージョンは読まれない、ガードのセッションの保存の形など）と e2e `router-fragment-links.spec.ts`。
  - #564 state: `date` / `time` / `datetime` が 3 つ目の引数でタイムゾーンを受ける（Q4）。`date(UTC)` はゾーンとして読み、4.9 まで `RangeError` だった `date(,long)` も動く。formats +41 B（残り 10 B）。
  - #565 lint: 名前で書いたキー（短縮プロパティ・import した定数）を読む、`<head>` のスクリプトが作る `<base>`、入れ子のコールバックの `return`、`$renderedCallback` の文字列の比較の誤報を直し、`--root`。新しい規則 `wcs/live-region-inserted`（文と一緒に挿入される状態のリージョン — リポジトリの family-ledger・router-auth・state-field-report がその形だったので直した）。
  - #566 記録: seam-apps（日英）、v4-direction §5.9、誤りの目録（125 → 133 項目、#565 の項目と合わせて）。
  - #563〜#565 は分離した作業ツリーのサブエージェントが作り、差分を見てから push した。
- マージ: #562 は `diagnostics.test.ts` で衝突し、手で解いた。CHANGELOG の衝突の解決で 2 項目が別の見出しに入った（準備で直した）。**#562 のコミットが state の README（日英）に全文の写しを入れていた** — JS の `replace` の置換文字列の `` $` `` が「一致より前の全文」に展開された。CI も差分の確認も通り、後のマージ（#564）がメッセージ表の 2 行を写し側に当てていた。準備でピンの置換数が 26（いつもは 18）になって気づいた。
- リリースの前: 全パッケージを src からビルドして e2e 421/423。落ちた 2 件は family-ledger の spec が 11 番目のワーカーでポート 6000（fetch とブラウザが拒む）を引いたため。
- 準備: PR #567（merge commit 70801f3c）。CHANGELOG を `[4.10.0] — 2026-10-30` として締め（要約と Upgrading 5 項目、誤った見出しの 2 項目を移した）、固定版 18 か所を 4.10.0 にした。README の写しを捨て（写し側に入った 2 行は本体へ）、family-ledger の spec のポートを 6100 + 10 × index にした。印の除去は 8 README・36 行の見込み。
  - **準備の CI の e2e が `examples/router-admin` で 3 回とも落ちた — #561 の退行**。`$watch` を適用の後に回したので、`$watch` が state に写した一覧（`this.rows = cur.items`）のパスは 2 つ目のトランジションになり、「読み込み中の表示が消えたのに行は前のページのまま」のフレームができた。試験は古い 1 行目の名前を読み、クリックの時点では新しい行だった。#561 と #563 は CI で一緒に試されていなかった（各 PR の CI はマージ前の main の上）。手元の組み合わせの確認は多くのワーカーで流したので隠れていた — 1 ワーカーなら state を src にして 0/8、4.9.0 で 8/8。
  - PR #568（merge commit ca4c03cd）: 保留したパスを裁定者が適用したら、その適用と後の `$watch` が書いた分をその場でドレインし、同じトランジションの中で当てる（タグが無ければ同じフレームで当たるのと同じ）。`$watch` は適用の後のまま（決定 Q1）。連鎖は数え続けるので循環は打ち切られ、読み込み時の循環はアービターが無いときと同じく読み込み時に打ち切られる（regression-3x-chains の期待を 1 回 → 2 回に）。core +32 B。2 ワーカーで e2e 423/423、city-library の F21 はタグありで 3/3 のまま。
- main で `minor`（run 40961065091）。成功した: 版を上げたコミット c1b5c577、タグ `v4.10.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed・Documentation を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。公開物に router のフラグメントのリンク、formats のゾーン、フィルタの引数 0〜3（manifest）、lint の `wcs/live-region-inserted` と `--root` が入っている。
- 公開後の作業（同日）:
  - PR #569（merge commit a220581a）: サイズの基準値を 4.10.0 の dist で取り直した（`core.min.js` 20,237 B — 4.9.0 から +74 B、残り 243 B。diagnostics 9,384 B、formats 1,731 B）。CLAUDE.md / AGENTS.md の版、docs/timing-and-firing-contract と examples/router-i18n の 4.10 の印（リリースは README の印しか外さない）、CHANGELOG の core の数字を公開物の実測に、拡張を 2.10.0 に。
  - VS Code 拡張 2.10.0: a220581a から、リポジトリの隣の作業ツリーで `npm run package` した vsix（890 ファイル — 2.9.0 と一覧が同じ、テスト 1,392 件）。publish は著者が実行した。Marketplace から取った vsix は手元のものと SHA-256 が一致（`bf7c5d58…`）。注釈付きタグ `vscode-wcs-v2.10.0`（a220581a）。
  - wcstack-skill: PR #50（merge commit edc0aee）で、`<base href>` は `/` か basename、スキップリンク、クエリ付きのリンクの `aria-current`、言語の切り替えは素の `<a>`、`$watch` の順序と同じトランジション、日付のゾーン（引数 0〜3）、ライブリージョン、lint のボリューム・名前で書いたキー・`--root`、行の中の `aria-*` を追随し、失敗の一覧に 4 行。注釈付きタグ `v4.10.0`。
  - LP（wcstack.github.io 0861d6f）: リリースの表示、v4.10.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致）と大きさ（約 76 KB）、llms。ステップ 07 / 12 の lint の出力は 4.10.0 でも 8 ブロック不変。本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。
  - examples への取り込み: PR #570（merge commit 45501a6a）。`examples/city-library/`（ページは `public/`、Node の組み込みだけのサーバー、`WCS_LOCAL=1`）。4.10.0 で要らなくなった回避策 6 つ（`public/site/` に置いて相対で書いた `src`、422 の後のフォーカスと `localStorage` を待つログインを `$renderedCallback` で動かすこと、`query.next` を読む getter、東京時刻の `Intl.DateTimeFormat`、router のパスから組んだスキップリンクの `href`）を外し、4.9.0 の state と router の dist ではそれぞれ自分の試験で落ちることを確かめた（フィルタを 4.9 の形に戻して 13 件。そのままでは 16 件 — ゾーンの引数が `[wcs/filter-arity]` でルートの state を止める）。422 の要約に欄ごとのリンクを足し、作者の値だけの更新を、4.9 まで壊れていた構造の変更にした。lint は `--root=examples/city-library/public` で 0 件（`--strict` も）。spec 18 件（`@browsers` の 7 件は Firefox でも。ポート 7100 + 10 × index）、2 ワーカーの全 e2e 448/448。取り込みで 3 件見つけた（すべて未決）: `<wcs-view-transition>` があると最初の描画より前の state の更新がトランジションの中で走り、Chromium はページの最初の描画を止める（最小のページで約 20 ms → 250–300 ms。4.9.0 も同じ）。タグがあると router の `path` は `routeName` より 1 フレーム遅れ、そのフレームの 401 は離れるページを `next` にした。`page` を省いた 1 ページ目へのリンクは 4.10 のクエリの規則でどのページでも current になる（設計の問い）。
- 残り:
  - 取り込みで見つけた 3 件（最初の描画がビュー遷移を待つ、`path` の 1 フレームの遅れ、省いた既定のパラメータと current）— 次の minor の候補。
  - 2 巡目は止める目安に当たっていない（いちばん重い実行時の欠陥と、新しい種類の発見 — スクリーンリーダーに何が聞こえるか — が出た）。次の継ぎ目は v4-direction §3.2 から。
  - 組み合わせの確認は CI と同じワーカー数でも流す（今回の退行は多ワーカーで隠れた）。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.10.1 の公開（2026-10-31）

- 中身: patch。city-library を examples/ に取り込んだとき（#570）に残った 3 件を、著者が 2026-10-31 に推奨どおりに決めた（v4-direction §5.10）。
  - #572 view-transition: ページが最初のフレームを描くまで遷移を始めず、更新をその場で当てる（隠れたタブと同じ場所・同じ理由）。描いたかは Paint Timing の項目か、`install()` から見ている最初のフレーム（rAF の後のタスク）で知る。state の core は 0 B。新しい e2e `view-transition-first-paint` は 4.10.0 の dist で 10 回中 9 回落ちた（Chromium は Paint Timing の項目を描画より遅れて出すので、試験は rAF で判定する）。Playwright の headless shell は起動したブラウザの最初のページを描かない — 最初の rAF が 2,510 ms（Chromium 248 ms、2 ページ目から約 10 ms）。遷移を数える試験は、読み込み時の更新が始めた遷移で数を満たしていたので、1 フレーム待ってから操作するように直した（view-transition と city-library の spec）。
  - #573 router: クエリ付きの `<wcs-link>` は、URL のクエリが等しいときだけ `aria-current="page"`。`match="prefix"` なら含むときも `"true"`（パスの「下」と同じ）。`page` を省いた 1 ページ目へのリンクがどのページでも現在のページだった。4.10.0 からの変更なので CHANGELOG の Upgrading に書いた。
  - #574 文書: router の 2 つの時点（中身の前の `data` / `params` / `routeName` / `searchParams`、後の `path`）と、ビュー遷移の下で離れる 1 フレーム。router と view-transition の README（日英）、タイミング契約 §21.1（日本語版には §21 が無い）、v4-direction §5.10、seam-apps の結果の欄、city-library の README の制限。
- CI の待ち: #574 の `release-plan` の check が、run は success で終わりジョブも完了しているのに `in_progress` のまま残り、上限なしの `gh pr checks --watch` が 3 本を順に待って止まった（著者の「CI 待ち長すぎない？」で気づいた）。以後の待ちには上限と、run の結論の確認を付けた。
- マージ: 3 本とも CHANGELOG の `[Unreleased]` で衝突し、解いて順に入れた（main ab8f6e71）。組み合わせの確認: router と view-transition を src からビルドし、2 ワーカーで e2e 449/449。
- 準備: PR #575（merge commit 17f7e5c7）。CHANGELOG を `[4.10.1] — 2026-10-31` として締め（要約と Upgrading 2 項目）、固定版 18 か所を 4.10.1 にした。#572 と #573 の README の `4.11 (not released yet)` は「since 4.10.1」に書き換えた — 印は minor ごとで、パッチのリリースは別の minor の印を拒む。
- main で `patch`（run 41140463785）。成功した: 版を上げたコミット 2c1995f7、タグ `v4.10.1`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed・Documentation を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。最初の照合では最後に公開される `wcstack` がレジストリにまだ見えなかった — 反映を待って照合し直した。公開物に裁定者の最初のフレームの判定と `queryEquals` が入り、公開された README に未リリースの印は無い。
- 公開後の作業（同日）:
  - PR #576（merge commit e6f49b20）: サイズの基準値を 4.10.1 の dist で取り直した（state の src は変わっていないので版の文字列だけ — 分割の core 24,997 B、`core.min.js` は 20,237 B のまま、残り 243 B）。CLAUDE.md / AGENTS.md の版。拡張は出さない（lint と拡張の運ぶものは変わっていない）。
  - wcstack-skill: PR #51（merge commit e51376d）で、クエリのあるリンクの規則、`path` がほかの出力の 1 フレーム後に来ること（失敗の一覧に 1 行）、最初のフレームの前の更新を追随し、刻印と固定 URL（6 本とも 200）。「4.10.0 allowed other parameters」は履歴として一括置換から外した。注釈付きタグ `v4.10.1`。
  - LP（wcstack.github.io 6140b37）: リリースの表示、v4.10.1 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-adYZSx…`）、大きさは約 76 KB のまま（77,501 B）、llms。ローカル 7/7、本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。
- 残り:
  - 2 巡目の次の継ぎ目（v4-direction §3.2）。止める目安にはまだ当たっていない。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.11.0 の公開（2026-11-01）

- 中身: minor。docs/v4-direction-2026-10.md の下での 9 回目の minor で、その 2 巡目（§3.2）の 4 本目の継ぎ目アプリ `homeroom` — 4.2.0 で書いたクラスの連絡帳を、2 週間後に同じ作者が 4.10.1 へ上げた — から（docs/seam-apps.md）。変えた継ぎ目は版をまたぐ時間で、作者は 1 巡目と同じ設定（公開文書とスキル。CHANGELOG、リリースノート、README）。版だけ変えて落ちたのは正しい新しい lint の警告 1 種だけだったが、回避策 10 のうち 7 は要らなくなっていて、5 つは Added / Fixed にしか書かれていなかった。残すと害になる回避策が 2 つあった。わざとした更新の間違い 12 件のうち 4 件は何も知らせず、古い `<script>` を新しいものの前に残すと古いエンジンが黙って動いた。作者の決定 4 件は v4-direction §5.11。
  - #578 router: `to` が `?` で終わる `<wcs-link>` は、URL にクエリが無いときだけ現在のページ（決定 Q3）。`to="?"` も変わるので CHANGELOG の Upgrading に書いた。
  - #579 websocket: 接続中に外した `<wcs-ws>` は、開いてから閉じる（Chromium の警告が出なくなった。実 Chromium で、次の接続を待たせないことを確かめた）。testing: `mount()` / `fire()` / `installDom()` が知らない選択肢を拒む（`fire()` の `{ key }` が throw するようになったので Upgrading に書いた）。server: `happy-dom` を ^21.0.4 に（high の勧告 2 件）。
  - #580 文書: docs/upgrading-4x.md（英日。版ごとの外せる回避策 42 行）、CHANGELOG の各版への外せる回避策、4.1〜4.3 の Upgrading を後から、fetch のハンドラでの書く順（`body` の後に `trigger`、ログアウトはセッションを消す前に trigger）、autoloader。
  - #581 lint: `wcs/tag-package-missing`（ページが読み込まないパッケージの `wcs-*` タグ）、`wcs/lint-version-behind`（ページが固定した minor より古い lint）、入れ子の spread `{ ...CONST }` の種を読む。
  - #582 全パッケージ: 別の写しが自分のタグを先に定義していたら、`[wcs/package-twice]` を 1 回警告して自分の版を名乗る（決定 Q2）。共有の helper は `protocol/define-element.ts`。42 パッケージと state の完全版の入口が使い、各 `auto.min.js` は約 240 B（gzip）増えた。state の core は 0 B。
  - #583 state の診断: 定義が来ない束縛付きの要素を、ページの準備ができて 5 秒後にタグごとに 1 回警告する（`[wcs/element-undefined]`、決定 Q1）。配列でも null でもない値の `for:` には `[wcs/binding-type-expectation]`。core 0 B、diagnostics +732 B（分割の core +54 B — core の構文解析を共有にした）。CI の e2e で `state-address-gc` の 3 件が落ちた — 5 秒のタイマーの閉包がエンジンを強く持ち、外した state が回収されなかった。WeakRef で持つようにした（9c680d4a）。
  - #584 記録: seam-apps（英日）、v4-direction §5.11、誤りの目録（文書だけの 4 項目。#581〜#583 の分と合わせて 140 項目）。
  - #578〜#583 は分離した作業ツリーのサブエージェントが作り、差分を見てから push した。CLAUDE.md / AGENTS.md の一覧（protocol/ の define-element）は私が足した。
- マージ: 番号順（main 86318c3e）。7 本とも CHANGELOG の `[Unreleased]` を新しく作っていたので毎回衝突した。前回の解決の道具は相手側の Upgrading の項を Fixed / Security / Documentation に入れたので、毎回 Upgrading を書き出し直した。目録の JSON は末尾に両側が足した項目で衝突し（#582・#584）、両方残した。組み合わせの確認は #583 の CI（#578〜#582 を取り込んだ head）で、e2e まで緑。
- 準備: PR #585（merge commit 1bc71be2）。CHANGELOG を `[4.11.0] — 2026-11-01` として締め（要約と Upgrading 5 項目）、固定版 18 か所を 4.11.0 にした。印の除去は 13 README・23 か所の見込み。
- main で `minor`（run 41249818205）。成功した: 版を上げたコミット a887131f、タグ `v4.11.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed・Documentation・Security を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。最初の照合では `@wcstack/storage` のレジストリの文書が古く 48/49 — 反映を待って照合し直した。
- 公開後の作業（同日）:
  - PR #586（merge commit e7aa1882）: サイズの基準値を 4.11.0 の dist で取り直し、diagnostics の slack（640 B）を外した（`core.min.js` 20,237 B のまま、残り 243 B。分割の core 25,051 B、`index.esm.js` 55,158 B、`auto.min.js` 51,956 B、diagnostics 10,147 B）。CLAUDE.md / AGENTS.md の版、拡張を 2.11.0 に。
  - VS Code 拡張 2.11.0: e7aa1882 から、リポジトリの隣の作業ツリーで `npm run package` した vsix（890 ファイル — 2.10.0 と一覧が同じ、テスト 1,422 件）。publish は著者が実行した。Marketplace から取った vsix は手元のものと SHA-256 が一致（`cf0dc2e1…`）。注釈付きタグ `vscode-wcs-v2.11.0`（e7aa1882）。
  - wcstack-skill: PR #52（merge commit 4415d23）で、4.x の中の更新の手引き、定義を待つ束縛と `[wcs/element-undefined]`、`[wcs/package-twice]` と 1 つの版での読み込み、4.x の版の固定（lint も同じ版に）、ハンドラの書く順、`$errorCallback` と `reportError()`、lint の新しい規則 2 つ、`to="/notices?"` を追随し、刻印と固定 URL。注釈付きタグ `v4.11.0`。
  - LP（wcstack.github.io fa593a5）: リリースの表示、v4.11.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-hW28lb…`）と大きさ（約 77 KB、78,746 B）、llms。ステップ 07 / 12 の lint の出力は不変。ローカル 7/7、本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。
  - examples への取り込み: PR #587（merge commit baf646a1）。`examples/homeroom/` に 2 つの版を並べた — `v4.2.0/`（回避策 10 と `@4.2.0` の固定のまま、npm の別名の公開版 4.2.0 で CI は CDN 無し）と `public/`（上げたアプリ、`WCS_LOCAL=1`）。1 つのサーバーが同じオリジンで開いたタブの下で切り替える。作者が 4.10.1 で残した回避策 3 つのうち 2 つ（lint のためのリテラルの種、ページの階層の `<wcs-ws>`）を外し、バッジの子の `<span>` は残した（カスタム要素への `textContent:` は今も定義を待つ）。ページ送りを `<wcs-link>` にした（1 ページ目は `to="/notices?"`）。lint は `public/` が 0 件（`--strict` も）、`v4.2.0/` は作者の見た `wcs/live-region-inserted` 6 件だけ（`wcs/lint-version-behind` は出ない）。作者の Vitest 37 件は公開版の `@wcstack/testing` で走る（CI は例の単体試験を走らせない）。spec 20 件（ポート 7300 + 10 × index）、2 ワーカーの全 e2e 469/469。今のアプリは 4.2.0 のパッケージで 20 件すべて落ち、外した回避策はそれぞれ自分の試験で落ちる。4.10.1 のパッケージではページ送りとソケットが落ちる。取り込みで 2 件見つけた（どちらも未決）: `<wcs-view-transition>` の下で戻るの 1 フレーム以内に進むと、URL は進んだ先なのに戻った先のページが残り、何も言わない（router は前のルートの入れ替えがトランジションの中で待っている間に、その前のルートと比べる。最小のページで 0 ms 後の `history.forward()` が 20 回中 17 回、4.10.1 で 20 回、50 ms 後とタグ無しは 0 回）。4.11 の `to="/notices?"` の「すべて」のタブは、ページもクエリにある一覧では 1 ページ目でしか現在にならない（設計の問い）。
- 残り:
  - 取り込みで見つけた 2 件（ビュー遷移の下の戻る → 進むで画面が URL と食い違う、ページ送りのある一覧の「すべて」のタブ）。前者は無言の実行時の欠陥。
  - 2 巡目は止める目安に当たっていない（古いエンジンが黙って動く、要素が永遠に待つ、という重い無言の欠陥と、新しい種類の発見 — 版をまたぐもの — が出た）。次の継ぎ目は v4-direction §3.2 から。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.11.2 の公開（2026-11-01。4.11.1 は欠番）

- 中身: patch。homeroom を examples/ に取り込んだとき（#587）に残った 2 件を、著者が 2026-11-01 に推奨どおりに決めた（v4-direction §5.12）。その 1 件目。
  - #589 router: ルートの差し替えは、当てる時点で画面に出ているルートと比べ、`outlet.lastRoutes` もそのときに書く。`<wcs-view-transition>` の下で戻るの 1 フレーム以内に進むと、進むは戻る前のルートと比べて自分のルートを「もう出ている」と読み、何も置かなかった（URL は進んだ先、画面は戻った先、無言。最小のページで 4.11.0 は 20 回中 18 回）。直す途中で同じ根の 2 つ目が見つかり、あわせて直した: ガードを待つ間に追い越されたナビゲーション（読み込み中に押した別のリンク）がガードの決着した後に当たり、後のナビゲーションの URL の下に 2 つのルートが両方出た（タグの有無を問わず 10 回中 10 回）。拒否するガードなら、利用者が別の場所へ向かった後でリダイレクトした。`applyRoute` が router ごとにナビゲーションの番号を持ち、追い越されたものはガード相の後で何も当てず、リダイレクトもしない。遷移を待つ間に追い越されたものは、フォーカスとアナウンスを後のものに任せる。クエリだけのナビゲーションも追い越す。2 つ目は決定 Q1 の範囲の外だったが、同じ根の無言の欠陥なので同じ PR に入れた（PR の本文と §5.12 に書いた）。e2e: `view-transition.spec.ts` に「戻る → すぐ進む」×5（4.11.0 の dist で 3/3 落ちる）、新しい `router-overtaken-guard.spec.ts` 4 件（追い越しの 3 件が 4.11.0 で落ちる）、homeroom の spec は進むの前の待ちを外した（4.11.0 で 10 回中 2 回落ちる）。router のカバレッジ 100 / 99.69 / 100 / 100。
  - 2 件目（`<wcs-link>` の比べるクエリのキー）は新しい属性なので 4.12 に回した。
- 準備: PR #590（merge commit 68b3792c）。CHANGELOG を `[4.11.1] — 2026-11-01` として締め、固定版 18 か所を 4.11.1 にした。
- **4.11.1 は部分リリースになった**: main で `patch`（run 41269714315）。`@wcstack/state` と `@wcstack/accelerometer` の 4.11.1 を公開した後、3 つ目の `ambient-light-sensor` で npm の来歴証明の署名が Sigstore の透明性ログから 409（`TLOG_CREATE_ENTRY_ERROR`、"an equivalent entry already exists"）を受けて止まった。タグ、版を上げたコミット、Release は無い。ワークフローは「目標の版が npm にあるのにタグが無い」再実行を拒む（人の手が要る）。著者の決定で 4.11.1 を欠番にし、4.11.2 を全パッケージで出した。npm に残る 2 つの 4.11.1 は、4.11.0 と版の文字列だけが違う。
  - PR #591（merge commit 833ad18a）: 49 パッケージの版を 4.11.1 に（`package.json` と lockfile の root。リリースの版上げの段と同じ）。CHANGELOG の節を `[4.11.2]` にして 4.11.1 の経緯を一文。固定版、router の README の「Since」、seam-apps、§5.12 を 4.11.2 に。手元の `compute-next-version.mjs` で 4.11.1 → 4.11.2（notes は v4.11.0 から）。
  - run 41274614517 が「Install dependencies」で止まった（公開の前で、何も出ていない）: server の lockfile は `@wcstack/state` を `../state` へのリンクで持ち、state 4.11.1 と server の固定 `"4.11.0"` の食い違いを `npm ci` が拒んだ。#591 は内部の範囲をそろえていなかった（リリースの版上げの段はそろえる）。PR の CI はこれを捕まえなかった。
  - PR #592（merge commit ebf51457）: `align-internal-dep-ranges.mjs 4.11.1`（server の依存、testing の peer 2 つ）と `npm install --package-lock-only`。手元の `npm ci` は server・testing・camera・fetch・wcstack で通った。
- main で `patch`（run 41275614349）。成功した: 版を上げたコミット 23cde896、タグ `v4.11.2`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Fixed・Added を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い（1 回目の照合で通った）。公開物の router に直しと README の「Since 4.11.2」が入り、server は `@wcstack/state` 4.11.2 に固定されている。
- 公開後の作業（同日）:
  - PR #593（merge commit c0e324e8）: サイズの基準値を 4.11.2 の dist で取り直した（state の src は変わっていないので版の文字列だけ — 分割の core 25,051 → 25,050 B、ssr 5,778 → 5,777 B、`core.min.js` は 20,237 B のまま、残り 243 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版。拡張は出さない（lint と拡張の運ぶものは変わっていない）。
  - wcstack-skill: PR #53（merge commit e628ad5）で、追い越されたナビゲーションと戻る → すぐ進むを router の参照に 1 段落、刻印と固定 URL（7 本とも 200）。注釈付きタグ `v4.11.2`。
  - LP（wcstack.github.io 6d8ebdc）: リリースの表示、v4.11.2 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-GU/g4n…`）、大きさは約 77 KB のまま（78,706 B）、llms。ローカル 7/7、本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。lint は変わっていないので、ステップ 07 / 12 の出力も変わらない。
- 残り:
  - `<wcs-link>` の比べるクエリのキー（決定 §5.12 の 2、4.12）。
  - 2 巡目の次の継ぎ目（v4-direction §3.2）。止める目安にはまだ当たっていない。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。
  - 手で版を上げるときは内部の範囲もそろえる（#592 の教訓）。部分リリースから戻すときにワークフローの Install の段を手元で先に試す道具は無い。

### 4.12.0 の公開（2026-11-01）

- 中身: minor。docs/v4-direction-2026-10.md の下での 10 回目の minor で、homeroom を examples/ に取り込んだとき（#587）に残った 2 件の決定（§5.12）の 2 件目。継ぎ目アプリからではなく、取り込みの決定だけの minor。
  - #595 router: `<wcs-link query-keys>` は、リンクが比べるクエリのキーを名指す（空白かカンマで区切る）。名指したキーが等しければ、ほかに何があっても `aria-current="true"` で active になり、どちらにも無いキーは等しいとみなす。`"page"` は今までどおりクエリ全体が等しいときだけ。クエリの無い `to` もキーで比べ、`match="prefix"` と合わせれば下のパスでも比べる。属性が無ければ判定は変わらない。ページ送りのある一覧では、4.11 の `to="/notices?"` の「すべて」のタブは 1 ページ目でしか現在にならず、`match="prefix"` ではどの区分でも現在になっていた。homeroom のタブは素の `<a>` と state の `aria-current` から `<wcs-link query-keys="cat">` になった（state の getter 2 つを外し、作者の単体試験 2 件を直した）。spec のタブの試験は 4.11.2 の dist で落ちる。router の単体試験 982 件、`Link.ts` のカバレッジは 100 %。
- 準備: PR #596（merge commit b28ef38b）。
  - CHANGELOG を `[4.12.0] — 2026-11-01` として締め、Upgrading（`query-keys` を書かないページは何も変わらない、外せる回避策 1 つ）と Documentation を足した。
  - docs/upgrading-4x.md（日英）は 4.10.1 で止まっていた。4.11.0・4.11.2・4.12.0 の節（変わること、外せる回避策の表）を足し、末尾の「4.10.1 でもまだ要るもの」を「4.12.0 でもまだ要るもの」にした（4 項目のうち 2 つ — lint の入れ子のスプレッドと接続中の `<wcs-ws>` — は 4.11 で直っていた）。
  - 4.11.0 と 4.11.2 の CHANGELOG に「外せる回避策」の項が無かった（4.11 で決めた §5.11 Q4 の規則）。#580 が 4.1〜4.10 にしたのと同じく、Upgrading に足した。
  - 固定版 18 か所を 4.12.0 にした。
- main で `minor`（run 41294145526）。成功した: 版を上げたコミット 40846b11、タグ `v4.12.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Documentation を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。公開物の router に `query-keys` が入っている（日本語の README の印の除去は「4.12 から」）。照合は 1 回で通ったが、10 分を超えた（レジストリの反映待ちの再試行）。
- 公開後の作業（同日）:
  - PR #597（merge commit 7a6296c9）: サイズの基準値を 4.12.0 の dist で取り直した（state の src は変わっていないので版の文字列だけ — 分割の core 25,050 → 25,049 B、devtools と ssr が 1〜2 B、`core.min.js` は 20,237 B のまま、残り 243 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版。拡張は出さない（lint と拡張の運ぶものは変わっていない）。
  - wcstack-skill: PR #54（merge commit f9ec274）で、router の参照にページ送りのある一覧の `query-keys` を 1 文、刻印と固定 URL（7 本とも 200。4.11.2 の履歴の文は残した）。注釈付きタグ `v4.12.0`。
  - LP（wcstack.github.io 3271861）: リリースの表示、v4.12.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-QSjatz…`）、大きさは約 77 KB のまま（78,827 B）、llms。ローカル 7/7、本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。lint は変わっていないので、ステップ 07 / 12 の出力も変わらない。
- 残り:
  - homeroom の取り込みの決定は 2 件とも出た。2 巡目の次の継ぎ目（v4-direction §3.2）。止める目安にはまだ当たっていない。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.13.0 の公開（2026-11-02）

- 中身: minor。継ぎ目アプリからではなく、js-framework-benchmark の swap についての指摘から。
  - #599 state: リストの変わった範囲の先頭と末尾の行が入れ替わっていたら（jsfb の 1 行目と 998 行目の swap）、ビューは 2 行を DOM と前の並びの両方で交換して前後のトリムを続け、残りだけを最長増加部分列に通す。それまでは前後のトリムが入れ替わった 2 行で止まり、間の 998 行が `Int32Array` と `lisKeep` を通っていた。state 側の `reconcile` は、指摘どおり Map に入るのが 2 行だけで問題なかった。ビューは `reconcile` から動いた行を受け取らず、自分の前の並びと比べる（1 回のドレインでリストが何度も照合されることがあり、同じリストを描く 2 つ目の `for` もある）。
  - 動かす行は 4.12.0 と同じ: 間が 2 行以上なら 2 行、隣り合えば後の行だけ。間がちょうど 1 行なら近道を使わず部分列に任せる（部分列はその行と後の行を動かし、先の行を残す）。近道は両端を動かすので、1 コミット目は e2e の state-move-before（A7: 5 行の 2 行目の入力にフォーカスを置いて 2 行目と 4 行目を入れ替える）を 3 回とも落とした。どちらも 2 回の移動だが、4.0 のエンジンは行を `insertBefore` で動かすので、動かした行はフォーカスを失う。
  - 計測（ベンチページ、公式と同じ CPU 4 倍、各サンプルの前に GC）: swap の中央値 3.7 → 2.5 ms（同じ束を 2 つ並べて 3.7 / 3.6）、別のセッションで狭めた版が 4.1 → 3.3 ms（4.1 / 4.3）。`e2e/bench/jsfb-verify.mjs` の swap1k は 1.5 → 1.1 ms。名前を残したビルドのプロファイルで `update`＋`lisKeep` が 29.1 → 9.1 ms（1 ページ 45 回）。GC を強制しないと二峰で、差は雑音とほぼ同じ（×0.92）。公式の keyed の判定は同じ（`tr` の追加 2・削除 2・新しいノード 0）。他のフレームワークとは比べていない。`bench/inpage-ab.mjs` に `swap1k` を足した（条件は `tbody.rows` — 4 倍では 1k 行の `querySelectorAll` が swap と同じだけかかる）。
  - core +74 B（20,311 B、残り 169 B）。単体試験 3,152 件、`coverage-dom.test.ts` に 8 件。
- 準備: PR #600（merge commit 1cbbe6d2）。CHANGELOG を `[4.13.0] — 2026-11-02` として締め（要約、Upgrading＝何も変えなくてよい・外せる回避策は無い）、docs/upgrading-4x.md（日英）に 4.13.0 の節（「まだ要るもの」は 4.12.0 と同じ 2 項目）、固定版 18 か所を 4.13.0 にした。
- main で `minor`（run 41357115631）。成功した: 版を上げたコミット 07734a9a、タグ `v4.13.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Changed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い。
- 公開後の作業（同日）:
  - PR #601（merge commit 6fb3d0a1）: サイズの基準値を 4.13.0 の dist で取り直した（`core.min.js` 20,237 → 20,311 B、分割の core 25,049 → 25,120 B、`index.esm.js` 55,158 → 55,246 B、`auto.min.js` 51,956 → 52,040 B、add-on は 1〜5 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版と数字。拡張は出さない（lint と拡張の運ぶものは変わっていない）。
  - wcstack-skill: PR #55（merge commit 5f93698）で刻印と固定 URL（7 本とも 200）。教える規則は変わらない。注釈付きタグ `v4.13.0`。
  - LP（wcstack.github.io c1fc976）: リリースの表示、v4.13.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-raktVG…`）、大きさは約 77 KB のまま、llms。ローカル 7/7、本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。
- 残り:
  - **`moveBefore`**: 3.x は接続済み・同じ親の中の移動に `moveBefore` を使い、並べ替えでもフォーカスが残った（#197、A7、docs/a11y-sr-testing.md §4）。4.0 のエンジンには無く、migration-v4 にも書かれていない。動かされた行はフォーカスを失い、state-move-before はその fixture で部分列がフォーカスのある行を残すので通っている。4.x で戻すかどうか（大きさ、性能、`connectedMoveCallback` の挙動）は著者の判断。
  - #599 の CI の e2e で family-ledger（変更したフォームを離れるときの確認）と homeroom（ログアウトの後の戻る）が 1 回ずつ落ち、再試行で通った。どちらも swap とは関係しない。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.14.0 の公開（2026-11-02）

- 中身: minor。4.13.0 の取り込みで見つけた残り（3.x にあって 4.0 で落ちていた `moveBefore`）に、著者が「速度・サイズ・機能のペナルティを測り、問題なければ実装」と決めた。
  - #603 state: 行を動かす唯一の場所 `Block.insertBefore`（`dom/view.ts`）が、親が文書につながっていて `moveBefore` があればそれで動かす（`parent.isConnected && "moveBefore" in parent`）。それ以外 —— Safari（WebKit 26.5 には無い）、happy-dom（`@wcstack/testing`・`@wcstack/server`）、文書から外れた木 —— は `insertBefore` のまま。エンジンは行を必ず同じ親の中で動かすので、3.x の同じ親の確認は要らない。切断された木には保つものが無く、古い実装が切断された木での `moveBefore` を拒んでも当たらない。#599 の「間が 1 行なら部分列に任せる」は残した（`moveBefore` の無いブラウザで、フォーカスのある行を残す選び方が要る）。
  - 速度（ベンチページ、4.13.0 の束 2 つと比べた）: 逆順 1,000 行（999 行が動く）が Chromium の 4 倍＋GC で 63.3 / 66.1 → 24.5 ms、GC なしで 33.6 / 25.5 → 9.4 ms、Firefox（減速なし）で 20 / 20 → 14 ms。swap（2 行）は 3.4 / 3.5 → 3.4 ms、Firefox では 1 ms の分解能未満。`insertBefore` は動かすノードごとに取り外しの処理を走らせ、`moveBefore` は走らせない。`bench/inpage-ab.mjs` に `reverse1k`（`createState` で書く）と `--browser firefox`。
  - サイズ: core +23 B（20,334 B、残り 146 B）。
  - 挙動（Chromium 149 と Firefox 151 で、`insertBefore` と比べた）: `moveBefore` はフォーカス・iframe の中のページ（読み込み直さない）・実行中の CSS アニメーションを保ち、`insertBefore` はどれも失う。キャレットの位置と `<details>` の開閉はどちらでも残る。フォーカスのある input は、`insertBefore` では Chromium が `blur` と `focusout` を出し、Firefox はイベント無しにフォーカスを外した。`moveBefore` ではどちらも何も出ない。`connectedMoveCallback` の無いカスタム要素には disconnected → connected が呼ばれ（`insertBefore` と同じ）、あるものにはそれだけが呼ばれる。wcstack のパッケージはどれも定義していない。MutationObserver の記録は同じ形（削除 1・追加 1）で、jsfb の keyed の判定も変わらない。切断された親・DocumentFragment・ShadowRoot、テキストとコメントのノードでも投げない。
  - 試験: e2e `state-move-before` を「その場に残る行」と「動かされる行」の 2 件にし、キャレットも見る。動かされる行は 4.13.0 の dist で落ちる。単体試験はリストの親に `moveBefore` の代役を置く（つながった親で使い、外れた親では使わない）。手元の e2e 全数（2 ワーカー）は 455 件通過、homeroom の 2 件はサーバーが起動しない手元の環境の問題（4.13.0 の dist でも同じ。CI では通る）。
  - 文書: state の README（英日）の「ループ (`for`)」に動かした行が保つもの（4.14 の印はリリースが外した）、docs/a11y-design.md §4 に 4.x のエンジンの注記。
- 準備: PR #604（merge commit e134df3e）。CHANGELOG を `[4.14.0] — 2026-11-02` として締め（要約、Upgrading＝Chromium 133 以降と Firefox 144 以降で動かした行がフォーカスを保つ・`blur` の実測・`connectedMoveCallback`・Safari は変わらない、外せる回避策は無い）、docs/upgrading-4x.md（日英）に 4.14.0 の節と「4.14.0 でもまだ要るもの」に Safari、固定版 18 か所を 4.14.0 にした。
- main で `minor`（run 41458241611）。成功した: 版を上げたコミット 3403e97d、タグ `v4.14.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8 本がすべて 200。公開された README に未リリースの印は無い（state の README の 4.14 の印 2 つはリリースが外した）。1 回目の照合は公開の直後で、最後のほうに公開された `@wcstack/sse` と `wcstack` がまだレジストリに無かった（47/49）。反映を待った 2 回目で全部通った。
- 公開後の作業（同日）:
  - PR #605（merge commit ccb10dd1）: サイズの基準値を 4.14.0 の dist で取り直した（`core.min.js` 20,311 → 20,334 B、分割の core 25,120 → 25,141 B、`index.esm.js` 55,246 → 55,269 B、`auto.min.js` 52,040 → 52,063 B、add-on は 0〜2 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版と数字。拡張は出さない（lint と拡張の運ぶものは変わっていない）。
  - wcstack-skill: PR #56（merge commit c8ebb94）で state の参照に「並べ替えで動かした行はフォーカスを保つ（4.14、Safari を除く）」の 1 項目、刻印と固定 URL（7 本とも 200）。注釈付きタグ `v4.14.0`。
  - LP（wcstack.github.io b01ed53）: リリースの表示、v4.14.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-P6lxP2…`。jsDelivr は最後に公開された `wcstack` を数分返さなかった）、大きさは約 77 KB のまま、llms。ローカル 7/7、本番 8/9（`/tutorial/16-publish/app/` の 404 は設計どおり）。
- 残り:
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.15.0 の公開（2026-11-03）

- 中身: minor。mizchi の「実装コードから仕様を吸い出して Z3 / TLA+ でバグを払い出す」手順書の取り込みの検討（docs/formal-methods-study.md、日英）。著者は同日、推奨どおり決めた — 道具（Z3・TLA+）は入れず、実物のコードを有界に全列挙し、文書から取った名前付きの法則を一手ごとに確かめる（壊した版は試験の側に、`src` に切り替えは置かない）。決定 ①〜⑥。
  - #607 docs: 検討（既にあるもの — トレース適合の草案・パターン試験の計画・signals の property test・継ぎ目アプリの決定 — との対応、2 つの試行、効く場所、決定、計画、段階 2・3 の結果）。
  - #608 io-core: 要求の lane（fetch・upload・credential・eyedropper が `latest`、contacts・share が `exhaust`）を 4 方針 × 7 手まで（方針ごとに 667,424 列）回して、法則の破れ 2 つ — commit 中の dispose の後の `finalize` が次の要求の `inFlightCount` を数え下げて 2 回報告する、`retry` がもう commit できない要求に新しい signal を渡す — と、終わった操作をすべて覚える Map（10 万回の fetch で 10 万件）。lane は生きている操作だけを持つ形にし（`inFlightCount` はその大きさ）、`retry` は断る。この経路を固定していた単体試験の主張（finalize が success として確定する）はコードと違っていた — 著者の承認で stale・報告 1 回に。`operationLane.exhaustive.test.ts`（深さ 5、`LANE_DEPTH`）と壊した lane 5 つ。
  - #609 router: `navigation.exhaustive.test.ts` — 実物のルーター、偽の裁定者とガード、リンク・戻る / 進む・クエリだけ・フレーム・ガードの許可 / 拒否の全順序。深さ 4（2,516 列、約 1.5 秒）で 4.11.0 のルーターは 4.11.2 の 2 件に最短で落ちる（`link(/b), link(/a)` と `link(/g), link(/g), refuse(oldest)`）。今のルーターは深さ 6（160,363 列）まで清い。
  - #610 protocol: 深さ 6 の最初の実行がメモリ切れ — binder の無いページで、binder プロトコルの保留キューが置いたルート（と `<wcs-head>` の複製）を積み続けた（100 回の移動で 100 件、異なるノードは 2）。キューは文書の中にあるものを 1 回ずつ持ち、flush も文書の中のものだけを渡す。state 4.x の `bind` は切り離された部分木を素通りするので、実害は伸びだけ。core +4 B（20,338 B、残り 142 B）。
  - #611 lint: `<wcs-link>` の現在判定を 80 構成 × 30 URL で列挙して、`wcs/link-query-key-ignored`（warning）— `query-keys` が `to` の付けるキーをどれも名指さないとき（一部を外すのは意図した形なので黙る — 決定の文言より狭めた）。mistake-catalogue の項目（扱いは runtime report、予定なし — 著者が確定）。router の README（英日）に、重複するクエリのキーを `searchParams` は最後の値で、リンクはすべての値で読むこと。
- 準備: PR #612（merge commit 0484b289）。CHANGELOG を `[4.15.0] — 2026-11-03` として締め（要約、Upgrading＝開いたままのページのメモリ・新しい lint の warning は `--strict` で落ちる・外せる回避策は無い）、docs/upgrading-4x.md（日英）に 4.15.0 の節と「4.15.0 でもまだ要るもの」に重複キーの 2 つの読み方、固定版 18 か所を 4.15.0 にした。組み合わせの確認: 変わった 8 パッケージを src から作り、e2e（2 ワーカー）455 件通過、homeroom の 2 件は手元の環境の問題（サーバーが起動しない。4.13.0 / 4.14.0 の dist でも同じ）。
- main で `minor`（run 41580572217）。成功した: 版を上げたコミット 6b74a8b2、タグ `v4.15.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8/8。1 回目で問題なし。
- 公開後の作業（同日）:
  - PR #613（merge commit 970f29f1）: サイズの基準値を 4.15.0 の dist で取り直した（`core.min.js` 20,334 → 20,338 B、分割の core 25,141 → 25,148 B、`index.esm.js` 55,269 → 55,274 B、`auto.min.js` 52,063 → 52,066 B、add-on は 0〜2 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版と数字、Testing に有界全列挙のスイート。拡張を 2.12.0 に（新しい規則 1 つ）。
  - 拡張 2.12.0: 970f29f1 から worktree で作成、試験 1,428、890 ファイル、SHA-256 `e79b8d14bffe53ffc5932e4b03b4f81f4d8cf32698ca71979109a24fdf8a3b4b`。2026-11-04 に著者が公開し、Marketplace の配布物（vspackage）と SHA が一致した。注釈付きタグ `vscode-wcs-v2.12.0`（970f29f1）。
  - wcstack-skill: PR #57（merge commit 10fcd90）で router の参照に `query-keys` で `to` のキーを名指す規則と重複キーの 2 つの読み方、SKILL.md の lint の一覧に新しい code、刻印と固定 URL（7 本とも 200）。注釈付きタグ `v4.15.0`。
  - LP（wcstack.github.io e12d6e2）: リリースの表示、v4.15.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-LHDAv5…`）、大きさは約 77 KB のまま、llms。ローカル 7/7、本番 8/9（app/ の 404 は設計どおり）。
- 残り:
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - 次の有界全列挙のスイート（リストの調停の等価性、`transition-runner` の「ちょうど 1 回」）は未決。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.16.0 の公開（2026-11-04）

- 中身: minor。js-framework-benchmark の partial update の検討から。ページの `` this[`data.${i}.label`] += " !!!" `` は、パスを文字列で組み立てるので lint に読めず、エンジンは呼ぶたびにそれを解析していた。著者の決定 — `$setAll` の別名ではなく独自の `$update`（1 アドレス・添字は厳密・範囲外は fn の前に throw）、core の残りを使ってよい。
  - #616 state: `$update(path, indexes, fn)` — `$resolve` と同じアドレスを読み、`fn(current, ...indexes)` をその行の文脈（`callAt`）で呼んで戻り値を書く。undefined は書かない、関数でない値はそのまま書く、`*` 1 本につき 1 つの添字（#901）、末尾より先は fn の前に `no row`（#3）、readonly と getter の中は fn の前に throw、`**` は拒否。volume の `PATH_APIS`、`createStateAsync` の readonly のビュー。`$setAll` の mapper も書き込む行の文脈で走る（行のハンドラから呼ぶとクリックされた行を読んでいた）。tooling は index-arity・recursion・入れ子書き込みの証拠・型。core +54 B（20,392 B）。
  - #617 lint: `wcs/write-path-missing` がスクリプトの書く入れ子のパス（代入・複合代入・テンプレートリテラル・`$setAll` / `$update`）を、`wcs/read-path-missing` がリストの下のテンプレートリテラル（`` items.${i}.nmae `` → `items.*.nmae`）を確かめる。`collectGetterReads` は任意の収集（templates・writes）を取り、既定では従来の集合のまま。リポジトリのページに報告は無い。
  - 見積もりの誤り: core の増分を最初は scratchpad の写し（tsconfig 無し）で測り、+130〜175 B と水増しして「独自の `$update` は上限を超える」と伝えた。無変更の写しで対照を取って気づき、著者に判断をやり直してもらった（正しくは +19〜54 B）。
- 準備: PR #618（merge commit 0c6a6799）。CHANGELOG を `[4.16.0] — 2026-11-04` として締め（要約、Upgrading＝mapper の文脈・lint の warning は `--strict` で落ちる・外せる回避策＝mapper が自分の行を `$resolve(path, [i])` で読む）、docs/upgrading-4x.md（日英）に 4.16.0 の節、固定版 18 か所。組み合わせ＝state を src からビルドして e2e 2 ワーカー 455 通過、homeroom の 2 件は手元の環境（server exited with 1、4.15.0 と同じ）。
- main で `minor`（run 41697355705）。成功した: 版を上げたコミット e169139d、タグ `v4.16.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 22/22。文書の固定 URL 8/8。1 回目で問題なし。README の未リリースの印はリリースが外した（0 件）。
- 公開後の作業（同日）:
  - PR #619（merge commit 209a8b68）: サイズの基準値を 4.16.0 の dist で取り直した（`core.min.js` 20,338 → 20,392 B、分割の core 25,148 → 25,209 B、`index.esm.js` 55,274 → 55,364 B、`auto.min.js` 52,066 → 52,155 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版と数字。拡張を 2.13.0 に。jsfb のページ（`pages/wcstack-state-4/` と `packages/state/__e2e__/benchmark/`）の `onUpdate` を `$update` に書き換え、ページの中の A/B（4.16.0 の同じ bundle、Chromium、クリックから DOM の変化まで）を jsfb-official の README に記録 — 1k 行 ×4 で 5.20 → 3.90 ms、10k 行 ×1 で 8.80 → 7.50 ms。公式のハーネスは回していない。
  - 拡張 2.13.0: 209a8b68 から worktree で作成、試験 1,440、890 ファイル、SHA-256 `73f9788da7e5b356d67099db1b088c2bead330582a106ddf0a66eccb2b732a4c`。2026-11-04 に著者が公開し、Marketplace の配布物（vspackage）と SHA が一致した。注釈付きタグ `vscode-wcs-v2.13.0`（209a8b68）。
  - wcstack-skill: PR #58（merge commit 2402e1f）で state の参照に `$update` の節と表の行、`$setAll` の mapper の文脈、SKILL.md の lint の一覧、刻印と固定 URL（7 本とも 200）。注釈付きタグ `v4.16.0`。
  - LP（wcstack.github.io fe61cb7）: リリースの表示、v4.16.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json`・jsDelivr・手元の dist の 3 者一致、`sha384-PBI4ek…`）、大きさは約 77 KB のまま、llms。ローカル 7/7、本番 8/9（app/ の 404 は設計どおり）。
- 残り:
  - 上流の js-framework-benchmark へページの変更を出すか（著者の判断）。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - 次の有界全列挙のスイート（リストの調停の等価性、`transition-runner` の「ちょうど 1 回」）は未決。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.17.0 の公開（2026-11-07）

- 中身: minor。2 つの仕事から。
  - 書き込み集合の検査（[docs/script-write-checks.md](../script-write-checks.md)、著者の決定 3 点）。#623: lint がメソッド・setter・getter の書き込みを本体ごとの集合として読み、getter の読み取りと突き合わせる — `wcs/getter-write`（error）、スクリプトの書き込みへの `wcs/path-readonly`（error）、`wcs/setter-cycle`（自分のパスは error・2 つ以上は warning）、`wcs/setter-unobserved`（warning）。ランタイムは `Engine.refuseWrite(path)` で拒んだ書き込みのパスと評価中の getter を名指し（`[wcs/getter-write]`、core +15 B）、`#2` に `[wcs/path-readonly]`、diagnostics の後付けが setter の呼び出しを囲んで `[wcs/setter-cycle]`（64 段で throw）と `[wcs/setter-unobserved]` を出す（core 0 B）。
  - 継ぎ目アプリ music-room（2 巡目の最後の 1 本、audio / midi。著者の決定 5 点 — v4-direction §5.13）。作者（入れ子の `claude -p`、4.16.0 固定）は API キーの残高切れで 98 ターンで止まり、再開せず進めた。#626 audio: リミッターを -6 dBFS の天井に（README のパッチが +5 dBFS で割れていた）、`volume` を 0〜1 に、AudioContext を最初の操作で作る、切断で `voices`・`state` を知らせる（§22）、`[wcs/audio-voices-cut]`。#625 midi: 切断で `devices: []`（§22）、許可が granted なら差し戻された要素が要求し直す、Web MIDI の無いところで接続時に `unsupported`。#627 state: `[wcs/input-undefined]`（core 0 B、`Binding.prototype.apply` を包む）、`#38` にタグと `[wcs/tag-member-unknown]`（core +4 B）。#624 lint: getter の `@type`、`Array.from` の行、名前空間の import の要素、`command.focus` の例。#628 記録、#629 目録の audio / midi 6 項目（151 項目）。
  - 作業は worktree のサブエージェント 4 人（audio・midi・state・lint）。CI で audio の新しい e2e のうち Firefox の「最初のキーで音が鳴る」が落ちた — 出力の無い Linux の Firefox は AudioContext を始めない（`media.cubeb.force_null_context` で再現）。Firefox は出力が無くても成り立つことだけを確かめる形に。
- 準備: PR #630（merge commit 5b683e63）。CHANGELOG を `[4.17.0] — 2026-11-07` として締め（要約、Upgrading＝大きな音のパッチは静かになる・最初の操作で context・midi の入れ直し・外せる回避策）、docs/upgrading-4x.md（日英）に 4.17.0 の節、固定版 18 か所。組み合わせ＝state・audio・midi を src からビルドして e2e 2 ワーカー 463/465（落ちた 2 件は homeroom の「server exited with 1」— 4.16.0 と同じ手元の環境）。
- main で `minor`（run 42334619970）。成功した: 版を上げたコミット 50a495b1、タグ `v4.17.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 21/21（chunk の分かれ方が変わって 1 つ減った）。文書の固定 URL 8/8。1 回目で問題なし。
  - 手元の main に版上げを取り込むとき、ビルドが残した未追跡の chunk が同じ名前でぶつかった（削除は権限で拒否）→ scratchpad へ移してから取り込んだ。
- 公開後の作業（同日）:
  - PR #631（merge commit 6f621033）: サイズの基準値を 4.17.0 の dist で取り直した（`core.min.js` 20,392 → 20,411 B、残り 69 B。分割の core 25,209 → 25,051 B、`index.esm.js` 55,364 → 56,301 B、`auto.min.js` 52,155 → 53,064 B、diagnostics 10,163 → 11,034 B — 間の 640 B の slack は外した）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の版と数字。拡張を 2.14.0 に。
  - 拡張 2.14.0: 6f621033 から worktree で作成、試験 1,467、890 ファイル、SHA-256 `6298d818b374b58669975fe5f32a1d6e45b702a8536d52e61c7da44e97979317`。公開は著者。worktree は junction を `cmd //c rmdir` してから削除。
  - wcstack-skill: PR #59（merge commit 66474d7）で書き込み集合の検査と music-room の分（audio の音量と天井・最初の操作・作り直しの警告、midi の `type`・ベロシティ・入れ直し、`[wcs/input-undefined]`、getter の `@type`）、刻印と固定 URL。注釈付きタグ `v4.17.0`。
  - LP（wcstack.github.io 561141d）: リリースの表示、v4.17.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json` と手元の dist が一致、`sha384-Ll05Tw…`）、大きさは約 78 KB（77 から）、llms。ローカル 7/7、本番 8/9（app/ の 404 は設計どおり）。
- 残り:
  - 拡張 2.14.0 の公開（著者）と、その後のタグ `vscode-wcs-v2.14.0`。
  - music-room の examples/ への取り込み（これまでの継ぎ目アプリと同じくリリースの後）。
  - 2 巡目の 5 本が済んだ。3 巡目か、5.0 の議題（§3.3 の (a)）の準備かは著者の判断。
  - midi の Permissions-Policy で止められた文書が `unsupported` でなく `denied` と読める（§5.3.2）— 次の minor の候補。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - 上流の js-framework-benchmark へページの変更を出すか（著者の判断）。
  - 次の有界全列挙のスイート（リストの調停の等価性、`transition-runner` の「ちょうど 1 回」）は未決。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.18.0 の公開（2026-11-08）

- 中身: minor。2 つの仕事から。
  - signals の速度の検討（[docs/signals-performance-study.md](../signals-performance-study.md)、著者の決定 4 点）。#633: `For` の行の index / current の signal を読まれたときに作る、effect の observers の `Set` を共有、所有されるノードをクロージャなしで登録、`on…` の判定を正規表現なしで、文字の子に目印のコメントを置かない（A・C）。所有者の片付けで、要素が文書にあるときだけリスナーを外す（B′）。`selector(source)`（Solid の createSelector。key は `Map` のキーと同じに比べ、最後の読み手が去った key は忘れる）、ベンチのページはそれで選んだ行を読む。ページ内の JS 時間で 4.17.0 に比べ、行の選択 −80 %、10,000 行の全削除 −21〜23 %、1,000 行の置換 −11〜19 %、1,000 行の追加 −13〜30 %。1,000 行のヒープは 2.99 → 2.63 MB。size-limit（brotli）を 3.1 / 6.2 → 3.3 / 6.5 kB に（`selector` が約 130 B）。依存の辺の配列化（E）とテンプレートの複製は採らない。
  - 継ぎ目アプリ music-room の examples/ への取り込み（#635）。4.17.0 で要らなくなった回避策 5 つを外した（Web MIDI の無いところで接続時に出していた `request()`、lint のためだけの定数の行・`$watch` で写したフィールドの誤り・恒等の `.map`・`@type`）。e2e 34 件（Chromium、7500 + 10 × worker の番号）、作者の Web MIDI のスタンドインと音の探針で、4.17.0 の決定（操作まで context を作らない・-6 dBFS の天井・古い保存データの音）も固定した。取り込みで 4.17.0 の退行が見つかった: `<wcs-audio>` が待っていたグラフを最初の `pointerdown` の中で組み（約 230 ms）、`running` に結んだバナーがクリックの途中で消えてページがずれ、ページで最初のクリックが別の要素に落ちた（作者の e2e の 17 件）。著者の決定（v4-direction §5.14）で #634: 操作が終わってから（`pointerup` / `pointercancel` の後の次のタスク、`keydown` は次のタスク）組む。ついでに、外した要素の操作のリスナーが document に残っていたのも直した（`disconnectedCallback` の中の `getRootNode()` は要素自身）。synth-playground の e2e がこの変更で競争になったので、両方のルートが組み終わるのを待つように直した。
  - #633 と #634 / #635 の CHANGELOG の `[Unreleased]` がぶつかり、#633 に main を取り込んで節を合わせた。組み合わせ（main と同じ木、148a4918）の e2e は audio と signals をビルドし直して 520 件パス。
- 準備: PR #636（merge commit 5d499bba）。CHANGELOG を `[4.18.0] — 2026-11-08` として締め（要約、Upgrading＝signals のリスナーと目印、Added＝`selector`・examples/music-room、Changed＝行ごとの仕事、Fixed＝audio の最初のクリック）、docs/upgrading-4x.md（日英）に 4.18.0 の節、固定版 18 か所。
- main で `minor`（run 42424860437）。成功した: 版を上げたコミット bae090c7、タグ `v4.18.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 21/21。文書の固定 URL 8/8。1 回目で問題なし。
- 公開後の作業（同日）:
  - PR #637（merge commit 42b84843）: サイズの基準値を 4.18.0 の dist で取り直した。state の src は変わっていないので版の文字だけが動いた（`core.min.js` 20,411 B のまま、残り 69 B。分割の core 25,051 → 25,052 B、ssr 5,763 → 5,762 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md の数字と版の行。
  - 拡張: 2.14.0 は 4.17.0 の後（2026-11-07）に著者が公開済みだった（vspackage を解くと 6f621033 の vsix と SHA 一致、`6298d818…`）。記録は「公開待ち」のままだった。拡張は組み込んだ state の版を自分の版として読むので、2.14.0 は 4.18.0 に固定したページに `wcs/lint-version-behind` を出す。タグ `vscode-wcs-v2.14.0` を 6f621033 に付け、#639（2.14.0 の節を 4.18.0 と書き換えた — 誤り）を PR #640（merge commit 7ac4fe90）で直した: 2.14.0 の節を公開時の文面に戻し、4.18.0 から作り直した 2.14.1 を足した。7ac4fe90 から worktree で作成、試験 1,467、890 ファイル、SHA-256 `552fca32b069c579010945e30b433791aa2b9bee83b7613f8e4f7a8050233324`。CLI で 4.18.0 に固定したページは 0 件、4.19.0 は警告。著者が公開し、vspackage の SHA が一致、注釈付きタグ `vscode-wcs-v2.14.1`（7ac4fe90）。
  - wcstack-skill: PR #60（merge commit 1e6faea）で signals の `selector`（選んだ行）と audio の「操作が終わってから作る」、刻印と固定 URL。注釈付きタグ `v4.18.0`。
  - LP（wcstack.github.io 560d289）: リリースの表示、v4.18.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json` と手元の dist が一致、`sha384-liJ0x0…`）、大きさは約 78 KB のまま、llms。ローカル 7/7、本番 8/9（app/ の 404 は設計どおり）。
- 残り:
  - state の版が上がるリリースでは、拡張も作り直さないと `wcs/lint-version-behind` の誤報になる（state の検査が変わらなくても）。
  - 2 巡目の 5 本が済み、取り込みも済んだ。3 巡目か、5.0 の議題（§3.3 の (a)）の準備かは著者の判断。
  - signals の残り: イベントの委譲（`h()` のハンドラの付け方を変える設計）、呼び出しごとの `isDev()`。公式の js-framework-benchmark での計測と、上流へページの変更を出すか（著者の判断）。
  - midi の Permissions-Policy で止められた文書が `unsupported` でなく `denied` と読める（§5.3.2）— 次の minor の候補。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - 次の有界全列挙のスイート（リストの調停の等価性、`transition-runner` の「ちょうど 1 回」）は未決。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.19.0 の公開（2026-11-08）

- 中身: minor。signals の速度の検討の次の候補、イベントの委譲（[docs/signals-performance-study.md](../signals-performance-study.md) §9、著者の依頼）。#642: opt-in の `delegateEvents(types?, root = document)`（`/dom`）。呼んだ後に `h()` が作る要素の `on…` のハンドラ（泡立って composed なイベント）を要素のシンボルのスロットに置き、root に種類ごとに 1 本のリスナー。composed な経路を内から外へ歩き、`currentTarget` と `this` を要素にして呼ぶ。`stopPropagation()` で止め、投げたら報告して続け、shadow root と文書の両方に届くイベントは 1 回だけ歩く。`focus`・`change`・`submit`、touch と wheel（root では passive）、独自のイベントは投げる。既定で off にしたのは、root で呼ぶので先祖のリスナーより後になり、文書の外の要素では呼ばれないため。ベンチのページは `click` を委譲する。
  - 計測: 背景の負荷（CPU の約 37 %）で、ページ単位の A/B は同じビルドどうしで最大 16 % ずれ、対にした ABBA（8 回）でも作成は −8〜+47 % と読めなかった。全削除は 8 回中 7 回速い（−6 %）。そこで仕事そのものを 1 つのページで交互に測った: 1,000 行に 2,000 本のハンドラで、リスナーと片付けは約 2.3 ms、スロットは約 0.2 ms（4 倍 CPU）— 1,000 行の作成の 7〜9 %。最初の「上限 −24 %」は揺れで膨らんでいた。
  - js-framework-benchmark の注釈 801（明示的な委譲）は、アプリのコードが target を調べて行を見分ける実装（strve-rv の直す前、kerfjs、openelement、re）に付き、フレームワークの委譲を opt-in で使って行ごとにハンドラを書く実装（vue-vapor の `.delegate`、miso-js の `delegator`）には付いていない。ベンチのページは後者の形。
  - `./dom` は brotli で +376 B（6.40 → 6.78 kB、size-limit の上限を 6.9 kB に）。e2e `signals-delegate`（Chromium と Firefox）。
- 準備: PR #643（merge commit 9968d7bf）。CHANGELOG を `[4.19.0] — 2026-11-08` として締め、docs/upgrading-4x.md（日英）に 4.19.0 の節（呼ばないページは何も変わらない）、固定版 18 か所。組み合わせ＝main は #642 の CI が試した木そのもの（signals をビルドし直して e2e 528 件）。
- main で `minor`（run 42441434019）。成功した: 版を上げたコミット 01d531fc、タグ `v4.19.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Added を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 21/21。文書の固定 URL 8/8。1 回目で問題なし。
- 公開後の作業（同日）:
  - PR #644（merge commit 9cfc9976）: サイズの基準値を 4.19.0 の dist で取り直した（state の src は変わらず版の文字だけ: devtools 2,519 → 2,516 B、ssr 5,762 → 5,764 B、`core.min.js` 20,411 B のまま、残り 69 B）。CLAUDE.md / AGENTS.md。拡張を 2.14.2 に — 規則は 2.14.1 と同じで、4.19.0 に固定したページに `wcs/lint-version-behind` を出さないための作り直し（2.14.1 の教訓）。
  - 拡張 2.14.2: 9cfc9976 から worktree で作成、試験 1,467、890 ファイル、SHA-256 `7b97164df47fc24204bf1ecd9fef0f7b3c59c777e0fec7b2c2b763547774b3f6`。CLI で 4.19.0 に固定したページは 0 件、4.20.0 は警告。著者が公開し、vspackage の SHA が一致、注釈付きタグ `vscode-wcs-v2.14.2`（9cfc9976）。
  - wcstack-skill: PR #61（merge commit 9f7d014）で signals の `delegateEvents`（大きなリストでの使い方、`<tbody>` に 1 本のハンドラで target を調べる書き方はしない、既定で off の理由）、刻印と固定 URL。注釈付きタグ `v4.19.0`。
  - LP（wcstack.github.io a24bedd）: リリースの表示、v4.19.0 の一文（日英）、固定版、ステップ 16 の integrity（`sri.json` と手元の dist が一致、`sha384-qv/x+v…`）、大きさは約 78 KB のまま、llms。ローカル 7/7、本番 8/9（app/ の 404 は設計どおり）。
- 残り:
  - 委譲の効き目を、静かなマシンか公式の js-framework-benchmark で測ること。上流へページの変更を出すか（著者の判断）。
  - ~~3 巡目の継ぎ目アプリか、5.0 の議題（§3.3 の (a)）の準備かは著者の判断。~~ → 2026-11-08、著者が 3 巡目に決めた（[v4-direction-2026-10.md](../v4-direction-2026-10.md) §3.2 の「3 巡目」・§5.15）。1 本目は「自分のものでないページ」（htmx や Turbo と同居するアイランド）。
  - midi の Permissions-Policy で止められた文書が `unsupported` でなく `denied` と読める（§5.3.2）— 次の minor の候補。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - 次の有界全列挙のスイート（リストの調停の等価性、`transition-runner` の「ちょうど 1 回」）は未決。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.20.0 の公開（2026-11-09）

- 中身: minor。3 巡目の継ぎ目アプリの 1 本目 community-hall（[v4-direction-2026-10.md](../v4-direction-2026-10.md) §3.2・§5.16、[seam-apps.ja.md](../seam-apps.ja.md)）— htmx 2 の CMS のサイトの上の wcstack のアイランドと、自分の wcstack 4.17 を動かす Turbo のサイトに置くウィジェット。作者の 23 件の引っかかりと 14 件の間違いを 4.19.0 の dist で再現してから分類し、著者が 6 つの問いを推奨どおりに決めた。
  - #648（state）: `<wcs-state src>` が同じモジュールのオブジェクトを共有して書き換えていた（3.x から。DCC とコンポーネントのインスタンスも）→ 2 つ目からは別の断片を付けて import（Chromium・Firefox・WebKit・Node で評価し直すのを確かめた、core +30 B）。htmx の入れ替えの 2 回に 1 回 volume が拒否された → 始めるときに決める。`[wcs/inserted-unbound]`・`[wcs/rendered-copy]`・`#43` の文面（diagnostics）。binder プロトコルの版 2 の `release(subtree)` を新しい `release` add-on に（core 0 B）。数の表示の族が `undefined` / `null` を素通し。docs/islands.md（+ ja）、state README の「Inserting markup yourself」、binder-protocol-design.md §10（D7 を改めた）。最初の CI で e2e の `state-address-gc` が落ちた — `[wcs/inserted-unbound]` の 1 秒の timer の closure が root を強く握り、外したツリーが回収されなかった。WeakRef に直した（3b7ce613）。
  - #649（lint、worktree のエージェント）: `{{ }}` は束縛されるところだけ（`enableMustache: false` に従う、属性値・コメント・`<head>` は束縛でない、`<head>` の束縛は warning — 頼んだ範囲の外、著者に伝えてそのまま）、`wcs/state-absent`、JSDoc の添字の型、コメントの束縛ごとの info をやめた、glob の展開、`wcs/link-router-missing`。
  - #650（記録）・#651（目録に 9 項目、計 162 件）。
- 準備: PR #652（merge commit a5c347a8）。CHANGELOG を `[4.20.0] — 2026-11-09` として締め（変わったパッケージの一文を足した）、docs/upgrading-4x.md（日英）に 4.20.0 の節と「4.20.0 でもまだ要るもの」2 件、固定版 18 か所。組み合わせ＝#652 の CI（wcs-validate は state をソースから作り、新しい lint で全ページを読む）。
- main で `minor`（run 42535070936）。成功した: 版を上げたコミット c192adaf、タグ `v4.20.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約・Upgrading・Added・Changed・Fixed を足した）。
  - npm 49/49・`latest` 49/49・来歴証明 49/49。SRI 44/44。分割エントリのダイジェスト 23/23（`release` の add-on の分だけ増えた）。文書の固定 URL 8/8。1 回目で問題なし。
- 公開後の作業（同日）:
  - PR #653（merge commit 97e5388b）: サイズの基準値を 4.20.0 の dist で取り直した — `core.min.js` 20,441 B（残り 39 B）、diagnostics 12,140 B（リリースまでの slack 800 B を外した）、`release` 528 B、分割の core 24,761 B、`index.esm.js` 57,711 B、`auto.min.js` 54,375 B。結合の基準値は変わらず。CLAUDE.md / AGENTS.md。拡張を 2.15.0 に（lint の community-hall の規則）。
  - 拡張 2.15.0: 97e5388b から worktree で作成、試験 1,498、890 ファイル、SHA-256 `fa5d908b7ae61691e476e62c28b043362a1c0b52ca61876d29f15e98e89841cc`。CLI で 4.20.0 に固定したページは 0 件、4.21.0 は警告、`<wcs-router>` の無いページの `<wcs-link>` に `wcs/link-router-missing`。公開は著者。
  - wcstack-skill: PR #62（merge commit 8c3b92d）で `references/islands.md`（ページを持たないとき — 入れ替わる body の中のルート、差し込みを binder に渡す・捨てるときに `release()`、履歴のキャッシュを切る、テンプレートの外の `hx-*`、scoped registry のウィジェット）、`<wcs-link>` をルーターのページに限る、失敗の表に 3 行、lint の新しい規則、数の filter と `src` の要素ごとの評価、刻印と固定 URL。注釈付きタグ `v4.20.0`。
  - LP（wcstack.github.io 250c3be）: リリースの表示、v4.20.0 の一文（日英、islands の案内へのリンク）、固定版、ステップ 16 の integrity（`sri.json`、`sha384-B34hyk…`）、大きさを約 79 KB に（81,187 B）、llms。ローカル 7/7、本番 8/9（app/ の 404 は設計どおり）。
- 残り:
  - ~~拡張 2.15.0 の公開（著者）と、その後のタグ `vscode-wcs-v2.15.0`。~~ → 2026-11-10、著者が公開。Marketplace の vspackage の SHA-256 が手元の vsix と一致（`fa5d908b…`）、注釈付きタグ `vscode-wcs-v2.15.0`（97e5388b）。
  - ~~community-hall を examples/ に取り込み、e2e の spec を付ける（回避策を外して確かめる）。~~ → #655（b3c203ee）。取り込みの spec が、案内の htmx の例が渡したものだけを手放し、サーバーが最初に描いた中身を残す欠陥を捕まえた（README・islands・skill #63 で直した。CHANGELOG [Unreleased]）。
  - `bootstrapXxx(config, registry)` の第 2 引数は 50 本の README のうち 5 本にだけある（案内には書いた）。
  - 古いルートが歩いた入れ物の中の領域に新しいルートを置くと、その入れ物を飛ばす（走査の印が全エンジンに共通）。community-hall は当たらなかった。
  - 3 巡目の 2 本目「壊れたアプリを直す作者」。入れ子の作者の claude.ai のログインが 2026-11-12〜15 に切れる（`claude auth login`）。
  - 委譲の効き目を、静かなマシンか公式の js-framework-benchmark で測ること。上流へページの変更を出すか（著者の判断）。
  - midi の Permissions-Policy で止められた文書が `unsupported` でなく `denied` と読める（§5.3.2）— 次の minor の候補。
  - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID の方法へ移す。
  - 次の有界全列挙のスイート（リストの調停の等価性、`transition-runner` の「ちょうど 1 回」）は未決。
  - content mapper（TypeScript 7.1 の stable の後の最初の minor。draft の #523、#524）。
  - 長期サポート版は保留（著者の判断）。npm の `next` は 4.0.0 のまま。

### 4.21.0 の公開（2026-11-10）

- **中身**: minor。3 巡目の継ぎ目アプリの 2 本目、ledger-repair（[v4-direction-2026-10.md](../v4-direction-2026-10.md) §3.2・§5.17、[seam-apps.ja.md](../seam-apps.ja.md)）。
  - 仕立て: 目録の誤りを 10 件仕込んだ `family-ledger` を、書いていない保守担当に、利用者の報告 8 件と一緒に渡した。作者が使えたのはコンソール・lint・`<wcs-devtools>`・文書だけ。
  - 結果: 10 件とも直し、もとの例の本物の不具合も 2 件見つけた。主張はどれも 4.20.0 の dist で再現してから分類し、著者が 6 つの問いを推奨どおりに決めた。
  - #657（examples）: レシートの上げ直しで写真が落ちていたのを直した。最初の直しは、編集ページへのページ自身の移動に離れるときの確認を出させてしまったので、それも直した。オフラインで月が消えるのと、CSV の文面も直した。e2e は 15 件。
  - #658（state）: diagnostics が getter のリストの行を見るようにした。空のリストは、行が届いたら検査し直す（core 0 B、diagnostics +147 B）。
  - #659（lint、worktree のエージェント）: 新しい規則 `wcs/session-read-at-module-top`（ガードのモジュールでは error、state のモジュールでは warning）と `wcs/event-token-unbound`。`wcs/submit-without-prevent` と `wcs/tag-package-missing` を error に上げた。行のフィールドに「もしかして」を付けた。その場で変えたリストの行に誤報を出さないようにした。`wcs/array-index-assign` の文面を直した。目録に `event-token-unbound` を足した。
  - #660（devtools、worktree のエージェント）: 失敗を数え、失敗だけを表示できるようにし、`unresolved` の印を付けた。README は open の shadow root と書いた。調べると、失敗は timeline に届いていた（72 行の中の 2 行）ので、「目立たない」を直した。
  - #661: 記録。
- **準備**: PR #662（merge commit 40701553）。
  - CHANGELOG を `[4.21.0] — 2026-11-10` として締め、要約を足した。
  - docs/upgrading-4x.md（日英）に 4.21.0 の節を足し、要らなくなった回避策を 1 つ書いた。固定版 18 か所を動かした。
- **main で `minor`（run 42715218842）**: 成功した。版を上げたコミット 1fdad451、タグ `v4.21.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証の 1 回目では、`@wcstack/signals` と `wcstack` が registry にまだ見えなかった（47/49、4.14.0 と同じ）。待ってから確かめ直した結果: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 23/23・文書の固定 URL 8/8。
- **公開後の作業**:
  - PR #663（merge commit 16179e86）: サイズの基準値を 4.21.0 の dist で取り直した。`core.min.js` 20,441 B（変わらず、残り 39 B）、diagnostics 12,287 B、分割の core 24,753 B、`index.esm.js` 57,849 B、`auto.min.js` 54,531 B。slack は付けていなかった。結合の基準値は変わらず。あわせて CLAUDE.md / AGENTS.md を更新し、拡張を 2.16.0 にした。
  - 拡張 2.16.0: 16179e86 から worktree で作った。試験 1,523 件、890 ファイル、SHA-256 `f9f8b44d63679b9bd648f8357106636ca2cb6ba6c5815d6dc476e3cee1d9304f`。CLI で確かめた: 4.21.0 に固定したページは 0 件、4.22.0 は警告、最上位で読むガードは `wcs/session-read-at-module-top` の error。公開は著者。
  - wcstack-skill: PR #64（merge commit 6923269）。
    - 合格の線を「`--errors-only` が 0、かつ warning はすべて直すか説明する」にした（§5・CI の形・失敗の表の前置きをそろえた）。
    - lint の 4.21 の規則、失敗の表のガードと `status` の watch の行に lint の code を足した。
    - 実行時の getter のリストの行の検査、DevTools のこと、刻印と固定 URL。
    - 注釈付きタグ `v4.21.0`。
  - LP（wcstack.github.io d5c118e）: リリースの表示、v4.21.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-6sF7IW…`、81,338 B ＝約 79 KB）、llms。ローカルの検査 7/7。
- **残り**:
  - ~~拡張 2.16.0 の公開（著者）と、その後のタグ `vscode-wcs-v2.16.0`。~~ → 2026-11-11、著者が公開した。Marketplace の vspackage の SHA-256 は手元の vsix と一致した（`f9f8b44d…`）。注釈付きタグ `vscode-wcs-v2.16.0` を 16179e86 に付けた。
  - hook protocol の文書（docs/devtools-hook-protocol.md）に、4.0 が `state:path-unresolved` に載せる `stateElement` が無い。
  - 二人の予算は後勝ち（ledger-repair の U5、記録だけ）。
  - 3 巡目の 3 本目「入力の重い業務フォーム」。入れ子の作者の claude.ai のログインが 2026-11-12〜15 に切れる（`claude auth login`）。
  - 4.20.0 から持ち越したもの:
    - `bootstrapXxx(config, registry)` は 50 本の README のうち 5 本にだけ。
    - 古いルートが歩いた入れ物を、新しいルートが飛ばす。
    - midi の Permissions-Policy が `denied` と読める。
    - 拡張の公開を 2026-12-01 より前に Microsoft Entra ID へ移す。
    - 次の有界全列挙のスイート。
    - content mapper（#523・#524）。
    - 長期サポート版（保留）。npm の `next` は 4.0.0 のまま。

### 4.22.0 の公開（2026-11-12）

- **中身**: minor。継ぎ目アプリではなく、著者の提案から始めた `@wcstack/state` のスクリプトの 2 つの書き方。
  - 行からの相対パス: 行について評価されるスクリプトの中の `this[".name"]` は、その行の下のパス（`get "users.*.fullName"()` の中では `this["users.*.name"]`）。`for:` テンプレートの `.name` と同じ展開。
  - 1 つのアクセサを複数のパスに宣言する: `get "users.*.fullName,employees.*.fullName"()`。絞り込んだ写し（`for: shown`）の行に、元のリストと同じ行のアクセサを持たせるのにも使える。
- **著者の決定（2026-11-12）**: 試作を scratchpad の写しで作り、無変更の対照（20,441 B、コミット済みの dist と一致）と比べてから、著者が決めた。
  - 相対の基準は行（HTML と同じ）。getter の親パスではない。行から呼ばれたメソッドでも動く。
  - 受けるのは、ループ文脈から添字を取る所だけ: `this[...]`・`$getAll`・`$eq`・`$dependOn`・`$postUpdate`。`$resolve`・`$setAll`・`$update` は受けない。
  - 展開はリストごとにキャッシュする。キャッシュなしでは、相対の読みが 2 つある getter の評価が約 2 倍かかった（246 → 521 ns）。キャッシュありは 263 → 288 ns。
  - 複数パスへの宣言はカンマ列挙。波括弧の形（`{users.*,employees.*}.fullName`）は、相対パスと合わせると core の残り 39 B に収まらなかった（+51〜66 B）。
  - カンマの前後の空白は書けない。空白を取り除く形は core の残りを使い切った（+39 B）。
- **実装**: PR #667（merge commit ca7df5bd）。
  - core は +36 B で 20,477 B（上限まで 3 B）。`expandPath` を `dom/plan.ts` から `engine.ts` へ移した: engine が `dom/plan.ts` を import すると束の順が変わり、core が 76 B 増えた。
  - diagnostics は +366 B で 12,653 B。一度 28 B 超えたので、slack は付けずに、実行時の文面 2 つを短くして収めた（公開時の上限まで 3 B だった）。
  - scopes: ボリュームは相対パスをエンジンに任せ、列挙したパスをどれもマウントパスの下に宣言する。マウントしたコンポーネントは、列挙した名前を自分のキーとして数える（数えないと、`get "double,twice"()` の名前がツリーのキーと見なされ、ホストとの間で互いを無効化し続けた）。
  - diagnostics: `[wcs/accessor-list-syntax]`（空白・空の項目のあるキーで初期化を失敗させる）、`[wcs/accessor-list-path]`（複数のリストに宣言したアクセサの本体のフルパスを、宣言時に 1 回警告する）。
  - lint: 相対パスを行の下のパスとして読み、列挙したキーをパスごとの宣言として読む。新しい規則 `wcs/accessor-list-syntax`・`wcs/accessor-list-path`（どちらも error）。`wcs/wildcard-rank` は、行のものでないアクセサの相対パスと、`$resolve`・`$setAll`・`$update` に渡した相対パスでは error。メソッドの中の相対パスは検査しない。
  - 誤りの目録に 4 件（どれも実行時が報告する）。リポジトリの全ページへの lint の結果は、4.21.0 の lint と同じだった。
- **準備**: PR #668（merge commit cf82f902）。CHANGELOG を `[4.22.0] — 2026-11-12` として締め、docs/upgrading-4x.md（日英）に 4.22.0 の節と、要らなくなった回避策を書いた。固定版 18 か所を動かした。
- **main で `minor`（run 43110634757）**: 成功した。版を上げたコミット 0f5968b7、タグ `v4.22.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証は 1 回目で済んだ: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 23/23・文書の固定 URL 8/8。
- **公開後の作業**:
  - PR #669（merge commit e47c0c14）: サイズの基準値を 4.22.0 の dist で取り直した。`core.min.js` 20,477 B（残り 3 B）、diagnostics 12,653 B、scopes 9,037 B、分割の core 24,798 B、`index.esm.js` 58,337 B、`auto.min.js` 55,016 B。slack は付けていない。結合の基準値は変わらず。あわせて CLAUDE.md / AGENTS.md を更新し、拡張を 2.17.0 にした。
  - 拡張 2.17.0: e47c0c14 から worktree で作った（依存は `npm ci`。junction は npm の作る 1 つだけで、外してから worktree を消した）。試験 1,553 件、890 ファイル、SHA-256 `0694ff1690c376231737a830ec88739811886c0172e882ff16acd7a14cab12aa`。CLI で確かめた: 4.22.0 に固定したページは 0 件、4.23.0 は警告、4 つの誤り（空白入りの列挙キー・複数リストのアクセサのフルパス・行の無い相対パス・`$update` に渡した相対パス）はどれも error。公開は著者。
  - wcstack-skill: PR #65（merge commit 07ebe00）。状態の設計の節に 2 つの書き方と、絞り込んだ写しの行に元のリストのアクセサが無いこと。lint の節に新しい code。`references/state-binding.md` §6 の例と規則。刻印と固定 URL。公開された 4.22.0 の束と `@wcstack/lint@4.22.0` で例と誤りの報告を確かめた。注釈付きタグ `v4.22.0`。
  - LP（wcstack.github.io ce98e4c）: リリースの表示、v4.22.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-an261e…`、gzip 81,859 B ＝約 80 KB）、llms。ローカルの検査 7/7。
- **残り**:
  - ~~拡張 2.17.0 の公開（著者）と、その後のタグ `vscode-wcs-v2.17.0`。~~ → 著者が公開した。2026-11-15 に確かめた: Marketplace の vspackage の SHA-256 は手元の vsix と一致した（`0694ff16…`）。注釈付きタグ `vscode-wcs-v2.17.0` を e47c0c14 に付けた。
  - core の残りは 3 B、diagnostics の残りは公開時 3 B（基準値を取り直したので、今は +3 % の余裕がある）。次に core に手を入れるときは、上限を上げるか、core から何かを出す。
  - `packages/wcstack` の README（AI 向けの手引き）には、2 つの書き方を書いていない。
  - 4.21.0 から持ち越したもの: 二人の予算は後勝ち（記録だけ）、3 巡目の 3 本目「入力の重い業務フォーム」、`bootstrapXxx(config, registry)` の README、古いルートが歩いた入れ物、midi の Permissions-Policy、拡張の公開を 2026-12-01 より前に Microsoft Entra ID へ移す、次の有界全列挙のスイート、content mapper（#523・#524）、長期サポート版（保留）。

### 4.23.0 の公開（2026-11-15）

- **中身**: minor。継ぎ目アプリ ekiden-entry（3 巡目の 3 本目、入力の重い業務フォーム — 市の駅伝のチーム参加申込、日本語）から。発見と著者の決定は [docs/seam-apps.ja.md](../seam-apps.ja.md) の「ekiden-entry」と [docs/v4-direction-2026-10.md](../v4-direction-2026-10.md) §5.18。
  - `@wcstack/state`: `forms` add-on。変換中（IME）の欄に書く束縛を預かる、`input` イベントなしで入った値を `change` と送信の前に state に届ける、reset の後でフォームと state を合わせる。diagnostics の `[wcs/form-control-one-way]`。
  - I/O ノード 34 個: `connectedMoveCallback`。`moveBefore()` での移動は切断でなくなった（タイミング契約 §25）。`<wcs-fetch>` の `[wcs/fetch-body-gone]`。
  - `@wcstack/router`: 遅いガードがページの読み込みをリダイレクトした先のルートを束縛する。ガードの import の失敗は `blob:` が基準であることを言う。
  - lint: `wcs/radio-name-shared`・`wcs/number-written-as-string`・`wcs/two-way-output-filter`（warning）。読めない値のキーは info を 1 回。`attr.*` の boolean の文面。
  - 文書: `docs/forms.md`（日英）。
- **著者の決定（2026-11-14）**: 5 つの問いを推奨の案に決めた（§5.18）。決定と違えた所は 3 つで、公開の前に著者に報告した。
  - `connectedMoveCallback` を入れたのは 34 個（問いでは 49 ファイル）。周りを読むノードは、移動で仕事の相手が変わるので外した。
  - `forms` add-on は、送信の前にも欄を検査する（イベントなしで入った値）。
  - lint の目録の新しい 3 項目は「実行時に知らせる」に分類した（予定は無い）。
- **実装**: ルーター #671（merge commit 02bde416）、state #672（5dd2bb71）、I/O #673（58653d12）、lint #674（b0ec9691。作業ツリーのエージェントが実装）、記録 #675（7bec8720）、目録 #676（e390b918）。
  - core は 20,477 B のまま（上限まで 3 B）。`forms` は 981 B。`Engine.applyBinding` と `Binding.writeBack` を包み、残りはルートのリスナー。
  - `forms` は core から `hooks.ts` だけを import する。`dom/view.ts` を import すると、分割ビルドの core のチャンクが 1 つ増えた（ファイルごとの gzip で +960 B）。エンジンのクラスは最初のエンジンから取り、束縛の種類の番号は自分で持つ（テストが `dom/view.ts` と比べる）。`parser/raiseError.ts` の副作用 import は、`hooks.ts` と同じチャンクに保つため（無いと +222 B と要求 1 つ）。
  - diagnostics は +475 B で 13,128 B。リリースまでの間、基準値に 256 B の slack を付けた。
  - 速度: CPU 4 倍の A/B（`bench/inpage-ab.mjs`、8 ページ × 30 回）で、update10k が ×0.96、create1k が ×1.02。どちらもばらつきの内。
  - 確かめ方: 本物の変換は Chromium の CDP で。`change`・送信・reset は Chromium・Firefox・WebKit で。Firefox と WebKit の本物の IME は動かせない（預かった束縛は `compositionend` の 1 タスク後に当てるので、最後の `input` が前でも後でも同じに動く）。
  - `docs/forms.md` の書き方は、全部 Chromium で動かしてから載せた。1 つ誤りがあって直した: `command.fetch:` は同じ更新の束縛より先に走るので、本文が 1 回遅れる（正しくは `body` → `trigger`）。目録の項目にした。
  - e2e: `io-move-row`（Chromium と Firefox。4.22.0 の dist では落ちる）。各パッケージの `connectedMove.test.ts`（happy-dom には `moveBefore()` が無いので、クラスがコールバックを持つことを見る）。
  - lint の新しい規則は、リポジトリの例に本物を 10 件見つけた（`examples/synth-playground` のスライダーが state の数を文字列にしていた）。`valueAsNumber:` に直した。
- **準備**: PR #677（merge commit a053997b）。CHANGELOG を `[4.23.0] — 2026-11-15` として締め、docs/upgrading-4x.md（日英）に 4.23.0 の節と、要らなくなった回避策、まだ要るもの（Safari、Enter の IME の確認、自作部品の reset と宣言）を書いた。固定版 18 か所を動かした。
- **main で `minor`（run 43633726044）**: 成功した。版を上げたコミット b324a2d4、タグ `v4.23.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証は 1 回目で済んだ: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24（`forms` が増えた）・文書の固定 URL 8/8。
- **公開後の作業**:
  - PR #678（merge commit 026b5b8d）: サイズの基準値を 4.23.0 の dist で取り直した。`core.min.js` 20,477 B（残り 3 B）、diagnostics 13,128 B、`forms` 981 B、分割の core 24,798 B、`index.esm.js` 59,472 B、`auto.min.js` 56,109 B。diagnostics の slack は落とした。結合の基準値は変わらず。あわせて CLAUDE.md / AGENTS.md を更新し、拡張を 2.18.0 にした。
  - 拡張 2.18.0: 026b5b8d から worktree で作った（依存は `npm ci`。junction は npm の作る 1 つだけで、外してから worktree を外した）。試験 1,608 件、890 ファイル、SHA-256 `cc6407eb609b31f6f41259e16b70b9705973964b768b3825faab57187a992f43`。CLI で確かめた: 4.23.0 に固定したページで新しい規則 2 つと info が出る、4.24.0 は警告。公開は著者。
  - wcstack-skill: PR #66（merge commit 5ecd295）。`references/forms.md`（新規）、落とし穴の表に 9 行、ガードの import と `<wcs-link>` の `class`、add-on の名前、`<wcs-fetch>` の本文、刻印と固定 URL。公開された 4.23.0 の束と `@wcstack/lint@4.23.0` で、書き方と誤りの報告を確かめた。注釈付きタグ `v4.23.0`。
  - LP（wcstack.github.io 2fcada2）: リリースの表示、v4.23.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-GxPxbg…`、gzip 83,488 B ＝約 82 KB）、llms。`llms-full.txt` に `islands.md` と `forms.md` を含めた（SKILL.md が指すのに入っていなかった）。ローカルの検査 7/7、本番 8/9（落ちる 1 件は、これまでと同じく、アプリのページが呼ぶ API が Pages に無いため）。
  - 例の取り込み: PR #679（merge commit 2f1cc3c4）。`examples/ekiden-entry` と `e2e/tests/ekiden-entry.spec.ts`（Chromium 15 件、うち 2 件は Firefox でも）。4.23.0 で要らなくなった回避策（変換中の欄を飛ばすコード、ガードに任せられなかった最初のナビゲーション）を外した。取り込みの中で新しい欠陥は見つからなかった。
- **残り**:
  - ~~拡張 2.18.0 の公開（著者）と、その後のタグ `vscode-wcs-v2.18.0`。~~ → 2026-11-15、著者が公開した。Marketplace の vspackage の SHA-256 は手元の vsix と一致した（`cc6407eb…`）。注釈付きタグ `vscode-wcs-v2.18.0` を 026b5b8d に付けた。
  - core の残りは 3 B のまま。
  - Safari には `moveBefore()` が無い: 動いた行の中の I/O ノードは今も要求を失う（文書に書いた）。全ブラウザで直す案（切断の後始末をマイクロタスクで判定する）は、§22 の変更になるので採らなかった。
  - 設計の問い（記録だけ）: ハンドラは、要素がどのパスに束縛されているかを尋ねられない。
  - 記録だけ: 空にした `valueAsNumber:` の欄の `NaN`、別のファイルの `static wcBindable` を lint が読まないこと、動く行の中の `<wcs-audio>`、数と `null` を渡した `attr.*` の文面。
  - 止める目安には当たっていない。3 巡目の次は 4 本目「大きなリストとスクロール」。
  - 4.22.0 から持ち越したもの: `packages/wcstack` の README の 2 つの書き方、ほか 4.21.0 からの持ち越し（拡張 2.17.0 のタグは、上のとおり付けた）。

### 4.24.0 の公開（2026-11-15）

- **中身**: minor。継ぎ目アプリ town-archive（3 巡目の 4 本目、大きなリストとスクロール — 市の写真 12,000 点のアーカイブ、公開側は state＋router、職員の表は signals）から。発見と著者の決定は [docs/seam-apps.ja.md](../seam-apps.ja.md) の「town-archive」と [docs/v4-direction-2026-10.md](../v4-direction-2026-10.md) §5.19。
  - `@wcstack/state`: 行の中でカスタム要素（`<wcs-link>`）の後ろにある要素の委譲ハンドラが、自分のものになる。アクセサの組を通って届いた要素の最初の値でも `$watch` が発火する（temporal）。diagnostics の `[wcs/body-binding]`。
  - `@wcstack/fetch`: `<wcs-infinite-scroll>` は、番兵が画面に残っている間、`url` が書かれた・変わったときと要求が終わったときにも target を実行する（タイミング契約 §26）。`<wcs-fetch>` の `fetch(url, init)`。root は id でもセレクタでも受け、見つからない・スクロールしない root と、単位の無い `root-margin` を言う。
  - `@wcstack/intersection`: root は セレクタでも id でも受ける。`[wcs/intersect-root]` と `[wcs/root-margin-unit]`。
  - `@wcstack/router`: `<wcs-link>` の `to` プロパティ。README に、ルートの外に置いた一覧へ戻る作り方（行のフラグメントへ遷移する）。
  - lint: `wcs/body-binding`・`wcs/link-handler`（error）、`wcs/root-margin-unit`（warning）。1 つの JSDoc の中の複数の `@typedef`、入れ子の関数の `currentTarget`、ウィンドウや文書を読む getter。
  - 文書: `docs/long-lists.md`（日英）。
- **著者の決定（2026-11-15）**: 6 つの問いを推奨の案に決めた（§5.19）。
- **実装**: state #682（merge commit fbd99e37）、I/O #683（d7093864）、lint #684（fd4950d3。作業ツリーのエージェントが実装）、ルーター #685（0a0cd532）、記録 #686（254c1f76）、目録と準備 #687（41a499aa。目録は 198 項目）。
  - core は 20,474 B（上限まで 6 B）。委譲ハンドラの直しで 3 B 減った: `shifts()` が兄弟と親を 1 つのループで歩く。`<body>` 自体を束ねる案は +12 B で上限を超えるので採らなかった。
  - temporal は +78 B、diagnostics は +169 B で 13,297 B。
  - 作者の主張のうち 3 つは再現しなかった（state 越しのループが遅い、スクロールのアンカーで一覧が下に張り付く、2,700 枚で 1 ページ 880 ms）。`<wcs-intersect>` の observer の共有は、測って入れなかった。
  - e2e: `state-link-row-handlers`、`fetch-infinite-scroll`（Chromium と Firefox）。
- **準備**: PR #687 に含めた。CHANGELOG を `[4.24.0] — 2026-11-15` として締め、docs/upgrading-4x.md（日英）に 4.24.0 の節を書き、固定版 18 か所を動かした。公開の前に、版を 4.24.0 にしてローカルでビルドし、core が 20,474 B のままなのを確かめた。
- **main で `minor`（run 43697038347）**: 成功した。版を上げたコミット 5bb374b9、タグ `v4.24.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証は 1 回目で済んだ: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・文書の固定 URL 8/8。
- **公開後の作業**:
  - PR #688（merge commit e0e7883e）: サイズの基準値を 4.24.0 の dist で取り直した。`core.min.js` 20,474 B（残り 6 B）、diagnostics 13,297 B、temporal 3,929 B、scopes 9,041 B、分割の core 24,801 B、`index.esm.js` 59,677 B、`auto.min.js` 56,330 B。結合の基準値は変わらず。あわせて CLAUDE.md / AGENTS.md を更新し、拡張を 2.19.0 にした。
  - 拡張 2.19.0: e0e7883e から作った。新しい worktree は作らず、lint の実装に使った worktree（`agent-a859fd1943ce54c04`）をそのコミットに移して使った（依存は入っていたもの。lock の差は版の 2 行だけ）。試験 1,634 件、890 ファイル、SHA-256 `bba7a274a6269ad83b9fa6688e76d6f03fe16fbd30c1ec87edabc32804da9e37`。vsix の中の `server.cjs` と `cli.cjs` に新しい 3 規則があるのを確かめた。公開は著者。
  - wcstack-skill: PR #67（merge commit 7f1344a）。`references/long-lists.md`（新規）、落とし穴の表に 4 行（`<body>` の `data-wcs`、`<wcs-link>` の `on*:`、無限スクロール、同じハンドラでの url と `command.fetch:`）、IME の行の向きの訂正、`<wcs-infinite-scroll>` を先に案内、`<wcs-sse>` の `data`、`<wcs-link>` と行へ戻るリンク、`fetch(url, init)`、刻印と固定 URL。公開された 4.24.0 の束で、無限スクロールの例・絞り込みでの中断・行のフラグメントへのリンク・`to:` を Chromium・Firefox・WebKit で確かめ、`@wcstack/lint@4.24.0` が 3 つの規則を出すのを確かめた。注釈付きタグ `v4.24.0`。
  - LP（wcstack.github.io 43b1569）: リリースの表示、v4.24.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-8jLw8U…`、gzip 84,616 B ＝約 83 KB）、llms。`llms-full.txt` に `long-lists.md` を含めた。ローカルの検査 7/7、本番 8/9（落ちる 1 件は、これまでと同じく、アプリのページが呼ぶ API が Pages に無いため）。
  - 例の取り込み: PR #690（merge commit 65b86bd4）。`examples/town-archive` と `e2e/tests/town-archive.spec.ts`（Chromium 32 件、うち 3 件は Firefox でも。ポートは 8100 + 10 × ワーカーの番号）。4.24.0 で要らなくなった回避策を外した（url の `$watch` からの要求、`$connectedCallback` での最初の幅、state の横の生の配列）。アプリの単体テスト 29 件（npm の `@wcstack/testing` 4.24.0）、lint は `--strict` で 0 件。`packages/fetch/examples/infinite-scroll` を README の形にした（`url` は state から、「Try again」、番兵はリストの直後）。
  - **取り込みの中で欠陥が 1 つ見つかり、直した: PR #689（merge commit d08cbeb4）。** `<wcs-infinite-scroll>` は、ページが届く瞬間に利用者がスクロールしていると、ウィンドウに要らない 1 ページを取りに行った。要求が終わって 3 フレーム待った後に読んでいたのが、オブザーバが届け終えた報告だけだった。スクロール中は「番兵が外へ出た」の報告が 3 フレーム目より後に届く（fetch の例で ↓ を 2〜3 回: Chromium で 10 回中 7〜9 回。Firefox と WebKit はこのページでは 0 回）。見る前に `takeRecords()` で未配信の報告を取り込むようにした。修正後は 3 ブラウザで 10 回中 0 回。単体テスト 4 件（修正なしでは 3 件が落ちる）と e2e 1 件。4.24.1 で公開した（下）。
    - 調べて分かったこと: 報告が遅れるのは、ページの中身が多く、ウィンドウが高く、マシンが空いているとき。要素自身の e2e の fixture では一度も出ず、ウィンドウの高さ 150 px では 8 回中 1 回、テストを並列に走らせると出ない。e2e はパッケージの例のページで書いた（4.24.0 では、単独で走らせると 3 回中 3 回落ちる）。
    - 同じ spec の 1 件目（「ちょうど 20 行」を待つ）は、500 px のウィンドウでは 2 ページ目がすぐ続くので一瞬しか成り立たず、負荷の下で 36 回中 2 回落ちた。「20 行以上」を待つ形に直した。
  - 取り込みで分かったもう 1 つ（文書）: スピナーが番兵の上にあると、要求の開始とともに番兵がマージンの外へ押し出され、続いているスクロールが戻す。その間にすぐ失敗したページを、もう一度取りに行く（番兵が画面に入ったときの規則どおり）。例の番兵をリストの直後に置き、fetch の README と long-lists.md に置く場所を書いた。
- **残り**:
  - ~~拡張 2.19.0 の公開（著者）と、その後のタグ `vscode-wcs-v2.19.0`（e0e7883e）。~~ → 2026-11-15、著者が公開した。Marketplace の vspackage の SHA-256 は手元の vsix と一致した（`bba7a274…`）。注釈付きタグ `vscode-wcs-v2.19.0` を e0e7883e に付けた。
  - ~~#689 の修正の公開。patch（4.24.1）にするか、次の minor に入れるかは著者が決める。~~ → 2026-11-15、著者が patch に決めた。下の「4.24.1 の公開」。
  - core の残りは 6 B。
  - 設計の問い（記録だけ）: スクロール位置を報告する要素、`$eq` の集合の形、デバイスのピクセル比の要素。
  - 記録だけ: `@property` の行を持つ `@typedef {Object}` を lint が読まないこと、ページ自身のスクリプトが行に差し込んだノードの後ろのハンドラ（`#direct`）。
  - worktree の残骸（著者に削除を頼む）: `ext-2.18.0`、`agent-adb32aebb8b16c9d4`、`agent-a859fd1943ce54c04`（2.19.0 のビルドに使った。公開の確認が済んだら）。
  - 止める目安には当たっていない。3 巡目の次は 5 本目「画面とセンサーの API」。
  - 4.23.0 から持ち越したもの: Safari の `moveBefore()`、ほか 4.22.0 からの持ち越し。

### 4.24.1 の公開（2026-11-15）

- **中身**: patch。town-archive を `examples/` に取り込む中で見つかったもの（[docs/seam-apps.ja.md](../seam-apps.ja.md) の「town-archive を examples/ に取り込む」）。
  - `@wcstack/fetch`: `<wcs-infinite-scroll>` は、ページが届く瞬間に利用者がスクロールしていても、ウィンドウに要らないページを取りに行かない（#689、タイミング契約 §26.1）。パッケージの src で変わったのは `InfiniteScroll.ts` だけ（`wcstack/auto` の束はそれを含む）。
  - 文書と例（#690）: 番兵の置き場所（リストの直後、スピナーの上）、README の形にした fetch の例、`examples/town-archive`。
- **著者の決定（2026-11-15）**: #689 の修正は patch で出す。比べた案: 次の minor に入れる（それまで 4.24.0 に 1 ページの先読みが残る）。取り込みで見つけた直しを patch で出した前例（4.10.1、4.11.2）に合わせた。
- **準備**: PR #692（merge commit 3f39d926）。CHANGELOG を `[4.24.1] — 2026-11-15` として締めた（要約、Upgrading 1 行、Documentation）。docs/upgrading-4x.md（日英）に 4.24.1 の節を足し、最後の見出しを「4.24.1 でもまだ要るもの」にした。固定版 18 か所を動かし、「4.24.0 の後」と書いていた 2 か所（タイミング契約 §26.1、seam-apps）を 4.24.1 にした。公開の前に、版を 4.24.1 にしてローカルでビルドし、core が 20,474 B のままなのを確かめた。
- **main で `patch`（run 43714594908）**: 成功した（28 分）。版を上げたコミット ecd44ad6、タグ `v4.24.1`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証は 1 回目で済んだ: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・文書の固定 URL 8/8。
- **公開後の作業**:
  - PR #693（merge commit 83987c4f）: サイズの基準値を 4.24.1 の dist で取り直した。動いたのは版の文字列の分だけ: 分割の core 24,801 → 24,802 B、`devtools` 2,512 → 2,511 B、`ssr` 5,782 → 5,781 B。`core.min.js` は 20,474 B（残り 6 B）。結合の基準値は変わらず。CLAUDE.md / AGENTS.md を更新した。
  - 拡張は出さない（lint と拡張に変更が無い）。2.19.0 のまま。
  - wcstack-skill: PR #68（merge commit 5ba160e）。刻印と固定 URL、`references/long-lists.md` に番兵の置き場所と、4.24.0 がスクロール中に 1 ページ先を読んだこと。公開された 4.24.1 の束で、無限スクロールの例・絞り込みでの中断・行のフラグメントへのリンクを Chromium・Firefox・WebKit で動かし直した。ページが届く瞬間の小さなスクロールで 2 ページ目を取りに行くのは、3 ブラウザとも 10 回中 0 回。注釈付きタグ `v4.24.1`。
  - LP（wcstack.github.io 16f0d93）: リリースの表示、v4.24.1 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-UZkTLG…`、gzip 84,667 B ＝約 83 KB のまま）、llms。ローカルの検査 7/7、本番 8/9。落ちる 1 件はこれまでと同じページで、今回 URL を確かめた: チュートリアルのアプリのページがサイトの根から読む `/product-card.js` が Pages に無い（これまでの記録は「API が無い」と書いていた）。
- **残り**:
  - core の残りは 6 B。
  - worktree の残骸（著者に削除を頼む）: `ext-2.18.0`、`agent-adb32aebb8b16c9d4`、`agent-a859fd1943ce54c04`（2.19.0 の公開の確認は済んだ）。
  - 止める目安には当たっていない。3 巡目の次は 5 本目「画面とセンサーの API」。
  - ほかは 4.24.0 の「残り」のまま。

### 4.24.2 の公開（2026-11-16）

- **中身**: patch。外部からの初めての不具合報告、issue #694（trackoor、credit: UCSB PLSE）への対応。`@wcstack/router` は、ルートの静的セグメントを書かれたまま正規表現にし、URL のパスをパーセントエンコードされたまま比べていた。
  - 再現（4.24.1。報告のスクリプトは happy-dom でそのまま再現し、Chromium・Firefox・WebKit でも同じ）: `path="/v1.0"` が `/v1x0` に一致する。`path="/c++"` があると `SyntaxError` で router ごと止まり、どのルートも出ない。`path="/café"` はどの URL にも一致しない（`location.pathname` は `/caf%C3%A9`）。`/users/€` の `id` が `%E2%82%AC`。
  - 報告に無く、調べる中で見つけたもの（同じ 2 つの原因から）: `<wcs-link to="/users/€">` がそのページで現在のページにならない。Navigation API の無い経路では `navigate("/café")` を書かれたままの文字列で比べるので、ルートは出るが `path` は `/café` で、再読み込みすると fallback になる。
- **著者の決定（2026-11-16）**: 3 つの問いを推奨の案に決めた。
  1. `params` はデコードする。比べた案: 照合だけデコードして `params` はエンコードのまま残す（報告の 3 点目が残る）。影響を受けるのは、パラメータを自分で `decodeURIComponent` しているページ（二重デコードになり、`%` を含む値で例外）。React Router・Vue Router・Express と同じで、この router の `searchParams` はすでにデコードしている。
  2. 静的セグメントは書かれた文字そのもの。正規表現として効くことはどの文書にも書いていなかった。リポジトリの `<wcs-route path>` 376 件に、正規表現の文字や ASCII でない文字を持つ静的セグメントは無かった。
  3. patch で出す（`/c++` のようなパスで router が丸ごと止まるため）。issue へのコメントも。
- **実装**: PR #696（merge commit bdd7187c。マージで issue は閉じた）。
  - 静的セグメントはエスケープする（`RouteCore.parsePath`）。エンコードして書かれた `path="/caf%C3%A9"` もデコードしておくので、どちらの書き方でも一致する。
  - URL のパスは、セグメントに分けた後でそれぞれデコードする（`matchRoutes`、`decodeSegment`）。エンコードされたスラッシュは値の中の `/` になる。`params['*']` は残りのセグメントをそれぞれデコードして `/` でつなぐ。型付きのパラメータはデコードした値で判定する。UTF-8 として正しくないエスケープのあるセグメントは、そのまま渡す。
  - アプリが書いたパス（`navigate()`、`<wcs-link to>`、`basename` 属性）は、比べる前に `location.pathname` の形にする（`normalizePathname` / `normalizeBasename` の中の `encodePathname`。URL のパーサを通す。素の文字だけのパスは通さない — リンクが千個ある一覧は、ナビゲーションのたびに 2 千回正規化する）。これで、どちらの経路でも `router.path` が同じになり、正しいリンクが現在のページになる。
  - `router.path` とガードの `toPath` / `fromPath` は URL の形のまま。デコードすると `/users/a%2Fb` と `/users/a/b` を区別できず、`navigate()` に渡し直せない。
  - `any` のパラメータと catch-all は、デコードした後の改行（`%0A`）も受ける（以前はエスケープのまま受けていた）。
  - 単体テスト `encodedPaths.test.ts` 21 件（修正なしでは落ちる）。router は 1,012 件、カバレッジ 100 / 99.7 / 100 / 100。e2e `router-encoded-paths.spec.ts` 4 件（Chromium と Firefox。4.24.1 の dist では 4 件とも落ちる。深いリンクは `page.route` で fixture を返す）。e2e 全体 614 件。
  - 文書: router の README §3.6「文字とパーセントエンコード」（日英）、`path` と `params` の行、CHANGELOG（Upgrading 4 行と Fixed。報告者の credit を書いた）。
- **準備**: PR #697（merge commit 37840c2d）。CHANGELOG を `[4.24.2] — 2026-11-16` として締めた。README は `4.25（未リリース）` の印で書いてあったので、4.24.2 に書き換えた（patch は別の minor の印を外せない。4.10.1 と同じ）。docs/upgrading-4x.md（日英）に 4.24.2 の節と、要らなくなった回避策。固定版 18 か所。版を 4.24.2 にしたローカルのビルドで、core は 20,474 B のまま。
- **main で `patch`（run 43864719986）**: 成功した（25 分）。版を上げたコミット 138bef20、タグ `v4.24.2`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証は 1 回目で済んだ: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・文書の固定 URL 8/8。
  - 公開された版で確かめた: npm から入れた `@wcstack/router@4.24.2` で、報告のスクリプトは期待どおりの 3 行を出す（最後の `/c++` の行は `SyntaxError` ではなく、`/` に一致するルートが無いという router 自身のエラー。そのページは `/` で開かれ、`/` のルートも fallback も無い）。ブラウザ 3 つで、読み込み・リンク・`navigate()` とも同じ結果。日本語のパス（`/お知らせ`）と、`encodeURIComponent` した値の往復も。
- **公開後の作業**:
  - PR #698（merge commit 0bb8bc31）: サイズの基準値を 4.24.2 の dist で取り直した。動いたのは版の文字列の分だけ（分割の core 24,802 → 24,801 B、`devtools` 2,511 → 2,512 B、`ssr` 5,781 → 5,782 B）。`core.min.js` は 20,474 B（残り 6 B）。CLAUDE.md / AGENTS.md を更新した（ルーターがパスを比べる形の 1 行を足した）。
  - 拡張は出さない（lint にルートの照合は無い）。2.19.0 のまま。
  - wcstack-skill: PR #69（merge commit 352f7fc）。`references/router-and-scaffold.md` に「パスの文字」（静的セグメント、どの文字のパスも書ける、`params` はデコード済み、`path` は URL の形、パスに入れる値は `encodeURIComponent`、4.24.1 までの振る舞い）、落とし穴の表に 1 行、刻印と固定 URL。注釈付きタグ `v4.24.2`。
  - LP（wcstack.github.io 1cbc4d3）: リリースの表示、v4.24.2 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-tICBuS…`、gzip 84,853 B ＝約 83 KB のまま）、llms。ローカルの検査 7/7、本番 8/9（落ちる 1 件はこれまでと同じ `/product-card.js`）。
  - issue #694 にコメントした（直した内容、調べる中で見つけた 2 点、4.24.2 での報告のスクリプトの出力、パラメータを自分でデコードしているページへの注意）。
- **残り**:
  - core の残りは 6 B。
  - worktree の残骸（著者に削除を頼んだ）: `ext-2.18.0`、`agent-adb32aebb8b16c9d4`、`agent-a859fd1943ce54c04`。
  - 止める目安には当たっていない。3 巡目の次は 5 本目「画面とセンサーの API」。
  - ほかは 4.24.0 の「残り」のまま。

### 4.25.0 の公開（2026-11-17）

- **中身**: minor。継ぎ目アプリ stamp-rally（3 巡目の 5 本目、画面とセンサーの API — 歩く人が自分のスマホで開くまち歩きスタンプラリーと、家の PC から参加するページ。これまでの継ぎ目アプリが使っていなかった 13 のタグ）から。発見と著者の決定は [docs/seam-apps.ja.md](../seam-apps.ja.md) の「stamp-rally」と [docs/v4-direction-2026-10.md](../v4-direction-2026-10.md) §5.20。
  - `@wcstack/state`: diagnostics の `[wcs/io-error-unobserved]` — 状態が束ねる要素が失敗を報告し、その `data-wcs` が `error`・`errorInfo`・`status`・`connected`・`readyState` のどれも読まないとき、タグと code ごとに 1 回。わざとした間違い 20 個のうち 17 個に実行時は何も言わなかった。
  - I/O: 画面とセンサーの 13 要素に `supported`。`<wcs-permission>` に `unsupportedReason`。`<wcs-tilt>` に `heading`、問うのを断られただけなら `"denied"` にしない、`DeviceOrientationEvent` が無ければ `capability-missing`。`<wcs-accelerometer>` / `<wcs-gyroscope>` は Generic Sensor のクラスが無い所で `devicemotion` を読み、`requestPermission` / `permissionState` を持つ。`<wcs-fullscreen>` / `<wcs-pointer-lock>` / `<wcs-pip>` は文書から外れると `active: false` を出す（タイミング契約 §16.6）、Firefox の `pointerlockerror`。`<wcs-contacts>` は閉じたピッカーを `cancelled` に。`<wcs-credential>` の `preventSilentAccess`・`store({ id, password })`・`capability-missing`。センサーの `[wcs/frequency-invalid]` と `error` イベントの後の `start()`。共有のヘルパは、ポリシーが知らない名前を尋ねない（Chromium の `Unrecognized feature` の警告）。
  - 途中で見つけた欠陥: `<wcs-ws>` の `close` をボタンに直結すると、イベントが close の code として届いて例外になり、ソケットが開いたままだった。`<wcs-idle>` の `start` も同じ形。どちらも数でない引数を無視する。
  - lint: `wcs/command-event-argument`・`wcs/frequency-invalid`・`wcs/output-path-written`・`wcs/target-selector`（warning）。`wcs/path-readonly` は setter の無い getter に束ねた要素の出力、`wcs/token-undeclared` は `$commandTokens` / `$eventTokens` がそもそも無い state と `$eventTokens` に無い `$on` も報告する。要素の出力が書くスロットの下のパスは、`wcs/binding-path-missing` ではなく `wcs/path-dynamic-unknown` の info 1 つ。
  - 文書: `docs/device-apis.md`（日英）。タイミング契約 §8・§9・§11.5・§16.6〜16.8・§22.4 と新しい §27（`supported`）・§28・§29（日英）。storage の README の「任意のタイミングで保存する」の例は、書いてあるとおりには動かなかった（3 回の選択で `[wcs/path-readonly]` が 167 回、再読み込みで保存した設定が戻らない）ので書き直した — 広げた lint が README 自身の例を報告して見つかった。
- **著者の決定（2026-11-17）**: 7 つの問いを推奨の案に決めた（§5.20）。
- **実装**: I/O #700（merge commit 1a493ce2）、state #701（2f5ead25）、lint #702（ab54968b）、記録 #703（1d05535f）、目録と準備 #704（cb0936de。目録は 222 項目 — design 26、runtime 92、lint だけ 34、文書だけ 70）。I/O と lint の実装は、同じ作業ツリーで 4 つのエージェントがパッケージを分けて行い、差分を確かめ、ビルドして 3 ブラウザで動かしてから PR に分けた。
  - core は 20,474 B のまま（上限まで 6 B）。diagnostics は 13,297 → 13,689 B（+392 B）。既存の e2e に掛けて、正しいページ 2 つ（`connected` で読む SSE、遷移が切った fetch）への警告と、サーバーの描画で止まる不具合（素の `addEventListener`）を、出す前に直した。
  - 作者の主張のうち 1 つは再現しなかった（`<wcs-state src>` のモジュールが 2 回評価される — 作者のテストが文書を 2 つ読み込んでいた）。
  - スマホの実機は無い: iPhone の許可の問い・共有シート・連絡先ピッカー・保存したパスワードは、仕様と文書どおりに振る舞う代役で確かめた。`accelerationIncludingGravity` の符号、答えの決まった問いに Safari がタップなしで答えるか、スマホでの向きの固定は未確認として README に書いた。
  - e2e: `io-screen-sensors`（Chromium と Firefox）、`state-io-error-unobserved`。e2e 全体は 632 件すべて通過してから出した。
- **準備**: PR #704 に含めた。CHANGELOG を `[4.25.0] — 2026-11-17` として締め、docs/upgrading-4x.md（日英）に 4.25.0 の節と「まだ要るもの」の 2 項目を書き、固定版 18 か所を動かした。
- **main で `minor`（run 44092656881）**: 成功した。版を上げたコミット 0372a191、タグ `v4.25.0`、GitHub Release（`sri.json` 付き。本文の先頭に要約を足した）。
  - 検証は 1 回目で済んだ: npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・文書の固定 URL 8/8。
- **公開後の作業**:
  - PR #705（merge commit 6efd787f）: サイズの基準値を 4.25.0 の dist で取り直した。`core.min.js` 20,474 B（残り 6 B）、diagnostics 13,689 B、分割の core 24,799 B、`index.esm.js` 60,088 B、`auto.min.js` 56,724 B。結合の基準値は変わらない。CLAUDE.md・AGENTS.md。拡張の版を 2.20.0 に。
  - 拡張 2.20.0: 6efd787f の main の作業ツリーからそのまま作った（packages/state の dist はリリースのビルド）。試験 72 ファイル通過、vsix の SHA-256 `fce9f88475f4998b8d6ab832276270a2f4cbb8a0cb723803a8e1c5eccfaefd33`。
  - wcstack-skill: PR #70（merge commit ae5c340）と注釈付きタグ `v4.25.0`。`references/device-apis.md`（新規）、カタログの 14 行、落とし穴の表に 8 行、lint の 4.25 の文。公開された 4.25.0 を jsDelivr から読む案内の例を 3 ブラウザで、`[wcs/io-error-unobserved]` を CDN のビルドで、新しい規則を `@wcstack/lint@4.25.0` で確かめてから刻印した。
  - LP（wcstack.github.io de6cced）: リリースの表示、v4.25.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-yckL9h…`、gzip 85,234 B ＝約 83 KB）、llms。`llms-full.txt` に `device-apis.md` を含めた。ローカル 7/7、本番 8/9（落ちる 1 つは前回と同じ、静的なチュートリアルのアプリの API の 404）。
  - 例の取り込み: PR #706（merge commit 4b995920）。`examples/stamp-rally` と `e2e/tests/stamp-rally.spec.ts`（ポートは 8300 + 10 × ワーカーの番号）。4.25.0 で要らなくなった回避策を外した（自作の `<sr-motion>` と `<sr-heading>`、tilt の `"denied"` の読み替え、手書きの `preventSilentAccess` と `PasswordCredential`、`<wcs-permission>` を囲む `if:`、`globalThis` のメモ）。`examples/state-tilt-maze` と `signals-tilt-maze` に `command.requestPermission` を足した（iPhone の `devicemotion` の経路は問いが要る）。
  - 拡張 2.20.0: 著者が公開した。Marketplace の vsix の SHA-256 は手元のものと一致し、注釈付きタグ `vscode-wcs-v2.20.0` を 6efd787f に付けた。
  - **取り込みの中で欠陥が 1 つ見つかり、直した: PR #707。** `<wcs-fetch>` は、`Content-Type: application/json` の付いた 204 を、既定の `response-type`（`auto`、`json` も）で `json()` で読み、空のボディで投げて、成功した要求をネットワークの失敗（`status` 0、`errorInfo.code` `network`）として報告していた。作者のアプリのサインアウトを `[wcs/io-error-unobserved]` が名指しして見つかった（Chromium と Firefox）。4.25 より前からの振る舞い。204 / 205 は HEAD と同じく読まない。公開を patch にするか次の minor に入れるかは著者が決める。
  - 取り込みで分かったほかのこと: `[wcs/io-error-unobserved]` は `<wcs-wakelock>` も名指しした（headless の Chromium が断り、作者のページは何も束ねていなかった — 正しい報告）。設計の問いとして記録: 「禁じられていて、しかも無い」を言う要素は無い（フラグの奥の Chromium の `Magnetometer` を禁じた枠）。
- **残り**:
  - #707 の修正の公開（patch か次の minor か、著者の決定）。
  - core の残りは 6 B。diagnostics は基準値の取り直しで上限に余裕が戻った。
  - 記録だけ: ページの可視性の要素、センサーの「動いている」の出力、ポリシーで禁じられたページでの `share()` のエラーの種類、全画面を禁じた枠の中で `fullscreenEnabled` を読むたびに WebKit が記録するエラー。
  - 止める目安には当たっていない。3 巡目の 5 本はこれで終わり。次は 3 巡目の予備（TypeScript で書く作者、静的に書き出したサイト）か、4 巡目の候補を著者と決める。

### 4.26.0 の公開（2026-11-19）

- **中身**: minor。継ぎ目アプリ lending-desk（3 巡目の予備の 1 本目、TypeScript で書く作者 — 市の地区センターの備品の貸出を、strict・共有の型・本番のビルドで書くチーム。型と wcstack の道具が間違いからの帰り道）と、stamp-rally の取り込みで見つけた #707。作者の `npm run check` は通り、わざとした間違い 20 個のうち 3 個は、すべての検査と 140 のブラウザのテストを通った。見つかったのは主に道具の穴。
  - lint: `.ts` の state の戻り値の型を読む（getter・メソッド・`$watch` / `$on` のハンドラ。見えずに誤報 143 件、スキーマがあればエラー、スクリプトの規則が型付きの getter を飛ばしていた）。本体とモジュールの TypeScript は Node の `module.stripTypeScriptTypes` を通して読む。`.ts` のモジュールの自作要素を検査する。JSDoc の `import("…").Name` を辿り、読めない型と `cond ? x : []` は「わからない」。`$watch` はスキーマを見る。`wcs/filter-input-type` は行とスキーマの型も見る。新しい警告 `wcs/filter-arg-enum`・`wcs/drift-state-key`。`stateSource` のあるマニフェストは、生成元を `src` に持つページにだけ当たる。
  - `wcs-tsc` と VS Code の拡張: ページ内の `<wcs-state>` のスクリプトを JavaScript として検査する（JSDoc が効き、TypeScript の構文はエラー）。監査は `allowJs` / `checkJs` / `noImplicitThis` を求めず、`warning:` と書き、プログラムから外れたページを名指す。
  - 型: `$on` のハンドラの引数、`$command` を `$commandTokens` の名前に。`@wcstack/testing` の `state<S>()`。
  - `@wcstack/typescript`: `wcs-schema emit` が `stateSource` を書く（`--state-source`）。新しい `@wcstack/typescript/vite`（`wcstack()`）。
  - 実行時（diagnostics と I/O、core 0 B）: 宣言していない `this.$command.x` に名前を付けて投げる。ページ内の state の構文エラーに TypeScript の構文を言う。`<wcs-sse>` がページを離れるときの接続を扱う（WebKit は Navigation API の遷移ごとに `beforeunload` を出し、文書が勧めていた `beforeunload` での `close()` がライブ更新を止めた）。`url` を消すと sse / ws は閉じる。debounce / throttle の `value` は `null` で始まる。`<wcs-fetch>` の `fetch()` は `URL` を受け、ほかの値は `[wcs/fetch-url-argument]`。成功した `204` / `205` を `HEAD` と同じに読む（#707）。
  - `@wcstack/server` / `@wcstack/testing`: 表の中の `<template>`（happy-dom が外へ出す）。`setInnerHTML`。happy-dom に issue capricorn86/happy-dom#2624。
- **著者の決定（2026-11-19）**: 9 つの問いを推奨の案に決めた（§5.21）。
- **実装**: 道具 #714（merge commit 9b27bd2a）、I/O #711（b784ddf6）、server と testing #712（a0cafd34）、state #713（24b1f0ee）、記録 #715（f06e917c）、目録と準備 #716（aa39c419。目録は 230 項目）。実装は 5 人のサブエージェントが同じ作業ツリーで別々のパッケージを受け持った。
  - core は 20,474 B のまま（上限まで 6 B）。diagnostics は 13,689 → 13,958 B（+269 B）。
  - リポジトリの全ページに 4.25.0 と新しい lint を掛けて比べた: 新しい error・warning は 0、誤報の `wcs/binding-path-missing` 23 件が info 6 件になった。
  - 作者の主張のうち 1 つは再現しなかった（「HTML をプログラムから外しても `wcs-tsc` は警告しない」— 標準エラーに出ていた行を、作者の道具が落としていた）。
  - 私の落ち度: 作者に渡した文書から `packages/*/docs/`（`define-state.md` を含む）が漏れていた。道具を直した。
- **準備**: PR #716 に含めた。CHANGELOG を `[4.26.0] — 2026-11-19` として締め、docs/upgrading-4x.md（日英）に 4.26.0 の節と「まだ要るもの」の 1 項目（ガードは HTML の中の JavaScript）を書き、固定版 18 か所を動かした。
- **main で `minor`（run 44408023640）**: 成功した。版を上げたコミット 0699ebfe、タグ `v4.26.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 1 回目は npm 49/49・`latest` 49/49・来歴証明 49/49・分割エントリのダイジェスト 24/24 で、jsDelivr の 502 が 3 件（SRI 42/44・固定 URL 7/8）。取り直しで SRI 44/44・固定 URL 8/8。
- **公開後の作業**:
  - PR #717（merge commit 5849472e）: サイズの基準値を 4.26.0 の dist で取り直した。`core.min.js` 20,474 B（残り 6 B）、diagnostics 13,958 B、分割の core 24,793 B、`index.esm.js` 60,360 B、`auto.min.js` 56,990 B。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。拡張を 2.21.0 に。
  - 拡張 2.21.0: 5849472e の main の作業ツリーからそのまま作った（packages/state の dist はリリースのビルド）。試験 1752 件通過、vsix の SHA-256 `5d803977d8a6341f96d3fb238de2f98e5034e6d489776919be7f3252999e0ffd`。
  - wcstack-skill: PR #73（merge commit 13b40bd）と注釈付きタグ `v4.26.0`。SKILL.md の概要に「TypeScript とビルドを頼まれたら Vite と `@wcstack/typescript/vite`」、完了の関門に `wcs-schema check`。verification・io-node-catalog・router・state-binding・versions。刻印の前に npm の `@wcstack/lint@4.26.0` と `@wcstack/typescript@4.26.0` で確かめた。
  - LP（wcstack.github.io 98cca76）: リリースの表示、v4.26.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-9iWlWq…`、gzip 85,834 B ＝約 84 KB）、llms。ローカル 7/7、本番 8/9（落ちる 1 つは前回と同じ /tutorial/16-publish/app/ の API の 404）。
  - 例の取り込み: PR #718（merge commit 7fb8254a）。`examples/lending-desk`（Vite と TypeScript の例。fw-inventory と同じく `WCS_LOCAL=1` でこのツリーの dist を使う。サーバーは TypeScript のまま — サーバーとページが同じ `shared/` の型を使うのがこのアプリの主題）と `e2e/tests/lending-desk.spec.ts`（ポートは 8500 + 10 × ワーカーの番号）。4.26.0 で要らなくなった回避策 8 つを外した（自作の Vite プラグインと `vite-ignore`、`: void` を外したメソッド、注釈なしの受付の画面、手で渡すスキーマ、`interface OnTarget` と `$command.x!`、`close-streams.ts` と `closeStream`、debounce の `undefined` の防御、単体テストの `<ul>` とキャスト）。例の `npm run check` はブラウザのテスト 140 件まで通り、e2e は Chromium 105/105・Firefox 30/30。4.26.0 の CHANGELOG どおりでなかったものは無い。
  - 取り込みで分かった型の穴（記録）: `app.state<S>()` と `defineState` の `this` はワイルドカードのパスに型を付け、添字のパスには付けない — `s["cart.0.quantity"] = 4` は動くのに TS2551、`s["cart.*.quantity"]` は通るのに行の外では投げる。
  - リリースが未リリースの印を外すのは、公開するパッケージの README だけだった。`docs/typescript`・`define-state`・拡張と family-ledger の README に残った 24 か所を #718 で外した。
- **残り**:
  - 拡張 2.21.0 の公開とタグ（著者）。
  - core の残りは 6 B。diagnostics は 13,958 B。
  - 記録だけ: ルートのガードを外部ファイルや TypeScript で書く形。添字のパスの型。
  - 止める目安には当たっていない。次は 3 巡目の予備の 2 本目（静的に書き出したサイト）か、4 巡目の候補を著者と決める。

### 4.27.0 の公開（2026-11-23）

- **中身**: minor。検証の手法の検討（docs/verification-practices-study.md。Claude Code チームの検証の記事から 8 提案を検討し、推奨の順に全部着手した）。
  - e2e は失敗したテストをやり直し、直近 15 回のうち 8 回で、やり直してやっと通るテストがあった。原因の 5 つの spec のうち 1 つはテストの誤り（#722）、残り 4 つは何も言わない欠陥 2 つを隠していた:
    - 入れ子にした I/O ノードのイベントが、外側の要素の束縛に届いた（#723。state の `dom/wc.ts` と signals の `bindNode` が `event.target` を見る。wc-bindable への提案 docs/spec-proposal-own-event-only.md）。
    - state が束ねる前のフォームが使えた。GET でパスワードが URL に乗り、打った値は state の値で消えた（#724。forms 後付け。束ねる前の送信は、束ねた後にやり直す）。
  - 検証の仕組み（どれも observe）: ゲートの入力の変更を見せる `gate-changes`（#725）、差分更新とゼロからの描画を比べる property テストとパーサの差分比較（#726）、router のパスの法則と input-attribute の有界全数（#729）、CI の選択を持つ `scripts/verify.mjs`（#727）、差分のチェックリスト（#728）、flaky のサマリ（#722）。lending-desk のページ送りの競合（#730）。プラグインの lint の hook（wcstack-skill#74）。
  - core は 20,474 → 20,476 B（+2）。forms は +630 B で、リリースまで slack 640 B。
- **著者の決定**: 2 つの欠陥はどちらも推奨の案（v4-direction §5.22）。検討の判断 4 つも推奨（検討文書 §3.1: 送信のやり直しを採る・Stop hook は今は入れない・slack はリリースで外す・`failOnFlakyTests` は flaky 0 が 10 回続いてから）。
- **準備**: PR #731（merge commit 0a67d00b）。CHANGELOG を `[4.27.0] — 2026-11-23` として締め、docs/upgrading-4x.md（日英）に 4.27.0 の節と「まだ要るもの」の 1 項目（shadow root の中のフォームと、サーバー描画のフォーム）を書き、固定版 18 か所を動かした。
- **main で `minor`（run 45090594418）**: 成功した。版を上げたコミット bb17ef59、タグ `v4.27.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 1 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #732（merge commit 4cce36df）: サイズの基準値を 4.27.0 の dist で取り直し、forms の slack を外した（982 B ＋ 3 % ＋ 640 B ＝ 1,651 B → 1,610 B ＋ 3 % ＝ 1,658 B。slack はもう無い）。`core.min.js` 20,476 B（残り 4 B）、diagnostics 13,956 B、分割の core 24,792 B、`index.esm.js` 60,840 B、`auto.min.js` 57,461 B。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換え、チェックリストの size-slack の項目から外した slack の名を消した。道具が読むものは変わらないので、拡張は出さない。
  - wcstack-skill: PR #75（merge commit 7703795）と注釈付きタグ `v4.27.0`。state-binding（その要素自身のイベントだけ）・forms（束ねる前のフォーム）・versions（4.26 以下に固定したページの 2 行）と、刻印 23 か所。この版上げで #74 の lint の hook が既存の利用者に届く。刻印した URL 9 つが 200 を返し、hook が npm の `@wcstack/lint@4.27.0` で警告を返すのを確かめた。
  - LP（wcstack.github.io 70e4d72）: リリースの表示、v4.27.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-rWZCoy…`、gzip 86,304 B ＝約 84 KB）、llms。ローカル 7/7、本番 8/9（落ちる 1 つは前回と同じ /tutorial/16-publish/app/ の API の 404）。
- **残り**:
  - `failOnFlakyTests`: flaky 0 の連続は 2 回（#727・#730。#731・#732 は e2e の対象外）。10 回で入れる。
  - observe のゲート（`gate-changes`・base の size ゲート・チェックリスト）は、約 10 PR 後に判断する。skill の hook の enforce は D10 の後。
  - core の残りは 4 B。
  - 止める目安には当たっていない。次の継ぎ目アプリは著者と決める。

### 4.28.0 の公開（2026-11-23）

- **中身**: minor。継ぎ目アプリ 4 巡目の 1 本目 garden-plots（部品で組み立てるページ: DCC・`bind-component`・ボリューム。docs/seam-apps.ja.md）。
  - 作者（初めての作者・4.27.0 固定）は 201 分・引っかかり 34 件・わざとする間違い 20 種 45 通り（lint が捕まえたのは 2、実行時が何か言ったのは 26、**何も言わずに間違ったのが 15**）。全件を再現して分類した: 実行時の欠陥 12、実行時の沈黙 9、lint と道具 8、文書 8、問い 6。
  - state（#735。`scopes` と `diagnostics` だけ・core は触らない）: 後から届くボリュームの下への要素の書き込みを接ぎ木まで預かる（ルートごと落ちていた）。SSR で、サーバが定義していない行の部品を配線する。マウントの 1 つのキーの `#ro` が中の部品にも効く。DCC の `$connectedCallback` が最初の値を見る。マウントした部品のパスを、先頭のキーが無いときにホストで調べる（`[wcs/binding-path-missing]` / `[wcs/read-path-missing]`）。`[wcs/dcc-attribute]`。誤報 3 つを消した。
  - router（#736）: Navigation API の無いブラウザで、離れるルートの中の `<wcs-link>` のクリックが投げない。
  - autoloader（#737）: ファイルに置いた DCC を読む `dcc` ローダー（`.html`）。eager のキーのローダーをファイルの拡張子で選ぶ（README のとおりに）。
  - testing・typescript（#738・#740）: `mount()` が DCC を定義して待つ。`installDom()` の restore。`wcs-schema` の `stateMounts`（ボリュームのある木でルートの `check` が通る）。
  - 文書（#739）: seam-apps、v4-direction §5.24、4 パッケージの README、CHANGELOG。
- **著者の決定**: 6 問すべて推奨のとおり（v4-direction §5.24、2026-11-23）。lint が部品を読むか（クラスのテンプレートとメソッド、公開 getter の誤報、DCC の宣言とメンバー）は、1 つの問いとして未決。ページを離れるときの「初期化に失敗」（core が要る）は見送り。
- **公開前の通し**: main（203faf95）で `verify.mjs --heavy` と `--e2e`（645 passed）。
  - typescript のビルドで、バンドラ（`rollup -c`）が出力を書き終えた後に終了しないことが 1 回あった。そのプロセスだけ PID で止め、ビルドとカバレッジを単独でやり直して通した（やり直しでは起きない。原因は未確認。同じパッケージの `rollup -c` が、別の作業のものとして 2026-11-19 から終わらずに残っているのも見つけた — それには触れていない）。
  - 素の Node で `installDom()` + `mount()` + `restore()` を確かめ、DCC のページで **`mount()` の欠陥をもう 1 つ**見つけた: 定義の中で `<wcs-state>` をマークアップより前に書くと、インスタンスがそのマークアップなしで現れる（happy-dom は shadow root に移すノードを 1 つずつ接続する。テストも README の例も作者の部品も `<wcs-state>` を最後に書いていた）。#740 で直してから出した（宣言的 shadow root のあるページは文書の外で組む）。README の例が定義の方を読んでいたのも直した。
- **準備**: PR #741（merge commit 378a2f72）。CHANGELOG を `[4.28.0] — 2026-11-23` として締め、docs/upgrading-4x.md（日英）に 4.28.0 の節と「まだ要るもの」の 4 項目、誤りの目録に 10 項目（実行時が言う 5・設計で消えた 1・沈黙 4。240 件）、固定版 18 か所。
- **main で `minor`（run 45194218511）**: 成功した。版を上げたコミット cecaddca、タグ `v4.28.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 公開直後の 1 回目は npm 46/49（レジストリの反映待ち）。2 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #742（merge commit c2ab32ff）: サイズの基準値を 4.28.0 の dist で取り直した。`core.min.js` 20,476 B のまま（残り 4 B）、`scopes` 9,039 → 9,303 B、`diagnostics` 13,956 → 14,373 B、分割の core 24,783 B、`index.esm.js` 61,540 B、`auto.min.js` 58,134 B。slack は無い。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。
  - wcstack-skill: PR #76（merge commit 3455e42）と注釈付きタグ `v4.28.0`。state-binding（後から届くボリューム・ボリュームはルートを読まない・ファイルの DCC・DCC に渡すもの・中の部品への `#ro`・継ぎ目の名前の報告・lint は部品を読まない・`mount()` の DCC）、router-and-scaffold（拡張子で選ぶローダーと `dcc` ローダー）、versions（4.27 以下に固定したページの 5 行）、刻印 23 か所。刻印した URL 9 つが 200 を返し、hook が警告を返すのを確かめた。
  - LP（wcstack.github.io 12901d0）: リリースの表示、v4.28.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-g7fgQm…`、gzip 87,521 B ＝約 85 KB）、llms。ローカル 7/7、本番 8/9（落ちる 1 つは前回と同じ /tutorial/16-publish/app/ の API の 404）。
  - 例の取り込み: PR #743（merge commit 70e2fea7）。`examples/garden-plots`（shared のサーバに作者の API）。外した回避策: 自前のローダー、ルートに置いた `savedSettings`、接ぎ木を待つポーリング、router に頼む素のリンク、ページャーの行のキャッシュ、単体テストの `installDcc()`、マウントパスの誤報の許容。spec は作者のブラウザのテスト 44 件（Chromium。うち 7 件は Firefox でも。ポート 8700 + 10 × ワーカー番号）。WebKit でも 44 件通る（設定には足していない）。
  - 取り込みで分かったこと（docs/seam-apps.ja.md）:
    - **`radio:` を、値を与える束縛より前に書くと、最初の描画で何も選ばれない**（`radio: x; attr.value: .value`。`checkbox:` も。何も言わない）。保存した設定がページを描く前に届くようになって、作者の設定のテストが落ちて見つかった。例は値を先に書く。state の README とフォームの手引きに書き、目録に `radio-before-value`（沈黙・241 件）を足した。lint の規則にするか、値が来たら束縛を当て直すかは未決。
    - アプリ自身の競合: 自分の保存の SSE の知らせが応答より先に着くと、他の職員の変更として知らせた（WebKit では毎回）。例の側で直した。wcstack の問題ではない。
    - happy-dom: 後から定義された `id` のある要素が、ページから外れた後も `document.getElementById()` で返る（wcstack と無関係に再現。testing の README の「死角」に書いた。upstream には未報告）。
  - 拡張は出さない（lint の規則は変わっていない）。
- **残り**:
  - 著者の決定待ち: lint が部品を読むか（§5.24 の 4）。`radio:` の順序をどこで知らせるか。
  - `failOnFlakyTests`: CI の e2e は #735・#736・#737・#738・#740・#743 の 6 回とも flaky 0。#727・#730 と合わせて連続 8 回（10 回で入れる）。ローカルでは、#737 の通しで lending-desk の 1 件が 1 回落ちた（単独では 12/12、次の通しは 645/645。原因は分かっていない）。
  - examples/README.ja.md の継ぎ目アプリの表は music-room で止まっている（以後の 6 本は英語の一覧にだけある）。
  - core の残りは 4 B。
  - 止める目安には当たっていない。次は 4 巡目の 2 本目（移植する作者）。作者への依頼文には「自分が始めたものが走っている間はターンを終えない・背景のエージェントを使わない」を最初から入れる。

### 4.29.0 の公開（2026-11-25）

- **中身**: minor。実行時は何も変わらない。lint（検査器 `packages/vscode-wcs`。`@wcstack/lint`・`@wcstack/typescript` の core・拡張が同じものを運ぶ）が、ページの部品を読む。著者の決定 2 点（2026-11-24、v4-direction §5.25）: lint は部品を読む・`radio:` の順序は lint が知らせる。
  - #746（merge commit 3555d048）: `wcs/radio-before-value`（warning）。`radio:` / `checkbox:` を、その要素に値を与える束縛より前に書いた。
  - #747（6514dca2）: DCC。定義のマークアップは定義の `<wcs-state>` に、ページのマークアップはページの state に対して検査する（これまではキーが 1 つの集合だった）。`wcs/dcc-declaration`（error。実行時が定義を拒むのと同じ条件）、DCC のメンバーにも `wcs/tag-member-unknown`（error）、`wcs/dcc-attribute`（warning）。定義は、ページの中か、import map が autoloader の `dcc` ローダーに名指すファイルから読む。
  - #748（1d30c8d1）: クラスの部品（`bind-component`）。クラスは import map の `@components/` か、ページが読み込むモジュールから見つける。公開する getter はマウントした所のパスになる（ページが読んでも誤報しない）。メソッドに `wcs/nested-assign` / `wcs/array-mutation`（部品のファイルの位置で、何ページがマウントしても 1 回）。テンプレートのパスは、先頭のキーが部品のものでも、渡されたものでも、マウント先のものでもないときに `wcs/binding-path-missing`。
  - 確かなときだけ言う: 読めないファイル（`/` から始まるパスは `--root` が要る。エディタには root が無い）、オブジェクトリテラルでない state、1 つの文字列でないテンプレートには黙る。マウント先の形は、データのキーが見えるときだけ「分かっている」とする（部品の公開 getter しか見えない行で、実物の例に誤報したため）。
  - 検査器のテスト 1,801 件。リポジトリの全ページで、3 本の前と同じ結果（error 0）。誤りの目録は、lint のコードを足した 2 項目と新しい 3 項目。
- **準備**: PR #749（merge commit c59e26b1）。CHANGELOG を `[4.29.0] — 2026-11-25` として締め、docs/upgrading-4x.md（日英）に 4.29.0 の節、「まだ要るもの」の「lint は部品を読まない」を残った限界（ファイルを見つけられるときだけ読む）に書き換え、固定版 18 か所。3 本はそれぞれ CI を通っていて、この PR は文書だけなので、main での通しはしていない。
- **main で `minor`（run 45465822957）**: 成功した。版を上げたコミット 77794c18、タグ `v4.29.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 公開直後の 1 回目は npm 32/49（レジストリの反映待ち）。2 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #750（merge commit 0e32bd68）: サイズの基準値を 4.29.0 の dist で取り直した。実行時のソースは変わっていないので、動いたのは版の文字列の分だけ: `index.esm.js` 61,540 → 61,541 B、`ssr` 5,779 → 5,780 B。`core.min.js` は 20,476 B のまま（残り 4 B）。slack は無い。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。拡張の版を 2.22.0 にし、CHANGELOG の節に日付を入れた。
  - 拡張 2.22.0: 0e32bd68 の main で `npm run package`。890 ファイル、5,030,607 B、SHA-256 `9e488b1d356e02c67d5507c68a01d0bed8e75453ef072cc507c31e6a7e5a68c9`。その後、検査器のテスト 1,801 件が通り、同じページに npm の `@wcstack/lint@4.29.0` と同じ判定を返す。公開は著者（公開後に Marketplace の vsix と SHA を比べ、注釈付きタグ `vscode-wcs-v2.22.0` を 0e32bd68 に）。
  - 拡張 2.21.0: Marketplace に出ていた（2026-11-18）。vsix を落として SHA-256 が手元のもの（`5d803977…0ffd`）と一致するのを確かめ、注釈付きタグ `vscode-wcs-v2.21.0` を 5849472e に付けた。
  - wcstack-skill: PR #78（merge commit 72d2b92）と注釈付きタグ `v4.29.0`。state-binding（lint は、ファイルを見つけられる部品を読む: クラスの部品と DCC。黙るのは合格ではない）、forms（`wcs/radio-before-value`）、verification（部品で組み立てたページと `--root`）、versions（4.28 以下に固定したページの 2 行）、刻印 23 か所。刻印した URL 9 つが 200 を返し、hook が npm の lint 4.29.0 で新しい 2 つ（DCC のメンバーの `wcs/tag-member-unknown`、`wcs/radio-before-value`）を返すのを確かめた。hook は `--root` を渡さない（`/` から名指す部品には黙る）。
  - LP（wcstack.github.io 7ae6f18）: リリースの表示、v4.29.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-67d2gqn4…`。gzip 87,521 B ＝約 85 KB のまま）、llms。ローカル 7/7、本番 8/9（落ちる 1 つは前回と同じ /tutorial/16-publish/app/。サイトのルートに置く前提のページで、`<base href="/">` の下の部品と API が無い）。
  - 例: PR #751（merge commit 1c7c36d3）。`examples/garden-plots` から、部品が公開する getter を手で宣言した JSDoc を外した（要らなくなった回避策）。ページは部品を `/` から名指すので、lint は `--root=public` で 0 件。root なしでは 2 件の warning（CI のリポジトリ全体の検査は root を渡さず、error だけを見るので変わらない）。
- **flaky が 1 件あった**（#747 の e2e、run 45281260650。マージのときに見落とした）: town-archive の「150 枚目の写真、『次へ』を 2 回、『戻る』を 3 回」が Chromium でタイムアウトし、再試行で通った。#747 は検査器だけの変更。
  - 失敗は補助関数 `showCard()` の `card.evaluate()`（カードを待ったまま 30 秒）。前後のテストはいつもの速さで終わっていて、ランナーが止まっていたのではない。最初の失敗の trace は残らない設定（`trace: "on-first-retry"`、成果物はジョブが落ちたときだけ）。
  - 再現しなかった: 手元で素のまま 60 回、32 ワーカーで 64 回、ページの CPU を 6 倍遅くして 36 回。16 倍・24 ワーカーでは 36 回中 10 回タイムアウトしたが、遅さだけが原因だった（タイムアウトを延ばして補助関数に見たものを言わせると 36 回とも通り、一覧は 2〜6 巡で 180 か 240 件を持ち、カードは毎回 10 歩目で見つかった）。
  - **原因は分かっていない**。1 回の失敗に合うのは: 歩く 400 歩だけで残り時間を超えるので、歩きは途中で終わっている — `count()` が見たときにカードがあり、`evaluate()` のときには無かった — か、ページが応えなくなった。
  - PR #752（test のみ）: `showCard()` が、どの段で失敗したかを言う（一覧が n 件を持つか・歩きは読み込み済みの終わりで止まる・カードは 2 秒以内にあること。何歩目か、窓の位置、描かれているカードの範囲、件数の行を添える）。存在しないカードは 6 秒でその行とともに落ちる。著者の「進めて」待ち。
  - 最初の失敗の trace を残すか（`trace: "retain-on-first-failure"` と、flaky のときも `test-results/` を上げる）は、ゲートの入力なので著者が決める。
- **残り**:
  - 拡張 2.22.0 の公開（著者）→ SHA の比較とタグ。
  - PR #752 のマージ、trace を残すかの決定。
  - `failOnFlakyTests`: 連続 9 回目（#746）の次の #747 で flaky が 1 件出たので、数え直し。その後は #748・#751・#752 の 3 回とも flaky 0（10 回続いたら入れる）。
  - エディタの補完は、DCC の定義の中でもページのキーと混ざる。エディタには `--root` に当たるものが無い。
  - examples/README.ja.md の継ぎ目アプリの表は music-room で止まっている。
  - core の残りは 4 B。
  - 止める目安には当たっていない。次は 4 巡目の 2 本目（移植する作者）。

### 4.30.0 の公開（2026-11-26）

- **中身**: minor。継ぎ目アプリ 4 巡目の 2 本目 street-reports（React 19 のアプリを、その e2e を書き換えずに wcstack へ移す）の所見。著者の決定 9 点（2026-11-25、v4-direction §5.26。すべて推奨どおり）と、「未決事項はドキュメントに残し、進めて」（2026-11-26）。
  - #754（merge commit bcdfd055）state: `$listKeys` のある一覧への代入が、項目だけ変わったときも、一覧を読む getter に届く（これまでは、メンバーと順が同じだと一覧そのものを書かなかった — カードが列から消えて、どの列にも入らなかった）。list-keys の add-on だけの変更で、core は触っていない。diagnostics の add-on: 式を書いた束縛に「An expression is not a path: use a filter … or a getter」、5 秒後の見回りで `[wcs/attribute-mustache]`（属性の値の `{{ }}`）と `[wcs/structural-element]`（`<template>` でない要素の `if:` / `for:`）、束縛の適用で `[wcs/style-object]`。
  - #755（64653a88）sse: WebKit は `beforeunload` を `navigate` より先に出す。その順を見た文書では `beforeunload` で閉じず、`pagehide` で閉じる。WebKit 26.5 でリンク 5 本: 接続 6 本 → 2 本（最初のリンクでは、順が分かる前なので閉じて開き直す）。
  - #756（8166409b）router: `<wcs-link current="page">`（アクティブなリンクの `aria-current` の値）。
  - #758（44d3cf4d）lint: `wcs/binding-expression`・`wcs/structural-element`・`wcs/collection-mutation`・`wcs/inline-import`（error）、`wcs/attribute-mustache`・`wcs/row-id-shared`・`wcs/event-name-case`・`wcs/key-binding`（warning）。`--strict` は、state をまるごと読めなかったという info（`wcs/state-src-unread`、トップレベルの spread の `wcs/path-dynamic-unknown`）を warning と同じに数える。キーごとの「読めない」は今までどおり通す。検査器のテスト 1,853 件、誤りの目録 251 項目。
  - #757（054bfd34）文書: `docs/coming-from-react.md`（日英・新規）、router README の「The state outlives the route」（`routeName` の `$watch` で戻す例をブラウザで確かめた）、seam-apps の street-reports の節、v4-direction §5.26。
  - 未決のまま文書に残したもの（§5.26）: router の「留まる」の API 案（`leave-hold`・`leaving`・`proceed()` / `stay()`）、getter が行の項目を行オブジェクトから読む形への lint、flaky の最初の失敗の残し方。
- **準備**: PR #759（merge commit b8c470cb）。CHANGELOG を `[4.30.0] — 2026-11-26` として締め、docs/upgrading-4x.md（日英）に 4.30.0 の節、固定版 18 か所、README の「未リリース」の印を外した。準備のブランチで heavy の検証と e2e を通した（#757 は 1 つのチェックが残っているうちにマージしていた。文書だけの変更）。
- **main で `minor`（run 45692473127）**: 成功した。版を上げたコミット 9b6ee099、タグ `v4.30.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 公開直後の 1 回目は npm 47/49（`@wcstack/signals` と `@wcstack/worker` の反映待ち）・SRI 43/44（jsDelivr の 502）・固定 URL 7/8。2 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #760（merge commit f605a681）: サイズの基準値を 4.30.0 の dist で取り直した。diagnostics 14,373 → 14,794 B（3 つの警告と式の案内）、list-keys 963 → 959 B、`index.esm.js` 61,541 → 61,956 B、`auto.min.js` 58,553 B、分割の core 24,787 B。`core.min.js` は 20,476 B のまま（残り 4 B）。slack は無い。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。拡張の版を 2.23.0 にし、CHANGELOG の節に日付を入れた。
  - 拡張 2.23.0: f605a681 の main で `npm run package`。890 ファイル、5,052,620 B、SHA-256 `950cc8a07bb5c676872691b00a4906f204a30f16921f660c2ff14fc8a29e25a5`。公開は著者（公開後に Marketplace の vsix と SHA を比べ、注釈付きタグ `vscode-wcs-v2.23.0` を f605a681 に）。
  - 拡張 2.22.0: Marketplace に出ていた。vsix を落として SHA-256 が手元のもの（`9e488b1d…68c9`）と一致するのを確かめ、注釈付きタグ `vscode-wcs-v2.22.0` を 0e32bd68 に付けた。
  - wcstack-skill: PR #79（merge commit 870f9d8）と注釈付きタグ `v4.30.0`。`references/coming-from-react.md`（新規）、state-binding（`$listKeys` と getter、落とし穴 64〜66）、router-and-scaffold（`current`、state はルートより長生きする）、io-node-catalog（WebKit の `<wcs-sse>`）、verification（`--strict` と新しい規則）、versions（4.29 以下に固定したページの 4 行）、刻印 23 か所。刻印した URL 9 つが 200 を返し、hook が npm の lint 4.30.0 で新しい規則を返すのを確かめた。
  - LP（wcstack.github.io 480dbe5）: リリースの表示、v4.30.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-62pasf6u…`。約 86 KB）、llms（references は 11 本）。
- **例の着地**: PR #761（merge commit 192030b1）。`examples/street-reports/`（作者の移植そのもの。React のソースは隣の `react-original/`）と `e2e/tests/street-reports.spec.ts`（React のアプリのテスト 50 件をそのまま。Chromium で全部、Firefox で 6 件）。イベントのストリームは `<wcs-sse>` に戻し、CDN の版の固定と `<div id="root">` の包みを外した。ゲートの入力は `e2e/playwright.config.ts` の Firefox の `testMatch` に spec の名前を足しただけ。途中で 4 つ見つかった（seam-apps「Landing street-reports」）:
  - **WebKit の `<wcs-sse>` は、ページの読み込みごとに 1 回、まだつなぎ直す**（4.30 は順を最初のリンクで学ぶ）。作者の「接続を数える」テストが WebKit でだけ 6 本を数えて落ちる（6 回中 6 回）。作者の手作りのストリームでは通る。リポジトリの e2e は WebKit を走らせない。例は `<wcs-sse>` のままにして README に書いた。最初のリンクも閉じずに済ませるかは未決（§5.26。Firefox で閉じるのが 1 タスク遅れるので、測ってから）。
  - WebKit × Playwright: リダイレクトの直後の `page.goto()` が、取りに行っている部品や開こうとしているストリームを切る。WebKit の自分のエラー行を Playwright が「捕まえられなかったエラー」として報告する。手元の dist から配ると頻繁に起きる（「/ redirects to /reports …」は手作りのストリームでも 4 回中 3 回。作者の元のアプリ — CDN、4.29.0 — は 100 回中 100 回通る）。記録だけ。
  - 機械: Chromium で約 7,000 回のうち 3 回、ページが空で現れた（`Failed to fetch dynamically imported module …/state/app.js`）。fixture に「落ちたリクエスト」を添える行を足して名前が分かった: `/lib/api.js` が `net::ERR_NO_BUFFER_SPACE`。12 ワーカーで 24 回ずつ繰り返すと、この機械の動的ポート 16,384 のうち約 8,100 が TIME_WAIT になる（Windows）。そのテストだけ 300 回、ページの読み込み 720 回では 0。アプリでもサーバーでもない。
  - lint の穴: 生成した schema（`stateSource` つき）を持つアプリが 2 つあると、manifest を両方渡す 1 回の実行では `wcs/manifest-state-collision`（error）になる — このリポジトリの CI の `wcs-validate` がそう渡すので、PR の最初の CI が落ちた。例は生成した manifest をコミットせずに着地させた（`--strict` で error 0・warning 0・info 10。README に作り方）。同居させるかは未決（§5.26）。
- **見落としていた失敗が 2 件あった**（#758 の最初の e2e、run 45681131246。後の 2 回が通ったのを見てマージし、最初の実行を見ていなかった。#761 の最初の実行の flaky を数えていて気づいた）:
  - **stamp-rally の「トークンが失効 → 保存済みの組で入り直す」が 3 回続けて失敗**（#761 の最初の実行では flaky）。原因は例のアプリ自身: `sessionExpired()` が理由の印を、新しい session と同じバッチで消していた。token の `$watch` はバッチの後に走るので理由を見ず、新しいトークンをサインアウトと取り違えて URL を `/` に置き換えた — **入り直した歩く人をホームへ飛ばしていた**。テストは、飛ばされる前の一瞬のスタンプ帳の見出しを捕まえて通っていた（手元では 150 回中 2 回落ちる。手順をなぞって 1.5 秒後に見ると 12 回中 12 回ホーム）。成果物に残っていた再試行の trace の通信記録（401 → login 200 → その後なし）から辿った。
  - **lending-desk の「/admin: 職員は入れ、団体は / へ」が flaky**。spec の補助関数 `signIn()` が、state の準備ができた直後に URL を読んで決めていた。遅い機械では、ガードの `/login` へのリダイレクトが届く前に「サインイン済み」と見て、サインインせずに戻った。アプリは正しかった。
  - PR #762: 例は理由を watch が読むまで残し、watch はスタンプ帳のデータを取り直す。テストは 2 回目のサインインの後の要求を待ってから、ページがどこにいるかを確かめる（直す前のアプリに対して 10 回中 10 回落ちる）。`signIn()` はページが落ち着く先（フォームか、サインインしている人の名前）を待つ。2 つの spec を Chromium と Firefox で 3 回ずつ（267 件）。4.31.0 の公開の後、2026-11-27 にマージした（下の 4.31.0 の節）。
  - 決まり: flaky は、PR の**すべての** e2e の実行で数える（最後の実行だけでなく）。失敗して後で通った実行も「再試行で通った」と同じ。
- **残り**:
  - 拡張 2.23.0 の公開（著者）→ SHA の比較とタグ。
  - PR #762 のマージ。
  - `failOnFlakyTests`: #758 の最初の実行（失敗 1・flaky 1）と #761 の最初の実行（flaky 1）で数え直し。#762 の後から数える（10 回続いたら入れる）。
  - 未決（§5.26）: router の「留まる」の API、getter が行の項目を読む形への lint、flaky の最初の失敗の残し方、`<wcs-sse>` の WebKit での最初の 1 回、生成した schema を持つアプリ 2 つの lint。
  - examples/README.ja.md の継ぎ目アプリの表は music-room で止まっている。
  - core の残りは 4 B。
  - 止める目安には当たっていない。次は 4 巡目の 3 本目（流れてくるデータ: `$stream`、`<wcs-worker>`）。

### 4.31.0 の公開（2026-11-27）

- **中身**: minor。外部の評価 — wcstack 4.28.0 でビルドなしの確定申告の下書きツールを 25 日で作る Advent Calendar の連載を書く間に当たった問題の記録（連載のリポジトリの `docs/issues-found.md`）。wcstack の側の 7 件は main（4.30.0）でもすべて再現した。著者の決定 7 点（2026-11-27、v4-direction §5.27。すべて推奨どおり）。
  - #764（merge commit c3c80e45）router・testing: `mount()` はページを文書の外で組み立ててから入れる（happy-dom は開始タグで接続を呼び、フラグメントを一度に入れても節ごと）。`<wcs-link>` は文書にルーターがまだ無ければ 1 マイクロタスク待ち（待っても無ければ従来どおり throw）、内部の行き先の `href` をロケーションの変化のたびに引き直す（違うときだけ書く）。`bootstrap` に並べた登録が `<wcs-state>` を定義しなければ `mount()` が reject する（並べると既定の `[bootstrapState]` を置き換える — README と skill は「足す」と書いていた）。
  - #765（13197fb3）typescript: カンマで並べたアクセサのキーを schema に載せる（`.` だけで分けて捨てていた）。`enum` の値と `anyOf` の要素を決まった順で書き、`check`（`stableStringify` と差分の列挙）は両方を集合として比べる — 並べ替えだけでは既存の manifest がすべて古いと言われる。行に型の無い一覧（`items: {}`）を emit / check が警告で名指す。
  - #766（dce29dc5）lint: schema が「分からない」所（`items: {}`・`null`・`any`）は schema が無いときと同じに検査する（schema を足しても検査は弱くならない）。「もしかして」をどの段にも。`wcs/getter-untracked-read` の一覧の形（`this.incomes.reduce((t, row) => t + row.amount, 0)` — §5.26 の未決）: 読んだ項目をパスで書く証拠があるときだけ、ページの束縛なら error、契約の無いカスタム要素かスクリプトなら warning。作る途中で、`collectNestedWriteRoots` の HTML 側（`#ro` を見ず、要素を問わず `value:` を数える）を証拠に使うと examples の state-cross-tab-todo と music-room に誤報したので、束縛の証拠は `collectBindingWrites` から取った。リポジトリのすべてのページの診断は 58 件のまま。検査器のテスト 1,872 件、誤りの目録 253 項目。
  - #767（c1c8aee4）文書: v4-direction §5.27、目録の `getter-untracked-row-read` と `schema-untyped-rows`。
- **準備**: PR #768（merge commit 5246604a）。CHANGELOG を `[4.31.0] — 2026-11-27` として締め、docs/upgrading-4x.md（日英）に 4.31.0 の節、固定版 18 か所、release.yml が外さない「未リリース」の印（拡張の README と誤りの目録）を外した。準備のブランチで heavy の検証（media-query・signals・state・wcstack・devtools・router）と手元の e2e（Chromium 739 件）を通した。e2e は手元で testing のビルドが state と server の dist を書き換え、追跡外のチャンクを残したので戻した。
- **main で `minor`（run 45901319553）**: 成功した。版を上げたコミット 22e61d71d、タグ `v4.31.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 1 回目は npm 45/49・SRI 41/44、2 回目は npm 48/49（`@wcstack/worker` — 実行のログには `+ @wcstack/worker@4.31.0` があった）、3 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #769（merge commit 35540952e）: サイズの基準値を 4.31.0 の dist で取り直した。動いたのは版の文字列の分だけ（分割の core 24,787 → 24,785 B、devtools 2,514 → 2,515 B、ssr 5,781 → 5,779 B）。`core.min.js` は 20,476 B のまま（残り 4 B）。slack は無い。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。拡張の版を 2.24.0 にし、CHANGELOG の節に日付を入れた。
  - 拡張 2.24.0: 35540952e の main で `npm run package`（その後 vscode-wcs のテスト 1,872 件）。890 ファイル、5,058,849 B、SHA-256 `ade5083eec8f1555dc497ebd480e239870a06de55812f7d962dd4f3efed3cc69`。著者が 2026-11-27 に公開した。Marketplace の vsix（`…/wcstack-intellisense/2.24.0/vspackage`）の SHA-256 が手元のものと一致し、注釈付きタグ `vscode-wcs-v2.24.0` を 35540952e に付けた。公開の直後は、Marketplace の版の問い合わせ（`vsce show`）がまだ 2.22.0 を返していた — vsix は版を名指せば取れる。**2.23.0 は Marketplace に出さなかった**（2.24.0 が 2.23.0 の中身を含む。タグも無い）。
  - wcstack-skill: PR #80（merge commit b3b4760 — README に更新の手順と版の固定 `#vX.Y.Z`、`mount()` の `bootstrap` の書き方）、PR #81（9069532）と注釈付きタグ `v4.31.0`。verification（`mount()` の reject、schema の `{}` の下、emit の警告と enum の順）、state-binding（一覧の行の合計と lint の報告）、versions（4.30 以下に固定したページの 2 行）、刻印 24 か所。刻印した URL 9 つが 200 を返し、プラグインの lint の hook が npm の lint 4.31.0 で `wcs/getter-untracked-read` の一覧の形を error として返すのを確かめた。
  - LP（wcstack.github.io 86dd150）: リリースの表示、v4.31.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-1ye9EhFP…`。約 86 KB。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、llms。ローカル 7/7、本番 8/9（いつもの `/tutorial/16-publish/app/` の API の 404）。
- **記事の側**（連載のリポジトリ。git ではないので、直す前のファイルを控えた）: 20 日目の表に `bootstrap` の 1 文、21 日目に 11 日目の 2 つの間違い（lint の error）と、getter の読み違いの実行時の警告（Chromium・CDN の 4.28.0 で出た文面）、24 日目に `#v4.28.0` でスキルを入れる補足、`issues-found.md` に訂正と結果。連載は 4.28.0 に固定しているので、記事の手順と結果は変わらない。
- **e2e の flaky**（マージの前にすべての実行で数える決まり）:
  - #765 の 2 回目の実行（main を取り込んだ後、run 45896043100）に 1 件: town-archive「150 枚目の写真」（Chromium、再試行で通過。#747 に続き 2 度目）。**名前と文面を読む前に、同じコマンドでマージまで進めた**（私の誤り。PR に後から記録した）。#752 で足した文面のおかげで状態が読めた: 180 点を読み込み済みなのに文書のカードは 40 枚（224…1941）、scrollY 0、150 枚目は下へ 1 歩も進む前から現れない。原因は未解明。
  - #766 の 2 回目の実行（run 45898148459）に 2 件: community-hall「検索で捨てたカードは手放される」（`[wcs/inserted-unbound] <span data-wcs="class.soldout: soldOut.e1">` — htmx の 4 回の差し替えのどれかのカードが束ねられずに入った。ページは router も `<wcs-link>` も使わない）と ekiden-entry「走者 7 人 … 2 つ上へ」（1 人目の氏名が 10 秒間 `四区　四郎`）。その実行は #764 の router のソースから dist を作り直していた（`verify.mjs --stale-dists`）ので、main（#764 入り）の router の dist で 2 つの spec を手元で `--repeat-each=12 --retries=0` — 288 件すべて通った。どちらも初めて flaky になったテストで、原因は見つかっていない。
  - `failOnFlakyTests` の連続回数は数え直し（#762 の後から数える決まりのまま）。
- **その後（2026-11-27）**:
  - PR #762（stamp-rally の例の不具合と e2e 2 件、4.30.0 の節）をマージした（merge commit d182e92d2）。マージの前に main を取り込んで CI をやり直した。e2e は 2 回とも flaky 0・失敗 0（11-25 の 779 件、main を取り込んだ後の 835 件）。`failOnFlakyTests` の連続回数は、この後の PR の e2e から数える（10 回続いたら入れる）。
  - この機械の Claude Code のプラグイン（wcstack-app）を 2.1.0（2026-09 に入れた写し）から 4.31.0 に更新した（`claude plugin marketplace update wcstack` → `claude plugin update wcstack-app@wcstack`）。入ったのはタグ `v4.31.0` のコミット 9069532 で、lint の hook も入った。効くのは Claude Code の再起動か `/reload-plugins` の後。
- **残り**:
  - 連載の 3-2（公開先が決まったら、19 日目の「404 になる」の説明を確かめる）。
  - 未解明の flaky 3 件（上）と、§5.26 の未決 4 件（router の「留まる」の API、flaky の最初の失敗の残し方、`<wcs-sse>` の WebKit での最初の 1 回、生成した schema を持つアプリ 2 つの lint）。
  - core の残りは 4 B。

### 4.32.0 の公開（2026-11-28）

- **中身**: minor。§5.26 に残した未決のうち、4.31.0 で決めた getter の lint を除く 4 件。著者の「未決の4件を解消しよう」に、測れるものを測ってから問いを 4 つ出し、著者はすべて推奨のとおりに決めた（2026-11-28、v4-direction §5.28）。
  - #773（merge commit 5802092c6）sse: 順がまだ分からない文書で、直前に `navigate` の無い `beforeunload` は閉じるのを 1 タスク待つ。決める前に 3 ブラウザで測った: WebKit の street-reports「3 往復でストリームが漏れない」は 4.31 で 3 回中 3 回落ち（5 本のはずが 6 本）、案で 3 回中 3 回通る。Firefox は待つ道（`page.goto()`）を通ってもメッセージ 6 回中 0 回で、次のタスクは 3 ブラウザとも `pagehide` より先。
  - #774（b5cf5459a）e2e: flaky なテストの最初の失敗を残す。調べると、最初の失敗の `error-context.md` は今の設定でも書かれていて、ワークフローがジョブの落ちたときしか上げなかった。reporter が `flaky.json` を書き、ワークフローは失敗か flaky のある実行で `e2e/test-results/` を上げる（14 日）。`screenshot: "only-on-failure"`。**この PR 自身の e2e で flaky 1 件（street-reports の間引きの検索、Firefox）を捕まえ、最初の失敗を読めた**: 要求が `["北", "北町2丁目"]`（60 ms おきの打鍵に 300 ms の間引き。CI で打鍵の間が空いた）。原因はまだ直していない。
  - #775（13acbc88f）lint: 違う状態ファイル（`stateSource`）を名指す schema どうしは衝突にせず、ページごとに当てる。street-reports が生成した manifest をコミットした。
  - #776（04f373648）router: `leaveHold` / `leaving` / `proceed()` / `stay()`。ガードのリダイレクトを止めないため `guardRedirect()` を足した。全数テストに `hold` / `proceed` / `stay` を足し、作る途中で 1 件見つけた（ガードを待つ間のクエリだけのナビゲーションが止まった）。深さ 5 まで通過。Chromium と Firefox は同じ文書の「戻る」をページに取り消させると測った。
  - #777（962630317）文書: v4-direction §5.28、verification-practices-study §4.1（日英）。
- **マージ**: #773 → #775（main を取り込み、CHANGELOG を見出しごとに合わせた）→ #774 → #776（2 回取り込んだ）→ #777。e2e はマージの前に PR のすべての実行で数えた: #773 は 2 回とも 835 件、#775 は 2 回とも 835 件、#776 は 3 回とも 841 件、いずれも flaky 0。#774 は 1 回で flaky 1（上）。
- **準備**: PR #778（merge commit a79066516）。CHANGELOG を `[4.32.0] — 2026-11-28` として締め（前書きと Upgrading の節）、docs/upgrading-4x.md（日英）に 4.32.0 の節、「まだ要るもの」から「router にページの中の『留まる』が無い」を外し、固定版 18 か所、release.yml が外さない「未リリース」の印（docs/typescript・docs/coming-from-react・誤りの目録・拡張の README・street-reports の README）を外した。途中で昔の印の外し忘れを 2 つ見つけて外した（誤りの目録の 4.9、docs/wcstack-manifest-schema.md の 4.26 が 2 か所）。manifest の仕様書 §5 に 2 つの schema の規則を足した。heavy の検証（media-query・signals・state・wcstack・devtools・router）、CI の e2e 841 件。
- **main で `minor`（run 46086834226）**: 成功した。版を上げたコミット f9530259d、タグ `v4.32.0`、GitHub Release（`sri.json` 付き。本文の先頭に CHANGELOG の節を足した）。
  - 検証: 1 回目は npm 48/49（`@wcstack/sse` — 実行のログには `+ @wcstack/sse@4.32.0` があった）・SRI 43/44・固定 URL 7/8（jsDelivr の signals が 502）、2 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #779（merge commit 874319e27）: サイズの基準値を 4.32.0 の dist で取り直した。動いたのは版の文字列の分だけ（分割の core 24,785 → 24,786 B、devtools 2,515 → 2,514 B、ssr 5,779 → 5,780 B）。`core.min.js` は 20,476 B のまま（残り 4 B）。slack は無い。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。拡張の版を 2.25.0 にし、CHANGELOG の節に日付を入れた。**拡張の CHANGELOG に「router の新しいメンバーを補完と検査が知る」と一度書き、誤りだったので外した**: 組み込みのタグの一覧（`builtinTags.generated.ts`）には `<wcs-router>` がもともと無く、lint は `<wcs-router>` のメンバー名を検査しない（`leaveHodl: dirty` も通る — npm の lint 4.31.0・4.32.0 とも）。
  - 拡張 2.25.0: 874319e27 の main で `npm run package`（その後 vscode-wcs のテスト 1,877 件）。890 ファイル、5,059,771 B、SHA-256 `f373affe5c5247c21ab6e55950f431d8da640476eb614efa6b0cc3d840c33e11`。著者が 2026-11-28 に公開した。Marketplace の vsix（`…/wcstack-intellisense/2.25.0/vspackage`）の SHA-256 が手元のものと一致し、注釈付きタグ `vscode-wcs-v2.25.0` を 874319e27 に付けた。
  - wcstack-skill: PR #82（merge commit 78fc5a9）と注釈付きタグ `v4.32.0`。router-and-scaffold（`leaveHold` / `leaving` の行とコマンド、ダイアログのハンドラ）、coming-from-react（`useBlocker` の行）、io-node-catalog（WebKit の最初のリンク）、verification（2 つの生成 manifest を 1 回の lint で）、versions（4.31 以下に固定したページの 2 行）、刻印 24 か所。刻印した URL 9 つが 200 を返した。
  - LP（wcstack.github.io 9d99bd3）: リリースの表示、v4.32.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-EmPSGnqq…`。約 87 KB — 86.6 KB を四捨五入。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、llms。ローカル 7/7、本番 8/9（いつもの `/tutorial/16-publish/app/` の API の 404）。本番に v4.32.0 が出ているのを確かめた。
  - 例: PR #780（merge commit f1ec17084）。street-reports の離脱のダイアログを `leaveHold: formBlocking` に移した（ガード 5 つ・`window` の関数・ナビのクリックの保留・`history.go(1)` を外した。76 行減、18 行増）。生成した manifest を作り直し（`check` は最新）、例の lint は 0/0/0。React のテスト群は変えずに、離脱のダイアログのテストが Chromium と Firefox で 8/8、例の単体テスト 29 件が npm の 4.32.0 で通った。手元で spec 全体を 3 回ずつ走らせて 168 件中 1 件落ちたのは、board のテスト自身の API の取得の `ECONNRESET`（8 ワーカー。単独で 4/4）。
- **`failOnFlakyTests`**: #774 の flaky で数え直し。その後 #776・#778 が flaky 0、#780 も flaky 0（841 件）— 3 回。
- **残り**:
  - street-reports の間引きの検索のテスト（Firefox）の flaky の原因（#774 の成果物で最初の失敗は読めた）。ほかの未解明の flaky 3 件（4.31.0 の節）。
  - この機械のプラグイン（wcstack-app）は 4.31.0。4.32.0 に上げるかは著者に問う。
  - 連載の 3-2（公開先が決まったら）。
  - core の残りは 4 B。§5.26 の未決は残っていない。次は 4 巡目の 3 本目（流れてくるデータ）。

### 4.33.0 の公開（2026-11-29）

- **中身**: minor。4 巡目の 3 本目の継ぎ目アプリ counter-assist（流れてくるデータ: `$stream` で流す回答・Worker での CSV・1 本の SSE の呼び出し表示）の分類から問いを 11 出し、著者は「すべて推奨で、決定して進んで」と決めた（2026-11-28、v4-direction §5.29）。4.32.0 の後の #784（diagnostics の `[wcs/inserted-unbound]` を 2 回見てから言う）と、flaky の原因を直した #783・#785（テストだけ）も入る。
  - #786（merge commit 7a3c5bbe0）state: `args` が `null` なら走らせない（始めない、または止めて畳み込んだ分を残す）。diagnostics に `[wcs/stream-error-unobserved]`・`[wcs/stream-source-shape]`・`[wcs/stream-fold-in-place]`・`[wcs/stream-value-written]`（temporal が埋める新しいフックの枠 `streamed` — core は 0 B）と `[wcs/event-before-binding]`、list-keys に `[wcs/list-keys-getter]`。`defineState` の型が `$stream` を知る（`WcsStateApi` は型の別名に）。拡張の preamble も対で直し、そこで見つけた欠陥（`$stream` を宣言した state で `$on` のハンドラの state のどの名前も `any`）も直した。最初の e2e で town-archive が 17 件落ちた: `<wcs-debounce>` の `fired` は最初から `[]` なので「値を持つ」が先に出た出来事の印にならなかった —— 新しい要素の値と比べるよう直した。同じ PR で、ベースのサイズゲートで判定する observe の手順が `bash -e` の下で落ちていたのを直した（slack を置いた PR で初めて表に出た）。
  - #787（aebeb6af2）signals: `resource` / `streamResource` は `source` を observer なしで呼ぶ（最初の `await` の前の読みが偶然依存になっていた）。2 つ目の反応の核が読み込まれたら一度言う（`[wcs/signals-second-core]`）。size-limit を 3.3 → 3.4 kB・6.9 → 7 kB に（文面が約 110 B。`verify.mjs` は `npm run size` を走らせない）。
  - #789（fdfcab777）lint: `wcs/stream-declaration`（error）・`wcs/html-sink-input`・`wcs/event-before-binding`（warning）、既存の `wcs/signals-dual-entry` の作り直し（版付きの URL と `+esm` を見分け、ページのローカルの module を読み、signals だけのページを「nothing to check」にしない）、`wcs/input-nested-write` の 2 つ目の直し方。組み込みのタグの一覧が出来事の出力（`events`）を持つ。作業ツリー ../wcstack-lint-ca でエージェントが作った。
  - #790（9608e31e9）例: lint の新しい警告が出た 6 つ（garden-plots・lending-desk・shift-desk・state-collab-board・state-cross-tab-todo・street-reports）で `url` / `name` を state から渡す。
  - #788（92dc43308）文書: v4-direction §5.29、seam-apps の記録（日英）、timing-and-firing-contract §31（日英）、誤りの目録の 5 項と signals の項、パッケージの文書 20 ファイル（streams・define-state・state・sse・websocket・broadcast・worker・testing・typescript・signals。日英）。パッケージの文書は作業ツリー ../wcstack-docs-ca でエージェントが書いた。
- **マージ**: #787 → #790 → #789（main を取り込み、CHANGELOG を見出しごとに合わせた）→ #786（同じく。拡張の CHANGELOG も。目録の event-before-binding の項を runtime "same" に）→ #788（目録をコードの後で描き直した）。e2e はマージの前に PR のすべての実行で数えた: #787 は 2 回とも 841 件、#789 は 841・840 件、#790 は 841 件、いずれも flaky 0。#786 は 4 回: 1 回目は失敗 17（上の誤報）、2 回目は flaky 2（router-admin の戻ったときのスクロール位置、shift-desk の 100 回開いた後のノード数 —— 変更が触れない所で、直近 14 回のほかの実行には出ていない）、その再実行と 3 回目は flaky 0。
- **準備**: PR #791（merge commit 0b8193d7c）。CHANGELOG を `[4.33.0] — 2026-11-29` として締め（前書き、lint の Upgrading、項を state → signals → lint の順に）、docs/upgrading-4x.md（日英）に 4.33.0 の節、「まだ要るもの」に「ページが離れて切れた `$stream` は error になる」を足し、固定版 18 か所、release.yml が外さない「未リリース」の印（packages/state/docs の 16 + 16、目録の #784 の 1 + 1）。
- **main で `minor`（run 46167587948）**: 成功した。版を上げたコミット d070d8d4b、タグ `v4.33.0`、GitHub Release（`sri.json` 付き）。
  - 検証: 1 回目は npm 45/49（view-transition・wcstack・websocket・worker がまだ見えなかった）・SRI 40/44・固定 URL 7/8、2 回目で npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 24/24・固定 URL 8/8。
- **公開後の作業**:
  - PR #792（merge commit 908b57db2）: サイズの基準値を 4.33.0 の dist で取り直し、#786 の slack（diagnostics 768 B・list-keys 192 B）を外した。diagnostics 14,794 → 15,965 B、list-keys 959 → 1,159 B、temporal 3,928 → 4,018 B、`index.esm.js` 61,956 → 63,321 B、`auto.min.js` 58,553 → 59,880 B。`core.min.js` は 20,476 B のまま（残り 4 B）。CLAUDE.md・AGENTS.md は数と版を置き換えた。拡張は 2.26.0。
  - 拡張 2.26.0: chore/after-4.33.0（908b57db2 と同じ中身）で `npm run package`（その後 vscode-wcs のテスト 1,902 件）。890 ファイル、5,081,764 B、SHA-256 `ad82060e625b146f151af48aec34b866a335b763ed8f758af23b7aac30a84ae2`。著者が 2026-11-29 に公開した。Marketplace の vsix（`…/wcstack-intellisense/2.26.0/vspackage`）の SHA-256 が手元のものと一致し、注釈付きタグ `vscode-wcs-v2.26.0` を 908b57db2 に付けた。
  - wcstack-skill: PR #83（merge commit d578d80）と注釈付きタグ `v4.33.0`。足場の行を版で固定（F1）、自分で始まる要素は state より先に動く（`url` / `name` は state から）、signals は 1 つの入口を 1 つの URL で、`null` で始める保存の一覧は getter で、束ねる前の時間（早く選んだファイルは失われる）、`$stream` の `args` → `null` と新しい診断、`$listKeys` は getter を名指さない、versions に 4.32 以下の行。刻印と固定 28 か所。
  - LP（wcstack.github.io 221c5d5・1d1fabb）: リリースの表示、v4.33.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-txeG6aNG…`。約 88 KB — 90,011 B ＝ 87.9 KB を四捨五入。1 度 87 と書いて直した。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、llms。ローカル 7/7。
- **例**: PR #795（merge commit 79f9cd84e）。counter-assist を examples/counter-assist/ に取り込んだ（著者「取り込みを進めて」。作業はエージェント）。4.33 で要らなくなった回避策を外した: `$stream` の「尋ねることが無い」に返す空の流れ（`args` → `null` に）、送信のマークアップの `disabled`、表示の窓口の名前の写し（`resource.value` は再開中も直前の値）。受付の `disabled` はエージェントが外したのを戻した（フォームの外の普通のボタンで、forms の後付けは守らない — ブリーフの誤り）。spec は作者の 24 件（9 件は Firefox でも）、ポート 9100 + 10 × index。手元で 1 回だけ Firefox の「停止」が落ち（文面を残せなかった）、その後 33/33 を 3 回、単独 12/12、並列で 99/99。CI の e2e は 873 件、flaky 0。
- **残り**:
  - この機械のプラグイン（wcstack-app）は著者の求めで 4.33.0 に上げた（d578d80）。
  - 作業ツリーの残骸 3 つ（.claude/worktrees/agent-a5ef…・../wcstack-lint-ca・../wcstack-docs-ca）の削除は著者に。`verify.mjs` に signals の `npm run size` を足すかも著者に。
  - core の残りは 4 B。次は 4 巡目の 4 本目（木と図）。

### 4.34.0 の公開（2026-11-29）

- **中身**: minor。5.0 の予告 —— 次のメジャーが変える既定を、それをしたページに、変わる前に言う（v5-direction §4.1。著者の決定は同 §8 の 16〜18、2026-11-29。記録は v4-direction §5.31）。ページの動きは何も変えず、core は 0 B。4.33.0 の後の #797（wc-bindable-protocol 0.11.0 への追随 —— 宣言の型が `requires` を知る —— と、5.x の方向の採択）と #798（到着順の全列挙スイート。テストだけ）も入る。
  - #799（merge commit c0207bbf0。1 コミット f622e1ae8、95 ファイル）: state の後付け `v5-migration`（全部入りの入口に入る。`/core` は入れたときだけ）が、`[wcs/v5-migration]` を種類と対象ごとに 1 回言う —— 同じ id の別のオブジェクトを代入した一覧、最初の同期が上書きする保存値と `null` に置き換わる種、真で始まる `trigger`、防がれなかった送信（読み直した次の読み込みでも言う）、`*` を含む `$postUpdate`、文字列を書いた数値の入力、束ねた `href` / `src` の `javascript:` の URL、`attr.on*:`、パスに束ねた handle、`$errorCallback` のある state の束縛の失敗、`$behavior` の 2 つ。storage は `key` を渡された要素が 1 回言う。既存の 3 つの知らせ（`[wcs/input-undefined]`・`[wcs/delegated-current-target]`・router の `[wcs/base-href-missing]`）に 5.0 の一文。lint は `wcs/v5-migration`（info）と、10 の文面の最後に 5.0 がどうするか。手引き migration-v5（日英、下書き）。例・fixture・README の `key=` を `storage-key=` に。目録は、実行時が知らせるようになった 10 項を移した（無言 118 → 108）。到着順のスイートに法則 AnnouncedInEveryOrder（5 通りのうち 2 通りで、定義が後から来る要素を見ていなかったことを見つけた）。
  - 後付けは hooks.ts だけに依存し（パーサーや config.ts を取り込むと、分割ビルドが core を 2 つ多いチャンクに切る: +490 B）、ページを歩かない（要素の束縛は、core が要素を束ねる直前に呼ぶ `ssrMark` のスロットで受け取る。自前の走査は 10,000 要素で 35 ms だった）。
  - **予告を、例のアプリにかけた。** 予告を入れたビルドで e2e 全体を回すと、Chromium で 8 本の spec の 113 件が予告で落ちた（アプリの spec はコンソールを読む）。正しかった予告は 2 つ: signals-shop が `mountNode` の `attrs` で渡していた `key`（signals の README もそう書いていた）と、family-ledger の同じ id で代入し直される一覧（`$listKeys` を足した）。残りは予告の誤りで、3 種類を直した —— アクセサペアに束ねた 5 本のアプリに出ていた「種を `null` に置き換えた」（setter が `null` を取り合わないので、何も置き換わっていない）、種を知るために getter をページより先に評価していたこと（diagnostics の `[wcs/setter-unobserved]` が、黙っていた stamp-rally で鳴った）、getter の返す一覧 12 本に、効かない `$listKeys` を勧めていたこと。実行時に言うのは「ページが今日ちがう書き方をできるもの」に絞った（代入される一覧だけ。setter のあるパスの保存値には言わない）。後付けの単体テストは、この間ずっと通っていた。seam-apps の記録（日英）、diff-checklist に `console-read-by-examples`。
- **マージ**: #797 → #798 → #799。#799 の CI は 15 チェック、e2e は 886 件で retry なし。
  - ローカル（Windows、ワーカー 12）の e2e は毎回は通らなかった。修正の直後の全体は 886 件。その後の全体 2 回で Firefox が 2 件・1 件、Firefox のプロジェクトを 4 回繰り返すと（368 件）このビルドで 3 件・3 件、4.33.0 の dist で 2 件・0 件。`[wcs/v5-migration]` で落ちたものは無い。
  - 原因が取れたのは stamp-rally の「サーバーが 1 で終了した」（4 回）: spec に一時的に stderr を出させると `listen EADDRINUSE :::8300`。spec は `afterAll` でサーバーを kill して終了を待たず、fullyParallel ではそれがテストごとなので、同じワーカーの次のテストが同じポートを取りに行く。終了を待っていなかったのは 4 本（stamp-rally・town-archive・ekiden-entry・router-i18n）で、サーバーを立てるほかの 21 本は待っていた（この記録の最初の版は「ほかの継ぎ目アプリの spec も同じ作り」と書いていた: 数えていなかった）。後で直した（下）。
  - ほかは、ページ遷移で切れた要求を Firefox が報告し、spec のコンソールの検査がそれを見るもの（`<wcs-fetch>` の NetworkError が `[wcs/io-error-unobserved]` として 3 回 —— このビルド。`EventSource` の中断が 2 回 —— 4.33.0 の dist）と、1 回ずつのもの（Firefox の `browserContext.close` のプロトコルエラー、counter-assist の進捗の文、最初の Chromium 全体での lending-desk の 60 秒のタイムアウト）。736 件ずつで 6 件と 2 件。この件数では、率が変わっていないとは言えない。
- **準備**: PR #800（merge commit d4f5d0bb5）。CHANGELOG を `[4.34.0] — 2026-11-29` として締め（lint の項に拡張の版）、docs/upgrading-4x.md（日英）に 4.34.0 の節（要らなくなった回避策は無い: 挙動を変えないリリース）、固定版 18 か所、release.yml が外さない「未リリース」の印（migration-v5 の 1 + 1、目録の 22）。日本語の印は、release.yml 自身の外し方に合わせて「4.34 から」と空白を残した（最初は詰まっていた）。
- **main で `minor`（run 46267407442）**: 成功した（13:25:46Z → 14:06:32Z）。版を上げたコミット 1ed627ce7、タグ `v4.34.0`、GitHub Release（`sri.json` 付き）。起動は、著者の指示で Claude が `gh workflow run` で行った（これまでは著者）。その前に、著者の指示で、もう一方の作業ツリーの `.claude/settings.local.json` をこの作業ツリーにコピーした（push・PR・マージ・ワークフローの起動は確認のプロンプトになる）。
  - 検証: 直後は npm 46/49（upload・worker・wcstack がまだ見えなかった —— 実行のログには 3 つとも `+ …@4.34.0` があった）、約 3 分後に 49/49。その後、npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 25/25（`features/v5-migration.js` が増えた）・固定 URL 8/8。
- **公開後の作業**:
  - PR #801（merge commit 6a17f5714）: サイズの基準値を 4.34.0 の dist で取り直し、#799 の slack（`index.esm.js` と `auto.min.js` に 1,024 B ずつ）を外した。`index.esm.js` 63,321 → 66,029 B、`auto.min.js` 59,880 → 62,648 B、diagnostics 15,965 → 16,037 B、後付け `v5-migration` は 3,300 B（新規）。`core.min.js` は 20,476 B のまま（残り 4 B）。CLAUDE.md・AGENTS.md は数と版を置き換え、CLAUDE.md には `v5-migration` の後付けと 5.0 の文書の所在を足した。拡張は 2.27.0。
  - 拡張 2.27.0: chore/after-4.34.0（6a17f5714 と同じ中身）で `npm run package`（その後 vscode-wcs のテスト 1,918 件）。890 ファイル、5,091,479 B、SHA-256 `2f788a35963e4426e68229c3570b427c538f7bef7f3681a94588345caff2ba97`。著者が 2026-11-30 に公開した。Marketplace の vsix（`…/wcstack-intellisense/2.27.0/vspackage`）の SHA-256 が手元のものと一致し、注釈付きタグ `vscode-wcs-v2.27.0` を 6a17f5714 に付けた。
  - wcstack-skill: PR #84（merge commit 61cf439）と注釈付きタグ `v4.34.0`。5.0 で変わること（state-binding §17 の表 —— 5.0・4.x・両方で動く書き方 —— と、SKILL.md の一段。`[wcs/v5-migration]` は直す指摘として扱う）、`storage-key`（目録の行・例 4 つ・coming-from-react・よくある失敗の表）、変わる構文を教えている場所の一行（`$listKeys`・`*` を含む `$postUpdate`・`attr.on*:` と `javascript:` の URL・数値の入力・`onsubmit#prevent`）、後付けの表に `features/v5-migration`、versions に 4.33 以下の行。刻印と固定 28 か所（固定 URL 12/12）。この機械のプラグイン（wcstack-app）は、著者の求めで 4.34.0 に上げた（61cf439）。
  - LP（wcstack.github.io f2b3a46）: リリースの表示、v4.34.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-kPoT1qH6…`。約 91 KB — 92,924 B ＝ 90.7 KB を四捨五入。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、llms（スキルの v4.34.0 から）。ローカル 7/7（ステップ 16 の app は、公開するフォルダとしてルートに置いて開いた）、公開後のサイト 6/6。
  - e2e の spec の立て直しの競合（2026-11-30）: 4 本の `afterAll` を、ほかの 21 本と同じく kill の後に終了を待つ形にした。直した 4 本を全プロジェクトで 3 回ずつ: 327 件のうち 326 件で、サーバーの起動失敗は無い。Firefox のプロジェクトを 4 回繰り返す実行を 2 回: 736 件のうち 736 件（直す前は、同じ条件の 2 回とも起動失敗が出た）。落ちた 1 件は別のもの —— town-archive（Firefox）で、テスト自身の `/api/_test/log` への要求が `read ECONNRESET`。サーバーの keep-alive の締切（5 秒）と重なった、という仮説を試したが再現しなかった（151 回）。Playwright の request は接続を使い回す（2 回の要求で接続は 1 本）ことは確かめたが、締切の前後でクライアントのイベントループを 80 ms 止めても再現しない（13 回 — 要求はループが空いた後に出るので、閉じた接続を拾わない）。残る窓は、要求がサーバーに届く途中でサーバーのタイマーが接続を閉じる場合で、作れていない。原因は分かっていない。
- **残り**:
  - town-archive の `read ECONNRESET`（上）は 1 回見ただけで、原因が分かっていない。
  - core の残りは 4 B。v5-direction §8 の 1 では、4.x はこの予告の minor で締め、次は `release/5.0` を切って 5.0 の作業（§4.3 の core の棚卸しから）に移る。

### 4.35.0 の公開（2026-12-20）

- **中身**: minor。4.34.0 の後に main へ入ったものを、4.x の利用者にも出した（著者の指示、2026-12-20「4 系列も出そう」。5.0.0-rc.2 と並べて出す）。v5-direction §8 の 1 では 4.x は 4.34.0 で締める予定だったが、rc の間に main へ入った修正と追加（データを残す・送らないなどの欠陥が多い）を 5.0.0 まで止めない判断。core は 20,476 → 20,473 B（-3 B）。
  - router: Navigation API のあるブラウザで、basename の内側への `<form method="post">` をルートの遷移として受けていた（送らず、項目を捨てた）。今はサーバーへ送る（#839、#829）。
  - state: `for:` / `if:` のテンプレートで、マークアップが `.content` に無いもの（JSX・Vue のテンプレート・`appendChild()`）を `[wcs/template-children]` で知らせる（#882、#878）。forms の IME: 組み立て中に外され、戻ってフォーカスを得た欄が、それ以降の書き込みを持ち続けていた（#905、#892）。diagnostics の 5 秒後の見回りが、属性ごとに `Attr` ノードを作っていた（#868）。`define()` が前の描画のレジストリを `WeakRef` から読み、描画中の GC がそのウィンドウを回収できなかった（#854 の一部）。
  - server: Bun と Deno で Node と同じに描く（#851、#850）。Cloudflare Workers（`nodejs_compat`）で描く（#853、#852）。描画のウィンドウを閉じ、タイマーを待たない（#854）。描画が状態のモジュールとデータをプロセスに残さない（#898、#876）。inline の状態を間接の `eval` でコンパイルする（#907、#901）。
  - clipboard: README の読み取りの例（`text: pasted` は初期化に失敗した）を spread に（#845、#843）。
  - 文書: islands（種のボリューム #858・#859、Blade と Livewire と React / Vue の中のアイランド #880、部分の差し替えと保たれる要素 #914）。テストと e2e: 失敗した要求を添付する #903、例のサーバーを 127.0.0.1（と ::1）で #909・#916、chromium-media の映像をソフトウェアで符号化する #919 ほか。research/mcp（private、公開されない）の PR 9 本も main に入っている。
- **準備**: PR #921（merge commit a7ea10ec3）。CHANGELOG を `[4.35.0] — 2026-12-20` として締め、docs/upgrading-4x.md（日英）に 4.35.0 の節、固定版 18 か所、release.yml が外さない「未リリース」の印 6 か所（目録の JSON と islands の文書）。拡張は出さない（2.27.0 の後に lint の変更が無い）。
- **main で `minor`（run 50560350310）**: 成功した（00:37:52Z → 01:18:39Z）。版を上げたコミット 831e1bedf、タグ `v4.35.0`、GitHub Release（`sri.json` 付き）。起動は、著者の指示で Claude が `gh workflow run` で行った。
  - 検証: 直後は npm 45/49（wcstack・websocket・tilt・worker がまだ見えなかった —— 実行のログには 4 つとも `+ …@4.35.0` があった）、約 3 分後に 49/49。その後、npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 25/25・固定 URL 8/8。
- **公開後の作業**:
  - PR #922: サイズの基準値を 4.35.0 の dist で取り直した（slack は無かった）。`index.esm.js` 66,029 → 66,432 B、`auto.min.js` 62,648 → 63,067 B、分割の core 24,786 → 24,813 B、diagnostics 16,037 → 16,270 B、ssr 5,782 → 5,940 B。`core.min.js` は 20,473 B（残り 7 B）。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。
  - wcstack-skill: PR #85（merge commit ab72ded）と注釈付きタグ `v4.35.0`。basename の内側の POST のフォーム、コンポーネントの中の `data-wcs` と `[wcs/template-children]`、保たれる部分と種のボリューム、server の Bun・Deno・Workers とモジュールを残さない描画、versions に 4.34 以下の行。skill の clipboard の例が #843 と同じ `text: pasted` を教えていたのも直した。刻印と固定 28 か所（固定 URL 12/12）。
  - LP（wcstack.github.io 5d07f59）: リリースの表示、v4.35.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-DzMp0uZw…`。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、大きさは約 91 KB のまま（93,348 B）、llms（スキルの v4.35.0 から）。ローカル 7/7（ステップ 16 の app は、公開するフォルダとしてルートに置いて開いた）、公開後のサイト 6/6。
- **残り**:
  - 5.0.0-rc.2: main を `release/5.0` に取り込む。`release/5.0` で「5.0（未リリース）」にしていた main の 4.35 の印（v5-direction §10 の 4 か所の注記: server の README の 14 か所と Workers の 6 か所、#876 の 10 か所、文書と目録の 8 か所、コメント 3 つ）は「4.35 から」に戻る。

### 4.36.0 の公開（2026-12-23）

- **中身**: minor。rc.3 の準備と公開の間に main へ入ったものを、4.x の利用者にも出した。4.35.0 にある欠陥（止めた後に点くカメラ、終わらない 2 つのタブの保存）を含むので、5.0.0 を待たない（著者の指示、2026-12-23）。core は 20,473 → 20,474 B（+1 B、残り 6 B）。
  - state: `$on` のハンドラーの中で、同じ出力に束ねたパスが、書いた順によらずイベントの値を持つ（#967、#965）。値の束縛を capture の受け手にした。初めの案（event-token の受け手を最後に付ける）は、後の入力が同期で出すイベントを token が聞き逃すので採らなかった。
  - I/O 要素 12 個: 要素のイベントの中で出したコマンドが、後に出したのと同じに効く（#959・#964・#966、#952・#953）。Core ごとの全数検査が付いた。再入が無くても起きる欠陥が 2 つ出た: 許可を尋ねている間の `stop()` を忘れて後から点くカメラと、止めた直後の `start()` を失う `<wcs-listen>`。#953 の残りは 19 の Core。
  - storage: 互いの保存に応え続ける 2 つのタブを、続けて 100 回で止める（#968、#963。`save-loop` と `[wcs/storage-save-loop]`）。README は、形を変えるときはキーも変えるよう案内する（#962）。
  - server と router と state: `renderToString(html, { concurrent: true })`（#934・#943）、描画ごとの設定（#948）、描画ごとの `<head>` とレイアウトのファイル（#949）。
  - そのほか: 読めない `npm view … readme` の案内（#933）、`release.yml` の版そろえが別のリポジトリの `@wcstack/*` に触れない（#950）、再試行で通ったテストは CI を落とす（#930）。
- **準備**: PR #969（merge commit 73b415ec0）。#967 と #968 を重ね、CHANGELOG の衝突をその中で解いた（#969 のマージで 3 つとも入った）。CHANGELOG を `[4.36.0] — 2026-12-23` として締め、docs/upgrading-4x.md（日英）に 4.36.0 の節、固定版 18 か所。「未リリース」の印は README の 18 か所だけで、release.yml が外した。拡張は出さない（2.27.0 の後に lint の変更が無い）。手元の全体の検証で `split.test.ts` のフックが 60 秒を超えた: 過去のビルドのチャンク 459 個を毎回縮め直していた（27.5 秒、今回の分だけなら 1.7 秒）ので、始めに出力先を空にした。
- **main で `minor`（run 51268286002）**: 成功した（06:41:27Z → 07:14:49Z）。版を上げたコミット d29accc77、タグ `v4.36.0`、GitHub Release（`sri.json` 付き）。起動は、著者の指示で Claude が `gh workflow run` で行った。
  - 検証: 1 回目で全部そろった。npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 25/25・固定 URL 8/8。`next` は 5.0.0-rc.3 のまま。
- **公開後の作業**:
  - サイズの基準値を 4.36.0 の dist で取り直した（slack は無い。この記録と同じ PR）。`index.esm.js` 66,432 → 66,553 B、`auto.min.js` 63,067 → 63,181 B、分割の core 24,813 → 24,815 B、ssr 5,940 → 6,076 B、diagnostics 16,270 → 16,272 B。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は数と版を置き換えた。
  - wcstack-skill: PR #88 と注釈付きタグ `v4.36.0`。イベントの中のコマンド、`$on` と束ねたパス、`save-loop`、描画ごとの設定と `concurrent`、versions に 4.35 以下の行。刻印と固定 28 か所（固定 URL 12/12）。
  - LP: wcstack.github.io の PR #2。リリースの表示、v4.36.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-WpuOfivZ…`。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、大きさは約 92 KB（94,097 B）、llms（スキルの v4.36.0 から）。
- **残り**:
  - main を `release/5.0` に取り込む。`release/5.0` で「5.0（未リリース）」にしていた main の 4.36 の印（router・server・state の README）は「4.36 から」に戻し、CHANGELOG の下書きから 4.36.0 で出た項目を外す。#967 で 5.0 の core は 20,445 B になる見込み（測定済み）。

### 4.37.0 の公開（2026-12-24）

- **中身**: minor。#953 の残りの Core（#972〜#975）。I/O の 24 パッケージの src が変わり、`@wcstack/state` の src は変わらない（core 20,474 B のまま、残り 6 B）。patch にしなかったのは、いま動いているページから見える挙動が 3 つ変わるから（CHANGELOG の `Upgrading`: 最後の `tick` での `running`、停止中の recorder の `start()`、storage の `loading` のときの `value`）。
  - 要素のイベントの中で出したコマンドが、後に出したのと同じに効く。4.36.0 の 12 個に続き、すべての I/O 要素で。#953 の 36 の Core すべてに全数検査が付いた（magnetometer と ambient-light-sensor にも付けた）。media-query と tilt は直すところが無く、検査だけを足した。
  - 再入が無くても起きる欠陥が 7 つ出た: `stop()` の直後に失われる `<wcs-recorder>` の録画と次の `start()`、`interval` を変えた後の `<wcs-timer>` の `resume`、全画面・ポインターロック・ピクチャーインピクチャーの要求に答えている間の終了、表示の前に閉じた Service Worker の通知（Firefox）、重なった操作の先に終わる `loading`（`<wcs-geo>`・`<wcs-clipboard>`）、話している間の `<wcs-speak>` の `paused`、`close()` の後の `<wcs-midi>` の `TypeError`。
  - 例: counter-assist の入力欄が、答えが流れてくる間に動かない（#977）。Firefox の e2e が 1 回落ちたのを調べて見つけた —— 押している間に「停止」のボタンが 46〜74 px 動き、クリックが外れていた。4.36.0 の dist でも起きる。
- **準備**: PR #978（merge commit 901bfe014）。CHANGELOG を `[4.37.0] — 2026-12-24` として締め、docs/upgrading-4x.md（日英）に 4.37.0 の節、固定版 18 か所。「未リリース」の印は README の 20 か所だけで、release.yml が外した。拡張は出さない（2.27.0 の後に lint の変更が無い）。#976（server を `@wcstack/happy-dom` に）は入れていない（著者の判断、2026-12-24）。
- **main で `minor`、1 回目（run 51466869172）**: 公開の前の「Test all packages」で止まった。npm・タグ・Release には何も出ていない。落ちたのは server の `render.concurrent.router.test.ts` の 1 件で、`<head>` を読む側が 20 ms の固定で待ち、状態が題名を書く前に読んでいた（書き込みを 30 ms 遅らせると手元でも同じ失敗）。題名が書かれるまで待つように直した（#979、テストだけ）。
- **2 回目（run 51480054025、main 631af2051）**: 成功した（01:11:34Z → 01:47:00Z）。版を上げたコミット 784e4e847、タグ `v4.37.0`、GitHub Release（`sri.json` 付き）。起動は、著者の指示で Claude が `gh workflow run` で行った。
  - 検証: 直後は npm 44/49（signals・typescript・storage・worker・wcstack がまだ見えなかった —— 実行のログには 49 個とも `+ …@4.37.0` があった）、約 2 分後に全部そろった。npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 25/25・固定 URL 8/8。`next` は 5.0.0-rc.3 のまま。
- **公開後の作業**:
  - サイズの基準値を 4.37.0 の dist で取り直した（slack は無い。この記録と同じ PR）。src が変わらないので差は版の文字列による 1 B ずつ: `auto.min.js` 63,181 → 63,182 B、分割の core 24,815 → 24,816 B、ssr 6,076 → 6,075 B。`index.esm.js` 66,553 B と `core.min.js` 20,474 B はそのまま。結合の基準値も変わらない。 CLAUDE.md・AGENTS.md は版を置き換えた。
  - wcstack-skill: PR #89 と注釈付きタグ `v4.37.0`。すべての I/O 要素でイベントの中のコマンド、最後の `tick` の `running`、要求中の終了、recorder・通知・`loading`、versions に 4.36 以下の行。刻印と固定 28 か所（固定 URL 12/12）。
  - LP: wcstack.github.io の PR #3。リリースの表示、v4.37.0 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-lS6rAHoQ…`。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、大きさは約 92 KB（94,284 B）、llms（スキルの v4.37.0 から）。
- **残り**:
  - main を `release/5.0` に取り込む。試しに取り込んで、衝突は CHANGELOG・CLAUDE.md・`StorageCore.ts` の 3 つだけと確かめてある（5.0 の storage は、キーが無いときに `undefined` を返す）。印は「4.37 から」になる（公開の前は `unreleased-marks.mjs` が 5.0 の側で断るので、公開を待った）。
  - #953 に書いた、仕様と実装の食い違い（execution model の §4.1・§8・§12 と conformance の一覧）。

### 4.37.1 の公開（2026-12-25）

- **中身**: patch。#956 の直し（#984）だけ。自分の `CustomElementRegistry` を持つ shadow root の中で、`for:` の行と `if:` の枝に置いたカスタム要素が空のままだった。測ったのは Chrome 159・Chromium 161・Firefox 162・WebKit 27.2（4.37.0 ではどれも空、直した版ではどれも動く）。Chromium 149 では行は動くが、ページと shadow root の両方が定義するタグがページのクラスになっていた。
  - 原因: 行を `importNode(content, true)` で複製していた。複製は document の登録簿の要素になり、今のブラウザは差し込んでも付け替えない（DOM 標準のとおり）。テンプレートの登録簿を渡すようにし、行が置かれるのを待つ処理を外した。core は 20,474 → 20,435 B（残り 45 B）。
  - CI で見えなかった理由: e2e の Playwright が 1.61.1（Chromium 149）に固定されている。上げるか、安定版の Chrome のジョブを足すかは未決（#956 の残りの完了条件）。Chromium 159 で e2e の全体を走らせると、この直しと関係なく 9 件落ちる: stamp-rally の 6 件（`DeviceOrientationEvent.requestPermission` が加わった）、bfcache の 2 件（headless shell は復元しない）、city-library の 1 件（時間帯の表記が `GMT+0`）。
  - #984 の最初の CI は e2e の flaky 1 件で落ちた。`state-mount` の試験が、ページが結び付く前にボタンを押していた。`load` の瞬間のクリックは、4.37.0 でも直した版でも 40 回中 40 回失われる。同じ形の 6 本の spec が、結び付いた値を待ってから操作する。
- **準備**: PR #988（merge commit e6c0812af）。CHANGELOG を `[4.37.1] — 2026-12-25` として締め、docs/upgrading-4x.md（日英）に 4.37.1 の節、固定版 18 か所。拡張は出さない（2.27.0 の後に lint の変更が無い）。
- **main で `patch`、1 回目（run 51646258043）**: 計画の段で止まった。起動と同じ頃に #986・#987・#989・#992 が main に入り、run の先頭が main の先頭でなくなったため。npm・タグ・Release には何も出ていない。入ったのは CI・試験・文書だけで、`packages/` は変わっていない。
- **2 回目（run 51646468977、main 4cba107f4）**: 成功した（18:45:15Z → 19:22:11Z）。版を上げたコミット c8c3207e3、タグ `v4.37.1`、GitHub Release（`sri.json` 付き）。起動は 2 回とも、著者の指示で Claude が `gh workflow run` で行った。
  - 検証: 直後は npm 42/49（実行のログには 49 個とも `+ …@4.37.1` があった）、約 6 分後に全部そろった。npm 49/49・`latest` 49/49・来歴証明 49/49・SRI 44/44・分割エントリのダイジェスト 25/25・固定 URL 8/8。`next` は 5.0.0-rc.3 のまま。
- **公開後の作業**:
  - サイズの基準値を 4.37.1 の dist で取り直した（slack は無い。この記録と同じ PR）。`index.esm.js` 66,553 → 66,503 B、`auto.min.js` 63,182 → 63,146 B、分割の core 24,816 → 24,772 B。add-on は release・ssr・temporal・`split/auto.js` が 1〜3 B 減った。結合の基準値は変わらない。CLAUDE.md・AGENTS.md は版と数字を置き換えた。
  - docs/islands.md（日英）のウィジェットの例の固定版を 4.20.0 から 4.37.1 に上げ、理由を書いた。
  - wcstack-skill: PR #90（マージの後に注釈付きタグ `v4.37.1`）。islands・router・state-binding・versions の該当箇所と、刻印と固定 28 か所（固定 URL 12/12）。
  - LP: wcstack.github.io の PR #4。リリースの表示、v4.37.1 の一文（日英）、固定版、ステップ 16 の integrity（`sha384-6kgHR03u…`。手元の dist・`sri.json`・jsDelivr のファイルの 3 つで一致）、大きさは約 92 KB（94,124 B）、llms（スキルの v4.37.1 から）。
- **残り**:
  - `release/5.0` には直しだけを先に入れてある（#990）。版を上げたコミットとこの記録は、次に main を取り込むときに入る。そのとき 5.0 の CHANGELOG の「Fixed」にある #956 の項目を外す。
  - `packages/state` の Windows でのビルドが、esbuild の書いた直後のファイルを terser が上書きする所でまれに止まる（`UNKNOWN`、errno -4094）。やり直すと通る。原因は別のプロセスがファイルをつかんでいることと推定（未確認）。
  - `<wcs-tilt>` と `<wcs-accelerometer>` が、新しい Chromium の `requestPermission()` の答え `"prompt"` を `denied` と報告する。
