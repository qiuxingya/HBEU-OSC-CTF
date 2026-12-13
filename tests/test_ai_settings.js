const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const net = require("../docs/shell/ai/network.js");

const src = fs.readFileSync(require.resolve("../docs/shell/ai-widget.js"), "utf8");
function section(from, to) {
  const start = src.indexOf(from), end = src.indexOf(to, start);
  assert(start >= 0 && end > start, from);
  return src.slice(start, end);
}

function setup() {
  const field = value => ({
    value, addEventListener(type, fn) { this[type] = fn; },
    setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
    focus() { this.focused = true; }
  });
  const btn = field(""), undo = field(""), save = field(""), requests = [];
  const controls = { "#hcAiTest": btn, "#hcAiUndo": undo, "#hcAiSave": save };
  const ctx = vm.createContext({
    panel: { querySelector: id => controls[id] }, cfg: { storageMode: "memory", preset: "deepseek", model: "demo", baseUrl: "https://api.deepseek.com/v1" },
    keyEl: field(""), modelEl: field("demo"), baseEl: field("https://api.deepseek.com/v1"), statusEl: {},
    validateEndpoint: net.validateEndpoint, resolveAuthHeader: net.resolveAuthHeader,
    runtimeApiKey: "", runtimeApiKeyHost: "", AbortController, setTimeout, clearTimeout,
    settingsOpen: true, isPresetNeedKey: cfg => cfg.preset !== "ollama",
    connTextEl: {}, connBadgeEl: { classList: { toggle() {} } },
    saveCfg: () => true, saveSessionKey: () => true, saveLocalKey() {},
    syncKeyInputPlaceholder() { ctx.keyEl.value = ""; },
    renderPresets(reset) {
      if (reset) {
        ctx.draftPreset = ctx.cfg.preset;
        ctx.draftStorage = ctx.cfg.storageMode;
        ctx.resetConnectionFeedback();
      }
    },
    syncStoreModeUI() {}, syncHeaderState() { ctx.syncConnectionBadge(); }, renderHistory() {},
    netMod: {
      requestChatCompletion({ signal }) {
        return new Promise(resolve => requests.push({ signal, resolve }));
      },
      readChatCompletion() {}
    }
  });
  vm.runInContext(section("var draftPreset =", "function updateGetKeyLink(") +
    section('panel.querySelector("#hcAiSave").onclick', "function buildSelectionContextPayload("), ctx);
  return { ctx, btn, requests, save, undo };
}

test("设置：无效地址、空模型、缺少云端密钥定位到对应字段，不发请求", async () => {
  const { ctx, btn, requests } = setup();
  const { baseEl, modelEl, keyEl } = ctx;
  for (const el of [baseEl, modelEl, keyEl]) {
    const previous = el.value;
    el.value = " ";
    await btn.onclick();
    assert(el.focused);
    assert.equal(el["aria-invalid"], "true");
    el.value = previous;
    el.input();
    assert.equal(el["aria-invalid"], undefined);
  }
  assert.equal(requests.length, 0);
});

test("设置：测试连接防连点，修改中止旧请求，迟到的成功不覆盖新状态", async () => {
  const { ctx, btn, requests } = setup();
  ctx.keyEl.value = "synthetic-only";
  const pending = btn.onclick();
  await btn.onclick();
  assert.equal(requests.length, 1);
  ctx.modelEl.value = "new-model";
  ctx.modelEl.input();
  assert(requests[0].signal.aborted);
  assert.match(ctx.statusEl.textContent, /保存设置/);
  const next = btn.onclick();
  requests[0].resolve({});
  await pending;
  assert.equal(btn["aria-disabled"], "true");
  requests[1].resolve({});
  await next;
  assert.equal(btn["aria-disabled"], undefined);
  assert.match(ctx.statusEl.textContent, /测试不会保存/);
  assert.equal(ctx.cfg.model, "demo");
});

test("连接：测试不等于保存；撤销不写存储、不改变旧密钥与已自动保存的开关", async () => {
  const { ctx, btn, undo, save, requests } = setup();
  ctx.cfg.usePageCtx = true;
  ctx.runtimeApiKey = "synthetic-old";
  ctx.runtimeApiKeyHost = "api.deepseek.com";
  ctx.saveCfg = ctx.saveSessionKey = () => assert.fail("撤销不应写入存储");
  ctx.modelEl.value = "draft-model";
  ctx.keyEl.value = "synthetic-new";
  ctx.draftStorage = "session";
  ctx.keyEl.input();
  assert.equal(undo.disabled, false);
  assert.equal(ctx.connTextEl.textContent, "未保存");
  const pending = btn.onclick();
  requests[0].resolve({});
  await pending;
  assert.equal(ctx.connTextEl.textContent, "已测试·待保存");
  undo.onclick();
  assert.equal(ctx.modelEl.value, "demo");
  assert.equal(ctx.keyEl.value, "");
  assert.equal(ctx.draftStorage, "memory");
  assert.equal(ctx.runtimeApiKey, "synthetic-old");
  assert.equal(ctx.cfg.usePageCtx, true);
  assert.equal(ctx.connTextEl.textContent, "已配置");
  assert(undo.disabled && save.focused);
});

test("连接：配置或会话写入失败不丢草稿，重试成功后才更新连接", () => {
  for (const failed of ["config", "session"]) {
    const { ctx, save, undo } = setup();
    ctx.runtimeApiKey = "synthetic-old";
    ctx.runtimeApiKeyHost = "api.deepseek.com";
    ctx.modelEl.value = "new-model";
    ctx.keyEl.value = "synthetic-new";
    ctx.draftStorage = "session";
    const writes = [];
    ctx.saveCfg = candidate => {
      assert(!JSON.stringify(candidate).includes("synthetic-"));
      writes.push(candidate.model);
      return failed !== "config";
    };
    ctx.saveSessionKey = () => {
      assert.equal(failed, "session");
      return false;
    };
    save.onclick();
    assert.equal(ctx.cfg.model, "demo");
    assert.equal(ctx.cfg.storageMode, "memory");
    assert.equal(ctx.runtimeApiKey, "synthetic-old");
    assert.equal(ctx.keyEl.value, "synthetic-new");
    assert.equal(ctx.modelEl.value, "new-model");
    assert.equal(ctx.connTextEl.textContent, "保存失败");
    assert.equal(undo.disabled, false);
    assert.deepEqual(writes, failed === "config" ? ["new-model"] : ["new-model", "demo"]);
    ctx.saveCfg = ctx.saveSessionKey = () => true;
    save.onclick();
    assert.equal(ctx.cfg.model, "new-model");
    assert.equal(ctx.cfg.storageMode, "session");
    assert.equal(ctx.runtimeApiKey, "synthetic-new");
    assert.equal(ctx.keyEl.value, "");
    assert.equal(ctx.connTextEl.textContent, "已保存");
    assert(undo.disabled);
  }
});
