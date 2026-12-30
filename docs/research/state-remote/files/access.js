// runs on the server; never sent to a browser
import { fromCookie } from "../session-cookie.mjs";

const rooms = { red: ["ann", "bob", "guest"], blue: ["cho"] };
const file = (t) => ({ id: t.text(255), name: t.text(200), type: t.text(100), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(64)) });
const mine = ({ user, row }) => row.owner === user.id || "ほかの人のファイルです";

export default {
  // (GUEST=1: to try it without a sign-in)
  authenticate: (req) => (process.env.GUEST ? { user: { id: "guest" }, expires: Infinity } : fromCookie(req)),
  connect: (user, params) => { const r = params.get("room") ?? "red"; return Object.hasOwn(rooms, r) && rooms[r].includes(user.id) && r; },
  shape: (t) => ({ files: t.list(file(t), 1000), manuals: t.list(file(t), 1000) }),
  // the rows are the files: `add` is an upload, `remove` a deletion, and `manuals` has no rule, so it is only read
  write: {
    "files.*": { add: ({ user }) => user.role !== "reader" || "見るだけの人は送れません", remove: ({ user, row }) => user.role === "admin" || mine({ user, row }) },
    "files.*.name": mine,
  },
};
