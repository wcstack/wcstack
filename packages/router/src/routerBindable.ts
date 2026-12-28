import type { IWcBindable } from "./types.js";

/** What `<wcs-router>` declares: its class takes it, and so does the element drawn without a DOM (server-lite.ts). */
export const routerBindable: IWcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "navigateUrl", event: "wcs-router:navigate-url-changed", semantics: "state" },
    { name: "replaceUrl", event: "wcs-router:replace-url-changed", semantics: "state" },
    { name: "path", event: "wcs-router:path-changed", semantics: "state" },
    // 観測面（docs/router-state-contract-design.md §3.1）— output-only
    // （properties のみ・inputs に無い）。state 側の既存規範により authority は
    // element（attach 時に要素の現在値を読む）となり、state→element 書き込みは
    // 恒久ブロックされる。params-changed の detail は { params, typedParams }
    // なので、両プロパティとも getter で分派する。
    { name: "params", event: "wcs-router:params-changed", semantics: "state",
      getter: (e: Event) => (e as CustomEvent).detail.params },
    { name: "typedParams", event: "wcs-router:params-changed", semantics: "state",
      getter: (e: Event) => (e as CustomEvent).detail.typedParams },
    { name: "searchParams", event: "wcs-router:search-changed", semantics: "state" },
    { name: "routeName", event: "wcs-router:route-name-changed", semantics: "state" },
    // guard 関数がオブジェクトを返したナビゲーションのロード済みデータ（loader）。
    // output-only。データ無しのナビゲーションでは null に戻る
    { name: "data", event: "wcs-router:data-changed", semantics: "state" },
    // leaveHold が止めているナビゲーションの行き先（navigate() が受ける形 — basename の下のパスとクエリと
    // フラグメント）。止めていなければ null。output-only。ページはこれで自分のダイアログを出す（§5.28）
    { name: "leaving", event: "wcs-router:leaving-changed", semantics: "state" },
  ],
  // `navigateUrl` は observable output であると同時に settable な書き込み面でもある
  // （setter が navigate() を起動し、完了後に自分で null へ戻す）。properties にだけ
  // 宣言すると binding core は output-only とみなし、state → element の書き込みを
  // 抑止するため、state 経由のプログラム遷移が成立しなくなる。`path` は setter が
  // navigate せず内部値の反映だけなので、意図的に output のままにしている。
  inputs: [
    { name: "basename", attribute: "basename" },
    { name: "navigateUrl" },
    { name: "replaceUrl" },
    { name: "leaveConfirm", attribute: "leave-confirm" },
    { name: "leaveHold", attribute: "leave-hold" },
  ],
  commands: [
    { name: "navigate", async: true },
    { name: "replace", async: true },
    // leaving への答え: 止めたナビゲーションをそのまま行う / 捨てる
    { name: "proceed", async: true },
    { name: "stay" },
  ],
};

/** `leaveConfirm = true` で聞く文言（ページの言語で聞くなら文字列を束ねる） */
export const DEFAULT_LEAVE_CONFIRM = "Leave this page? Changes you made may not be saved.";
