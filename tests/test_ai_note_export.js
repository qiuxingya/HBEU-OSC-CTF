const assert = require("assert");
const noteMod = require("../docs/shell/ai/note-export.js");

const history = [
  { role: "user", content: "SQL 注入万能密码怎么构造？" },
  { role: "assistant", content: "可以用 `' OR 1=1-- ` 测试。" }
];

// 1. 降级笔记生成
const md = noteMod.buildFallbackNoteMarkdown(history, "SQL 注入入门", "离线整理", {
  directHistory: [{ role: "user", content: "补充问题" }, { role: "assistant", content: "补充回答" }],
  refsAndSkills: [{ title: "SQLi", url: "https://example.com/sqli/" }]
});
assert(md.includes("SQL 注入入门 · 学习笔记"));
assert(md.includes("关联直答补充问答"));
assert(md.includes("https://example.com/sqli/"));

// 2. AI 笔记请求消息构建
const msgs = noteMod.buildNoteRequestMessages(history, "SQL 注入入门", [], {});
assert.strictEqual(msgs.length, 2);
assert.strictEqual(msgs[0].role, "system");
assert(msgs[1].content.includes("SQL 注入万能密码"));

// 3. 打印 HTML XSS 转义与 Loading 页面
const loadingHtml = noteMod.buildNoteLoadingHtml('<script>1</script>');
assert(!loadingHtml.includes("<script>1</script>"));

const printHtml = noteMod.buildNotePrintHtml({
  pageTitle: '<img src=x onerror=alert(1)>',
  markdown: '![evil](https://evil.test/x.png)\n\n测试正文 </script>',
  roundCount: 1,
  siteRoot: new URL("https://hbeu.test/")
});
assert(!printHtml.includes("<img src=x"));
assert(printHtml.includes("\\u003c/script>"));
assert(!printHtml.includes("setTimeout(window.print"));

console.log("AI_NOTE_EXPORT_TESTS_OK");
