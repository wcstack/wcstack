# AI エージェントが使えるフォーム（WebMCP）
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [webmcp.md](./webmcp.md)

[WebMCP](https://developer.chrome.com/docs/ai/webmcp/declarative-api) を使うと、訪問者のブラウザーにいるエージェントが、画面を読んでクリックする代わりに、ページの用意したツールを呼べます。`<form>` に属性を 2 つ付けると、それがツールになります。wcstack の側に要るものはありません。パッケージも設定も不要です。ブラウザーが欄を埋めて送信するので、いまの束縛とハンドラーが、人が使うときと同じように動きます。この手引きは、エージェントに正しい結果が伝わるように、何を書けばよいかをまとめたものです。

**ブラウザー側の試験段階の機能です**（2027 年 1 月の時点）。Chrome と Edge がオリジントライアルで入れており、`chrome://flags/#enable-webmcp-testing` で試せます。Mozilla は中立、WebKit は反対です。ここに書いた属性も変わるかもしれません。対応していないブラウザーでは属性は何もしないので、付けたフォームは普通のフォームのままです。

似たものと取り違えないでください。[`@wcstack/app-server`](https://github.com/wcstack/app-server) は、アプリの共有している state を、ページを開かずにサーバーから MCP でエージェントに渡します。[`@wcstack/mcp`](../packages/mcp/README.ja.md) は、ページを書いているエージェントのために、そのページを動かします。

## 動くページ

```html
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <title>買い物</title>
  <script type="module" src="https://esm.run/@wcstack/state/auto"></script>
</head>
<body>
  <wcs-state>
    <script type="module">
      export default {
        items: [], title: "", count: 1, gone: "", problem: "",

        get removeHelp() { return `買い物の一覧にある ${this.items.length} 件から 1 件を消す`; },

        add(event) {
          const { title, count } = this;
          const problem = !title.trim() ? "買うものを書いてください" : !(count >= 1) ? "個数は 1 以上です" : "";
          // エージェントの後は、結果がどうでも欄を空に戻す
          if (event.agentInvoked || !problem) { this.title = ""; this.count = 1; }
          if (!event.agentInvoked) this.problem = problem;
          const answer = problem ? { error: problem } : this.save(title.trim(), count);
          if (event.agentInvoked) event.respondWith(Promise.resolve(answer));
        },
        async save(title, count) {
          // （ここで、サーバーへ await fetch(…)）
          this.items = this.items.concat({ id: crypto.randomUUID(), title, count });
          return { added: title, count, items: this.items.length };
        },
        list(event) {
          if (event.agentInvoked) event.respondWith(Promise.resolve(this.items));
        },
        remove(event) {
          const item = this.items.find(({ id }) => id === this.gone);
          this.items = this.items.filter((one) => one !== item);
          this.gone = "";
          if (event.agentInvoked) event.respondWith(Promise.resolve(item ? { removed: item.title } : { error: "そのような品はありません" }));
        },
      };
    </script>
  </wcs-state>

  <form toolname="add_item" tooldescription="買い物の一覧に 1 件足す" toolautosubmit novalidate
        data-wcs="onsubmit#prevent: add">
    <label>買うもの <input name="title" required data-wcs="value: title"></label>
    <label>個数 <input name="count" type="number" min="1" data-wcs="value: count"
      toolparamdescription="個数。言わなければ 1"></label>
    <button>足す</button>
  </form>
  <p role="alert" data-wcs="textContent: problem"></p>

  <ul><template data-wcs="for: items"><li>{{ .title }} × {{ .count }}</li></template></ul>

  <form toolname="list_items" tooldescription="買い物の一覧を、id を付けて返す" toolautosubmit hidden
        data-wcs="onsubmit#prevent: list"></form>

  <template data-wcs="if: items.length">
    <form toolname="remove_item" data-wcs="attr.tooldescription: removeHelp; onsubmit#prevent: remove">
      <label>品 <select name="item" data-wcs="value: gone">
        <option value="">選ぶ…</option>
        <template data-wcs="for: items"><option data-wcs="value: .id; textContent: .title"></option></template>
      </select></label>
      <button>消す</button>
    </form>
  </template>
</body>
</html>
```

エージェントに見えるツールは 3 つです。`add_item { title, count }` と `list_items {}`、そして一覧に何かある間だけ `remove_item { item }`。受けとるものは欄から読まれます（`name`、種類、`required`、`min`、`<select>` の選択肢）。欄の説明は `<label>` か `toolparamdescription` です。

## ハンドラーがエージェントにすること

- **ハンドラーの中で答えます: `event.respondWith(promise)`。** 仕事をするだけのハンドラーは、失敗に見えます。エージェントには「Tool execution failed」と伝わり、もう一度やり直されるかもしれません。呼ぶのは最初の `await` より前です。promise のほうは時間がかかってもかまいません。`await` の後で呼ぶと例外になり、エージェントにも失敗と伝わります。
- **エージェントのときだけです: `if (event.agentInvoked)`。** 人の送信には、答える相手がいません。WebMCP の無いブラウザーには `agentInvoked` も無いので、この行は何もしません。
- **`#prevent` と組にします**（`onsubmit#prevent: add`）。`preventDefault()` が無いとブラウザーがフォームを送り、`respondWith()` は断られます。
- **どうなったか、何がいけなかったかを言います**: `{ added: "卵", items: 3 }`、`{ error: "買うものを書いてください" }`。ページが変わったことは、エージェントには見えません。

## うまくいかないとき

| 起きること | 理由 | すること |
|---|---|---|
| 前の呼び出しの値が、次の呼び出しに混ざる | エージェントが言わなかった欄には、いまの値、つまり state の値が残る | エージェントの呼び出しの後は、断ったときも、欄を空に戻す（上の `add`） |
| 「Tool execution failed」になり、ハンドラーは動いていない。その後の呼び出しも失敗する | ブラウザー自身の検査（`required`、`min`）がフォームを断った。理由はエージェントに伝わらず、悪い値は欄に残る | フォームに `novalidate` を付け、検査はハンドラーでする。`required` と `min` は、何が要るかをエージェントに伝え続ける。人への知らせも、ハンドラーの仕事になる |
| エージェントが待ったままになる | `toolautosubmit` が無いと、ブラウザーは欄を埋めて、人がボタンを押すのを待つ | 取り消せないことには、このままにする（上の `remove_item`）。だれの同意も要らないものに `toolautosubmit` を付ける |
| `<select>` の選択肢が、エージェントには少し前の行のまま見える | Chromium（159）が選択肢を読むのは、フォームが現れたときと、ツールの属性が変わったとき。`for:` が選択肢を足したときには読まない | 行と一緒に変わるものに説明を束縛する: `attr.tooldescription: removeHelp` |
| 行ごとにフォームを置いたのに、1 つしか見えない | 1 つの名前は 1 つのツール | 一覧に 1 つのフォームを置き、行を欄で選ぶ（`remove_item`） |
| 人が打ちかけていたものが消える | エージェントも同じ欄を埋める | 困るなら、エージェント用のフォームを別に置く |

フォームを `if:` で囲むと、そのツールがあるかどうかを決められます。いま訪問者にできないことは、見せずに済みます。ただし、検査の代わりにはなりません。**エージェントの要求も、サーバーがほかの要求と同じように判断してください。** 要求は、訪問者自身のセッションで届きます。

ほかの人が共有の一覧に書いたものも、`list_items` を通してエージェントが読みます。エージェントを惑わすために書かれていることもあります。取り消せないことには `toolautosubmit` を付けないでください。

## 試す

Chrome か Edge で `chrome://flags/#enable-webmcp-testing`（`edge://flags/…`）を有効にすると、ページのツールが DevTools に出て、手で実行できます。コンソールから呼ぶには、こう書きます。

```js
const tools = await document.modelContext.getTools();
await document.modelContext.executeTool(tools.find((tool) => tool.name === "add_item"), { title: "卵", count: 6 });
```

訪問者に使ってもらうには、ページに[オリジントライアルのトークン](https://developer.chrome.com/docs/web-platform/origin-trials)が要ります。Chrome と Edge で別々です。`wcs-validate` はこれらの属性をほかの属性と同じに扱います。フォームの中の書き間違えたパスは見つけますが、`toolname` の書き間違いは見つけません。

上のページは、`e2e/tests/webmcp.spec.ts` が、ここに書いてあるとおりに Chromium で動かしています。
