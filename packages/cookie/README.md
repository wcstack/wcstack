# @wcstack/cookie

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/cookie` gives the value of one cookie to your state, and follows it. `<wcs-cookie>` renders nothing.

Since 5.1 (not released yet).

A server that puts a value in a cookie for the page to send back — the CSRF token of Laravel (`XSRF-TOKEN`) or Django (`csrftoken`) — replaces it at a login and a logout. A copy taken when the page loaded is then the old one. `<wcs-cookie>` keeps the state's value the cookie's:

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

<!-- every <wcs-fetch> request to this page's origin carries it -->
<wcs-fetch-defaults>
  <wcs-fetch-header name="X-XSRF-TOKEN" data-wcs="value: xsrf"></wcs-fetch-header>
</wcs-fetch-defaults>

<wcs-fetch url="/profile" method="POST" manual data-wcs="body: payload; command.fetch: $command.save"></wcs-fetch>
<button data-wcs="onclick: save">Save</button>
```

It reads only. A page that has to write a cookie does it with `document.cookie`, or lets the server do it.

## Install

```bash
npm install @wcstack/cookie
```

## Inputs

| Attribute | Property | Description |
|---|---|---|
| `name` | `name` | The cookie to follow, spelled exactly. Without it nothing is read, and `value` is `null` |
| `decode` | `decode` | Give the value through `decodeURIComponent`. Laravel's token needs it (`…%3D`); without it the value is as stored |

A change of either takes effect at once. `null` removes the attribute, and `undefined` restores the one written in the markup.

## Outputs

All four come from one event, `wcs-cookie:change`, whose `detail` is `{ value, supported, error, errorInfo }`.

| Property | Type | Description |
|---|---|---|
| `value` | `string \| null` | The cookie's value. `null`: there is no such cookie, or it could not be given (`error`) |
| `supported` | `boolean` | Whether the browser tells the element about changes ([below](#when-it-reads)) |
| `error` | `{ message } \| null` | Why the value could not be given |
| `errorInfo` | `{ code, phase, recoverable, message } \| null` | `code`: `invalid-data` (`decode` was asked for, and the value is not percent-encoded UTF-8) or `not-allowed` (the document may not read cookies: a sandboxed `<iframe>` without `allow-same-origin`) |

## Command

| Command | Description |
|---|---|
| `read()` | Reads the cookie now. Returns the value |

## When it reads

- When it is connected, and when `name` or `decode` changes. The value is there at once.
- When the browser tells a change of a cookie — by a response's `Set-Cookie`, by a script, in this tab or another. This is the [Cookie Store API](https://developer.mozilla.org/en-US/docs/Web/API/Cookie_Store_API): Chrome and Edge 87, Firefox 140, Safari 18.4, **in a secure context only** (`https:`, or `http://localhost`). `supported` says whether it is there.
- When the tab is shown again.
- When you call `read()`.

It never polls. Where `supported` is `false` — a plain `http:` page, an older browser — call `read()` after the request that replaces the cookie:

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
      // the next request goes out when the header has the new token
      state.$afterRender(() => state.$command.loadProfile.emit());
    },
  },
};
```

**Write it this way in every browser when a request follows at once.** A browser may tell the change after the response has reached the page (Firefox does), and a header bound to the state gets the new value at the end of the update.

## Notes

- **An `HttpOnly` cookie is not visible to any script**, so `value` stays `null`. A session cookie is one, as a rule.
- **A change is not a logout.** Laravel encrypts the cookie anew with every response, so the value changes with every request of any tab.
- **When several cookies have the name**, for different paths, the value is the one of the most specific path, which the browser puts first.
- **Do you need the token at all?** Laravel 13 accepts a same-origin request over HTTPS by its `Sec-Fetch-Site` header. A token is still needed over plain `http:`, with an earlier Laravel, and with Django.
- **Server rendering** (`@wcstack/server`): there is no page cookie to read, and `value` is `null` until the browser has it.

## CSS styling with `:state()`

`wcs-cookie:state(supported)` while the browser tells changes, and `wcs-cookie:state(error)` while there is an `error`. For debugging, `el.debugStates` lists the states that are on, and the `debug-states` attribute mirrors them to `data-wcs-state-*`.

## Headless usage (`CookieCore`)

```typescript
import { CookieCore } from "@wcstack/cookie";

const cookie = new CookieCore();
cookie.addEventListener("wcs-cookie:change", (e) => console.log((e as CustomEvent).detail.value));
cookie.observe("XSRF-TOKEN", { decode: true });
console.log(cookie.value);

cookie.dispose();
```

`new CookieCore(target?)` sends its events to `target`, or to itself. `observe(name?, { decode }?)` follows a cookie in place of the one it followed; without arguments it takes up the same one again after `dispose()`.

## License

MIT
