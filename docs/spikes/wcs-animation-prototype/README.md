# `<wcs-animation>` の試作（2026-12-06）
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

Web Animations の `Animation` を 1 つ持つ要素 `<wcs-animation>` を試作し、`@wcstack/state`（このリポジトリの `packages/state/dist`。試作のときは 4.34.0）と配線して、[設計メモ](../../animation-tag-design.md)（見送り、2026-11-21）が残した論点を実ブラウザで確かめた。パッケージではない。ビルドも型もカバレッジも無い。

- **元の論点**: 設計メモ §4.1（黙って壊れる 4 つ）、§4.2（そのほか 7 つ）、試作の前の §8（作るときの直し 10 項目）
- **状態**（2026-12-06）: Chromium 149 / Firefox 151 / WebKit 26.5 で 82 項目がすべて通る。happy-dom 20.10.6 / 20.14.5 / 21.0.4 での確認も通る。
- **位置づけ**: 試作が選んだ形（D-1〜D-14）は、2026-12-06 に設計メモの §8（作るときの形）と §9（試作の結果）に入った。設計メモの形との違いは `trigger` だけで、設計メモは入れないと決めた（ここには比較のために残してある）。見送りの判断は変わっていない。理由のうち、方針（§7-1）と需要（§7-2）はこの試作では変わらない。変わるのは「沈黙」（§7-3）と「費用」（§7-4）の見積もり（[後述](#設計メモの見積もりがどう変わるか)）。

## 動かし方

このディレクトリで:

```sh
npm run serve          # http://127.0.0.1:8791/  （index.html から各ページへ）
npm test               # 実ブラウザ 3 つ + happy-dom
npm run test:browsers  # node test/browsers.test.mjs [--browser=chromium|firefox|webkit] [--e2e=<e2e のディレクトリ>]
npm run test:headless  # node test/headless.test.mjs [--packages=<packages のディレクトリ>]
```

ここでインストールするものはない。`npm run serve` は何も要らない: `@wcstack/state` と `@wcstack/view-transition` は、コミット済みの dist を `/vendor/<パッケージ>/` で配る。検証は、リポジトリの中のものを借りる。

- 実ブラウザ: `e2e/` で `npm ci` と `npx playwright install` を済ませておく（`@playwright/test` をそこから読む）。
- happy-dom: `packages/fullscreen`・`packages/state`・`packages/server` で `npm ci` を済ませておく。この 3 つに入る happy-dom の版が違う（2026-12-06 は 20.10.6 / 20.14.5 / 21.0.4）。見つけた版は出力の見出しに出る。

`--e2e` と `--packages` は、別のチェックアウトのものを使うときに渡す。

## 構成

| ファイル | 役割 |
|---|---|
| `public/wcs-animation.js` | 試作の要素。Core（`AnimationCore`: 解決済みの要素を受け取り、`document` に触れない）と Shell（`WcsAnimation`）。決定には `[D-n]` の印を付けてある |
| `public/basic.html` | コマンド、`playState`、出来事、入力の変更、失敗 |
| `public/targets.html` | 対象の 3 通りの解決、何も指さないセレクタ、state からの付け替え |
| `public/fill.html` / `fill-vt.html` | `fill: "forwards"` と `style.*`。後者は `<wcs-view-transition>` のあるページ |
| `public/replace.html` | 同じ対象・同じプロパティに重ねたときの自動削除 |
| `public/rows.html` | `for:` の行ごとの再生（`?keys` で `$listKeys` を付ける） |
| `public/rows-counter.html` | `trigger` を使わずに、state が決めて行を再生する（行のカウンタ、`for:` の中の `autoplay`） |
| `public/branch.html` | `if:` の中の入場、`autoplay`、切断 |
| `test/browsers.test.mjs` | 実ブラウザの検証。項目名の先頭が決定の番号 |
| `test/headless.test.mjs` | happy-dom の 3 つの版での検証 |
| `server.mjs` | 静的サーバ |

wcstack を使わない素の WAAPI の実験（設計メモ §3 の P1〜P16、P8b、P8c）は [../waapi-animation/](../waapi-animation/README.md) にある。

## 試作した形

```html
<wcs-animation data-wcs="
    keyframes: pulseFrames; timing: pulseTiming;
    command.restart: $command.playPulse;
    playState: pulsePlayState; errorInfo: pulseError;
    eventToken.finished: pulseFinished">
  <div id="card">カード</div>
</wcs-animation>
```

| 種別 | 名前 | 中身 |
|---|---|---|
| input | `keyframes` / `timing` | `new KeyframeEffect(target, keyframes, timing)` にそのまま渡す |
| input（属性） | `target` | 省略 = 最初の子要素（`display: contents`）、セレクタ（`display: none`）、`self`。コマンドのたびに解決する |
| input（属性） | `reducedMotion`（`reduced-motion`） | `skip`（既定）/ `run` |
| input | `restartOn` | 束ねた値が変わったら先頭から再生する。最初の値は基準で、再生しない |
| input + property | `trigger`（比較用。採らない） | state が `true` を書くと先頭から再生し、その再生が終わると要素が `false` に戻す（`<wcs-fetch>` と同じ形） |
| 属性 | `autoplay` | 接続されていてキーフレームがあるとき、1 回再生する |
| command | `play` / `pause` / `reverse` / `restart` / `finish` / `cancel` / `sync` | すべて同期。投げない |
| property（state） | `playState` | `idle` / `running` / `paused` / `finished` |
| property（event） | `finished` | `{ direction: "normal" \| "reverse", skipped: boolean }` |
| property（event） | `canceled` | `{}` |
| property（state） | `error` / `errorInfo` / `supported` | `errorInfo.code` は `invalid-argument` / `invalid-state` / `capability-missing` |

`trigger` と、属性 `no-persist`・`commit` は、決定の比較のためだけに付けたもの（D-6、D-4、D-3）。設計メモ §8 の形には入らない。

## 論点と結果

「罠」は、黙って壊れる箇所がエンジンを通しても再現したという意味。特に断らない限り、3 ブラウザで同じ結果。

### 設計メモ §4.1 — 黙って壊れる 4 つ

| # | 論点 | 試作の決定 | 確かめたこと |
|---|---|---|---|
| D-1 | `playState` の変化を知らせるイベントが無い | コマンドの後、`finish` / `cancel` / `remove` の後、入力を変えた後に読み直す。外からの操作のために `sync()` コマンドを置く | state の値が `running` → `paused` → `running` → `finished` と追従する。state から `duration` を伸ばすと `finished` が `running` に戻る（P7 の場合）。要素の外から `pause()` すると state は `running` のままで、`sync()` で `paused` になる |
| D-2 | `reverse()` の後の `play()` が逆向き | `play` / `reverse` は WAAPI の意味のまま。`restart()` は向きと位置によらず「先頭から順方向」。実装は `playbackRate` を正に戻す → `currentTime = 0` → `play()`（`cancel()` を使わないので `cancel` が出ない） | 逆再生の後の `play` は逆向きに進む。`restart` は順方向に 0 から進み、再生中でも先頭に戻り、`canceled` を出さない |
| D-3 | `fill: "forwards"` が `style.*` に勝つ | `commitStyles()` は使わない。README で次の 2 つの書き方を示す（下の「D-3 の書き方」） | 罠は再現する（state が `0.5` を書いても画面は `0.2`）。書き方 1 と 2 は下のとおり。`commit`（終了時に `commitStyles()` → `cancel()`）は、style 属性が `0.2`、state が `1` のまま食い違い、state がその `1` を書き直しても画面は `0.2` のまま。普通に終わった再生の `playState` も `running` → `idle` になり、`finished` を通らない |
| D-4 | 使い回すと、再生しても見えなくなる | 作るときに `persist()` する | `persist()` すると、後から重ねた側を取り消した後も、再生し直した後も効く。しないと `replaceState` が `removed` になり、再生しても画面に出ない。さらに **WebKit は、削除されたアニメーションの再生に `finish` を出さない**（Chromium と Firefox は出す）ので、state の `playState` が `running` のまま止まる |

**D-3 の書き方。** 毎フレームの computed style を取って、元の値に戻るフレームがあるかを数えた。

1. **`fill` を付けず、`finished` で終値を state に書く**（`$on` で `state.opacity = "0.2"`）。戻るフレームは無い。`finish` はそのフレームの描画より前に届き、state の drain はマイクロタスクなので、同じフレームのうちに style が当たる。
2. **`fill: "forwards"` のまま終値を state に書き、`$renderedCallback` から `cancel` する。** 書き込みが描かれた後に効果を外すので、やはり戻らない。

違いが出るのは `<wcs-view-transition>` のあるページで、終値の書き込みが構造の変化（`if:` の切り替え、行の増減）と同じ更新に入ったとき。その更新は 1 フレーム後に着地するので、書き方 1 は 1 フレーム元の値に戻る。書き方 2 は、遷移の更新コールバックの中で「style が当たる → `cancel`」の順に進み、戻らない。どちらの後も、state からの `style.*` はそのまま画面に出る。

### 設計メモ §4.2 — そのほかの論点

| # | 論点 | 試作の決定 | 確かめたこと |
|---|---|---|---|
| D-5 | 対象の指定 | `for` をやめて `target`。既存 6 タグと同じ 3 通りの解決 | 3 通りとも対象が動き、`display` が `contents` / `none` / `block` になる。何も指さないセレクタは `errorInfo.code: invalid-argument` |
| D-6 | 行ごとの再生 | `restartOn`（値が変わったら）と `trigger`（state が立てる）の 2 つを試した。採るのは `restartOn` だけ | 下の「D-6 の結果」 |
| D-7 | 描画の後 | `autoplay` 属性を足す。コマンドで再生するなら `$renderedCallback` から emit する | 枝を出す書き込みと一緒に emit したコマンドは届かない（エンジンが `[wcs/command-token-unbound]` と言う）。`$renderedCallback` からなら再生される。`autoplay` はコマンドなしで入場を再生し、枝を出し直すたびに再生する。ページの直下（要素が先に接続され、キーフレームが state から後で届く）でも 1 回だけ再生する。`for:` の行に付けると、最初の描画で全行が、行を足すとその行だけが再生する |
| D-8 | reduced-motion | 既定はスキップ（`finish()`）。終わりの無いアニメーションは始めない。`reduced-motion="run"` で従来どおり | `playState` は `idle` → `finished` で `running` を通らない。`finished` は `skipped: true` で届く。`reverse` は先頭へ飛ぶ。`iterations: Infinity` は `idle` のままで、失敗にもならない |
| D-9 | 失敗、出来事の受け方 | 投げずに `error` / `errorInfo` に置く。次に成功したコマンドか入力で消す。`finished` / `canceled` は `semantics: "event"` | ブラウザが断るキーフレーム（`invalid-argument`）、終わりの無いアニメーションへの `finish()`（`invalid-state`）がどちらも `errorInfo` に入り、例外も `console.error` も無い。`errorInfo` を束ねていない要素の失敗は、診断アドオンが `[wcs/io-error-unobserved] <wcs-animation> … (invalid-argument)` と言う。`eventToken.finished:` と `$on` で出来事が届く |
| D-10 | 切断 | `cancel()` して、`playState: "idle"` を出す。`canceled` は出さない。`connectedMoveCallback` を定義する | 再生中に `if:` の枝を外すと、state の `playState` は `idle` になり、`canceled` も遅れた `finished` も来ない。出し直すと再生される。`trigger` を立てた行や再生中の行を消しても、何も残らない。再生中の行を並べ替えると、Chromium と Firefox は再生が続き（`moveBefore()`）、**WebKit は止まる**（行を外して入れ直すため。CSS アニメーションと同じ扱い） |

**D-6 の結果。**

| 操作 | `restartOn: .stock` | `trigger: .flash` |
|---|---|---|
| 行を描く | 再生しない | 再生しない |
| 1 行の値を書く | その行だけ再生 | `true` を書いた行だけ再生し、終わると state の値が `false` に戻る |
| 並べ替え | 再生しない | — |
| 行を足す | 再生しない | `true` で足した行は、挿入されてから再生し、`false` に戻る |
| 全行を新しいオブジェクトで入れ直す（取り直し） | `$listKeys` が無いと**どの行も再生しない**（行が作り直され、最初の値は基準になる）。`$listKeys: { items: "id" }` があれば、値が変わった行だけ再生 | — |

`restartOn` は state に余分なフィールドが要らず、設計メモの例（在庫が変わった行だけ光らせる）がそのまま書ける。取り直しで効かせるには `$listKeys` が要る。エンジンの `[wcs/v5-migration]` の通知によれば、5.0 は id のある行を既定で保つ。`trigger` は行ごとにフィールドが要るが、値の変化によらず state のコードが決められる。

**`trigger` なしで書けるか**（`rows-counter.html`）。行のカウンタを `restartOn: .pulse` に束ねた。

| state のコードがしたいこと | 書き方 | 結果 |
|---|---|---|
| 今ある行を再生する | その行のカウンタを増やす | その行だけ再生 |
| 足した行を再生する | 行を足し、描かれてから（`$renderedCallback`）その行のカウンタを増やす | 足した行だけ再生 |
| （罠）足すのと同じ更新でカウンタを上げておく | — | 再生しない。上げた値が最初の値になり、基準になる |

どちらも書けるので、設計メモは `trigger` を入れないと決めた。`trigger` の利点は、足す行に `true` を持たせるだけで済むこと。`$renderedCallback` が受け取る `paths` は、行を足したとき `items.*.id` のような行の中のパスで、`items` そのものは入らない。試作のページは `paths` を見ずに、覚えておいた id で行を探している。

### 試作で増えた決定

| # | 分かったこと | 試作の決定 |
|---|---|---|
| D-11 | 提案はコマンド `finish()` / `cancel()` と、出力 `finish` / `cancel` を同じ名前にしていた。要素はメソッドとプロパティを同じ名前で持てない | 出力を `finished` / `canceled` にする |
| D-12 | 再生前の `pause()` は、WAAPI では `paused`・位置 0 になり、最初のキーフレームが当たる（P12）。全体に配る「一時停止」が、opacity 0 から始まる未再生の要素を消す | 最初の再生より前の `pause()` は何もしない（ここだけ WAAPI の意味から外す） |
| D-13 | 入力の変更の当て方。`updateTiming()` は渡したメンバーしか変えないので、`timing` から消したメンバーが残る | 入力（`keyframes` / `timing` / `target`）が変わるたびに `animation.effect` を新しい `KeyframeEffect` に置き換える。ブラウザが断ったら前の効果を残して `errorInfo` に置く |
| D-14 | happy-dom 20.14.5 と 21.0.4 には動く WAAPI がある（設計メモは 20.10.6 を見て「無い」としていた。間の版は確かめていない）。`@wcstack/server` は 21 を使うので、何もしないと SSR 中に `autoplay` が再生され、`running` がハイドレーションのデータに入る | 文書に `data-wcs-server` があるときは、どのコマンドも何もしない（`<wcs-view-transition>` と同じ判定） |

D-13 の帰結として、**束ねたパスの下への書き込み（`this["pulseTiming.duration"] = 300`）は要素に届かない**。届くのはオブジェクトの入れ替え（`this.pulseTiming = { ...this.pulseTiming, duration: 300 }`）だけ。これは束縛がそのパスにあるというエンジンの規則で、アニメーションに限らないが、README に書かないと黙って効かない。

そのほか:

- `pause()` は 1 フレームの間 pending（P2）。`playState` はすぐ `paused` と読めるが、位置が止まるのは次のフレーム。
- `connectedMoveCallback` は、対象をコマンドのたびに解決するので、セレクタで指す場合も含めて定義してよい（[ガイドライン](../../async-io-node-guidelines.ja.md) §4.1.2 は、居場所を見るノードには定義しないとしている）。

### WebKit での再確認

設計メモの実験（P1〜P16、P8b）を WebKit 26.5 で走らせた。時刻の値（P3、P14）を除き、Chromium / Firefox と一致する。違いが出たのは、今回足した実験（P8c、`probe-removed-finish.mjs`）の 1 点だけ: `persist()` していないアニメーションが自動削除された後、再生し直しても、WebKit は `finish` を出さない（Chromium と Firefox は出す）。`persist()` したものは 3 つとも `finish` を出し、画面にも効く。出力は [../waapi-animation/README.md](../waapi-animation/README.md) にある。なお、ここでの WebKit は Windows 上の Playwright のビルドで、Safari そのものではない。

## 設計メモの見積もりがどう変わるか

- **§7-3「沈黙」**: §4.1 の 4 つのうち、D-2 と D-4 は要素の中で塞げる。D-1 は、要素を通した操作については塞げ、外からの操作だけが残る（`sync()`）。D-3 は塞げず、書き方で避ける。試作で 3 つ増えた: パスの下への書き込みが届かない（D-13）、`restartOn` の最初の値は基準になる（D-6。4.x で `$listKeys` が無いときの取り直しと、足すのと同じ更新で上げたカウンタ）、view-transition と書き方 1 の組み合わせ（D-3）。どれも README に書く対象で、要素では塞げない。
- **§7-4「費用」**: 単体テストに偽の WAAPI は要らない。happy-dom 20.14.5 と 21.0.4 の上で、試作の要素はコマンド・出来事・時間による終了まで動いた。`packages/fullscreen` に入っているのは 20.10.6 で、WAAPI が無い。新しいパッケージは、WAAPI のある版を入れる必要がある。SSR の扱いは 1 行で済む（D-14）。
- **§7-1 方針、§7-2 需要**: 変わらない。

## 残っているもの

- **決めたこと**（2026-12-06、設計メモ §8）: 行ごとの入力は `restartOn` だけで、`trigger` は入れない。`autoplay` と `sync()` は入れる。最初の再生より前の `pause()` は何もしない（D-12）。`fill` は書き方 1 を README の主にし、書き方 2 は view-transition と構造の変化が重なるときの書き方として示す。
- **確かめていないこと**: Safari の実機とモバイル。Shadow DOM の中の対象。bfcache からの復帰と、タブが隠れている間。`for:` の行を 1 つの位置への書き込み（`this["items.0"] = obj`）で置き換えたとき。
- **範囲の外**: `currentTime` や `playbackRate` を入力にすること（スクラブ、速度）。`ScrollTimeline` / `ViewTimeline`。1 つの要素から複数の対象を動かすこと。
- **試作が省いたもの**: `upgradeProperties`、`undefined` / `null` の入力の規約（`reflectAttribute`）、`:state()` への反映、`connectedCallbackPromise`、TypeScript、カバレッジ。パッケージにするときは [ガイドライン](../../async-io-node-guidelines.ja.md) のとおりに足す。
