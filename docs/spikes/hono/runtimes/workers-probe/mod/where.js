// A <wcs-state src> module that asks, from inside the render, where its fetch was answered.
export default {
  where: "",
  async $connectedCallback() {
    const res = await fetch("/api/where");
    this.where = (await res.json()).where;
  },
};
