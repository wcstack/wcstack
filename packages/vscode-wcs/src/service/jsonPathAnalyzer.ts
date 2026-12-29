/**
 * jsonPathAnalyzer.ts
 *
 * JSON 形式の `<wcs-state>` 初期値からバインディング用のパス候補（PathCandidate）を導出する。
 */

import type { PathCandidate } from './stateAnalyzer.js';

const MAX_OBJECT_NEST_DEPTH = 5;

/**
 * JSON 文字列からパス候補を生成する（state="..." / json="..." / .json src 用）。
 * JSON にはメソッドや computed getter がないため、全て kind: 'data' / 'list' となる。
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

function collectJsonPaths(
  obj: Record<string, unknown>,
  prefix: string,
  paths: PathCandidate[],
  depth: number,
): void {
  if (depth >= MAX_OBJECT_NEST_DEPTH) return;

  for (const [key, value] of Object.entries(obj)) {
    // トップレベルの `$` キーは予約名（JSON state に書いてもデータパスにはならない）
    if (prefix === '' && key.startsWith('$')) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    pushJsonValuePaths(path, value, paths, depth);
  }
}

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

function inferJsonTypeHint(value: unknown): string | undefined {
  if (value === null) return 'null';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return undefined;
}
