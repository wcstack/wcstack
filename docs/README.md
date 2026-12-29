# wcstack docs
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

Design documents, implementation plans, and spec proposals. Per-package `README.md` remains the normative reference for that package's public surface; the documents here cover cross-package contracts and the reasoning behind them.

**日本語版**: [README.ja.md](./README.ja.md)

## Naming convention

| Suffix | Language |
|---|---|
| `<name>.md` | English (canonical) |
| `<name>.ja.md` | 日本語 |

Four rules go with it:

1. **Links stay within a language.** An English document links to `other.md`; the Japanese one links to `other.ja.md`. Never mix, so a reader never falls out of their language mid-chain.
2. **While the migration is unfinished, a link from an English document to a not-yet-translated file is marked `(ja)`** on first mention — repeating it on every inline line-link to the same document would be noise. That is honest about where the reader lands. Drop the marker when the target is translated.
3. **Rename only when the English version is ready.** Moving a Japanese file to `.ja.md` before its `.md` exists breaks every existing reference to `docs/<name>.md` from code, examples, and READMEs.
4. **A reference to a file that no longer exists is a commit permalink.** A relative link 404s and the line numbers cited alongside it stop meaning anything, so point at the last commit that still had the file — `https://github.com/wcstack/wcstack/blob/<full-sha>/<path>#L<n>` — and name the deleting commit on first mention. This is the one place absolute URLs are correct; everything that still exists stays relative. The synth-playground prototype `wcs-synth.js` (deleted in `cbd5598e`, cited at `1e26a2a9`) is the case this rule was written for.

## Document status

The second line of every document says what it is, as an HTML comment. A page on GitHub does not show it; whoever reads the file, an AI above all, does.

| `doc-status` | What it says |
|---|---|
| `current` | Describes today's behavior. A change to the behavior changes the document too |
| `record` | What was decided or measured at its date. Not a statement about today |
| `proposal` | Not built, or not decided |
| `superseded` | Replaced or rejected; kept for the reasons |

Documents do not move to an archive: sources, tests and READMEs name them by path in more than 2,000 places. When one is overtaken, change its status. `node scripts/doc-status.mjs` checks the lines, and that what a `current` document names still exists; `--index` lists the documents by status.

## Migration status

`.md` files not listed below are still Japanese; they are translated on demand, priority given to whatever code or a README points at.

**Translated**

| Doc | 日本語 |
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
| [device-apis.md](./device-apis.md) | [device-apis.ja.md](./device-apis.ja.md) |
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

That is the whole priority set — every document code, an example, or a README points at. What remains untranslated is the internal design notes and implementation plans (`*-tag-design.md`, `*-impl-plan.md`, `state-*.md`, `io-node-*.md`, `architecture-hardening/01`-`08`, `11`), translated on demand as they are touched.

**Staying Japanese — internal strategy and council records**

These are internal working documents, not part of the published surface, so they keep a Japanese `.md` and get no English counterpart:

- `go-to-market-2026-08.md`, `go-to-market-2026-08-council.md`, `go-to-market-2026-08-synthesis-review.md`
- `project-strategy-2026-07.md`
- `state-redesign-council.md`
- `v4-direction-2026-10.md` — the 4.x direction: no silent failure across the seams (adopted 2026-10-17)
- `v5-direction-2026-11.md` — the 5.x direction: design the traps out by default (adopted 2026-11-28)
