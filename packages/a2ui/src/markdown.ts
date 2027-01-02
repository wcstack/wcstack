// The part of Markdown a Text is written with: headings, lists, emphasis, code and links. HTML in it is text.
import { str } from "./functions.js";

export const esc = (v: unknown): string =>
  str(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const inline = (s: string): string => esc(s)
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  .replace(/(^|[^\w*])[*_]([^*_]+)[*_](?!\w)/g, "$1<em>$2</em>")
  .replace(/\[([^[\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

export function markdown(src: string): string {
  const out: string[] = [];
  let list = "", text: string[] = [];
  const endText = (): void => { if (text.length) out.push(`<p>${inline(text.join("\n"))}</p>`); text = []; };
  const endList = (): void => { if (list) out.push(`</${list}>`); list = ""; };
  for (const line of src.split("\n")) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const item = /^\s*(?:([-*])|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      endText();
      const tag = item[1] ? "ul" : "ol";
      if (list !== tag) { endList(); out.push(`<${list = tag}>`); }
      out.push(`<li>${inline(item[2])}</li>`);
      continue;
    }
    if (heading) {
      endText(); endList();
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
    } else if (line.trim() === "") { endText(); endList(); }
    else { endList(); text.push(line); }
  }
  endText(); endList();
  return out.join("");
}
