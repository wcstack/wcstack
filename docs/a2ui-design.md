# Design: drawing what an agent describes (`@wcstack/a2ui`)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[日本語](./a2ui-design.ja.md)

- **Status**: experimental, private, not on npm (2027-01). The author chose this way on 2027-01-02, after a study of three.
- **In one line**: `<wcs-a2ui>` turns A2UI 1.0 messages into screens drawn by `<wcs-state>`, and what the user does on them into A2UI messages.
- **Usage**: [README](../packages/a2ui/README.md). This document has the reasons.

---

## 1. Why A2UI, and why on `<wcs-state>`

In "Generative UI" a model answers with a screen and not only with text. [A2UI](https://a2ui.org/) is a format for it: the agent sends components and data as JSON, and the page draws them with parts it has. The agent sends no code.

A2UI's model is close to that of state: a data model, paths into it, lists drawn from a template, two-way fields, functions over values. So each A2UI construct becomes the state's own, and the package needs no engine.

| A2UI | In the surface's `<wcs-state>` |
|---|---|
| `{"@path": "/user/name"}` | `d.user.name` |
| A template and its relative paths | `for: d.items`, `d.items.*.name` |
| `{"@call": "formatString", …}`, `@checks` | A getter, `c_3_0` or `d.items.*.c_3_0` |
| An input tied to a path | A getter and a setter on that path, bound two ways |
| An action | A method |
| `updateDataModel` | The smallest write that says it |

Two other ways were tried and left out: the model writes `data-wcs` HTML, checked by an allow-list (nobody has measured how often models get it right), and only making a catalog for other renderers (`defineCatalog` keeps that half).

## 2. Who does what: `<ai-agent>`, this package, state

`@csbc-dev/ai-agent` talks to a model. This package does not, and neither depends on the other.

| | `<ai-agent>` | `<wcs-a2ui>` | The page's `<wcs-state>` |
|---|---|---|---|
| Knows | Providers, keys, the history, streaming, tools, abort | A2UI: messages, catalogs, surfaces | The app |
| Takes | `prompt`, `system`, `tools` | `source`, or `apply()` | — |
| Tells | `content` as it grows, `messages`, `loading`, `error` | `text`, `action`, `error` | — |
| Does not know | What the text means | Who wrote it, or where an action goes | Either one's inside |

They are joined by `data-wcs` alone, in the page:

```
<ai-agent> content ──> state.answer ──> <wcs-a2ui> source
<wcs-a2ui> action ──> state.$on ──> prompt + $command.send ──> <ai-agent>
```

**Why the line is there.** An agent can also be on a server, behind A2A, AG-UI or `$remote`, and then there is no `<ai-agent>` in the page. And a model's answer can be used without A2UI. Whether an action goes to the model at all, to the app, or needs the user's confirmation, is the app's to decide; so the action passes through the state, and no element hands it on by itself.

Three ways were tried with ai-agent 0.7.0 as it is, over a stand-in for the provider (no real model):

| Way | How | Result |
|---|---|---|
| **Text** (the README's) | `content` → `source` | Drawn while the answer is coming, in the OpenAI and the Anthropic format |
| **Tool** | A tool `render_ui` whose handler calls `apply()` and answers with `error` when it is `false` | The model gets the error and tries again. Drawn once the call is whole: ai-agent does not pass on arguments while they come |
| **Remote** (`AiCore` on the server) | The same bindings | The text way is the same. A tool's handler runs on the server, so the page applies what it finds in `messages` |

Recommended: text, for its speed to the first component. A tool fits when the model should be told of its mistake in the same turn.

What ai-agent does that the page should know:

- `content` becomes `""` at each `send()`, and at each round of tools. `<wcs-a2ui>` keeps its surfaces then. They go when a new answer creates a surface with the same id, or by `clear()`.
- A `send()` during an answer aborts that answer. Let an action wait until `loading` is over, as the README does.
- An answer cut off is taken out of its history and told by its `error`. What was drawn stays.
- The Anthropic provider's `maxTokens` is 4,096 by default: a large screen is cut off there. Set it.

**`<ai-agent>` is no part of a catalog.** With it in one, an agent could start another with any prompt.

The prompt comes from `@a2ui/agent`, at build time or on the server: it is 213 KB gzip in a browser, and the prompt does not change from page to page. For the same reason the package reads only Direct JSON (`<a2ui-json>`), and takes a reader for A2UI Express through `openStream`.

## 3. A surface

Each surface is a `<div data-surface>` in the element, with a shadow root, and in it its own `<wcs-state>`. So surfaces do not see each other's data nor the page's, and the page's CSS does not reach in but by custom properties and `::part()`.

- The data is under one key, `d`, so a name the agent chooses cannot meet a getter or `$` name of the state.
- Components are drawn to markup with `data-wcs` in it. Everything the agent wrote goes through one escape function into that markup, or is data.
- **Components that come later change only what they change.** An element whose component is new or different is redrawn; when only its list of children differs, those that stay are not touched. A field being typed in keeps its focus and its text when its neighbour arrives. A component in a list's template is redrawn with the list.
- A path that is read and has no value yet is declared as `undefined`: screens come before their data, and the state would warn of each.
- The package uses `<wcs-state>`'s public API and the binder protocol, and none of its modules. It works with `/core` too: no add-on is needed.

## 4. Messages

- A message is checked whole first: version, catalog, component, each property's type, paths, function names and arguments, no component inside itself, at most 5,000 drawn. What fails changes nothing. Codes and paths are A2UI's.
- A child that has not come yet is an empty place, not a mistake: A2UI lets it come later.
- In one answer, creating a surface that exists is an error, as A2UI says. **In a new answer it replaces the old one.** A model that answers again begins again, usually with the same id (it was `main` in every answer of the trials), and has no record of what the page holds.
- After a message that failed, the rest of that answer is not read: it builds on what is not there.
- A getter that fails while drawing (an unknown currency, a date that is none) leaves its own place empty and is told once for each version of the component.

## 5. Own elements

`defineCatalog` reads `static wcBindable` for what an element takes and tells, and `wcstack.types` for the types. It answers with the catalog for the agent's side, and with what it left out. An input without a type is left out and not offered as "anything": a model fills such a property with guesses.

Names and descriptions are given by the app and not derived. They are what the model reads, and `star-rating` alone tells it little.

## 6. Security

The agent is not trusted: what it writes can be steered by a web page or a mail it was given.

- No HTML, binding, expression or event handler comes from the agent. Paths with characters `data-wcs` reads, and `__proto__`, `constructor`, `prototype`, are refused.
- Addresses: `http(s):`, `blob:`, `data:image/` and relative ones. `openUrl` runs only from a click, `http(s):` only, without `opener`.
- `regex` in a check: its cost is worked out from the pattern before it runs, and one that could be long is refused.
- **Left to the page**: which hosts images load from (an image's address can carry data out: CSP), what an action may do, and how often the model is asked again.

## 7. How it is checked

- **Against the published catalog** (`packages/a2ui/__tests__/specs.test.ts`): the table in `src/specs.ts` is compared with A2UI's own JSON Schema, component by component, and generated catalogs are read by `@a2ui/agent`.
- **The 43 official examples** are drawn without an error. Compared with the official Lit renderer in Chromium, 37 show the same text. The other 6 differ by this package's controls (one native field for date and time, native radio buttons) or by the official renderer's text (a word for browsers without audio, `'at'` in a date pattern, a slider that stays at 0). This comparison is not in CI: the official renderer is not a dependency.
- **Any order is the same screen** (`a2ui.test.ts`): random components and data, one message at a time with pauses of several lengths, end as the same DOM as all at once. 60 in each run, `A2UI_RUNS` for more; 6,000 passed.
- **In a browser** (`e2e/tests/a2ui.spec.ts`): focus, moving the element, dialogs, hostile input, and time: 1,000 rows in about 15 ms, 200 components one by one in about 135 ms.
- **The README's page** ran as written with ai-agent 0.7.0 and a stand-in for the provider.

Not measured: real models. How often they write valid A2UI, and how long the first component takes, is the next thing to find out.

## 8. Size

`auto.min.js` is 14.7 KB gzip, beside `@wcstack/state`'s 65 KB. The official renderer for Lit with its parser and the like was 229 KB in the study.

## 9. Open

1. Trying real models, with Direct JSON and Express.
2. `callRendererFunction` / `callAgentFunction`.
3. Publishing. A new package needs its trusted publisher registered on npm first (the lesson of 5.2.0).
4. A prompt's catalog and a page's must be the same one. Today the app keeps them so.
