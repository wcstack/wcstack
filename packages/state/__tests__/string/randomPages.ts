/**
 * Random pages both renderers draw: `random.ts` for the server's comparison, `e2e/tests/ssr-hydration.property.spec.ts`
 * for a real browser. fast-check is given: the e2e suite has its own, and this package's is not installed there.
 */
import type { Arbitrary, default as fastCheck } from "fast-check";
import type { Page } from "./pages";

interface Item { s: string; n: number; b: boolean; z: unknown; kids: Item[] }

export function randomPages(fc: typeof fastCheck): Arbitrary<Omit<Page, "name">> {
  const text = fc.constantFrom("a", "b", "<b>", "x&y", '"q"', "", "日本", "  sp ", "\u00a0");
  const mixed = fc.oneof(text, fc.integer({ min: 0, max: 9 }), fc.constantFrom(null, true, false));

  const item = (depth: number): Arbitrary<Item> =>
    fc.record({ s: text, n: fc.integer({ min: 0, max: 4 }), b: fc.boolean(), z: mixed, kids: depth > 0 ? fc.array(item(depth - 1), { maxLength: 3 }) : fc.constant([]) });

  /** An element's bindings, each member once. `p`: what a path starts with (`""` on the page, `"."` in a row). */
  const bindings = (p: string): Arbitrary<string> =>
    fc.subarray([
      `class.on: ${p}b`, `class.k: ${p}b|not`, `attr.data-x: ${p}z`, `attr.title: ${p}n`, `lang: ${p}s`, `hidden: ${p}b`, `style.width: ${p}n|unit('px')`, `style.--n: ${p}n`, `onclick: go`,
    ]).chain((l) => fc.shuffledSubarray(l, { minLength: l.length })).map((l) => (l.length === 0 ? "" : ` data-wcs="${l.join("; ")}"`));
  const own = fc.constantFrom("", ' class="k"', ' class="k x"', ' style="width: 1px; top: 2px"', ' data-x="1" lang="en"', " hidden");

  const texts = (p: string): Arbitrary<string> =>
    fc.constantFrom(`{{ ${p}s }}`, `{{ ${p}n|add(1) }}`, ` t {{ ${p}s|upper }}{{ ${p}n }}`, "plain &amp; text", " ", `<!--@@: ${p}z-->`, "<!--c-->", `{{ ${p}z }}{{ ${p}z }} `);

  const control = (p: string): Arbitrary<string> =>
    fc.constantFrom(
      `<input data-wcs="value: ${p}s">`, `<input value="a" data-wcs="value: ${p}z">`, `<input type="number" value="1" data-wcs="value: ${p}n">`,
      `<input type="checkbox" checked data-wcs="checked: ${p}b">`, `<input type="radio" value="a" data-wcs="radio: ${p}s">`, `<input type="checkbox" value="2" data-wcs="checkbox|number: kids">`.replace("kids", `${p}kids`),
      `<textarea data-wcs="value: ${p}s">b</textarea>`, `<select data-wcs="value: ${p}s"><option>a</option><option selected>b</option><option value="">-</option></select>`,
      `<select data-wcs="value: ${p}s"><option value="0">0</option><template data-wcs="for: ${p}kids"><option data-wcs="disabled: .b">{{ .s }}!</option></template></select>`,
      `<progress max="9" data-wcs="value: ${p}n"></progress>`, `<button data-wcs="disabled: ${p}b">x</button>`, `<div data-wcs="html: ${p}s">old {{ no }}</div>`, `<b data-wcs="textContent: ${p}z">old</b>`,
    );

  const nodes = (p: string, depth: number, loops: number): Arbitrary<string> => {
    if (depth === 0) return texts(p);
    const gap = fc.constantFrom("", "\n  ");
    const inner = nodes(p, depth - 1, loops);
    const condition = fc.constantFrom(`${p}b`, `${p}n|gt(2)`, `${p}b|not`, `${p}z`);
    const element = fc.tuple(fc.constantFrom("div", "span", "x-a", "section"), bindings(p), own, inner).map(([tag, b, o, i]) => `<${tag}${o}${b}>${i}</${tag}>`);
    const branch = fc.tuple(condition, inner, gap, fc.option(fc.tuple(condition, texts(p))), fc.option(inner)).map(([c, i, g, more, last]) =>
      `<template data-wcs="if: ${c}">${i}</template>${g}` + (more ? `<template data-wcs="elseif: ${more[0]}">${more[1]}</template>` : "") + (last === null ? "" : `<template data-wcs="else:">${last}</template>`));
    const all = [texts(p), element, element, control(p), branch];
    if (loops > 0) {
      all.push(nodes(".", depth - 1, loops - 1).map((i) => `<template data-wcs="for: ${p}kids">${i}</template>`));
      all.push(nodes(".", depth - 1, loops - 1).map((i) => `<table><tbody>\n<template data-wcs="for: ${p}kids">\n<tr class="r"> <td>${i}</td> </tr></template></tbody></table>`));
    }
    return fc.array(fc.tuple(gap, fc.oneof(...all)).map(([g, n]) => g + n), { minLength: 1, maxLength: 3 }).map((l) => l.join(""));
  };

  return fc.record({ state: item(2) as Arbitrary<Record<string, any>>, html: nodes("", 3, 2) });
}
