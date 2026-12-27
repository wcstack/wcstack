# @wcstack/cookie

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/cookie` は、cookie 1 つの値を state に渡し、その変化を追います。`<wcs-cookie>` は何も表示しません。

5.1（未リリース）から。

サーバーが cookie に置いた値を、ページが要求に載せて返す仕組みがあります。Laravel（`XSRF-TOKEN`）や Django（`csrftoken`）の CSRF トークンがそうです。値はログインやログアウトで入れ替わるので、読み込みのときに控えた値は古くなります。`<wcs-cookie>` は、state の値を cookie の今の値に保ちます。

```html
<script type="module" src="https://esm.run/@wcstack/cookie/auto"></script>
<script type="module" src="https://esm.run/@wcstack/fetch/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      xsrf: null,
      payload: { name: "Alice" },
      $commandTokens: ["save"],
      save() { this.$command.save.emit(); },
    };
  </script>
</wcs-state>

<wcs-cookie name="XSRF-TOKEN" decode data-wcs="value: xsrf"></wcs-cookie>

<!-- このページと同じオリジンへの、すべての <wcs-fetch> の要求に付く -->
<wcs-fetch-defaults>
  <wcs-fetch-header name="X-XSRF-TOKEN" data-wcs="value: xsrf"></wcs-fetch-header>
</wcs-fetch-defaults>

<wcs-fetch url="/profile" method="POST" manual data-wcs="body: payload; command.fetch: $command.save"></wcs-fetch>
<button data-wcs="onclick: save">保存</button>
```

できるのは読むことだけです。cookie を書くページは、`document.cookie` で書くか、サーバーに任せてください。

## インストール

```bash
npm install @wcstack/cookie
```

## 入力

| 属性 | プロパティ | 説明 |
|---|---|---|
| `name` | `name` | 追う cookie の名前。綴りがちょうど同じものだけを見ます。無ければ何も読まず、`value` は `null` |
| `decode` | `decode` | 値を `decodeURIComponent` に通して渡す。Laravel のトークンには要ります（`…%3D`）。付けなければ、保存されているままの値 |

どちらも、変えるとすぐに効きます。`null` は属性を外し、`undefined` はマークアップに書いた属性に戻します。

## 出力

4 つとも、1 つのイベント `wcs-cookie:change` から出ます。`detail` は `{ value, supported, error, errorInfo }` です。

| プロパティ | 型 | 説明 |
|---|---|---|
| `value` | `string \| null` | cookie の値。`null` は、その cookie が無いか、値を渡せなかった（`error`）とき |
| `supported` | `boolean` | 変化をブラウザが知らせるか（[後述](#いつ読むか)） |
| `error` | `{ message } \| null` | 値を渡せなかった理由 |
| `errorInfo` | `{ code, phase, recoverable, message } \| null` | `code` は `invalid-data`（`decode` を付けたが、値がパーセントエンコードした UTF-8 でない）か、`not-allowed`（cookie を読めない文書。`allow-same-origin` の無い sandbox の `<iframe>`） |

## コマンド

| コマンド | 説明 |
|---|---|
| `read()` | 今の cookie を読む。値を返します |

## いつ読むか

- 接続したときと、`name` か `decode` が変わったとき。値はその場でそろいます。
- cookie が変わったとブラウザが知らせたとき。応答の `Set-Cookie`、スクリプト、別のタブのどれによる変化も届きます。使うのは [Cookie Store API](https://developer.mozilla.org/ja/docs/Web/API/Cookie_Store_API) です。Chrome と Edge は 87、Firefox は 140、Safari は 18.4 からで、**安全なコンテキスト**（`https:` か `http://localhost`）に限ります。使えるかどうかは `supported` で分かります。
- タブがまた表示されたとき。
- `read()` を呼んだとき。

定期的に読み直すことはしません。`supported` が `false` のページ（素の `http:` のページ、前のブラウザ）では、cookie を入れ替える要求の後に `read()` を呼んでください。

```html
<wcs-cookie name="XSRF-TOKEN" decode
  data-wcs="value: xsrf; command.read: $command.readToken"></wcs-cookie>
<wcs-fetch url="/login" method="POST" manual
  data-wcs="body: credentials; command.fetch: $command.login; eventToken.value: loggedIn"></wcs-fetch>
<wcs-fetch url="/profile" manual data-wcs="command.fetch: $command.loadProfile"></wcs-fetch>
```

```javascript
export default {
  xsrf: null, credentials: { email: "", password: "" },
  $commandTokens: ["login", "readToken", "loadProfile"],
  $eventTokens: ["loggedIn"],
  $on: {
    loggedIn(state) {
      state.$command.readToken.emit();
      // 次の要求は、ヘッダーに新しいトークンが入ってから出す
      state.$afterRender(() => state.$command.loadProfile.emit());
    },
  },
};
```

**すぐに次の要求を出すなら、どのブラウザでもこの形で書いてください。** 変化の知らせが、応答がページに届いた後になるブラウザがあります（Firefox）。また、state に束ねたヘッダーに新しい値が入るのは、更新の終わりです。

## 注意

- **`HttpOnly` の cookie は、どのスクリプトからも見えません。** `value` は `null` のままです。セッションの cookie は、ふつうこれです。
- **変化はログアウトの合図ではありません。** Laravel は応答のたびに cookie を暗号化し直すので、どのタブの要求でも値が変わります。
- **同じ名前の cookie がパス違いで複数あるとき**は、最も細かいパスのものです。ブラウザがそれを先頭に置きます。
- **トークンがそもそも要るか。** Laravel 13 は、HTTPS の同一オリジンの要求を `Sec-Fetch-Site` ヘッダーで通します。トークンが要るのは、素の `http:`、それより前の Laravel、Django などです。
- **サーバー描画**（`@wcstack/server`）: 読める cookie が無いので、ブラウザで読むまで `value` は `null` です。

## `:state()` による CSS

ブラウザが変化を知らせる間は `wcs-cookie:state(supported)`、`error` がある間は `wcs-cookie:state(error)` です。デバッグのために、`el.debugStates` が付いている状態の一覧を返し、`debug-states` 属性を付けると `data-wcs-state-*` 属性に映ります。

## ヘッドレスで使う（`CookieCore`）

```typescript
import { CookieCore } from "@wcstack/cookie";

const cookie = new CookieCore();
cookie.addEventListener("wcs-cookie:change", (e) => console.log((e as CustomEvent).detail.value));
cookie.observe("XSRF-TOKEN", { decode: true });
console.log(cookie.value);

cookie.dispose();
```

`new CookieCore(target?)` は、イベントを `target` に送ります（省けば自分に）。`observe(name?, { decode }?)` は、それまでの cookie に代えて追います。引数なしなら、`dispose()` の後に同じ cookie を追い直します。

## ライセンス

MIT
