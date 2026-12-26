/**
 * tagDefinitionUnread.test.ts — wcs/tag-definition-unread（info。5.0、#834）: 定義（クラスと、その static wcBindable）を
 * lint が読めていないカスタム要素の束縛は、`wcs/tag-member-unknown` の検査をしていない。それをタグごとに 1 回言う。
 * lint の限界の告知で、作者の誤りの指摘ではない。
 *
 * きっかけのページ: `<ai-agent data-wcs="prompt: userInput; trigger: sendRequested">`。要素の宣言は `prompt` を載せず、
 * `trigger` は出力だけ。CDN から読み込む要素なので lint は何も言わず（0 errors）、ページは動かなかった。
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const CODE = WcsDiagnosticCode.TagDefinitionUnread;
const run = (html: string, files: Record<string, string> = {}, locale = 'en'): WcsDiagnostic[] =>
  validateDocument(html, { locale, fileReader: (path) => files[path] });
const of = (html: string, files?: Record<string, string>, locale?: string): WcsDiagnostic[] => run(html, files, locale).filter((d) => d.code === CODE);
/** 言った所の文字と、検査していないと言った束縛。 */
const told = (html: string, files?: Record<string, string>): [string, string][] =>
  of(html, files).map((d) => [html.slice(d.start, d.end), /are not checked: (.*?)\. A binding/.exec(d.message)?.[1] ?? d.message]);

const STATE = `<wcs-state><script type="module">
export default {
  $commandTokens: ["send"], $eventTokens: ["answered"],
  userInput: "hello", sendRequested: false, other: "ok", agent: {}, user: { name: "a" },
  onAnswered() {},
};
</script></wcs-state>`;

describe('wcs/tag-definition-unread: 定義を読めていない要素', () => {
  it('ページのスクリプトに定義の無い要素（CDN から来る）の束縛は、検査していないとタグごとに 1 回言う。info', () => {
    const html = `<script type="module" src="https://esm.run/@csbc-dev/ai-agent/auto"></script>
${STATE}
<ai-agent data-wcs="prompt: userInput; trigger: sendRequested"></ai-agent>
<ai-agent data-wcs="prompt: userInput; provider: other"></ai-agent>
<p data-wcs="textContent: other"></p>`;
    const found = of(html);
    expect(found.map((d) => [d.severity, d.tag, html.slice(d.start, d.end)])).toEqual([['info', 'ai-agent', 'prompt']]);
    expect(found[0].message).toBe(
      "The lint has not read the definition of <ai-agent> (its class, and the static wcBindable there), so this element's bindings are not checked: prompt, trigger, provider. " +
      'A binding to a member the element does not declare fails at run time (#38), and a write to a path bound to an output-only member does not reach the element. ' +
      "The lint reads a definition in a script or a part's file the page loads by a relative path (a static wcBindable written as a literal), " +
      "and a path from / only under wcs-validate --root=<the site's root>; an element from a package or a URL is checked only at run time",
    );
    // (lint の限界の告知: error でも warning でもない)
    expect(run(html).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('スクリプトの無いファイル（ページが取り込む断片）でも言う', () => {
    const html = `${STATE}\n<x-badge data-wcs="kind: other"></x-badge>`;
    expect(told(html)).toEqual([['kind', 'kind']]);
  });

  it('command.・eventToken.・スプレッド・明示のプロパティ形（.once:）も、検査していない束縛に数える。修飾子は外して言う', () => {
    const html = `${STATE}
<x-agent data-wcs="command.send: $command.send; eventToken.answer: answered; ...: agent; .once: other; value#init=element: userInput"></x-agent>`;
    expect(told(html)).toEqual([['command.send', 'command.send, eventToken.answer, ..., once, value']]);
  });

  it('宣言と照らさない束縛だけの要素には言わない: attr.・class.・style.・イベント・HTML の書き込み先・ドット付きのプロパティ（部品の結線）', () => {
    const html = `${STATE}
<x-plain data-wcs="attr.title: other; class.on: sendRequested; style.color: other; onclick: onAnswered; html: other; innerHTML: other; state.name: user.name"></x-plain>`;
    expect(of(html)).toEqual([]);
  });

  it('タグが違えば、それぞれ 1 回ずつ', () => {
    const html = `${STATE}\n<x-one data-wcs="a: other"></x-one><x-two data-wcs="b: other"></x-two><x-one data-wcs="c: other"></x-one>`;
    expect(told(html)).toEqual([['a', 'a, c'], ['b', 'b']]);
  });

  it('日本語の文面', () => {
    const html = `${STATE}\n<ai-agent data-wcs="prompt: userInput; trigger: sendRequested"></ai-agent>`;
    expect(of(html, {}, 'ja')[0].message).toBe(
      '<ai-agent> の定義（クラスと、その static wcBindable）を lint は読めていないので、この要素の束縛は検査していません: prompt、trigger。' +
      '要素が宣言していないメンバーの束縛は実行時に失敗し（#38）、出力だけのメンバーに束ねたパスへ書いても要素には届きません。' +
      'lint が読むのは、ページが相対パスで読み込むスクリプトや部品のファイルの中の定義（static wcBindable はリテラルで書かれたもの）で、' +
      '/ から始まるパスは wcs-validate --root=<サイトのルート> を付けたときだけ読みます。パッケージや URL から来る要素は、実行時にだけ検査されます',
    );
  });
});

describe('言わないもの: 定義を読めている要素と、照らす宣言の無い要素', () => {
  it('組み込みの wcs-* タグ（カタログがある）', () => {
    const html = `${STATE}\n<wcs-fetch data-wcs="url: other; value: agent"></wcs-fetch>`;
    expect(of(html)).toEqual([]);
  });

  it('ページがリテラルの static wcBindable で定義した要素は、検査する（未知のメンバーは wcs/tag-member-unknown）', () => {
    const html = `<script type="module">
customElements.define("x-agent", class extends HTMLElement {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "trigger", event: "x-agent:trigger" }], inputs: [{ name: "provider" }] };
});
</script>
${STATE}
<x-agent data-wcs="prompt: userInput; provider: other"></x-agent>`;
    expect(of(html)).toEqual([]);
    expect(run(html).filter((d) => d.code === WcsDiagnosticCode.TagMemberUnknown).map((d) => html.slice(d.start, d.end))).toEqual(['prompt']);
  });

  it('相対パスのモジュールにリテラルで書いた宣言も読めている', () => {
    const html = `<script type="module" src="./main.js"></script>\n${STATE}\n<x-agent data-wcs="provider: other"></x-agent>`;
    const files = {
      './main.js': 'import "./agent.js";',
      './agent.js': 'class Agent extends HTMLElement { static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "provider" }] }; }\ncustomElements.define("x-agent", Agent);',
    };
    expect(of(html, files)).toEqual([]);
  });

  it('ページのクラスに static wcBindable が無いと確かなとき（HTMLElement まで辿れる）: 実行時も照らさないので、言わない', () => {
    const html = `<script type="module">
class Base extends HTMLElement {}
class Card extends Base { set label(v) { this.textContent = v; } }
customElements.define("x-card", Card);
customElements.define("x-chip", class extends HTMLElement {});
</script>
${STATE}
<x-card data-wcs="label: other"></x-card><x-chip data-wcs="label: other"></x-chip>`;
    expect(of(html)).toEqual([]);
  });

  it('Declarative Custom Component（$bindables が契約）', () => {
    const html = `<my-pager data-wc-definition>
  <template shadowrootmode="open">
    <span>{{ page }}</span>
    <wcs-state><script type="module">
      export default { $bindables: ["page"], page: 1 };
    </script></wcs-state>
  </template>
</my-pager>
${STATE}
<my-pager data-wcs="page: other"></my-pager>`;
    expect(of(html)).toEqual([]);
  });

  it('クラスの部品（bind-component）の state を渡す束縛は部品の結線で、宣言と照らすメンバーではない', () => {
    const html = `<script type="importmap">{ "imports": { "@components/x-card": "./parts/x-card.js" } }</script>
${STATE}
<x-card data-wcs="state: user"></x-card>`;
    const files = {
      './parts/x-card.js': `export default class XCard extends HTMLElement {
  state = { get display() { return this.name + "!"; } };
  connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = '<wcs-state bind-component="state"></wcs-state><b data-wcs="textContent: name"></b>'; }
}`,
    };
    expect(of(html, files)).toEqual([]);
    // (the part's other bindings are not its wiring)
    const more = html.replace('state: user', 'state: user; title: other');
    expect(told(more, files)).toEqual([['title', 'title']]);
  });

  it('部品のファイルを読めないとき（import map が / から始まるパスで名指す。--root の無い実行）: 部品として読めていないので、言う', () => {
    const html = `<script type="importmap">{ "imports": { "@components/x-card": "/parts/x-card.js" } }</script>
${STATE}
<x-card data-wcs="state: user"></x-card>`;
    expect(told(html)).toEqual([['state', 'state']]);
  });

  it('ファイルを読まない実行（reader 無し）: ページの外の定義はどれも読めていないので、言わない', () => {
    const html = `${STATE}
<ai-agent data-wcs="prompt: userInput"></ai-agent>`;
    expect(validateDocument(html, { locale: 'en' }).filter((d) => d.code === CODE)).toEqual([]);
    expect(of(html)).toHaveLength(1);
  });

  it('data-wcs-ignore の下の要素（実行時は束ねない）', () => {
    const html = `${STATE}\n<div data-wcs-ignore><x-badge data-wcs="kind: other"></x-badge></div>`;
    expect(of(html)).toEqual([]);
  });
});

describe('定義はページにあるが、宣言が確かでない', () => {
  it.each([
    ['spread で組み立てた宣言', 'const base = { protocol: "wc-bindable", version: 1 };\nclass Agent extends HTMLElement { static wcBindable = { ...base, properties: [], inputs: [{ name: "provider" }] }; }'],
    ['計算した宣言', 'const decl = makeDeclaration();\nclass Agent extends HTMLElement { static wcBindable = decl; }'],
    ['よそから来た superclass', 'import { Base } from "https://esm.run/some-base";\nclass Agent extends Base {}'],
  ])('%s: 検査していないと言う', (_name, source) => {
    const html = `<script type="module">\n${source}\ncustomElements.define("x-agent", Agent);\n</script>\n${STATE}\n<x-agent data-wcs="prompt: userInput"></x-agent>`;
    expect(told(html)).toEqual([['prompt', 'prompt']]);
  });
});
