# wcstack における Scoped Custom Element Registry
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- **作成**: 2026-08-23
- **状態**: Phase 0 と Phase 1 は実装済み。Phase 2 と Phase 3 はこの文書で設計し **未着手**。Phase 2 が待っていた
  Firefox は、その後に出荷した。
- **プラットフォーム状況**: Safari 26（2025-09）、Chrome/Edge 146（2026-03）、Firefox 159（2026-10-27）が既定で出荷済み
  （[MDN の互換データ](https://github.com/mdn/browser-compat-data)、2026-12-24 に確認）。
- **English**: [scoped-custom-element-registries.md](./scoped-custom-element-registries.md)

Scoped registry は、シャドウツリーがカスタム要素名を `window.customElements` ではなく自分の
`CustomElementRegistry` で解決できるようにする。同じタグ名を持つ 2 つのコンポーネントが 1 ページ上で共存できる。
この文書は、それに対して wcstack が既に何をしたか、残る 2 フェーズに何が要るかを記録する。

## 1. 全ての判断を支える 3 つの事実

設計は出荷済みの MVP に対して行うこと。旧ドラフトではなく。初期の提案改訂版には、親レジストリへ *chain* する
継承や、テンプレートをスコープへクローンするための `ShadowRoot.createElement()` / `ShadowRoot.importNode()` が
書かれていた。**どちらも出荷されていない。** この機能を検索すると今もそれらのドラフトが出てくるので、
この節で実在する API 面を固定しておく。

1. **継承は無い。**
   [提案](https://wicg.github.io/webcomponents/proposals/Scoped-Custom-Element-Registries.html) は明言している。
   「このレジストリ内の定義はメインドキュメントに適用されず、その逆も同様。レジストリは使用する全要素の定義を
   含まなければならない」。scoped registry を持つツリーは、そこへも定義しない限り wcstack のタグを *1 つも*
   見ない。Phase 1 が必要だったのはこの事実による。
2. **レジストリの関連付けは不変。** MDN いわく「一度 `CustomElementRegistry` オブジェクトに設定されると、
   変更できない」。要素の生成時に確定する（`createElement` のオプション、または scoped registry を持つ文脈で
   パースされること）。よって `initialize()` は「レジストリがまだ `null` のノードにしか設定できない」。
   関連付けを間違えると回復不能であり、単に不便なのではない。
3. **一意性はレジストリ単位。** `define()` が `NotSupportedError` を投げるのは *そのレジストリ* が既に同名か
   同コンストラクタを持つときだけ。同じクラスを global と任意個の scoped registry の両方へ定義してよい。
   「wcstack のタグをあなたのレジストリへ登録する」が成立するのはこの性質のおかげ。

出荷済みの API 面:

| API | 用途 |
|---|---|
| `new CustomElementRegistry()` | 独立したレジストリを作る |
| `attachShadow({ customElementRegistry })` | シャドウルートに関連付ける。`null` は「まだレジストリ無し」 |
| `document.createElement(tag, { customElementRegistry })` | 要素とその子孫をスコープ化。後でどこへ挿しても変わらない |
| `document.importNode(node, { customElementRegistry })` | 複製とその子孫を、渡したレジストリのものとして作る。渡さなければ document のレジストリ |
| `registry.initialize(root)` | サブツリーの **null レジストリ** ノードにこのレジストリを設定し、upgrade する |
| `<template shadowrootmode shadowrootcustomelementregistry>` | 宣言的シャドウルートのレジストリを `null` のままにするようパーサに指示 |
| `Element` / `Document` / `ShadowRoot` の `.customElementRegistry` | 読み取り専用。そのノードを支配するレジストリ |

## 2. ロードマップを決める制約: Firefox

Firefox が scoped registry を出荷したのは 159（2026-10-27）からである。wcstack はビルドレス・CDN 前提のスタックで、
ページはそれより古いブラウザも含めてどこでも同じに動くことが期待される。ここから規範が 1 つ出る。

> **スコープ化は隔離を改善してよい。意味論を担ってはならない。**

2 つのツリーが同じタグ名を別々に解決することに *挙動* が依存するページは、それを持たないブラウザで壊れる。しかも優雅にでは
なく、無言で誤ったコンポーネントに束ねられる形で壊れる。したがってスコープ化の上に建てる wcstack の機能は、
`Node.customElementRegistry` が `undefined` のときに何へ縮退するかで評価しなければならない。

これは残り 2 フェーズの直感的な順序を反転させる。

- **Phase 2（DCC のローカル定義）は Firefox を待っていた。** その価値はまるごと「同じタグ名が別スコープで別の意味を
  持つ」ことであり、未対応のブラウザではまさに上の規範が禁じる意味論そのものになる。
- **Phase 3（ウィジェット／アイランド）は待つ必要がない。** その価値は「ホストページを汚さない」ことで、
  未対応のブラウザでは既存の `if (!registry.get(tag))` ガード付き global define ＝今日の挙動へ縮退する。

## 3. 着地済み（Phase 0 / 1）

branch `feat/scoped-custom-element-registry` で実装済み。

**Phase 0 — 壊れるのを止める。** 「このタグは定義済みか」という問いは全て、その問いが対象とするノードに対して
解決するようになった。scoped registry がある以上、この問いにページ全体で通用する答えは無いからである。

| パッケージ | 変更 |
|---|---|
| `state` | [`platform/customElementRegistry.ts`](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/platform/customElementRegistry.ts) が `Node.customElementRegistry` を解決し、全呼び出し元が自分のノードを渡す。DCC は自分のホストを支配するレジストリへ define する — global への define は自分の兄弟にすら適用されなかった。 |
| `defined` | `DefinedCore` が監視するレジストリを受け取り、`<wcs-defined>` は自分のサブツリーが解決するものを渡す。 |
| `autoloader` | 遅延ロードは走査 root のレジストリへ define し、ロード中台帳をレジストリ別に持つ。 |

以降の全てが依存するので、不変条件を 1 つ再掲しておく。

- `Node.customElementRegistry === undefined` は「このプラットフォームに scoped registry が無い」＝
  **global へ fallback する**。未対応環境では挙動が一切変わらない。
- `Node.customElementRegistry === null` は「このノードには意図的にレジストリが無い」＝ **fallback しない**。
  そこで global 定義済みタグを「使える」と報告すると、まだ upgrade されていない要素へ素の own property を
  書き込み、後の upgrade が入れるアクセサを覆い隠す。
  [state-binding-init-races.md](./state-binding-init-races.ja.md) §2 の deferred-apply が防いでいる当の失敗である。

ノードが `DocumentFragment` の中に居る間は「対象とするノード」に対する答えがまだ無い。そのノードを支配する
レジストリは差し込まれたときに決まる（§5 項目 2 の計測）。`state` は `for` / `if` の中身を fragment の中で組んで
活性化し、同じ同期処理のうちに差し込むので、fragment の中のノードの定義待ちはその場ではなく次の microtask ——
差し込んだ後 —— にレジストリを引く（#357）。同じ理由で、待ちはノードに付いてツリーを出入りする。ノードが外れると
待ちをレジストリから下ろし（戻らないノードを掴み続けない）、戻ると今居るツリーのレジストリで待ち直す — その間に属する行が一覧から消えていれば待ち直さない（#352）。
こうして並べた待ちの後ろには同じノードの後の待ちも並ぶので、リスナーの取り付けと初期同期は、遅延した state の
書き込みより先に走る。リスナーの取り付けがまだ待っている束縛は、要素がもう定義済みに見えても state の書き込みを
その後ろへ回す — fragment の中で組んだ中身からはタグが未定義に見え、スコープ付き registry は差し込んだ時点で
（待ちが走る前に）要素を upgrade する。

**Phase 1 — 登録先を指定できるようにする。** `registerComponents.ts` を持つ 40 パッケージ全てが定義先レジストリを
受け取り（既定は global）、各 `bootstrapXxx()` が素通しする。`@wcstack/devtools` は意図的に対象外 — 1 タグを
定義して `document.body` へパネルを挿すので、どのツリーでもなくドキュメントのレジストリに属する。

ADR-15 §3.4 の DCC タグ名重複 fail-fast は性質として不変。一意性がレジストリ単位になっただけである。

## 4. Phase 2 — DCC のローカル定義

**もうブロックされていない。** Firefox は 159（2026-10-27）で出荷した。未着手で、下の G4 が決まっていない。

### 何が可能になるか

1 ページに `<my-card data-wc-definition>` の定義が 2 つ、別スコープに、それぞれ自分のテンプレートと state を
持って共存できる。今日これは意図的な決定により即エラーである
（[ADR-15 §3.4](./architecture-hardening/15-state-component-mechanism-consistency.ja.md)）。

### Phase 0 で済んでいること

`defineDCC` は定義先レジストリをホスト要素から解決するので、*既に* scoped registry を持つシャドウルート内に
書かれた DCC は global ではなくそのスコープへ登録される。配管は終わっている。

### 実際に足りていないもの

**wcstack はレジストリを一度も作らない。** Phase 0 はページが既に用意したものを尊重するだけである。DCC の
著者がスコープ化を得るには、誰かが `new CustomElementRegistry()` を呼んで関連付ける必要があり、レジストリの
関連付けが不変（§1.2）である以上、それは `attachShadow()` の時点でなければならない。

wcstack が制御している `attachShadow` 呼び出しが 1 つある。[`defineDCC.ts`](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/dcc/defineDCC.ts)
の `_ensureShadow()` が DCC *インスタンス* のシャドウを attach している。ここでレジストリを渡せば DCC の内部を
本当の意味で private にできる。しかし継承が無いので、新しいレジストリは空から始まる — そのインスタンス自身の
`<wcs-state>` も、テンプレートが使う全 I/O タグも、何にも解決しなくなる。種を蒔けるようにするために Phase 1 が
あるが、*何を* 蒔くかを決めるのが難所である。

### 決定ゲート

- **G1** — DCC インスタンスのシャドウは自分のレジストリを持つか。持たない／定義ごとに opt-in／既定で持つ、の
  どれか。既定 ON は既存の全 DCC の意味を変えるので、ほぼ確実に誤りである。
- **G2** — そこへ何を蒔くか。「wcstack が提供する全部」は簡単だが、全スコープの内側に global 名前空間を
  再導入することになる。「著者が宣言したものだけ」が正しいが新しい著述面であり、今日の wcstack には DCC の
  依存マニフェストが無い。
- **G3** — 一意性がレジストリ単位になったとき、重複名の診断は何を言うべきか。現在の文言（「`X` は既に登録済み」）
  は、読み手が *どの* スコープで衝突したか分からない時点で行動に繋がらなくなる。
- **G4** — scoped registry の無いブラウザ（Firefox 158・Chrome 145・Safari 18 まで）での契約はどうなるか。そこでも同名
  DCC 2 つは即エラーであるべきで、つまりスコープ化に依存した著者は新しいブラウザでしか動かないページを書いたことになる。この機能を「漸進的な隔離のみ（同名は不可）」と
  文書化するか、Baseline 入りを待つかのどちらかである。

Phase 2 をそもそもやる価値があるかを決めるのは G4 である。

## 5. Phase 3 — ウィジェット／アイランド

**ブロックされていない。** 今日実利用者がいるのはこちらのフェーズである。

### 何が可能になるか

wcstack が所有していないページへ wcstack 製ウィジェットを埋め込む際に、グローバルなタグ名を 1 つも占有しない。
既に *別バージョン* の wcstack が動いているページも含む。GTM 検討で買い手 1 位とした「FW 不在ページ層」がこれで、
scoped registry が即座に元を取れる唯一の場所である。

### Phase 1 で済んでいること

`registerComponents(registry)` と `bootstrapXxx(config, registry)` が 40 パッケージ全てで定義先を受け取るので、
スタック全体をスコープへ定義することは既に表現できる。

```js
const registry = new CustomElementRegistry();
bootstrapState(undefined, registry);
bootstrapFetch(undefined, registry);
const shadow = host.attachShadow({ mode: "open", customElementRegistry: registry });
```

### 実際に足りていないもの

1. **集約エントリが無い。** 上のコードは使うパッケージを手で全部並べている。集約できる場所は `wcstack`
   メタパッケージだけだが、これは今日ランタイムを持たない依存マニフェストである。
2. **テンプレートのクローンが未検証。** `state` の構造レンダリング（`for` / `if`）はテンプレート内容をクローン
   する。レジストリは生成時からノードに付いて回り（§1.2）、`createElement` のオプションは「後で DOM のどこへ
   挿入されても」要素をスコープ化する。よって **クローンは挿入先ではなくテンプレート側のレジストリを担う** と
   強く予想され、`initialize()` は `null` レジストリしか埋めないので、そうなると回復不能である。出荷済み MVP に
   これを是正する `ShadowRoot.importNode()` は無い（§1）。Phase 3 の設計に入る前に実ブラウザで計測すること。
   その答えが [`structural/createContent.ts`](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/structural/createContent.ts) を変更する
   必要があるか否かを決める。
   **Chromium 149 で計測した（2026-09-27、#357 の修正時）— そこでは予想が外れた。**
   `document.importNode(template.content, true)` で作ったクローンは、fragment の中では global レジストリを返し
   （テンプレート内容そのものの要素は `null`）、scoped registry を持つ shadow root へ差し込むとそのレジストリへ
   付け替わり、その場で upgrade される。同じ名前の global 定義で upgrade 済みの要素でさえ、差し込んだ後は scoped
   レジストリを返す（クラスは global のまま）。scoped なツリーから外した要素は scoped レジストリのまま。
   `document.importNode(node, { customElementRegistry })` は存在し、クローンを生成時からスコープ化する。
   **今のブラウザは予想どおりに動く（2026-12-24 に計測、#956）。** Chrome 159・Chromium 161・Firefox 162・WebKit 27.2
   では、オプションなしで作ったクローンは差し込んでも global レジストリのままで、upgrade されない。`state` 4.37.0 までは、
   scoped な shadow root の中の `for:` の行と `if:` の枝のカスタム要素が空のままになった。いまの `state` は
   `<template>` 要素のレジストリを `importNode` に渡すので、クローンは生成時から shadow root のレジストリに属し、そこで
   upgrade される。レジストリが `null` のテンプレートには document のレジストリを使う（`null` を渡すと `importNode` は
   `TypeError` を投げる）。
3. **Import map はドキュメント単位。** [`importmap.ts`](../packages/autoloader/src/importmap.ts) は
   `document.querySelectorAll('script[type="importmap"]')` を読む。アイランドは自分のモジュールマップを
   持ち込めず、ホストページのものを読む。モジュール解決は本来ドキュメント全体のものなので恐らくこれが正しい
   意味論だが、ウィジェット内の `<wcs-autoloader>` はウィジェットが制御できないマップに対して解決する、という
   ことである。発見されるのではなく明示されるべき点。
4. **`@wcstack/router` には global レジストリが要る。** scoped registry だけに定義すると、最初の `<wcs-route>` で失敗する
   （`route.initialize is not a function`）。パーサがルートの複製を global の `customElements` で upgrade するため。URL は
   ページのものなので、アイランドがルーティングする理由は少ない。

### 決定ゲート

- **G5** — `wcstack` にランタイムエントリ（`bootstrapAll(registry)`）を持たせるか、ウィジェットのレシピを
  手書きドキュメントのままにするか。メタパッケージにランタイムを持たせることは、それをインストールする意味を変える。
- **G6** — 構造レンダリングにスコープ対応クローンが要るか。**決着（2026-12-24、#956）: 要る。** 入れてある（項目 2）。
- **G7** — アイランド内の `<wcs-autoloader>` を対応とするか。するなら誰の import map に対してか。
- **G8** — scoped registry の無いブラウザでの縮退契約は何か。ホストページが既にそのタグを定義していればウィジェットの `define` は
  スキップされ、ウィジェットは無言でホストのバージョン上で動く。パッチレベルの差なら許容でき、メジャーなら
  できないが、wcstack にその違いを検出するバージョン折衝は無い。

### SSR について

scoped registry は並列 SSR を解禁 **しない**。[`render.ts`](../packages/server/src/render.ts) の
`renderToString` にある `Mutex` は 13 個のグローバルを差し替えるために存在し、`customElements` はその 1 つに
過ぎない。一方で将来のハイドレーション経路は提供する — `shadowrootcustomelementregistry` 付きの宣言的
シャドウ DOM が null レジストリのツリーを吐き、クライアントが `registry.initialize()` で関連付ける。
サーバは今日 DSD を出力しないので、これはこの文書ではなくその作業の下流にある。

## 6. やらないこと

- **コア内のどこかでスコープ化を必須にすること。** §2 の通り。全ての利用は opt-in で、global レジストリへ縮退する。
- **`@wcstack/devtools` への scoped registry。** `document.body` へ挿すページ全体のオーバーレイであり、
  ドキュメントのレジストリが正しい対象である。

## 7. 再検討の時期

Phase 3 のゲートは今すぐ開けられる。止めていた計測（項目 2）は、3 つのエンジンすべてで済んだ。
Phase 2 はもうブラウザを待っていない。着手するか、Firefox 159 より前のブラウザで何をするかは決めていない。広く使えるように
なる時期は [web-features のエントリ](https://web-platform-dx.github.io/web-features-explorer/features/scoped-custom-element-registries/)
で分かる。
