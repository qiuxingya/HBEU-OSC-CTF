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
  section("function canRegenerate(", "function loadPos(") +
  section('msgsEl.addEventListener("click",', "var lastSelectionObj =")
);
const delta = text => "data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n\n";
const done = "data: [DONE]\n\n";
const tick = () => new Promise(resolve => setImmediate(resolve));

// 执行实际发送、重试点击、停止与存储判断；只替换浏览器视图、持久化和接口传输。
function setup({ stallFirstFetch = false, searchSiteRefs } = {}) {
  const sess = { sessionId: "a", history: [] };
  const frames = new Map(), cache = {}, calls = [], streams = [];
  const ui = { busy: false, failure: null };
  const inputEl = { style: {} };
  let onClick, frameId = 0;
  const fetchImpl = async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    if (stallFirstFetch && calls.length === 1) {
      return new Promise((_, reject) => {
        opts.signal.addEventListener("abort", () => reject(opts.signal.reason), { once: true });
      });
    }
    const body = new ReadableStream({
      start(controller) {
        streams.push({
          write(text) { controller.enqueue(new TextEncoder().encode(text)); },
          disconnect() { controller.error(new TypeError("Failed to fetch")); },
          close() { controller.close(); }
        });
      }
    });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  };
  const ctx = vm.createContext({
    ...config, ...network, ...session, splitThinkTags, AbortController,
    cfg: { ...config.DEFAULT_CFG, preset: "ollama", baseUrl: "http://127.0.0.1:11434/v1", useSkill: false, useSiteRag: Boolean(searchSiteRefs) },
    searchSiteRefs,
    runtimeApiKey: "", runtimeApiKeyHost: "",
    sessions: { direct: sess }, curMode: () => "direct", curSession: () => sess,
    netMod: { ...network, requestChatCompletion: opts => network.requestChatCompletion({ ...opts, fetchImpl }) },
    window: {
      location: { pathname: "/" },
      requestAnimationFrame(fn) { const id = frameId++; frames.set(id, fn); return id; },
      cancelAnimationFrame(id) { frames.delete(id); }
    },
    loadRespCache: () => cache, saveRespCache() {}, persistSession() {},
    inputEl, statusEl: {}, msgsEl: { addEventListener(type, fn) { if (type === "click") onClick = fn; } },
    isNearBottom: () => false,
    setBusy(value) { ui.busy = value; },
    renderHistory() { ui.failure = sess.lastFailed; },
    openSettings() {}, openHistoryDrawer() {}
  });
  chat.runInContext(ctx);
  const retryButton = { closest(selector) { return selector === ".hc-ai-retry-btn" ? this : null; } };
  return {
    sess, ui, calls, streams, frames, cache, inputEl,
    send: ctx.sendPrompt, cfg: ctx.cfg, status: ctx.statusEl,
    regenerate(index) {
      const button = { closest(selector) {
        if (selector === ".hc-ai-msg-regen") return this;
        if (selector === ".hc-ai-msg") return { dataset: { msgIdx: String(index) } };
        return null;
      } };
      onClick({ target: button });
    },
    retry: () => onClick({ target: retryButton }),
    stop: () => ctx.finalizeActiveStream("direct", true)
  };
}

test("同一帧内断流不覆盖重试按钮，不写入残缺回答，重试不重复问题", async () => {
  const app = setup();
  const first = app.send("问题");
  await tick();
  app.streams[0].write(delta("半截"));
  await tick();
  assert.equal(app.frames.size, 1);
  app.streams[0].write('data: {"error":{"code":429}}\n\n');
  await first;
  assert.equal(app.frames.size, 0);
  assert.equal(app.ui.failure.text, "问题");
  assert.equal(app.ui.busy, false);
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题"]);
  assert.deepEqual(app.cache, {});

  const retry = app.send("问题", { retry: true, bypassCache: true });
  await tick();
  assert.deepEqual(app.calls[1].messages, app.calls[0].messages);
  app.streams[1].write(delta("完整") + done);
  await retry;
  assert.equal(app.ui.failure, null);
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题", "完整"]);
});

test("停止后立即重发，迟到的旧响应不能修改新请求或缓存", async () => {
  const app = setup();
  const first = app.send("甲");
  await tick();
  app.streams[0].write(delta("已展示"));
  await tick();
  app.stop();
  const second = app.send("乙");
  await tick();
  app.streams[0].write(delta("迟到") + done);
  await first;
  assert.equal(app.ui.busy, true);
  assert.deepEqual(app.cache, {});
  app.streams[1].write(delta("新回答") + done);
  await second;
  assert.equal(app.ui.busy, false);
  assert.deepEqual(app.sess.history.map(m => m.content), ["甲", "已展示", "乙", "新回答"]);
});

test("流式传输断线后连续重试保留选区和新草稿，连点也只发一个请求", async () => {
  const app = setup();
  const selectionCtx = { text: "示例段落", headingPath: "第一章" };
  const first = app.send("请解释", { selectionCtx });
  await tick();
  assert.match(app.calls[0].messages.at(-1).content, /示例段落/);
  app.streams[0].write(delta("未完成"));
  await tick();
  assert.equal(app.sess.pendingMsg.content, "未完成");
  app.streams[0].disconnect();
  await first;

  app.sess.draft = app.inputEl.value = "正在写的新问题";
  for (let attempt = 1; attempt <= 2; attempt++) {
    assert.equal(app.ui.failure.text, "请解释");
    assert.equal(app.ui.busy, false);
    assert.equal(app.sess.ctrl, null);
    assert.equal(app.sess.pendingMsg, null);
    assert.equal(app.frames.size, 0);
    assert.deepEqual(app.cache, {});
    assert.deepEqual(app.sess.history.map(m => m.content), ["请解释"]);
    app.retry();
    app.retry();
    await tick();
    assert.equal(app.calls.length, attempt + 1);
    assert.deepEqual(app.calls[attempt], app.calls[0]);
    assert.equal(app.ui.busy, true);
    assert.equal(app.ui.failure, null);
    if (attempt === 1) app.streams[attempt].disconnect(); // 第二次请求首字前断线
    else app.streams[attempt].write(delta("新") + delta("回答") + done);
    await tick();
  }
  assert.equal(app.ui.busy, false);
  assert.equal(app.ui.failure, null);
  assert.equal(app.sess.draft, "正在写的新问题");
  assert.equal(app.inputEl.value, app.sess.draft);
  assert.deepEqual(app.sess.history.map(m => m.content), ["请解释", "新回答"]);
  assert.deepEqual(app.cache, {}); // 手动重试绕过缓存
});

test("停止后旧流才报错，不影响已开始输出的新流及其绘制帧", async () => {
  const app = setup();
  const first = app.send("甲");
  await tick();
  app.streams[0].write(delta("已停止的片段"));
  await tick();
  app.stop();
  const second = app.send("乙");
  await tick();
  app.streams[1].write(delta("新"));
  await tick();
  app.streams[0].disconnect();
  await first;
  assert.equal(app.frames.size, 1);
  assert.equal(app.ui.busy, true);
  assert.equal(app.ui.failure, null);
  assert.equal(app.sess.pendingMsg.content, "新");
  app.streams[1].write(delta("回答") + done);
  await second;
  assert.equal(app.frames.size, 0);
  assert.deepEqual(app.sess.history.map(m => m.content), ["甲", "已停止的片段", "乙", "新回答"]);
});

test("生成中不写缓存，正常结束才可复用，无结束标记的兼容流只展示", async () => {
  for (const complete of [false, true]) {
    const app = setup();
    const request = app.send("问题");
    await tick();
    app.streams[0].write(delta("第一段") + delta("第二段"));
    await tick();
    assert.equal(app.sess.pendingMsg.content, "第一段第二段");
    assert.deepEqual(app.cache, {});
    if (complete) app.streams[0].write(done);
    else app.streams[0].close();
    await request;
    assert.equal(app.ui.busy, false);
    assert.deepEqual(app.sess.history.map(m => m.content), ["问题", "第一段第二段"]);
    const entries = Object.values(app.cache);
    assert.equal(entries.length, complete ? 1 : 0);
    if (complete) {
      assert.equal(entries[0].complete, true);
      assert.equal(entries[0].content, "第一段第二段");
    }
  }
});

test("检索超时释放输入框，迟到的检索结果不能再发模型请求", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finishSearch;
  const app = setup({ searchSiteRefs: () => new Promise(resolve => { finishSearch = resolve; }) });
  const send = app.send("问题");
  await tick();
  t.mock.timers.tick(120000);
  await send;
  assert.match(app.ui.failure.reason, /超时/);
  assert.equal(app.ui.busy, false);
  finishSearch([]);
  await tick();
  assert.equal(app.calls.length, 0);
});

test("首包超时中止请求且不自动重发，手动重试只补一条答案", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = setup({ stallFirstFetch: true });
  const send = app.send("问题");
  await tick();
  const signal = app.sess.ctrl.signal;
  t.mock.timers.tick(119999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  await send;
  assert.equal(signal.aborted, true);
  assert.equal(app.ui.busy, false);
  assert.match(app.ui.failure.reason, /超时/);
  t.mock.timers.tick(240000);
  await tick();
  assert.equal(app.calls.length, 1);
  app.retry();
  await tick();
  assert.deepEqual(app.calls[1], app.calls[0]);
  app.streams[0].write(delta("已恢复") + done);
  await tick();
  assert.equal(app.ui.failure, null);
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题", "已恢复"]);
});

test("回答中途只有心跳仍会超时，迟到的文字不写入历史和缓存", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = setup();
  const send = app.send("问题");
  await tick();
  const signal = app.sess.ctrl.signal;
  app.streams[0].write(delta("一半"));
  await tick();
  t.mock.timers.tick(90000);
  app.streams[0].write(": keep-alive\n\n");
  await tick();
  t.mock.timers.tick(30000);
  await send;
  assert.equal(signal.aborted, true);
  assert.match(app.ui.failure.reason, /超时/);
  assert.equal(app.ui.busy, false);
  assert.equal(app.frames.size, 0);
  app.streams[0].write(delta("迟到") + done);
  await tick();
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题"]);
  assert.deepEqual(app.cache, {});
});

test("长回复的推理和正文分别续期，成功后不再触发超时", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = setup();
  const send = app.send("问题");
  await tick();
  const signal = app.sess.ctrl.signal;
  for (const chunk of [
    'data: {"choices":[{"delta":{"reasoning_content":"思考"}}]}\n\n',
    delta("第一段"), delta("第二段"), done
  ]) {
    t.mock.timers.tick(110000);
    assert.equal(signal.aborted, false);
    app.streams[0].write(chunk);
    await tick();
  }
  await send;
  t.mock.timers.tick(240000);
  assert.equal(signal.aborted, false);
  assert.equal(app.ui.failure, null);
  assert.equal(app.sess.history.at(-1).content, "第一段第二段");
});

test("无响应时手动停止先于超时生效，不留下重试提示或干扰下一次发送", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = setup({ stallFirstFetch: true });
  const first = app.send("甲");
  await tick();
  const firstSignal = app.sess.ctrl.signal;
  t.mock.timers.tick(110000);
  app.stop();
  await first;
  assert.equal(firstSignal.aborted, true);
  assert.equal(app.ui.busy, false);
  assert.equal(app.ui.failure, null);

  const second = app.send("乙");
  await tick();
  t.mock.timers.tick(20000);
  assert.equal(app.ui.busy, true);
  assert.equal(app.sess.ctrl.signal.aborted, false);
  app.streams[0].write(delta("新回答") + done);
  await second;
  assert.equal(app.ui.failure, null);
  assert.equal(app.sess.history.at(-1).content, "新回答");
});

test("重新生成仅限最后一轮，校验未通过时不截断历史或清空草稿", async () => {
  const app = setup();
  app.sess.history.push(
    { role: "user", content: "甲" }, { role: "assistant", content: "一" },
    { role: "user", content: "乙" }, { role: "assistant", content: "二" }
  );
  app.sess.draft = app.inputEl.value = "下一个问题";
  app.regenerate(1);
  await tick();
  assert.equal(app.calls.length, 0);
  app.cfg.model = "";
  app.regenerate(3);
  await tick();
  assert.match(app.status.textContent, /模型/);
  assert.equal(app.calls.length, 0);
  assert.deepEqual(app.sess.history.map(m => m.content), ["甲", "一", "乙", "二"]);
  assert.equal(app.sess.draft, app.inputEl.value);
  assert.equal(app.inputEl.value, "下一个问题");
});

test("重新生成绕过缓存，连点只发一次，保留原问题和选区，成功后只替换末条回答", async () => {
  const app = setup();
  const first = app.send("问题", { selectionCtx: { text: "原文摘录" } });
  await tick();
  app.streams[0].write(delta("旧回答") + done);
  await first;
  assert.equal(Object.keys(app.cache).length, 1);
  app.sess.draft = app.inputEl.value = "新草稿";
  app.regenerate(1);
  app.regenerate(1);
  await tick();
  assert.equal(app.calls.length, 2);
  assert.deepEqual(app.calls[1], app.calls[0]);
  assert.match(app.calls[1].messages.at(-1).content, /原文摘录/);
  assert.doesNotMatch(JSON.stringify(app.sess.history), /原文摘录/);
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题", "旧回答"]);
  app.streams[1].write(delta("新回答") + done);
  await tick();
  assert.deepEqual(app.sess.history.map(m => m.content), ["问题", "新回答"]);
  assert.equal(app.sess.draft, "新草稿");
  assert.equal(app.inputEl.value, "新草稿");
  assert.equal(app.ui.busy, false);
});

test("重新生成被停止、断流或缺少结束标记时保留原答；手动重试成功才替换", async () => {
  const app = setup();
  app.sess.history.push(
    { role: "user", content: "甲" }, { role: "assistant", content: "一" },
    { role: "user", content: "乙" }, { role: "assistant", content: "二" }
  );
  const contents = () => app.sess.history.map(m => m.content);
  app.regenerate(3);
  await tick();
  app.streams[0].write(delta("停止前"));
  await tick();
  app.stop();
  assert.equal(app.ui.failure, null);
  assert.deepEqual(contents(), ["甲", "一", "乙", "二"]);
  app.regenerate(3);
  await tick();
  app.streams[0].write(delta("迟到") + done);
  app.streams[1].disconnect();
  await tick();
  assert.equal(app.calls.length, 2);
  assert.match(app.ui.failure.tip, /保留/);
  assert.deepEqual(contents(), ["甲", "一", "乙", "二"]);
  app.retry();
  await tick();
  app.streams[2].write(delta("未完"));
  app.streams[2].close();
  await tick();
  assert.match(app.ui.failure.reason, /不完整/);
  assert.deepEqual(contents(), ["甲", "一", "乙", "二"]);
  app.retry();
  await tick();
  assert.equal(app.calls.length, 4);
  assert.deepEqual(app.calls[3], app.calls[0]);
  assert.deepEqual(app.calls[3].messages.slice(1).map(m => m.content.split("\n")[0]), ["甲", "一", "乙"]);
  app.streams[3].write(delta("完整替换") + done);
  await tick();
  assert.equal(app.ui.failure, null);
  assert.deepEqual(contents(), ["甲", "一", "乙", "完整替换"]);
});
