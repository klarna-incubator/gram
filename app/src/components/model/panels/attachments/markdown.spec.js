import { renderMarkdown, separateHtmlBlocks } from "./markdown";

const render = (md) => {
  const el = document.createElement("div");
  el.innerHTML = renderMarkdown(md);
  return el;
};

describe("renderMarkdown", () => {
  it("renders common markdown", () => {
    const el = render(
      "# Title\n\nSome *emphasis* and **strong** text.\n\n- one\n- two\n\n```\ncode\n```\n\n> quote\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"
    );
    expect(el.querySelector("h1").textContent).toBe("Title");
    expect(el.querySelector("em").textContent).toBe("emphasis");
    expect(el.querySelector("strong").textContent).toBe("strong");
    expect(el.querySelectorAll("li")).toHaveLength(2);
    expect(el.querySelector("pre code").textContent).toContain("code");
    expect(el.querySelector("blockquote")).not.toBeNull();
    expect(el.querySelector("table td").textContent).toBe("1");
  });

  it("handles empty and missing input", () => {
    expect(render("").textContent).toBe("");
    expect(render(undefined).textContent).toBe("");
  });

  it("removes scripts and event handlers", () => {
    const el = render(
      '<script>window.pwned = 1</script>\n\n<p onclick="window.pwned=2" onmouseover="x()">hi</p>\n\n<a href="https://example.com" onclick="x()">link</a>'
    );
    expect(el.querySelector("script")).toBeNull();
    expect(el.innerHTML).not.toMatch(/onclick|onmouseover|pwned/);
    expect(el.querySelector("p").textContent).toBe("hi");
  });

  it("blocks javascript:, data: and other non-http(s) link schemes", () => {
    const el = render(
      "[a](javascript:alert(1)) [b](data:text/html;base64,PHNjcmlwdD4=) [c](vbscript:x) [d](file:///etc/passwd) [e](https://ok.example) [f](mailto:a@b.c)"
    );
    const hrefs = Array.from(el.querySelectorAll("a")).map((a) =>
      a.getAttribute("href")
    );
    expect(hrefs).toContain("https://ok.example");
    expect(hrefs).toContain("mailto:a@b.c");
    expect(
      hrefs.filter((h) => /^(javascript|data|vbscript|file):/i.test(h ?? ""))
    ).toEqual([]);
  });

  it("removes images so the browser makes no requests to attacker-chosen URLs", () => {
    const el = render(
      '![x](https://evil.example/track.png)\n\n<img src="https://evil.example/a.png" onerror="x()">\n\n<picture><source srcset="https://evil.example/b.png"></picture>'
    );
    expect(el.querySelector("img, picture, source")).toBeNull();
    expect(el.innerHTML).not.toContain("evil.example");
  });

  it("removes styles, frames, forms, svg and embedded objects", () => {
    const el = render(
      '<style>body{display:none}</style><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="x"><button>go</button></form><svg onload="x()"><circle/></svg><object data="x"></object><embed src="x"><p style="position:fixed">styled</p>'
    );
    for (const tag of [
      "style",
      "iframe",
      "form",
      "input",
      "button",
      "svg",
      "object",
      "embed",
    ]) {
      expect(el.querySelector(tag)).toBeNull();
    }
    expect(el.querySelector("p").getAttribute("style")).toBeNull();
    expect(el.innerHTML).not.toContain("evil.example");
  });

  it("opens links in a new tab without opener or referrer", () => {
    const el = render("[site](https://example.com)");
    const a = el.querySelector("a");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toMatch(/noopener/);
    expect(a.getAttribute("rel")).toMatch(/noreferrer/);
  });

  it("does not let other DOMPurify users inherit the link hook", async () => {
    const { default: DOMPurify } = await import("dompurify");
    const out = DOMPurify.sanitize('<a href="https://example.com">x</a>');
    expect(out).not.toMatch(/noopener/);
  });
});

describe("markdown inside HTML containers", () => {
  const sample = [
    "<table><tr><td>",
    "**Monthly Migration to SOS** **Change owner:** [Anni](mailto:anni@example.com) Ticket: [NPA-1127](https://example.com/browse/NPA-1127)",
    "Wikipage: [Monthly\\_Migration](https://example.com/wiki/Monthly_Migration)",
    "</td></tr></table>",
  ].join("\n");

  it("renders bold and links inside table cells instead of showing the markers", () => {
    const el = render(sample);
    expect(el.querySelector("td strong").textContent).toContain(
      "Monthly Migration to SOS"
    );
    expect(el.textContent).not.toContain("**");
    const hrefs = Array.from(el.querySelectorAll("td a")).map((a) =>
      a.getAttribute("href")
    );
    expect(hrefs).toContain("https://example.com/browse/NPA-1127");
    expect(hrefs).toContain("mailto:anni@example.com");
  });

  it("renders markdown inside a div and keeps escaped characters out of the text", () => {
    const el = render(
      "<div>\n**NPA-1127 \\- Pre-read**\n\n1. **Scope of the Change**\n</div>"
    );
    expect(el.querySelector("div strong").textContent).toBe(
      "NPA-1127 - Pre-read"
    );
    expect(el.textContent).not.toContain("\\-");
    expect(el.querySelector("ol li strong").textContent).toBe(
      "Scope of the Change"
    );
  });

  it("keeps the table structure", () => {
    const el = render(
      "<table>\n<tr>\n<th>\n**A**\n</th>\n<th>\nB\n</th>\n</tr>\n<tr>\n<td>\n[x](https://example.com)\n</td>\n<td>\n2\n</td>\n</tr>\n</table>"
    );
    expect(el.querySelectorAll("table tr")).toHaveLength(2);
    expect(el.querySelectorAll("th")).toHaveLength(2);
    expect(el.querySelectorAll("td")).toHaveLength(2);
  });

  it("still sanitizes content inside HTML containers", () => {
    const el = render(
      "<div>\n<script>window.pwned=1</script>\n[bad](javascript:alert(1)) ![i](https://evil.example/a.png)\n</div>"
    );
    expect(el.querySelector("script, img")).toBeNull();
    expect(el.innerHTML).not.toMatch(/javascript:|evil\.example|pwned/);
  });

  it("leaves fenced code and inline code that mention tags untouched", () => {
    const fenced = "```html\n<div>\n<td>**not bold**</td>\n</div>\n```";
    expect(separateHtmlBlocks(fenced)).toBe(fenced);
    const inline = "Use `<div>` and `<td>` sparingly.";
    expect(separateHtmlBlocks(inline)).toBe(inline);
    const el = render(fenced);
    expect(el.querySelector("pre code").textContent).toContain(
      "<td>**not bold**</td>"
    );
  });

  it("does not change documents without HTML containers", () => {
    const md = "# Title\n\nplain *markdown*\n\n- a\n- b";
    expect(separateHtmlBlocks(md)).toBe(md);
  });
});
