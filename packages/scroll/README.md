# @wcstack/scroll

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/scroll` gives the scroll position of an element, or of the page, to your state, and moves it. `<wcs-scroll>` renders nothing of its own.

Since 5.1 (not released yet).

```html
<script type="module" src="https://esm.run/@wcstack/scroll/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      left: 0,
      today: 40,
      dayWidth: 18,
      get width() { return `${this.dayWidth * 365}px`; },
      $commandTokens: ["scrollTo"],
      showToday() { this.$command.scrollTo.emit(this.today * this.dayWidth, null); },
    };
  </script>
</wcs-state>

<div id="chart" style="overflow: auto">
  <div style="height: 200px" data-wcs="style.width: width"></div>
</div>
<wcs-scroll target="#chart" data-wcs="left: left; command.moveTo: $command.scrollTo"></wcs-scroll>

<button data-wcs="onclick: showToday">Today</button>
<p data-wcs="textContent: left"></p>
```

The position is an output and a pair of commands, not a two-way value: a person's scrolling and a write of your state would each rewrite the other's.

## Install

```bash
npm install @wcstack/scroll
```

## Input

| Attribute | Property | Description |
|---|---|---|
| `target` | `target` | What scrolls (below) |

| `target` | Follows |
|---|---|
| omitted | The first element in it. `<wcs-scroll>` adds no box around it (`display: contents`) |
| `"#chart"`, any selector | The first match in the same document or shadow root |
| `"self"` | `<wcs-scroll>` itself, as a block. Give it a size and `overflow: auto` |
| `"page"` | The page |

A change takes effect in a microtask, and a command issued before that already goes to the new target.

## Outputs

Both come from one event, `wcs-scroll:change`, whose `detail` is `{ left, top }`.

| Property | Type | Description |
|---|---|---|
| `left` | `number` | `scrollLeft`. Negative in a right-to-left element, as in the browser |
| `top` | `number` | `scrollTop` |

The browser tells a scroll once a frame, so there is nothing to throttle. After a command the new position is told at once.

## Commands

| Command | Description |
|---|---|
| `moveTo(left, top)` | Moves to the position. A direction given `null`, or left out, stays |
| `moveBy(x, y)` | Moves by a distance. **Less than a pixel is kept for the next call** |
| `observe()` | Finds the target again ([below](#a-target-that-comes-later)) |

Both move at once, also where the page's CSS says `scroll-behavior: smooth`.

Why `moveBy` keeps the fraction: given less than a pixel, `scrollBy()` drops it in some browsers and rounds it up in others. `scrollBy(0.4, 0)` a hundred times moves 40 px in Firefox and not at all in Chromium and WebKit. A distance computed from a frame's time is that small on a fast display.

## Recipes

### Render only the rows near the screen

```html
<wcs-state>
  <script type="module">
    const ROW = 24, COUNT = 40;
    export default {
      top: 0,
      items: Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `Row ${i}` })),
      get first() { return Math.max(0, Math.floor(this.top / ROW) - 5); },
      get shown() { return this.items.slice(this.first, this.first + COUNT); },
      get offset() { return `${this.first * ROW}px`; },
      get height() { return `${this.items.length * ROW}px`; },
    };
  </script>
</wcs-state>

<wcs-scroll data-wcs="top: top">
  <div style="height: 600px; overflow: auto">
    <div style="box-sizing: border-box" data-wcs="style.height: height; style.paddingTop: offset">
      <template data-wcs="for: shown"><div style="height: 24px" data-wcs="textContent: .name"></div></template>
    </div>
  </div>
</wcs-scroll>
```

What else such a list needs is in [Long lists §4](../../docs/long-lists.md#4-rendering-only-the-rows-near-the-screen).

### Keep the place when the content changes size

The content has its new size only when the update is on the page, so move in [`$afterRender`](../state/README.md#afterrender--once-when-this-update-is-on-the-page):

```javascript
zoomIn() {
  const day = this.left / this.dayWidth;
  this.dayWidth *= 2;
  this.$afterRender(() => this.$command.scrollTo.emit(day * this.dayWidth, null));
},
```

### A target that comes later

`<wcs-scroll>` finds its target when it is connected. A target that an `if:` renders later, or renders again, is found by the next `moveTo` / `moveBy`; until then its scrolling is not followed. Put `<wcs-scroll>` in the same `if:` as its target, or issue `observe()` when the target is there.

### Scroll at the edge while something is dragged

With `<wcs-pointer-drag>`: [its README](../pointer-drag/README.md#scroll-at-the-edge).

## Notes

- **To move an element with the scroll**, use `position: sticky` or a CSS scroll-driven animation. The position reaches the state after the browser has scrolled, so an element placed from it lags by a frame.
- **Whether the end was reached** is `<wcs-intersect>`'s to say, with an element at the end.
- **Server rendering** (`@wcstack/server`): there is no scrolling, and both are `0`.

## Headless usage (`ScrollCore`)

```typescript
import { ScrollCore } from "@wcstack/scroll";

const scroll = new ScrollCore();
scroll.addEventListener("wcs-scroll:change", (e) => console.log((e as CustomEvent).detail));
scroll.observe(document.querySelector("#chart")!);
scroll.moveTo(400, null);

scroll.dispose();
```

`new ScrollCore(target?)` sends its events to `target`, or to itself. `observe(element, source?)` follows `element`; `source` is what sends its `scroll` events, for the page: `observe(document.scrollingElement!, document)`.

## License

MIT
