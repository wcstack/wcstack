/**
 * schemaPathAnalyzer.ts
 *
 * sidecar manifest の `stateSchema`（JSON-Schema subset）からパス候補を生成し、
 * script / JSON 由来の候補と合流させる。
 */
import type { JsonSchemaNode } from '../core/sidecar/types.js';
import type { PathCandidate } from './stateAnalyzer.js';

const MAX_SCHEMA_NEST_DEPTH = 5;

function inferJsonTypeHint(value: unknown): string | undefined {
  if (value === null) return 'null';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return undefined;
}

/**
 * `wcstack.application.states[name].stateSchema`（JSON-Schema subset・規範 §4）から
 * パス候補を生成する。補完・hover・型期待（typeHint）に使う。**存在判定には使わない**
 * — schema が宣言された state の存在判定は core/sidecar/schemaSubset.ts の
 * `resolveSchemaPath` の三値（resolved / unknown / nonexistent）で行う。候補集合に
 * 平坦化すると `{}`（unknown）の下のパスが「候補に無い = 不在」に化けて偽 error になる。
 *
 * 規則は collectJsonPaths と同じ: properties → data、配列（items）→ `<path>.*`（list）＋
 * `<path>.length`（number）、items が object なら子へ再帰、深さ上限は MAX_SCHEMA_NEST_DEPTH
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
  if (depth >= MAX_SCHEMA_NEST_DEPTH) return;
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
    if (depth >= MAX_SCHEMA_NEST_DEPTH) return;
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
export function withHint(candidate: PathCandidate, typeHint: string | undefined): PathCandidate {
  return typeHint === undefined ? candidate : { ...candidate, typeHint };
}
