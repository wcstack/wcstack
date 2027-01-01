/**
 * scriptStateUseValidator.ts
 *
 * What a state's script uses of itself that the runtime does not report. A 7GUIs evaluation of @wcstack/state
 * 4.2.0 found each of these silent, or a generic TypeError (docs/mistake-catalogue.md):
 *
 * - `wcs/token-undeclared` (error): `this.$command.<name>` whose name `$commandTokens` does not declare. `$command`
 *   holds the declared tokens only, so `.emit()` on it throws a TypeError that names nothing. Also where the state has
 *   no `$commandTokens` at all (the stamp-rally seam app: the contacts README's Quick Start as it was — the lint was
 *   silent on a state without the key, the one case where no token can exist). And a `$on` entry whose name
 *   `$eventTokens` does not declare, or that a state without `$eventTokens` declares: the runtime refuses the state
 *   when it loads (`$on entry "<name>" is not declared in $eventTokens`, #23 — a message with no code of its own).
 * - `wcs/command-token-unbound` (warning): a declared token that is emitted — `.emit()` in the script, or
 *   `on*: $command.<name>` in the markup — while no `command.<method>: $command.<name>` binding in the document
 *   receives it. The emit reaches nothing, without a word.
 * - `wcs/event-token-unbound` (warning, since 4.21): the mirror of the command rule — a name `$eventTokens` declares that no
 *   `eventToken.<member>: <name>` binding in the document emits. Nothing fires it, so its `$on` handler never runs, and
 *   the runtime says nothing (the ledger-repair seam app: the page declared `deleteDone`, removed its binding and its
 *   handler, and watched `deleteFetch.status` instead — a second 204 fired nothing). Only a binding emits an event
 *   token (a script cannot), but one the lint does not see can: so it stays quiet on a page that loads a layout from a
 *   file (`<wcs-layout src>`) or has a script, besides the states' modules, that writes `eventToken.` bindings. What the
 *   other half of an app of `@wcstack/app-server` binds counts (since 5.7, as for the command rule): its server.html and
 *   its index.html load one state file, and a `<wcs-server-schedule>` fires a token that nothing in the page does.
 * - `wcs/write-path-missing` (warning): `this.<key> = …` where the state declares no `<key>` but a near one
 *   (`this.selectedID` beside `selectedId`). The write creates a new key, and the declared key's bindings stay as
 *   they were. Only with a near name: a key the state adds on purpose is not a mistake, nor is a volume's path on the
 *   page (`this.saved = reply` beside `<wcs-state mount="saved">`). A nested path a script writes
 *   (`this["items.*.nmae"] = …`, `$setAll` / `$update`) is scriptReadValidator's, which looks paths up as bindings do.
 *
 * Each needs the state to be readable (an `export default { … }` literal); the command checks need its
 * `$commandTokens` (`$eventTokens`) to be a literal list — or absent, in a state read in full (tokenDeclarations.ts).
 * A volume's `$commandTokens` / `$eventTokens` / `$on` are ignored by the runtime (`wcs/volume-declaration`), so the
 * token checks read the page's root states only.
 */

import { parseLoadedScriptBlocks, parseWcsStateElements } from '../language/htmlParse.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../core/diagnostics.js';
import { buildReferenceIndex } from '../core/index/referenceIndex.js';
import { analyzeDeclarationEntries, analyzeOnHandlerSources, analyzeStatePaths, findTopLevelDeclaration, maskCommentsAndStrings } from './stateAnalyzer.js';
import { scriptTokenNames } from './tokenDeclarations.js';
import { isReadableStateScript, type FileReader } from './statePathResolver.js';
import { schemaAppliesToPage } from '../core/sidecar/discover.js';
import { suggestion } from './suggestion.js';
import { arrayElements, literalKind } from './configDeclarationValidator.js';
import { blankComments } from './scriptCallArgs.js';

/** `.$command.<name>` (on `this`, or on the state a handler receives). */
const COMMAND_USE = /\.\s*\$command\s*\.\s*([A-Za-z_$][\w$]*)/dg;
/** What follows a token that is emitted. */
const EMIT_AFTER = /^\s*\.\s*emit\s*\(/;
/** `this.<key> = …` (and the compound assignments, `++` / `--` after it). */
const THIS_WRITE = /\bthis\s*\.\s*([A-Za-z_][\w$]*)\s*(?:=(?![=>])|[-+*/%&|^]=|\*\*=|<<=|>>>?=|&&=|\|\|=|\?\?=|\+\+|--)/dg;
/** `++this.<key>` / `--this.<key>`. */
const PRE_THIS_WRITE = /(?:\+\+|--)\s*this\s*\.\s*([A-Za-z_][\w$]*)/dg;
/** The two documents of an app of `@wcstack/app-server`: side by side, under these names. */
const APP_HALVES = ['server.html', 'index.html'];

export function validateScriptStateUses(
  html: string,
  stateTagName: string = 'wcs-state',
  locale?: string,
  bindAttrName: string = 'data-wcs',
  fileReader?: FileReader,
): WcsDiagnostic[] {
  const blocks = parseLoadedScriptBlocks(html, stateTagName).filter((block) => isReadableStateScript(block.content));
  if (blocks.length === 0) return [];
  const msgs = getMessages(locale);
  const out: WcsDiagnostic[] = [];
  // the first keys of the volumes' paths: on the page's tree, though no state script declares them
  const mounted = parseWcsStateElements(html, stateTagName).map((element) => element.mountPath?.split('.')[0]);
  // the page may emit event tokens from markup the lint does not see (read once, when a token is unbound)
  let hidden: boolean | null = null;

  // the document's command bindings: the tokens a `command.<method>:` receives, and the `on*:` that emit one
  let receivers: Set<string> | null = null;
  let markupEmits: Map<string, { start: number; end: number }> | null = null;
  // the event tokens an `eventToken.<member>: <name>` binding emits
  let eventEmits: Set<string> | null = null;
  const bindings = (): void => {
    if (receivers !== null) return;
    receivers = new Set();
    markupEmits = new Map();
    eventEmits = new Set();
    for (const o of buildReferenceIndex(html, { bindAttribute: bindAttrName, stateTagName }).occurrences) {
      if (o.kind === 'eventToken') eventEmits.add(o.path);
      if (!o.path.startsWith('$command.')) continue;
      const name = o.path.slice('$command.'.length);
      const prop = o.propName ?? '';
      if (prop.startsWith('command.')) receivers.add(name);
      else if (prop.startsWith('on') && !markupEmits.has(name)) markupEmits.set(name, o.pathRange);
    }
    // (only a state in a file of its own can be another document's too)
    const file = blocks.find((block) => block.mountPath === null)?.modulePath;
    if (file === undefined) return;
    for (const half of APP_HALVES) {
      const other = fileReader?.(half);
      if (other === undefined || !schemaAppliesToPage(other, stateTagName, file, fileReader)) continue;
      for (const o of buildReferenceIndex(other, { bindAttribute: bindAttrName, stateTagName }).occurrences) {
        if (o.kind === 'eventToken') eventEmits.add(o.path);
        else if (o.propName?.startsWith('command.')) receivers.add(o.path.slice('$command.'.length));
      }
    }
  };

  for (const block of blocks) {
    const paths = analyzeStatePaths(block.content);
    const masked = maskCommentsAndStrings(block.content);

    // --- the command tokens (the root's)
    const declared = paths.filter((p) => p.kind === 'command').map((p) => p.path.slice('$command.'.length));
    // (no token at all — the key is absent, or an empty list — is known only where the list can be read)
    const noCommands = declared.length === 0 && block.mountPath === null && block.content.includes('$command')
      && scriptTokenNames(block.content, '$commandTokens')?.length === 0;
    if (block.mountPath === null && (declared.length > 0 || noCommands)) {
      const emitted = new Map<string, { start: number; end: number }>();
      COMMAND_USE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = COMMAND_USE.exec(masked)) !== null) {
        const name = match[1];
        const [start, end] = match.indices![1];
        if (!declared.includes(name)) {
          out.push({
            code: WcsDiagnosticCode.TokenUndeclared,
            start: block.contentStart + start,
            end: block.contentStart + end,
            // `$command` holds the declared tokens only: `.emit()` on what it lacks is a TypeError
            message: noCommands
              ? msgs.commandTokensAbsent(`$command.${name}`, name)
              : msgs.commandTokenUndeclared(`$command.${name}`) + suggestion(name, declared, msgs),
            severity: 'error',
          });
        } else if (!emitted.has(name) && EMIT_AFTER.test(masked.slice(match.index + match[0].length))) {
          emitted.set(name, { start: block.contentStart + start, end: block.contentStart + end });
        }
      }
      bindings();
      for (const name of declared) {
        if (receivers!.has(name)) continue;
        const at = emitted.get(name) ?? markupEmits!.get(name);
        if (at === undefined) continue;
        out.push({
          code: WcsDiagnosticCode.CommandTokenUnbound,
          start: at.start,
          end: at.end,
          message: msgs.commandTokenUnbound(`$command.${name}`),
          severity: 'warning',
        });
      }
    }

    // --- the event tokens (the root's): a declared name no binding emits
    const events = paths.filter((p) => p.kind === 'eventToken').map((p) => p.path);
    if (block.mountPath === null && events.length > 0) {
      bindings();
      const unbound = events.filter((name) => !eventEmits!.has(name));
      if (unbound.length > 0 && !(hidden ??= hidesEmitters(html, blocks))) {
        const handlers = new Set(analyzeOnHandlerSources(block.content).map((h) => h.name));
        for (const at of declaredNames(block.content, unbound)) {
          out.push({
            code: WcsDiagnosticCode.EventTokenUnbound,
            start: block.contentStart + at.start,
            end: block.contentStart + at.end,
            message: msgs.eventTokenUnbound(at.name, handlers.has(at.name)),
            severity: 'warning',
          });
        }
      }
    }

    // --- the `$on` entries (the root's): a name `$eventTokens` does not declare — the state fails to load (#23)
    if (block.mountPath === null && block.content.includes('$on')) {
      const listed = scriptTokenNames(block.content, '$eventTokens');
      for (const entry of listed === null ? [] : analyzeDeclarationEntries(block.content, '$on')) {
        if (listed!.includes(entry.name)) continue;
        out.push({
          code: WcsDiagnosticCode.TokenUndeclared,
          start: block.contentStart + entry.start,
          end: block.contentStart + entry.end,
          message: msgs.onEntryUndeclared(entry.name, listed!.length === 0) + suggestion(entry.name, listed!, msgs),
          severity: 'error',
        });
      }
    }

    // --- writes of a key the state does not declare (a likely typo of one it does)
    const keys = [...new Set(paths.map((p) => p.path.split('.')[0]).filter((key) => key !== '' && !key.startsWith('$')))];
    const reported = new Set<string>();
    for (const pattern of [THIS_WRITE, PRE_THIS_WRITE]) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(masked)) !== null) {
        const key = match[1];
        if (keys.includes(key) || reported.has(key) || (block.mountPath === null && mounted.includes(key))) continue;
        const near = suggestion(key, keys, msgs);
        if (near === '') continue;
        reported.add(key);
        const [start, end] = match.indices![1];
        out.push({
          code: WcsDiagnosticCode.WritePathMissing,
          start: block.contentStart + start,
          end: block.contentStart + end,
          message: msgs.writePathMissing(key) + near,
          severity: 'warning',
        });
      }
    }
  }
  return out;
}

/** The string entries of `$eventTokens` among `names` (once each): the name inside its quotes. */
function declaredNames(script: string, names: readonly string[]): { name: string; start: number; end: number }[] {
  const decl = findTopLevelDeclaration(script, '$eventTokens');
  if (decl === null || decl.value === undefined || decl.valueStart === undefined || literalKind(decl.value) !== 'array') return [];
  const out: { name: string; start: number; end: number }[] = [];
  for (const element of arrayElements(blankComments(decl.value))) {
    if (literalKind(element.text) !== 'string') continue;
    const name = element.text.slice(1, -1);
    if (!names.includes(name) || out.some((o) => o.name === name)) continue;
    const start = decl.valueStart + element.start + 1;
    out.push({ name, start, end: start + name.length });
  }
  return out;
}

/** A layout read from a file (`<wcs-layout src>`), outside the HTML comments. */
const LAYOUT_SRC = /<wcs-layout\b(?:"[^"]*"|'[^']*'|[^>"'])*?\ssrc\s*=/i;
const SCRIPT = /(<script\b(?:"[^"]*"|'[^']*'|[^>"'])*>)([\s\S]*?)<\/script\s*>/gi;

/**
 * Whether the page can emit an event token from markup the lint does not see: a layout template in a file of its own
 * (`<wcs-layout src>` — the outlet hands its content to the state's binder), or a script on the page — other than the
 * states' modules — that writes `eventToken.` bindings (markup it builds and hands over).
 */
function hidesEmitters(html: string, blocks: readonly { contentStart: number; contentEnd: number }[]): boolean {
  const text = html.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));
  if (LAYOUT_SRC.test(text)) return true;
  SCRIPT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SCRIPT.exec(text)) !== null) {
    const contentStart = m.index + m[1].length;
    if (blocks.some((b) => b.contentStart === contentStart)) continue;
    if (m[2].includes('eventToken.')) return true;
  }
  return false;
}
