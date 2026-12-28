# @wcstack/turbo

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/turbo` は、`<wcs-state>` のあるページを [Turbo](https://turbo.hotwired.dev/)（Rails のアプリが使うナビゲーションのライブラリ）と一緒に使えるようにします。スクリプト 1 つだけで、タグもオプションも、状態に書き足すものもありません。

5.2（未リリース）から。

```html
<script type="module" src="https://esm.run/@wcstack/turbo/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
```

**`@wcstack/state`（または `wcstack`）のスクリプトより前に置いてください。** 「戻る」はサーバーが書いたままのページから始めるので、束縛される前のページを見ておく必要があります。後に置くと、コンソールでそう伝え、「戻る」はサーバーに頼みます。Turbo 自身のスクリプトの場所は問いません。

これを使うときは、`<meta name="turbo-cache-control" content="no-cache">` と、自分で書いた `turbo:frame-render` などのコードを外します。

## すること

| | 無いとき | あるとき |
|---|---|---|
| **戻る**（Drive） | Turbo が描いた後のページの写しを出し、それはもう変わらない | ページを束縛し直す。データも欄も離れたときのままで、通信もしない |
| **先に出す写し**（写しのあるページへのリンク） | 写しの束縛に失敗する | サーバーのページが届くまで、描いた姿のまま見せる |
| **Stream** | 入れた中身が束縛されない | 束縛し、出ていった中身を手放す |
| **Frame** | 読み込んだ中身が束縛されない | 同じ |
| **morph**（ページの更新、`refresh="morph"`、`method="morph"`） | 行が消える。または、画面と状態が黙って食い違う | 束縛が描くところには触らず、サーバーのデータを状態に入れる |

扱うデータは、ページが **seed の volume** で運ぶものです。`<wcs-state mount="cart" state="seed">` と JSON の script（または `json=`）のことで、書き方は[サーバーの値を渡す](https://github.com/wcstack/wcstack/blob/main/docs/islands.ja.md#サーバーの値を渡す)にあります。

## 戻る

- seed の volume のデータと、ページの欄は、離れたときのままです。欄は `id` か、1 つの欄だけが持つ `name` で見分けます。パスワード、ファイル、隠し欄は運びません。
- 状態のほかの部分は、最初から始まります。ルート自身の値は初期値に戻り、`$connectedCallback` も動きます。戻ってきてほしいものは seed の volume に置いてください。
- Stream と Frame がページに加えた変更は戻りません。出るのはサーバーが最初に送ったページで、`<turbo-frame src>` はもう一度読み込みます。
- **離れている間に届くはずだった変更は、入りません。** 更新を知らせる Stream を聞くページでは、戻った後に 1 度読み直してください。入力中の値は、下の morph の規則で残ります。

  ```js
  let wentBack = false;
  document.addEventListener("turbo:visit", (event) => { wentBack = event.detail.action === "restore"; });
  document.addEventListener("turbo:load", () => {
    if (wentBack && document.querySelector("turbo-cable-stream-source")) Turbo.visit(location.href, { action: "replace" });
  });
  ```

- 次のページが描かれる前に「戻る」を押すと、Turbo はまだ写しを取っていません。サーバーのページから始まり、入力は残りません。
- GET 以外でフォームを送った後は、Turbo が写しを捨てるので、「戻る」はサーバーに頼みます。

## Stream と Frame

- 新しいマークアップは、ページにある道のデータを持ってこられます（`<wcs-state mount="detail" state="seed2">`）。その道の値を置き換えます。まだ無い道なら、いつものように volume が接ぎ木されます。
- `for:` / `if:` のテンプレートは、新しいマークアップの最上位ではなく、要素の中に置いてください。
- `data-turbo-permanent` の要素は、束縛されたまま残ります。

## morph

morph は、ページの要素をサーバーの要素に合わせて書き換えます。状態と揃えておくための規則は 3 つです。

1. **状態が中身を描く要素は、書き換えません。** `for:` / `if:` のテンプレートや `{{ }}` を直接囲む要素と、`textContent:` や `innerHTML:` の要素です。その中のほかのものも書き換わらないので、一覧には専用の要素を与えてください。
2. **束縛が書く属性は、書き換えません。** その要素のほかの属性と中身は書き換わります。
3. **サーバーのデータは、seed の volume に混ぜます。** 前に送ったときからサーバーが変えた値は、サーバーのものになります。変えていない値は、利用者が変えたまま残ります。行は `id` で同じ行と見なし、`id` が無ければ、行の数が同じ間だけ位置で合わせます。

同じ欄を利用者とほかの人の両方が変えたら、サーバーの値になります。保存するまで利用者の入力を残したい画面では、編集を別の volume に置き、サーバーの値に重ねて見せてください（`return this["local.edits"].price ?? this["saved.price"]`）。

書き込むのは、サーバーが変えた値だけです。seed の親のパス（`saved`、`saved.items`）の `$watch` は、更新では走りません。値のパス（`"saved.items.*.price"`）を見てください。

ですから、ほかの行についての更新が届いても入力中の数量は残り、サーバーが変えた価格は届きます。

新しくページに入った要素は束縛されます。束縛の無い欄は、Turbo が書き換えます。

## しないこと

- ページが変わる間、WebSocket や EventSource の接続は保ちません。その要素がつなぎ直します。
- `<wcs-state>` を `data-turbo-permanent` で囲んで残す使い方には対応しません。ルートは、Turbo が入れ替える body に置きます。
- Turbo Native は試していません。

Turbo 8.0.23 を使い、Chromium と Firefox で確かめました。

## API

```js
import { bootstrapTurbo } from "@wcstack/turbo";

bootstrapTurbo(); // /auto がすること。2 度目は何もしない
```

`document` で Turbo のイベントを聞き、状態には `createState()` と [binder プロトコル](https://github.com/wcstack/wcstack/blob/main/docs/binder-protocol-design.md)で触れます。Turbo も `@wcstack/state` も import しません。

## ライセンス

MIT
