// The bench's list as components, for Hono's JSX and for React: what the .tsx compiles to, `h` given (the bench's
// files run unbuilt on Node). `data` is written as JSON too, as a page needs it to go on in the browser.
type Order = { id: number; name: string; summary: string; total: number; collected: boolean };
type H = (type: any, props: any, ...children: any[]) => any;

export const components = (h: H, className: "class" | "className") => {
  const Row = ({ order, onToggle }: { order: Order; onToggle: (id: number) => void }) =>
    h("tr", { [className]: order.collected ? "collected" : "" },
      h("td", null, order.id), h("td", null, order.name), h("td", null, order.summary), h("td", null, order.total.toLocaleString("en-US")),
      h("td", null, h("button", { type: "button", onClick: () => onToggle(order.id) }, order.collected ? "Mark as waiting" : "Mark as collected")));
  const List = ({ orders }: { orders: Order[] }) =>
    h("div", null,
      h("p", null, h("b", null, orders.filter((o) => !o.collected).length), " waiting"),
      h("table", null, h("tbody", null, orders.map((order) => h(Row, { key: order.id, order, onToggle: () => {} })))));
  return (orders: Order[]) => h(List, { orders });
};
