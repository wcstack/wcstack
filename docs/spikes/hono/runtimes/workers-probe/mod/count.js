// A <wcs-state src> module whose state counts the renders that used this module instance.
export default {
  count: 0,
  $connectedCallback() { this.count++; },
};
