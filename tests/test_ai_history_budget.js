const assert = require("node:assert/strict");
const { test } = require("node:test");
const { compactHistoryForApi } = require("../docs/shell/ai/session.js");
const { getTierProfile } = require("../docs/shell/ai/config.js");

const user = content => ({ role: "user", content });
const assistant = content => ({ role: "assistant", content });
const size = messages => messages.reduce((n, m) => n + m.content.length, 0);

test("超长历史分档限制发送副本，不消耗当前问题和附加语境的空间", () => {
  const huge = "长".repeat(12000);
  const history = Object.freeze(Array.from({ length: 10 }, (_, i) =>
    Object.freeze(i % 2 ? assistant(huge) : user(huge))));
  const prompt = "本轮问题：" + "保留".repeat(13000);
  const context = "附加语境：第一段";
  for (const tier of ["eco", "balanced", "full"]) {
    const messages = compactHistoryForApi(history, prompt, context, { tokenTier: "auto" }, tier);
    assert.deepEqual(messages.pop(), user(prompt + "\n\n---\n" + context));
    const { historyLimit, historyChars } = getTierProfile({}, tier);
    assert(size(messages) <= historyChars);
    assert(messages.length >= 2 && messages.length <= historyLimit);
    assert.equal(messages.length % 2, 0);
    messages.forEach((m, i) => assert.equal(m.role, i % 2 ? "assistant" : "user"));
  }
});

test("优先保留最新整轮，历史条数边界不会留下没有问题的回答", () => {
  const latest = [user("最近的问题"), assistant("最近的细节".repeat(800))];
  const history = [
    user("最早的问题"), assistant("孤立旧回答"), user("较早的问题"),
    assistant("早".repeat(5000)), ...latest, user("上一条未完成")
  ];
  const messages = compactHistoryForApi(history, "继续", "", {}, "balanced");
  assert.deepEqual(messages.slice(-4), [...latest, user("上一条未完成"), user("继续")]);
  assert.equal(messages[0].role, "user");
  assert(!messages.some(m => m.content === "孤立旧回答"));
});

test("异常长的单轮优先保留短的一方，截取首尾不切断 emoji", () => {
  const long = "首" + "🌱".repeat(5000) + "尾";
  for (const pair of [[user("短文"), assistant(long)], [user(long), assistant("短文")]]) {
    const messages = compactHistoryForApi(pair, "追问", "", {}, "eco");
    assert.equal(messages.length, 3);
    assert.deepEqual(messages[2], user("追问"));
    const clipped = messages[pair[0].content === long ? 0 : 1].content;
    assert.match(clipped, /^首.*已精简.*尾$/s);
    assert.equal(clipped, Buffer.from(clipped).toString());
    assert(messages.some(m => m.content === "短文"));
    assert(size(messages.slice(0, 2)) <= getTierProfile({}, "eco").historyChars);
  }
});
