# @wcstack/speech

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/speech` is a headless Web Speech component pair for the wcstack ecosystem.

These are not visual UI widgets. They are **async primitive nodes** that turn the browser's Web Speech APIs into reactive state — the same way `@wcstack/fetch` turns a network request into reactive state and `@wcstack/geolocation` turns the device's location into reactive state.

The package ships two complementary tags, the two halves of the same protocol:

| Tag | API | Direction | Protocol role |
|---|---|---|---|
| **`<wcs-speak>`** | SpeechSynthesis (TTS) | state → speech | command-token (state drives speech) |
| **`<wcs-listen>`** | SpeechRecognition (STT) | speech → state | event-token (recognition flows to state) |

Their coexistence in one package is the point: `<wcs-speak>` is a perfect showcase of **command-driven output**, `<wcs-listen>` of **event-driven input**. Wire them together for a speak ⇄ listen loop.

Both follow the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`SpeakCore` / `ListenCore`) wraps the native API, normalizes data, manages lifecycle/permission, and never throws (failures surface through `error`).
- **Shell** (`<wcs-speak>` / `<wcs-listen>`) connects that state to DOM attributes, lifecycle, and declarative commands.
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`.

## Install

```bash
npm install @wcstack/speech
```

Or buildless via CDN (registers both tags):

```html
<script type="module" src="https://esm.run/@wcstack/speech/auto"></script>
```

---

## `<wcs-speak>` — text to speech

### Two ways to speak

`<wcs-speak>` exposes the same action through two surfaces that differ in **when they fire**:

```html
<!-- 1. Reactive: speaks whenever `status` changes (same value is NOT re-spoken). -->
<wcs-speak data-wcs="say: status"></wcs-speak>

<!-- 2. Imperative: speaks on demand, even the same text again, via the command token. -->
<wcs-speak data-wcs="command.speak: $command.announce"></wcs-speak>
```

```js
// state
export default {
  $commandTokens: ["announce"],
  status: "Ready.",
  onClick() {
    this.$command.announce.emit("Button clicked again.");  // imperative — re-speaks same text
  },
};
```

| Surface | Fires when | Same value re-speaks? | Use for |
|---|---|---|---|
| `say` (reactive input) | the bound value **changes** | no (guarded) | status / a11y announcements |
| `speak` (imperative command) | the command is **invoked** | yes | "speak this on click", "say it again" |

> **Tip:** settle a rapidly-changing source (e.g. an `<input>` value) with `<wcs-debounce>` (`source:` → `value:`) before binding it to `say`, or it will speak on every keystroke — `data-wcs` has no `debounce` filter. Set the `manual` attribute to mute the `say` path entirely (also the hook for muting speech while listening — see the echo example).

### Word-boundary highlighting

`charIndex` / `spokenWord` update as each word is spoken — bind them to highlight the currently-spoken word (karaoke-style).

### Attributes / Inputs

| Attribute | Input | Type | Default | Meaning |
|---|---|---|---|---|
| — | `say` | string | — | reactive: writing a new value speaks it |
| `rate` | `rate` | number | `1` | speech rate (0.1–10) |
| `pitch` | `pitch` | number | `1` | pitch (0–2) |
| `volume` | `volume` | number | `1` | volume (0–1) |
| `voice` | `voice` | string | — | voice selected by `name` |
| `lang` | `lang` | string | — | BCP-47 language tag |
| `manual` | `manual` | boolean | `false` | mute the `say` path |

**`null` and `undefined`.** The inputs backed by an attribute (`rate`, `pitch`, `volume`, `voice`, `lang`, `manual`) take `null` as "clear": the attribute is removed and the input falls back to its default. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`. (`@wcstack/state` writes `undefined` after a value since 5.0 (not released yet), as React 19 does when a prop that had a value is removed; a direct assignment can too.) `say` ignores both — there is nothing to speak.

### Observable Properties (outputs)

| Property | Type | Meaning |
|---|---|---|
| `voices` | `SpeechVoiceInfo[]` | available voices (populated asynchronously) |
| `speaking` | boolean | an utterance is being spoken |
| `paused` | boolean | speech is paused |
| `pending` | boolean | utterances are queued |
| `charIndex` | number \| null | offset of the word being spoken |
| `spokenWord` | string \| null | the word being spoken |
| `error` | `WcsSpeakErrorDetail` \| null | last failure |
| `errorInfo` | `WcsIoErrorInfo` \| null | serializable failure taxonomy (`code` / `phase` / `recoverable`) derived from `error` — SpeechSynthesis codes, see [Notes & limitations](#notes--limitations); additive, `error` shape unchanged |
| `unsupported` | boolean | SpeechSynthesis is unavailable |

### Commands

| Command | Meaning |
|---|---|
| `speak(text)` | queue an utterance (uses current `rate`/`pitch`/… attributes) |
| `cancel()` | clear the queue and stop |
| `pause()` / `resume()` | suspend / resume |

### Optional DOM triggering

With `autoTrigger` on (default), clicking an element carrying `data-speaktarget="<id>"` speaks its `data-speaktext` (or its text content) through the `<wcs-speak id="<id>">`.

```html
<wcs-speak id="tts"></wcs-speak>
<button data-speaktarget="tts" data-speaktext="Hello!">Speak</button>
```

---

## `<wcs-listen>` — speech to text

```html
<!-- Auto-start on connect; bind the transcript to state -->
<wcs-listen lang="en-US" interim data-wcs="finalTranscript: transcript; interimTranscript: draft"></wcs-listen>

<!-- Manual, continuous, command-driven -->
<wcs-listen manual continuous max-restarts="5"
  data-wcs="command.start: $command.listen; finalTranscript: transcript; listening: isListening"></wcs-listen>
```

Like `<wcs-geo>`, it has two phases: a **one-shot** recognition (default) and a **continuous** session (`continuous` attribute). The browser still ends a session on silence; auto-restart bridges that, but is **opt-in via `max-restarts`** — `continuous` *alone* (with the default `max-restarts="0"`) does **not** restart on silence. Set `max-restarts="5"` to bridge up to 5 silences. This bound is deliberate: unbounded restart is an infinite-loop / quota-exhaustion risk.

> **Microphone auto-start.** Without `manual`, `<wcs-listen>` calls `start()` on connect — placing the tag in the DOM begins recognition (a permission prompt, then continuous capture). **Add `manual` to require an explicit `start()` / DOM-trigger / `trigger` write instead.** Mirrors `<wcs-geo>`'s `manual` convention, but mind that microphone capture is more privacy-sensitive.

### Attributes / Inputs

| Attribute | Input | Type | Default | Meaning |
|---|---|---|---|---|
| `lang` | `lang` | string | — | BCP-47 language tag |
| `continuous` | `continuous` | boolean | `false` | keep the session open & auto-restart on end |
| `interim` | `interim` | boolean | `false` | emit live interim transcripts |
| `max-restarts` | `maxRestarts` | number | `0` | cap on automatic restarts (continuous) |
| `manual` | `manual` | boolean | `false` | do not auto-start on connect |
| — | `trigger` | boolean | — | momentary: `false`→`true` starts a session |

**`null` and `undefined`.** As on `<wcs-speak>`, the inputs backed by an attribute (`lang`, `continuous`, `interim`, `maxRestarts`, `manual`) take `null` as "clear" (the attribute is removed, the input falls back to its default) and `undefined` as "no value supplied" (the attribute goes back to the value written in the markup, or none); neither is ever written as the string `"null"` / `"undefined"`. `trigger` ignores both.

### Observable Properties (outputs)

| Property | Type | Meaning |
|---|---|---|
| `interimTranscript` | string | live, not-yet-final text |
| `finalTranscript` | string | accumulated final text |
| `result` | `WcsListenResultDetail` \| null | latest result (transcript / confidence / alternatives / isFinal) |
| `listening` | boolean | a session is active |
| `permission` | `"prompt"\|"granted"\|"denied"\|"unsupported"` | microphone permission |
| `error` | `WcsListenErrorDetail` \| null | last failure |
| `errorInfo` | `WcsIoErrorInfo` \| null | serializable failure taxonomy (`code` / `phase` / `recoverable`) derived from `error` — SpeechRecognition codes, see [Notes & limitations](#notes--limitations); additive, `error` shape unchanged |
| `unsupported` | boolean | SpeechRecognition is unavailable — since 4.5 also on a page that cannot use the microphone (not a secure context, or a Permissions-Policy); `permission` is then `"unsupported"` too, and `start()` says why in `error` |

### Commands

| Command | Meaning |
|---|---|
| `start()` | begin a session (resets transcripts). While a stopped session is still ending, the new one begins at its end — the browser runs one at a time — and what the old one still says is dropped. Since 4.36; before, such a `start()` was lost |
| `stop()` | stop gracefully (no auto-restart) |
| `abort()` | stop immediately |

### Optional DOM triggering

Clicking an element with `data-listentarget="<id>"` toggles `start()` / `stop()` on the target `<wcs-listen>`.

---

## CSS styling with `:state()`

`<wcs-speak>` and `<wcs-listen>` each reflect their boolean output states onto
their own [`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style them directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

### `<wcs-speak>`

| State | On when |
|-------|---------|
| `speaking` | `wcs-speak:speaking-changed` fires with `true` (cleared on `false`) |
| `paused` | `wcs-speak:paused-changed` fires with `true` (cleared on `false`) |
| `pending` | `wcs-speak:pending-changed` fires with `true` (cleared on `false`) |
| `unsupported` | `wcs-speak:unsupported-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-speak:error` fires with a non-`null` detail (cleared on `null`) |

```css
wcs-speak:state(speaking) ~ .indicator { color: green; }
wcs-speak:state(unsupported) ~ .fallback { display: block; }
```

### `<wcs-listen>`

| State | On when |
|-------|---------|
| `listening` | `wcs-listen:listening-changed` fires with `true` (cleared on `false`) |
| `unsupported` | `wcs-listen:unsupported-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-listen:error` fires with a non-`null` detail (cleared on `null`) |

```css
wcs-listen:state(listening) ~ .mic-indicator { color: red; }
form:has(wcs-listen:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but the components keep working normally (graceful
degradation, never-throw). This matters in particular for `<wcs-listen>`'s
`unsupported` state, since SpeechRecognition itself is Chrome-only (see
"Notes & limitations" below) — `:state(unsupported)` is exactly the selector
you would use to show a fallback in every other browser.

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-speak:not(:defined)` / `wcs-listen:not(:defined)` instead.

### Debugging

Custom states are invisible in DevTools' Elements panel and `attachInternals()`
cannot be called twice, so there is no console way to inspect them directly.
Two debug-only aids are provided for that:

- `el.debugStates` — a **snapshot** array of the currently-on state names
  (e.g. `["speaking"]`). It is not part of `wc-bindable` (not a bind target)
  and its shape is not a guaranteed contract — use it for debugging only.
- The `debug-states` attribute (opt-in, default off) mirrors state changes
  onto `data-wcs-state-*` attributes on the element, so the Elements panel
  highlights them as they toggle:

  ```html
  <wcs-speak say="Hello" debug-states></wcs-speak>
  <wcs-listen debug-states></wcs-listen>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attributes exist purely to make state changes visible while debugging with
DevTools open; they are not a supported styling hook.

## Notes & limitations

- **Since 4.8, `<wcs-listen>` decides on connect one microtask later**: whether to start (`manual`) and with which `lang` / `continuous` / `interim` / `max-restarts`, with the attributes as they are then ([timing contract](../../docs/timing-and-firing-contract.md) §23). `@wcstack/router` puts a route's elements back on a parameter-only navigation before `@wcstack/state` writes the next route's inputs: starting at once listened in the previous route's language. `stop()` / `abort()` in the same task cancel the start.
- **Secure context required.** Both APIs need HTTPS or `localhost`; `<wcs-listen>` additionally needs microphone permission.
- **Browser support.** SpeechSynthesis is broad; SpeechRecognition is Chrome-only (vendor-prefixed `webkitSpeechRecognition`) — `<wcs-listen>` reports `unsupported` elsewhere.
- **SpeechSynthesis is a global singleton.** `<wcs-speak>` does **not** `cancel()` on disconnect (that would stop other instances); call `cancel()` explicitly to stop audio. A disconnected element stops tracking but any in-flight utterance finishes.
- **Echo loop.** When wiring `<wcs-listen>` → state → `<wcs-speak>`, mute speaking while listening (e.g. bind `manual`) so the synthesized audio is not re-recognized. See the echo example. Since 4.5 a `<wcs-speak>` that starts speaking while a `<wcs-listen>` on the page is listening warns once per element (`[wcs/speech-echo]`): without the mute, what is heard is spoken again, longer each round.
- **`errorInfo` — additive failure taxonomy.** Alongside `error`, each element exposes an **additive** bindable output `errorInfo` (`WcsIoErrorInfo` = a stable `code` / `phase` / `recoverable` / `message`), derived from the same failure — the `error` shape is unchanged — and cleared to `null` on success. The two elements have **different** code sets (SpeechRecognition vs SpeechSynthesis error enums), both defined in `core/speechCapabilities.ts`:
  - **`<wcs-listen>`** (`WCS_LISTEN_ERROR_CODE`, event `wcs-listen:error-info-changed`): `capability-missing` (phase `probe` — SpeechRecognition absent), `not-allowed` (`start` — `not-allowed` / `service-not-allowed`, mic permission denied), `not-readable` (`start` — `audio-capture`, mic unreadable), `no-speech` (`execute`, recoverable — silence, nothing detected), `network-error` (`execute`, recoverable — `network`), `aborted` (`execute`, recoverable — session interrupted), `invalid-argument` (`start` — `language-not-supported` / `bad-grammar`), `speech-error` (`execute` — defensive fallback for any other code).
  - **`<wcs-speak>`** (`WCS_SPEAK_ERROR_CODE`, event `wcs-speak:error-info-changed`): `capability-missing` (phase `probe` — SpeechSynthesis absent), `not-allowed` (`start` — synthesis disallowed), `aborted` (`execute`, recoverable — `canceled` / `interrupted`), `not-readable` (`execute` — `audio-busy` recoverable, `audio-hardware` not), `network-error` (`execute`, recoverable — `network`), `invalid-argument` (`start` — `language-unavailable` / `voice-unavailable` / `text-too-long` / `invalid-argument`), `synthesis-failed` (`execute` — `synthesis-unavailable` / `synthesis-failed`), `speech-error` (`execute` — defensive fallback).

  The `WcsIoErrorInfo` type and the `WCS_LISTEN_ERROR_CODE` / `WCS_SPEAK_ERROR_CODE` constants are exported.

## Headless usage (`SpeakCore` / `ListenCore`)

Both Cores are framework-agnostic and usable without the custom elements, via `bind()` from `@wc-bindable/core`:

```js
import { SpeakCore } from "@wcstack/speech";
const core = new SpeakCore();
core.speak("Hello, world.");
```

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## Accessibility

**WCAG 1.4.2 Audio Control (Level A)**: synthesized speech is audio — if it can start without a user action or run long, give the user a visible way to silence it (`<wcs-speak>`'s `pause` / `cancel` commands), independent of system volume. Synthesized speech also collides head-on with a screen reader's own voice: never use `<wcs-speak>` as a substitute for proper markup that the user's own reader would announce (their reader speaks in the voice, speed, and language *they* chose). For recognition, `<wcs-listen>` is an input method — treat it like the motion sensors: always a parallel input (typing) for the same action, and a visible way to stop the microphone (`stop` / `abort`).

## License

MIT
