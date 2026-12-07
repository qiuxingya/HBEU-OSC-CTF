const assert = require("assert");
const cfgMod = require("../docs/shell/ai/config.js");

function makeStore(initial = {}) {
  const map = Object.assign({}, initial);
  return {
    _map: map,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null),
    setItem: (k, v) => { map[k] = String(v); },
    removeItem: (k) => { delete map[k]; }
  };
}

// 1. 默认配置最小化
assert.strictEqual(cfgMod.DEFAULT_CFG.storageMode, "memory");
assert.strictEqual(cfgMod.DEFAULT_CFG.usePageCtx, false);
assert.strictEqual(cfgMod.DEFAULT_CFG.useSiteRag, false);
assert.deepStrictEqual(cfgMod.DEFAULT_CFG.customHosts, []);
assert(cfgMod.PRESETS.some((p) => p.id === "relay" && p.allowCustomBase === true), "应包含自定义中转站预设");

// 2. 域名规范化与白名单增删
assert.strictEqual(cfgMod.normalizeHostname("https://Relay.Example.com/v1/chat"), "relay.example.com");
assert.strictEqual(cfgMod.normalizeHostname("*.evil.com"), "");
assert.strictEqual(cfgMod.normalizeHostname("bad host"), "");
assert.strictEqual(cfgMod.normalizeHostname("https://user:pass@relay.example.com"), "");

const cfg = Object.assign({}, cfgMod.DEFAULT_CFG, { customHosts: [] });
const r1 = cfgMod.addCustomHost(cfg, "https://proxy.ctf.local:8443/v1");
assert.strictEqual(r1.ok, true);
assert.strictEqual(r1.host, "proxy.ctf.local");
assert(cfgMod.isAllowedHost("proxy.ctf.local", cfg.customHosts));
assert(cfgMod.isAllowedHost("api.deepseek.com", cfg.customHosts));
assert(!cfgMod.isAllowedHost("evil.test", cfg.customHosts));

cfgMod.removeCustomHost(cfg, "proxy.ctf.local");
assert(!cfgMod.isAllowedHost("proxy.ctf.local", cfg.customHosts));

// 3. loadCfg 清理遗留密钥但保留 localStorage 对话持久化
const ls = makeStore({
  "hc-ai-local-key-v1": "sk-legacy",
  "hc-ai-sessions-direct-v1": JSON.stringify({ activeId: "s1", list: [{ id: "s1", messages: [{ role: "user", content: "hi" }] }] }),
  "hc-ai-config-v1": JSON.stringify({ preset: "custom", baseUrl: "https://my-relay.example.com/v1", apiKey: "sk-plain" })
});
const loaded = cfgMod.loadCfg(ls);
assert(!Object.prototype.hasOwnProperty.call(ls._map, "hc-ai-local-key-v1"), "应清理遗留 localStorage 密钥");
assert(Object.prototype.hasOwnProperty.call(ls._map, "hc-ai-sessions-direct-v1"), "不应删除 localStorage 对话记录");
assert.strictEqual(loaded.preset, "relay", "旧 custom 预设应迁移为 relay");
assert(loaded.customHosts.includes("my-relay.example.com"), "迁移后应保留旧域名到白名单");
assert(!JSON.parse(ls._map["hc-ai-config-v1"]).apiKey, "saveCfg 不得持久化 apiKey");

// 4. 统一错误边界
const errs = [];
const b = cfgMod.createErrorBoundary((scope, err) => errs.push({ scope, msg: err.message }));
assert.strictEqual(b.safeSync("render", () => { throw new Error("boom"); }, "fallback"), "fallback");
assert.strictEqual(errs.length, 1);
assert.strictEqual(errs[0].scope, "render");

console.log("AI_CONFIG_TESTS_OK");
