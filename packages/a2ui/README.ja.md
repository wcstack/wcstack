# @wcstack/a2ui

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`<wcs-a2ui>` は、AI エージェントが [A2UI](https://a2ui.org/) 1.0 で書いた画面を、[`@wcstack/state`](../state/) の動く画面として描きます。データとつながった入力欄、一覧、入力の検査、ボタンです。自分のカスタム要素を、エージェントが使える部品として知らせることもできます。

> **実験版で、まだ npm にはありません。** パッケージは private です。リポジトリで組み立て（`packages/a2ui` で `npm ci && npm run build`）、`dist/auto.min.js` を読み込んでください。名前は変わることがあります。

**モデルは呼びません。** モデルが書いたものを渡すと描き、利用者がしたことを知らせます。モデルと話すには [`<ai-agent>`](https://github.com/csbc-dev/ai-agent) を使うことも、自分のサーバーを使うこともできます。

## `<ai-agent>` と使う頁

```html
<wcs-state>
  <script type="module">
    export default {
      system: "", prompt: "", question: "", answer: "", said: "", busy: false, failed: null, problem: null,
      $commandTokens: ["send"],
      $eventTokens: ["acted"],
      $on: {
        // 利用者が画面でしたことが、モデルへの次のメッセージになる
        acted(state, event) { state.tell(JSON.stringify(event.detail)); },
      },
      async $connectedCallback() { this.system = await (await fetch("/prompt.txt")).text(); },
      ask() { this.tell(this.question); this.question = ""; },
      tell(message) { if (!this.busy) { this.prompt = message; this.$command.send.emit(); } },
    };
  </script>
</wcs-state>

<ai-agent provider="openai" model="…" base-url="/llm"
  data-wcs="system: system; prompt: prompt; command.send: $command.send; content: answer; loading: busy; error: failed"></ai-agent>

<p data-wcs="textContent: said"></p>
<wcs-a2ui data-wcs="source: answer; text: said; error: problem; eventToken.action: acted"></wcs-a2ui>

<form data-wcs="onsubmit#prevent: ask">
  <input data-wcs="value: question" aria-label="Message">
  <button data-wcs="disabled: busy">Send</button>
</form>
<p data-wcs="textContent: failed.message"></p>

<script type="module" src="/a2ui/auto.min.js"></script>
<script type="module" src="https://esm.run/@csbc-dev/ai-agent/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
```

- `/llm` は自分のサーバーです。誰が頼んでいるかを確かめ、API キーを付けます。キーを頁に置いてはいけません。
- 画面は、答えが届いている途中から、部品が 1 つ届くごとに描かれます。`said` は、画面の前後の文章です。
- `/prompt.txt` は、A2UI の書き方をモデルに教える文章です。次で作ります。

## プロンプト

公式の SDK が、頁が描けるカタログから書きます。ビルドのとき、またはサーバーで動かします。

```js
// make-prompt.mjs — npm i @a2ui/agent @a2ui/web_core
import { writeFile } from "node:fs/promises";
import { A2uiGenerator, CatalogConfig, DirectJsonFormatFactory } from "@a2ui/agent";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";

const generator = new A2uiGenerator([new CatalogConfig(basicCatalog)], undefined, new DirectJsonFormatFactory());
const { promptSnippet } = generator.createProcessor({ "1.0": { supportedCatalogIds: [basicCatalog.id] } });
await writeFile("prompt.txt", "You are a helpful assistant.\n\n" + promptSnippet);
```

約 45,000 文字あるので、プロバイダのプロンプトキャッシュを使ってください。

## `<wcs-a2ui>`

| 名前 | | |
|---|---|---|
| `source` | 入力 | 伸びていくモデルの答え。`<a2ui-json>` の区画が入った文章。前の値で始まらない値は、別の答えとして読む |
| `text` | 出力 | 答えの文章（区画を除いたもの） |
| `action` | イベント | 利用者がしたこと。A2UI がエージェントに送るメッセージの形：`{ version, action: { surfaceId, name, sourceComponentId, timestamp, context } }` |
| `error` | 出力 | エージェントが書いたものの間違い。A2UI がエージェントに送るメッセージの形：`{ version, error: { code, message, surfaceId, path } }`。次の答えが始まると `null` |
| `apply(messages)` | コマンド | ほかの道（ツール呼び出し、WebSocket）で来た A2UI のメッセージを当てる。すべて当てられたかを返す |
| `clear()` | コマンド | 画面をすべて片付ける |
| `dataModel` | プロパティ | `sendDataModel` で作られた画面のデータ。A2UI が送る形。なければ `null` |
| `drawn` | プロパティ | ここまでに渡したものが描かれると終わる Promise |
| `openStream` | プロパティ | 答え 1 つの読み手を作る関数。`<a2ui-json>` 以外の書き方に使う |

- **メッセージは、全体を確かめてから描きます。** 間違ったメッセージは何も変えず、`error` で知らせます。答えの中では、間違ったメッセージより後は読みません。
- **画面は、片付けるものが来るまで残ります。** `deleteSurface`、`clear()`、または同じ ID の画面を作る次の答えです。
- 会話を並べるには、答えごとに要素を置きます：`<template data-wcs="for: history"><wcs-a2ui data-wcs="source: .content"></wcs-a2ui></template>`。
- モデルに直させるには、答えが終わってから `error` を次のメッセージとして送ります。回数は数えて、止めてください。
- `<ai-agent>` のツールでも使えます。ハンドラで要素の `apply()` を呼び、`false` なら `error` を答えにします。ツール呼び出しは全体が届いてから、文章は届くそばから描かれます。

## 自分の要素

[`wc-bindable`](https://github.com/wc-bindable-protocol/wc-bindable-protocol) の宣言がある要素は、A2UI のカタログの部品にできます。

```js
import { defineCatalog } from "@wcstack/a2ui";

const { catalog, omitted } = defineCatalog("https://shop.example/parts", [{
  name: "StarRating",
  tag: "star-rating",
  description: "Lets the user rate something from 1 to 5.",   // モデルが読む
  required: ["value"],
  types: { inputs: { value: { schema: { type: "number" } } } },
}]);
```

- 要素は先に定義しておきます（宣言はクラスから読みます）。これで `<wcs-a2ui>` が描けるようになります。`catalog` はエージェントの側に渡す JSON です：`new CatalogConfig(new InMemoryCatalogProvider(catalog).load())`。
- `types` は、タグの[マニフェスト](../../docs/wcstack-manifest-schema.md)の `wcstack.types` の項目です。型のない入力はエージェントに知らせず、`omitted` に名前が入ります。
- イベントの出力（`semantics: "event"`）は行動になります。`rated` は `onRated` です。
- エージェントがパスにつないだ入力は、要素が変化を知らせるなら双方向に束縛されます。
- `@wcstack/a2ui/catalog` は、要素を含まない同じ関数です（Node 用）。そこでは部品ごとに `wcBindable` を渡します。

**見せる要素と尋ねる要素だけを並べてください。** エージェントは、名前を知った部品を使えます。`<ai-agent>`、`<wcs-fetch>`、`<wcs-storage>` はカタログに入れないでください。

## エージェントにできること、できないこと

エージェントが書いたものはデータです。HTML としても、`data-wcs` の束縛としても、コードとしても読みません。部品はカタログにあるもの、関数は A2UI の Basic Catalog の 14 個だけです。

A2UI の決まりのとおり、画像、動画、リンクのアドレスは書けます。**画像のアドレスは、モデルが知っていることを外へ持ち出せます**（渡した文章の中に、そうさせる指示があった場合など）。頁が読み込む先を、Content Security Policy（`img-src`、`media-src`）で絞ってください。

`action` はボタンが言っていることで、利用者の意思の証明ではありません。取り消せないことの前には、自分の頁で確認してください。

## 見た目

画面は shadow root の中にあります。`--wcs-a2ui-primary`、`--wcs-a2ui-on-primary`、`--wcs-a2ui-border`、`--wcs-a2ui-radius`、`--wcs-a2ui-gap`、`--wcs-a2ui-error`、`--wcs-a2ui-font`、`--wcs-a2ui-color` か、部品ごとの `wcs-a2ui > div::part(Button)` で変えます。アイコンは、頁が読み込んだフォント Material Symbols Outlined で描きます。

## 限界

- A2UI 1.0 だけです。頁やエージェントの関数を呼ぶメッセージ（`callRendererFunction`、`callAgentFunction`）は断ります。
- A2UI Express（`<a2ui>` の区画）には別の読み手が要ります。`openStream` に、たとえば `@a2ui/agent` のものを入れます。
- `data-wcs` が使う文字（`.`、`*`、`|`、空白など）のあるキーは、パスに書けません。
- 1 つの画面に描く部品は 5,000 個までです。時間のかかりうる `regex` の検査は断ります。
- Trusted Types を強制する頁には、`default` のポリシーが要ります。要素はマークアップを文字列で作るためです。
- `Text` の書式は、見出し、箇条書き、強調、コード、リンクです。
- 頁に `@wcstack/state` が要ります（5.6 で確かめました）。それが来るまでは何も描きません。

仕組みと理由は[設計の文書](../../docs/a2ui-design.ja.md)にあります。
