# @wcstack/a2ui

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`<wcs-a2ui>` draws the screens an AI agent describes in [A2UI](https://a2ui.org/) 1.0, as live screens of [`@wcstack/state`](../state/): fields with their data, lists, checks and buttons. It also makes your own custom elements known to the agent.

> **Experimental, and not on npm yet.** The package is private: build it from a checkout (`npm ci && npm run build` in `packages/a2ui`) and load `dist/auto.min.js`. Names may change.

It **calls no model**. You give it what the model wrote, and it tells you what the user did. [`<ai-agent>`](https://github.com/csbc-dev/ai-agent) is one way to talk to a model; your own server is another.

## A page with `<ai-agent>`

```html
<wcs-state>
  <script type="module">
    export default {
      system: "", prompt: "", question: "", answer: "", said: "", busy: false, failed: null, problem: null,
      $commandTokens: ["send"],
      $eventTokens: ["acted"],
      $on: {
        // what the user did on the screen is the next message to the model
        acted(state, event) { state.tell(JSON.stringify(event.detail)); },
      },
      async $connectedCallback() { this.system = await (await fetch("/prompt.txt")).text(); },
      ask() { this.tell(this.question); this.question = ""; },
      tell(message) { if (!this.busy) { this.prompt = message; this.$command.send.emit(); } },
    };
  </script>
</wcs-state>

<ai-agent provider="openai" model="…" base-url="/llm"
  data-wcs="system: system; prompt: prompt; command.send: $command.send; content: answer; loading: busy; error: failed"></ai-agent>

<p data-wcs="textContent: said"></p>
<wcs-a2ui data-wcs="source: answer; text: said; error: problem; eventToken.action: acted"></wcs-a2ui>

<form data-wcs="onsubmit#prevent: ask">
  <input data-wcs="value: question" aria-label="Message">
  <button data-wcs="disabled: busy">Send</button>
</form>
<p data-wcs="textContent: failed.message"></p>

<script type="module" src="/a2ui/auto.min.js"></script>
<script type="module" src="https://esm.run/@csbc-dev/ai-agent/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
```

- `/llm` is your server: it checks who is asking and adds the API key. A key never goes in the page.
- The screen is drawn while the answer is still coming, one component after another. `said` is the text around it.
- `/prompt.txt` tells the model how to write A2UI. See below.

## The prompt

The official SDK writes it, from the catalogs the page can draw. Run this when you build, or on your server:

```js
// make-prompt.mjs — npm i @a2ui/agent @a2ui/web_core
import { writeFile } from "node:fs/promises";
import { A2uiGenerator, CatalogConfig, DirectJsonFormatFactory } from "@a2ui/agent";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";

const generator = new A2uiGenerator([new CatalogConfig(basicCatalog)], undefined, new DirectJsonFormatFactory());
const { promptSnippet } = generator.createProcessor({ "1.0": { supportedCatalogIds: [basicCatalog.id] } });
await writeFile("prompt.txt", "You are a helpful assistant.\n\n" + promptSnippet);
```

It is long (about 45,000 characters), so use your provider's prompt caching.

## `<wcs-a2ui>`

| Member | | |
|---|---|---|
| `source` | input | A model's answer, as it grows: text with `<a2ui-json>` blocks in it. A value that does not begin with the one before is another answer |
| `text` | output | The answer's text, without the blocks |
| `action` | event | What the user did, as the message A2UI sends an agent: `{ version, action: { surfaceId, name, sourceComponentId, timestamp, context } }` |
| `error` | output | What was wrong with what the agent wrote, as the message A2UI sends an agent: `{ version, error: { code, message, surfaceId, path } }`. `null` when the next answer begins |
| `apply(messages)` | command | Applies A2UI messages that come another way: a tool call, a WebSocket. Returns whether all were applied |
| `clear()` | command | Takes every surface away |
| `dataModel` | property | The data of the surfaces created with `sendDataModel`, in the form A2UI sends it; `null` with none |
| `drawn` | property | A promise: what was given so far is drawn |
| `openStream` | property | A function that makes the reader of one answer, for another format than `<a2ui-json>` |

- **A message is checked whole before anything of it is drawn.** A wrong one changes nothing and is told by `error`. In an answer, what follows a wrong message is not read.
- **Surfaces stay until something takes them away**: `deleteSurface`, `clear()`, or a new answer that creates a surface with the same id.
- To show a conversation, give each answer an element of its own: `<template data-wcs="for: history"><wcs-a2ui data-wcs="source: .content"></wcs-a2ui></template>`.
- To let the model repair what it wrote, send it `error` as the next message once the answer is over, and count how often you do.
- A `<ai-agent>` tool works too: give it a handler that calls `apply()` on the element, and have it answer the `error` when that returns `false`. A tool call is drawn when it is whole; text is drawn as it comes.

## Your own elements

An element with a [`wc-bindable`](https://github.com/wc-bindable-protocol/wc-bindable-protocol) declaration can be a component of an A2UI catalog:

```js
import { defineCatalog } from "@wcstack/a2ui";

const { catalog, omitted } = defineCatalog("https://shop.example/parts", [{
  name: "StarRating",
  tag: "star-rating",
  description: "Lets the user rate something from 1 to 5.",   // the model reads this
  required: ["value"],
  types: { inputs: { value: { schema: { type: "number" } } } },
}]);
```

- The element must be defined first: its declaration is read from its class. `<wcs-a2ui>` can draw it from then on. `catalog` is JSON for the agent's side: `new CatalogConfig(new InMemoryCatalogProvider(catalog).load())`.
- `types` is the tag's entry of `wcstack.types` in its [manifest](../../docs/wcstack-manifest-schema.md). An input without a type is not offered to the agent, and is named in `omitted`.
- An event output (`semantics: "event"`) becomes an action: `rated` is `onRated`.
- An input the agent ties to a path is bound two ways when the element tells its changes.
- `@wcstack/a2ui/catalog` is the same function without the element, for Node. Give each part its `wcBindable` there.

**List only elements that show or ask something.** What an agent can name, it can use: `<ai-agent>`, `<wcs-fetch>` or `<wcs-storage>` do not belong in a catalog.

## What an agent can and cannot do

What the agent writes is data. It is not read as HTML, as a `data-wcs` binding or as code; the components are those of your catalogs, and the functions are the 14 of A2UI's Basic Catalog.

It can, as A2UI intends, name the address of an image, a video or a link. **An image's address can carry away what the model knows**, for example when a text it was given told it to. Limit where a page loads from with a Content Security Policy (`img-src`, `media-src`).

An `action` is what a button says, not proof of what the user meant. Ask for confirmation in your own page before something that cannot be undone.

## Appearance

A surface is in a shadow root. Change it with `--wcs-a2ui-primary`, `--wcs-a2ui-on-primary`, `--wcs-a2ui-border`, `--wcs-a2ui-radius`, `--wcs-a2ui-gap`, `--wcs-a2ui-error`, `--wcs-a2ui-font`, `--wcs-a2ui-color`, or by component: `wcs-a2ui > div::part(Button)`. Icons are drawn with the font Material Symbols Outlined, which the page loads.

## Limits

- A2UI 1.0 only. The messages for functions of the page or the agent (`callRendererFunction`, `callAgentFunction`) are refused.
- A2UI Express (`<a2ui>` blocks) needs a reader of its own: `openStream`, for example from `@a2ui/agent`.
- A key with a character `data-wcs` uses (`.`, `*`, `|`, a space and others) cannot be named in a path.
- A surface draws at most 5,000 components, and a check's `regex` that could take long is refused.
- A page that enforces Trusted Types needs a `default` policy: the element makes its markup as a string.
- The markup of `Text` is headings, lists, emphasis, code and links.
- It needs `@wcstack/state` on the page (tested with 5.6), and draws nothing until it is there.

How it works and why: [the design document](../../docs/a2ui-design.md).
