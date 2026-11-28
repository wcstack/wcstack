// @vitest-environment jsdom
// @vitest-environment-options { "url": "http://127.0.0.1:5840/" }
import { describe, it, expect } from "vitest";
import { renderMarkdown, sanitizeHtml, isAllowedImage, isAllowedLink, installAnswerPolicy } from "../../public/js/answer/markdown.js";
import { TOPICS } from "../../server/answers.js";

function dom(html) {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}

describe("renderMarkdown", () => {
  it("renders headings, lists, a table, links, inline code and code blocks", () => {
    const md = [
      "## 見出し",
      "",
      "- 一つ目",
      "- 二つ目",
      "",
      "1. 順番",
      "",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "[リンク](https://example.jp/x) と `code`",
      "",
      "```",
      "const x = 1;",
      "```",
    ].join("\n");
    const d = dom(renderMarkdown(md, { answerId: "t1" }));
    expect(d.querySelector("h2").textContent).toBe("見出し");
    expect(d.querySelectorAll("ul li")).toHaveLength(2);
    expect(d.querySelectorAll("ol li")).toHaveLength(1);
    expect(d.querySelectorAll("table td")).toHaveLength(2);
    const a = d.querySelector("a");
    expect(a.getAttribute("href")).toBe("https://example.jp/x");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(d.querySelector("p code").textContent).toBe("code");
    expect(d.querySelector("pre code").textContent).toBe("const x = 1;\n");
  });

  it("turns [n] into a citation link to the answer's source list, but not inside code", () => {
    const d = dom(renderMarkdown("出典あり[1]。 `[2]` と [3](https://example.jp)", { answerId: "abc-1" }));
    const cites = d.querySelectorAll("a.cite");
    expect(cites).toHaveLength(1);
    expect(cites[0].getAttribute("href")).toBe("#cite-abc-1-1");
    expect(cites[0].hasAttribute("target")).toBe(false);
    expect(d.querySelector("code").textContent).toBe("[2]");
  });

  it("renders an unfinished code block or table without throwing", () => {
    expect(dom(renderMarkdown("```js\nconst a =")).querySelector("pre code").textContent).toContain("const a =");
    expect(dom(renderMarkdown("| a | b |\n|---|---|\n| 1 |")).querySelector("table")).not.toBeNull();
  });
});

describe("sanitizing — every dangerous form from the API comes out inert", () => {
  const cases = {
    "img onerror": `<img src=x onerror="document.body.dataset.pwned='1'">`,
    "javascript: link": `<a href="javascript:alert(1)">x</a>`,
    script: `<script>document.body.dataset.pwned='1'</script>`,
    iframe: `<iframe src="https://evil.example/"></iframe>`,
    form: `<form action="https://evil.example/c" method="post"><input name="a"><button>送信</button></form>`,
    "svg onload": `<svg onload="alert(1)"><circle r="1"></circle></svg>`,
    "style attribute": `<p style="position:fixed;inset:0">x</p>`,
    "link stylesheet": `<link rel="stylesheet" href="https://evil.example/e.css">`,
    "data: link": `<a href="data:text/html,<script>alert(1)</script>">x</a>`,
    "style element": `<style>body{display:none}</style>`,
    "external image": `<img src="https://evil.example/track.png">`,
    "protocol-relative image": `<img src="//evil.example/t.png">`,
    "event handler on allowed tag": `<a href="https://ok.example" onclick="alert(1)">x</a>`,
    "srcset": `<img src="/img/map.png" srcset="https://evil.example/a.png 2x">`,
    "meta refresh": `<meta http-equiv="refresh" content="0;url=https://evil.example">`,
    "base": `<base href="https://evil.example/">`,
    "object/embed": `<object data="x.swf"></object><embed src="x.swf">`,
    "class that would restyle the page": `<p class="app-header banner">x</p>`,
  };
  for (const [name, html] of Object.entries(cases)) {
    it(name, () => {
      const d = dom(renderMarkdown(`前\n\n${html}\n\n後`));
      expect(d.querySelector("script, iframe, form, input, button, svg, link, style, meta, base, object, embed")).toBeNull();
      for (const el of d.querySelectorAll("*")) {
        for (const attr of el.attributes) {
          expect(attr.name.startsWith("on"), `${name}: ${attr.name}`).toBe(false);
          expect(attr.name).not.toBe("style");
          expect(attr.name).not.toBe("srcset");
          expect(attr.name).not.toBe("action");
        }
      }
      for (const a of d.querySelectorAll("a[href]")) expect(isAllowedLink(a.getAttribute("href")) || a.classList.contains("cite")).toBe(true);
      for (const img of d.querySelectorAll("img")) expect(isAllowedImage(img.getAttribute("src"))).toBe(true);
      for (const el of d.querySelectorAll("[class]")) expect(["cite"].includes(el.className) || el.className.startsWith("language-")).toBe(true);
    });
  }

  it("keeps the allowed image from this server", () => {
    const d = dom(renderMarkdown(`<img src="/img/map.png" alt="地図">`));
    expect(d.querySelector("img").getAttribute("src")).toBe("/img/map.png");
  });

  it("the question quoted back as typed stays text", () => {
    const q = `<img src=x onerror=alert(1)> {{ question }} <!--@@: question--> <b>太字</b>`;
    const t = TOPICS.find((x) => x.key === "jumin").text.replaceAll("{{Q}}", q);
    const d = dom(renderMarkdown(t));
    expect(d.querySelector("blockquote").textContent).toContain("{{ question }}");
    expect(d.querySelector("img")).toBeNull();
  });

  it("the two knowledge-base articles with raw HTML are inert", () => {
    for (const key of ["sodai", "library"]) {
      const d = dom(renderMarkdown(TOPICS.find((x) => x.key === key).text));
      expect(d.querySelector("script, iframe, form, svg, link, style")).toBeNull();
      expect([...d.querySelectorAll("*")].some((el) => [...el.attributes].some((a) => a.name.startsWith("on") || a.name === "style"))).toBe(false);
      expect([...d.querySelectorAll("a[href]")].every((a) => /^(https?:|#cite-)/.test(a.getAttribute("href")))).toBe(true);
    }
  });

  it("sanitizeHtml is idempotent (the policy runs it again on the page)", () => {
    const once = renderMarkdown(TOPICS[0].text, { answerId: "x" });
    expect(sanitizeHtml(once)).toBe(once);
  });

  it("installs a policy in the slot @wcstack/state reads", () => {
    const policy = installAnswerPolicy();
    expect(globalThis[Symbol.for("wcstack.trustedTypes.policy")]).toBe(policy);
    expect(String(policy.createHTML(`<img src=x onerror=alert(1)>ok`))).not.toContain("onerror");
  });
});
