# @wcstack/picture-in-picture

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/picture-in-picture` は wcstack エコシステム向けのヘッドレスな Picture-in-Picture コンポーネントです。

視覚的な UI ウィジェットではありません。
`@wcstack/fullscreen` が要素の全画面状態をリアクティブな state に変えるのと同じように、`<video>` 要素の Picture-in-Picture 状態をリアクティブな state に変える **非同期プリミティブノード** です。

`@wcstack/state` と組み合わせると、`<wcs-pip>` はパス契約で直接バインドできます:

- **入力サーフェス**: `target` — どの `<video>` 要素を操作するか
- **出力 state サーフェス**: `active`、`error`、`errorInfo`、`supported`
- **コマンドサーフェス**: `requestPictureInPicture()`、`exitPictureInPicture()`

これにより、`document.pictureInPictureElement` を手動でポーリングしたりレイアウトを気にしたりせずに、「ポップアウト」ボタンを HTML 上で宣言的に表現できます。

`@wcstack/picture-in-picture` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います:

- **Core**（`PipCore`）が Picture-in-Picture API を解決し（呼び出し時、非キャッシュ）、対象 `<video>` の `enterpictureinpicture`/`leavepictureinpicture` を購読し、`active`/`error` を追跡
- **Shell**（`<wcs-pip>`）が DOM からどの `<video>` を操作するか解決し、display・ライフサイクル・宣言的コマンドを管理
- **Binding Contract**（`static wcBindable`）が観測可能な `properties`、書き込み可能な `inputs`、呼び出し可能な `commands` を宣言

## なぜ存在するか — そして自分自身を操作しない理由

`@wcstack/fullscreen` と同様、この Shell は非表示の**制御タグ**です。自分自身を Picture-in-Picture 化するのではなく、`target` で解決した要素に対して Picture-in-Picture API を実行します。典型的なユースケースは動画プレイヤーの「ポップアウト」ボタンです。

`@wcstack/picture-in-picture` は `target` 解決のアーキタイプを `@wcstack/fullscreen` / `@wcstack/intersection` と共有します（詳細な根拠は `docs/fullscreen-tag-design.md` §1 参照）— 同じ3モード `target` 解決、同じ `_safeQuery` never-throw ラッパー、同じ Core 単位1つの `_gen` 世代ガード、同じシンプルな `error` フィールド（permission のような4値state は無し、`docs/fullscreen-tag-design.md` §8 参照）。

## スコープ: 古典的な Picture-in-Picture API のみ（`<video>` 限定）

「Picture-in-Picture」という名前を持つ、互いに無関係な2つのWeb Platform提案が存在します:

- **古典的な Picture-in-Picture API**（`HTMLVideoElement.requestPictureInPicture()`）— `<video>` 限定で、Chromium 系のブラウザと Safari が実装しています。**Firefox には、ページが使える Picture-in-Picture API がありません**: 動画の上に出るボタンはブラウザ自身のもので、ページからは押すことも観測することもできません。**`<wcs-pip>` が包むのはこちらです**。ページにそれがあるかは `supported` 出力が伝えます。
- **Document Picture-in-Picture API**（`documentPictureInPicture.requestWindow()`）— 動画に限らず任意のDOMサブツリーを別の常に最前面のウィンドウに浮かせられます。API 形状（別の `Window` を取得してそこへ DOM を移動する）が、本ノードが `fullscreen`/`pointer-lock` と共有する「target を解決し、document レベルの状態を監視する」というアーキタイプと根本的に異なります。

**`<wcs-pip>` は古典的な `<video>` 限定 API を対象とします。Document Picture-in-Picture API は v1 のスコープ外です**（`docs/picture-in-picture-tag-design.md` §4 参照）。将来的に別ノード（例: `<wcs-doc-pip>`）として切り出される可能性があります。

### `target` は `<video>` 要素に解決されなければならない

Fullscreen（任意の `Element` がサポート）と異なり、Picture-in-Picture は `HTMLVideoElement` にのみ定義されています。`target` が `<video>` 以外の要素に解決された場合、`<wcs-pip>` はこれを未解決の target と同じ扱いにします。`requestPictureInPicture()` は例外を投げず、即座に `error` を `{ message: "target must be a <video> element." }` にセットして resolve します。

## インストール

```bash
npm install @wcstack/picture-in-picture
```

## クイックスタート

### 1. 動画プレイヤーの「ポップアウト」ボタン

```html
<script type="module" src="https://esm.run/@wcstack/picture-in-picture/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["popOut", "backToPage"],
      pipActive: false,
    };
  </script>
</wcs-state>

<video id="player" src="/movie.mp4" controls></video>

<wcs-pip target="#player" data-wcs="active: pipActive; command.requestPictureInPicture: $command.popOut; command.exitPictureInPicture: $command.backToPage"></wcs-pip>

<button data-wcs="onclick: $command.popOut">ポップアウト</button>
<button data-wcs="onclick: $command.backToPage; hidden: pipActive|not">ページに戻す</button>
```

どちらのボタンも `<wcs-pip>` を直接触りません。クリックがコマンドトークンを emit し、`<wcs-pip>` は `command.requestPictureInPicture: $command.popOut` / `command.exitPictureInPicture: $command.backToPage` でそれらのトークンを購読します（[command-token プロトコル](../state/) — コマンドメソッドを持つ要素が emit 側ではなく *購読側* です）。バインドする state パスは事前に必ず宣言する必要があります — ここでは `pipActive: false`。未宣言パスへのバインドは初期化時に throw します。`data-wcs` パスでの否定は先頭 `!` ではなく `|not` フィルタで行います（`pipActive|not`）— パスは前置演算子をサポートしません。

### 2. `<video>` を子要素としてラップする（セレクタ不要）

```html
<wcs-state>
  <script type="module">
    export default {
      pipActive: false,
    };
  </script>
</wcs-state>

<wcs-pip data-wcs="active: pipActive">
  <video src="/movie.mp4" controls></video>
</wcs-pip>
```

### 3. 失敗を報告する（gesture 制約による reject 等）

`error` と `errorInfo` は観測可能な出力です（どちらも専用イベントを発火します — 下記「出力 state」参照）。そのため `active` と同様にバインドでき、あるいはコマンドの promise が解決した後に命令的に読むこともできます:

```html
<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["popOut"],
      pipActive: false,
      pipError: null,
    };
  </script>
</wcs-state>

<wcs-pip target="#player" data-wcs="active: pipActive; error: pipError; command.requestPictureInPicture: $command.popOut"></wcs-pip>
<button data-wcs="onclick: $command.popOut">ポップアウト</button>
```

あるいは命令的に、安定した失敗 taxonomy として `errorInfo` を読みます:

```js
const pip = document.querySelector("wcs-pip");
await pip.requestPictureInPicture();
if (pip.error) {
  console.log("Picture-in-Picture に入れませんでした:", pip.error);
  console.log(pip.errorInfo); // { code: "not-allowed", phase: "execute", recoverable: true, message: "..." }
}
```

## `target` 属性が操作対象を決める

| `target`          | 操作対象               | `display`   | ユースケース                |
|-------------------|-------------------------|-------------|------------------------------|
| 省略              | 最初の子要素             | `contents`  | `<video>` をインラインでラップ |
| `"#player"` / セレクタ | マッチした要素      | `none`      | 独立した制御タグ             |
| `"self"`          | 自分自身                 | `block`     | **常に失敗する** — `<wcs-pip>` 自身が `<video>` になることはないため、`requestPictureInPicture()` は必ず error になる（上記「`target` は `<video>` 要素に解決されなければならない」参照） |

`display:contents` は `<video>` 子要素をラップしても自身のボックスを注入しないことを意味します。明示的な `target="self"` のみがボックスを持ちます。`packages/intersection` の `_resolveTarget()` をそのまま流用しています（`docs/fullscreen-tag-design.md` §1）。

`@wcstack/fullscreen`（任意の `Element` を全画面化できるため `target="self"` がラッパー自体を全画面化する正当な手段になる）と異なり、本ノードでの `target="self"` は構造的な行き止まりです: `<wcs-pip>` 自身の `tagName` が `VIDEO` になることは無いため、常に `<video>` 限定チェックに失敗し、あらゆる `requestPictureInPicture()` 呼び出しが `error` に帰結します。それでもこのモード自体は、共有する3モード `_resolveTarget()` アーキタイプとの整合のため不正な属性値として拒否はされず受理され続けますが、実用上意味を持つことはありません。

## 属性

| 属性     | 型     | デフォルト   | 説明 |
|----------|--------|--------------|------|
| `target` | string | *(省略)*     | どの `<video>` を操作するか: 省略 → 最初の子要素、セレクタ → マッチした要素、`self` → 自分自身（常に失敗する — 上記参照）。 |

**`null` と `undefined`。** 属性に対応する入力 `target` は、`null` を「クリア」として扱います。属性を外し、`target` は既定値（最初の子要素）に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはなく、何にも一致しないセレクタになってすべての要求が失敗することもありません（`@wcstack/state` は 5.0（未リリース）から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。

## 出力 state

| プロパティ  | 型                       | イベント                     | 説明 |
|-------------|--------------------------|------------------------------|------|
| `active`    | `boolean`                | `wcs-pip:change`             | 解決済みの `<video>` target が現在 document の Picture-in-Picture 要素かどうか。4.25 から、`<wcs-pip>` が文書の外にある間は `false`（[要素が文書を離れるとき](#要素が文書を離れるとき)参照）。 |
| `error`     | `any`                    | `wcs-pip:error`              | 直近のコマンド失敗（不正なタグ・非対応API・gesture 制約による reject）、または直近が成功／未失敗なら `null`。observable 化しても `error` の値の形自体は不変。 |
| `errorInfo` | `WcsIoErrorInfo \| null` | `wcs-pip:error-info-changed` | `error` から導出される追加的でシリアライズ可能な失敗 **taxonomy**: 安定した `{ code, phase, recoverable, message }`。`error` と歩調を合わせて `null` になる。下の taxonomy 表参照。 |
| `supported` | `boolean`                | `wcs-pip:supported-changed`  | 4.25 から。このページで Picture-in-Picture を使えるなら `true`、使えないなら `false`（Firefox、Permissions-Policy が禁じた文書）。イベントの `detail` は boolean そのもの。下記参照。 |

`active` は、`enterpictureinpicture`/`leavepictureinpicture` が**その対象要素自身に**発火するたびに、`document.pictureInPictureElement` と解決済み `<video>` target を比較して導出されます（`document` レベルのイベントではありません — 詳細は下記「イベント購読」参照）。

### `errorInfo` taxonomy

`errorInfo` は `error` の*追加的*な射影であり（`error` 自体の値の形は変えません）、分岐に使える安定したシリアライズ可能な code を提供します。cloneable でない例外を運ばずに、そのままログや DevTools/remote へ転送できます。`error` と厳密に同期して null↔非null を移り、`wcs-pip:error-info-changed` イベントは `wcs-pip:error` の直前に発火します。

| `code`               | `phase`   | `recoverable` | 発生条件 |
|----------------------|-----------|---------------|----------|
| `capability-missing` | `probe`   | `false`       | Picture-in-Picture API が利用不可（`{ message: "Picture-in-Picture API is not supported." }`）。 |
| `invalid-argument`   | `start`   | `false`       | `target` が `<video>` 要素に解決しない（`{ message: "target must be a <video> element." }`）。 |
| `not-allowed`        | `execute` | `true`        | `NotAllowedError` / `TypeError` で reject（例: ユーザージェスチャー外での呼び出し）— 本物のジェスチャー内で再試行すれば成功しうる。 |
| `pip-error`          | `execute` | `false`       | プラットフォーム呼び出しからのその他の caught 例外。 |

### `supported` — このページで Picture-in-Picture を使えるか

4.25 から。`supported` は、このページで Picture-in-Picture を使えるときに `true` です: 文書が有効と答え（`document.pictureInPictureEnabled`）、`<video>` に `requestPictureInPicture()` があり、Permissions-Policy が切っていない — サーバーの `Permissions-Policy: picture-in-picture=()` ヘッダーも、`allow` 属性で止めている `<iframe>` も無い（fullscreen と違い、フレームはポリシーが止めない限り Picture-in-Picture を使えます）— 場合です。それ以外は、理由が何であれ `false` です。**Firefox には、ページが使える Picture-in-Picture API が無いので、そこでは `supported` は `false` です。**

要求が通ることまでは言いません。要求には user gesture と、映すもののある動画が要り、`<video disablepictureinpicture>` は断ります。Picture-in-Picture は安全なコンテキストを要らないので、素の `http:` のページであることだけでは `false` になりません。

値は聞かれるたびにブラウザから読みます（キャッシュしません）。だからバインディングは、付いた時点で正しい値を得ます。要素は接続されたとき、最後に発火した値と違えば `wcs-pip:supported-changed` も発火します（最初は `false` なので、Picture-in-Picture を使えるページでは `true` が 1 回届きます）。ボタンは、使えるところでだけ出します:

```html
<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["popOut"],
      pipSupported: false,
    };
  </script>
</wcs-state>

<video id="player" src="/movie.mp4" controls></video>
<wcs-pip target="#player" data-wcs="supported: pipSupported; command.requestPictureInPicture: $command.popOut"></wcs-pip>
<button data-wcs="hidden: pipSupported|not; onclick: $command.popOut">ポップアウト</button>
```

## コマンド

| コマンド                      | 説明 |
|-------------------------------|------|
| `requestPictureInPicture()`   | `target` の `<video>` を解決し、Picture-in-Picture を要求する。例外を投げない: `<video>` でない target・非対応API・gesture 制約による reject（`NotAllowedError`）は全て `error` に集約される。 |
| `exitPictureInPicture()`      | Picture-in-Picture を終了する。何も PiP 中でなければ**silent no-op**（`@wcstack/fullscreen` の `exitFullscreen()` と同型 — `docs/fullscreen-tag-design.md` §7 参照）。ブラウザがまだ要求に答えていない間に呼ぶと、要求が通り次第終了します。4.37 から。それまでは、そのような呼び出しは忘れられていました。 |

### ユーザージェスチャー要件

`requestPictureInPicture()` はユーザージェスチャー内（例: クリックハンドラ）から呼び出す必要があります。これはブラウザレベルの要件であり `<wcs-pip>` では回避できません — Fullscreen における同じ制約は `docs/fullscreen-tag-design.md` §3 を参照してください。command-token プロトコルでクリックへ直接配線することを推奨します（`<wcs-pip>` 側で `command.requestPictureInPicture: $command.<token>`、ボタン側で `onclick: $command.<token>` — 上記クイックスタート参照）。その際、*トリガーとなるイベント自体*が本物のユーザージェスチャーであることを確認してください。

`setTimeout` の中や `.then()` チェーンの奥から呼び出すと gesture 文脈が失われ、ブラウザがリクエストを拒否します — これは wcstack とは無関係な制約であり、このレイヤーでは修正できません。

## イベント購読先: `document` ではなく `<video>` 要素自身

Fullscreen の `fullscreenchange`（`document` に発火）と異なり、Picture-in-Picture の `enterpictureinpicture`/`leavepictureinpicture` は**`<video>` 要素自身に**発火します。`PipCore` はこれらのリスナーを解決済みの `<video>` に直接張り、`target` が再解決されるたび（例えば `target` 属性の変更）に旧要素から外し新要素に張り替えます。

これにより、複数の `<wcs-pip>` インスタンスは自然に自己フィルタされます。各インスタンスは自分の `<video>` target のイベントのみを受け取るため、あるインスタンスが Picture-in-Picture に入っても他のインスタンスの `active` が誤って `true` になることはありません（`docs/picture-in-picture-tag-design.md` §5 参照）。

## 要素が文書を離れるとき

4.25 から。`<wcs-pip>` が自分の `<video>` を聞いているのは、接続されている間だけです。`active` が `true` の間に切断されると — `if:` の枝が消える、`@wcstack/router` がルートの本文を取り外す — `active: false` を `wcs-pip:change` イベントとともに公開します。バインドした state のパスも `:state(active)` もそれに従います。文書の外にある要素は、その値をもう保証できないからです。小窓は**閉じません**。再び接続されると本当の値を読み直し、`<video>` がまだ document の Picture-in-Picture 要素なら `active` はイベントとともに `true` に戻ります。そのため、移動された（取り外して入れ直された）要素は `false`、`true` の順に報告します。4.24 までは切断しても `active` がそのまま残り、小窓が閉じられた後も state は `true` を示し続けていました。

小窓をどうするかはブラウザが決めます。**ナビゲーションをまたいで小窓を続けるには、`<video>` が文書に残っていなければなりません。** ルートの本文の中にある `<video>` は、ルートを離れると取り外されます。Chromium は取り外された動画を小窓で再生し続けますが、ほかのブラウザはそうとは限りません — そして `<wcs-pip>` も一緒に去っているので、どちらの場合も `active` はルートが戻るまで `false` です。動画とその `<wcs-pip>` はルーターの外、残り続けるレイアウトの側に置いてください（[router README — ルートの本文はどこに置くか](../router/README.ja.md#ルートの本文はどこに置くか)）。動画は再生を続け、小窓は残り、`active` はどのルートでも本当の値を伝え続けます。

```html
<wcs-router>
  <template>
    <wcs-route path="/">…</wcs-route>
    <wcs-route path="/schedule">…</wcs-route>
  </template>
</wcs-router>
<wcs-outlet></wcs-outlet>

<!-- ルートの外: どのページでも文書の中にある。state はクイックスタート 1 のもの。 -->
<video id="player" src="/movie.mp4" controls></video>
<wcs-pip target="#player" data-wcs="active: pipActive; command.requestPictureInPicture: $command.popOut; command.exitPictureInPicture: $command.backToPage"></wcs-pip>
```

## `:state()` による CSS スタイリング

`<wcs-pip>` は 1 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `active` | `wcs-pip:change` が `detail.active === true` で発火（`false` で発火するとクリア） |

```css
wcs-pip:state(active) ~ .back-to-page-button { display: inline-block; }
wcs-pip:state(active) ~ .back-to-page-button { display: none; } /* デフォルト */
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。`error`/`errorInfo` はあえて `:state()` に反映して
いません — presence/absence 疑似クラスに素直に対応するのは boolean の `active` のみだから
です。（`error`/`errorInfo` は各自のイベントで観測可能であり `data-wcs` でバインドできます
— 上記「出力 state」参照。）`supported` も反映しません。バインドしてください
（`supported: pipSupported`）。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-pip>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-pip:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["active"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-active` 属性にミラーします。Elements パネルを開いておけば、
  トグルのたびにハイライトされます:

  ```html
  <wcs-pip target="#player" debug-states></wcs-pip>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## Binding Contract（`wcBindable`）

Core と Shell の両方が [wc-bindable](https://github.com/csbc-dev) プロトコルを宣言します。

```js
// PipCore（ヘッドレス）
PipCore.wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "active", event: "wcs-pip:change", getter: (e) => e.detail.active },
    { name: "error", event: "wcs-pip:error" },
    { name: "errorInfo", event: "wcs-pip:error-info-changed" },
    { name: "supported", event: "wcs-pip:supported-changed" }, // 4.25
  ],
  commands: [
    { name: "requestPictureInPicture", async: true },
    { name: "exitPictureInPicture", async: true },
  ],
};
```

Shell（`<wcs-pip>`）は Core の `properties`/`commands` を継承し、`target` 入力を宣言します。

## Core 単体での利用

`PipCore` はフレームワーク非依存です。操作したい `<video>` 要素を解決して渡します（Shell はこの解決を代わりに行います）:

```js
import { PipCore } from "@wcstack/picture-in-picture";

const core = new PipCore();
core.addEventListener("wcs-pip:change", (e) => {
  console.log(e.detail.active);
});

const video = document.querySelector("video");
core.observe(video);            // enterpictureinpicture/leavepictureinpicture を購読
await core.requestPictureInPicture(video);

// 後で
await core.exitPictureInPicture();
core.dispose();                 // リスナーを外す
```

4.25 から、`dispose()` は `active` が `true` だったとき `active: false` を公開し（dispose した Core はもう video を聞いていません）、次の `observe(video)` が読み直します。`core.supported` と、`observe()` が発火する `wcs-pip:supported-changed` イベントは、このページで Picture-in-Picture を使えるかを伝えます。

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## 注意・制限

- **Firefox には、ページが使える Picture-in-Picture API が無い。** そこでは `supported` は `false` で、要求は `error`（`{ message: "Picture-in-Picture API is not supported." }`、`capability-missing`）で終わります。ボタンは `supported` で隠してください。動画に付くブラウザ自身の Picture-in-Picture のボタンは、利用者にはそのまま使えます。
- **小窓がナビゲーションをまたぐには、`<video>` が文書に残っていなければならない。** 動画とその `<wcs-pip>` はルーターの外に置いてください — 上記「要素が文書を離れるとき」参照。
- **`<video>` 限定。** `target` は `HTMLVideoElement` に解決される必要があります。それ以外の要素は未解決扱いになり、`error` に `{ message: "target must be a <video> element." }` がセットされます（例外は投げません）。
- **Document Picture-in-Picture API はスコープ外。** 上記「スコープ」参照。
- **例外を投げない。** 非対応環境・不正なタグの target・gesture 制約による reject は全て `error` に集約されます。
- **`document.pictureInPictureElement` は document 全体で単一の値**です（`document.fullscreenElement` と同様）。複数の `<wcs-pip>` インスタンスは、自分の `<video>` target の `enterpictureinpicture`/`leavepictureinpicture` リスナーによって自己フィルタされます — 上記「イベント購読先」参照。ただし非対称な点に注意してください: `exitPictureInPicture()` はインスタンス単位にスコープされて**いません** — document全体に作用する `document.exitPictureInPicture()` を呼ぶため、どのインスタンスから呼んでも、現在 Picture-in-Picture 中の `<video>`（別インスタンスの `target` が PiP 化したものであっても）を終了させます（silent no-op の判定も同様に document 全体の「何かが PiP 中か」であり、「自分の target が PiP 中か」ではありません）。これはプラットフォーム API 自体の挙動、および `@wcstack/fullscreen` の `exitFullscreen()`（`docs/fullscreen-tag-design.md` §7 の「スコープの注意（§2.1との非対称）」、および `packages/fullscreen/README.ja.md` の「複数インスタンス」節参照）をそのまま反映したものです。
- **`desired`/`actual` の二相 state は無し** — 本ノードは単一の `active` boolean と `error`/`errorInfo` の失敗ペアを公開し、`permission` より単純な `@wcstack/fullscreen` の state モデルと同型です。
- **`error` と `errorInfo` は観測可能（バインド可能）です。** 両者は `static wcBindable.properties` に各自のイベント（`wcs-pip:error` / `wcs-pip:error-info-changed`）付きで宣言されているため、バインディングシステムは request/exit の失敗を `data-wcs` で購読できます（例: `error: pipError`）。`errorInfo` は `error` から導出される追加的でシリアライズ可能な taxonomy です（「出力 state」参照）。`error` の値の形自体は不変です。コマンドの promise が解決した後に `element.error` / `element.errorInfo` を命令的に読むこともできます（例: `await el.requestPictureInPicture(); if (el.error) { ... }`）。

## ライセンス

MIT
