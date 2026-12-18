/**
 * commandRequiresValidator.ts — `wcs/command-not-ready`: a command the page sends before the element can carry it out.
 *
 * A command may declare `requires` (wc-bindable 0.11, a declaration — stable in 1.0): the declared members whose value
 * must be truthy for the command to be carried out. Before then the element refuses the call — the runtime's
 * `[wcs/command-not-ready]`, the same code — and what it carried is lost (`<wcs-ws>`'s `sendMessage` before the socket
 * is open). Two shapes are told (5.0, the author's decisions 2026-12-05 — docs/v5-direction-2026-11.md §4.4):
 *
 *   - info: a `command.<method>: $command.<token>` binding on an element that neither binds nor sets in its markup a
 *     required input (`storageKey`): unless a script sets it, every call is refused.
 *   - warning: an emit of the token that does not look at a required output the element binds — a method of the state
 *     that emits `$command.<token>` and never reads the path, or an `on*: $command.<token>` on an element nothing
 *     disables (no `disabled:` / `hidden:` binding, not inside an `if:` / `elseif:` / `else:` template). An input the
 *     page binds is the page's to set, so only the outputs — the element's own readiness — are looked at the emit.
 *
 * A required output the element does not bind is not told: the page may watch the same signal through another member
 * (`<wcs-notify>`'s `permission` for `granted`) or another element (`<wcs-permission>`) — the three `<wcs-notify>`
 * pages of the repository do, and an earlier version of this rule told all three.
 *
 * The emit check stays silent where it cannot follow: a method that reads a getter, calls another of the state's methods
 * or a `$` API, or takes `this` apart or aliases it; an emit outside a top-level method of the root state; an element in
 * a `for:` row; a script that does not parse.
 *
 * A built-in tag's `requires` come from the catalog generated from the committed dists (generated/builtinTags.generated.ts
 * — they reach it with the 5.0 release's dists); a page's own element gives them in its literal `static wcBindable`
 * (pageElements.ts).
 *
 * pure (DOM / vscode 非依存): files come through the `FileReader`.
 */

import { extractAttribute, findIgnoredRanges, parseLoadedScriptBlocks } from '../language/htmlParse.js';
import { parseBindTextWithPositions } from '../core/parser/positionalParser.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../core/diagnostics.js';
import { findAllBindAttributes } from './bindingValidator.js';
import { collectMemberBindings, createContractLookup, type ElementContract } from './elementMembers.js';
import { isInsideConditionalTemplate, isInsideForTemplate } from './forContext.js';
import { analyzeCallableBodies, maskCommentsAndStrings } from './stateAnalyzer.js';
import { collectThisMemberRefs } from './scriptAst.js';
import { isReadableStateScript, type FileReader } from './statePathResolver.js';

const COMMAND = '$command.';
/** `.$command.<name>` in a body (masked), and what follows a token that is emitted. */
const COMMAND_USE = /\.\s*\$command\s*\.\s*([A-Za-z_$][\w$]*)/dg;
const EMIT_AFTER = /^\s*\.\s*emit\s*\(/;
/** `= this` (an alias, `const self = this`, or `this` taken apart, `const { online } = this`). */
const THIS_TAKEN = /(?:^|[^=!<>])=\s*this\b/;
/** The bindings that keep an element from being used while their value says so. */
const GATES = new Set(['disabled', 'hidden', 'attr.disabled', 'attr.hidden']);

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
const kebab = (name: string): string => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** A `command.<method>: $command.<token>` binding whose command requires outputs the element binds. */
interface Receiver {
  readonly token: string;
  readonly tag: string;
  readonly method: string;
  /** The required outputs the element binds, and the paths it binds them to (in the same order). */
  readonly members: readonly string[];
  readonly paths: readonly string[];
}

export function validateCommandRequires(
  html: string,
  bindAttribute: string = 'data-wcs',
  stateTagName: string = 'wcs-state',
  locale?: string,
  fileReader?: FileReader,
): WcsDiagnostic[] {
  const msgs = getMessages(locale);
  const out: WcsDiagnostic[] = [];
  const lookup = createContractLookup(html, fileReader);
  const attrs = findAllBindAttributes(html, bindAttribute);
  let ignored: Array<readonly [number, number]> | null = null;
  const isIgnored = (offset: number): boolean =>
    (ignored ??= findIgnoredRanges(html, bindAttribute)).some(([start, end]) => offset >= start && offset < end);

  // --- the receivers: a `command.<method>:` whose command declares `requires`
  const receivers: Receiver[] = [];
  let members: ReturnType<typeof collectMemberBindings> | null = null;
  for (const attr of attrs) {
    if (attr.tagName === undefined || !attr.tagName.includes('-')) continue;
    const contract = lookup(attr.tagName);
    if (contract === null || contract.commandRequires === undefined || isIgnored(attr.valueStart)) continue;
    const valueEnd = attr.valueStart + attr.value.length;
    for (const binding of parseBindTextWithPositions(attr.value)) {
      const parsed = binding.parsed;
      if (parsed === null || parsed.bindingType !== 'prop' || parsed.propSegments.length !== 2 || parsed.propSegments[0] !== 'command') continue;
      if (!parsed.statePathName.startsWith(COMMAND) || binding.propRange === null) continue;
      const method = parsed.propSegments[1];
      const requires = own(contract.commandRequires, method) ? contract.commandRequires[method] : undefined;
      if (requires === undefined || requires.length === 0) continue;
      members ??= collectMemberBindings(html, bindAttribute, lookup);
      // the members this element binds (written out, or through a spread), and the paths
      const bound = members.filter((m) => m.start >= attr.valueStart && m.start <= valueEnd);
      const unset: string[] = [];
      const seen: string[] = [];
      const paths: string[] = [];
      for (const member of requires) {
        const role = roleOf(contract, member);
        if (role === null) continue;
        const at = bound.find((m) => m.member === member);
        // (an output the element does not bind: the page may watch it elsewhere — not told)
        if (role === 'output') {
          if (at !== undefined) { seen.push(member); paths.push(at.path); }
        } else if (at === undefined && !setInMarkup(html, attr, contract, member)) {
          unset.push(member);
        }
      }
      if (unset.length > 0) {
        out.push({
          code: WcsDiagnosticCode.CommandNotReady,
          start: attr.valueStart + binding.propRange.start,
          end: attr.valueStart + binding.propRange.end,
          message: msgs.commandRequiresUnset(attr.tagName, method, parsed.statePathName.slice(COMMAND.length), unset),
          severity: 'info',
        });
      }
      // (a row's element: what a method reads of its row is not followed here)
      if (seen.length > 0 && !isInsideForTemplate(html, attr.valueStart, bindAttribute)) {
        receivers.push({ token: parsed.statePathName.slice(COMMAND.length), tag: attr.tagName, method, members: seen, paths });
      }
    }
  }
  if (receivers.length === 0) return out;

  // --- the emits in the root state's methods
  for (const block of parseLoadedScriptBlocks(html, stateTagName)) {
    if (block.mountPath !== null || !isReadableStateScript(block.content)) continue;
    const callables = analyzeCallableBodies(block.content);
    const getters = new Set(callables.filter((c) => c.kind === 'getter').map((c) => c.name.split('.')[0]));
    const methods = new Set(callables.filter((c) => c.kind === 'method').map((c) => c.name));
    for (const callable of callables) {
      if (callable.kind !== 'method') continue;
      const masked = maskCommentsAndStrings(callable.body);
      const emits = new Map<string, number>();
      COMMAND_USE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = COMMAND_USE.exec(masked)) !== null) {
        if (!emits.has(match[1]) && EMIT_AFTER.test(masked.slice(match.index + match[0].length))) emits.set(match[1], match.indices![1][0]);
      }
      const told = [...emits.keys()].flatMap((token) => receivers.filter((r) => r.token === token));
      if (told.length === 0 || THIS_TAKEN.test(masked)) continue;
      const refs = collectThisMemberRefs(callable.body, { has: () => true });
      if (refs === null) continue;
      // what the method reads that it could check the condition through, and cannot be followed
      const names = refs.map((r) => r.name);
      if (names.some((n) => getters.has(n.split('.')[0]) || (methods.has(n) && n !== callable.name) || (n.startsWith('$') && n !== '$command'))) continue;
      for (const receiver of told) {
        const read = names.some((n) => receiver.paths.some((p) => n === p || p.startsWith(`${n}.`) || n.startsWith(`${p}.`)));
        if (read) continue;
        const at = block.contentStart + callable.bodyStart + emits.get(receiver.token)!;
        out.push({
          code: WcsDiagnosticCode.CommandNotReady,
          start: at,
          end: at + receiver.token.length,
          message: msgs.commandRequiresUnchecked(callable.name, receiver.token, receiver.tag, receiver.method, receiver.members, receiver.paths),
          severity: 'warning',
        });
      }
    }
  }

  // --- the emits wired straight from an event in the markup
  for (const attr of attrs) {
    if (isIgnored(attr.valueStart)) continue;
    const bindings = parseBindTextWithPositions(attr.value);
    const gated = bindings.some((b) => b.parsed !== null && b.parsed.bindingType === 'prop' && GATES.has(b.parsed.propName));
    for (const binding of bindings) {
      const parsed = binding.parsed;
      if (parsed === null || parsed.bindingType !== 'event' || !parsed.statePathName.startsWith(COMMAND) || binding.pathRange === null) continue;
      const token = parsed.statePathName.slice(COMMAND.length);
      const told = receivers.filter((r) => r.token === token);
      if (told.length === 0 || gated || isInsideConditionalTemplate(html, attr.valueStart, bindAttribute)) continue;
      for (const receiver of told) {
        out.push({
          code: WcsDiagnosticCode.CommandNotReady,
          start: attr.valueStart + binding.pathRange.start,
          end: attr.valueStart + binding.pathRange.end,
          message: msgs.commandRequiresUnguarded(parsed.propName.slice(2), token, receiver.tag, receiver.method, receiver.members, receiver.paths),
          severity: 'warning',
        });
      }
    }
  }
  return out;
}

/** `output` for a member the element declares in `properties` only (its own readiness); `input` for one the page sets. */
function roleOf(contract: ElementContract, member: string): 'output' | 'input' | null {
  const output = contract.properties.includes(member);
  const input = own(contract.inputs, member);
  return output && !input ? 'output' : input ? 'input' : null;
}

/**
 * Whether the element's start tag sets the input `member` to a non-empty value: the attribute its declaration names
 * (`inputs[].attribute`), or the member's name written in kebab-case (`storageKey` → `storage-key`), as the
 * attribute-backed inputs of the wcstack elements are.
 */
function setInMarkup(html: string, attr: { attrsStart?: number; attrsEnd?: number }, contract: ElementContract, member: string): boolean {
  if (attr.attrsStart === undefined || attr.attrsEnd === undefined) return false;
  const text = html.slice(attr.attrsStart, attr.attrsEnd);
  const declared = contract.inputs[member];
  for (const name of new Set([typeof declared === 'string' ? declared : null, kebab(member)])) {
    if (name === null) continue;
    const value = extractAttribute(text, name);
    if (value !== null && value.trim() !== '') return true;
  }
  return false;
}
