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

// 执行小窗原有的显示、抽屉、输入和快捷键逻辑；不依赖布局引擎或真实计时。
const controls = new vm.Script([
  section("function syncDrawerFocus(", "function startNewSession("),
  section("function openSettings(", "function appendMessageDom("),
  section("var viewport = window.visualViewport;", 'window.addEventListener("resize",'),
  section("var closeTimer = 0;", "wideBtnEl.onclick ="),
  section('inputEl.addEventListener("keydown",', 'msgsEl.addEventListener("click",'),
  section('document.addEventListener("keydown",', "var pendingOrPkce =")
].join("\n"));

function setup(viewport) {
  const noop = () => {};
  const timers = new Map(), draft = { draft: "", history: [] };
  let timerId = 0, submissions = 0;
  const document = { addEventListener(type, fn) { this[type] = fn; } };
  function element() {
    const classes = new Set();
    return {
      hidden: true, style: {},
      classList: {
        add: name => classes.add(name), remove: name => classes.delete(name),
        contains: name => classes.has(name),
        toggle(name, on) { if (on) classes.add(name); else classes.delete(name); }
      },
      focus() { document.activeElement = this; },
      addEventListener: document.addEventListener,
      setAttribute(name, value) { this[name] = value; }
    };
  }
  document.documentElement = element();
  const btn = element(), inputEl = element(), panel = element(), foot = element();
  panel.style = {
    setProperty(key, value) { this[key] = value; },
    removeProperty(key) { delete this[key]; }
  };
  const settingsEl = element(), histDrawerEl = element(), setBtnEl = element(), histBtnEl = element();
  const buttons = { "#hcAiClose": element(), "#hcAiBack": element(), "#hcAiHistBack": element() };
  panel.querySelector = settingsEl.querySelector = histDrawerEl.querySelector = id => buttons[id];
  panel.contains = target => [inputEl, setBtnEl, histBtnEl, ...Object.values(buttons)].includes(target);
  inputEl.closest = () => foot;
  const ctx = vm.createContext({
    btn, inputEl, panel, settingsEl, histDrawerEl, setBtnEl, histBtnEl, document,
    window: { requestAnimationFrame: noop, visualViewport: viewport, innerHeight: 844, innerWidth: 390 },
    cfg: {}, baseEl: {}, modelEl: {}, msgsEl: {},
    settingsOpen: false, histDrawerOpen: false, suppressBtnClick: false, selBar: { hidden: true },
    histCloseTimer: 0, settingsCloseTimer: 0, prefersReducedMotion: () => true,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    curSession: () => draft, submitComposer() { submissions++; },
    syncModePill: noop, applyPanelLayout: noop, syncHeaderState: noop, renderHistory: noop,
    syncKeyInputPlaceholder: noop, renderPresets: noop, renderWhitelistTags: noop,
    syncStoreModeUI: noop, syncTierModeUI: noop, renderHistoryDrawer: noop, pulseAnim: noop
  });
  controls.runInContext(ctx);
  function key(key, opts = {}) {
    const e = { key, target: document.activeElement, preventDefault() { this.defaultPrevented = true; }, ...opts };
    if (e.target === inputEl) inputEl.keydown(e);
    document.keydown(e);
    return e.defaultPrevented;
  }
  function finishClose() {
    for (const [id, fn] of timers) { timers.delete(id); fn(); }
  }
  return { ctx, key, finishClose, foot, buttons, draft, submitted: () => submissions };
}

test("输入法确认与换行不发送；收起、重新打开及关闭动画中重开均保留草稿和焦点", () => {
  const { ctx, key, finishClose, buttons, draft, submitted } = setup();
  const { btn, inputEl, panel, document } = ctx;
  key("/", { ctrlKey: true });
  assert.equal(document.activeElement, inputEl);
  inputEl.value = "尚未发送的草稿";
  inputEl.input();
  for (const opts of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) key("Enter", opts);
  assert.equal(submitted(), 0);
  key("Escape", { isComposing: true });
  key("Escape", { target: {} });
  key("Escape", { defaultPrevented: true });
  assert.equal(panel.inert, false);
  assert.equal(key("Escape"), true);
  assert.equal(document.activeElement, btn);
  assert.equal(btn["aria-expanded"], "false");
  assert.equal(panel.inert, true);
  finishClose();
  assert.equal(panel.hidden, true);
  btn.onclick();
  buttons["#hcAiClose"].onclick();
  key("/", { metaKey: true });
  finishClose();
  assert.equal(panel.hidden, false);
  assert.equal(panel.inert, false);
  assert.equal(btn["aria-expanded"], "true");
  assert.equal(document.activeElement, inputEl);
  assert.equal(draft.draft, "尚未发送的草稿");
  assert.equal(inputEl.value, draft.draft);
  key("Enter");
  assert.equal(submitted(), 1);
});

test("设置和历史抽屉重新打开后焦点落在返回键，Esc 只退一层", () => {
  const { ctx, key, finishClose, foot, buttons } = setup();
  const { btn, msgsEl, panel, document } = ctx;
  btn.onclick();
  for (const [open, trigger, back] of [
    [ctx.openSettings, ctx.setBtnEl, buttons["#hcAiBack"]],
    [ctx.openHistoryDrawer, ctx.histBtnEl, buttons["#hcAiHistBack"]]
  ]) {
    open(true);
    assert.equal(document.activeElement, back);
    assert.equal(msgsEl.inert, true);
    assert.equal(foot.inert, true);
    assert.equal(trigger["aria-expanded"], "true");
    key("/", { ctrlKey: true });
    finishClose();
    assert.equal(document.activeElement, btn);
    btn.onclick();
    assert.equal(document.activeElement, back);
    assert.equal(key("Escape"), true);
    assert.equal(document.activeElement, trigger);
    assert.equal(trigger["aria-expanded"], "false");
    assert.equal(panel.inert, false);
    assert.equal(msgsEl.inert, false);
    assert.equal(foot.inert, false);
  }
});

test("手机键盘升降与视口滚动重新计算可见高度，捏合缩放不强制改位置", () => {
  const viewport = {
    height: 484, offsetTop: 0, scale: 1,
    addEventListener(name, fn) { this[name] = fn; }
  };
  const { ctx } = setup(viewport);
  const { style } = ctx.panel;
  ctx.btn.onclick();
  assert.equal(style["--hc-ai-vv-bottom"], "372px");
  assert.equal(style["--hc-ai-vv-max"], "460px");
  viewport.offsetTop = 40;
  viewport.scroll();
  assert.equal(style["--hc-ai-vv-bottom"], "332px");
  viewport.scale = 1.2;
  viewport.resize();
  assert.equal(style["--hc-ai-vv-bottom"], undefined);
  assert.equal(style["--hc-ai-vv-max"], undefined);
  viewport.scale = 1;
  viewport.resize();
  assert.equal(style["--hc-ai-vv-max"], "460px");
  viewport.height = 844;
  viewport.offsetTop = 0;
  viewport.resize();
  assert.equal(style["--hc-ai-vv-bottom"], undefined);
  assert.equal(style["--hc-ai-vv-max"], undefined);
});
