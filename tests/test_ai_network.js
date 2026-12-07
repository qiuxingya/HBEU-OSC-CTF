const assert = require("assert");
const netMod = require("../docs/shell/ai/network.js");

// 1. 官方白名单与自定义中转站域名校验
assert.strictEqual(netMod.validateEndpoint("https://user:pass@api.deepseek.com/v1", "deepseek").ok, false);
assert.strictEqual(netMod.validateEndpoint("https://api.deepseek.com/v1?x=1", "deepseek").ok, false);
assert.strictEqual(netMod.validateEndpoint("https://api.deepseek.com/evil", "deepseek").ok, false);
assert.strictEqual(netMod.validateEndpoint("https://relay.example.com/v1", "relay", []).ok, false, "未加白名单的中转站应拦截");
const relayOk = netMod.validateEndpoint("https://relay.example.com/v1", "relay", ["relay.example.com"]);
assert.strictEqual(relayOk.ok, true, "加入自定义白名单的中转站应放行");
assert.strictEqual(relayOk.host, "relay.example.com");

const dsOk = netMod.validateEndpoint("https://api.deepseek.com/v1", "deepseek");
const olOk = netMod.validateEndpoint("http://127.0.0.1:11434/v1", "ollama");
assert.strictEqual(dsOk.ok, true);
assert.strictEqual(olOk.ok, true);

// 2. Key Host 隔离与明文回环阻断
assert.strictEqual(netMod.resolveAuthHeader("sk-1", "relay.example.com", relayOk), "Bearer sk-1");
assert.strictEqual(netMod.resolveAuthHeader("sk-1", "relay.example.com", dsOk), "");
assert.strictEqual(netMod.resolveAuthHeader("sk-1", "api.deepseek.com", olOk), "");

// 3. OpenRouter PKCE URL 与 SSE 解析
const b64 = netMod.toBase64Url(new Uint8Array([251, 255, 191]));
assert(!/[+/=]/.test(b64));
const authUrl = netMod.buildOpenRouterAuthUrl("https://site.test/?code=old&k=1#h", "chal_abc");
assert(authUrl.startsWith("https://openrouter.ai/auth?"));
assert(!decodeURIComponent(authUrl).includes("code=old"));
assert(authUrl.includes("code_challenge=chal_abc") && authUrl.includes("code_challenge_method=S256"));

let contentAcc = "";
let reasonAcc = "";
const rest = netMod.parseSseChunk(
  'data: {"choices":[{"delta":{"reasoning_content":"思考"}}]}\n' +
  'data: {"choices":[{"delta":{"content":"回答"}}]}\n' +
  'data: [DONE]\npartial',
  (d) => {
    reasonAcc += d.reasoning;
    contentAcc += d.content;
  }
);
assert.strictEqual(reasonAcc, "思考");
assert.strictEqual(contentAcc, "回答");
assert.strictEqual(rest, "partial");

console.log("AI_NETWORK_TESTS_OK");
