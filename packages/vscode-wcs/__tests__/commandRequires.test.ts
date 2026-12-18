/**
 * commandRequires.test.ts — wcs/command-not-ready (5.0): a command whose `requires` (wc-bindable 0.11) the page does not
 * look at (info), and an emit that does not check a required output the element binds (warning). The built-in tags'
 * `requires` reach the catalog with the 5.0 release's dists, so these pages define their own element.
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const CODE = WcsDiagnosticCode.CommandNotReady;
const of = (html: string, locale = 'en'): WcsDiagnostic[] => validateDocument(html, { locale }).filter((d) => d.code === CODE);
const textOf = (html: string, d: WcsDiagnostic): string => html.slice(d.start, d.end);
const brief = (html: string, found: WcsDiagnostic[]): [string, string][] => found.map((d) => [d.severity, textOf(html, d)]);

const ELEMENT = `customElements.define("x-sock", class extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable", version: 1,
    properties: [{ name: "connected", event: "x-sock:connected" }],
    inputs: [{ name: "url" }, { name: "roomName" }],
    commands: [{ name: "send", requires: ["connected"] }, { name: "join", requires: ["roomName"] }, { name: "close" }],
  };
  send() {}
  join() {}
  close() {}
});`;

const page = (state: string, body: string, element = ELEMENT): string => `<script type="module">
${element}
</script>
<wcs-state><script type="module">
export default {
  $commandTokens: ["send", "join", "close"],
  online: false, draft: "", room: "lobby",
${state}
};
</script></wcs-state>
${body}`;

describe('wcs/command-not-ready（info）: 要る入力を束ねもマークアップに書きもしない command. の束縛', () => {
  it('要る入力は、束ねるかマークアップに書けば言わない（属性は kebab-case。空の値は書いていない）', () => {
    const html = page('', `<x-sock data-wcs="command.join: $command.join"></x-sock>
<x-sock room-name="lobby" data-wcs="command.join: $command.join"></x-sock>
<x-sock data-wcs="roomName: room; command.join: $command.join"></x-sock>
<x-sock room-name="" data-wcs="command.join: $command.join"></x-sock>`);
    const found = of(html);
    expect(brief(html, found)).toEqual([['info', 'command.join'], ['info', 'command.join']]);
    expect(found[0].message).toBe('"join" of <x-sock> is carried out only while "roomName" is truthy (wc-bindable\'s requires), and this element neither binds nor sets it in its markup: unless a script sets it, $command.join is refused ([wcs/command-not-ready]). Bind roomName (roomName: <path>), or set it in the markup.');
    expect(of(html, 'ja')[0].message).toContain('<x-sock> の "join" は、"roomName" が真でないと実行されません');
  });

  // the repository's three <wcs-notify> pages watch the permission through `permission`, or through <wcs-permission>:
  // an earlier version told each of them that `granted` was not bound
  it('要る出力を束ねていない要素は言わない（同じ信号を別のメンバーや別の要素から見ていることがある）', () => {
    const html = page('', `<x-sock data-wcs="command.send: $command.send"></x-sock>
<x-sock data-wcs="...: sock; command.send: $command.send"></x-sock>`);
    expect(of(html)).toEqual([]);
  });

  it('requires の無いコマンド、リテラルでない requires、data-wcs-ignore の中は言わない', () => {
    const computed = ELEMENT.replace('requires: ["connected"]', 'requires: READY').replace('requires: ["roomName"]', 'requires: ["roomName", 1]');
    const html = page('', `<x-sock data-wcs="command.close: $command.close"></x-sock>
<div data-wcs-ignore><x-sock data-wcs="command.join: $command.join"></x-sock></div>`);
    expect(of(html)).toEqual([]);
    const loose = page('', '<x-sock data-wcs="command.send: $command.send; command.join: $command.join"></x-sock>', computed);
    expect(of(loose)).toEqual([]);
  });
});

describe('wcs/command-not-ready（warning）: 要る出力を見ずに出す emit', () => {
  const sock = '<x-sock data-wcs="connected: online; command.send: $command.send"></x-sock>';

  it('束ねたパスを読まずに emit する state のメソッドを、emit の位置で言う', () => {
    const html = page('  post() { this.$command.send.emit(this.draft); this.draft = ""; },', sock);
    const found = of(html);
    expect(brief(html, found)).toEqual([['warning', 'send']]);
    expect(found[0].message).toBe('"post" emits $command.send without reading "online". "send" of <x-sock> is carried out only while "connected" (bound to "online") is truthy: a call before then is refused, and what it carries is lost ([wcs/command-not-ready]). Check it first (if (!this.online) return;)');
    expect(of(html, 'ja')[0].message).toContain('"post" は $command.send を出しますが、"online" を読みません');
  });

  it('パスを読めば言わない（this.online、this["online"]）', () => {
    for (const method of [
      '  post() { if (!this.online) return; this.$command.send.emit(this.draft); },',
      '  post() { if (this["online"]) this.$command.send.emit(this.draft); },',
    ]) expect(of(page(method, sock)), method).toEqual([]);
  });

  it('追えない読みがあれば黙る: getter、ほかのメソッド、$ の API、this を分けて読む・別名にする', () => {
    for (const state of [
      '  get canSend() { return this.online; },\n  post() { if (!this.canSend) return; this.$command.send.emit(1); },',
      '  ready() { return this.online; },\n  post() { if (!this.ready()) return; this.$command.send.emit(1); },',
      '  post() { this.$postUpdate("draft"); this.$command.send.emit(1); },',
      '  post() { const { online } = this; if (online) this.$command.send.emit(1); },',
      '  post() { const self = this; if (self.online) self.$command.send.emit(1); },',
    ]) expect(of(page(state, sock)), state).toEqual([]);
  });

  it('spread のパス（sock.connected）は this.sock を読めば見ている。読まなければ this["sock.connected"] を勧める', () => {
    const spread = '<x-sock data-wcs="...: sock; command.send: $command.send"></x-sock>';
    expect(of(page('  sock: {},\n  post() { if (this.sock.connected) this.$command.send.emit(1); },', spread))).toEqual([]);
    const found = of(page('  sock: {},\n  post() { this.$command.send.emit(1); },', spread));
    expect(found.map((d) => d.severity)).toEqual(['warning']);
    expect(found[0].message).toContain('without reading "sock.connected"');
    expect(found[0].message).toContain('if (!this["sock.connected"]) return;');
  });

  it('要る入力（ページが渡すもの）は emit では見ない', () => {
    const html = page('  enter() { this.$command.join.emit(); },', '<x-sock data-wcs="roomName: room; command.join: $command.join"></x-sock>');
    expect(of(html)).toEqual([]);
  });

  it('マークアップ直結の on*: は、要素を止めるものが無ければ言う（disabled: / hidden: / if: の枝の中は言わない）', () => {
    const html = page('', `${sock}
<button data-wcs="onclick: $command.send">send</button>
<button data-wcs="disabled: online|not; onclick: $command.send">send</button>
<button data-wcs="attr.hidden: online|not; onclick: $command.send">send</button>
<template data-wcs="if: online"><button data-wcs="onclick: $command.send">send</button></template>`);
    const found = of(html);
    expect(brief(html, found)).toEqual([['warning', '$command.send']]);
    expect(found[0].message).toBe('onclick: $command.send emits on every click, while "send" of <x-sock> is carried out only while "connected" (bound to "online") is truthy: a call before then is refused ([wcs/command-not-ready]). Disable the element until then (disabled: online|not), or emit from a method that checks it');
  });

  it('for: の行の中の要素は、emit を見ない（info は言う）', () => {
    const html = page('  rows: [],\n  post() { this.$command.send.emit(1); },', `<template data-wcs="for: rows"><x-sock data-wcs="connected: .on; command.send: $command.send"></x-sock></template>
<template data-wcs="for: rows"><x-sock data-wcs="command.join: $command.join"></x-sock></template>`);
    expect(brief(html, of(html))).toEqual([['info', 'command.join']]);
  });
});
