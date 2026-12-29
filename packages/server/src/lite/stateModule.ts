// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/stateModule.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

import { Buffer } from 'node:buffer';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';
import { parse, type Node } from 'acorn';
import { recent } from './recent';

/**
 * 状態のモジュールを、import せずに評価する（#876）。
 *
 * ランタイム（Node・Bun・Deno）は、import したモジュールを URL ごとにプロセスの終わりまで持ち、外す方法が無い。
 * 状態のモジュールを描画ごとに別の URL で import すると、描画のたびに 1 つ残る — コードだけでなく、
 * `export default` のオブジェクトと、描画がそこへ書いた値（取得した利用者のデータ）も。1 度だけ import して写しを
 * 渡すのも正しくない: モジュールの評価時に決まる値（`path: location.pathname`・`id: crypto.randomUUID()`）と
 * トップレベルの変数が、最初のリクエストのものになる。
 *
 * そこで、モジュールの本文を 1 つの関数に書き換えて 1 度だけコンパイルし、描画ごとに呼ぶ。評価は描画ごとに新しく、
 * 終われば回収される。モジュールが import するものは、これまでどおりプロセスで 1 つ（相対の指定は、描画の番号の
 * 付かない URL に解決されていた）。
 *
 * 書き換えられないもの（構文解析できない、`default` を輸出しない、`import.meta` の下の 3 つ以外を使う）は
 * null を返し、呼び出し側が import する。黙って違う意味で動かすより、残るほうを選ぶ。
 */
export interface StateModule {
  /** モジュールを評価し、`export default` の値（無ければ `{}`）を返す。`location` は、本文がその名前で読むもの（無ければグローバル） */
  evaluate(location?: object): Promise<Record<string, any>>;
}

type Namespace = Record<string, unknown>;
type Import = (specifier: unknown, options?: ImportCallOptions) => Promise<Namespace>;
/** 構文木のノード。種類ごとの子は名前で読む */
type Any = Node & Record<string, any>;

/** モジュールの本文が使う名前。`start` は本文の中の位置 */
export interface Used {
  name: string;
  start: number;
  /** 変数として読む（`globalThis.` のメンバーではない） */
  variable?: true;
}
/** 動かす前に、本文から分かること */
export interface ModuleReading {
  /** モジュールの外の名前（宣言も import もされていないもの）と、`globalThis.` のメンバー、`this.$…` などのメンバー名・キー */
  globals: Used[];
  members: Used[];
  /** `$behavior` が `{ enableMustache: true | false }` と書いてあれば、その値。ほかの書き方は `members` に入る */
  mustache: boolean | null;
  /** import するもの（文字列で書いた `import()` も） */
  specifiers: string[];
  /** 構文の誤り */
  error: SyntaxError | null;
}

/** モジュールが静的に import するもの。`names` は、無ければリンクに失敗する名前 */
interface Requested { specifier: string; options: ImportCallOptions | undefined; names: string[] }
/** import した名前が指すもの: `requested` の番号と、輸出の名前（null は名前空間そのもの） */
interface Imported { from: number; name: string | null }
interface Rewritten { code: string; requested: Requested[]; scope: string }

const META = new Set(['url', 'filename', 'dirname']);

/** パターンが宣言する名前 */
function declare(pattern: Any | null, into: Set<string>): void {
  switch (pattern?.type) {
    case 'Identifier': into.add(pattern.name); break;
    case 'ObjectPattern': for (const p of pattern.properties) declare(p.type === 'RestElement' ? p.argument : p.value, into); break;
    case 'ArrayPattern': for (const e of pattern.elements) declare(e, into); break;
    case 'AssignmentPattern': declare(pattern.left, into); break;
    case 'RestElement': declare(pattern.argument, into); break;
  }
}

/** 文の並びが、そのブロックに宣言する名前（`var` は関数のもの: {@link declareVars}） */
function declareLexical(statements: Any[], into: Set<string>): void {
  for (const s of statements) {
    if (s.type === 'VariableDeclaration') {
      if (s.kind !== 'var') for (const d of s.declarations) declare(d.id, into);
    } else if (s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') {
      // （`export default function () {}` に名前は無い）
      if (s.id) into.add(s.id.name);
    }
  }
}

function children(node: Any): Any[] {
  const out: Any[] = [];
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) out.push(...value.filter((v) => typeof v?.type === 'string'));
    else if (typeof value?.type === 'string') out.push(value);
  }
  return out;
}

const isFunction = (node: Any): boolean => /Function/.test(node.type);

/** `var` の名前。内側の関数とクラスの static ブロックへは入らない */
function declareVars(node: Any, into: Set<string>): void {
  if (node.type === 'VariableDeclaration' && node.kind === 'var') for (const d of node.declarations) declare(d.id, into);
  for (const child of children(node)) if (!isFunction(child) && child.type !== 'StaticBlock') declareVars(child, into);
}

/** `$behavior: { enableMustache: false }` の値。値がそこに書いていないもの（変数など）は null */
function mustacheOf({ key, value, computed }: Any): boolean | null {
  if (computed || (key.name ?? key.value) !== '$behavior' || value.type !== 'ObjectExpression') return null;
  const [option, ...rest]: Any[] = value.properties;
  if (option === undefined) return true;
  const known = rest.length === 0 && option.type === 'Property' && !option.computed && (option.key.name ?? option.key.value) === 'enableMustache';
  return known && typeof option.value.value === 'boolean' ? option.value.value : null;
}

/**
 * モジュールの本文を、関数の本文に書き換える。行の番号は変えない。書き換えられなければ null。
 *
 * - `import` は消し、名前の参照を名前空間の読み取りにする。値を写さないのは、import した名前が輸出側の今の値を
 *   読む（live binding）から。隠している宣言（引数・内側の `const`）のある所では書き換えない。
 * - `export` は外す。`export default` は受け皿への代入に。
 * - `import()` と `import.meta` は、このモジュールのファイルのものに。
 */
function rewrite(source: string, reading: ModuleReading): Rewritten | null {
  let program: Any;
  try {
    program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }) as Any;
  } catch (error) {
    reading.error = error as SyntaxError;
    return null;
  }
  // モジュールの一番上で宣言した名前
  const own = new Set<string>();
  declareLexical((program.body as Any[]).map((node) => node.declaration ?? node), own);
  declareVars(program, own);
  // 本文のどこにも無い名前を 1 つだけ足す
  let scope = '$wcs';
  while (source.includes(scope)) scope += '$';

  const edits: { start: number; end: number; text: string }[] = [];
  const replace = (start: number, end: number, text: string): void => { edits.push({ start, end, text }); };
  /** 消した所の改行は残す（エラーの行の番号） */
  const lines = (start: number, end: number): string => source.slice(start, end).replace(/[^\r\n\u2028\u2029]+/g, '');
  /** 文を消す。前後の文は `;` が無くても文が区切っていたので、`;` を残す */
  const remove = (node: Any): void => replace(node.start, node.end, `;${lines(node.start, node.end)}`);

  const requested: Requested[] = [];
  const imported = new Map<string, Imported>();
  const nameOf = (n: Any): string => n.type === 'Literal' ? n.value : n.name;
  const request = (node: Any, names: string[]): number => {
    const attributes: Any[] = node.attributes ?? [];
    const options = attributes.length === 0 ? undefined : { with: Object.fromEntries(attributes.map((a) => [nameOf(a.key), a.value.value])) };
    reading.specifiers.push(node.source.value);
    return requested.push({ specifier: node.source.value, options, names }) - 1;
  };
  const read = ({ from, name }: Imported): string => `${scope}.modules[${from}]${name === null ? '' : `[${JSON.stringify(name)}]`}`;

  let supported = true;
  /** `export default` の値: 本文の最後に読むもの（`export { x as default }` など） */
  let exported: string | null = null;
  let hasDefault = false;

  for (const node of program.body as Any[]) {
    if (node.type !== 'ImportDeclaration') continue;
    const names = node.specifiers.map((s: Any) => s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportSpecifier' ? nameOf(s.imported) : null);
    const from = request(node, names.filter((n: string | null) => n !== null));
    node.specifiers.forEach((s: Any, i: number) => imported.set(s.local.name, { from, name: names[i] }));
  }

  const refer = (node: Any, shadowed: ReadonlySet<string>): Imported | undefined => {
    if (shadowed.has(node.name)) return undefined;
    const ref = imported.get(node.name);
    if (ref === undefined && !own.has(node.name)) reading.globals.push({ name: node.name, start: node.start, variable: true });
    return ref;
  };
  /** メンバーとキーの名前。`globalThis.document` は `document` と同じもの */
  const name = (key: Any, computed: boolean, object?: Any): void => {
    const text: unknown = key.type === 'Literal' ? key.value : computed ? undefined : key.name;
    if (typeof text !== 'string') return;
    (object?.type === 'Identifier' && object.name === 'globalThis' ? reading.globals : reading.members).push({ name: text, start: key.start });
  };
  const widen = (shadowed: ReadonlySet<string>, add: (into: Set<string>) => void): ReadonlySet<string> => {
    const names = new Set<string>();
    add(names);
    return names.size === 0 ? shadowed : new Set([...shadowed, ...names]);
  };

  function walkFunction(node: Any, shadowed: ReadonlySet<string>): void {
    const inner = widen(shadowed, (names) => {
      if (node.type === 'FunctionExpression' && node.id) names.add(node.id.name);
      for (const p of node.params) declare(p, names);
    });
    for (const p of node.params) walk(p, inner);
    if (node.body.type !== 'BlockStatement') walk(node.body, inner);
    else walkAll(node.body.body, widen(inner, (names) => { declareVars(node.body, names); declareLexical(node.body.body, names); }));
  }

  function walkAll(nodes: (Any | null)[], shadowed: ReadonlySet<string>): void {
    for (const node of nodes) if (node) walk(node, shadowed);
  }

  function walk(node: Any, shadowed: ReadonlySet<string>): void {
    if (isFunction(node)) return walkFunction(node, shadowed);
    switch (node.type) {
      case 'Identifier': {
        const ref = refer(node, shadowed);
        if (ref) replace(node.start, node.end, read(ref));
        return;
      }
      case 'CallExpression':
      case 'TaggedTemplateExpression': {
        const callee: Any = node.callee ?? node.tag;
        const ref = callee.type === 'Identifier' ? refer(callee, shadowed) : undefined;
        // 名前空間のメンバーとして呼ぶと `this` が名前空間になる。`(0, f)()` にしないのは、`;` の無い前の行と
        // つながって、その呼び出しになるから
        if (ref) replace(callee.start, callee.end, `${scope}.get(${ref.from}, ${JSON.stringify(ref.name)})`);
        else walk(callee, shadowed);
        walkAll(node.arguments ?? [node.quasi], shadowed);
        return;
      }
      case 'MemberExpression':
        walk(node.object, shadowed);
        name(node.property, node.computed, node.object);
        if (node.computed) walk(node.property, shadowed);
        return;
      case 'Property': {
        const mustache = reading.mustache === null ? mustacheOf(node) : null;
        if (mustache !== null) {
          reading.mustache = mustache;
          return;
        }
        name(node.key, node.computed);
        if (node.computed) walk(node.key, shadowed);
        if (node.shorthand) {
          // `{ a }` は `{ a: … }` に
          const id: Any = node.value.type === 'AssignmentPattern' ? node.value.left : node.value;
          const ref = refer(id, shadowed);
          if (ref) replace(id.start, id.end, `${id.name}: ${read(ref)}`);
          if (id !== node.value) walk(node.value.right, shadowed);
          return;
        }
        walk(node.value, shadowed);
        return;
      }
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (node.computed) walk(node.key, shadowed);
        if (node.value) walk(node.value, shadowed);
        return;
      case 'ClassDeclaration':
      case 'ClassExpression': {
        const inner = widen(shadowed, (names) => { if (node.id) names.add(node.id.name); });
        if (node.superClass) walk(node.superClass, inner);
        walk(node.body, inner);
        return;
      }
      case 'BlockStatement':
        return walkAll(node.body, widen(shadowed, (names) => declareLexical(node.body, names)));
      case 'StaticBlock':
        return walkAll(node.body, widen(shadowed, (names) => { for (const s of node.body) declareVars(s, names); declareLexical(node.body, names); }));
      case 'SwitchStatement':
        walk(node.discriminant, shadowed);
        return walkAll(node.cases, widen(shadowed, (names) => { for (const c of node.cases) declareLexical(c.consequent, names); }));
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement':
        return walkAll(children(node), widen(shadowed, (names) => { const head = node.init ?? node.left; if (head) declareLexical([head], names); }));
      case 'CatchClause': {
        const inner = widen(shadowed, (names) => declare(node.param, names));
        return walkAll(children(node), inner);
      }
      case 'LabeledStatement':
        return walk(node.body, shadowed);
      case 'BreakStatement':
      case 'ContinueStatement':
        return;
      case 'ImportExpression':
        if (typeof (node.source as Any).value === 'string') reading.specifiers.push((node.source as Any).value);
        replace(node.start, node.start + 'import'.length, `${scope}.import`);
        return walkAll(children(node), shadowed);
      case 'MetaProperty':
        // new.target はそのまま。import.meta は、上の MemberExpression から来たものだけ（下で見る）
        if (node.meta.name === 'import') replace(node.start, node.end, `${scope}.meta`);
        return;
      default:
        return walkAll(children(node), shadowed);
    }
  }

  const none: ReadonlySet<string> = new Set();
  for (const node of program.body as Any[]) {
    switch (node.type) {
      case 'ImportDeclaration':
        remove(node);
        break;
      case 'ExportAllDeclaration':
        request(node, []);
        remove(node);
        break;
      case 'ExportNamedDeclaration':
        if (node.declaration) {
          replace(node.start, node.declaration.start, lines(node.start, node.declaration.start));
          walk(node.declaration, none);
          break;
        }
        {
          const from = node.source ? request(node, node.specifiers.map((s: Any) => nameOf(s.local))) : null;
          for (const s of node.specifiers as Any[]) {
            if (nameOf(s.exported) !== 'default') continue;
            hasDefault = true;
            const ref = from === null ? imported.get(s.local.name) : { from, name: nameOf(s.local) };
            exported = ref ? read(ref) : s.local.name;
          }
        }
        remove(node);
        break;
      case 'ExportDefaultDeclaration': {
        hasDefault = true;
        const value: Any = node.declaration;
        if (/Declaration$/.test(value.type) && value.id) {
          replace(node.start, value.start, lines(node.start, value.start));
          exported = value.id.name;
        } else {
          // 前の文に `;` が無くても、つながらないように
          replace(node.start, value.start, `;${scope}.default = ${lines(node.start, value.start)}`);
          if (/Declaration$/.test(value.type)) replace(value.end, value.end, ';');
        }
        walk(value, none);
        break;
      }
      default:
        walk(node, none);
    }
  }

  // import.meta の、ランタイムごとに違うもの（resolve・main・env・dir など）は作らない
  (function checkMeta(node: Any): void {
    for (const child of children(node)) {
      if (child.type === 'MetaProperty' && child.meta.name === 'import' && !(node.type === 'MemberExpression' && !node.computed && META.has(node.property.name))) supported = false;
      checkMeta(child);
    }
  })(program);

  if (!supported || !hasDefault) return null;

  // 同じ所から始まる編集は、挿し込みが先
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let code = '';
  let at = 0;
  for (const { start, end, text } of edits) {
    code += source.slice(at, start) + text;
    at = end;
  }
  code += source.slice(at);
  // 最後の行が `//` の注釈でも、続きは次の行から
  if (exported !== null) code += `\n;${scope}.default = ${exported};`;
  return { code, requested, scope };
}

/** 相対か、絶対パスか、URL（`node:`・`npm:` も）の指定 */
const LOCATED = /^(?:\.{0,2}\/|[a-z][a-z\d+.-]*:)/i;

const load = (specifier: string, options?: ImportCallOptions): Promise<Namespace> =>
  options === undefined ? import(/* @vite-ignore */ specifier) : import(/* @vite-ignore */ specifier, options);

/**
 * `file` のモジュールの `import()`。パッケージの名前と `#…` は、そのファイルから探さないと別のものになるので、
 * ファイル名を付けてコンパイルした `import()` に任せる。ほかは自分で解決する — Node（22 で確かめた）は、その形の
 * `import()` を最初に使ったとき ExperimentalWarning を 1 回出すので。
 */
function importFrom(file: URL): Import {
  let native: Import | undefined;
  return async (specifier, options) => {
    const name = String(specifier);
    if (LOCATED.test(name)) return load(new URL(name, file).href, options);
    native ??= vm.compileFunction('return import(specifier, options)', ['specifier', 'options'], {
      filename: fileURLToPath(file),
      importModuleDynamically: vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER,
    }) as Import;
    return native(name, options);
  };
}

let dataImport: Promise<Import> | undefined;
/** inline のモジュールの `import()`: これまでと同じく、data: URL のモジュールから import する */
const importFromData: Import = async (specifier, options) => {
  dataImport ??= load(dataUrl('export default (specifier, options) => import(specifier, options);')).then((m) => m.default as Import);
  return (await dataImport)(String(specifier), options);
};

const dataUrl = (source: string): string => 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64');

function compile(source: string, file: URL | null, rewritten: Rewritten): StateModule | null {
  const { code, requested, scope } = rewritten;
  type Run = (scope: object, location?: object) => Promise<void>;
  const body = `"use strict"; return (async () => { ${code}\n})();`;
  // inline の本文は間接の eval で。vm.compileFunction がコンパイルしたものは、関数が要らなくなっても V8 が本文の約 3 倍を
  // 持ち続け（ヒープの上限が近づくまで）、inline の本文はリクエストごとに違うことがある（テンプレートが値を埋める）— #901。
  // Function も持ち続けないが、本文の前に 2 行を足すので、スタックの行がずれる。eval は書いた行のまま。
  // ファイルは、スタックがファイルの名前を言うように vm.compileFunction で（本文はファイルが変わるまで同じ）
  const build = (...names: string[]): Run =>
    (file ? vm.compileFunction(body, names, { filename: fileURLToPath(file) }) : (0, eval)(`(function (${names}) { ${body} })`)) as Run;
  let run: Run;
  try {
    run = build(scope);
  } catch {
    return null;
  }
  /** `location` を渡すときのもの。渡さないとき（happy-dom で描くとき）は、引数がグローバルを隠さないように分ける */
  let located: Run | undefined;
  const importModule = file ? importFrom(file) : importFromData;

  async function link(): Promise<Namespace[]> {
    const modules: Namespace[] = [];
    // 1 つずつ: 評価の順は、書かれた順
    for (const { specifier, options, names } of requested) {
      const module = await importModule(specifier, options);
      for (const name of names) {
        if (!(name in module)) throw new SyntaxError(`The requested module '${specifier}' does not provide an export named '${name}'`);
      }
      modules.push(module);
    }
    return modules;
  }

  let linked: Promise<Namespace[]> | undefined;
  return {
    async evaluate(location) {
      linked ??= link();
      let modules: Namespace[];
      try {
        modules = await linked;
      } catch (error) {
        // 次の描画は、もう一度試す
        linked = undefined;
        throw error;
      }
      const held: { default?: Record<string, any> } = {};
      await (location === undefined ? run : located ??= build(scope, 'location'))(Object.assign(held, {
        modules,
        get: (from: number, name: string | null) => name === null ? modules[from] : modules[from][name],
        import: importModule,
        meta: file
          ? { url: file.href, filename: fileURLToPath(file), dirname: dirname(fileURLToPath(file)) }
          : { get url() { return dataUrl(source); } },
      }), location);
      return held.default ?? {};
    },
  };
}

/** 状態のモジュールの本文から分かることと、評価の仕方（書き換えられないものは null: 呼び出し側が import する） */
export interface ReadModule {
  reading: ModuleReading;
  module: StateModule | null;
}

const kept = recent<ReadModule>();

/** `file` は読んだファイル。null は inline の本文 */
export function readStateModule(source: string, file: URL | null): ReadModule {
  return kept(`${file?.href ?? ''}\n${source}`, () => {
    const reading: ModuleReading = { globals: [], members: [], mustache: null, specifiers: [], error: null };
    const rewritten = rewrite(source, reading);
    return { reading, module: rewritten && compile(source, file, rewritten) };
  });
}
