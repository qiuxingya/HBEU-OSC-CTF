const fs = require("fs");
const path = require("path");
const assert = require("assert");

const rootDir = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), "utf8");

const shellSrc = read("docs/shell/shell.js");
const widgetSrc = read("docs/shell/ai-widget.js");
const networkSrc = read("docs/shell/ai/network.js");
const noteExportSrc = read("docs/shell/ai/note-export.js");
const configSrc = read("docs/shell/ai/config.js");

// 1. 仅点击触发加载 + loading、启动免等待与核心模块预加载
assert(!shellSrc.includes("onSelWake"), "不应在未点击前通过划词自动加载 ai-widget.js");
assert(shellSrc.includes('tip.textContent = "正在加载 CTF 助教…";'), "点击后应展示 loading 提示");
assert(!widgetSrc.includes("__hcAiMinLoadMs"), "模块就绪后应直接挂载");
assert(shellSrc.includes('link.rel = "preload";'), "点击后应并行预加载核心 AI 模块");
assert(widgetSrc.includes("ensureNoteExportModule"), "笔记导出模块应在使用时按需懒加载");

// 2. 顶部专属拖动区
assert(widgetSrc.includes('class="hc-ai-dragbar"'), "应存在面板顶部专属拖动条");
assert(widgetSrc.includes('panel.querySelector("#hcAiDragbar")'), "拖动逻辑应绑定顶部拖动条");

// 3. 所有第三方 fetch 必须禁用凭证、剥离 Referrer、禁用重定向
const checkFetchHardening = (srcText, marker, label) => {
  const blocks = srcText.split(marker).slice(1).map((s) => s.slice(0, 380));
  assert(blocks.length >= 1, "未找到目标 fetch: " + label);
  blocks.forEach((blk) => {
    assert(blk.includes('credentials: "omit"'), label + " 必须禁用凭证");
    assert(blk.includes('referrerPolicy: "no-referrer"'), label + " 必须剥离 Referrer");
    assert(blk.includes('redirect: "error"'), label + " 必须禁用重定向");
  });
};

assert(!widgetSrc.includes('"/chat/completions"'), "聊天、导出笔记和连接测试均应使用统一的网络模块");
assert(widgetSrc.includes("netMod.requestChatCompletion("), "聊天请求应通过网络模块发送");
assert(widgetSrc.includes("netMod.readChatCompletion("), "聊天响应应通过网络模块解析");
checkFetchHardening(widgetSrc, 'fetch("https://openrouter.ai/api/v1/auth/keys"', "widget OpenRouter OAuth");
const reqChatIdx = networkSrc.indexOf("async function requestChatCompletion(opts)");
assert(reqChatIdx >= 0, "未找到 requestChatCompletion");
const reqChatBlk = networkSrc.slice(reqChatIdx, reqChatIdx + 600);
assert(reqChatBlk.includes('credentials: "omit"'), "network chat/completions 必须禁用凭证");
assert(reqChatBlk.includes('referrerPolicy: "no-referrer"'), "network chat/completions 必须剥离 Referrer");
assert(reqChatBlk.includes('redirect: "error"'), "network chat/completions 必须禁用重定向");
checkFetchHardening(networkSrc, 'doFetch("https://openrouter.ai/api/v1/auth/keys"', "OpenRouter OAuth");

// 4. 笔记预览 iframe 沙箱隔离（禁止 allow-same-origin）
assert(noteExportSrc.includes('sandbox="allow-scripts allow-modals"'), "笔记预览回退 iframe 必须启用 sandbox 隔离");
assert(!noteExportSrc.includes("allow-same-origin"), "笔记预览回退 iframe 不得启用 allow-same-origin");

// 5. OpenRouter 弹窗消息同源严格校验
assert(widgetSrc.includes("if (e.origin !== window.location.origin) return;"), "OAuth 弹窗监听必须严格校验同源 origin");
assert(widgetSrc.includes("e.source !== pendingOrAuthWin"), "OAuth 弹窗监听必须校验来源窗口");
assert(shellSrc.includes('postMessage({ type: "hc-ai-or-code", code: orCode }, window.location.origin)'), "OAuth 弹窗回传必须限定 targetOrigin");
assert(!shellSrc.includes('postMessage({ type: "hc-ai-or-code", code: orCode }, "*")'), "不得使用通配符 targetOrigin");

// 6. 密钥安全与自定义白名单管理
assert(configSrc.includes("delete clean.apiKey;"), "saveCfg 不得持久化 apiKey");
assert(widgetSrc.includes('id="hcAiWhitelistInput"'), "设置面板应包含白名单管理输入框");

console.log("AI_WIDGET_SECURITY_TESTS_OK");
