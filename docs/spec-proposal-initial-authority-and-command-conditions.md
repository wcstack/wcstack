# wc-bindable SPEC 改訂提案: 入力の最初の同期の勝者と、コマンドの条件
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

- **提案先**: wc-bindable-protocol リポジトリ（SPEC-extensions.md「Extension 1 — Input/Command Invocation」。protocol = `"wc-bindable"`, version 1、提案 B は v0.10.0、提案 A は v0.11.0 の文面に対して書いた）
- **提案元の文脈**: wcstack 5.0 の議題（[v5-direction-2026-11.md](./v5-direction-2026-11.md) §3.1 の 2、§8 の 7 と 14）。根拠は誤りの目録（[mistake-catalogue.ja.md](./mistake-catalogue.ja.md)）と継ぎ目アプリ（[seam-apps.ja.md](./seam-apps.ja.md)）
- **状態**: 提案 B は、上流に [wc-bindable-protocol#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43) として出した（2026-11-28、英語。宣言だけ。applier が待たせてよいかは問いとして添えた）。提案 A は、上流に [wc-bindable-protocol#67](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/67) として出した（2026-11-28、英語。§8 の 1 と 2 を著者が決めた後）。wcstack 側は、提案 A を @wcstack/state で試作して確かめ、#67 の答えを待たずに 5.0 に入れた（§6、未リリース）。提案 B は、準備前のコマンドを拒む 6 つの要素が宣言し、lint が読む（`wcs/command-not-ready`。5.0、未リリース — [v5-direction-2026-11.md](./v5-direction-2026-11.md) §4.4）
- **1.0 の時点（1.0.0-rc.2、2026-12-05）**: 提案 A（#67）は未回答のまま開いていて、1.0 は `initial` を定めない。1.0 は定めないキーで宣言を拒まず（適合ベクタ 61）、1.0 の後に足すフィールドは寛容に検査する（型の違う値は無いものと扱う）ので、後から採られても追加的な変更になる。wcstack の正本の読み手は `initial` を検査しないようにした（state は `"target"` だけを読む）。提案 B の `requires` は、1.0 で宣言として Stable
- **回答（提案 A、2026-12-05）**: 上流は **方向として採用し、文面を変える** と決めた（wc-bindable-protocol#67 の決定）。入るのは **1.0.0 の後の最初の改訂**で、`semantics`（wc-bindable-protocol#118）と一緒。1.0 の後に記述子のフィールドを足すのは宣言のスキーマへの追加なので、その改訂は `version` を 1 から 2 に上げる（提案は「`version` は変えない」としていた）。1.0.0-rc.3 は、この問いを「後から追加的に答えられる未決の問い」に挙げた。変わる点は 4 つ:
  1. **飛ばした評価は「前の評価」で、要素の値ではない。** 提案の文面は、要素の今の値を束縛の前の評価として扱った。それだと、要素が T を持ち、一方向の束縛の最初の評価が `undefined`（ソースのキーがまだ無い）のとき、次の `undefined` が「値の後の `undefined`」になって A2 が書き込み、T が失われる。「最初の評価は適用せず、前の評価として数える」と言えば足りる。
  2. **要素の値をソースへ書くことは、規範の文面にしない。** 仕様が定めるのは、ソースの式から 1 つの入力への対応づけだけ。双方向の binder が自分の側でやることは、その binder の振る舞いで、注記に置く。
  3. **束縛が張られる時点を言う。** ヒントは「その時点の要素の値が `undefined` でない」という一時点の確認。アップグレード前のカスタム要素、値を非同期に読み込む要素、`sync` の応答の前の `RemoteCoreProxy` では、ソースが勝って同じデータが失われる。少なくとも「アップグレードの前には確認しない」「後から得た値はヒントの外」と書く。
  4. **発見は値を検証しない。** 提案は、`"target"` でも `"source"` でもない `initial` を無効な宣言とした。検証する値の集合は後から広げられず、打ち間違いが要素全体を束ねられなくする。読み手が知らない値は、無いもの（＝ `"source"`）として読む。
- **wcstack の実装との突き合わせ（2026-12-06、5.0.0-rc.1）**: 4 つとも、今の実装は食い違わない。
  - 1・2: state は、双方向のメンバーでだけヒントを読み、要素の値を自分のパスに書く（binder の振る舞い。`#ro` でも書く）。だからソースの次の評価は要素の値になり、1 の場合（ソースが一度も値を持たない）は起きない。その後にコードがパスへ `undefined` を書けば、値の後の `undefined` として要素に届く。
  - **入力だけのメンバーのヒントは読まない**（最初の評価を適用する）。ヒントを読むかは applier ごとの選択なので、仕様の内。今 `initial: "target"` を宣言しているのは、双方向の `<wcs-storage>` の `value` と各要素の `trigger` だけ。改訂の文面が決まったら、入力だけのメンバーをどうするかを決める。
  - 3: state は要素の定義を待ち、接続の後に要素の値を読む（5.0。行や枝の中でも）。
  - 4: 正本の読み手は `initial` を検査しない（1.0.0-rc.2 への追従で外した）。state は `"target"` だけを読み、ほかの値は無いものとして扱う。
  - 改訂が出たら: `initial` や `semantics` を使う宣言を `version: 2` にする。
- **結果（提案 B）**: wc-bindable-protocol **v0.11.0（2026-11-28）で採用**。SPEC-extensions「The `requires` hint」と、core の型 `WcBindableCommand.requires?: readonly string[]` になった。提案より細かく決まった点は §4.4。wcstack の側は、正本の型と読み手に反映した（`/protocol/wc-bindable.ts`・`/protocol/wc-bindable-reader.ts`）。要素の宣言は 5.0 で 6 つの要素に入れ、lint の `wcs/command-not-ready` が読む（2026-12-05、未リリース）
- **TL;DR**:
  1. **提案 A — 入力の `initial` ヒント。** 双方向のメンバーが「束縛を張った時点の値は要素が持つ」と宣言できるようにする。宣言を読む binding applier は、要素がすでに値を持っていれば、最初の評価を適用しない。保存値を読み込んだ `<wcs-storage>` を state の初期値が上書きする、`true` で始めた `trigger` が読み込みで発火する、という故障を、作者に修飾子を書かせずに消す
  2. **提案 B — コマンドの `requires` ヒント。** コマンドが、実行できる条件になるメンバー — 出力（`connected` など）か入力（`url`・`key` など）— を宣言できるようにする。ツールと診断のための宣言で、要素の振る舞いは変えない。applier が待たせてよいかは問いとして残す
  3. **wcstack の態度（上流への提案ではない）。** @wcstack/state が 5.0 で applier profile（A1〜A3）を名乗るか。A2 に合わせるのは挙動の変更で、5.0 でしか入らない

---

## 1. なぜ仕様に書く必要があるのか

wc-bindable は、要素が `static wcBindable` で面を宣言し、binder が機械的に配線する契約である。v0.10.0 の applier profile は、適用の仕方（A1: 属性を書かない、A2: `undefined`、A3: コマンドの引数と完了）を決めた。決めていないことが 2 つある。

- **束縛を張った時点で、どちらの値が残るか。** A2 は「前回の評価」から `undefined` の扱いを決め、前回の評価には「要素がすでに持っていたので書かなかった値」も数えると書く。しかし、いつ「書かない」のかは applier に任されている。要素は、applier の最初の書き込みと後の書き込みを見分けられない
- **コマンドを受けられる時点。** `commands` は名前と `async` しか宣言しない。受けられる条件は要素ごとの文書にしか無く、ツールにも applier にも見えない

どちらも、宣言が無いので、作者が要素ごとの作法を覚えるしかない。覚えていなければ、何も知らされずにデータが失われる。

## 2. 実際に起きた故障（evidence）

目録の項目（4.31.0 の時点）。「害」は目録の分類。

| 項目 | 何が起きるか | 害 | いまの守り |
|---|---|---|---|
| `storage-seed-clobber` | `<wcs-storage>` が保存値を読み込んだ後、state が初期値を書き、要素がそれを保存値の上に保存する。読み込みのたびに | データの損失 | lint（error）。作者が `#init=element` を書く |
| `storage-init-seed` | `#init=element` を書くと、無いキーの `null` が初期値（`cart: []`）を置き換える。`for:` は何も描かず、`this.cart.length` が throw する | 動かない | lint（warning） |
| `trigger-seeded-truthy` | `trigger` に束ねたスロットを `true` で始めると、最初の同期が `true` を書く。`<wcs-fetch>` は `manual` でも読み込みで要求を送り、`<wcs-storage manual>` は持っている値を保存する | データの損失 | lint（warning） |
| `output-bound-into-a-list-the-page-keeps` | ピッカーの `value`（最初に選ぶまで `null`）を、ページが持ち続ける一覧に束ねると、束ねた時点で一覧が消える | データの損失 | 文書だけ |
| `io-command-before-ready` | 接続していない `<wcs-ws>` の `send`、チャンネルの無い `<wcs-broadcast>` の `post`、許可の無い `<wcs-notify>` の `notify` など。呼び出しは拒まれ、運んでいたものは失われる | データの損失 | 要素が `[wcs/command-not-ready]` で 1 回警告する（9 パッケージ） |

上の 4 つは提案 A、最後の 1 つは提案 B に当たる。初めての作者（2026-07 の計測）は lint を 9 回中 0 回しか回さなかったので、lint だけの守りは届いていない。

## 3. 提案 A — 入力の `initial` ヒント

### 3.1 セマンティクス（案）

- 入力の記述子に、省略できる `initial: "target" | "source"` を足す。無ければ `"source"`（今までどおり）。
- 対象は、`properties` にも宣言された入力（双方向のメンバー）だけ。
- `"target"`: 束縛を張った時点の値は要素が持つ。宣言を読む binding applier は、要素の今の値が `undefined` でなければ、束縛の最初の評価を適用しない。要素の値を「前回の評価」とし（A2）、双方向の束縛なら source に書く。
- 要素の今の値が `undefined`（値が無い）なら、`"source"` と同じに最初の評価を適用する。「保存値があれば保存値、無ければ初期値」になる。
- 束縛を張った後は効かない。後の評価は今までどおり適用し、要素の後の変化は宣言したイベントで source に届く。
- applier は、束縛ごとに作者が上書きできる書き方を持ってよい（wcstack の `#init=`）。

wcstack での使い方:

```ts
inputs: [
  { name: "key" },
  { name: "value", initial: "target" },    // 保存値が初期値より先
  { name: "trigger", initial: "target" },  // 要素の false が、state の true より先
]
```

### 3.2 提案する規範文言（SPEC-extensions.md「Extension 1」への追記案。新しい節「The `initial` hint」）

> The optional `initial: "target" | "source"` field on an input descriptor declares which side holds the input's value at the moment a binding to it is established. It is meaningful only for an input that is also declared in `properties`.
>
> `"source"` (the meaning of an absent field): the binding's source holds the value. A binding applier applies the first evaluation of the source expression, subject to A2.
>
> `"target"`: the target holds the value — it may already carry one that an application must not overwrite (a value it loaded, restored, or is producing). A binding applier that honors the hint MUST NOT apply the first evaluation of the binding's source expression while the target's current value of the input is not `undefined`. It treats the target's current value as the binding's previous evaluation (A2) and, for a two-way binding, writes that value to its source. When the target's current value is `undefined`, the applier applies the first evaluation as for `"source"`.
>
> The hint concerns the establishment of a binding only. Later evaluations are applied as usual, and later changes of the target reach the source through the event the property declares. A binding applier MAY let the author override the hint for one binding. A relaying applier keeps no bindings: it applies the value it was handed, and the hint does not concern it.
>
> **Validation.** The core protocol does NOT interpret this field. Core does validate its *type*, as it does for `attribute`, `async` and `requires`: an `initial` that is neither `"target"` nor `"source"` makes the declaration invalid. An `initial` on an input that is not declared in `properties` is a declaration error that core does not check; reporting it is the job of tooling.

**参考訳**: 入力記述子の省略できる `initial: "target" | "source"` は、束縛を張った時点でその入力の値をどちらが持つかを宣言する。`properties` にも宣言された入力にだけ意味がある。`"source"`（省略したときの意味）は、束縛の source が値を持つ。binding applier は、A2 に従って最初の評価を適用する。`"target"` は、要素が値を持つ — 読み込んだ値、復元した値、作っている途中の値など、適用が上書きしてはならない値を、すでに持っているかもしれない。ヒントを読む binding applier は、要素の今の値が `undefined` でない間、束縛の最初の評価を適用してはならない（MUST NOT）。要素の今の値を束縛の前回の評価として扱い（A2）、双方向の束縛ならその値を source に書く。要素の今の値が `undefined` なら、`"source"` と同じに最初の評価を適用する。ヒントは束縛を張るときだけに関わる。後の評価は今までどおり適用し、要素の後の変化は、プロパティが宣言するイベントで source に届く。binding applier は、作者が束縛 1 つについてヒントを上書きできるようにしてよい（MAY）。 relaying applier は束縛を持たない: 渡された値を適用するだけで、ヒントは関わらない。**検証**: core はこのフィールドを解釈しないが、`attribute`・`async`・`requires` と同じく型は確かめる — `"target"` でも `"source"` でもない `initial` は、宣言を無効にする。`properties` に宣言されていない入力の `initial` は宣言の誤りだが、core は確かめない。知らせるのは道具の役目である。

出した文面は v0.11.0 の決まりに合わせてある: 型の検証は `requires` と同じ形にし、`version` を上げない根拠は SPEC.md § Input Descriptor（adapter は入力記述子の知らないフィールドを読み飛ばす）に置いた。applier profile（A1〜A3）の外の、任意の振る舞いとして出している。

### 3.3 `undefined` と「まだ無い」

- この規則は、要素の側が「値が無い」を `undefined` で表すことに頼る。`<wcs-storage>` は、無いキーをいま `null` で読む。5.0 で `undefined` に変える（v5-direction §3.1 の 2）。`null` は「空にした」という普通の値のまま残る（P2）。
- A2 と P1 の言葉づかいと同じ向きである: `undefined` は「値が無い」、`null` は普通の値。
- 出力だけのメンバー（`output-bound-into-a-list-the-page-keeps` の `value`）にも同じ考えを当てられる: 最初の同期で要素の値が `undefined` なら、source に書かない。これは binder の方針で、仕様の文言には入れていない。入れるかは §8。

### 3.4 検討した代替案と不採用理由

| 案 | 不採用の理由 |
|---|---|
| 今のまま、束縛ごとに作者が書く（wcstack の `#init=element`） | 要素を作った側が知っていることを、使う側に毎回書かせる。書き忘れは無言で、データが失われる（§2） |
| 宣言の位置だけから決める（`properties` だけなら要素、両方なら source — wcstack の今の規則） | 「双方向で、最初は要素が持つ」を表せない。storage の `value` と `trigger` がこれに当たる |
| 要素が自分で守る（読み込んだ後の最初の書き込みを無視する） | 要素は、applier の最初の書き込みと、作者の本当の書き込みを見分けられない |
| 双方向のメンバーは、いつも要素が勝つ | state の初期値で埋めたい入力（フォームの部品）が逆になる |
| applier が要素の値を見て決める（値があれば書かない） | 既定値を持つ要素は、いつも「値がある」。どの値が「持っている値」かは、要素にしか分からない |

## 4. 提案 B — コマンドの `requires` ヒント

### 4.1 セマンティクス（案）

- コマンドの記述子に、省略できる `requires: string[]` を足す。同じ宣言の `properties` か `inputs` の名前を並べる。「これらの今の値がどれも真のとき、コマンドは実行できる」という宣言。
- 入力も名指せるようにしたのは、wcstack で調べた結果から。受けられないコマンドを拒むか無視して警告する 9 パッケージのうち、出力が条件なのは 3 つ（WebSocket の `connected`、worker、notification の `granted`）、入力が条件なのは 5 つ（fetch と upload の `url`、storage の `key`、BroadcastChannel の `name`、recorder のストリーム）、要素が出していないものが条件なのは 1 つ（idle の許可）だった。
- ツール・文書・診断のための宣言で、要素の振る舞いは変えない。条件が偽のときに呼ばれたコマンドをどう決着させるかは、今までどおり要素が決める（wcstack の I/O ノードは拒み、`error` に出し、1 回警告する）。
- 使い道: lint が「`send` を出す所が `connected` を見ていない」「`save` を頼まれた要素に `key` が渡っていない」と言える。DevTools が、受けられないコマンドを見せられる。文書を生成できる。

```ts
commands: [
  { name: "connect", requires: ["url"] },
  { name: "send", requires: ["connected"] },
  { name: "close" },
]
```

### 4.2 開いている問い: applier が待たせてよいか

宣言を読む binding applier が、条件が真になるまで呼び出しを遅らせる形も考えられる。v5-direction の「入力が先、命令が後」（§3.4 の A）の延長になる。

- 利点: 準備の前に出したコマンドが失われない（§2 の `io-command-before-ready`）。作者は条件を見張るコードを書かなくて済む。
- 難点: A3 は、適用の時機を決めていないが、完了を呼び手に返すことを求める。遅らせるなら、返すのは Promise になる。いつまで待つか、要素が外れたらどうするか、溜める数の上限も要る（Extension 2 は、同期の前の呼び出しを溜める queue に上限と失敗の決着を定めている）。
- 別の道: 要素が自分で待つ（`<wcs-upload>` は 4.6 から url を待つ）。仕様は変わらないが、要素ごとの判断になり、ツールには見えない。

**決定（2026-11-28、著者）: まず上流に issue を出す。** 宣言だけを [#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43) として出し、待たせる形は問いとして添えた。wcstack で試してから、出すかどうかを決める。

### 4.3 出さないもの: 汎用の「準備完了」の出力

`ready` のような共通の出力は提案しない。「まだ」には、タグが未定義・入力がそろっていない・外の資源がまだ・最初のデータがまだ、の 4 種類があり、出力で解けるのは 3 つ目だけ。そこには固有の出力（`connected`・`permissionState`・`supported`・`loading`）がすでにある。何に対して準備完了かは、コマンドごとに違う（`send` は接続が要り、`close` は要らない）。`requires` は、その対応を宣言にするものである。

### 4.4 上流の回答（v0.11.0）

[#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43) は v0.11.0 で採用された（SPEC-extensions「Extension 1 § The `requires` hint」）。宣言だけ、という骨格は提案のとおり。次の点が、提案より細かく決まった。

- **意味は「必要条件」。** 名指したメンバーの値が偽の間、要素はそのコマンドを実行できない。並べた名前は「かつ」。保証ではない（すべて真でも、宣言が表していない理由で失敗しうる）。フィールドが無いのと、空の並びは、何も宣言しない。
- **述語は真偽だけ。** 正当な値に偽のもの（`0`・`""`・`false`）を含むメンバーは、並べてはならない（MUST NOT）。その値のときに宣言が偽になるため。
- **入力だけの名前は「最後に代入された値」。** 仕様は入力を読めるものにしていない。読み手は、読み戻せないことから「未設定」と結論してはならない（MUST NOT）。入力を名指す要素は、その入力を読めるようにするか、同じ名前を `properties` にも宣言すべき（SHOULD）。
- **core は型だけを確かめる。** 空でない文字列の配列でなければ、宣言ごと無効になる（`async` の型が違うときと同じ。適合ベクトル 45）。宣言に無い名前は「宣言の誤り」だが、core は確かめない。知らせるのは道具の役目。読み手は、解決できない名前を「不明」として扱う（偽としてではなく）。
- **知らないフィールドは読み飛ばす。** SPEC.md § Command Descriptor が求めているので、`version` は上げない（§7 で確かめたかった点の答え）。
- **applier の振る舞いは定めない。** applier profile を名乗る applier は、名指されたメンバーが偽だからといって、呼び出しを飛ばしたり落としたりしてはならない（MUST NOT。A3 は、呼んで、要素の決着を伝えることを求める）。待たせてよいかは、この改訂では開いたまま。待たせる applier は、ヒントの効果としてではなく、自分の文書に書いた振る舞いとして行う。
- **ほかの拡張。** remote では、宣言の指紋に含まれない（両側で違っても不一致にならない）。composite の shell は、名前を合成後の名前に書き換えるか、外す。

wcstack への含意:

- @wcstack/state は 5.0 で applier profile を名乗る（§5）。`requires` を理由に呼び出しを飛ばすことはできない。待たせるなら、state の文書に書いた振る舞いとして行う。
- I/O ノードが `requires` を宣言するとき、並べられるのは偽が「まだ」を意味するメンバーだけ（`connected`、`url`、`key` など）。入力は、いまもプロパティとして読める。
- lint は、宣言に無い名前と、条件を見ずにコマンドを出している所を知らせられる。

## 5. wcstack の態度: applier profile を名乗るか

上流への提案ではなく、@wcstack/state 5.0 の判断（v5-direction §8 の 7）。binding applier にとって profile は任意で、4.x は名乗っていない（2026-10-10 の決定。[spec-proposal-undefined-write-skip.md](./spec-proposal-undefined-write-skip.md) §8）。

| 規則 | 4.31.0 | 名乗るために要ること |
|---|---|---|
| A1 属性を書かない | 満たす（4.0 から） | 無し |
| A2 `undefined` | 満たさない。state は `undefined` をいつも書かない | 値の後の `undefined` は、そのまま書く。要素は初期状態に戻る（P1）。wcstack の I/O ノードは 4.0 から P1 に合わせてある。挙動の変更なので 5.0 でしか入らない。値を残したいページ（`examples/router-spa` の詳細の url）は書き直す |
| A3 引数 | ほぼ満たす。`native-commands` は、最初の引数がイベントなら落とす | 「コマンドの直結はイベントを渡さない」（v5-direction §8 の 15、決定済み）で、出す側が引数を付けなくなる。適用の時点で落とす必要が無くなる |
| A3 完了 | 満たさない。`$command.<name>.emit()` は何も返さない | `emit()` が、メソッドの完了で決着する Promise を返す。「入力が先、命令が後」でコマンドは更新の束縛の後に届くので、Promise を返す形は自然。1 つのトークンに要素が複数つながっているときの形（配列か）を決める |

**決定（2026-11-28、著者）: 5.0 で名乗る。** 理由は 3 つ。

- A2 に合わせられるのは major のときだけで、次は 6.0 になる。
- 提案 A は A2 の「前回の評価」の上に組み立ててある。自分が名乗らない profile の上に提案を重ねるのは、通りにくい。
- プロトコルを外に出す（v5-direction §6.3）なら、参照になる binder が自分の profile を満たしているほうがよい。

比べた案: 名乗らないまま確定させる。A2 の変更で壊れるページの数は、まだ数えていない。

**入れた形（2026-12-03、5.0 — 未リリース）。** A2 は値の後の `undefined` をそのまま書く（例の router-spa は書き直した）。A3 の完了は、`emit()` を Promise 1 つにせず、受け手ごとの完了の配列のままにした: 返した値はそのもの（Promise は同じオブジェクト）、同期の throw はその位置に reject した Promise（報告も残し、処理済みの印を付ける）。「入力が先、命令が後」の後半は、コマンドを更新の後に届けず、呼ぶ直前に受け手の入力を当てる形にしたので、`emit()` がその場で返せる。どちらも著者の選択（v5-direction §8 の 7・20）。文書の外にある要素は token の宛先にしない（呼ばない）。

## 6. 参照実装と検証の計画（wcstack 側）

**試作の結果（2026-11-28）。** @wcstack/state の側だけを試作し、隔離した作業ツリーで確かめた。リポジトリには入れていない。

- 変更は `dom/wc.ts` の 3 か所: 宣言を読む所で `initial: "target"` の入力を覚える、最初の同期の勝者を決める 1 行がそれを読む、要素が勝つときに要素の値が `undefined` なら state の値を当てる。
- core は +47 B（20,476 → 20,523 B。gzip）。4.33.0 のソースで測り直しても同じ（2026-11-29）。
- 確かめた振る舞い（テスト 7 件、すべて通る）:
  1. ヒントなし（今の振る舞い）: state の初期値が、要素の持っていた値を上書きする。
  2. ヒントあり・要素が値を持つ: state は書かず、要素の値が state に入る。
  3. ヒントあり・要素の値が `undefined`: state の初期値が残り、要素に当たる。
  4. ヒントあり・要素の値が `null`: `null` は普通の値で、state に入る。
  5. `trigger` の形: 要素の `false` が、`true` で始めた state より先。要素には書かれない。
  6. 束縛を張った後は効かない: state の書き込みは要素へ、要素の変化は state へ届く。
  7. `#init=state` を書くと、ヒントがあっても state が勝つ。
- 既存の単体テストは、試作を当てても 1 件も落ちない（3,356 件。ヒントを持つ宣言がまだ無いため）。
- まだ無いもの: `<wcs-storage>` の側（宣言と、無いキーの `undefined`）、lint、到着順のスイート。

残りの順序:

1. `/protocol/wc-bindable.ts` に `initial` と `requires` を足す（省略できるフィールド。既存の宣言は変わらない）。
2. @wcstack/state: 最初の同期の勝者を決める 1 行（`dom/wc.ts` の `init ?? (outputOnly ? "element" : "state")`）が、入力の `initial` を読む。`#init=` は束縛ごとの上書きとして残る。要素が勝つときに、要素の値が `undefined` なら state の値を当てる。
3. `<wcs-storage>`: `value` と `trigger` に `initial: "target"`。無いキーは `undefined` を読む。`trigger` を持つほかの I/O ノードも同じ。
4. lint: `wcs/storage-seed-clobber`・`wcs/storage-init-seed`・`wcs/trigger-seeded-truthy` を 5.0 の規則から外す。`requires` を読む規則を足す。
5. 検証: 到着順の全列挙スイート（v5-direction §4.8）の法則 3「最初の同期の勝者は、文書どおり」に、`initial` のある要素を入れる。要素が先に読み込んだ場合と、state が先に届いた場合で、結果が同じになること。

**入れた形（2026-12-05、5.0 — 未リリース）。** 著者が、#67 の答えを待たずに提案どおりの形で入れると決めた（比べた案: 答えを待つ、wcstack の中だけの約束にする）。名前や形が変われば rc の間に直す。上の 1〜5 のとおりに入れ、決定には無かった細部が 2 つある。

- **種でない値。** state が読み込まれた後にコードが書いたパスは、要素が勝つ最初の同期でも state が勝つ。到着順の全列挙が見つけた: 手引きの「どちらでも動く形」（`$connectedCallback` で `trigger` に `true` を書く）は、要素のパッケージが state より後に届くと、定義されたときの最初の同期で要素の `false` に負け、要求が黙って消えた（5 通り中 1 通り）。提案の文面（「束縛の最初の評価を適用しない」）には無い区別で、#67 に足すかは上流と決める。
- **値の無い要素は種を置き換えない。** 要素が勝つ最初の同期（`#init=element`・出力だけのメンバー）でも、要素の値が `undefined` ならパスに書かず、双方向のメンバーなら state の値を要素に当てる（`initial: "target"` と同じ。§3.3 の 3 点目。§8 の 2 のとおり、仕様の文言には入れない binder の方針）。4.x の `value#init=element` は、保存の無いキーで種を `undefined` に置き換えるところだった。

## 7. この提案が成立すると何が変わるか

- 作者は、storage と `trigger` に `#init=element` を書かなくてよくなる。書き忘れてデータを失うことが無くなる。
- lint の code が 3 つ要らなくなる（§6 の 4）。
- 要素を作る側が、最初の同期とコマンドの条件を、文書ではなく宣言で伝えられる。wcstack の外の要素と binder でも同じ書き方になる。
- `version` は上げない見込み: どちらも省略できる記述的なフィールドで、読まない実装の振る舞いは変わらない。知らないフィールドを読み飛ばすことは、SPEC.md が入力記述子（§ Input Descriptor）にもコマンド記述子（§ Command Descriptor）にも求めている。

## 8. 著者が決めること（上流に出す前に）

1. **提案 A の形。** 決定（2026-11-28、著者）: 推奨のとおり。`initial: "target" | "source"`、双方向のメンバーに限る、要素の値が `undefined` なら source を当てる。
2. **出力だけのメンバーの最初の同期**（§3.3 の 3 点目）。決定（2026-11-28、著者）: 仕様の文言には入れず、binder の方針にとどめる。issue にも「ここでは提案しない」と書いた。
3. **提案 B を出すか。** 決定（2026-11-28）: 宣言だけを [#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43) として出した。
4. **applier profile を 5.0 で名乗るか**（§5）。決定（2026-11-28）: 名乗る。
5. **出し方。** B は [#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43)、A は [#67](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/67) として、別々に出した。
