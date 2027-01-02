/**
 * `@wcstack/state/hub` — the server's side of `$remote` (docs/remote-state-design.md):
 *
 *   import { createStateHub } from "@wcstack/state/hub";
 *   const hub = createStateHub(definition, { access });   // one per state the pages share
 *   const core = hub.session(user);                       // one per connection: serve it with @wc-bindable/remote
 *
 * The engine with the add-ons that need no DOM, as a bundle of its own (dist/hub.js), as `/headless` is and for the same
 * reason. No element connects: `$watch` / `$stream` never start.
 */
export { createStateHub, NotSaved } from "./hub/server";
export type { HubOptions, Joint, RowChanges, StateHub, StateSession } from "./hub/server";
export { receiver, Refusal } from "./hub/boundary";
export type { Data, How, Query, Shape } from "./hub/boundary";
export type { Access, Asked, Command, Rule } from "./hub/access";
