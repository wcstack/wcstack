# サーバーが描くページで wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [server-frameworks.md](./server-frameworks.md)

ページを描き、フォームを検証し、誰がログインしているかを知っているのは、すでにサーバーです。wcstack は、それを変えずに足せます。下のガイドはそれぞれ 1 つで完結しています。使っているサーバーのものから始めてください。

| サーバー | ガイド | 使用例 |
|---|---|---|
| Hono | [server-frameworks/hono.ja.md](./server-frameworks/hono.ja.md) | [hono/](../examples/server-frameworks/hono/) |
| Django | [server-frameworks/django.ja.md](./server-frameworks/django.ja.md) | [django/](../examples/server-frameworks/django/) |
| Rails | [server-frameworks/rails.ja.md](./server-frameworks/rails.ja.md) | [rails/](../examples/server-frameworks/rails/) |
| Laravel | [server-frameworks/laravel.ja.md](./server-frameworks/laravel.ja.md) | [laravel/](../examples/server-frameworks/laravel/) |
| Laravel Go | [server-frameworks/laravel-go.ja.md](./server-frameworks/laravel-go.ja.md) | [laravel-go/](../examples/server-frameworks/laravel-go/) |
| Laravel Rust | [server-frameworks/laravel-rust.ja.md](./server-frameworks/laravel-rust.ja.md) | [laravel-rust/](../examples/server-frameworks/laravel-rust/) |

使用例はどれも同じ小さなアプリ（コーヒー豆の注文）で、同じブラウザーテストを通っています（[README](../examples/server-frameworks/README.ja.md)）。

## ほかのサーバー

使っているサーバーに近いもののガイドに沿って進めてください。サーバーごとに違うのは 3 つです。

- **JSON のヘルパー。** `<` を `\u003c` と書く必要があります。そうしないと、値の中の `</script>` がブロックを終わらせます。ほかのヘルパーは [islands.ja.md](./islands.ja.md#サーバーの値を渡す) にあります。
- **CSRF トークン。** テンプレートでの書き出し方と、サーバーが読むヘッダーの名前です。
- **静的なファイル。** テンプレートでの状態のファイルの指し方です。

## この先

一覧をサーバーが描き、wcstack が引き継ぐ方法（スクリプトの前から一覧が見えます）は、[server-markup-format.ja.md](./server-markup-format.ja.md) にあります。

読み込んだ後に一部が入れ替わるページ（htmx、Turbo の Frame、Livewire）と、React や Vue のコンポーネントの中のアイランドは、[islands.ja.md](./islands.ja.md) で扱っています。
