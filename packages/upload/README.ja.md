# @wcstack/upload

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/upload` は wcstack エコシステム向けの宣言的ファイルアップロードコンポーネントです。

視覚的な UI ウィジェットではありません。
ファイルアップロードをバインド可能な状態へ変換する、隠れた **upload I/O ノード** です。

`@wcstack/state` と組み合わせると、`<wcs-upload>` は次のような小さな非同期ステートサーフェスを公開します。

- 入力 / コマンドサーフェス: `files`, `trigger`
- 設定サーフェス: `url`, `method`, `field-name`, `body`, `accept`, `max-size`, `manual`, `multiple`
- リクエストヘッダ: 子要素の `<wcs-upload-header>`（4.9 から。[`<wcs-upload-header>`](#wcs-upload-header) を参照）
- 出力ステートサーフェス: `value`, `loading`, `progress`, `error`, `status`

つまり、ファイルアップロードを場当たり的な `XMLHttpRequest` のグルーコードではなく、状態遷移と DOM バインディングとして扱えます。

`@wcstack/upload` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います。

- **Core** (`UploadCore`) が XHR アップロード、進捗追跡、abort、非同期状態を処理
- **Shell** (`<wcs-upload>`) がその状態をカスタム要素と DOM 向けランタイムサーフェスとして公開
- **Binding Contract** (`static wcBindable`) が観測可能な `properties`、書き込み可能な `inputs`、呼び出し可能な `commands` を宣言

## なぜこれが存在するのか

ファイルアップロードは、実際には複数の関心事に分散しがちです。

- ファイル入力の取得
- `FormData` の組み立て
- progress イベント
- loading フラグ
- エラー処理
- 切断時の abort

`@wcstack/upload` はそのロジックを再利用可能なコンポーネントへ移し、結果をバインド可能な状態として公開します。

## インストール

```bash
npm install @wcstack/upload
```

## クイックスタート

### 1. `files` を代入すると自動アップロード

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>

<wcs-upload id="avatar-upload" url="/api/upload"></wcs-upload>
<input id="avatar-input" type="file" accept="image/*">

<script type="module">
  const upload = document.getElementById("avatar-upload");
  const input = document.getElementById("avatar-input");

  input.addEventListener("change", () => {
    upload.files = input.files;
  });

  upload.addEventListener("wcs-upload:progress", (event) => {
    console.log("progress", event.detail);
  });

  upload.addEventListener("wcs-upload:response", (event) => {
    console.log("uploaded", event.detail.value);
  });
</script>
```

デフォルト動作は次のとおりです。

- `files` を代入すると即座にアップロード開始
- 送信形式は `multipart/form-data`
- リクエストメソッドのデフォルトは `POST`
- フィールド名のデフォルトは `file`

### 2. `trigger` による手動アップロード

先にファイルを選び、後からアップロードしたい場合は `manual` を使います。

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>

<wcs-upload id="resume-upload" url="/api/upload" manual></wcs-upload>

<input id="resume-input" type="file">
<button id="resume-button">Upload</button>

<script type="module">
  const upload = document.getElementById("resume-upload");
  const input = document.getElementById("resume-input");
  const button = document.getElementById("resume-button");

  input.addEventListener("change", () => {
    upload.files = input.files;
  });

  button.addEventListener("click", () => {
    upload.trigger = true;
  });
</script>
```

`trigger` は単方向のコマンドサーフェスです。

- `true` を書き込むと `upload()` を開始
- 完了後に自動で `false` へ戻る
- そのリセット時に `wcs-upload:trigger-changed` を発火

観測できるのは `false` へのリセットのみです。`true` 遷移（アップロード開始）は `wcs-upload:trigger-changed` を発火しません。バインディングシステムは `true` を書き込んで開始し、唯一の `false` エッジを観測してコマンドの完了を知ります。これは `@wcstack/fetch` の `trigger` と同じトレードオフです。

**`files` はアップロードで使い切ります。** `@wcstack/fetch` の `body` と同じです。アップロードが終わると（成功・失敗・中断のどれでも）`files` は `null` に戻り、`wcs-upload:files-changed` がそれを運ぶので、双方向の `files:` 束縛はそのパスも空にします。送り直すには、ファイルをもう一度代入してから `trigger` を書いてください。また `trigger` は書かれたときに `url` と `files` を読みます。1 つの `data-wcs` では、それらの後に書いてください（`url: …; files: …; trigger: …` — 束縛は書いた順に当たります）。ファイルか `url` の無い `trigger`（や `upload()`）は何も送らず、`error` も立てません。4.5 から警告します（`[wcs/command-not-ready]`）。アップロードをまた送るまで、理由ごとに 1 回です（4.8 から。それまでは要素と理由ごとに 1 回）。4.6 から、`url` がまだ無い自動送信の `<wcs-upload>` に代入したファイルは url を待ち、url が来たときに送られます（以前は送られず、要素が警告していました）。フレームワークの props も書いた順に当たるので、JSX の `files={files} url=…` も `url=… files={files}` と同じく送るようになりました。

### 3. 宣言的なトリガーターゲット

自動トリガーが有効な場合、クリック可能な要素から id で `<wcs-upload>` を参照できます。

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>

<wcs-upload id="photo-upload" url="/api/upload" manual></wcs-upload>
<input id="photo-input" type="file">
<button data-uploadtarget="photo-upload">Upload</button>

<script type="module">
  const upload = document.getElementById("photo-upload");
  const input = document.getElementById("photo-input");

  input.addEventListener("change", () => {
    upload.files = input.files;
  });
</script>
```

デフォルトのトリガー属性名は `data-uploadtarget` です。

### 4. `@wcstack/state` と組み合わせる

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      uploadResult: null,
      uploadLoading: false,
      uploadProgress: 0,
      uploadError: null,
    };
  </script>

  <wcs-upload
    id="state-upload"
    url="/api/upload"
    manual
    data-wcs="
      value: uploadResult;
      loading: uploadLoading;
      progress: uploadProgress;
      error: uploadError
    ">
  </wcs-upload>

  <input id="state-upload-input" type="file">
  <button data-uploadtarget="state-upload">Upload</button>

  <progress max="100" data-wcs="value: uploadProgress"></progress>
  <p data-wcs="textContent: uploadLoading"></p>

  <script type="module">
    const upload = document.getElementById("state-upload");
    const input = document.getElementById("state-upload-input");

    input.addEventListener("change", () => {
      upload.files = input.files;
    });
  </script>
</wcs-state>
```

この構成では、アップロードはバインド可能な非同期ノードになります。

- 要素がリクエストを実行
- 非同期状態が `value`, `loading`, `progress`, `error`, `status` として返る
- UI はそれらのパスへ宣言的にバインド

### 5. 署名付き URL へ、ファイルをそのまま送る

署名付きの URL（S3 とその互換のストレージの presigned URL、Rails の Active Storage の direct upload）は、ファイルの中身をそのまま本文に受け取り、`multipart/form-data` を拒むか、包みごと保存します。5.1（未リリース）から、`body="raw"` がファイルの中身を本文にします。`progress`・`error`・`abort()` は同じです:

```html
<wcs-upload method="PUT" body="raw"
  data-wcs="url: uploadUrl; files: picked; progress: progress; error: uploadError">
  <wcs-upload-header name="Content-Type" data-wcs="value: contentType"></wcs-upload-header>
</wcs-upload>
```

- `Content-Type` は `<wcs-upload-header>` のもの、無ければファイルの `type`、それも空なら `application/octet-stream` です。URL の署名に `Content-Type` が入っていれば、同じ値を送る必要があります。
- 送るのは 1 つのファイルです。2 つ以上なら何も送らず、`error` に出します: 署名付きの URL はファイルごとに違います。
- `field-name` は使いません。
- アプリの API のためのヘッダ（`Authorization`、CSRF のトークン）は付けないでください: URL は別の origin のもので、署名が認証を兼ねます。

**動くリストの行の中で。** 切断はアップロードを中断します。4.23 から、ブラウザが `moveBefore()` で行う移動 — `@wcstack/state` が並べ替える行、Chromium 133 以降と Firefox 144 以降 — は切断ではありません: アップロードは続きます。4.22 までは、並べ替えが何も知らせずに中断していました（`loading` は false、`status` は 0、`error` なし）。行を取り出して入れ直すところ（Safari）では、今も中断します: そこでは、行がアップロードしている間は並べ替えないか、`<wcs-upload>` を動かないリストに置いてください（[docs/timing-and-firing-contract.ja.md §25](../../docs/timing-and-firing-contract.ja.md)、[docs/forms.ja.md](../../docs/forms.ja.md)）。

## 公開 API

### 要素属性とプロパティ

| 名前 | 型 | デフォルト | 説明 |
|---|---|---|---|
| `url` | `string` | `""` | アップロード先エンドポイント |
| `method` | `string` | `"POST"` | HTTP メソッド |
| `field-name` | `string` | `"file"` | FormData のフィールド名 |
| `body` | `"multipart" \| "raw"` | `"multipart"` | `raw` は、1 つのファイルの中身をそのまま本文にして送る（[署名付き URL](#5-署名付き-url-へファイルをそのまま送る)）。ほかの値は `multipart`。5.1（未リリース）から |
| `multiple` | `boolean` | `false` | 複数ファイル対応を表す宣言用フラグのみ。ファイル数を強制しない（`multiple` の有無に関わらず `files` のファイルはすべて送信される） |
| `max-size` | `number` | `Infinity` | 許容最大ファイルサイズ（byte） |
| `accept` | `string` | `""` | 許可する MIME type または拡張子 |
| `manual` | `boolean` | `false` | `files` 代入時の自動アップロードを無効化 |
| `files` | `FileList \| File[] \| null` | `null` | アップロード対象ファイル |
| `trigger` | `boolean` | `false` | 手動アップロード用の書き込みコマンド面 |
| `value` | `any` | `null` | パース済みレスポンスまたはレスポンステキスト |
| `loading` | `boolean` | `false` | アップロード中フラグ |
| `progress` | `number` | `0` | `0` から `100` の進捗率 |
| `error` | `any` | `null` | バリデーション、ネットワーク、レスポンスのエラー |
| `status` | `number` | `0` | HTTP レスポンスステータス |
| `errorInfo` | `WcsIoErrorInfo \| null` | `null` | serializable な失敗 taxonomy（安定 `code` / `phase` / `recoverable`）。追加的で `error` は不変。`code` は `capability-missing` / `invalid-argument` / `network` / `http-error`。`abort()` は失敗ではない（`errorInfo` を立てない） |
| `promise` | `Promise<any>` | resolved `null` | 現在のアップロード Promise |

**`null` と `undefined`。** 属性に対応する入力（`url`・`method`・`fieldName`・`body`・`multiple`・`maxSize`・`accept`・`manual`）は、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0 から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。`files` はどちらも「ファイルなし」（初期値の `null`。`wcs-upload:files-changed` も `null` を載せます）、`trigger` はどちらも無視します。

### メソッド

#### `upload()`

現在の `files` を使ってアップロードを開始し、promise を返します。

この promise はすべての終了ケースで **resolve** し、reject しません。

- 成功 → パース済みレスポンスボディ（`value`）で resolve
- ファイル未指定 / `url` 未指定 → `null` で resolve（no-op。リクエストは開始されずエラーも発火しない）
- バリデーション失敗 → `null` で resolve（`wcs-upload:error` を発火）
- ブラウザが断る `method`・`url`・ヘッダー → `null` で resolve（`error` と、コードが `invalid-argument` の `errorInfo`）。4.36 から。それまでは呼び出しが reject し、`loading` が `true` のまま残った
- HTTP エラー（status >= 400）→ `null` で resolve（エラー内容は `error` / `wcs-upload:error` で取得）
- ネットワークエラー → `null` で resolve（エラー内容は `error` / `wcs-upload:error` で取得）
- 中断（abort）→ `null` で resolve

5.0 から、宣言は `upload()` が要るものを言います: `requires: ["url", "files"]`（`UploadCore.upload(url, files)` は引数で受けるので何も要らない）。wc-bindable の印で、道具のための宣言です。binder は今までどおり呼び、それが無いときのアップロードは今までどおり拒まれます（`[wcs/command-not-ready]`）。

`null` は正常な resolve 値でもあるため、失敗判定に resolve 値を使わないでください。代わりに `error` / `status`（または `wcs-upload:error` / `wcs-upload:response` イベント）を観測します。これは `@wcstack/fetch` と同じ設計で、エラーは promise の reject ではなく状態として流れます。

> ヘッドレス Core についての注記: `UploadCore.upload(url, files)` は `async` だが **throw も reject もしない**。同期的に検出できる引数エラー（`url` 欠落・`files` が空）は `error` プロパティに素の `{ message }` オブジェクトとして載せ、`wcs-upload:error` を発火し、呼び出しは `null` で resolve する。Shell の `upload()` はこの経路に到達しない: Shell が `url`／ファイルのライフサイクルを所有しており、`url` 未指定・ファイル未指定を **サイレントな** no-op（`error` を設定せずイベントも発火しない）として扱い `null` を返す。

#### `abort()`

現在のリクエストを中断します。loading の解除はリクエストの abort 経路を通じて行われます（`@wcstack/fetch` と一貫）。

### `<wcs-upload-header>`

4.9 から、アップロードのリクエストヘッダを定義します。`<wcs-fetch>` の中の `<wcs-fetch-header>` と同じく、`<wcs-upload>` の子要素として置きます。アップロードを始めるときに読まれます。（それまでの `<wcs-upload>` はヘッダを送れません。4.8 では `UploadCore` に `headers` を渡してください — [Headless API](#headless-api) を参照。）

| 属性 / プロパティ | 型 | 説明 |
|---|---|---|
| `name` | `string` | ヘッダ名 |
| `value` | `string` | ヘッダ値。`value` 属性が無ければヘッダは送らない（空の `value=""` は送る） |

`name` と `value` はプロパティでもあり、属性へ反映します（`null` は属性を外し、`undefined` はマークアップの値に戻す）。だからヘッダを state から渡せます — 毎回ベアラートークンを求める API:

```html
<wcs-upload id="receipt-upload" url="/api/receipts" manual data-wcs="value: receipt">
  <wcs-upload-header name="Authorization" data-wcs="value: authHeader"></wcs-upload-header>
</wcs-upload>
<!-- get authHeader() { return this.token ? `Bearer ${this.token}` : null; } -->
```

`authHeader` が `null` の間、アップロードは `Authorization` ヘッダ無しで出ます。ヘッダは要素の接続時ではなく、アップロードを始めるとき — 自動送信での `files` の代入、`trigger`、`upload()` — に読むので、後から届いたトークンも次のアップロードで送られます。

`body="raw"` でない限り、`Content-Type` のヘッダは付けないでください。アップロードは `multipart/form-data` で送り、手で付けた `Content-Type` はブラウザが付ける境界（boundary）を落とすので、サーバーは各パートを読めません。`<wcs-upload>` は書かれたとおりに送り、警告します。

`<wcs-upload-header>` は `wcBindable` を宣言しません。`<wcs-upload>` のマークアップの一部で、それ自体は I/O ノードではありません（`value:` の束縛はそのプロパティを書きます）。

**タグを自分で定義するとき。** `@wcstack/upload/auto` は 2 つのタグをどちらも定義します。タグを自分で定義するページ — autoloader の包みのモジュールや、スコープ付きのレジストリ — は `<wcs-upload-header>` も定義する必要があります。パッケージはそのクラス `WcsUploadHeader` を `WcsUpload` と並べて出します。定義されていない `<wcs-upload-header>` は素の要素で、そのヘッダは送られません。そのとき `<wcs-upload>` が 1 回警告します（`[wcs/upload-helper-undefined]`）。autoloader では、`/auto` を読み込む包みが 2 つのタグをまとめて定義します（[autoloader の README](../autoloader/README.ja.md#wcstack-自身のタグを読み込む)）。

## イベント

| イベント | `detail` | 説明 |
|---|---|---|
| `wcs-upload:files-changed` | `FileList \| File[] \| null` | `files` 変更時に発火 |
| `wcs-upload:trigger-changed` | `boolean` | `trigger` が `false` に戻るとき発火 |
| `wcs-upload:loading-changed` | `boolean` | loading 状態変更時に発火 |
| `wcs-upload:progress` | `number` | アップロード進捗更新時に発火 |
| `wcs-upload:error` | error object | バリデーション、ネットワーク、HTTP エラー時に発火 |
| `wcs-upload:response` | `{ value, status }` | HTTP 成功レスポンス時に発火 |

## バリデーション

`<wcs-upload>` は送信前にファイルを検証します。

- `max-size` は指定 byte 数を超えるファイルを拒否
- `accept` は `image/*` のような MIME 範囲、`application/pdf` のような厳密 MIME、`.pdf` のような拡張子をサポート

`type` が空のファイル（OS が MIME を判定できなかったファイル）は MIME パターンと照合できません。この場合、`accept` に一致する拡張子パターン（例: `.png`）が含まれていれば受理されます。`accept` が MIME パターンのみの場合は、型を確認できないため空 type のファイルは拒否されます。

バリデーションに失敗すると `wcs-upload:error` を発火し、リクエストは開始されません。

### 状態サーフェスにおける error と response

成功レスポンス（status 2xx）では `value` と `status` の両方が `wcs-upload:response` 経由で更新されます。HTTP エラー（status >= 400）では `error` のみが（`wcs-upload:error` 経由で）更新され、**エラー時に `status` は状態サーフェスへ伝播しません**。これは `status` が `wcs-upload:response` イベントにバインドされており、エラー時はそのイベントが発火しないためです。HTTP ステータスコードは `error` オブジェクト内（`error.status`）で取得できます。これは `@wcstack/fetch` と同じトレードオフで、エラー詳細は response/error に分散させず単一の `error` チャネルに集約します。

> `core.status` / `el.status` を直接読むと、`413` や `500` などのエラーステータスも含め、直近レスポンスの HTTP ステータスが返ります（getter は生の XHR ステータスを反映するため）。これはバインド経路の `status`（`wcs-upload:response` 駆動）とは異なり、バインド経路はエラー時には前回値のまま据え置かれます。したがって getter を命令的に直接読むコードと `status` にバインドするコードでは、HTTP エラー後に観測値が食い違います。どちらか一方の経路に統一してください。これは `@wcstack/fetch` と同じ構造です。

### エラー時の progress

`progress` は各アップロード開始時に `0` へリセットされ、成功時に `100` へ設定されるだけです。HTTP・ネットワーク・abort のエラー時は、**`progress` は意図的に直前の値（例: `70`）のまま据え置かれます**。これは転送がどこで止まったかを UI が示せるようにするためです。読み終えてから拒むサーバ（`413 Payload Too Large` など）では、本文をすべて送っているので `progress` は `100` のままです。失敗の検出には `progress` ではなく `error` / `loading` を使い、古い値を表示したくない場合は `wcs-upload:error` に応じて UI 側で進捗表示をリセット / 非表示にしてください。次回の `upload()` で `progress` は再び `0` にリセットされます。

## `:state()` による CSS スタイリング

`<wcs-upload>` は 2 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `loading` | `wcs-upload:loading-changed` が `true` で発火（`false` でクリア） |
| `error` | `wcs-upload:error` が非 `null` の detail で発火（`null` でクリア） |

`progress` は反映されません（連続値は `:state()` 反映の対象外です）。

```css
wcs-upload:state(loading) ~ .spinner { display: block; }
wcs-upload:state(loading) ~ .spinner { display: none; } /* デフォルト */

form:has(wcs-upload:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-upload>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-upload:not(:defined)` と組み合わせてください。

### デバッグ

カスタムステートは DevTools の Elements パネルには表示されず、`attachInternals()`
は同一要素に 2 回呼べないため、コンソールから直接覗く手段がありません。そのための
デバッグ専用の補助を 2 つ用意しています:

- `el.debugStates` — 現在 on になっているステート名の**スナップショット**配列
  （例: `["loading"]`）。`wc-bindable` の一部ではなく（バインド対象ではない）、
  形状も契約として保証されません — デバッグ用途にのみ使ってください。
- `debug-states` 属性（opt-in・既定 OFF）は、ステート変化を要素の
  `data-wcs-state-loading` / `data-wcs-state-error` 属性にミラーします。
  Elements パネルを開いておけば、トグルのたびにハイライトされます:

  ```html
  <wcs-upload url="/api/upload" debug-states></wcs-upload>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## wc-bindable-protocol

`UploadCore` と `<wcs-upload>` はいずれも `wc-bindable-protocol` 準拠を宣言しており、プロトコルをサポートするあらゆるフレームワークやコンポーネントと相互運用できます。

宣言は wc-bindable インターフェースモデルの全体に従い、3 つの独立したサーフェスを持ちます。

- **`properties`** — `bind()` が購読する観測可能な出力（`value`, `loading`, `progress`, `error`, `status`、および Shell の `trigger` / `files`）
- **`inputs`** — 設定可能サーフェス（`url`, `method`, `fieldName`, …）。ツール・codegen・リモートプロキシが読む記述的メタデータ
- **`commands`** — 呼び出し可能メソッド（`upload`, `abort`）。`@wcstack/state` のようなバインディングシステムが名前で呼び出せる

プロトコル上、コアの `bind()` が解釈するのは `properties` のみです。`inputs` / `commands`（および `attribute` / `async` ヒント）は記述的であり、暗黙の双方向データフローを生成しません。

### Core (`UploadCore`)

`UploadCore` は、任意のランタイムが購読できるバインド可能な非同期状態に加え、移植可能な入力 / コマンドサーフェスを宣言します。

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "value",    event: "wcs-upload:response",
      getter: (e) => e.detail.value },
    { name: "loading",  event: "wcs-upload:loading-changed" },
    { name: "progress", event: "wcs-upload:progress" },
    { name: "error",    event: "wcs-upload:error" },
    { name: "status",   event: "wcs-upload:response",
      getter: (e) => e.detail.status },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
    { name: "fieldName" },
    { name: "body" },
  ],
  commands: [
    { name: "upload", async: true },
    { name: "abort" },
  ],
};
```

Headless 利用では `core.upload(url, files)` を直接呼び出します（`trigger` は不要）。

### Shell (`<wcs-upload>`)

Shell は Core の宣言を継承し、`trigger` / `files` 出力と DOM 駆動の入力サーフェスを追加します。`commands`（`upload` / `abort`）は spread でそのまま継承されます。

```typescript
static wcBindable = {
  ...UploadCore.wcBindable,
  properties: [
    ...UploadCore.wcBindable.properties,
    { name: "trigger", event: "wcs-upload:trigger-changed" },
    { name: "files",   event: "wcs-upload:files-changed" },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
    { name: "fieldName" },
    { name: "body" },
    { name: "multiple" },
    { name: "maxSize" },
    { name: "accept" },
    { name: "manual" },
    { name: "files" },
    { name: "trigger" },
  ],
};
```

Shell の inputs は意図的に `attribute` ヒントを持ちません。属性に紐づく各 setter（`url`, `method`, `fieldName`, `body`, `multiple`, `maxSize`, `accept`, `manual`）はすでに自身で属性へ反映するため、`inputs[].attribute` をミラーするバインディングシステムが属性を二重に設定してしまうのを避けるためです。

これにより、`@wcstack/state` を含むあらゆる wc-bindable 対応システムから利用できます。

## Headless API

カスタム要素の shell が不要な場合は、`UploadCore` を直接使えます。

```ts
import { UploadCore } from "@wcstack/upload";

const core = new UploadCore();
const result = await core.upload("/api/upload", files, {
  method: "PUT",
  fieldName: "attachment",
  headers: {
    Authorization: "Bearer token",
  },
});
```

`UploadCore` は同じ非同期状態をプロパティとして公開し、同じイベントを発火します。

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## 手動 bootstrap

```ts
import { bootstrapUpload } from "@wcstack/upload";

bootstrapUpload({
  autoTrigger: true,
  triggerAttribute: "data-uploadtarget",
  tagNames: {
    upload: "wcs-upload",
    uploadHeader: "wcs-upload-header",
  },
});
```

`@wcstack/upload/auto` に頼らず、タグ名やトリガー属性名をカスタマイズしたい場合に使います。`tagNames.uploadHeader` は `<wcs-upload-header>` のタグ名です（4.9 から。4.8 はこのキーを拒みます）。

`bootstrapUpload()` は、持っていないオプション、既定値と型の違う値（`null` や、オブジェクトの所の配列を含む）、定義していない `tagNames` のキー、文字列でないタグ名で例外を投げます。当てる前にすべてのオプションを確かめるので、投げたときは何も当てません。値が `undefined` のオプションは飛ばします。