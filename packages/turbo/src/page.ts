// The page as the server wrote it, and Back.
//
// Turbo keeps a copy of the page as it was drawn: its templates are gone, and nothing can bind it again. So the page
// is kept as the server wrote it too, and when Turbo is about to show the copy, the written page takes its place, with
// the data and the fields as they were left.
import { ROOT, current, parse, seedsOf, toText, type Json } from "./state.js";

/** On the root of a page Turbo is about to copy: which record it is. */
const MARK = "data-wcs-turbo";
/** As many as Turbo keeps copies of, and some. */
const LIMIT = 20;

/** What a user's field holds; a password, a file and a hidden value are not carried. */
type Field = { readonly value: string; readonly checked?: boolean; readonly selected?: boolean[] };

interface IRecord {
  readonly page: HTMLElement;
  readonly data: Map<string, Json>;
  readonly fields: Map<string, Field>;
}

/** The body of the page shown now, before anything was bound; null where that is not known. */
let written: HTMLElement | null = null;
const records = new Map<string, IRecord>();
let count = 0;

export const pageWritten = (): HTMLElement | null => written;
export const setWritten = (body: HTMLElement): void => {
  written = body.querySelector(ROOT) ? (body.cloneNode(true) as HTMLElement) : null;
};

/** The user's fields by id, or by name where no other field has it. */
function fieldsOf(scope: ParentNode): Map<string, HTMLInputElement> {
  const fields = new Map<string, HTMLInputElement>();
  const twice = new Set<string>();
  for (const f of scope.querySelectorAll<HTMLInputElement>("input, textarea, select")) {
    if (["password", "file", "hidden", "submit", "button", "image", "reset"].includes(f.type)) continue;
    const key = f.id ? `#${f.id}` : f.name;
    if (!key) continue;
    if (fields.has(key)) twice.add(key);
    fields.set(key, f);
  }
  for (const key of twice) fields.delete(key);
  return fields;
}

/** `turbo:before-cache`: the page is about to be left, and copied one tick later. */
export function leave(): void {
  const root = document.querySelector(ROOT);
  if (!root || !written) return;
  const data = new Map<string, Json>();
  for (const { path } of seedsOf(document)) {
    const value = current(path);
    if (value !== undefined) data.set(path, value);
  }
  const fields = new Map<string, Field>();
  for (const [key, f] of fieldsOf(document)) {
    fields.set(key, {
      value: f.value,
      ...(f.type === "checkbox" || f.type === "radio" ? { checked: f.checked } : {}),
      ...(f.localName === "select" ? { selected: [...(f as unknown as HTMLSelectElement).options].map((o) => o.selected) } : {}),
    });
  }
  const id = String(++count);
  root.setAttribute(MARK, id);
  records.set(id, { page: written, data, fields });
  if (records.size > LIMIT) records.delete(records.keys().next().value!);
}

/** `turbo:before-render`: `body` is what Turbo is about to show — a page from the server, or a copy it kept. */
export function enter(body: HTMLElement): void {
  const id = body.querySelector(`[${MARK}]`)?.getAttribute(MARK);
  if (id === undefined || id === null) return setWritten(body);
  // a preview of a page that is on its way: it is looked at, not used. Without its state element it stays as drawn
  if (document.documentElement.hasAttribute("data-turbo-preview")) {
    for (const el of body.querySelectorAll("wcs-state")) el.remove();
    return;
  }
  const record = records.get(id);
  if (!record) return;
  const page = record.page.cloneNode(true) as HTMLElement;
  restore(page, record);
  written = record.page;
  body.replaceChildren(...page.childNodes);
}

function restore(page: HTMLElement, { data, fields }: IRecord): void {
  for (const seed of seedsOf(page)) if (data.has(seed.path)) seed.write(toText(data.get(seed.path)));
  // @wcstack/server's snapshot holds the same data once more, and is read over the volume's
  const snapshot = page.querySelector('wcs-ssr > script[type="application/json"]');
  const values = snapshot && parse(snapshot.textContent!);
  if (values) snapshot.textContent = toText({ ...(values as object), ...Object.fromEntries(data) });
  dropMarkup(page);
  // (Turbo took these out of the copy: a notice said once)
  for (const el of page.querySelectorAll('[data-turbo-temporary], [data-turbo-cache="false"]')) el.remove();
  const now = fieldsOf(page);
  for (const [key, field] of fields) {
    const f = now.get(key);
    if (!f) continue;
    if (field.selected) [...(f as unknown as HTMLSelectElement).options].forEach((o, i) => { o.selected = field.selected![i] === true; });
    else if (field.checked !== undefined) f.checked = field.checked;
    else f.value = field.value;
  }
}

/**
 * The rows another server drew (`enable-ssr="markup-1"`, docs/server-markup-format.md) are of the data it sent, not of
 * the data as it was left: they go, and the templates draw.
 */
function dropMarkup(page: HTMLElement): void {
  const root = page.querySelector(`${ROOT}[enable-ssr^="markup-"]`);
  if (!root) return;
  root.removeAttribute("enable-ssr");
  const marks = document.createTreeWalker(page, NodeFilter.SHOW_COMMENT);
  const starts: Comment[] = [];
  while (marks.nextNode()) if (/^\s*wcs-(rows|branch:\d+)\s*$/.test((marks.currentNode as Comment).data)) starts.push(marks.currentNode as Comment);
  for (const start of starts) {
    if (!page.contains(start)) continue;
    // (in document order, not among its siblings: a parser moves the rows of a table without a <tbody> into one)
    const walk = document.createTreeWalker(page, NodeFilter.SHOW_COMMENT);
    walk.currentNode = start;
    let end: Node | null = start;
    for (let depth = 1; depth > 0 && (end = walk.nextNode()); ) {
      const text = (end as Comment).data.trim();
      if (/^wcs-(rows|branch:)/.test(text)) depth++;
      else if (text === "wcs-end") depth--;
    }
    if (!end) return;
    const range = document.createRange();
    range.setStartBefore(start);
    range.setEndAfter(end);
    range.deleteContents();
  }
}
