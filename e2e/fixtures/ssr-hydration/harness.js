// ssr-hydration.property.spec.ts のページ側。window.compare(server, client, writes) は、同じページをサーバーの HTML からと
// テンプレートからの 2 通りで開き、同じ書き込みを両方にして、見えるものを毎回比べる。破れた法則の説明か、null を返す。
import { bootstrapState, getBindingsReady } from "/packages/state/dist/index.esm.js";

bootstrapState();

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const reported = [];
for (const level of ["warn", "error"]) console[level] = (...args) => reported.push(`${level}: ${args.map(String).join(" ")}`);

async function open(html) {
  const host = document.createElement("section");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = html;
  const served = [...root.querySelectorAll("*")].filter((e) => !e.closest("wcs-state, wcs-ssr") && e.localName !== "template")
    .map((element) => ({ element, parent: element.parentElement }));
  const state = root.querySelector("wcs-state");
  document.body.append(host);
  await state.connectedCallbackPromise;
  await getBindingsReady(root);
  await settle();
  const write = async (fn) => {
    state.createState("writable", fn);
    await settle();
  };
  return { host, root, served, write };
}

const words = (text) => text.split(/\s+/).filter(Boolean).sort().join(" ");
const declarations = (text) => text.split(";").map((d) => d.replace(/["'\s]/g, "").toLowerCase()).filter(Boolean).sort().join(";");

/** 見えるもの: 要素・属性・文字・フォームの値。コメント、空白、属性の順序、空の class / style は数えない */
function shown(node) {
  let out = "";
  for (const n of node.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) out += n.data.replace(/[ \n\t]+/g, "");
    if (n.nodeType !== Node.ELEMENT_NODE || ["wcs-state", "wcs-ssr", "template"].includes(n.localName)) continue;
    // フォームの初期値の属性はサーバーの HTML にだけ付く。比べるのは今の値（下の form）
    const attributes = [...n.attributes]
      .filter((a) => !a.name.startsWith("data-wcs") && !["value", "checked", "selected"].includes(a.name))
      .map((a) => [a.name, a.name === "class" ? words(a.value) : a.name === "style" ? declarations(a.value) : a.value])
      .filter(([name, value]) => value !== "" || (name !== "class" && name !== "style"))
      .map(([name, value]) => ` ${name}="${value}"`).sort().join("");
    const form = ["input", "select", "textarea", "progress"].includes(n.localName) ? ` (${[n.value, n.checked, n.selectedIndex].join("|")})` : "";
    out += `<${n.localName}${attributes}${form}>${n.localName === "textarea" ? "" : shown(n)}</${n.localName}>`;
  }
  return out;
}

/** 1 回の書き込み。配列はその場で変えず、新しい配列を入れる（アプリの書き方） */
function apply(s, { kind, at, value }) {
  const rows = [...s.kids];
  const next = structuredClone(value); // 2 つのページで行のオブジェクトを共有しない
  if (kind === "toggle") s.b = !s.b;
  else if (kind === "n" || kind === "s" || kind === "z") s[kind] = next;
  else if (kind === "push") s.kids = [...rows, next];
  else if (kind === "unshift") s.kids = [next, ...rows];
  else if (kind === "reverse") s.kids = rows.reverse();
  else if (rows.length > 0) {
    const i = at % rows.length;
    if (kind === "remove") s.kids = rows.filter((_, k) => k !== i);
    else if (kind === "row.b") s.$update("kids.*.b", [i], (b) => !b);
    else if (kind === "row.s") s.$update("kids.*.s", [i], () => next);
    else if (kind === "row.kids") s.$update("kids.*.kids", [i], () => next);
    else throw new Error(`unknown write: ${kind}`);
  }
}

window.compare = async (serverHtml, clientHtml, writes) => {
  reported.length = 0;
  const server = await open(serverHtml);
  const client = await open(clientHtml);
  try {
    const differs = (when) => {
      const [a, b] = [shown(server.root), shown(client.root)];
      return a === b ? null : `Same, ${when}:\n  server: ${a}\n  client: ${b}`;
    };
    let broken = differs("after hydration");
    if (broken) return broken;
    // （`html:` は中身を書き直すので、その中の要素は残らなくてよい。行の束縛はサーバーの HTML に書かれないので、このページたちが
    // `html:` で作るただ 1 つの要素、残っている <div> の直下にあった空の <b> で見分ける）
    const redrawn = server.served.filter(({ element, parent }) => !server.root.contains(element)
      && !(element.outerHTML === "<b></b>" && parent?.localName === "div" && server.root.contains(parent)));
    if (redrawn.length > 0) return `Adopted: drawn again:\n  ${redrawn.map(({ element }) => element.outerHTML).join("\n  ")}`;
    for (const [i, one] of writes.entries()) {
      await server.write((s) => apply(s, one));
      await client.write((s) => apply(s, one));
      broken = differs(`after write ${i + 1} (${one.kind})`);
      if (broken) return broken;
    }
    return reported.length > 0 ? `NothingReported:\n  ${reported.join("\n  ")}` : null;
  } finally {
    server.host.remove();
    client.host.remove();
  }
};
