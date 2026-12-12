const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const config = require("../docs/shell/ai/config.js");
const network = require("../docs/shell/ai/network.js");
const session = require("../docs/shell/ai/session.js");
const { splitThinkTags } = require("../docs/shell/ai/markdown.js");

const widget = fs.readFileSync(path.join(__dirname, "../docs/shell/ai-widget.js"), "utf8");
const section = (start, end) => widget.slice(widget.indexOf(start), widget.indexOf(end, widget.indexOf(start)));
const chat = new vm.Script(
  section("function finalizeActiveStream(", "function openHistoryDrawer(") +
  section("async function sendPrompt(", "function loadPos(")
);
const delta = text => "data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n\n";
const done = "data: [DONE]\n\n";
const tick = () => new Promise(resolve => setImmediate(resolve));

// 执行实际发送、停止与存储判断；只替换浏览器视图、持久化和接口传输。
function setup() {
  const sess = { sessionId: "a", history: [] };
  const frames = new Map(), cache = {}, calls = [], streams = [];
  const ui = { busy: false, failure: null };
  const fetchImpl = async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    const body = new ReadableStream({
      start(controller) {
        streams.push(text => controller.enqueue(new TextEncoder().encode(text)));
      }
    });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  };
  const ctx = vm.createContext({
    ...config, ...network, ...session, splitThinkTags, AbortController,
    cfg: { ...config.DEFAULT_CFG, preset: "ollama", baseUrl: "http://127.0.0.1:11434/v1", useSkill: false },
    runtimeApiKey: "", runtimeApiKeyHost: "",
    sessions: { direct: sess }, curMode: () => "direct",
    netMod: { ...network, requestChatCompletion: opts => network.requestChatCompletion({ ...opts, fetchImpl }) },
    window: {
      location: { pathname: "/" },
      requestAnimationFrame(fn) { frames.set(0, fn); return 0; },
      cancelAnimationFrame(id) { frames.delete(id); }
    },
    loadRespCache: () => cache, saveRespCache() {}, persistSession() {},
    inputEl: { style: {} }, msgsEl: {}, isNearBottom: () => false,
    setBusy(value) { ui.busy = value; },
    renderHistory() { ui.failure = sess.lastFailed; },
    openSettings() {}, openHistoryDrawer() {}
  });
  chat.runInContext(ctx);
  return { sess, ui, calls, streams, frames, cache, send: ctx.sendPrompt, stop: () => ctx.finalizeActiveStream("direct", true) };
}

test("同一帧内断流不覆盖重试按钮，不写入残缺回答，重试不重复问题", async () => {
  const app = setup();
  const first = app.send("问题");
  await tick();
  app.streams[0](delta("半截"));
  await tick();
  assert.equal(app.frames.size, 1);
  app.streams[0]('data: {"error":{"code":429}}\n\n');
  await first;
  assert.equal(app.frames.size, 0);
  assert.equal(app.ui.failure.text, "问题");
  assert.equal(app.ui.busy, false);
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题"]);
  assert.deepEqual(app.cache, {});

  const retry = app.send("问题", { retry: true, bypassCache: true });
  await tick();
  assert.deepEqual(app.calls[1].messages, app.calls[0].messages);
  app.streams[1](delta("完整") + done);
  await retry;
  assert.equal(app.ui.failure, null);
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题", "完整"]);
});

test("停止后立即重发，迟到的旧响应不能修改新请求或缓存", async () => {
  const app = setup();
  const first = app.send("甲");
  await tick();
  app.streams[0](delta("已展示"));
  await tick();
  app.stop();
  const second = app.send("乙");
  await tick();
  app.streams[0](delta("迟到") + done);
  await first;
  assert.equal(app.ui.busy, true);
  assert.deepEqual(app.cache, {});
  app.streams[1](delta("新回答") + done);
  await second;
  assert.equal(app.ui.busy, false);
  assert.deepEqual(app.sess.history.map(m => m.content), ["甲", "已展示", "乙", "新回答"]);
});
