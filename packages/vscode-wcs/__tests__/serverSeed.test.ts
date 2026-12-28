/**
 * serverSeed.test.ts — サーバーのテンプレートが JSON を書く state は、その下のパスを検査していないと言う（#1041）。
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const validate = (html: string, options = {}): WcsDiagnostic[] => validateDocument(html, { locale: 'en', fileReader: () => undefined, ...options });
const unread = (html: string, options = {}): string[] =>
  validate(html, options).filter((d) => d.code === WcsDiagnosticCode.PathDynamicUnknown).map((d) => `${d.severity} ${html.slice(d.start, d.end)} ${d.message}`);
const page = (json: string, body = '<p data-wcs="textContent: cart.notez"></p>') =>
  `<script type="application/json" id="seed">${json}</script><wcs-state mount="cart" state="seed"></wcs-state><wcs-state json='{"n":1}'></wcs-state>${body}`;

describe('サーバーのテンプレートが書く seed', () => {
  it.each(['<%= raw json_escape(@cart.to_json) %>', '{{ cart|tojson }}', '{% json cart %}', '{"items": <%= items %>}', '<?= json_encode($cart) ?>'])('%s は、検査していないと 1 回言うこと', (json) => {
    expect(unread(page(json))).toEqual([
      'info <wcs-state mount="cart" state="seed"> The server\'s template writes the JSON of <script id="seed">, so its shape is not known here and the paths under "cart" are not checked. Run wcs-validate on the HTML the server sends, or declare the shape in the stateSchema of a wcstack.manifest.json',
    ]);
  });

  it('指す script がファイルに無いときは、無いと言うこと', () => {
    const html = '{{ cart|json_script:"seed" }}<wcs-state mount="cart" state="seed"></wcs-state><p data-wcs="class.a: n; value: cart.memo|trim"></p>';
    expect(unread(html)[0]).toContain('<script id="seed"> is not in this file (a server\'s template may write it), so its shape');
    expect(unread(html, { locale: 'ja' })[0]).toContain('<script id="seed"> がこのファイルに無いので（サーバーのテンプレートが書くなら、ここには出ません）、形が分からず、"cart" の下のパスは');
  });

  it('ルートの state= / json= も言うこと', () => {
    const root = '<wcs-state json=\'<%= data %>\'></wcs-state><!--@@: name-->';
    expect(unread(root)[0]).toContain("the JSON of json=, so its shape is not known here and this state's paths are not checked");
    expect(unread(root, { locale: 'ja' })[0]).toContain('json= の JSON はサーバーのテンプレートが書くので、形が分からず、この state のパスは');
  });

  it('一覧とコメントの束縛も、その下のパスに数えること', () => {
    expect(unread(page('<%= x %>', '<template data-wcs="for: cart.items"><p></p></template>'))).toHaveLength(1);
    expect(unread(page('<%= x %>', '<p><!--@@: cart.name--></p>'))).toHaveLength(1);
  });

  it('JSON が読める・下に束縛が無い・stateSchema がある・ほかのものを読む state には言わないこと', () => {
    expect(unread(page('{"notez": "{{ memo }}"}'))).toEqual([]);
    expect(unread(page('{ broken }'))).toEqual([]);
    expect(unread(page('<%= x %>', '<p data-wcs="textContent: n"></p><p data-wcs="textContent: cartoon.x"></p>'))).toEqual([]);
    expect(unread(page('<%= x %>', '<div data-wcs-ignore><p data-wcs="textContent: cart.x"></p></div>'))).toEqual([]);
    expect(unread('<wcs-state json=\'<%= x %>\'></wcs-state>')).toEqual([]);
    const cart = { type: 'object', properties: { memo: { type: 'string' } } };
    const checked = validate(page('<%= x %>'), { applicationSchema: { type: 'object', properties: { n: {}, cart } } });
    expect(checked.map((d) => d.code)).toEqual([WcsDiagnosticCode.PathNonexistent]);
    expect(unread('<wcs-state src="./a.json" json=\'<%= x %>\'></wcs-state><p data-wcs="textContent: n"></p>')).toEqual([]);
    expect(unread('<my-part><wcs-state bind-component="state" state="seed"></wcs-state></my-part><p data-wcs="textContent: n"></p>')).toEqual([]);
  });
});
