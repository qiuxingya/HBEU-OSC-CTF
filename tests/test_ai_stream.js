const assert = require("node:assert/strict");
const { test } = require("node:test");
const { requestChatCompletion, readChatCompletion } = require("../docs/shell/ai/network.js");

const data = obj => "data: " + JSON.stringify(obj) + "\r\n\r\n";
const delta = fields => data({ choices: [{ delta: fields }] });
const done = "data: [DONE]\r\n\r\n";
const sse = body => new Response(body, { headers: { "Content-Type": "Text/Event-Stream; charset=utf-8" } });

test("分片跨越中文、emoji、CRLF 和结束标记时仍能逐步更新", async () => {
  const bytes = new TextEncoder().encode(
    ": keep-alive\r\n\r\n" + delta({ role: "assistant" }) +
    delta({ reasoning_content: "推理" }) + delta({ reasoning: "中" }) +
    delta({ content: "你好" }) + delta({ content: "🌱" }) +
    data({ choices: [], usage: {} }) + done
  );
  const body = new ReadableStream({
    start(c) {
      for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
      c.close();
    }
  });
  const updates = [];
  const result = await readChatCompletion(sse(body), (text, reasoning) => updates.push([text, reasoning]));
  assert.deepEqual(updates, [["", "推理"], ["", "推理中"], ["你好", "推理中"], ["你好🌱", "推理中"]]);
  assert.deepEqual(result, { content: "你好🌱", reasoning: "推理中", cacheable: true });
  assert.equal(body.locked, false);
});

test("[DONE] 立即停止，不等待长连接或取消回调，不再处理后续数据", { timeout: 1500 }, async () => {
  let cancelled = 0;
  const body = new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(delta({ content: "ok" }) + done + data({ error: "late" }))); },
    cancel() { cancelled++; return new Promise(() => {}); }
  });
  const result = await readChatCompletion(sse(body));
  assert.equal(result.content, "ok");
  assert.equal(cancelled, 1);
  assert.equal(body.locked, false);
});

test("EOF 保留无换行尾行，只有确认完整的回答可以缓存", async () => {
  const text = delta({ content: "尾行" });
  const finish = reason => data({ choices: [{ delta: {}, finish_reason: reason }] });
  for (const [tail, cacheable] of [
    ["", false], [done, true], [finish("stop"), true], [finish("length") + done, false]
  ]) {
    const result = await readChatCompletion(sse((text + tail).trimEnd()));
    assert.equal(result.content, "尾行");
    assert.equal(result.cacheable, cacheable);
  }
});

test("流式接口报错、截断或返回空内容均不得作为成功响应", async () => {
  const first = delta({ content: "部分" });
  for (const tail of [
    data({ error: { message: "private", code: 429 } }),
    data({ choices: [{ error: { message: "private" }, finish_reason: "error" }] }),
    data({ choices: [{ finish_reason: "error" }] }),
    "event: error\n", 'data: {"choices":['
  ]) {
    const response = sse(first + tail);
    await assert.rejects(readChatCompletion(response), err => {
      assert.doesNotMatch(err.message, /private/);
      return /接口|流式/.test(err.message);
    });
    assert.equal(response.body.locked, false);
  }
  await assert.rejects(readChatCompletion(sse(done)), /未返回有效文本/);
});

test("JSON 回答保留推理和正文，识别 HTTP 200 中的错误", async () => {
  const message = { content: "答案", reasoning_content: "想法" };
  const resp = Response.json({ choices: [{ message }] });
  assert.deepEqual(await readChatCompletion(resp), { content: "答案", reasoning: "想法", cacheable: true });
  await assert.rejects(readChatCompletion(Response.json({
    error: { code: 401, message: "private" }, choices: [{ message }]
  })), /^Error: 接口错误 401$/);
  await assert.rejects(readChatCompletion(Response.json({ choices: [] })), /未返回有效文本/);
  await assert.rejects(readChatCompletion(new Response("not JSON")), /有效 JSON/);
});

test("渲染回调异常和用户停止均释放读取锁并保留原始错误", async () => {
  const resp = sse(delta({ content: "一" }));
  await assert.rejects(readChatCompletion(resp, () => { throw Error("render"); }), /render/);
  assert.equal(resp.body.locked, false);
  const stopped = sse(new ReadableStream({
    start(c) { c.error(new DOMException("stopped", "AbortError")); }
  }));
  await assert.rejects(readChatCompletion(stopped), { name: "AbortError" });
  assert.equal(stopped.body.locked, false);
});

test("实际请求传递取消信号和防护选项，错误不回显上游正文", async () => {
  const ctrl = new AbortController();
  const request = requestChatCompletion({
    endpointCheck: { ok: true, url: "https://example.test/v1" },
    authHeader: "Bearer test",
    signal: ctrl.signal,
    body: { stream: true },
    async fetchImpl(url, opts) {
      assert.equal(url, "https://example.test/v1/chat/completions");
      assert.equal(opts.signal, ctrl.signal);
      assert.equal(opts.credentials, "omit");
      assert.equal(opts.referrerPolicy, "no-referrer");
      assert.equal(opts.redirect, "error");
      assert.equal(opts.headers.Authorization, "Bearer test");
      assert.equal(JSON.parse(opts.body).stream, true);
      return new Response("private", { status: 403 });
    }
  });
  await assert.rejects(request, /^Error: HTTP 403$/);
});

test("EOF 截断多字节字符时拒绝整条回答，既不补乱码也不保留读取锁", async () => {
  // 用注释隔离 UTF-8 解码错误，避免误测成 JSON 解析失败。
  const bytes = new TextEncoder().encode(delta({ content: "前文" }) + ": 尾");
  const updates = [];
  const response = sse(bytes.subarray(0, -1));
  await assert.rejects(readChatCompletion(response, text => updates.push(text)));
  assert.deepEqual(updates, ["前文"]);
  assert.equal(response.body.locked, false);
});
