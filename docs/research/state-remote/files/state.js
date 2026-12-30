export default {
  $remote: { paths: ["files", "manuals"], status: "sync" },
  $listKeys: { files: "id", manuals: "id" },
  files: [], manuals: [], sync: null,
  picked: null, progress: 0, failure: null,
  get search() { return globalThis.location?.search ?? this.sync?.search ?? ""; },
  // (the room is in the address of the page, and has to be in the address of a file)
  get uploadUrl() { return `/files${this.search}`; },
  get "files.*.url"() { return `/files/${encodeURIComponent(this["files.*.id"])}${this.search}`; },
  get "files.*.picture"() { return this["files.*.type"].startsWith("image/"); },
  get "files.*.kb"() { return Math.ceil(this["files.*.size"] / 1024); },
  get "manuals.*.url"() { return `/manuals/${encodeURIComponent(this["manuals.*.id"])}${this.search}`; },
  get why() { return this.failure?.body || this.failure?.message || ""; },
  pick(e) { this.picked = e.target.files; },
  remove(e, i) { this.files = this.files.filter((_, k) => k !== i); },
};
