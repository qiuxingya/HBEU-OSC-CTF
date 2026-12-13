const assert = require("assert");
const storageMod = require("../docs/shell/ai/storage.js");

function makeStore(initial = {}) {
  const map = Object.assign({}, initial);
  return {
    _map: map,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null),
    setItem: (k, v) => { map[k] = String(v); },
    removeItem: (k) => { delete map[k]; }
  };
}

// 1. 会话持久化到 localStorage 且最多保留 8 条
const ls = makeStore();
const ss = makeStore();
const store = {
  activeId: "s1",
  list: Array.from({ length: 12 }, (_, idx) => ({
    id: "s" + (idx + 1),
    title: "会话 " + (idx + 1),
    updatedAt: 1700000000000 + idx * 1000,
    messages: [{ role: "user", content: "hi " + (idx + 1) }]
  }))
};
storageMod.saveSessionStore("direct", store, { localStorage: ls, sessionStorage: ss });
assert(Object.prototype.hasOwnProperty.call(ls._map, "hc-ai-sessions-direct-v1"), "会话应持久化至 localStorage");
assert(!Object.prototype.hasOwnProperty.call(ss._map, "hc-ai-sessions-direct-v1"), "会话不应再写入 sessionStorage");
const loaded = storageMod.loadSessionStore("direct", { localStorage: ls, sessionStorage: ss });
assert.strictEqual(loaded.list.length, 8, "会话列表上限应为 8");

// 2. 兼容从旧 sessionStorage 自动迁移到 localStorage
const lsMig = makeStore();
const ssMig = makeStore({
  "hc-ai-sessions-interactive-v1": JSON.stringify({
    activeId: "m1",
    list: [{ id: "m1", title: "旧对话", updatedAt: 1700000005000, messages: [{ role: "user", content: "old q" }] }]
  })
});
const migrated = storageMod.loadSessionStore("interactive", { localStorage: lsMig, sessionStorage: ssMig });
assert.strictEqual(migrated.list.length, 1);
assert.strictEqual(migrated.list[0].id, "m1");
assert(Object.prototype.hasOwnProperty.call(lsMig._map, "hc-ai-sessions-interactive-v1"), "迁移后应写入 localStorage");

// 3. API Key 仅存 sessionStorage 且绑定 Host，绝不写入 localStorage
storageMod.saveSessionKey("sk-ds-123", "api.deepseek.com", { localStorage: ls, sessionStorage: ss });
assert(!JSON.stringify(ls._map).includes("sk-ds-123"), "API Key 绝不得出现在 localStorage");
assert.strictEqual(storageMod.loadSessionKey("api.deepseek.com", { sessionStorage: ss }), "sk-ds-123");
assert.strictEqual(storageMod.loadSessionKey("api.openai.com", { sessionStorage: ss }), "");
assert.strictEqual(storageMod.loadSessionKey("127.0.0.1", { sessionStorage: ss }), "");

// 4. clearAllSensitiveData 彻底清理密钥与双模式对话
storageMod.clearAllSensitiveData({ localStorage: ls, sessionStorage: ss });
assert.strictEqual(storageMod.loadSessionKey("api.deepseek.com", { sessionStorage: ss }), "");
assert(!Object.prototype.hasOwnProperty.call(ls._map, "hc-ai-sessions-direct-v1"));

const { test } = require("node:test");
const config = require("../docs/shell/ai/config.js");

test("存储已满时，不裁剪内存列表、不切换会话、不覆盖原有快照", () => {
  const key = config.SESSIONS_KEYS.direct;
  const local = makeStore({ [key]: "old-snapshot" });
  const failures = [];
  let attempts = 0;
  local.setItem = () => { attempts++; throw new Error("quota"); };
  const opts = { localStorage: local, onError(scope) { failures.push(scope); } };
  const saved = storageMod.saveSessionStore("direct", { activeId: "s1", list: store.list.slice(0, 4) }, opts);
  assert.equal(saved.activeId, "s1");
  assert.equal(saved.list.length, 4);
  assert.equal(attempts, 1);
  assert.deepEqual(failures, ["storage"]);
  assert.equal(local.getItem(key), "old-snapshot");
  const restored = makeStore();
  storageMod.saveSessionStore("direct", saved, { localStorage: restored });
  assert.equal(storageMod.loadSessionStore("direct", { localStorage: restored }).list.length, 4);
});

test("损坏或角色无效的消息不会挤掉正常消息；兼容旧记录", () => {
  const valid = { role: "user", content: "保留这一条" };
  const mixed = [null, 42, { role: "system", content: "不导入" },
    { role: "assistant", content: [] }, { role: "assistant", content: "", reasoning: {} }, valid];
  const local = makeStore({
    [config.SESSIONS_KEYS.direct]: JSON.stringify({
      activeId: "ok", list: [null, { id: "broken", messages: [null] }, { id: "ok", messages: mixed }]
    }),
    [config.HIST_KEYS.interactive]: JSON.stringify(mixed)
  });
  let warned = false;
  const opts = { localStorage: local, onError() { warned = true; } };
  const result = storageMod.loadSessionStore("direct", opts);
  assert.equal(result.activeId, "ok");
  assert.equal(result.list.length, 1);
  assert.deepEqual(result.list[0].messages, [valid]);
  assert.deepEqual(storageMod.loadHistory("interactive", opts), [valid]);
  assert(warned);
});

test("设置与标签页密钥分别返回写入结果，失败时不改用本地存储", () => {
  const broken = makeStore();
  broken.setItem = () => { throw new Error("blocked"); };
  const local = makeStore();
  assert.equal(config.saveCfg({ model: "test" }, broken), false);
  assert.equal(storageMod.saveSessionKey("synthetic", "example.test", { localStorage: local, sessionStorage: broken }), false);
  assert.deepEqual(local._map, {});
  assert.equal(config.saveCfg({ model: "test" }, local), true);
  assert.equal(storageMod.saveSessionKey("synthetic", "example.test", { sessionStorage: makeStore() }), true);
});
