# 同じアプリを Hono・Django・Rails・Laravel（PHP・Go・Rust）で

**English**: [README.md](./README.md)

コーヒー豆を注文する小さなアプリを、サーバーごとに 1 つずつ書いたものです。ガイドはサーバーごとにあります（[Hono](../../docs/server-frameworks/hono.ja.md) · [Django](../../docs/server-frameworks/django.ja.md) · [Rails](../../docs/server-frameworks/rails.ja.md) · [Laravel](../../docs/server-frameworks/laravel.ja.md) · [Laravel Go](../../docs/server-frameworks/laravel-go.ja.md) · [Laravel Rust](../../docs/server-frameworks/laravel-rust.ja.md)）。`order.js`・`orders.js`・`style.css` はどれも同じファイルで、違うのはテンプレートとサーバーのコードだけです。

| 画面 | サーバーがすること | wcstack が足すこと |
|---|---|---|
| `/` — 注文フォーム | 商品とフォームを描き、検証し、価格を計算する | 小計、合計、数量を選ぶまで押せないボタン。JavaScript が無くてもフォームは使える |
| `/orders` — 注文の一覧 | 注文を JSON で書き、`PATCH /orders/:id` に答える | 一覧を描き、`<wcs-fetch>` とサーバーの CSRF トークンで注文を変える |

利用者ごとに直近の 10 件をセッションに持つので、データベースの用意は要りません。wcstack は jsDelivr から読み込むため、ページにはネットワークが要ります。

## 動かす

| サーバー | 必要なもの | それぞれのディレクトリで実行するコマンド | URL |
|---|---|---|---|
| [`hono/`](hono/) | Node 22 | `npm install && npm start` | :3000 |
| [`django/`](django/) | Python 3.12 | `pip install -r requirements.txt && python manage.py runserver` | :8000 |
| [`rails/`](rails/) | Ruby 3.2 | `bundle install && bin/rails server` | :3000 |
| [`laravel/`](laravel/) | PHP 8.3、Composer | `composer setup && php artisan serve` | :8000 |
| [`laravel-go/`](laravel-go/) | Go 1.27 | `go run . key:generate && go run .` | :8000 |
| [`laravel-rust/`](laravel-rust/) | Rust 1.99 | `cargo run -- key:generate && cargo run` | :8000 |

Laravel Go と Laravel Rust はベータ版です（ここでは 0.7.0）。最初の `cargo run` は、コンパイルに数分かかります。

## 見る場所

| | Hono | Django | Rails | Laravel |
|---|---|---|---|---|
| レイアウト（wcstack を読み込む） | `views.js` | `shop/templates/shop/base.html` | `app/views/layouts/application.html.erb` | `resources/views/components/layout.blade.php` |
| フォーム | `views.js` | `shop/templates/shop/order.html` | `app/views/orders/new.html.erb` | `resources/views/orders/create.blade.php` |
| 一覧 | `views.js` | `shop/templates/shop/orders.html` | `app/views/orders/index.html.erb` | `resources/views/orders/index.blade.php` |
| 検証 | `server.js` | `shop/forms.py` | `app/models/order.rb` | `app/Http/Controllers/OrderController.php` |
| 状態のファイル | `public/` | `shop/static/shop/` | `app/javascript/` | `public/` |

| | Laravel Go | Laravel Rust |
|---|---|---|
| レイアウト（wcstack を読み込む） | `resources/views/layout.html` | `resources/views/layout.html` |
| フォーム | `resources/views/orders/create.html` | `resources/views/orders/create.html` |
| 一覧 | `resources/views/orders/index.html` | `resources/views/orders/index.html` |
| 検証 | `handlers/orders/orders.go` | `src/http/handlers/orders.rs` |
| 状態のファイル | `public/` | `public/` |

どれも開発用の設定です。公開する前に、秘密鍵を自分のものにし、デバッグを切ってください。

## テスト

[e2e/tests/server-frameworks.spec.ts](../../e2e/tests/server-frameworks.spec.ts) は、`SERVER_FRAMEWORKS` に名前のあるサーバーごとに同じテストを通します。CDN の代わりに、このリポジトリの `packages/wcstack/dist` を使います。

```bash
cd e2e && SERVER_FRAMEWORKS=hono,django npm test -- server-frameworks
```

最後の 2 つは先にビルドします。`laravel-go/` では `go build -o app .`、`laravel-rust/` では `cargo build` です。
