# wcstack on a server's pages
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [server-frameworks.ja.md](./server-frameworks.ja.md)

Your server already renders the pages, checks the forms and knows who is logged in. wcstack can be added to such an app without changing that. Each guide below is complete by itself: start with your server's.

| Server | Guide | Example |
|---|---|---|
| Hono | [server-frameworks/hono.md](./server-frameworks/hono.md) | [hono/](../examples/server-frameworks/hono/) |
| Django | [server-frameworks/django.md](./server-frameworks/django.md) | [django/](../examples/server-frameworks/django/) |
| Rails | [server-frameworks/rails.md](./server-frameworks/rails.md) | [rails/](../examples/server-frameworks/rails/) |
| Laravel | [server-frameworks/laravel.md](./server-frameworks/laravel.md) | [laravel/](../examples/server-frameworks/laravel/) |
| Laravel Go | [server-frameworks/laravel-go.md](./server-frameworks/laravel-go.md) | [laravel-go/](../examples/server-frameworks/laravel-go/) |
| Laravel Rust | [server-frameworks/laravel-rust.md](./server-frameworks/laravel-rust.md) | [laravel-rust/](../examples/server-frameworks/laravel-rust/) |

The examples are the same small app, a coffee order, and pass the same browser tests ([README](../examples/server-frameworks/README.md)).

## Another server

Follow the guide of the server nearest to yours. Three things differ from server to server:

- **The JSON helper.** It has to write `<` as `\u003c`, or a value holding `</script>` ends the block. [islands.md](./islands.md#passing-the-servers-values) names more of them.
- **The CSRF token.** How a template prints it, and the header the server reads it from.
- **The static files.** How a template names the state file.

## Next

[server-markup-format.md](./server-markup-format.md) is for lists the server draws and wcstack takes over, so that they are there before the script.

[islands.md](./islands.md) covers pages whose parts are replaced after they load (htmx, Turbo Frames, Livewire), and islands inside React or Vue components.
