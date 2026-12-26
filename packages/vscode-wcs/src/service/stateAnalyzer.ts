/**
 * stateAnalyzer.ts
 *
 * HTML 内の <wcs-state> スクリプトからオブジェクトリテラルを解析し、
 * バインディング用のパス候補を生成する。
 *
 * TypeScript の AST パーサを使用せず、軽量な正規表現ベースで解析する。
 * 完全な精度は求めず、補完候補として有用なパスを高速に生成することを優先。
 */

/** パス候補 */
export interface PathCandidate {
  /** ドット区切りパス（例: "users.*.name"、"$command.play"） */
  path: string;
  /**
   * パスの種別（method は検証専用、補完候補には出さない）。
   * - command: `$commandTokens` 宣言から導出した `$command.<name>` パス
   * - eventToken: `$eventTokens` 宣言から導出したトークン名（`eventToken.<prop>:` の右辺）
   * - recursive: `**` を含む再帰 getter のキー（`nodes.**.total`）。オーサリング層専用の
   *   記号なので `data-wcs` には書けない（runtime は `wcs/recursion-unsupported` で throw）。
   *   検証だけが使う — 補完候補には出さない。
   * - recursionAnchor: `$recursion` 宣言そのもののマーカー。path はアンカーの `**` 形
   *   （`nodes.**`）、`repeat` に反復サブパスが入る。候補集合に載せることで、マウント
   *   接頭辞の付与・外部 state ファイルの解決といった既存の配管をそのまま通す。
   */
  kind: 'data' | 'computed' | 'method' | 'list' | 'command' | 'eventToken' | 'recursive' | 'recursionAnchor';
  /** 値の型ヒント（推定） */
  typeHint?: string;
  /** kind: 'recursionAnchor' のときだけ設定。反復サブパス（`children.*`）。 */
  repeat?: string;
  /**
   * 初期値リテラルの生テキスト（kind: 'data' のみ、トリム済み。例: "true"、"''"、"null"）。
   * シード値検査（trigger スロットの true シード / storage スロットの空文字シード等）が
   * 具体値を必要とするため typeHint とは別に公開する。JSON 由来のパスには付かない。
   */
  rawInitial?: string;
  /**
   * kind: 'computed' のときだけ、setter も宣言されていれば true（アクセサペア）。書き込みの
   * 受け口がある getter — `<wcs-storage>` の値を復元する形 — を見分ける検査が使う。
   */
  settable?: boolean;
  /**
   * sidecar manifest の `stateSchema` から導出した候補（analyzeSchemaPaths）。
   * 型は宣言された契約由来なので「確定」扱い — `for:` の非配列を error にする判定に使う。
   */
  fromSchema?: boolean;
  /**
   * The value of this data path is one the analyzer could not read: a name it could not follow to a literal (a call,
   * a computed expression, an import it cannot read — moduleValues.ts), or an expression written in place that is not
   * a literal (`team: init.team`, `errs: emptyErrs()`, `[1, 2].map(…)`; the rows of `[newRunner()]`). The path exists;
   * what is under it is unknown, so nothing under it is reported missing (statePathResolver's
   * `StatePathScopes.opaquePaths`). `name` is the name or the expression the value is written as (a long expression
   * shortened); `from` the specifier that name — an expression's first name — is imported from, when it is imported.
   * `spread` is set instead of `name` when the value is an object literal whose keys are read but for a spread it could
   * not read (`draft: { ...makeDraft() }`, as written): the object has keys the analyzer does not know. `type` is set
   * when a JSDoc type on the path names a type of another module it could not read (`import("./api.ts").Reservation`
   * where the file or the name is not read — typeImports.ts).
   */
  opaque?: { readonly name?: string; readonly from?: string; readonly spread?: string; readonly type?: string };
  /**
   * The JSDoc type declared for this path has an index signature — `Record<string, T>`, `{ [key: string]: T }` on a
   * getter's `@returns` / `@type` or a key's `@type`: any key exists below it. Nothing under it is reported missing
   * (statePathResolver's `StatePathScopes.opaquePaths`), as under a stateSchema's open object — and, unlike `opaque`,
   * nothing says so: the author declared it (the community-hall seam app).
   */
  openKeys?: true;
  /**
   * A JSDoc `@type` declares this data path's shape — on its key, or through the type of a key above it (a field of
   * `@type {{ value: Product | null }}`). The author says what is there, so the paths under it are checked against the
   * declaration even where the lint would otherwise not know the value: a slot an element's output writes
   * (statePathResolver's `StatePathScopes.outputSlots`).
   */
  typed?: true;
  /**
   * The values this path's type allows when they are finitely many — a stateSchema `enum` / `const` / `anyOf` of
   * consts, a JSDoc literal union (`"pending" | "approved"`) — with null for `null`. A comparison filter's literal
   * argument outside them is reported (wcs/filter-arg-enum).
   */
  literals?: readonly (string | number | boolean | null)[];
}

import type { JsonSchemaNode } from '../core/sidecar/types.js';
import { ModuleScope, parseTypeImport, type ModuleLocation, type ResolvedValue } from './moduleValues.js';
import {
  RECURSION_KEY,
  checkNodePath,
  hasRecursionWildcard,
  impliedStructurePaths,
  makeRecursionSpec,
  type RecursionSpec,
} from './recursionPaths.js';
import { withImportedTypes } from './typeImports.js';
import {
  collectJsDocTypedefs,
  flattenJsDocType,
  isImportTypeName,
  jsDocLiteralValues,
  jsDocShape,
  jsDocTypeHint,
  parseJsDocType,
  readJsDocReturnsBefore,
  readJsDocTypeBefore,
  type JsDocType,
  type JsDocTypedefs,
} from './jsdocType.js';

// ランタイム予約キー（@wcstack/state src/define.ts の reservedStateApi が正本）。
// トップレベルの `$` プレフィックスキーは宣言・API 名前空間でありデータパスにならない。
/** `$stream` が正式名。`$streams` は 3.x の旧名（4.0 は読み込み時に throw — wcs/declaration-alias）だが、値の実体化は続ける（束縛側に binding-path-missing を重ねない） */
const RESERVED_STREAMS_KEYS: ReadonlySet<string> = new Set(['$stream', '$streams']);
// 宣言そのものの検証（エントリの source / fold / initial）は analyzeStreamEntries が担う（旧名は wcs/declaration-alias）。
const RESERVED_STREAM_KEY = '$stream';
const RESERVED_COMMAND_TOKENS_KEY = '$commandTokens';
const RESERVED_EVENT_TOKENS_KEY = '$eventTokens';
const RESERVED_LIST_KEYS_KEY = '$listKeys';
// `$watch` はパスを新設しないので analyzeStatePaths では派生候補を作らない。
// 宣言そのものの検証（キーがパスとして成立するか）は analyzeWatchEntries が担う。
const RESERVED_WATCH_KEY = '$watch';
// `$scan: { <output>: { from | on, initial, fold, resetOn? } }`。3.x の宣言で、4.0 は読み込み時に throw する
// （scanDeclarationValidator が `wcs/scan-declaration-invalid` で報告する）。出力の値プロパティは 3.x と同じく
// 実体化したままにする — 束縛側に `wcs/binding-path-missing` を重ねて、直す場所を 1 つから増やさないため。
const RESERVED_SCAN_KEY = '$scan';
// `$recursion: { "<anchor>": "<repeat>" }`。`$listKeys` と同じく**構造を実体化する**宣言
// （宣言だけで `nodes` / `nodes.*.children` の存在が確定する）ので後処理で候補を足す。
// 宣言そのものの検証は analyzeRecursionDeclaration + recursionValidator が担う。
const RESERVED_RECURSION_KEY = RECURSION_KEY;

/**
 * export default { ... } のオブジェクトリテラルからパス候補を生成する。
 *
 * @param scriptContent - <script type="module"> の内容
 * @returns パス候補の配列
 */
export function analyzeStatePaths(scriptContent: string, location?: ModuleLocation): PathCandidate[] {
  const root = locateDefaultExportObject(scriptContent);
  if (!root || !root.content) return [];

  const paths: PathCandidate[] = [];
  // the names the keys' values are written as (`{ lang, t }`, `items: ITEMS`) resolve in the module, and through
  // its imports where it has a location (moduleValues.ts)
  const scope = new ModuleScope(scriptContent, location);
  const topLevelProps = withShorthands(root.content, parseTopLevelProperties(root.content));
  // `$streams` の値プロパティ実体化はループ後に処理する（明示宣言されたプロパティが優先）
  const pendingStreamValues: PropertyInfo[] = [];
  // `$listKeys` のリストパス実体化も同様に後処理（明示宣言・$streams 実体化が優先）
  const pendingListKeys: PropertyInfo[] = [];
  // `$recursion` が含意する構造パスも後処理（明示宣言が優先）
  const recursionSpec = specFromRecursionValue(topLevelProps.find(p => p.name === RESERVED_RECURSION_KEY));
  // 同じキーを 2 度書いた宣言は、オブジェクトリテラルの評価順どおりに畳む（後の宣言が勝つ）
  const effectiveDescriptors = effectiveTopLevelDescriptors(topLevelProps);
  // JSDoc `@typedef` の名前（`/** @type {Product[] | null} */` の `Product` を形に解決する）
  const localTypedefs: JsDocTypedefs = scriptContent.includes('@typedef')
    ? collectJsDocTypedefs(scriptContent, maskCommentsAndStrings(scriptContent))
    : new Map();
  // the types the JSDoc names in other modules (`import("./api.ts").Reservation` — typeImports.ts), read through the reader
  const typedefs = scriptContent.includes('import') ? withImportedTypes(localTypedefs, scriptContent, location) : localTypedefs;

  for (const prop of topLevelProps) {
    // トップレベルの `$` プレフィックスキーは予約名（$streams/$scan/$commandTokens/$eventTokens/
    // $listKeys/$watch/$on/$bindables/$connectedCallback 等）。データパスにせず宣言由来の
    // 候補だけを導出する。`$watch` は既存パスを購読するだけで新しいパスを作らないため、
    // `$streams` / `$scan`（値プロパティを実体化する）と違い個別処理は要らない。
    if (prop.name.startsWith('$')) {
      collectReservedKeyPaths(prop, paths, pendingStreamValues, pendingListKeys);
      continue;
    }

    const effective = effectiveDescriptors.get(prop.name) as EffectiveDescriptor;
    if ((prop.kind === 'getter') !== (effective !== 'data')) {
      // 後に書いた同じキーの宣言に置き換えられた（データ → アクセサ、アクセサ → データ）
      continue;
    }

    if (prop.kind === 'method') {
      // メソッドはパス補完には含めないが、検証用に登録
      paths.push({ path: prop.name, kind: 'method' });
      continue;
    }

    if (prop.kind === 'getter') {
      // computed getter / setter: "users.*.ageCategory" のようなパス。
      // get/set のペアは同じパスを 2 度宣言するので候補は 1 つに畳む。
      // `**` を含むキーは**深さの族**を表す再帰 getter（`nodes.**.total`）。具体パスの
      // 存在判定に要るので候補には載せるが、補完（＝ data-wcs へ書く候補）には出さない。
      if (!paths.some(p => p.path === prop.name)) {
        const recursive = hasRecursionWildcard(prop.name);
        const settable = !recursive && effective !== 'data' && effective.set;
        // the result type an `@returns` / `@type` declares: its type hint and its finite values (the filter checks)
        const declared = prop.declaredType === undefined ? {} : declaredTypeFacts(prop.declaredType, typedefs);
        paths.push({ path: prop.name, kind: recursive ? 'recursive' : 'computed', ...(settable ? { settable } : {}), ...declared });
      }
      // `@returns {T}` / `@type {T}` が宣言する戻りの形（本体から読めた形は collectGetterResultShapes が足す）
      if (prop.declaredType !== undefined) pushDeclaredShapePaths(prop.name, prop.declaredType, paths, 0, typedefs);
      continue;
    }

    pushDataPropertyPaths(prop, paths, typedefs, scope);
  }

  // $streams / $scan 宣言による値プロパティの実体化（processStreamsDeclaration §1-3 /
  // materializeScanOutputs 相当）。
  // ユーザーが同名プロパティを明示宣言している場合は上書きしない。
  for (const streamValue of pendingStreamValues) {
    // `$eventTokens` の名前（kind: 'eventToken'）は `eventToken.<prop>:` の右辺でパスではないので、同名でも実体化する
    if (paths.some(p => p.path === streamValue.name && p.kind !== 'eventToken')) continue;
    pushDataPropertyPaths(streamValue, paths, typedefs, scope);
  }

  // $listKeys 宣言によるリストパスの実体化（processListKeysDeclaration §3 相当）。
  // $streams 実体化の後に走らせて、stream 由来のリストにキー宣言が付くケースも拾う。
  for (const listKeyEntry of pendingListKeys) {
    pushListKeyPaths(listKeyEntry, paths);
  }

  // $recursion 宣言による構造パスの実体化。宣言は「そのパスは再帰する木である」という
  // 作者の明示なので、初期値が `[]` で行の形が読めなくても `nodes` / `nodes.*` /
  // `nodes.*.children` / `nodes.*.children.*` は確定する（runtime の listPathsUpTo と同じ集合）。
  // アンカーのマーカーも候補に載せる — 深さを畳む照合（recursionPaths.matchesRecursion）が
  // 消費し、マウント接頭辞の付与も既存の配管に乗る。
  if (recursionSpec !== null) {
    if (!paths.some(p => p.path === recursionSpec.recursiveAnchor && p.kind === 'recursionAnchor')) {
      paths.push({ path: recursionSpec.recursiveAnchor, kind: 'recursionAnchor', repeat: recursionSpec.repeat });
    }
    for (const implied of impliedStructurePaths(recursionSpec)) {
      if (paths.some(p => p.path === implied.path)) continue;
      paths.push({ path: implied.path, kind: implied.kind, typeHint: implied.typeHint });
    }
  }

  // 行を足す / 置き換える代入式（`this.items = this.items.concat({ … })` 等）の行リテラルから
  // リスト行の形を補う。初期値が `[]` のリストは行フィールドが読めない（Issue #239）。
  // 明示宣言・$streams・$listKeys の候補が揃った後に走らせ、無いパスだけを足す。
  collectRowShapesFromAssignments(scriptContent, paths);

  // getter の戻り値の形（`get visible() { return this.todos.filter(…) }` の行、
  // `get summary() { return { total: … } }` の子）と、同じ読み方をした代入の右辺の形
  // （`this.rows = this.items.map(c => ({ … }))` の行、`this.errors = { date: "…" }` の子）。
  // 行の形が揃った後に走らせる — 写す元のリストの行が、上の代入式から分かることもあるため。
  collectGetterResultShapes(scriptContent, root.start, topLevelProps, effectiveDescriptors, paths);

  // A list whose rows nothing above could read, which the script changes in place (`this.rows.splice(0, n, ...rows)`,
  // `push(row)`, `this.rows[i] = row` — wcs/array-mutation / wcs/array-index-assign report those): its rows are open,
  // as under a key whose value is unread. Reporting each row field missing gave false lines of the same code as a
  // real typo, which taught the ledger-repair seam app's maintainer to ignore that code.
  markRowsChangedInPlace(scriptContent, paths);

  return paths;
}

/** `this.<key>` / `this["<path>"]` followed by a method that puts rows into the array in place. */
const ROWS_IN_PLACE_CALL = /\bthis\s*(?:\?\.|\.)\s*([\w$]+)\s*\??\.\s*(?:push|unshift|splice|fill)\s*\(|\bthis\s*(?:\?\.)?\s*\[\s*(["'])([^"']*)\2\s*\]\s*\??\.\s*(?:push|unshift|splice|fill)\s*\(/dg;
/** `this.<key>[i] = …` (an element assigned in place; not `==`). */
const ROWS_IN_PLACE_ASSIGN = /\bthis\s*(?:\?\.|\.)\s*([\w$]+)\s*(?:\?\.)?\s*\[(?!\s*["'])[^[\]]+\]\s*=(?!=)/dg;

/**
 * Marks the rows of a list (`<list>.*`) open (`openKeys`) when the analyzer read no field of them — no row literal, no
 * JSDoc type: only getters under the rows (`get "rows.*.label"()`) — and the script puts rows into the array in place.
 * Those rows have a shape the analyzer cannot see, so nothing under them is reported missing.
 */
function markRowsChangedInPlace(scriptContent: string, paths: PathCandidate[]): void {
  if (!/\b(?:push|unshift|splice|fill)\s*\(|\]\s*=(?!=)/.test(scriptContent)) return;
  const masked = maskCommentsAndStrings(scriptContent);
  const changed = new Set<string>();
  ROWS_IN_PLACE_CALL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ROWS_IN_PLACE_CALL.exec(masked)) !== null) {
    if (m[1] !== undefined) changed.add(m[1]);
    else if (m.indices?.[3] !== undefined) changed.add(scriptContent.slice(m.indices[3][0], m.indices[3][1]));
  }
  ROWS_IN_PLACE_ASSIGN.lastIndex = 0;
  while ((m = ROWS_IN_PLACE_ASSIGN.exec(masked)) !== null) changed.add(m[1]);
  for (const list of changed) {
    const rows = paths.find(p => p.path === `${list}.*` && p.kind === 'list');
    if (rows === undefined || rows.openKeys === true) continue;
    const fields = paths.some(p => p.path.startsWith(`${list}.*.`) && (p.kind === 'data' || p.kind === 'list'));
    if (!fields) rows.openKeys = true;
  }
}

/**
 * `$recursion` の値から仕様を組み立てる（形が完全に正しいときだけ返す）。
 *
 * ランタイム（recursion/declaration.ts `processRecursionDeclaration`）は「単一の自己再帰」
 * だけを受け付け、それ以外は raiseError で落とす。ここは**候補の実体化**用なので、
 * 落ちる形からは何も導出しない（壊れた宣言を静的側が追認しないため — `$listKeys` と同じ規約）。
 * 宣言の誤りそのものは recursionValidator が位置付きで報告する。
 */
function specFromRecursionValue(prop: PropertyInfo | undefined): RecursionSpec | null {
  if (!prop || prop.kind !== 'data' || !prop.value || !isObjectLiteral(prop.value)) return null;
  const entries = parseTopLevelProperties(extractObjectContent(prop.value)).filter(e => e.kind === 'data');
  if (entries.length !== 1) return null;
  const anchor = entries[0].name;
  const repeat = extractStringLiteralValue(entries[0].value);
  if (repeat === null) return null;
  if (checkNodePath(anchor) !== null || checkNodePath(repeat) !== null) return null;
  return makeRecursionSpec(anchor, repeat);
}

/** `$recursion` の 1 エントリ（キー ＝ アンカー・値 ＝ 反復サブパス）と、原文での位置。 */
export interface RecursionEntryInfo {
  /** アンカー（引用符を外した生の文字列。`nodes.*`）。 */
  readonly anchor: string;
  /** 反復サブパス。値が文字列リテラル（`${}` の無いテンプレートを含む）でなければ null（＝断定しない）。 */
  readonly repeat: string | null;
  /**
   * 値が「文字列ではない」と静的に断定できるか（数値・真偽値・null・オブジェクト / 配列 /
   * 関数リテラル・メソッド短縮記法）。識別子参照・呼び出し・`${}` 付きテンプレートは
   * 実行時まで分からないので false（validator は `repeat === null` でもこれが偽なら黙る）。
   */
  readonly repeatDefinitelyNotString: boolean;
  /** scriptContent 内でのキーの範囲（引用符は含まない）。 */
  readonly start: number;
  readonly end: number;
  /** 値の範囲（引用符を含む生テキストの範囲。値が無ければ start と同じ）。 */
  readonly valueStart: number;
  readonly valueEnd: number;
}

/** `$recursion` 宣言 1 個ぶんの静的な素性。 */
export interface RecursionDeclarationInfo {
  /** 宣言そのものの名前スパン（`$recursion` の位置）。 */
  readonly start: number;
  readonly end: number;
  /** 値がオブジェクトでないと断定できる（ランタイムは読み込み時に raiseError）。 */
  readonly notObject: boolean;
  /**
   * 値がオブジェクトリテラルだったか。`entries` が 0 件になる 2 つの原因
   * （`{}` と書かれた / 識別子参照で中身が読めない）を分ける。
   */
  readonly objectLiteral: boolean;
  readonly entries: readonly RecursionEntryInfo[];
  /** 形が完全に正しいときだけ設定される仕様。 */
  readonly spec: RecursionSpec | null;
}

/**
 * `$recursion: { "<anchor>": "<repeat>" }` を位置付きで抽出する。
 *
 * `analyzeWatchEntries` と同型（宣言そのものの妥当性を見る validator 用）。ランタイムは
 * この宣言を**初回マウントで**処理して raiseError するため、誤りはページごと止まる。
 * 静的に決まる形（アンカーの綴り・複数宣言・空宣言）はここで拾う。
 */
export function analyzeRecursionDeclaration(scriptContent: string): RecursionDeclarationInfo | null {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return null;
  const prop = parseTopLevelProperties(root.content).find(p => p.name === RESERVED_RECURSION_KEY);
  if (!prop || prop.nameStart === undefined || prop.nameEnd === undefined) return null;

  const span = { start: root.start + prop.nameStart, end: root.start + prop.nameEnd };
  // メソッド短縮記法（`$recursion() {}`）と明白な非オブジェクトリテラルだけを断定する。
  // 識別子参照・呼び出し式は実行時までオブジェクトか分からないので疑わない。
  if (prop.kind === 'method') {
    return { ...span, notObject: true, objectLiteral: false, entries: [], spec: null };
  }
  if (prop.kind !== 'data' || !prop.value || prop.valueStart === undefined) {
    return { ...span, notObject: false, objectLiteral: false, entries: [], spec: null };
  }
  if (!isObjectLiteral(prop.value)) {
    const scan = maskCommentsAndStrings(prop.value).trim();
    const definite =
      /^(["'`])[^"'`]*\1$/.test(scan) ||
      /^-?\d[\w.]*$/.test(scan) ||
      /^(?:true|false|null)$/.test(scan) ||
      /^\[/.test(scan) ||
      /^(?:async\s+)?function\b[\s\S]*\}$/.test(scan) ||
      /^(?:async\s+)?\([^()]*\)\s*=>/.test(scan) ||
      /^(?:async\s+)?[$\w]+\s*=>/.test(scan);
    return { ...span, notObject: definite, objectLiteral: false, entries: [], spec: null };
  }

  // 計算キー（`{ ["nodes.*"]: … }`）や spread（`{ ...REC }`）を持つオブジェクトリテラルは、
  // エントリが静的に読めない ＝ 「空」とも「1 件」とも断定しない（識別子参照と同じ側）
  const objectContent = extractObjectContent(prop.value);
  if (hasUndecidableEntries(objectContent)) {
    return { ...span, notObject: false, objectLiteral: false, entries: [], spec: null };
  }
  // 値テキストの先頭空白ぶんだけ `{` がずれる。中身はその次から始まる。
  const leading = prop.value.length - prop.value.trimStart().length;
  const innerStart = root.start + prop.valueStart + leading + 1;
  const entries: RecursionEntryInfo[] = [];
  for (const entry of parseTopLevelProperties(objectContent)) {
    if (entry.nameStart === undefined || entry.nameEnd === undefined) continue;
    const valueStart = entry.valueStart === undefined
      ? innerStart + entry.nameEnd
      : innerStart + entry.valueStart + (entry.value ? entry.value.length - entry.value.trimStart().length : 0);
    entries.push({
      anchor: entry.name,
      repeat: entry.kind === 'data' ? extractStringLiteralValue(entry.value) : null,
      repeatDefinitelyNotString: entry.kind !== 'data' || isDefiniteNonStringLiteral(entry.value),
      start: innerStart + entry.nameStart,
      end: innerStart + entry.nameEnd,
      valueStart,
      valueEnd: valueStart + (entry.value?.trim().length ?? 0),
    });
  }
  return { ...span, notObject: false, objectLiteral: true, entries, spec: specFromRecursionValue(prop) };
}

/** `$watch` の 1 エントリ（キー ＝ 監視対象パス）と、原文での位置。 */
export interface WatchEntryInfo {
  /** 宣言キー。引用符を外した生の文字列（`items.*.price` など） */
  readonly key: string;
  /** scriptContent 内でのキーの範囲（引用符は含まない） */
  readonly start: number;
  readonly end: number;
  /**
   * 値が「関数ではないことが確実」か。識別子参照（`isLoading: onChange`）は
   * 静的には解決できないので false（＝疑わない）に倒す。
   */
  readonly definitelyNotFunction: boolean;
}

/**
 * `$watch: { "<path>": handler }` のエントリを位置付きで抽出する。
 *
 * `analyzeStatePaths` が `$watch` を「パスを作らない予約キー」として素通りするのに対し、
 * こちらは **宣言そのものの妥当性**（キーがパスとして成立するか）を見る validator 用。
 * `$watch` の失敗モードは一貫して「黙って発火しない」なので、キーのタイプミスを
 * 静的に拾えるかどうかが効く。
 */
export function analyzeWatchEntries(scriptContent: string): WatchEntryInfo[] {
  return analyzeObjectEntries(scriptContent, RESERVED_WATCH_KEY).map(entry => ({
    key: entry.key,
    start: entry.start,
    end: entry.end,
    // メソッド短縮記法は関数。data は値リテラルの形で判定し、識別子参照は疑わない。
    definitelyNotFunction: entry.kind === 'data' && isNonFunctionLiteral(entry.value),
  }));
}

/**
 * `$watch` のハンドラ 1 件の原文（`analyzeWatchHandlerSources`）。
 * `kind: 'body'` はメソッド短縮記法（`count() { … }`）の**本体**、
 * `kind: 'value'` は値に置いた式（`count: function (…) { … }` / アロー / 識別子参照）。
 */
export interface WatchHandlerSource {
  /** 宣言のキー（`$watch` ならパス、`$on` ならトークン名） */
  readonly name: string;
  readonly kind: 'body' | 'value';
  readonly text: string;
  /** `text` の先頭に対応する scriptContent 内のオフセット（trim しない生の位置）。 */
  readonly start: number;
  /** `kind: 'body'`: the method's parameter list as written, without the parentheses. */
  readonly params?: string;
}

/**
 * `$watch: { "<path>": handler }` のハンドラの原文を位置付きで返す。
 *
 * `$watch` のハンドラは宣言面の中にありながら、ランタイムが **`this` を state に束縛して**
 * 呼ぶ（`watch/watchRuntime.ts` の `entry.handler.call(state, …)`、ボリュームは
 * `webComponent/volume.ts` の chroot）。本体を読む検査（`wcs/declaration-alias-read`）が、
 * トップレベルの getter / メソッド（`analyzeCallableBodies`）に加えてここも走査するために使う。
 *
 * 位置は `analyzeCallableBodies` と同じ規約（trim しない生の値の開始）。`analyzeObjectEntries`
 * は data 値向けに先頭空白ぶんを進めるので、本体のオフセットには使えない。
 */
export function analyzeWatchHandlerSources(scriptContent: string): WatchHandlerSource[] {
  return analyzeHandlerSources(scriptContent, RESERVED_WATCH_KEY);
}

/**
 * `$on: { <token>: handler }` のハンドラの原文（位置の規約は analyzeWatchHandlerSources と同じ）。
 * ランタイムは `handler(state, event, …)` と呼ぶ — `this` は state ではない（`wcs/on-handler-this`）。
 */
export function analyzeOnHandlerSources(scriptContent: string): WatchHandlerSource[] {
  return analyzeHandlerSources(scriptContent, '$on');
}

function analyzeHandlerSources(scriptContent: string, key: string): WatchHandlerSource[] {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return [];
  const prop = parseTopLevelProperties(root.content).find(p => p.name === key);
  if (
    !prop || prop.kind !== 'data' || !prop.value ||
    !isObjectLiteral(prop.value) || prop.valueStart === undefined
  ) {
    return [];
  }
  // 値テキストの先頭空白ぶんだけ `{` がずれる。中身はその次から始まる。
  const leading = prop.value.length - prop.value.trimStart().length;
  const innerStart = root.start + prop.valueStart + leading + 1;

  const out: WatchHandlerSource[] = [];
  const content = extractObjectContent(prop.value);
  for (const entry of parseTopLevelProperties(content)) {
    if (entry.value === undefined || entry.valueStart === undefined) continue;
    out.push({
      name: entry.name,
      kind: entry.kind === 'data' ? 'value' : 'body',
      text: entry.value,
      start: innerStart + entry.valueStart,
      ...(entry.paramsStart !== undefined && entry.paramsEnd !== undefined
        ? { params: content.slice(entry.paramsStart, entry.paramsEnd) }
        : {}),
    });
  }
  return out;
}

/** `$listKeys` の 1 エントリ（キー ＝ リストパス）と、原文での位置。 */
export interface ListKeyEntryInfo {
  /** 宣言キー。引用符を外した生の文字列（`items` / `nodes.*.children` など） */
  readonly key: string;
  /** scriptContent 内でのキーの範囲（引用符は含まない） */
  readonly start: number;
  readonly end: number;
}

/**
 * `$listKeys: { "<listPath>": key }` のエントリを位置付きで抽出する。
 *
 * `analyzeStatePaths` はこの宣言から候補を**作る**側（pushListKeyPaths）で、ランタイムが
 * raise する形からは候補を作らない。こちらは宣言そのものの妥当性を報告する validator 用。
 */
export function analyzeListKeyEntries(scriptContent: string): ListKeyEntryInfo[] {
  return analyzeObjectEntries(scriptContent, RESERVED_LIST_KEYS_KEY)
    .map(entry => ({ key: entry.key, start: entry.start, end: entry.end }));
}

/** `$stream` の 1 エントリ（名前 ＝ 値プロパティの名前）と、原文での位置・書かれたキー。 */
export interface StreamEntryInfo {
  /** エントリの名前（引用符は含まない）。 */
  readonly name: string;
  /** scriptContent 内での名前の範囲。 */
  readonly start: number;
  readonly end: number;
  /** エントリがすべて書かれたオブジェクトリテラルのとき、そのキー（`source` / `fold` / `initial` / `args` …）。ほかは null。 */
  readonly keys: readonly string[] | null;
}

/**
 * `$stream: { <name>: { source, fold, initial, args } }` のエントリを、書かれたキーとともに位置付きで抽出する
 * （wcs/stream-declaration）。キーが分かるのは、オブジェクトリテラルで spread も計算されたキーも無いエントリだけ
 * （`literalKeyNames`）。後に書いた spread が置き換えうるエントリ — `$stream` のオブジェクトの中の spread、state の
 * トップレベルで `$stream` より後の spread — と、後に同じ名前がもう一度あるエントリは返さない: ランタイムが読むものが
 * 分からない。`$stream` を 2 回書いたときは後のもの（JavaScript のとおり）。
 */
export function analyzeStreamEntries(scriptContent: string): StreamEntryInfo[] {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return [];
  const declaration = parseTopLevelProperties(root.content).filter(p => p.name === RESERVED_STREAM_KEY).at(-1);
  if (
    !declaration || declaration.kind !== 'data' || !declaration.value || !isObjectLiteral(declaration.value)
    || declaration.valueStart === undefined || declaration.nameStart === undefined
  ) {
    return [];
  }
  if (spreadStarts(root.content).some(at => at > declaration.nameStart!)) return [];
  const inner = extractObjectContent(declaration.value);
  const innerStart = root.start + declaration.valueStart + 1;
  const spreads = spreadStarts(inner);
  const entries = parseTopLevelProperties(inner);
  const out: StreamEntryInfo[] = [];
  entries.forEach((entry, i) => {
    if (entry.kind !== 'data' || entry.nameStart === undefined || entry.nameEnd === undefined || entry.value === undefined) return;
    if (spreads.some(at => at > entry.nameStart!)) return;
    if (entries.slice(i + 1).some(later => later.name === entry.name)) return;
    out.push({
      name: entry.name,
      start: innerStart + entry.nameStart,
      end: innerStart + entry.nameEnd,
      keys: literalKeyNames(entry.value),
    });
  });
  return out;
}

/**
 * The keys of an object literal written in full — `{ source, fold(acc, c) { … }, initial: "" }`: its data keys,
 * shorthands, methods and accessors — or null when what it holds cannot be known: it is not an object literal (a name,
 * a call, `{ … }.x`, `{ … } || other`), or it has a spread (`...base`) or a computed key (`[name]: …`). A TypeScript
 * `as const` / `satisfies T` after it is read as the literal.
 */
export function literalKeyNames(value: string): string[] | null {
  const text = value.trim();
  if (!text.startsWith('{')) return null;
  const scan = maskCommentsAndStrings(text);
  const close = matchingBrace(scan, 0);
  if (close < 0) return null;
  const rest = blankCommentMarks(scan.slice(close + 1)).trim();
  if (rest !== '' && !/^(?:as|satisfies)\b/.test(rest)) return null;
  const content = text.slice(1, close);
  for (const segment of topLevelSegments(blankCommentMarks(scan.slice(1, close)))) {
    if (/^\s*\.\.\./.test(segment) || /^\s*(?:(?:get|set|async|static)\s+)?\*?\s*\[/.test(segment)) return null;
  }
  return withShorthands(content, parseTopLevelProperties(content)).map(p => p.name);
}

/** The masked mirror's comment marks (`/*` … `*\/`, `//`) as spaces too (the mirror blanks only what is inside). */
function blankCommentMarks(scan: string): string {
  return scan.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => ' '.repeat(c.length));
}

/** The depth-0 comma-separated segments of a masked object content. */
function topLevelSegments(scan: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= scan.length; i++) {
    const ch = scan[i];
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    else if (ch === '}' || ch === ']' || ch === ')') depth--;
    else if ((ch === ',' && depth === 0) || i === scan.length) {
      out.push(scan.slice(start, i));
      start = i + 1;
    }
  }
  return out;
}

/** Where the depth-0 spreads (`...expr`) of an object literal's content start (offsets into the content). */
function spreadStarts(content: string): number[] {
  const scan = blankCommentMarks(maskCommentsAndStrings(content));
  const out: number[] = [];
  let depth = 0;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0 && ch === '.' && scan.startsWith('...', i)) {
      out.push(i);
      i += 2;
    }
  }
  return out;
}

/**
 * トップレベル宣言 1 件の名前の範囲・種別・値（4.0 の設定の宣言 `$behavior` / `$features` の検証用）。
 * 位置はすべて scriptContent 相対。値と値の位置は data のときだけ（前後の空白を除いた形）。
 */
export interface TopLevelDeclaration {
  readonly name: string;
  readonly kind: 'data' | 'getter' | 'method';
  readonly start: number;
  readonly end: number;
  readonly value?: string;
  readonly valueStart?: number;
}

/** `export default { ... }` のトップレベルの `key` の宣言（無ければ null）。 */
export function findTopLevelDeclaration(scriptContent: string, key: string): TopLevelDeclaration | null {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return null;
  const prop = parseTopLevelProperties(root.content).find(p => p.name === key);
  if (!prop || prop.nameStart === undefined || prop.nameEnd === undefined) return null;
  const base = { name: prop.name, kind: prop.kind, start: root.start + prop.nameStart, end: root.start + prop.nameEnd };
  if (prop.kind !== 'data' || prop.value === undefined || prop.valueStart === undefined) return base;
  const leading = prop.value.length - prop.value.trimStart().length;
  return { ...base, value: prop.value.trim(), valueStart: root.start + prop.valueStart + leading };
}

/**
 * トップレベルの `key: { … }` のエントリ（名前の範囲・種別・値）。値がオブジェクトリテラルでなければ空。
 * `$behavior` のキーと値の検証用（`$watch` / `$listKeys` と同じ切り出し）。
 */
export function analyzeDeclarationEntries(scriptContent: string, key: string): TopLevelDeclaration[] {
  return analyzeObjectEntries(scriptContent, key).map(entry => ({
    name: entry.key,
    kind: entry.kind,
    start: entry.start,
    end: entry.end,
    ...(entry.kind === 'data' && entry.value !== undefined && entry.valueStart !== undefined
      ? { value: entry.value.trim(), valueStart: entry.valueStart }
      : {}),
  }));
}

/**
 * The top-level keys a stateSchema describes, as the script declares them: the data keys and the accessors whose key
 * is one segment (`total`, not `"items.*.label"`), and apart the methods — no `$` key. `materializes` is true when a
 * declaration makes keys the script does not write (`$stream`, `$scan`). null when the script is not read in full:
 * no `export default { … }` literal, a top-level spread, or a computed key (`[name]: …`).
 */
export function analyzeTopLevelStateKeys(scriptContent: string): { keys: string[]; methods: string[]; materializes: boolean } | null {
  const root = locateDefaultExportObject(scriptContent);
  if (!root || hasTopLevelSpread(scriptContent)) return null;
  // a computed key (`[k]: v`, `get [k]()`, `[k]() {}`) at the top level: its name is not known
  const scan = maskCommentsAndStrings(root.content).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => ' '.repeat(c.length));
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= scan.length; i++) {
    const ch = scan[i];
    if (ch === '{' || ch === '[' || ch === '(') {
      if (depth === 0 && ch === '[' && /^\s*(?:(?:get|set|async|static)\s+)?\*?\s*$/.test(scan.slice(start, i))) return null;
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
    } else if ((ch === ',' && depth === 0) || i === scan.length) {
      start = i + 1;
    }
  }
  const keys: string[] = [];
  const methods: string[] = [];
  let materializes = false;
  for (const prop of withShorthands(root.content, parseTopLevelProperties(root.content))) {
    if (prop.name.startsWith('$')) {
      if (RESERVED_STREAMS_KEYS.has(prop.name) || prop.name === RESERVED_SCAN_KEY) materializes = true;
      continue;
    }
    if (prop.kind === 'method') {
      if (!methods.includes(prop.name)) methods.push(prop.name);
    } else if (!prop.name.includes('.') && !keys.includes(prop.name)) {
      keys.push(prop.name);
    }
  }
  return { keys, methods, materializes };
}

/** `export default { ... }` のオブジェクトリテラルが見つかるか（診断のゲート用）。 */
export function hasDefaultExportObject(scriptContent: string): boolean {
  return locateDefaultExportObject(scriptContent) !== null;
}

/**
 * `export default { ... }` の**トップレベル**に spread（`...expr`）があるか。
 *
 * spread は宣言を持ち込みうる（`...tree` の中に `$recursion` があるかもしれない）が、中身は
 * 静的に読めない。「そのオブジェクトリテラルに宣言が無い」と断定するゲートはこれを見て
 * 黙る側に倒す。入れ子（`nodes: [...rows]`）は数えない。
 */
export function hasTopLevelSpread(scriptContent: string): boolean {
  return findTopLevelSpread(scriptContent) !== null;
}

/**
 * The first top-level spread of `export default { ... }`: from its `...` to the end of the expression (before the
 * next top-level `,` or the closing `}`, trailing space excluded), script-relative. null when there is none.
 */
export function findTopLevelSpread(scriptContent: string): { start: number; end: number } | null {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return null;
  const scan = maskCommentsAndStrings(root.content);
  let depth = 0;
  let start = -1;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0 && start < 0 && ch === '.' && scan.startsWith('...', i)) start = i;
    else if (depth === 0 && start >= 0 && ch === ',') return spreadRange(root.start, scan, start, i);
  }
  return start < 0 ? null : spreadRange(root.start, scan, start, scan.length);
}

function spreadRange(base: number, scan: string, start: number, stop: number): { start: number; end: number } {
  return { start: base + start, end: base + start + scan.slice(start, stop).trimEnd().length };
}

interface ObjectEntry {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly kind: PropertyInfo['kind'];
  readonly value?: string;
  /** 値テキスト（先頭空白を除く）の scriptContent 内での開始位置。値が無ければ undefined */
  readonly valueStart?: number;
}

/**
 * トップレベルの `<key>: { ... }` 宣言のエントリを位置付きで列挙する（`$watch` / `$listKeys`
 * が共有する形）。値がオブジェクトリテラルでない（識別子参照など）ときは空 ＝ 断定しない。
 */
function analyzeObjectEntries(scriptContent: string, key: string, allowEmptyKeys = false): ObjectEntry[] {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return [];

  const prop = parseTopLevelProperties(root.content).find(p => p.name === key);
  if (
    !prop || prop.kind !== 'data' || !prop.value ||
    !isObjectLiteral(prop.value) || prop.valueStart === undefined
  ) {
    return [];
  }

  // 値テキストの先頭空白ぶんだけ `{` がずれる。中身はその次から始まる。
  const leading = prop.value.length - prop.value.trimStart().length;
  const innerStart = root.start + prop.valueStart + leading + 1;

  const entries: ObjectEntry[] = [];
  for (const entry of parseTopLevelProperties(extractObjectContent(prop.value), allowEmptyKeys)) {
    if (entry.nameStart === undefined || entry.nameEnd === undefined) continue;
    entries.push({
      key: entry.name,
      start: innerStart + entry.nameStart,
      end: innerStart + entry.nameEnd,
      kind: entry.kind,
      value: entry.value,
      valueStart: entry.valueStart === undefined || entry.value === undefined
        ? undefined
        : innerStart + entry.valueStart + (entry.value.length - entry.value.trimStart().length),
    });
  }
  return entries;
}

/** トップレベル宣言 1 件の名前スパン（scriptContent 相対・引用符は含まない）。 */
export interface DeclarationSpan {
  readonly name: string;
  readonly kind: 'data' | 'getter' | 'method';
  readonly start: number;
  readonly end: number;
}

/**
 * `export default { ... }` のトップレベル宣言名を位置付きで列挙する。
 *
 * 参照インデックス（core/index/referenceIndex）の「宣言側」の正本。パスの
 * 第 1 セグメント（`user.name` → `user`）と、引用符付き getter のフルパス名
 * （`"users.*.ageCategory"`）がここに現れる。ネストしたオブジェクトの内側
 * （`user: { name: … }` の `name`）は列挙しない — go-to-definition はトップ
 * レベル宣言へのフォールバックで運用する（v1 の割り切り）。
 */
export function analyzeDeclarationSpans(scriptContent: string): DeclarationSpan[] {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return [];
  const out: DeclarationSpan[] = [];
  for (const prop of withShorthands(root.content, parseTopLevelProperties(root.content))) {
    if (prop.nameStart === undefined || prop.nameEnd === undefined) continue;
    out.push({
      name: prop.name,
      kind: prop.kind,
      start: root.start + prop.nameStart,
      end: root.start + prop.nameEnd,
    });
  }
  return out;
}

/** getter / メソッド宣言 1 個（名前スパン + 本体テキストと位置）。意味論検査が本体を読む。 */
export interface CallableBody {
  readonly name: string;
  readonly kind: 'getter' | 'method';
  /** 名前の範囲（script 内の絶対オフセット。診断のレンジに使う） */
  readonly start: number;
  readonly end: number;
  /** 本体（`{ ... }` の中身）の生テキスト */
  readonly body: string;
  /** 本体の開始オフセット（script 内の絶対位置。本体内のトークンのレンジ計算に使う） */
  readonly bodyStart: number;
  /** `kind: 'getter'` の get / set 種別（メソッドでは未設定）。 */
  readonly accessor?: 'get' | 'set';
  /** A method's parameter list as written, without the parentheses (`e: Event` of `pick(e: Event): void { … }`). */
  readonly params?: string;
  /**
   * カンマ列挙のキー（`get "users.*.full,employees.*.full"()`）の 1 パスとして宣言されたとき、その並び
   * （範囲は script 内の絶対オフセット）。本体は並びのどのパスでも同じもの。
   */
  readonly listed?: AccessorList;
}

/**
 * アクセサが評価される行 — `users.*.fullname` なら `users.*`、再帰のキー `nodes.**.label` なら `nodes.**`。
 * 本体の相対パス（`this[".name"]`、4.22）はこの下に展開される。行のアクセサでない（キーに `*` が無い）
 * ときと、メソッド（行は呼び出し側で決まる）は null。
 */
export function accessorRow(callable: Pick<CallableBody, 'name' | 'kind'>): string | null {
  if (callable.kind !== 'getter') return null;
  const segments = callable.name.split('.');
  let last = -1;
  for (let i = 0; i < segments.length; i++) if (segments[i] === '*' || segments[i] === '**') last = i;
  return last < 0 ? null : segments.slice(0, last + 1).join('.');
}

/**
 * `export default { ... }` のトップレベル getter / メソッドを、名前スパンと本体付きで返す。
 *
 * `analyzeDeclarationSpans` は名前しか返さないため、本体を読む検査
 * （`wcs/getter-cycle` / `wcs/updated-callback-unbound`）はこちらを使う。
 * set 側は `kind: 'getter'` に含まれる（本体の形が同じなので同列に扱ってよい）。
 */
export function analyzeCallableBodies(scriptContent: string): CallableBody[] {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return [];
  const out: CallableBody[] = [];
  for (const prop of parseTopLevelProperties(root.content)) {
    if (prop.kind !== 'getter' && prop.kind !== 'method') continue;
    if (prop.nameStart === undefined || prop.nameEnd === undefined) continue;
    out.push({
      name: prop.name,
      kind: prop.kind,
      start: root.start + prop.nameStart,
      end: root.start + prop.nameEnd,
      body: prop.value ?? '',
      bodyStart: root.start + (prop.valueStart ?? 0),
      accessor: prop.accessor,
      ...(prop.paramsStart !== undefined && prop.paramsEnd !== undefined
        ? { params: root.content.slice(prop.paramsStart, prop.paramsEnd) }
        : {}),
      ...(prop.listed !== undefined
        ? { listed: { ...prop.listed, start: root.start + prop.listed.start, end: root.start + prop.listed.end } }
        : {}),
    });
  }
  return out;
}

/**
 * 値が「関数ではない」と静的に断定できるリテラルか。
 *
 * 断定できる場合だけ true を返す（誤検出を出さないほうを優先する）。識別子参照・
 * 呼び出し式・条件式などは「分からない」＝ false に倒す。
 */
function isNonFunctionLiteral(value: string | undefined): boolean {
  if (value === undefined) return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  // 関数の形（function 宣言 / アロー）が見えるなら明確に関数
  const scan = maskCommentsAndStrings(trimmed);
  if (/^(?:async\s+)?function\b/.test(trimmed) || scan.includes('=>')) return false;
  // 明らかな非関数リテラルだけを拾う
  return (
    /^["'`]/.test(trimmed) ||
    /^-?\d/.test(trimmed) ||
    /^(?:true|false|null|undefined)\b/.test(trimmed) ||
    trimmed.startsWith('[') ||
    trimmed.startsWith('{')
  );
}

/**
 * `$watch` の宣言が「オブジェクトでない」とランタイム同様に**断定できる**場合に
 * その名前スパンを返す（該当なしは null）。
 *
 * ランタイム（@wcstack/state watch/processWatchDeclaration.ts）は
 * `typeof declared !== "object" || declared === null` で raiseError する。静的に
 * 断定できるのは:
 * - メソッド短縮記法 `$watch() {}`（値は関数 = 非オブジェクト）
 * - 明白な非オブジェクトリテラル（文字列・数値・真偽値・null・関数/アロー式）
 *
 * 断定しないもの（誤検出回避）: 識別子参照・呼び出し式（実行時までオブジェクトか
 * 不明）、配列リテラル（typeof は "object" なのでランタイムは通す）、
 * `undefined`（ランタイムは宣言なし扱いで早期 return）、getter（評価結果は不明）。
 */
export function findNonObjectWatch(scriptContent: string): { start: number; end: number } | null {
  return findNonObjectDeclaration(scriptContent, RESERVED_WATCH_KEY);
}

function findNonObjectDeclaration(
  scriptContent: string,
  key: string,
): { start: number; end: number } | null {
  const root = locateDefaultExportObject(scriptContent);
  if (!root) return null;
  const declarationProp = parseTopLevelProperties(root.content).find(p => p.name === key);
  if (!declarationProp || declarationProp.nameStart === undefined || declarationProp.nameEnd === undefined) {
    return null;
  }
  const span = { start: root.start + declarationProp.nameStart, end: root.start + declarationProp.nameEnd };
  if (declarationProp.kind === 'method') {
    return span;
  }
  if (declarationProp.kind !== 'data' || !declarationProp.value) return null;
  const trimmed = declarationProp.value.trim();
  if (trimmed.startsWith('{')) return null;
  const scan = maskCommentsAndStrings(trimmed).trim();
  // 値そのものがアロー関数（`(a, b) => ...` / `a => ...`）。呼び出し式・IIFE
  // （`make(() => 1)` / `(() => ({}))()` 等）は値の型を決めないため対象外 —
  // パラメータリストに括弧を含まない素直な形だけを断定する（fold to unknown）。
  // アロー本体は値の末尾まで届くため、こちらは prefix 判定でよい。
  const isArrowFunction =
    /^(?:async\s+)?\([^()]*\)\s*=>/.test(scan) ||
    /^(?:async\s+)?[$\w]+\s*=>/.test(scan);
  // リテラル断定は **値全体がそのリテラルである**ことを要求する。先頭トークンだけ
  // 見ると `true && {…}` / `null ?? {…}` / `"x" ? a : b` のような、実行時には
  // オブジェクトになりうる式を誤って断定する（fold to unknown）。文字列は
  // マスク済み鏡像（引用符は残り中身が空白化される）上で単一リテラルのみ照合。
  const isWholeLiteral =
    /^(["'`])[^"'`]*\1$/.test(scan) ||
    /^-?\d[\w.]*$/.test(scan) ||
    /^(?:true|false|null)$/.test(scan) ||
    /^(?:async\s+)?function\b[\s\S]*\}$/.test(scan);
  if (!isArrowFunction && !isWholeLiteral) return null;
  return span;
}

/**
 * トップレベルの `$` 予約キーから、バインディングで使える派生パス候補を導出する。
 *
 * - `$streams: { <name>: { initial?, ... } }` → 値プロパティ `<name>`（実体化・後処理）＋
 *   `$streamStatus.<name>` / `$streamError.<name>`（読み取り専用名前空間パス）
 * - `$scan: { <output>: { initial?, ... } }` → 値プロパティ `<output>`（実体化・後処理）
 * - `$commandTokens: ["a", ...]` → `$command.<a>`（kind: 'command'）
 * - `$eventTokens: ["a", ...]` → `<a>`（kind: 'eventToken'）
 * - `$listKeys: { "<listPath>": "<field>" }` → `<listPath>` / `<listPath>.*` /
 *   `<listPath>.length` ＋ 文字列キー指定なら `<listPath>.*.<field>`（実体化・後処理）
 * - その他（`$on` / `$bindables` / ライフサイクル等）→ 候補なし
 */
function collectReservedKeyPaths(
  prop: PropertyInfo,
  paths: PathCandidate[],
  pendingStreamValues: PropertyInfo[],
  pendingListKeys: PropertyInfo[],
): void {
  if (RESERVED_STREAMS_KEYS.has(prop.name) && prop.kind === 'data' && prop.value && isObjectLiteral(prop.value)) {
    const entries = parseTopLevelProperties(extractObjectContent(prop.value));
    for (const entry of entries) {
      // ストリーム名はフラットなプロパティ名のみ（`$` 始まりはランタイムが拒否）
      if (entry.kind !== 'data' || entry.name.startsWith('$')) continue;
      const initial = entry.value && isObjectLiteral(entry.value)
        ? findStreamInitialProperty(entry.value)
        : undefined;
      pendingStreamValues.push({
        name: entry.name,
        kind: 'data',
        value: initial?.value,
        typeHint: initial?.typeHint,
      });
      paths.push({ path: `$streamStatus.${entry.name}`, kind: 'data', typeHint: 'string' });
      paths.push({ path: `$streamError.${entry.name}`, kind: 'data' });
    }
    return;
  }

  if (prop.name === RESERVED_SCAN_KEY && prop.kind === 'data' && prop.value && isObjectLiteral(prop.value)) {
    // 空の出力名も拾ってから捨てる（拾わないと `"": { from: … }` の `from` などを出力名と誤読する）
    for (const entry of parseTopLevelProperties(extractObjectContent(prop.value), true)) {
      // 出力名は平坦なプロパティ名のみ（ランタイムは `.` / `*` / `$` 始まりを拒否する）。
      // 壊れた宣言からは候補を作らない（$listKeys と同じ規約 — 誤りは validator が報告する）。
      if (entry.kind !== 'data' || !isFlatScanOutputName(entry.name)) continue;
      const initial = entry.value && isObjectLiteral(entry.value)
        ? findStreamInitialProperty(entry.value)
        : undefined;
      pendingStreamValues.push({
        name: entry.name,
        kind: 'data',
        value: initial?.value,
        typeHint: initial?.typeHint,
      });
    }
    return;
  }

  if (prop.name === RESERVED_COMMAND_TOKENS_KEY && prop.value) {
    for (const name of extractStringArrayItems(prop.value)) {
      paths.push({ path: `$command.${name}`, kind: 'command' });
    }
    return;
  }

  if (prop.name === RESERVED_EVENT_TOKENS_KEY && prop.value) {
    for (const name of extractStringArrayItems(prop.value)) {
      paths.push({ path: name, kind: 'eventToken' });
    }
    return;
  }

  if (prop.name === RESERVED_LIST_KEYS_KEY && prop.kind === 'data' && prop.value && isObjectLiteral(prop.value)) {
    for (const entry of parseTopLevelProperties(extractObjectContent(prop.value))) {
      if (entry.kind !== 'data') continue;
      pendingListKeys.push(entry);
    }
    return;
  }
}

/**
 * `$listKeys: { "<listPath>": "<field>" | (row) => ... }` の1エントリからパス候補を導出する。
 *
 * 宣言は「そのパスはキーで同一性を判定するリストである」という作者の明示なので、初期値が
 * 空配列（`items: []`）で要素の形が読めないケースでも `<listPath>.*` 系を補完・検証に出せる。
 * 文字列キー指定なら行のキーフィールド（`<listPath>.*.<field>`）も確定する。
 * 既存候補（明示宣言・`$streams` 実体化）があるパスは上書きしない。
 *
 * ランタイム（@wcstack/state list/listKeys.ts processListKeysDeclaration §3.1）が
 * raiseError で弾く形の宣言 — 空パス / 空セグメント / 末尾 `*` / `.` `*` を含むキー
 * フィールド名 — からは候補を作らない。壊れた宣言を静的側が追認しないため。
 */
function pushListKeyPaths(entry: PropertyInfo, paths: PathCandidate[]): void {
  const listPath = entry.name;
  const segments = listPath.split('.');
  if (listPath.length === 0 || segments.some(s => s.length === 0) || segments[segments.length - 1] === '*') {
    return;
  }
  // `**` は `$listKeys` の消費者ではない（ランタイムは getPathInfo の不変条件で throw する）。
  // 候補を作ると `**` 入りのパスがデータパスとして候補集合に紛れるので、ここでは何もしない。
  if (hasRecursionWildcard(listPath)) {
    return;
  }
  const has = (path: string): boolean => paths.some(p => p.path === path);

  if (!has(listPath)) paths.push({ path: listPath, kind: 'data', typeHint: 'array' });
  if (!has(`${listPath}.*`)) paths.push({ path: `${listPath}.*`, kind: 'list' });
  if (!has(`${listPath}.length`)) {
    paths.push({ path: `${listPath}.length`, kind: 'data', typeHint: 'number' });
  }

  const keyField = extractStringLiteralValue(entry.value);
  if (keyField === null || keyField.includes('.') || keyField.includes('*')) return;
  if (!has(`${listPath}.*.${keyField}`)) {
    paths.push({ path: `${listPath}.*.${keyField}`, kind: 'data' });
  }
}

/** 値が単一の文字列リテラルならその中身を返す（`$listKeys` のキーフィールド名用）。 */
function extractStringLiteralValue(value: string | undefined): string | null {
  if (!value) return null;
  // `${}` の無いテンプレートリテラルも文字列（ランタイムはただの string として受け取る）
  const match = value.trim().match(/^(?:["']([^"'\\]*)["']|`([^`\\$]*)`)$/);
  const literal = match ? (match[1] ?? match[2]) : null;
  return literal !== null && literal !== undefined && literal.length > 0 ? literal : null;
}

/**
 * オブジェクトリテラルの中身に、トップレベルの計算キー（`[expr]:`）か spread（`...expr`）が
 * あるか。どちらも `parseTopLevelProperties` が拾えない（エントリが 0 件に見える）ので、
 * 「空」と断定する前にここで見る。文字列の中身は見ない。
 */
function hasUndecidableEntries(objectContent: string): boolean {
  const scan = maskCommentsAndStrings(objectContent);
  let depth = 0;
  let atKey = true;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      if (depth === 0 && atKey && (ch === '[' || scan.startsWith('...', i))) return true;
      depth++;
      atKey = false;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
    if (depth !== 0) continue;
    if (ch === ',') { atKey = true; continue; }
    if (/\s/.test(ch)) continue;
    if (atKey && scan.startsWith('...', i)) return true;
    atKey = false;
  }
  return false;
}

/**
 * 値が「文字列ではない」と静的に断定できるリテラルか（数値・真偽値・null・オブジェクト /
 * 配列 / 関数 / アロー）。識別子参照・呼び出し・`${}` 付きテンプレートは false。
 */
function isDefiniteNonStringLiteral(value: string | undefined): boolean {
  if (!value) return false;
  const scan = maskCommentsAndStrings(value).trim();
  if (scan.length === 0) return false;
  return (
    /^-?\d[\w.]*$/.test(scan) ||
    /^(?:true|false|null)$/.test(scan) ||
    /^[[{]/.test(scan) ||
    /^(?:async\s+)?function\b/.test(scan) ||
    /^(?:async\s+)?\([^()]*\)\s*=>/.test(scan) ||
    /^(?:async\s+)?[$\w]+\s*=>/.test(scan)
  );
}

// ============================================================
// 代入式の行リテラルから導出する行の形（Issue #239）
// ============================================================

/**
 * 「行を足す / 置き換える」代入式を捕捉する。
 *
 * 左辺: `this.<ident>` または `this["<dotted path>"]` への単純代入（`=` のみ。`==` / `=>` と
 * 複合代入は除外）。右辺は次のどちらか:
 * - 配列リテラルで始まる（`[...this.items, { … }]` / `[{ … }, ...this.items]`）→ group 3 = `[`
 * - `.concat(` / `.toSpliced(` / `.with(` の呼び出しを含む → group 4 = `(`
 *   代入から呼び出しまでの区間は `;` `=` `{` `}` を跨がない（別の文・別のブロックへ
 *   流れ込まない）。アロー `=>` だけは許容し `filter(r => r.ok).concat({ … })` を通す。
 *
 * マスク済み鏡像で走査するため引用符付きパス（group 2）は中身が空白 — 呼び出し側が
 * `d` フラグの indices で原文から取り直す。
 */
const ROW_ASSIGN = new RegExp(
  String.raw`\bthis\s*(?:\.\s*([$\w]+)|\[\s*["']([^"']+)["']\s*\])\s*=(?![=>])\s*(?:(\[)|(?:[^;={}]|=>)*?\.\s*(?:concat|toSpliced|with)\s*(\())`,
  'gd',
);

/**
 * メソッド本体などに現れる「行を足す / 置き換える」代入式の行リテラルから、リスト行の
 * フィールド候補（`<list>.*.<field>` とその子）を導出する。
 *
 * `this.items = this.items.concat({ id: newId(), kind: "general" })` の形は、初期値と
 * 同じ確度で行の形を宣言している。初期値が `[]` のリストではこれが唯一の手掛かりで、
 * これが無いと `for` 行内の `.kind` が `wcs/binding-path-missing` になる（Issue #239）。
 *
 * 規則:
 * - 対象は **既にリストと分かっているパス**（`<path>.*` が候補にある）だけ。宣言の無い
 *   パスをここで新設しない。`$` ルート（API 名前空間）と `*` 入りパスは対象外。
 * - 行リテラルは呼び出しの引数（`concat({ … })` / `toSpliced(i, n, { … })` / `with(i, { … })`）、
 *   引数の配列リテラルの要素（`concat([{ … }])`）、右辺の配列リテラルの要素。識別子で渡された
 *   行（`concat(row)`）は読めない（fold to unknown）。
 * - 短縮プロパティ（`{ id, kind }`）も名前だけ拾う。スプレッド（`...r`）・算出キーは無視。
 * - 既存候補は上書きしない（明示宣言 > `$streams` > `$listKeys` > ここ）。型ヒントは
 *   リテラル値から推定するが、初期値ではないので `rawInitial` は付けない。
 * - script 全体を走査する（getter / setter / `$connectedCallback` / `$watch` ハンドラ /
 *   モジュール直下の関数も対象）。コメント・文字列の中は鏡像で潰れているので拾わない。
 */
function collectRowShapesFromAssignments(script: string, paths: PathCandidate[]): void {
  const scan = maskCommentsAndStrings(script);
  ROW_ASSIGN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ROW_ASSIGN.exec(scan)) !== null) {
    const span = match.indices![1] ?? match.indices![2];
    const listPath = script.slice(span[0], span[1]);
    if (listPath.startsWith('$') || listPath.includes('*') || !hasPath(paths, `${listPath}.*`)) continue;

    const openIndex = match.index + match[0].length - 1;
    const isArrayLiteral = scan[openIndex] === '[';
    const inner = extractDelimitedContent(script, scan, openIndex, scan[openIndex], isArrayLiteral ? ']' : ')');
    // 右辺の配列リテラルは要素だけ（配列の配列は行ではない）。呼び出し引数は
    // 配列リテラル 1 段の中も見る（`concat([{ … }])`）。
    for (const literal of collectRowLiterals(inner, isArrayLiteral ? 0 : 1)) {
      for (const field of extractRowLiteralFields(literal)) {
        pushRowFieldPaths(`${listPath}.*.${field.name}`, field, paths, 1);
      }
    }
  }
}

/** 要素列（引数列）からオブジェクトリテラルを集める。`arrayDepth` 段までは配列リテラルの中も見る。 */
function collectRowLiterals(elementList: string, arrayDepth: number): string[] {
  const out: string[] = [];
  for (const element of splitTopLevelElements(elementList)) {
    if (element.startsWith('{')) {
      out.push(element);
    } else if (element.startsWith('[') && arrayDepth > 0) {
      const scan = maskCommentsAndStrings(element);
      out.push(...collectRowLiterals(extractDelimitedContent(element, scan, 0, '[', ']'), arrayDepth - 1));
    }
  }
  return out;
}

/**
 * 行リテラル 1 個のデータフィールドを返す。`name: value` 形は parseTopLevelProperties、
 * 短縮形（`{ id, kind }`）は要素分割で補う。メソッド / getter / スプレッド / 算出キーは対象外。
 */
function extractRowLiteralFields(literal: string): PropertyInfo[] {
  const content = extractObjectContent(literal);
  const fields = parseTopLevelProperties(content).filter(p => p.kind === 'data');
  for (const element of splitTopLevelElements(content)) {
    const shorthand = /^([$\w]+)$/.exec(element);
    if (shorthand && !fields.some(f => f.name === shorthand[1])) {
      fields.push({ name: shorthand[1], kind: 'data' });
    }
  }
  return fields;
}

/**
 * 行フィールド 1 個分の候補を、既存候補を上書きせずに追加する（pushDataPropertyPathsAt の
 * 「無いものだけ足す・rawInitial なし」版）。値が配列 / オブジェクトリテラルなら子へ再帰。
 */
function pushRowFieldPaths(path: string, prop: PropertyInfo, paths: PathCandidate[], depth: number): void {
  if (!hasPath(paths, path)) paths.push(withHint({ path, kind: 'data' }, prop.typeHint));
  if (!prop.value) return;

  if (isArrayLiteral(prop.value)) {
    if (!hasPath(paths, `${path}.*`)) paths.push({ path: `${path}.*`, kind: 'list' });
    if (!hasPath(paths, `${path}.length`)) {
      paths.push({ path: `${path}.length`, kind: 'data', typeHint: 'number' });
    }
    if (depth >= MAX_OBJECT_NEST_DEPTH) return;
    for (const child of extractArrayElementDataProperties(prop.value)) {
      pushRowFieldPaths(`${path}.*.${child.name}`, child, paths, depth + 1);
    }
    return;
  }

  if (isObjectLiteral(prop.value)) {
    if (depth >= MAX_OBJECT_NEST_DEPTH) return;
    for (const child of parseTopLevelProperties(extractObjectContent(prop.value))) {
      if (child.kind !== 'data') continue;
      pushRowFieldPaths(`${path}.${child.name}`, child, paths, depth + 1);
    }
  }
}

// ============================================================
// getter の戻り値から導く形
// ============================================================

/**
 * getter の戻り値の形。`mirrors` は既知のパスの下を写す元（`from` の下の候補を、結果の
 * `to` ── `''` なら結果そのもの、`'.*'` なら結果の行 ── の下へ写す）、`fields` はリテラル
 * から読んだフィールド（`to` は同じく結果からの相対）。`isList` は結果がリストか。
 */
interface ResultShape {
  isList: boolean;
  mirrors: { from: string; to: '' | '.*' }[];
  fields: ResultField[];
  /**
   * 元の形が分からない（モジュールの定数・関数の結果・`this.$getAll(…)`）。連鎖の `map` が
   * リテラルを返せば行の形が分かる。最後まで分からなければ読めない式（null）として落ちる。
   */
  opaque?: boolean;
  /**
   * The rows are not known: the result is a list only because an alternative is `[]` (`cond ? X : []`, `X ?? []`,
   * `X || []`, an early `return []`), and another alternative is one the analyzer cannot read, or a value not known
   * to be a list (`this.counter.pickups` under a getter it cannot read). The text of that alternative.
   */
  openRows?: string;
}

/**
 * A field of a result's literal. `shape` is the shape of its value when that is a name the analyzer read in the same
 * function — `{ id, days }` with `const days = list.map((d) => ({ dayText }))` gives `days` its rows.
 */
interface ResultField {
  to: '' | '.*';
  field: PropertyInfo;
  shape?: ResultShape;
}

/** The fields of an object literal, with the shape of a value that names an alias (`{ days }`, `{ list: days }`). */
function literalFields(literal: string, to: '' | '.*', aliases: ReadonlyMap<string, ResultShape>): ResultField[] {
  return extractRowLiteralFields(literal).map((field) => {
    const name = field.value === undefined ? field.name : /^\s*([$A-Za-z_][$\w]*)\s*$/.exec(field.value)?.[1];
    const shape = name === undefined ? undefined : aliases.get(name);
    return shape === undefined ? { to, field } : { to, field, shape };
  });
}

/** 行を保ったまま並べ替え・絞り込み・切り出す配列メソッド（結果の行は元の行そのもの）。 */
const ROW_PRESERVING_METHODS: ReadonlySet<string> = new Set([
  'filter', 'toSorted', 'toReversed', 'slice', 'toSpliced', 'concat', 'with', 'sort', 'reverse',
]);
/** 行を 1 つ返す配列メソッド。 */
const ROW_PICKING_METHODS: ReadonlySet<string> = new Set(['find', 'findLast', 'at']);
/** 依存する getter の形が後から分かることがあるので、追加が止まるまで繰り返す回数の上限。 */
const MAX_GETTER_SHAPE_PASSES = 4;

/**
 * getter の戻り値から、その下のパス候補を導く。
 *
 * `for:` はフィルタを取らないので、絞り込んだリストは getter で返して回すのが正しい書き方
 * （ランタイムの `#121` もそう案内する）。ところが getter の行の形は宣言のどこにも無いので、
 * `for: visible` の行の `.text` が `wcs/binding-path-missing` の偽陽性になっていた。
 *
 * 戻り値の式（`return` の後ろ・`const list = …` の別名を通したもの）を読む:
 * - `this.todos` / `this["groups.*.items"]` と、行を保つメソッドの連鎖（`filter` / `toSorted` /
 *   `slice` …）・`[...this.todos]` → 元のリストの下を写す（`visible.*.text` ← `todos.*.text`）
 * - `find` / `findLast` / `at` → 元の行の下を写す（`selected.name` ← `items.*.name`）
 * - `map(t => ({ … }))` → リテラルのフィールドが行になる（`...t` があれば元の行も写す）。元が state の外
 *   （`PERMS.map(…)`・`Object.entries(…).map(([k, v]) => ({ … }))`・`this.$getAll(…).map(…)`・`[...Array(n).keys()].map(…)`）
 *   でも、行の形はリテラルから分かる。`Array.from(source, (x) => ({ … }))` の mapper も `map` と同じに読む
 * - オブジェクトリテラル（`return { total: … }`）→ そのフィールド
 * - 三項演算子・`||` / `??` は両辺の和
 *
 * 写すのは**データの形**（data / list 候補）だけ。元のリストのパス getter（`todos.*.upper`）は
 * `todos.*` のパターンに付くもので、getter が返した行（`visible.0`）にはプロパティが無い ──
 * `visible.*.upper` はランタイムで undefined なので、候補にしない（警告が正しい）。
 * 読めない式（関数呼び出しの結果など）からは何も導かない（今までどおり）。
 *
 * 代入（`this.<key> = …` / `this["<path>"] = …`、スクリプトのどこでも）の右辺も同じ読み方をする
 * （collectAssignments）。メソッドで行を作り直す `this.rows = [...this.items].map((c) => ({ … }))`・
 * `this.rows = this.items.filter(Boolean).map((c) => { return { … }; })` の行と、
 * `{}` を種にしたキーへの `this.fieldErrors = { date: "…" }` のキーは、getter の戻り値と同じ確度で形を言っている
 * （継ぎ目アプリ family-ledger — 作者は 22 件の誤報をすべて書き換えて消した）。
 */
function collectGetterResultShapes(
  script: string,
  rootStart: number,
  props: readonly PropertyInfo[],
  effective: Map<string, EffectiveDescriptor>,
  paths: PathCandidate[],
): void {
  // 同じキーの get を 2 度書いたら後のものが勝つ
  const getters = new Map<string, PropertyInfo>();
  for (const prop of props) {
    if (prop.kind !== 'getter' || prop.accessor !== 'get' || prop.value === undefined) continue;
    if (prop.name.startsWith('$') || hasRecursionWildcard(prop.name) || effective.get(prop.name) === 'data') continue;
    getters.set(prop.name, prop);
  }
  const assignments = collectAssignments(script, rootStart, props);
  for (let pass = 0; pass < MAX_GETTER_SHAPE_PASSES; pass++) {
    const before = paths.length;
    for (const [name, prop] of getters) {
      const shape = getterResultShape(prop.value as string, paths);
      if (shape !== null) applyResultShape(name, shape, paths, true);
    }
    // 別名は候補に依って形が変わるので、パスごとに読み直す（同じ本体は 1 回）
    const aliasesByBody = new Map<string, Map<string, ResultShape>>();
    for (const assignment of assignments) {
      let aliases = new Map<string, ResultShape>();
      if (assignment.body !== null) {
        aliases = aliasesByBody.get(assignment.body) ?? collectAliases(assignment.body, paths);
        aliasesByBody.set(assignment.body, aliases);
      }
      const shape = expressionShape(assignment.expr, paths, aliases);
      if (shape !== null) applyAssignedShape(assignment.target, shape, paths);
    }
    if (paths.length === before) break;
  }
  markUnreadGetters(getters, paths);
}

/**
 * Marks a getter `opaque` when nothing gives the shape of its result: an own `return` the analyzer cannot read
 * (`Array.from(map.values())`, a local filled in a loop, `.find(…)` on a volume's list the script does not hold), no
 * field read from another `return`, and no JSDoc type. The paths bound under it are not checked, and scriptReadValidator
 * says so once with `wcs/path-dynamic-unknown`; before, each was a false `wcs/binding-path-missing` (issue #1007, the
 * recipe app a person wrote). A getter whose every `return` is a scalar has nothing under it: those stay reported.
 */
function markUnreadGetters(getters: ReadonlyMap<string, PropertyInfo>, paths: PathCandidate[]): void {
  const unread = new Map<string, string>();
  for (const [name, prop] of getters) {
    if (prop.declaredType !== undefined) continue;
    const candidate = paths.find((p) => p.path === name && p.kind === 'computed');
    if (candidate === undefined || candidate.typed === true || candidate.openKeys === true) continue;
    // (a path getter under it — `get "recipe.servings"()` — says nothing of what the getter itself returns)
    if (paths.some((p) => p.path.startsWith(`${name}.`) && p.path !== `${name}.*` && p.path !== `${name}.length`
      && (p.kind === 'data' || p.kind === 'list'))) continue;
    if (paths.some((p) => p.path === `${name}.*` && (p.opaque !== undefined || p.openKeys === true || p.typed === true))) continue;
    const text = unreadReturn(prop.value as string, paths);
    if (text !== null) unread.set(name, text);
  }
  for (const [name, text] of unread) {
    const flat = text.replace(/\s+/g, ' ');
    (paths.find((p) => p.path === name && p.kind === 'computed') as PathCandidate).opaque =
      { name: flat.length <= MAX_UNREAD_TEXT ? flat : `${flat.slice(0, MAX_UNREAD_TEXT - 1)}…` };
  }
}

/** The first own `return` of a getter's body whose value may hold paths the analyzer does not know, or null. */
function unreadReturn(body: string, paths: PathCandidate[]): string | null {
  const scan = maskCommentsAndStrings(body);
  const aliases = collectAliases(body, paths);
  const scalars = new Set<string>();
  for (const m of scan.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=(?![=>])/g)) {
    const value = readExpression(body, scan, (m.index as number) + m[0].length);
    if (!isFilledLater(scan, m[1]) && isScalarExpression(value, scalars, paths)) scalars.add(m[1]);
  }
  for (const start of ownReturnEnds(scan)) {
    const text = readExpression(body, scan, start);
    if (isScalarExpression(text, scalars, paths)) continue;
    const name = /^[$A-Za-z_][$\w]*$/.exec(text)?.[0];
    if (name !== undefined && isFilledLater(scan, name)) return text;
    const shape = expressionShape(text, paths, aliases);
    if (shape === null) return text;
    if (shape.isList || shape.fields.length > 0) continue;
    // a mirror of a path the script does not hold (a volume's, an element's slot), or of one whose value is unread
    if (shape.mirrors.some(({ from }) => !hasPath(paths, from) || paths.some((p) => p.path === from && (p.opaque !== undefined || p.openKeys === true)))) return text;
  }
  return null;
}

/** Is the local `name` of a body given its contents after its declaration (`names.push(…)`, `o.a = …`, `o = …`)? */
function isFilledLater(scan: string, name: string): boolean {
  const id = name.replace(/\$/g, '\\$&');
  return new RegExp(
    String.raw`(?<![$\w.])${id}\s*(?:\??\.\s*(?:push|unshift|splice|fill)\s*\(|(?:\.\s*[$\w]+|\[[^\]]*\])+\s*(?:\?\?|\|\||&&)?=(?![=>]))`
    + String.raw`|(?<!(?:const|let|var)\s+|[$\w.])${id}\s*=(?![=>])|\bObject\s*\.\s*assign\s*\(\s*${id}\b`,
  ).test(scan);
}

/** Calls whose result is a string, a number or a boolean. */
const SCALAR_CALL = /(?:^(?:Number|String|Boolean|parseInt|parseFloat|JSON\s*\.\s*stringify|Math\s*\.\s*\w+)|\.\s*(?:join|toFixed|toString|toLocaleString|toLocaleDateString|toLocaleTimeString|toISOString|toUpperCase|toLowerCase|trim|padStart|padEnd|replace|replaceAll|includes|some|every|has|indexOf|findIndex|startsWith|endsWith|getTime|format))\s*\([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*\)$/;

/**
 * Is the value of the expression one with nothing a path reaches: a literal, a template, a comparison or a sum, a
 * negation, a call that gives a string / number / boolean, `null` / `undefined`, `x.length` / `x.size`, a local that
 * holds one, or a path of the state seeded with one?
 */
function isScalarExpression(text: string, scalars: ReadonlySet<string>, paths: readonly PathCandidate[]): boolean {
  const expr = stripWrappingParens(text.trim());
  if (expr === '') return true;
  const scan = maskCommentsAndStrings(expr);
  const ternary = splitTernary(scan);
  if (ternary !== null) {
    return [expr.slice(ternary[0] + 1, ternary[1]), expr.slice(ternary[1] + 1)].every((part) => isScalarExpression(part, scalars, paths));
  }
  const operands = splitTopLevel(scan, /\|\||\?\?|&&/g);
  if (operands.length > 1) return operands.every(([s, e]) => isScalarExpression(expr.slice(s, e), scalars, paths));
  if (/^(?:null|undefined|true|false|NaN|Infinity)$/.test(expr) || /^-?[\d.]/.test(expr) || /^(?:!|typeof\b|["'`][^"'`]*["'`]$)/.test(scan)) return true;
  if (splitTopLevel(scan, /[=!]==?|[<>]=?|(?<!\+)\+(?!\+)|(?<!-)-(?!-)|\*|\/|%|\binstanceof\b|\bin\b/g).length > 1 && !/=>/.test(scan)) return true;
  if (/\.\s*(?:length|size)$/.test(scan) || scalars.has(expr) || SCALAR_CALL.test(scan)) return true;
  const path = /^this\s*(?:\.\s*([$\w]+)|\[\s*(["'])([^"']+)\2\s*\])$/.exec(expr);
  const seed = path === null ? undefined : paths.find((p) => p.path === (path[1] ?? path[3]));
  return seed?.typeHint !== undefined && /^(?:string|number|boolean)$/.test(seed.typeHint);
}

/**
 * getter 本体の `return` 式すべての形の和。読める式が 1 つも無ければ null。
 * 本体そのものの `return` だけを読む — 入れ子の関数（`map` のコールバック）の `return { … }` は getter の戻り値ではない
 * （city-library の継ぎ目アプリ: 内側のコールバックの `return { dayText }` を getter の形と読んでいた）。
 */
function getterResultShape(body: string, paths: PathCandidate[]): ResultShape | null {
  const scan = maskCommentsAndStrings(body);
  const aliases = collectAliases(body, paths);
  const texts: string[] = [];
  const shapes: (ResultShape | null)[] = [];
  for (const start of ownReturnEnds(scan)) {
    const text = readExpression(body, scan, start);
    texts.push(text);
    shapes.push(expressionShape(text, paths, aliases));
  }
  return mergeAlternatives(texts, shapes);
}

/**
 * The shape of alternatives (a conditional's branches, `||` / `??` operands, a getter's returns): their union. When the
 * union is a list only because of `[]` alternatives, and another alternative cannot be read or is a value not known to
 * be a list, the rows are not known (`openRows`) — reading them from the `[]` made every row field "missing" (the
 * lending-desk seam app: `return this.counter ? this.counter.pickups : []`). A bare `return;` is neither.
 */
function mergeAlternatives(texts: readonly string[], shapes: readonly (ResultShape | null)[]): ResultShape | null {
  const read = shapes.filter((s): s is ResultShape => s !== null);
  if (read.length === 0) return null;
  const merged = mergeShapes(read);
  const open = read.find((s) => s.openRows !== undefined);
  if (open !== undefined) return { ...merged, openRows: open.openRows };
  if (!merged.isList) return merged;
  const onlyEmpty = read.every((s) => !s.isList || (s.mirrors.length === 0 && s.fields.length === 0 && s.opaque !== true));
  const unknownAt = shapes.findIndex((s, i) => (s === null && texts[i].trim() !== '') || (s !== null && !s.isList && s.fields.length === 0));
  return onlyEmpty && unknownAt >= 0 ? { ...merged, openRows: texts[unknownAt].trim() } : merged;
}

/** Keywords whose `(…)` is followed by a block, not a function body (`if (x) {`, `catch (e) {`). */
const BLOCK_HEADS: ReadonlySet<string> = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);

/**
 * The offsets just after each `return` keyword of a function body itself (the masked text of its `{ … }` content), not
 * of a function nested in it: a `{` after `=>`, or after the `)` of a parameter list (`function (d) {`, `m(d) {`), opens
 * a nested function's body, whose returns are its own; a `{` after `if (…)` / `else` / `try` / an object literal does
 * not.
 */
function ownReturnEnds(scan: string): number[] {
  const out: number[] = [];
  // per open brace: whether it opens a nested function's body
  const stack: boolean[] = [];
  let nested = 0;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '{') {
      const opens = opensFunctionBody(scan, i);
      stack.push(opens);
      if (opens) nested++;
    } else if (ch === '}') {
      if (stack.pop() === true) nested--;
    } else if (nested === 0 && ch === 'r' && /^return\b/.test(scan.slice(i, i + 7)) && !/[\w$.]/.test(scan[i - 1] ?? '')) {
      out.push(i + 6);
      i += 5;
    }
  }
  return out;
}

/** Whether the `{` at `at` opens a function body (see ownReturnEnds). */
function opensFunctionBody(scan: string, at: number): boolean {
  let end = at - 1;
  while (end >= 0 && /\s/.test(scan[end])) end--;
  if (end >= 1 && scan[end] === '>' && scan[end - 1] === '=') return true;
  if (scan[end] !== ')') return false;
  // the `(` that matches, and the word before it: a block head, or a function's name / `function`
  let depth = 0;
  let i = end;
  for (; i >= 0; i--) {
    if (scan[i] === ')') depth++;
    else if (scan[i] === '(' && --depth === 0) break;
  }
  let wordEnd = i - 1;
  while (wordEnd >= 0 && /\s/.test(scan[wordEnd])) wordEnd--;
  let wordStart = wordEnd;
  while (wordStart >= 0 && /[$\w]/.test(scan[wordStart])) wordStart--;
  const head = scan.slice(wordStart + 1, wordEnd + 1);
  return !BLOCK_HEADS.has(head);
}

/** 本体の `const list = this.products.filter(…)` の別名（最初の宣言が勝つ）。 */
function collectAliases(body: string, paths: PathCandidate[]): Map<string, ResultShape> {
  const scan = maskCommentsAndStrings(body);
  const aliases = new Map<string, ResultShape>();
  for (const m of scan.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=(?![=>])/g)) {
    const name = m[1];
    if (aliases.has(name)) continue;
    const start = (m.index as number) + m[0].length;
    const shape = expressionShape(readExpression(body, scan, start), paths, aliases);
    if (shape !== null) aliases.set(name, shape);
  }
  return aliases;
}

/**
 * `this.<key> = …` / `this["<path>"] = …` の単純代入（`=` だけ。`==` / `=>` と複合代入は除く。
 * `this.a.b = …` は `=` の前にもう 1 段あるので当たらない — 素のプロパティ書き込みは wcs/nested-assign の担当）。
 * マスク済み鏡像で走査するので、引用符付きパス（group 2）は `d` フラグの indices で原文から取り直す。
 */
const PLAIN_ASSIGN = new RegExp(String.raw`\bthis\s*(?:\.\s*([$\w]+)|\[\s*["']([^"']+)["']\s*\])\s*=(?![=>])`, 'gd');

/** 代入 1 件: 書き込む先のパス・右辺の式・それを囲むトップレベルの getter / メソッドの本体（別名を引く）。 */
interface Assignment {
  readonly target: string;
  readonly expr: string;
  readonly body: string | null;
}

/** スクリプトのどこかにある `this.<key> = <式>` を集める（`$` ルート・`*` 入りのパスは除く）。 */
function collectAssignments(script: string, rootStart: number, props: readonly PropertyInfo[]): Assignment[] {
  const scan = maskCommentsAndStrings(script);
  const bodies = props
    .filter(p => (p.kind === 'getter' || p.kind === 'method') && p.value !== undefined && p.valueStart !== undefined)
    .map(p => ({ start: rootStart + (p.valueStart as number), body: p.value as string }));
  const out: Assignment[] = [];
  PLAIN_ASSIGN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PLAIN_ASSIGN.exec(scan)) !== null) {
    // `other.this.x = …` は state への書き込みではない
    if (/\.\s*$/.test(scan.slice(Math.max(0, match.index - 8), match.index))) continue;
    const span = match.indices![1] ?? match.indices![2];
    const target = script.slice(span[0], span[1]);
    if (target.startsWith('$') || target.includes('*')) continue;
    const expr = readExpression(script, scan, match.index + match[0].length);
    const owner = bodies.find(b => b.start <= match!.index && match!.index < b.start + b.body.length);
    out.push({ target, expr, body: owner?.body ?? null });
  }
  return out;
}

/**
 * 代入の右辺の形を、書き込む先に足す。新しいパスは作らない — 先がデータ（getter の setter へ
 * 書く代入は getter の形を言わない）で、**既にリストと分かっている**（`<path>.*` が候補にある）なら
 * 右辺のリストの行を、**オブジェクトリテラルを種にしている**なら右辺のオブジェクトのキーを足す
 * （種のキーとの和）。`null` を種にしたキーや、形の食い違う右辺（リストへオブジェクト）からは何も足さない。
 *
 * 右辺のオブジェクトリテラルの spread（`{ ...noErrors(), ...parse(e) }`）は追わない — 行リテラルと同じ規則で、
 * 名前の書かれたキーだけが形になる。候補の集合に「開いた形」は無く（`data: make()` の下は今も
 * 「存在しない」）、spread が持ち込むキーへの束縛は今までどおり warning のまま残る。
 */
function applyAssignedShape(target: string, shape: ResultShape, paths: PathCandidate[]): void {
  const declared = paths.find(p => p.path === target);
  if (declared === undefined || declared.kind !== 'data') return;
  if (hasPath(paths, `${target}.*`)) {
    if (shape.isList) applyResultShape(target, shape, paths);
    return;
  }
  if (!shape.isList && declared.rawInitial !== undefined && isObjectLiteral(declared.rawInitial)) {
    applyResultShape(target, shape, paths);
  }
}

/**
 * `start` から式 1 つ分の原文を切り出す。深さ 0 の `;` / `,` / 閉じ括弧で止まり、深さ 0 の改行では、
 * 次の行が `.` / `?` / `:` / `|` / `&` で始まるか、行末が演算子で終わるとき（連鎖・三項の継続）だけ続ける。
 */
function readExpression(text: string, scan: string, start: number): string {
  let depth = 0;
  let i = start;
  for (; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (ch === ';' || ch === ',')) break;
    else if (depth === 0 && ch === '\n') {
      const before = scan.slice(start, i).trimEnd();
      const after = scan.slice(i + 1).trimStart();
      if (before === '') continue;
      if (!/[.?:|&+\-*/=(,]$/.test(before) && !/^[.?:|&]/.test(after)) break;
    }
  }
  return text.slice(start, i).trim();
}

/**
 * 式の形。読めなければ null。`keepOpaque` は形の分からない元（OPAQUE）をそのまま返す — 外側の式（`[...x]`・`Array.from(x, …)`）が
 * 続けて `map` で行の形を決めることがあるので。
 */
function expressionShape(
  text: string,
  paths: PathCandidate[],
  aliases: Map<string, ResultShape>,
  keepOpaque = false,
): ResultShape | null {
  const expr = stripWrappingParens(text.trim());
  if (expr === '') return null;
  const scan = maskCommentsAndStrings(expr);

  // 三項演算子（深さ 0 の `?` … `:`）・`||` / `??` は両辺の和
  const ternary = splitTernary(scan);
  if (ternary !== null) {
    const texts = [expr.slice(ternary[0] + 1, ternary[1]), expr.slice(ternary[1] + 1)];
    return mergeAlternatives(texts, texts.map(part => expressionShape(part, paths, aliases)));
  }
  const operands = splitTopLevel(scan, /\|\||\?\?/g);
  if (operands.length > 1) {
    const texts = operands.map(([s, e]) => expr.slice(s, e));
    return mergeAlternatives(texts, texts.map(part => expressionShape(part, paths, aliases)));
  }

  // オブジェクトリテラル
  if (scan.startsWith('{')) {
    if (extractDelimitedContent(expr, scan, 0, '{', '}').length !== expr.length - 2) return null;
    return { isList: false, mirrors: [], fields: literalFields(expr, '', aliases) };
  }

  // `[...this.todos]`（要素がスプレッド 1 つの配列リテラル）と、それに続く連鎖
  let shape: ResultShape | null;
  let rest: number;
  if (scan.startsWith('[')) {
    const inner = extractDelimitedContent(expr, scan, 0, '[', ']');
    rest = inner.length + 2;
    if (inner.trim() === '') {
      // `[]` — the fallback of `this.items ?? []`: a list, whose rows the chain decides
      shape = EMPTY_LIST;
    } else {
      const spread = /^\s*\.\.\.([\s\S]+)$/.exec(inner);
      if (spread === null || splitTopLevelElements(inner).length !== 1) return null;
      // a spread of a source of unknown shape (`[...Array(n).keys()]`, `[...PERMS]`) stays one: a `map` after it decides
      // the rows (the music-room seam app)
      const source = expressionShape(spread[1], paths, aliases, true);
      if (source === null || !source.isList) return null;
      shape = source;
    }
  } else if (scan.startsWith('(')) {
    // `(this.items ?? []).map(…)`: the expression in the parentheses is the base of the chain. One it cannot read
    // (`(await res.json()).map(…)`) is a source of unknown shape: only a `map` with a literal gives it rows
    const inner = extractDelimitedContent(expr, scan, 0, '(', ')');
    shape = expressionShape(inner, paths, aliases) ?? OPAQUE;
    rest = inner.length + 2;
  } else if (/^Array\s*\.\s*from\s*\(/.test(scan)) {
    // `Array.from(source, mapper)`: the mapper is a `map` over the source (the music-room seam app)
    const open = scan.indexOf('(');
    const args = extractDelimitedContent(expr, scan, open, '(', ')');
    const from = arrayFromShape(args, paths, aliases);
    if (from === null) return null;
    shape = from;
    rest = open + args.length + 2;
  } else {
    const base = readBase(expr, scan, aliases, paths);
    if (base === null) return null;
    ({ shape, rest } = base);
  }
  return applyChain(expr, scan, rest, shape, paths, aliases, keepOpaque);
}

/**
 * `Array.from(source[, mapper])` の形。mapper は元の行への `map` と同じに読む — `Array.from({ length: n }, (_, i) => ({ … }))`・
 * `Array.from(this.items, (x) => ({ ...x, … }))` の行はリテラル（`...x` があれば元の行も）。mapper が無ければ元の行のまま
 * （`Array.from(this.items)`）。元がリストと分からなければ（`{ length: n }`・`"abc"`・`new Set(…)`）形の分からない元。
 */
function arrayFromShape(args: string, paths: PathCandidate[], aliases: Map<string, ResultShape>): ResultShape | null {
  const [source, mapper, ...more] = splitTopLevelElements(args);
  if (source === undefined || more.length > 1) return null;
  const sourceShape = expressionShape(source, paths, aliases, true);
  const rows = sourceShape !== null && sourceShape.isList ? sourceShape : OPAQUE;
  return mapper === undefined ? rows : mapRows(mapper, rows, paths, aliases);
}

/** `this.a.b` / `this["a.*.b"]` / 別名。続く `.method(` の手前まで。 */
function readBase(
  expr: string,
  scan: string,
  aliases: Map<string, ResultShape>,
  paths: PathCandidate[],
): { shape: ResultShape; rest: number } | null {
  const alias = /^([$\w]+)/.exec(scan);
  if (alias === null) return null;
  if (alias[1] !== 'this') {
    // a member of a name (`r.tags.map(…)` in a callback): its shape is not known either — only a map decides it
    let rest = alias[1].length;
    let member = false;
    for (;;) {
      const dot = /^\s*\??\.\s*([$\w]+)/.exec(scan.slice(rest));
      if (dot === null || /^\s*\(/.test(scan.slice(rest + dot[0].length))) break;
      rest += dot[0].length;
      member = true;
    }
    const shape = member ? undefined : aliases.get(alias[1]);
    // 別名でない名前（モジュールの定数・関数）: 形は分からない — 連鎖の map だけが行の形を決める
    return { shape: shape ?? OPAQUE, rest };
  }
  const segments: string[] = [];
  let i = 4;
  for (;;) {
    const dot = /^\s*\??\.\s*([$\w]+)/.exec(scan.slice(i));
    if (dot !== null) {
      // `.name(` はメソッド呼び出し ── ベースのパスはその手前まで
      if (/^\s*\(/.test(scan.slice(i + dot[0].length))) break;
      segments.push(dot[1]);
      i += dot[0].length;
      continue;
    }
    const bracket = /^\s*\[\s*(["'])/.exec(scan.slice(i));
    if (bracket !== null) {
      const open = i + bracket[0].length - 1;
      const close = scan.indexOf(']', open);
      const literal = /^(["'])([^"']*)\1\s*$/.exec(expr.slice(open, close));
      if (close === -1 || literal === null) return null;
      segments.push(literal[2]);
      i = close + 1;
      continue;
    }
    break;
  }
  const path = segments.join('.');
  // `this.$getAll(…)` などの API の結果: 形は分からない（連鎖の map が決める）
  if (path === '' && /^\s*\??\.\s*\$[$\w]*\s*\(/.test(scan.slice(4))) return { shape: OPAQUE, rest: 4 };
  if (path === '' || path.startsWith('$')) return null;
  return {
    shape: { isList: hasPath(paths, `${path}.*`), mirrors: [{ from: path, to: '' }], fields: [] },
    rest: i,
  };
}

/**
 * `.filter(…)` / `.find(…)` / `.map(…)` の連鎖。最後まで読めたときだけ形を返す（`keepOpaque` なら、形の分からない元の
 * ままでも返す）。
 */
function applyChain(
  expr: string,
  scan: string,
  start: number,
  initial: ResultShape,
  paths: PathCandidate[],
  aliases: Map<string, ResultShape>,
  keepOpaque = false,
): ResultShape | null {
  let shape = initial;
  let i = start;
  while (scan.slice(i).trim() !== '') {
    // 形の分からない元への呼び出し（`helper(…)`）は飛ばす
    if (shape.opaque && /^\s*\(/.test(scan.slice(i))) {
      const open = scan.indexOf('(', i);
      i = open + extractDelimitedContent(expr, scan, open, '(', ')').length + 2;
      continue;
    }
    const call = /^\s*\??\.\s*([$\w]+)\s*\(/.exec(scan.slice(i));
    if (call === null) return null;
    const open = i + call[0].length - 1;
    const args = extractDelimitedContent(expr, scan, open, '(', ')');
    i = open + args.length + 2;
    const method = call[1];
    if (shape.opaque) {
      // 分からない行のまま並べ替え・絞り込みしても分からない。map だけが形を作る
      if (method === 'map') {
        const mapped = mapRows(args, shape, paths, aliases);
        if (mapped === null) return null;
        shape = mapped;
      }
      continue;
    }
    if (ROW_PRESERVING_METHODS.has(method)) {
      if (!shape.isList) return null;
    } else if (ROW_PICKING_METHODS.has(method)) {
      if (!shape.isList) return null;
      shape = pickRow(shape);
    } else if (method === 'map') {
      // a value the state does not show as a list (seeded `null` until a fetch fills it): `map` makes it one, and
      // the callback's literal is the row — as for a source of unknown shape (the prod-booking seam app)
      const mapped = mapRows(args, shape.isList ? shape : OPAQUE, paths, aliases);
      if (mapped === null) return null;
      shape = mapped;
    } else {
      return null;
    }
  }
  return shape.opaque && !keepOpaque ? null : shape;
}

/** 形の分からない元。 */
const OPAQUE: ResultShape = { isList: true, mirrors: [], fields: [], opaque: true };
/** 空の配列リテラル `[]`: 行の無いリスト。 */
const EMPTY_LIST: ResultShape = { isList: true, mirrors: [], fields: [] };

/** リストの形 → その行 1 つの形。 */
function pickRow(shape: ResultShape): ResultShape {
  return {
    isList: false,
    mirrors: shape.mirrors.map(m => (m.to === '' ? { from: `${m.from}.*`, to: '' as const } : { from: m.from, to: '' as const })),
    fields: shape.fields.filter(f => f.to === '.*').map(f => ({ ...f, to: '' as const })),
  };
}

/**
 * `map` のコールバック（`t => ({ … })` / `(t) => { return { … }; }` / `function (t) { return { … }; }`）が
 * 返すオブジェクトリテラルから行の形を作る。`...t`（引数のスプレッド）があれば元の行も写す。
 */
function mapRows(args: string, shape: ResultShape, paths: PathCandidate[], outer: Map<string, ResultShape>): ResultShape | null {
  const [callback] = splitTopLevelElements(args);
  if (callback === undefined) return null;
  // 引数は名前 1 つか、分割代入（`([key, value]) =>` — 元の行はスプレッドできない）
  const head = /^(?:async\s+)?(?:function\b[^(]*\(\s*([$\w]+)?[^)]*\)|\(\s*([$\w]+)?[^)]*\)|([$\w]+))\s*(=>)?\s*/.exec(callback);
  if (head === null) return null;
  const param = head[1] ?? head[2] ?? head[3];
  const body = callback.slice(head[0].length);
  const literals: string[] = [];
  // the names the callback's literal may use: the enclosing function's aliases, and the callback's own
  let aliases = outer;
  const bodyScan = maskCommentsAndStrings(body);
  if (bodyScan.startsWith('(')) {
    const inner = stripWrappingParens(body).trim();
    if (inner.startsWith('{')) literals.push(inner);
  } else if (bodyScan.startsWith('{')) {
    // the callback's own `return { … }` (each of them), not one of a function nested in it — the rows of
    // `ids.map((id) => { const days = list.map((d) => { return { dayText }; }); return { id, days }; })` are
    // `{ id, days }` (the city-library seam app: the inner literal was taken)
    const block = extractDelimitedContent(body, bodyScan, 0, '{', '}');
    const blockScan = maskCommentsAndStrings(block);
    aliases = new Map([...outer, ...collectAliases(block, paths)]);
    for (const end of ownReturnEnds(blockScan)) {
      const ret = /^\s*\{/.exec(blockScan.slice(end));
      if (ret === null) continue;
      const open = end + ret[0].length - 1;
      literals.push(`{${extractDelimitedContent(block, blockScan, open, '{', '}')}}`);
    }
  }
  if (literals.length === 0) return null;
  const spreadsRow = literals.some(literal => splitTopLevelElements(extractObjectContent(literal)).some(e => e === `...${param}`));
  return {
    isList: true,
    mirrors: spreadsRow
      ? shape.mirrors.map(m => (m.to === '' ? { from: `${m.from}.*`, to: '.*' as const } : m))
      : [],
    fields: [
      ...(spreadsRow ? shape.fields.filter(f => f.to === '.*') : []),
      ...literals.flatMap(literal => literalFields(literal, '.*', aliases)),
    ],
  };
}

/**
 * 形を `getter` の下の候補として足す（既にあるパスは上書きしない）。`openRows`: a getter's result whose rows are not known
 * (ResultShape.openRows) has them open — unless a JSDoc type or another source gave them fields.
 */
function applyResultShape(getter: string, shape: ResultShape, paths: PathCandidate[], openRows = false): void {
  if (shape.isList) {
    if (!hasPath(paths, `${getter}.*`)) paths.push({ path: `${getter}.*`, kind: 'list' });
    if (!hasPath(paths, `${getter}.length`)) paths.push({ path: `${getter}.length`, kind: 'data', typeHint: 'number' });
    if (openRows && shape.openRows !== undefined) {
      const rows = paths.find((p) => p.path === `${getter}.*`) as PathCandidate;
      // (a row accessor the script declares — `get "pickups.*.time"()` — is not a field of the rows' data)
      const fields = paths.some((p) => p.path.startsWith(`${getter}.*.`) && (p.kind === 'data' || p.kind === 'list'));
      if (rows.typed !== true && rows.opaque === undefined && !fields) {
        const flat = shape.openRows.replace(/\s+/g, ' ');
        rows.opaque = { name: flat.length <= MAX_UNREAD_TEXT ? flat : `${flat.slice(0, MAX_UNREAD_TEXT - 1)}…` };
      }
    }
  }
  for (const { from, to } of shape.mirrors) {
    // 写す元が getter 自身の下（`get a() { return this.a… }`）なら写さない
    if (from === getter || from.startsWith(`${getter}.`)) continue;
    const sources = paths.filter(p => p.path.startsWith(`${from}.`) && (p.kind === 'data' || p.kind === 'list'));
    for (const source of sources) {
      const target = `${getter}${to}${source.path.slice(from.length)}`;
      if (!hasPath(paths, target)) paths.push(withHint({ path: target, kind: source.kind }, source.typeHint));
    }
  }
  for (const { to, field, shape: fieldShape } of shape.fields) {
    pushRowFieldPaths(`${getter}${to}.${field.name}`, field, paths, 1);
    if (fieldShape !== undefined) applyResultShape(`${getter}${to}.${field.name}`, fieldShape, paths);
  }
}

function mergeShapes(shapes: ResultShape[]): ResultShape {
  return {
    isList: shapes.some(s => s.isList),
    mirrors: shapes.flatMap(s => s.mirrors),
    fields: shapes.flatMap(s => s.fields),
  };
}

/** 式全体を包む括弧（`(a)`）を外す。`(a) && (b)` は外さない。 */
function stripWrappingParens(text: string): string {
  let expr = text.trim();
  for (;;) {
    if (!expr.startsWith('(')) return expr;
    const scan = maskCommentsAndStrings(expr);
    const inner = extractDelimitedContent(expr, scan, 0, '(', ')');
    if (inner.length !== expr.length - 2) return expr;
    expr = inner.trim();
  }
}

/** 深さ 0 の三項演算子 `?` と対応する `:` の位置。`?.` と `??` は演算子ではない。 */
function splitTernary(scan: string): [number, number] | null {
  let depth = 0;
  let question = -1;
  let nested = 0;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth !== 0) continue;
    else if (ch === '?') {
      if (scan[i + 1] === '.' || scan[i + 1] === '?' || scan[i - 1] === '?') continue;
      if (question === -1) question = i;
      else nested++;
    } else if (ch === ':' && question !== -1) {
      if (nested > 0) nested--;
      else return [question, i];
    }
  }
  return null;
}

/** 深さ 0 の区切り（`||` / `??`）で式を割り、各オペランドの範囲を返す。 */
function splitTopLevel(scan: string, separator: RegExp): [number, number][] {
  const out: [number, number][] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0) {
      separator.lastIndex = i;
      const m = separator.exec(scan);
      if (m !== null && m.index === i) {
        out.push([start, i]);
        start = i + m[0].length;
        i = start - 1;
      }
    }
  }
  out.push([start, scan.length]);
  return out;
}

/** 候補集合にパスが既にあるか。 */
function hasPath(paths: PathCandidate[], path: string): boolean {
  return paths.some(p => p.path === path);
}

/**
 * 要素列（配列リテラルの中身 / 引数列 / オブジェクトリテラルの中身）を深さ 0 の `,` で
 * 分割し、トリム済みの原文スライスを返す（空要素は除く）。括弧の数え上げは鏡像で行う。
 */
function splitTopLevelElements(text: string): string[] {
  const scan = maskCommentsAndStrings(text);
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
    } else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map(e => e.trim()).filter(e => e.length > 0);
}

/**
 * `$streams` エントリ定義オブジェクトから `initial` プロパティを取り出す。
 */
function findStreamInitialProperty(entryValue: string): PropertyInfo | undefined {
  const defProps = parseTopLevelProperties(extractObjectContent(entryValue));
  return defProps.find(p => p.kind === 'data' && p.name === 'initial');
}

/** `$scan` の出力名として成立するか（平坦・`$` 始まりでない — runtime の assertOutputName の形の部分と同条件）。 */
function isFlatScanOutputName(name: string): boolean {
  return name.length > 0 && !name.startsWith('$') && !name.includes('.') && !name.includes('*');
}

/**
 * 配列リテラルから文字列リテラル要素を取り出す（`$commandTokens` / `$eventTokens` 用）。
 */
function extractStringArrayItems(value: string): string[] {
  if (!isArrayLiteral(value)) return [];
  const items: string[] = [];
  const regex = /["']([^"'\\]+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(value)) !== null) {
    items.push(match[1]);
  }
  return items;
}

/**
 * ネストしたオブジェクトリテラルを展開する最大深度。
 * JSON 側（collectJsonPaths）と同じ予算にして、両解析の到達範囲を揃える。
 */
const MAX_OBJECT_NEST_DEPTH = 5;

/**
 * データプロパティ1つ分のパス候補を生成する
 * （配列ならワイルドカード・`.length`・要素子パス、オブジェクトなら子パスも展開）。
 */
interface AccessorPair {
  readonly get: boolean;
  readonly set: boolean;
}

/** 同じトップレベルキーの宣言を畳んだ結果。データ（メソッドを含む）か、get / set の組。 */
type EffectiveDescriptor = 'data' | AccessorPair;

/**
 * 同じトップレベルキーを複数回書いた宣言を、オブジェクトリテラルの評価順どおりに畳む。
 * データの後のアクセサはデータを置き換え、アクセサの後のデータはアクセサを置き換え、
 * get と set は同じキーのアクセサに合わさる（ランタイムが読む property descriptor と同じ）。
 */
function effectiveTopLevelDescriptors(props: readonly PropertyInfo[]): Map<string, EffectiveDescriptor> {
  const effective = new Map<string, EffectiveDescriptor>();
  for (const prop of props) {
    if (prop.kind !== 'getter') {
      effective.set(prop.name, 'data');
      continue;
    }
    const current = effective.get(prop.name);
    const pair: AccessorPair = current === undefined || current === 'data' ? { get: false, set: false } : current;
    effective.set(prop.name, prop.accessor === 'set' ? { ...pair, set: true } : { ...pair, get: true });
  }
  return effective;
}

function pushDataPropertyPaths(prop: PropertyInfo, paths: PathCandidate[], typedefs: JsDocTypedefs, scope: ModuleScope): void {
  pushDataPropertyPathsAt(prop.name, prop, paths, 0, typedefs, scope);
}

/**
 * `path` に紐づくデータプロパティのパス候補を生成し、オブジェクトリテラルなら
 * 子プロパティへ再帰する（`MAX_OBJECT_NEST_DEPTH` まで）。
 * JSDoc `@type` で形が宣言されていれば、値から読めなかった分をその形から足す。
 */
function pushDataPropertyPathsAt(
  path: string,
  prop: PropertyInfo,
  paths: PathCandidate[],
  depth: number,
  typedefs: JsDocTypedefs,
  scope?: ModuleScope,
): void {
  // データプロパティ。値が名前（`{ t }`・`items: ITEMS`・JSDoc の `typeof import(…)`）なら、その名前が束縛する式を読む
  const followed = scope === undefined ? null : followValue(prop, scope);
  let candidate: PathCandidate;
  let unread: UnreadSpread | null = null;
  if (followed === null) {
    // written in place. An expression it cannot read — a member of a name (`team: init.team`), a call
    // (`errs: emptyErrs()`), a conditional, a literal a call goes on from (`[1, 2].map(…)`) — has contents it does not
    // know: open, as a name it could not follow, not "missing" (unless a JSDoc @type declares them). The ekiden-entry
    // seam app wrote `team: init.team` beside `const init = emptyEntry()`: 91 false wcs/binding-path-missing
    const opaque = prop.value !== undefined && prop.declaredType === undefined && isUnreadExpression(prop.value)
      ? { opaque: unreadExpression(prop.value, scope) }
      : {};
    candidate = { path, kind: 'data', typeHint: prop.typeHint, rawInitial: prop.value?.trim(), ...opaque };
    paths.push(candidate);
    unread = pushLiteralStructurePaths(path, prop, paths, depth, typedefs, scope);
  } else {
    const value = followed.value;
    // a name is followed for its shape: a list or an object (what `for:` and the paths under it need), not a primitive's
    // type — the type checks of a binding (`attr.min: minQuantity` with `MIN_QUANTITY = 1`) stay as they were for names
    const shapeHint = value === null ? undefined : inferTypeHint(value.text);
    const typeHint = prop.typeHint ?? (shapeHint === 'array' || shapeHint === 'object' ? shapeHint : undefined);
    // a value it could not read has unknown contents — unless a JSDoc @type declares them
    const opaque = (value === null || !isReadableLiteral(value.text)) && prop.declaredType === undefined
      ? { opaque: { ...(followed.name !== undefined ? { name: followed.name } : {}), ...(followed.from !== undefined ? { from: followed.from } : {}) } }
      : {};
    candidate = withHint({ path, kind: 'data', rawInitial: prop.value?.trim(), ...opaque }, typeHint);
    paths.push(candidate);
    if (value !== null) unread = pushLiteralStructurePaths(path, { ...prop, value: value.text }, paths, depth, typedefs, value.scope);
  }
  // an object literal with a spread whose keys it could not read (`{ ...makeDraft() }`): the keys under it are not all
  // known — open, as a value it could not read, not "missing" (unless a JSDoc @type declares them)
  if (unread !== null && candidate.opaque === undefined && prop.declaredType === undefined) {
    candidate.opaque = { spread: unread.text, ...(unread.from !== undefined ? { from: unread.from } : {}) };
  }
  if (prop.declaredType !== undefined) {
    candidate.typed = true;
    const facts = declaredTypeFacts(prop.declaredType, typedefs);
    if (candidate.typeHint === undefined && facts.typeHint !== undefined) candidate.typeHint = facts.typeHint;
    if (facts.literals !== undefined) candidate.literals = facts.literals;
    pushDeclaredShapePaths(path, prop.declaredType, paths, depth, typedefs);
  }
}

/** A declared JSDoc type's type hint and finite values (each only when known), with the typedefs resolved. */
function declaredTypeFacts(type: JsDocType, typedefs: JsDocTypedefs): Pick<PathCandidate, 'typeHint' | 'literals'> {
  const typeHint = jsDocTypeHint(type, typedefs);
  const literals = jsDocLiteralValues(type, typedefs);
  return { ...(typeHint !== undefined ? { typeHint } : {}), ...(literals !== null ? { literals } : {}) };
}

/**
 * A spread in an object literal whose keys the analyzer could not read, as written (`...makeDraft()`), with the
 * specifier its name is imported from when it is an import it could not read.
 */
interface UnreadSpread {
  readonly text: string;
  readonly from?: string;
}

/** A key of an object literal, with the module its value is written in (its names resolve there). */
interface LiteralKey {
  readonly prop: PropertyInfo;
  readonly scope: ModuleScope | undefined;
}

/** How many spreads of spreads one object literal follows (`const A = { ...B }` — a cycle stops here). */
const MAX_SPREAD_HOPS = 8;

/**
 * The data keys of an object literal's content as the object is built: in the order written, a spread of a name bound
 * to an object literal (`draft: { ...EMPTY_DRAFT }` with `const EMPTY_DRAFT = { title: "" }` — followed through the
 * module's constants and imports, moduleValues.ts) bringing in that literal's keys where it stands, and a later key
 * replacing an earlier one of the same name. A spread it cannot read — a call, a `let`, an import it cannot read, a
 * name bound to anything but an object literal — is `unread` (the first one): the object then has keys it does not
 * know. `shorthands` reads `{ lang, t }` as keys (a row literal's first element is read without, as before).
 */
function objectLiteralKeys(
  content: string,
  scope: ModuleScope | undefined,
  shorthands: boolean,
  hops = 0,
): { keys: LiteralKey[]; unread: UnreadSpread | null } {
  const explicit = parseTopLevelProperties(content);
  const props = shorthands ? withShorthands(content, explicit) : explicit;
  const spreads = findObjectSpreads(content);
  if (spreads.length === 0) {
    return { keys: props.filter(p => p.kind === 'data').map(prop => ({ prop, scope })), unread: null };
  }
  type Item = { at: number; prop: PropertyInfo } | { at: number; spread: string };
  const items: Item[] = [
    ...props.map(prop => ({ at: prop.nameStart ?? 0, prop })),
    ...spreads.map(s => ({ at: s.start, spread: s.text })),
  ].sort((a, b) => a.at - b.at);
  const keys = new Map<string, LiteralKey>();
  const put = (key: LiteralKey): void => {
    keys.delete(key.prop.name);
    keys.set(key.prop.name, key);
  };
  let unread: UnreadSpread | null = null;
  for (const item of items) {
    if ('prop' in item) {
      put({ prop: item.prop, scope });
      continue;
    }
    const literal = hops < MAX_SPREAD_HOPS ? spreadLiteral(item.spread, scope) : { unread: { text: item.spread } };
    if ('unread' in literal) {
      unread ??= literal.unread;
      continue;
    }
    if (literal.text === null) continue;
    const nested = objectLiteralKeys(extractObjectContent(literal.text), literal.scope, true, hops + 1);
    for (const key of nested.keys) put(key);
    if (nested.unread !== null) unread ??= { text: item.spread };
  }
  return { keys: [...keys.values()].filter(k => k.prop.kind === 'data'), unread };
}

/**
 * The object literal a spread (`...EMPTY_DRAFT`, as written) brings in: `{ text, scope }` with the literal's text and
 * the module it is written in, `{ text: null }` for a spread that brings in nothing (`...null`), or `{ unread }`.
 */
function spreadLiteral(
  spread: string,
  scope: ModuleScope | undefined,
): { text: string; scope: ModuleScope | undefined } | { text: null } | { unread: UnreadSpread } {
  const expr = unwrapFreeze(spread.replace(/^\.\.\./, ''));
  if (expr === 'null' || expr === 'undefined') return { text: null };
  if (isObjectLiteral(expr)) return { text: expr, scope };
  if (scope === undefined || !isFollowableName(expr, scope)) return { unread: { text: spread } };
  const from = scope.importOf(expr);
  const unread = { unread: { text: spread, ...(from !== undefined ? { from } : {}) } };
  let current = scope.resolveName(expr);
  // the value may be wrapped (`Object.freeze({ … })`) or another name of the module it is in
  for (let hops = 0; current !== null && hops < MAX_SPREAD_HOPS; hops++) {
    const inner = unwrapFreeze(current.text);
    if (isObjectLiteral(inner)) return { text: inner, scope: current.scope };
    if (!isFollowableName(inner, current.scope)) return unread;
    current = current.scope.resolveName(inner);
  }
  return unread;
}

/** The spreads (`...expr`) among an object literal's content's top-level elements: where each starts, and its text. */
function findObjectSpreads(content: string): { start: number; text: string }[] {
  // (the mirror keeps a comment's `/*` `*/` and `//`: blank them too)
  const scan = maskCommentsAndStrings(content).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => ' '.repeat(c.length));
  const out: { start: number; text: string }[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= scan.length; i++) {
    const ch = scan[i];
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
    } else if ((ch === ',' && depth === 0) || i === scan.length) {
      const segment = scan.slice(start, i);
      const lead = segment.length - segment.trimStart().length;
      if (segment.trimStart().startsWith('...')) {
        const end = start + segment.trimEnd().length;
        out.push({ start: start + lead, text: content.slice(start + lead, end) });
      }
      start = i + 1;
    }
  }
  return out;
}

/** Names that are values written as words, not bindings to follow. */
const WORD_LITERALS: ReadonlySet<string> = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'this']);

function isBindingName(text: string): boolean {
  return /^[$A-Za-z_][$\w]*$/.test(text) && !WORD_LITERALS.has(text);
}

/** A name the module binds, or a member of a namespace import (`M.DEFAULT_SOUND` with `import * as M from "…"`). */
function isFollowableName(text: string, scope: ModuleScope): boolean {
  return isBindingName(text) || scope.isNamespaceMember(text);
}

/** `Object.freeze(x)` → `x` (repeated); anything else as it is. */
function unwrapFreeze(text: string): string {
  let expr = text.trim();
  for (;;) {
    const head = /^Object\s*\.\s*freeze\s*\(/.exec(expr);
    if (head === null) return expr;
    const scan = maskCommentsAndStrings(expr);
    const open = head[0].length - 1;
    const inner = extractDelimitedContent(expr, scan, open, '(', ')');
    if (open + inner.length + 2 !== expr.length) return expr;
    expr = inner.trim();
  }
}

/**
 * Whether a value's text is a literal whose shape the analyzer reads (or that has no paths under it): an object or
 * array literal, a string, number, boolean, null / undefined, a function. Anything else — a call, a conditional, a
 * member, `new …`, `await …` — has contents it does not know.
 */
function isReadableLiteral(text: string): boolean {
  const v = text.trim();
  return /^[[{"'`]/.test(v) || /^-?\.?\d/.test(v) || WORD_LITERALS.has(v)
    || /^(?:async\s+)?function\b/.test(v) || /^(?:async\s*)?(?:\([^()]*\)|[$\w]+)\s*=>/.test(v);
}

/**
 * Whether a value written in place is an expression whose contents the analyzer does not know: anything but a literal
 * it reads (isReadableLiteral), and an array or object literal something goes on from — `[1, 2].map(…)`,
 * `{ … }.rows`, `[…][0]`: the value is what the call or the member gives, not the literal. (A TypeScript `as` /
 * `satisfies` after the literal leaves it the literal.)
 */
function isUnreadExpression(value: string): boolean {
  const v = value.trim();
  if (!isReadableLiteral(v)) return true;
  const open = v[0];
  if (open !== '[' && open !== '{') return false;
  const scan = maskCommentsAndStrings(v);
  const inner = extractDelimitedContent(v, scan, 0, open, open === '[' ? ']' : '}');
  const rest = scan.slice(inner.length + 2).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ').trimStart();
  return /^(?:\?\.|\.|\[|\()/.test(rest);
}

/** How long an unread expression is quoted in a message at most. */
const MAX_UNREAD_TEXT = 40;

/**
 * An unread value written in place, for `PathCandidate.opaque`: the expression as written (on one line, shortened), and
 * the specifier its first name is imported from when it is an import (`emptyEntry()` with
 * `import { emptyEntry } from "./shape.js"`).
 */
function unreadExpression(value: string, scope: ModuleScope | undefined): { name: string; from?: string } {
  // (a comment before the expression is not part of what is quoted)
  const flat = value.trim().replace(/^(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)+/, '').replace(/\s+/g, ' ');
  const name = flat.length <= MAX_UNREAD_TEXT ? flat : `${flat.slice(0, MAX_UNREAD_TEXT - 1)}…`;
  const root = /^(?:\.\.\.|(?:new|await)\s+)*([$A-Za-z_][$\w]*)/.exec(flat)?.[1];
  const from = root === undefined || scope === undefined ? undefined : scope.importOf(root);
  return { name, ...(from !== undefined ? { from } : {}) };
}

/**
 * The first element of an array literal as written (`[newRunner(), newRunner()]` → `newRunner()`), or null for an
 * empty array.
 */
function firstArrayElement(value: string): string | null {
  const trimmed = value.trim();
  const scan = maskCommentsAndStrings(trimmed).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => ' '.repeat(c.length));
  // (taken from the mirror where only comments are blank: the element's own text, without a comment before it)
  const element = (end: number): string | null => {
    const from = 1 + (scan.slice(1, end).length - scan.slice(1, end).trimStart().length);
    return scan.slice(from, end).trim() === '' ? null : trimmed.slice(from, end).trim();
  };
  let depth = 0;
  for (let i = 1; i < scan.length; i++) {
    const ch = scan[i];
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      if (depth === 0) return element(i);
      depth--;
    } else if (ch === ',' && depth === 0) {
      return element(i);
    }
  }
  return null;
}

/**
 * What a data property's value is when it is written as a name: the expression the name is bound to (followed through
 * the module's constants and imports), or `value: null` when it cannot be followed — with the name and the specifier it
 * is imported from, for the message. A JSDoc `@type {typeof import("./en.js").default}` on the key names the value it
 * stands for. null when the value is written in place (a literal, a call — read as before).
 */
function followValue(prop: PropertyInfo, scope: ModuleScope): { value: ResolvedValue | null; name?: string; from?: string } | null {
  const type = parseTypeImport(prop.jsdocText);
  let current: ResolvedValue;
  let name: string | undefined;
  let from: string | undefined;
  if (type !== null) {
    const resolved = scope.resolveTypeImport(type);
    if (resolved === null) return { value: null, name: `typeof import("${type.specifier}").${type.name}`, from: type.specifier };
    current = resolved;
  } else {
    if (prop.value === undefined) return null;
    const written = prop.value.trim();
    const text = unwrapFreeze(written);
    if (!isFollowableName(text, scope)) {
      // a member of a name the module binds (`team: DEFAULTS.team`): the value of that key of its object literal
      const member = followMember(text, scope);
      if (member === undefined) return text === written ? null : { value: { text, scope } };
      name = text;
      from = member.from;
      if (member.value === null) return { value: null, name, from };
      current = member.value;
    } else {
      name = text;
      from = scope.importOf(text);
      const resolved = scope.resolveName(text);
      if (resolved === null) return { value: null, name, from };
      current = resolved;
    }
  }
  // the value it leads to may be wrapped (`Object.freeze(DICT)`) or another name of the module it is in
  for (let hops = 0; hops < 8; hops++) {
    const inner = unwrapFreeze(current.text);
    if (!isFollowableName(inner, current.scope)) return { value: inner === current.text ? current : { text: inner, scope: current.scope }, name, from };
    const next = current.scope.resolveName(inner);
    if (next === null) return { value: null, name, from };
    current = next;
  }
  return { value: null, name, from };
}

/**
 * What a member of a name is bound to — `DEFAULTS.team`, `M.DEFAULTS.team` with `M` a namespace import: the name is
 * followed to an object literal (through the module's constants, its imports and `Object.freeze`), and each key to its
 * value in turn. `value: null` when a step is not an object literal the analyzer reads or has no such key —
 * `init.team` with `const init = emptyEntry()` — with the specifier the name is imported from. undefined when the text
 * is not such a member (`this.x`, a call, `location.pathname` — no name of the module).
 */
function followMember(text: string, scope: ModuleScope): { value: ResolvedValue | null; from?: string } | undefined {
  const m = /^([$A-Za-z_][$\w]*)((?:\s*\.\s*[$A-Za-z_][$\w]*)+)$/.exec(text);
  if (m === null || WORD_LITERALS.has(m[1])) return undefined;
  const root = m[1];
  let keys = m[2].split('.').map((key) => key.trim()).filter((key) => key !== '');
  let current: ResolvedValue | null;
  if (scope.isNamespaceMember(`${root}.${keys[0]}`)) {
    current = scope.resolveName(`${root}.${keys[0]}`);
    keys = keys.slice(1);
  } else {
    current = scope.resolveName(root);
    if (current === null) return undefined;
  }
  const from = scope.importOf(root);
  const unread = { value: null, ...(from !== undefined ? { from } : {}) };
  for (const key of keys) {
    // the value may be wrapped (`Object.freeze({ … })`) or another name of the module it is in
    let literal: ResolvedValue | null = current;
    for (let hops = 0; literal !== null && hops < MAX_SPREAD_HOPS; hops++) {
      const inner = unwrapFreeze(literal.text);
      if (isObjectLiteral(inner)) {
        literal = { text: inner, scope: literal.scope };
        break;
      }
      literal = isFollowableName(inner, literal.scope) ? literal.scope.resolveName(inner) : null;
    }
    if (literal === null || !isObjectLiteral(literal.text)) return unread;
    const found = objectLiteralKeys(extractObjectContent(literal.text), literal.scope, true).keys.find((k) => k.prop.name === key);
    if (found === undefined || found.prop.value === undefined) return unread;
    current = { text: found.prop.value, scope: found.scope ?? literal.scope };
  }
  return { value: current, ...(from !== undefined ? { from } : {}) };
}

/**
 * JSDoc `@type` で宣言された形の候補を、既存候補を上書きせずに足す（値のリテラルが先 —
 * 同じパスがあれば値から読んだ型ヒントを残す）。初期値ではないので `rawInitial` は付けない。
 * `null` で始まる `fetch` の結果（`/** @type {{ id: number }[] | null} *\/ catalog: null`）の
 * 行の形（`catalog.*.id`）は、これが唯一の手掛かり。
 */
function pushDeclaredShapePaths(
  path: string,
  type: JsDocType,
  paths: PathCandidate[],
  depth: number,
  typedefs: JsDocTypedefs,
): void {
  const shape = jsDocShape(type, typedefs);
  // an index signature: any key below — the path is open (no candidates are made for the keys)
  if (shape.index !== undefined) {
    const candidate = paths.find((p) => p.path === path);
    if (candidate !== undefined) candidate.openKeys = true;
  }
  // a type of another module the lint could not read (typeImports.ts), or a list of it: what is under the path is
  // unknown, not missing — said at the path itself (its rows are not looked into)
  const unread = unreadImportType(type, typedefs);
  if (unread !== null) {
    const candidate = paths.find((p) => p.path === path);
    if (candidate !== undefined && candidate.opaque === undefined) candidate.opaque = { type: unread };
    return;
  }
  if (shape.element !== null) {
    if (!hasPath(paths, `${path}.*`)) paths.push({ path: `${path}.*`, kind: 'list' });
    if (!hasPath(paths, `${path}.length`)) paths.push({ path: `${path}.length`, kind: 'data', typeHint: 'number' });
    markTyped(paths, `${path}.*`);
    if (depth < MAX_OBJECT_NEST_DEPTH) pushDeclaredShapePaths(`${path}.*`, shape.element, paths, depth + 1, typedefs);
  }
  if (depth >= MAX_OBJECT_NEST_DEPTH) return;
  for (const field of shape.fields) {
    const fieldPath = `${path}.${field.name}`;
    if (!hasPath(paths, fieldPath)) {
      const literals = jsDocLiteralValues(field.type, typedefs);
      paths.push(withHint({ path: fieldPath, kind: 'data', ...(literals !== null ? { literals } : {}) }, jsDocTypeHint(field.type, typedefs)));
    }
    markTyped(paths, fieldPath);
    pushDeclaredShapePaths(fieldPath, field.type, paths, depth + 1, typedefs);
  }
}

/**
 * The name of a type of another module the typedefs could not resolve, among a type's members or its list's element
 * (`import("./x.ts").Row` → itself, `import("./x.ts").Row[]` → with `[]`); null when there is none.
 */
function unreadImportType(type: JsDocType, typedefs: JsDocTypedefs): string | null {
  for (const member of flattenJsDocType(type, typedefs)) {
    if (member.kind === 'name' && isImportTypeName(member.name)) return member.name;
    if (member.kind === 'array') {
      const element = flattenJsDocType(member.element, typedefs).find((m) => m.kind === 'name' && isImportTypeName(m.name));
      if (element !== undefined) return `${(element as { name: string }).name}[]`;
    }
  }
  return null;
}

/** Marks the data candidate of `path` as one a JSDoc type declares (`PathCandidate.typed`). */
function markTyped(paths: PathCandidate[], path: string): void {
  const candidate = paths.find((p) => p.path === path);
  if (candidate !== undefined && (candidate.kind === 'data' || candidate.kind === 'list')) candidate.typed = true;
}

/**
 * 値のリテラルから読める構造（配列の行・オブジェクトの子）の候補を足す。オブジェクトの spread が持ち込むキーも読む
 * （objectLiteralKeys）。読めない spread があれば、オブジェクトならそれを返す（呼び出し側がそのパスを開いた形にする）。
 * 配列の先頭の行のものなら、行のパス（`${path}.*`）をここで開いた形にする。
 */
function pushLiteralStructurePaths(
  path: string,
  prop: PropertyInfo,
  paths: PathCandidate[],
  depth: number,
  typedefs: JsDocTypedefs,
  scope?: ModuleScope,
): UnreadSpread | null {
  // 配列の場合、ワイルドカードパスと子パス、組み込みプロパティを生成。
  // 先頭要素の子プロパティへは再帰する — 子が配列/オブジェクトなら
  // `a.*.b.*` / `a.*.b.c` のような深いワイルドカード候補も導出される
  // （ランタイムは任意深度のワイルドカードを解決するため、ここで打ち切ると
  // 入れ子リストの正当なパスが「未知パス」扱いになる）。
  if (prop.value && isArrayLiteral(prop.value)) {
    const row: PathCandidate = { path: `${path}.*`, kind: 'list' };
    paths.push(row);
    paths.push({ path: `${path}.length`, kind: 'data', typeHint: 'number' });
    if (depth >= MAX_OBJECT_NEST_DEPTH) return null;
    const first = firstRowObjectContent(prop.value);
    if (first === null) {
      // a first row that is not written out — a call, a name, a spread (`[newRunner()]`, `[...saved]`): the rows have
      // fields it does not know, so they are open (a primitive or a nested array has none)
      const element = prop.declaredType === undefined ? firstArrayElement(prop.value) : null;
      if (element !== null && !isReadableLiteral(element)) row.opaque = unreadExpression(element, scope);
      return null;
    }
    const { keys, unread } = objectLiteralKeys(first, scope, false);
    for (const key of keys) {
      pushDataPropertyPathsAt(`${path}.*.${key.prop.name}`, key.prop, paths, depth + 1, typedefs, key.scope);
    }
    if (unread !== null && prop.declaredType === undefined) {
      row.opaque = { spread: unread.text, ...(unread.from !== undefined ? { from: unread.from } : {}) };
    }
    return null;
  }

  // オブジェクトの場合、子パスを生成（さらにネストしたオブジェクトも辿る）
  if (prop.value && isObjectLiteral(prop.value)) {
    if (depth >= MAX_OBJECT_NEST_DEPTH) return null;
    const { keys, unread } = objectLiteralKeys(extractObjectContent(prop.value), scope, true);
    for (const key of keys) {
      pushDataPropertyPathsAt(`${path}.${key.prop.name}`, key.prop, paths, depth + 1, typedefs, key.scope);
    }
    return unread;
  }
  return null;
}

/**
 * JSON 文字列を解析してパス候補を生成する。
 * `json` 属性や `state` 属性（<script type="application/json">）、
 * 外部 .json ファイルの内容に対して使用する。
 *
 * JSON にはメソッドや computed getter がないため、全て kind: 'data' となる。
 *
 * @param jsonString - JSON 文字列
 * @returns パス候補の配列（パース失敗時は空配列）
 */
export function analyzeJsonPaths(jsonString: string): PathCandidate[] {
  let data: unknown;
  try {
    data = JSON.parse(jsonString);
  } catch {
    return [];
  }

  if (typeof data !== 'object' || data === null || Array.isArray(data)) return [];

  const paths: PathCandidate[] = [];
  collectJsonPaths(data as Record<string, unknown>, '', paths, 0);
  return paths;
}

/**
 * JSON オブジェクトを再帰的に走査してパス候補を収集する。
 * 最大深度を制限して無限再帰を防止する。
 */
function collectJsonPaths(
  obj: Record<string, unknown>,
  prefix: string,
  paths: PathCandidate[],
  depth: number,
): void {
  if (depth >= MAX_OBJECT_NEST_DEPTH) return; // 深すぎるネストは無視

  for (const [key, value] of Object.entries(obj)) {
    // トップレベルの `$` キーは予約名（JSON state に書いてもデータパスにはならない）
    if (prefix === '' && key.startsWith('$')) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    pushJsonValuePaths(path, value, paths, depth);
  }
}

/**
 * JSON 値 1 つ分のパス候補を生成する。配列は先頭要素の子へ再帰し、
 * 入れ子リスト（`a.*.b.*` / `a.*.b.*.c`）の候補も導出する
 * （script 側の pushDataPropertyPathsAt と同じ規則）。
 */
function pushJsonValuePaths(
  path: string,
  value: unknown,
  paths: PathCandidate[],
  depth: number,
): void {
  paths.push({ path, kind: 'data', typeHint: inferJsonTypeHint(value) });

  if (Array.isArray(value)) {
    paths.push({ path: `${path}.*`, kind: 'list' });
    paths.push({ path: `${path}.length`, kind: 'data', typeHint: 'number' });

    // 最初の要素がオブジェクトなら子パスへ再帰
    if (depth >= MAX_OBJECT_NEST_DEPTH) return;
    if (value.length > 0 && typeof value[0] === 'object' && value[0] !== null && !Array.isArray(value[0])) {
      const firstElement = value[0] as Record<string, unknown>;
      for (const [childKey, childValue] of Object.entries(firstElement)) {
        pushJsonValuePaths(`${path}.*.${childKey}`, childValue, paths, depth + 1);
      }
    }
  } else if (typeof value === 'object' && value !== null) {
    collectJsonPaths(value as Record<string, unknown>, path, paths, depth + 1);
  }
}

/**
 * JSON 値から型ヒントを推定する。
 */
function inferJsonTypeHint(value: unknown): string | undefined {
  if (value === null) return 'null';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return undefined;
}

// ============================================================
// Internal helpers
// ============================================================

interface PropertyInfo {
  name: string;
  /** `getter` は get / set 双方（どちらも計算パスの宣言なので区別しない）。 */
  kind: 'data' | 'getter' | 'method';
  /**
   * `kind: 'getter'` のときの accessor 種別。依存意味論を持つのは get 側だけ
   * （setter 内の読み取りはランタイムが依存に登録しない）なので、本体を読む検査が
   * get / set を区別するために持つ。パス候補の畳み込み（get/set ペアで 1 候補）は変えない。
   */
  accessor?: 'get' | 'set';
  value?: string;
  typeHint?: string;
  /** 直前の JSDoc `@type` の型（パースできたときだけ）。形の候補を足すのに使う。 */
  declaredType?: JsDocType;
  /** The JSDoc `@type` as written (`typeof import("./en.js").default` names a value — moduleValues.ts). */
  jsdocText?: string;
  /** A shorthand property (`{ lang, t }`): its value is the name. */
  shorthand?: boolean;
  /**
   * 解析対象の objectContent 内での名前の範囲（引用符は含まない）と値の開始位置。
   * 診断のレンジ計算にだけ使う。宣言から合成した派生プロパティ（`$streams` の値
   * 実体化など）は原文に対応する位置を持たないため未設定。
   */
  nameStart?: number;
  nameEnd?: number;
  valueStart?: number;
  /** A method's parameter list: where its content (inside the parentheses) starts and ends. */
  paramsStart?: number;
  paramsEnd?: number;
  /**
   * 1 つのアクセサを複数のパスに宣言したキー（`get "users.*.full,employees.*.full"()`、4.22）の、この宣言が
   * 属する並び。パスごとに 1 件ずつ宣言として返し（`name` はそのパス、範囲はキーの中のそのパス）、どれも
   * 同じ並びと元のキーを持つ。
   */
  listed?: AccessorList;
}

/** カンマ列挙のアクセサのキー 1 つ（`"users.*.full,employees.*.full"`）。 */
export interface AccessorList {
  /** 列挙したパス（前後の空白を除き、空の項目は除く）。 */
  readonly paths: readonly string[];
  /** 書かれたままのキーと、その範囲（引用符は含まない。PropertyInfo の位置と同じ基準）。 */
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

/** カンマ列挙のキーを、パスごとの名前と範囲に分ける（空白は名前から除く。空の項目は返さない）。 */
function listedPaths(key: string, keyStart: number): { name: string; start: number; end: number }[] {
  const out: { name: string; start: number; end: number }[] = [];
  let at = 0;
  for (const part of key.split(',')) {
    const name = part.trim();
    if (name !== '') {
      const start = keyStart + at + (part.length - part.trimStart().length);
      out.push({ name, start, end: start + name.length });
    }
    at += part.length + 1;
  }
  return out;
}

interface SimpleProperty {
  name: string;
  typeHint?: string;
}

/**
 * `export default { ... }` のオブジェクトリテラルを、中身と **script 内での開始
 * オフセット**の両方で返す。オフセットが要るのは診断のレンジ計算のため
 * （watchDeclarationValidator）。
 */
function locateDefaultExportObject(script: string): { content: string; start: number } | null {
  const scan = maskCommentsAndStrings(script);
  // defineState({ ... }) または { ... } を検出
  const match = scan.match(/export\s+default\s+(?:defineState\s*\(\s*)?(\{)/);
  if (!match) return null;

  const braceIndex = scan.indexOf(match[1], match.index!);
  // extractBracedContent は `{` の中身を返すので、中身の開始は `{` の次
  return { content: extractBracedContent(script, scan, braceIndex), start: braceIndex + 1 };
}

/**
 * `props` (an object literal's `parseTopLevelProperties`) with its shorthand properties (`{ lang, t }`) among them, in
 * the order written: a data property whose value is the name (followed by the analyzer — moduleValues.ts). A JSDoc
 * `@type` before one is read as before a `name: value`. A state written `export default { lang, t }` (the dictionary
 * volume of examples/router-i18n) had no keys at all.
 */
function withShorthands(objectContent: string, props: PropertyInfo[]): PropertyInfo[] {
  const scan = maskCommentsAndStrings(objectContent);
  const found: PropertyInfo[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= scan.length; i++) {
    const ch = scan[i];
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
    } else if ((ch === ',' && depth === 0) || i === scan.length) {
      // (the mirror keeps a comment's `/*` `*/` and `//`: blank them too — a JSDoc may stand before the name)
      const segment = scan.slice(start, i).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => ' '.repeat(c.length));
      const m = /^(\s*)([$A-Za-z_][$\w]*)\s*$/.exec(segment);
      if (m !== null && !WORD_LITERALS.has(m[2])) {
        const nameStart = start + m[1].length;
        const jsdocText = readJsDocTypeBefore(objectContent, nameStart);
        const declaredType = jsdocText === undefined ? null : parseJsDocType(jsdocText);
        const typeHint = declaredType !== null ? jsDocTypeHint(declaredType) : jsdocText === undefined ? undefined : normalizeJsDocType(jsdocText);
        found.push({
          name: m[2], kind: 'data', value: m[2], shorthand: true,
          ...(typeHint !== undefined ? { typeHint } : {}),
          ...(declaredType !== null ? { declaredType } : {}),
          ...(jsdocText !== undefined ? { jsdocText } : {}),
          nameStart, nameEnd: nameStart + m[2].length, valueStart: nameStart,
        });
      }
      start = i + 1;
    }
  }
  if (found.length === 0) return props;
  return [...props, ...found].sort((a, b) => (a.nameStart ?? 0) - (b.nameStart ?? 0));
}

/**
 * オブジェクトリテラルのトップレベルプロパティを解析する。
 * トークンベースでスキャンし、ネストされた括弧をスキップする。
 *
 * 走査はマスク済みの鏡像（コメント・文字列リテラルの中身を空白に潰したもの）に対して
 * 行い、名前と値のテキストは原文から切り出す。鏡像は原文と長さ・オフセットが一致する。
 */
function parseTopLevelProperties(objectContent: string, allowEmptyDataKeys = false): PropertyInfo[] {
  const props: PropertyInfo[] = [];
  const scan = maskCommentsAndStrings(objectContent);
  // 名前は `$` プレフィックスを含めて捕捉する（`\w` だけだと `$streams:` の
  // `streams` 部分にマッチして偽のパスが生まれる）。
  // `d` フラグ必須 — 引用符付きキーは鏡像では中身が空白なので、名前は
  // match.indices が示す範囲を原文から取り直す。
  // メソッド短縮記法も **引用符付きの名前**を受ける: `"items.*.price"(cur, prev) {}`。
  // ドットや `*` を含むキーは引用符でしか書けず、`$watch` のワイルドカード行
  // ハンドラはまさにこの形（README の idiom）。bare 識別子だけを見ていると
  // 宣言そのものが解析結果から丸ごと消える。
  // グループ: 1-3 accessor / 4-6 method / 7-9 data（各 double / single / bare）
  // `allowEmptyDataKeys` は data の引用符付きキーに空文字（`"": …`）を許す。既定で拾わないのは
  // 補完候補に空のパスを作らないため。ただ拾わないと、値の中身（`"": { from: … }` の `from:`）を
  // トップレベルのプロパティと誤読するので、キーそのものを検証する `$scan` の解析だけが有効にする。
  // 引数の並びは括弧の入れ子を 3 段まで読む（既定引数の呼び出し `id = crypto.randomUUID()`・
  // 矢印関数 `cb = () => {}`）。`[^)]*` だけでは最初の `)` で止まり、メソッドが丸ごと消え、本体の
  // `word:` をトップレベルのキーと読んでいた（docs/seam-apps.md、shift-desk）。
  const params = String.raw`\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)`;
  // A TypeScript state (`.ts`, lending-desk seam app): type parameters before a method's parameter list
  // (`pick<T>(x: T): T {`); the return type between `)` and the body is read by bodyBraceAfter.
  const typeParams = String.raw`(?:<(?:[^<>()]|<(?:[^<>()]|<[^<>()]*>)*>)*>\s*)?`;
  const dataKey = allowEmptyDataKeys ? String.raw`(?:"([^"]*)"|'([^']*)'|([$\w]+))` : String.raw`(?:"([^"]+)"|'([^']+)'|([$\w]+))`;
  const regex = new RegExp(
    String.raw`(?:(?:get|set)\s+(?:"([^"]+)"|'([^']+)'|([$\w]+))\s*${params})|(?:(?:async\s+)?(?:"([^"]+)"|'([^']+)'|([$\w]+))\s*${typeParams}${params})|(?:${dataKey}\s*:\s*)`,
    'gd',
  );

  let match: RegExpExecArray | null;
  while ((match = regex.exec(scan)) !== null) {
    const indices = match.indices!;
    let nameSpan: [number, number] | undefined;
    const nameAt = (group: number): string | undefined => {
      const span = indices[group];
      if (!span) return undefined;
      nameSpan = [span[0], span[1]];
      return objectContent.slice(span[0], span[1]);
    };
    // An accessor's or a method's head ends at its parameter list's `)`: the body `{` follows, after a TypeScript
    // return type when there is one (`get total(): number {`, `count(cur: number): void {`). Without a body this is not
    // a method (a call in a spread, `...make(x)`): the scan goes on after the parameters — a key inside them
    // (`cur:` of `cur: number`) is never read as a data key.
    const headEnd = match.index + match[0].length;
    const isCallable = indices[1] !== undefined || indices[2] !== undefined || indices[3] !== undefined
      || indices[4] !== undefined || indices[5] !== undefined || indices[6] !== undefined;
    const bodyBrace = isCallable ? bodyBraceAfter(scan, headEnd) : -1;
    if (isCallable && bodyBrace < 0) {
      regex.lastIndex = headEnd;
      continue;
    }
    // the parameter list's content (the first `(` after the name — a type parameter list holds none)
    const paramsSpan = (): { paramsStart: number; paramsEnd: number } => {
      const open = scan.indexOf('(', nameSpan![1]);
      return { paramsStart: open + 1, paramsEnd: headEnd - 1 };
    };
    // 本体 `{ ... }` を読み飛ばして走査位置をその直後へ送る（本体内の `word:` を
    // トップレベルのプロパティと誤認しないため）。
    // 本体 `{ ... }` を読み飛ばしつつ、中身と開始位置を返す。
    // 本体は捨てずに value / valueStart へ持つ — 意味論検査
    // （wcs/getter-cycle・wcs/updated-callback-unbound）が「この関数が何を読んで
    // いるか」を見るために要る。value を読む既存の消費者はすべて
    // `kind === 'data'` で絞っているので影響しない。
    const skipBody = (): { body: string; bodyStart: number } => {
      const body = extractBracedContent(objectContent, scan, bodyBrace);
      regex.lastIndex = bodyBrace + body.length + 2; // +2 for { and }
      return { body, bodyStart: bodyBrace + 1 };
    };

    // accessor: get/set "path"() or get/set path()
    const accessorName = nameAt(1) ?? nameAt(2) ?? nameAt(3);
    if (accessorName) {
      const { body, bodyStart } = skipBody();
      // 正規表現は `(?:get|set)` を非捕捉で畳んでいる（群番号を動かさないため）。
      // マッチは必ず `get` / `set` のどちらかで始まるので先頭 3 文字で判別する。
      const accessor: 'get' | 'set' = match[0].startsWith('set') ? 'set' : 'get';
      // getter の JSDoc `@returns {T}`（`@type {T}` も）— 本体から読めない戻りの形を宣言する
      const returnsText = accessor === 'get' ? readJsDocReturnsBefore(objectContent, match.index) : undefined;
      const declaredType = returnsText === undefined ? null : parseJsDocType(returnsText);
      const entry = {
        kind: 'getter' as const, accessor, value: body, valueStart: bodyStart,
        ...(declaredType !== null ? { declaredType } : {}),
      };
      // 1 つのアクセサを複数のパスに宣言したキー: パスごとに 1 件（ランタイムも、カンマで分けた各パスに同じアクセサを置く）
      const paths = accessorName.includes(',') ? listedPaths(accessorName, nameSpan![0]) : [];
      if (paths.length > 0) {
        const listed: AccessorList = { paths: paths.map((p) => p.name), key: accessorName, start: nameSpan![0], end: nameSpan![1] };
        for (const p of paths) props.push({ name: p.name, ...entry, nameStart: p.start, nameEnd: p.end, listed });
        continue;
      }
      props.push({ name: accessorName, ...entry, nameStart: nameSpan![0], nameEnd: nameSpan![1] });
      continue;
    }

    // method: name(args) { / "path"(args) {
    const methodName = nameAt(4) ?? nameAt(5) ?? nameAt(6);
    if (methodName) {
      const span = paramsSpan();
      const { body, bodyStart } = skipBody();
      props.push({
        name: methodName, kind: 'method', value: body, valueStart: bodyStart,
        nameStart: nameSpan![0], nameEnd: nameSpan![1], ...span,
      });
      continue;
    }

    // data property: name: value
    const propName = nameAt(7) ?? nameAt(8) ?? nameAt(9);
    // 空文字のキー（allowEmptyDataKeys のときだけ現れる）も名前として通す
    if (propName !== undefined) {
      const valueStartIndex = match.index + match[0].length;
      const value = extractFullValue(objectContent, scan, valueStartIndex);
      // JSDoc @type アノテーションがあれば優先、なければ値から推定
      const jsdocText = readJsDocTypeBefore(objectContent, match.index);
      const declaredType = jsdocText === undefined ? null : parseJsDocType(jsdocText);
      const jsdocType = declaredType !== null
        ? jsDocTypeHint(declaredType)
        : jsdocText === undefined ? undefined : normalizeJsDocType(jsdocText);
      const typeHint = jsdocType ?? inferTypeHint(value);
      props.push({
        name: propName,
        kind: 'data',
        value,
        typeHint,
        ...(declaredType !== null ? { declaredType } : {}),
        ...(jsdocText !== undefined ? { jsdocText } : {}),
        nameStart: nameSpan![0],
        nameEnd: nameSpan![1],
        valueStart: valueStartIndex,
      });
      // 値の末尾までスキップ
      regex.lastIndex = valueStartIndex + value.length;
    }
  }

  return props;
}

/** Words of a TypeScript type after which a type follows (so a `{` there opens an object type). */
const TYPE_OPERATOR_WORDS: ReadonlySet<string> = new Set([
  'keyof', 'typeof', 'readonly', 'unique', 'infer', 'extends', 'is', 'asserts', 'new', 'abstract',
]);

/**
 * Where the body `{` of an accessor or a method is, from just after its parameter list's `)` (offsets into `scan`, the
 * masked mirror): right there, or after a TypeScript return type (`: number {`, `: Promise<void> {`,
 * `: { a: number } | null {`, `: () => { a: 1 } {`, `: v is { kind: "a" } {`). A `{` belongs to the type when a type
 * is expected there — after the `:`, `|`, `&`, `=>`, `,`, `?`, an opening `(` / `[` / `<`, or a word such as `keyof` —
 * and anywhere inside `(…)`, `[…]`, `<…>`; the body is the first `{` at depth 0 after a complete type. -1 when there
 * is no body (a call in a spread, not a method).
 */
function bodyBraceAfter(scan: string, from: number): number {
  let i = from;
  while (i < scan.length && /\s/.test(scan[i])) i++;
  if (scan[i] === '{') return i;
  if (scan[i] !== ':') return -1;
  let expect = true;
  let depth = 0;
  for (i++; i < scan.length; i++) {
    const ch = scan[i];
    if (/\s/.test(ch)) continue;
    if (ch === '"' || ch === "'" || ch === '`') {
      // a string literal type (its content is blank in the mirror)
      const close = scan.indexOf(ch, i + 1);
      if (close < 0) return -1;
      i = close;
      expect = false;
    } else if (ch === '=' && scan[i + 1] === '>') {
      i++;
      expect = true;
    } else if (ch === '{') {
      if (depth === 0 && !expect) return i;
      const close = matchingBrace(scan, i);
      if (close < 0) return -1;
      i = close;
      expect = false;
    } else if (ch === '(' || ch === '[' || ch === '<') {
      depth++;
      expect = true;
    } else if (ch === ')' || ch === ']' || ch === '>') {
      if (depth === 0) return -1;
      depth--;
      expect = false;
    } else if (ch === '}' || ch === ';') {
      return -1;
    } else if (ch === ',') {
      if (depth === 0) return -1;
      expect = true;
    } else if (ch === '|' || ch === '&' || ch === '?' || ch === ':' || ch === '.') {
      expect = true;
    } else if (/[$\w]/.test(ch)) {
      let j = i;
      while (j < scan.length && /[$\w]/.test(scan[j])) j++;
      expect = TYPE_OPERATOR_WORDS.has(scan.slice(i, j));
      i = j - 1;
    } else {
      expect = false;
    }
  }
  return -1;
}

/** The `}` that closes the `{` at `open` (in the masked mirror), or -1. */
function matchingBrace(scan: string, open: number): number {
  let depth = 0;
  for (let i = open; i < scan.length; i++) {
    if (scan[i] === '{') depth++;
    else if (scan[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/**
 * 行コメント・ブロックコメント・文字列/テンプレートリテラルの「中身」を空白に
 * 置換した鏡像を返す。改行と長さは保つので、鏡像上で求めたオフセットはそのまま
 * 原文に使える。コメントの開始終了記号と引用符自体は残すため、走査側は原文と
 * 同じトークン境界を見られる。
 *
 * 正規表現リテラルは解釈しない（`/["']/` のような値は文字列の開始とみなされる）。
 */
export function maskCommentsAndStrings(source: string): string {
  const out = source.split('');
  const len = source.length;
  const blank = (i: number): void => {
    // 改行は残す（鏡像の行構造を原文と一致させる）
    if (source[i] !== '\n' && source[i] !== '\r') out[i] = ' ';
  };

  let i = 0;
  while (i < len) {
    const ch = source[i];

    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') blank(i++);
      continue;
    }

    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) blank(i++);
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      i++;
      while (i < len && source[i] !== ch) {
        if (source[i] === '\\') blank(i++);
        if (i < len) blank(i++);
      }
      i++;
      continue;
    }

    i++;
  }

  return out.join('');
}

/**
 * プロパティ値のフルテキストを抽出する（ネストされた括弧を追跡）。
 *
 * @param content - 原文（返す値のテキストはここから切り出す）
 * @param scan - content のマスク済み鏡像（境界判定はこちらで行う）
 */
function extractFullValue(content: string, scan: string, startIndex: number): string {
  let depth = 0;
  let i = startIndex;
  const len = scan.length;
  let inString: string | null = null;

  while (i < len) {
    const ch = scan[i];

    if (inString) {
      if (ch === inString && !isEscaped(scan, i)) {
        inString = null;
      }
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
    } else if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      if (depth === 0) break;
      depth--;
    } else if (ch === ',' && depth === 0) {
      break;
    }
    i++;
  }

  return content.slice(startIndex, i).trim();
}

/**
 * `{ ... }` の中身（外側の括弧を除く）を抽出する。
 *
 * @param text - 原文（返す中身のテキストはここから切り出す）
 * @param scan - text のマスク済み鏡像（括弧の数え上げはこちらで行う）
 */
function extractBracedContent(text: string, scan: string, openBraceIndex: number): string {
  return extractDelimitedContent(text, scan, openBraceIndex, '{', '}');
}

/**
 * `open` … `close` の中身（外側の括弧を除く）を抽出する。`{}` / `[]` / `()` 共通。
 * 対応する閉じ括弧が無ければ末尾まで返す。
 */
function extractDelimitedContent(
  text: string,
  scan: string,
  openIndex: number,
  open: string,
  close: string,
): string {
  let depth = 0;
  let inString: string | null = null;

  for (let i = openIndex; i < scan.length; i++) {
    const ch = scan[i];

    if (inString) {
      if (ch === inString && !isEscaped(scan, i)) {
        inString = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) {
        return text.slice(openIndex + 1, i);
      }
    }
  }

  return text.slice(openIndex + 1);
}

/**
 * 値が配列リテラルかどうかを判定する。
 */
function isArrayLiteral(value: string): boolean {
  return value.trimStart().startsWith('[');
}

/**
 * 値がオブジェクトリテラルかどうかを判定する。
 */
export function isObjectLiteral(value: string): boolean {
  return value.trimStart().startsWith('{');
}

/**
 * オブジェクトリテラルの中身を抽出する。
 */
function extractObjectContent(value: string): string {
  const trimmed = value.trim();
  const scan = maskCommentsAndStrings(trimmed);
  const start = scan.indexOf('{');
  if (start === -1) return '';
  return extractBracedContent(trimmed, scan, start);
}

/**
 * 配列リテラルの最初の要素がオブジェクトの場合、その中身（`{` `}` の内側）を返す（入れ子の配列/オブジェクト
 * 再帰用 — キーは objectLiteralKeys が読む）。そうでなければ null。
 */
function firstRowObjectContent(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[')) return null;

  // 先頭要素が**オブジェクトリテラル**の場合だけ子を導出する（JSON 側の
  // !Array.isArray(value[0]) ガードと同じ）。`[[{ a: 1 }]]`（配列の配列）で
  // 内側の `{` を拾うと `weird.*.a` のような実在しないパスを候補化してしまう。
  const scan = maskCommentsAndStrings(trimmed);
  let first = 1;
  while (first < scan.length && /\s/.test(scan[first])) first++;
  if (scan[first] !== '{') return null;

  return extractBracedContent(trimmed, scan, first);
}

/**
 * 配列リテラルの最初の要素がオブジェクトの場合、そのデータプロパティを
 * `value` 込みの PropertyInfo で抽出する（代入の右辺の行。spread は追わない — applyAssignedShape）。
 */
function extractArrayElementDataProperties(value: string): PropertyInfo[] {
  const content = firstRowObjectContent(value);
  return content === null ? [] : parseTopLevelProperties(content).filter((prop) => prop.kind === 'data');
}

/**
 * JSDoc 型表現を正規化して型ヒントに変換する。
 * Union 型はそのまま保持する（例: "boolean|null"）。
 */
function normalizeJsDocType(typeExpr: string): string | undefined {
  const parts = typeExpr.split('|').map(p => p.trim());
  const normalized = parts.map(p => {
    const lower = p.toLowerCase();
    if (lower === 'string') return 'string';
    if (lower === 'number') return 'number';
    if (lower === 'boolean') return 'boolean';
    if (lower === 'null') return 'null';
    if (lower === 'undefined') return 'null';
    if (lower.endsWith('[]') || lower.startsWith('array')) return 'array';
    if (lower === 'object') return 'object';
    return null;
  }).filter(p => p !== null) as string[];

  if (normalized.length === 0) return undefined;

  // 重複を除去してソートして結合
  const unique = [...new Set(normalized)].sort();
  return unique.join('|');
}

/**
 * 位置 i の文字がバックスラッシュでエスケープされているかを判定する。
 * 連続するバックスラッシュ（`\\`）を正しくカウントする。
 */
function isEscaped(text: string, i: number): boolean {
  let backslashCount = 0;
  let j = i - 1;
  while (j >= 0 && text[j] === '\\') {
    backslashCount++;
    j--;
  }
  return backslashCount % 2 === 1;
}

/**
 * 値の先頭部分から型を推定する。
 */
function inferTypeHint(valueStart: string): string | undefined {
  const v = valueStart.trim().replace(/,\s*$/, '');
  if (/^-?\d+\.\d/.test(v)) return 'number';
  if (/^-?\d/.test(v)) return 'number';
  if (/^["'`]/.test(v)) return 'string';
  if (v === 'true' || v === 'false') return 'boolean';
  if (v === 'null') return 'null';
  if (v.startsWith('[')) return 'array';
  if (v.startsWith('{')) return 'object';
  return undefined;
}

// ============================================================
// stateSchema（sidecar manifest）由来の候補
// ============================================================

/**
 * `wcstack.application.states[name].stateSchema`（JSON-Schema subset・規範 §4）から
 * パス候補を生成する。補完・hover・型期待（typeHint）に使う。**存在判定には使わない**
 * — schema が宣言された state の存在判定は core/sidecar/schemaSubset.ts の
 * `resolveSchemaPath` の三値（resolved / unknown / nonexistent）で行う。候補集合に
 * 平坦化すると `{}`（unknown）の下のパスが「候補に無い = 不在」に化けて偽 error になる。
 *
 * 規則は collectJsonPaths と同じ: properties → data、配列（items）→ `<path>.*`（list）＋
 * `<path>.length`（number）、items が object なら子へ再帰、深さ上限は MAX_OBJECT_NEST_DEPTH
 * （生成器 wcs-schema も同じ深さで打ち切る）。`$ref` は root `$defs` で局所解決（循環・
 * 未解決は捨てる）、`anyOf` は枝を合併し、型ヒントから null を除く。
 */
export function analyzeSchemaPaths(schema: JsonSchemaNode): PathCandidate[] {
  const paths: PathCandidate[] = [];
  const defs = schema.$defs ?? {};
  collectSchemaObjectPaths(schema, '', paths, defs, 0);
  return paths;
}

/**
 * script / JSON 由来の候補に schema 由来の候補を合流させる。同じパスは schema が
 * 勝つ（D12: 明示の契約が正規表現推定より優先）。schema が無ければそのまま返す。
 */
export function mergeSchemaCandidates(
  candidates: PathCandidate[],
  applicationSchema?: JsonSchemaNode,
): PathCandidate[] {
  if (applicationSchema === undefined) return candidates;
  const schemaCandidates: PathCandidate[] = [];
  const schemaKeys = new Set<string>();
  for (const p of analyzeSchemaPaths(applicationSchema)) {
    schemaCandidates.push(p);
    schemaKeys.add(p.path);
  }
  const kept = candidates.filter(p => !schemaKeys.has(p.path));
  return [...kept, ...schemaCandidates];
}

/** `$ref`（`#/$defs/<name>` のみ）と `anyOf` を展開して具体ノード列にする。循環・未解決は捨てる。 */
function derefSchemaNodes(
  node: JsonSchemaNode,
  defs: Readonly<Record<string, JsonSchemaNode>>,
): JsonSchemaNode[] {
  const out: JsonSchemaNode[] = [];
  const stack: { node: JsonSchemaNode; chain: ReadonlySet<string> }[] = [{ node, chain: new Set() }];
  while (stack.length > 0) {
    const { node: n, chain } = stack.pop()!;
    if (n === null || typeof n !== 'object') continue;
    if (typeof n.$ref === 'string') {
      const match = /^#\/\$defs\/(.+)$/.exec(n.$ref);
      if (match === null || chain.has(n.$ref)) continue;
      const target = defs[match[1].replace(/~1/g, '/').replace(/~0/g, '~')];
      if (target === undefined) continue;
      stack.push({ node: target, chain: new Set([...chain, n.$ref]) });
      continue;
    }
    if (Array.isArray(n.anyOf)) {
      // LIFO なので逆順に積み、展開結果が宣言順（`a|b` の表記順）になるようにする
      for (let i = n.anyOf.length - 1; i >= 0; i--) stack.push({ node: n.anyOf[i], chain });
      continue;
    }
    out.push(n);
  }
  return out;
}

/**
 * 展開済みノード列から型ヒントを決める。`integer` は number、null は除外、複数型は
 * `a|b`（validateFilterChainTypes の union 表記）。`type` 無しは enum / const / properties /
 * items から推定し、どれも無ければ undefined（= 型未確定・型期待検査は沈黙）。
 */
function schemaTypeHint(nodes: JsonSchemaNode[]): string | undefined {
  const hints = new Set<string>();
  for (const n of nodes) {
    const types = typeof n.type === 'string' ? [n.type] : Array.isArray(n.type) ? n.type : [];
    if (types.length > 0) {
      for (const t of types) {
        if (t === 'null') continue;
        hints.add(t === 'integer' ? 'number' : t);
      }
      continue;
    }
    if (Array.isArray(n.enum)) {
      for (const v of n.enum) {
        const h = inferJsonTypeHint(v);
        if (h !== undefined && h !== 'null') hints.add(h);
      }
    } else if (n.const !== undefined) {
      const h = inferJsonTypeHint(n.const);
      if (h !== undefined && h !== 'null') hints.add(h);
    } else if (n.properties !== undefined) {
      hints.add('object');
    } else if (n.items !== undefined) {
      hints.add('array');
    }
  }
  return hints.size === 0 ? undefined : [...hints].join('|');
}

/**
 * The values the expanded nodes allow when they are finitely many: each node an `enum`, a `const`, or `type: "null"`
 * (null). null when a node allows anything else, or when no value but null is allowed.
 */
function schemaLiteralValues(nodes: JsonSchemaNode[]): (string | number | boolean | null)[] | null {
  if (nodes.length === 0) return null;
  const values: (string | number | boolean | null)[] = [];
  const scalar = (v: unknown): v is string | number | boolean | null =>
    v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
  for (const n of nodes) {
    if (Array.isArray(n.enum)) {
      if (!n.enum.every(scalar)) return null;
      values.push(...(n.enum as (string | number | boolean | null)[]));
    } else if (n.const !== undefined) {
      if (!scalar(n.const)) return null;
      values.push(n.const);
    } else if (n.type === 'null') {
      values.push(null);
    } else {
      return null;
    }
  }
  return values.some((v) => v !== null) ? [...new Set(values)] : null;
}

function collectSchemaObjectPaths(
  node: JsonSchemaNode,
  prefix: string,
  paths: PathCandidate[],
  defs: Readonly<Record<string, JsonSchemaNode>>,
  depth: number,
): void {
  if (depth >= MAX_OBJECT_NEST_DEPTH) return;
  const seen = new Set<string>();
  for (const n of derefSchemaNodes(node, defs)) {
    for (const [key, child] of Object.entries(n.properties ?? {})) {
      // トップレベルの `$` キーは予約名（schema に書いてもデータパスにはならない）
      if (prefix === '' && key.startsWith('$')) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      const path = prefix ? `${prefix}.${key}` : key;
      pushSchemaValuePaths(path, child, paths, defs, depth);
    }
  }
}

function pushSchemaValuePaths(
  path: string,
  node: JsonSchemaNode,
  paths: PathCandidate[],
  defs: Readonly<Record<string, JsonSchemaNode>>,
  depth: number,
): void {
  const nodes = derefSchemaNodes(node, defs);
  const typeHint = schemaTypeHint(nodes);
  const literals = schemaLiteralValues(nodes);
  paths.push(withHint({ path, kind: 'data', fromSchema: true, ...(literals !== null ? { literals } : {}) }, typeHint));

  const items = nodes.map(n => n.items).find(i => i !== undefined && i !== null && typeof i === 'object');
  const isArray = items !== undefined || (typeHint?.split('|').includes('array') ?? false);
  if (isArray) {
    const itemNodes = items !== undefined ? derefSchemaNodes(items, defs) : [];
    paths.push(withHint({ path: `${path}.*`, kind: 'list', fromSchema: true }, schemaTypeHint(itemNodes)));
    paths.push({ path: `${path}.length`, kind: 'data', typeHint: 'number', fromSchema: true });

    // items がオブジェクトなら子パスへ再帰（JSON 側の「先頭要素の子」と同じ規則）
    if (depth >= MAX_OBJECT_NEST_DEPTH) return;
    const seen = new Set<string>();
    for (const n of itemNodes) {
      for (const [childKey, childNode] of Object.entries(n.properties ?? {})) {
        if (seen.has(childKey)) continue;
        seen.add(childKey);
        pushSchemaValuePaths(`${path}.*.${childKey}`, childNode, paths, defs, depth + 1);
      }
    }
    return;
  }

  if (nodes.some(n => n.properties !== undefined)) {
    collectSchemaObjectPaths(node, path, paths, defs, depth + 1);
  }
}

/** typeHint が undefined のときはキー自体を付けない（JSON 由来候補との toEqual 互換）。 */
function withHint(candidate: PathCandidate, typeHint: string | undefined): PathCandidate {
  return typeHint === undefined ? candidate : { ...candidate, typeHint };
}
