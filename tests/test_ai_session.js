const assert = require("assert");
const sessionMod = require("../docs/shell/ai/session.js");

// 1. 保持直答与互动教学双模式系统提示词独立
const directSys = sessionMod.buildStableSystemPrompt({ mode: "direct", tokenTier: "auto" }, null);
const interSys = sessionMod.buildStableSystemPrompt({ mode: "interactive", tokenTier: "auto" }, null);
assert(directSys.includes("直答助教模式") && !directSys.includes("互动教学模式"));
assert(interSys.includes("互动教学模式") && interSys.includes("Teach-Practice Loop"));
assert(!directSys.includes("最小关键命令：无"));

// 2. 会话列表插入、重命名、删除与 8 条上限
let store = { activeId: null, list: [] };
for (let i = 1; i <= 10; i++) {
  const res = sessionMod.upsertSessionInStore(store, null, [{ role: "user", content: "问题 " + i }]);
  store = res.store;
  store.list[0].updatedAt = 1700000000000 + i * 1000;
}
assert.strictEqual(store.list.length, 8);
const targetId = store.list[0].id;
store = sessionMod.renameSessionInStore(store, targetId, "SQL 注入练习");
assert.strictEqual(store.list.find((x) => x.id === targetId).title, "SQL 注入练习");
store = sessionMod.deleteSessionInStore(store, targetId);
assert.strictEqual(store.list.length, 7);

// 3. 历史消息压缩与动态上下文构建
const compacted = sessionMod.compactHistoryForApi(
  [{ role: "user", content: "old" }, { role: "assistant", content: "ans" }],
  "现在的问题",
  "[补充语境]",
  { tokenTier: "eco" },
  "eco"
);
assert.strictEqual(compacted[compacted.length - 1].role, "user");
assert(compacted[compacted.length - 1].content.includes("[补充语境]"));

console.log("AI_SESSION_TESTS_OK");
