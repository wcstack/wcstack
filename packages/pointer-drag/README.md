# @wcstack/pointer-drag

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/pointer-drag` follows what a mouse, a finger or a pen drags, and tells your state what was grabbed and how far it went. `<wcs-pointer-drag>` renders nothing, and it moves nothing: the state does.

It is for moving, stretching and connecting things on a page. It is not the browser's Drag and Drop API (`draggable`, `dragstart`), which carries data between pages and files into one.

Since 5.1 (not released yet).

```html
<script type="module" src="https://esm.run/@wcstack/pointer-drag/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    const DAY = 20; // px
    export default {
      tasks: [{ id: "a", x: 2, n: 4 }, { id: "b", x: 8, n: 4 }],
      drag: null,
      selected: null,
      get rows() {
        return this.tasks.map((t) => {
          const x = t.id === this.drag?.id ? t.x + this.drag.days : t.x;
          return { id: t.id, left: `${x * DAY}px`, width: `${t.n * DAY}px` };
        });
      },
      select(event, index) { this.selected = this.tasks[index].id; },
      $eventTokens: ["dragStart", "dragMove", "dragEnd", "dragCancel"],
      $on: {
        dragStart(state, { detail }) { state.drag = { id: detail.data.id, days: 0 }; },
        dragMove(state, { detail }) { state.drag = { ...state.drag, days: Math.round(detail.dx / DAY) }; },
        dragEnd(state, { detail }) {
          const { id } = state.drag;
          const days = Math.round(detail.dx / DAY);
          state.drag = null;
          state.tasks = state.tasks.map((t) => (t.id === id ? { ...t, x: t.x + days } : t));
        },
        dragCancel(state) { state.drag = null; },
      },
    };
  </script>
</wcs-state>

<div id="chart" style="overflow: auto">
  <template data-wcs="for: rows">
    <div style="position: relative; height: 40px">
      <div class="bar" style="position: absolute; height: 30px; background: tomato"
        data-wcs="attr.data-id: .id; style.left: .left; style.width: .width; onclick: select"></div>
    </div>
  </template>
</div>
<wcs-pointer-drag target="#chart" handle=".bar"
  data-wcs="eventToken.start: dragStart; eventToken.move: dragMove; eventToken.end: dragEnd; eventToken.cancelled: dragCancel"></wcs-pointer-drag>
```

One `<wcs-pointer-drag>` serves the whole list. The handlers get copies only, never an element, so a test calls them with a plain `{ detail }`.

## Install

```bash
npm install @wcstack/pointer-drag
```

## Inputs

| Attribute | Property | Description |
|---|---|---|
| `target` | `target` | Where drags are followed (below) |
| `handle` | `handle` | A selector of what can be grabbed in it. Omitted: all of it |
| `drop` | `drop` | A selector of what `over` looks for. It may be outside `target` |
| `threshold` | `threshold` | How far a press moves before it is a drag, in px. Default `4` |

| `target` | Follows |
|---|---|
| omitted | The first element in it. `<wcs-pointer-drag>` adds no box around it (`display: contents`) |
| `"#chart"`, any selector | The first match in the same document or shadow root |
| `"self"` | `<wcs-pointer-drag>` itself, as a block |
| `"page"` | The page |

Every press finds the target again, so it may be rendered later, or replaced.

## Outputs

| Property | Type | Description |
|---|---|---|
| `dragging` | `boolean` | Whether a drag is going on |
| `start` | event | A drag began. Its `x` / `y` are where it was grabbed |
| `move` | event | The pointer moved, or what is under it scrolled |
| `end` | event | It was released |
| `cancelled` | event | It was given up. It carries the last position told |

Each `start` is followed by exactly one `end` or `cancelled`. The events are `wcs-pointer-drag:start` and so on, and `wcs-pointer-drag:dragging-changed`. Their `detail`:

| Name | Description |
|---|---|
| `data` | The grabbed element's `data-*` attributes: which row it is, or which kind of grip (`data-kind="resize"`) |
| `x` `y` | The pointer in the target's content, with what is scrolled away |
| `dx` `dy` | From where it was grabbed, scrolling included |
| `over` | The `data-*` attributes of the `drop` element under the pointer, or `null`. The grabbed element is looked through: it is usually what is under the pointer |
| `inset` | `left` `top` `right` `bottom`: from the pointer to each visible edge of the target. Negative outside |
| `pointerType` | `"mouse"`, `"touch"` or `"pen"` |
| `altKey` `ctrlKey` `metaKey` `shiftKey` | As in the pointer's event |

**Commit with the `detail` of `end`**, not with what the last `move` left: the content can scroll between the two.

## Command

| Command | Description |
|---|---|
| `cancel()` | Gives the drag up |

The Escape key does the same. A drag is also cancelled when the browser takes the pointer away, and when the target leaves the page.

## What it takes care of

- A press that does not move is a click: `onclick:` on the handle works. A drag is not followed by a click.
- The pointer is followed outside the target and outside the window.
- A second finger, the right button, and a press in an input field inside a handle do not drag.
- A press on a handle selects no text, and does not start the browser's own drag of an image or a link.
- **Touch**: a finger on a handle drags; elsewhere it scrolls as usual. No CSS is needed for that. To let the browser scroll in one direction from a handle, give the handle a `touch-action` such as `pan-y`: the element then leaves it to that.

## Recipes

### Scroll at the edge

With [`<wcs-raf>`](../raf/README.md) and [`<wcs-scroll>`](../scroll/README.md). The content that scrolls under a pointer that stays is told as `move`, so the bar keeps up.

```html
<wcs-raf manual data-wcs="command.start: $command.startFrames; command.stop: $command.stopFrames; eventToken.tick: frame"></wcs-raf>
<wcs-scroll target="#chart" data-wcs="command.moveBy: $command.scrollBy"></wcs-scroll>
```

```javascript
dragStart(state, { detail }) {
  state.drag = { id: detail.data.id, days: 0, right: Infinity };
  state.$command.startFrames.emit();
},
dragMove(state, { detail }) {
  state.drag = { ...state.drag, days: Math.round(detail.dx / DAY), right: detail.inset.right };
},
frame(state, { detail }) {
  if (!state.drag) return;
  const depth = 48 - state.drag.right; // how deep in the last 48 px
  if (depth > 0) state.$command.scrollBy.emit((depth * 20 * Math.min(detail.dt, 100)) / 1000, 0);
},
```

`dragEnd` and `dragCancel` then also do `state.$command.stopFrames.emit()`. Where a fixed column covers the left edge, take its width off `inset.left`.

### Without dragging

Some people cannot drag, so every change a drag makes needs another way ([WCAG 2.2, 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements)). Buttons that change the same data are enough:

```html
<button data-wcs="onclick: earlier">One day earlier</button>
<button data-wcs="onclick: later">One day later</button>
```

```javascript
shift(days) {
  this.tasks = this.tasks.map((t) => (t.id === this.selected ? { ...t, x: t.x + days } : t));
},
earlier() { this.shift(-1); },
later() { this.shift(1); },
```

## CSS styling with `:state()`

| State | On while |
|---|---|
| `dragging` | A drag is going on |

```css
body:has(wcs-pointer-drag:state(dragging)) { cursor: grabbing; }
```

With the `debug-states` attribute it also shows as `data-wcs-state-dragging`. Where a browser has no `:state()`, bind `dragging`.

## Notes

- `move` is told for every move the browser tells. Nothing is thinned out.
- Positions are screen pixels: in a target that is scaled with `transform`, divide by the scale.
- `over` looks through the element that was grabbed. If the page replaces it during the drag, the new one is in the way: give it `pointer-events: none`.
- Pinching and rotating with two fingers is not covered.
- In Firefox, a page that places elements from their scroll position gets one "scroll-linked positioning effect" warning in the console. Scrolling at the edge is such an effect.

## Headless usage (`PointerDragCore`)

```typescript
import { PointerDragCore } from "@wcstack/pointer-drag";

const drag = new PointerDragCore();
drag.handle = ".bar";
drag.addEventListener("wcs-pointer-drag:end", (e) => console.log((e as CustomEvent).detail.dx));
drag.observe(document.querySelector("#chart")!);

drag.dispose();
```

`new PointerDragCore(target?)` sends its events to `target`, or to itself.

## License

MIT
