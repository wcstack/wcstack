/**
 * jsdocType.ts
 *
 * state スクリプトの JSDoc `@type` / `@typedef` の型表現を読む。
 *
 * 目的は**形**を知ること: `fetch` や `<wcs-storage>` から届くリストは初期値が `null` / `[]` で、
 * 行のフィールドが値からは読めない。`/** @type {{ id: number, name: string }[] | null} *\/` や
 * `@typedef` で名前を付けた型を書けば、その行の形（`catalog.*.id`）と型ヒントを候補に載せられる。
 *
 * 読むのは TypeScript / Closure の JSDoc 型の部分集合:
 *   - 名前（`string` / `number` / `boolean` / `null` / `undefined` / `object` / `any` / 任意の識別子・`a.B`）
 *   - オブジェクト型 `{ id: number, name?: string }`（区切りは `,` / `;`、キーは識別子か引用符付き）
 *   - 配列 `T[]` / `Array<T>` / `Array.<T>` / `ReadonlyArray<T>`
 *   - 合併 `A | B`、括弧 `(A | B)[]`、`?T`（`T | null`）、`!T`（`T`）
 *   - 交差 `A & B` — 形を知るためには合併と同じに読む（オブジェクトの構成員のフィールドを合わせる）。
 *     getter の `@returns {(Ticket & { messages: Message[] }) | null}` の形（docs/seam-apps.md、shift-desk）
 *   - 索引シグネチャ `{ [key: string]: T }`・`Record<string, T>`・Closure の `Object<string, T>` / `Object.<string, T>`
 *     — 任意のキーを持つオブジェクト（`index`）。その下のパスは開いている（どのキーも在りうる）: 候補を作らず、
 *     stateAnalyzer がそのパスを「下が分からない」に載せる — stateSchema の `{}` の下と同じ（継ぎ目アプリ
 *     community-hall の `/** @returns {Record<string, boolean>} *\/ get soldOut()`）。キーが文字列リテラルの合併の
 *     `Record<"a" | "b", T>` はその名前のフィールド。`Readonly<T>` / `Partial<T>` / `Required<T>` は T の形。
 * それ以外（関数型・リテラル型・ほかの総称）は `unknown` に畳み、形を作らない。
 * 読めない表現は全体を null にする — 推測で形を作らない（偽の候補で本物の誤りを隠さないため）。
 *
 * pure（DOM / vscode 非依存）。
 */

export type JsDocType =
  | { readonly kind: 'name'; readonly name: string }
  /** A literal type (`"approved"`, `3`, `true`): a string literal union is a finite set of values (wcs/filter-arg-enum). */
  | { readonly kind: 'literal'; readonly value: string | number | boolean }
  /** `index`: 索引シグネチャの値の型（任意のキーを持つ — `Record<string, T>`）。無ければ undefined。 */
  | { readonly kind: 'object'; readonly fields: readonly JsDocField[]; readonly index?: JsDocType }
  | { readonly kind: 'array'; readonly element: JsDocType }
  | { readonly kind: 'union'; readonly members: readonly JsDocType[] }
  | { readonly kind: 'unknown' };

export interface JsDocField {
  readonly name: string;
  readonly type: JsDocType;
}

/** `@typedef` で付けた名前 → 型。 */
export type JsDocTypedefs = ReadonlyMap<string, JsDocType>;

const UNKNOWN: JsDocType = { kind: 'unknown' };

/**
 * The name a type of another module is read as: `import("./api.ts").Reservation` (the specifier as written, in double
 * quotes). typeImports.ts resolves such names into the typedefs; one it cannot resolve is a type the lint cannot read.
 */
export function importTypeName(specifier: string, name: string): string {
  return `import("${specifier}").${name}`;
}

/** Whether a name is one `importTypeName` made. */
export function isImportTypeName(name: string): boolean {
  return name.startsWith('import("');
}
const NULL_TYPE: JsDocType = { kind: 'name', name: 'null' };
const ARRAY_GENERICS = new Set(['Array', 'ReadonlyArray']);
/** 任意のキーのオブジェクトを作る総称（キーの型・値の型の 2 引数）: TypeScript の `Record`、Closure の `Object`。 */
const INDEX_GENERICS = new Set(['Record', 'Object']);
/** 引数の形をそのまま持つ総称（パスの在りかは変えない）。 */
const SAME_SHAPE_GENERICS = new Set(['Readonly', 'Partial', 'Required']);
/** 名前の解決（`@typedef` の連鎖）の深さの上限。自己参照で回り続けないため。 */
const MAX_RESOLVE_DEPTH = 8;

// ============================================================
// 型表現のパース
// ============================================================

type Token =
  | { readonly t: 'name'; readonly v: string }
  | { readonly t: 'string'; readonly v: string }
  | { readonly t: 'number'; readonly v: number }
  | { readonly t: 'punct'; readonly v: string };

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    // `=>` は関数型 — 形を持たない。トークン化だけ通し、パーサが unknown に畳む
    if (ch === '=' && text[i + 1] === '>') { tokens.push({ t: 'punct', v: '=>' }); i += 2; continue; }
    if ('{}[]<>()|&,;:?!*.='.includes(ch)) { tokens.push({ t: 'punct', v: ch }); i++; continue; }
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, i + 1);
      if (end === -1) return null;
      tokens.push({ t: 'string', v: text.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const num = /^-?\d+(?:\.\d+)?/.exec(text.slice(i));
    if (num) { tokens.push({ t: 'number', v: Number(num[0]) }); i += num[0].length; continue; }
    const name = /^[$A-Za-z_][$\w]*/.exec(text.slice(i));
    if (name) { tokens.push({ t: 'name', v: name[0] }); i += name[0].length; continue; }
    return null;
  }
  return tokens;
}

/**
 * JSDoc の型表現（`@type {…}` の波括弧の中身）をパースする。読めなければ null。
 */
export function parseJsDocType(text: string, options: { readonly typescript?: boolean } = {}): JsDocType | null {
  const tokens = tokenize(text);
  if (tokens === null || tokens.length === 0) return null;
  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const isPunct = (v: string): boolean => {
    const token = tokens[pos];
    return token !== undefined && token.t === 'punct' && token.v === v;
  };
  const expect = (v: string): boolean => {
    if (!isPunct(v)) return false;
    pos++;
    return true;
  };

  const parseUnion = (): JsDocType | null => {
    expect('|'); // 先頭の `|`（`| A | B`）を許す
    const members: JsDocType[] = [];
    for (;;) {
      const member = parsePostfix();
      if (member === null) return null;
      members.push(member);
      // `A & B`: the parts join the members (their fields are merged like a union's)
      if (expect('&')) continue;
      if (!expect('|')) break;
    }
    // 関数型 `(a: T) => U` の `=>` 以降は形を持たない
    if (isPunct('=>')) {
      pos++;
      if (parseUnion() === null) return null;
      return UNKNOWN;
    }
    return members.length === 1 ? members[0] : { kind: 'union', members };
  };

  const parsePostfix = (): JsDocType | null => {
    let type = parsePrimary();
    if (type === null) return null;
    while (isPunct('[') && tokens[pos + 1]?.t === 'punct' && (tokens[pos + 1] as { v: string }).v === ']') {
      pos += 2;
      type = { kind: 'array', element: type };
    }
    return type;
  };

  const parsePrimary = (): JsDocType | null => {
    const token = peek();
    if (token === undefined) return null;
    if (token.t === 'string' || token.t === 'number') { pos++; return { kind: 'literal', value: token.v }; }
    if (token.t === 'punct') {
      if (token.v === '{') return parseObject();
      if (token.v === '(') {
        pos++;
        // `()` は引数の無い関数型の頭
        if (expect(')')) return isPunct('=>') ? UNKNOWN : null;
        const inner = parseUnion();
        if (inner === null) return null;
        // `(a: T, b: U) => V` の引数列は形を持たない — 閉じ括弧まで読み飛ばす
        if (isPunct(':') || isPunct(',')) {
          if (!skipUntilClose('(', ')')) return null;
          return UNKNOWN;
        }
        return expect(')') ? inner : null;
      }
      if (token.v === '?') {
        pos++;
        // 単独の `?`（Closure の任意型）
        const next = peek();
        if (next === undefined || (next.t === 'punct' && ['|', ',', ';', ')', '>', ']', '}', '='].includes(next.v))) return UNKNOWN;
        const inner = parsePostfix();
        return inner === null ? null : { kind: 'union', members: [inner, NULL_TYPE] };
      }
      if (token.v === '!') { pos++; return parsePostfix(); }
      if (token.v === '*') { pos++; return UNKNOWN; }
      return null;
    }
    // 名前（`a.B` の連結を含む）
    pos++;
    if (token.v === 'true' || token.v === 'false') return { kind: 'literal', value: token.v === 'true' };
    let name = token.v;
    // `import("./api.ts").Reservation`: a type of another module, named as one (importTypeName) — typeImports.ts reads it
    if (name === 'import' && isPunct('(')) {
      const spec = tokens[pos + 1];
      if (spec?.t !== 'string' || tokens[pos + 2]?.t !== 'punct' || (tokens[pos + 2] as { v: string }).v !== ')') return null;
      pos += 3;
      const members: string[] = [];
      while (isPunct('.') && tokens[pos + 1]?.t === 'name') {
        members.push((tokens[pos + 1] as { v: string }).v);
        pos += 2;
      }
      // (the module itself, `import("./x")` alone, is a namespace — no shape)
      if (members.length === 0) return UNKNOWN;
      name = importTypeName(spec.v, members.join('.'));
    }
    while (isPunct('.') && tokens[pos + 1]?.t === 'name') {
      name += '.' + (tokens[pos + 1] as { v: string }).v;
      pos += 2;
    }
    // `typeof x` / `keyof T` は形を持たない
    if ((name === 'typeof' || name === 'keyof') && peek()?.t === 'name') {
      pos++;
      return UNKNOWN;
    }
    // `function(…)` は Closure の関数型
    if (name === 'function' && isPunct('(')) {
      pos++;
      if (!skipUntilClose('(', ')')) return null;
      if (expect(':')) { if (parsePostfix() === null) return null; }
      return UNKNOWN;
    }
    // 総称 `Array<T>` / `Array.<T>`
    if (isPunct('.') && tokens[pos + 1]?.t === 'punct' && (tokens[pos + 1] as { v: string }).v === '<') pos++;
    if (isPunct('<')) {
      pos++;
      // `Record<"a" | "b", T>`: the keys of a union of string literals are fields of that name
      if (name === 'Record') {
        const literal = parseLiteralKeyRecord();
        if (literal !== undefined) return literal;
      }
      const args: JsDocType[] = [];
      for (;;) {
        const arg = parseUnion();
        if (arg === null) return null;
        args.push(arg);
        if (!expect(',')) break;
      }
      if (!expect('>')) return null;
      if (ARRAY_GENERICS.has(name) && args.length === 1) return { kind: 'array', element: args[0] };
      // any key (`Record<string, T>`, `Object.<string, T>`): open below — the key type is not read further
      if (INDEX_GENERICS.has(name) && args.length === 2) return { kind: 'object', fields: [], index: args[1] };
      if (SAME_SHAPE_GENERICS.has(name) && args.length === 1) return args[0];
      return UNKNOWN;
    }
    return { kind: 'name', name };
  };

  /**
   * `Record<` の後: キーが文字列リテラルの合併（`"a" | "b"`）なら、その名前のフィールドのオブジェクトを読んで `>` まで
   * 進む。そうでなければ位置を戻して undefined（ふつうの総称として読む）。
   */
  const parseLiteralKeyRecord = (): JsDocType | null | undefined => {
    const start = pos;
    const keys: string[] = [];
    expect('|');
    for (;;) {
      const token = peek();
      if (token === undefined || token.t !== 'string') break;
      keys.push(token.v);
      pos++;
      if (!expect('|')) break;
    }
    if (keys.length === 0 || !expect(',')) {
      pos = start;
      return undefined;
    }
    const value = parseUnion();
    if (value === null || !expect('>')) return null;
    return { kind: 'object', fields: keys.map((name) => ({ name, type: value })) };
  };

  const parseObject = (): JsDocType | null => {
    pos++; // `{`
    const fields: JsDocField[] = [];
    let index: JsDocType | undefined;
    while (!isPunct('}')) {
      // TypeScript's `readonly id: number` / `readonly [k: string]: T` (an interface's member): the modifier is dropped
      const modified = tokens[pos + 1];
      if (peek()?.t === 'name' && (peek() as { v: string }).v === 'readonly' && modified !== undefined
        && (modified.t === 'name' || modified.t === 'string' || (modified.t === 'punct' && modified.v === '['))) pos++;
      const key = peek();
      if (key === undefined) return null;
      // 索引シグネチャ `[key: string]: T`（写像型 `[K in Keys]?: T` も）: 任意のキー — 下は開いている（`index`）
      if (key.t === 'punct' && key.v === '[') {
        pos++;
        if (!skipUntilClose('[', ']')) return null;
        expect('?');
        if (!expect(':')) return null;
        const value = parseUnion();
        if (value === null) return null;
        index = index === undefined ? value : { kind: 'union', members: [index, value] };
      } else {
        if (key.t !== 'name' && key.t !== 'string') return null;
        pos++;
        expect('?');
        // a method signature of a TypeScript declaration (`toString(): string` in an interface) holds no data: skipped
        // (in a JSDoc type it stays unreadable — the shape is not guessed)
        if (options.typescript === true && (isPunct('(') || isPunct('<'))) {
          if (!skipMember()) return null;
        } else {
          if (!expect(':')) return null;
          const type = parseUnion();
          if (type === null) return null;
          fields.push({ name: key.v, type });
        }
      }
      // members are separated by `,` / `;`, or by a line break only (an interface): a key may follow directly
      if (!expect(',') && !expect(';') && !startsMember()) break;
    }
    return expect('}') ? { kind: 'object', fields, ...(index !== undefined ? { index } : {}) } : null;
  };

  /** Skips a member up to its separator (`,` / `;`) or the object's `}`, not consuming either. */
  const skipMember = (): boolean => {
    let depth = 0;
    while (pos < tokens.length) {
      const token = tokens[pos];
      if (token.t === 'punct') {
        if (depth === 0 && (token.v === ',' || token.v === ';' || token.v === '}')) return true;
        if (token.v === '(' || token.v === '[' || token.v === '{' || token.v === '<') depth++;
        else if (token.v === ')' || token.v === ']' || token.v === '}' || token.v === '>') depth--;
      }
      pos++;
    }
    return false;
  };

  /** Whether the next tokens start an object member (`key:`, `key?:`, `"key":`, `[k: string]:`, `readonly key`, `m(`). */
  const startsMember = (): boolean => {
    const token = peek();
    const after = tokens[pos + 1];
    if (token === undefined || after === undefined) return false;
    if (token.t === 'punct') return token.v === '[';
    if (token.t !== 'name' && token.t !== 'string') return false;
    if (after.t === 'punct') return [':', '?', '(', '<'].includes(after.v);
    return token.t === 'name' && token.v === 'readonly' && (after.t === 'name' || after.t === 'string');
  };

  /** 開き括弧（現在位置）から、対応する閉じ括弧の直後まで進む。 */
  const skipUntilClose = (open: string, close: string): boolean => {
    let depth = 0;
    while (pos < tokens.length) {
      const token = tokens[pos++];
      if (token.t !== 'punct') continue;
      if (token.v === open) depth++;
      else if (token.v === close) {
        if (depth === 0) return true;
        depth--;
      }
    }
    return false;
  };

  // skipUntilClose は開き括弧を消費した後に呼ぶ（depth 0 の閉じ括弧で止まる）
  const type = parseUnion();
  if (type === null || pos !== tokens.length) return null;
  return type;
}

// ============================================================
// JSDoc コメントの読み出し
// ============================================================

/** スクリプト中の JSDoc コメント 1 つ（`start` は `/**` の位置、`end` は `*\/` の直後）。 */
export interface JsDocComment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * スクリプトの JSDoc コメント（`/**` で始まるブロックコメント）を順に返す。
 * `scan` はコメント・文字列の中身を空白にした鏡像（文字列の中の `/**` を拾わないため。
 * 鏡像に残るのは `/*` と `*\/` だけなので、3 文字目の `*` は原文で確かめる）。
 */
export function findJsDocComments(script: string, scan: string): JsDocComment[] {
  const out: JsDocComment[] = [];
  let from = 0;
  for (;;) {
    const start = scan.indexOf('/*', from);
    if (start === -1) break;
    const close = scan.indexOf('*/', start + 2);
    if (close === -1) break;
    from = close + 2;
    if (script[start + 2] === '*') out.push({ start, end: close + 2, text: script.slice(start, close + 2) });
  }
  return out;
}

/**
 * JSDoc コメントの `@<tag> {…}` の型表現（波括弧の中身）を返す。無ければ null。
 */
export function readJsDocTagType(comment: string, tag: 'type' | 'typedef'): string | null {
  return readBracedType(comment, tag)?.type.trim() ?? null;
}

/**
 * `@<tag> {` の位置から、波括弧の釣り合いを取って型表現を取り出す。
 * 複数行の JSDoc の行頭 `*` は空白に置き換える。`from` はコメントの中で探し始める位置（同じタグの 2 つ目以降を読む）。
 */
function readBracedType(comment: string, tag: string, from = 0): { type: string; end: number } | null {
  const tagRegex = new RegExp(`@${tag}\\s*\\{`, 'g');
  tagRegex.lastIndex = from;
  const tagMatch = tagRegex.exec(comment);
  if (!tagMatch) return null;
  return readBracesAt(comment, tagMatch.index + tagMatch[0].length - 1);
}

/** The type expression in the braces that open at `open` (balanced), and the offset after the closing brace. */
function readBracesAt(comment: string, open: number): { type: string; end: number } | null {
  let depth = 0;
  for (let i = open; i < comment.length; i++) {
    const ch = comment[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const type = comment.slice(open + 1, i).replace(/\n\s*\*(?!\/)/g, '\n ');
        return { type, end: i + 1 };
      }
    }
  }
  return null;
}

/**
 * プロパティの直前（空白だけを挟む）にある JSDoc コメントの `@type {…}` の型表現を返す。
 * `/** @type {T} *\/` の 1 行でも、説明文を含む複数行の JSDoc でもよい。
 */
export function readJsDocTypeBefore(content: string, propIndex: number): string | undefined {
  const comment = jsDocCommentBefore(content, propIndex);
  return comment === undefined ? undefined : readBracedType(comment, 'type')?.type.trim();
}

/**
 * getter の直前（空白だけを挟む）にある JSDoc コメントの、getter の結果の型表現を返す — `@returns {…}`（`@return` も）、
 * 無ければ `@type {…}`。
 * getter の本体から形を読めないとき（`{ ...r, ...live }`・早い `return []` の後の `[x].map(…)`）、
 * 作者が書いた戻りの型が唯一の手掛かり（docs/seam-apps.md、shift-desk）。`@type` も同じに読む — データのキーに書く
 * `@type` を getter にも書くのが自然で、読まないと宣言が黙って効かなかった（継ぎ目アプリ music-room）。
 */
export function readJsDocReturnsBefore(content: string, propIndex: number): string | undefined {
  const comment = jsDocCommentBefore(content, propIndex);
  if (comment === undefined) return undefined;
  return (readBracedType(comment, 'returns') ?? readBracedType(comment, 'return') ?? readBracedType(comment, 'type'))?.type.trim();
}

function jsDocCommentBefore(content: string, propIndex: number): string | undefined {
  let end = propIndex;
  while (end > 0 && /\s/.test(content[end - 1])) end--;
  if (!content.startsWith('*/', end - 2)) return undefined;
  const start = content.lastIndexOf('/*', end - 2);
  if (start === -1 || content[start + 2] !== '*') return undefined;
  return content.slice(start, end);
}

/**
 * スクリプトの JSDoc コメントから `@typedef {T} Name` を集める。1 つのコメントに `@typedef` がいくつあっても、すべて読む
 * （型をまとめて 1 つのブロックに書く形 — 先頭の 1 つしか読まないと、残りの型で宣言した行のフィールドが偽の
 * `wcs/binding-path-missing` になった: 継ぎ目アプリ town-archive）。読めない型表現の `@typedef` は飛ばして次へ進む。
 * 同じ名前が 2 度あれば後の宣言が勝つ（JavaScript の評価順ではなく、単に後勝ち）。
 *
 * The other common form is read too: `@typedef {object} Node` (or `{Object}`, or no type at all) followed by
 * `@property {string} id` lines — the type is an object with those fields. Up to 5.0.0-rc.2 only the
 * `@typedef {{ id: string }} Node` form was read, and `Node` stayed a plain `object`: every row field bound under
 * `/** @type {Node[]} *\/ items: []` was a false `wcs/binding-path-missing` (the org-planner seam app). A dotted
 * name (`@property {string} owner.name`, `@property {string} members[].id`) is a field of the field before the dot,
 * as TypeScript reads it; `[name]` / `[name=default]` (optional) is the field `name`. A `@property` whose type
 * cannot be read leaves the typedef unread, as a `{{ … }}` that cannot be read does.
 */
export function collectJsDocTypedefs(script: string, scan: string): Map<string, JsDocType> {
  const typedefs = new Map<string, JsDocType>();
  for (const { text: comment } of findJsDocComments(script, scan)) {
    const tags = [...comment.matchAll(/@typedef\b/g)].map((m) => m.index);
    for (let i = 0; i < tags.length; i++) {
      const segmentEnd = i + 1 < tags.length ? tags[i + 1] : comment.length;
      let after = tags[i] + '@typedef'.length;
      // (no type: `@typedef Node` followed by `@property` lines)
      let type: JsDocType | undefined;
      if (/^\s*\{/.test(comment.slice(after, segmentEnd))) {
        const braced = readBracesAt(comment, comment.indexOf('{', after));
        if (braced === null || braced.end > segmentEnd) continue;
        const parsed = parseJsDocType(braced.type);
        if (parsed === null) continue;
        type = parsed;
        after = braced.end;
      }
      const name = /^\s*([$A-Za-z_][$\w]*)/.exec(comment.slice(after, segmentEnd));
      if (name === null) continue;
      // (`@property` lines do not change a type written out: `@typedef {{ id: number }} Row` stays that)
      if (type !== undefined && !isPlainObjectName(type)) {
        typedefs.set(name[1], type);
        continue;
      }
      const properties = readPropertyTags(comment.slice(after + name[0].length, segmentEnd));
      if (properties === null) continue;
      if (properties.length > 0) typedefs.set(name[1], { kind: 'object', fields: fieldsOfProperties(properties) });
      else if (type !== undefined) typedefs.set(name[1], type);
    }
  }
  return typedefs;
}

/** `object` / `Object` as a type name: an object whose fields the JSDoc lists with `@property`. */
function isPlainObjectName(type: JsDocType): boolean {
  return type.kind === 'name' && (type.name === 'object' || type.name === 'Object');
}

/** One `@property` (or `@prop`) tag: the field's name split at its dots (`members[]` keeps its `[]`), and its type. */
interface PropertyTag {
  readonly segments: readonly string[];
  readonly type: JsDocType;
}

/**
 * The `@property {T} name` / `@prop {T} name` tags of a typedef's part of a comment, in order. A tag with no type is
 * a field of any type; null when a tag's type cannot be read (the typedef is then not read at all).
 */
function readPropertyTags(text: string): PropertyTag[] | null {
  const out: PropertyTag[] = [];
  for (const tag of text.matchAll(/@prop(?:erty)?(?=[\s{])/g)) {
    let at = tag.index + tag[0].length;
    let type: JsDocType = UNKNOWN;
    const brace = /^\s*\{/.exec(text.slice(at));
    if (brace !== null) {
      const braced = readBracesAt(text, at + brace[0].length - 1);
      if (braced === null) return null;
      // (Closure's `{string=}` is an optional field of that type)
      const parsed = parseJsDocType(braced.type.trim().replace(/=$/, ''));
      if (parsed === null) return null;
      type = parsed;
      at = braced.end;
    }
    const name = /^\s*\[?\s*([$A-Za-z_][$\w]*(?:\[\])?(?:\.[$A-Za-z_][$\w]*(?:\[\])?)*)/.exec(text.slice(at));
    if (name === null) continue;
    out.push({ segments: name[1].split('.'), type });
  }
  return out;
}

/**
 * The fields the `@property` tags give, in the order their names first appear. A dotted name is a field of the field
 * before the dot: of its object when that one is `object` / `Object` (or not listed), of its rows when the name is
 * written `members[].id` and that one is a list of `object` (or not listed). Under a field of another type the dotted
 * names are not read (the field keeps its type).
 */
function fieldsOfProperties(properties: readonly PropertyTag[]): JsDocField[] {
  const order: string[] = [];
  const own = new Map<string, JsDocType>();
  const below = new Map<string, { rows: boolean; properties: PropertyTag[] }>();
  for (const property of properties) {
    const [head, ...rest] = property.segments;
    const rows = head.endsWith('[]');
    const name = rows ? head.slice(0, -2) : head;
    if (!order.includes(name)) order.push(name);
    if (rest.length === 0) {
      own.set(name, property.type);
      continue;
    }
    const group = below.get(name) ?? { rows, properties: [] };
    group.properties.push({ segments: rest, type: property.type });
    below.set(name, group);
  }
  return order.map((name) => {
    const base = own.get(name);
    const group = below.get(name);
    if (group === undefined) return { name, type: base ?? UNKNOWN };
    const inner: JsDocType = { kind: 'object', fields: fieldsOfProperties(group.properties) };
    if (group.rows) {
      const listOfObjects = base === undefined || (base.kind === 'array' && isPlainObjectName(base.element));
      return { name, type: listOfObjects ? { kind: 'array', element: inner } : base! };
    }
    return { name, type: base === undefined || isPlainObjectName(base) ? inner : base };
  });
}

// ============================================================
// 型の解釈
// ============================================================

/**
 * 名前を `@typedef` で解決し、合併を平らにした構成員を返す。
 * 解決できない名前（`string` も含む）はそのまま残る。
 */
export function flattenJsDocType(type: JsDocType, typedefs: JsDocTypedefs, depth = 0): JsDocType[] {
  if (type.kind === 'union') return type.members.flatMap((member) => flattenJsDocType(member, typedefs, depth));
  if (type.kind === 'name' && depth < MAX_RESOLVE_DEPTH) {
    const resolved = typedefs.get(type.name);
    if (resolved !== undefined) return flattenJsDocType(resolved, typedefs, depth + 1);
  }
  return [type];
}

/**
 * 型ヒント（`string` / `number` / `boolean` / `null` / `array` / `object` を `|` で結んだもの）。
 * 既存の推定（stateAnalyzer の inferTypeHint）と同じ語彙。ヒントにならない構成員は落とし、
 * 1 つも残らなければ undefined。
 */
export function jsDocTypeHint(type: JsDocType, typedefs: JsDocTypedefs = new Map()): string | undefined {
  const hints = new Set<string>();
  for (const member of flattenJsDocType(type, typedefs)) {
    if (member.kind === 'array') hints.add('array');
    else if (member.kind === 'object') hints.add('object');
    else if (member.kind === 'literal') hints.add(typeof member.value);
    else if (member.kind === 'name') {
      const lower = member.name.toLowerCase();
      if (lower === 'string' || lower === 'number' || lower === 'boolean' || lower === 'object') hints.add(lower);
      else if (lower === 'null' || lower === 'undefined') hints.add('null');
      // 要素の型を書かない `Array`（`{Array|null}`）も配列
      else if (lower === 'array' || lower === 'readonlyarray') hints.add('array');
    }
  }
  return hints.size === 0 ? undefined : [...hints].sort().join('|');
}

/** 型の形: 配列の要素（の合併）と、オブジェクトのフィールド（の合わせ）。 */
export interface JsDocShape {
  /** 配列の構成員があれば、その要素の型（複数あれば合併）。 */
  readonly element: JsDocType | null;
  /** オブジェクトの構成員のフィールド（同名は先勝ち）。 */
  readonly fields: readonly JsDocField[];
  /**
   * オブジェクトの構成員に索引シグネチャがあれば、その値の型（複数あれば合併）: 任意のキーを持つ — 下のパスは
   * 開いている。無ければ undefined。
   */
  readonly index?: JsDocType;
}

/**
 * The values a type allows when they are finitely many: every member a literal (`"pending" | "approved"`, `1 | 2`,
 * `true`) or `null` / `undefined` (both read as null). null when a member is anything else (`string`, an object).
 */
export function jsDocLiteralValues(type: JsDocType, typedefs: JsDocTypedefs): (string | number | boolean | null)[] | null {
  const values: (string | number | boolean | null)[] = [];
  for (const member of flattenJsDocType(type, typedefs)) {
    if (member.kind === 'literal') values.push(member.value);
    else if (member.kind === 'name' && (member.name === 'null' || member.name === 'undefined')) values.push(null);
    else return null;
  }
  return values.some((v) => v !== null) ? [...new Set(values)] : null;
}

export function jsDocShape(type: JsDocType, typedefs: JsDocTypedefs): JsDocShape {
  const elements: JsDocType[] = [];
  const fields: JsDocField[] = [];
  const indexes: JsDocType[] = [];
  for (const member of flattenJsDocType(type, typedefs)) {
    if (member.kind === 'array') elements.push(member.element);
    else if (member.kind === 'object') {
      for (const field of member.fields) {
        if (!fields.some((f) => f.name === field.name)) fields.push(field);
      }
      if (member.index !== undefined) indexes.push(member.index);
    }
  }
  const element = elements.length === 0 ? null : elements.length === 1 ? elements[0] : { kind: 'union' as const, members: elements };
  if (indexes.length === 0) return { element, fields };
  return { element, fields, index: indexes.length === 1 ? indexes[0] : { kind: 'union', members: indexes } };
}
