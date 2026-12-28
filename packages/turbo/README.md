# @wcstack/turbo

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/turbo` lets a page with `<wcs-state>` live with [Turbo](https://turbo.hotwired.dev/), the navigation library of Rails applications. It is one script: no tag, no option, nothing to write in your state.

Since 5.2 (not released yet).

```html
<script type="module" src="https://esm.run/@wcstack/turbo/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
```

**Put it before the script of `@wcstack/state` (or of `wcstack`).** Back starts from the page as the server wrote it, so the script has to see the page before it is bound. When it comes later it says so in the console, and Back asks the server. Where Turbo's own script is does not matter.

With this script, take out `<meta name="turbo-cache-control" content="no-cache">` and your own code for `turbo:frame-render`.

## What it does

| | Without it | With it |
|---|---|---|
| **Back** (Drive) | Turbo shows a copy of the drawn page, which never changes again | The page is bound again, with its data and its fields as they were left, and without a request |
| **A preview** (a link to a page Turbo has a copy of) | The copy fails to be bound | The copy is shown as it was drawn, until the server's page is there |
| **Stream** | What it inserts is not bound | It is bound, and what it takes out is let go of |
| **Frame** | What it loads is not bound | The same |
| **Morph** (page refreshes, `refresh="morph"`, `method="morph"`) | Rows disappear, or the screen and the state differ without a word | What the bindings draw is left alone, and the server's data goes to the state |

It works on the data a page carries in **seed volumes**, `<wcs-state mount="cart" state="seed">` with its JSON script (or `json=`): see [Passing the server's values](https://github.com/wcstack/wcstack/blob/main/docs/islands.md#passing-the-servers-values).

## Back

- The data of the seed volumes, and the fields of the page, are as they were left. Fields are found by `id`, or by a `name` only one field has. Passwords, files and hidden fields are not carried.
- The rest of the state starts again: the root's own values, and `$connectedCallback` runs. Keep in a seed volume what should come back.
- What Streams and Frames changed in the page does not come back. The page is the one the server sent first, and a `<turbo-frame src>` loads again.
- **Changes that would have arrived in the meantime are not in it.** On a page that listens to a Stream of updates, load it once more after going back. What was typed stays, by the rules for morphing below.

  ```js
  let wentBack = false;
  document.addEventListener("turbo:visit", (event) => { wentBack = event.detail.action === "restore"; });
  document.addEventListener("turbo:load", () => {
    if (wentBack && document.querySelector("turbo-cable-stream-source")) Turbo.visit(location.href, { action: "replace" });
  });
  ```

- When Back is pressed before the next page is drawn, Turbo has no copy yet: the page starts as the server sends it, and what was typed is gone.
- After a form was submitted with anything but GET, Turbo throws its copies away, and Back asks the server.

## Streams and Frames

- The new markup may bring data for a path the page has: `<wcs-state mount="detail" state="seed2">`. It replaces the value at that path. For a new path the volume is grafted as usual.
- A `for:` / `if:` template must be inside an element of the new markup, not at its top.
- An element with `data-turbo-permanent` stays bound.

## Morphing

A morph makes the page's elements like the server's. Three rules keep that and the state together:

1. **An element the state draws in is not morphed.** That is an element directly around a `for:` / `if:` template or a `{{ }}`, and one with `textContent:` or `innerHTML:`. Everything directly in it is left alone too, so give a list an element of its own.
2. **An attribute a binding writes is not morphed.** The element's other attributes, and what is in it, are.
3. **The server's data is merged into the seed volumes.** What the server changed since it last sent the data wins. What it did not change stays as the user left it. Rows are the same row by their `id`; without an `id`, by position while the number of rows is the same.

Where the user and someone else changed the same field, the server's value wins. On a page that must keep what the user typed until it is saved, put the edits in a volume of their own and show them over the server's values (`return this["local.edits"].price ?? this["saved.price"]`).

Only the values the server changed are written. A `$watch` on a path above them (`saved`, `saved.items`) does not run on a refresh: watch the value's path (`"saved.items.*.price"`).

So a quantity someone is changing survives a refresh that was about another row, and a price the server changed arrives.

Elements new to the page are bound. A field without a binding is Turbo's to morph.

## What it does not do

- It does not keep a WebSocket or an EventSource open across a page change. Those elements connect again.
- A page kept whole by `data-turbo-permanent` around `<wcs-state>` is not supported: the root belongs in the body Turbo replaces.
- Turbo Native was not tried.

It was checked with Turbo 8.0.23 in Chromium and Firefox.

## API

```js
import { bootstrapTurbo } from "@wcstack/turbo";

bootstrapTurbo(); // what /auto does; the second call does nothing
```

It listens to Turbo's events on `document`, and reaches the state through `createState()` and the [binder protocol](https://github.com/wcstack/wcstack/blob/main/docs/binder-protocol-design.md). It imports neither Turbo nor `@wcstack/state`.

## License

MIT
