// The root state of hono-wcstack's seed check (seed-check.html). The page's data is the server's, mounted at "user" by
// a volume; this holds only what the page does with it, and declares no "user" of its own.
export default {
  get rolesText() { return this["user.roles"].join(", "); },
  get summary() { return `${this["user.name"]} has ${this["user.roles"].length} roles`; },
  addRole() { this["user.roles"] = [...this["user.roles"], "reader"]; },
};
