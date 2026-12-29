// The task page's state, one file for both sides: the server draws the page with it, the browser takes over with it.
// So no document, window or $connectedCallback here; the data comes under `page`, from the handler.
export default {
  // the server's HTML may hold what a user wrote: without this, a {{ path }} in it would be a binding
  $behavior: { enableMustache: false },
  $commandTokens: ["save"],
  $eventTokens: ["saved"],

  onlyOpen: false,
  saving: false,
  error: null,

  get left() {
    return this.$getAll("page.tasks.*.done", []).filter((done) => !done).length;
  },
  get "page.tasks.*.hidden"() {
    return this.onlyOpen && this["page.tasks.*.done"];
  },
  get "page.tasks.*.action"() {
    return this["page.tasks.*.done"] ? "Reopen" : "Done";
  },
  toggle() {
    this.$command.save.emit(this["page.tasks.*.url"], { method: "PATCH", body: { done: !this["page.tasks.*.done"] } });
  },
  $on: {
    saved(state, event) {
      const { status, value } = event.detail;
      if (status !== 200) return; // the failure is in `error`
      const row = state["page.tasks"].findIndex((task) => task.id === value.id);
      if (row >= 0) state[`page.tasks.${row}.done`] = value.done;
    },
  },
};
