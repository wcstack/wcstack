// The state of e2e/fixtures/arrival-order/scroll.html: 30 users in pages of 20.
export default {
  pageSize: 20,
  page: 1, // the next page to ask for
  /** @type {{ name: string }[]} */
  users: [],
  noMore: false,
  $eventTokens: ["pageArrived"],
  get nextUrl() {
    return "/api/arrival/users?page=" + this.page;
  },
  $on: {
    pageArrived(state, event) {
      const { status, value } = event.detail;
      if (status < 200 || status >= 300) return;
      state.users = state.users.concat(value);
      state.page = state.page + 1;
      if (value.length < state.pageSize) state.noMore = true; // a short page is the last one
    },
  },
};
