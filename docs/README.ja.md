# wcstack docs
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

設計ドキュメント・実装計画・仕様提案。各パッケージの公開面については当該パッケージの `README.md` が正本であり、ここに置くのはパッケージを横断する契約とその判断理由。

**English**: [README.md](./README.md)

## 命名規約

| 接尾辞 | 言語 |
|---|---|
| `<name>.md` | 英語（正本） |
| `<name>.ja.md` | 日本語 |

付随するルールが 4 つある:

1. **リンクは言語内で閉じる。** 英語ドキュメントは `other.md` を、日本語は `other.ja.md` を指す。混ぜない — 読んでいる途中で言語から落ちないようにするため。
2. **移行が終わるまで、英語ドキュメントから未翻訳ファイルへのリンクには初出で `(ja)` を付す。** 同じ文書への行リンクを繰り返すたびに付けるのはノイズなので初出のみ。読者がどこに着地するかを正直に示すためであり、翻訳が済んだら外す。
3. **英語版ができてからリネームする。** `.md` が存在しない状態で日本語ファイルを `.ja.md` に動かすと、コード・examples・README から `docs/<name>.md` への既存参照が全部切れる。
4. **消えたファイルへの参照は commit permalink にする。** 相対リンクは 404 になり、併記した行番号も意味を失う。ファイルが最後に存在した commit を指し（`https://github.com/wcstack/wcstack/blob/<full-sha>/<path>#L<n>`）、どの commit で削除されたかを初出で書く。絶対 URL が正しいのはここだけで、現存するものへのリンクは相対のまま。出どころは synth-playground の原型 `wcs-synth.js`（`cbd5598e` で削除・`1e26a2a9` を参照）。

## 文書の状態

どの文書も、2 行目の HTML コメントで自分が何かを示す。GitHub の表示には出ないが、ファイルを読む側（とくに AI）には見える。

| `doc-status` | 意味 |
|---|---|
| `current` | 今日の挙動を述べる。挙動を変えたら文書も変える |
| `record` | その日付の時点で決めたこと、測ったこと。今日についての主張ではない |
| `proposal` | まだ作っていない、または決まっていない |
| `superseded` | 置き換えられたか、採らなかった。理由のために残す |

アーカイブへは移さない。ソース・テスト・README が 2,000 か所以上でパスを名指ししているからである。古くなったら状態を変える。`node scripts/doc-status.mjs` が、この行と、`current` の文書が指すファイルがまだあるかを調べる。`--index` は状態ごとの一覧を出す。

## 移行状況

下の表に無い `.md` はまだ日本語。コードや README が指しているものを優先して、必要になった順に翻訳する。

**翻訳済み**

| 英語 | 日本語 |
|---|---|
| [csp.md](./csp.md) | [csp.ja.md](./csp.ja.md) |
| [sri.md](./sri.md) | [sri.ja.md](./sri.ja.md) |
| [SECURITY.md](./SECURITY.md) | [SECURITY.ja.md](./SECURITY.ja.md) |
| [framework-adapter-integration.md](./framework-adapter-integration.md) | [framework-adapter-integration.ja.md](./framework-adapter-integration.ja.md) |
| [async-execution-model.md](./async-execution-model.md) | [async-execution-model.ja.md](./async-execution-model.ja.md) |
| [async-io-node-guidelines.md](./async-io-node-guidelines.md) | [async-io-node-guidelines.ja.md](./async-io-node-guidelines.ja.md) |
| [timing-and-firing-contract.md](./timing-and-firing-contract.md) | [timing-and-firing-contract.ja.md](./timing-and-firing-contract.ja.md) |
| [io-node-pattern-testing-plan.md](./io-node-pattern-testing-plan.md) | [io-node-pattern-testing-plan.ja.md](./io-node-pattern-testing-plan.ja.md) |
| [a11y-sr-testing.md](./a11y-sr-testing.md) | [a11y-sr-testing.ja.md](./a11y-sr-testing.ja.md) |
| [devtools-hook-protocol.md](./devtools-hook-protocol.md) | [devtools-hook-protocol.ja.md](./devtools-hook-protocol.ja.md) |
| [custom-state-reflection-design.md](./custom-state-reflection-design.md) | [custom-state-reflection-design.ja.md](./custom-state-reflection-design.ja.md) |
| [signals-definition-timing.md](./signals-definition-timing.md) | [signals-definition-timing.ja.md](./signals-definition-timing.ja.md) |
| [signals-state-design.md](./signals-state-design.md) | [signals-state-design.ja.md](./signals-state-design.ja.md) |
| [state-binding-init-races.md](./state-binding-init-races.md) | [state-binding-init-races.ja.md](./state-binding-init-races.ja.md) |
| [state-bundle-size-analysis.md](./state-bundle-size-analysis.md) | [state-bundle-size-analysis.ja.md](./state-bundle-size-analysis.ja.md) |
| [typescript.md](./typescript.md) | [typescript.ja.md](./typescript.ja.md) |
| [typescript-content-mapper.md](./typescript-content-mapper.md) | [typescript-content-mapper.ja.md](./typescript-content-mapper.ja.md) |
| [scoped-custom-element-registries.md](./scoped-custom-element-registries.md) | [scoped-custom-element-registries.ja.md](./scoped-custom-element-registries.ja.md) |
| [screen-orientation-tag-design.md](./screen-orientation-tag-design.md) | [screen-orientation-tag-design.ja.md](./screen-orientation-tag-design.ja.md) |
| [audio-impl-plan.md](./audio-impl-plan.md) | [audio-impl-plan.ja.md](./audio-impl-plan.ja.md) |
| [view-transition-design.md](./view-transition-design.md) | [view-transition-design.ja.md](./view-transition-design.ja.md) |
| [router-outlet-placement.md](./router-outlet-placement.md) | [router-outlet-placement.ja.md](./router-outlet-placement.ja.md) |
| [seam-apps.md](./seam-apps.md) | [seam-apps.ja.md](./seam-apps.ja.md) |
| [long-lived-pages.md](./long-lived-pages.md) | [long-lived-pages.ja.md](./long-lived-pages.ja.md) |
| [server-frameworks.md](./server-frameworks.md) | [server-frameworks.ja.md](./server-frameworks.ja.md) |
| [server-frameworks/hono.md](./server-frameworks/hono.md) | [hono.ja.md](./server-frameworks/hono.ja.md) |
| [server-frameworks/django.md](./server-frameworks/django.md) | [django.ja.md](./server-frameworks/django.ja.md) |
| [server-frameworks/rails.md](./server-frameworks/rails.md) | [rails.ja.md](./server-frameworks/rails.ja.md) |
| [server-frameworks/laravel.md](./server-frameworks/laravel.md) | [laravel.ja.md](./server-frameworks/laravel.ja.md) |
| [server-frameworks/laravel-go.md](./server-frameworks/laravel-go.md) | [laravel-go.ja.md](./server-frameworks/laravel-go.ja.md) |
| [server-frameworks/laravel-rust.md](./server-frameworks/laravel-rust.md) | [laravel-rust.ja.md](./server-frameworks/laravel-rust.ja.md) |
| [islands.md](./islands.md) | [islands.ja.md](./islands.ja.md) |
| [forms.md](./forms.md) | [forms.ja.md](./forms.ja.md) |
| [long-lists.md](./long-lists.md) | [long-lists.ja.md](./long-lists.ja.md) |
| [mistake-catalogue.md](./mistake-catalogue.md) | [mistake-catalogue.ja.md](./mistake-catalogue.ja.md) |
| [architecture-hardening/README.md](./architecture-hardening/README.md) | [README.ja.md](./architecture-hardening/README.ja.md) |
| [architecture-hardening/09-remediation-design.md](./architecture-hardening/09-remediation-design.md) | [09…ja.md](./architecture-hardening/09-remediation-design.ja.md) |
| [architecture-hardening/10-defaulting-rollout-status.md](./architecture-hardening/10-defaulting-rollout-status.md) | [10…ja.md](./architecture-hardening/10-defaulting-rollout-status.ja.md) |
| [architecture-hardening/12-wc-bindable-observable-inventory.md](./architecture-hardening/12-wc-bindable-observable-inventory.md) | [12…ja.md](./architecture-hardening/12-wc-bindable-observable-inventory.ja.md) |
| [architecture-hardening/13-framework-adapter-binding-constraints.md](./architecture-hardening/13-framework-adapter-binding-constraints.md) | [13…ja.md](./architecture-hardening/13-framework-adapter-binding-constraints.ja.md) |
| [architecture-hardening/14-handle-graph-wiring.md](./architecture-hardening/14-handle-graph-wiring.md) | [14…ja.md](./architecture-hardening/14-handle-graph-wiring.ja.md) |
| [architecture-hardening/15-state-component-mechanism-consistency.md](./architecture-hardening/15-state-component-mechanism-consistency.md) | [15…ja.md](./architecture-hardening/15-state-component-mechanism-consistency.ja.md) |
| [migration-v2.md](./migration-v2.md) | [migration-v2.ja.md](./migration-v2.ja.md) |
| [migration-v3.md](./migration-v3.md) | [migration-v3.ja.md](./migration-v3.ja.md) |
| [migration-v4.md](./migration-v4.md) | [migration-v4.ja.md](./migration-v4.ja.md) |
| [migration-v5.md](./migration-v5.md) | [migration-v5.ja.md](./migration-v5.ja.md) |
| [upgrading-4x.md](./upgrading-4x.md) | [upgrading-4x.ja.md](./upgrading-4x.ja.md) |
| [state-next-major-audit.md](./state-next-major-audit.md) | [state-next-major-audit.ja.md](./state-next-major-audit.ja.md) |
| [state-next-major-requirements.md](./state-next-major-requirements.md) | [state-next-major-requirements.ja.md](./state-next-major-requirements.ja.md) |
| [state-next-major-tech-survey.md](./state-next-major-tech-survey.md) | [state-next-major-tech-survey.ja.md](./state-next-major-tech-survey.ja.md) |
| [state-next-major-wiring-design.md](./state-next-major-wiring-design.md) | [state-next-major-wiring-design.ja.md](./state-next-major-wiring-design.ja.md) |
| [state-next-major-runtime-design.md](./state-next-major-runtime-design.md) | [state-next-major-runtime-design.ja.md](./state-next-major-runtime-design.ja.md) |
| [formal-methods-study.md](./formal-methods-study.md) | [formal-methods-study.ja.md](./formal-methods-study.ja.md) |
| [script-write-checks.md](./script-write-checks.md) | [script-write-checks.ja.md](./script-write-checks.ja.md) |
| [signals-performance-study.md](./signals-performance-study.md) | [signals-performance-study.ja.md](./signals-performance-study.ja.md) |
| [verification-practices-study.md](./verification-practices-study.md) | [verification-practices-study.ja.md](./verification-practices-study.ja.md) |
| [es20xx-adoption-study.md](./es20xx-adoption-study.md) | [es20xx-adoption-study.ja.md](./es20xx-adoption-study.ja.md) |
| [rails-integration-study.md](./rails-integration-study.md) | [rails-integration-study.ja.md](./rails-integration-study.ja.md) |
| [server-languages-study.md](./server-languages-study.md) | [server-languages-study.ja.md](./server-languages-study.ja.md) |
| [server-markup-format.md](./server-markup-format.md) | [server-markup-format.ja.md](./server-markup-format.ja.md) |

ここまでで優先分（コード・examples・README が参照している文書）は全て完了。残る未翻訳は内部の設計メモと実装計画（`*-tag-design.md` / `*-impl-plan.md` / `state-*.md` / `io-node-*.md` / `architecture-hardening/01`〜`08`・`11`）で、触るときに合わせて翻訳する。

**日本語のまま — 内部戦略・評議会記録**

公開面ではない内部作業文書なので、日本語の `.md` を維持し英語版は作らない:

- `go-to-market-2026-08.md`, `go-to-market-2026-08-council.md`, `go-to-market-2026-08-synthesis-review.md`
- `project-strategy-2026-07.md`
- `state-redesign-council.md`
- `v4-direction-2026-10.md` — 4.x の指針: 継ぎ目で黙って壊れない（2026-10-17 採択）
- `v5-direction-2026-11.md` — 5.x の指針: 罠を既定で消す（2026-11-28 採択）
