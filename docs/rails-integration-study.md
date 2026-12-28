# Study: working with Rails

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
| 4 | A comparison with Stimulus, and a Rails app by a first-time author ([#1042](https://github.com/wcstack/wcstack/issues/1042)) | "Declarative and shorter" has not been measured | The same screen written twice, and a record of the mistakes |
| 5 | Laravel and Django | Once the format of 1 is settled, porting a helper should be enough | Decide after 1 |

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

"More declarative than Stimulus" would be central to presenting wcstack to Rails users. Build the same order page in Stimulus, and compare the lines, the places a change touches and a first-time author's mistakes. A screen where line items are added and removed and other people's updates arrive suits this best, because it meets the weak points of both 1 and 2.

## Defects found on the way

Both are fixed in the change that adds this record.

- **A wrong warning**: rows taken over with their `data-wcs` still on them were reported as `[wcs/kept-binding]` (an element Turbo or the like kept). `@wcstack/server` removes `data-wcs` from its rows, so its output was not.
- **The document and the behaviour differ**: the README says `renderToString`'s `resolveModule` gets a URL resolved against `baseUrl` too, but with `baseUrl` alone `<wcs-state src="/order.js">` failed with `Invalid URL`. With `url` it worked.

## What this was checked on

2026-12-28. The app was written with `@wcstack/state` 4.37.0 and checked with 5.1.0, on Rails 8.1.4.1, Turbo 8.0.23 and Chromium, with three products. The app and the check scripts are not in this repository. Firefox, Safari, a production-like network and long lists have not been checked.
