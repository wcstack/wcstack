// The order form's behaviour. The products are the page's data: the server writes them as JSON, and
// <wcs-state mount="page"> puts them under `page` before anything is bound.
const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);

export default {
  // `{{ }}` belongs to the server's templates (Django, Blade)
  $behavior: { enableMustache: false },

  // The form works before wcstack arrives. What its fields hold by then — typed, or restored by Back — stays there
  // (`#init=none` in the markup) and is taken over here.
  $connectedCallback() {
    this["page.items"].forEach((item, row) => {
      this[`page.items.${row}.quantity`] = Number(document.getElementById(item.id).value);
    });
  },

  // an emptied number field is null
  get "page.items.*.subtotal"() {
    return this["page.items.*.price"] * (this["page.items.*.quantity"] ?? 0);
  },
  get total() {
    return sum(this.$getAll("page.items.*.subtotal", []));
  },
  get isEmpty() {
    return this.total === 0;
  },
};
