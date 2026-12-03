import DOMPurify from "dompurify";
import { marked } from "marked";

// A dedicated DOMPurify instance, so the link hook below does not leak into
// other users of the shared default instance.
const purify = DOMPurify(window);

// Document content is untrusted. Only plain, passive HTML survives: no images
// (they would make the browser request attacker-chosen URLs), no styles,
// forms, frames or scripts, and only http(s) and mailto links.
const PURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: [
    "img",
    "picture",
    "source",
    "style",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "iframe",
    "object",
    "embed",
    "svg",
    "math",
    "link",
    "meta",
    "base",
  ],
  FORBID_ATTR: ["style", "srcset", "src", "action", "formaction"],
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
};

purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && node.hasAttribute("href")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer nofollow");
  }
});

// Container tags that documents converted from Confluence, Google Docs and
// similar tools often wrap their Markdown in.
const BLOCK_TAGS =
  "table|thead|tbody|tfoot|caption|tr|td|th|div|section|article|details|summary|center";
const BLOCK_TAG = new RegExp(`</?(?:${BLOCK_TAGS})(?:\\s[^>]*)?>`, "gi");
const STARTS_WITH_BLOCK_TAG = new RegExp(
  `^ {0,3}</?(?:${BLOCK_TAGS})(?:[\\s>/])`,
  "i"
);

/**
 * CommonMark does not parse Markdown inside an HTML block (up to the next
 * blank line), so `**bold**` and `[links](...)` inside a `<td>` or `<div>`
 * would show up as literal text. Put those container tags on their own,
 * blank-line-separated lines so the content between them is parsed as
 * Markdown. Only lines that start with such a tag are touched, and fenced code
 * is left alone. The result is still sanitized after rendering.
 */
export function separateHtmlBlocks(markdown) {
  let fence = null;
  return markdown
    .split("\n")
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (marker) {
        if (!fence) fence = marker[1][0];
        else if (marker[1][0] === fence) fence = null;
        return line;
      }
      if (fence || !STARTS_WITH_BLOCK_TAG.test(line)) return line;
      return line.replace(BLOCK_TAG, (tag) => `\n\n${tag}\n\n`);
    })
    .join("\n");
}

/**
 * Render untrusted Markdown to sanitized HTML for read-only viewing.
 */
export function renderMarkdown(text) {
  const html = marked.parse(separateHtmlBlocks(text ?? ""), {
    async: false,
    gfm: true,
  });
  return purify.sanitize(html, PURIFY_CONFIG);
}
