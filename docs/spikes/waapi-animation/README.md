# Web Animations API の実験（2026-11-21、2026-12-06）
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

[animation-tag-design.md](../../animation-tag-design.md) §3 の実験の記録。`<wcs-animation>` の提案（見送り）が前提にした WAAPI の挙動と、state との継ぎ目で黙って壊れる箇所を、本物のブラウザで確かめた。結果の読み方と設計への含意は設計メモに書いた。ここには**再現に要るものだけ**を置く。`@wcstack/state` と配線した要素の試作（設計メモ §9）は [../wcs-animation-prototype/](../wcs-animation-prototype/README.md) にある。

## 走らせ方

`e2e/` で `npm ci` と `npx playwright install` を済ませてから、リポジトリのルートで:

```bash
node docs/spikes/waapi-animation/probe.mjs                   # P1〜P16
node docs/spikes/waapi-animation/probe-removed.mjs           # P8b（自動削除の後の再生が画面に効くか）
node docs/spikes/waapi-animation/probe-removed-finish.mjs    # P8c（自動削除の後の再生で finish が来るか）
```

第 1 引数で e2e のディレクトリ（既定は `e2e/`。`@playwright/test` をそこから読む）、第 2 引数で `chromium` / `firefox` / `webkit` の 1 つに絞れる。どのスクリプトも `page.setContent()` に置いた `<div>` 1 つに `new Animation(new KeyframeEffect(...))` を作って確かめる。待ち時間は実時間（数十〜数百 ms）。

## 環境

- Playwright 1.61.1、Chromium 149.0.7827.55、Firefox 151.0、WebKit 26.5（Windows 11）
- WebKit は 2026-11-21 には起動せず（`browserType.launch: spawn UNKNOWN`）、2026-12-06 に 3 つのスクリプトを走らせた。Windows 上の Playwright のビルドで、Safari の実機ではない

## 出力

`probe.mjs` と `probe-removed.mjs` は 3 つのブラウザで同じ（P3 と P14 の時刻の値を除く）。Chromium のものを載せる。`probe-removed-finish.mjs` は WebKit だけ違うので、3 つとも載せる。

`probe.mjs`:

```
P1_onProps                     ["onfinish","oncancel","onremove"]
P2_idleBefore                  "idle"
P2_afterPlay                   {"playState":"running","pending":true}
P2_afterReady                  {"playState":"running","pending":false}
P2_afterPause                  {"playState":"paused","pending":true}
P2_eventsAfterPlayPause        []
P2_eventsAfterCancel           ["cancel"]
P3_playAfterReverse            {"rateAfterReverse":-1,"playbackRate":-1,"currentTime":103}
P4_reverseInfiniteIdle         "InvalidStateError"
P5_finishInfinite              "InvalidStateError"
P6_inlineAfterFill             {"inline":"1","computed":"0.2","playState":"finished"}
P7_updateTimingOnFinished      {"before":"finished","after":"running","events":[]}
P8_autoRemove                  {"events":["a:remove"],"aPlayState":"finished","aReplaceState":"removed"}
P8_afterReplay                 {"aPlayState":"running","aReplaceState":"removed"}
P9_detachedTarget              {"playStateWhileDetached":"running","finishFired":true,"finalPlayState":"finished"}
P10_proxyKeyframes             2
P11_defaultTimelineIsDocument  true
P12_pauseIdle                  {"playState":"paused","currentTime":0,"computedOpacity":"0"}
P13_cancelIdleEvents           0
P14_playWhileRunning           {"before":117,"after":117}
P15_badOffsets                 "TypeError"
P15_negativeDuration           "TypeError"
P16_finishSync                 {"playStateRightAfterFinish":"finished","eventFiredSynchronously":false}
P16_finishEventLater           {"stateAtEvent":"finished"}
```

`probe-removed.mjs`（`applied` は、再生し直した a を 25 % で止めたときに不透明度が 0.8 になったか — 効いていなければ 1）:

```
noPersist    {"aReplaceStateAfterB":"removed","aPlayState":"paused","aReplaceState":"removed","computedOpacity":"1","applied":false}
withPersist  {"aReplaceStateAfterB":"persisted","aPlayState":"paused","aReplaceState":"persisted","computedOpacity":"0.8","applied":true}
```

`probe-removed-finish.mjs`（a を自動削除させた後、先頭から再生し直して 400 ms 待つ。`eventsOfReplay` はその間に a が出したイベント、`computedOpacity` は a が効いていれば 0.3）:

```
=== chromium 149.0.7827.55
noPersist    {"aReplaceStateAfterB":"removed","aPlayStateAfterReplay":"finished","eventsOfReplay":["finish"],"computedOpacity":"1"}
withPersist  {"aReplaceStateAfterB":"persisted","aPlayStateAfterReplay":"finished","eventsOfReplay":["finish"],"computedOpacity":"0.3"}
=== firefox 151.0
noPersist    {"aReplaceStateAfterB":"removed","aPlayStateAfterReplay":"finished","eventsOfReplay":["finish"],"computedOpacity":"1"}
withPersist  {"aReplaceStateAfterB":"persisted","aPlayStateAfterReplay":"finished","eventsOfReplay":["finish"],"computedOpacity":"0.3"}
=== webkit 26.5
noPersist    {"aReplaceStateAfterB":"removed","aPlayStateAfterReplay":"finished","eventsOfReplay":[],"computedOpacity":"1"}
withPersist  {"aReplaceStateAfterB":"persisted","aPlayStateAfterReplay":"finished","eventsOfReplay":["finish"],"computedOpacity":"0.3"}
```

P3 の `currentTime` は、120 ms のアニメーションで `play()` から 20 ms 後の値。終点の 120 から減っているので逆向きに進んでいる。P3 と P14 の値は回ごと、ブラウザごとに変わる（P14 は前後が同じであることを見る）。
