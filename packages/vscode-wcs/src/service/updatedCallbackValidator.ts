/**
 * updatedCallbackValidator.ts
 *
 * `$renderedCallback(paths)` が未バインドのパス・誤綴りパスを判定に使っていないか検証する
 * （`wcs/updated-callback-unbound`）。
 */

import { parseLoadedScriptBlocks } from '../language/htmlParse.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { analyzeCallableBodies, analyzeStatePaths } from './stateAnalyzer.js';
import { suggestion } from './suggestion.js';
import { getResolvedForListPath } from './forContext.js';
import { buildReferenceIndex, type IReferenceIndex } from '../core/index/referenceIndex.js';
import { blankComments } from './scriptCallArgs.js';

/** ランタイム予約キー（@wcstack/state の manifest の reservedLifecycle）。4.0 は旧名 `$updatedCallback` を外した */
const STATE_UPDATED_CALLBACKS: ReadonlySet<string> = new Set(['$renderedCallback']);

/** A string literal `$renderedCallback` compares with what it was given (`paths`): the path, and where it starts. */
interface PathTest {
  readonly path: string;
  /** `p.startsWith("items.")`: the literal is a prefix (a trailing `.` dropped). */
  readonly prefix: boolean;
  /** The offset of the literal's text (inside the quotes) in the body. */
  readonly at: number;
}

const STRING = String.raw`(["'])((?:\\.|(?!\1)[^\\\n])*)\1`;
const NAME = String.raw`[$A-Za-z_][$\w]*`;

/**
 * The string literals `$renderedCallback(paths)` tests `paths` with — only those: a string compared with something else
 * is not a path test.
 * `body` has its comments blanked (the strings kept: they are what is looked for).
 */
function findPathTests(body: string, param: string): PathTest[] {
  const esc = (name: string): string => name.replace(/\$/g, '\\$');
  const holders = new Set([param]);
  for (let grew = true; grew;) {
    grew = false;
    const alt = [...holders].map(esc).join('|');
    const alias = new RegExp(String.raw`\b(?:const|let|var)\s+(${NAME})\s*=\s*(?:new\s+Set\s*\(\s*(?:${alt})\s*\)|\[\s*\.\.\.\s*(?:${alt})\s*\]|Array\.from\s*\(\s*(?:${alt})\s*\)|(?:${alt}))\s*(?:[;\n]|$)`, 'g');
    for (const m of body.matchAll(alias)) {
      if (!holders.has(m[1])) { holders.add(m[1]); grew = true; }
    }
  }
  const held = [...holders].map(esc).join('|');
  const out: PathTest[] = [];
  const push = (m: RegExpMatchArray, prefix: boolean, base = 0): void => {
    const [whole, quote, literal] = m as unknown as [string, string, string];
    const at = base + (m.index as number) + whole.lastIndexOf(quote + literal) + 1;
    out.push({ path: prefix ? literal.replace(/\.$/, '') : literal, prefix, at });
  };
  for (const m of body.matchAll(new RegExp(String.raw`\b(?:${held})\s*(?:\?\.|\.)\s*(?:includes|indexOf|lastIndexOf|has)\s*\(\s*${STRING}`, 'g'))) {
    push(m, false);
  }
  const elements = new Set<string>();
  const callback = new RegExp(String.raw`\b(?:${held})\s*(?:\?\.|\.)\s*(?:some|every|find|findIndex|findLast|findLastIndex|filter|forEach|map|flatMap)\s*\(\s*(?:async\s+)?(?:function\b\s*(?:${NAME})?\s*)?\(?\s*(${NAME})`, 'g');
  for (const m of body.matchAll(callback)) elements.add(m[1]);
  for (const m of body.matchAll(new RegExp(String.raw`\bfor\s*\(\s*(?:const|let|var)\s+(${NAME})\s+of\s+(?:${held})\s*\)`, 'g'))) elements.add(m[1]);
  if (elements.size > 0) {
    const el = [...elements].map(esc).join('|');
    const compares = [
      new RegExp(String.raw`(?<![\w$.])(?:${el})\s*[!=]==?\s*${STRING}`, 'g'),
      new RegExp(String.raw`${STRING}\s*[!=]==?\s*(?:${el})(?![\w$])`, 'g'),
    ];
    for (const regex of compares) {
      for (const m of body.matchAll(regex)) push(m, false);
    }
    for (const m of body.matchAll(new RegExp(String.raw`(?<![\w$.])(?:${el})\s*(?:\?\.|\.)\s*startsWith\s*\(\s*${STRING}`, 'g'))) push(m, true);
    for (const m of body.matchAll(new RegExp(String.raw`\bswitch\s*\(\s*(?:${el})\s*\)\s*\{`, 'g'))) {
      const open = (m.index as number) + m[0].length - 1;
      const block = body.slice(open, matchingBrace(body, open));
      for (const c of block.matchAll(new RegExp(String.raw`\bcase\s+${STRING}\s*:`, 'g'))) push(c, false, open);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The offset of the `}` that closes the `{` at `open` (strings skipped; the end of the text if unclosed). */
function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === '\\') i++;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}' && --depth === 0) {
      return i;
    }
  }
  return text.length;
}

/**
 * このドキュメントでバインドされている state パスを集める（v2: 1 root 1 ツリー）。
 */
function collectBoundPaths(
  html: string,
  stateTagName: string,
  bindAttrName: string,
  getRefIndex?: () => IReferenceIndex,
): Set<string> {
  const bound = new Set<string>();
  const index = getRefIndex ? getRefIndex() : buildReferenceIndex(html, { bindAttribute: bindAttrName, stateTagName });
  for (const occurrence of index.occurrences) {
    bound.add(occurrence.path);
    if (!occurrence.path.startsWith('.')) continue;
    const forPath = getResolvedForListPath(html, occurrence.pathRange.start, bindAttrName);
    if (forPath === null) continue;
    bound.add(
      occurrence.path === '.' ? `${forPath}.*` : `${forPath}.*.${occurrence.path.slice(1)}`,
    );
  }
  return bound;
}

/**
 * `$renderedCallback` が「どのバインディングにも現れないパス」を判定に使っていないか検証する。
 */
export function validateUpdatedCallbackDemand(
  html: string,
  stateTagName: string,
  bindAttrName: string,
  locale?: string,
  getRefIndex?: () => IReferenceIndex,
): WcsDiagnostic[] {
  const blocks = parseLoadedScriptBlocks(html, stateTagName);
  if (blocks.length === 0) return [];
  const hasCallback = blocks.some((block) => [...STATE_UPDATED_CALLBACKS].some((name) => block.content.includes(name)));
  if (!hasCallback) return [];

  const msgs = getMessages(locale);
  const boundPaths = collectBoundPaths(html, stateTagName, bindAttrName, getRefIndex);
  const out: WcsDiagnostic[] = [];

  for (const block of blocks) {
    const callback = analyzeCallableBodies(block.content)
      .find((entry) => STATE_UPDATED_CALLBACKS.has(entry.name) && entry.kind === 'method');
    if (callback === undefined) continue;
    if (block.mountPath !== null) continue;
    const param = new RegExp(String.raw`^\s*\(\s*(${NAME})\s*[,)=]`).exec(block.content.slice(callback.end, callback.bodyStart))?.[1];
    if (param === undefined) continue;
    const declared = new Set(analyzeStatePaths(block.content).map((p) => p.path));
    const body = blankComments(callback.body);
    const reported = new Set<string>();
    for (const test of findPathTests(body, param)) {
      const path = test.path;
      if (path.length === 0 || reported.has(path)) continue;
      const under = (p: string): boolean => p === path || p.startsWith(`${path}.`);
      if (test.prefix ? [...boundPaths].some(under) : boundPaths.has(path)) continue;
      let message: string;
      if (test.prefix ? [...declared].some(under) : declared.has(path)) {
        message = msgs.updatedCallbackUnbound(path);
      } else {
        const near = suggestion(path, [...declared, ...boundPaths], msgs);
        if (near === '') continue;
        message = msgs.updatedCallbackUnknownPath(path) + near;
      }
      reported.add(path);
      out.push({
        code: WcsDiagnosticCode.UpdatedCallbackUnbound,
        start: block.contentStart + callback.bodyStart + test.at,
        end: block.contentStart + callback.bodyStart + test.at + path.length,
        message,
        severity: 'warning',
      });
    }
  }
  return out;
}
