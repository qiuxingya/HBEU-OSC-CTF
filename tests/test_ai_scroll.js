const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const widget = readFileSync(join(__dirname, "../docs/shell/ai-widget.js"), "utf8");
function section(start, end) {
  const from = widget.indexOf(start);
  const to = widget.indexOf(end, from);
  assert(from !== -1 && to > from, "无法定位：" + start);
  return widget.slice(from, to);
}

function setup() {
  let top = 0;
  const msgsEl = {
    scrollHeight: 900, clientHeight: 300,
    set scrollTop(value) { top = Math.min(value, this.scrollHeight - this.clientHeight); },
    get scrollTop() { return top; },
    addEventListener(type, fn) { this[type] = fn; },
    focus(opts) { this.focused = opts.preventScroll; }
  };
  const latestEl = { hidden: true }, sess = {};
  const ctx = vm.createContext({
    msgsEl, latestEl, renderHistory(preserve) { sess.preserve = preserve; },
    window: { ResizeObserver: class {
      constructor(fn) { this.fn = fn; }
      observe(el) { el.resize = this.fn; }
    } }
  });
  vm.runInContext(
    section("function renderAfterStream(", "function syncDrawerFocus(") +
    section("function isNearBottom(", "function renderHistory("), ctx
  );
  return { msgsEl, latestEl, sess, refresh: () => ctx.renderAfterStream(sess) };
}

test("上滑一行后停止或完成时保留阅读位置，回到最新恢复跟随和键盘焦点", () => {
  const { msgsEl, latestEl, sess, refresh } = setup();
  msgsEl.scrollTop = 560;
  msgsEl.scroll();
  assert.equal(latestEl.hidden, false);
  msgsEl.scrollHeight += 400;
  refresh();
  assert.equal(sess.scrollTop, 560);
  assert.equal(sess.preserve, true);
  latestEl.onclick();
  assert.equal(msgsEl.scrollTop, 1000);
  assert.equal(msgsEl.focused, true);
  assert.equal(latestEl.hidden, true);
  msgsEl.scrollTop = 994;
  refresh();
  assert.equal(sess.preserve, false);
  assert.equal(sess.scrollTop, null);
});

test("软键盘缩小消息区时只跟随原本贴底的对话", () => {
  const { msgsEl, latestEl } = setup();
  msgsEl.scrollTop = 600;
  msgsEl.scroll();
  msgsEl.clientHeight = 200;
  msgsEl.resize();
  assert.equal(msgsEl.scrollTop, 700);
  msgsEl.scrollTop = 360;
  msgsEl.scroll();
  msgsEl.clientHeight = 160;
  msgsEl.resize();
  assert.equal(msgsEl.scrollTop, 360);
  assert.equal(latestEl.hidden, false);
});
