/* ============================================================
   HBEU-OSC-CTF AI 助教 — 配置、白名单与统一错误边界模块
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.__hcAiModules = root.__hcAiModules || {};
    root.__hcAiModules.config = factory();
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  var CFG_KEY = "hc-ai-config-v1";
  var HIST_KEY = "hc-ai-history-v1";
  var HIST_KEYS = {
    direct: "hc-ai-history-direct-v1",
    interactive: "hc-ai-history-interactive-v1"
  };
  var SESSIONS_KEYS = {
    direct: "hc-ai-sessions-direct-v1",
    interactive: "hc-ai-sessions-interactive-v1"
  };
  var MAX_SAVED_SESSIONS = 8;
  var MAX_HISTORY = 20;
  var MAX_PAGE_CHARS = 3500;
  var CODE_FOLD_LINES = 18;
  var MAX_CUSTOM_HOSTS = 20;

  var WIDE_KEY = "hc-ai-wide-v1";
  var SIZE_KEY = "hc-ai-panel-size-v1";
  var DOCK_KEY = "hc-ai-dock-v1";
  var DOCK_W_KEY = "hc-ai-dock-w-v1";
  var POS_KEY = "hc-ai-panel-pos-v1";
  var BTN_POS_KEY = "hc-ai-btn-pos-v1";
  var SESSION_KEY = "hc-ai-session-key-v1";
  var LOCAL_KEY = "hc-ai-local-key-v1";
  var LEGACY_VAULT_KEY = "hc-ai-vault-v1";
  var RESP_CACHE_KEY = "hc-ai-resp-cache-v1";
  var OR_PKCE_KEY = "hc-ai-or-pkce-v1";

  // historyChars 只约束本轮附带的历史正文（JS 字符串长度），不是模型 token 上限。
  var TOKEN_TIERS = {
    eco: {
      overviewChars: 600, visibleChars: 450, matchChars: 0,
      skillDomains: 1, skillBudget: 500, refCount: 3, refSnippetChars: 0,
      historyLimit: 4, historyChars: 6000, oldMsgMax: 360, maxTokens: 900
    },
    balanced: {
      overviewChars: 1100, visibleChars: 700, matchChars: 600,
      skillDomains: 1, skillBudget: 1000, refCount: 5, refSnippetChars: 90,
      historyLimit: 6, historyChars: 12000, oldMsgMax: 650, maxTokens: 0
    },
    full: {
      overviewChars: 2000, visibleChars: 1100, matchChars: 900,
      skillDomains: 2, skillBudget: 2600, refCount: 5, refSnippetChars: 280,
      historyLimit: 10, historyChars: 24000, oldMsgMax: 0, maxTokens: 0
    }
  };

  var OFFICIAL_HOSTS = {
    "api.deepseek.com": true,
    "api.siliconflow.cn": true,
    "open.bigmodel.cn": true,
    "api.openai.com": true,
    "openrouter.ai": true,
    "localhost": true,
    "127.0.0.1": true,
    "[::1]": true
  };

  var SECRET_LEAK_RE = /(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{36}|AIza[0-9A-Za-z_-]{35}|-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----)/;

  var PRESETS = [
    { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", needKey: true, keyUrl: "https://platform.deepseek.com/api_keys", keyLabel: "获取 DeepSeek API ↗", tip: "国内直连 · 官方按量计费，性价比高", quickModels: [{ id: "deepseek-chat", label: "DeepSeek-V3" }, { id: "deepseek-reasoner", label: "DeepSeek-R1" }] },
    { id: "siliconflow", name: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-7B-Instruct", needKey: true, keyUrl: "https://cloud.siliconflow.cn/account/ak", keyLabel: "获取硅基流动 API ↗", tip: "国内直连 · 注册送额度，标注「免费」的模型可零成本调用", quickModels: [{ id: "Qwen/Qwen2.5-7B-Instruct", label: "Qwen2.5-7B 免费" }, { id: "THUDM/glm-4-9b-chat", label: "GLM-4-9B 免费" }, { id: "deepseek-ai/DeepSeek-R1-Distill-Qwen-7B", label: "R1-Qwen-7B 免费" }] },
    { id: "zhipu", name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash", needKey: true, keyUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys", keyLabel: "获取智谱 API ↗", tip: "国内直连 · GLM-4-Flash 官方免费模型，1 分钟领 Key 即用", quickModels: [{ id: "glm-4-flash", label: "GLM-4-Flash 免费" }, { id: "glm-4-flashx", label: "GLM-4-FlashX" }] },
    { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", needKey: true, keyUrl: "https://platform.openai.com/api-keys", keyLabel: "获取 OpenAI API ↗", quickModels: [{ id: "gpt-4o-mini", label: "gpt-4o-mini" }] },
    { id: "openrouter", name: "OpenRouter 免费", baseUrl: "https://openrouter.ai/api/v1", model: "openrouter/free", needKey: true, keyUrl: "https://openrouter.ai/keys", keyLabel: "手动获取 Key ↗", oauth: "openrouter", tip: "支持一键登录免复制 Key，openrouter/free 自动路由当前可用免费模型", quickModels: [{ id: "openrouter/free", label: "自动免费路由" }] },
    { id: "relay", name: "自定义 / 中转站", baseUrl: "", model: "", needKey: true, allowCustomBase: true, tip: "兼容 OpenAI 格式中转站：请先在下方「域名白名单」中添加受信任的 HTTPS 域名" },
    { id: "ollama", name: "本地 Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b", needKey: false, keyUrl: "https://ollama.com/download", keyLabel: "下载 Ollama ↗", tip: "本机回环直连 · 零网络依赖、免 API Key", quickModels: [{ id: "qwen2.5:7b", label: "qwen2.5:7b" }, { id: "deepseek-r1:8b", label: "deepseek-r1:8b" }] }
  ];

  var QUICK_PROMPTS_BY_MODE = {
    direct: [
      { label: "总结当前页", desc: "提炼要点与下一步练习", icon: "doc", prompt: "请帮我用要点总结当前页面的核心知识点，并告诉我下一步应该练什么。" },
      { label: "零基础大白话", desc: "通俗拆解原理与术语", icon: "bulb", prompt: "我是零基础新手，请用通俗大白话解释当前页面最核心的原理和概念。" },
      { label: "排查环境报错", desc: "工具与脚本排错引导", icon: "bug", prompt: "我在搭建 CTF 练习环境或跑脚本时遇到报错了，请告诉我应该先提供哪些信息、按什么步骤排查。" },
      { label: "去互动教学练手", desc: "切入互动窗口出题", icon: "check", action: "drill" }
    ],
    interactive: [
      { label: "实战出题练手", desc: "生成微靶题并评判 Payload", icon: "check", action: "drill" },
      { label: "一步步带我学当前页", desc: "按 teach 节拍渐进教学", icon: "bulb", prompt: "请按互动教学节奏，从当前页面最核心的 1 个入门知识点开始，先用简短直觉讲解再给我一个小问题校验。" },
      { label: "给点最小提示", desc: "不剧透答案的思路点拨", icon: "doc", prompt: "我卡住了，请不要直接给答案，先针对我当前思路给 1 条最小提示。" },
      { label: "解析与总结", desc: "输出标准 Payload 与复盘", icon: "bug", prompt: "请给出本题的完整【标准 Payload】、【漏洞成因】、【修复方案】与【举一反三考点】总结。" }
    ]
  };

  var SECTION_NAMES = {
    "hc-start": "快速开始",
    "hc-preface": "前言",
    "hc-misc": "MISC",
    "hc-web": "Web",
    "hc-crypto": "Crypto",
    "hc-reverse": "Reverse",
    "hc-pwn": "Pwn",
    "hc-awd": "AWD",
    "hc-ai": "AI",
    "hc-blockchain": "区块链",
    "hc-appendix": "附录",
    "hc-writeup": "比赛 WP",
    "hc-skill": "技能树"
  };

  var DEFAULT_CFG = {
    preset: "deepseek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    mode: "direct",
    storageMode: "memory",
    tokenTier: "auto",
    usePageCtx: false,
    useSiteRag: false,
    useSkill: true,
    customHosts: []
  };

  function createErrorBoundary(onError) {
    function report(scope, err) {
      if (typeof onError === "function") {
        try { onError(scope, err); } catch (e) {}
      } else if (typeof console !== "undefined" && console.warn) {
        console.warn("[CTF 助教][" + scope + "]", err);
      }
    }
    function safeSync(scope, fn, fallback) {
      try {
        return fn();
      } catch (err) {
        report(scope, err);
        return fallback;
      }
    }
    function safeAsync(scope, fn, fallback) {
      try {
        return Promise.resolve(fn()).catch(function (err) {
          report(scope, err);
          return fallback;
        });
      } catch (err) {
        report(scope, err);
        return Promise.resolve(fallback);
      }
    }
    return { report: report, safeSync: safeSync, safeAsync: safeAsync };
  }

  function getTierProfile(cfg, overrideTier) {
    var t = overrideTier || (cfg && cfg.tokenTier);
    return TOKEN_TIERS[t] || TOKEN_TIERS.balanced;
  }

  function normalizeBaseUrl(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  function extractHost(rawUrl) {
    try {
      return new URL(normalizeBaseUrl(rawUrl)).hostname.toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function isPresetNeedKey(cfg) {
    var p = PRESETS.find(function (item) { return item.id === (cfg && cfg.preset); });
    if (p) return p.needKey;
    return !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test((cfg && cfg.baseUrl) || "");
  }

  function normalizeHostname(raw) {
    var s = String(raw || "").trim();
    if (!s || /[\s*<>'"`\\]/.test(s)) return "";
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      try {
        var parsed = new URL(s);
        if (parsed.username || parsed.password) return "";
        s = parsed.hostname;
      } catch (e) {
        return "";
      }
    } else {
      s = s.split("/")[0].split("?")[0].split("#")[0];
      if (/^\[[^\]]+\](:\d+)?$/.test(s)) {
        s = s.replace(/:\d+$/, "");
      } else if (s.indexOf(":") >= 0) {
        s = s.split(":")[0];
      }
    }
    s = s.toLowerCase().trim();
    if (!s || s.length > 253) return "";
    if (s === "localhost" || s === "[::1]" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) {
      return s;
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(s)) {
      return "";
    }
    return s;
  }

  function sanitizeCustomHosts(list) {
    if (!Array.isArray(list)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length && out.length < MAX_CUSTOM_HOSTS; i++) {
      var h = normalizeHostname(list[i]);
      if (!h || OFFICIAL_HOSTS[h] || seen[h]) continue;
      seen[h] = true;
      out.push(h);
    }
    return out;
  }

  function addCustomHost(cfg, raw) {
    var text = String(raw || "").trim();
    var cur = sanitizeCustomHosts(cfg && cfg.customHosts);
    function invalid(msg) { return { ok: false, msg: msg, customHosts: cur }; }
    if (!text) return invalid("请填写要添加的域名。");
    if (text.includes("*")) return invalid("请填写完整域名，不支持通配符。");
    if (/[?#@]/.test(text)) return invalid("请移除凭据、查询参数和锚点，仅填写域名或 HTTPS 地址。");
    var isUrl = /^https:\/\/[^/]/i.test(text);
    if (!isUrl && /[:/]/.test(text)) return invalid("请填写纯域名，或以 https:// 开头的完整地址。");
    var host = normalizeHostname(text);
    if (!host) return invalid("域名格式不正确，例如 api.example.com。");
    if (OFFICIAL_HOSTS[host]) {
      return { ok: true, host: host, alreadyOfficial: true, msg: "该域名已在默认官方白名单中", customHosts: cur };
    }
    if (cur.indexOf(host) >= 0) {
      return { ok: true, host: host, alreadyAdded: true, msg: "该域名已在自定义白名单中", customHosts: cur };
    }
    if (cur.length >= MAX_CUSTOM_HOSTS) {
      return { ok: false, msg: "自定义白名单最多保留 " + MAX_CUSTOM_HOSTS + " 个域名", customHosts: cur };
    }
    var next = cur.concat([host]);
    if (cfg && typeof cfg === "object") cfg.customHosts = next;
    return { ok: true, host: host, customHosts: next };
  }

  function removeCustomHost(cfg, host) {
    var target = normalizeHostname(host) || String(host || "").toLowerCase().trim();
    var cur = sanitizeCustomHosts(cfg && cfg.customHosts);
    var next = cur.filter(function (item) { return item !== target; });
    if (cfg && typeof cfg === "object") cfg.customHosts = next;
    return next;
  }

  function isAllowedHost(host, customHosts) {
    var h = String(host || "").toLowerCase().trim();
    if (!h) return false;
    if (OFFICIAL_HOSTS[h]) return true;
    var list = Array.isArray(customHosts) ? customHosts : [];
    return list.indexOf(h) >= 0;
  }

  function resolveLocalStorage(storage) {
    if (storage) return storage;
    try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; }
  }

  function saveCfg(cfg, storage, onError) {
    var ls = resolveLocalStorage(storage);
    if (!ls) return false;
    try {
      var clean = Object.assign({}, DEFAULT_CFG, cfg || {});
      delete clean.apiKey;
      clean.customHosts = sanitizeCustomHosts(clean.customHosts);
      ls.setItem(CFG_KEY, JSON.stringify(clean));
      return true;
    } catch (err) {
      if (typeof onError === "function") onError("storage", err);
      return false;
    }
  }

  function loadCfg(storage, onError) {
    var ls = resolveLocalStorage(storage);
    if (ls) {
      [LEGACY_VAULT_KEY, LOCAL_KEY, "hc-ai-key-v1"].forEach(function (k) {
        try { ls.removeItem(k); } catch (e) {}
      });
      try {
        var raw = JSON.parse(ls.getItem(CFG_KEY) || "null");
        if (raw && typeof raw === "object") {
          var hadPlainKey = Object.prototype.hasOwnProperty.call(raw, "apiKey");
          delete raw.apiKey;
          var merged = Object.assign({}, DEFAULT_CFG, raw);
          if (merged.mode === "tutor" || merged.mode === "drill") merged.mode = "interactive";
          else if (merged.mode !== "interactive") merged.mode = "direct";
          if (merged.storageMode !== "session") merged.storageMode = "memory";
          if (merged.preset === "custom") {
            merged.preset = "relay";
            var prevHost = normalizeHostname(merged.baseUrl);
            if (prevHost && !OFFICIAL_HOSTS[prevHost]) {
              merged.customHosts = sanitizeCustomHosts((merged.customHosts || []).concat([prevHost]));
            }
          } else {
            merged.customHosts = sanitizeCustomHosts(merged.customHosts);
          }
          if (merged.tokenTier !== "auto" && merged.tokenTier !== "eco" && merged.tokenTier !== "balanced" && merged.tokenTier !== "full") {
            merged.tokenTier = "auto";
          }
          if (hadPlainKey || raw.storageMode === "vault" || raw.storageMode === "local" || raw.preset === "custom" || raw.mode === "tutor" || raw.mode === "drill") {
            saveCfg(merged, ls, onError);
          }
          return merged;
        }
      } catch (err) {
        if (typeof onError === "function") onError("storage", err);
      }
    }
    return Object.assign({}, DEFAULT_CFG, { customHosts: [] });
  }

  return {
    CFG_KEY: CFG_KEY,
    HIST_KEY: HIST_KEY,
    HIST_KEYS: HIST_KEYS,
    SESSIONS_KEYS: SESSIONS_KEYS,
    MAX_SAVED_SESSIONS: MAX_SAVED_SESSIONS,
    MAX_HISTORY: MAX_HISTORY,
    MAX_PAGE_CHARS: MAX_PAGE_CHARS,
    CODE_FOLD_LINES: CODE_FOLD_LINES,
    MAX_CUSTOM_HOSTS: MAX_CUSTOM_HOSTS,
    WIDE_KEY: WIDE_KEY,
    SIZE_KEY: SIZE_KEY,
    DOCK_KEY: DOCK_KEY,
    DOCK_W_KEY: DOCK_W_KEY,
    POS_KEY: POS_KEY,
    BTN_POS_KEY: BTN_POS_KEY,
    SESSION_KEY: SESSION_KEY,
    LOCAL_KEY: LOCAL_KEY,
    LEGACY_VAULT_KEY: LEGACY_VAULT_KEY,
    RESP_CACHE_KEY: RESP_CACHE_KEY,
    OR_PKCE_KEY: OR_PKCE_KEY,
    TOKEN_TIERS: TOKEN_TIERS,
    OFFICIAL_HOSTS: OFFICIAL_HOSTS,
    SECRET_LEAK_RE: SECRET_LEAK_RE,
    PRESETS: PRESETS,
    QUICK_PROMPTS_BY_MODE: QUICK_PROMPTS_BY_MODE,
    SECTION_NAMES: SECTION_NAMES,
    DEFAULT_CFG: DEFAULT_CFG,
    createErrorBoundary: createErrorBoundary,
    getTierProfile: getTierProfile,
    normalizeBaseUrl: normalizeBaseUrl,
    extractHost: extractHost,
    isPresetNeedKey: isPresetNeedKey,
    normalizeHostname: normalizeHostname,
    sanitizeCustomHosts: sanitizeCustomHosts,
    addCustomHost: addCustomHost,
    removeCustomHost: removeCustomHost,
    isAllowedHost: isAllowedHost,
    loadCfg: loadCfg,
    saveCfg: saveCfg
  };
});
