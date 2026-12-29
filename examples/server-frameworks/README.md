# The same app on Hono, Django, Rails and Laravel (PHP, Go, Rust)

**日本語版**: [README.ja.md](./README.ja.md)

A small coffee order app, written once per server, for the guides: [Hono](../../docs/server-frameworks/hono.md) · [Django](../../docs/server-frameworks/django.md) · [Rails](../../docs/server-frameworks/rails.md) · [Laravel](../../docs/server-frameworks/laravel.md) · [Laravel Go](../../docs/server-frameworks/laravel-go.md) · [Laravel Rust](../../docs/server-frameworks/laravel-rust.md). `order.js`, `orders.js` and `style.css` are the same files in all of them: only the templates and the server code differ.

| Page | What the server does | What wcstack adds |
|---|---|---|
| `/` — the order form | Renders the products and the form, validates, computes the price | Subtotals, the total, and a button that waits for a quantity. Without JavaScript the form still works |
| `/orders` — the order list | Writes the orders as JSON, answers `PATCH /orders/:id` | Draws the list, and changes an order with `<wcs-fetch>` and the server's CSRF token |

A visitor's last ten orders are kept in the session, so there is no database to set up. wcstack comes from jsDelivr: the pages need the network.

## Run

| Server | Needs | Commands, in its directory | URL |
|---|---|---|---|
| [`hono/`](hono/) | Node 22 | `npm install && npm start` | :3000 |
| [`django/`](django/) | Python 3.12 | `pip install -r requirements.txt && python manage.py runserver` | :8000 |
| [`rails/`](rails/) | Ruby 3.2 | `bundle install && bin/rails server` | :3000 |
| [`laravel/`](laravel/) | PHP 8.3, Composer | `composer setup && php artisan serve` | :8000 |
| [`laravel-go/`](laravel-go/) | Go 1.27 | `go run . key:generate && go run .` | :8000 |
| [`laravel-rust/`](laravel-rust/) | Rust 1.99 | `cargo run -- key:generate && cargo run` | :8000 |

Laravel Go and Laravel Rust are in beta (0.7.0 here). The first `cargo run` compiles for some minutes.

## Where to look

| | Hono | Django | Rails | Laravel |
|---|---|---|---|---|
| Layout: loads wcstack | `views.js` | `shop/templates/shop/base.html` | `app/views/layouts/application.html.erb` | `resources/views/components/layout.blade.php` |
| The form | `views.js` | `shop/templates/shop/order.html` | `app/views/orders/new.html.erb` | `resources/views/orders/create.blade.php` |
| The list | `views.js` | `shop/templates/shop/orders.html` | `app/views/orders/index.html.erb` | `resources/views/orders/index.blade.php` |
| Validation | `server.js` | `shop/forms.py` | `app/models/order.rb` | `app/Http/Controllers/OrderController.php` |
| State files | `public/` | `shop/static/shop/` | `app/javascript/` | `public/` |

| | Laravel Go | Laravel Rust |
|---|---|---|
| Layout: loads wcstack | `resources/views/layout.html` | `resources/views/layout.html` |
| The form | `resources/views/orders/create.html` | `resources/views/orders/create.html` |
| The list | `resources/views/orders/index.html` | `resources/views/orders/index.html` |
| Validation | `handlers/orders/orders.go` | `src/http/handlers/orders.rs` |
| State files | `public/` | `public/` |

These are development set-ups: set a secret of your own and turn debugging off before putting one on the internet.

## Test

[e2e/tests/server-frameworks.spec.ts](../../e2e/tests/server-frameworks.spec.ts) runs the same tests over each server whose name is in `SERVER_FRAMEWORKS`, with this repository's `packages/wcstack/dist` in place of the CDN:

```bash
cd e2e && SERVER_FRAMEWORKS=hono,django npm test -- server-frameworks
```

Build the last two first: `go build -o app .` in `laravel-go/`, `cargo build` in `laravel-rust/`.
