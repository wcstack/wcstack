// runs on the server; never sent to a browser
import { readFileSync } from "node:fs";
import { fromCookie } from "../session-cookie.mjs";

const members = () => JSON.parse(readFileSync(new URL("./members.json", import.meta.url), "utf8"));
const mine = ({ user, row }) => row.owner === user.id;

export default {
  // who: the page's request and the WebSocket's go through the same function
  authenticate: (req) => fromCookie(req),
  // where: the room's name, or false. Everyone in a room sees all of it
  connect: (user, params) => { const b = params.get("board"); return Object.hasOwn(members(), b) && members()[b].includes(user.id) && b; },
  // what can come in at all, and go out: nothing else exists for a page
  shape: (t) => ({
    cards: t.list({ id: t.text(64), title: t.text(200), owner: t.text(64), done: t.flag() }, 2000),
    notice: t.text(200),
    saveError: t.maybe(t.text(20)),
  }),
  // what: a shared path without a rule is read-only
  write: {
    "cards.*": { add: ({ user, next }) => next.owner === user.id, change: mine, remove: ({ user, row }) => row.owner === user.id || user.role === "admin" || "ほかの人のカードは消せません", move: true },
    "cards.*.done": true,
    "cards.*.owner": false,
    notice: ({ user }) => user.role === "admin" || "お知らせは管理者だけが書けます",
  },
  commands: { clearDone: { allow: ({ user }) => user.role === "admin", run: (state) => { state.cards = state.cards.filter((c) => !c.done); } } },
};
