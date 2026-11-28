// Markdown → sanitized HTML for answers.
// Parser: marked (GFM tables, fenced code; fast, no DOM, ESM file on jsDelivr — no build).
// Sanitizer: DOMPurify (DOM-based allow-list, the reference sanitizer; ESM file on jsDelivr).
// Both pinned to exact versions; vitest maps these URLs to node_modules (vitest.config.js).
import { Marked } from "https://cdn.jsdelivr.net/npm/marked@18.3.0/lib/marked.esm.js";
import DOMPurify from "https://cdn.jsdelivr.net/npm/dompurify@3.5.0/dist/purify.es.mjs";

/** What an answer may contain. No style, no forms, no frames, no SVG, no scripts, no data-* attributes. */
export const SANITIZE_CONFIG = {
  ALLOWED_TAGS: [
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li", "strong", "em", "del", "s",
    "code", "pre", "blockquote", "table", "thead", "tbody", "tr", "th", "td", "a", "img", "sup", "span",
  ],
  ALLOWED_ATTR: ["href", "src", "alt", "title", "class", "align", "start", "colspan", "rowspan"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  KEEP_CONTENT: true,
  FORBID_TAGS: ["style", "script", "iframe", "form", "input", "button", "textarea", "select", "svg", "math", "link", "meta", "base", "object", "embed"],
  FORBID_ATTR: ["style", "srcset", "action", "formaction", "background", "ping"],
};

const CITE_HREF = /^#cite-[A-Za-z0-9-]+-\d{1,3}$/;

function origin() {
  return globalThis.location?.origin ?? "http://localhost";
}

/** Images only from this server, under /img/. */
export function isAllowedImage(src) {
  try {
    const u = new URL(src, origin() + "/");
    return (u.protocol === "http:" || u.protocol === "https:") && u.origin === origin() && u.pathname.startsWith("/img/");
  } catch {
    return false;
  }
}

/** Absolute http(s) link only. */
export function isAllowedLink(href) {
  try {
    const u = new URL(href);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

let hooked = false;
function installHooks() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    const tag = node.nodeName;
    // class: only the citation marker and a code block's language
    if (node.hasAttribute("class")) {
      const keep = node.getAttribute("class").split(/\s+/).filter((c) => (tag === "A" && c === "cite") || (tag === "CODE" && /^language-[\w-]+$/.test(c)));
      if (keep.length) node.setAttribute("class", keep.join(" "));
      else node.removeAttribute("class");
    }
    if (tag === "A") {
      const href = node.getAttribute("href") ?? "";
      if (node.getAttribute("class") === "cite" && CITE_HREF.test(href)) return; // in-page citation
      node.removeAttribute("class");
      if (href && isAllowedLink(href)) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      } else {
        node.removeAttribute("href");
      }
    }
    if (tag === "IMG") {
      const src = node.getAttribute("src") ?? "";
      if (!isAllowedImage(src)) node.remove();
      else node.setAttribute("loading", "lazy");
    }
  });
}

/** @param {string} html */
export function sanitizeHtml(html) {
  installHooks();
  return DOMPurify.sanitize(String(html ?? ""), SANITIZE_CONFIG);
}

/** `[n]` → a link to the answer's numbered source list. Not inside code (marked's inline lexer). */
function citationExtension(answerIdRef) {
  return {
    extensions: [
      {
        name: "cite",
        level: "inline",
        start(src) {
          const i = src.search(/\[\d{1,3}\](?!\()/);
          return i < 0 ? undefined : i;
        },
        tokenizer(src) {
          const m = /^\[(\d{1,3})\](?!\()/.exec(src);
          if (m) return { type: "cite", raw: m[0], n: Number(m[1]) };
          return undefined;
        },
        renderer(tok) {
          return `<sup><a class="cite" href="#cite-${answerIdRef.id}-${tok.n}">[${tok.n}]</a></sup>`;
        },
      },
    ],
  };
}

const answerIdRef = { id: "x" };
const marked = new Marked({ gfm: true, breaks: false, async: false });
marked.use(citationExtension(answerIdRef));

/**
 * @param {string} md
 * @param {{ answerId?: string }} [opts]
 * @returns {string} sanitized HTML
 */
export function renderMarkdown(md, opts = {}) {
  if (!md || !md.trim()) return "";
  answerIdRef.id = String(opts.answerId ?? "x").replace(/[^A-Za-z0-9-]/g, "");
  const html = /** @type {string} */ (marked.parse(md));
  return sanitizeHtml(html);
}

/**
 * Every `html:` binding of @wcstack/state goes through this policy, also in browsers without Trusted Types
 * (docs/csp.md §7, "Injecting your own policy"). So an answer is sanitized here even if some code forgot.
 */
export function installAnswerPolicy() {
  const slot = Symbol.for("wcstack.trustedTypes.policy");
  if (globalThis[slot]) return globalThis[slot];
  const createHTML = (s) => sanitizeHtml(s);
  const policy = globalThis.trustedTypes?.createPolicy
    ? globalThis.trustedTypes.createPolicy("midori-answer", { createHTML })
    : { createHTML };
  globalThis[slot] = policy;
  return policy;
}
