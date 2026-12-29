import { html } from "hono/html";
import { seed } from "./draw.ts";
import type { Task } from "./tasks.ts";

// The bundle's own file, its version in the name: the server's and the browser's wcstack must be of one major.minor
export const WCSTACK = "/vendor/wcstack-5.3.0.js";

type Body = ReturnType<typeof html>;

/** A page that shows only what the server knows loads no script: leave `live` out. */
export const layout = (title: string, body: unknown, { live = false } = {}): Body => html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <link rel="icon" href="data:,">
    <link rel="stylesheet" href="/style.css">
    ${live ? html`<script type="module" src="${WCSTACK}"></script>` : ""}
  </head>
  <body><nav><a href="/">Tasks</a> <a href="/about">About</a></nav><h1>${title}</h1>${body}</body>
</html>`;

export const tasksBody = (tasks: Task[], { text = "", error = "" } = {}): Body => html`
  ${seed({ tasks: tasks.map((task) => ({ ...task, url: `/tasks/${task.id}` })) })}
  <wcs-state enable-ssr="" src="/state/tasks.js"></wcs-state>
  <wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

  <form method="post" action="/tasks">
    <label>New task <input name="text" value="${text}" maxlength="200" required></label> <button>Add</button>
    ${error ? html`<p class="error" role="alert">${error}</p>` : ""}
  </form>
  <p><span data-wcs="textContent: left"></span> left
    <label><input type="checkbox" data-wcs="checked: onlyOpen"> Only open tasks</label></p>
  <template data-wcs="if: error"><p class="error" role="alert">Not saved. Try again.</p></template>
  <ul>
    <template data-wcs="for: page.tasks">
      <li data-wcs="class.done: .done; hidden: .hidden">
        <span data-wcs="textContent: .text"></span>
        <button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button>
      </li>
    </template>
  </ul>`;

export const aboutPage = (): Body => layout("About", html`<p>Drawn by Hono alone.</p>`);
