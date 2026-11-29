// The volume mounted at `i18n` by e2e/fixtures/arrival-order/volume.html. `lang` is stored as "ja" before the page.
export default {
  lang: "en",
  dict: {
    en: { title: "Hello", items: "items" },
    ja: { title: "こんにちは", items: "件" },
  },
  get t() {
    return this.dict[this.lang];
  },
};
