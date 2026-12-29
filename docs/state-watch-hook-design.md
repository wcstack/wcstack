# 設計: `$watch` — state の headless 変更購読
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

- **状態**: 論点整理完了・決定済み（2026-08-19）。実装前。§0 の決定レコードが正本。手順は [state-watch-impl-plan.md](./state-watch-impl-plan.md)。
- **対象**: `@wcstack/state` の core 拡張。周辺タグと違い proxy core / updater / 依存グラフに触れる。
- **一言で**: 「**binding を経由せずに state の変更を購読する**」ための宣言マップ。`$updatedCallback` の細粒度版ではなく、`$updatedCallback` が構造的に届かない領域（binding の無い値）を埋めるもの。
- **前提資産**: updater の drain 終了フック（`registerUpdateBatchListener`）、same-value guard、`$streams` の宣言・registry・後始末の作法、`getScopedIndexes`、伝播 context の hop 上限。
- **双対**: [state-stream-type-design.md](./state-stream-type-design.md) §4-6 の「outward（state → 外）」に対応する。stream が inward（外 → state）、watch が state 変化の観測。

---

## 0. 決定レコード

| ゲート | 論点 | 決定 |
|---|---|---|
| **D1** | 何を作るのか | **headless 購読**。`$updatedCallback` は binding 駆動で、live DOM binding が適用されたパスしか載らない。画面に出していない値の変化を state 側で捕まえる手段が現行 API に無い（`packages/state/docs/streams.md` にその穴を明記済み）。パス別ディスパッチと prev は同梱するが、存在理由は headless。 |
| **D2** | 発火点 | **updater の drain 終了フック**（`registerUpdateBatchListener`）。`$streams` の依存駆動 restart と同じ土俵。結果として **`$watch` は `$updatedCallback` より後**に走る（§3-2）。 |
| **D3** | prev の意味論 | **バッチ開始時点の値（first-write-wins）**、**スカラ限定**。参照型では `undefined`（§4）。*2026-09-14 追記: 判定の軸は**書く値**。プリミティブを書いたときに書く前の値（オブジェクトでもよい）を記録し、書く値が参照型なら `undefined`。「スカラ限定」「参照型では」はこの意味に読む（§4-1 の追記。README・`packages/state/docs/scan.md`・`scan.from.test.ts` と一致）。* |
| **D4** | 同値・occurrence | **`$watch` は独自の発火条件を持たない**。「updater のバッチに載ったアドレス」をそのまま発火する。`cur !== prev` の判定は watch 側では行わない（§4-2）。 |
| **D5** | computed（getter） | **opt-in で eager 化**。watch 対象の getter は宣言時に依存グラフへ登録され、drain 終端で強制評価される。「**watch した getter は lazy でなくなる**」を規範として明記する（§5）。 |
| **D6** | ワイルドカード粒度 | **絶対アドレス単位で per-address 発火**（要素ごとに複数回）。indexes は `getScopedIndexes` に揃える（§6）。 |
| **D7** | 再入・例外 | ハンドラごとに try/catch して `console.error` ＋ devtools に流し、drain と他 watch を巻き添えにしない。再入は **watch 連鎖の深さカウンタ**（既定 32）で打ち切る（§7）。 |
| **D8** | `this` とスコープ | **writable proxy**（`$updatedCallback` と同じ）。**`@stateName` 越境の watch は認めない**（自 state のパスのみ）。*v2 で名前次元そのものが撤去され、この境界は構文レベルで消滅した（`@` を含む宣言は raise — [state-mount-design.md](./state-mount-design.md)）。* |

---

## 1. 出発点の訂正（実測 2026-08-19）

この設計の初期メモ（2026-06-06）は、以下の 2 点で現在のコードと食い違っている。設計判断がここから反転しているため、先に訂正しておく。

| 初期メモの前提 | 実際 |
|---|---|
| 発火点を新設する必要がある | **既にある**。`packages/state/src/updater/updater.ts:15-42` の `registerUpdateBatchListener` が drain 終端で dedup 済み絶対アドレス Set を配る（同 :164）。`$streams` の依存駆動 restart が実利用中（`stream/streamRuntime.ts:187`）。 |
| 旧値はどこにも保持していない | **primitive は既に読まれている**。same-value guard が `Object.is` 比較のため書き込み直前の値を読み（`proxy/methods/setByAddress.ts:307-316` / :357-364）、devtools sink へ `oldValue` として渡している（同 :320-328）。参照型だけが未取得。 |
| `$watch` を先、`$updatedCallback` を後に実行 | **逆になる**。`$updatedCallback` は binding 適用ループの内側（`apply/applyChangeFromBindings.ts:97-101`）、drain リスナー通知はその外側（`updater.ts:164`）。D2 を採る以上 watch は後。 |
| `cur !== prev` の発火判定を新規に実装 | 既定構成では**ほぼ自動で成立している**。同値 primitive 書き込みは enqueue 自体がスキップされる。ゆえに D4（判定を持たない）。 |

---

## 2. 宣言構文

`$streams` / `$commandTokens` / `$eventTokens` / `$listKeys` と並ぶ宣言マップ `$watch` を予約する。

```js
export default {
  isLoading: false,
  items: [],
  get total() { return this.items.reduce((a, x) => a + x.price, 0); },

  $watch: {
    // スカラ: 立ち上がり検出は cur/prev をユーザーが比較する
    isLoading(cur, prev) {
      if (cur === true && prev === false) { this.startedAt = Date.now(); }
    },

    // ワイルドカード: 行ごとに 1 回、indexes は自スコープ分だけ
    "items.*.price"(cur, prev, index) {
      this.priceLog = `#${index}: ${prev} → ${cur}`;
    },

    // computed: この宣言によって total は eager になる（§5）
    total(cur, prev) { /* ... */ },
  },
}
```

### 2-1. シグネチャ

```
function (cur, prev, ...indexes): void
```

- `this` は **writable な state proxy**（D8）。ハンドラ内の書き込みは通常の書き込みとして次のバッチに乗る。
- `indexes` はそのパスのワイルドカード分だけ、`getScopedIndexes(listIndex, wildcardCount)`（`list/wildcardLevel.ts:50-57`）が返す列を展開して渡す。**bind-component の子スコープに置かれても意味が変わらない**（Δ 段は境界の内側に閉じる）既存規約に合わせる。
- 戻り値は無視する。**`await` しない**（command-token の引数素通し規範と同じ姿勢）。async 関数を書いた場合、その中の書き込みは別のバッチになる。

### 2-2. バリデーション（`processWatchDeclaration` にて `raiseError`）

`$streams` の `processStreamsDeclaration`（`stream/processStreamsDeclaration.ts:42-119`）を雛形にするが、**キーがパスである**点だけ異なる。

- `$watch` はオブジェクトであること。各値は関数であること。
- キーは自 state のパス文字列。**`@stateName` を含む越境指定はエラー**（D8）。
- `.` / `*` は**許可する**（`$streams` と違い watch は本質的にパス）。`getPathInfo` で解析できること。
- `*` を含む場合、ワイルドカード段数は `MAX_WILDCARD_DEPTH` 以内。
- 空文字・`$` 始まり（予約名前空間）・`Object.prototype` の継承名（`__proto__` / `constructor` 等）はエラー。理由は `$streams` §1-2 と同じ。
- setter として宣言済みのパスとの衝突は**許可**する（setter 経由の書き込みも通常の write なので watch できる）。getter との衝突も許可（§5 の eager 化が適用される）。

---

## 3. 発火モデル

### 3-1. 経路

1. 書き込み → `setByAddress` → `notifyWrite` → `updater.enqueueAbsoluteAddress` ＋ `walkDependency` で依存アドレスも enqueue
2. microtask で `_applyChange` → binding 適用 → `$updatedCallback`（binding 駆動）
3. `notifyUpdateBatchListeners(new Set(contextByAbsoluteAddress.keys()))`（`updater.ts:164`）
4. **watch の drain リスナーがここで走る**。バッチのアドレス集合と、宣言された watch パスの照合を行い、hit したハンドラを呼ぶ

バッチに載るのは binding の有無に関係ないアドレス全部なので、3 の時点で headless 購読は成立する。**ただし §8 の依存グラフ登録が前提**。

### 3-2. 実行順序（規範）

順序は 3 つの層に分かれる。**どの層も「決まっている」か「利用者が宣言で決められる」かのどちらかで、暗黙の順序に依存させない。**

**層 1 — 機構間（固定。利用者の選択肢は無い）**

1 バッチにつき **`$updatedCallback` → `$scan` → `$watch` → `$streams` の依存駆動 restart**。

*`$scan`（時間軸方向の累積）の `from` / `resetOn` は後から加わった機構で、同じ watch リスナーの中で `$watch` の収集より先に畳んで書く（[state-scan-design.md](./state-scan-design.md) D11 / D18）。scan の書き込みは次のバッチに乗るので、この drain の `$watch` の収集は変わらない。同じ drain の `$watch` ハンドラは書いた後の出力を読み、ハンドラが出力へ書いた値はそのまま残る。本節の `$watch` と stream restart の関係はそのまま。*

- `$updatedCallback` が先なのは構造的必然（binding 適用ループの内側で呼ばれる。`applyChangeFromBindings.ts:97-101`）。watch を先にするには同ファイルの改造が要るが、**改造しない**。`$updatedCallback` は「DOM に何が適用されたか」の要約、watch は「state で何が変わったか」の通知であり、DOM 適用済みを前提に副作用を書けるほうが両者の性格に合う
- `$watch` が stream restart より先なのは、watch ハンドラの書き込みが同じバッチの restart 判定に影響しないようにするため（watch → restart の一方向）
- **担保は import 順ではなく優先度で行う**。`registerUpdateBatchListener(listener, priority)` に priority を追加し、`WATCH_LISTENER_PRIORITY < STREAM_LISTENER_PRIORITY` を定数で固定する。モジュールの import 順に順序が乗っていると、無関係な import 整理で静かに壊れる

**層 2 — watch ハンドラ間（`$watch` の宣言順。利用者が制御できる）**

同一バッチで複数の watch が hit した場合、**`$watch` オブジェクトのキーの宣言順**に呼ぶ（`Object.keys` の順）。enqueue 順ではない。

利用者が順序に意思を持てる唯一の層なので、ここを宣言順にする。「B より先に A を走らせたい」は宣言を並べ替えれば済み、それ以外に順序を指定する構文は用意しない。

**層 3 — 同一 watch パスの複数行（index 昇順）**

ワイルドカードパスが複数行で hit した場合、**indexes の辞書順（多段なら外側の段から昇順）**に呼ぶ。enqueue 順は書き込みの都合で決まるため「保証しない」としてしまうと、利用者は結局実装を読むことになる。昇順に固定する。

### 3-3. 順序規約の要約

| 層 | 順序 | 利用者の制御 |
|---|---|---|
| 機構間 | `$updatedCallback` → `$scan` → `$watch` → stream restart | 不可（固定） |
| watch ハンドラ間 | `$watch` の宣言順 | **宣言を並べ替える** |
| 同一パスの行間 | indexes 昇順 | 不可（固定） |

**層 2 の保証は同一 state 内に閉じる。** `order` は stateElement ごとに 0 から振る連番なので、1 つのバッチに複数の state 要素の watch が載った場合、要素を跨いだ順序は規定しない（跨ぐ順序に意味を持たせたい設計は、そもそも `@stateName` 越境 watch を要求することになる — D8 で不採用）。

### 3-4. 中間値は観測できない

同一 tick 内の `a → b → c` は 1 バッチに畳まれ、watch は `cur = c` / `prev = a` を 1 回だけ受ける。これは binding 更新・`$streams` の status 遷移と同じ既存契約であり、watch だけ例外にはしない。

---

## 4. prev の意味論

### 4-1. 基準時点とスカラ限定（D3・判定の軸は節末の 2026-09-14 追記）

- `prev` = **そのバッチで最初にそのアドレスへ書き込む直前の値**（first-write-wins）。`cur` = drain 時点の確定値。
- 旧値台帳は `Map<IAbsoluteStateAddress, unknown>`。**バッチ内で最初の 1 回だけ**記録し、drain 後にクリアする。
- **参照型（object / array）では `prev` は `undefined`**。理由は 2 つあり、どちらも回避不能:
  - same-value guard は参照型を素通しするため旧値を読んでいない。読むと in-place 変異取りこぼし防止の設計に追加コストが乗る。
  - 読んだとしても in-place 変異では `prev === cur`（同一参照）で差分にならない。
- したがって `prev` が意味を持つのは **スカラ（primitive / null）だけ**。ドキュメントにこの限定を明記する。「参照型でも一応何か渡す」は誤誘導なので `undefined` に倒す。
- 実装は same-value guard が読んだ旧値を再利用し、**watch のために追加の `getByAddress` はしない**（実装計画 A-4）。その帰結として **`config.sameValueGuard = false` のときも `prev` は `undefined`** になる。guard OFF は実質デバッグ用途であり、prev のために別経路の読みを増やすほうが害が大きい。

*2026-09-14 追記（[state-scan-design.md](./state-scan-design.md) §5-7 の C3-10）: 上の「参照型では `undefined`」「意味を持つのはスカラだけ」の判定の軸は**書く値**である。same-value guard はプリミティブ（`null` を含む）を書くときだけ旧値を読むので、書く前の値がオブジェクトでも、それを `prev` に記録する（`{ a: 1 }` の上に `5` を書くと、`prev` はそのオブジェクト）。書く値が参照型なら `undefined`。本文の理由（guard は参照型を素通しするので旧値を読まない）はこの読みで成り立ち、ずれていたのは見出しと結論の書き方だけ。README（`$watch` の引数表と「`prev` はプリミティブの書き込みにだけ付く」の段落）・`packages/state/docs/scan.md`・`scan.from.test.ts`（`$scan` と `$watch` の両方）と一致する。*

### 4-2. 発火条件を持たない（D4）

`$watch` は `cur !== prev` を判定しない。「updater のバッチに載ったアドレス」をそのまま発火する。これにより既存の 3 つの契約と自動的に整合する:

| 経路 | 挙動 | watch |
|---|---|---|
| 通常の primitive 書き込み・同値 | same-value guard が enqueue ごとスキップ | 発火しない（＝実質 `cur !== prev` 発火） |
| `config.sameValueGuard = false` | 同値でも enqueue | 発火する（`cur === prev`） |
| occurrence（`semantics: "event"`、`proxy/occurrenceWrite.ts`） | ガードを 1 回だけ飛ばして必ず enqueue | **発火する**（同じ payload の再発生を落とさない既存の意図を保つ） |
| `$postUpdate`（in-place 変異の通知、`proxy/apis/postUpdate.ts`） | set トラップを通らず enqueue | 発火する。`prev` は `undefined`（旧値が存在しない） |
| `$streamStatus.*` / `$streamError.*` の通知 | 同上 | 同上 |

もし watch 側に `cur !== prev` 判定を置くと、**occurrence の「同値でも取りこぼさない」という意図的な設計を静かに壊す**。発火粒度のつまみは `config.sameValueGuard` 一本に保つ。

立ち上がり検出（`cur === true && prev === false`）はユーザーコードで書く。宣言例（§2）がそのまま idiom。

---

## 5. computed（getter）— watch すると eager になる（D5）

### 5-1. 現状

computed は lazy。書き込みは `dirtyCacheEntryByAbsoluteStateAddress` で dirty を立てるだけ（`cache/cacheEntryByAbsoluteStateAddress.ts:23-30`）で、読まれるまで再計算されない。しかも **cache entry が無い（一度も読まれていない）getter は dirty すら記録されない**（同 :26-29 の `if (cacheEntry)`）。加えて getter の依存（dynamicDependency）は**評価時に張られる**ので、一度も評価されていない getter は依存グラフにも載っていない。

### 5-2. 決定

`$watch` に getter のパスを宣言した場合:

1. 宣言時にそのパスを依存グラフへ登録する（§8）
2. drain 終端で、そのバッチに hit したら **強制評価**して `cur` を得る
3. `prev` は前回評価値のスナップショット台帳（`Map<IAbsoluteStateAddress, unknown>`、stateElement 寿命）から取る。初回は `undefined`。**台帳に載せるのはワイルドカードを含まない getter だけ**（§5-3 の eager 化対象と同じ集合）。行ごとの絶対アドレスを積むと listIndex を強参照したまま prune 経路が `_state` 再 set しか無く、行が入れ替わり続けるページで単調増加する

**「watch 対象の getter は lazy でなくなる」ことを規範として README / SPEC に明記する。** 副作用は 3 つ: (a) 画面に出していなくても毎バッチ評価される、(b) getter 内の例外が watch 経由で表面化する、(c) 評価のたびに依存が再登録される。これらは「opt-in で eager 化した」の当然の帰結であり、隠さない。

重い getter を watch するのは利用者の判断。ドキュメントで「重い computed の watch は評価コストが毎バッチ乗る」と警告する。

### 5-3. ワイルドカードを含む getter は eager 化しない

`items.*.tax` のような getter パスは初回評価の対象外。理由は、評価に行ごとの `indexes` が要り、全行評価は**宣言しただけでリスト全体を舐める**ことになるため。

したがってこの形は「**DOM にバインドされていれば発火する**」（binding が依存を張るので）。バインドが無ければ発火しない。スカラ getter と違って headless にならない、という非対称をそのまま制約として書く。

対称に、**前回評価値のスナップショット台帳にも載せない**（§5-2 の 3）。よってこの形の `prev` は常に `undefined` になる。「eager 化しないが prev だけは持つ」という中途半端な状態を作らない、という整合性の理由に加えて、行ごとのアドレスを台帳に積むと GC を妨げる実害がある。

### 5-4. 再 set と getter キャッシュ（既存挙動との境界）

`_state` の再 set は **getter のキャッシュを無効化しない**（cache entry は絶対アドレス単位でグローバルに残り、dirty 化は書き込み経由でのみ起きる）。そのため、再 set の前後で同じ getter パスを watch し続けた場合、初回評価は**再 set 前のキャッシュ値**を読む。

これは watch とは独立した既存の挙動であり、Phase C のスコープ外とする。watch 側の責務は「前回評価値の台帳を宣言と寿命を共にさせる」ことで、それは `clearComputedSnapshots` で満たしている。再 set で **別の** getter を watch する場合は新しい絶対アドレスになるため、初回評価は新 state の値になる。

---

## 6. ワイルドカード（D6）

### 6-1. per-address 発火

バッチには listIndex 込みの絶対アドレスが載っているので、`items.*.price` の watch は**変化した行ごとに 1 回ずつ**呼ぶ。`$updatedCallback` の `indexesListByPath`（1 パスにつき indexes の配列を集約）とは形が違う ── watch はパス別ディスパッチが存在理由なので、集約せず素朴に per-address で呼ぶほうが用途に合う。

呼び出し順序は **indexes 昇順**（§3-2 層 3）。enqueue 順ではない。

**行が特定できないヒットは落とす**: ワイルドカードパスなのに絶対アドレスが listIndex を持たない場合（リストの依存展開で載る中間アドレス等）、発火させない。`indexes` が空のまま渡すと `cur` の解決が「indexes 不足」で失敗するだけで、ハンドラに渡せる意味も無い。

### 6-2. 粒度は「書き込みの分解」に従う

同じ利用者操作でも、宣言の有無で watch の発火は変わる。これは watch の挙動ではなく**書き込みがどのアドレスに分解されるか**の差である。表で明記する:

以下は実測（`watch.wildcard.test.ts`）。**リストが `for` でバインドされている前提**の表であることに注意（前提が崩れる場合は §6-3）。

| 操作 | `$listKeys` 宣言 | 書き込みの分解 | `items` の watch | `items.*.price` の watch |
|---|---|---|---|---|
| `state.items = [...]` | なし | 配列 1 write | 発火（`prev` は参照型なので `undefined`） | **変化の有無に関わらず全行**発火。`prev` は**常に** `undefined`（どの行も `setByAddress` を通っていない） |
| `state.items = [...]` | あり | キー突合 → 変化フィールドごとの per-path write（`setByAddress.ts:231-250`） | 発火 | **変化した行だけ**発火し、`prev` はスカラとして正しく取れる |
| `state.items[0].price = 9` | — | 葉 1 write | 発火しない | 行 0 で発火・`prev` はスカラ |

`$listKeys` を宣言したほうが watch の粒度と `prev` の質が上がる、という関係になる。これは既存の設計（キー付きリストは行の同一性を保つ）の自然な帰結なので、そのまま文書化する。**行 watch で差分だけを見たい場合は `$listKeys` の宣言が事実上の前提**になる、と README にも書く。

### 6-3. 行 watch が headless に成立する条件（§5-3 と同型の非対称）

**ワイルドカードパスの watch は、`for` バインドも `$listKeys` も無い場合は発火しない。** スカラーパスの headless 購読とはここが非対称で、制約として明記する。

理由は §8 の依存グラフ登録の裏返しにある。`items` への配列代入が `items.*.price` へ届くのは `walkDependency` の `list → list.*` 静的子展開だが、この展開は `listPathSet.has(sourcePath)`（＝ `stateElement.listPaths`）を条件にしている（`dependency/walkDependency.ts:280`）。`listPaths` は `for` バインディング（`setPathInfo(path, "for")`）でしか埋まらず、watch 宣言の `setPathInfo(path, "prop")` は意図的にそこを触らない。したがって行の絶対アドレスがバッチに 1 つも載らない。

| リストの状態 | `items.*.price` の watch |
|---|---|
| `for` でバインドされている | 発火する（§6-2 の表） |
| バインド無し・`$listKeys` なし | **発火しない**（行アドレスがバッチに載らない） |
| バインド無し・`$listKeys` あり | **発火する**。キー突合が per-path write に分解するので、依存展開を経由せず葉のアドレスが直接バッチに載る |

つまり **headless な行 watch の前提は `$listKeys` の宣言**になる。§6-2 で「差分を見たいなら `$listKeys`」と書いた関係が、headless では「発火するかどうか」にまで効く。

`listPaths` に watch パスを載せれば発火させられるが、それは「宣言しただけで for 相当の展開が走る」ことを意味し、swap 判定・`elementPaths` にも波及する。第 1 段では採らず、制約として書く（変更するなら別案件）。

**#364 からの補足。** `listPaths` に無いリストの `list → list.*` も、行を据え置いたまま中身が変わりうるとき（`$postUpdate("items")`、行がもうある配列 — 同じ配列・前に使った配列 — や同じ要素の並びの写しの代入）は全行を展開する（`walkDependency.ts` の `_collectDependencies`）。それ以外の代入では差分も取らない。行の下の値がキャッシュに載ったリストで、据え置いた行のキャッシュを無効にするため。展開した行はキャッシュを無効にするだけで書き込みの着地にしない（`walkDependency` の `context.quiet`）ので、上の表の「発火しない」は `$postUpdate("items")` と同じ配列・写しの代入でも変わらない（`watch.wildcard.test.ts` の S13 の 2 本目）。

固定しているテストは `watch.wildcard.test.ts` の S13 2 本。

---

## 7. 再入と例外（D7）

### 7-1. 例外

ハンドラごとに try/catch し、`console.error` ＋ devtools sink に流して次のハンドラへ進む。**drain を壊さない**（`updater.ts:38-42` は「リスナーの throw は握りつぶさない」契約なので、watch リスナーの側で閉じる必要がある。`$streams` が entry ごとに try/catch して error 正規化しているのと同型）。

`$connectedCallback` / `$updatedCallback` が loud fail なのとは意図的に異なる。理由: watch は 1 バッチで N 個走り、しかも他機能（streams restart）と同じフックを共有するため、1 つのユーザー例外が無関係な機能を止めるのは割に合わない。

### 7-2. 再入ループ

watch ハンドラ内の書き込みは新しい microtask バッチを作るため、`MAX_PROPAGATION_HOPS`（32、`propagation/propagation.ts:62-84`）のガードが効かない。A↔B の相互 watch で無限ループになる。

`$streams` は自己依存を宣言時に `raiseError` で静的検出しているが、**watch は書き込み先が動的なので同じ手は使えない**。よって実行時に倒す:

- watch runtime が「watch 起点の連鎖深さ」を持つ。watch ハンドラ実行中に立てたフラグ下で enqueue された**書き込み**に「そのハンドラの深さ + 1」を付け、次のバッチの各ハンドラ（`$scan` なら group）は自分を起こした書き込みの深さで発火する（ハンドラ起点でない書き込みは深さ 0）。深さをバッチ単位で持つと、ハンドラの書き込みと同じバッチに相乗りした別の書き込み（`$renderedCallback` の書き戻しなど）で起きたハンドラまで連鎖の続きに数え、32 段を超える有限の描画の連鎖の途中で誤って打ち切る（#354・`watch/chainDepth.ts`）。`$streams` の restart（drain 終了リスナーの中の `initial` への戻しと status）もハンドラと同じく、restart を起こした依存の書き込みの深さで数え、上限を越えた書き込みが起こす restart は行わない（数えないと、args の依存へ書く watch と restart の書き込みの循環が深さ 0 に戻り続ける）
- 台帳は drain ごとに必ず消費する（発火する state が無い drain も含む）。消費した深さはそのバッチに弱く結び付け、drain が終われば捨てる。消費しないと、外れた state のハンドラが書いたアドレスと深さが残り、後の別の state のバッチを誤って打ち切る
- バッチの書き込みの深さの最大が **32**（`MAX_PROPAGATION_HOPS` と同値。定数は共有せず `MAX_WATCH_CHAIN_DEPTH` として別に置く）を超えたら、そのバッチの watch 発火を打ち切り `console.error` で該当パスを報告する
- 打ち切るのは watch の発火のみ。**値と binding 適用は巻き戻さない**（hop 上限超過時の quarantine と同じ姿勢、`updater.ts:112-127`）

---

## 8. 依存グラフ登録（実装必須・見落としやすい）

**`$watch` 宣言時に、対象パスを依存グラフへ登録しなければ headless 購読は成立しない。**

`setPathInfo`（`components/State.ts:686-710`）は `BindingSession`（`bindings/BindingSession.ts:1018`）からしか呼ばれない。つまり静的依存グラフに載るのは **DOM にバインドされたパスだけ**。`items` への配列代入で `items.*.price` が enqueue されるのは、そのパスがバインドされて親子チェーンが張られているからであって、watch を宣言しただけでは `walkDependency` はそのパスを知らない。

これは PR#157（`getMovedRowExpansionPaths` が `$1` 依存 getter を取りこぼしていた欠陥）と同じ根っこ ── **「静的依存グラフはバインドされたパスしか持たない」**。

対処: `processWatchDeclaration` で、各 watch パスについて `setPathInfo` 相当（親 → 子の `addStaticDependency` チェーン生成）を行う。`bindingType` は `for` ではないので `listPaths` / `elementPaths` は汚さない。getter パスの場合は §5 の eager 化と合わせて、初回評価で dynamicDependency も張られる。

**副作用**: 依存グラフが増えるぶん、`walkDependency` の展開量が増える（バインドされていないパスまで enqueue される）。これは headless 購読の対価であり、宣言した watch パスの分だけに閉じる。

---

## 9. スコープと寿命

`$streams` と同型にする:

- registry は `WeakMap<IStateElement, Map<path, handler>>`
- `_state` 再 set のたびに `processWatchDeclaration` で作り直す。旧宣言のパスの旧値台帳・スナップショット台帳は prune する（`stream/lastNotified.ts` の `pruneLastNotified` と同じ理由）
- `disconnectedCallback` で登録解除。切断済み stateElement のハンドラは呼ばない（drain リスナー側で active 判定）
- watch を 1 つも宣言していないアプリで drain に配列・イテレータ割り当てを発生させない（`restartStreamsOnUpdateBatch` の冒頭 early return と同型）
- **越境しない**（D8）: `@stateName` 付きのアドレスは自 state のハンドラに一切マッチさせない。バッチには他 state のアドレスも載りうるので、`absolutePathInfo.stateElement` で弾く（`stateName` 文字列では同名 state を取り違える）

### 9-1. mapped な bind-component では宣言できない（既存の境界仕様）

`data-wcs="state.x: ..."` で親の値を子に写す **mapped 形の子スコープでは `$watch` を宣言できない**。子 state は innerState proxy に包まれ、その `get` / `has` トラップが `$` 始まりのプロパティを一律 `undefined` / `false` で返すため、宣言が `_state` セッターに届かない（`webComponent/innerState.ts`）。

これは `$streams` を含む**全ての `$` 宣言マップに共通の既存仕様**であり、watch 固有の制約ではない。黙って発火しないので、テスト（`watch.bindComponent.test.ts`）で固定してある。

**plain 形（マッピング対象が 0 件でローカル state を持つ子スコープ）では宣言できる。** そのコンポーネントが親の `for` の中に置かれていても（Δ>0）、ハンドラが受け取る `indexes` は `getScopedIndexes` により自スコープ分だけになるため、**設置場所によって引数の意味が変わらない**（実測済み）。

---

## 10. 性能

- **未宣言時ゼロコスト**: `stateElement.watchPaths === null` の分岐 1 個（`$listKeys` の契約と同じ）。drain リスナー側も active 集合が空なら即 return。**この early return を実際に効かせるには、`startWatch` が「宣言が 1 つも無い stateElement を active 集合に入れない」ことが要る**（`startStreams` の `entries.size === 0` early return と同型）。無条件に add すると active 集合が「接続中の全 `<wcs-state>`」になり、early return が死んで収集ループがバッチのアドレス数ぶん回る ── `$watch` を使っていないアプリにコストが乗る。registry の空 Map も共有インスタンスにして、収集ループ内のアロケーションを作らない
- **旧値キャプチャは watch 宣言パスのみ**: 全書き込みに課金しない。判定は `PathInfo` のインスタンス同一性で O(1)。ただし対象は `setByAddressCore` の fast path（親を 1 回だけ解決するホットパス、`setByAddress.ts:296-346`）なので、分岐追加のコストは実測すること
- **照合方向**: バッチ（大）を回すのではなく、宣言済み watch パス（小）を回して `batch.has(absAddress)` で引く。`restartStreamsOnUpdateBatch` の `depAddresses` 側を回す判断と同じ。ワイルドカードパスは絶対アドレスが行ごとに異なるため、パス単位の逆引き台帳（`Map<absolutePathInfo, handler>`）を持ち、バッチ側を回して `absolutePathInfo` で引く形に切り替える

---

## 11. 追随先

- `manifest.ts` の `reservedStateApi`（:110-121）に `$watch` を追加 → **vscode-wcs の validator は state の「ビルド済み dist」を消費する**ため、壊れるのが増減の瞬間ではなく次の build 時（CI マトリクス外）。追随先は stateAnalyzer / preamble / `packages/lint`
- `packages/state/README.md` / `README.ja.md` と `packages/state/docs/streams.md`（:144）／ `streams.ja` 相当の **「現行 API に state-only な `$watch` / `$effects` はない」という明示記述を更新**
- `docs/state-stream-type-design.md` §4-6（inward / outward の双対）から本文書へリンク
- SPEC・`wcstack/wcstack-skill`（別リポジトリ）の references
- **静的検証（実施済み）**: `$watch` のキーはパスなので、vscode-wcs / `@wcstack/lint` が照合する。`wcs/watch-path-missing`（warning・`binding-path-missing` と同 severity）と `wcs/watch-declaration-invalid`（error・ランタイムが raiseError で落とす形）。**この機構の失敗モードが一貫して「黙って発火しない」である以上、キーのタイプミスを静的に拾えるかどうかが実用上いちばん効く**
- **devtools（実施済み）**: §7-1 の「例外を devtools sink にも流す」を実装した。`state:watch-error`（`phase: prime | evaluate | handler`）と `state:watch-chain-limit`。watch は例外を自分で握るので、これが無いと失敗が devtools から一切見えない
- devtools protocol に `watch:fired`（発火そのもの）を足すか（第 2 フェーズ判断・未着手）
- SSR / hydrater で watch を走らせるか ── **第 1 段では走らせない**。副作用の二重実行を避ける

---

## 12. 第 2 フェーズ送り / 非スコープ

- 参照型の構造差分（`prev` を意味あるものにする）── in-place 変異の設計と衝突するため、やるなら別案件
- `@stateName` 越境 watch（D8 で明示的に不採用）
- 動的な watch 登録 / 解除 API（宣言のみ。`$on` と同じ姿勢）
- `$effects`（依存を自動追跡する副作用）── watch はパス明示。自動追跡は別機構であり、混ぜない
- 時間軸方向の累積 ── `$watch` は値を所有しないので、run を跨ぐ累積は `$scan` が担う（[state-scan-design.md](./state-scan-design.md)）。`$scan` はパスかイベントトークンを明示する fold であって `$effects` ではない。発火は同じ drain リスナーの中で `$watch` より先（畳んで書いてから `$watch` を発火する。D12 の `prev` の契約は state-scan-design.md を参照）
- watch の非同期完了待ち（`await` しない規範を第 1 段で固定する）
