# wcstack と Content-Security-Policy (CSP 互換性ガイド)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- **対象**: CSP を敷いたページで wcstack を使う利用者、および CSP に触れる変更を入れる実装者
- **状態**: 規範ドキュメント（normative）。表に載っているディレクティブ要求は実装の事実であり、変更する場合は本書も同時に更新すること（MUST）
- **なぜ存在するか**: wcstack はタグを置くだけで動くことを売りにしているが、**厳格な CSP 下では既定の書き方の一部が動かない**。特に `<wcs-state>` のインライン `<script>` は blob: URL 経由で評価されるため、state を読み込む `<script>` の nonce か `script-src blob:` を要求する。この事実がどこにも書かれていないと、利用者は原因不明の初期化失敗に突き当たる
- **関連**: [sri.ja.md](./sri.ja.md)（配信経路の改竄検出。本書と同じく「直パスに寄せる」が答えになる） / [async-io-node-guidelines.ja.md](./async-io-node-guidelines.ja.md) / 各パッケージの README
- **English**: [csp.md](./csp.md)

---

## 0. TL;DR

**試用（クイックスタートの `esm.run` 一発を使う場合）**

```
Content-Security-Policy:
  script-src 'self' https://esm.run https://cdn.jsdelivr.net 'nonce-{RANDOM}' blob:;
  connect-src 'self';
```

**本番（配信元を 1 ホストに絞り、state を外部ファイルに逃がした場合）**

```
Content-Security-Policy:
  script-src 'self' https://cdn.jsdelivr.net 'nonce-{RANDOM}';
  connect-src 'self';
```

差は 2 点。**`esm.run` は 301 で `cdn.jsdelivr.net` に飛ぶので 2 ホスト要る**（§1）。**`blob:` は `<wcs-state>` のインライン `<script>`（§4）か router のガード（§5）を使う場合にだけ要る**。それも、state（router）を読み込む `<script>` に nonce を付ければ要らない（`<script type="module" nonce="{RANDOM}" src="…">`。blob: の import がその nonce を引き継ぐ）。インライン import map は nonce かハッシュのどちらかが必須（§2 / §3）。

**nonce を発行できない静的ホスティング（GitHub Pages / オブジェクトストレージ）**

```
Content-Security-Policy:
  script-src 'self' https://cdn.jsdelivr.net 'sha256-{import map のダイジェスト}';
  connect-src 'self';
```

nonce の代わりにハッシュを使う。ただし**ハッシュが効く対象は nonce より狭く、`<wcs-state>` の内包 `<script>` はハッシュでも救えない**ので、この構成では `src=` 退避が実質必須になる（§3）。

---

## 1. 配信元 — `esm.run` は 2 ホストを要求する

`esm.run` は独立したホストで、リクエストは 301 リダイレクトされる:

```
https://esm.run/@wcstack/state/auto
  → 301 → https://cdn.jsdelivr.net/npm/@wcstack/state/auto/+esm
```

CSP はリダイレクト**先も再照合する**（リダイレクト後は path の照合はスキップされるが、スキーム / ホスト / ポートは照合される）。したがって `script-src https://esm.run` だけでは飛び先で拒否される。両方を列挙すること。

`cdn.jsdelivr.net` の直パスに寄せれば 1 ホストで済む。ただし jsDelivr の素パスは `package.json` の `exports` を解決しないので、`/auto` ではなく実ファイルを名指しする必要がある:

```
https://cdn.jsdelivr.net/npm/@wcstack/state/auto            → 404
https://cdn.jsdelivr.net/npm/@wcstack/state@1.26.0/dist/auto.min.js → 200
```

直パスに寄せる利点は CSP のホスト数だけではない。`esm.run` は再バンドルを行う `+esm` エンドポイントに飛ぶため SRI が原理的に効かず、直パスなら `integrity` を付けられる。詳細は [sri.ja.md](./sri.ja.md)。

## 2. import map は nonce かハッシュが必須（SRI は使えない）

`@wcstack/autoloader` の `@components/` 解決はページのインライン import map に依存する。インライン `<script type="importmap">` は `'unsafe-inline'` か **nonce / hash** がないと実行されない。インラインなので `integrity` 属性は使えない。

```html
<script type="importmap" nonce="{RANDOM}">
  { "imports": { "@components/": "/components/" } }
</script>
```

nonce を発行できない配信形態ではハッシュに置き換えられる。算出方法と、置き換えが**効かない**対象は §3。

### 2.1 `@wcstack/state` の分割エントリ

分割エントリ（`@wcstack/state/core` と `features/*`。state の README「分割エントリ」）は、`eval`・`new Function` を使わない普通の ES モジュールで、読み込みに要るのは配信元ホストの許可だけ（全部入りの `auto.min.js` と同じ）。§4 のインライン state の blob: の規則はそのまま当てはまる（core も `<wcs-state><script type="module">` を blob: で読む経路を持つ）。違いは、ページに置くインラインのスクリプトの数。

| 書き方 | インラインのスクリプト | 必要な CSP |
|---|---|---|
| `dist/auto.min.js`（全部入り） | 無し | 配信元ホスト |
| README の例（import map と、`installFeatures` を呼ぶインラインの module script） | 2 つ | 配信元ホストと、2 つそれぞれに nonce かハッシュ（§3.1） |
| 起動を外部ファイル（`/boot.js`）に置き、CDN の完全な URL で import する | 無し | 配信元ホストと `'self'` |
| 分割 auto `dist/split/auto.js`（4.0。[移行ガイド §3.8](./migration-v4.ja.md#38-分割エントリと機能)） | 無し | 配信元ホスト |

- 分割のファイル（core・`features/*`・`dist/split/chunks/`）は、静的 import で互いを読む。ホストの許可 1 行で全部を覆える。
- 分割 auto はインラインのスクリプトを持たない。チャンクは静的に、機能（`./features/<名前>.js`）は動的に、自身の URL からの相対で import するので、どれも自身を配るホストから来て、許可の範囲は広がらない。それを読み込む `<script>` に nonce を付ければ、`'strict-dynamic'` の nonce だけのポリシー（`script-src 'nonce-…' 'strict-dynamic'`）でも機能まで通る（Playwright の Chromium・Firefox・WebKit で確認、2026-09-30: `features="scopes"`、`$features: ["formats", "list-keys"]`、違反なし）。[root-attributes.ja.md §4](./state-engine-rewrite/root-attributes.ja.md#4-分割エントリfeatures)。
- 起動のスクリプトに nonce を付けると、その先の静的 import と動的 import も nonce を引き継ぐ。ホストの許可が無い nonce だけのポリシーや `'strict-dynamic'` でも通る（最小構成でだけ Chromium・Firefox・WebKit を確認、2026-09-28。wcstack の各経路での `'strict-dynamic'` は §3.3）。
- ハッシュで 1 ファイルずつ絞ること（§3.2）はできない。chunk や `features/*` は `<script>` タグを持たないので、ハッシュ式を当てる先が無い。
- 分割エントリは `esm.run` からは読まない（state の README）ので、§1 の 2 ホストの問題は起きない。
- integrity は [sri.ja.md §5.1](./sri.ja.md#51-wcstackstate-の分割エントリ)、分割 auto は [§5.2](./sri.ja.md#52-wcstackstate-の分割-auto40)。import map の `integrity` も同じインラインの import map に書くので、CSP の要求は上の表から変わらない —— ただし分割 auto のページでは、`integrity` のためだけに足した import map が新しいインラインのスクリプトになり、nonce かハッシュが要る（§2）。

## 3. nonce が使えないとき — ハッシュで代替できる範囲

静的ホスティング（GitHub Pages / オブジェクトストレージ / CDN 直置き）ではリクエストごとに変わる nonce を発行できない。**wcstack のクイックスタートはまさにその形なので、この構成で CSP を敷くならハッシュが唯一の手段になる。** ただしハッシュが効く対象は nonce が効く対象より狭い。

| 対象 | `'nonce-…'` | ハッシュ | 補足 |
|---|---|---|---|
| インライン import map（§2） | ○ | ○（`sha256` / `384` / `512` のいずれか） | ダイジェストは `<script>` の中身に対して算出する（§3.1） |
| 外部 `dist/auto.min.js`（`<script src integrity>`） | ○ | Chromium・Firefox 115 以降・Safari（`sha384`） | `integrity` と同じ値。wcstack が配るのは sha384（§3.2） |
| `<wcs-state>` の内包 `<script type="module">`（§4） | ○（state を読み込む `<script>` に付ける） | × | blob: URL 経由。インラインスクリプトとして照合されない |
| `<wcs-route>` のガード（§5） | ○（router を読み込む `<script>` に付ける） | × | 同上。`src=` 退避は存在しない |
| `<script type="application/json">` の state（§4） | 不要 | 不要 | 実行されないので `script-src` の対象外 |

**blob: 経由の 2 つは、ハッシュでは救えないが nonce なら救える。** blob: URL のモジュールは*外部*スクリプトとして取得されるため、インラインハッシュの照合対象にならず、`integrity` 属性を付ける先も無い。一方、モジュールの `import()` は、import を書いたモジュールを読み込んだ `<script>` の nonce を引き継ぐ（HTML 仕様の descendant script fetch options）。したがって state／router のバンドルを読み込む `<script>` に nonce を付ければ、blob: の import もその nonce で許可される（実物の state・router のバンドルで、Chromium・Firefox・WebKit を確認、2026-09-28。Chromium では [e2e/tests/csp.spec.ts](../e2e/tests/csp.spec.ts) が固定している）。nonce を発行できない構成では、`script-src blob:` を開けるか `src=` に逃がすかの二択になる。

### 3.1 インライン import map のハッシュ — 1 バイトも変えられない

ダイジェストは `<script>` の**中身そのもの**（前後の改行やインデントを含む textContent）に対して算出される。整形の入れ直し、コメントの追加、末尾改行の増減で必ず壊れる。ビルド時に HTML を整形するツールを通すなら、ハッシュはその**後**で採ること（MUST）。

```bash
# textContent をそのまま渡す（printf に改行を足させないため %s。
# 文字列側の前後の改行とインデントは textContent の一部なので残す）
printf '%s' '
  { "imports": { "@components/": "/components/" } }
' | openssl dgst -sha256 -binary | openssl base64 -A
```

手で合わせるより、**ブラウザに正解を言わせるのが確実**。ブロック時のコンソールは要求するダイジェストをそのまま出力するので、それを写す:

```
Refused to execute inline script because it violates the following Content-Security-Policy
directive: … Either the 'unsafe-inline' keyword, a hash ('sha256-…'), or a nonce … is
required to enable inline execution.
```

### 3.2 外部バンドルのハッシュ — 値は SRI と同一

CSP3 には、`integrity` 属性のダイジェストが `script-src` のハッシュ式と一致する場合に外部スクリプトを許可する経路がある。`dist/auto.min.js` に使うダイジェストは各リリースの `sri.json`（[sri.ja.md §2](./sri.ja.md#2-ダイジェストの入手先--cdn-に聞いてはいけない)）の値がそのまま流用できる。**CSP 用に別途算出する必要はない。**

```
script-src 'self' 'sha384-{auto.min.js のダイジェスト}';
```

```html
<script type="module"
        src="https://cdn.jsdelivr.net/npm/@wcstack/state@1.26.0/dist/auto.min.js"
        integrity="sha384-…"></script>
```

制約が 3 つある:

1. **Chromium・Firefox（115、[bug 1409200](https://bugzilla.mozilla.org/show_bug.cgi?id=1409200)）・Safari** が実装している（2026-10 に Chromium 149・Firefox 151・WebKit 26.5 で確認）。古いブラウザではハッシュ式が一致せずブロックされるので、それを支えるなら §1 のホスト列挙を併記する
2. **`integrity` 属性に書いたダイジェストは全部 `script-src` に列挙する。** 複数アルゴリズムを併記した場合、そのうち 1 つでも `script-src` に無ければ許可されない
3. **`<script>` タグの数だけハッシュ式が増える。** 多くのパッケージを読むページではホスト列挙 1 行のほうが短い

### 3.3 本書が扱わないもの

`'strict-dynamic'` との併用は、**wcstack の各経路を通しては未検証**。`'strict-dynamic'` はホストベースの許可を無効化するため、nonce の無いタグ（ホストの許可だけ）で読んだスクリプトからの `import()`（`@wcstack/autoloader` のコンポーネント解決、`<wcs-state src=…>`、blob: 評価）は落ちる。nonce 付きの `<script>` から読んだモジュールの import（静的 import・動的 import・blob:）はその nonce を引き継ぐので、`'strict-dynamic'` の下でも通る（最小構成で Chromium・Firefox・WebKit を確認、2026-09-28）。動的 import と CSP の関係は仕様側でも[議論中](https://github.com/w3c/webappsec-csp/issues/506)（`import-src` 提案）で、本書のレシピはいずれも `'strict-dynamic'` なしを前提とする。

## 4. `<wcs-state>` の状態ロード — 経路によって要求が違う

これが本書で一番重要な点。**ロード経路ごとに CSP 要求が変わる。**

| 書き方 | 実装 | 必要な CSP |
|---|---|---|
| `<wcs-state state="<id>">`（`<script type="application/json">` を id 参照） | `JSON.parse(script.textContent)` | **追加不要**（データブロックは実行されないので `script-src` の対象外） |
| `<wcs-state json='{...}'>` | 属性値を `JSON.parse` | **追加不要** |
| `<wcs-state src="./state.js">` | 通常の `import(url)` | `script-src <オリジン>` |
| `<wcs-state src="./data.json">` | `fetch(url)` | `connect-src <オリジン>` |
| `setInitialState()` API | なし | **追加不要** |
| `<wcs-state><script type="module">…</script></wcs-state>` | **blob: URL 経由で `import()`** | **state を読み込む `<script>` に nonce**、または **`script-src blob:`** |

state はインライン `<script>` のテキストを取り出し、blob: URL を作って動的 `import()` する（[element.ts](../packages/state/src/element.ts) の `loadInnerScript`。3.x も `stateLoader/loadFromInnerScript.ts` で同じことをしていた。分割の `/core` も同じ経路）。ここが CSP に当たる。

**state を読み込む `<script>` に nonce を付ければ通る。** `import()` は、それを書いたモジュール（ここでは state のバンドル）を読み込んだ `<script>` の nonce を引き継ぐ（§3）。nonce の無いタグ（ホストの許可だけ）で state を読んでいると、blob: の import は止められる。ハッシュでは救えない（§3）。

**ブラウザもこの `<script>` を実行する。** `<wcs-state>` の子でも、文書に置いた `<script type="module">` はブラウザが普通に評価する（`<template>` の中は除く）。export はどこにも届かないので state の結果には影響しないが、次の 2 点が起きる（Chromium・Firefox・WebKit で確認、2026-09-28）。

- CSP の下では、nonce の無いこの `<script>` はブラウザの評価が止められ、コンソールに違反が 1 行出る。state 自身の読み込み（blob: 経由）とは別なので、state は動く。
- この `<script>` にも nonce を付けるか、CSP が無いページでは、トップレベルのコードがブラウザと state で **2 回**走る。トップレベルで副作用（通信・ログ・グローバルへの代入）を起こさないこと。

**厳格な CSP 下では `src=` を推奨する。** blob: も nonce の受け渡しも要らず、上の 2 点も起きない。nonce を発行できない構成で `script-src blob:` を開けると「動的生成スクリプトを全面的に許可する」という意味になり、CSP を敷いた目的の多くを損なう。state 定義を `./state.js` に切り出せば追加ディレクティブは不要になる:

```html
<!-- CSP 安全 -->
<wcs-state src="./state.js"></wcs-state>
```

知っておくべき相互作用が 1 つある: ページが `<base href>` を設定している場合
— i18n のロケール basename パターンがまさにそれをする（[i18n-design.md §9-1-4](./i18n-design.md)）—
**相対**の `src="./state.js"` はページではなく base 基準（`/ja/state.js`）で
解決されて 404 になる。ルートより下の `<base>` の下ではルート絶対で書くこと: `src="/state.js"`。`<base href="/">` —
どの SPA も持つもの — の下では、相対の `src="state.js"` がどのルートからも `/state.js` に解決されるので、相対で書けば lint が読む
（`family-ledger` の継ぎ目アプリはそこでルート絶対の助言に従い、state が検査されなかった）。lint は `src` をページからの
相対パスで読むので、そのままではルート絶対のものは読めない: 4.7 からそれを告げる（`wcs/state-src-unread`、info）— その state の
パスもスクリプトの規則も検査されない。4.10 から、サイトのルートを教えれば — `npx @wcstack/lint --root=public public/ja/index.html` —
`/state.js`（とそれが `/…` から import するモジュール）をそのディレクトリの下で読む。

## 5. router のガード — nonce か blob: か、ファイル

`<wcs-route>` のガードスクリプトも同じく blob: URL 経由で評価される（[loadGuardHandler.ts](../packages/router/src/loadGuardHandler.ts)）。§4 と同じく、**router を読み込む `<script>` に nonce を付ければ通る**（実物の router のバンドルで Chromium・Firefox・WebKit を確認、2026-09-28）。ガードの `<script>` は `<template>` の中にあるので、ブラウザ自身は評価しない（§4 の 2 点は起きない）。

nonce を発行できない構成では、**state と同じくガードをファイルに置く**（5.0 から）: `<wcs-guard-handler src="./guard.js">` は普通のモジュールの import なので、`script-src` がそのファイルを許せばよい。4.x まではインライン専用で、`script-src blob:` が必要だった（blob: の import が失敗すると router は `data:` URL で読み直すので `script-src data:` でも通るが、`data:` は許可すると危険の大きい source なので開けないこと）。

## 6. I/O ノードの通信系

| パッケージ | 必要な CSP |
|---|---|
| `@wcstack/fetch` / `@wcstack/upload` | `connect-src <API オリジン>` |
| `@wcstack/websocket` | `connect-src wss://<host>`（`ws:`/`wss:` スキームを明示） |
| `@wcstack/sse` | `connect-src <オリジン>` |
| `@wcstack/worker` | `worker-src <スクリプトのオリジン>` |
| `@wcstack/autoloader` | `script-src` に `@components/` の解決先ホスト |

Blob をバインドする経路（`@wcstack/fetch` の Blob → object URL、`@wcstack/camera` の録画結果）は、代入先に応じて `img-src blob:` / `media-src blob:` が要る。

## 7. Trusted Types

`require-trusted-types-for 'script'` に対応している。要点は **どの sink に署名し、どの sink には署名しないか** の線引き:

| sink | 入力 | 扱い |
|---|---|---|
| `<wcs-layout>` のテンプレート展開（[Layout.ts](../packages/router/src/components/Layout.ts)） | 作者が書いたマークアップ（文書内の `<template>`、または `src` で取得するアプリの資産） | 共有 `wcstack` identity policy で署名 |
| `new Worker(src)`（[WorkerCore.ts](../packages/worker/src/core/WorkerCore.ts)） | 作者が書いた `src` 属性 | 共有 `wcstack` identity policy で署名 |
| `<wcs-fetch target>` の HTML 置換モード（[Fetch.ts](../packages/fetch/src/components/Fetch.ts)） | レスポンス本文 | **利用側の sanitizer 付き policy が必須**。wcstack は署名しない |
| `innerHTML:` / `outerHTML:` / `srcdoc:` プロパティバインド（[trustedTypes.ts](../packages/state/src/trustedTypes.ts)。`html:` と `<iframe>` の `attr.srcdoc:` も対象。3.x は `apply/applyChangeToProperty.ts`） | 状態の値 | **利用側の sanitizer 付き policy が必須**。wcstack は署名しない |

この線引きが本体。上 2 つはページの作者が書いた文字列で、Lit がテンプレートリテラルに署名しているのと同じ地面に立つ。下 2 つはリモートのデータとユーザー入力が混ざり得る状態で、そこに identity policy を噛ませるのは「Trusted Types 対応」ではなく policy を切ることであり、セキュリティレビューで落ちるのが正しい。

**DCC 定義は sink 自体が無くなった。** [scopes/dcc.ts](../packages/state/src/scopes/dcc.ts)（3.x は `dcc/defineDCC.ts`）は定義要素の shadow tree を innerHTML で往復させず、ノード単位でクローンする。したがって `@wcstack/state` 単体なら `trusted-types` の allowlist は要らない。

### 許可すべきポリシー

```
Content-Security-Policy:
  require-trusted-types-for 'script';
  trusted-types wcstack;
```

`trusted-types` の行が要るのは **`<wcs-layout>` か `<wcs-worker>` を使う場合だけ**。それ以外は `require-trusted-types-for 'script'` だけで動く。名前 1 つで全パッケージをカバーする: policy オブジェクトは 1 度だけ生成してグローバルスロットで共有するので、複数パッケージが同居しても `createPolicy("wcstack")` が 2 回走ることはない（`'allow-duplicates'` の無いディレクティブ下では重複生成は例外になる）。

### 自前の policy を注入する

```html
<script nonce="{RANDOM}">
  globalThis[Symbol.for("wcstack.trustedTypes.policy")] =
    trustedTypes.createPolicy("my-app", {
      createHTML: (s) => DOMPurify.sanitize(s),
      createScriptURL: (s) => s,
    });
</script>
```

sanitize する policy なら、**`TrustedHTML` を返すこと**を確認する。DOMPurify なら `RETURN_TRUSTED_TYPE: true` が要る。ただの文字列を返す policy は強制下では受け付けられない。

バンドラ経由なら `setTrustedTypesPolicy()` を使う（`@wcstack/state` / `@wcstack/router` / `@wcstack/fetch` / `@wcstack/worker` が export しており、いずれも同じスロットを指す）。最初のレイアウト展開 / worker 起動 / fetch より前に設定すること。

**注入した policy が使われるのはリモートデータ系の 2 つの sink だけ**で、そこでは **Trusted Types 非対応のエンジンでも適用する**（sanitizer が Chromium でだけ効いて Firefox / Safari では素通し、という差のほうが危ないため）。一方、作者が書いたマークアップ（`<wcs-layout>` / `new Worker(src)`）には**意図的に適用しない**。注入される policy は通常 sanitizer であり、DOMPurify は既定でカスタム要素を除去するので、レイアウトを通すと `<wcs-link>` などが無言で消えるため。作者の文字列は `wcstack` identity policy が署名する。その policy を生成できなかった場合（CSP が名前を許可していない場合）に限って注入 policy にフォールバックし、何が落ち得るかを `console.warn` で 1 度伝える。

### 注入しない場合

リモートデータ系の 2 つは意図どおり失敗し続けるが、直し方つきで 1 度だけ報告する。報告は例外の**代わり**であり、どちらの sink も throw しない（I/O ノードの never-throw 規範）— 接続時の自動 `<wcs-fetch target>` が未処理 rejection になることはなく、ページの残りのバインドは動き続ける。`wcstack` identity policy を作れないが注入 policy がある場合は、フォールバックの `console.warn` が報告の全てで、「注入せよ」と言う `console.error` は出さない（注入済みの利用者に言うことではない）:

```
[@wcstack/fetch] The "target" HTML replace mode was blocked by Trusted Types (require-trusted-types-for 'script'). ...
[@wcstack/state] Writing to "innerHTML" was blocked by Trusted Types (require-trusted-types-for 'script'). ...
```

state のプロパティ書き込み経路は setter の例外を意図的に握り潰す設計（要素が値を拒否してよい）ため、以前はここが**無言で壊れていた**。強制されているかどうかはエラーメッセージの文言ではなく使い捨て要素への実書き込みで判定するので、`default` policy を置いているページは正しく「ブロックされていない」と判断される。

`@wcstack/state` 4.0 では、state の行は診断の後付け（`@wcstack/state` と `/auto` は入れている）が出す。探りは入れない: Trusted Types のあるブラウザで HTML の sink への書き込みが `TypeError` で失敗したとき、ページにつき 1 回出し、その失敗はほかの当てられなかったバインディングと同じく報告される —— `$errorCallback` へ、無ければ `binding "<type>: <path>" failed to apply.` として（4.7 から `reportError()` を通るので、ページのエラーハンドラにも届く）。診断の後付けの無い `/core` では、バインディングの失敗だけが報告される（コンソールに `#12` と、ブラウザのエラー）。

### 補足

- **共有 policy オブジェクトはページのスクリプトから読める。** `wcstack` をパッケージ横断で 1 度だけ生成するために、生成結果をグローバルスロット（`Symbol.for("wcstack.trustedTypes.internal")`）に置いている。したがってページ上の任意のスクリプトがそれを読み、`createHTML` を Trusted Types のバイパスガジェットとして使える。Trusted Types が本来狙う DOM XSS の防御を弱めるものではない（スロットに到達するには既にスクリプト実行が要る＝その時点で勝負はついている）が、単一 policy 名を選んだ代償であり、ポリシーレビューで必ず訊かれるのでここに書いておく。パッケージごとに policy 名を分ければグローバルスロットは不要になるが、CSP の記載がパッケージ数だけ増える。
- Trusted Types は Chromium（83）・Safari（26）・Firefox（2026-10 に Firefox 151 で確認）が強制する。古いブラウザでは上記の経路はすべて素通し — 支える各ブラウザで、強制の下で試すこと。
- **自分の部品も sink になる。** 影の木を `this.shadowRoot.innerHTML = …` で書く部品 — state と autoloader の README が示す形 — は `require-trusted-types-for 'script'` の下で止められ（"This document requires 'TrustedHTML' assignment"）、何も描かない。wcstack はそれに署名しない: 木を DOM の呼び出し（`createElement`・`append`・`<template>` の `content.cloneNode(true)`）で組むか、部品のリテラルのマークアップ用に自分の policy を作り、`trusted-types` に名前を書く。
- 4 つの sink・両方の失敗経路・フォールバックは、強制モードの実 Chromium で [e2e/tests/trusted-types.spec.ts](../e2e/tests/trusted-types.spec.ts)（fixture は `e2e/fixtures/trusted-types-*.html`）が固定している。happy-dom に Trusted Types が無いため、単体テストは sink をスタブすることしかできない。
- 動的 `import()`（state のインライン `<script>`、router のガードハンドラ、autoloader）は Trusted Types の sink **ではない**。こちらは `script-src` の管轄（§4・§5・§9）。
- DCC のノードクローン化には挙動差が 1 つある: script 要素はクローン時に already-started フラグを引き継ぐため、DCC テンプレート内のインライン `<script>` がインスタンスごとにネイティブ実行されなくなる。`<wcs-state>` の状態定義は `script.text` を自前で評価する実装なので影響を受けない（§4）。

## 8. CSP に触れないもの（誤解しやすい点）

- **`style` バインディングは `style-src` を要求しない。** `class`/`style` バインディングは CSSOM のプロパティ代入（`element.style.color = …`）であって、`style` 属性の解析でも `<style>` 要素の挿入でもない。CSP の `style-src` は CSSOM 経由の変更を対象にしないため、`'unsafe-inline'` は不要。
- **`data-wcs` の式は評価されない。** `data-wcs` はパス指定とフィルタ名の宣言であり、`eval` / `new Function` は使わない。リポジトリ全体で `eval` / `new Function` の使用箇所はゼロ。

## 9. 診断 — エラーの読み方

CSP にブロックされた動的 `import()` の rejection は `Failed to fetch dynamically imported module`（Chromium。Firefox は `error loading dynamically imported module`）としか言わず、CSP には言及しない。そこで state / router は評価中の `securitypolicyviolation` を購読し、ブロックが観測できた場合だけ断定的なメッセージを出す。

| 出力 | 意味 |
|---|---|
| `... was blocked by Content-Security-Policy` | **CSP 確定**。state／router を読み込む `<script>` にページの nonce を付けるか、`script-src blob:` を足すか、（state のみ）`src=` に逃がす |
| `Failed to evaluate the inline <script> of state "…"`（state 3.x。4.0 は `… of <wcs-state>: …`）／`loadGuardHandler: failed to import guard script …`（router） | CSP は観測されなかった。多くは state 定義やガードの構文エラー。元のエラーは、state ではその文面がメッセージに埋め込まれ（3.5 からは `cause` にも入る）、router では `cause` に入っている |

違反が観測できなかった場合に CSP を断定しないのは意図的で、構文エラーを CSP のせいだと誤誘導しないため。

3.4.0 までの state と router の CSP 確定メッセージは、対処として `script-src blob:`（state は `src=` も）しか挙げない。バンドルを読み込む `<script>` に nonce を付ける方法（§4・§5）でも通る。3.5 からは、CSP 確定メッセージも nonce を挙げる。

**Firefox は違反イベントを import の失敗より後に出す**（次のタスク。Chromium と WebKit は失敗より先。2026-09-28 確認）。3.4.0 までの state と router は、import が失敗した時点で判定するので、Firefox では CSP で止められても非断定の文面（2 行目）になる。Firefox では 2 行目を「CSP も疑う」と読むこと。3.5 からは、state と router がその 1 タスクを待ってから判定するので、Firefox でも CSP 確定メッセージになる。

@wcstack/state 4.0 も同じく 1 タスク待つ。診断の後付けを入れていないページでは、文面の代わりに番号で出る（`[@wcstack/state] #42` が CSP 確定、`#43 "…"` が非断定）。
