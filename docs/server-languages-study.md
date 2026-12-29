# Study: wcstack with Laravel, Go and Rust
<!-- doc-status: proposal — not built or not decided; do not write code as if it were -->

[日本語](./server-languages-study.ja.md)

- **Status**: a record of what was tried on 2026-12-29, on 5.3.0. It is decided that a file for the drawing will be shipped; the rest is open.
- **In one line**: all three work with wcstack as it is. They can also put a list on the first screen without writing its rows twice, and without Node.
- **Related**: the basics for Laravel are in [its guide](./server-frameworks/laravel.md); the same question for Rails is in [the Rails study](./rails-integration-study.md).

## 1. What was tried

[The order app of the examples](../examples/server-frameworks/README.md) was written in Go (the standard `net/http` and `html/template`) and in Rust (axum and askama). `order.js`, `orders.js` and `style.css` are the same files, not one character changed. Then the order list was drawn in three ways in each of the three languages.

| Way | What draws the rows | Where a row is written | Rows before the script arrives |
|---|---|---|---|
| Browser | wcstack | The template | 0 |
| [`markup-1`](./server-markup-format.md) | The language's own templates | The template and the row (one partial for both) | 3 |
| JS engine | `@wcstack/server-lite`, running inside the app | The template only | 3 |

The examples' 9 e2e tests were run over the 9 combinations. All 81 passed, in Chromium. In every language wcstack took over the rows the server drew as the same elements, with no warning.

## 2. What to watch for

### Go

- **`html/template` removes the HTML comments written in a template.** The marks of `markup-1` are comments, so they never reach the output. Write them as values:

  ```go
  "mark": func(name string) template.HTML { return template.HTML("<!--" + name + "-->") },
  ```
  ```html
  {{mark "wcs-rows"}}{{range .Rows}}{{mark "wcs-row"}}{{template "row" .}}{{end}}{{mark "wcs-end"}}
  ```
- **An empty list becomes `null`.** That is the JSON of a nil slice, and `this["page.orders"].length` fails on it. Start from `[]order{}`.
- **Name the JSON keys with struct tags.** Without them they start with a capital, as `Name`.
- To embed the JSON, `<script type="application/json">{{.}}</script>` is enough: `html/template` escapes `<` in it too.
- The standard `http.CrossOriginProtection` covers CSRF, so no token has to be passed in `<wcs-fetch-header>`.
- `embed` puts the templates and the state files into the one executable.

### Rust

- **In askama, write the JSON as `{{ seed|json|safe }}`.** It is safe because `json` escapes `<`. Without `safe` the quotes are escaped too, and it is no longer JSON. Comments stay, so the marks of `markup-1` are written as they are.
- maud has no syntax for comments. Write the marks and the JSON with `Html::from_already_escaped`, and escape `<` in the JSON as `\u003c` yourself.
- `CsrfLayer` of `tower-http` 0.7 covers CSRF.

### Laravel

- The guide works as it is. `markup-1` can be written with Blade's `@include`.
- Drawing inside PHP goes through FFI. PHP on the web does not allow it by default (`ffi.enable=preload`), and some hosts may not either.

## 3. Rows written once, drawn without Node

The state files are JavaScript, so leaving the rows' computations to them takes a JS engine. `@wcstack/server-lite` was bundled into one file (420 KB, 127 KB gzipped) and run in one. [The prototype](./research/server-languages/).

| Language | JS engine | How it is built in |
|---|---|---|
| Rust | QuickJS (`rquickjs`) | A crate. The executable is 3.5 MB |
| Go | goja (written in Go only) | A module. No C compiler; the executable is 17 MB |
| Laravel | QuickJS | A shared library made in Rust (2 MB), called through FFI |

In Go, QuickJS as wasm (`qjs`) worked too. It is about as fast as goja, and takes about 0.8 s to start.

### Speed

Drawing the list once, in milliseconds. For QuickJS the data differed each time; for Node and goja it was the same.

| Rows | Node (V8) beside the app | QuickJS (Rust) | goja (Go) |
|---|---|---|---|
| 3 | 0.6 | 0.9 | 2.1 |
| 100 | 1.4 | 8.4 | 17 |
| 1,000 | 9.3 | 73 | 156 |

The Node figures include the HTTP round trip. The engine starts once: about 40 ms for QuickJS, about 120 ms for goja.

The whole page with 10 orders (median, in milliseconds), and pages per second with 8 requests at a time:

| | The browser draws | `markup-1` | JS engine |
|---|---|---|---|
| Go | 0.3 / 9,970 | 0.7 / 6,867 | 3.3 / 471 |
| Rust | 0.1 / 19,465 | 0.1 / 22,085 | 1.8 / 1,387 |
| Laravel | 5.7 / 195 | 5.9 / 176 | 7.8 / 138 |

**For some tens of rows the JS engine is enough. For lists past a few hundred, and for busy Go or Rust pages, `markup-1` fits better.** On Laravel the page itself takes about 6 ms, so the difference is small.

Under php-fpm, the first page of each process took 51 to 70 ms and the later ones 1.1 to 1.6 ms (3 rows).

### Three conditions

A file made for this has to meet these.

1. **Take the template and the data apart.** Today `renderToString()` takes one HTML text with the data in it. Other data is another text, so nothing read from it can be reused. With the two apart, QuickJS went from 243 ms to 73 ms for 1,000 rows, and from 8.6 ms to 0.9 ms for 3. In Node, server-lite takes 6.4 ms for 1,000 rows when the HTML is the same, and 12.1 ms when the data differs. Memory stays flat too: 10 MB after 3,000 renders.
2. **Do not expect `Intl`.** Neither QuickJS nor goja has it. Left alone, `locale` writes no separators in QuickJS and nothing at all in goja. The prototype writes numbers itself for English, Japanese and the others that group by three with a comma, and fails for other languages and for dates.
3. **Return a binding's failure to the caller.** Today, when a filter fails, the renderer prints it with `console.error`, leaves the place empty and returns the HTML. Only the server's log tells. The prototype returns it as a failure, and the app sends the original page for the browser to draw.

## 4. What to decide next

In the order recommended.

1. **Add a file to `server-lite` that runs outside Node.** The author chose this on 2026-12-29, answering the same question of the Rails study. It should meet the conditions in 3.
2. **Whether to add guides for Go and Rust.** The apps exist and pass the tests. What 2 says, Go's comments above all, belongs in the `markup-1` document too.
3. **A package for Laravel.** Not urgent, as FFI is not available everywhere. For now, use `markup-1` or Node beside the app.

## 5. Not checked

- Firefox and Safari, and use with Turbo or Livewire
- PHP that stays resident, as FrankenPHP; V8 built into Go or Rust; templ for Go
- Stopping state code that never ends: the prototype has no time limit
- Running `<wcs-fetch>` and `<wcs-router>` on the server: the prototype has no network, and the app passes the data

Measured on one Linux machine with 4 cores, not otherwise idle. Go 1.27.5, Rust 1.100, PHP 8.3.6, goja as of 2026-12-28, rquickjs 0.15.
