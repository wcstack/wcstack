import { describe, it, expect } from 'vitest';
import { validateBindings, findAllBindAttributes } from '../src/service/bindingValidator';
import { validateDocument } from '../src/core/validateDocument';
import { WcsDiagnosticCode } from '../src/core/diagnostics';
import { builtinFilterMeta, NATIVE_COMMANDS, nativeCommandsOf } from '../src/service/wcsManifest';
// the canonical source of the filter arities, ahead of the committed dist the lint reads between releases
import { builtinFilterMeta as SOURCE_FILTER_META } from '../../state/src/public/filterMeta';

const SAMPLE_HTML = `
<wcs-state>
  <script type="module">
export default {
  count: 0,
  users: [{ name: "Alice", age: 30 }],
  get "users.*.ageCategory"() { return "Adult"; },
  increment() { this.count++; }
};
  </script>
</wcs-state>

<div data-wcs="textContent: count"></div>
<div data-wcs="textContent: nonExistent"></div>
<div data-wcs="textContent: count|unknownFilter"></div>
<div data-wcs="textContent: count|gt(10)"></div>
<template data-wcs="for: users">
  <span data-wcs="textContent: .name"></span>
</template>
`;

describe('validateBindings', () => {
  it('存在するパスにはエラーを出さない', () => {
    const diags = validateBindings(SAMPLE_HTML, 'data-wcs');
    const countDiags = diags.filter(d => d.message.includes('"count"'));
    expect(countDiags).toHaveLength(0);
  });

  it('存在しないパスに warning を出す', () => {
    const diags = validateBindings(SAMPLE_HTML, 'data-wcs');
    const nonExistent = diags.filter(d => d.message.includes('"nonExistent"'));
    expect(nonExistent).toHaveLength(1);
    expect(nonExistent[0].severity).toBe('warning');
  });

  it('存在しないフィルタに error を出す（ランタイムは初期化で throw し、ページがフィルタを足す公開 API は無い）', () => {
    const diags = validateBindings(SAMPLE_HTML, 'data-wcs');
    const unknownFilter = diags.filter(d => d.message.includes('"unknownFilter"'));
    expect(unknownFilter).toHaveLength(1);
    expect(unknownFilter[0].severity).toBe('error');
  });

  it('既知のフィルタにはエラーを出さない', () => {
    const diags = validateBindings(SAMPLE_HTML, 'data-wcs');
    const gtDiags = diags.filter(d => d.message.includes('"gt"'));
    expect(gtDiags).toHaveLength(0);
  });

  it('ショートハンドパス (.name) はスキップする', () => {
    const diags = validateBindings(SAMPLE_HTML, 'data-wcs');
    const dotName = diags.filter(d => d.message.includes('".name"'));
    expect(dotName).toHaveLength(0);
  });

  it('wcs-state がない HTML では診断を出さない', () => {
    const html = `<div data-wcs="textContent: foo"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('イベントハンドラにフィルタがあると warning を出す', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0, increment() {} };
  </script>
</wcs-state>
<button data-wcs="onclick: increment|gt(10)"></button>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('イベントハンドラ'))).toBe(true);
  });

  it('`[]` で始まるリストの行フィールドは、行を足す代入の行リテラルから存在扱いになる（Issue #239）', () => {
    const html = `
<wcs-state>
  <script type="module">
export default {
  dependents: [],
  $listKeys: { dependents: "id" },
  addDependent() {
    this.dependents = this.dependents.concat({ id: newId(), kind: "general", income: 0 });
  },
  get "dependents.*.deduction"() { return 0; },
};
  </script>
</wcs-state>
<template data-wcs="for: dependents">
  <select data-wcs="value: .kind"></select>
  <yen-input data-wcs="value: .income"></yen-input>
  <span data-wcs="textContent: .deduction|locale"></span>
  <span data-wcs="textContent: .typo"></span>
</template>`;
    const diags = validateBindings(html, 'data-wcs');
    const missing = diags.filter(d => d.code === WcsDiagnosticCode.BindingPathMissing);
    expect(missing.map(d => html.slice(d.start, d.end))).toEqual(['.typo']);
    expect(missing[0].message).toContain('dependents.*.typo');
  });

  it('絞り込んだリストを返す getter を for: で回した行は、元のリストの行の形で存在扱いになる', () => {
    const html = `
<wcs-state>
  <script type="module">
export default {
  todos: [{ id: 1, text: "Read the guide", done: false }],
  filter: "all",
  get visible() {
    if (this.filter === "active") return this.todos.filter(t => !t.done);
    return this.todos;
  },
  get "todos.*.upper"() { return this["todos.*.text"].toUpperCase(); },
  get summary() { return { total: this.todos.length }; },
};
  </script>
</wcs-state>
<p data-wcs="textContent: summary.total"></p>
<template data-wcs="for: visible">
  <input type="checkbox" data-wcs="checked#ro: .done">
  <span data-wcs="textContent: .text; class.done: .done"></span>
  <span data-wcs="textContent: .txet"></span>
  <span data-wcs="textContent: .upper"></span>
</template>`;
    const diags = validateBindings(html, 'data-wcs');
    const missing = diags.filter(d => d.code === WcsDiagnosticCode.BindingPathMissing);
    // 打ち間違いと、元のリストのパス getter（getter が返した行には無い）だけが残る
    expect(missing.map(d => html.slice(d.start, d.end))).toEqual(['.txet', '.upper']);
    expect(missing[0].message).toContain('visible.*.txet');
  });

  it('for: に非配列パスを指定すると error を出す', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0, users: [{ name: "A" }] };
  </script>
</wcs-state>
<template data-wcs="for: count"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const forDiag = diags.find(d => d.message.includes('"for"'));
    expect(forDiag).toBeDefined();
    expect(forDiag!.severity).toBe('error');
    expect(forDiag!.message).toContain('配列型');
  });

  it('for: に配列パスを指定するとエラーなし', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A" }] };
  </script>
</wcs-state>
<template data-wcs="for: users"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const forDiag = diags.find(d => d.message.includes('"for"'));
    expect(forDiag).toBeUndefined();
  });

  it('else: / elseif: が続く if: にも型を求めない（4.0 は条件の値の真偽で枝を選ぶ）', () => {
    // 3.x は else を `not` を足した条件として組み、boolean 以外で throw した。4.0 の連鎖
    // （state の dom/view.ts の IfView.update）は真偽で最初に成り立つ枝を選ぶので、どの型でもよい。
    const html = `
<wcs-state>
  <script type="module">
export default {
  count: 0,
  users: [{ name: "A" }],
  /** @type {boolean|null} */
  ok: null,
};
  </script>
</wcs-state>
<template data-wcs="if: count"></template>
<template data-wcs="else:"></template>
<template data-wcs="if: users.length"></template>
<template data-wcs="elseif: count|gt(1)"></template>
<template data-wcs="else:"></template>
<template data-wcs="if: ok"></template>
<template data-wcs="else:"></template>
<template data-wcs="if: count">
  <template data-wcs="if: ok"></template>
  <template data-wcs="else:"></template>
</template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"if"') || d.message.includes('"elseif"'))).toBeUndefined();
  });

  it('if: users.length|gt(0) はフィルタ後 boolean なので OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A" }] };
  </script>
</wcs-state>
<template data-wcs="if: users.length|gt(0)"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const ifDiag = diags.find(d => d.message.includes('"if"'));
    expect(ifDiag).toBeUndefined();
  });

  it('if: にフィルタで boolean 変換後はエラーなし', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<template data-wcs="if: count|gt(0)"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const ifDiag = diags.find(d => d.message.includes('"if"'));
    expect(ifDiag).toBeUndefined();
  });

  it('単独の if: は真偽で判定するので非ブーリアンでも warning を出さない', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0, items: null };
  </script>
</wcs-state>
<template data-wcs="if: count"></template>
<template data-wcs="if: items"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"if"'))).toBeUndefined();
  });

  it('JSDoc @type {boolean} は if: で OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default {
  /** @type {boolean} */
  ok: null,
};
  </script>
</wcs-state>
<template data-wcs="if: ok"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"if"'))).toBeUndefined();
  });

  it('JSDoc @type {array|null} は for: で warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default {
  /** @type {Array|null} */
  items: null,
};
  </script>
</wcs-state>
<template data-wcs="for: items"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const forDiag = diags.find(d => d.message.includes('"for"'));
    expect(forDiag).toBeDefined();
    expect(forDiag!.message).toContain('array|null');
  });

  it('if: にブーリアンパスを指定するとエラーなし', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { active: true };
  </script>
</wcs-state>
<template data-wcs="if: active"></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const ifDiag = diags.find(d => d.message.includes('"if"'));
    expect(ifDiag).toBeUndefined();
  });

  it('class. に非ブーリアンパスを指定すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="class.active: count"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const classDiag = diags.find(d => d.message.includes('class.active'));
    expect(classDiag).toBeDefined();
    expect(classDiag!.message).toContain('ブーリアン型');
  });

  it('class. にブーリアンパスはエラーなし', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { active: true };
  </script>
</wcs-state>
<div data-wcs="class.active: active"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('class.active'))).toBeUndefined();
  });

  it('class. にフィルタでブーリアン変換後は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="class.over: count|gt(10)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('class.over'))).toBeUndefined();
  });

  it('attr. に非文字列パスを指定すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="attr.data-id: count"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const attrDiag = diags.find(d => d.message.includes('attr.data-id'));
    expect(attrDiag).toBeDefined();
    expect(attrDiag!.message).toContain('文字列型');
  });

  it('attr. に文字列パスはエラーなし', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { title: "hello" };
  </script>
</wcs-state>
<div data-wcs="attr.title: title"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('attr.title'))).toBeUndefined();
  });

  it('style. に非文字列パスを指定すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { active: true };
  </script>
</wcs-state>
<div data-wcs="style.color: active"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const styleDiag = diags.find(d => d.message.includes('style.color'));
    expect(styleDiag).toBeDefined();
    expect(styleDiag!.message).toContain('文字列型');
  });

  it('style. に文字列フィルタ変換後は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="style.width: count|string"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('style.width'))).toBeUndefined();
  });

  // フィルタチェーン型チェック
  it('number に string フィルタ (upper) を適用すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|upper"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const ucDiag = diags.find(d => d.message.includes('"upper"'));
    expect(ucDiag).toBeDefined();
    expect(ucDiag!.message).toContain('string');
    expect(ucDiag!.message).toContain('number');
  });

  it('number → string → upper は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|string|upper"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"upper"'))).toBeUndefined();
  });

  it('string に number フィルタ (add) を適用すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { name: "hello" };
  </script>
</wcs-state>
<div data-wcs="textContent: name|add(1)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const incDiag = diags.find(d => d.message.includes('"add"'));
    expect(incDiag).toBeDefined();
    expect(incDiag!.message).toContain('number');
  });

  it('string → int → add は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { price: "100" };
  </script>
</wcs-state>
<div data-wcs="textContent: price|int|add(1)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"add"'))).toBeUndefined();
  });

  it('any 型を受け入れるフィルタ (eq) はどの型でも OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="class.active: count|eq(0)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"eq"'))).toBeUndefined();
  });

  // フィルタ引数チェック
  it('必須引数が不足すると error', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|mul"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const mulDiag = diags.find(d => d.message.includes('"mul"') && d.message.includes('最低'));
    expect(mulDiag).toBeDefined();
    expect(mulDiag!.severity).toBe('error');
  });

  it('引数が多すぎると error', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|gt(10,20)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const gtDiag = diags.find(d => d.message.includes('"gt"') && d.message.includes('最大'));
    expect(gtDiag).toBeDefined();
    expect(gtDiag!.severity).toBe('error');
  });

  it('省略可能な引数は 0 個でも OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|round"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"round"') && d.message.includes('引数'))).toBeUndefined();
  });

  it('引数に非数値文字列を number 型引数に渡すと warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { name: "hello" };
  </script>
</wcs-state>
<div data-wcs="textContent: name|slice(abc)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const sliceDiag = diags.find(d => d.message.includes('"slice"') && d.message.includes('number 型'));
    expect(sliceDiag).toBeDefined();
  });

  it('引数に文字列リテラルを number 型引数に渡すと warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|gt('abc')"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const gtDiag = diags.find(d => d.message.includes('"gt"') && d.message.includes('number 型'));
    expect(gtDiag).toBeDefined();
  });

  it('正しい引数の型は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-wcs="textContent: count|gt(10)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('引数'))).toBeUndefined();
  });

  it('slice の 2 引数は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { name: "hello" };
  </script>
</wcs-state>
<div data-wcs="textContent: name|slice(0,3)"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.find(d => d.message.includes('"slice"'))).toBeUndefined();
  });

  // 省略パスの存在チェック
  it('存在しない省略パス .ages に warning を出す', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A", age: 30 }] };
  </script>
</wcs-state>
<template data-wcs="for: users">
  <span data-wcs="textContent: .ages"></span>
</template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('".ages"') && d.message.includes('存在しません'))).toBe(true);
  });

  it('存在する省略パス .age は OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A", age: 30 }] };
  </script>
</wcs-state>
<template data-wcs="for: users">
  <span data-wcs="textContent: .age"></span>
</template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('".age"'))).toBe(false);
  });

  // UI パス制約チェック
  it('for 外でパターンパスを使用すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A" }] };
  </script>
</wcs-state>
<div data-wcs="textContent: users.*.name"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('パターンパス') && d.message.includes('<template for>'))).toBe(true);
  });

  it('for 内でパターンパスは OK', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A" }] };
  </script>
</wcs-state>
<template data-wcs="for: users">
  <span data-wcs="textContent: users.*.name"></span>
</template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('パターンパス'))).toBe(false);
  });

  it('for 外で省略パスを使用すると warning', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A" }] };
  </script>
</wcs-state>
<div data-wcs="textContent: .name"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('省略パス'))).toBe(true);
  });

  it('数値の添字のパス（users.0.name）は警告しない（4.0 は行として読んで追従する — #355）', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { users: [{ name: "A" }] };
  </script>
</wcs-state>
<div data-wcs="textContent: users.0.name"></div>`;
    expect(validateBindings(html, 'data-wcs')).toEqual([]);
  });

  it('カスタム属性名で動作する', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<div data-bind="textContent: missing"></div>`;
    const diags = validateBindings(html, 'data-bind');
    expect(diags.some(d => d.message.includes('"missing"'))).toBe(true);
  });
});

describe('validateBindings — command-token / event-token / $streams / spread', () => {
  const TOKEN_STATE = `
<wcs-state>
  <script type="module">
export default {
  count: 0,
  items: [],
  $commandTokens: ["play", "pause"],
  $eventTokens: ["userChanged"],
  $stream: {
    metrics: { source(a, s) { return x; }, initial: [] },
  },
};
  </script>
</wcs-state>`;

  it('onclick: $command.<宣言済み> に警告を出さない', () => {
    const html = `${TOKEN_STATE}\n<button data-wcs="onclick: $command.play"></button>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('onclick: $command.<未宣言> に warning を出す', () => {
    const html = `${TOKEN_STATE}\n<button data-wcs="onclick: $command.typo"></button>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('$commandTokens に宣言されていません');
  });

  it('command.<method>: $command.<宣言済み> に警告を出さない', () => {
    const html = `${TOKEN_STATE}\n<audio data-wcs="command.play: $command.play"></audio>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('command.<method> の右辺が $command.* でないと warning を出す', () => {
    const html = `${TOKEN_STATE}\n<audio data-wcs="command.play: count"></audio>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('$command.<name>');
  });

  describe('ネイティブ要素の command.<method>:（manifest の nativeCommands）', () => {
    it('manifest が native-commands の後付けの表を持つ（state の dist を src からビルドしてあること）', () => {
      expect(NATIVE_COMMANDS?.['*']).toContain('focus');
      expect(nativeCommandsOf('dialog')).toEqual([...NATIVE_COMMANDS!['*'], ...NATIVE_COMMANDS!.dialog]);
      // the table's own rows only
      expect(nativeCommandsOf('constructor')).toEqual(NATIVE_COMMANDS!['*']);
    });

    it('表にあるメソッド（全要素の行と要素の行）には何も出さない', () => {
      const html = `${TOKEN_STATE}
<dialog data-wcs="command.showModal: $command.play; command.close: $command.pause"></dialog>
<input data-wcs="command.focus: $command.play; command.select: $command.pause">
<video data-wcs="command.play: $command.play"></video>`;
      expect(validateBindings(html, 'data-wcs')).toEqual([]);
    });

    it('表に無いメソッドは error で、メソッド名の範囲に「呼べるもの」を添えて出す', () => {
      const html = `${TOKEN_STATE}\n<div data-wcs="command.showModal: $command.play"></div>`;
      const diags = validateBindings(html, 'data-wcs');
      expect(diags).toHaveLength(1);
      expect(diags[0]).toMatchObject({ code: WcsDiagnosticCode.TokenMisconfigured, severity: 'error' });
      expect(html.slice(diags[0].start, diags[0].end)).toBe('showModal');
      expect(diags[0].message).toBe(`"showModal" はネイティブの <div> に command で呼べるメソッドではありません（呼べるのは ${NATIVE_COMMANDS!['*'].join(', ')}。ランタイムは初期化で wcs/token-misconfigured を投げます）`);
    });

    it('近い名前があれば「もしかして」を添える（英語でも）', () => {
      const html = `${TOKEN_STATE}\n<form data-wcs="command.requestSubmt: $command.play"></form>`;
      const [diag] = validateBindings(html, 'data-wcs', 'wcs-state', 'en');
      expect(diag.message).toMatch(/^"requestSubmt" is not a command of a native <form> \(its commands: .*requestSubmit.*; the runtime throws wcs\/token-misconfigured at initialization\)\. Did you mean "requestSubmit"\?$/);
    });

    it('値を input イベント無しで変える・HTML や属性を書くメソッドは表に無い', () => {
      for (const [tag, method] of [['form', 'reset'], ['form', 'submit'], ['input', 'stepUp'], ['div', 'insertAdjacentHTML'], ['div', 'setAttribute'], ['div', 'remove']]) {
        const html = `${TOKEN_STATE}\n<${tag} data-wcs="command.${method}: $command.play"></${tag}>`;
        expect(validateBindings(html, 'data-wcs').map((d) => d.code)).toEqual([WcsDiagnosticCode.TokenMisconfigured]);
      }
    });

    it('カスタム要素（名前にハイフン）は表で見ない — 自分の wcBindable で宣言する', () => {
      const html = `${TOKEN_STATE}\n<my-player data-wcs="command.showModal: $command.play"></my-player>`;
      expect(validateBindings(html, 'data-wcs')).toEqual([]);
    });

    it('右辺の誤りとメソッドの誤りは、それぞれ error で出す（ランタイムは #1201 / #1205 で初期化を失敗させる）', () => {
      const html = `${TOKEN_STATE}\n<div data-wcs="command.showModal: count"></div>`;
      expect(validateBindings(html, 'data-wcs').map((d) => d.severity)).toEqual(['error', 'error']);
    });
  });

  it('eventToken.<prop>: <宣言済みトークン> に警告を出さない', () => {
    const html = `${TOKEN_STATE}\n<my-input data-wcs="eventToken.value: userChanged"></my-input>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('eventToken.<prop>: <未宣言トークン> に warning を出す', () => {
    const html = `${TOKEN_STATE}\n<my-input data-wcs="eventToken.value: typo"></my-input>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('$eventTokens に宣言されていません');
  });

  it('$eventTokens の無い state（全部読める）でも eventToken の右辺は未宣言 — warning（ランタイムはイベントのたびに #1301）', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<my-input data-wcs="eventToken.value: anything"></my-input>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.map((d) => [d.code, d.severity, html.slice(d.start, d.end)])).toEqual([[WcsDiagnosticCode.TokenUndeclared, 'warning', 'anything']]);
    expect(diags[0].message).toContain('$eventTokens がありません');
  });

  it('$eventTokens が読めない state（リストがリテラルでない・トップレベルの spread・src）では eventToken の右辺を検証しない（誤警告回避）', () => {
    const element = `<my-input data-wcs="eventToken.value: anything"></my-input>`;
    for (const script of [
      `const TOKENS = ["anything"];\nexport default { count: 0, $eventTokens: TOKENS };`,
      `export default { count: 0, ...tokens };`,
      `export default make();`,
    ]) {
      const html = `<wcs-state><script type="module">${script}</script></wcs-state>\n${element}`;
      expect(validateBindings(html, 'data-wcs')).toEqual([]);
    }
    expect(validateBindings(`<wcs-state src="./state.js"></wcs-state>\n${element}`, 'data-wcs')).toEqual([]);
    expect(validateBindings(`<wcs-state></wcs-state>\n${element}`, 'data-wcs')).toEqual([]);
  });

  it('$streamStatus.<宣言済み> のバインディングに警告を出さない', () => {
    const html = `${TOKEN_STATE}\n<span data-wcs="textContent: $streamStatus.metrics"></span>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('$streamStatus.<未宣言> に warning を出す', () => {
    const html = `${TOKEN_STATE}\n<span data-wcs="textContent: $streamStatus.typo"></span>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('$stream 宣言に存在しません');
  });

  it('$streams 宣言がない場合は $streamStatus.* を検証しない（誤警告回避）', () => {
    const html = `
<wcs-state>
  <script type="module">
export default { count: 0 };
  </script>
</wcs-state>
<span data-wcs="textContent: $streamStatus.metrics"></span>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('$streams の値プロパティを for: にバインドしても警告を出さない', () => {
    const html = `${TOKEN_STATE}\n<template data-wcs="for: metrics"><span data-wcs="textContent: .*"></span></template>`;
    const diags = validateBindings(html, 'data-wcs');
    const forDiags = diags.filter(d => d.message.includes('"metrics"'));
    expect(forDiags).toHaveLength(0);
  });

  it('スプレッドのターゲットにフィルタがあると error を出す', () => {
    const html = `${TOKEN_STATE}\n<wcs-fetch data-wcs="...: count|uc"></wcs-fetch>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.severity === 'error' && d.message.includes('スプレッド'))).toBe(true);
  });

  it('スプレッドのターゲットパスがないと error を出す', () => {
    const html = `${TOKEN_STATE}\n<wcs-fetch data-wcs="...:"></wcs-fetch>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.severity === 'error' && d.message.includes('ターゲットパスが必要'))).toBe(true);
  });

  it('正常なスプレッドには警告を出さない', () => {
    const html = `${TOKEN_STATE}\n<wcs-fetch data-wcs="...: count"></wcs-fetch>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });
});

describe('validateBindings — prop 側 input フィルタ / ループインデックス', () => {
  const STATE = `
<wcs-state>
  <script type="module">
export default { count: 0, name: "a", items: [{ label: "x" }] };
  </script>
</wcs-state>`;

  it('prop 側の既知 input フィルタには警告を出さない', () => {
    const html = `${STATE}\n<input data-wcs="value|int: count">`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('prop 側の未知 input フィルタに warning を出す', () => {
    const html = `${STATE}\n<input data-wcs="value|nosuch: name">`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('"nosuch"'))).toBe(true);
  });

  it('prop 側フィルタがあってもプロパティ名・パスは正しく検証される', () => {
    const html = `${STATE}\n<input data-wcs="value|int: missing">`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('"missing"'))).toBe(true);
  });

  it('for 内の $1 には警告を出さない', () => {
    const html = `${STATE}\n<template data-wcs="for: items"><span data-wcs="textContent: $1"></span></template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('for 外の $1 に warning を出す', () => {
    const html = `${STATE}\n<span data-wcs="textContent: $1"></span>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('ループインデックス');
  });
});

describe('validateBindings — 省略パス `.` の展開', () => {
  const STATE = `
<wcs-state>
  <script type="module">
export default { tags: ["a", "b"], rows: [{ name: "x" }] };
  </script>
</wcs-state>`;

  it('単独の `.` は `<forPath>.*` に展開して警告を出さない', () => {
    // ランタイム: state/src/structural/expandShorthandPaths.ts は `.` を
    // 末尾区切りなしの `tags.*` に展開する。
    const html = `${STATE}\n<template data-wcs="for: tags"><li data-wcs="textContent: ."></li></template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('`.name` は従来どおり `<forPath>.*.name` に展開する', () => {
    const html = `${STATE}\n<template data-wcs="for: rows"><li data-wcs="textContent: .name"></li></template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags).toHaveLength(0);
  });

  it('展開先が存在しない `.` の warning には末尾区切りなしの展開先を出す', () => {
    const html = `${STATE}\n<template data-wcs="for: missingList"><li data-wcs="textContent: ."></li></template>`;
    const diags = validateBindings(html, 'data-wcs');
    expect(diags.some(d => d.message.includes('（展開: missingList.*）'))).toBe(true);
  });
});

describe('構造ディレクティブの単独バインディング検査（error・ランタイムは raiseError で落ちる形）', () => {
  const structuralErrors = (html: string) =>
    validateBindings(html, 'data-wcs').filter(
      d => d.code === WcsDiagnosticCode.TemplateSyntax && d.message.includes('単独'),
    );

  const page = (attr: string) => `
<wcs-state json='{"items": [1], "cond": true, "label": "a"}'></wcs-state>
<template data-wcs="${attr}"><span></span></template>
`;

  it('for と他バインディングの併記を検出する（error・範囲は構造式）', () => {
    const html = page('for: items; textContent: label');
    const diags = structuralErrors(html);
    expect(diags).toHaveLength(1);
    expect(diags[0].severity).toBe('error');
    expect(html.slice(diags[0].start, diags[0].end)).toBe('for: items');
  });

  it('if / elseif / else の併記も検出する', () => {
    expect(structuralErrors(page('textContent: label; if: cond'))).toHaveLength(1);
    expect(structuralErrors(page('elseif: cond; textContent: label'))).toHaveLength(1);
    expect(structuralErrors(page('else:; textContent: label'))).toHaveLength(1);
  });

  it('構造ディレクティブが複数併記されたら各式に 1 診断ずつ出る', () => {
    expect(structuralErrors(page('if: cond; for: items'))).toHaveLength(2);
  });

  it('単独の構造ディレクティブ・非構造の複数併記・radio/checkbox は検出しない', () => {
    expect(structuralErrors(page('for: items'))).toHaveLength(0);
    expect(structuralErrors(page('textContent: label; class.active: cond'))).toHaveLength(0);
    // radio / checkbox は STRUCTURAL_BINDING_TYPE_SET 外（ランタイムも併記を許す）
    expect(structuralErrors(page('checkbox: items; onchange: label'))).toHaveLength(0);
  });

  it('修飾子付きの構造名（for#x）は検出しない — ランタイムは修飾子分離前の完全一致で構造判定するため通常 prop になる', () => {
    // parseBindTextsForElement("for#x: items; textContent: label") は throw しない
    // （bindingType: prop, prop）。lint が error にすると偽陽性で CI を落とす。
    expect(structuralErrors(page('for#x: items; textContent: label'))).toHaveLength(0);
    expect(structuralErrors(page('if#init: cond; textContent: label'))).toHaveLength(0);
  });

  it('末尾セミコロン（空要素）は複数扱いにしない（ランタイムの trim-filter と同じ数え方）', () => {
    expect(structuralErrors(page('for: items;'))).toHaveLength(0);
  });
});

describe('validateBindings — stateSchema（sidecar）が宣言された state（D6 / D12）', () => {
  const schema = {
    type: 'object',
    properties: {
      count: { type: 'number' },
      users: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } },
      meta: {},
      title: { type: 'string' },
    },
  };

  // src は解決しない（fileReader なし）= script 候補ゼロ。schema だけが契約。
  const html = `
<wcs-state src="./state.ts"></wcs-state>
<div data-wcs="textContent: count"></div>
<div data-wcs="textContent: coutn"></div>
<div data-wcs="textContent: meta.anything.deep"></div>
<template data-wcs="for: users">
  <span data-wcs="textContent: .name"></span>
  <span data-wcs="textContent: .nmae"></span>
</template>
<template data-wcs="for: title"></template>
`;

  it('未存在パスは wcs/path-nonexistent（error）。素の {} の下は unknown で沈黙。for 内の短縮パスは展開後で判定', () => {
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en', undefined, schema);
    const nonexistent = diags.filter(d => d.code === WcsDiagnosticCode.PathNonexistent);
    expect(nonexistent.map(d => html.slice(d.start, d.end))).toEqual(['coutn', '.nmae']);
    expect(nonexistent.every(d => d.severity === 'error')).toBe(true);
    expect(nonexistent[1].message).toContain('users.*.nmae');
    // schema 宣言 state では warning 版は出ない
    expect(diags.filter(d => d.code === WcsDiagnosticCode.BindingPathMissing)).toHaveLength(0);
    // meta.anything.deep（{} の下）と count / .name は沈黙
    expect(diags.some(d => html.slice(d.start, d.end) === 'meta.anything.deep')).toBe(false);
  });

  it('for: に非配列（schema で確定）は wcs/path-type-mismatch（error）', () => {
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en', undefined, schema);
    const mismatch = diags.filter(d => d.code === WcsDiagnosticCode.PathTypeMismatch);
    expect(mismatch).toHaveLength(1);
    expect(html.slice(mismatch[0].start, mismatch[0].end)).toBe('title');
    expect(mismatch[0].severity).toBe('error');
    expect(mismatch[0].message).toContain('string');
    // 従来の期待違反 code では二重報告しない
    expect(diags.filter(d => d.code === WcsDiagnosticCode.BindingTypeExpectation)).toHaveLength(0);
  });

  it('schema 無し（従来）: src が解決できなければ候補ゼロで沈黙、error 系は一切出ない', () => {
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en');
    expect(diags.filter(d => d.code === WcsDiagnosticCode.PathNonexistent)).toHaveLength(0);
    expect(diags.filter(d => d.code === WcsDiagnosticCode.PathTypeMismatch)).toHaveLength(0);
    expect(diags.filter(d => d.code === WcsDiagnosticCode.BindingPathMissing)).toHaveLength(0);
  });

  it('script 候補との union: メソッド / getter は schema に無くても存在扱い、typeHint は schema が勝つ', () => {
    const page = `
<wcs-state><script type="module">
export default { count: "0", get double() { return 1; }, inc() {} };
</script></wcs-state>
<div data-wcs="textContent: double"></div>
<button data-wcs="onclick: inc"></button>
<div data-wcs="class.on: count"></div>
`;
    const diags = validateBindings(page, 'data-wcs', 'wcs-state', 'en', undefined, schema);
    expect(diags.filter(d => d.code === WcsDiagnosticCode.PathNonexistent)).toHaveLength(0);
    // class.on は boolean 期待。script は "0"（string）だが schema は number → number で報告される
    const typeDiag = diags.find(d => d.code === WcsDiagnosticCode.BindingTypeExpectation);
    expect(typeDiag).toBeDefined();
    expect(typeDiag!.message).toContain('number');
  });

  it('schema はルートツリー全体で判定する（v2: 名前スコープは無い）', () => {
    
    const page = `
<wcs-state src="./a.ts"></wcs-state>
<div data-wcs="textContent: count"></div>
<div data-wcs="textContent: y"></div>
`;
    const diags = validateBindings(page, 'data-wcs', 'wcs-state', 'en', undefined, schema);
    const nonexistent = diags.filter(d => d.code === WcsDiagnosticCode.PathNonexistent);
    expect(nonexistent.map(d => page.slice(d.start, d.end))).toEqual(['y']);
  });

  it('$ 名前空間（ループ添字・command）は schema に載らないので従来規則のまま', () => {
    const page = `
<wcs-state src="./a.ts"></wcs-state>
<template data-wcs="for: users"><span data-wcs="textContent: $1"></span></template>
<wcs-x data-wcs="command.run: $command.go"></wcs-x>
`;
    const diags = validateBindings(page, 'data-wcs', 'wcs-state', 'en', undefined, schema);
    expect(diags.filter(d => d.code === WcsDiagnosticCode.PathNonexistent)).toHaveLength(0);
  });
});

// Fixed by review — 左辺 / 右辺を分ける `:` が素の indexOf のままだったため、
// 入力（左辺）フィルタの引数に `:` があると左辺が `value|defaults('` で切れ、
// 引数が消えて `wcs/filter-arity`（引数 0 個）を誤報していた。
//
// このブロックは state の dist に依存しない: `validateBindings` が dist から使うのは
// 式の区切り（`splitBindTexts`）だけで、`:` の分割は拡張内の `parseBindingExpression`
// （core/parser/quoteAware の indexOfOutsideQuotes）が担う。正本パーサ経由の
// `wcs/binding-syntax`（validateDocument 側）は `:` の引用符対応を含む dist の
// 再ビルドが要るので、ここでは断言しない。
describe('validateBindings — 引用符の中の `:` は左右の区切りではない（要件 B1）', () => {
  const page = (attr: string): string => `
<wcs-state>
  <script type="module">
export default { name: "a", items: ["x"] };
  </script>
</wcs-state>
<input data-wcs="${attr}">`;

  it('左辺（入力）フィルタの引数に `:` があっても filter-arity を誤報しないこと', () => {
    for (const attr of [
      "value|defaults('x'): name",     // `:` 無し — 元から通っていた対照
      "value|defaults(':'): name",
      "value|defaults('a:b'): name",
      "value|truncate(3,':'): name",
    ]) {
      expect(validateBindings(page(attr), 'data-wcs'), attr).toEqual([]);
    }
  });

  it('右辺（出力）フィルタの引数に `:` があっても診断を出さないこと', () => {
    expect(validateBindings(page("textContent: items|join(': ')"), 'data-wcs')).toEqual([]);
    expect(validateBindings(page("textContent: name|padStart(5,':')"), 'data-wcs')).toEqual([]);
  });

  it('本物の引数不足・未知フィルタは引き続き報告すること（黙らせていないことの対照）', () => {
    const arity = validateBindings(page('value|defaults(): name'), 'data-wcs');
    expect(arity.map(d => d.code)).toEqual([WcsDiagnosticCode.FilterArity]);
    const unknown = validateBindings(page("value|nope(':'): name"), 'data-wcs');
    expect(unknown.map(d => d.code)).toEqual([WcsDiagnosticCode.FilterUnknown]);
  });

  it('左辺の引数に `:` があってもプロパティ名とパスを取り違えないこと', () => {
    // 取り違えると property が `value|defaults('`、path が `'): typo` になり
    // binding-path-missing まで巻き添えで出る
    const diags = validateBindings(page("value|defaults(':'): typo"), 'data-wcs');
    expect(diags.map(d => d.code)).toEqual([WcsDiagnosticCode.BindingPathMissing]);
    expect(diags[0].message).toContain('"typo"');
  });
});

// Fixed by review（サイクル 2）— フィルタ引数を素の `split(',')` + `filter(a => a !== '')` で
// 切っていたため、(1) 引用符の中の `,` が区切りに数えられ（`join(', ')` は要件 B1 の代表例）、
// (2) 意図的な空引数が全部捨てられ（`defaults(,)`）、どちらも **error 重大度の
// `wcs/filter-arity`** を誤報していた。`validateBindings` は wcs-validate CLI にも載るので、
// 正しい式で CI が exit 1 になる形だった。
//
// このブロックも state の dist に依存しない（引数の分割は拡張内の quoteAware が担う）。
describe('validateBindings — フィルタ引数の区切り（要件 B1 / 空引数の位置）', () => {
  const page = (attr: string): string => `
<wcs-state>
  <script type="module">
export default { items: ["x"], label: "a" };
  </script>
</wcs-state>
<p data-wcs="${attr}"></p>`;

  it('引用符の中の `,` は引数の区切りではないこと', () => {
    for (const attr of [
      "textContent: items|join(', ')",   // 要件 B1 の代表例（README / state 側テストが固定）
      "textContent: items|join(',')",
      "textContent: items|join('a,b')",
      "textContent: label|defaults('a,b')",
    ]) {
      expect(validateBindings(page(attr), 'data-wcs'), attr).toEqual([]);
    }
  });

  it('落とすのは末尾の空引数だけで、先頭・中間の空引数は位置を保つこと', () => {
    // `defaults(,)` は引数 1 個（空文字列）— 0 個ではない
    expect(validateBindings(page('textContent: label|defaults(,)'), 'data-wcs')).toEqual([]);
    // `filter()` は 0 個のまま（この規則の目的）
    expect(validateBindings(page('textContent: label|defaults()'), 'data-wcs')
      .map(d => d.code)).toEqual([WcsDiagnosticCode.FilterArity]);
  });

  it('引数の終端は**最後の** `)`（正本と同値）— 引用符の中の `)` で引数が切れないこと', () => {
    // 誤報しない側
    expect(validateBindings(page("textContent: items|join('a)b')"), 'data-wcs')).toEqual([]);
    // 見落とさない側: 最初の `)` で切ると 2 個目の引数ごと消えて arity 超過を見逃す
    expect(validateBindings(page("textContent: items|join('a)b','x')"), 'data-wcs')
      .map(d => d.code)).toEqual([WcsDiagnosticCode.FilterArity]);
  });

  // 二方向で固定する（`join` は minArgs 0 なので「引数を失っても診断が変わらない」＝
  // 判別子にならない。サイクル 5 の変異テストで、引用符非対応へ全面リバートしても
  // 緑のままだったのがこの形だった）。
  it('引用符の中の `|` はフィルタの区切りではないこと（誤報しない側）', () => {
    // minArgs 1 のフィルタで、引数が消えたら必ず偽 filter-arity(error) になる形
    expect(validateBindings(page("textContent: label|defaults('|')"), 'data-wcs')).toEqual([]);
    expect(validateBindings(page("textContent: label|padStart(3,'|')"), 'data-wcs')).toEqual([]);
    expect(validateBindings(page("textContent: items|join('|')"), 'data-wcs')).toEqual([]);
  });

  it('引用符の中の `|` で引数を数え損ねないこと（見落とさない側）', () => {
    expect(validateBindings(page("textContent: items|join('|','x')"), 'data-wcs')
      .map(d => d.code)).toEqual([WcsDiagnosticCode.FilterArity]);
  });

  it('引用符の外の `|` では切れること', () => {
    // 引用符の中で括弧が閉じない形でも後続フィルタを見失わない（括弧深度を見ていた癖）
    expect(validateBindings(page("textContent: items|join('(')|nope"), 'data-wcs')
      .map(d => d.code)).toEqual([WcsDiagnosticCode.FilterUnknown]);
  });

  it('本物の引数超過・不足・未知フィルタは引き続き報告すること（過剰抑制していないことの対照）', () => {
    const tooMany = validateBindings(page("textContent: items|join('a','b')"), 'data-wcs');
    expect(tooMany.map(d => d.code)).toEqual([WcsDiagnosticCode.FilterArity]);
    expect(tooMany[0].message).toContain('2');
    const unknown = validateBindings(page("textContent: items|nope(', ')"), 'data-wcs');
    expect(unknown.map(d => d.code)).toEqual([WcsDiagnosticCode.FilterUnknown]);
  });

  it('数値の引数はランタイムと同じく引用符を外して読み、読めなければ error にすること', () => {
    // ランタイムの `numberOption` は引用符を外した文字列を `Number()` で読み、読めなければ #27 で
    // 初期化を失敗させる。`gt('5')` は読めるので通る
    const argType = (expr: string) => validateBindings(page(`textContent: ${expr}`), 'data-wcs')
      .filter(d => d.code === WcsDiagnosticCode.FilterArgType).map(d => d.severity);
    expect(argType('label|gt(5)')).toEqual([]);
    expect(argType("label|gt('5')")).toEqual([]);
    expect(argType('label|gt(1e3)')).toEqual([]);
    expect(argType('label|gt(abc)')).toEqual(['error']);
    expect(argType("label|gt('')")).toEqual(['error']);
  });

  it('文字列の引数に数値を渡すと warning のままにすること（ランタイムは文字列として通す）', () => {
    const argType = (expr: string) => validateBindings(page(`textContent: ${expr}`), 'data-wcs')
      .filter(d => d.code === WcsDiagnosticCode.FilterArgType).map(d => d.severity);
    expect(argType('label|join(1)')).toEqual(['warning']);
  });
});

// 4.10: date / time / datetime は 3 つ目に IANA のタイムゾーンを取る（0〜3 個 — city-library、
// 2026-10-29 の決定）。lint は個数を `@wcstack/state/manifest` の filterMeta から読む。正本は state の
// src（public/filterMeta.ts）だが、拡張が読むのは file:../state の**コミット済み dist** で、dist は
// リリースのビルドまで 4.9 の 0〜2 のまま。CI の wcs-validate job は state を src からビルドしてから
// このテストを走らせるので、そこでは 4.10 の個数で走る。手元では packages/state の `npm run build` の
// 後に走る（コミット済み dist のままなら 4.10 の個数の断言だけを飛ばす — リリースのビルドの後は常に走る）。
describe('validateBindings — 日付フィルタの 3 つ目のタイムゾーン（4.10）', () => {
  const page = (attr: string): string => `
<wcs-state>
  <script type="module">
export default { at: null };
  </script>
</wcs-state>
<p data-wcs="${attr}"></p>`;
  const arity = (expr: string) => validateBindings(page(`textContent: ${expr}`), 'data-wcs')
    .filter(d => d.code === WcsDiagnosticCode.FilterArity);
  const NAMES = ['date', 'time', 'datetime'] as const;
  /** the dist the lint reads has been built from this src */
  const built = NAMES.every(name => builtinFilterMeta[name].maxArgs === SOURCE_FILTER_META[name].maxArgs);

  it('正本（state の src）の date / time / datetime は 0〜3 個の文字列の引数を取ること', () => {
    for (const name of NAMES) {
      expect(SOURCE_FILTER_META[name], name).toMatchObject({ minArgs: 0, maxArgs: 3, argTypes: ['string', 'string', 'string'] });
    }
  });

  it('lint は manifest の上限で数え、先頭・中間の空の引数も位置として数えること（どちらの dist でも）', () => {
    for (const name of NAMES) {
      const max = builtinFilterMeta[name].maxArgs;
      // `date(,,Asia/Tokyo)` は 3 個（ランタイムも空の引数を既定として位置を保つ）
      expect(arity(`at|${name}(,,Asia/Tokyo)`).length, name).toBe(3 > max ? 1 : 0);
      const tooMany = arity(`at|${name}(ja-JP,full,Asia/Tokyo,x)`);
      expect(tooMany.length, name).toBe(1);
      expect(tooMany[0].message, name).toContain(`${max}`);
      expect(tooMany[0].message, name).toContain('4');
    }
  });

  it.runIf(built)('4.10 の dist では、ロケール・書式・タイムゾーンの 3 つを受け、4 つ目で filter-arity になること', () => {
    for (const name of NAMES) {
      for (const expr of [
        `at|${name}(ja-JP,full,Asia/Tokyo)`,
        `at|${name}(en-US,short,America/Los_Angeles)`,
        `at|${name}(,,Asia/Tokyo)`,
        `at|${name}(ja-JP,,Asia/Tokyo)`,
        `at|${name}(Asia/Tokyo)`,
      ]) {
        expect(validateBindings(page(`textContent: ${expr}`), 'data-wcs'), expr).toEqual([]);
      }
      expect(arity(`at|${name}(ja-JP,full,Asia/Tokyo,x)`)[0].message, name).toMatch(/\b3\b.*\b4\b/);
    }
  });
});

// Fixed by review（サイクル 5）— `findAllBindAttributes` が HTML 全体を素の正規表現で
// 走っていたため、マークアップでない場所（HTML コメントの中の説明文・`&lt;` でエスケープ
// されたテキスト・`<script>` 本体の文字列）まで実属性として拾い、正本パーサに通して
// 偽の `wcs/binding-syntax`(error) を出していた。リポジトリの examples が現に落ちる形。
describe('findAllBindAttributes — 開始タグの属性だけを拾う', () => {
  const HTML = [
    '<!-- prose: a <template data-wcs="nocolonhere"> inside a comment -->',
    '<p><code>&lt;template data-wcs="nocolonhere2"&gt;</code> escaped prose</p>',
    '<script>const tpl = 1;</script>',
    '<div data-wcs="textContent: name" title="a>b"></div>',
    "<input data-wcs='value: name'>",
  ].join('\n');

  it('コメントの中・エスケープ済みテキスト・script 本体は拾わないこと', () => {
    expect(findAllBindAttributes(HTML, 'data-wcs').map(a => a.value))
      .toEqual(['textContent: name', 'value: name']);
  });

  it('valueStart が原文の値を指すこと（オフセットが崩れていない）', () => {
    for (const attr of findAllBindAttributes(HTML, 'data-wcs')) {
      expect(HTML.slice(attr.valueStart, attr.valueStart + attr.value.length)).toBe(attr.value);
    }
  });

  it('属性値の中の `>` でタグを切らないこと（`title="a>b"` の後ろも読む）', () => {
    const html = `<div title="a>b" data-wcs="textContent: name"></div>`;
    expect(findAllBindAttributes(html, 'data-wcs').map(a => a.value)).toEqual(['textContent: name']);
  });

  it('属性名の部分一致を拾わないこと（`x-data-wcs=` は別の属性）', () => {
    const html = `<div x-data-wcs="nope" data-wcs="textContent: name"></div>`;
    expect(findAllBindAttributes(html, 'data-wcs').map(a => a.value)).toEqual(['textContent: name']);
  });

  it('診断も出ないこと（validateDocument 経由の対称性）', () => {
    // state の無いファイルなので、パスを検査していないことだけを最初の本物の束縛の上で言う（wcs/state-absent）
    const diags = validateDocument(HTML, { locale: 'en' });
    expect(diags.map((d) => [d.code, HTML.slice(d.start, d.end)])).toEqual([[WcsDiagnosticCode.StateAbsent, 'textContent: name']]);
  });
});

// Fixed by review（サイクル 4）— ボリュームの候補が接頭辞付きの子パスだけだったため、
// マウントパスそのものを指す `state: cart`（コンポーネントの根をマウントする正規の書き方）
// が wcs/binding-path-missing に誤報されていた。warning なので exit code には効かないが、
// AI 向けの「exit 0 になるまで直せ」という指示が無駄な書き換えを誘う。
describe('validateBindings — ボリューム（mount=）のマウントパス自身', () => {
  const page = (attr: string): string => `
<wcs-state>
  <script type="module">export default { a: 1 };</script>
</wcs-state>
<wcs-state mount="cart">
  <script type="module">export default { total: 0 };</script>
</wcs-state>
<user-card data-wcs="${attr}"></user-card>`;

  it('`state: cart` / `textContent: cart` を誤報しないこと', () => {
    expect(validateBindings(page('state: cart'), 'data-wcs')).toEqual([]);
    expect(validateBindings(page('textContent: cart'), 'data-wcs')).toEqual([]);
  });

  it('マウント配下の実在パスは従来どおり通り、存在しないパスは従来どおり報告すること（対照）', () => {
    expect(validateBindings(page('textContent: cart.total'), 'data-wcs')).toEqual([]);
    const missing = validateBindings(page('textContent: cart.doesNotExist'), 'data-wcs');
    expect(missing.map(d => d.code)).toEqual([WcsDiagnosticCode.BindingPathMissing]);
  });

  it('ネストしたマウント（deep.vol）では途中のセグメントも誤報しないこと', () => {
    const html = `
<wcs-state>
  <script type="module">export default { a: 1 };</script>
</wcs-state>
<wcs-state mount="deep.vol" json='{"c": 3}'></wcs-state>
<p data-wcs="textContent: deep"></p>
<p data-wcs="textContent: deep.vol"></p>
<p data-wcs="textContent: deep.vol.c"></p>`;
    expect(validateBindings(html, 'data-wcs')).toEqual([]);
  });
});

// 4.0 grafts a volume's methods as accessors under the mount path (`cart.add`, `this` chrooted at the mount path —
// @wcstack/state's src/scopes/volume.ts graft, scopes.test.ts's `onclick: i18n.toJa`). 3.x did not, so the candidates dropped
// them and `onclick: cart.add` was a false wcs/binding-path-missing
describe('validateBindings — ボリューム（mount=）のメソッド（4.0 は接ぎ木する）', () => {
  const ROOT = `<wcs-state><script type="module">export default { count: 0 };</script></wcs-state>`;

  it('中のスクリプトのボリュームのメソッドは、マウントパスの下のイベント束縛のハンドラとして存在すること', () => {
    const html = `${ROOT}
<wcs-state mount="cart"><script type="module">export default { total: 0, add() { this.total++; }, async save() {} };</script></wcs-state>
<button data-wcs="onclick: cart.add"></button>
<form data-wcs="onsubmit#prevent: cart.save"></form>
<button data-wcs="onclick: cart.ad"></button>`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en');
    expect(diags.map(d => [d.code, html.slice(d.start, d.end)])).toEqual([[WcsDiagnosticCode.BindingPathMissing, 'cart.ad']]);
  });

  it('メソッドだけのボリュームも読めたボリュームとして照合し、マウントパスを足すこと', () => {
    const html = `${ROOT}
<wcs-state mount="ui"><script type="module">export default { open() {} };</script></wcs-state>
<button data-wcs="onclick: ui.open; title: ui"></button>
<button data-wcs="onclick: ui.close"></button>`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en');
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['ui.close']);
  });

  it('読める src= のボリュームのメソッドも同じく存在すること', () => {
    const html = `${ROOT}
<wcs-state mount="cart" src="./cart.js"></wcs-state>
<button data-wcs="onclick: cart.add"></button>
<button data-wcs="onclick: cart.remove"></button>`;
    const reader = (path: string) => (path === './cart.js' ? 'export default { total: 0, add() { this.total++; } };' : undefined);
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en', reader);
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['cart.remove']);
  });
});

describe('validateBindings — 4.0 で外れたフィルタ名（3.x の旧名・substr）', () => {
  const page = (chain: string): string => `
<wcs-state>
  <script type="module">
export default { name: "a", count: 1 };
  </script>
</wcs-state>
<div data-wcs="textContent: ${chain}"></div>`;

  it('旧名は wcs/filter-unknown（ランタイムと同じ）で、正式名を案内する', () => {
    const html = page('name|uc; title: count|rep(1,2)');
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'ja');
    const unknown = diags.filter(d => d.code === WcsDiagnosticCode.FilterUnknown);
    expect(unknown.map(d => html.slice(d.start, d.end))).toEqual(['uc', 'rep']);
    expect(unknown.every(d => d.severity === 'error')).toBe(true);
    expect(unknown[0].message).toContain('4.0 で外れました');
    expect(unknown[0].message).toContain('"upper"');
    expect(unknown[1].message).toContain('"repeat"');
    // 旧名の wcs/name-alias（3.x の info）はもう出さない
    expect(diags.some(d => d.code === WcsDiagnosticCode.NameAlias)).toBe(false);
    // 未知のフィルタなので引数の検査はしない（正式名の検査に読み替えない）
    expect(diags.some(d => d.code === WcsDiagnosticCode.FilterArity)).toBe(false);
  });

  it('英語の文面も正式名を言う', () => {
    const diags = validateBindings(page('name|lc'), 'data-wcs', 'wcs-state', 'en');
    const unknown = diags.find(d => d.code === WcsDiagnosticCode.FilterUnknown)!;
    expect(unknown.message).toContain('removed in 4.0');
    expect(unknown.message).toContain('"lower"');
  });

  it('旧名を通るフィルタ鎖は型検査を中断する（正式名の型に読み替えない）', () => {
    const diags = validateBindings(page('count|uc'), 'data-wcs');
    expect(diags.filter(d => d.code === WcsDiagnosticCode.FilterInputType)).toHaveLength(0);
    const typed = validateBindings(page('count|upper'), 'data-wcs');
    expect(typed.some(d => d.code === WcsDiagnosticCode.FilterInputType)).toBe(true);
  });

  it('substr は slice(start, start + length) への書き換えを案内し、数値リテラルなら具体形も示す', () => {
    const html = page('name|substr(2,3)');
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en');
    const unknown = diags.find(d => d.code === WcsDiagnosticCode.FilterUnknown)!;
    expect(html.slice(unknown.start, unknown.end)).toBe('substr');
    expect(unknown.message).toContain('slice(start, start + length)');
    expect(unknown.message).toContain('(here: slice(2, 5))');
  });

  it('substr の start・length が負・数値でないときは一般形だけを案内する', () => {
    // 負の length は substr では空文字列。slice(2, -1) と案内すると意味が変わる
    for (const args of ['-3,2', '2,-3', '2, -1', 'a,2', '1', '1.5,2']) {
      const diags = validateBindings(page(`name|substr(${args})`), 'data-wcs', 'wcs-state', 'ja');
      const unknown = diags.find(d => d.code === WcsDiagnosticCode.FilterUnknown)!;
      expect(unknown.message).toContain('slice(start, start + length)');
      expect(unknown.message).not.toContain('ここでは');
    }
  });

  it('入力フィルタ（左辺）の旧名も同じに報告する', () => {
    const html = `
<wcs-state><script type="module">export default { name: "a" };</script></wcs-state>
<input data-wcs="value|uc: name">`;
    const unknown = validateBindings(html, 'data-wcs').filter(d => d.code === WcsDiagnosticCode.FilterUnknown);
    expect(unknown.map(d => html.slice(d.start, d.end))).toEqual(['uc']);
  });

  it('Object.prototype の名前（constructor）を旧名と取り違えない', () => {
    const diags = validateBindings(page('name|constructor'), 'data-wcs', 'wcs-state', 'en');
    expect(diags.find(d => d.code === WcsDiagnosticCode.FilterUnknown)!.message).toBe('Filter "constructor" is not a built-in filter');
  });
});

describe('validateBindings — 数値の添字のパス（4.0 は添字の数によらず追従する — #355・#383）', () => {
  const STATE = `
<wcs-state>
  <script type="module">
export default {
  users: [{ name: "A", done: false }],
  groups: [{ items: [{ v: 1 }], sel: [{ id: 1 }] }],
  sales: { 2024: { total: 10 } },
  get "users.*.label"() { return this["users.*.name"]; },
};
  </script>
</wcs-state>`;

  it('添字が 2 つ以上・`*` と混ざるパス・数値キーのオブジェクトも、警告せず存在を確かめる', () => {
    const html = `${STATE}
<div data-wcs="textContent: groups.0.items.0.v"></div>
<div data-wcs="textContent: users.0.label"></div>
<div data-wcs="textContent: sales.2024.total"></div>
<template data-wcs="for: groups">
  <span data-wcs="textContent: groups.*.sel.0.id"></span>
</template>
<template data-wcs="for: groups.0.items">
  <input data-wcs="value: .v">
</template>`;
    expect(validateBindings(html, 'data-wcs')).toEqual([]);
  });

  it('添字を * に読み替えても無いパス（打ち間違い）は wcs/binding-path-missing', () => {
    const html = `${STATE}
<div data-wcs="textContent: users.0.nmae"></div>
<div data-wcs="textContent: groups.0.items.1.w"></div>`;
    const diags = validateBindings(html, 'data-wcs');
    const missing = diags.filter(d => d.code === WcsDiagnosticCode.BindingPathMissing);
    expect(missing.map(d => html.slice(d.start, d.end))).toEqual(['users.0.nmae', 'groups.0.items.1.w']);
    // 3.x の「解決済みパス」の wcs/template-syntax は出さない
    expect(diags.some(d => d.code === WcsDiagnosticCode.TemplateSyntax)).toBe(false);
  });

  it('型は添字を * に読み替えた候補から引く（class.x: users.0.name は文字列 — wcs/binding-type-expectation）', () => {
    const html = `${STATE}
<div data-wcs="class.on: users.0.name; class.done: users.0.done"></div>`;
    const typed = validateBindings(html, 'data-wcs').filter(d => d.code === WcsDiagnosticCode.BindingTypeExpectation);
    expect(typed.map(d => html.slice(d.start, d.end))).toEqual(['users.0.name']);
  });

  it('stateSchema の state でも、添字を * に読み替えて打ち間違いを error にする（数値キーのオブジェクトは通す）', () => {
    const schema = {
      type: 'object',
      properties: {
        users: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } },
        sales: { type: 'object', properties: { '2024': { type: 'object', properties: { total: { type: 'number' } } } } },
      },
    };
    const html = `
<wcs-state src="./state.ts"></wcs-state>
<div data-wcs="textContent: users.0.name"></div>
<div data-wcs="textContent: users.1.nmae"></div>
<div data-wcs="textContent: sales.2024.total"></div>`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en', undefined, schema);
    expect(diags.filter(d => d.code === WcsDiagnosticCode.PathNonexistent).map(d => html.slice(d.start, d.end)))
      .toEqual(['users.1.nmae']);
  });

  // The 4.0 runtime reads a numeric segment under a parent that is not a list (an object keyed by number) as a plain
  // key (engine.ts's markupAccessor). With a schema it is read as `*` only where the parent is an array — before the
  // fix `sales.2024.totl` was looked up as `sales.*.totl`, fell to unknown on the object and stayed silent. Inputs from
  // main's (1.20.0) bindingValidator.test.ts
  describe('stateSchema 宣言時 — 配列でない親の数値キーは素のキー', () => {
    const schema = {
      type: 'object',
      properties: {
        items: { type: 'array', items: { type: 'object', properties: { v: { type: 'number' } } } },
        sales: { type: 'object', properties: { 2024: { type: 'object', properties: { total: { type: 'number' } } } } },
        stats: { type: 'array', items: { type: 'object', properties: {
          byYear: { type: 'object', properties: { 2024: { type: 'object', properties: { n: { type: 'number' } } } } },
        } } },
      },
    };
    const page = (path: string) => `
<wcs-state src="./state.ts"></wcs-state>
<p data-wcs="textContent: ${path}"></p>`;
    const schemaDiags = (path: string) => validateBindings(page(path), 'data-wcs', 'wcs-state', 'en', undefined, schema);

    it('数値の添字が 1 つのパス（items.0.v）と、数値キーのオブジェクト（sales.2024.total）は診断を出さない', () => {
      expect(schemaDiags('items.0.v')).toEqual([]);
      expect(schemaDiags('sales.2024.total')).toEqual([]);
      expect(schemaDiags('stats.0.byYear.2024.n')).toEqual([]);
    });

    it('行の下の未宣言メンバー（items.0.nmae）は wcs/path-nonexistent（error）', () => {
      expect(schemaDiags('items.0.nmae').map(d => [d.code, d.severity])).toEqual([[WcsDiagnosticCode.PathNonexistent, 'error']]);
    });

    it.each([
      // an undeclared numeric key
      ['sales.2025.total'],
      // a typo under a declared numeric key
      ['sales.2024.totl'],
      // a numeric key under a non-array parent below an array row (an index and a numeric key mixed)
      ['stats.0.byYear.2024.m'],
      ['stats.0.byYear.2025.n'],
    ])('配列でない親の下の %s は素のキーのまま引いて wcs/path-nonexistent', (path) => {
      expect(schemaDiags(path).map(d => [page(path).slice(d.start, d.end), d.code])).toEqual([[path, WcsDiagnosticCode.PathNonexistent]]);
    });
  });

  // A path with two or more indexes and the rows of a numeric `for` also read only the indexes on an array as `*`
  // (main's 1.20.0 inputs; 4.0 has no "plain path" wcs/template-syntax of 3.x)
  describe('stateSchema 宣言時 — 添字が 2 つ以上のパス', () => {
    const schema = {
      type: 'object',
      properties: {
        groups: { type: 'array', items: { type: 'object', properties: {
          items: { type: 'array', items: { type: 'object', properties: { v: { type: 'number' } } } },
        } } },
        nodes: { type: 'array', items: { $ref: '#/$defs/node' } },
      },
      $defs: {
        node: { type: 'object', properties: { value: { type: 'number' }, children: { type: 'array', items: { $ref: '#/$defs/node' } } } },
      },
    };
    const schemaDiags = (markup: string) => {
      const html = `\n<wcs-state src="./state.ts"></wcs-state>\n${markup}`;
      return validateBindings(html, 'data-wcs', 'wcs-state', 'en', undefined, schema)
        .map(d => [html.slice(d.start, d.end), d.code]);
    };

    it('数値の for の行の打ち間違い（for: groups.0.items の中の .nmae）は wcs/path-nonexistent、正しい .v は存在', () => {
      expect(schemaDiags('<template data-wcs="for: groups.0.items"><p data-wcs="textContent: .v"></p><p data-wcs="textContent: .nmae"></p></template>')).toEqual([
        ['.nmae', WcsDiagnosticCode.PathNonexistent],
      ]);
    });

    it.each([
      ['groups.0.items.0.nmae', [WcsDiagnosticCode.PathNonexistent]],
      ['groups.0.items.0.v', []],
      // a schema that recurses through $ref is followed too
      ['nodes.0.children.0.valu', [WcsDiagnosticCode.PathNonexistent]],
      ['nodes.0.children.0.value', []],
    ])('%s', (path, codes) => {
      expect(schemaDiags(`<p data-wcs="textContent: ${path}"></p>`).map(([, code]) => code)).toEqual(codes);
    });
  });
});

describe('validateBindings — 行の中の別のリストの *（4.0 の [wcs/wildcard-rank] #1403・F32）', () => {
  const STATE = `
<wcs-state>
  <script type="module">
export default {
  a: [{ x: 1 }],
  b: [{ y: 2 }],
  groups: [{ items: [{ v: 1 }] }],
};
  </script>
</wcs-state>`;

  it('for: a の行の中の b.*.y は、その段の for のリストと食い違うので warning', () => {
    const html = `${STATE}
<template data-wcs="for: a">
  <span data-wcs="textContent: b.*.y"></span>
  <span data-wcs="textContent: a.*.x"></span>
</template>`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en');
    const rank = diags.filter(d => d.code === WcsDiagnosticCode.WildcardRank);
    expect(rank.map(d => html.slice(d.start, d.end))).toEqual(['b.*.y']);
    expect(rank[0].severity).toBe('warning');
    expect(rank[0].message).toContain('ranges over the rows of "b"');
    expect(rank[0].message).toContain('renders "a"');
    expect(rank[0].message).toContain('$resolve(path, indexes)');
  });

  it('入れ子の for は段ごとに比べる（相対 for・数値の添字のリストを含む）', () => {
    const html = `${STATE}
<template data-wcs="for: groups">
  <template data-wcs="for: .items">
    <span data-wcs="textContent: groups.*.items.*.v"></span>
    <span data-wcs="textContent: a.*.items.*.v"></span>
  </template>
</template>
<template data-wcs="for: groups.0.items">
  <span data-wcs="textContent: groups.0.items.*.v"></span>
</template>`;
    const rank = validateBindings(html, 'data-wcs').filter(d => d.code === WcsDiagnosticCode.WildcardRank);
    expect(rank.map(d => html.slice(d.start, d.end))).toEqual(['a.*.items.*.v']);
  });

  it('for: の右辺も、囲む for の段と比べる（行の中の for: b.*.items）', () => {
    const html = `${STATE}
<template data-wcs="for: a">
  <template data-wcs="for: b.*.items"></template>
</template>`;
    const rank = validateBindings(html, 'data-wcs').filter(d => d.code === WcsDiagnosticCode.WildcardRank);
    expect(rank.map(d => html.slice(d.start, d.end))).toEqual(['b.*.items']);
  });

  it('段数が足りない形は従来どおり段数の warning だけ（二重に報告しない）', () => {
    const html = `${STATE}
<template data-wcs="for: a">
  <span data-wcs="textContent: b.*.items.*.v"></span>
</template>`;
    const rank = validateBindings(html, 'data-wcs', 'wcs-state', 'en').filter(d => d.code === WcsDiagnosticCode.WildcardRank);
    expect(rank).toHaveLength(1);
    expect(rank[0].message).toContain('needs 2 enclosing loop level(s)');
  });
});

describe('validateBindings — for / if テンプレートの中の outerHTML: / outerText:（4.0 の #203）', () => {
  it('for / if / else の中は error、テンプレートの外と、構造でないテンプレートの中は通す', () => {
    const html = `
<wcs-state><script type="module">export default { items: [], ok: true, h: "" };</script></wcs-state>
<div data-wcs="outerHTML: h"></div>
<template data-wcs="for: items"><div data-wcs="outerHTML: h"></div></template>
<template data-wcs="if: ok"><p><span data-wcs=".outerText: h"></span></p></template>
<template data-wcs="else:"><b data-wcs="outerHTML#ro: h"></b></template>
<template><i data-wcs="outerHTML: h"></i></template>`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['outerHTML', '.outerText', 'outerHTML']);
    expect(diags.every(d => d.severity === 'error')).toBe(true);
    expect(diags[0].message).toContain('"outerHTML:" replaces its element');
    expect(diags[1].message).toContain('"outerText:"');
  });

  it('行の中でも、ランタイムが読まない場所（構造でない <template> の中・textContent / innerHTML を束縛した要素の子孫）は通す', () => {
    const html = `
<wcs-state><script type="module">export default { items: [], h: "" };</script></wcs-state>
<template data-wcs="for: items">
  <template><div data-wcs="outerHTML: h"></div></template>
  <div data-wcs="textContent: h"><i data-wcs="outerHTML: h"></i></div>
  <div data-wcs="innerHTML: h"><p><b data-wcs="outerText: h"></b></p></div>
  <section><u data-wcs="outerHTML: h"></u></section>
</template>`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(diags).toHaveLength(1);
    expect(html.slice(html.lastIndexOf('<', diags[0].start), diags[0].start)).toBe('<u data-wcs="');
  });

  it('要素自身が終了タグの省略で前の <p> / <option> を閉じる形も報告する', () => {
    const p = `<template data-wcs="for: a"><p data-wcs="textContent: n">t<div data-wcs="outerHTML: h"></div></template>`;
    const option = `<template data-wcs="for: a"><select><option data-wcs="textContent: n">a<option data-wcs="outerHTML: h"></select></template>`;
    for (const html of [p, option]) {
      const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
      expect(diags.map(d => html.slice(d.start, d.end)), html).toEqual(['outerHTML']);
      expect(diags[0].severity).toBe('error');
    }
  });

  it('validateDocument（CLI と同じ入口）でも同じ code と範囲になる', () => {
    const html = `<template data-wcs="for: items"><div data-wcs="outerHTML: h"></div></template>`;
    const diags = validateDocument(html, { locale: 'en' }).filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['outerHTML']);
  });
});

describe('validateBindings — 修飾子 #direct（4.0）と #delegate（5.0）', () => {
  it('イベント束縛（on*:）の #direct は通し、それ以外は「無視される」warning', () => {
    const html = `
<wcs-state><script type="module">export default { v: "", save() {} };</script></wcs-state>
<button data-wcs="onclick#direct: save; onsubmit#prevent,direct: save"></button>
<input data-wcs="value#ro, direct: v">
<input data-wcs=".onclick#direct: v">`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['direct', 'direct']);
    expect(diags.every(d => d.severity === 'warning')).toBe(true);
    expect(diags[0].message).toContain('The #direct modifier applies only to event bindings');
    expect(diags[0].message).toContain('"value"');
  });

  it('イベント束縛（on*:）の #delegate は通し、それ以外は「無視される」warning（#direct と並べて書いても別々に）', () => {
    const html = `
<wcs-state><script type="module">export default { v: "", save() {} };</script></wcs-state>
<button data-wcs="onclick#delegate: save; onsubmit#prevent,delegate: save"></button>
<input data-wcs="value#delegate: v">
<input data-wcs="checked#direct,delegate: v">`;
    const diags = validateBindings(html, 'data-wcs', 'wcs-state', 'en').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['delegate', 'direct', 'delegate']);
    expect(diags.every(d => d.severity === 'warning')).toBe(true);
    expect(diags[0].message).toContain('The #delegate modifier applies only to event bindings');
    expect(diags[0].message).toContain('"value"');
    const [ja] = validateBindings(html, 'data-wcs', 'wcs-state', 'ja').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(ja.message).toContain('修飾子 #delegate はイベント束縛（on*:）だけに効きます');
  });

  it('eventToken.* の #direct も無視されるので warning', () => {
    const html = `
<wcs-state><script type="module">export default { $eventTokens: ["t"] };</script></wcs-state>
<x-el data-wcs="eventToken.value#direct: t"></x-el>`;
    const diags = validateBindings(html, 'data-wcs').filter(d => d.code === WcsDiagnosticCode.TemplateSyntax);
    expect(diags.map(d => html.slice(d.start, d.end))).toEqual(['direct']);
  });
});
