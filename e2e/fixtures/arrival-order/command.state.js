// The state of e2e/fixtures/arrival-order/command.html.
export default {
  report: null,
  $commandTokens: ["load"],
  $connectedCallback() {
    this.$command.load.emit();
  },
};
