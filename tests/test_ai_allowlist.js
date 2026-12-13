const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const cfgMod = require("../docs/shell/ai/config.js");

const src = readFileSync(require.resolve("../docs/shell/ai-widget.js"), "utf8");
const start = src.indexOf("var wlStatusEl =");
const end = src.indexOf("function renderPresets(reset)", start);
assert(start > 0 && end > start);

// 只替换视图和存储边界。使用保留测试域名，不发网络请求。
function setup() {
  const cfg = { customHosts: [], baseUrl: "https://one.test/v1", model: "saved" };
  const input = {
    value: "", addEventListener(k, fn) { this[k] = fn; },
    setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
    focus() { this.focused = true; }
  };
  const tags = {
    querySelectorAll() {
      this.buttons = cfg.customHosts.map(wlHost => ({ dataset: { wlHost } }));
      return this.buttons;
    }
  };
  const status = {}, empty = {}, add = {};
  const store = { writes: 0, blocked: false, hosts: [] };
  const context = vm.createContext({
    cfgMod, cfg, wlInputEl: input, wlTagsEl: tags, wlAddEl: add,
    panel: { querySelector: id => id === "#hcAiWhitelistStatus" ? status : empty },
    baseEl: { value: "https://draft.test/v1" }, extractHost: cfgMod.extractHost,
    connectionChanged() {}, esc: value => value,
    saveCfg(next) {
      store.writes++;
      assert.equal(next.model, "saved");
      assert.equal(next.baseUrl, "https://one.test/v1");
      if (store.blocked) return false;
      store.hosts = next.customHosts.slice();
      return true;
    }
  });
  vm.runInContext(src.slice(start, end), context);
  context.renderWhitelistTags();
  return { cfg, input, tags, status, empty, add, store };
}

test("白名单：只保留明确的域名并按精确主机匹配，重复添加不写存储", () => {
  const { cfg, input, tags, status, empty, add, store } = setup();
  assert.equal(empty.hidden, false);
  input.value = " https://ONE.test:8443/v1 ";
  add.onclick();
  assert.deepEqual(cfg.customHosts, ["one.test"]);
  assert.equal(store.writes, 1);
  assert.equal(tags.hidden, false);
  assert.equal(empty.hidden, true);
  assert.equal(cfgMod.isAllowedHost("sub.one.test", cfg.customHosts), false);
  assert.equal(input.value, "");
  input.value = "one.test";
  add.onclick();
  assert.equal(store.writes, 1);
  assert.match(status.textContent, /无需重复/);
});

test("白名单：输入法选字和长按不提交；错误可修正，文字不会重复回显", () => {
  const { cfg, input, status, store } = setup();
  const enter = opts => input.keydown({ key: "Enter", preventDefault() {}, ...opts });
  input.value = "one.test";
  for (const opts of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) enter(opts);
  for (const raw of ["", "bad name", "*.one.test", "http://one.test", "https://one.test/v1?field=example"]) {
    input.value = raw;
    enter();
    assert.equal(input["aria-invalid"], "true");
    assert(!status.textContent.includes("field=example"));
    input.input();
    assert.equal(input["aria-invalid"], undefined);
  }
  assert.equal(store.writes, 0);
  input.value = "one.test";
  enter();
  assert.equal(store.writes, 1);
  assert.deepEqual(cfg.customHosts, ["one.test"]);
});

test("白名单：存储失败时增删均不生效，输入和原列表保留，允许原操作重试", () => {
  const { cfg, input, tags, status, empty, add, store } = setup();
  store.blocked = true;
  input.value = "one.test";
  add.onclick();
  assert.match(status.textContent, /名单未变/);
  assert.equal(input.value, "one.test");
  assert.deepEqual(cfg.customHosts, []);
  assert.deepEqual(store.hosts, []);
  store.blocked = false;
  add.onclick();
  store.blocked = true;
  tags.buttons[0].onclick();
  assert.match(status.textContent, /名单未变/);
  assert.deepEqual(cfg.customHosts, ["one.test"]);
  assert.deepEqual(store.hosts, ["one.test"]);
  store.blocked = false;
  tags.buttons[0].onclick();
  assert.deepEqual(cfg.customHosts, []);
  assert.deepEqual(store.hosts, []);
  assert.equal(empty.hidden, false);
  assert(input.focused);
  assert.match(status.textContent, /需重新配置/);
});
