# A form an AI agent can use (WebMCP)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [webmcp.ja.md](./webmcp.ja.md)

[WebMCP](https://developer.chrome.com/docs/ai/webmcp/declarative-api) lets the agent in a visitor's browser call what a page offers, as tools, instead of reading the screen and clicking. Two attributes on a `<form>` make it one. wcstack needs nothing for it: no package, no setting. The browser fills the fields and submits the form, so the bindings and the handler you have run as they do for a person. This guide is what to write so that the agent is told the right thing.

**It is an experiment of the browsers'**, as of January 2027. Chrome and Edge have it as an origin trial; it can be tried with `chrome://flags/#enable-webmcp-testing`. Mozilla is neutral, and WebKit opposes it. The attributes here may still change. Where it is not there they do nothing, so a form that has them stays an ordinary form.

Do not confuse it with these: [`@wcstack/app-server`](https://github.com/wcstack/app-server) offers an app's shared state to agents over MCP, from the server and with no page open. [`@wcstack/mcp`](../packages/mcp/README.md) runs a page for an agent that is writing it.

## A page that runs

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Shopping list</title>
  <script type="module" src="https://esm.run/@wcstack/state/auto"></script>
</head>
<body>
  <wcs-state>
    <script type="module">
      export default {
        items: [], title: "", count: 1, gone: "", problem: "",

        get removeHelp() { return `Takes one of the ${this.items.length} items off the shopping list.`; },

        add(event) {
          const { title, count } = this;
          const problem = !title.trim() ? "Write what to buy." : !(count >= 1) ? "How many: 1 or more." : "";
          // the fields are empty again after an agent, whatever came of it
          if (event.agentInvoked || !problem) { this.title = ""; this.count = 1; }
          if (!event.agentInvoked) this.problem = problem;
          const answer = problem ? { error: problem } : this.save(title.trim(), count);
          if (event.agentInvoked) event.respondWith(Promise.resolve(answer));
        },
        async save(title, count) {
          // (here: await fetch(…) to your server)
          this.items = this.items.concat({ id: crypto.randomUUID(), title, count });
          return { added: title, count, items: this.items.length };
        },
        list(event) {
          if (event.agentInvoked) event.respondWith(Promise.resolve(this.items));
        },
        remove(event) {
          const item = this.items.find(({ id }) => id === this.gone);
          this.items = this.items.filter((one) => one !== item);
          this.gone = "";
          if (event.agentInvoked) event.respondWith(Promise.resolve(item ? { removed: item.title } : { error: "There is no such item." }));
        },
      };
    </script>
  </wcs-state>

  <form toolname="add_item" tooldescription="Adds an item to the shopping list." toolautosubmit novalidate
        data-wcs="onsubmit#prevent: add">
    <label>What to buy <input name="title" required data-wcs="value: title"></label>
    <label>How many <input name="count" type="number" min="1" data-wcs="value: count"
      toolparamdescription="How many of it. 1 when it is not given."></label>
    <button>Add</button>
  </form>
  <p role="alert" data-wcs="textContent: problem"></p>

  <ul><template data-wcs="for: items"><li>{{ .title }} × {{ .count }}</li></template></ul>

  <form toolname="list_items" tooldescription="Gives the items on the shopping list, with their ids." toolautosubmit hidden
        data-wcs="onsubmit#prevent: list"></form>

  <template data-wcs="if: items.length">
    <form toolname="remove_item" data-wcs="attr.tooldescription: removeHelp; onsubmit#prevent: remove">
      <label>Item <select name="item" data-wcs="value: gone">
        <option value="">Choose…</option>
        <template data-wcs="for: items"><option data-wcs="value: .id; textContent: .title"></option></template>
      </select></label>
      <button>Remove</button>
    </form>
  </template>
</body>
</html>
```

The agent sees three tools: `add_item { title, count }`, `list_items {}` and, while the list has something, `remove_item { item }`. What they take is read from the fields: their `name`, their type, `required`, `min`, the options of a `<select>`. The description of a field is its `<label>`, or `toolparamdescription`.

## What the handler owes the agent

- **Answer, in the handler itself: `event.respondWith(promise)`.** A handler that only does its work looks failed: the agent is told "Tool execution failed", and may do it again. The call has to come before the first `await`, and the promise may take its time. After an `await` it throws, and the agent is told of a failure too.
- **Only for an agent: `if (event.agentInvoked)`.** For a person's submit there is nobody to answer. A browser without WebMCP has no `agentInvoked`, so the line does nothing there.
- **`#prevent` belongs to it** (`onsubmit#prevent: add`). Without `preventDefault()` the browser sends the form, and `respondWith()` is refused.
- **Say what came of it, and say what was wrong**: `{ added: "Eggs", items: 3 }`, `{ error: "Write what to buy." }`. The agent does not see the page change.

## What goes wrong

| What you see | Why | What to do |
|---|---|---|
| A value of an earlier call is in the next one | A field the agent leaves out keeps what it has, and what it has is what the state holds | Empty the fields after an agent's call, after a refused one too, as `add` does |
| "Tool execution failed", and your handler never ran. Calls after it fail as well | The browser's own check (`required`, `min`) refused the form. The agent is not told why, and the bad value stays in the field | `novalidate` on the form, and the check in the handler. `required` and `min` still tell the agent what is asked for. A person is then told by the handler too |
| The agent waits | Without `toolautosubmit` the browser fills the form and waits until the person presses the button | Meant so, for what cannot be undone: `remove_item` above. Add `toolautosubmit` where nobody has to agree |
| A `<select>` offers the agent the rows of a while ago | Chromium (159) reads the options when the form arrives, and again when an attribute of its tool changes, but not when a `for:` adds options | Bind the description to something that changes with the rows: `attr.tooldescription: removeHelp` |
| Of a form in each row, the agent sees one | One name is one tool | One form for the list, with the row as a field (`remove_item`) |
| What a person was typing is gone | The agent fills the same fields | A form of its own for the agent, if that matters |

`if:` around a form decides whether the tool is there: what a visitor may not do now need not be offered. It is not a check, though: **the server judges an agent's request as it judges any other**. It arrives with the visitor's own session.

What others wrote into a shared list is read by the agent as well, through `list_items`, and can be written to mislead it. Keep what cannot be undone without `toolautosubmit`.

## Try it

Chrome or Edge with `chrome://flags/#enable-webmcp-testing` (`edge://flags/…`) shows a page's tools in the DevTools, where they can be run by hand. To call one from the console:

```js
const tools = await document.modelContext.getTools();
await document.modelContext.executeTool(tools.find((tool) => tool.name === "add_item"), { title: "Eggs", count: 6 });
```

For visitors, the page needs a [token of the origin trial](https://developer.chrome.com/docs/web-platform/origin-trials), one for Chrome and one for Edge. `wcs-validate` reads the attributes as any other attribute, so it finds a misspelt path in such a form and no misspelt `toolname`.

`e2e/tests/webmcp.spec.ts` runs the page above, as it is written here, in Chromium.
