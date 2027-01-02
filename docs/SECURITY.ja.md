# セキュリティポリシーと脅威モデル
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- **対象読者**: 脆弱性を報告する人、変更をレビューする人、ページのセキュリティ要件に wcstack が合うかを判断する人
- **位置づけ**: まとめ。規範となる文は各行のリンク先にある。リンク先を変えたら、ここも変える
- **関連**: [csp.ja.md](./csp.ja.md)、[sri.ja.md](./sri.ja.md)、[REVIEW.ja.md](../REVIEW.ja.md)
- **English**: [SECURITY.md](./SECURITY.md)

## 脆弱性の報告

[リポジトリ](https://github.com/wcstack/wcstack/security)の **Security → Report a vulnerability** から、非公開で報告してください。公開の issue には書かないでください。パッケージとバージョン、問題が起きるページ、攻撃者が何を得るかを添えてください。

修正は、現行メジャーの最新リリースに入ります。全パッケージが同時にリリースされます。

## 何を、誰から守るか

wcstack はページの中で、ページの権限で動きます。想定する攻撃者が操れるのは**データ**です: state の値、レスポンスの本文、URL、ソケットや別のタブからのメッセージ。すでにページでスクリプトを動かせる人や、ページのファイルを書き換えられる人は、wcstack が関わる前に目的を果たしています。

| 信頼する: ページの作者が書いたもの | 信頼しない |
|---|---|
| ページのマークアップ: `data-wcs`、`{{ }}`、コメントバインディング、`<wcs-*>` の属性 | state の値（出どころを問わない） |
| state の定義、ルートのガード、部品のファイル、レイアウト、import map | レスポンスの本文、ソケット・SSE・broadcast のメッセージ、保存された値 |
| `renderToString()` に渡す HTML、`wcs-mcp` が開くページ | URL: パスのパラメータ、クエリ、ハッシュ |

## 保証すること

どれかが破れたら、脆弱性です。

| 保証 | 場所 |
|---|---|
| state の値が、マークアップやバインディングとして読まれることはない。`textContent:` と `{{ }}` はテキストを書く | [state README「セキュリティ」](../packages/state/README.ja.md#セキュリティ) |
| HTML のシンク（`innerHTML:`・`outerHTML:`・`srcdoc:`・`html:`・`<wcs-fetch target>`）は、ブラウザに Trusted Types があってもなくても、ページが設置したポリシーを通る。wcstack 自身がこれらの値に署名することはない | [csp.ja.md §7](./csp.ja.md#7-trusted-types) |
| state のランタイムに `eval` と `new Function` は無く、`unsafe-eval` は要らない | [csp.ja.md](./csp.ja.md) |
| `dist/auto.min.js` に静的 import は無く、1 つの `integrity` が全体を覆う | [sri.ja.md](./sri.ja.md) |
| SSR の出力に入る state はエスケープされ、値が自分の `<script>` を閉じることはない | [`ssr.ts`](../packages/state/src/ssr/ssr.ts) |
| クライアントが hub（`@wcstack/state/hub`）へ送ったものは、サーバーの `shape` から作り直す。shape に無いものは、保存も、受け渡しも、呼び出しもされない。`write` の規則の無いパスは読み取り専用になる | [remote-state-design.ja.md §4](./remote-state-design.ja.md#4-境界) |
| エージェントが `<wcs-a2ui>` へ書いたものは、HTML としても、束縛としても、コードとしても読まない。使えるのは、ページのカタログにある部品と関数だけ（実験版で、まだ npm には無い） | [a2ui-design.ja.md §6](./a2ui-design.ja.md#6-安全) |
| ガードのあるルートは、サーバーでは描画しない | [router README](../packages/router/README.ja.md#サーバーサイドレンダリングssr) |

## ページに任せること

これらは設計上の決定で、脆弱性ではありません。報告やレビューの指摘が突き詰めるとこのどれかになるなら、この表が答えです。ただし、文書がそう書いていない場合は別です。

| wcstack がしないこと | ページがすること |
|---|---|
| HTML のサニタイズ。ポリシーが無ければ、HTML のシンクは渡されたものをそのまま書く | ユーザーの内容はテキストとしてバインドするか、サニタイズするポリシーを設置する |
| すべての値の検査。5.0 からは `script-guard` アドオン（フルの入口と `wcstack/auto` には入っている）が、`javascript:` URL を `href` / `src` に書かず、`attr.on*:` を拒否する。入っていないページ（`/core`、名前を挙げていない分割 auto）ではどちらもそのまま書き、それ以外の URL（`action`・`formaction`・ほかのスキームなど）はどの構成でも検査しない（[state README の「セキュリティ」](../packages/state/README.ja.md#セキュリティ)） | URL を検証し、`/core` や分割のページには `script-guard` を入れ、`unsafe-inline` の無い CSP で動かす |
| 作者のマークアップとユーザーのマークアップの区別。マークアップに書き込まれたユーザーの内容はバインドされる（クライアントサイドテンプレートインジェクション） | ユーザーの内容は state に入れるか、その要素に `data-wcs-ignore` を付ける |
| 認可。ルートのガードはブラウザで動き、何を見せるかを決めるだけ | すべてのリクエストをサーバーで確かめる |
| hub の利用者のサインイン、接続の `Origin` の確認、送る頻度の制限（[remote-state-design.ja.md §7](./remote-state-design.ja.md#7-しないこと)） | 3 つとも、`hub.session(user)` の前に、自分のサーバーで行う。[`@wcstack/sync`](../packages/sync/README.ja.md) は `Origin` を確かめ、だれであるかをアプリに聞く。どちらかが無ければ始まらない |
| エージェントの画面が画像や動画を読み込む先の制限。アドレスはデータを外へ運べる | CSP の `img-src` と `media-src` で絞る（[a2ui README](../packages/a2ui/README.ja.md#エージェントにできることできないこと)） |
| state の秘匿。ページのスクリプトから読め、devtools に表示され、`enable-ssr` ではデータが HTML に書かれる | 秘密はサーバーに置く |
| コードの隔離。`renderToString()` と `wcs-mcp` は、ページのコードを自分のプロセスの権限で動かす | 自分で動かしてよいページだけを描画し、開く |

## 変更がここに触れるとき

HTML やスクリプトのシンクを足す、コードを評価する、`wcstack` の Trusted Types ポリシーで値に署名する、SSR の出力に書く state を増やす、Node のツールでファイルやネットワークを読む — こうした変更は、PR にそう書きます。この文書と、その行のリンク先も更新します。
