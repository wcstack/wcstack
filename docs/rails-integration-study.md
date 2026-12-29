# Study: working with Rails
<!-- doc-status: proposal — not built or not decided; do not write code as if it were -->

[日本語](./rails-integration-study.ja.md)

- **Status**: a list of research topics, proposed on 2026-12-28. Neither the order nor any implementation is decided.
- **In one line**: start with a form in which wcstack takes over a list ERB rendered, as it stands. Alongside it, add a warning where Turbo's morph leaves the screen and the state silently different.
- **Why**: building a small Rails + wcstack order app (choose bags of coffee, send them with `form_with`) left three concerns. Turbo's cache is turned off, so Back loses what was entered. Partial updates need their bindings managed. The list is drawn with `for:`, so ERB's first render goes unused.

## Topics and order

| Order | Topic | What is known | First deliverable |
| --- | --- | --- | --- |
| 1 | Taking over a list ERB rendered ([#1038](https://github.com/wcstack/wcstack/issues/1038)) | Marks written by hand in ERB were taken over, but their format is not a public promise | A design note on the smallest format for servers in other languages |
| 2 | A bridge to Turbo (Back, Streams, morph; [#1040](https://github.com/wcstack/wcstack/issues/1040)); the warning for morph is [#1039](https://github.com/wcstack/wcstack/issues/1039) | A small prototype handled all three. With nothing done, morph leaves a silent mismatch | A warning for morph, and a decision on where the bridge lives |
| 3 | Telling the lint the seed's type ([#1041](https://github.com/wcstack/wcstack/issues/1041)) | In the ERB itself, a misspelling under `cart` passes | A way to run the lint from the Rails tests |
| 4 | A comparison with Stimulus, and a Rails app by a first-time author ([#1042](https://github.com/wcstack/wcstack/issues/1042)) | Measured: about the same number of lines ([4](#4-a-comparison-with-stimulus-and-a-rails-app)) | The same screen written twice, and a record of the mistakes |
| 5 | Laravel and Django | Once the format of 1 is settled, porting a helper should be enough | Decide after 1 |
| 6 | Drawing the list on the server without writing the rows twice | Drawn by Node beside the app, and inside Ruby ([6](#6-drawing-the-list-on-the-server-without-writing-the-rows-twice)) | A decision on how to deliver it |

## 1. Taking over a list ERB rendered

The order page was written in three ways and compared with the JS delayed by 1.2 seconds.

| Written as | Products before the JS arrives | Layout shift (CLS) | Product cards without JS | DOM after binding |
| --- | --- | --- | --- | --- |
| `for:` | 0, total ¥0 | 0.106 | 0 (the `<noscript>` fields show) | Built anew |
| ERB + takeover marks | 3, total ¥3,380 | 0 | 3 | ERB's elements, kept |
| ERB + index paths | 3, total ¥3,380 | 0 | 3 | ERB's elements, kept |

**Takeover marks** are the comments and the `<wcs-ssr>` that `@wcstack/server` puts in its output, written in ERB. One partial rendered both the rows and the template.

```html
<script type="application/json" id="menu">{"items": …}</script>
<wcs-state mount="cart" state="menu"></wcs-state>
<wcs-ssr>
  <script type="application/json">{"cart": {"items": …}}</script>
  <template id="wcs-t0" data-wcs="for: cart.items">(an empty row)</template>
</wcs-ssr><wcs-state src="/order.js" enable-ssr></wcs-state>
…
<!--wcs-p:wcs-t0--><!--wcs-[--><!--wcs-|-->(row 1)<!--wcs-|-->(row 2)<!--wcs-]-->
```

**Index paths** are bindings such as `textContent: cart.items.0.quantity`. They use released features only, so a page whose rows do not change in number can use them now. Rows cannot be added or removed, and a button's handler has to read the row number itself.

Questions to answer:

- **What to promise.** The state README says the marks' format is not an API. A `<wcs-ssr>` without `version` is also taken over with no version check. Other languages need a smallest format that is fixed.
- **How to report drift.** When ERB's rows were made to differ from the template, the rows were rebuilt and the values corrected, but nothing warned of the drift. An author would want to know during development.
- **Whether calculations have to be written twice.** The line amounts, the total, the disabled buttons and the digit grouping were written in both ERB and JS. The choice is to accept that for the first values, or to render with Node.
- **What rendering with Node costs.** `@wcstack/server` took about 9 ms a render on average for this page, and about 200 ms for the first. The duplicate calculations go, but Node has to run beside Rails.

**Settled (2026-12-28).** The author chose a small format with a version of its own, read by the `ssr` add-on, and asked that rendering with Node be shown too. Both are in [server-markup-format.md](./server-markup-format.md). Drift in the shape or the number of rows is now reported; the marks written by hand above were `@wcstack/server`'s and are not to be used.

## 2. A bridge to Turbo

**Settled (2026-12-28).** The author chose a small package: [`@wcstack/turbo`](../packages/turbo/README.md). It carries the seed volumes' data and the page's fields on Back, starts the rest again, and merges on a morph: what the server changed since it last sent the data wins, the rest stays the user's.

The prototype is [bridge.js](./research/rails-integration/bridge.js).

### Back loses what was entered

[islands.md](./islands.md) says to turn Turbo's cache off. That may not have to be required. The prototype remembers the HTML from before it was bound, and writes `cart` as it was at caching time back into the seed. After changing a quantity and the grind, going to the history page and coming Back, both were still there with no request. Changing quantities after that, a second Back and placing the order worked too.

Open: state outside `cart`, restarting elements such as `<wcs-ws>`, Turbo's previews, and going Back to an old page after the order is placed.

### Binding Frames and Streams again

The steps for Frames are in islands.md. Reading the same seed twice is [#870](https://github.com/wcstack/wcstack/issues/870). There are no steps for Streams. The prototype wraps `render` in `turbo:before-stream-render`, and bound what append and replace inserted.

### Morph leaves the screen and the state different

[Turbo's morphing](https://turbo.hotwired.dev/handbook/page_refreshes) is opt-in, and Rails pairs it with `broadcasts_refreshes`. Refreshing the page with morph did this:

| Written as | With nothing done | Warning |
| --- | --- | --- |
| `for:` | The product list disappears | Yes (`[wcs/inserted-unbound]`) |
| Either ERB form | The quantities return to the server's, but the state keeps the earlier ones. After the next click the page shows 3, 0 and 1 bags with a total of ¥5,660, which is for 3, 1 and 1 | None about this mismatch |

The further topic 1 goes, the more pages can meet this. The prototype kept the island out of the morph and wrote the new seed to the state, and the two agreed. Quantities the user had not sent were overwritten by the server's, though. The rule for which to keep is the heart of this topic.

### Where the bridge lives

The options are a recipe in the documents, a small package such as `@wcstack/turbo`, and JS shipped in a gem. The steps combine in many ways and a recipe is easy to copy wrongly, so this study recommends the small package.

## 3. Telling the lint the seed's type

With `count` misspelt as `cuont`, the lint found it in the ERB itself. With `.notes` misspelt as `.notez`, it reported nothing on the ERB and found it in the HTML Rails rendered. Passing the HTML of the Rails integration tests to the lint is the cheapest fix. Deriving a `stateSchema` from the server's definition of the seed is the next option to compare.

**Settled (2026-12-28, [#1041](https://github.com/wcstack/wcstack/issues/1041)).** The three guides show the check as a test of the server's, each run on the example app with a misspelt path. A hand-written `stateSchema` beside the ERB finds `cart.notez` in the template itself. Where there is none, the lint says it did not check the paths under the seed.

## 4. A comparison with Stimulus, and a Rails app

Can wcstack be called more declarative and shorter than Stimulus? The same screen was built in both, and measured (2026-12-28, [#1042](https://github.com/wcstack/wcstack/issues/1042)).

**The answer: not shorter.** The line counts are about the same, and the Stimulus version was built faster and with fewer mistakes. wcstack was better in two things: it names the mistake when one is made, and it has rules for input that meets the server's updates. Present it to Rails users with those two, not with line counts.

### How

- The screen is a quote: line items added and removed, amounts, discount and tax, validation errors per row, other people's saves and comments arriving, and unsaved input that survives Back. Eight requirements.
- Two authors built it from the same Rails 8.1 base, one with wcstack and one with Stimulus. Both were the same AI model, given the requirements and the public documents only.
- Both passed the same 13 tests, written by us, before they were compared.

### Results

| | wcstack | Stimulus |
|---|---|---|
| Lines of code, without blank lines and comments | 265 (JS 187, templates and helper 78) | 252 (JS 182, templates 70) |
| The author's time and tool calls | 13.6 min, 26 | 7.0 min, 20 |
| Mistakes the author fixed | 10 | 2 |
| Add a computed value, lines added (how much more for free shipping) | 2 places, 4 lines | 3 places, 5 lines |
| Add an input and use it in a total (cost and margin), lines added | 9 places, 17 lines | 10 places, 12 lines |

Seven mistakes were then made on purpose, to see what speaks up.

| Mistake | wcstack | Stimulus |
|---|---|---|
| A name in a display, a row's display, a field, a computation (four) | All four told on load, with the near name. The lint finds them too | All four fail on load. The row's display says only `Cannot set properties of null`, without the name |
| A handler's name | Told on the click. The lint finds it before | Told on the click |
| The file's (controller's) name | Told on load | **Nothing** |
| Wiring left out (the row mark / the recomputing `data-action`) | Told on load | **Nothing** |

### What it says

- **wcstack's version is long because of input that meets updates.** With `@wcstack/turbo` the server wins a field both changed. This screen wanted the user's unsaved input to win, so the author kept the edits in a volume of their own, laid over the server's values. That is also why one more input touches so many places.
- **A change that is mostly computation is a little smaller in wcstack.** One place fewer is nothing to advertise.
- **Of the author's 10 mistakes, the console or the lint told 3.** Five were found by the author's own tests. They gather where Turbo and wcstack meet.

The comparison is biased. The model knows Stimulus well and wcstack hardly at all, and there was one author each and one screen. No human author was measured.

### What it found

Every report was reproduced before it was sorted.

| Kind | Finding | Outcome |
|---|---|---|
| Defect (`@wcstack/turbo`, not released) | **A morph took the choice of a `checkbox:` or `radio:`, and what a field with an input filter (`value\|trim:`) shows, off the screen.** The state kept it | Fixed |
| Lint error (a format not released) | `.name` in a `markup-1` row was called outside a `for:`, so a page written as documented always failed `--strict` | Fixed |
| Lint error | An assignment to a volume's path was called a typo; an id under an empty object, a missing path | Fixed |
| False runtime warning | `"14" is not declared. Did you mean "14"?` | Fixed |
| Gaps in the documents | Back does not have the changes made in the meantime; the server wins the same field; a `$watch` on a parent path does not run; a volume that arrives later does not run a getter that read its parent | Written in [turbo's README](../packages/turbo/README.md) and [islands.md](./islands.md) |
| Design questions | The state cannot tell how many elements a Stream added (the author wrote a `MutationObserver`). There is no setting to let the user's input win the same field | Open |

The app is not in this repository. Each fix has its test.

## 6. Drawing the list on the server without writing the rows twice

With `markup-1` (1), a row's values are written in ERB too: `<%= item.price %>` and `value: .price`, `number_with_delimiter` and `|locale`, and the totals in both Ruby and JavaScript. In 5.2 and 5.3, drawing without a DOM ([`@wcstack/server-lite`](../packages/server-lite/README.md)) came to take pages with `mount=`, so we measured whether that can go (2026-12-29, 5.3.0).

**The answer: it can, and without Node.** The lists were drawn inside the Rails process, from ERB that has only the template. What is left is to decide how Ruby gets it.

The quote app of 4 ran in three forms. All three pass the same 15 tests, Turbo's Back, morphs and Streams included.

| | `markup-1` (today) | Node beside the app | Inside Ruby |
|---|---|---|---|
| Where a row is written | the template and ERB | the template only | the template only |
| Values in the page's ERB (`<%= %>`) | 24 | 7 | 7 |
| What else it needs | nothing | a Node process | the gem `mini_racer`, and one file of 420 KB |
| A page of 3 rows | 5.2 ms | 8.3 ms | 7.8 ms |
| 100 rows | 12.7 ms | 12.3 ms | 13.4 ms |
| 1,000 rows | 75 ms | 54 ms | 60 ms |
| When it cannot be drawn | — | the page goes out as it was, and the browser draws | the same |

The times are medians for the whole page, with production settings on one development machine (4 cores). The ERB of `markup-1` renders its partial row by row.

### Inside Ruby

[The prototype](./research/rails-integration/in-process/) puts `@wcstack/server-lite` in one file and calls it with `mini_racer` (V8). Small stand-ins take the place of the parts of Node it uses. The HTML of the quote page is the same as Node's, byte for byte. The first draw took about 80 ms, those after it about 1 to 1.5 ms.

Known limits:

- There is no network and no timer. ERB hands over the data as a seed.
- A state file that imports another file does not work.
- There is one V8 per process, and draws wait for each other. Five clients asking for 100 rows got 89 pages a second (Node beside the app 114, `markup-1` 79).
- It takes memory. Drawing a page of 1,000 rows again and again went past 450 MB; with a cleanup every 60 draws it stayed around 200 MB. The page's HTML differs each time, so the 200 pages server-lite remembers are kept for nothing.

### What the app had to change

The app's state could not be drawn as it was. `checkPage()` named both places, with their lines.

- The `MutationObserver` in `$connectedCallback` moved to a script of the page.
- `document.querySelector` in the function that saves (the CSRF token) now starts from the event's element.

### Defects found on the way

Both were in `@wcstack/turbo` 5.3.0, and are fixed in the change that adds this record. No test had run a page drawn by `@wcstack/server` together with Turbo.

- **After a morph, a second copy of the list appeared at the end of the page.** The server's `<wcs-ssr>` went into the page, and the templates in it were bound.
- **With an `if:` in a row, it warned wrongly that it was loaded after the page was bound.** Back asked the server, and the first refresh took away what the user had typed.

### To decide next

There are three ways to deliver it.

- **A. Add one file to server-lite that runs outside Node** (recommended). A Ruby gem can be a thin reader of it, and other languages can use the same file.
- **B. Make a gem for Rails only.** The quickest for Rails. Other languages would do the work again.
- **C. Only describe Node beside the app.** Nothing more to maintain. It does not reach those who do not want to run Node.

## Defects found on the way

Both are fixed in the change that adds this record.

- **A wrong warning**: rows taken over with their `data-wcs` still on them were reported as `[wcs/kept-binding]` (an element Turbo or the like kept). `@wcstack/server` removes `data-wcs` from its rows, so its output was not.
- **The document and the behaviour differ**: the README says `renderToString`'s `resolveModule` gets a URL resolved against `baseUrl` too, but with `baseUrl` alone `<wcs-state src="/order.js">` failed with `Invalid URL`. With `url` it worked.

## What this was checked on

2026-12-28. The app was written with `@wcstack/state` 4.37.0 and checked with 5.1.0, on Rails 8.1.4.1, Turbo 8.0.23 and Chromium, with three products. The app and the check scripts are not in this repository. Firefox, Safari, a production-like network and long lists have not been checked.
