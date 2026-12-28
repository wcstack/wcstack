# 実装から仕様を吸い出し、反例を探す — 検討
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

- **状態**: 検討（2026-11-03）。著者は同日、推奨どおりに決定した（§6）。決定が求める作業の計画は §7
- **出典**: mizchi「[実装コードから仕様を吸い出して Z3 / TLA+ でバグを払い出す — 実践プレイブック](https://gist.github.com/mizchi/db7817e6fc077d567c41cd9d41bb1c53)」。以下「プレイブック」
- **English**: [formal-methods-study.md](./formal-methods-study.md)

プレイブックは実装を事実上の仕様とみなす。コードが主張していることと、黙って決めていることを吸い出し、その主張を全入力・全順序で機械に攻撃させ、出た反例をドメインを知る人に「意図か？」と問う — 意図なら明文化し、意図でなければバグ。最終成果物は証明の山ではなく台帳である: 実装の主張、機械が見つけたこと、著者への確認質問。

本書は、この手法が wcstack に合うかを検討し、コードの 2 か所で試し、決まったことを記録する。

## 1. wcstack に既にあるもの

手法の大半は、別の名前で既にある。欠けているのは機械のほうで、今ある検査はどれも誰かが選んだケースである。

| プレイブック | wcstack では | 状態 |
|---|---|---|
| 名前付きの不変条件をトレースで検査する（§4・§6） | [io-node-trace-conformance.md](./io-node-trace-conformance.md) の §6 共通適合法則と §5 適合ベクトル | 草案・Phase 0 |
| 同値類と境界からケースを作る（§4） | [io-node-pattern-testing-plan.ja.md](./io-node-pattern-testing-plan.ja.md): 初期条件・順序付き操作・期待出力・禁止出力 | 提案・未実装 |
| わざと壊した実装で検査が効いていることを示す（§5） | 同じ計画の §10: 余分な fetch をわざと許し、ケースが落ちるのを見る | 提案 |
| 参照実装に対するランダム入力 | `packages/signals/__tests__/reactive.property.test.ts`（fast-check） | 使用中・signals のみ |
| 反例 →「意図か？」→ 決定（§0） | 継ぎ目アプリ: 所見を推奨付きで著者に問い、決定は [v4-direction-2026-10.md](./v4-direction-2026-10.md) §5.x へ | 4.1 から使用中 |
| 台帳（§8） | [mistake-catalogue.ja.md](./mistake-catalogue.ja.md)、[seam-apps.ja.md](./seam-apps.ja.md) の記録 | 使用中 |
| 設定を保存するときの検査（§1） | `wcs-validate` と拡張 | 使用中 |

プレイブックが足すのは、ケースを生成することである: ある長さまでの全操作列、述語の入力の全組み合わせをコードに対して回し、主張を法則として検査する。

## 2. 道具: Z3 も TLA+ も入れない

wcstack にはどちらも要らない。

- **Z3** は「全入力について」に答える。ここで検査する価値のある述語 — リンクの現在判定、ルートの優先順位、リリースワークフローの拒否 — は、数個の属性を少数の代表値で取れば足りる。数千通りの直積はミリ秒で回り、ソルバーは要らない
- **TLA+** は「全順序について」に答えるが、相手は手で書いたモデルである。プレイブック自身の警告（§6・§7）はそのモデルとコードの隔たりで、記憶から組んだモデルは違うものを証明する。wcstack の状態を持つ部分は直接駆動できるほど小さい: 実物のオブジェクトに全操作列を再生し、一手ごとに法則を確かめる。ずれるモデルが無い
- **プレイブック自身の規則**（§1）: 状態空間が有限で決定的なら素の全列挙が一番安い。1 つのオブジェクトへの有界な呼び出し列はその両方である
- **プロジェクトの規則**: ランタイム依存ゼロは関係しない（試験だから）が、Java のモデル検査器や大きな WASM のソルバーを CI に置くのは、このプロジェクトが避けてきた種類の準備である。有界全列挙は普通の Vitest ファイルの数十行の TypeScript で、今ある CI のジョブで回る

有界は全長についての証明ではない。実際にはそれで足りる: 欠陥の多くは小さな反例を持ち（small-scope hypothesis）、下で見つかった 2 件はどちらも 5 手以内である。TLA+ は 1 か所、view transition 下のルーター（§5）で、実コードの駆動が現実的でないと分かったときの選択肢として残す。

## 3. 検査の書き方

1. **モデルでなく実コード。** 偽物にするのはプラットフォームだけ（view transition、Navigation API、ガードの Promise）。パターン試験の計画と同じ
2. **法則はドメインの言葉で、文書から取る。** README の一文、契約の節、ソースのコメント — 今の出力ではない。パターン試験の計画の規則（実装がたまたまする挙動から意味論を決めない）がそのまま効く
3. **ゴースト。** 実物の横に、法則が要るものを法則の言葉で持つ — どの要求を出したか、どれが終わったか、どの世代か — そして戻り値ごとに、法則が言う値と比べる
4. **最短の反例。** 列を長さの順に生成するので、法則が最初に破れた列がその最短の反例になり、呼び出しの列として出る
5. **壊した版は試験の側に。** スイートごとに、実物を包んで規則を 1 つわざと破らせ、検査が落ちることを確かめる。`src/` に切り替えは置かない
6. **反例は期待値になる前に著者へ**、推奨を付けて。継ぎ目アプリの所見と同じ。成り立った法則はそのまま固定する

## 4. 2 つの試行

### 4.1 `io-core/operation-lane.ts`

lane は要求の帳簿で、`fetch`・`upload`・`credential`・`eyedropper` が `latest` として、`contacts`・`share` が `exhaust` として使う。`queue` と `overlap` は実装済みで未使用。自分では Promise を走らせないので、小さな状態機械である。

- **アルファベット**: `begin`、`disposeOwner`、`abortActive`、それまでに出た ticket ごとの `claimTerminal`・`finalize`・`retry`・`canCommit`
- **法則**（ファイルのコメントと [async-execution-model.ja.md](./async-execution-model.ja.md) §4〜§5 から）:
  - *CommitOnlyWhenEligible* — ticket は終端を高々 1 回、commit してよい間だけ claim できる: 最新の要求（`latest`）、待ち行列の先頭（`queue`）、受け入れた 1 件（`exhaust`）、生きているどれでも（`overlap`）。dispose より前に出た ticket は決してできない
  - *GuardAgrees* — `canCommit` も同じことを言う
  - *RetryOnlyWhilePending* — retry は、まだ commit してよく、claim していない ticket にだけ与えられる
  - *ExhaustAdmits* — `exhaust` は、生きている要求がある間だけ要求を断る
  - *LatestAbortsSuperseded*・*DisposeAbortsAll* — 置き換えられた要求の signal は中断される。dispose は生きている signal をすべて中断する
  - *InFlightCounts* — `inFlightCount` は今の owner の生きている要求の数
- **規模**: 4 方針、7 手までの全列 — 方針ごとに 667,424 通り、合計 45 秒。5 手までなら方針ごとに 6,036 通り、1 秒未満
- **壊した版**: `finalize` が active の枠を空けない lane は、`latest`・`exhaust`・`queue` で複数の法則に落ちる（`overlap` には空けない枠が無い）

破れた法則は 2 つで、どちらも最短は 5 手、7 手まで新しいものは無い:

1. *InFlightCounts*: `begin` → `claimTerminal(A)` → `disposeOwner` → `begin`（B）→ `finalize(A)` で、B が飛んでいるのに `inFlightCount` が 0 になる。`disposeOwner` は生きている操作をすべて stale として確定するが、claim 済みのものだけは `committing` のまま残す。後の `finalize(A)` が新しい owner の要求を数え下げる。`inFlightCount` を読むのは試験だけなので、ページに見える変化は無い。同じ経路で A は trace に 2 回報告される — dispose から `io:stale-dropped`、finalize からもう一度。終端は操作ごとに高々 1 回報告するというトレース適合の法則（§6.3）に反し、これを固定している試験は finalize が A を `success` として確定すると書いているが、コードはそうしていない
2. *RetryOnlyWhilePending*: `retry` が、置き換えられた `latest` の要求と、`queue` の先頭の後ろで待つ要求に、中断されていない新しい signal を与える。今 `retry` を呼ぶ Core は無い

法則のためにファイルを読んで、どの法則も扱っていない 3 つ目が見つかった: lane は終わった操作をすべて、空にしない Map に覚えている — 10 万回の fetch で 10 万件。シフトの間開いたままのページ（[long-lived-pages.ja.md](./long-lived-pages.ja.md)）では、ポーリングする `<wcs-fetch>` がこれを際限なく増やす。

### 4.2 `<wcs-link>` の現在判定

`packages/router/src/components/Link.ts` の `_updateActiveState` は `to`・`match`・`query-keys` から `aria-current` を決める。4.10.0・4.10.1・4.11.0・4.12.0 で手を入れてきた述語である。試行はこれを行ごとに写し（`searchParams.ts` のクエリの関数は実物）、80 の構成 — 8 つの `to`、5 つの `query-keys`、`match="prefix"` の有無 — を 30 の URL で回した。

2 つの主張はどこでも成り立つ: `query-keys` を持つタブについての README の「区分のどのページでもそれぞれ現在になり、一度に 1 つ」と、`match="prefix"` は現在の範囲を広げるだけ、ということ。所見は 2 つ:

3. 重複したキー `?cat=b&cat=a` では、ルーターの `searchParams` は `{ cat: "a" }`（後勝ち、[router-state-contract-design.md](./router-state-contract-design.md) §3.5）なのに、`?cat=a` へのリンクは現在にならない: リンクは重複した値を組として比べる。1 つのパッケージの 2 か所が、同じ URL を 2 通りに読む
4. `to="/n?cat=a" query-keys="page"` は `/n?cat=b` で現在（`"true"`）になる: `to` が付けていて `query-keys` が名指さないキーは比べない。README が `query-keys` について言うとおりだが、`cat` も比べられるつもりで書いた作者には何も伝わらず、lint は `query-keys` を読まない

## 5. 効く場所

捕まえるものの大きい順に、形を示す欠陥と並べる:

1. **`<wcs-view-transition>` とガードの下でのルーターのナビゲーション。** 4.11.2 は、Back から 1 フレーム以内の Forward が、Back の差し替えがまだ遷移の中で待っている間に Back より前のルートと自分を比べ、何も置かなかった件を直した — URL は Forward のもので、ページは Back のものだった。プレイブックの「判定と記録の分離」（ある時点で判定し、別の時点で適用する）で、20 回中 18 回再現した。見つけたのは継ぎ目アプリだが、ナビゲーション・ガードの決着・フレームを実物のルーターに対して列挙すれば、この形を直接見つけられる。法則: 待っているものが無くなったら、画面のルートは URL のもので各 1 回、拒んだガードがリダイレクトするのはまだ現在のナビゲーションのときだけ
2. **lane と I/O ノードの Core。** トレース適合の法則（§6）が不変条件になる。§4.1 が最初のスイート
3. **`transition-runner` の「ちょうど 1 回適用」**。`latest` / `queue` / `exhaust` の下で、遷移が飛ばされ、中断され、reject される場合
4. **`@wcstack/state` のリストの調停。** 有限で決定的: 小さなリストの全順列（重複込み）を、DOM の順と行の同一性に対して。4.13.0 は swap が「前と同じ行を動かす」と主張している。列挙できる等価性である
5. **述語**: `<wcs-link>`（§4.2）、より優先されるルートに常に隠されるルート（lint の規則）、`scripts/compute-next-version.mjs` の拒否

プレイブックの欠陥の型の一覧（§2）は、I/O ノードのレビューのチェックリストとしても読める。4.7.0 はその 1 つを直した — script の無い `<wcs-guard-handler>` がルートを開けていた。script の読み込みに失敗すれば閉じるのに、こちらは fail-open だった。

サイズ、性能、スクリーンリーダー、ブラウザ自身の挙動には合わない。`@wcstack/state` のリアクティブな中核全体は、この方法で駆動するには大きすぎる。それには signals の property test の形が合う。

## 6. 決定（2026-11-03）

著者はそれぞれ推奨どおりに決めた。

| # | 所見 | 決定 | 行き先 |
|---|---|---|---|
| ① | §4.1-1: commit 中の dispose の後 `inFlightCount` が誤る。2 回報告される | lane は終わった操作の集合ではなく、生きている操作の集合を持つ。dispose は生きている操作を、claim 済みのものも含めてすべて stale として確定し、1 回報告する。後の `finalize` は何もしない | 段階 2 |
| ② | §4.1-2: もう commit できない要求に `retry` が与える | `retry` は断る | 段階 2 |
| ③ | §4.1: 終わった操作の Map が際限なく増える | 終わった操作については何も残さない（① から従う） | 段階 2 |
| ④ | §4.2-3: 重複したクエリのキーを 2 通りに読む | ルーターの README（英日）に書く | #611 |
| ⑤ | §4.2-4: `to` のキーのうち `query-keys` が名指さないものは比べない | lint の規則 `wcs/link-query-key-ignored`（warning）— `to` のキーが**どれも**名指されていないときに報告する: 一部を外すのは意図した形（1 ページ目へ飛ぶカテゴリのタブ `to="?cat=a&page=1" query-keys="cat"` は区分のどのページでも現在） | #611 |

mistake-catalogue での ⑤ の扱いは *runtime report*: router は両方の属性を読むので、束ねた `to` でも警告できる。著者は 2026-11-03 にこの扱いのまま確定した。実行時の警告の予定は無い。
| ⑥ | §8-6: binder の無いページで、binder プロトコルの保留キューが置いたルートをすべて持ち続ける | キューは文書の中にあるものを 1 回ずつ持ち、後から来た binder にはそれだけを渡す（段階 2・3 の後、2026-11-03 に決定） | #610 |

## 7. 計画

1. **本書。**
2. **lane**: `io-core/operation-lane.ts` に ①〜③（6 パッケージへ同期）、そして `packages/fetch/__tests__/operationLane.exhaustive.test.ts` — §4.1 の法則を CI に収まる深さまでの全列で、壊した版と一緒に
3. **view transition 下のルーター**: happy-dom の実物のルーター、偽の `startViewTransition`、試験が操るガードとフレーム。ナビゲーション・Back・Forward・クエリだけのナビゲーションを決着と一緒に列挙し、§5-1 の法則で検査する
4. その後 ④ と ⑤、次のスイートとしてリストの調停（§5-4）と `transition-runner`（§5-3）。チェックリスト（§5）は未決

段階ごとに 1 つのプルリクエストにする。後のスイートが見つけた反例は、§6 のものと同じく著者へ持っていく。

## 8. 段階 2・3 の結果（2026-11-03）

**段階 2、lane**（#608）。lane は生きている操作を持ち、①〜③ はそこから従う。commit 中の dispose の経路を固定していた単体試験を読んで、コードが守っていないもう 1 つの主張が見つかった: 試験は後の `finalize` がその操作を `success` として確定すると書いていたが、コードは stale として確定し、2 回報告していた。試験は今、起きることを書く — stale、報告は 1 回、次の要求の数は触らない。主張の変更は 2026-11-03 に著者が承認した。`packages/fetch/__tests__/operationLane.exhaustive.test.ts` は §4.1 の法則を 5 手までの全列（方針ごとに 6,036 通り、約 1 秒）で回し、法則ごとに最短の反例を出す。わざと壊した 5 つの lane（試験の側のサブクラス）はこれに落ち、修正前の lane も 4 方針すべてで落ちる。

**段階 3、ルーター**（#609）。`packages/router/__tests__/navigation.exhaustive.test.ts` は happy-dom で実物の `<wcs-router>`・`<wcs-route>`・`<wcs-outlet>` を駆動する。偽物はプラットフォームだけ: 渡された差し替えを順に 1 フレームに 1 つ当てる裁定者と、試験が決着させる、1 つのルートのガードの Promise。アルファベットは、3 つのページそれぞれへのリンク、そのうち 2 つへの戻る / 進む（URL を変えてから `popstate` — Navigation API の無いときのルーターの経路）、クエリだけのナビゲーション、フレーム、待っているガードのうち最も古いもの・最も新しいものの許可と拒否。法則: どの時点でも画面のページは高々 1 つ。待つものが無くなったら、URL は読者が向かった先（拒んだガードが `/` へ送るのは、まだ現在のナビゲーションのときだけ）、画面はその URL のページ、ルーターの `path` はその URL。

- 深さ 4（2,516 列、約 1.5 秒、CI の深さ）で、4.11.0 のルーターは 4.11.2 が直した 2 件の欠陥に、それぞれ最短で落ちる: `link(/b), link(/a)` は `/a` に b のページを残し、`link(/g), link(/g), refuse(oldest)` は追い越されたナビゲーションを `/` へ送る。1 つ目は継ぎ目アプリが実ブラウザで 20 回中 18 回の再現で見つけたものである
- 今のルーターは深さ 6（160,363 列、約 6 分）まで、どの法則も破らない

深さ 6 の最初の実行はメモリが尽きた。それが次の所見である:

6. binder の無いページ（`@wcstack/state` を読まない）では、`protocol/binder.ts` の `bindSubtree` が、最初の描画の後にルーターが置くルートをすべて大域の保留キューに積み、それを空にするのは binder が来たときだけである。2 つのルートの間を 100 回移動するとキューは 100 件（異なるノードは 2 つ）になり、そこへ来た binder には、隠れたルートの、文書から切り離された中身が 50 回渡される — `showRouteContent.ts` は、binder は切り離された部分木を受け取ってはならないと書いている。`@wcstack/state` 4.x はそうした部分木を素通りする（3.x の binder は束ねた）ので、ページに見えるのは伸びのほうである: ルーターだけのページは、開いている間、ナビゲーションごとに置いた要素 1 つにつき 1 件ずつ（`<wcs-head>` の複製も）キューを伸ばす

**⑥ は推奨どおりに決定**（#610）: `bindSubtree` は文書から外れた積み済みの部分木を捨て、同じものを 2 回積まない。`flushPendingBinds` は文書の中にまだあるものだけを渡す。もう一度置かれたルートは、ルーターがもう一度差し出す。state の core は 4 B（gzip）増える。キューを空にする行を外して深さ 5 の列挙を回すと、キューは 1 件のまま（ヒープ 239 MB、修正前は 3,550 MB）。#610 が main に入るまで、#609 の試験はその行を残す。

## 9. 到着順の全列挙（2026-11-29）

5.x の指針の、5.0 の前に 4.x で作るもの（[v5-direction-2026-11.md](./v5-direction-2026-11.md) §4.8）。継ぎ目アプリの欠陥には、何が先に届いたかで決まるものが多かった: 最初のページが出ない無限スクロール（4.23 まで）、ルートごと落ちるボリューム（4.27 まで）、誰にも届かない最初のイベント。どれも、1 つのパッケージの中の列挙（§8）には入らない。`e2e/tests/arrival-order.spec.ts`（道具は `arrival-order-harness.ts`、ページは `e2e/fixtures/arrival-order/`）は、小さなページが求めるもの — パッケージのスクリプト、state のファイル、ボリューム、部品の定義、最初の応答 — の届く順をすべて回す。

**happy-dom では作れなかった。** happy-dom（20.x）の `customElements.define()` は、文書にすでにある要素をアップグレードしない（`upgrade()` は空）。スクリプトが後から届くページを再現できないので、実ブラウザで回す。偽物にするのはネットワークの時機だけ: Playwright が要求を保留し、道具が 1 つずつ届ける。届くものの中身は本物の dist で、スクリプトには評価が終わったことを知るための 1 行を末尾に足す。

**順の次元は 2 つある。**

- **タグの並び。** `<script type="module">` は文書の順に実行される。後ろのタグのスクリプトが先に届いても、前のものが届くまで実行されない（道具の最初の版は、ここで待ち続けた）。作者が決めるのはタグの並びなので、並びをすべて回す。
- **到着の順。** 動的な import（state のファイル、ボリューム）、部品の定義、応答は、届いたときに効く。届けるたびにページが静まるのを待ち、そのとき保留されているものが次の候補になる — 要求がまだ出ていないものは届けない（因果を破る順は作らない）。取りうる順は、選んだ番号の列を覚えておいて最初から再生する深さ優先で回す。再生で候補が減ったら、ページが決定的でないとして落とす。

**静まったことは、待ち時間ではなく順序で知る。** 最初の版は「タスクを待って 2 回続けて何も動かなければ静まった」としていた。Chromium では負荷をかけて繰り返しても同じ結果だったが、Firefox は負荷の下で 52 通りのうち 1 通りが違う結果になり、再生の検査にも落ちた: ページの出した要求が道具に届く前に、次へ進んでいた。今は、確かめるたびにページから ping の要求を出し、その応答の後に読む — ページが先に出した要求は、ping より先に道具に届いている。描画のフレームを待つページ（番兵が 3 フレーム待つ無限スクロール）は、確かめるたびに数フレーム待つ。

**法則。** v5-direction §4.8 の 4 つと、報告についての 2 つ。

| 法則 | 言っていること | 出どころ |
|---|---|---|
| SameEnd | 最後に見えるものと state は、順によらず同じ | [architecture-hardening/01](./architecture-hardening/01-binding-initialization-order.md) の検証条件 |
| FirstSyncWinner | 最初の同期の勝者は、表のとおり | state の README「バインディング authority」 |
| CommandLandsOrIsReported | 出したコマンドは、実行されるか報告されるか。黙って消えない | [v4-direction-2026-10.md](./v4-direction-2026-10.md)（継ぎ目で黙って壊れない） |
| OneEventOneHandler | 1 つの出来事で、ハンドラは 1 回だけ走る | 同上 |
| NothingReported | 文書どおりに書いたページは、どの順でも warning / error を出さない | e2e の `collectErrors` の約束 |
| ReportedWhenWrong | （罠のページ）意図と違う結果になる順では、何かが報告される | 同上 |

**反例の言い方。** 順列はどれも同じ長さなので、「最短の反例」は最短の*条件*にする。効いた順（スクリプトは実行、ファイルは評価、応答は到着）の「a が b より先」1 つで言えるかを探し、だめなら 2 つの「かつ」「または」、それでもだめなら届いた順、最後に数と例。例: `events は "0"（期待は "1"） — event が state-file より先に効くとき（5 / 10 通り）`。

**ページと結果（4.33.0）。** 文書どおりに書いたページが 7 枚、誤りの目録の項目をそのまま書いた罠のページが 4 枚。

| ページ | 届くもの | 順 | 結果 |
|---|---|---|---|
| `list` — ルートの中の一覧を fetch が取ってくる | state・router・fetch、state のファイル、応答 | 52 | 破らない |
| `rows` — 行ごとの fetch と、行ごとのハンドラ | state・fetch、state のファイル、応答 2 つ | 10 | 破らない |
| `part` — 定義がファイルから来る部品（autoloader の dcc） | autoloader・state、state のファイル、部品の定義 | 10 | 破らない |
| `scroll` — fetch の README の無限スクロール | fetch・state、state のファイル、ページ 2 つ | 5 | 破らない |
| `stream` — url を state から渡すイベントの流れ | state・sse、state のファイル、イベント | 5 | 破らない |
| `storage` — 保存値と最初の同期（authority の表の 4 行） | state・storage、state のファイル | 5 | 破らない |
| `volume` — ボリュームと、その下への保存値 | state・storage、ルートとボリュームのファイル | 12 | 破らない |
| `command`（罠: `io-auto-after-state`） | state・fetch、state のファイル | 5 | state のファイルが fetch より先に効くとき（1 通り）、コマンドは落ちる。`[wcs/command-token-unbound]` が報告する |
| `stream-literal`（罠: `event-before-binding`） | state・sse、state のファイル、イベント | 10 | イベントが state のファイルより先に効くとき（5 通り）、最初のイベントが失われる。4.33 から `[wcs/event-before-binding]` が報告する |
| `volume-root-code`（罠: `root-code-before-volume`） | state、ルートとボリュームのファイル | 2 | ルートのファイルが先のとき（1 通り）、読んだ値は `undefined`。何も報告されない |
| `trigger`（罠: `trigger-before-inputs`） | state・fetch、state のファイル | 5 | 4.x までは順によらず要求が出なかった（`[wcs/command-not-ready]` が報告した）。入力を先に当てる 5.0 からは、どの順でも要求が 1 回出る |
| `refused`（罠: `tag-member-unknown`。5.0 で足した。#834） | state・fetch、state のファイル | 5 | 4.x までは、fetch が state のファイルより先に効くとき（4 通り）、要素が拒む束縛 1 本でページごと失敗した: 無関係な要素も含めて何も描かれない。5.0 からは、どの順でもその束縛だけが失敗し、報告される |

- 4.33.0 の時点で合計 121 通り（`refused` を足して 126 通り）。Chromium で約 6 秒（CI の e2e はこのスペックを Chromium で回す）。
- **文書どおりに書いた 7 ページは、Chromium・Firefox・WebKit のどれでも、どの順でも法則を破らない。新しい発見は無い。** 3 つのブラウザで、負荷をかけて 3〜5 回繰り返しても結果は同じ。
- 罠の 4 ページの反例は、どれも目録の既知の項目で、スペックの `KNOWN` に固定した。

**壊した版は、前のリリース。** `ARRIVAL_PACKAGES=<dir>` で、タグから取り出したコミット済みの dist を当てる。

- **4.34.0**: `refused` が 5 通りのうち 4 通りで落ちる。fetch が state のファイルより先に効くと、`<wcs-fetch>` が拒む束縛（`[wcs/tag-member-unknown]`）でページの初期化ごと失敗し、無関係な文字は描かれず、要求も出ない。fetch が最後に届く残りの 1 通りでは、その束縛だけが失敗する。5.0 が直した（#834）。
- **4.27.0**: `volume` が 12 通りのうち 5 通りで落ちる。5 通りとも保存値 `"ja"` が `"en"` で上書きされ、うち 4 通りはルートが初期化に失敗する（`Path "i18n" does not exist`）。目録の「3 回に 1 回、2 つのファイルの届く順で」と合う。4.28 が直した。
- **4.23.0**: `scroll` が 5 通りすべてで落ちる。4 通りは最初のページが来ず（fetch が state のファイルより先に効くとき）、残りの 1 通りは 2 ページ目が来ない。4.24 が直した。

**限界。**

- 列挙するのは、1 枚のページの読み込みの間の到着。遷移の途中で届く応答は router のスイート（§8）の側で、ページをまたぐ組み合わせは回していない。
- 届くものは 3〜5 個で、順は 2〜52 通り。v5-direction が見込んだ 120〜720 通りより少ない: スクリプトは文書の順に実行されるので、順の数は階乗にならない。
- `async` を付けたスクリプト、失敗する応答、途中で切れる流れ、到着の途中の利用者の操作は回していない。
- CI で回るのは Chromium だけ。Firefox と WebKit は手元で確かめた（`e2e/playwright.config.ts` の projects はゲートの入力）。

**4.34 の予告で法則を 1 つ足した**（v4-direction §5.31）: *AnnouncedInEveryOrder* — 5.0 で変わることをしたページには、どの順でも予告（`[wcs/v5-migration]`）が出る。保存値のページで、最初の版の欠落をすぐに見つけた: `<wcs-storage>` のパッケージが state の束縛より後に届く 2 通り（5 通り中）で、予告が出なかった。state は未定義の要素への束縛を定義まで待つので、後付けも定義を待ってから見るように直した。5.0 では、最後の予告（最初の同期）と一緒にこの法則が外れ、後付けも外れた: 予告したことを 5.0 がする。

**5.0 では**、既定を変えるたびにこのスイートを回し、増えた反例は、期待値を書き換える前に著者へ持っていく。起きたこと:

- `trigger` の反例は「入力が先、命令が後」（v5-direction §3.4 の A）で消え、`KNOWN` から外れた。
- 最初の同期（§3.1 の 2）で、`storage` の既定の行の期待値が変わった: 5.0 の authority の表のとおり、保存値が勝つ。`trigger` のページも変わった。スロットを `true` で始めていたが、種の `true` はもう走らない。**手引きの「どちらでも動く形」—— `$connectedCallback` で `trigger` に `true` を書く —— は、5 通り中 1 通りで要求を落とした**: state のファイルが fetch のスクリプトより先に効くと、要素は定義されたときに最初の同期を受け、その `false` がページの書いた値に勝った。著者は、state が読み込まれた後にコードが書いたパスは種ではない、と決めた（`engine.wrote`）。ページは `$connectedCallback` で書く形になり、どの順でも要求が 1 回出る。上流への提案（[wc-bindable-protocol#67](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/67)）には、まだこの区別が無い。
- 行・枝の中のカスタム要素が接続の後に入力を受け取るようにした変更（§3.4 の E）では、どのページも変わらなかった。

## 10. fetch・websocket・wakelock の Core（2026-12-23）

§5-2 は、lane と I/O ノードの Core を挙げていた。lane は済んだ（§8）。Core は #953 がこの 3 つの試作とともに提案し、見つかったものを #952 が報告した。修正とスイートは一緒に入れた: `fetchCore.exhaustive.test.ts`・`webSocketCore.exhaustive.test.ts`・`wakeLockCore.exhaustive.test.ts`。

上のスイートと違うのは 2 点で、どちらも #953 による:

- **長さではなく、状態で止める。** Core の内部の状態と偽のプラットフォームの状態を合わせて鍵にし、見たことのある状態の先は掘らない。新しい状態が無くなれば、結果は列の長さによらない。
- **イベントの中のコマンドを操作に入れる。** 一手ごとに「最初の X のイベントの中で Y を呼ぶ」を付けられる。下の違反は、どれもこれを足したときにだけ出た: 再入なしなら、直す前のコードでも法則は成り立つ。

| Core | 上限 | 状態の数（再入あり） | 直す前 |
|---|---|---|---|
| `FetchCore` | CI では要求 2 件（3 件は 925 状態で 5 秒、4 件は 5,915 状態で 47 秒） | 141 | *LatestWins*: `fetch → missing(1){error-info-changed: fetch}` |
| `WebSocketCore` | 閉じ終わっていないソケット 3 本、再接続 1 回、`stale-after` あり（4 本は 588 状態で 4 秒） | 280 | `readyState` のイベントの中で閉じると `TypeError`。スイートはそこで止まる |
| `WakeLockCore` | 無し | 31 | *OneLock*: `request → deny{error-info-changed: request} → grant{error-info-changed: request}` |

法則は実行モデルと指針から取った: *BindingsAgree*（イベントが知らせた値と、要素の持つ値が同じ）、*PairAgrees*（`error` と `errorInfo`）、*LatestWins* と *LoadingWhileRunning*（fetch）、*OneConnection*・*OneLock*、*QuietAgrees*（待つものが無くなれば、出力はプラットフォームの実際と一致する）、*StopStays*・*StopReleases*、*LastConnectOpens*・*LastRequestHolds*、*NeverThrows*。

#952 のほかに、スイートが見つけたもの:

- **束縛した側と要素の値が食い違っていた。** 断られた `send()` の `errorInfo` のイベントの中で `connect()` すると、要素の `error` は `null` なのに、束ねた `error` には断られた失敗が残った。`_setError` は値を先に入れて `errorInfo` を発火し、その後、もう消えた失敗を運ぶ `error` を発火していた。規則は [async-io-node-guidelines.ja.md](./async-io-node-guidelines.ja.md) §3.3 に書いた。
- **修正の最初の版が誤っていた**: `_onOpen` は発火の後に `_socketGen` と `_gen` を比べていたが、受けた側の `connect()` は両方を進める。スイートは `connect → open{loading-changed: connect}` を出した。

### 10.1 upload・credential・contacts・share・eyedropper（2026-12-23）

fetch と同じく、lane の上で一度に 1 つの操作を走らせる 5 つ。探索と「一度に 1 つの操作」の記述は、`test-support/io-patterns/`（`explore.ts`・`one-operation.ts`）に 1 つだけ置き、5 つのスイートで共有する。各パッケージのファイルは、コマンド・プラットフォームの答え方・答えごとに書かれる値だけを渡す。要素の値は小さな手本と比べる。手本の決まりは、指針の §3.3 の 1 つだけ: **イベントの中で呼んだコマンドは、その一手の後に呼んだのと同じに効く**。止められた実行は、その先を書かない。

| Core | lane | 状態の数（再入あり）、要求 2 件 | 3 件 | 直す前 |
|---|---|---|---|---|
| `ShareCore`・`ContactsCore` | `exhaust` | 86 | 568（2 秒） | *LatestWins*: `share → close(1){loading-changed: share}`、*StaleIsSilent*: `share{loading-changed: dispose}` |
| `EyedropperCore` | `latest` | 150 | 1,357（16 秒） | *PairAgrees*: `open → fail(1){error-info-changed: open}`、*NothingLeft*: `open → open` |
| `CredentialCore` | `latest` | 587 | 8 GB では閉じない | *StaleIsSilent*: `get{loading-changed: get}`、*PairAgrees* と *NothingLeft* は eyedropper と同じ |
| `UploadCore` | `latest` | 419 | 閉じた（28 秒） | *StaleIsSilent*: `upload{loading-changed: upload}`、*QuietAgrees*: `upload{loading-changed: abort}` |

CI では share と contacts を 3 件、ほかを 2 件で走らせる。`CORE_CALLS` で変えられる。新しい法則は 3 つ: *StaleIsSilent*（置き換えられた・破棄された実行は、プラットフォームに何も頼まず、何も書かない）、*AsksOnce*（コマンド 1 回に要求 1 回）、*NothingLeft*（終わった操作を lane が持ち続けない）。

`error` と `errorInfo` の組（upload・credential・eyedropper。share と contacts は、操作が終わっていないので、そこからの再試行を断る）のほかに、見つけたもの:

- **誰も待っていない要求を出していた。** `upload()` の最初の `loading` のイベントの中で `upload()` すると、ファイルを 2 回送った。そこで `abort()` しても、アップロードは止まらなかった。credential はブラウザに 2 回頼み、share と contacts は、そのイベントの中で破棄された要素のためにダイアログを開いた。
- **終わった後のコマンドを断っていた。** share と contacts は、lane が手を離す前に `loading: false` を知らせていた。そのイベントからの `share()` は、何も言わずに捨てられた。
- **`NothingLeft` は再入なしでも破れた**: eyedropper と credential では、後の操作に置き換えられた操作が、要素がある限り lane の一覧に残った。
- スイートの外で見つけたもの: ブラウザが断るメソッド・URL・ヘッダーを渡すと、`UploadCore.upload()` が reject し、`loading` が true のまま残った。今は `invalid-argument` の失敗になる。

### 10.2 worker・sse・camera・音声認識（2026-12-23）

プラットフォームの資源 — worker、`EventSource`、カメラのストリーム、認識のセッション — を 1 つ、終わるまで持ち続ける 4 つ。自分から取り直すこともある（`restart-on-error`、`auto-reconnect` と `stale-after`、ページが再び見えたとき、`max-restarts`）。この 4 つのための記述 `one-resource.ts` を足して共有した。各パッケージのファイルは、コマンド・プラットフォームが今起こせること・法則を渡す。手本は「最後に頼まれたこと」で（決まりは同じく指針の §3.3）、偽のプラットフォームの実際と比べる。

| Core | 上限 | 状態の数（再入あり） | 直す前 |
|---|---|---|---|
| `WorkerCore` | 再起動 1 回 | 91 | *OneWorker*: `start a → start b{running-changed: start a}`、*StopStays*: `start a → start b{running-changed: terminate}` |
| `SseCore` | 開き直し 1 回、`stale-after` あり | 38 | *OneConnection*: `connect a → connect b{loading-changed: connect a}`、*StopStays*: `connect a → connect b{loading-changed: close}`、*ConnectedIsOpen*: `connect a → open{loading-changed: connect b}` |
| `CameraCore` | 答えを待つ要求 2 件（3 件: 306 状態、4 秒） | 222 | *StopStays*: `start → stop`、*ActiveIsLive*: `start → grant(1){permission-changed: start}`、*ReadyIsLive*: `start → grant(1){active-changed: start}` |
| `ListenCore` | 再開 1 回、結果はセッションごとに 1 回 | 1 回だけ 134、continuous 259 | *LastStartListens*: `start → stop → start`、*OwnWords*: `start → stop → say{final-changed: start}`、*StopStays*: `start → abort → end → start{error-info-changed: stop}` |

**このうち 2 つは、再入なしでも起きる。** どのテストにも無かった:

- **ブラウザが許可を尋ねている間に止めたカメラが、後から点いた。** `stop()` の時点では止めるストリームがまだ無く、答えを受けた側は、まだカメラが要るのかを見ていなかった。Chromium と Firefox で、`start()` の後に `stop()` すると、生きたトラックが 1 本残り、`active` は true だった。
- **`stop()` のすぐ後の `start()` が失われた。** ブラウザは、前のセッションの `end` まで次のセッションを断る。`ListenCore` はそれを「もう聞いている」と受け取っていた。今はその `end` を待って始める。Chromium の本物の音声認識でも、`start → abort → start` は、聞き始めないままだったのが、聞き始めるようになった。

イベントの中のコマンドで起きたもの: `error` のイベントの中でページが止めた worker を、`restart-on-error` が起動し直した。2 つ目の worker や `EventSource` が、誰にも止められないまま残った。開いたイベントの中で閉じた `EventSource` の `connected` が true になった。これらも、ビルドしたパッケージを実ブラウザで動かして再現し、修正で消えることを確かめた。

### 10.3 fullscreen・pointer-lock・picture-in-picture・screen-orientation（2026-12-24）

最初の 3 つは、ページに 1 つしかない状態に、要素を 1 つ入れる。決めるのはブラウザで、答えは後から来る: 呼び出しの Promise か、接頭辞つきの全画面 API と Firefox のポインターロックなら、document のイベントだけで来る。頼んだことは外からも変わる（Esc、別の要素）。この 3 つのための記述 `one-target.ts` を足して共有した。screen-orientation は `one-resource.ts` を使う。

| Core | 上限 | 状態の数（再入あり） | 直す前 |
|---|---|---|---|
| `FullscreenCore` | 答えを待つ要求と解除 2 件 | Promise 478、イベント 150 | *LastWins*: `observe → request → exit`、*ListensWhileWatching*: `observe{supported-changed: dispose}`、*BindingsAgree*: `observe → requestNothing{error-info-changed: requestNothing}`、*ActiveIsFact*: `observe → requestNothing{error-info-changed: request} → grant{error-info-changed: dispose}` |
| `PointerLockCore` | 同じ | Promise 320、イベント 139 | 最初の 3 つは fullscreen と同じ、*ErrorIsLast*: `observe → request → other → exit → deny` |
| `PipCore` | 同じ | 350 | 最初の 3 つは fullscreen と同じ |
| `ScreenOrientationCore` | 無し（待っている `lock()` はブラウザが断る） | 420 | *ListensWhileWatching* は fullscreen と同じ、*BindingsAgree*: `observe{change: landscape} → deny{error-info-changed: unlock}` |

**ブラウザが答える前の解除が忘れられていた。** これは再入なしでも起きる: `exitFullscreen()` は全画面のものが無いのを見て何もせず、その後でページが全画面になった。Chromium・Firefox・WebKit で、1 回のクリックの中で要求して解除すると、全画面のまま残った。ポインターロックと Picture-in-Picture も、それを持つブラウザで同じだった。解除は要求を取り消さない — 前からあるテストのとおり、断られたことは知らせる。解除するはずだったものは、要求が通り次第に解除する。

法則の外に置いたものが 1 つある。イベントで答えるブラウザは、誰の要求への答えかを言わない。`dispose()` の前の要求が、次の `observe()` の後に通ったら、外から入ったのと同じに見えるので、その間の解除は効かない。

### 10.4 geolocation・clipboard・notification・midi・idle・permission（2026-12-24）

どれも、自分の仕事のほかに許可を見張る。そこで偽の Permissions API `permissions.ts` を足して共有した。試験が言ったときに答え、答えは利用者が後から変えられ、付いたままの受け手を数える。記述は `one-resource.ts` を使う。操作と許可は状態の数を掛け合わせるので、4 つのスイートは組に分けた。geolocation と clipboard は、再入なしで全部を合わせたものも動かす（1,008 状態と 8,584 状態）。

| Core | 上限 | 状態の数（再入あり） | 直す前 |
|---|---|---|---|
| `GeolocationCore` | 答えを待つ取得 2 件 | 取得と監視 104、許可 340 | *OneWatch*: `watch → dispose`、*LoadingWhileRunning*: `get → get → fix(1)`、*LastArrivalWins*: `get → watch → lose → fix(1)`、*BindingsAgree*: `get → fail(1){error-info-changed: get}` |
| `ClipboardCore` | 終わっていない操作 2 件 | 操作 468、許可 950 | *BindingsAgree*: `startMonitor → dispose`、*LoadingWhileRunning*: `readText → readText → done(1)`、*MonitorsWhileAsked*: `startMonitor{monitoring-changed: stopMonitor}`、*ListensOnce*: `answer{read-permission-changed: dispose}` |
| `NotificationCore` | 通知 2 件 | constructor 108、Service Worker 45、許可 520 | *CloseCloses*: `observe → notify → close`（Service Worker）、*BindingsAgree*: `observe → notify{error-info-changed: notify}`、*ListensOnce*: `observe → answer{permission-change: dispose}` |
| `MidiCore` | 答えを待つ要求 2 件 | 接続 260、許可 702 | *ConnectedIsLive*: `request → grant → request`、*StopStays*: `request → grant{devices: close}`、*PairAgrees*: `request → deny{permission: request} → grant{error: send}`、*ListensOnce*: `request → answer{permission: dispose}` |
| `IdleCore` | 答えを待つ `requestPermission()` 2 件 | 156 | *StaleIsSilent*: `start → deny{error-info-changed: start} → begin{error-info-changed: stop}`、*BindingsAgree*（API なし）: `start{error-info-changed: start}` |
| `PermissionCore` | 答えを待つ問い合わせ 3 件 | 274 | *ListensOnce*: `observe → answer{change: dispose}`、*StateIsFact*: `observe → answer{change: observeUnknown} → answer → flip` |

**6 つのうち 4 つは、再入なしでも法則を破った。** 共通するのは、同時に進むものがもう 1 つあること: もう 1 つの操作（まだ走っているのに `loading` が `false` になった）、閉じるときにまだ表示されていない通知、2 度目の要求が置き換えた `MIDIAccess`。閉じた通知は実物のブラウザでも試した。Firefox では、直す前は 5 回中 5 回開いたまま残り、直した後は 1 度も残らない。Chromium は、2 つの呼び出しの順をブラウザが守る。

### 10.5 timer・debounce・raf・defined・音声合成・録画・audio（2026-12-24）

共通するのは、コマンドの後もひとりでに進むこと: 周期、静かな時間、フレーム、発話の列、`stop()` より後に終わる録画、音のグラフ。timer・debounce・defined のために、偽の時計 `clock.ts` を足して共有した。時刻は 1 ずつか、次のタイマーまで進む。timer と raf の手本は数行の模型で、回数と時間を一手ごとに比べる。

| Core | 上限 | 状態の数（再入あり） | 直す前 |
|---|---|---|---|
| `TimerCore` | 周期 2 種、終わらない run と 2 回の run | 901 | *TicksOnTime*: `start → wait → slower → pause → resume`、*RunningIsAsked*: `startTwo → expire → expire{tick: start}` |
| `DebounceCore` | 5 種（debounce、leading 2 種、max-wait、throttle） | 95・65・71・63・29 | *LastCallIsTold*: `trigger → flush{fired: trigger}`、*TellsOnlyOwed*: `trigger → flush{fired: flush}`、*PendingIsWaiting*: `trigger{pending-changed: cancel}` |
| `RafCore` | 終わらない run と 2 フレームの run | 504 | *RunningIsAsked*: `startTwo → frame → frame{tick: start}`、*TimeIsContinuous*: `start → frame{tick: observe} → frame`、*ListensOnce*: `start → dispose{running-changed: observe}` |
| `DefinedCore` | タグ 3 つ、うち 1 つはブラウザが断る | 432 | *OneTimeout*: `all{change: dispose}` |
| `SpeakCore` | ブラウザの列に発話 2 つ | 発話 672、声の一覧 6 | *PausedIsFact*: `speak → speak → start → pause → turn → resume → fail → start`、*SpeaksWhatWasAsked*: `speak{pending-changed: speak}`、*BindingsAgree*: `speak → fail{error-info-changed: speak}` |
| `RecorderCore` | まだ届いていないイベント 3 つ | 一時停止 465、終わるストリーム 560 | *NeverThrows*: `attach → die → start`、*ClipsArrive*: `attach → start → stop → dispose`、*LastCommandWins*: `attach → start → stop → onstart → start`、*StopStays*: `start{error: attach} → start{error: stop}` |
| `AudioGraphCore` | 答えを待つ `resume()` / `suspend()` 2 件、声 2 つ | 文脈 212、音 52 | *NeverThrows* と *NothingLeft*: `patchA{warnings: dispose}`、*VoicesAreFact*: `patchA{warnings: low}`、*ReadyResolves*: `patchA{warnings: resume} → deny{error: resume} → grant{error: dispose}` |

**7 つのうち 3 つは、再入なしでも法則を破った。** 5 件ある:

- **`<wcs-timer>` の `resume` が、残り時間を待たなかった。** 周期を変えた後と、前の run を周期の途中で止めた後である。残りを `elapsed` から数えていたが、`elapsed` はどちらもまたいで続く。
- **`<wcs-recorder>` が、`stop()` の後のクリップと録画を失った。** ブラウザがクリップを渡すのは、`stop()` が戻った後である。その間に外れた要素はクリップを捨て（録画中に外れた要素は、4.5 から捨てない）、その間の `start()` は、同じ録画への重なった呼び出しとして捨てられた。また、ストリームのトラックが全部終わっていると、`start()` が投げた。3 つとも Chromium と Firefox で再現し、修正で消えた。
- **`<wcs-speak>` が、話している間も `paused` のままだった。** 一時停止の間に発話が失敗し、次が待っていたとき。ブラウザは列を再開するが、次の発話には自分の `resume` のイベントが無い。

イベントの中のコマンドでは、回数を決めた run の最後の tick がページの出会うところである。そこでの `start()` は捨てられた。イベントを知らせ終わるまで、run が `running` のままだったからである。今は、最後の tick を知らせる前に run を終える。`fired` の中の `trigger()` も同じで、知らせたばかりのペイロードと一緒に捨てられていた。

### 10.6 storage・broadcast・intersection・media-query とセンサー（2026-12-24）

最後の 9 つは、購読を 1 つ持ち続ける。相手は、保存領域、チャンネル、観察者、メディアクエリ、センサーである。Generic Sensor の 4 つの Core は、1 つの記述 `sensor.ts` を共有し、2 つのブラウザで動かす。センサーのクラスのあるものと、`devicemotion` と許可の問い合わせを持つ iOS である。

| Core | 上限 | 状態の数（再入あり） | 直す前 |
|---|---|---|---|
| `StorageCore` | 値 2 種、ほかのタブ、断る保存領域 | 鍵 1 つ 168、鍵 2 つ 84 | *KeepsTheLast* と *ValueIsLast*: `saveA{loading-changed: saveB}`、*LastArrivalWins*: `saveA{loading-changed: refused}`、*BindingsAgree*: `refused{error-info-changed: saveA}` |
| `BroadcastCore` | チャンネル名 2 つ | 30 | *OneChannel*: `post → openA{error: openA}`、*SendsWhatWasAsked*: `post → openA{error: post}`、*BindingsAgree*: `post{error-info-changed: openA}` |
| `IntersectionCore` | 相手 2 つ、一度に記録 2 件 | 27 | *VisibleIsFact*: `watchA → enter{change: reset}`、*EntryIsLast*: `watchA → passBy{change: watchB}` |
| `MediaQueryCore` | 条件 2 つ | 36 | なし |
| `AccelerometerCore`・`GyroscopeCore` | 答えを待つ `requestPermission()` 2 件 | センサー 57、motion 108 | *BindingsAgree*: `start → fail{error-info-changed: ask}` |
| `TiltCore` | 同じ。iOS、Android、API なし | 216・72・2 | なし |
| `MagnetometerCore`・`AmbientLightSensorCore` | なし | 27 | *BindingsAgree*: `fault → start{error-info-changed: start}` |

9 つとも、再入なしでは法則を破らなかった。ページが何かを失いうるのは storage である。操作は同期だが、先にイベントを知らせ、その後で書いていた。そのため、`loading` の受け手が呼んだ `save()` は、イベントが戻るのを待っていた古い `save()` に上書きされた。そこで鍵を替えると、値はもう一方の鍵に入った。今は、最初のイベントの前に読み書きを済ませる。

`TiltCore` は、ほかの Core に要った確認なしで組を知らせている。失敗を知らせている間に、`error` をその場で変えるコマンドが無いからである。#953 は、続く発火が無いとして magnetometer と ambient-light-sensor を対象から外していたが、組は 2 つの発火である。

**#953 の 36 の Core すべてに、全列挙が付いた。** この 2 つにも付けた。network と resize には無い。どの一手も、最後に 1 つのイベントを知らせて終わるからである（要素を 1 つだけ見る観察者には、記録は 1 件ずつ届く）。

### 10.7 仕様の側の食い違い（2026-12-25）

#953 は、法則を書き出す間に見つけた仕様と実装の食い違いも挙げていた。動作は変えず、[async-execution-model.ja.md](./async-execution-model.ja.md) を実装に揃えた。§8 は再試行の回数を「有限」と求めていたが、websocket・sse・worker の既定は `Infinity` である。今は、ページが上限を決められることを求め、再試行が opt-in なら無制限の既定を認める（著者の決定、2026-12-25。「有限」は 2026-07-11 の最初の版からあったが、決めた記録が無く、websocket と worker の既定はそれより前からあった）。§4.1 は、許可の答えを待つだけのノードを免除に加えた。§12 の表は、すべての I/O ノードを今の姿で載せる。`conformance-io-nodes.mjs` は raf と media-query も調べる。
