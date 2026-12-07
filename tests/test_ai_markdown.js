const assert = require("assert");
const mdMod = require("../docs/shell/ai/markdown.js");

const root = new URL("https://hbeu.test/ctf/");

// 1. XSS、外链图片与危险协议拦截
const out = mdMod.renderMarkdown(
  '<script>alert(1)</script><img src=x onerror=alert(1)>\n\n' +
  '![tracker](https://evil.test/pixel.png)\n\n' +
  '[xss](javascript:alert(1)) [data](data:text/html,hi)\n\n' +
  '[ext](https://example.com/doc) [int](hc-web/sql/)',
  root
);
assert(!out.includes("<script>"));
assert(!out.includes("<img"));
assert(out.includes("已拦截外部图片: tracker"));
assert(!out.includes("javascript:"));
assert(!out.includes("data:text/html"));
assert(out.includes('rel="noopener noreferrer nofollow"'));
assert(out.includes('href="https://hbeu.test/ctf/hc-web/sql/"'));

// 2. 表格与代码块折叠
const tbl = mdMod.renderMarkdown("| A | B |\n| --- | ---: |\n| 1 | 2 |", root);
assert(tbl.includes("<table>") && tbl.includes('style="text-align:right"'));

const longCode = "```python\n" + Array.from({ length: 22 }, (_, i) => `x=${i}`).join("\n") + "\n```";
const codeHtml = mdMod.renderMarkdown(longCode, root);
assert(codeHtml.includes("is-collapsed") && codeHtml.includes("展开全部（22 行）"));

// 3. Think 标签分离与渲染
const assistant = mdMod.renderAssistantHtml("<think>推理中</think>最终结论", "", { thinking: false }, root);
assert(assistant.includes("hc-ai-think") && assistant.includes("推理中") && assistant.includes("最终结论"));

console.log("AI_MARKDOWN_TESTS_OK");
