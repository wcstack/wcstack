// Bundled by tests/headless-frameworks.spec.ts: React and Vue over one state file's definition, through
// @wcstack/state/headless. The two `useWcs` are the README's ("In React and Vue").
import { createElement as h, memo, StrictMode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h as vh, onScopeDispose, shallowRef, triggerRef } from "vue";
import { createHeadlessState } from "@wcstack/state/headless";

const definition = {
  text: "hello",
  items: Array.from({ length: 100 }, (_, i) => ({ id: i, qty: 1 })),
  get total() { return this.$getAll("items.*.qty").reduce((a, b) => a + b, 0); },
  async refill() { await Promise.resolve(); this["items.5.qty"] = 50; },
};

const isObject = (v) => v !== null && typeof v === "object";
function useWcs(state, select) {
  const snapshot = () => {
    const v = state.read(select);
    return isObject(v) ? state.version : v;
  };
  useSyncExternalStore(state.subscribe, snapshot, snapshot);
  return state.read(select);
}

function useWcsRef(state, select) {
  const value = shallowRef();
  const update = () => {
    value.value = state.read(select);
    triggerRef(value);
  };
  update();
  onScopeDispose(state.subscribe(update));
  return value;
}

const react = createHeadlessState(definition);
const vue = createHeadlessState(definition);
const renders = {};
const count = (name) => { renders[name] = (renders[name] ?? 0) + 1; };

function Text() {
  const text = useWcs(react, (s) => s.text);
  return h("input", { id: "react-text", value: text, onChange: (e) => react.write((s) => { s.text = e.target.value; }) });
}
function Total() {
  count("total");
  return h("output", { id: "react-total" }, useWcs(react, (s) => s.total));
}
const Row = memo(function Row({ i }) {
  count(`row${i}`);
  return h("li", null, useWcs(react, (s) => s[`items.${i}.qty`]));
});
function List() {
  return h("ul", { id: "react-list" }, useWcs(react, (s) => s.items).map((item, i) => h(Row, { key: item.id, i })));
}
createRoot(document.getElementById("react")).render(h(StrictMode, null, h(Text), h(Total), h(List)));

createApp({
  setup() {
    const text = useWcsRef(vue, (s) => s.text);
    const total = useWcsRef(vue, (s) => s.total);
    const items = useWcsRef(vue, (s) => s.items);
    return () => [
      vh("input", { id: "vue-text", value: text.value, onInput: (e) => vue.write((s) => { s.text = e.target.value; }) }),
      vh("output", { id: "vue-total" }, total.value),
      vh("ul", { id: "vue-list" }, items.value.map((item) => vh("li", { key: item.id }, item.qty))),
    ];
  },
}).mount("#vue");

window.app = { react, vue, renders };
