export default {
  // `maxTags` is not here: it is the server's own
  $remote: { paths: ["settings", "terms", "mode"], commands: ["addTag"], status: "sync" },
  settings: { title: "無題のサイト", notice: "", closed: false, tags: [] },
  terms: "", mode: "", maxTags: null, sync: null,
  tag: "", error: null,
  async add() {
    this.error = null;
    const name = this.tag;
    try { await this.$remoteCall("addTag", name); this.tag = ""; } catch (e) { this.error = e.message; }
  },
};
