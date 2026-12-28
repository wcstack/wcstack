# 設計メモ: `<wcs-animation>`（Web Animations API）— 見送り
<!-- doc-status: proposal — not built or not decided; do not write code as if it were -->

- **状態**: 見送り（2026-11-21、著者）。実装しない。見直すときの出発点として、提案・調査・実験の結果を残す。2026-12-06 に試作で §4 の論点を確かめ、作るときの形を決めた（§8、§9）。見送りの判断は変えていない（§7）。
- **対象 WebAPI**: Web Animations（`Animation` と `KeyframeEffect`。`new Animation(new KeyframeEffect(target, keyframes, timing))`）
- **関連**: [v4-direction-2026-10.md](./v4-direction-2026-10.md) §6（やらないこと）、[state-engine-rewrite/native-commands.ja.md](./state-engine-rewrite/native-commands.ja.md) §4.2・§6（`animate` の保留）、[view-transition-design.ja.md](./view-transition-design.ja.md) §10（非目標）、[io-node-candidate-screening.md](./io-node-candidate-screening.md) §1（3 ゲート）、[async-io-node-guidelines.md](./async-io-node-guidelines.md)
- **再現**: 実験のスクリプトと出力は [spikes/waapi-animation/](./spikes/waapi-animation/README.md)。試作とその検証（§9）は [spikes/wcs-animation-prototype/](./spikes/wcs-animation-prototype/README.md)

---

## 0. 一言で

作れる。ただし提案の形のままでは黙って壊れる箇所が 4 つある（§4.1）。4.x の指針は新しい I/O ノードのパッケージを足さないと決めていて、需要の証拠も無い。だから見送った（§7）。

その後、試作で 4 つを確かめた（§9）。2 つは要素の中で塞げ、1 つは外からの操作だけが残り、1 つは書き方で避ける。作るときの形は §8 に決めてある。

## 1. 提案

`<wcs-animation>` が `Animation` を 1 つ持ち、state が既存の command token で `play()` / `pause()` / `reverse()` / `cancel()` / `finish()` を呼ぶ。対象要素とコマンドの配線は HTML に書き、state は「いつ再生するか」だけを決める。

```html
<div id="card">カード</div>

<wcs-animation for="card"
  data-wcs="
    keyframes: pulseFrames;
    timing: pulseTiming;
    command.play: $command.playPulse;
    command.pause: $command.pausePulse;
    command.reverse: $command.reversePulse;
    playState: pulsePlayState
  ">
</wcs-animation>

<button data-wcs="onclick: showFeedback">再生</button>
<button data-wcs="onclick: $command.pausePulse">一時停止</button>
<button data-wcs="onclick: $command.reversePulse">逆再生</button>
```

```js
export default {
  $commandTokens: ["playPulse", "pausePulse", "reversePulse"],
  pulseFrames: [{ scale: "1" }, { scale: "1.08" }, { scale: "1" }],
  pulseTiming: { duration: 220, easing: "ease-out" },
  pulsePlayState: "idle",
  showFeedback() {
    this.$command.playPulse.emit();
  },
};
```

- インスタンスは最初のコマンドで作り、以後は同じものにコマンドを渡す。`pause()` で止めた位置から `play()` で再開し、`reverse()` で途中から向きを変える。
- 出力は `playState`（state）と、`finish`・`cancel`（出来事）。
- 「押すたびに先頭から」が要るなら、`play()` の意味を変えずに `restart()` を足す。

これは提案のときの形。作るときの形は §8（対象の指定、出力の名前、行ごとの入力などを直した）。

## 2. 作れるか

- **配線**: 提案の構文は 4.0 でそのまま書ける。`command.<method>: $command.<name>`（要素が `wcBindable.commands` で宣言する）、`onclick: $command.<name>`（DOM イベントから token を emit する）、`this.$command.<name>.emit()`（state README の「Command Token (Method Binding)」）。
- **3 ゲート**（[io-node-candidate-screening.md](./io-node-candidate-screening.md) §1）: fullscreen と同じグループ B（別の要素を対象にする）として通る。
  - Gate 1: Core は `document` に触れずに書ける。`new Animation(effect)` で timeline を省くと `document.timeline` になる（P11）。対象要素は fullscreen と同じく引数で受ける。
  - Gate 2: `playState` を 1 つの state 出力に、終了と取り消しを `semantics: "event"` の出力にできる（名前は `finished` / `canceled`。§9 D-11）。
  - Gate 3: コマンドはすべて同期。投げる場合（P4・P5・P15）を捕まえれば never-throw にできる。
- **ブラウザ**: MDN の表記で、`Animation` は 2020 年 3 月から、`persist()` と `commitStyles()` は 2020 年 7 月から全ブラウザで使える。
- **state の core**: 触らない（別パッケージ）。`core.min.js` の予算に影響しない。
- **テスト**: happy-dom は版によって違う。20.10.6 には `Animation`・`KeyframeEffect`・`Element.animate` が無く（`getAnimations()` の宣言だけ）、20.14.5 と 21.0.4 には動くものがある（2026-12-06 に確認）。試作の要素は、その上でコマンド・出来事・時間による終了まで動いた。単体テストは happy-dom の WAAPI で書け（偽の WAAPI の注入は要らない）、ブラウザごとの挙動（§3）は Playwright で確かめる。lockfile の happy-dom は、多くのパッケージが 20.10.x、`state` が 20.14.5、`server` と `testing` が 21.0.4。
- **SSR**: `@wcstack/server` は happy-dom 21 を使うので、WAAPI がある。サーバーの描画の間は何も再生しないようにする（§9 D-14）。WAAPI の無い環境では未対応（`supported: false`）として扱う。

## 3. 実験の結果

Chromium 149・Firefox 151・WebKit 26.5 で、P8c を除く全項目が一致した。WebKit は 2026-12-06 に確かめた（2026-11-21 には Playwright の WebKit が起動しなかった）。Windows 上の Playwright のビルドで、Safari の実機ではない。出力は [spikes/waapi-animation/](./spikes/waapi-animation/README.md)。

| # | 確かめたこと | 結果 |
|---|---|---|
| P1 | `Animation` のイベント | `finish`・`cancel`・`remove` の 3 つだけ |
| P2 | `play()` / `pause()` のイベント | 何も来ない。`play()` の直後は `running`（`pending: true`）、`pause()` の直後は `paused`（`pending: true`）。`cancel()` では `cancel` が来る |
| P3 | `reverse()` が終わった後の `play()` | `playbackRate` は -1 のまま。逆向きに再生される |
| P4 | 無限に繰り返すアニメーション（未再生）への `reverse()` | `InvalidStateError` |
| P5 | 無限に繰り返すアニメーションへの `finish()` | `InvalidStateError` |
| P6 | `fill: "forwards"` で終わった後に inline の `opacity` を書く | inline は `1`、画面（computed）は `0.2` のまま |
| P7 | 終わったアニメーション（forwards）の `duration` を `updateTiming()` で伸ばす | `finished` から `running` に戻る。イベントは来ない |
| P8 | 同じ要素・同じプロパティに forwards のアニメーションをもう 1 つ再生する | 先のほうに `remove` が来て `replaceState` が `removed` になる。`play()` し直しても `removed` のまま |
| P8b | 削除された先のほうを、後のほうを `cancel()` してから再生し直す | 画面に効かない（不透明度は 1。効いていれば 0.8）。作るときに `persist()` しておけば効く |
| P8c | 同じ再生し直しで、`finish` が来るか | Chromium と Firefox は来る。**WebKit は来ない**（`playState` は `finished` になる）。作るときに `persist()` しておけば 3 つとも来る |
| P9 | 再生中に対象要素を文書から外す | `running` のまま進み、`finish` も来る |
| P10 | キーフレームに Proxy を渡す | 動く |
| P11 | timeline を省く | `document.timeline` になる |
| P12 | 再生前に `pause()` する | `paused`・`currentTime: 0` で、最初のキーフレームで止まる（opacity 0 → 1 なら要素が見えなくなる） |
| P13 | 再生前に `cancel()` する | `cancel` は来ない |
| P14 | 再生中に `play()` する | 先頭に戻らない（`currentTime` はそのまま） |
| P15 | 順番が逆の `offset`・負の `duration` | `KeyframeEffect` のコンストラクタが `TypeError` を投げる |
| P16 | `finish()` する | `playState` はその場で `finished`。`finish` イベントは後から来る |

## 4. 提案のままでは困る点

### 4.1 黙って壊れる 4 つ

試作での結果は §9.1（D-1〜D-4）。

1. **`playState` の変化を知らせるイベントが無い**（P1・P2・P7）。コマンドの後、`finish` / `cancel` / `remove` の後、入力（`keyframes` / `timing`）を変えた後に読み直して出すしかない。DevTools のアニメーションパネルや `document.getAnimations()` からの操作は見えない。`currentTime` は外部の時計の値なので出力しない（[async-io-node-guidelines.md](./async-io-node-guidelines.md) §1）。
2. **`reverse()` の後の `play()` が逆向きに再生される**（P3）。提案の例で「逆再生」の後に「再生」を押すと、逆向きに動く。`play` を WAAPI の意味のままにするなら README で知らせ、`restart()` の向き（先頭から順方向か、今の向きのままか）を決める必要がある。
3. **`fill: "forwards"` が `style.*` の結び付けに勝つ**（P6）。アニメーションの効果はカスケードで inline style より上にあるので、state が `style.opacity` を書いても画面は変わらず、何も知らせない。終了時に `commitStyles()` してから `cancel()` する手はあるが、state の外から style 属性を書くことになる。
4. **同じインスタンスを使い回すと、再生しても見えなくなる**（P8・P8b）。同じ対象・同じプロパティに forwards のアニメーションが重なると、ブラウザが先のほうを自動削除する。削除されたインスタンスは、`play()` すると `playState` が `running` になるのに、画面に効かない。`finish` は Chromium と Firefox では来て、WebKit では来ない（P8c）。作るときに `persist()` するか、`replaceState` が `removed` なら作り直す。

### 4.2 そのほかの論点

試作での結果は §9.2（D-5〜D-10）。

- **対象の指定**: 提案の `for="card"`（id）は慣例と違う。既存の 6 タグ（fullscreen・pip・pointer-lock・intersect・resize・infinite-scroll）は `target` を使い、省略すると最初の子要素（`display: contents`）、セレクタ、`self` の 3 通りに解決する（`packages/fullscreen/src/components/Fullscreen.ts` の `_resolveTarget`）。id は `for:` の行の中で重複するので、子要素を包む形がよい。`for` は data-wcs の構造ディレクティブの名前とも紛らわしい。
- **行ごとの再生**: command token は購読者の全員に同じ呼び出しを配る（state README の「Emitting a Command from a DOM Event」）。「在庫が変わった行だけ光らせる」は `$command` では書けない。行のパスに結べる入力が要る（`<wcs-fetch>` の `trigger` が前例）。
- **描画の後**: `if:` の中の要素を出した直後に emit すると、まだ描かれていない対象に届く（[native-commands.ja.md](./state-engine-rewrite/native-commands.ja.md) §4.5 の focus と同じ）。対象はコマンドのときに解決し、`$renderedCallback` から emit する。
- **reduced-motion**: 装飾なので、view-transition と同じく既定でスキップするのが筋（[view-transition-design.ja.md](./view-transition-design.ja.md) の G4。raf は機能的な出力なので既定で動かす — raf の README の「Why `reduced-motion` defaults to `run`」）。スキップを `finish()` にすれば、`playState` はその場で `finished` になり `finish` も後から来るので、「終わったら次へ」の流れが保てる（P16）。
- **失敗**: P4・P5・P15 は never-throw で `error` / `errorInfo` に置く。どちらも束ねていないページでは、4.25 の `[wcs/io-error-unobserved]` が警告する。
- **切断**: `dispose()` は変えた `playState` を出して知らせる（[timing-and-firing-contract.md](./timing-and-firing-contract.md) §22）。切断で `cancel()` したときに `cancel` の出来事を出すかは決める必要がある。対象を外しても再生は進む（P9）。
- **出来事の受け方**: `finish` / `cancel` は `semantics: "event"` の property にし（[async-io-node-guidelines.md](./async-io-node-guidelines.md) §3.3.1）、state は `eventToken.<prop>:` と `$on` で受ける。ただし、要素はコマンドの `finish()` / `cancel()` と同じ名前のプロパティを持てないので、出力は `finished` / `canceled` にする（§9 D-11）。

## 5. 今の wcstack と CSS でできること

[view-transition-design.ja.md](./view-transition-design.ja.md) §1 のとおり、値の遷移（`class.*` / `style.*` ＋ CSS transition）と入場（`@starting-style`）は CSS だけでできる。

| やりたいこと | 今（CSS ＋ 結び付け） | `<wcs-animation>` |
|---|---|---|
| 一時停止・再開 | ○ `style.*` で `animation-play-state` を結ぶ | ○ |
| 終わったら state へ知らせる | ○ `onanimationend:` | ○ |
| 開閉の 2 状態を途中で反転 | ○ class の切り替え ＋ CSS transition（transition は途中から戻る） | ○ |
| 押すたびに先頭から（入力エラーで揺らすなど） | × class を外し、次のフレームで付け直す必要がある | ○ |
| 一覧で、値が変わった行だけ先頭から | × 行ごとに同じ付け直しが要る | ○ `restartOn`（§8） |
| 3 つ以上のキーフレームを途中で逆再生 | × | ○ |
| キーフレームを state のデータから作る | △ CSS 変数まで | ○ |
| 再生状態を読む | × | △ この要素から操作した分だけ |

## 6. 比べた案

- **native-commands の表に `animate` を足す**（`packages/state/src/native/commands.ts`。add-on なので core は増えない）。採らない。`onclick: $command.x` の経路では第 1 引数が `Event` なので引数なしで呼ばれ、`animate()` は `TypeError` になる。state から emit すれば、`emit()` の戻り値で `Animation` が state に渡り、state が対象要素への参照（`effect.target`）を持つことになる（command token は、state と要素が互いに参照を持たないことが前提）。`playState` も読めない。
- **CSS の書き方を文書にする**（先頭からやり直す書き方など）。[v4-direction-2026-10.md](./v4-direction-2026-10.md) §3.3「足さずに直す」と同じ向き。要るなら別に決める。

## 7. 見送った理由

1. **方針**: [v4-direction-2026-10.md](./v4-direction-2026-10.md) §6 の「やらないこと」に「新しい I/O ノードのパッケージを増やすこと」がある。[go-to-market-2026-08.md](./go-to-market-2026-08.md) §7 は「需要の Issue が立つまで凍結」。新しいパッケージは 2026-09-06 の media-query が最後。
2. **需要**: 継ぎ目アプリの記録（[seam-apps.md](./seam-apps.md)）にも [誤りの目録](./mistake-catalogue.md) にも、アニメーションで困った記録が無い。先頭からやり直す回避策の実例は、fw-inventory の React 側でセルの `key` を変えているもの（`examples/fw-inventory/src/react/ProductList.tsx`）だけ。
3. **沈黙**: §4.1 の 4 つは、どれもパッケージを足すと持ち込まれる、黙って壊れる箇所。4.x が減らしているものと向きが逆。
4. **費用**: パッケージ本体（Core / Shell、偽の WAAPI でカバレッジ 100/97/100/100）、実装前の設計文書、README の英日、3 ブラウザの e2e、wcstack-skill の参照の更新、以後のリリースごとの足並み。core のバイト数は使わない。

**試作の後（2026-12-06）。** 3 と 4 の見積もりは変わった。

- 3（沈黙）: §4.1 の 4 つのうち、2 と 4 は要素の中で塞げる。1 は、要素を通した操作については塞げ、外からの操作だけが残る。3 は塞げず、書き方で避ける。一方で、README に書かないと黙って効かない箇所が 3 つ増えた（§9.5）。
- 4（費用）: 単体テストに偽の WAAPI は要らない（§2）。WebKit でも確かめられた（§3）。

1（方針）と 2（需要）は、試作では変わらない。

## 8. 見直す条件と、作るときの形

見直すのは、外の作者から需要の Issue が来たときか、継ぎ目アプリで作者が「先頭からやり直す」「途中で逆再生する」に困った記録が出たとき。動きのある UI（正誤の演出など）を含む継ぎ目アプリを作れば、需要を確かめられる。

作るときは、次の形で [async-io-node-guidelines.md](./async-io-node-guidelines.md) §1 の設計文書に進む。試作（§9）で確かめたうえで決めた（2026-12-06、著者）。

```html
<wcs-animation data-wcs="
    keyframes: pulseFrames;
    timing: pulseTiming;
    command.restart: $command.playPulse;
    playState: pulsePlayState;
    errorInfo: pulseError;
    eventToken.finished: pulseFinished">
  <div id="card">カード</div>
</wcs-animation>
```

| 種別 | 名前 | 中身 |
|---|---|---|
| input | `keyframes` / `timing` | `new KeyframeEffect(target, keyframes, timing)` にそのまま渡す |
| input（属性） | `target` | 省略 = 最初の子要素（`display: contents`）、セレクタ（`display: none`）、`self` |
| input（属性） | `reducedMotion`（`reduced-motion`） | `skip`（既定）/ `run` |
| input | `restartOn` | 束ねた値が変わったら先頭から再生する |
| 属性 | `autoplay` | 接続されていてキーフレームがあるとき、1 回再生する |
| command | `play` / `pause` / `reverse` / `restart` / `finish` / `cancel` / `sync` | すべて同期。投げない |
| property（state） | `playState` | `idle` / `running` / `paused` / `finished` |
| property（event） | `finished` | `{ direction: "normal" \| "reverse", skipped: boolean }` |
| property（event） | `canceled` | `{}` |
| property（state） | `error` / `errorInfo` / `supported` | `errorInfo.code` は `invalid-argument` / `invalid-state` / `capability-missing` |

提案（§1）からの直し。括弧は §9 の番号。

- **対象**: `for` をやめて `target`（3 通りの解決）にする。コマンドのたびに解決する（D-5）
- **行ごとの再生**: `restartOn` を置く。最初の値は基準で、再生しない。state のコードが決めて再生する行には、行のカウンタを束ねて増やす。足した行は、描かれてから（`$renderedCallback`）増やす。`trigger` は入れない（D-6、§9.4）
- **入場**: `autoplay` 属性を置く。コマンドで再生するなら `$renderedCallback` から emit する（D-7）
- **`playState`**: コマンド・イベント・入力の変更の後に読み直して出す。外からの操作は映らず、`sync()` で読み直す（D-1）
- **コマンドの意味**: `play` / `reverse` は WAAPI のまま。`restart()` は向きと位置によらず、先頭から順方向。最初の再生より前の `pause()` は何もしない — WAAPI の意味から外すのはここだけ（D-2、D-12）
- **出力の名前**: `finished` / `canceled`（D-11）
- **自動削除**: 作るときに `persist()` する（D-4）
- **`fill: "forwards"`**: `commitStyles()` は使わない。README に、`style.*` に勝つことと、終値の書き方を書く（D-3、§9.3）
- **入力の変更**: `animation.effect` を新しい `KeyframeEffect` に置き換える（D-13）
- **reduced-motion**: 既定でスキップ（`finish()`）。終わりの無いアニメーションは始めない（D-8）
- **失敗**: `error` / `errorInfo` に置く。次に成功したコマンドか入力で消す（D-9）
- **切断**: `cancel()` して `playState: "idle"` を出す。`canceled` は出さない。`connectedMoveCallback` を定義する（D-10）
- **SSR**: 文書に `data-wcs-server` があるときは、どのコマンドも何もしない（D-14）

まだ確かめていないこと: Safari の実機とモバイル。Shadow DOM の中の対象。bfcache からの復帰と、タブが隠れている間。`for:` の行を 1 つの位置への書き込み（`this["items.0"] = obj`）で置き換えたとき。

範囲の外に置いたもの: `currentTime` や `playbackRate` を入力にすること（スクラブ、速度）。`ScrollTimeline` / `ViewTimeline`。1 つの要素から複数の対象を動かすこと。

## 9. 試作の結果（2026-12-06）

§8 の形に、比較のための `trigger`・`no-persist`・`commit` を足した要素を試作した（Core と Shell。ビルドなし）。`@wcstack/state` 4.34.0 の dist と配線し、Chromium 149・Firefox 151・WebKit 26.5 で 82 項目を、happy-dom 20.10.6・20.14.5・21.0.4 で要素の単体の動きを確かめた。

特に断らない限り、3 つのブラウザで同じ結果。「罠」は、黙って壊れる箇所がエンジンを通しても再現したという意味。

### 9.1 §4.1 の 4 つ

| # | 論点 | 確かめたこと |
|---|---|---|
| D-1 | `playState` にイベントが無い | state の値が `running` → `paused` → `running` → `finished` と追従する。state から `duration` を伸ばすと `finished` が `running` に戻る（P7 の場合）。要素の外から `pause()` すると state は `running` のままで、`sync()` で `paused` になる。`pause()` は 1 フレームの間 pending なので（P2）、`paused` と読めてから位置が止まるまでに 1 フレームある |
| D-2 | `reverse()` の後の `play()` | 逆再生の後の `play` は逆向きに進む（WAAPI のまま）。`restart` は順方向に 0 から進み、再生中でも先頭に戻る。実装は `playbackRate` を正に戻す → `currentTime = 0` → `play()` で、`cancel()` を使わないので `canceled` を出さない |
| D-3 | `fill: "forwards"` と `style.*` | 罠は再現する（state が `0.5` を書いても画面は `0.2`）。避ける書き方は §9.3。終了時に `commitStyles()` → `cancel()` する形は採らない: style 属性が `0.2`、state が `1` のまま食い違い、state がその `1` を書き直しても画面は `0.2` のまま。普通に終わった再生の `playState` も `running` → `idle` になり、`finished` を通らない |
| D-4 | 使い回すと見えなくなる | `persist()` すると、後から重ねた側を取り消した後も、再生し直した後も効く。しないと `replaceState` が `removed` になり、再生しても画面に出ない。WebKit ではさらに `finish` が来ないので（P8c）、state の `playState` が `running` のまま止まる |

### 9.2 §4.2 の論点

| # | 論点 | 確かめたこと |
|---|---|---|
| D-5 | 対象の指定 | 3 通りとも対象が動き、`display` が `contents` / `none` / `block` になる。何も指さないセレクタは `errorInfo.code: invalid-argument`。state から `target` を書き換えると、効果が新しい要素へ移る |
| D-6 | 行ごとの再生 | §9.4 |
| D-7 | 描画の後 | 枝を出す書き込みと一緒に emit したコマンドは届かない（罠。エンジンが `[wcs/command-token-unbound]` と言う）。`$renderedCallback` から emit すれば再生される。`autoplay` はコマンドなしで入場を再生し、枝を出し直すたびに再生する。ページの直下（要素が先に接続され、キーフレームが state から後で届く）でも、届いたときに 1 回だけ再生する。`for:` の行に付けると、最初の描画で全行が、行を足すとその行だけが再生する |
| D-8 | reduced-motion | `playState` は `idle` → `finished` で、`running` を通らない。`finished` は `skipped: true` で届く。`reverse` は先頭へ飛ぶ。`iterations: Infinity` は `idle` のままで、失敗にもならない。`reduced-motion="run"` なら再生する |
| D-9 | 失敗、出来事の受け方 | ブラウザが断るキーフレーム（`invalid-argument`）と、終わりの無いアニメーションへの `finish()`（`invalid-state`）が `errorInfo` に入り、例外も `console.error` も無い。`errorInfo` を束ねていない要素の失敗は、診断アドオンが `[wcs/io-error-unobserved] <wcs-animation> … (invalid-argument)` と言う。`eventToken.finished:` と `$on` で出来事が届く |
| D-10 | 切断 | 再生中に `if:` の枝を外すと、state の `playState` は `idle` になり、`canceled` も遅れた `finished` も来ない。出し直すと再生される。再生中の行を消しても何も残らない。再生中の行を並べ替えると、Chromium と Firefox は再生が続き（`moveBefore()`）、WebKit は止まる（行を外して入れ直すため。CSS アニメーションと同じ）。対象はコマンドのたびに解決するので、セレクタで指す場合も `connectedMoveCallback` を定義してよい |

### 9.3 `fill: "forwards"` の書き方

毎フレームの computed style を取り、元の値に戻るフレームを数えた。

1. **`fill` を付けず、`finished` で終値を state に書く**（`$on` で `state.opacity = "0.2"`）。戻るフレームは無い。`finish` はそのフレームの描画より前に届き、state の drain はマイクロタスクなので、同じフレームのうちに style が当たる。
2. **`fill: "forwards"` のまま終値を state に書き、`$renderedCallback` から `cancel` する。** 書き込みが描かれた後に効果を外すので、戻らない。

README は 1 を主に書く。2 は、`<wcs-view-transition>` のあるページで、終値の書き込みが構造の変化（`if:` の切り替え、行の増減）と同じ更新に入るときの書き方として示す。その更新は 1 フレーム後に着地するので、1 は 1 フレーム元の値に戻る。2 は、遷移の更新コールバックの中で「style が当たる → `cancel`」の順に進み、戻らない。どちらの後も、state からの `style.*` はそのまま画面に出る。

### 9.4 行ごとの再生

| 操作 | `restartOn: .stock` | `trigger: .flash`（比較） |
|---|---|---|
| 行を描く | 再生しない | 再生しない |
| 1 行の値を書く | その行だけ再生 | `true` を書いた行だけ再生し、終わると state の値が `false` に戻る |
| 並べ替え | 再生しない | — |
| 行を足す | 再生しない | `true` で足した行は、挿入されてから再生し、`false` に戻る |
| 全行を新しいオブジェクトで入れ直す（取り直し） | `$listKeys` が無いとどの行も再生しない（行が作り直され、最初の値は基準になる）。`$listKeys: { items: "id" }` があれば、値が変わった行だけ再生 | — |

`restartOn` は state に余分なフィールドが要らず、「在庫が変わった行だけ光らせる」がそのまま書ける。取り直しで効かせるには `$listKeys` が要る。エンジンの `[wcs/v5-migration]` の通知によれば、5.0 は id のある行を既定で保つ。

`trigger` は `<wcs-fetch>` と同じ形で、値の変化によらず state のコードが再生を決められる。同じことを `restartOn` で書けるかを、行のカウンタ（`restartOn: .pulse`）で確かめた。

| state のコードがしたいこと | `restartOn: .pulse` での書き方 | 結果 |
|---|---|---|
| 今ある行を再生する | その行のカウンタを増やす | その行だけ再生 |
| 足した行を再生する | 行を足し、描かれてから（`$renderedCallback`）その行のカウンタを増やす | 足した行だけ再生 |
| （罠）足すのと同じ更新でカウンタを上げておく | — | 再生しない。上げた値が最初の値になり、基準になる |

どちらも書けるので、`trigger` は入れない。`trigger` の利点は、足す行に `true` を持たせるだけで済むこと。代わりに、行ごとのフィールドと、要素から state への書き戻しが要る。足した行の再生が入場の演出なら、`autoplay` でも書ける。ただし、最初の描画でも全行が再生する（D-7）。

### 9.5 試作で増えた論点

| # | 分かったこと | 決めたこと |
|---|---|---|
| D-11 | 提案は、コマンド `finish()` / `cancel()` と出力 `finish` / `cancel` を同じ名前にしていた。要素はメソッドとプロパティを同じ名前で持てない | 出力を `finished` / `canceled` にする |
| D-12 | 再生前の `pause()` は、WAAPI では `paused`・位置 0 になり、最初のキーフレームが当たる（P12）。全体に配る「一時停止」が、opacity 0 から始まる未再生の要素を消す | 最初の再生より前の `pause()` は何もしない |
| D-13 | `updateTiming()` は渡したメンバーしか変えないので、`timing` から消したメンバーが残る | 入力（`keyframes` / `timing` / `target`）が変わるたびに、`animation.effect` を新しい `KeyframeEffect` に置き換える。ブラウザが断ったら、前の効果を残して `errorInfo` に置く |
| D-14 | `@wcstack/server` の happy-dom には動く WAAPI がある（§2）。何もしないと、SSR の間に `autoplay` が再生され、`running` がハイドレーションのデータに入る | 文書に `data-wcs-server` があるときは、どのコマンドも何もしない（`<wcs-view-transition>` と同じ判定）。WAAPI の無い happy-dom では、投げずに `supported: false`、コマンドは `errorInfo.code: capability-missing` |

要素では塞げず、README に書かないと黙って効かない箇所:

- **束ねたパスの下への書き込みは届かない**（D-13 の帰結）。`this["pulseTiming.duration"] = 300` は要素に届かず、届くのはオブジェクトの入れ替え（`this.pulseTiming = { ...this.pulseTiming, duration: 300 }`）だけ。束縛がそのパスにあるというエンジンの規則で、アニメーションに限らない。
- **`restartOn` の最初の値は基準になる**（§9.4）。行が作り直される取り直しでは効かない（4.x で `$listKeys` が無いとき）。足すのと同じ更新で上げたカウンタでも再生しない。
- **`<wcs-view-transition>` と、`fill` なしの書き方の組み合わせ**（§9.3）。

これに、§4.1 から残る 2 つが加わる: 外からの操作は `sync()` まで映らない（D-1）。`fill: "forwards"` は `style.*` に勝つ（D-3）。
