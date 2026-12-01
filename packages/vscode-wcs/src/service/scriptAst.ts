/**
 * scriptAst.ts
 *
 * getter 本体を AST（acorn）で読み、`this` を通した state パスの**読み取り**を集める。
 * `@wcstack/state` の「依存追跡の境界」規則 1（追跡されるのは `this` を通したパスの
 * 読み取りだけ・`this.form.name` は `form` しか追跡しない）を静的に機械化する部品で、
 * `wcs/getter-cycle` と `wcs/getter-untracked-read` が消費する。
 *
 * 設計（docs/getter-dependency-ast-impl-plan.md D1〜D4）:
 *   - パーサは acorn。`typescript` は esbuild で external なので validator core からは
 *     import できない（`@wcstack/lint` の cli.cjs が実行時に落ちる）。
 *   - 解析単位は callable 本体 1 個。位置決めは stateAnalyzer の正規表現に任せ、本体を
 *     `(async function* () {` … `})` で包んでパースする。`await` / `yield` / `for await` を
 *     全部受ける超集合で、壊れた getter 1 本が他の getter の診断を巻き込まない。
 *   - パース失敗は `null`（断定できないときは黙る）。例外はこの関数の外に出さない。
 *   - 静的に集まる読み取りは runtime が登録する依存の**超集合**（分岐で実行されない
 *     読み取りも拾う）。超集合で安全な規則だけがこれを使う。
 *
 * スコープ（関数境界で「`this` が state か」と「有効なエイリアス集合」を別々に持つ）:
 *   - 通常の `function` / class の中では `this` は state ではない。だが外側で
 *     `const self = this` と束縛した名前はクロージャ越しに state を指し続けるので、
 *     エイリアスは関数境界を越えて生きる。アロー関数は `this` も透過する。
 *   - エイリアスは関数スコープ単位で決める: その名前の束縛が**すべて** `= this`（または
 *     既存エイリアス）で、引数・非 this 初期化・再代入・関数宣言名・catch 引数として
 *     束縛されていないときだけ有効。`self => self.a` の引数 `self` は外側の
 *     `const self = this` を影にする。曖昧なら「エイリアスではない」に倒す（黙る側）。
 *   - ブロックスコープは見ない（関数単位の超集合。影は強めに効き、黙る側に倒れる）。
 *
 * 収集規則の対応表は計画書 §1。要点:
 *   - `this.a` / `this["a.b"]` / `this?.a` / 式なしテンプレートリテラル添字 → path
 *   - `this.$getAll("p")` / `this.$resolve("p")` / `this.$dependOn("p")`（旧名 `this.$trackDependency("p")`）
 *     → path（文字列リテラルのみ）
 *   - `const { a } = this` / `const self = this; self.a` → path
 *   - `this.form.name` → path は `form`、chain は `["form", "name"]`（untracked-read の材料）
 *   - `this.a += 1` / `this.a++` / `this.a ??= x` → path（ランタイムは get → set の順に動く。`written: true`）
 *   - `this[key]` / 非リテラル引数 → 集めない（断定できない）
 *   - `` this[`items.${i}.label`] `` → `CollectOptions.templates` のときだけ path `items.*.label`（`indexed: ["items"]`）
 *   - 単純代入の左辺・`$setAll` / `$update` のパス → `CollectOptions.writes` のときだけ（`form: 'write'` / `'api-write'`）
 *   - `this.$untracked(fn)`（旧名 `this.$untrackDependency(fn)`）の中 → 集めない（意図的な抑止）
 *   - 単純代入 `this.a = x` の左辺 → 集めない（読みではない。`wcs/nested-assign` の担当）
 *   - `$` 始まりのルート → 集めない（API 名前空間）
 *   - 入れ子の関数（アロー関数も）の中の読み書き → `nested: true`（本体の評価中に走るとは限らない —
 *     `wcs/getter-write` と `wcs/setter-cycle` は外す）
 *   - `CollectOptions.resolveWrites`: 引数 3 つ以上の `$resolve` は読みではなく書き込み（`form: 'api-write'`）
 *   - `CollectOptions.untracked`: `$untracked(fn)` の中も集める（追跡されないだけで読みは起きる）
 *   - `CollectOptions.opaque`: 追えないもの — `this[key]` のルート・値として使った `this`（`fn(this)`・
 *     `Object.assign(this, …)`）・リテラルでない API のパス — を `form: 'opaque'`（path は空）で集める。
 *     「読まない・書かない」を断定する規則（`wcs/setter-unobserved`）が、それを見て黙る
 */

import type { AnyNode, MemberExpression, ObjectPattern, Pattern, Expression } from 'acorn';
import { parseErasingTypes } from './typeErasure.js';
import type { AmbientReadKind } from '../core/messages.js';

/** getter 本体で見つかった `this` 経由の読み取り 1 件。オフセットは本体テキスト相対。 */
export interface GetterRead {
  /** 依存として登録されるパス（chain の先頭セグメント。`this["a.b"]` なら `a.b`） */
  readonly path: string;
  /**
   * 読み取りの全セグメント（`this.form.name` → `["form", "name"]`）。動的添字や
   * ドットを含む非ルート添字を含むときは null（提案パスを断定できない）。
   * `form: 'api' | 'track'` では常に null。
   */
  readonly chain: readonly string[] | null;
  /**
   * 読み取りの形。`write` / `api-write` は `CollectOptions.writes` のときだけ出る書き込み:
   * 単純代入の左辺（`this["a.b"] = v`）と、`$setAll` / `$update` のパス引数（範囲はパスのリテラル）。
   */
  readonly form: 'member' | 'api' | 'track' | 'destructure' | 'write' | 'api-write' | 'opaque';
  /** チェーンが呼び出しの callee だったか（`this.form.validate()` の `validate` が末尾） */
  readonly callee: boolean;
  /** 複合代入・増減の対象として読まれたか（`this.a += 1` / `this.a++`）。読み兼書き。 */
  readonly written: boolean;
  /**
   * `CollectOptions.templates` で読んだテンプレートリテラルの添字（`` this[`items.${i}.label`] `` → path
   * `items.*.label`）のとき、各 `*` の手前のパス（`["items"]`）。そこがリストでなければ式は添字ではなく
   * キー（`` `drafts.${key}` ``）なので、消費者が state の形で確かめる。
   */
  readonly indexed?: readonly string[];
  /** 本体の中の入れ子の関数（アロー関数も）の中で起きたとき true。本体の評価中に走るとは限らない。 */
  readonly nested?: true;
  /** パスを引数に取った `$` API の名前（`$getAll`・`$setAll` など）。`this[...]` の読み書きでは未設定。 */
  readonly api?: string;
  /**
   * 行からの相対パス（`this[".name"]`・`this["."]`、4.22）として書かれ、`CollectOptions.row` の下に展開したとき、
   * 書かれたままのパス（`.name`）。`path`・`chain` の先頭・`indexed` は展開後。
   */
  readonly relative?: string;
  /**
   * 単純代入（`form: 'write'`）の右辺がリテラルの `true` のとき true（`this.viewerFs = true`）。出力だけに束ねたパスへの
   * 「要素に頼んだつもり」の書き込みを見分ける（`wcs/output-path-written`）。
   */
  readonly assignsTrue?: true;
  readonly start: number;
  readonly end: number;
}

/**
 * `collectGetterReads` の任意の収集。既定ではどちらも集めない — 依存解析の規則（getter-cycle・
 * getter-untracked-read・live region）は従来の集合のまま。
 */
export interface CollectOptions {
  /** 式がセグメントを丸ごと埋めるテンプレートリテラルの添字を、式を `*` にしたパスとして集める（`indexed` 付き）。 */
  readonly templates?: boolean;
  /** 書き込みも集める（`form: 'write'` / `'api-write'`）。 */
  readonly writes?: boolean;
  /** 引数 3 つ以上の `$resolve`（書き込み）を、読み（`form: 'api'`）ではなく `form: 'api-write'` として集める（`writes` と併せて）。 */
  readonly resolveWrites?: boolean;
  /** `$untracked(fn)` の中の読み書きも集める（既定では依存にならないので集めない）。 */
  readonly untracked?: boolean;
  /** 追えないもの（`this[key]`・値として使った `this`・リテラルでない API のパス）を `form: 'opaque'` で集める。 */
  readonly opaque?: boolean;
  /**
   * 本体が評価される行（`get "users.*.fullname"()` なら `users.*` — stateAnalyzer の accessorRow）。相対パス
   * （`.name`・`.`）をその下のパスとして集める（`relative` 付き）。無い（メソッド・行のアクセサでない）ときは
   * 書かれたまま（`.name`）で集まる — 先頭が空のセグメントなので、存在の検査は従来どおり読み飛ばす。
   */
  readonly row?: string | null;
  /**
   * 本体が `$on` のハンドラのもの: state は第 1 引数（この名前）で渡され、`this` は state ではない（ランタイムは
   * `handler(state, event, …)` と呼ぶ）。その名前を通した読み書きを集める（`state.count = 1`）。本体の中で同じ名前を
   * 束縛し直していれば、従来の別名の規則どおり黙る。
   */
  readonly stateParam?: string;
}

const PREFIX = '(async function* () {\n';
const SUFFIX = '\n})';

/** ランタイム API のうち、第 1 引数の文字列リテラルがそのまま依存パスになるもの。 */
const PATH_ARG_APIS = new Set(['$getAll', '$resolve', '$dependOn', '$trackDependency']);
/** 明示の依存登録（`$dependOn` が正式名。`$trackDependency` は 3.x の旧名で、4.0 は読んだ時点で throw する — wcs/name-alias。辺としては同じに数える） */
const TRACK_APIS = new Set(['$dependOn', '$trackDependency']);
/** この呼び出しの引数の中は依存追跡が抑止される（`$untracked` が正式名、`$untrackDependency` は旧名）。 */
const UNTRACK_APIS = new Set(['$untracked', '$untrackDependency']);
/** 第 1 引数のパスへ書き込む API（`$resolve` の書き込みは、読みとして `PATH_ARG_APIS` が拾う）。 */
const WRITE_APIS = new Set(['$setAll', '$update']);

/** 走査中の `collectGetterReads` の任意の収集（呼び出しの間だけ設定する — 走査は同期で入れ子にならない）。 */
let collecting: CollectOptions = {};

/**
 * getter 本体（`{ … }` の中身）から `this` 経由の読み取りを集める。
 * パースできなければ null。
 */
export function collectGetterReads(body: string, options: CollectOptions = {}): GetterRead[] | null {
  let program: AnyNode;
  try {
    program = parseErasingTypes(PREFIX + body + SUFFIX, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const fn = unwrapWrapper(program);
  if (fn === null) return null;
  const out: GetterRead[] = [];
  const thisIsState = options.stateParam === undefined;
  const root: Scope = { thisIsState, aliases: new Set(thisIsState ? [] : [options.stateParam!]), nested: false };
  collecting = options;
  try {
    visit(fn.body, enterFunction(fn, root, thisIsState, false), out);
  } finally {
    collecting = {};
  }
  const row = options.row;
  return row == null ? out : out.map((read) => atRow(read, row));
}

/** 相対パスを行の下のパスに: `.name` → `<row>.name`、`.` → `<row>`（ランタイムの展開と同じ）。 */
const underRow = (path: string, row: string): string => (path === '.' ? row : row + path);

/**
 * 相対パスを行の下に展開する API。ループ文脈から添字を取るものだけ — 添字を引数で受ける `$resolve`・`$setAll`・
 * `$update` は、ランタイムが相対パスを展開しない（書かれたままで残し、accessorListValidator が報告する）。
 */
const ROW_APIS = new Set(['$getAll', '$dependOn']);

/** 相対パスの読み書きを、行の下のパスとして返す（相対でない・展開されない API のパスはそのまま）。 */
function atRow(read: GetterRead, row: string): GetterRead {
  if (!read.path.startsWith('.') || (read.api !== undefined && !ROW_APIS.has(read.api))) return read;
  return {
    ...read,
    path: underRow(read.path, row),
    chain: read.chain === null ? null : [underRow(read.chain[0], row), ...read.chain.slice(1)],
    ...(read.indexed !== undefined ? { indexed: read.indexed.map((list) => underRow(list, row)) } : {}),
    relative: read.path,
  };
}

/** 関数スコープ 1 段。 */
interface Scope {
  /** このスコープの `this` が state proxy か（通常の function / class の中では false） */
  readonly thisIsState: boolean;
  /** state を指すと断定できる識別子（外側から継承し、このスコープの束縛で上書き・影付け） */
  readonly aliases: ReadonlySet<string>;
  /** 本体の中の入れ子の関数（アロー関数も）・class の中か */
  readonly nested: boolean;
}

type FunctionNode = AnyNode & { type: 'FunctionExpression' | 'FunctionDeclaration' | 'ArrowFunctionExpression' };

/** ラッパー `(async function* () { … })` の関数ノードを取り出す。 */
function unwrapWrapper(program: AnyNode): (AnyNode & { type: 'FunctionExpression' }) | null {
  if (program.type !== 'Program' || program.body.length !== 1) return null;
  const statement = program.body[0];
  if (statement.type !== 'ExpressionStatement') return null;
  const expression = statement.expression;
  if (expression.type !== 'FunctionExpression') return null;
  return expression;
}

function isNode(value: unknown): value is AnyNode {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

function forEachChild(node: AnyNode, fn: (child: AnyNode) => void): void {
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) fn(item);
    } else if (isNode(value)) {
      fn(value);
    }
  }
}

function isFunctionNode(node: AnyNode): node is FunctionNode {
  return node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration' || node.type === 'ArrowFunctionExpression';
}

function isClassNode(node: AnyNode): boolean {
  return node.type === 'ClassExpression' || node.type === 'ClassDeclaration';
}

/** パターン（引数・宣言の左辺）が束縛する識別子名を全部集める。 */
function bindingNames(pattern: AnyNode, out: Set<string>): void {
  switch (pattern.type) {
    case 'Identifier': out.add(pattern.name); return;
    case 'ObjectPattern':
      for (const p of pattern.properties) bindingNames(p.type === 'RestElement' ? p.argument : p.value, out);
      return;
    case 'ArrayPattern':
      for (const e of pattern.elements) if (e !== null) bindingNames(e, out);
      return;
    case 'RestElement': bindingNames(pattern.argument, out); return;
    case 'AssignmentPattern': bindingNames(pattern.left, out); return;
    default: return;
  }
}

/**
 * 関数に入るときのスコープを作る。本体を（入れ子の関数・class には降りずに）走査し、
 * 「`= this`（または既存エイリアス）でだけ束縛された名前」を有効エイリアスに足し、
 * それ以外の束縛（引数・非 this 初期化・再代入・関数/class 宣言名・catch 引数・for-in/of の左辺）
 * を持つ名前を影として外す。`= this` は `thisIsState` のスコープでだけエイリアスになる。
 */
function enterFunction(fn: FunctionNode, outer: Scope, thisIsState: boolean, nested: boolean): Scope {
  const shadowed = new Set<string>();
  /** `= this` は from: null、`= ident` は from: ident */
  const aliasInits: { name: string; from: string | null }[] = [];
  for (const param of fn.params) bindingNames(param, shadowed);

  const scan = (node: AnyNode): void => {
    if (isFunctionNode(node)) {
      if (node.type === 'FunctionDeclaration' && node.id !== null) shadowed.add(node.id.name);
      return;
    }
    if (isClassNode(node)) {
      if (node.type === 'ClassDeclaration' && node.id !== null) shadowed.add(node.id.name);
      return;
    }
    if (node.type === 'VariableDeclarator') {
      if (node.id.type === 'Identifier' && node.init !== null && node.init !== undefined && isStateRootCandidate(node.init)) {
        aliasInits.push({ name: node.id.name, from: node.init.type === 'Identifier' ? node.init.name : null });
      } else {
        bindingNames(node.id, shadowed);
      }
    } else if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
      if (node.operator === '=' && isStateRootCandidate(node.right)) aliasInits.push({ name: node.left.name, from: node.right.type === 'Identifier' ? node.right.name : null });
      else shadowed.add(node.left.name);
    } else if (node.type === 'CatchClause' && node.param !== null && node.param !== undefined) {
      bindingNames(node.param, shadowed);
    }
    forEachChild(node, scan);
  };
  // 走査中は「this か識別子なら候補」として集め、名前解決は後段で不動点まで回す
  const isStateRootCandidate = (node: AnyNode): boolean =>
    node.type === 'ThisExpression' || node.type === 'Identifier';
  scan(fn.body);
  for (const param of fn.params) if (param.type === 'AssignmentPattern') scan(param.right);

  // 有効エイリアス = (外側 ∪ 自スコープの this 束縛) − 影。`const b = a` の連鎖は不動点で解く
  const aliases = new Set<string>();
  for (const name of outer.aliases) if (!shadowed.has(name)) aliases.add(name);
  let changed = true;
  while (changed) {
    changed = false;
    for (const { name, from } of aliasInits) {
      if (shadowed.has(name) || aliases.has(name)) continue;
      const ok = from === null ? thisIsState : aliases.has(from);
      if (ok) { aliases.add(name); changed = true; }
    }
  }
  // `const self = other` と `const self = this` が同居する名前は曖昧 → 影に倒す
  for (const { name, from } of aliasInits) {
    const ok = from === null ? thisIsState : aliases.has(from);
    if (!ok) aliases.delete(name);
  }
  return { thisIsState, aliases, nested };
}

function isThisRoot(node: AnyNode, scope: Scope): boolean {
  return (node.type === 'ThisExpression' && scope.thisIsState)
    || (node.type === 'Identifier' && scope.aliases.has(node.name));
}

interface Segment {
  /** セグメントのテキスト。動的添字は null */
  readonly text: string | null;
  /** 動的添字のときの式（中の `this` 読み取りを別途走査する） */
  readonly dynamic: Expression | null;
  /** テンプレートリテラルの添字を `*` のパスとして読んだとき、各 `*` の手前のパス（GetterRead.indexed） */
  readonly lists?: readonly string[];
}

/**
 * `` `items.${i}.label` `` → `items.*.label` と、各 `*` の手前のパス（`["items"]`）。式がドット区切りの
 * セグメントを丸ごと埋めるときだけ（先頭のセグメント・`` `a.b${i}` ``・`` `a.${i}${j}` `` は null — ランタイムも
 * 先頭の数字の段はルートのキーとして読む）。
 */
function templateKey(node: AnyNode & { type: 'TemplateLiteral' }): { path: string; lists: string[] } | null {
  let path = '';
  const lists: string[] = [];
  for (let k = 0; k < node.quasis.length; k++) {
    const quasi = node.quasis[k].value.cooked;
    if (quasi === null || quasi === undefined) return null;
    if (k > 0 && quasi !== '' && !quasi.startsWith('.')) return null;
    path += quasi;
    if (k === node.expressions.length) break;
    if (!path.endsWith('.')) return null;
    lists.push(path.slice(0, -1));
    path += '*';
  }
  return lists.length === 0 ? null : { path, lists };
}

/** 文字列リテラル / 式なしテンプレートリテラルならその文字列、それ以外は null。 */
function literalString(node: AnyNode): string | null {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis.length === 1) {
    return node.quasis[0].value.cooked ?? null;
  }
  return null;
}

function segmentOf(member: MemberExpression): Segment {
  const property = member.property;
  if (!member.computed) {
    return property.type === 'Identifier' ? { text: property.name, dynamic: null } : { text: null, dynamic: null };
  }
  if (property.type === 'Literal' && typeof property.value === 'number') {
    return { text: String(property.value), dynamic: null };
  }
  const text = literalString(property);
  if (text !== null) return { text, dynamic: null };
  if (collecting.templates && property.type === 'TemplateLiteral') {
    // (the expressions are still walked: `${this.sel}` reads the state)
    const key = templateKey(property);
    if (key !== null) return { text: key.path, dynamic: property, lists: key.lists };
  }
  return property.type === 'PrivateIdentifier' ? { text: null, dynamic: null } : { text: null, dynamic: property };
}

/** ChainExpression（optional chain の外皮）を剥がす。 */
function unwrapChain(node: AnyNode): AnyNode {
  return node.type === 'ChainExpression' ? node.expression : node;
}

/** メンバーチェーンをルート側から並べたセグメント列と、その基底式に分解する。 */
function resolveChain(node: AnyNode): { segments: Segment[]; base: AnyNode } {
  const segments: Segment[] = [];
  let current = unwrapChain(node);
  while (current.type === 'MemberExpression') {
    segments.unshift(segmentOf(current));
    current = unwrapChain(current.object);
  }
  return { segments, base: current };
}

interface EmitOptions {
  readonly form: GetterRead['form'];
  readonly callee: boolean;
  readonly written: boolean;
  /** 単純代入の右辺がリテラルの `true`（GetterRead.assignsTrue）。 */
  readonly assignsTrue?: boolean;
}

function emit(out: GetterRead[], segments: readonly Segment[], options: EmitOptions, start: number, end: number, scope: Scope): void {
  if (segments.length === 0) return;
  const root = segments[0].text;
  // 動的ルート（`this[key]`）は断定できない（`CollectOptions.opaque` のときだけ印を残す）。`$` ルートは API 名前空間
  if (root === null && segments[0].dynamic !== null) opaque(out, options.written || options.form === 'write', start, end, scope);
  if (root === null || root.length === 0 || root.startsWith('$')) return;
  let chain: string[] | null = [];
  for (let i = 0; i < segments.length; i++) {
    const text = segments[i].text;
    // 非ルートのドット入り添字（`this.form["x.y"]`）は素のプロパティ名であってパスではない
    if (text === null || (i > 0 && text.includes('.'))) { chain = null; break; }
    chain.push(text);
  }
  const lists = segments[0].lists;
  out.push({
    path: root, chain, form: options.form, callee: options.callee, written: options.written,
    ...(lists !== undefined ? { indexed: lists } : {}),
    ...(scope.nested ? { nested: true as const } : {}),
    ...(options.assignsTrue === true ? { assignsTrue: true as const } : {}),
    start: start - PREFIX.length, end: end - PREFIX.length,
  });
}

/** 追えない読み書き 1 件（`CollectOptions.opaque` のときだけ）。 */
function opaque(out: GetterRead[], written: boolean, start: number, end: number, scope: Scope): void {
  if (!collecting.opaque) return;
  out.push({
    path: '', chain: null, form: 'opaque', callee: false, written,
    ...(scope.nested ? { nested: true as const } : {}),
    start: start - PREFIX.length, end: end - PREFIX.length,
  });
}

function visit(node: AnyNode, scope: Scope, out: GetterRead[]): void {
  if (isFunctionNode(node)) {
    // アローは this 透過、通常の function は this が別物。エイリアスはどちらも閉包で生きる
    const inner = enterFunction(node, scope, node.type === 'ArrowFunctionExpression' ? scope.thisIsState : false, true);
    for (const param of node.params) if (param.type === 'AssignmentPattern') visit(param.right, inner, out);
    visit(node.body, inner, out);
    return;
  }
  if (isClassNode(node)) {
    // class の中の this はインスタンス。閉包のエイリアスは生きる（extends / 算出キーの
    // 外側 this は取りこぼす — 超集合の黙る側）
    const inner: Scope = { thisIsState: false, aliases: scope.aliases, nested: true };
    forEachChild(node, (child) => visit(child, inner, out));
    return;
  }
  switch (node.type) {
    case 'ChainExpression':
      visit(node.expression, scope, out);
      return;
    case 'MemberExpression':
      visitMember(node, scope, out, { form: 'member', callee: false, written: false });
      return;
    case 'CallExpression':
      visitCall(node, scope, out);
      return;
    case 'AssignmentExpression':
      // `self = this` は enterFunction が解決済み（値として使った this ではない）
      if (node.operator === '=' && node.left.type === 'Identifier' && isThisRoot(node.right, scope)) return;
      if (node.operator === '=') visitWriteTarget(node.left, scope, out, node.right.type === 'Literal' && node.right.value === true);
      else visitReadWriteTarget(node.left, scope, out);
      visit(node.right, scope, out);
      return;
    case 'ThisExpression':
      // 値として使った this（`fn(this)`・`{ ...this }`・`Object.assign(this, …)`）: 何を読み書きするか追えない
      if (scope.thisIsState) opaque(out, true, node.start, node.end, scope);
      return;
    case 'UpdateExpression':
      visitReadWriteTarget(node.argument, scope, out);
      return;
    case 'VariableDeclarator':
      visitDeclarator(node, scope, out);
      return;
    default:
      forEachChild(node, (child) => visit(child, scope, out));
  }
}

/** チェーン全体を 1 件として扱い、基底が `this` でなければ基底を通常走査する。動的添字の式は常に走査する。 */
function visitMember(node: AnyNode, scope: Scope, out: GetterRead[], options: EmitOptions): void {
  const { segments, base } = resolveChain(node);
  if (isThisRoot(base, scope)) {
    emit(out, segments, options, node.start, node.end, scope);
  } else {
    visit(base, scope, out);
  }
  for (const segment of segments) {
    if (segment.dynamic !== null) visit(segment.dynamic, scope, out);
  }
}

function visitCall(node: AnyNode & { type: 'CallExpression' }, scope: Scope, out: GetterRead[]): void {
  const callee = unwrapChain(node.callee);
  if (callee.type === 'MemberExpression') {
    const { segments, base } = resolveChain(callee);
    if (isThisRoot(base, scope) && segments.length === 1 && segments[0].text !== null) {
      const api = segments[0].text;
      // `$untracked(fn)` / `$untrackDependency(fn)` の中は依存追跡が抑止される — 引数ごと読まない
      // （`CollectOptions.untracked` のときは読む: 追跡されないだけで読みは起きる）
      if (UNTRACK_APIS.has(api) && !collecting.untracked) return;
      const writes = collecting.writes === true
        && (WRITE_APIS.has(api) || (collecting.resolveWrites === true && api === '$resolve' && node.arguments.length >= 3));
      if (PATH_ARG_APIS.has(api) && !writes) {
        const first = node.arguments[0];
        const path = first !== undefined && first.type !== 'SpreadElement' ? literalString(first) : null;
        if (path !== null && path.length > 0 && !path.startsWith('$')) {
          out.push({
            path, chain: null, form: TRACK_APIS.has(api) ? 'track' : 'api', callee: false, written: false, api,
            ...(scope.nested ? { nested: true as const } : {}),
            start: node.start - PREFIX.length, end: node.end - PREFIX.length,
          });
        } else if (path === null) opaque(out, false, node.start, node.end, scope);
        for (const argument of node.arguments) visit(argument, scope, out);
        return;
      }
      if (writes) {
        const first = node.arguments[0];
        const path = first !== undefined && first.type !== 'SpreadElement' ? literalString(first) : null;
        if (path !== null && path.length > 0 && !path.startsWith('$')) {
          out.push({
            path, chain: null, form: 'api-write', callee: false, written: false, api,
            ...(scope.nested ? { nested: true as const } : {}),
            start: first!.start - PREFIX.length, end: first!.end - PREFIX.length,
          });
        } else if (path === null) opaque(out, true, node.start, node.end, scope);
        for (const argument of node.arguments) visit(argument, scope, out);
        return;
      }
    }
    visitMember(callee, scope, out, { form: 'member', callee: true, written: false });
  } else {
    visit(callee, scope, out);
  }
  for (const argument of node.arguments) visit(argument, scope, out);
}

/**
 * 単純代入の左辺。`this` ルートのチェーンは読みではないので集めない（動的添字の式だけ走査）。
 * `CollectOptions.writes` のときは書き込み（`form: 'write'`）として集める。
 */
function visitWriteTarget(target: Pattern | Expression, scope: Scope, out: GetterRead[], assignsTrue = false): void {
  const unwrapped = unwrapChain(target);
  if (unwrapped.type !== 'MemberExpression') {
    visit(unwrapped, scope, out);
    return;
  }
  const { segments, base } = resolveChain(unwrapped);
  if (!isThisRoot(base, scope)) visit(base, scope, out);
  else if (collecting.writes) emit(out, segments, { form: 'write', callee: false, written: false, assignsTrue }, unwrapped.start, unwrapped.end, scope);
  for (const segment of segments) {
    if (segment.dynamic !== null) visit(segment.dynamic, scope, out);
  }
}

/** 複合代入・増減の対象。ランタイムは get → set の順に動くので読みとして集める（`written: true`）。 */
function visitReadWriteTarget(target: Pattern | Expression, scope: Scope, out: GetterRead[]): void {
  const unwrapped = unwrapChain(target);
  if (unwrapped.type !== 'MemberExpression') {
    visit(unwrapped, scope, out);
    return;
  }
  visitMember(unwrapped, scope, out, { form: 'member', callee: false, written: true });
}

function visitDeclarator(node: AnyNode & { type: 'VariableDeclarator' }, scope: Scope, out: GetterRead[]): void {
  const init = node.init;
  if (init !== null && init !== undefined && isThisRoot(init, scope)) {
    // `const self = this` は enterFunction が解決済み。`const { a } = this` は分割代入の読み
    if (node.id.type === 'ObjectPattern') visitDestructure(node.id, [], scope, out);
    return;
  }
  if (init !== null && init !== undefined && node.id.type === 'ObjectPattern') {
    // `const { name } = this.form` — `this.form.name` と同じ形の素のプロパティ読み
    const { segments, base } = resolveChain(init);
    if (segments.length > 0 && isThisRoot(base, scope)) {
      visitDestructure(node.id, segments, scope, out);
      for (const segment of segments) {
        if (segment.dynamic !== null) visit(segment.dynamic, scope, out);
      }
      return;
    }
  }
  visit(node.id, scope, out);
  if (init !== null && init !== undefined) visit(init, scope, out);
}

function visitDestructure(pattern: ObjectPattern, prefix: readonly Segment[], scope: Scope, out: GetterRead[]): void {
  for (const property of pattern.properties) {
    if (property.type === 'RestElement') continue;
    let key: string | null = null;
    if (!property.computed && property.key.type === 'Identifier') key = property.key.name;
    else key = literalString(property.key);
    let value: AnyNode = property.value;
    if (value.type === 'AssignmentPattern') {
      // 既定値の式は通常走査（`const { a = this.b } = this` の `this.b`）
      visit(value.right, scope, out);
      value = value.left;
    }
    const segments = [...prefix, { text: key, dynamic: null }];
    if (value.type === 'ObjectPattern' && value.properties.length > 0) {
      visitDestructure(value, segments, scope, out);
      continue;
    }
    emit(out, segments, { form: 'destructure', callee: false, written: false }, property.start, property.end, scope);
  }
}

// ============================================================
// `this.<name>` のメンバー参照（旧名の宣言キーの読み出し検出）
// ============================================================

/** `this.<name>` / `this["<name>"]` のメンバー参照 1 件（本体テキスト相対オフセット）。 */
export interface ThisMemberRef {
  /** 参照されたメンバー名（引用符は含まない） */
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/** 集めるメンバー名（`Set` か、`has` だけを持つ判定 — `$0` / `$129` のように名前を列挙できないとき）。 */
export type MemberNameFilter = Pick<ReadonlySet<string>, 'has'>;

/**
 * getter / メソッド本体から `this.<name>` / `this["<name>"]` のメンバー参照を集める。
 * 名前は `names` に含まれるもの（`names.has(name)` が true のもの）だけ。パースできなければ null（呼び出し側は断定しない側に倒す）。
 *
 * 依存解析（`collectGetterReads`）とは別物なので、エイリアス（`const self = this`）は追わず
 * 素の `this` だけを見る — 取りこぼしても誤検出を出さない側に倒す。`this` の束縛だけは
 * 同じ規則で扱い、入れ子の function / class の中の `this` は state ではないので見ない。
 * 正規表現（`/\.\s*\$streams\b/`）と違い、文字列リテラルの中（`"obj.$streams"`）や
 * 他オブジェクトのプロパティ（`other.$streams`）には当たらない。
 */
export function collectThisMemberRefs(body: string, names: MemberNameFilter): ThisMemberRef[] | null {
  let program: AnyNode;
  try {
    program = parseErasingTypes(PREFIX + body + SUFFIX, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const fn = unwrapWrapper(program);
  if (fn === null) return null;
  return walkThisMembers(fn.body, names, PREFIX.length);
}

const VALUE_PREFIX = '(async function* () {\n(';
const VALUE_SUFFIX = ')\n})';

/**
 * プロパティの**値**に置かれた関数（`count: function (cur) { … }`）の中の `this.<name>` を集める。
 *
 * ランタイムが `.call(state, …)` で再束縛する宣言面（`$watch`）は、メソッド短縮記法だけでなく
 * `function` 式でも `this` が state になる。アロー関数・識別子参照・その他の値は `this` が
 * state ではない（モジュールスコープ ＝ ESM では undefined）ので**空**を返す — ここで拾うと
 * 誤検出になる。パースできなければ null。
 */
export function collectThisMemberRefsInValue(value: string, names: MemberNameFilter): ThisMemberRef[] | null {
  let program: AnyNode;
  try {
    program = parseErasingTypes(VALUE_PREFIX + value + VALUE_SUFFIX, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const wrapper = unwrapWrapper(program);
  if (wrapper === null || wrapper.body.body.length !== 1) return null;
  const statement = wrapper.body.body[0];
  if (statement.type !== 'ExpressionStatement') return null;
  const expression = statement.expression;
  // 通常の function 式だけが `this` を再束縛される側。アロー等は state の `this` を持たない
  if (expression.type !== 'FunctionExpression') return [];
  return walkThisMembers(expression.body, names, VALUE_PREFIX.length);
}

/**
 * 関数本体（`this` が state を指すスコープ）から `this.<name>` を集める。
 * `offsetShift` はラッパー接頭辞の長さ（返すオフセットは入力テキスト相対になる）。
 */
function walkThisMembers(root: AnyNode, names: MemberNameFilter, offsetShift: number): ThisMemberRef[] {
  const out: ThisMemberRef[] = [];
  const walk = (node: AnyNode, thisIsState: boolean): void => {
    // class 本体の `this` は state ではない（中身ごと見ない）
    if (isClassNode(node)) return;
    if (isFunctionNode(node)) {
      // アロー関数は外側の `this` を継承し、通常の function は自分の `this` を持つ
      const inner = node.type === 'ArrowFunctionExpression' ? thisIsState : false;
      forEachChild(node, (child) => walk(child, inner));
      return;
    }
    if (thisIsState && node.type === 'MemberExpression' && node.object.type === 'ThisExpression') {
      const hit = thisMemberName(node);
      if (hit !== null && names.has(hit.name)) {
        out.push({ name: hit.name, start: hit.start - offsetShift, end: hit.end - offsetShift });
      }
    }
    forEachChild(node, (child) => walk(child, thisIsState));
  };
  walk(root, true);
  return out;
}

/** `this.name` / `this["name"]` のメンバー名とそのスパン（引用符の内側）。断定できなければ null。 */
function thisMemberName(node: MemberExpression): { name: string; start: number; end: number } | null {
  const property = node.property;
  if (!node.computed && property.type === 'Identifier') {
    return { name: property.name, start: property.start, end: property.end };
  }
  if (node.computed && property.type === 'Literal' && typeof property.value === 'string') {
    return { name: property.value, start: property.start + 1, end: property.end - 1 };
  }
  return null;
}

// ============================================================
// イベントハンドラが読む `event.currentTarget`（5.0 の `on*#delegate:` — 4.x は既定の委譲）
// ============================================================

/**
 * メソッド（引数リストのテキスト `params` と本体 `body`）が、第 1 引数（イベント）の `currentTarget` を
 * **同期的に**読むか。`#delegate` の束縛は root で聞くので、そこでの `currentTarget` は要素ではなく
 * root になる（`wcs/delegated-current-target` の判定）。
 *
 * 拾う形: `e.currentTarget` / `e["currentTarget"]` / `const { currentTarget } = e` / 引数の分割代入
 * `({ currentTarget })`。本体に入れ子にした関数（アロー関数・function 式・関数宣言）の中の読みも拾う — 引数を
 * 閉じ込めて読む形で、ハンドラが走っている間に呼ばれる（`this.items.find((x) => String(x.id) ===
 * e.currentTarget.closest(".card").dataset.id)` — 継ぎ目アプリ town-archive。4.23 までは入れ子の中を見ず、黙っていた）。
 * 断定できないときは false（黙る側）:
 *   - パースできない・第 1 引数が無い・識別子でも分割代入でもない
 *   - 本体のどこかで同じ名前を束縛し直している（`let e = …`・入れ子の関数の引数・catch の引数・再代入）
 *   - 後で呼ばれる関数の中の読み — `setTimeout` / `requestAnimationFrame` / `.then(…)` / `addEventListener` などに
 *     渡した関数（`DEFERRED_CALLS`）と、オブジェクトのメンバーに代入した関数（`img.onload = () => …`）。dispatch が
 *     終わってから走るので、委譲でも要素で聞いても `currentTarget` は null
 *   - class の中の読み（メソッドがいつ呼ばれるか分からない）
 *   - 最初に中断する `await` より後ろの読み（dispatch が終わっているので `currentTarget` は null）。境界は
 *     `await` の**被演算子の終わり** — 被演算子は中断の前に同期的に評価される（`await fetch(url, { body:
 *     new FormData(e.currentTarget) })` は読む側）。`for await` は反復対象の式の終わり。入れ子の関数は、
 *     その関数自身の最初の `await` も境界にする（`items.map(async (x) => { await save(x); e.currentTarget; })`）
 */
export function readsEventCurrentTarget(params: string, body: string): boolean {
  let program: AnyNode;
  try {
    program = parseErasingTypes(`(async function* (${params}) {\n${body}\n})`, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return false;
  }
  const fn = unwrapWrapper(program);
  if (fn === null || fn.params.length === 0) return false;
  let first: AnyNode = fn.params[0];
  if (first.type === 'AssignmentPattern') first = first.left;
  if (first.type === 'ObjectPattern') return first.properties.some((p) => p.type === 'Property' && propertyKeyIs(p, 'currentTarget'));
  if (first.type !== 'Identifier') return false;
  const eventName = first.name;

  // 同じ名前の束縛し直し（どこであれ — 入れ子の関数が引数や宣言で影にするときも）
  const rebound = new Set<string>();
  for (const param of fn.params.slice(1)) bindingNames(param, rebound);
  const scanBindings = (node: AnyNode): void => {
    if (isFunctionNode(node)) {
      if (node.type === 'FunctionDeclaration' && node.id !== null) rebound.add(node.id.name);
      for (const param of node.params) bindingNames(param, rebound);
    } else if (node.type === 'VariableDeclarator') bindingNames(node.id, rebound);
    else if (node.type === 'CatchClause' && node.param !== null && node.param !== undefined) bindingNames(node.param, rebound);
    else if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') rebound.add(node.left.name);
    else if (node.type === 'ClassDeclaration' && node.id !== null) rebound.add(node.id.name);
    forEachChild(node, scanBindings);
  };
  scanBindings(fn.body);
  // `const { currentTarget } = e` は束縛し直しではない（読み）— 分割代入の左辺に e は現れない
  if (rebound.has(eventName)) return false;

  let found = false;
  /** `suspendAt`: いま居る関数が最初に中断する位置。それより後ろの読みは dispatch の後 */
  const visitReads = (node: AnyNode, suspendAt: number): void => {
    if (found || isClassNode(node) || node.start >= suspendAt) return;
    if (isFunctionNode(node)) {
      const limit = Math.min(suspendAt, firstSuspend(node.body));
      forEachChild(node, (child) => visitReads(child, limit));
      return;
    }
    if (node.type === 'CallExpression' && isDeferredCall(node)) {
      visitReads(node.callee as AnyNode, suspendAt);
      for (const argument of node.arguments) if (!isFunctionNode(argument)) visitReads(argument, suspendAt);
      return;
    }
    // `img.onload = () => …`: a function stored on an object is called by that object, after the dispatch
    if (node.type === 'AssignmentExpression' && isFunctionNode(node.right) && unwrapChain(node.left as AnyNode).type === 'MemberExpression') {
      visitReads(node.left as AnyNode, suspendAt);
      return;
    }
    if (node.type === 'MemberExpression' && node.object.type === 'Identifier' && node.object.name === eventName
      && memberPropertyIs(node, 'currentTarget')) {
      found = true;
      return;
    }
    if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern'
      && node.init?.type === 'Identifier' && node.init.name === eventName
      && node.id.properties.some((p) => p.type === 'Property' && propertyKeyIs(p, 'currentTarget'))) {
      found = true;
      return;
    }
    forEachChild(node, (child) => visitReads(child, suspendAt));
  };
  visitReads(fn.body, firstSuspend(fn.body));
  return found;
}

/**
 * 渡した関数を後で呼ぶ呼び出し（`setTimeout(fn)` / `window.requestAnimationFrame(fn)` / `promise.then(fn)` /
 * `el.addEventListener("x", fn)`）。その関数はハンドラが返ってから走る。
 */
const DEFERRED_CALLS = new Set([
  'setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask',
  'then', 'catch', 'finally', 'addEventListener',
]);

function isDeferredCall(node: AnyNode & { type: 'CallExpression' }): boolean {
  const callee = unwrapChain(node.callee as AnyNode);
  if (callee.type === 'Identifier') return DEFERRED_CALLS.has(callee.name);
  return callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier'
    && DEFERRED_CALLS.has(callee.property.name);
}

/**
 * 関数の本体が最初に中断する位置 — 最初の `await` の被演算子の終わり（`for await` は反復対象の式の終わり）。
 * 入れ子の関数・class の中の `await` は、その関数のもの。中断しなければ Infinity。
 */
function firstSuspend(body: AnyNode): number {
  let at = Infinity;
  const scan = (node: AnyNode): void => {
    if (isFunctionNode(node) || isClassNode(node)) return;
    if (node.type === 'AwaitExpression') at = Math.min(at, node.argument.end);
    else if (node.type === 'ForOfStatement' && node.await) at = Math.min(at, node.right.end);
    forEachChild(node, scan);
  };
  scan(body);
  return at;
}

/** `obj.name` / `obj["name"]` の名前が `name` か。 */
function memberPropertyIs(node: MemberExpression, name: string): boolean {
  const property = node.property;
  if (!node.computed) return property.type === 'Identifier' && property.name === name;
  return property.type === 'Literal' && property.value === name;
}

/** 分割代入の 1 項目のキーが `name` か（`{ currentTarget }` / `{ currentTarget: el }` / `{ "currentTarget": el }`）。 */
function propertyKeyIs(property: AnyNode & { type: 'Property' }, name: string): boolean {
  const key = property.key;
  if (!property.computed && key.type === 'Identifier') return key.name === name;
  return key.type === 'Literal' && key.value === name;
}

/**
 * 関数本体（メソッド短縮記法の本体 `kind: 'body'`、またはプロパティの値 `kind: 'value'`）の中で、その関数の
 * `this` を指す最初の `this` の位置（入力テキスト相対）。入れ子の function / class の中は見ない（アロー関数は
 * 外側の `this` を継承するので見る）。値がアロー関数・識別子などの関数式でないものは null（`this` は
 * その関数のものではない）。パースできなければ null。`$on` のハンドラ（`this` は undefined）の検査が使う —
 * `this.x` だけでなく `const state = this` のような別名も同じ間違い（docs/seam-apps.md、state-collab-board）。
 */
export function findOwnThis(text: string, kind: 'body' | 'value'): { start: number; end: number } | null {
  let program: AnyNode;
  const prefix = kind === 'body' ? PREFIX : VALUE_PREFIX;
  try {
    program = parseErasingTypes(prefix + text + (kind === 'body' ? SUFFIX : VALUE_SUFFIX), { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const wrapper = unwrapWrapper(program);
  if (wrapper === null) return null;
  let root: AnyNode = wrapper.body;
  if (kind === 'value') {
    const statement = wrapper.body.body.length === 1 ? wrapper.body.body[0] : null;
    if (statement === null || statement.type !== 'ExpressionStatement' || statement.expression.type !== 'FunctionExpression') return null;
    root = statement.expression.body;
  }
  let found: { start: number; end: number } | null = null;
  const walk = (node: AnyNode): void => {
    if (found !== null || isClassNode(node)) return;
    if (isFunctionNode(node) && node.type !== 'ArrowFunctionExpression') return;
    if (node.type === 'ThisExpression') {
      found = { start: node.start - prefix.length, end: node.end - prefix.length };
      return;
    }
    forEachChild(node, walk);
  };
  forEachChild(root, walk);
  return found;
}

// ============================================================
// その場の変更（別名・Object.assign・$on の state 引数 — docs/seam-apps.md、state-collab-board）
// ============================================================

/** state の値をその場で変える形 1 件（オフセットは入力テキスト相対）。 */
export interface InPlaceChange {
  /** 変更の形: 配列の破壊的メソッド・添字だけの代入・それ以外（プロパティへの代入・`Object.assign`・`delete`）。 */
  readonly form: 'method' | 'index' | 'property';
  /** 別名を通した変更なら、その名前（`cards`）。root を直に通したもの（`Object.assign(this.x, …)`）は null。 */
  readonly alias: string | null;
  /** 変える値の書き方: 別名ならその初期化（`this.cards`）、そうでなければ変更の式（`Object.assign(this.cards[i], …)`）。 */
  readonly source: string;
  /** 新しい値を代入する先の書き方（`this.cards` / `this["board.cards"]` / `` state[`cards.${i}`] ``）。 */
  readonly target: string;
  readonly start: number;
  readonly end: number;
}

const DESTRUCTIVE_ARRAY_METHODS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);

/** チェーンの 1 段: 静的な名前か、動的な添字の式（原文）。 */
interface ChainSegment {
  readonly name: string | null;
  readonly raw: string;
  readonly computed: boolean;
}

/** `a.b[c]["d"]` を基点と段に分ける（呼び出しを含むなら基点は呼び出し）。 */
function memberChain(node: AnyNode, source: (n: AnyNode) => string): { base: AnyNode; segments: ChainSegment[] } {
  const segments: ChainSegment[] = [];
  let cur = unwrapChain(node);
  while (cur.type === 'MemberExpression') {
    const property = cur.property;
    let name: string | null = null;
    if (!cur.computed && property.type === 'Identifier') name = property.name;
    else if (property.type === 'Literal' && (typeof property.value === 'string' || typeof property.value === 'number')) name = String(property.value);
    segments.unshift({ name, raw: source(property), computed: cur.computed });
    cur = unwrapChain(cur.object);
  }
  return { base: cur, segments };
}

/** 段から、新しい値を代入する先の書き方を作る（`this.cards` / `this["a.b"]` / `` this[`a.${i}`] ``）。 */
function assignTarget(root: string, segments: readonly ChainSegment[]): string {
  if (segments.every((s) => s.name !== null)) {
    const path = segments.map((s) => s.name).join('.');
    return segments.length === 1 && /^[A-Za-z_$][\w$]*$/.test(path) ? `${root}.${path}` : `${root}["${path}"]`;
  }
  return `${root}[\`${segments.map((s) => s.name ?? `\${${s.raw}}`).join('.')}\`]`;
}

/**
 * 関数本体（`kind: 'body'`）か関数の値（`kind: 'value'` — function 式かアロー関数）の中の、state の値をその場で
 * 変える形。`root` は state を指す名前（`'this'`、$on のハンドラなら第 1 引数）。null なら値の関数の第 1 引数。
 *
 * 拾う形:
 *   - 別名: `const cards = this.cards`（`this["a.b"]`・`this.a.b` も）・`const { cards } = this` の名前を通した
 *     代入（`cards[i] = x` / `cards[i].title = x`）・増減・`delete`・破壊的メソッド・`Object.assign(cards…, …)`
 *   - `Object.assign(<root>.<…>, …)`（root を直に通したもの）
 *   - root が `this` でないとき（$on の state 引数）: root を直に通した 2 段以上への代入・増減・`delete`・
 *     破壊的メソッド（`this` のものは wcs/nested-assign・wcs/array-* の正規表現が報告する）
 * 黙る形: 別名の名前が 2 回以上束縛される（引数・宣言・再代入 — どの値か断定できない）、初期化が呼び出しを
 * 含む（`this.cards.slice()` は複製）、`$` 始まりのルート、計算キーの分割代入。パースできなければ空。
 */
export function findInPlaceChanges(text: string, kind: 'body' | 'value', root: string | null): InPlaceChange[] {
  const prefix = kind === 'body' ? PREFIX : VALUE_PREFIX;
  let program: AnyNode;
  try {
    program = parseErasingTypes(prefix + text + (kind === 'body' ? SUFFIX : VALUE_SUFFIX), { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return [];
  }
  const wrapper = unwrapWrapper(program);
  if (wrapper === null) return [];
  let body: AnyNode = wrapper.body;
  if (kind === 'value') {
    const statement = wrapper.body.body.length === 1 ? wrapper.body.body[0] : null;
    const fn = statement?.type === 'ExpressionStatement' ? statement.expression : null;
    if (fn === null || (fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression')) return [];
    if (root === null) {
      const first = fn.params[0];
      if (first === undefined || first.type !== 'Identifier') return [];
      root = first.name;
    }
    body = fn.body;
  }
  if (root === null) return [];
  const stateRoot = root;
  const shift = prefix.length;
  const source = (n: AnyNode): string => (prefix + text).slice(n.start, n.end);
  const isRoot = (n: AnyNode): boolean =>
    stateRoot === 'this' ? n.type === 'ThisExpression' : n.type === 'Identifier' && n.name === stateRoot;

  // 名前ごとの束縛の数（宣言・引数・catch・関数 / class の名前・再代入）と、別名の候補
  const bound = new Map<string, number>();
  const bind = (name: string): void => { bound.set(name, (bound.get(name) ?? 0) + 1); };
  const aliases = new Map<string, { source: string; segments: ChainSegment[] }>();
  const collect = (node: AnyNode): void => {
    if (isFunctionNode(node)) {
      if (node.type === 'FunctionDeclaration' && node.id !== null) bind(node.id.name);
      const names = new Set<string>();
      for (const param of node.params) bindingNames(param, names);
      names.forEach(bind);
    } else if (node.type === 'VariableDeclarator') {
      const names = new Set<string>();
      bindingNames(node.id, names);
      names.forEach(bind);
      const init = node.init ? unwrapChain(node.init) : null;
      if (init !== null && node.id.type === 'Identifier' && init.type === 'MemberExpression') {
        const chain = memberChain(init, source);
        if (isRoot(chain.base) && chain.segments.length > 0 && !chain.segments[0].name?.startsWith('$')) {
          aliases.set(node.id.name, { source: source(init), segments: chain.segments });
        }
      } else if (init !== null && node.id.type === 'ObjectPattern' && isRoot(init)) {
        for (const property of node.id.properties) {
          if (property.type !== 'Property' || property.computed) continue;
          const key = property.key.type === 'Identifier' ? property.key.name : property.key.type === 'Literal' ? String(property.key.value) : null;
          const value = property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
          if (key === null || key.startsWith('$') || value.type !== 'Identifier') continue;
          const segment: ChainSegment = { name: key, raw: key, computed: false };
          aliases.set(value.name, { source: `${stateRoot}.${key}`, segments: [segment] });
        }
      }
    } else if (node.type === 'CatchClause' && node.param) {
      const names = new Set<string>();
      bindingNames(node.param, names);
      names.forEach(bind);
    } else if (node.type === 'ClassDeclaration' && node.id !== null) {
      bind(node.id.name);
    } else if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
      bind(node.left.name);
    }
    forEachChild(node, collect);
  };
  collect(body);
  const alias = (name: string) => (bound.get(name) === 1 ? aliases.get(name) : undefined);

  const out: InPlaceChange[] = [];
  /** 変更の対象（代入の左辺・増減・delete の被演算子・破壊的メソッドの受け手・Object.assign の第 1 引数）を判定する。 */
  const report = (target: AnyNode, at: AnyNode, form: InPlaceChange['form'] | null, directMin: number): void => {
    const chain = memberChain(target, source);
    const base = chain.base;
    const range = { start: at.start - shift, end: at.end - shift };
    const pick = (segments: readonly ChainSegment[]): InPlaceChange['form'] =>
      form ?? (segments.length > 0 && segments.every((s) => s.computed) ? 'index' : 'property');
    if (base.type === 'Identifier' && base.name !== stateRoot) {
      const a = alias(base.name);
      if (a === undefined) return;
      out.push({ form: pick(chain.segments), alias: base.name, source: a.source, target: assignTarget(stateRoot, a.segments), ...range });
      return;
    }
    if (!isRoot(base) || chain.segments.length < directMin || chain.segments[0].name?.startsWith('$')) return;
    out.push({ form: pick(chain.segments.slice(1)), alias: null, source: source(at), target: assignTarget(stateRoot, chain.segments), ...range });
  };
  // root を直に通した代入・増減・delete・破壊的メソッドは、this なら正規表現の規則の担当
  const direct = stateRoot === 'this' ? Infinity : 2;
  const visitChanges = (node: AnyNode): void => {
    if (node.type === 'AssignmentExpression' && unwrapChain(node.left as AnyNode).type === 'MemberExpression') {
      report(node.left as AnyNode, node.left as AnyNode, null, direct);
    } else if (node.type === 'UpdateExpression' && unwrapChain(node.argument).type === 'MemberExpression') {
      report(node.argument, node.argument, null, direct);
    } else if (node.type === 'UnaryExpression' && node.operator === 'delete' && unwrapChain(node.argument).type === 'MemberExpression') {
      report(node.argument, node.argument, 'property', direct);
    } else if (node.type === 'CallExpression') {
      const callee = unwrapChain(node.callee as AnyNode);
      if (callee.type === 'MemberExpression') {
        const method = !callee.computed && callee.property.type === 'Identifier' ? callee.property.name : null;
        const object = unwrapChain(callee.object as AnyNode);
        if (method === 'assign' && object.type === 'Identifier' && object.name === 'Object' && node.arguments.length > 0) {
          // Object.assign(<alias…> | <root>.<…>, …): the first argument changes in place (`Object.assign(this, …)` is per-key writes)
          const first = node.arguments[0] as AnyNode;
          if (first.type === 'Identifier' || unwrapChain(first).type === 'MemberExpression') report(first, node, 'property', 1);
        } else if (method !== null && DESTRUCTIVE_ARRAY_METHODS.has(method)) {
          report(callee.object as AnyNode, node, 'method', stateRoot === 'this' ? Infinity : 1);
        }
      }
    }
    forEachChild(node, visitChanges);
  };
  visitChanges(body);
  return out;
}

// ============================================================
// getter の中の location（docs/seam-apps.md、router-admin）
// ============================================================

const LOCATION_HOLDERS = new Set(['window', 'document', 'globalThis', 'self']);
/** 遷移で変わる URL の部分（`protocol` / `host` / `origin` などは同じ文書の中では変わらない — WebSocket の URL を作る読みは報告しない）。 */
const LOCATION_VARYING = new Set(['pathname', 'search', 'hash', 'href']);

/**
 * getter 本体の中の、state ではない URL の読み（`location.pathname` / `window.location.search` / `new URL(location)`）の
 * 最初の位置と原文。依存として登録されないので、getter は最初に読んだ URL を持ち続ける。遷移で変わらない部分
 * （`location.protocol` など）は見ない。本体が `location` を束縛していれば（引数・宣言）見ない。パースできなければ null。
 */
export function findLocationRead(body: string): { start: number; end: number; text: string } | null {
  let program: AnyNode;
  try {
    program = parseErasingTypes(PREFIX + body + SUFFIX, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const wrapper = unwrapWrapper(program);
  if (wrapper === null) return null;
  const names = new Set<string>();
  const scan = (node: AnyNode): void => {
    if (isFunctionNode(node)) for (const param of node.params) bindingNames(param, names);
    if (node.type === 'VariableDeclarator') bindingNames(node.id, names);
    forEachChild(node, scan);
  };
  scan(wrapper.body);
  if (names.has('location')) return null;
  /** `location` そのもの（`location` / `window.location`）か。 */
  const isLocation = (node: AnyNode): boolean => {
    const n = unwrapChain(node);
    if (n.type === 'Identifier') return n.name === 'location';
    return n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier' && n.property.name === 'location'
      && n.object.type === 'Identifier' && LOCATION_HOLDERS.has(n.object.name);
  };
  let found: { start: number; end: number; text: string } | null = null;
  const at = (node: AnyNode): void => {
    found = { start: node.start - PREFIX.length, end: node.end - PREFIX.length, text: (PREFIX + body).slice(node.start, node.end) };
  };
  const walk = (node: AnyNode): void => {
    if (found !== null) return;
    if (node.type === 'MemberExpression' && isLocation(node.object as AnyNode)) {
      // `location.pathname`: a part a navigation changes (or a computed one); `location.protocol` does not change
      const part = !node.computed && node.property.type === 'Identifier' ? node.property.name : null;
      if (part === null || LOCATION_VARYING.has(part)) at(node);
      return;
    }
    if (isLocation(node)) { at(node); return; }
    if (node.type === 'MemberExpression') {
      // a member's name is not a read of `location` (`this.location`)
      walk(node.object as AnyNode);
      if (node.computed) walk(node.property as AnyNode);
      return;
    }
    if (node.type === 'Property') {
      if (node.computed) walk(node.key as AnyNode);
      walk(node.value as AnyNode);
      return;
    }
    forEachChild(node, walk);
  };
  walk(wrapper.body);
  return found;
}

// ============================================================
// getter の中の、一覧の行のオブジェクトからの項目の読み（Advent Calendar の制作の記録・継ぎ目アプリ street-reports）
// ============================================================

/** A field a getter reads from a list's row object: `row.amount` in `this.incomes.reduce((t, row) => t + row.amount, 0)`. */
export interface RowFieldRead {
  /** The list as the getter names it through `this` (`incomes`; the path of `this["groups.0.items"]`). */
  readonly list: string;
  /** The static members read from the row, outermost first (`row.meta.price` → `["meta", "price"]`; a method called last is dropped). */
  readonly fields: readonly string[];
  /** The read (`row.amount`, or the key of `({ amount }) =>`), body-relative. */
  readonly start: number;
  readonly end: number;
}

/** Array methods whose callback receives the rows, and which of the callback's parameters are rows. */
const ROW_CALLBACKS: ReadonlyMap<string, readonly number[]> = new Map([
  ['reduce', [1]], ['reduceRight', [1]],
  ['map', [0]], ['flatMap', [0]], ['filter', [0]], ['find', [0]], ['findIndex', [0]], ['findLast', [0]], ['findLastIndex', [0]],
  ['some', [0]], ['every', [0]], ['forEach', [0]], ['sort', [0, 1]], ['toSorted', [0, 1]],
]);
/**
 * Methods that return the same rows (some of them): a callback further down the chain receives them too. With the
 * iterator ones (ES2025): `values()` gives an iterator of the rows, whose `filter` / `take` / `drop` keep them and whose
 * `toArray()` gives them back as an array — an iterator's `map` / `filter` / `reduce` … take their callbacks as the
 * array's do (ROW_CALLBACKS).
 */
const ROW_PRESERVING = new Set(['filter', 'slice', 'sort', 'toSorted', 'reverse', 'toReversed', 'toSpliced', 'concat', 'values', 'take', 'drop', 'toArray']);
/** Static functions that take the rows as their first argument and give them back: `Array.from(…)`, `Iterator.from(…)`. */
const ROW_FROM = new Set(['Array', 'Iterator']);
/**
 * Static functions that take the rows as their first argument and a callback receiving each row as their second:
 * `Object.groupBy` / `Map.groupBy` (ES2024) and `Array.from(rows, mapFn)`.
 */
const ROW_STATIC_CALLBACKS: ReadonlyMap<string, string> = new Map([['Object', 'groupBy'], ['Map', 'groupBy'], ['Array', 'from']]);

/** `<object>.<name>` as a callee with plain names (`Object.groupBy`): the object's name, or null. */
function staticCallee(callee: AnyNode, name: string): string | null {
  const c = unwrapChain(callee);
  return c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && c.property.type === 'Identifier'
    && c.property.name === name ? c.object.name : null;
}

/**
 * The fields a getter reads from a list's row objects — through the callback of an array method called on `this.<list>`
 * (also after `filter` / `slice` / `toSorted` …, and on `[...this.<list>]`, `Array.from(this.<list>)`), of an iterator
 * method on its rows (`this.<list>.values()`, `Iterator.from(this.<list>)`), of `Object.groupBy` / `Map.groupBy` /
 * `Array.from` given the list, or a `for (const row of this.<list>)`.
 * Only the list is tracked (`this.incomes`), so a write of a row's field by path (`incomes.0.amount`, a binding in
 * the rows) never reaches the getter: a total that follows rows added and removed, and stays when an amount is edited.
 * A `this` inside a `function` (not an arrow) is not the state, and a row parameter a nested function rebinds is not
 * followed. A write to a row's member (`row.x = …`) is not a read. null when the body does not parse.
 */
export function findRowFieldReads(body: string): RowFieldRead[] | null {
  let program: AnyNode;
  try {
    program = parseErasingTypes(PREFIX + body + SUFFIX, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const wrapper = unwrapWrapper(program);
  if (wrapper === null) return null;
  const out: RowFieldRead[] = [];

  /** The list whose rows `node` gives, or null. */
  const listOf = (node: AnyNode): string | null => {
    const n = unwrapChain(node);
    if (n.type === 'MemberExpression' && n.object.type === 'ThisExpression') {
      const key = !n.computed && n.property.type === 'Identifier' ? n.property.name : literalString(n.property as AnyNode);
      return key !== null && key !== '' && !key.startsWith('$') ? key : null;
    }
    if (n.type === 'CallExpression') {
      const callee = unwrapChain(n.callee as AnyNode);
      // `Array.from(this.items)`, `Iterator.from(this.items)` (a map function aside: the rows come back only without one)
      const from = staticCallee(callee, 'from');
      if (from !== null && ROW_FROM.has(from)) return n.arguments.length === 1 ? listOf(n.arguments[0] as AnyNode) : null;
      if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier'
        && ROW_PRESERVING.has(callee.property.name)) return listOf(callee.object as AnyNode);
    }
    if (n.type === 'ArrayExpression' && n.elements.length === 1 && n.elements[0]?.type === 'SpreadElement') {
      return listOf(n.elements[0].argument as AnyNode);
    }
    return null;
  };

  /** The reads of `name.<field>…` under `node` (a row parameter): not into a function that binds `name` again. */
  const readsOf = (list: string, name: string, node: AnyNode): void => {
    const walk = (n: AnyNode): void => {
      if (isFunctionNode(n)) {
        const bound = new Set<string>();
        for (const param of n.params) bindingNames(param as AnyNode, bound);
        if (bound.has(name)) return;
      }
      if (n.type === 'AssignmentExpression' || n.type === 'UpdateExpression') {
        // a write to a row's member is not a read (`row.total = …` — the in-place change rules say it); the value is walked
        const target = (n.type === 'AssignmentExpression' ? n.left : n.argument) as AnyNode;
        if (unwrapChain(target).type === 'MemberExpression') {
          if (n.type === 'AssignmentExpression') walk(n.right as AnyNode);
          return;
        }
      }
      if (n.type === 'MemberExpression' || n.type === 'ChainExpression' || n.type === 'CallExpression') {
        const call = n.type === 'CallExpression' ? n : null;
        const { segments, base } = resolveChain((call !== null ? call.callee : n) as AnyNode);
        if (base.type === 'Identifier' && base.name === name && segments.length > 0) {
          const fields: string[] = [];
          for (const segment of segments) {
            if (segment.text === null || segment.dynamic !== null) break;
            fields.push(segment.text);
          }
          // a method called last is not a field (`row.name.trim()` reads `name`)
          if (call !== null && fields.length === segments.length) fields.pop();
          if (fields.length > 0) out.push({ list, fields, start: n.start - PREFIX.length, end: n.end - PREFIX.length });
          if (call !== null) for (const arg of call.arguments) walk(arg as AnyNode);
          return;
        }
      }
      forEachChild(n, walk);
    };
    walk(node);
  };

  /** A row parameter: a name followed in the body, or `{ amount }` read where it is written. */
  const rowParam = (list: string, param: AnyNode | undefined, body: AnyNode): void => {
    if (param === undefined) return;
    const p = param.type === 'AssignmentPattern' ? param.left as AnyNode : param;
    if (p.type === 'Identifier') { readsOf(list, p.name, body); return; }
    if (p.type !== 'ObjectPattern') return;
    for (const property of p.properties) {
      if (property.type !== 'Property') continue;
      const key = !property.computed && property.key.type === 'Identifier' ? property.key.name : literalString(property.key as AnyNode);
      if (key !== null) out.push({ list, fields: [key], start: property.key.start - PREFIX.length, end: property.key.end - PREFIX.length });
    }
  };

  const walk = (node: AnyNode, thisIsState: boolean): void => {
    if (isFunctionNode(node) && node.type !== 'ArrowFunctionExpression') {
      forEachChild(node, (child) => walk(child, false));
      return;
    }
    if (isClassNode(node)) return;
    if (thisIsState && node.type === 'CallExpression') {
      const callee = unwrapChain(node.callee as AnyNode);
      const method = callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier'
        ? callee.property.name : null;
      const rows = method === null ? undefined : ROW_CALLBACKS.get(method);
      const list = rows === undefined ? null : listOf((callee as MemberExpression).object as AnyNode);
      const callback = node.arguments[0] as AnyNode | undefined;
      if (list !== null && callback !== undefined && isFunctionNode(callback)) {
        for (const index of rows!) rowParam(list, callback.params[index] as AnyNode | undefined, callback.body as AnyNode);
      }
      // `Object.groupBy(this.items, (row) => row.category)`: the rows are the first argument, the callback the second
      for (const [object, name] of ROW_STATIC_CALLBACKS) {
        if (staticCallee(callee, name) !== object) continue;
        const rowsList = node.arguments[0] === undefined ? null : listOf(node.arguments[0] as AnyNode);
        const fn = node.arguments[1] as AnyNode | undefined;
        if (rowsList !== null && fn !== undefined && isFunctionNode(fn)) rowParam(rowsList, fn.params[0] as AnyNode | undefined, fn.body as AnyNode);
      }
    }
    if (thisIsState && node.type === 'ForOfStatement') {
      const list = listOf(node.right as AnyNode);
      const left = node.left as AnyNode;
      const param = left.type === 'VariableDeclaration' ? left.declarations[0]?.id as AnyNode | undefined : left;
      if (list !== null) rowParam(list, param, node.body as AnyNode);
    }
    forEachChild(node, (child) => walk(child, thisIsState));
  };
  walk(wrapper.body as AnyNode, true);
  return out;
}

// ============================================================
// getter の中のウィンドウと文書の読み（継ぎ目アプリ town-archive）
// ============================================================

/** The objects a window global can be read through (`window.innerWidth`, `globalThis.scrollY`). */
const WINDOW_HOLDERS = new Set(['window', 'globalThis', 'self']);
/** The window's own values that change while the page is open. */
const WINDOW_VALUES: ReadonlyMap<string, AmbientReadKind> = new Map([
  ['innerWidth', 'size'], ['innerHeight', 'size'], ['outerWidth', 'size'], ['outerHeight', 'size'],
  ['devicePixelRatio', 'pixelRatio'],
  ['scrollX', 'scroll'], ['scrollY', 'scroll'], ['pageXOffset', 'scroll'], ['pageYOffset', 'scroll'],
]);
/** `document.<one of these>.<member>`: the elements whose box is the viewport's (or the page's). */
const DOCUMENT_ELEMENTS = new Set(['documentElement', 'body', 'scrollingElement']);
const ELEMENT_VALUES: ReadonlyMap<string, AmbientReadKind> = new Map([
  ['clientWidth', 'size'], ['clientHeight', 'size'], ['scrollTop', 'scroll'], ['scrollLeft', 'scroll'],
]);
const DOCUMENT_VALUES: ReadonlyMap<string, AmbientReadKind> = new Map([['visibilityState', 'visibility'], ['hidden', 'visibility']]);

/** The spellings `findAmbientRead` looks for (a cheap gate before parsing). */
export const AMBIENT_READ_SPELLING = /\b(?:(?:inner|outer|client)(?:Width|Height)|devicePixelRatio|scroll[XY]|page[XY]Offset|scroll(?:Top|Left)|matchMedia|onLine|visibilityState|hidden)\b/;

/** What a static chain from a global reads, or null (`names` is the chain without `window.` / `globalThis.`). */
function ambientKindOf(names: readonly string[]): AmbientReadKind | null {
  if (names.length === 1) return WINDOW_VALUES.get(names[0]) ?? null;
  if (names[0] === 'navigator') return names.length === 2 && names[1] === 'onLine' ? 'online' : null;
  if (names[0] !== 'document') return null;
  if (names.length === 2) return DOCUMENT_VALUES.get(names[1]) ?? null;
  return names.length === 3 && DOCUMENT_ELEMENTS.has(names[1]) ? ELEMENT_VALUES.get(names[2]) ?? null : null;
}

/**
 * getter 本体の中の、state ではないウィンドウと文書の読みの最初の位置・原文・種類。依存として登録されないので、getter は
 * 最初の値を持ち続ける — 幅から列数を決める getter は、リサイズしても変わらない（継ぎ目アプリ town-archive）。
 *
 * 拾う形（`window.` / `globalThis.` / `self.` 越しでも）: `innerWidth` / `innerHeight` / `outerWidth` / `outerHeight`・
 * `devicePixelRatio`・`scrollX` / `scrollY` / `pageXOffset` / `pageYOffset`・`matchMedia(…)` の呼び出し・`navigator.onLine`・
 * `document.documentElement` / `document.body` / `document.scrollingElement` の `clientWidth` / `clientHeight` /
 * `scrollTop` / `scrollLeft`・`document.visibilityState` / `document.hidden`。入れ子の関数の中も見る（`filter` の
 * コールバックは getter の評価の中で走る）。
 *
 * 黙る形: 起点の名前（`innerWidth`・`window`・`document` …）を本体が束縛している（引数・宣言・catch の引数・関数や
 * class の名前）か、モジュールのトップレベルが束縛している（`outer`）とき。メンバーの名前としての同じ綴り
 * （`this.innerWidth`・`el.scrollTop`・`{ scrollY: 0 }`）は読みではない。パースできなければ null。
 */
export function findAmbientRead(
  body: string,
  outer: ReadonlySet<string> = new Set(),
): { start: number; end: number; text: string; kind: AmbientReadKind } | null {
  let program: AnyNode;
  try {
    program = parseErasingTypes(PREFIX + body + SUFFIX, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return null;
  }
  const wrapper = unwrapWrapper(program);
  if (wrapper === null) return null;
  const bound = new Set<string>(outer);
  const scan = (node: AnyNode): void => {
    if (isFunctionNode(node)) {
      if (node.type === 'FunctionDeclaration' && node.id !== null) bound.add(node.id.name);
      for (const param of node.params) bindingNames(param, bound);
    } else if (node.type === 'VariableDeclarator') bindingNames(node.id, bound);
    else if (node.type === 'CatchClause' && node.param !== null && node.param !== undefined) bindingNames(node.param, bound);
    else if (node.type === 'ClassDeclaration' && node.id !== null) bound.add(node.id.name);
    forEachChild(node, scan);
  };
  scan(wrapper.body);

  /** The chain of static names from a global (`window.document.body.scrollTop` → document, body, scrollTop), or null. */
  const globalChain = (node: AnyNode): string[] | null => {
    const names: string[] = [];
    let current = unwrapChain(node);
    while (current.type === 'MemberExpression') {
      const property = current.property;
      if (!current.computed && property.type === 'Identifier') names.unshift(property.name);
      else if (current.computed && property.type === 'Literal' && typeof property.value === 'string') names.unshift(property.value);
      else return null;
      current = unwrapChain(current.object as AnyNode);
    }
    if (current.type !== 'Identifier' || bound.has(current.name)) return null;
    names.unshift(current.name);
    while (names.length > 1 && WINDOW_HOLDERS.has(names[0])) names.shift();
    return names;
  };

  let found: { start: number; end: number; text: string; kind: AmbientReadKind } | null = null;
  const source = (node: AnyNode): string => (PREFIX + body).slice(node.start, node.end);
  const at = (node: AnyNode, kind: AmbientReadKind, text: string): void => {
    found = { start: node.start - PREFIX.length, end: node.end - PREFIX.length, text, kind };
  };
  const walk = (node: AnyNode): void => {
    if (found !== null) return;
    if (node.type === 'CallExpression') {
      // `matchMedia("(max-width: 600px)")`: what it gives is the query's state at the time of the call
      const chain = globalChain(node.callee as AnyNode);
      if (chain !== null && chain.length === 1 && chain[0] === 'matchMedia') {
        at(node.callee as AnyNode, 'media', `${source(node.callee as AnyNode)}(…)`);
        return;
      }
    }
    if (node.type === 'Identifier' || node.type === 'MemberExpression') {
      const chain = globalChain(node);
      const kind = chain === null ? null : ambientKindOf(chain);
      if (kind !== null) { at(node, kind, source(node)); return; }
    }
    if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' && node.init !== null && node.init !== undefined) {
      // `const { innerWidth } = window` / `const { hidden } = document`: the same read, destructured
      const chain = globalChain(node.init);
      if (chain !== null) {
        const prefix = chain.length === 1 && WINDOW_HOLDERS.has(chain[0]) ? [] : chain;
        for (const property of node.id.properties) {
          if (property.type !== 'Property' || property.computed) continue;
          const key = property.key.type === 'Identifier' ? property.key.name
            : property.key.type === 'Literal' && typeof property.key.value === 'string' ? property.key.value : null;
          const kind = key === null ? null : ambientKindOf([...prefix, key]);
          if (kind !== null) { at(property.key, kind, `${source(node.init)}.${key}`); return; }
        }
      }
    }
    if (node.type === 'MemberExpression') {
      // a member's name is not a read of the global (`this.innerWidth`, `el.scrollTop`)
      walk(node.object as AnyNode);
      if (node.computed) walk(node.property as AnyNode);
      return;
    }
    if (node.type === 'Property' || node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') {
      // nor is a key (`{ scrollY: 0 }`); a shorthand's value is (`{ scrollY }`)
      if (node.computed) walk(node.key as AnyNode);
      if (node.value !== null && node.value !== undefined) walk(node.value as AnyNode);
      return;
    }
    // (a label is a name, not a read)
    if (node.type === 'LabeledStatement') { walk(node.body); return; }
    if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') return;
    forEachChild(node, walk);
  };
  walk(wrapper.body);
  return found;
}

/**
 * モジュールのトップレベルが束縛する名前（import・`const` / `let` / `var`・関数と class の宣言、`export` 付きも）。
 * getter の中の同じ名前はグローバルではなく、その束縛を読む。パースできなければ空（TypeScript の構文は型を消して読む — typeErasure.ts）。
 */
export function moduleBindingNames(script: string): ReadonlySet<string> {
  const names = new Set<string>();
  let program: AnyNode;
  try {
    program = parseErasingTypes(script, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, allowAwaitOutsideFunction: true });
  } catch {
    return names;
  }
  if (program.type !== 'Program') return names;
  for (const statement of program.body as AnyNode[]) {
    if (statement.type === 'ImportDeclaration') {
      for (const specifier of statement.specifiers) names.add(specifier.local.name);
      continue;
    }
    const declaration = statement.type === 'ExportNamedDeclaration' && statement.declaration ? statement.declaration as AnyNode : statement;
    if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) bindingNames(declarator.id, names);
    } else if ((declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') && declaration.id) {
      names.add(declaration.id.name);
    }
  }
  return names;
}
