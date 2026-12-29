# `wcstack.manifest.json` — sidecar schema and resolution rules
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- **Status**: Normative for the Phase 5a static-contract subsystem (`docs/architecture-hardening/09-remediation-design.ja.md` §7 / §7.1 / §11 decision gate "sidecar の探索・merge 規則", 決定時点 = *phase 5a 着手前*).
- **Scope**: fixes the envelope, the artifact separation (package vs application), the JSON-Schema subset, and — as the decision gate requires — **discovery order, package resolution, same-name tag/filter collision, and override forbid/allow**, so there is **no implicit last-file-wins merge**.
- **Invariant (§11 tail)**: the sidecar's optional information is **never promoted to a required input of runtime correctness**. A missing or stale sidecar never disables runtime competition prevention (`wcstack.async` is tooling-only; the real lane policy and commit guard are the I/O Core's code). The live `static wcBindable` declaration is **never overridden** by the sidecar.

## 1. Envelope

Every artifact is a JSON object with:

| field | type | meaning |
| --- | --- | --- |
| `schemaVersion` | integer | Envelope major. A reader declares the majors it supports; an unsupported major is a `manifest-schema-version` error. |
| `kind` | `"package"` \| `"application"` | Selects the artifact role (§2). Any other value is `manifest-kind-invalid`. |
| `bindingProtocol` | `{ protocol: "wc-bindable", minimumVersion: integer }` | The binding protocol the artifact targets. |
| `behavioralRequirements` | `{ required: string[], optional: string[] }` | Declares needed/optional behavioral extensions. **Descriptive only** — it never turns a target Extension-1-capable. |
| `manifestExtensions` | object of `wcstack.*` namespaces | The typed contract payload (§3). Unknown top-level namespaces are ignored with an `info` diagnostic, never an error. |

## 2. Artifact separation (package vs application)

`package` and `application` **may share the same `schemaVersion` but MUST be separate files**. They are never merged into one file, and the validator resolves package contracts and then checks the application's bindings against them.

- **package** artifact — a reusable *component contract*. Holds `manifestExtensions.wcstack.types` / `wcstack.async` / `wcstack.platformCapabilities`, keyed per custom-element tag (e.g. `wcs-fetch`). Published by a component package; mirrors its `static wcBindable` surface.
- **application** artifact — the concrete app. Holds `manifestExtensions.wcstack.application` with the **single** `stateSchema` (JSON-Schema subset — one state tree per root in v2; volumes contribute subtrees via `wcs-schema emit --mount=<path>`), filter input/output declarations, and list-context roots. Application binding graphs are checked against the resolved package contracts.

## 3. `manifestExtensions` namespaces

Each namespace carries its own `version` (checked against a supported range) and a `components` (package) map or a `stateSchema`/`filters` (application) payload.

- **`wcstack.types`** (package): `components[tag] = { observables[name] = { event, schema }, inputs[name] = { schema }, commands[name] = { args, result } }`. All `schema` values are the JSON-Schema subset (§4).
- **`wcstack.async`** (package, tooling-only): `components[tag] = { operations[op] = { lane, policy } }`. **Never** consulted for runtime correctness — the I/O Core's lane is authoritative.
- **`wcstack.platformCapabilities`** (package): `components[tag] = { required: capId[], optional: capId[] }`. Capability IDs are opaque stable strings (`web.fetch`, reverse-DNS for third-party); they are **never eval'd as a global property path**.
- **`wcstack.application`** (application, schemaVersion 2): a single `stateSchema` (the whole tree — volume types live as subtrees at their mount path), `filters[name] = { input, output }`, `listContexts: path[]`, and optionally `stateSource: string` *(since 4.26)* — the root state file the `stateSchema` was generated from, as a path **relative to the manifest file's directory**, `/`-separated, without a leading `./` (`"src/state/app.ts"`, `"../state.ts"`). `wcs-schema emit` writes it on a root emit (an `--mount` emit keeps the value the manifest has; `--out=-` takes the current directory as the manifest's); `wcs-schema check` reports a manifest whose `stateSource` is not the checked file as drift. Two paths name the same file when they are equal after normalizing separators and a leading `./`, with `.js` ≡ `.ts` and `.mjs` ≡ `.mts`. A value that is not a non-empty string is treated as absent; the key is never an unknown-key diagnostic. Consumers use it to scope the schema (§5-6). *(schemaVersion 1's `states[name] = { stateSchema }` predates v2's single state tree; readers reject it with a migration hint — regenerate with `wcs-schema emit`.)*

## 4. Type representation — JSON-Schema subset

Types are **not** arbitrary TypeScript strings. Only these keywords are allowed:

```
type, properties, required, items, enum, const, anyOf, $defs, $ref (local only)
```

- **`$ref`**: local only — must start with `#/`. Any external `$ref` (a URI or non-`#` target) is a `manifest-external-ref` error.
- **cycles**: the resolver detects `$ref` cycles and reports `manifest-ref-cycle` (it never loops).
- **unknown keyword**: never runtime-inferred. Surfaces a `manifest-unknown-keyword` diagnostic (unsupported), and the node resolves to `unknown` (does not block runtime).
- **unresolved `$ref`**: a local `$ref` whose target is absent is `manifest-ref-unresolved`.

## 5. Discovery, resolution, collision, override (decision gate — fixed here)

These rules are **fixed**; there is **no implicit last-file-wins merge**.

1. **Discovery** — *(amended 2026-08-30, [app-testing-and-typescript-impl-plan.md](./app-testing-and-typescript-impl-plan.md) D8; the previous "caller-supplied order" rule could not be honored by the IDE, which has no manifest input at all, and so broke IDE / CLI parity.)* For an HTML document, the application artifact is the **nearest `wcstack.manifest.json`** found by walking up from the HTML file's directory — the same file reader that resolves `<wcs-state src>` is the only input, so the IDE and the CLI discover the same file. Exactly one artifact is taken: a manifest in a parent directory is **not** merged with one in the child. A nearest manifest that is broken is still the result (its diagnostics are reported on the manifest, and the HTML is validated as if no schema were declared); the walk does not continue past it. **Explicit CLI inputs** (`*.manifest.json` arguments) that contain at least one `application` artifact replace discovery wholesale for every HTML input of that run. Discovery order among explicit inputs affects only *diagnostic ordering*, never *which contract wins* (see collision). A `package` artifact named `wcstack.manifest.json` is discovered but contributes no state schema.
2. **Package resolution** — a component tag is resolved from the set of loaded `package` artifacts. A tag defined by exactly one package artifact resolves to that contract.
3. **Same-name collision** — if two *package* artifacts both define `wcstack.types.components[tag]` for the **same tag**, or two artifacts both declare the same `filters[name]`, that is a **`manifest-tag-collision` / `manifest-filter-collision` error** — the later definition does **not** silently win. Resolution yields no contract for the collided name (so downstream checks treat it as `unknown`, not as a silently-chosen winner). The same rule applies to *application* artifacts both declaring a `stateSchema` (v2: there is exactly one slot): **`manifest-state-collision` error**, and the tree is treated as undeclared (its bindings fall back to the non-schema checks). *(Since 4.32.)* Two whose artifacts each name a **different** state file (`stateSource`, item 6) do not collide: each is the contract of the documents that load its file (two apps with a generated schema, checked in one run — v4-direction §5.28). Two that name the same file, a set where one names none, and two whose sources cannot be compared (an absolute and a relative path) collide as above, and any collision leaves every schema unused.
4. **Override** — overriding a package contract is **forbidden by default**. A redefinition of an already-defined tag **without** `"override": true` is the same as a collision and surfaces as `manifest-tag-collision` (error), withdrawing the contract. An explicit `"override": true` on the redefining component entry is required to intentionally shadow; the validator then emits a `manifest-override` **info** diagnostic (never an error) and retains the original contract.
5. **Drift** (§7 of the design) — a member present in the sidecar `wcstack.types` but **absent from the live `static wcBindable`** declaration, or whose **event name differs**, is a **`drift-missing-member` / `drift-event-mismatch` error** in CI. The live declaration is authoritative; the sidecar never overrides it. *(Since 4.26.)* The same holds for state: where the `stateSchema` applied to a page and that page's root state script are both read in full (an `export default { … }` literal with no top-level spread, no computed key, no `$stream` / `$scan`), a top-level key the script declares (data, or an accessor with a one-segment key) that the schema lacks, or a schema property the script does not declare (a volume's mount root excepted), is **`wcs/drift-state-key` (warning)**, once per page at the `<wcs-state>` element — the script is authoritative, and the message points at `wcs-schema emit` / `wcs-schema check`.
6. **Scoping by `stateSource`** *(since 4.26)* — an application artifact whose `wcstack.application.stateSource` is present is the contract only of an HTML document whose root `<wcs-state>` (no `mount`, no `bind-component`, outside every `<template>`) loads that file with `src`: the `src` is resolved relative to the HTML file (a `src` from `/` relative to the HTML file's directory as the site root), `stateSource` relative to the manifest, and the two compared with the same-file rule of §3 (two paths the reader resolves to the same content also count as one file). A `src` that a server's template writes (`{{ … }}`, `{!! … !!}`, `{% … %}`, `<% … %>`, `<? … ?>`; since 5.4, not released yet) loads that file when a string in its expressions, or the text outside them, is the end of the file's path; when it is so for several explicit artifacts, none applies. For any other document — an inline state, `json=` / `state=`, another file — the artifact contributes no `stateSchema`: the document is validated as if no schema were declared. This applies to a discovered artifact and to explicit CLI inputs alike (an explicit artifact whose path cannot be put in the same frame as the HTML input's — one absolute, one relative — is applied as before). An artifact without `stateSource` applies to every document, as before.

## 6. Diagnostics

The validator core emits `WcsDiagnostic { code, start, end, message, severity, tag?, member?, statePath? }`:

- **`code`** — a stable, documented string id (`docs`/quick-fixes/suppression key off it). The same input yields the same code from the IDE and the CI CLI (the completion criterion).
- **`range`** — character offsets over the raw source (`start`/`end`); the CLI maps them to `line:col`.
- **severity** — *unknown type / dynamic path* → `warning`/`info`; *definite type mismatch / nonexistent member / broken manifest* → `error`.

Dynamically-constructed paths resolve to `unknown` (an `info`, never an error) so the runtime is never blocked by a static gap.

**Path existence against a declared `stateSchema`** (consumed since 2026-08-30, D6 of the plan above). For a state that has a `stateSchema`, a bound path is checked in this order: (1) any candidate the script/JSON analyzer already derived (methods, getters, `$listKeys`, `$streams` — declarations a schema does not carry) counts as existing; (2) otherwise the path is resolved against the schema with the three-valued resolver: `resolved` → silent, **`nonexistent`** (an ancestor is a definite object that lacks the member) → **`wcs/path-nonexistent` (error)**, `unknown` (a bare `{}`, a dynamic or untyped node) → silent. A state with no `stateSchema` keeps the pre-existing `wcs/binding-path-missing` (warning). `for:` on a path whose schema type is definitely not an array is **`wcs/path-type-mismatch` (error)**. Where the analyzer and the schema both know a path, the schema's type wins (D12). Generators must therefore emit a **bare `{}`** (never `{ "type": "object" }`) for values they cannot describe — `Date`, `Map`, depth cut-offs — or everything below turns into false `nonexistent` errors.
