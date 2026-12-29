# @wcstack/fetch

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/fetch` は wcstack エコシステムのためのヘッドレス fetch コンポーネントです。

視覚的な UI ウィジェットではありません。
HTTP リクエストとリアクティブな状態をつなぐ **I/O ノード** です。

`@wcstack/state` と組み合わせると、`<wcs-fetch>` はパス契約を通じて直接バインドできます:

- **入力 / コマンドサーフェス**: `url`, `body`, `trigger`
- **出力ステートサーフェス**: `value`, `loading`, `error`, `status`, `objectURL`

つまり、非同期通信を HTML 内で宣言的に表現できます。UI レイヤーに `fetch()`、`async/await`、loading/error のグルーコードを書く必要はありません。

`@wcstack/fetch` は [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md)（Core / Shell / Binding Contract）アーキテクチャに従います:

- **Core** (`FetchCore`) が HTTP、abort、非同期状態を処理
- **Shell** (`<wcs-fetch>`) がその状態を DOM に接続
- **Binding Contract** (`static wcBindable`) が観測可能な `properties`、書き込み可能な `inputs`、呼び出し可能な `commands` を宣言

## なぜこれが存在するのか

多くのフロントエンドアプリで、移行が最も困難なのはテンプレートではなく、非同期ロジックです。
HTTP リクエスト、ローディングフラグ、エラー処理、リトライ、ライフサイクルのクリーンアップ。

`@wcstack/fetch` はその非同期ロジックを再利用可能なコンポーネントに移し、結果をバインド可能な状態として公開します。

`@wcstack/state` と組み合わせたフローは:

1. 状態が `url` を算出
2. `<wcs-fetch>` がリクエストを実行
3. 非同期の結果が `value`, `loading`, `error`, `status` として返る
4. UI は `data-wcs` でそれらのパスにバインド

非同期通信が命令的な UI コードではなく、**状態遷移**になります。

## インストール

```bash
npm install @wcstack/fetch
```

## クイックスタート

### 1. 状態からのリアクティブ fetch

`url` が変わると、`<wcs-fetch>` は自動的に新しいリクエストを実行します。
既にリクエストが進行中の場合、前のリクエストは abort されます。

```html
<script type="module" src="https://esm.run/@wcstack/fetch/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      users: [],
      get usersUrl() {
        return "/api/users";
      },
    };
  </script>
</wcs-state>

<wcs-fetch data-wcs="url: usersUrl; value: users"></wcs-fetch>

<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: users.*.name"></li>
  </template>
</ul>
```

`value` は最初の応答まで `null` で、束縛は付くときにそれを state へ書くので、種の `users: []` はすぐに置き換わります。`for:` は `null` では何も描きません。リストを読む getter は `this.users ?? []` と書きます。

これがデフォルトモードです:

- `url` を接続
- `value` を受け取る
- 任意で `loading`、`error`、`status` もバインド

### 2. リアクティブ URL の例

算出 URL がデータ取得を自動的に駆動します:

```html
<wcs-state>
  <script type="module">
    export default {
      filterRole: "",
      users: [],

      get usersUrl() {
        const role = this.filterRole;
        return role ? "/api/users?role=" + role : "/api/users";
      },
    };
  </script>
</wcs-state>

<select data-wcs="value: filterRole">
  <option value="">すべて</option>
  <option value="admin">Admin</option>
  <option value="staff">Staff</option>
</select>

<wcs-fetch
  data-wcs="url: usersUrl; value: users; loading: listLoading; error: listError">
</wcs-fetch>

<template data-wcs="if: listLoading">
  <p>読み込み中...</p>
</template>
<template data-wcs="if: listError">
  <p>ユーザーの読み込みに失敗しました。</p>
</template>

<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: users.*.name"></li>
  </template>
</ul>
```

### 3. `trigger` による手動実行

入力を先に準備し、後から実行したい場合は `manual` を使います。

```html
<wcs-state>
  <script type="module">
    export default {
      users: [],
      shouldRefresh: false,

      reload() {
        this.shouldRefresh = true;
      },
    };
  </script>
</wcs-state>

<wcs-fetch
  url="/api/users"
  manual
  data-wcs="trigger: shouldRefresh; value: users; loading: listLoading">
</wcs-fetch>

<button data-wcs="onclick: reload">更新</button>
```

`trigger` は **単方向のコマンドサーフェス** です:

- `true` を書き込むと `fetch()` を開始
- 完了後に自動で `false` にリセット
- リセット時に `wcs-fetch:trigger-changed` を発火

```
外部からの書き込み:  false → true   イベントなし（fetch を開始）
自動リセット:        true  → false  wcs-fetch:trigger-changed を発火
```

`true` を書き込んだ時点で `url` が空の場合（state 駆動の computed url が未確定など）、
その書き込みは **無視** されます。fetch は実行されず、`trigger` は `false` のまま、
イベントも発火しません — 4.5 からは警告します（`[wcs/command-not-ready]`、[設計メモ](#設計メモ)）。
先に `url` を設定してから改めて `true` を書き込んでください。

**`trigger` が送るのは、trigger が当たった時点で要素が持っているもの**です: その時点の `url`・`method`・`body`
と、中の `<wcs-fetch-header>` / `<wcs-fetch-body>`。1 回の更新の中で、`@wcstack/state` は束縛をパスを書いた順に
当てます — 要素をまたいでも同じで、getter の束縛は、それが読む最初のパスを書いたところで当たります
（[タイミング契約 §4.4](../../docs/timing-and-firing-contract.ja.md#44-1-回の更新の中では束縛はパスを書いた順に当たる)）。だからハンドラの中で書く順が、送られるものを決めます。
ログアウトは、終わらせるトークンをまだ運ばなければなりません — trigger を先に書きます:

```js
// <wcs-fetch url="/api/logout" method="POST" manual data-wcs="trigger: logoutTrigger">
//   <wcs-fetch-header name="Authorization" data-wcs="value: authHeader"></wcs-fetch-header>
// </wcs-fetch>
// get authHeader() { const t = this["session.token"]; return t ? "Bearer " + t : null; } とする
logout() {
  this.logoutTrigger = true; // ヘッダ付きで要求が出て…
  this.session = null;       // …その後でヘッダが外れる
},
```

逆の順（`this.session = null; this.logoutTrigger = true;`）では先にヘッダが外れ、ログアウトはヘッダなしで出ます:
サーバーはセッションを終わらせられず、何も言いません。反対の場合は、ハンドラが書くものを要る要求です —
`body`（や `url`）を先に、`trigger` を後に書きます。下の `submit()` がそうしています。

### 4. body 付きの POST

```html
<wcs-state>
  <script type="module">
    export default {
      newUser: {
        name: "",
        email: "",
      },
      submitBody: null,
      submitRequest: false,
      submitResult: null,
      submitError: null,
      submitLoading: false,

      submit() {
        // 送信のたびに（再試行も）新しいオブジェクトを作る。<wcs-fetch> は
        // 要求のたびに `body` を null に戻す。
        this.submitBody = { name: this["newUser.name"], email: this["newUser.email"] };
        this.submitRequest = true;
      },
    };
  </script>
</wcs-state>

<input data-wcs="value: newUser.name" placeholder="名前">
<input data-wcs="value: newUser.email" placeholder="メール">

<button data-wcs="onclick: submit">作成</button>

<wcs-fetch
  url="/api/users"
  method="POST"
  manual
  data-wcs="
    body: submitBody;
    trigger: submitRequest;
    value: submitResult;
    error: submitError;
    loading: submitLoading
  ">
  <wcs-fetch-header name="Content-Type" value="application/json"></wcs-fetch-header>
</wcs-fetch>

<template data-wcs="if: submitLoading">
  <p>送信中...</p>
</template>
<template data-wcs="if: submitError">
  <p>送信に失敗しました。</p>
</template>
```

`body` は**使い捨て**の入力です。`<wcs-fetch>` は送信すると `body` を `null` に戻します（[設計メモ](#設計メモ)）。だから本文は要求を始めるハンドラで作り、毎回新しいオブジェクトを代入します。フォームのオブジェクトそのもの（`body: newUser`）を束ねると、送られるのは 1 回だけです。入力は束ねたパスの*下*の `newUser.name` に書くので束縛は当て直されず、2 回目の送信は本文なしになります。エラーは出ません。`wcs-validate` はこの形を `wcs/input-nested-write` で報告します。

**要素 1 つは、一度に要求 1 本。** 同じ `<wcs-fetch>` で新しい要求を始めると実行中の要求は中断され、`true` のままの `trigger` に 2 回目の `true` を書いても同じ値として捨てられます。だから重なりうる要求には、それぞれ要素を用意します — 変更の種類（作成・更新・削除）ごとに 1 つ。全部の変更で 1 つを共有すると、素早い 2 回の変更の片方が失われます。中断するのが変更の要求（`GET`・`HEAD`・`OPTIONS` 以外のメソッド）なら、要素はそれを名指して `[wcs/fetch-request-superseded]` で警告します — クライアントで中断され、サーバーは適用したかもしれず、応答は捨てられます。

**サーバーのフィールドのエラー**（`{ errors: { name: "…" } }` 付きの `422`）は `error` に届きます。HTTP のエラーでは `error` は `{ status, statusText, body }` で、`body` は応答の本文のテキストです。getter で読みます:

```js
get fieldErrors() {
  const e = this.submitError;
  if (!e?.body) return {};
  try { return JSON.parse(e.body).errors ?? {}; } catch { return {}; }
},
```

フィールドの隣に `textContent: fieldErrors.name` を束ねます。次の要求が成功すると `error` は `null` に戻ります。

### 5. `<wcs-infinite-scroll>` による無限スクロール

`<wcs-infinite-scroll>` は一覧の後ろに置く番兵（sentinel）です。画面に入ったときに、既存の `<wcs-fetch>` を実行します。
ページ番号、次の URL、レスポンスの append などは `@wcstack/state` 側で宣言し、「次のページをいつ取りに行くか」をこのタグに任せます。

```html
<style>
  /* 番兵は、監視されるために自分の箱を持つ必要があります */
  wcs-infinite-scroll { display: block; min-height: 1px; }
</style>

<wcs-state>
  <script type="module">
    export default {
      pageSize: 20,
      page: 1, // 次に取りに行くページ
      users: [],
      noMore: false,
      listLoading: false,
      listError: null,
      $eventTokens: ["pageArrived"],
      get nextUsersUrl() {
        return "/api/users?page=" + this.page + "&limit=" + this.pageSize;
      },
      $on: {
        pageArrived(state, event) {
          const { status, value } = event.detail;
          if (status < 200 || status >= 300) return; // 失敗: ページ番号はそのまま
          state.users = state.users.concat(value);
          state.page = state.page + 1;
          if (value.length < state.pageSize) state.noMore = true; // 短いページが最後
        },
      },
    };
  </script>
</wcs-state>

<wcs-fetch
  id="next-page-fetch"
  manual
  data-wcs="url: nextUsersUrl; loading: listLoading; error: listError; eventToken.value: pageArrived">
</wcs-fetch>

<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: users.*.name"></li>
  </template>
</ul>

<wcs-infinite-scroll
  target="next-page-fetch"
  root-margin="240px 0px"
  data-wcs="disabled: noMore">
</wcs-infinite-scroll>
```

動作規約:

- 番兵が画面に入ると、target の要求を実行します。最後に実行した `url` と同じでも実行します: 利用者がスクロールで離れて戻れば、失敗した要求をもう一度試せます。
- target の `<wcs-fetch>` が `loading` 中なら実行しません。
- **番兵が画面に残っている間は、次の要求を自分で実行します**（4.24 から）:
  - 要求が飛んでいないときに target の `url` が書かれた・変わったとき —— 最初のページ（番兵はふつう、state が `url` を書くより先に報告します）と、一覧を空にする絞り込み
  - 要求が終わり、その間に `url` が変わっていたとき —— 読み込み中に打たれた絞り込み。または、応答なしで終わり（中断）、`url` が別のものになっているとき
  - 要求が終わり、ページが行を足して `url` を進めたとき —— 背の高いウィンドウ、縮小表示、短いページ: 番兵が画面の外へ出るまで続けます

  そこから同じ `url` をもう一度実行することはないので、失敗した要求は繰り返しません: 利用者がスクロールで離れて戻るか、ページ側の再試行（`trigger`）を待ちます。また、行を 1 つも足さなかった応答でそこで終わります（ページが `url` をどう変えても）—— 空の応答でページ番号を進めるページが、いつまでも取りに行くことはありません。4.23 までは、番兵が画面に入ったときにしか動きませんでした: 最初のページが読み込まれないことが多く（番兵が、state が `url` を書くより先に報告し、要求は `[wcs/command-not-ready]` で断られました）、番兵を画面に残したページが最後のページになりました。
- **target の `url` は、上のように state から書いてください。** 1 ページ目の URL を静的な属性で書くと、state が要素をバインドする前に最初の要求が始まり、その応答が `eventToken.value` のハンドラより先に届くことがあります（Firefox）。
- **絞り込みが変わったら、取りに行っているページを中断します。** `manual` の `<wcs-fetch>` は、`url` が変わっても飛んでいる要求を中断しません: 前の絞り込みで頼んだページは届き、その行が新しい一覧に入ります。`<wcs-fetch>` に `command.abort: $command.cancelPage` を束ね、絞り込みを変えるハンドラの最初で emit してから（コマンドはその場で走ります）、一覧を空にしてページ番号を戻してください —— 新しい一覧の最初のページは、要素が取りに行きます:

  ```javascript
  setFilter(event) {
    this.$command.cancelPage.emit(); // 取りに行っているページは、前の一覧のもの
    this.filter = event.target.value;
    this.users = [];
    this.page = 1;
    this.noMore = false;
  },
  ```
- **センチネルはリストの直後、読み込み中に出すスピナーやメッセージより上に置きます。** センチネルを動かすのが行だけになります。リクエストの開始とともにセンチネルの上に差し込まれるスピナーは、センチネルを押し下げてマージンの外へ出し、続いているスクロールが戻します。要素から見るとこれはセンチネルがもう一度画面に入ったことなので、その間に失敗したリクエストをもう一度取りに行きます。
- `once` は厳密な一回限りです。一度発火した後は属性を変更しても再監視しません
- `target` の id が未解決、または対象が `<wcs-fetch>` でない場合は何も読み込まず、`target` の値ごとに 1 回 `[wcs/infinite-scroll-target]` で警告します

主な属性:

- `target`: 実行する `<wcs-fetch>` の `id`
- `root`: スクロールコンテナ。その `id`、または（4.24 から）`<wcs-intersect root>` と同じくセレクタ。未指定時は viewport。4.24 から、見つからない root と、スクロールしない root（`overflow: visible` —— 中にあるものがすべて画面内として数えられ、ページが次々に読み込まれます）は、値ごとに 1 回 `[wcs/infinite-scroll-root]` で警告します。それまでは、見つからない root の代わりに黙って viewport が使われました
- `root-margin`: 先読み距離。`IntersectionObserver` の `rootMargin` に渡します: 長さはそれぞれ `px` か `%` 付きで書きます。単位の無い長さ（`200`、`0 0 900 0`。`0` だけでも）はブラウザが拒み、何も読み込まれません: 4.24 から、要素が `[wcs/root-margin-unit]`（lint と同じ code）で警告します。それまでは、ブラウザの例外が要素から捕まえられずに出ました
- `threshold`: 交差しきい値（`0` 〜 `1`）。未指定時は `0`
- `disabled`: 監視を停止
- `once`: 最初の実行後に監視を解除し、その後は再武装しない

## ステートサーフェス vs コマンドサーフェス

`<wcs-fetch>` は 2 種類のプロパティを公開します。

### 出力ステート（バインド可能な非同期状態）

現在のリクエストの結果を表す、主な観測サーフェスです:

| プロパティ | 型 | 説明 |
|------------|------|------|
| `value` | `any` | レスポンスデータ。**HTTP エラー時（status >= 400）は `null` にリセット** |
| `loading` | `boolean` | リクエスト実行中は `true` |
| `error` | `WcsFetchHttpError \| Error \| null` | HTTP またはネットワークエラー |
| `status` | `number` | HTTP ステータスコード |
| `objectURL` | `string \| null` | `response-type="blob"` のレスポンスに対する管理された object URL。それ以外は `null`。新しいレスポンスごとに、5.3（未リリース）からは要素が文書から外れたときにも revoke するため（5.2 までは次のレスポンスまで残った）、ライフサイクル管理なしで `<img src>` に直接バインドできる。要素のある所で表示する |
| `errorInfo` | `WcsIoErrorInfo \| null` | 直近の失敗の serializable な taxonomy（安定 `code` / `phase` / `recoverable`）、または `null`。追加的で `error` の shape は不変。`wcs-fetch:error-info-changed` を発火 |

> **注意:** HTTP エラー時は `value` が `null` にリセットされ、`status` にエラーコードが
> 入ります。`error` を観測せず `value` のみをバインドしている場合、リクエスト失敗時に
> 直前の成功値が消えます。失敗を明示的に扱うには `error` をバインドしてください。

**`value` がどの応答か、リクエストがいつ終わったか。** `value` は次の応答が届くまで前の応答のままです。新しい `url` で要求が進んでいる間も、`url` が空になっても（ルートを出た、getter がその間 `null` を返した）消えません — 戻ってきたとき、新しい応答が届くまでは前の項目の応答が入っています。`value` を「このページの項目」として読むページは、そうであることを確かめてください（`v && v.id === this.entryId`）。また `value` と `status` は state の出力なので、同じ値をもう一度書いてもバインディングも `$watch` も発火しません。`status` への `$watch` は、`204` を返す 1 回目の `DELETE` は見ますが、2 回目は見ません。応答ごとに動くには応答のイベントを受けてください — `eventToken.value: done` と `$on: { done(state, event) { … } }`: `event` は `wcs-fetch:response` で、`detail` は `{ value, status, objectURL }`。HTTP のエラーも含めて応答ごとに、`loading` が `false` になる前に送られます — あるいは `loading` が `true` から `false` になるのを見て `error` を読んでください。

### 入力 / コマンドサーフェス

HTML、JS、または `@wcstack/state` バインディングからリクエスト実行を制御します:

| プロパティ | 型 | 説明 |
|------------|------|------|
| `url` | `string` | リクエスト URL |
| `body` | `any` | リクエストボディ（`fetch()` 後に `null` にリセット） |
| `trigger` | `boolean` | 単方向の実行トリガー |
| `manual` | `boolean` | 接続時 / URL 変更時の自動実行を無効化 |

**`null` と `undefined`。** 属性に対応する入力（`url`・`method`・`target`・`manual`・`responseType`）は、`null` を「クリア」として扱います。属性を外し、入力は既定値に戻ります。`undefined` は「値が無い」で、属性を最初の書き込みの前の状態 — マークアップに書かれた値、無ければ属性なし — に戻します。どちらも文字列 `"null"` / `"undefined"` として書くことはありません（`@wcstack/state` は 5.0 から、値の後の `undefined` を書きます。React 19 は値のあった prop を外したときに書き、直接の代入でも届きます）。`body` はどちらも「JS の body なし」、`trigger` はどちらも無視します。

### コマンドに url を渡す

`fetch(url, init)` は、渡されたもので要求を 1 回実行し、要素の属性は変えません。コマンドトークンが運ぶのがこれです（4.24 から）:

```html
<wcs-fetch manual data-wcs="command.fetch: $command.loadUsers; value: users"></wcs-fetch>
```

```javascript
loadPage(event, page) {
  this.$command.loadUsers.emit("/api/users?page=" + page);
},
save() {
  this.$command.saveUser.emit("/api/users/" + this.user.id, { method: "PUT", body: this.user });
},
```

- `url` はその要求のものです: 文字列、または（4.26 から）`URL`。渡さないとき、またはそれ以外のものがその位置にあるときは、要素自身の `url` を取りに行き（無ければ何もしません）、`init` は無視します。`onclick: $command.x` のバインディングが先頭に渡すイベントと空文字は、黙って無視します。4.26 から、それ以外の値 —— 数やオブジェクト（url の位置に emit した行の id など）—— は `[wcs/fetch-url-argument]` を警告し、何を渡したかを言います（要素ごと・値の種類ごとに 1 回）。4.25 までは何も言わず、要素に `url` が無ければ何も起きませんでした。
- `init.method` は要素の `method` の代わりになり、`init.headers` は `<wcs-fetch-header>` のヘッダに足され（同じ名前は置き換え）、`init.body` は要素の `body` の代わりに送られます。そのとき要素の `body` は次の要求まで残ります。
- **なぜあるのか。** `@wcstack/state` 4.x まで、コマンドは同じ更新のバインディングより先に走りました。`url: pageUrl; command.fetch: $command.load` と書き、ハンドラが `pageUrl` の読む値を変えて同時に `load` を emit すると、変更**前**の url を取りに行きました —— 一覧が 1 ページ遅れ、何も知らせませんでした。5.0 からは、emit の前に書いた要素の入力を state が先に当てるので、この形でも新しい url を取りに行きます。url をコマンドに渡す形は、どの版でも動きます。4.23 までの `fetch()` は引数を無視しました。
- こうして渡した url は「最後に取りに行った url」として数えます: その後で同じ url を要素に書くバインディングが、もう一度取りに行くことはありません。

## `:state()` による CSS スタイリング

`<wcs-fetch>` は 2 つの boolean 出力ステートを
[`ElementInternals` の `CustomStateSet`](https://developer.mozilla.org/ja/docs/Web/API/CustomStateSet)
に反映します。そのため `data-wcs` バインディングやクラスの手動トグルなしに、CSS の
`:state()` 疑似クラスで直接スタイリングできます。

| ステート | on になる条件 |
|----------|----------------|
| `loading` | `wcs-fetch:loading-changed` が `true` で発火（`false` でクリア） |
| `error` | `wcs-fetch:error` が非 `null` の detail で発火（`null` でクリア） |

```css
wcs-fetch:state(loading) ~ .spinner { display: block; }
wcs-fetch:state(loading) ~ .spinner { display: none; } /* デフォルト */

form:has(wcs-fetch:state(error)) .banner { display: block; }
```

属性やクラスと異なり `:state()` は要素の外部から書き込めないため、この出力ステートが
入力と混同される心配がありません。

**対応ブラウザ**（新構文 `:state(x)`）: Chrome/Edge 125+、Safari 17.4+、Firefox 126+。
非対応の環境ではステートが一切 set されないだけです — `:state()` セレクタがマッチしなく
なりますが、`<wcs-fetch>` 自体は通常どおり動作し続けます（graceful degradation・never-throw）。

**SSR:** `:state()` は HTML にシリアライズできないため、サーバーレンダリングされた
マークアップの初期ペイントにはこれらのステートは乗りません（`@wcstack/server` は無改変）。
ハイドレーション前の見た目を制御したい場合は、代わりに `wcs-fetch:not(:defined)` と組み合わせてください。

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
  <wcs-fetch url="/api/users" debug-states></wcs-fetch>
  ```

**CSS は `data-wcs-state-*` ではなく `:state()` に書いてください。** ミラーされた
属性は、DevTools を開いた状態でステート変化を可視化するためだけのものであり、
スタイリング用の正式なフックではありません。

## アーキテクチャ

`@wcstack/fetch` は CSBC アーキテクチャに従います。

### Core: `FetchCore`

`FetchCore` は純粋な `EventTarget` クラスです。
以下を内包します:

- HTTP 実行
- abort 制御
- 非同期状態遷移
- 観測可能な状態と呼び出し可能なコマンドの `wc-bindable-protocol` 宣言

`EventTarget` と `fetch` をサポートする任意のランタイムでヘッドレスに動作します。

### Shell: `<wcs-fetch>`

`<wcs-fetch>` は `FetchCore` の薄い `HTMLElement` ラッパーです。
以下を追加します:

- 属性 / プロパティマッピング
- DOM ライフサイクル統合
- `trigger` などの宣言的実行ヘルパー
- DOM 向け設定とコマンドプロパティのための `wc-bindable-protocol` inputs

この分離により、非同期ロジックのポータビリティを保ちながら、`@wcstack/state` のような DOM ベースのバインディングシステムとの自然な連携を可能にしています。

### Target injection

Core は **target injection** により Shell 上で直接イベントを発火するため、イベントの再ディスパッチは不要です。

## ヘッドレス利用（Core 単体）

`FetchCore` は DOM なしで単体利用できます。`static wcBindable` を宣言しているため、`@wc-bindable/core` の `bind()` で状態をサブスクライブできます — フレームワークアダプタと同じ仕組みです:

```typescript
import { FetchCore } from "@wcstack/fetch";
import { bind } from "@wc-bindable/core";

const core = new FetchCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

await core.fetch("/api/users");

unbind();
```

Node.js、Deno、Cloudflare Workers など、`EventTarget` と `fetch` が利用可能な環境で動作します。

Core の構造サーフェスは wcstack I/O ノード横断の規範です([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.ja.md))。要素なしで signals に束縛するには [@wcstack/signals — Core を直接束縛する](../signals/README.ja.md#core-を直接束縛する要素なし) を参照。

## Capability と error taxonomy

**`errorInfo`** は追加的な wc-bindable プロパティです（上のプロパティ表を参照）。既存の
`error` プロパティ／イベントの shape は**不変**で、`errorInfo` は直近の失敗の serializable な
taxonomy（`WcsIoErrorInfo`、shape は [TypeScript 型](#typescript-型)）を投影し、破壊的変更
なしに DevTools やアダプタが失敗を分類できるようにします。

関連する 2 つのシグナルは `FetchCore` の **Core 限定 opt-in getter** です（`wc-bindable` の
`properties` ではないため `data-wcs` のバインド対象ではありません）:

| Getter | 型 | 説明 |
|--------|-----|------|
| `supported` | `boolean` | 必須 capability（`web.fetch`）が**今**利用可能か — User-Agent ではなく利用直前の feature detection で判定 |
| `platformAssessment` | `PlatformAssessment` | capability の完全な assessment（availability / readiness / preconditions）。利用直前に probe |

feature detection はリクエスト開始の直前に行い、module 評価時には行いません
（SSR / worker でも `FetchCore` の import が安全）:

- `web.fetch` が**欠如**（古いランタイム / 一部 SSR / ヘッドレス）の場合、`fetch()`
  はリクエストを**開始せず**、`errorInfo.code === "capability-missing"` を出して
  `error` に対応メッセージを設定します（汎用のネットワークエラー経路は通りません）。
- `web.abort-controller` が**欠如**の場合、リクエストは **degraded** で動作します
  （native abort signal なし）。supersede / dispose は機能し、
  `platformAssessment.readiness` は `"degraded"` になります。

## URL の監視

`<wcs-fetch>` はデフォルトで以下のタイミングに自動的にリクエストを実行します:

1. DOM に接続され、`url` が設定されているとき
2. `url` が変更されたとき — 間で `url` が空になっていれば、最後に送った url へ戻るときも（ルートを出て入り直した、getter がその間 `null` を返した）。その要求が成功していても失敗していても

間に何も挟まずに最後に送った url を書き直すのは変更ではありません（再評価はすべての入力を書き直すため）。送り直すには `trigger` か `fetch()` を使います。

メソッドは設定したままで、`body` は 1 回だけ送られます。そのため、url で読み込み、`method` + `body` + `trigger` で投稿する 1 つの要素は、次の url の変化を本文の無い `POST` で送ります。そうなるときは警告します（`[wcs/fetch-auto-unsafe]`）: 読み込みと変更のそれぞれに別の `<wcs-fetch>` を使ってください。

2 回目の送信には、本文をもう一度書く必要があります。束縛は、最後に書いた値と同じ値を書きません。そのため、同じ JSON 文字列を書く再送は要素に届かず、`POST` が本文なしで出ます。毎回、新しいオブジェクトを書いてください（`this.payload = { ...entry }`）— オブジェクトは必ず変更になります。または、2 回の送信の間に `null` を書きます。4.23 から、同じ要素が本文のある要求を出した後で、`trigger` か `fetch()` が `POST`・`PUT`・`PATCH` を本文なしで送ると、1 回警告します（`[wcs/fetch-body-gone]`）。4.22 までは何も言いませんでした。

**取り外しではなく、移動。** 4.23 から、ブラウザが `moveBefore()` で動かした `<wcs-fetch>` — `@wcstack/state` が並べ替えるリストの行の中、Chromium 133 以降と Firefox 144 以降 — は、進行中の要求を続けます。4.22 までは、移動が何も知らせずに要求を中断し、url があれば送り直していました。要素を取り出して入れ直すところ（Safari、`insertBefore`）では、今までどおり切断になります（[docs/timing-and-firing-contract.ja.md §25](../../docs/timing-and-firing-contract.ja.md)）。

URL 変更時にリクエストが進行中の場合、前のリクエストは自動的に abort されてから新しいリクエストが開始されます。

`manual` 属性を設定すると自動実行が無効になり、`fetch()` メソッドや `trigger` プロパティで明示的に制御できます。

> **Note (v1.13 以降):** 自動 fetch は同期実行ではなく microtask に遅延されます。
> 同一 tick 内の複数の入力書き込み（例: `...:` spread が `url` と `manual` を順に
> 書く場合）は最終的な要素状態に対する 1 回の判定に集約され、変化のない `url` の
> 再書き込みでは再 fetch しません。接続時の fetch を待つには
> `connectedCallbackPromise` を使ってください — `appendChild` 直後に `promise` を
> 同期的に読むと、自動 fetch ではなく初期の解決済み Promise を掴みます。明示的な
> トリガ（`fetch()`、`trigger`、`fetch` コマンド）は影響を受けず、即時実行のままです。

要素が後から始めた要求 — 接続の後に束縛が書いた `url` — を待つには `pendingPromise` を読みます: 実行中（または始める直前）の要求で、成功でも失敗でも決着します。無ければ `null` です。4.3 から、[`@wcstack/server`](../server/README.ja.md#カスタム要素の待機) はページを直列化する前にこれを待ちます（クラスが `static hasPendingPromise = true` を宣言します）。 5.2 から、[`@wcstack/server-lite`](../server-lite/README.ja.md#wcs-fetch-と-wcs-router) が、`@wcstack/fetch/server-lite` の `fetchElements` を使って、同じことを DOM なしで行います。

## プログラムからの利用

```javascript
const fetchEl = document.querySelector("wcs-fetch");

// JS API 経由で body を設定（<wcs-fetch-body> より優先）
fetchEl.body = { name: "田中" };
await fetchEl.fetch();
// 注意: body は fetch() 後に自動で null にリセットされます。
// 再度送信する場合は、毎回 body を設定してください。

console.log(fetchEl.value);   // レスポンスデータ
console.log(fetchEl.status);  // HTTP ステータスコード
console.log(fetchEl.loading); // boolean
console.log(fetchEl.error);   // エラー情報 or null
console.log(fetchEl.body);    // null（fetch 後にリセット済み）
```

## HTML リプレースモード

`target` を設定すると、`<wcs-fetch>` は対象要素の `innerHTML` を差し替えます。

```html
<div id="content">初期コンテンツ</div>
<wcs-fetch url="/api/partial" target="content"></wcs-fetch>
```

このモードはシンプルなフラグメント読み込みに便利ですが、`@wcstack/state` との**ステート駆動**な利用とは別の機能です。

> **セキュリティ注意:** レスポンスはサニタイズせずに `targetElement.innerHTML`
> へ直接代入されます。`target` は自分で管理する信頼できるエンドポイントの
> フラグメントにのみ使用してください。信頼できない HTML は XSS の温床になり得ます
> （イベントハンドラ属性など）。信頼できない／ユーザー由来のコンテンツは、`value`
> を state にバインドして `@wcstack/state` のテキストバインディング経由で描画して
> ください。

レスポンスをサニタイズするには Trusted Types の policy を注入します。Trusted Types が
強制されているかどうかに関係なく、どのエンジンでも適用されます:

```js
import { setTrustedTypesPolicy } from "@wcstack/fetch";

// RETURN_TRUSTED_TYPE は Trusted Types がある環境では TrustedHTML を、無い環境では
// 文字列を返す。ただの文字列を返す policy は強制下では受け付けられない。
setTrustedTypesPolicy({
  createHTML: (html) => DOMPurify.sanitize(html, { RETURN_TRUSTED_TYPE: true }),
});
```

`require-trusted-types-for 'script'` 下では、このモードには policy が**必須**です。
`@wcstack/fetch` はレスポンスを identity policy で署名しません（それはページが要求した
ルールを無効化することになるため）。詳細は [csp.ja.md](../../docs/csp.ja.md) の §7 を参照。

## オプションの DOM トリガー

`autoTrigger` が有効（デフォルト）の場合、`data-fetchtarget` 属性を持つ要素のクリックで対応する `<wcs-fetch>` が実行されます:

```html
<button data-fetchtarget="user-fetch">ユーザー読み込み</button>
<wcs-fetch id="user-fetch" url="/api/users"></wcs-fetch>
```

イベント委譲を使用しているため、動的に追加された要素でも動作します。`closest()` API により、ネストされた子要素（ボタン内のアイコン等）のクリックも検出します。

一致したクリックは fetch 実行前に `event.preventDefault()` を呼ぶため、要素の既定動作は抑制されます。これは「遷移せずにリクエストを発火する」という典型ユースケースのための意図的な挙動です。既定動作も併せて行いたい要素（本物の `<a href>` リンクやフォーム送信ボタン等）には `data-fetchtarget` を付けないでください（遷移／送信がキャンセルされます）。`<button type="button">` の使用を推奨します。

指定した id に一致する要素が存在しない場合、または一致した要素が `<wcs-fetch>` でない場合、クリックは無視されます（エラーは発生しません）。

これは便利機能です。
wcstack アプリケーションでは、**`trigger` によるステート駆動のトリガー**が通常の主要パターンです。

## 要素一覧

### `<wcs-fetch>`

| 属性 | 型 | デフォルト | 説明 |
|------|------|------------|------|
| `url` | `string` | — | リクエスト URL |
| `method` | `string` | `GET` | HTTP メソッド |
| `target` | `string` | — | HTML リプレース対象の DOM 要素 id |
| `manual` | `boolean` | `false` | 自動実行を無効化 |
| `response-type` | `"auto" \| "json" \| "text" \| "blob" \| "arrayBuffer"` | `auto` | レスポンスボディの読み取り方。`auto` は Content-Type を推測し、`blob` は加えて管理された `objectURL` を発行する。`target`（HTML リプレース）が優先される `HEAD` の要求と `204` / `205` の応答にはボディが無い: 型によらず、`value` は `null` で、`status` が入る。4.26 から、`auto` と `json` の `204` / `205` もそう扱う —— 4.25 までは、`Content-Type: application/json` の付いた `204` を JSON として読み、ネットワークの失敗（`status` 0、`errorInfo.code` `network`）として報告していた。4.25 以前に固定したページでは `response-type="text"` を付ける。 |

| プロパティ | 型 | 説明 |
|------------|------|------|
| `value` | `any` | レスポンスデータ |
| `loading` | `boolean` | リクエスト実行中は `true` |
| `error` | `WcsFetchHttpError \| Error \| null` | エラー情報 |
| `status` | `number` | HTTP ステータスコード |
| `objectURL` | `string \| null` | `response-type="blob"` のレスポンスに対する管理された object URL。それ以外は `null` |
| `errorInfo` | `WcsIoErrorInfo \| null` | 直近の失敗の serializable な taxonomy（安定 `code` / `phase` / `recoverable`）、または `null` |
| `responseType` | `"auto" \| "json" \| "text" \| "blob" \| "arrayBuffer"` | レスポンスボディの解釈（`response-type` 属性を背後に持つ） |
| `body` | `any` | リクエストボディ（`fetch()` 後に `null` にリセット） |
| `trigger` | `boolean` | `true` を設定すると fetch を実行 |
| `manual` | `boolean` | 明示的実行モード |

| メソッド | 説明 |
|----------|------|
| `fetch(url?, init?)` | HTTP リクエストを実行。引数なしなら要素自身の要求。4.24 から、`url` と `init`（`{ method?, headers?, body? }`）はその要求だけのもの —— [コマンドに url を渡す](#コマンドに-url-を渡す) |
| `abort()` | 実行中のリクエストをキャンセル |

### `<wcs-fetch-header>`

リクエストヘッダを定義。`<wcs-fetch>` の子要素として配置。要求を始めるときに読まれる。

| 属性 / プロパティ | 型 | 説明 |
|------|------|------|
| `name` | `string` | ヘッダ名 |
| `value` | `string` | ヘッダ値。`value` 属性が無ければヘッダは送らない（空の `value=""` は送る） |

`name` と `value` はプロパティでもあり、属性へ反映する（`null` は属性を外し、`undefined` はマークアップの値に戻す）。だからヘッダを state から渡せる:

```html
<wcs-fetch url="/api/me" data-wcs="...: me">
  <wcs-fetch-header name="Authorization" data-wcs="value: authHeader"></wcs-fetch-header>
</wcs-fetch>
<!-- get authHeader() { return this.token ? `Bearer ${this.token}` : null; } -->
```

`authHeader` が `null` の間、要求は `Authorization` ヘッダ無しで出る。**state の値（トークンや id）が要る要求は、`url` も state から渡す**（`data-wcs="url: meUrl"` と、トークンが揃うまで `null` を返す getter）。I/O のパッケージは `@wcstack/state` より先に読み込まれるので、`url` をリテラルで書いた `<wcs-fetch>` は、ページの読み込みで state がヘッダを入れる前に要求を出す — ルートの中身の中でも同じ。

### `<wcs-fetch-defaults>`

5.1 から。ページのすべての `<wcs-fetch>` の、同じオリジンへの要求に足すヘッダーです。サーバーが応答を選ぶ `Accept` や、CSRF のトークンに使います。`<wcs-fetch-header>` を直下に入れて、`<body>` の始めの方に置きます:

```html
<wcs-fetch-defaults>
  <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
  <wcs-fetch-header name="X-CSRF-Token" data-wcs="value: csrfToken"></wcs-fetch-header>
</wcs-fetch-defaults>
```

- **同じオリジンだけ。** スキーム・ホスト・ポートのどれかが違う要求には足しません。`url` が変わったせいでトークンが第三者へ渡ることはありません。URL はブラウザと同じに解決します（`<base href>` も見ます）。別のオリジンへの要求のヘッダーは、その `<wcs-fetch>` に書いてください。リダイレクトはブラウザがたどります: 要求のヘッダーは、ほかのヘッダーと同じく、別のオリジンへのリダイレクトにも付いて行きます（`Authorization` を除く）。
- 文書全体に効きます。shadow root の中の要素と、`<wcs-infinite-scroll>` の要求にも効きます。`<wcs-upload>` は読みません: `<wcs-upload-header>` を使ってください。
- 同じ名前なら、`<wcs-fetch>` 自身の `<wcs-fetch-header>` が既定に勝ち、コマンドの `init.headers` がその両方に勝ちます。名前の大文字・小文字は問いません。
- 要求を始めるときに読むので、束ねた値はその時点のものです。`value` の無いヘッダーは送りません。`<wcs-fetch-defaults>` が複数あれば、後につながったものが勝ちます。
- 再試行はしません: 401 や 419 は、今までどおり `error` に入ります。

Laravel は、`Accept` が JSON を求めていないと、検証の失敗に 422 ではなくリダイレクトで答えます。上のヘッダーが無いと、その行き先のページが成功として届きます。

### `<wcs-fetch-body>`

リクエストボディを定義。`<wcs-fetch>` の子要素として配置。

| 属性 | 型 | デフォルト | 説明 |
|------|------|------------|------|
| `type` | `string` | `application/json` | Content-Type |

要素のテキストコンテンツがボディとして送信されます。

例:

```html
<wcs-fetch url="/api/users" method="POST">
  <wcs-fetch-header name="Authorization" value="Bearer token123"></wcs-fetch-header>
  <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
  <wcs-fetch-body type="application/json">
    {"name": "田中", "email": "tanaka@example.com"}
  </wcs-fetch-body>
</wcs-fetch>
```

**タグを自分で定義するとき。** `@wcstack/fetch/auto` はパッケージのタグをすべて定義します。タグを自分で定義するページ — autoloader の包みのモジュールや、スコープ付きのレジストリ — は、補助のタグも定義する必要があります。4.6 から、パッケージはそのクラス `WcsFetchHeader` と `WcsFetchBody`（5.1 からは `WcsFetchDefaults` も）を、`WcsFetch` と `WcsInfiniteScroll` と並べて出します。定義されていない `<wcs-fetch-header>` や `<wcs-fetch-body>` は素の要素で、そのヘッダーや本文は送られません。そのとき `<wcs-fetch>` が 1 回警告します（`[wcs/fetch-helper-undefined]`）。autoloader では、`/auto` を読み込む包みがタグをまとめて定義します（[autoloader の README](../autoloader/README.ja.md#wcstack-自身のタグを読み込む)）。

## wc-bindable-protocol

`FetchCore` と `<wcs-fetch>` はどちらも wc-bindable-protocol に準拠しており、プロトコル対応の任意のフレームワークやコンポーネントと相互運用できます。

宣言は wc-bindable インターフェースモデルの全体に従い、3 つの独立したサーフェスを持ちます:

- **`properties`** — `bind()` がサブスクライブする観測可能な出力（`value`, `loading`, `error`, `status`, `objectURL`, `errorInfo`、および Shell の `trigger`）
- **`inputs`** — 設定可能なサーフェス（`url`, `method`, …）。ツールやコード生成、リモートプロキシが読み取る宣言的メタデータ
- **`commands`** — 呼び出し可能なメソッド（`fetch`, `abort`）。`@wcstack/state` のようなバインディングシステムが名前で呼び出せる

プロトコルに従い、コアの `bind()` が解釈するのは `properties` のみです。`inputs` / `commands`（および `attribute` / `async` ヒント）は記述的なものであり、暗黙の双方向データフローを生成することは**ありません**。

### Core (`FetchCore`)

`FetchCore` は任意のランタイムからサブスクライブできるバインド可能な非同期状態と、ポータブルな input/command サーフェスを宣言します:

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "value",   event: "wcs-fetch:response",
      getter: (e) => e.detail.value },
    { name: "loading", event: "wcs-fetch:loading-changed" },
    { name: "error",   event: "wcs-fetch:error" },
    { name: "status",  event: "wcs-fetch:response",
      getter: (e) => e.detail.status },
    { name: "objectURL", event: "wcs-fetch:response",
      getter: (e) => e.detail.objectURL },
    { name: "errorInfo", event: "wcs-fetch:error-info-changed" },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
  ],
  commands: [
    { name: "fetch", async: true },
    { name: "abort" },
  ],
};
```

ヘッドレスの利用者は `core.fetch(url)` を直接呼ぶため、`trigger` は不要です。

### Shell (`<wcs-fetch>`)

Shell は Core の宣言を `trigger` 出力と DOM 駆動の input サーフェスで拡張します。`commands`（`fetch` / `abort`）はそのまま継承されます:

```typescript
static wcBindable = {
  ...FetchCore.wcBindable,
  properties: [
    ...FetchCore.wcBindable.properties,
    { name: "trigger", event: "wcs-fetch:trigger-changed" },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
    { name: "target" },
    { name: "manual" },
    { name: "body" },
    { name: "responseType" },
    { name: "trigger" },
  ],
};
```

Shell の inputs は意図的に `attribute` ヒントを持ちません。各セッター（`url`, `method`, `target`, `manual`, `responseType`）はすでに対応する属性へ反映されるため、`inputs[].attribute` をミラーするバインディングシステムでは属性が二重に設定されてしまうからです。

## TypeScript 型

```typescript
import type {
  WcsFetchHttpError, WcsFetchCoreValues, WcsFetchValues, WcsIoErrorInfo
} from "@wcstack/fetch";
```

```typescript
// HTTP エラー（status >= 400）
interface WcsFetchHttpError {
  status: number;
  statusText: string;
  body: string;
}

// serializable な失敗 taxonomy（`errorInfo` プロパティの値）
interface WcsIoErrorInfo {
  code: string; // 安定コード: "capability-missing" | "invalid-argument" | "network" | "http-error" | "timeout" | "aborted"
  phase: "probe" | "start" | "execute" | "decode" | "commit" | "dispose";
  recoverable: boolean;
  capabilityId?: string;
  message: string;
}

// Core（ヘッドレス）— 6 つの非同期状態プロパティ
// T のデフォルトは unknown。型引数を渡すと value が型付けされる
interface WcsFetchCoreValues<T = unknown> {
  value: T;
  loading: boolean;
  error: WcsFetchHttpError | Error | null;
  status: number;
  objectURL: string | null; // responseType:"blob" のレスポンスに対する管理された object URL。それ以外は null
  errorInfo: WcsIoErrorInfo | null; // 直近の失敗の serializable な taxonomy。それ以外は null
}

// Shell（<wcs-fetch>）— Core を拡張し trigger を追加
interface WcsFetchValues<T = unknown> extends WcsFetchCoreValues<T> {
  trigger: boolean;
}
```

## なぜ `@wcstack/state` とうまく連携するのか

`@wcstack/state` は UI と状態の唯一の契約としてパス文字列を使います。
`<wcs-fetch>` はこのモデルに自然に適合します:

- 状態が `url` を算出
- `<wcs-fetch>` がリクエストを実行
- 非同期の結果が `value`, `loading`, `error`, `status` として返る
- UI は fetch のグルーコードを書かずにそれらのパスにバインド

非同期処理が通常の状態更新と同じように見えるようになります。

## フレームワーク連携

`<wcs-fetch>` は CSBC の `wc-bindable-protocol` 契約を公開するため、`@wc-bindable/*` の薄いアダプタを通じて任意のフレームワークで動作します。

### React

```tsx
import { useWcBindable } from "@wc-bindable/react";
import type { WcsFetchValues } from "@wcstack/fetch";

interface User { id: number; name: string; }

function UserList() {
  const [ref, { value: users, loading, error }] =
    useWcBindable<HTMLElement, WcsFetchValues<User[]>>();

  return (
    <>
      <wcs-fetch ref={ref} url="/api/users" />
      {loading && <p>読み込み中...</p>}
      {error && <p>エラー</p>}
      <ul>
        {users?.map((user) => (
          <li key={user.id}>{user.name}</li>
        ))}
      </ul>
    </>
  );
}
```

### Vue

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";
import type { WcsFetchValues } from "@wcstack/fetch";

interface User { id: number; name: string; }

const { ref: users, values } = useWcBindable<HTMLElement, WcsFetchValues<User[]>>();
</script>

<template>
  <wcs-fetch ref="users" url="/api/users" />
  <p v-if="values.loading">読み込み中...</p>
  <p v-else-if="values.error">エラー</p>
  <ul v-else>
    <li v-for="user in values.value" :key="user.id">{{ user.name }}</li>
  </ul>
</template>
```

テンプレート ref は静的に名前で書きます（`ref="users"`）。`<script setup>` の `:ref="…"` には ref が剥がされた値（`null`）が渡り、アダプターは束縛しません。

### Svelte

```svelte
<script>
import { wcBindable } from "@wc-bindable/svelte";

let users = $state(null);
let loading = $state(false);
</script>

<wcs-fetch url="/api/users"
  use:wcBindable={{ onUpdate: (name, v) => {
    if (name === "value") users = v;
    if (name === "loading") loading = v;
  }}} />

{#if loading}
  <p>読み込み中...</p>
{:else if users}
  <ul>
    {#each users as user (user.id)}
      <li>{user.name}</li>
    {/each}
  </ul>
{/if}
```

### Solid

```tsx
import { createWcBindable } from "@wc-bindable/solid";
import type { WcsFetchValues } from "@wcstack/fetch";

interface User { id: number; name: string; }

function UserList() {
  const [values, directive] = createWcBindable<WcsFetchValues<User[]>>();

  return (
    <>
      <wcs-fetch ref={directive} url="/api/users" />
      <Show when={!values.loading} fallback={<p>読み込み中...</p>}>
        <ul>
          <For each={values.value}>{(user) => <li>{user.name}</li>}</For>
        </ul>
      </Show>
    </>
  );
}
```

### Vanilla — `bind()` を直接利用

```javascript
import { bind } from "@wc-bindable/core";

const fetchEl = document.querySelector("wcs-fetch");

bind(fetchEl, (name, value) => {
  console.log(`${name} changed:`, value);
});
```

## 設定

```javascript
import { bootstrapFetch } from "@wcstack/fetch";

bootstrapFetch({
  autoTrigger: true,
  triggerAttribute: "data-fetchtarget",
  tagNames: {
    fetch: "wcs-fetch",
    fetchHeader: "wcs-fetch-header",
    fetchBody: "wcs-fetch-body",
    fetchDefaults: "wcs-fetch-defaults",
  },
});
```

`bootstrapFetch()` は、持っていないオプション、既定値と型の違う値（`null` や、オブジェクトの所の配列を含む）、定義していない `tagNames` のキー、文字列でないタグ名で例外を投げます。当てる前にすべてのオプションを確かめるので、投げたときは何も当てません。値が `undefined` のオプションは飛ばします。

## 設計メモ

- `value`、`loading`、`error`、`status`、`objectURL`、`errorInfo` は **出力ステート**
- `url`、`body`、`response-type`、`trigger` は **入力 / コマンドサーフェス**
- `response-type`（既定 `auto`）はレスポンスボディの読み取り方を選ぶ。`blob` は加えて管理された `objectURL`（新しいレスポンスごと / dispose 時に revoke）を発行する。`target`（HTML リプレースモード）が優先される
- `trigger` は意図的に単方向: `true` を書き込むと実行、リセットで完了を通知。`url` が空のまま `true` を書き込んだ場合は無視される（fetch なし・イベントなし・フラグは `false` のまま）。4.5 から警告する（`[wcs/command-not-ready]`）。リクエストをまた送るまで 1 回（4.8 から。それまでは要素ごとに 1 回）。1 つの `data-wcs` では `trigger` を `url` の後に書くこと（束縛は書いた順に当たる）。更新では、順はパスを書いた順で、要素をまたいでも同じ。`trigger` は当たった時点で要素が持つ入力・ヘッダ・本文を送る（[`trigger` による手動実行](#3-trigger-による手動実行)）
- HTTP エラー時（status >= 400）は `value` が `null` にリセットされ、`status` にエラーコードが入る — `value` のみのバインドでは直前の値が消えるため、失敗検知には `error` をバインドする
- ネットワークエラー時（HTTP レスポンスなし — DNS 失敗・オフライン・CORS など）は `value` が `null`、`status` が `0` にリセットされ、`error` に投げられた `Error` が入る。HTTP エラーと同様、直前の成功時の value/status は残らない
- `method="HEAD"` は仕様上ボディを持たないためレスポンスボディの読取をスキップする。`value` は `null` のままで `status` のみ通知される
- `body` は `fetch()` 呼び出しごとに `null` にリセット — 再送信時は毎回設定が必要
- `manual` は実行タイミングを明示的に制御したい場合に有用
- HTML リプレースモードはオプション。wcstack の主要パターンはステート駆動バインディング

## ライセンス

MIT
