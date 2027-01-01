# A page wcstack does not own
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [islands.ja.md](./islands.ja.md)

Starting on Hono, Django, Rails or Laravel? Read [server-frameworks.md](./server-frameworks.md) first: it has a step-by-step guide for each. This guide is what comes after it.

Most wcstack documents assume the page is wcstack's: one HTML file, the state binds it once, `@wcstack/router` inserts what it shows. Three common pages break that assumption. A **server-rendered site** builds its pages from its own templates and swaps them with htmx or Turbo, and wcstack adds a few interactive pieces — islands — to it. A **widget** is pasted into other sites' pages, some of which run wcstack themselves, at another version. A **page React or Vue draws** — an Inertia app — leaves wcstack a part of a component. This guide says what changes on such pages, what wcstack does, and what the page has to do. It comes from the `community-hall` seam app: a community hall's CMS site with htmx 2 and five wcstack islands, and a booking widget on a partner inn's Turbo site that runs wcstack 4.17 for its own contact form ([seam-apps.md](./seam-apps.md)). What it says of Blade, Livewire, React and Vue was measured on Laravel pages, with wcstack 4.34 and 5.0.0-rc.1, Livewire 4.4, Inertia 3.11, React 19 and Vue 3.5.

## What changes

| On the page | What happens | What to do |
|---|---|---|
| The body is replaced (htmx's `hx-boost`, Turbo Drive) | The root `<wcs-state>` goes with the old body; the new body's root binds the new page. | Put one root in the body the navigator swaps. Not in a part it keeps (`hx-preserve`, `data-turbo-permanent`): the old root stays, and the new page's markup is never bound. Nor the root's bindings: in a kept part they stay wired to the old page's state, and what is typed there never reaches the new one (#894). Since 5.1 the `diagnostics` add-on warns (`[wcs/kept-binding]`). An island that should outlive the page keeps its own root `<wcs-state>` in the kept element's shadow root. |
| A part of the page is replaced (`hx-get` into `#results`, a Turbo frame, an `@if` in a Livewire component) | The new markup is not bound: the state walked the page once. Since 4.20 the `diagnostics` add-on warns (`[wcs/inserted-unbound]`). | Hand each inserted element to the binder, and let go of what is thrown away ([Handing over inserted markup](#handing-over-inserted-markup)). A seed volume in the new markup is refused from the second time on: write its data to the root's path ([Passing the server's values](#passing-the-servers-values)). |
| Back / Forward restores a cached copy (htmx's history, Turbo's snapshot cache, Livewire's `wire:navigate`) | The copy is the page as it was drawn: no `<template>` to render from, no comment binding to update. It looks right and never changes. Since 4.20 the `diagnostics` add-on warns (`[wcs/rendered-copy]`). | Turn that cache off where islands are: `hx-history="false"` on `<body>`; `<meta name="turbo-cache-control" content="no-cache">`. Back then loads the page from the server (a round trip; htmx restores no scroll position without its snapshot). htmx does not drop that request when Back / Forward is pressed again, and the page answered last stays, whatever the URL says: abort the earlier one on `htmx:historyCacheMiss` (`detail.xhr`, as [`hall.js`](../examples/community-hall/public/js/hall.js) does). On Livewire, load the page again ([On a Livewire page](#on-a-livewire-page)). |
| The server updates an element a binding renders (`hx-swap-oob`) | The bound element is replaced by an unbound one: the binding goes on writing into the old element, which is gone. | One owner per element: the island renders it, or the server does. |
| Livewire renders a component again | It rewrites the component's DOM to match the server's HTML: the text, rows and attributes the bindings drew there are gone, and the next write to the list fails (`reading 'insertBefore'`). | Put the component's islands in an element with `wire:ignore`, keep the root and the volumes outside the components, and pass values as events ([On a Livewire page](#on-a-livewire-page)). |
| An island sits inside a React or Vue component | Bindings written in the component's template enter the page after the walk: they are not bound. A `<template>` written there has an empty `.content`: handed over, its `for:` draws no row. Since 4.35 the `diagnostics` add-on warns (`[wcs/template-children]`); up to 4.34 nothing said so. | Have the component render an empty element, and build the island in it from an HTML string ([An island in a React or Vue component](#an-island-in-a-react-or-vue-component)). Where the I/O nodes are enough, use them through an [adapter](./framework-adapter-integration.md), without a state. |
| htmx attributes inside a `for:` / `if:` template | Rows are cloned after htmx processed the page: htmx never sees an `hx-get` in a row. A binding that changes an `hx-*` attribute is not seen either (htmx reads them when it processes the element). | Keep `hx-*` outside wcstack templates, or call `htmx.process()` on the rows. |
| htmx decides on the event a binding answers | htmx acts during the event's dispatch; wcstack applies bindings a microtask later. An attribute a binding sets (`attr.data-invalid:`) still has its previous value when htmx reads it. | Decide in htmx's own events (`htmx:confirm`), or add a `delay:` to the trigger. |
| The server's templates also use `{{ }}` | A CMS field the server leaves in the page would become a binding. | `$behavior: { enableMustache: false }` in the state, and write bindings as `data-wcs` and comment bindings (`<!--@@: x-->`). Since 4.20 the lint follows the declaration. |
| Two `<wcs-state src="x.js">` in one document over time | Up to 4.19 they shared one object: the next page started with what the last one wrote. | Since 4.20 each gets its own evaluation of the module. |
| A volume (`mount=`) on a swapped page | Up to 4.19 every other htmx swap refused the new page's volume (htmx inserts the new content before it removes the old). | Since 4.20 the volume is decided when it starts. That is for a page whose body is replaced: where only a part is, the root stays and so does the path the first volume took (the row above). |

## Where the root goes

One root per page, in the swapped body, holding every island of that page under its own key (`booking.*`, `filter.*`). What the server knows about the page — the record it rendered, the URL's filters — reaches the state as data ([Passing the server's values](#passing-the-servers-values)). Islands that are separate roots on one document collide (`[wcs/second-root]`, `#47`), and which one wins depends on load timing.

A root written in the server's layout once and loaded with `src=` is fine since 4.20: every page gets a fresh state. Up to 4.19, write the state inline and build it with a factory (`export default createSiteState();` in an inline module), which needs an import map entry for the factory's module — an inline state is evaluated from a `blob:` URL, against which `"/js/site.js"` does not resolve.

## Passing the server's values

The server writes the page's values as a JSON data block, and a volume mounts it:

```html
<script type="application/json" id="init">{"name":"Alice","roles":["admin","editor"]}</script>
<wcs-state mount="user" state="init"></wcs-state>
<wcs-state src="/js/site.js"></wcs-state>

<p data-wcs="textContent: user.name"></p>
```

The behaviour (methods, getters) stays in a static file, `site.js`, and only the data is the page's own. The values are in the tree at `user.*` before the page is bound: the first render has them, and so do the root's getters and its `$connectedCallback` (`this["user.name"]`). After that they are ordinary state — bindings write back to them and the root's methods write them. Nothing is added to a Content-Security-Policy ([csp.md](./csp.md)), and on a swapped page (htmx's `hx-boost`, Turbo Drive) each page's volume carries that page's values.

- **Write the JSON with the helper the framework has for a JSON script** — Django's `json_script`, Jinja's `|tojson`, Rails' `json_escape`, Razor's `Json.Serialize`, Laravel's `@json($user)`. A `<` in the data has to be written `\u003c`: otherwise a `</script>` in a value ends the block, and a `<!--<script>` keeps it from ending — the volume, the root and the rest of the page become its text, and the console is silent. JSON takes no comments.
- **Blade's `@json` takes one variable.** It splits what is between its parentheses at every comma, as a value, options and a depth. `@json(['name' => $name, 'roles' => $roles])` and `@json($user->only(['name', 'email']))` therefore lose the escaping of `<`, and look right until a value holds `<!--<script>` (a `</script>` does not show it: PHP writes `/` as `\/`). To build the value in the view, write `{!! Js::encode([...]) !!}`. `Js::from` and `@js` write a JavaScript expression, not JSON, and the volume fails to initialize.
- **The seed, then the volume, then the root.** The volume reads the script when it starts. Where the tags are defined while the page still arrives (an `async` script and a streamed response), a seed written after the volume is not there yet — `no <script> with id "init"`, and the volume is not grafted — and a root written before the volume binds the page without it: its `$connectedCallback` reads `undefined`.
- **The root does not declare the mount's key.** A root state that has a `user` of its own refuses the volume (`will not graft: the root state already has "user"`), and the page shows the root's values. Nothing fills in for the seed either: a key it leaves out is `undefined`, and an empty script is `{}`. Have the server write every key the page reads.
- **One volume per path, for as long as the root lives.** A grafted volume keeps its path when its element leaves the page — there is no unmount. Where only a part of the page is replaced and the root stays (a Turbo frame, `hx-get` into a region), a fragment that brings the same seed volume again is refused (`will not graft: another volume already holds "detail"` — since 5.0 it adds that the holder left the page and to write the new data to `detail` on the root), and the bindings in the new markup draw the old data. Write the later data to the root's path instead, before the new markup is handed over (Turbo: `turbo:before-frame-render`'s `event.detail.newFrame`):

  ```js
  // the page's root: querySelector("wcs-state") may find a volume
  const root = document.querySelector("wcs-state:not([mount]):not([bind-component])");

  function rootHas(path) {
    try {
      let value;
      root.createState("readonly", (state) => { value = state[path]; });
      return value !== undefined;
    } catch {
      return false; // not declared yet (#301): the first volume grafts it
    }
  }

  // the fragment's seed written where the first volume grafted, and its volume taken out
  function takeSeed(fragment, path) {
    const volume = fragment.querySelector(`wcs-state[mount="${path}"]`);
    const seed = volume && fragment.querySelector(`script[type="application/json"]#${volume.getAttribute("state")}`);
    if (!seed || !rootHas(path)) return;
    root.createState("writable", (state) => { state[path] = JSON.parse(seed.textContent); });
    volume.remove();
  }
  ```

  Grafting the new volume over the old one would break "there is no unmount": a volume's getters and methods are on the root, and what the user changed would go.
- **A volume that arrives later does not run the getters that read the object above it.** With `comments.c1` on the page, `Object.keys(this.comments).length` stays 1 when a fragment brings `<wcs-state mount="comments.c2">`: writing a path tells what reads that path or one under it, not what read the parent. For a list that grows, use one volume that holds the whole list, and write the new list to its path.
- **The lint does not see a seed the template writes.** With the JSON written out in the file, it checks the paths under `user.*`. With `{{ seed|tojson }}`, `@json($user)` or `<%= … %>` in its place the paths under the mount are not checked — a misspelt `user.nmae` passes; since 5.2 an info says so (`wcs/path-dynamic-unknown`). The root's paths are checked as before. Two ways to have them checked: lint the HTML the server sends, from its tests ([Rails](./server-frameworks/rails.md#check-the-pages), [Django](./server-frameworks/django.md#check-the-pages), [Laravel](./server-frameworks/laravel.md#check-the-pages)), or declare the shape in the [`stateSchema`](../packages/lint/README.md#declaring-a-state-contract-stateschema) of a `wcstack.manifest.json` beside the template, which works in the editor too. The schema is the whole tree's: list the root's own keys as well as the mount.

When the root is to own the shape — for its defaults, or for the lint — declare the keys in the root and read the seed in `$connectedCallback`:

```js
export default {
  user: { name: "", roles: [] },
  $connectedCallback() {
    const seed = document.getElementById("init");
    if (seed) this.user = JSON.parse(seed.textContent);
  },
};
```

The page is bound with the declared values, and the server's are written after that. A volume with `json=` takes the same data in an attribute, where the quoting is the template's to get right: Jinja's `|tojson` and Blade's `@json` are not safe in a double-quoted attribute (in Blade, write `json="{{ Js::encode($user) }}"`).

## Handing over inserted markup

**With Turbo, one script does this**, and Back and morphing too: [`@wcstack/turbo`](../packages/turbo/README.md), since 5.2. What follows is for htmx, for other inserters, and for earlier versions.

```js
const binder = () => globalThis[Symbol.for("wcstack.binder")];
const REGIONS = "#results, #booking";   // the regions the page's htmx swaps into

// htmx: htmx:load for each element a swap inserted; htmx:beforeCleanupElement for each it removes
document.addEventListener("htmx:load", (e) => {
  if (e.detail.elt.parentElement?.closest(REGIONS)) binder()?.bind(e.detail.elt);
});
document.addEventListener("htmx:beforeCleanupElement", (e) => {
  // a region's own children — what the server rendered there first too, which the page walk bound
  if (e.detail.elt.parentElement?.matches(REGIONS)) binder()?.release?.(e.detail.elt);
});

// Turbo frames: the frame element stays and its children are replaced
document.addEventListener("turbo:before-frame-render", (e) => {
  for (const el of e.target.children) binder()?.release?.(el);
});
document.addEventListener("turbo:frame-render", (e) => {
  for (const el of e.target.children) binder()?.bind(el);
});
```

- **The new nodes, not their container.** An element the page walk visited is left alone when it is handed over again, with everything in it: handing over `#results` after a swap into it binds nothing.
- **A `for:` / `if:` template at the top of a fragment** is not rendered when handed over (`#204`): its rows would sit beside it, out of the inserter's reach. Put it inside an element. The same goes for a `{{ }}` or a comment binding at the top: the binder takes elements, so it stays text — and the first page, which the walk bound, shows it right.
- **Not with morphing** (without `@wcstack/turbo`). A Turbo frame with `refresh="morph"` and a Stream with `method="morph"` patch the old DOM to the server's HTML: the text and rows the bindings drew are removed, and later writes do not reach what is left. Replace the children where there are bindings, and morph only where there are none. Since 5.2 the `diagnostics` add-on says once per page that a Turbo morph overwrote what a binding shows (`[wcs/morphed-binding]`).
- **Not what the inserter keeps.** Turbo moves a `data-turbo-permanent` element (htmx an `hx-preserve` one) into the new content. Releasing the old children releases it too, and its bindings stop: leave it out of what you release (and out of the frame's children you take out). The root's bindings in it stay wired to that root, which is right only on the page that root binds (the table above).
- **`release` is for good, and takes whatever is bound under the node** — what you handed over, and what the page walk bound there first (the server's first results). It unregisters the subtree's bindings and disposes its `for:` / `if:` views (since 4.20, binder protocol version 2, the `release` add-on — in `@wcstack/state` and `/auto`). Without it, a page that replaces its results for an hour keeps every set it showed, and each change writes into all of them. Released nodes are not bound again. Do not release what comes back (a panel you hide and show).
- **Before `@wcstack/state` has loaded** the binder is `undefined`; markup inserted before then is bound by the first walk.

The rules are in the state README ([Inserting markup yourself](../packages/state/README.md#inserting-markup-yourself)) and the protocol in [binder-protocol-design.md](./binder-protocol-design.md) §10.

## On a Livewire page

Livewire renders a component on the server and rewrites the component's DOM to match. Outside the components the page is bound as any server-rendered page is. Inside one, an island needs an element Livewire leaves alone:

```blade
{{-- the page: the root, outside every component --}}
<script type="application/json" id="init">@json($user)</script>
<wcs-state mount="user" state="init"></wcs-state>
<wcs-state src="/js/site.js"></wcs-state>

<div data-wcs="onprofile-renamed: renamed">
  <livewire:profile :name="$user['name']" />
</div>

{{-- the component's view --}}
<div>
  <p>{{ $name }}</p>
  <div wire:ignore>
    <p data-wcs="textContent: user.name"></p>
  </div>
</div>
```

and the page hands over the islands Livewire adds later:

```js
const ISLAND = "[wire\\:ignore]";
const binder = () => globalThis[Symbol.for("wcstack.binder")];
const islandsIn = (el) => (el.matches?.(ISLAND) ? [el] : [...(el.querySelectorAll?.(ISLAND) ?? [])]);

// the islands Livewire adds to a component, and the ones it takes out
document.addEventListener("livewire:init", () => {
  Livewire.hook("morph.added", ({ el }) => { for (const island of islandsIn(el)) binder()?.bind(island); });
  Livewire.hook("morph.removed", ({ el }) => { for (const island of islandsIn(el)) binder()?.release?.(island); });
});

// Back / Forward after wire:navigate: not the copy as drawn, the page from the server (the URL has changed already)
document.addEventListener("livewire:navigate", (e) => {
  if (!e.detail.cached) return;
  e.preventDefault();
  location.reload();
});
```

Load it from a `<script type="module">` in the `<head>`: that is in time for `livewire:init`.

- **`wire:ignore` around every island.** Only those are handed over: an island without it would be bound, and emptied by the component's next render.
- **The root and the volumes stay outside the components.** A volume in a part Livewire takes out and puts back is refused the second time (`will not graft: another volume already holds "card"`), and the new markup shows the old value.
- **Values cross as events.** To the component: `Livewire.dispatch("rename", { name: this.draft })` in a method of the state, and `#[On('rename')]` on the component's. From it: `$this->dispatch('profile-renamed', name: $name)`, which bubbles to the element around the component (`onprofile-renamed: renamed`); the value is `event.detail.name`.
- **`wire:model` or `data-wcs` on an input, not both.** What the state writes into the input fires no `input` event, so Livewire keeps its own value.
- **Back after `wire:navigate`** would show two values at once: the state starts from the page's seed, and the component has what it last held. Following a `wire:navigate` link needs nothing: the new body's root starts with the new page's values.
- **Content-Security-Policy.** wcstack's part runs under `script-src 'self'`. Livewire's default build needs `'unsafe-eval'` for `wire:click`; with `csp_safe` on in `config/livewire.php`, both run without it.

## An island in a React or Vue component

When a team writes its pages in React or Vue and wants a camera, a socket or a stream, the I/O nodes work through an adapter, without a state ([framework-adapter-integration.md](./framework-adapter-integration.md)): start there. An island is for markup with `data-wcs` inside such a page: markup the server-rendered pages use too, or a page being moved from one to the other. The root goes outside the element the framework renders into (in an Inertia app, in the root view beside `#app`), with the server's values in a seed as above (there, `@json($page['props']['user'])`).

```js
// bridge.js — used by React and Vue
const binder = () => globalThis[Symbol.for("wcstack.binder")];

// The island: wcstack draws what is in el. html is a constant — values go through the state. Returns the cleanup.
export function mountIsland(el, html) {
  el.innerHTML = html;
  const nodes = [...el.children];
  for (const node of nodes) binder()?.bind(node);
  return () => {
    for (const node of nodes) binder()?.release?.(node);
    el.replaceChildren();
  };
}

// Props to state, as a copy (Vue's props are Proxies, which structuredClone refuses)
export async function writeState(path, value) {
  await customElements.whenDefined("wcs-state");
  const root = document.querySelector("wcs-state:not([mount])");
  await root.initializePromise;
  root.createState("writable", (state) => { state[path] = JSON.parse(JSON.stringify(value)); });
}
```

```jsx
// React
export function Island({ html, on, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => mountIsland(ref.current, html), [html]);
  useEffect(() => { // the events that bubble out of the island
    const el = ref.current;
    const entries = Object.entries(on ?? {});
    for (const [type, fn] of entries) el.addEventListener(type, fn);
    return () => { for (const [type, fn] of entries) el.removeEventListener(type, fn); };
  });
  return <div ref={ref} {...rest} />;
}

// in a component
useEffect(() => { writeState("user", user); }, [user]);
return <Island html={card} on={{ rename: (event) => save(event.detail) }} />;
```

```vue
<!-- Island.vue — its events arrive as <Island @rename="…"> -->
<script setup>
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { mountIsland } from "./bridge.js";

const props = defineProps({ html: String });
const el = useTemplateRef("el");
let unmount;
onMounted(() => { unmount = mountIsland(el.value, props.html); });
onBeforeUnmount(() => unmount());
</script>

<template><div ref="el"></div></template>
```

- **An HTML string, not the component's template.** React and Vue create a `<template>` and append its children to the element, not to its `.content`: a `for:` or an `if:` there draws nothing (`[wcs/template-children]`, since 4.35). React also fails when it takes out a `<template>` wcstack has replaced by its mark (`NotFoundError` from `removeChild`).
- **Built anew each time it is mounted.** Released nodes are not bound again. React's Strict Mode runs an effect, its cleanup and the effect again in development: an island that keeps its nodes — `dangerouslySetInnerHTML`, with `bind` in the effect and `release` in its cleanup — stops changing there, and works in the production build.
- **Values go from props to the state, and back as events.** In Vue, `watch(() => props.user, (user) => writeState("user", user), { immediate: true })`. Without the copy, a write to the state changes the props themselves. Do not write from the state into a path that comes from props; keep what the user is typing under a key of its own. An effect (a `watch`) runs when its prop changes, and Inertia keeps the object of a prop that came back equal: a value the state changed stays on the page when the server's did not change.
- **The root outlives the component**, and with Inertia the page: so do its values.
- **Clicks.** Since 5.0 `onclick:` listens on its element: a handler of the state can dispatch its event from `event.currentTarget`, and a `stopPropagation()` in a component around the island — a dialog's content, often — does not keep it from running. With `#delegate`, and on 4.x without `#direct`, the handler runs at the root: `event.currentTarget` is the root there (dispatch from `event.target`), and that `stopPropagation()` stops the handler with no word.
- **Keep the markup in an `.html` file** (`import card from "./card.html?raw"` with Vite). The lint reads neither `.jsx` nor `.vue`. It reads that file, and checks its paths when a `wcstack.manifest.json` beside it declares the [`stateSchema`](../packages/lint/README.md#declaring-a-state-contract-stateschema).

## A widget on a page that runs its own wcstack

A page defines `<wcs-state>` once: the first copy of `@wcstack/state` it evaluates defines it, and a second copy does nothing (`[wcs/package-twice]`, [timing-and-firing-contract.md §24](./timing-and-firing-contract.md)). A widget that loads wcstack's `/auto` on a page that already runs wcstack therefore runs on the page's copy, of whatever version that is, and breaks the day the page upgrades or the widget needs something newer. A widget whose markup sits in the page's light DOM also meets the page's root (`#47`) and the page's stylesheet.

Give the widget a shadow root with a [scoped custom element registry](./scoped-custom-element-registries.md) of its own, and define wcstack's tags into that registry. Every package's `bootstrapXxx(config, registry)` takes the registry as its second argument, `@wcstack/state`'s `bootstrapState(config, registry)` included:

```js
import { bootstrapState } from "https://esm.run/@wcstack/state@4.37.1";
import { bootstrapSse } from "https://esm.run/@wcstack/sse@4.37.1";

let registry = null;
function widgetRegistry() {
  if (registry === null) {
    registry = new CustomElementRegistry();
    bootstrapSse(undefined, registry);
    bootstrapState(undefined, registry);
  }
  return registry;
}

class PartnerWidget extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const shadow = this.attachShadow({ mode: "open", customElementRegistry: widgetRegistry() });
    shadow.innerHTML = `<wcs-state src="${new URL("./widget-state.js", import.meta.url)}"></wcs-state>…`;
  }
}
customElements.define("partner-widget", PartnerWidget);
```

- Import the package's main entry (it exports `bootstrapState`), not `/auto` (which defines into the page's global registry), and pin the version: 4.37.1 or later. Before it a custom element in a `for:` row or an `if:` branch of the widget stays empty in today's browsers (#956).
- The shadow root is the widget's own root: one state tree there, beside the page's, and neither stylesheet reaches the other.
- **Browsers.** Scoped registries ship in Chrome / Edge 146, Safari 26 and Firefox 159 ([scoped-custom-element-registries.md](./scoped-custom-element-registries.md)). Where `new CustomElementRegistry()` throws, decide what the widget does — `community-hall`'s shows a link to the event on the hall's site rather than run on the page's copy.
- **Turbo.** Turbo's snapshot is a clone of the page, and a clone has no shadow root: a widget restored from it starts again in `connectedCallback`. Turbo's preview (`data-turbo-preview` on `<html>`) is thrown away a moment later; a placeholder there saves a connection.

## Checking such a site

- **The lint** reads the server's templates, in which `{{ }}` is the server's syntax, and fragments that have no `<wcs-state>`. Since 4.20 it follows `enableMustache: false` and reports a file with bindings and no state (`wcs/state-absent`) instead of passing it unchecked. To check a fragment's paths, lint the pages as the browser gets them: render them through the server, put each fragment into its page, and run `wcs-validate --root=<the site's public directory>` on the result.
- **The diagnostics add-on** (in `@wcstack/state` and `/auto`) reports inserted markup nothing bound (`[wcs/inserted-unbound]`), a cached copy of a drawn page (`[wcs/rendered-copy]`), since 5.2 what a Turbo morph overwrote (`[wcs/morphed-binding]`) and, since 5.1, a kept part still bound to the page before (`[wcs/kept-binding]`; one whose only bindings are `{{ }}` is not seen). A main-flow test that fails on any console warning catches them.
- **Unit tests** with `@wcstack/testing` import a state module anew for each `mount()`, so they never saw two roots share one module's object (fixed in 4.20). happy-dom puts the children appended to a `<template>` in its `.content`, as no browser does: a `for:` written in JSX draws its rows in a unit test and none on the page. Test page-to-page flows, and islands inside components, in a browser.
