const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createSiteRetriever, requestChatCompletion, readChatCompletion } = require("../docs/shell/ai/network.js");
const { buildDynamicTurnContext, compactHistoryForApi } = require("../docs/shell/ai/session.js");

const doc = { title: "Library catalogue", location: "library/", text: "Borrow a book." };
const index = docs => ({ ok: true, json: async () => ({ docs }) });
const site = path => new URL(path, "https://school.invalid/").href;
const context = (refs, enabled = true) => buildDynamicTurnContext(
  { useSiteRag: enabled }, null, refs, null, null, "balanced", site("")
);

test("索引失败不阻断回答；并发只加载一次，下一轮能恢复且缓存有效索引", async t => {
  const lookup = createSiteRetriever(site);
  const fetch = t.mock.method(globalThis, "fetch", async () => index([doc]));
  fetch.mock.mockImplementationOnce(async () => ({ ok: false, status: 503 }));
  const [refs, other] = await Promise.all([lookup.searchSiteRefs("book"), lookup.searchSiteRefs("library")]);
  assert.deepEqual(refs, []);
  assert.deepEqual(other, []);
  assert.equal(fetch.mock.callCount(), 1);
  const messages = compactHistoryForApi([], "book", context(refs), {}, "balanced");
  assert.match(messages.at(-1).content, /未提供可引用资料/);
  assert.doesNotMatch(messages.at(-1).content, /链接路径|library\//);
  const response = await requestChatCompletion({
    endpointCheck: { ok: true, url: "https://model.invalid/v1" }, body: { messages },
    fetchImpl: async (_, init) => {
      assert.deepEqual(JSON.parse(init.body).messages, messages);
      return Response.json({ choices: [{ message: { content: "通用回答" } }] });
    }
  });
  assert.equal((await readChatCompletion(response)).content, "通用回答");
  assert.match(context(await lookup.searchSiteRefs("book")), /Borrow a book/);
  assert.equal((await lookup.searchSiteRefs("book")).length, 1);
  assert.equal(fetch.mock.callCount(), 2);
});

test("索引正文卡住只占四秒，迟到结果不能污染新缓存", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release, signal;
  const fetch = t.mock.method(globalThis, "fetch", async () => index([doc]));
  fetch.mock.mockImplementationOnce(async (_, opts) => {
    signal = opts.signal;
    return { ok: true, json: () => new Promise(resolve => { release = resolve; }) };
  });
  const lookup = createSiteRetriever(site);
  const pending = lookup.searchSiteRefs("book");
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(4000);
  assert.deepEqual(await pending, []);
  assert.equal(signal.aborted, true);
  assert.equal((await lookup.searchSiteRefs("book"))[0].location, "library/");
  release({ docs: [{ ...doc, location: "late/" }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await lookup.searchSiteRefs("book"))[0].location, "library/");
  assert.equal(fetch.mock.callCount(), 2);
});

test("无命中、损坏记录及链接生成异常不产生伪引用，关闭检索不插入提示", async t => {
  t.mock.method(globalThis, "fetch", async () => index([
    null, { ...doc, text: "<br>" }, { title: 3, location: 2, text: "book" }, doc
  ]));
  const lookup = createSiteRetriever(site);
  const refs = await lookup.searchSiteRefs("weather");
  assert.deepEqual(refs, []);
  assert.match(context(refs), /未提供可引用资料/);
  assert.equal(context(refs, false), "");
  const titleOnly = await lookup.searchSiteRefs("catalogue");
  assert.equal(titleOnly.length, 1);
  assert.equal(titleOnly[0].snippet, "");
  const broken = createSiteRetriever(path => {
    if (path === doc.location) throw new Error("missing URL");
    return site(path);
  });
  assert.deepEqual(await broken.searchSiteRefs("book"), []);
});
