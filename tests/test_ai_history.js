const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const widget = readFileSync(join(__dirname, "../docs/shell/ai-widget.js"), "utf8");
const start = widget.indexOf("function filterHistory(");
const end = widget.indexOf("function renderHistoryDrawer(", start);
assert(start >= 0 && end > start);
const source = new vm.Script(widget.slice(start, end));

function setup() {
  const calls = [];
  const ctx = vm.createContext({
    histSearchEl: { focus() { calls.push("search"); } },
    histListEl: { querySelector: () => ({
      click() { calls.push("open"); },
      focus() { calls.push("focus"); }
    }) },
    histClearEl: { click() { this.onclick(); } },
    renderHistoryDrawer() { calls.push("render"); }
  });
  source.runInContext(ctx);
  function key(key, extra) {
    ctx.histSearchEl.onkeydown({ key, preventDefault() {}, ...extra });
  }
  return { ctx, calls, key };
}

test("历史搜索：中英文标题、提问和回复，保留原顺序，不检索推理或附加字段", () => {
  const { ctx } = setup();
  const sessions = [
    { title: "读书计划", messages: [{ role: "user", content: "安排周末" }] },
    { title: "课程笔记", messages: [
      { role: "user", content: "读书清单" },
      { role: "assistant", content: "Chapter [1]", reasoning: "内部备注" }
    ] }
  ];
  const original = JSON.stringify(sessions);
  assert.deepEqual(ctx.filterHistory(sessions, "  读书 "), sessions);
  assert.deepEqual(ctx.filterHistory(sessions, "CHapTER [1]"), [sessions[1]]);
  assert.deepEqual(ctx.filterHistory(sessions, "周末"), [sessions[0]]);
  assert.deepEqual(ctx.filterHistory(sessions, "内部备注"), []);
  assert.deepEqual(ctx.filterHistory(sessions, "   "), sessions);
  assert.equal(JSON.stringify(sessions), original);
});

test("中文输入确认不打开会话；下键定位、回车打开、Esc 先清空再交给抽屉处理", () => {
  const { ctx, calls, key } = setup();
  ctx.histSearchEl.value = "读书";
  key("Enter", { isComposing: true });
  key("Enter", { keyCode: 229 });
  key("Escape", { isComposing: true });
  assert.deepEqual(calls, []);
  key("ArrowDown");
  key("Enter");
  key("Escape");
  key("Escape");
  assert.deepEqual(calls, ["focus", "open", "render", "search"]);
  assert.equal(ctx.histSearchEl.value, "");
});
