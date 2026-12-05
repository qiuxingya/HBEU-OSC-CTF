/* ============================================================
   HBEU-OSC-CTF 全站悬浮窗 AI 助手 ai-widget.js
   纯静态前端 BYOK（OpenAI 兼容接口 + 本地 Ollama），零后端依赖：
   - 视觉与站内 shell.css 极客纸感 / 终端精致风高度统一；
   - 支持「标准 420px ↔ 宽屏 640px」一键切换与整页覆盖式 API 设置视图；
   - 支持「当前页面感知 + 站内 search_index.json 轻量 RAG」；
   - 支持「直答助教 / 启发导师」双教学模式、SSE 流式输出与划词「问 AI」；
   - 非敏感界面配置保存在 localStorage；API Key 默认仅存内存（可选当前标签页 sessionStorage），对话历史仅存 sessionStorage，绝不落盘 localStorage。
   ============================================================ */
(function () {
  "use strict";
  if (window.__hcAiWidget) return;
  window.__hcAiWidget = true;

  var scriptEl = document.currentScript;
  var SITE_ROOT = scriptEl && scriptEl.src
    ? new URL("../", scriptEl.src)
    : new URL("./", window.location.href);

  function siteUrl(path) {
    return new URL(String(path || "").replace(/^\/+/, ""), SITE_ROOT).href;
  }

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
  var MAX_HISTORY = 20;
  var MAX_PAGE_CHARS = 3500;
  var CODE_FOLD_LINES = 18;
  var TOKEN_TIERS = {
    eco: {
      overviewChars: 600, visibleChars: 450, matchChars: 0,
      skillDomains: 1, skillBudget: 500, refCount: 3, refSnippetChars: 0,
      historyLimit: 4, oldMsgMax: 360, maxTokens: 900
    },
    balanced: {
      overviewChars: 1100, visibleChars: 700, matchChars: 600,
      skillDomains: 1, skillBudget: 1000, refCount: 5, refSnippetChars: 90,
      historyLimit: 6, oldMsgMax: 650, maxTokens: 0
    },
    full: {
      overviewChars: 2000, visibleChars: 1100, matchChars: 900,
      skillDomains: 2, skillBudget: 2600, refCount: 5, refSnippetChars: 280,
      historyLimit: 10, oldMsgMax: 0, maxTokens: 0
    }
  };
  function getTierProfile(cfg, overrideTier) {
    var t = overrideTier || (cfg && cfg.tokenTier);
    return TOKEN_TIERS[t] || TOKEN_TIERS.balanced;
  }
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
    useSkill: true
  };

  var ICONS = {
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5L19 10l-5.2 2L12 17l-1.8-5L5 10l5.2-2L12 3z"/><path d="M19 15l.8 2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2z"/></svg>',
    expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    shrink: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    retry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
    dock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
    float: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><rect x="12" y="7" width="6" height="10" rx="1"/></svg>',
    forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="9 12 11 14 15 10"/></svg>',
    bug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="6" width="8" height="13" rx="4"/><path d="M19 10h-3"/><path d="M8 10H5"/><path d="M19 15h-3"/><path d="M8 15H5"/><path d="M9 3l1.5 3"/><path d="M15 3l-1.5 3"/></svg>',
    history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'
  };

  var CSS = `
  @view-transition { navigation: auto; }
  html.hc-ai-page-leaving body {
    opacity: 0; transform: translateY(-4px);
    transition: opacity .16s ease, transform .16s cubic-bezier(.22, 1, .36, 1);
  }

  /* ===================== 全局点击涟漪与图标微动效 ===================== */
  .hc-ai-ripple-host { overflow: hidden; }
  .hc-ai-ripple-rel { position: relative; }
  .hc-ai-ripple {
    position: absolute; border-radius: 50%; pointer-events: none; z-index: 0;
    background: currentColor; opacity: .22; transform: scale(0);
    animation: hc-ai-ripple-go .46s cubic-bezier(.22, 1, .36, 1) forwards;
  }
  @keyframes hc-ai-ripple-go {
    0% { opacity: .26; transform: scale(0); }
    100% { opacity: 0; transform: scale(2.4); }
  }
  .hc-ai-anim-spin-soft svg { animation: hc-ai-kf-spin-soft .42s cubic-bezier(.34, 1.56, .64, 1); }
  @keyframes hc-ai-kf-spin-soft {
    0% { transform: rotate(0deg) scale(.92); }
    100% { transform: rotate(60deg) scale(1); }
  }
  .hc-ai-anim-spin-90 svg { animation: hc-ai-kf-spin-90 .34s cubic-bezier(.34, 1.56, .64, 1); }
  @keyframes hc-ai-kf-spin-90 {
    0% { transform: rotate(-45deg) scale(.85); }
    100% { transform: rotate(90deg) scale(1); }
  }
  .hc-ai-anim-wiggle svg { animation: hc-ai-kf-wiggle .38s cubic-bezier(.34, 1.56, .64, 1); }
  @keyframes hc-ai-kf-wiggle {
    0% { transform: rotate(0deg); }
    35% { transform: rotate(-16deg) scale(1.06); }
    70% { transform: rotate(8deg); }
    100% { transform: rotate(0deg); }
  }
  .hc-ai-anim-pop svg { animation: hc-ai-kf-pop .3s cubic-bezier(.34, 1.56, .64, 1); }
  @keyframes hc-ai-kf-pop {
    0% { transform: scale(.8); }
    55% { transform: scale(1.16); }
    100% { transform: scale(1); }
  }
  .hc-ai-anim-send svg { animation: hc-ai-kf-send .32s cubic-bezier(.34, 1.56, .64, 1); }
  @keyframes hc-ai-kf-send {
    0% { transform: translate(0, 0) scale(.85); }
    50% { transform: translate(2px, -2px) scale(1.1); }
    100% { transform: translate(0, 0) scale(1); }
  }

  /* ===================== 极简圆形悬浮按钮 ===================== */
  #hc-ai-btn {
    position: fixed; right: 24px; bottom: 24px; z-index: 9990;
    width: 44px; height: 44px; padding: 0; border-radius: 50%;
    border: 1px solid rgba(15, 23, 42, .14);
    background: #0f172a; color: #f8fafc;
    cursor: pointer; touch-action: none; user-select: none;
    display: grid; place-items: center;
    box-shadow: 0 8px 22px -6px rgba(15, 23, 42, .45), inset 0 1px 0 rgba(255, 255, 255, .18);
    transition: transform .26s cubic-bezier(.34, 1.56, .64, 1), box-shadow .24s cubic-bezier(.22, 1, .36, 1), background .2s ease;
  }
  #hc-ai-btn:hover {
    transform: translateY(-2px) scale(1.05);
    box-shadow: 0 14px 28px -8px rgba(37, 99, 235, .36), 0 4px 12px -2px rgba(15, 23, 42, .4), inset 0 1px 0 rgba(255, 255, 255, .24);
  }
  #hc-ai-btn:active { transform: scale(.92); }
  #hc-ai-btn:focus-visible { outline: 2px solid var(--accent, #2563eb); outline-offset: 3px; }
  #hc-ai-btn svg {
    width: 18px; height: 18px;
    transition: transform .3s cubic-bezier(.34, 1.56, .64, 1);
  }
  #hc-ai-btn.open svg { transform: rotate(45deg) scale(.94); }
  #hc-ai-btn .fab-dot {
    position: absolute; top: 1px; right: 1px;
    width: 8px; height: 8px; border-radius: 50%; background: #22c55e;
    border: 1.5px solid #fff;
  }
  #hc-ai-btn .fab-dot.nokey {
    background: #f59e0b;
    animation: hc-ai-pulse-warn 2.4s cubic-bezier(.4, 0, .6, 1) infinite;
  }
  @keyframes hc-ai-pulse-warn {
    0%, 100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, .45); }
    50% { box-shadow: 0 0 0 5px rgba(245, 158, 11, 0); }
  }
  #hc-ai-btn.dark {
    background: #111830; color: #e6eaf3; border-color: #293650;
    box-shadow: 0 8px 24px -6px rgba(0, 0, 0, .7), inset 0 1px 0 rgba(255, 255, 255, .1);
  }
  #hc-ai-btn.dark .fab-dot { border-color: #0d1220; }
  #hc-ai-btn.open { transform: scale(.94); }
  #hc-ai-btn.dragging, #hc-ai-panel.dragging {
    transition: none !important; animation: none !important;
  }
  #hc-ai-btn.dragging { cursor: grabbing; }

  /* ===================== 悬浮主面板（复用 shell.css 纸感与深色体系） ===================== */
  #hc-ai-panel {
    --ai-bg: var(--paper, #ffffff);
    --ai-wash: var(--wash, #f8fafc);
    --ai-fg: var(--ink, #0f172a);
    --ai-fg2: var(--ink-2, #475569);
    --ai-muted: var(--ink-3, #94a3b8);
    --ai-line: var(--line, #e6eaf1);
    --ai-accent: var(--accent, #2563eb);
    --ai-accent-soft: var(--accent-soft, #eff6ff);
    --ai-user-bg: #0f172a;
    --ai-user-fg: #ffffff;
    --ai-bot-bg: #f8fafc;
    --ai-code-bg: #0b1120;
    --ai-code-bar: #131c31;
    --ai-code-fg: #e2e8f0;
    --ai-sans: "Inter", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "Segoe UI", system-ui, -apple-system, sans-serif;
    --ai-mono: "JetBrains Mono", "Cascadia Code", "Fira Code", "SFMono-Regular", Consolas, "Microsoft YaHei UI", monospace;
    --ai-spring: cubic-bezier(.22, 1, .36, 1);
    --ai-bounce: cubic-bezier(.34, 1.56, .64, 1);
    --ai-glass: rgba(255, 255, 255, .84);
    --ai-glass-hi: rgba(255, 255, 255, .75);
    position: fixed; right: 24px; bottom: 82px; z-index: 9991;
    width: 420px; max-width: calc(100vw - 24px);
    height: min(640px, calc(100vh - 108px));
    background: var(--ai-bg); color: var(--ai-fg);
    border: 1px solid var(--ai-line); border-radius: 18px;
    box-shadow: 0 26px 64px -20px rgba(15, 23, 42, .32), 0 2px 10px -2px rgba(15, 23, 42, .06), inset 0 1px 0 var(--ai-glass-hi);
    display: flex; flex-direction: column; overflow: hidden;
    transform-origin: bottom right;
    font-family: var(--ai-sans); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
    transition: width .24s var(--ai-spring), height .24s var(--ai-spring), left .24s var(--ai-spring), top .24s var(--ai-spring);
    animation: hc-ai-pop .28s var(--ai-spring);
  }
  #hc-ai-panel.closing {
    opacity: 0; transform: translateY(10px) scale(.96); pointer-events: none;
    transition: opacity .15s ease, transform .15s var(--ai-spring) !important;
  }
  #hc-ai-panel.wide {
    width: min(680px, calc(100vw - 24px)); height: min(780px, calc(100vh - 96px));
  }
  #hc-ai-panel.resizing {
    transition: none !important; animation: none !important; user-select: none;
  }
  @media (min-width: 861px) {
    html.hc-ai-dock-open body {
      padding-right: var(--hc-ai-dock-w, 420px);
      transition: padding-right .18s ease;
    }
    #hc-ai-panel.docked {
      top: 0 !important; right: 0 !important; bottom: 0 !important; left: auto !important;
      height: 100vh !important; max-height: 100vh !important;
      border-radius: 0; border-top: none; border-right: none; border-bottom: none;
      box-shadow: -8px 0 32px -12px rgba(15, 23, 42, .22);
    }
  }
  .hc-ai-rz { position: absolute; z-index: 8; touch-action: none; }
  .hc-ai-rz[data-rz="n"] { top: 0; left: 10px; right: 10px; height: 6px; cursor: ns-resize; }
  .hc-ai-rz[data-rz="s"] { bottom: 0; left: 10px; right: 10px; height: 6px; cursor: ns-resize; }
  .hc-ai-rz[data-rz="e"] { top: 10px; bottom: 10px; right: 0; width: 6px; cursor: ew-resize; }
  .hc-ai-rz[data-rz="w"] { top: 10px; bottom: 10px; left: 0; width: 6px; cursor: ew-resize; }
  .hc-ai-rz[data-rz="nw"] { top: 0; left: 0; width: 12px; height: 12px; cursor: nwse-resize; }
  .hc-ai-rz[data-rz="ne"] { top: 0; right: 0; width: 12px; height: 12px; cursor: nesw-resize; }
  .hc-ai-rz[data-rz="sw"] { bottom: 0; left: 0; width: 12px; height: 12px; cursor: nesw-resize; }
  .hc-ai-rz[data-rz="se"] { bottom: 0; right: 0; width: 12px; height: 12px; cursor: nwse-resize; }
  #hc-ai-panel.docked .hc-ai-rz:not([data-rz="w"]) { display: none; }
  #hc-ai-panel[hidden] { display: none !important; }
  @keyframes hc-ai-pop {
    from { opacity: 0; transform: translateY(14px) scale(.95); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  #hc-ai-panel.dark {
    --ai-bg: #0d1220; --ai-wash: #111830; --ai-fg: #e6eaf3; --ai-fg2: #9aa7bd; --ai-muted: #64748b;
    --ai-line: #232c3f; --ai-accent: #60a5fa; --ai-accent-soft: rgba(96, 165, 250, .13);
    --ai-user-bg: #2563eb; --ai-user-fg: #ffffff; --ai-bot-bg: #131c31;
    --ai-code-bg: #060a14; --ai-code-bar: #0f172a; --ai-code-fg: #e2e8f0;
    --ai-glass: rgba(13, 18, 32, .82); --ai-glass-hi: rgba(148, 163, 184, .14);
    box-shadow: 0 28px 72px -18px rgba(0, 0, 0, .75), 0 0 0 1px rgba(96, 165, 250, .08) inset;
  }

  /* ===================== 极简顶栏 ===================== */
  .hc-ai-head {
    display: flex; align-items: center; gap: 8px; padding: 10px 12px;
    border-bottom: 1px solid var(--ai-line);
    background: var(--ai-glass);
    backdrop-filter: blur(18px) saturate(165%); -webkit-backdrop-filter: blur(18px) saturate(165%);
    box-shadow: inset 0 1px 0 var(--ai-glass-hi);
    flex-shrink: 0; cursor: grab; touch-action: none; user-select: none;
  }
  #hc-ai-panel.dragging .hc-ai-head { cursor: grabbing; }
  .hc-ai-head button, .hc-ai-head a { cursor: pointer; }

  .hc-ai-brand { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hc-ai-brand-name { font-size: 13.5px; font-weight: 700; letter-spacing: -.01em; }
  .hc-ai-dot { width: 6px; height: 6px; border-radius: 50%; background: #22c55e; flex-shrink: 0; }
  .hc-ai-dot.nokey { background: #f59e0b; }

  .hc-ai-mode {
    position: relative; margin-left: auto; display: inline-flex; border: 1px solid var(--ai-line);
    border-radius: 999px; background: var(--ai-wash); padding: 2px; gap: 2px; flex-shrink: 0;
  }
  .hc-ai-mode-pill {
    position: absolute; top: 2px; bottom: 2px; left: 0; z-index: 0;
    border-radius: 999px; background: var(--ai-fg);
    box-shadow: 0 2px 6px -2px rgba(15, 23, 42, .25);
    transition: transform .28s var(--ai-bounce), width .28s var(--ai-spring);
    pointer-events: none;
  }
  #hc-ai-panel.dark .hc-ai-mode-pill { background: var(--ai-accent); }
  .hc-ai-mode button {
    position: relative; z-index: 1;
    border: none; background: transparent; color: var(--ai-fg2); cursor: pointer;
    font-family: var(--ai-sans); font-size: 11px; font-weight: 600; line-height: 1.2;
    padding: 4px 9px; border-radius: 999px;
    transition: color .18s ease, transform .18s var(--ai-bounce);
  }
  .hc-ai-mode button:active { transform: scale(.94); }
  .hc-ai-mode button.on { color: var(--ai-bg); }
  #hc-ai-panel.dark .hc-ai-mode button.on { color: #061224; }

  .hc-ai-actions { display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0; }
  .hc-ai-ico-btn {
    width: 28px; height: 28px; border-radius: 8px; border: 1px solid transparent;
    background: transparent; color: var(--ai-fg2); cursor: pointer;
    display: grid; place-items: center;
    transition: background .16s ease, color .16s ease, border-color .16s ease, transform .18s var(--ai-bounce);
  }
  .hc-ai-ico-btn:active { transform: scale(.9); }
  .hc-ai-ico-btn svg { width: 15px; height: 15px; }
  .hc-ai-ico-btn:hover { background: var(--ai-accent-soft); color: var(--ai-accent); }
  .hc-ai-ico-btn.on { background: var(--ai-accent-soft); color: var(--ai-accent); border-color: var(--ai-accent); }
  .hc-ai-ico-btn:focus-visible { outline: 2px solid var(--ai-accent); outline-offset: 1px; }
  .hc-ai-ico-btn[hidden] { display: none !important; }
  .hc-ai-ico-btn:disabled { opacity: .38; cursor: not-allowed; pointer-events: none; }
  .hc-ai-note-modal {
    position: fixed; inset: 0; z-index: 10010;
    background: rgba(15, 23, 42, .62); backdrop-filter: blur(3px);
    display: flex; align-items: center; justify-content: center; padding: 18px;
  }
  .hc-ai-note-dialog {
    position: relative; width: min(920px, 100%); height: min(90vh, 920px);
    background: #fff; border-radius: 14px; overflow: hidden;
    box-shadow: 0 28px 80px -20px rgba(15, 23, 42, .55);
    display: flex; flex-direction: column;
  }
  .hc-ai-note-frame { width: 100%; height: 100%; border: none; flex: 1; background: #f1f5f9; }
  .hc-ai-note-mclose {
    position: absolute; top: 8px; right: 12px; z-index: 2;
    border: 1px solid rgba(255, 255, 255, .25); background: #1e293b; color: #f8fafc;
    border-radius: 7px; padding: 4px 10px; font-size: 12px; font-weight: 600; cursor: pointer;
  }
  .hc-ai-note-mclose:hover { background: #334155; }

  /* ===================== 主体容器（对话视图 + 一屏紧凑设置视图） ===================== */
  .hc-ai-body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }

  .hc-ai-settings {
    position: absolute; inset: 0; z-index: 5;
    background: var(--ai-bg); display: flex; flex-direction: column;
    animation: hc-ai-drawer-in .24s var(--ai-spring);
  }
  .hc-ai-settings[hidden] { display: none !important; }
  .hc-ai-settings.closing, .hc-ai-hist.closing {
    opacity: 0; transform: translateX(16px) scale(.99); pointer-events: none;
    transition: opacity .16s ease, transform .18s var(--ai-spring) !important;
  }
  @keyframes hc-ai-drawer-in {
    from { opacity: 0; transform: translateX(14px) scale(.99); }
    to { opacity: 1; transform: none; }
  }

  /* ===================== 历史会话抽屉 ===================== */
  .hc-ai-hist {
    position: absolute; inset: 0; z-index: 6;
    background: var(--ai-bg); display: flex; flex-direction: column; overflow: hidden;
    animation: hc-ai-drawer-in .24s var(--ai-spring);
  }
  .hc-ai-hist[hidden] { display: none !important; }
  .hc-ai-hist-head {
    display: flex; align-items: center; gap: 8px; padding: 9px 12px;
    border-bottom: 1px solid var(--ai-line); background: var(--ai-bg); flex-shrink: 0;
  }
  .hc-ai-hist-title { font-size: 12.5px; font-weight: 700; color: var(--ai-fg); }
  .hc-ai-hist-count {
    font-size: 11px; color: var(--ai-muted); background: var(--ai-wash);
    border: 1px solid var(--ai-line); border-radius: 999px; padding: 1px 7px;
  }
  .hc-ai-hist-new {
    margin-left: auto; display: inline-flex; align-items: center; gap: 4px;
    border: 1px solid var(--ai-accent); background: var(--ai-accent-soft); color: var(--ai-accent);
    border-radius: 8px; padding: 4px 9px; font-family: var(--ai-sans);
    font-size: 11.5px; font-weight: 600; line-height: 1.2; cursor: pointer;
  }
  .hc-ai-hist-new svg { width: 12px; height: 12px; }
  .hc-ai-hist-new:hover { opacity: .88; }
  .hc-ai-hist-list {
    flex: 1; overflow-y: auto; padding: 10px 12px 14px;
    display: flex; flex-direction: column; gap: 6px; scrollbar-width: thin;
  }
  .hc-ai-hist-empty {
    margin: 36px 12px; text-align: center; font-size: 12.5px; color: var(--ai-muted); line-height: 1.6;
  }
  .hc-ai-hist-item {
    display: flex; align-items: center; gap: 8px; padding: 9px 10px;
    border: 1px solid var(--ai-line); border-radius: 11px;
    background: var(--ai-bg); cursor: pointer;
    transition: border-color .16s ease, background .16s ease, transform .18s var(--ai-bounce);
  }
  .hc-ai-hist-item:active { transform: scale(.985); }
  .hc-ai-hist-item:hover { border-color: var(--ai-accent); background: var(--ai-wash); }
  .hc-ai-hist-item.active {
    border-color: var(--ai-accent); background: var(--ai-accent-soft);
    box-shadow: inset 3px 0 0 var(--ai-accent);
  }
  .hc-ai-hist-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .hc-ai-hist-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hc-ai-hist-name {
    font-size: 12.8px; font-weight: 600; color: var(--ai-fg);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .hc-ai-hist-badge {
    flex-shrink: 0; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 999px;
    background: var(--ai-accent); color: #fff;
  }
  .hc-ai-hist-meta { font-size: 11px; color: var(--ai-muted); }
  .hc-ai-hist-ops {
    display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0;
    opacity: 0; transition: opacity .12s;
  }
  .hc-ai-hist-item:hover .hc-ai-hist-ops,
  .hc-ai-hist-item:focus-within .hc-ai-hist-ops,
  .hc-ai-hist-item.active .hc-ai-hist-ops { opacity: 1; }
  @media (hover: none) { .hc-ai-hist-ops { opacity: 1; } }
  .hc-ai-hist-op {
    width: 24px; height: 24px; border: 1px solid transparent; border-radius: 7px;
    background: transparent; color: var(--ai-fg2); display: grid; place-items: center;
    cursor: pointer; padding: 0;
  }
  .hc-ai-hist-op svg { width: 13px; height: 13px; }
  .hc-ai-hist-op:hover { background: var(--ai-bg); border-color: var(--ai-line); color: var(--ai-accent); }
  .hc-ai-hist-op.del:hover { color: #dc2626; border-color: rgba(220, 38, 38, .35); }
  .hc-ai-hist-rename {
    width: 100%; border: 1px solid var(--ai-accent); border-radius: 6px;
    background: var(--ai-bg); color: var(--ai-fg); font-family: var(--ai-sans);
    font-size: 12.5px; padding: 3px 7px; outline: none;
  }

  .hc-ai-set-head {
    display: flex; align-items: center; gap: 8px; padding: 9px 12px;
    border-bottom: 1px solid var(--ai-line); background: var(--ai-bg); flex-shrink: 0;
  }
  .hc-ai-back {
    display: inline-flex; align-items: center; gap: 3px; border: 1px solid var(--ai-line);
    background: var(--ai-bg); color: var(--ai-fg); border-radius: 8px;
    padding: 4px 8px 4px 5px; font-family: var(--ai-sans); font-size: 11.5px; font-weight: 600; line-height: 1.2; cursor: pointer;
  }
  .hc-ai-back svg { width: 13px; height: 13px; }
  .hc-ai-back:hover { border-color: var(--ai-accent); color: var(--ai-accent); }
  .hc-ai-set-title { font-size: 12.5px; font-weight: 700; color: var(--ai-fg); }
  .hc-ai-conn-badge {
    margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
    padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 600;
    background: rgba(34, 197, 94, .12); color: #16a34a; border: 1px solid rgba(34, 197, 94, .25);
  }
  .hc-ai-conn-dot { width: 6px; height: 6px; border-radius: 50%; background: #22c55e; }
  .hc-ai-conn-badge.nokey {
    background: rgba(245, 158, 11, .12); color: #d97706; border-color: rgba(245, 158, 11, .28);
  }
  .hc-ai-conn-badge.nokey .hc-ai-conn-dot { background: #f59e0b; }
  #hc-ai-panel.dark .hc-ai-conn-badge { color: #4ade80; }
  #hc-ai-panel.dark .hc-ai-conn-badge.nokey { color: #fbbf24; }

  .hc-ai-set-scroll {
    flex: 1; overflow-y: auto; padding: 12px 13px 14px; scrollbar-width: thin;
    display: flex; flex-direction: column; gap: 11px;
  }
  .hc-ai-set-card {
    background: var(--ai-wash); border: 1px solid var(--ai-line);
    border-radius: 13px; padding: 11px 12px;
  }
  .hc-ai-set-sec {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-bottom: 9px;
  }
  .hc-ai-set-sec-title {
    font-size: 12px; font-weight: 700; color: var(--ai-fg); letter-spacing: .01em;
  }
  .hc-ai-clear-link {
    border: none; background: transparent; padding: 2px 6px; border-radius: 6px;
    font-family: var(--ai-sans); font-size: 11px; font-weight: 600; color: #ef4444; cursor: pointer;
    transition: background .14s;
  }
  .hc-ai-clear-link:hover { background: rgba(239, 68, 68, .12); }
  .hc-ai-clear-link[hidden] { display: none !important; }

  .hc-ai-presets { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 10px; }
  .hc-ai-preset {
    border: 1px solid var(--ai-line); background: var(--ai-bg); color: var(--ai-fg2);
    border-radius: 999px; padding: 4px 10px; font-family: var(--ai-sans); font-size: 11.5px; font-weight: 600; line-height: 1.2; cursor: pointer;
    transition: border-color .14s, background .14s, color .14s, transform .18s var(--ai-bounce);
  }
  .hc-ai-preset:active { transform: scale(.95); }
  .hc-ai-preset:hover { border-color: var(--ai-fg); color: var(--ai-fg); }
  .hc-ai-preset.on {
    border-color: var(--ai-accent); background: var(--ai-accent-soft); color: var(--ai-accent);
  }
  .hc-ai-field { margin-bottom: 9px; }
  .hc-ai-field:last-child { margin-bottom: 0; }
  .hc-ai-field-head {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px;
  }
  .hc-ai-field > label, .hc-ai-field-head > label { display: block; font-size: 11.5px; font-weight: 600; color: var(--ai-fg2); margin-bottom: 4px; }
  .hc-ai-field-head > label { margin-bottom: 0; }
  .hc-ai-field > input {
    width: 100%; box-sizing: border-box; padding: 6.5px 9px; border-radius: 9px;
    border: 1px solid var(--ai-line); background: var(--ai-bg); color: var(--ai-fg);
    font: 12px/1.4 var(--ai-mono); outline: none; transition: border-color .14s, box-shadow .14s;
  }
  .hc-ai-field > input:focus {
    border-color: var(--ai-accent);
    box-shadow: 0 0 0 2px var(--ai-accent-soft);
  }
  .hc-ai-mini-btn {
    border: 1px solid var(--ai-line); background: var(--ai-bg); color: var(--ai-fg2);
    border-radius: 9px; padding: 0 12px; font-family: var(--ai-sans); font-size: 12px; font-weight: 600; line-height: 1; cursor: pointer;
    white-space: nowrap; transition: border-color .14s, color .14s, background .14s, transform .18s var(--ai-bounce);
  }
  .hc-ai-mini-btn:active { transform: scale(.95); }
  .hc-ai-mini-btn:hover { border-color: var(--ai-accent); color: var(--ai-accent); }
  .hc-ai-getkey {
    display: inline-flex; align-items: center; gap: 2px; text-decoration: none;
    font-size: 11px; font-weight: 600; color: var(--ai-accent); padding: 1px 6px;
    border-radius: 6px; background: var(--ai-accent-soft); transition: background .14s, color .14s;
  }
  .hc-ai-getkey[hidden] { display: none !important; }
  .hc-ai-getkey:hover { background: var(--ai-accent); color: #fff; }
  .hc-ai-oauth-btn {
    margin-top: 6px; width: 100%; height: 32px; border-radius: 9px;
    border: 1px solid var(--ai-accent); background: var(--ai-accent-soft); color: var(--ai-accent);
    font-family: var(--ai-sans); font-size: 12px; font-weight: 600; cursor: pointer;
    transition: background .14s, color .14s, transform .18s var(--ai-bounce);
  }
  .hc-ai-oauth-btn[hidden] { display: none !important; }
  .hc-ai-oauth-btn:hover { background: var(--ai-accent); color: #fff; }
  .hc-ai-oauth-btn:active { transform: scale(.98); }
  [data-theme="dark"] .hc-ai-oauth-btn { border-color: rgba(96, 165, 250, .45); }
  .hc-ai-preset-tip { font-size: 11px; color: var(--ai-muted); line-height: 1.45; margin-top: -2px; }
  .hc-ai-preset-tip[hidden] { display: none !important; }
  .hc-ai-model-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
  .hc-ai-model-chips[hidden] { display: none !important; }
  .hc-ai-mchip {
    font-family: var(--ai-sans); font-size: 11px; line-height: 1.25; padding: 3px 8px;
    border-radius: 999px; border: 1px solid var(--ai-line); background: var(--ai-bg);
    color: var(--ai-fg2); cursor: pointer; transition: border-color .14s, color .14s, background .14s;
  }
  .hc-ai-mchip:hover { border-color: var(--ai-accent); color: var(--ai-accent); }
  .hc-ai-mchip.on { border-color: var(--ai-accent); background: var(--ai-accent-soft); color: var(--ai-accent); font-weight: 600; }

  .hc-ai-store-mode { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
  .hc-ai-tier-mode { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
  .hc-ai-cache-tag { font-size: 10.5px; color: var(--ai-muted); margin-right: auto; }
  .hc-ai-store-opt {
    position: relative; border: 1px solid var(--ai-line); background: var(--ai-bg); color: var(--ai-fg2);
    border-radius: 10px; padding: 7px 10px; text-align: left; cursor: pointer;
    transition: border-color .14s, background .14s, box-shadow .14s, transform .18s var(--ai-bounce);
  }
  .hc-ai-store-opt:active { transform: scale(.97); }
  .hc-ai-store-opt:hover { border-color: var(--ai-muted); color: var(--ai-fg); }
  .hc-ai-store-opt.on {
    border-color: var(--ai-accent); background: var(--ai-accent-soft); color: var(--ai-accent);
    box-shadow: 0 0 0 1px var(--ai-accent) inset;
  }
  .hc-ai-store-opt.on::after {
    content: ""; position: absolute; top: 8px; right: 8px;
    width: 6px; height: 6px; border-radius: 50%; background: var(--ai-accent);
  }
  .hc-ai-store-opt .st-t { font-size: 11.5px; font-weight: 700; display: block; padding-right: 10px; }
  .hc-ai-store-opt .st-d { font-size: 10px; opacity: .82; display: block; margin-top: 2px; }

  .hc-ai-switch-list {
    display: flex; flex-direction: column; border-radius: 10px;
    border: 1px solid var(--ai-line); background: var(--ai-bg); overflow: hidden;
  }
  .hc-ai-switch-row {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 8px 10px; margin: 0; cursor: pointer; user-select: none; transition: background .12s;
  }
  .hc-ai-switch-row + .hc-ai-switch-row { border-top: 1px solid var(--ai-line); }
  .hc-ai-switch-row:hover { background: var(--ai-wash); }
  .hc-ai-sw-txt { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .hc-ai-sw-t { font-size: 12px; font-weight: 600; color: var(--ai-fg); }
  .hc-ai-sw-d { font-size: 10.5px; color: var(--ai-muted); }
  .hc-ai-sw { display: inline-block; position: relative; width: 38px; height: 22px; flex-shrink: 0; }
  .hc-ai-sw input {
    position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; padding: 0;
    opacity: 0; cursor: pointer; z-index: 2;
  }
  .hc-ai-sw-track {
    display: block; position: absolute; inset: 0; border-radius: 999px;
    background: #cbd5e1; transition: background .18s ease;
  }
  #hc-ai-panel.dark .hc-ai-sw-track { background: #334155; }
  .hc-ai-sw-track::after {
    content: ""; position: absolute; top: 2px; left: 2px;
    width: 18px; height: 18px; border-radius: 50%; background: #fff;
    box-shadow: 0 1px 3px rgba(15, 23, 42, .28);
    transition: transform .22s cubic-bezier(.34, 1.56, .64, 1);
  }
  .hc-ai-sw input:checked + .hc-ai-sw-track { background: var(--ai-accent); }
  .hc-ai-sw input:checked + .hc-ai-sw-track::after { transform: translateX(16px); }
  .hc-ai-sw input:focus-visible + .hc-ai-sw-track { box-shadow: 0 0 0 2px var(--ai-accent-soft); }

  .hc-ai-privacy { padding: 0 2px; font-size: 11px; color: var(--ai-muted); line-height: 1.45; }

  .hc-ai-set-foot {
    flex-shrink: 0; border-top: 1px solid var(--ai-line);
    background: var(--ai-glass);
    backdrop-filter: blur(18px) saturate(165%); -webkit-backdrop-filter: blur(18px) saturate(165%);
    box-shadow: inset 0 1px 0 var(--ai-glass-hi);
    padding: 9px 13px 10px;
  }
  .hc-ai-status { font-size: 11.5px; color: var(--ai-fg2); margin-bottom: 7px; line-height: 1.4; }
  .hc-ai-status:empty { display: none; margin-bottom: 0; }
  .hc-ai-status.ok { color: #16a34a; }
  .hc-ai-status.err { color: #ef4444; }
  .hc-ai-set-ops { display: flex; align-items: center; gap: 8px; }
  .hc-ai-test-btn { height: 34px; }
  .hc-ai-save {
    flex: 1; height: 34px; border: none; background: var(--ai-fg); color: var(--ai-bg);
    border-radius: 10px; padding: 0 14px; font-family: var(--ai-sans); font-size: 12.5px;
    font-weight: 700; line-height: 1; cursor: pointer; transition: opacity .14s, transform .18s var(--ai-bounce);
  }
  .hc-ai-save:active { transform: scale(.97); }
  #hc-ai-panel.dark .hc-ai-save { background: var(--ai-accent); color: #061224; }
  .hc-ai-save:hover { opacity: .9; }

  /* ===================== 极简消息区与轻巧胶囊 ===================== */
  .hc-ai-msgs {
    flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px;
    scrollbar-width: thin;
  }
  .hc-ai-msgs.hc-ai-slide-l { animation: hc-ai-slide-l .22s var(--ai-spring); }
  @keyframes hc-ai-slide-l {
    from { opacity: .25; transform: translateX(16px); }
    to { opacity: 1; transform: translateX(0); }
  }
  .hc-ai-msgs.hc-ai-slide-r { animation: hc-ai-slide-r .22s var(--ai-spring); }
  @keyframes hc-ai-slide-r {
    from { opacity: .25; transform: translateX(-16px); }
    to { opacity: 1; transform: translateX(0); }
  }
  .hc-ai-msgs.hc-ai-view-fade { animation: hc-ai-view-fade .2s var(--ai-spring); }
  @keyframes hc-ai-view-fade {
    from { opacity: .2; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .hc-ai-welcome {
    padding: 4px 2px; font-size: 13px; color: var(--ai-fg2); line-height: 1.6;
  }
  .hc-ai-welcome strong { color: var(--ai-fg); font-size: 14px; font-weight: 700; display: block; margin-bottom: 3px; }
  .hc-ai-welcome .nokey-tip {
    margin-top: 6px; color: var(--ai-accent); font-size: 12px; font-weight: 600;
    cursor: pointer; display: inline-block; text-decoration: underline;
  }
  .hc-ai-quick { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .hc-ai-chip {
    border: 1px solid var(--ai-line); background: var(--ai-wash); color: var(--ai-fg);
    border-radius: 999px; padding: 5px 11px; font-family: var(--ai-sans); font-size: 12px; font-weight: 600; line-height: 1.2; cursor: pointer;
    transition: border-color .14s, color .14s, background .14s, transform .18s var(--ai-bounce);
  }
  .hc-ai-chip:hover { border-color: var(--ai-accent); color: var(--ai-accent); background: var(--ai-accent-soft); }
  .hc-ai-chip:active { transform: scale(.95); }

  .hc-ai-msg {
    display: flex; flex-direction: column; max-width: 92%;
    animation: hc-ai-msg-in .22s var(--ai-spring);
  }
  @keyframes hc-ai-msg-in {
    from { opacity: 0; transform: translateY(7px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .hc-ai-msg.user { align-self: flex-end; }
  .hc-ai-msg.assistant { align-self: flex-start; max-width: 98%; width: 100%; }

  .hc-ai-bot-meta {
    display: flex; align-items: center; justify-content: flex-end; gap: 4px; margin-bottom: 2px;
    opacity: 0; transition: opacity .15s ease;
  }
  .hc-ai-msg.assistant:hover .hc-ai-bot-meta,
  .hc-ai-msg.assistant:focus-within .hc-ai-bot-meta { opacity: 1; }
  @media (hover: none) { .hc-ai-bot-meta { opacity: .88; } }
  .hc-ai-msg-copy, .hc-ai-msg-regen, .hc-ai-msg-todirect {
    border: none; background: transparent; color: var(--ai-muted); cursor: pointer;
    display: inline-flex; align-items: center; gap: 3px; padding: 1px 5px; border-radius: 5px;
    font-family: var(--ai-sans); font-size: 11px; font-weight: 600; line-height: 1.2; transition: color .14s, background .14s;
  }
  .hc-ai-msg-copy svg, .hc-ai-msg-regen svg, .hc-ai-msg-todirect svg { width: 11px; height: 11px; }
  .hc-ai-msg-copy:hover, .hc-ai-msg-regen:hover, .hc-ai-msg-todirect:hover { color: var(--ai-accent); background: var(--ai-accent-soft); }
  .hc-ai-retry-btn {
    margin-top: 8px; display: inline-flex; align-items: center; gap: 5px;
    padding: 5px 11px; border-radius: 8px; border: 1px solid var(--ai-line);
    background: var(--ai-bg); color: var(--ai-accent); cursor: pointer;
    font-family: var(--ai-sans); font-size: 12px; font-weight: 600;
    transition: border-color .14s, background .14s;
  }
  .hc-ai-retry-btn:hover { border-color: var(--ai-accent); background: var(--ai-accent-soft); }

  .hc-ai-bubble {
    padding: 11px 14px; border-radius: 14px;
    font-family: var(--ai-sans); font-size: 13.8px; line-height: 1.74;
    letter-spacing: .012em; font-weight: 400; font-feature-settings: "cv02", "cv03", "cv04", "cv11";
    word-break: break-word;
  }
  .hc-ai-msg.user .hc-ai-bubble {
    background: var(--ai-user-bg); color: var(--ai-user-fg);
    border-radius: 14px 14px 4px 14px;
  }
  .hc-ai-msg.user .hc-ai-bubble code { background: rgba(255, 255, 255, .16); color: inherit; }
  .hc-ai-msg.user .hc-ai-bubble blockquote {
    border-left-color: rgba(255, 255, 255, .55); background: rgba(255, 255, 255, .1); color: inherit;
  }
  .hc-ai-msg.user .hc-ai-bubble a { color: inherit; text-decoration: underline; }
  .hc-ai-msg.user .hc-ai-bubble h2,
  .hc-ai-msg.user .hc-ai-bubble h3,
  .hc-ai-msg.user .hc-ai-bubble h4,
  .hc-ai-msg.user .hc-ai-bubble h5 { color: inherit; }
  .hc-ai-msg.user .hc-ai-bubble .hc-ai-codewrap { border-color: rgba(255, 255, 255, .18); text-align: left; }
  .hc-ai-msg.user .hc-ai-bubble hr { border-top-color: rgba(255, 255, 255, .25); }
  .hc-ai-msg.assistant .hc-ai-bubble {
    background: var(--ai-bot-bg); color: var(--ai-fg);
    border: 1px solid var(--ai-line); border-radius: 4px 14px 14px 14px;
  }
  .hc-ai-bubble p { margin: 0 0 10px; }
  .hc-ai-bubble p:last-child { margin-bottom: 0; }
  .hc-ai-bubble ul, .hc-ai-bubble ol { margin: 5px 0 10px 20px; padding: 0; }
  .hc-ai-bubble ul { list-style: disc; }
  .hc-ai-bubble ol { list-style: decimal; }
  .hc-ai-bubble li { margin-bottom: 4px; }
  .hc-ai-bubble strong { font-weight: 600; }
  .hc-ai-bubble li.hc-ai-task { list-style: none; margin-left: -14px; display: flex; align-items: flex-start; gap: 6px; }
  .hc-ai-task-box {
    flex-shrink: 0; display: inline-grid; place-items: center;
    width: 14px; height: 14px; margin-top: 3px; border-radius: 4px;
    border: 1px solid var(--ai-line); background: var(--ai-wash);
    font-size: 10px; line-height: 1; color: var(--ai-muted);
  }
  .hc-ai-task-box.checked {
    border-color: var(--ai-accent); background: var(--ai-accent-soft); color: var(--ai-accent); font-weight: 700;
  }
  .hc-ai-bubble h2, .hc-ai-bubble h3, .hc-ai-bubble h4, .hc-ai-bubble h5 {
    margin: 12px 0 6px; font-weight: 700; line-height: 1.4; color: var(--ai-fg);
  }
  .hc-ai-bubble h2:first-child, .hc-ai-bubble h3:first-child, .hc-ai-bubble h4:first-child, .hc-ai-bubble h5:first-child { margin-top: 0; }
  .hc-ai-bubble h2 { font-size: 15.5px; }
  .hc-ai-bubble h3 { font-size: 14.5px; }
  .hc-ai-bubble h4 { font-size: 13.8px; }
  .hc-ai-bubble h5 { font-size: 13px; color: var(--ai-fg2); }
  .hc-ai-bubble blockquote {
    margin: 7px 0; padding: 6px 10px;
    border-left: 3px solid var(--ai-accent); border-radius: 0 8px 8px 0;
    background: var(--ai-wash); color: var(--ai-fg2);
  }
  .hc-ai-bubble hr { border: none; border-top: 1px solid var(--ai-line); margin: 10px 0; }
  .hc-ai-bubble em { font-style: italic; }
  .hc-ai-bubble del { opacity: .68; text-decoration: line-through; }
  .hc-ai-tablewrap {
    margin: 8px 0; overflow-x: auto; border: 1px solid var(--ai-line); border-radius: 9px;
    background: var(--ai-bg);
  }
  .hc-ai-tablewrap table { width: 100%; border-collapse: collapse; font-size: 12.5px; line-height: 1.55; }
  .hc-ai-tablewrap th, .hc-ai-tablewrap td {
    padding: 6px 9px; border-bottom: 1px solid var(--ai-line); border-right: 1px solid var(--ai-line);
    vertical-align: top;
  }
  .hc-ai-tablewrap th:last-child, .hc-ai-tablewrap td:last-child { border-right: none; }
  .hc-ai-tablewrap tr:last-child td { border-bottom: none; }
  .hc-ai-tablewrap th { background: var(--ai-wash); font-weight: 700; color: var(--ai-fg); }

  .hc-ai-think {
    margin: 0 0 8px; border: 1px solid var(--ai-line); border-radius: 9px;
    background: var(--ai-wash); overflow: hidden;
  }
  .hc-ai-think > summary {
    list-style: none; cursor: pointer; padding: 6px 10px;
    font-size: 12px; font-weight: 600; color: var(--ai-muted);
    display: flex; align-items: center; gap: 6px; user-select: none;
  }
  .hc-ai-think > summary::-webkit-details-marker { display: none; }
  .hc-ai-think > summary::before {
    content: "▸"; font-size: 11px; color: var(--ai-accent); transition: transform .15s;
  }
  .hc-ai-think[open] > summary::before { transform: rotate(90deg); }
  .hc-ai-think-body {
    padding: 7px 11px 9px; border-top: 1px solid var(--ai-line);
    font-size: 12.5px; line-height: 1.62; color: var(--ai-fg2);
    max-height: 240px; overflow-y: auto;
  }
  .hc-ai-bubble code {
    font-family: var(--ai-mono); font-size: 12.5px;
    background: rgba(148, 163, 184, .18); padding: 1.5px 5.5px; border-radius: 5px;
  }
  .hc-ai-codewrap {
    position: relative; margin: 9px 0; border-radius: 10px; overflow: hidden;
    border: 1px solid rgba(148, 163, 184, .18); background: var(--ai-code-bg);
  }
  .hc-ai-codebar {
    display: flex; align-items: center; justify-content: space-between;
    padding: 5px 10px; background: var(--ai-code-bar); color: #94a3b8;
    font: 600 11px/1.2 var(--ai-mono); border-bottom: 1px solid rgba(148, 163, 184, .12);
  }
  .hc-ai-copy-code {
    border: 1px solid rgba(255, 255, 255, .14); background: transparent; color: #cbd5e1;
    border-radius: 5px; padding: 2px 7px; font: 600 11px/1.3 var(--ai-sans); cursor: pointer;
  }
  .hc-ai-copy-code:hover { color: #fff; border-color: #60a5fa; }
  .hc-ai-codewrap pre {
    margin: 0; padding: 10px 12px; overflow-x: auto;
    color: var(--ai-code-fg); font: 12.5px/1.62 var(--ai-mono); tab-size: 4;
  }
  .hc-ai-codewrap pre code { background: none; padding: 0; color: inherit; }
  .hc-ai-codewrap.is-collapsed pre { max-height: 290px; overflow-y: hidden; }
  .hc-ai-code-toggle {
    display: block; width: 100%; border: none; border-top: 1px solid rgba(148, 163, 184, .12);
    background: var(--ai-code-bar); color: #93c5fd; cursor: pointer;
    padding: 6px 10px; font-family: var(--ai-sans); font-size: 11.5px; font-weight: 600;
    text-align: center; transition: color .14s, background .14s;
  }
  .hc-ai-codewrap.is-collapsed .hc-ai-code-toggle {
    position: relative; margin-top: -28px; padding-top: 16px; border-top: none;
    background: linear-gradient(180deg, rgba(11, 17, 32, 0) 0%, var(--ai-code-bg) 42%, var(--ai-code-bar) 100%);
  }
  .hc-ai-code-toggle:hover { color: #fff; }
  .hc-ai-math-block { margin: 8px 0; overflow-x: auto; }
  .hc-ai-bubble a { color: var(--ai-accent); text-decoration: underline; }
  .hc-ai-bubble a.hc-ai-intlink {
    display: inline-flex; align-items: center; gap: 3px;
    padding: 1px 6px; margin: 0 1px; border-radius: 6px;
    background: var(--ai-accent-soft); color: var(--ai-accent);
    text-decoration: none; font-weight: 500;
    transition: filter .12s, text-decoration-color .12s;
  }
  .hc-ai-bubble a.hc-ai-intlink::after { content: "→"; font-size: 11px; opacity: .78; }
  .hc-ai-bubble a.hc-ai-intlink:hover { text-decoration: underline; filter: brightness(0.95); }

  .hc-ai-typing {
    position: relative; display: inline-flex; align-items: center; gap: 5px;
    padding: 5px 8px; border-radius: 10px; overflow: hidden;
    background: linear-gradient(90deg, transparent 0%, var(--ai-accent-soft) 50%, transparent 100%);
    background-size: 200% 100%;
    animation: hc-ai-shimmer 1.8s ease-in-out infinite;
  }
  @keyframes hc-ai-shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  .hc-ai-typing span {
    width: 6px; height: 6px; border-radius: 50%; background: var(--ai-accent); opacity: .35;
    animation: hc-ai-bounce 1.15s infinite cubic-bezier(.45, .05, .55, .95);
  }
  .hc-ai-typing span:nth-child(2) { animation-delay: .18s; }
  .hc-ai-typing span:nth-child(3) { animation-delay: .36s; }
  @keyframes hc-ai-bounce {
    0%, 80%, 100% { opacity: .3; transform: translateY(0); }
    40% { opacity: 1; transform: translateY(-3px); }
  }

  .hc-ai-refs {
    margin-top: 7px; display: flex; flex-wrap: wrap; gap: 5px; align-items: center;
    font-size: 11px; color: var(--ai-muted);
  }
  .hc-ai-ref {
    display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px;
    border: 1px solid var(--ai-line); border-radius: 999px; background: var(--ai-bg);
    color: var(--ai-fg2); text-decoration: none; font-size: 11px;
    transition: border-color .14s, color .14s;
  }
  .hc-ai-ref:hover { border-color: var(--ai-accent); color: var(--ai-accent); }
  .hc-ai-ref.skill {
    border-color: var(--ai-accent); background: var(--ai-accent-soft);
    color: var(--ai-accent); font-family: var(--mono, monospace); font-weight: 600;
  }

  /* ===================== 底部极简输入区与引用条 ===================== */
  .hc-ai-foot {
    padding: 10px 12px; border-top: 1px solid var(--ai-line);
    background: var(--ai-glass);
    backdrop-filter: blur(18px) saturate(165%); -webkit-backdrop-filter: blur(18px) saturate(165%);
    box-shadow: inset 0 1px 0 var(--ai-glass-hi);
    flex-shrink: 0;
  }
  .hc-ai-quote {
    display: flex; align-items: center; gap: 7px; margin-bottom: 7px;
    padding: 5px 8px; border-radius: 9px;
    border: 1px solid var(--ai-line); background: var(--ai-wash);
    font-family: var(--ai-sans); font-size: 12px; line-height: 1.4;
    animation: hc-ai-quote-in .2s var(--ai-bounce);
  }
  @keyframes hc-ai-quote-in {
    from { opacity: 0; transform: translateY(5px) scale(.97); }
    to { opacity: 1; transform: none; }
  }
  .hc-ai-quote[hidden] { display: none !important; }
  .hc-ai-quote-badge {
    flex-shrink: 0; padding: 1px 6px; border-radius: 5px;
    background: var(--ai-accent-soft); color: var(--ai-accent);
    font-size: 11px; font-weight: 600;
  }
  .hc-ai-quote-text {
    flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--ai-fg); opacity: .9;
  }
  .hc-ai-quote-close {
    flex-shrink: 0; width: 20px; height: 20px; border: none; border-radius: 5px;
    background: transparent; color: var(--ai-muted); cursor: pointer;
    font-size: 14px; line-height: 1; display: grid; place-items: center;
    transition: background .12s, color .12s;
  }
  .hc-ai-quote-close:hover { background: var(--ai-line); color: var(--ai-fg); }
  .hc-ai-upload-hint {
    display: flex; align-items: center; gap: 6px; margin-bottom: 6px; padding: 0 2px;
    font-family: var(--ai-sans); font-size: 11px; color: var(--ai-muted); line-height: 1.35;
    cursor: pointer; user-select: none; transition: color .14s;
  }
  .hc-ai-upload-hint:hover { color: var(--ai-accent); }
  .hc-ai-composer {
    display: flex; align-items: flex-end; gap: 8px;
    border: 1px solid var(--ai-line); border-radius: 13px; background: var(--ai-wash);
    padding: 6px 6px 6px 11px; transition: border-color .15s, background .15s, box-shadow .15s;
  }
  .hc-ai-composer:focus-within {
    border-color: var(--ai-accent); background: var(--ai-bg);
    box-shadow: 0 0 0 3px var(--ai-accent-soft);
  }
  .hc-ai-input {
    flex: 1; min-height: 24px; max-height: 112px; resize: none; box-sizing: border-box;
    padding: 4px 0; border: none; background: transparent; color: var(--ai-fg);
    font-family: var(--ai-sans); font-size: 13px; line-height: 1.5; outline: none;
  }
  .hc-ai-input::placeholder {
    font-family: var(--ai-sans); font-size: 13px; color: var(--ai-muted); opacity: 1;
  }
  .hc-ai-send {
    width: 34px; height: 34px; border-radius: 9px; border: none;
    background: var(--ai-fg); color: var(--ai-bg); cursor: pointer;
    display: grid; place-items: center; flex-shrink: 0;
    transition: opacity .14s, transform .18s var(--ai-bounce), background .14s;
  }
  #hc-ai-panel.dark .hc-ai-send { background: var(--ai-accent); color: #061224; }
  .hc-ai-send svg { width: 15px; height: 15px; }
  .hc-ai-send:hover { opacity: .9; transform: scale(1.04); }
  .hc-ai-send:active { transform: scale(.92); }
  .hc-ai-send.stop { background: #ef4444 !important; color: #fff !important; }

  /* ===================== 正文划词「问 AI」工具条 ===================== */
  #hc-ai-sel {
    position: fixed; z-index: 9995; padding: 3px; border-radius: 11px;
    border: 1px solid rgba(255, 255, 255, .18);
    background: rgba(15, 23, 42, .82); color: #f8fafc;
    backdrop-filter: blur(16px) saturate(170%); -webkit-backdrop-filter: blur(16px) saturate(170%);
    font-family: var(--ai-sans);
    box-shadow: 0 14px 32px -8px rgba(15, 23, 42, .55), inset 0 1px 0 rgba(255, 255, 255, .14);
    display: inline-flex; align-items: center; gap: 2px;
    animation: hc-ai-sel-pop .2s cubic-bezier(.34, 1.56, .64, 1);
  }
  @keyframes hc-ai-sel-pop {
    from { opacity: 0; transform: translateY(5px) scale(.94); }
    to { opacity: 1; transform: none; }
  }
  #hc-ai-sel[hidden] { display: none !important; }
  .hc-ai-sel-act {
    height: 28px; padding: 0 9px; border: none; border-radius: 7px;
    background: transparent; color: #e2e8f0; cursor: pointer;
    font-family: var(--ai-sans); font-size: 12px; font-weight: 600; line-height: 1;
    display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
    transition: background .12s, color .12s, transform .16s cubic-bezier(.34, 1.56, .64, 1);
  }
  .hc-ai-sel-act:active { transform: scale(.94); }
  .hc-ai-sel-act svg { width: 12px; height: 12px; color: #93c5fd; flex-shrink: 0; }
  .hc-ai-sel-act:hover { background: rgba(59, 130, 246, .28); color: #fff; }
  .hc-ai-sel-act + .hc-ai-sel-act { position: relative; }
  .hc-ai-sel-act + .hc-ai-sel-act::before {
    content: ""; position: absolute; left: -1px; top: 6px; bottom: 6px; width: 1px;
    background: rgba(255, 255, 255, .14);
  }

  @media (max-width: 640px) {
    #hc-ai-btn { right: 14px; bottom: 16px; }
    #hc-ai-panel, #hc-ai-panel.wide {
      left: 12px !important; top: auto !important;
      right: 12px !important; bottom: 72px !important;
      width: calc(100vw - 24px); height: min(78vh, 580px);
    }
    .hc-ai-quick { grid-template-columns: 1fr; }
    .hc-ai-presets { grid-template-columns: repeat(2, 1fr); }
    #hcAiWideBtn, #hcAiDockBtn, .hc-ai-rz { display: none !important; }
  }
  @media (prefers-reduced-motion: reduce) {
    html.hc-ai-page-leaving body,
    #hc-ai-btn, #hc-ai-btn svg, #hc-ai-btn .fab-dot, #hc-ai-panel,
    .hc-ai-mode-pill, .hc-ai-settings, .hc-ai-hist, .hc-ai-msg,
    .hc-ai-msgs, .hc-ai-quote, .hc-ai-ripple,
    .hc-ai-anim-spin-soft svg, .hc-ai-anim-spin-90 svg, .hc-ai-anim-wiggle svg, .hc-ai-anim-pop svg, .hc-ai-anim-send svg,
    .hc-ai-typing, .hc-ai-typing span, #hc-ai-sel {
      animation: none !important; transition: none !important;
    }
  }
  `;

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function loadCfg() {
    try { localStorage.removeItem(LEGACY_VAULT_KEY); } catch (e) {}
    try { localStorage.removeItem(LOCAL_KEY); } catch (e) {}
    try { localStorage.removeItem("hc-ai-key-v1"); } catch (e) {}
    try { localStorage.removeItem(HIST_KEY); } catch (e) {}
    try { localStorage.removeItem(HIST_KEYS.direct); } catch (e) {}
    try { localStorage.removeItem(HIST_KEYS.interactive); } catch (e) {}
    try { localStorage.removeItem(SESSIONS_KEYS.direct); } catch (e) {}
    try { localStorage.removeItem(SESSIONS_KEYS.interactive); } catch (e) {}
    try {
      var raw = JSON.parse(localStorage.getItem(CFG_KEY) || "null");
      if (raw && typeof raw === "object") {
        var hadPlainKey = Object.prototype.hasOwnProperty.call(raw, "apiKey");
        delete raw.apiKey;
        var merged = Object.assign({}, DEFAULT_CFG, raw);
        if (merged.mode === "tutor" || merged.mode === "drill") merged.mode = "interactive";
        else if (merged.mode !== "interactive") merged.mode = "direct";
        if (merged.storageMode !== "session") merged.storageMode = "memory";
        if (merged.preset === "custom") {
          merged.preset = "deepseek";
          merged.baseUrl = DEFAULT_CFG.baseUrl;
        }
        if (merged.tokenTier !== "auto" && merged.tokenTier !== "eco" && merged.tokenTier !== "balanced" && merged.tokenTier !== "full") {
          merged.tokenTier = "auto";
        }
        if (hadPlainKey || raw.storageMode === "vault" || raw.storageMode === "local" || raw.preset === "custom" || raw.mode === "tutor" || raw.mode === "drill") saveCfg(merged);
        return merged;
      }
    } catch (e) {}
    return Object.assign({}, DEFAULT_CFG);
  }

  function saveCfg(cfg) {
    try {
      var clean = Object.assign({}, cfg);
      delete clean.apiKey;
      localStorage.setItem(CFG_KEY, JSON.stringify(clean));
    } catch (e) {}
  }

  /* ---------- API Key 独立存储（仅存内存 / 仅本次标签页，绝不落盘 localStorage） ---------- */
  function loadSessionKey(expectedHost) {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return "";
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || typeof parsed.key !== "string" || typeof parsed.host !== "string") {
        sessionStorage.removeItem(SESSION_KEY);
        return "";
      }
      var targetHost = String(expectedHost || "").toLowerCase();
      if (!targetHost || parsed.host.toLowerCase() !== targetHost) return "";
      return parsed.key;
    } catch (e) {
      try { sessionStorage.removeItem(SESSION_KEY); } catch (err) {}
      return "";
    }
  }

  function saveSessionKey(key, host) {
    try {
      var k = String(key || "").trim();
      var h = String(host || "").toLowerCase().trim();
      if (k && h) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ host: h, key: k }));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  function saveLocalKey() {
    try { localStorage.removeItem(LOCAL_KEY); } catch (e) {}
    try { localStorage.removeItem("hc-ai-key-v1"); } catch (e) {}
  }

  function loadHistory(mode) {
    var m = mode === "interactive" ? "interactive" : "direct";
    var key = HIST_KEYS[m];
    try {
      var raw = sessionStorage.getItem(key);
      if (raw !== null) {
        var arr = JSON.parse(raw || "[]");
        if (Array.isArray(arr)) return arr.slice(-MAX_HISTORY);
      }
    } catch (e) {}
    return [];
  }

  function saveHistory(mode, arr) {
    var m = mode === "interactive" ? "interactive" : "direct";
    try { sessionStorage.setItem(HIST_KEYS[m], JSON.stringify(arr.slice(-MAX_HISTORY))); } catch (e) {}
  }

  function genSessionId() {
    return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }

  function deriveSessionTitle(messages) {
    var list = Array.isArray(messages) ? messages : [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m && m.role === "user" && m.content) {
        var txt = String(m.content)
          .replace(/^【引用[^】]*】\s*/g, "")
          .replace(/```[\s\S]*?```/g, " [代码] ")
          .replace(/\s+/g, " ")
          .trim();
        if (txt) return txt.length > 24 ? (txt.slice(0, 24) + "…") : txt;
      }
    }
    return "新对话";
  }

  function formatSessionTime(ts) {
    if (!ts || typeof ts !== "number") return "";
    var diff = Math.max(0, Date.now() - ts);
    if (diff < 60000) return "刚刚";
    if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前";
    var d = new Date(ts);
    var now = new Date();
    function pad2(n) { return n < 10 ? "0" + n : String(n); }
    var hm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
      return "今天 " + hm;
    }
    return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + hm;
  }

  function saveSessionStore(mode, store) {
    var m = mode === "interactive" ? "interactive" : "direct";
    var safeList = Array.isArray(store && store.list) ? store.list.slice() : [];
    safeList.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (safeList.length > MAX_SAVED_SESSIONS) safeList = safeList.slice(0, MAX_SAVED_SESSIONS);
    var activeId = (store && store.activeId) || null;
    if (activeId && !safeList.some(function (it) { return it && it.id === activeId; })) {
      activeId = null;
    }
    var payload = { activeId: activeId, list: safeList };
    try { sessionStorage.setItem(SESSIONS_KEYS[m], JSON.stringify(payload)); } catch (e) {}
    var activeItem = activeId ? safeList.find(function (it) { return it && it.id === activeId; }) : null;
    saveHistory(m, activeItem && Array.isArray(activeItem.messages) ? activeItem.messages : []);
    return payload;
  }

  function loadSessionStore(mode) {
    var m = mode === "interactive" ? "interactive" : "direct";
    try {
      var raw = sessionStorage.getItem(SESSIONS_KEYS[m]);
      if (raw !== null) {
        var parsed = JSON.parse(raw || "null");
        if (parsed && Array.isArray(parsed.list)) {
          var cleanList = parsed.list
            .filter(function (it) { return it && it.id && Array.isArray(it.messages) && it.messages.length > 0; })
            .map(function (it) {
              return {
                id: String(it.id),
                title: String(it.title || deriveSessionTitle(it.messages)),
                customTitle: Boolean(it.customTitle),
                updatedAt: typeof it.updatedAt === "number" ? it.updatedAt : Date.now(),
                messages: it.messages.slice(-MAX_HISTORY)
              };
            })
            .sort(function (a, b) { return b.updatedAt - a.updatedAt; })
            .slice(0, MAX_SAVED_SESSIONS);
          var act = parsed.activeId && cleanList.some(function (it) { return it.id === parsed.activeId; })
            ? parsed.activeId
            : null;
          return { activeId: act, list: cleanList };
        }
      }
    } catch (e) {}
    var legacyArr = loadHistory(m);
    if (legacyArr.length) {
      var id = genSessionId();
      var migrated = {
        activeId: id,
        list: [{
          id: id,
          title: deriveSessionTitle(legacyArr),
          customTitle: false,
          updatedAt: Date.now(),
          messages: legacyArr.slice(-MAX_HISTORY)
        }]
      };
      return saveSessionStore(m, migrated);
    }
    return { activeId: null, list: [] };
  }

  function upsertSessionInStore(store, sessionId, messages) {
    var cur = store && Array.isArray(store.list) ? store : { activeId: null, list: [] };
    var msgs = Array.isArray(messages) ? messages.slice(-MAX_HISTORY) : [];
    if (!msgs.length) {
      return { store: { activeId: sessionId || null, list: cur.list.slice() }, activeId: sessionId || null };
    }
    var list = cur.list.slice();
    var targetId = sessionId || genSessionId();
    var now = Date.now();
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === targetId) { idx = i; break; }
    }
    if (idx >= 0) {
      var prev = list[idx];
      var nextTitle = prev.customTitle
        ? prev.title
        : ((!prev.title || prev.title === "新对话") ? deriveSessionTitle(msgs) : prev.title);
      list[idx] = {
        id: targetId,
        title: nextTitle,
        customTitle: Boolean(prev.customTitle),
        updatedAt: now,
        messages: msgs
      };
    } else {
      list.unshift({
        id: targetId,
        title: deriveSessionTitle(msgs),
        customTitle: false,
        updatedAt: now,
        messages: msgs
      });
    }
    list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (list.length > MAX_SAVED_SESSIONS) list = list.slice(0, MAX_SAVED_SESSIONS);
    return { store: { activeId: targetId, list: list }, activeId: targetId };
  }

  function renameSessionInStore(store, sessionId, newTitle) {
    var cur = store && Array.isArray(store.list) ? store : { activeId: null, list: [] };
    var clean = String(newTitle || "").replace(/\s+/g, " ").trim().slice(0, 36);
    if (!clean) return cur;
    var list = cur.list.map(function (it) {
      if (it && it.id === sessionId) {
        return {
          id: it.id,
          title: clean,
          customTitle: true,
          updatedAt: it.updatedAt,
          messages: it.messages
        };
      }
      return it;
    });
    return { activeId: cur.activeId, list: list };
  }

  function deleteSessionInStore(store, sessionId) {
    var cur = store && Array.isArray(store.list) ? store : { activeId: null, list: [] };
    var list = cur.list.filter(function (it) { return it && it.id !== sessionId; });
    var nextActive = cur.activeId === sessionId ? (list[0] ? list[0].id : null) : cur.activeId;
    return { activeId: nextActive, list: list };
  }

  function loadRespCache() {
    try {
      var obj = JSON.parse(sessionStorage.getItem(RESP_CACHE_KEY) || "{}");
      if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
    } catch (e) {}
    return {};
  }

  function saveRespCache(map) {
    try {
      var keys = Object.keys(map || {});
      if (keys.length > 24) {
        keys.sort(function (a, b) { return (map[a].ts || 0) - (map[b].ts || 0); });
        keys.slice(0, keys.length - 24).forEach(function (k) { delete map[k]; });
      }
      sessionStorage.setItem(RESP_CACHE_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  function siteIsDark() {
    var el = document.documentElement;
    if (el.dataset.theme) return el.dataset.theme === "dark";
    if (el.dataset.mdColorScheme) return el.dataset.mdColorScheme === "slate";
    if (document.body && document.body.dataset.mdColorScheme) {
      return document.body.dataset.mdColorScheme === "slate";
    }
    return false;
  }

  function resolveMarkdownHref(rawHref) {
    var href = String(rawHref || "").replace(/&amp;/g, "&").trim();
    if (!href) return null;
    if (/^(?:javascript|vbscript|data):/i.test(href)) return null;
    if (href.charAt(0) === "#") {
      return { href: href, internal: true };
    }
    if (/^https?:\/\//i.test(href)) {
      try {
        var u = new URL(href);
        if (u.origin === SITE_ROOT.origin && u.pathname.indexOf(SITE_ROOT.pathname) === 0) {
          return { href: u.href, internal: true };
        }
        return { href: href, internal: false };
      } catch (e) {
        return null;
      }
    }
    var cleaned = href.replace(/^site:/i, "").replace(/^\/+/, "");
    if (!cleaned || /(?:^|\/)\.\.(?:\/|$)/.test(cleaned) || /^[a-z][a-z0-9+.-]*:/i.test(cleaned)) {
      return null;
    }
    if (/[\s<>'"]/.test(cleaned)) return null;
    return { href: siteUrl(cleaned), internal: true };
  }

  function renderInlineMarkdown(raw) {
    var inlineCodes = [];
    var text = String(raw || "").replace(/`([^`\n]+)`/g, function (_, code) {
      var idx = inlineCodes.length;
      inlineCodes.push("<code>" + esc(code) + "</code>");
      return "@@INLINECODE_" + idx + "@@";
    });

    var inlineMaths = [];
    text = text.replace(/\\\(([\s\S]+?)\\\)|\$(\S[^\$\n]*?\S|\S)\$(?!\d)/g, function (full) {
      var idx = inlineMaths.length;
      inlineMaths.push(esc(full));
      return "@@INLINEMATH_" + idx + "@@";
    });

    text = esc(text);
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (_, alt) {
      var label = String(alt || "").trim();
      return label ? "[已拦截外部图片: " + label + "]" : "[已拦截外部图片]";
    });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (full, label, rawHref) {
      var resolved = resolveMarkdownHref(rawHref);
      if (!resolved) return label;
      if (resolved.internal) {
        return '<a class="hc-ai-intlink" href="' + esc(resolved.href) + '">' + label + "</a>";
      }
      return '<a href="' + esc(resolved.href) + '" target="_blank" rel="noopener noreferrer nofollow">' + label + "</a>";
    });
    text = text.replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>");
    text = text.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/~~([^~\n]+?)~~/g, "<del>$1</del>");
    text = text.replace(/\*([^*\n]+?)\*/g, "<em>$1</em>");

    text = text.replace(/@@INLINEMATH_(\d+)@@/g, function (_, idx) {
      return inlineMaths[Number(idx)] || "";
    });
    return text.replace(/@@INLINECODE_(\d+)@@/g, function (_, idx) {
      return inlineCodes[Number(idx)] || "";
    });
  }

  function splitTableCells(line) {
    var s = String(line || "").trim();
    if (s.charAt(0) === "|") s = s.slice(1);
    if (s.charAt(s.length - 1) === "|") s = s.slice(0, -1);
    var cells = [];
    var cur = "";
    var inCode = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === "\\" && i + 1 < s.length && s.charAt(i + 1) === "|") {
        cur += "|";
        i++;
        continue;
      }
      if (ch === "`") inCode = !inCode;
      if (ch === "|" && !inCode) {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableSepLine(line) {
    return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(String(line || ""));
  }

  function renderCodeWrapHtml(lang, code) {
    var safeCode = String(code || "");
    var lineCount = safeCode ? safeCode.split("\n").length : 0;
    var fold = lineCount > CODE_FOLD_LINES;
    return '<div class="hc-ai-codewrap' + (fold ? " is-collapsed" : "") + '">' +
      '<div class="hc-ai-codebar"><span>' + esc((lang || "code").toLowerCase()) + "</span>" +
      '<button type="button" class="hc-ai-copy-code">复制</button></div>' +
      "<pre><code>" + esc(safeCode) + "</code></pre>" +
      (fold ? '<button type="button" class="hc-ai-code-toggle" data-lines="' + lineCount + '">展开全部（' + lineCount + " 行）</button>" : "") +
      "</div>";
  }

  function renderMarkdown(md) {
    var lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    var html = [];
    var listType = "";
    var paraLines = [];
    var quoteLines = [];

    function flushList() {
      if (listType) {
        html.push("</" + listType + ">");
        listType = "";
      }
    }
    function flushPara() {
      if (paraLines.length) {
        html.push("<p>" + paraLines.map(renderInlineMarkdown).join("<br>") + "</p>");
        paraLines = [];
      }
    }
    function flushQuote() {
      if (quoteLines.length) {
        html.push("<blockquote>" + quoteLines.map(renderInlineMarkdown).join("<br>") + "</blockquote>");
        quoteLines = [];
      }
    }
    function flushAll() {
      flushPara();
      flushQuote();
      flushList();
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];

      var fence = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`~]*)\s*$/);
      if (fence) {
        flushAll();
        var fenceChar = fence[1].charAt(0);
        var fenceLen = fence[1].length;
        var lang = fence[2] || "code";
        var codeLines = [];
        var j = i + 1;
        for (; j < lines.length; j++) {
          var closeM = lines[j].match(/^\s*(`{3,}|~{3,})\s*$/);
          if (closeM && closeM[1].charAt(0) === fenceChar && closeM[1].length >= fenceLen) {
            break;
          }
          codeLines.push(lines[j]);
        }
        html.push(renderCodeWrapHtml(lang, codeLines.join("\n")));
        i = j;
        continue;
      }

      if (line.indexOf("|") >= 0 && i + 1 < lines.length && isTableSepLine(lines[i + 1])) {
        flushAll();
        var headers = splitTableCells(line);
        var seps = splitTableCells(lines[i + 1]);
        var aligns = headers.map(function (_, colIdx) {
          var sp = (seps[colIdx] || "").trim();
          if (/^:-+:$/.test(sp)) return "center";
          if (/^-+:$/.test(sp)) return "right";
          return "left";
        });
        var tbl = '<div class="hc-ai-tablewrap"><table><thead><tr>' +
          headers.map(function (cell, colIdx) {
            return '<th style="text-align:' + aligns[colIdx] + '">' + renderInlineMarkdown(cell) + "</th>";
          }).join("") + "</tr></thead><tbody>";
        var r = i + 2;
        while (r < lines.length && lines[r].trim() && lines[r].indexOf("|") >= 0 && !/^\s*(?:```|~~~|#{1,4}\s|>)/.test(lines[r])) {
          var rowCells = splitTableCells(lines[r]);
          tbl += "<tr>" + headers.map(function (_, colIdx) {
            return '<td style="text-align:' + aligns[colIdx] + '">' + renderInlineMarkdown(rowCells[colIdx] || "") + "</td>";
          }).join("") + "</tr>";
          r++;
        }
        tbl += "</tbody></table></div>";
        html.push(tbl);
        i = r - 1;
        continue;
      }

      var mathOpen = line.match(/^\s*(\$\$|\\\[)\s*(.*)$/);
      if (mathOpen) {
        var mEnd = mathOpen[1] === "$$" ? "$$" : "\\]";
        var mRest = mathOpen[2] || "";
        var endPos = mRest.indexOf(mEnd);
        if (endPos >= 0 && mRest.slice(endPos + mEnd.length).trim() === "") {
          flushAll();
          html.push('<div class="hc-ai-math-block">' + esc(line.trim()) + "</div>");
          continue;
        }
        if (!mRest.trim() || endPos < 0) {
          flushAll();
          var mLines = [line];
          var mj = i + 1;
          for (; mj < lines.length; mj++) {
            mLines.push(lines[mj]);
            if (lines[mj].indexOf(mEnd) >= 0) break;
          }
          html.push('<div class="hc-ai-math-block">' + esc(mLines.join("\n")) + "</div>");
          i = mj;
          continue;
        }
      }

      if (!line.trim()) {
        flushAll();
        continue;
      }

      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
        flushAll();
        html.push("<hr>");
        continue;
      }

      var headM = line.match(/^(#{1,4})\s+(.+)$/);
      if (headM) {
        flushAll();
        var tagNum = Math.min(5, headM[1].length + 1);
        html.push("<h" + tagNum + ">" + renderInlineMarkdown(headM[2].trim()) + "</h" + tagNum + ">");
        continue;
      }

      var quoteM = line.match(/^\s*>\s?(.*)$/);
      if (quoteM) {
        flushPara();
        flushList();
        quoteLines.push(quoteM[1]);
        continue;
      }

      var ulM = line.match(/^\s*[-*+]\s+(.+)$/);
      if (ulM) {
        flushPara();
        flushQuote();
        if (listType !== "ul") {
          flushList();
          listType = "ul";
          html.push("<ul>");
        }
        var taskM = ulM[1].match(/^\[([ xX])\]\s+(.+)$/);
        if (taskM) {
          var checked = taskM[1].toLowerCase() === "x";
          html.push('<li class="hc-ai-task"><span class="hc-ai-task-box' + (checked ? " checked" : "") + '">' + (checked ? "✓" : "") + "</span><span>" + renderInlineMarkdown(taskM[2]) + "</span></li>");
        } else {
          html.push("<li>" + renderInlineMarkdown(ulM[1]) + "</li>");
        }
        continue;
      }

      var olM = line.match(/^\s*\d+\.\s+(.+)$/);
      if (olM) {
        flushPara();
        flushQuote();
        if (listType !== "ol") {
          flushList();
          listType = "ol";
          html.push("<ol>");
        }
        html.push("<li>" + renderInlineMarkdown(olM[1]) + "</li>");
        continue;
      }

      flushQuote();
      flushList();
      paraLines.push(line);
    }

    flushAll();
    return html.join("");
  }

  function splitThinkTags(content, reasoning) {
    var rawContent = String(content || "");
    var rawReason = String(reasoning || "");
    if (!rawReason && /^\s*<think>/i.test(rawContent)) {
      var trimmed = rawContent.replace(/^\s*<think>/i, "");
      var endIdx = trimmed.search(/<\/think>/i);
      if (endIdx >= 0) {
        return {
          reasoning: trimmed.slice(0, endIdx).trim(),
          content: trimmed.slice(endIdx + 8).replace(/^\s+/, ""),
          inThinkTag: false
        };
      }
      return {
        reasoning: trimmed.trim(),
        content: "",
        inThinkTag: true
      };
    }
    return {
      reasoning: rawReason.trim(),
      content: rawContent,
      inThinkTag: false
    };
  }

  function renderAssistantHtml(content, reasoning, opts) {
    var split = splitThinkTags(content, reasoning);
    var parts = [];
    if (split.reasoning) {
      var isThinking = Boolean(opts && opts.thinking) || split.inThinkTag;
      var shouldOpen = isThinking ? true : Boolean(opts && opts.forceOpen);
      var label = isThinking ? "正在深度思考…" : "已深度思考（点击展开）";
      parts.push(
        '<details class="hc-ai-think"' + (shouldOpen ? " open" : "") + ">" +
          "<summary>" + esc(label) + "</summary>" +
          '<div class="hc-ai-think-body">' + renderMarkdown(split.reasoning) + "</div>" +
        "</details>"
      );
    }
    if (split.content) {
      parts.push(renderMarkdown(split.content));
    }
    return parts.join("");
  }

  var katexLoadPromise = null;
  function ensureKatexLoaded() {
    if (typeof window.renderMathInElement === "function") return Promise.resolve(true);
    if (katexLoadPromise) return katexLoadPromise;
    katexLoadPromise = new Promise(function (resolve) {
      if (!document.querySelector('link[href*="katex"]')) {
        var lk = document.createElement("link");
        lk.rel = "stylesheet";
        lk.href = "https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css";
        document.head.appendChild(lk);
      }
      function loadScript(src, cb) {
        var s = document.createElement("script");
        s.src = src;
        s.onload = function () { cb(true); };
        s.onerror = function () { cb(false); };
        document.head.appendChild(s);
      }
      function loadAuto() {
        loadScript("https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/contrib/auto-render.min.js", function (ok) {
          resolve(ok && typeof window.renderMathInElement === "function");
        });
      }
      if (window.katex) loadAuto();
      else loadScript("https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.js", function (ok) {
        if (ok) loadAuto();
        else resolve(false);
      });
    });
    return katexLoadPromise;
  }

  function renderBubbleMath(el) {
    if (!el) return;
    var txt = el.textContent || "";
    if (txt.indexOf("$") < 0 && txt.indexOf("\\(") < 0 && txt.indexOf("\\[") < 0) return;
    ensureKatexLoaded().then(function (ok) {
      if (!ok || !el.isConnected) return;
      try {
        window.renderMathInElement(el, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "$", right: "$", display: false },
            { left: "\\(", right: "\\)", display: false },
            { left: "\\[", right: "\\]", display: true }
          ],
          throwOnError: false,
          ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"]
        });
      } catch (e) {}
    });
  }

  /* ---------- 当前页与划词局部语境抽取 ---------- */
  function cleanBlockText(el) {
    if (!el) return "";
    var clone = el.cloneNode(true);
    clone.querySelectorAll("script, style, .hc-copy, #__comments").forEach(function (n) { n.remove(); });
    return (clone.innerText || clone.textContent || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function getNearestHeadingPath(el, root) {
    if (!el || !root) return "";
    var headings = Array.prototype.slice.call(root.querySelectorAll("h1, h2, h3, h4"));
    var stack = [];
    for (var i = 0; i < headings.length; i++) {
      var h = headings[i];
      if (h === el || h.contains(el)) {
        var lvlSelf = parseInt(h.tagName.slice(1), 10) || 4;
        while (stack.length && stack[stack.length - 1].level >= lvlSelf) stack.pop();
        stack.push({ level: lvlSelf, text: cleanBlockText(h).replace(/[#¶]+\s*$/, "").trim() });
        break;
      }
      var pos = h.compareDocumentPosition(el);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
        var lvl = parseInt(h.tagName.slice(1), 10) || 4;
        while (stack.length && stack[stack.length - 1].level >= lvl) stack.pop();
        var t = cleanBlockText(h).replace(/[#¶]+\s*$/, "").trim();
        if (t) stack.push({ level: lvl, text: t });
      } else {
        break;
      }
    }
    return stack.slice(-3).map(function (item) { return item.text; }).filter(Boolean).join(" > ");
  }

  function extractSelectionContext(anchorNode, focusNode, selectedText) {
    var node = anchorNode || focusNode;
    if (!node || !node.closest) return null;
    var root = node.closest(".hc-article, main, .wrap, article, .md-content");
    if (!root) return null;

    var blockEl = (anchorNode && anchorNode.closest && anchorNode.closest("pre, blockquote, li, p, td, th, dd, dt, h1, h2, h3, h4, h5, h6")) ||
      (focusNode && focusNode.closest && focusNode.closest("pre, blockquote, li, p, td, th, dd, dt, h1, h2, h3, h4, h5, h6"));
    if (blockEl && !root.contains(blockEl)) blockEl = null;

    var headingPath = getNearestHeadingPath(blockEl || node, root);
    var blockText = blockEl ? cleanBlockText(blockEl) : "";
    if (blockText.length > 1000) {
      var anchorIdx = selectedText ? blockText.indexOf(selectedText.slice(0, 32)) : -1;
      if (anchorIdx > 300) {
        var s = Math.max(0, anchorIdx - 400);
        blockText = (s > 0 ? "…" : "") + blockText.slice(s, s + 980) + (s + 980 < blockText.length ? "…" : "");
      } else {
        blockText = blockText.slice(0, 980) + "…";
      }
    }

    var beforeText = "";
    var afterText = "";
    if (blockEl) {
      var allBlocks = Array.prototype.slice.call(root.querySelectorAll("h1, h2, h3, h4, p, pre, blockquote, li, table"));
      var blocks = allBlocks.filter(function (b) {
        if (b === blockEl) return true;
        if (b.contains(blockEl) || blockEl.contains(b)) return false;
        return !b.querySelector("p, pre, blockquote, table");
      });
      var idx = blocks.indexOf(blockEl);
      if (idx > 0) {
        var prevParts = [];
        for (var p = Math.max(0, idx - 2); p < idx; p++) {
          var pt = cleanBlockText(blocks[p]);
          if (pt) prevParts.push(pt);
        }
        beforeText = prevParts.join("\n").slice(-450);
      }
      if (idx >= 0 && idx < blocks.length - 1) {
        var nextParts = [];
        for (var n = idx + 1; n <= Math.min(blocks.length - 1, idx + 2); n++) {
          var nt = cleanBlockText(blocks[n]);
          if (nt) nextParts.push(nt);
        }
        afterText = nextParts.join("\n").slice(0, 450);
      }
    }

    return {
      headingPath: headingPath,
      blockText: blockText,
      beforeText: beforeText,
      afterText: afterText
    };
  }

  var cachedPageClean = { path: "", title: "", raw: "" };
  function extractPageContext(queryText, opts) {
    var prof = (opts && opts.profile) || TOKEN_TIERS.balanced;
    var skipDyn = Boolean(opts && opts.skipDynamic);
    var curPath = window.location.pathname;
    var container = document.querySelector(".hc-article") || document.querySelector("main") || document.querySelector(".wrap") || document.querySelector("article") || document.querySelector(".md-content");
    if (!container) return { title: (document.title || "").trim(), url: curPath, text: "", visibleHeading: "", visibleText: "", matchedSnippet: "" };

    if (cachedPageClean.path !== curPath || !cachedPageClean.raw) {
      var title = (document.querySelector(".hc-article h1, main h1") || {}).textContent || document.title || "";
      cachedPageClean = {
        path: curPath,
        title: title.trim(),
        raw: cleanBlockText(container)
      };
    }
    var fullRaw = cachedPageClean.raw;

    /* 1. 视口当前正在阅读的段落与所属章节 */
    var visibleHeading = "";
    var visibleText = "";
    if (!skipDyn && prof.visibleChars > 0) {
      var visibleParts = [];
      var visibleLen = 0;
      var viewBlocks = container.querySelectorAll("h1, h2, h3, h4, p, pre, blockquote, li");
      for (var i = 0; i < viewBlocks.length; i++) {
        var el = viewBlocks[i];
        if (el.querySelector("p, pre, blockquote")) continue;
        var r = el.getBoundingClientRect();
        if (r.height <= 0 || r.bottom <= 40 || r.top >= window.innerHeight - 40) continue;
        if (!visibleHeading) visibleHeading = getNearestHeadingPath(el, container);
        var bt = cleanBlockText(el);
        if (!bt) continue;
        if (visibleLen + bt.length > prof.visibleChars) {
          var remain = prof.visibleChars - visibleLen;
          if (remain > 60) visibleParts.push(bt.slice(0, remain) + "…");
          break;
        }
        visibleParts.push(bt);
        visibleLen += bt.length + 1;
      }
      visibleText = visibleParts.join("\n");
    }

    /* 2. 提问关键词在当前页的局部命中窗口 */
    var matchedSnippet = "";
    if (!skipDyn && prof.matchChars > 0 && queryText && fullRaw.length > prof.overviewChars) {
      var terms = extractTerms(queryText);
      if (terms.length) {
        var lower = fullRaw.toLowerCase();
        var bestPos = -1;
        var bestScore = 0;
        for (var k = 0; k < terms.length; k++) {
          var pos = lower.indexOf(terms[k], 200);
          if (pos >= 0) {
            var localWin = lower.slice(Math.max(0, pos - 220), pos + 220);
            var localHits = 0;
            for (var m = 0; m < terms.length; m++) {
              if (localWin.indexOf(terms[m]) >= 0) localHits++;
            }
            if (localHits > bestScore) {
              bestScore = localHits;
              bestPos = pos;
            }
          }
        }
        if (bestPos >= 0) {
          var halfWin = Math.floor(prof.matchChars / 2);
          var start = Math.max(0, bestPos - halfWin);
          var end = Math.min(fullRaw.length, bestPos + halfWin);
          matchedSnippet = (start > 0 ? "…" : "") + fullRaw.slice(start, end).trim() + (end < fullRaw.length ? "…" : "");
        }
      }
    }

    /* 3. 页面固定头部概览（同页同档位下保持恒定，便于命中云端 Prefix Cache） */
    var overviewLimit = (opts && opts.overviewCharsOverride) || prof.overviewChars || MAX_PAGE_CHARS;
    var overview = fullRaw;
    if (overview.length > overviewLimit) {
      overview = overview.slice(0, overviewLimit) + "\n…（页面概览已截断）";
    }

    return {
      title: cachedPageClean.title,
      url: curPath,
      text: overview,
      visibleHeading: visibleHeading,
      visibleText: visibleText,
      matchedSnippet: matchedSnippet
    };
  }

  function extractPageOutlineForNote(maxOverviewChars) {
    var container = document.querySelector(".hc-article") || document.querySelector("main") || document.querySelector(".wrap") || document.querySelector("article") || document.querySelector(".md-content");
    var outlineLines = [];
    if (container) {
      var headings = container.querySelectorAll("h2, h3");
      for (var i = 0; i < headings.length && outlineLines.length < 24; i++) {
        var h = headings[i];
        var txt = String(h.textContent || "").replace(/[¶#]+$/, "").replace(/\s+/g, " ").trim();
        if (!txt) continue;
        outlineLines.push((h.tagName === "H3" ? "  - " : "- ") + txt);
      }
    }
    var ctx = extractPageContext("", { skipDynamic: true, overviewCharsOverride: maxOverviewChars || 1000 });
    return {
      outline: outlineLines.join("\n"),
      overview: (ctx && ctx.text) || ""
    };
  }

  /* ---------- 站内轻量前端 RAG（复用 search/search_index.json） ---------- */
  var searchIndexCache = null;
  var searchIndexPromise = null;

  function loadSiteIndex() {
    if (searchIndexCache) return Promise.resolve(searchIndexCache);
    if (searchIndexPromise) return searchIndexPromise;
    searchIndexPromise = fetch(siteUrl("search/search_index.json"))
      .then(function (r) { if (!r.ok) throw new Error("index " + r.status); return r.json(); })
      .then(function (data) {
        searchIndexCache = (data.docs || []).map(function (d) {
          return {
            location: d.location || "",
            title: d.title || "",
            text: (d.text || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
          };
        });
        return searchIndexCache;
      })
      .catch(function () { return []; });
    return searchIndexPromise;
  }

  function extractTerms(query) {
    var cleaned = String(query || "").toLowerCase().replace(/[，。？！、：；""''（）()\[\]{}<>,.?!:;]/g, " ");
    var tokens = cleaned.split(/\s+/).filter(function (t) { return t.length >= 2; });
    var cjk = cleaned.match(/[\u4e00-\u9fa5]{2,}/g) || [];
    cjk.forEach(function (seg) {
      if (seg.length <= 4) { tokens.push(seg); return; }
      for (var i = 0; i < seg.length - 1; i += 2) {
        tokens.push(seg.slice(i, i + 2));
      }
    });
    return Array.from(new Set(tokens)).slice(0, 12);
  }

  function searchSiteRefs(query, maxCount) {
    var limit = maxCount || 5;
    var terms = extractTerms(query);
    if (!terms.length) return Promise.resolve([]);
    return loadSiteIndex().then(function (docs) {
      if (!docs.length) return [];
      var scored = [];
      for (var i = 0; i < docs.length; i++) {
        var d = docs[i];
        var tl = d.title.toLowerCase();
        var xl = d.text.toLowerCase();
        var score = 0;
        var firstPos = -1;
        for (var j = 0; j < terms.length; j++) {
          var term = terms[j];
          if (tl.indexOf(term) >= 0) score += 25;
          var pos = xl.indexOf(term);
          if (pos >= 0) {
            score += 6;
            if (firstPos < 0 || pos < firstPos) firstPos = pos;
          }
        }
        if (score > 0) {
          var start = Math.max(0, firstPos - 40);
          scored.push({
            title: d.title || d.location,
            location: d.location,
            url: siteUrl(d.location),
            snippet: d.text.slice(start, start + 320),
            score: score
          });
        }
      }
      scored.sort(function (a, b) { return b.score - a.score; });
      var seenPage = {};
      var top = [];
      for (var k = 0; k < scored.length && top.length < limit; k++) {
        var pageKey = scored[k].location.split("#")[0];
        if (seenPage[pageKey]) continue;
        seenPage[pageKey] = true;
        var seg = pageKey.replace(/^\/+/, "").split("/")[0];
        scored[k].section = SECTION_NAMES[seg] || "";
        top.push(scored[k]);
      }
      return top;
    });
  }

  /* ---------- Hello CTF 技能树（helloctf-skill）两阶段路由与按需加载 ---------- */
  var skillRouterCache = null;
  var skillRouterPromise = null;
  var skillBundleCache = {};

  var SKILL_ALIAS = {
    "sqli": ["sql", "sql-injection", "注入"],
    "sql": ["sql-injection", "注入"],
    "xss": ["xss", "跨站"],
    "ssti": ["ssti", "模板注入", "python", "jinja"],
    "ssrf": ["ssrf", "内网"],
    "xxe": ["xxe", "xml"],
    "rce": ["rce", "命令执行", "php"],
    "jwt": ["jwt", "auth-bypass", "认证"],
    "idor": ["logic-vuln", "越权"],
    "rsa": ["rsa", "模", "素数"],
    "ecc": ["ecc", "椭圆曲线"],
    "aes": ["aes", "分组密码"],
    "rc4": ["rc4", "流密码"],
    "lcg": ["lcg", "伪随机"],
    "mt19937": ["mt19937", "梅森"],
    "z3": ["z3", "约束"],
    "rop": ["rop", "ret2", "栈溢出"],
    "heap": ["heap", "堆", "tcache", "fastbin"],
    "fmt": ["format", "格式化字符串"],
    "pcap": ["traffic", "pcap", "流量"],
    "stego": ["stego", "隐写", "lsb"],
    "ida": ["ida", "静态", "动态"],
    "move": ["move", "sui", "aptos"]
  };

  function loadSkillRouter() {
    if (skillRouterCache) return Promise.resolve(skillRouterCache);
    if (skillRouterPromise) return skillRouterPromise;
    skillRouterPromise = fetch(siteUrl("hc-skill/skill_router.json"))
      .then(function (r) { if (!r.ok) throw new Error("skill_router " + r.status); return r.json(); })
      .catch(function () { return null; })
      .then(function (data) { skillRouterCache = data; return data; });
    return skillRouterPromise;
  }

  function loadSkillBundle(dirId) {
    if (skillBundleCache[dirId]) return Promise.resolve(skillBundleCache[dirId]);
    return fetch(siteUrl("hc-skill/bundles/" + dirId + ".json"))
      .then(function (r) { if (!r.ok) throw new Error("bundle " + r.status); return r.json(); })
      .then(function (data) { skillBundleCache[dirId] = data || {}; return skillBundleCache[dirId]; })
      .catch(function () { return {}; });
  }

  function expandSkillTerms(query) {
    var base = extractTerms(query);
    var rawLower = String(query || "").toLowerCase();
    var extra = [];
    Object.keys(SKILL_ALIAS).forEach(function (k) {
      if (rawLower.indexOf(k) >= 0) {
        extra.push(k);
        SKILL_ALIAS[k].forEach(function (v) { extra.push(v); });
      }
    });
    return Array.from(new Set(base.concat(extra))).slice(0, 18);
  }

  function routeHelloCtfSkill(query, pageCtx, opts) {
    var terms = expandSkillTerms(query);
    var pathHint = ((pageCtx && pageCtx.url) || window.location.pathname || "").toLowerCase();
    var maxDoms = (opts && opts.maxDomains) || 2;
    var skillBudget = (opts && opts.budget) || 2800;
    return loadSkillRouter().then(function (router) {
      if (!router || !Array.isArray(router.domains)) return { skills: [], contextText: "" };

      var dirScoreMap = {};
      (router.directions || []).forEach(function (d) {
        var score = 0;
        var idLow = d.id.toLowerCase();
        var hay = (d.label + " " + d.triggers).toLowerCase();
        if (pathHint.indexOf("hc-" + idLow) >= 0) score += 12;
        terms.forEach(function (t) {
          if (t === idLow) score += 18;
          else if (hay.indexOf(t) >= 0) score += 7;
        });
        dirScoreMap[d.id] = { dir: d, score: score };
      });

      var domScored = [];
      router.domains.forEach(function (dom) {
        var score = 0;
        var slugLow = dom.slug.toLowerCase();
        var titleLow = dom.title.toLowerCase();
        var trigLow = (dom.triggers + " " + (dom.tags || "")).toLowerCase();
        if (pathHint.indexOf("/" + dom.dir + "/" + slugLow) >= 0) score += 20;
        if (dirScoreMap[dom.dir] && dirScoreMap[dom.dir].score > 0) {
          score += Math.min(8, Math.floor(dirScoreMap[dom.dir].score / 3));
        }
        terms.forEach(function (t) {
          if (slugLow === t || titleLow === t) score += 35;
          else if (slugLow.indexOf(t) >= 0 || titleLow.indexOf(t) >= 0) score += 20;
          if (trigLow.indexOf(t) >= 0) score += 8;
        });
        if (score >= 12) {
          domScored.push({ dom: dom, score: score });
        }
      });

      domScored.sort(function (a, b) { return b.score - a.score; });
      var picked = domScored.slice(0, maxDoms).map(function (item) { return item.dom; });

      if (picked.length) {
        var dirsNeeded = Array.from(new Set(picked.map(function (d) { return d.dir; })));
        return Promise.all(dirsNeeded.map(loadSkillBundle)).then(function (bundles) {
          var byDir = {};
          dirsNeeded.forEach(function (id, idx) { byDir[id] = bundles[idx] || {}; });
          var skills = [];
          var blocks = [];
          var budget = skillBudget;
          picked.forEach(function (d) {
            var entry = (byDir[d.dir] && byDir[d.dir][d.slug]) || null;
            skills.push({
              label: "SKILL · " + d.dir.toUpperCase() + " / " + d.title,
              location: d.url,
              url: siteUrl(d.url)
            });
            if (entry && entry.content && budget > 150) {
              var body = entry.content.slice(0, Math.min(1400, budget));
              budget -= body.length;
              blocks.push("### [" + d.dir.toUpperCase() + "] " + entry.title + "\n" + body);
            }
          });
          return { skills: skills, contextText: blocks.join("\n\n") };
        });
      }

      var bestDir = Object.keys(dirScoreMap)
        .map(function (k) { return dirScoreMap[k]; })
        .sort(function (a, b) { return b.score - a.score; })[0];
      if (bestDir && bestDir.score >= 12 && bestDir.dir.guide) {
        return {
          skills: [{
            label: "SKILL · " + bestDir.dir.id.toUpperCase() + " 起手指南",
            location: bestDir.dir.url,
            url: siteUrl(bestDir.dir.url)
          }],
          contextText: "### " + bestDir.dir.label + " 通用起手流程\n" + bestDir.dir.guide
        };
      }
      return { skills: [], contextText: "" };
    });
  }

  function buildStableSystemPrompt(cfg, pageCtx) {
    var parts = [
      "你是 HBEU-OSC-CTF（湖北工程学院开放原子社团网络安全与 CTF 学习站）的 AI 学习助教。",
      "请全程使用简体中文回答，逻辑清晰、面向高校零基础或进阶 CTF 学习者，遵守合法合规与授权靶场原则。请使用规范的 Markdown（标题、有序/无序列表、表格、引用块、带语言标识的代码块）组织回答，结构清晰易读。"
    ];
    if (cfg.mode === "interactive") {
      parts.push(
        "当前处于【互动教学模式】（融合 GitHub `teach` skill 教学法与实战微靶闭环）：\n" +
        "1. ZPD 目标校准（Understand & Calibrate）：先用 1 句话确认学习者当前卡点与基础（若未说明则按零基础/入门起点），每次只聚焦 1 个核心微知识点，不一次倾倒整章或完整 Exploit。\n" +
        "2. 最小必要知识节拍（One Concept Beat）：每次讲解只给推进下一步所需的最小原理与直觉（不超过 3~5 句话或 1 段精简伪代码），讲完立刻抛出 1 个轻量验证问题或微靶任务。\n" +
        "3. 知识-实践反馈闭环（Teach-Practice Loop）：当学习者请求「实战出题练手」或学完一个概念时，只出 1 道聚焦单一考点的微靶题，必须包含【题目背景与目标】、【题目源码/密文与过滤规则】、【提交格式】，严禁提前泄露答案。\n" +
        "4. 主动校验与渐进支架（Active Validation & Scaffolding）：当学习者提交推理或 Payload 时，首行必须明确标注「✅ 利用成功」、「⚠️ 部分绕过」或「❌ 未触发」，逐行模拟过滤或执行后的实际效果；未命中时只指明卡点并给 1 条最小提示（不直接替写完整答案），只有确认掌握或学习者明确要求「解析与总结」时，才输出【标准 Payload】、【漏洞成因】、【修复方案】与【举一反三考点】。\n" +
        "5. 信源锚定（Source-Grounded）：涉及本站教程或 `helloctf-skill` 检索内容时，优先引用对应页面路径与核验命令，不编造不存在的命令或页面。"
      );
    } else {
      parts.push(
        "当前处于【直答助教模式】：直接给出清晰结论与原理解释；仅在问题涉及实操或排错时补充必要的代码/命令片段，不涉及则直接省略，不硬凑空小节。"
      );
    }
    if (cfg.tokenTier === "eco") {
      parts.push(
        "当前开启【省流模式】：请直奔核心结论与关键要点，省略寒暄铺垫；仅在需要实操时给精简代码或命令，不涉及命令时不要额外输出「无命令」类空段落。"
      );
    }
    if (cfg.usePageCtx && pageCtx && pageCtx.text) {
      parts.push(
        "【当前浏览页面】标题：" + pageCtx.title + "\n" +
        "正文概览：\n" + pageCtx.text + "\n" +
        "当学习者提到「这里」「这段」「上面」「为什么这样写」等指代时，优先依据本页概览与下方附带的当前语境作答。"
      );
    }
    return parts.join("\n\n");
  }

  function buildDynamicTurnContext(cfg, pageCtx, refs, skillCtx, selectionCtx, effectiveTier) {
    var prof = getTierProfile(cfg, effectiveTier);
    var parts = [];
    if (cfg && cfg.tokenTier === "auto" && effectiveTier === "eco") {
      parts.push("[本轮请精炼作答：直奔核心结论，省略寒暄铺垫；仅在涉及实操时附必要命令或代码，不要硬凑「最小关键命令：无」等空小节]");
    }
    if (selectionCtx && selectionCtx.text) {
      var selLines = [selectionCtx.fromInteractive ? "【来自互动教学窗口的疑问片段】" : "【学习者选中文本的局部上下文语境】"];
      if (selectionCtx.headingPath) selLines.push("所在章节：" + selectionCtx.headingPath);
      selLines.push("选中内容：\n" + selectionCtx.text);
      if (selectionCtx.blockText && selectionCtx.blockText !== selectionCtx.text) {
        selLines.push((selectionCtx.fromInteractive ? "互动窗口原回复上下文：\n" : "所在完整段落/代码块：\n") + selectionCtx.blockText);
      }
      if (selectionCtx.beforeText) selLines.push("前文语境：\n" + selectionCtx.beforeText);
      if (selectionCtx.afterText) selLines.push("后文语境：\n" + selectionCtx.afterText);
      selLines.push(selectionCtx.fromInteractive
        ? "学习者在互动教学做题或引导过程中对以上内容感到困惑，切到直答窗口求助。请直接、透彻、通俗地把该概念、提示或代码逻辑讲明白（无需卖关子），方便学习者理解后回到互动窗口继续练习。"
        : "请紧密结合上述前文铺垫、所在章节与后文代码来解释学习者选中的内容或回答其追问，准确解析代词与上下文指代，不要脱离当前教程语境泛泛而谈。"
      );
      parts.push(selLines.join("\n"));
    }
    if (cfg.usePageCtx && pageCtx) {
      if (pageCtx.visibleText) {
        parts.push(
          "【当前视口正在阅读的位置】" + (pageCtx.visibleHeading ? "章节：" + pageCtx.visibleHeading + "\n" : "\n") +
          "可见内容：\n" + pageCtx.visibleText
        );
      }
      if (pageCtx.matchedSnippet) {
        parts.push(
          "【当前页与提问最相关的上下文片段】\n" + pageCtx.matchedSnippet
        );
      }
    }
    if (cfg.useSkill && skillCtx && skillCtx.contextText) {
      parts.push(
        "【Hello CTF 技能树（helloctf-skill 已按考点路由加载）】以下为最匹配的攻防知识域与利用手法，请优先依据其考点清单与思路作答：\n" +
        skillCtx.contextText
      );
    }

    var jumpItems = [];
    var seenJump = {};
    function pushJumpItem(title, loc, section, snippet) {
      var cleanLoc = String(loc || "").replace(/^\/+/, "");
      if (!cleanLoc) return;
      var dedupKey = cleanLoc.split("#")[0];
      if (seenJump[dedupKey]) return;
      seenJump[dedupKey] = true;
      jumpItems.push({ title: title, location: cleanLoc, section: section || "", snippet: snippet || "" });
    }
    if (cfg.useSiteRag && refs && refs.length) {
      refs.forEach(function (r) {
        pushJumpItem(r.title, r.location, r.section, r.snippet);
      });
    }
    if (cfg.useSkill && skillCtx && Array.isArray(skillCtx.skills)) {
      skillCtx.skills.forEach(function (s) {
        var rel = s.location || (s.url && s.url.indexOf(SITE_ROOT.href) === 0 ? s.url.slice(SITE_ROOT.href.length) : "");
        pushJumpItem(s.label, rel, "技能树", "");
      });
    }
    if (jumpItems.length) {
      parts.push(
        "【站内可跳转知识点链接清单（真实路径，严禁编造）】\n" +
        jumpItems.slice(0, 6).map(function (item, idx) {
          var snip = prof.refSnippetChars > 0 && item.snippet ? item.snippet.slice(0, prof.refSnippetChars) : "";
          return (idx + 1) + ". " + (item.section ? "[" + item.section + "] " : "") + item.title +
            " — 链接路径：" + item.location +
            (snip ? "（摘录：" + snip + "）" : "");
        }).join("\n") + "\n" +
        "在回答中提及相关知识点、前置基础或延伸教程时，请直接在正文对应位置使用 Markdown 站内超链接格式 `[知识点名称](链接路径)` 方便一键跳转；只能使用上述清单中的真实路径，严禁编造。"
      );
    }
    return parts.join("\n\n");
  }

  function isShortFollowUp(content, prevHistoryLen, selectionCtx) {
    if (selectionCtx || prevHistoryLen < 2) return false;
    var s = String(content || "").trim();
    if (!s || s.length > 48) return false;
    return !/(总结|当前页|出题|微靶|完整|系统|讲透)/.test(s);
  }

  function resolveEffectiveTier(cfg, content, prevHistoryLen, selectionCtx, opts) {
    var configured = cfg && cfg.tokenTier;
    if (configured === "eco" || configured === "balanced" || configured === "full") {
      return configured;
    }
    var s = String(content || "").trim();
    var lineCount = s ? s.split("\n").length : 0;
    if (/(总结当前页|全面|完整解析|详细总结|全篇|对比)/.test(s) || s.length > 360 || (s.indexOf("```") >= 0 && lineCount >= 8)) {
      return "full";
    }
    if (
      isShortFollowUp(s, prevHistoryLen, selectionCtx) ||
      (selectionCtx && !selectionCtx.isCode && String(selectionCtx.text || "").length <= 50 && s.length <= 120) ||
      (prevHistoryLen >= 8 && s.length <= 100 && !(opts && opts.isDrill))
    ) {
      return "eco";
    }
    return "balanced";
  }

  function compactMessageContent(raw, maxLen) {
    var text = String(raw || "");
    text = text.replace(/```([\w+-]*)\n([\s\S]*?)```/g, function (full, lang, body) {
      var lines = body.replace(/\n$/, "").split("\n");
      if (lines.length <= 10) return full;
      return "```" + lang + "\n" + lines.slice(0, 4).join("\n") +
        "\n// ...（已省略 " + (lines.length - 6) + " 行历史代码）\n" +
        lines.slice(-2).join("\n") + "\n```";
    });
    if (maxLen > 0 && text.length > maxLen) {
      var head = Math.max(80, Math.floor(maxLen * 0.7));
      var tail = Math.max(40, Math.floor(maxLen * 0.2));
      text = text.slice(0, head) + "\n…（历史消息已精简）…\n" + text.slice(-tail);
    }
    return text;
  }

  function compactHistoryForApi(historyWithoutCurrent, currentContent, dynamicCtx, cfg, effectiveTier) {
    var prof = getTierProfile(cfg, effectiveTier);
    var slice = (historyWithoutCurrent || []).slice(-prof.historyLimit);
    var msgs = slice.map(function (m, idx) {
      var isRecent = idx >= slice.length - 2;
      var body = (!isRecent && prof.oldMsgMax > 0)
        ? compactMessageContent(m.content, prof.oldMsgMax)
        : m.content;
      return { role: m.role, content: body };
    });
    var userFinal = dynamicCtx ? (currentContent + "\n\n---\n" + dynamicCtx) : currentContent;
    msgs.push({ role: "user", content: userFinal });
    return msgs;
  }

  function buildFallbackNoteMarkdown(historyArr, pageTitle, noteHint, extraCtx) {
    var list = Array.isArray(historyArr) ? historyArr : [];
    var parts = [
      "# " + (pageTitle || "CTF 互动教学") + " · 学习笔记",
      noteHint ? ("> " + noteHint) : "",
      "## 对话记录与要点整理"
    ].filter(Boolean);
    var round = 0;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m || !m.content) continue;
      if (m.role === "user") {
        round++;
        parts.push("### 第 " + round + " 轮 · 学习者提问 / Payload\n\n" + m.content);
      } else {
        parts.push("### 助教引导与评判\n\n" + m.content);
      }
    }
    var directList = (extraCtx && Array.isArray(extraCtx.directHistory)) ? extraCtx.directHistory : [];
    var validDirect = directList.filter(function (m) { return m && m.content; }).slice(-8);
    if (validDirect.length) {
      parts.push("## 关联直答补充问答");
      var dRound = 0;
      for (var j = 0; j < validDirect.length; j++) {
        var dm = validDirect[j];
        if (dm.role === "user") {
          dRound++;
          parts.push("### 直答第 " + dRound + " 问\n\n" + dm.content);
        } else {
          parts.push("### 直答解答\n\n" + dm.content);
        }
      }
    }
    var refs = (extraCtx && Array.isArray(extraCtx.refsAndSkills)) ? extraCtx.refsAndSkills : [];
    if (refs.length) {
      var refLines = refs.slice(0, 8).map(function (r) {
        return "- [" + r.title + "](" + r.url + ")";
      });
      parts.push("## 关联站内教程\n\n" + refLines.join("\n"));
    }
    return parts.join("\n\n");
  }

  function buildNoteRequestMessages(historyArr, pageTitle, refsAndSkills, extraCtx) {
    var list = Array.isArray(historyArr) ? historyArr : [];
    extraCtx = extraCtx || {};
    var budget = 20000;
    var items = [];
    var roundNo = 0;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m || (!m.content && !m.reasoning)) continue;
      if (m.role === "user") roundNo++;
      var roleLabel = m.role === "user"
        ? ("【第 " + roundNo + " 轮 · 学习者】")
        : ("【第 " + (roundNo || 1) + " 轮 · CTF 助教】");
      var rawBody = String(m.content || "");
      items.push({
        role: m.role,
        label: roleLabel,
        raw: rawBody,
        text: roleLabel + "\n" + rawBody
      });
    }

    function totalChars(arr) {
      var sum = 0;
      for (var k = 0; k < arr.length; k++) {
        if (!arr[k].omitted) sum += arr[k].text.length + 7;
      }
      return sum;
    }

    if (totalChars(items) > budget) {
      for (var p = 0; p < items.length; p++) {
        var it = items[p];
        var isEdge = p < 2 || p >= items.length - 6;
        if (it.role === "user") {
          if (it.raw.length > 2500) {
            it.text = it.label + "\n" + compactMessageContent(it.raw, 2500);
          }
        } else if (!isEdge && it.raw.length > 950) {
          it.text = it.label + "\n" + compactMessageContent(it.raw, 950);
        }
      }
    }

    if (totalChars(items) > budget && items.length > 8) {
      for (var q = 2; q < items.length - 6 && totalChars(items) > budget; q++) {
        if (items[q].role !== "user" && items[q].raw.length > 420) {
          items[q].text = items[q].label + "\n" + compactMessageContent(items[q].raw, 420);
        }
      }
      for (var r = 2; r < items.length - 6 && totalChars(items) > budget; r++) {
        if (items[r].role !== "user") {
          items[r].omitted = true;
        }
      }
      for (var s = 2; s < items.length - 6 && totalChars(items) > budget; s++) {
        if (!items[s].omitted) {
          items[s].omitted = true;
        }
      }
    }

    var serialized = [];
    var omittedCount = 0;
    for (var u = 0; u < items.length; u++) {
      if (items[u].omitted) {
        omittedCount++;
        continue;
      }
      if (omittedCount > 0) {
        serialized.push("…（中间已省略 " + omittedCount + " 条较早辅助消息，首尾与关键记录已保留）…");
        omittedCount = 0;
      }
      serialized.push(items[u].text);
    }
    if (omittedCount > 0) {
      serialized.push("…（已省略 " + omittedCount + " 条辅助消息）…");
    }

    var directList = Array.isArray(extraCtx.directHistory) ? extraCtx.directHistory : [];
    var directValid = directList.filter(function (dm) { return dm && dm.content; }).slice(-8);
    var directParts = [];
    var directBudget = 4500;
    for (var d = directValid.length - 1; d >= 0; d--) {
      var dm = directValid[d];
      var dLabel = dm.role === "user" ? "【直答 · 学习者】" : "【直答 · 助教】";
      var dBody = String(dm.content || "");
      if (dBody.length > 900) dBody = compactMessageContent(dBody, 900);
      var dEntry = dLabel + "\n" + dBody;
      if (directBudget - dEntry.length < 0 && directParts.length > 0) break;
      directBudget -= dEntry.length;
      directParts.unshift(dEntry);
    }

    var refLines = (refsAndSkills || []).slice(0, 8).map(function (item, idx) {
      return (idx + 1) + ". [" + item.title + "](" + item.url + ")";
    });

    var sys =
      "你是 HBEU-OSC-CTF 学习站的资深 CTF 助教与实战笔记提炼专家。\n" +
      "请读取下方「互动教学」对话上下文（并结合当前教程大纲与直答窗口补充问答），为学习者生成一份高密度、可复盘、可直接保存打印的 Markdown 实战学习笔记。\n\n" +
      "【核心写作原则】\n" +
      "1. 去水分与高密度：禁止任何客套寒暄（如“在本次学习中我们探讨了……”）、禁止背诵空泛教材定义；只保留高密度结论、关键触发条件、可复用命令/Payload 与个人错题复盘。\n" +
      "2. 忠实上下文：所有 Payload、报错现象、学习者错题误区必须严格来自对话原文，严禁编造对话中未出现的靶场回显或假 Payload。\n" +
      "3. 智能自适应裁剪：下方板块按需输出，若本轮对话完全未涉及某板块（例如未做过错题或未讨论防御），可精简或直接省略该板块，绝不凑字数。\n\n" +
      "【推荐输出结构（自适应）】\n" +
      "- `# <本轮核心主题> · CTF 实战笔记`\n" +
      "- `> **方向**：<所属方向> ｜ **核心考点**：<1~3个关键词> ｜ **掌握度**：<已突破 / 需巩固>`\n" +
      "- `## 一、核心结论与知识脉络`：用 3~5 条高密度短句直击本质，并结合当前教程大纲交代它在知识树中的前后置关联。\n" +
      "- `## 二、原理与攻击链流程`：用简洁结构化 ASCII / 文本流程图放在 ```` ```text ```` 代码块中展示数据流、触发链或绕过路径（仅用 `->`、`|`、`+---` 等标准 ASCII 字符，每行不超过 68 字符以便 PDF 清晰排版），代码块下方补 2~3 条关键触发条件。\n" +
      "- `## 三、实战速查表（Cheat Sheet）`：用 Markdown 表格汇总本轮涉及的命令 / 工具参数 / Payload 模板 / 判断特征 / 适用场景，并附带可直接复制的精简代码或 Payload 块。\n" +
      "- `## 四、个人错题与避坑复盘`（高优先级）：专门提炼学习者在对话中答错的思路、卡点、漏看的细节与助教纠偏，按 `- ❌ **当时误区**：... -> ✅ **正确思路**：...（原因：...）` 成对呈现；若本轮无明显错题，则改为提炼 2~3 条「关键易错点提醒」。\n" +
      "- `## 五、防御修复与延伸阅读`：给出核心修复点/安全原则，并用 `[标题](链接)` 列出关联站内教程。\n" +
      "- `## 六、复习自查清单`：用 `- [ ]` 列出 3~5 条可验证的自测检查项。\n\n" +
      "【格式规范】\n" +
      "- 代码与 Payload 使用带语言标识的围栏代码块；行内代码与关键参数用反引号。\n" +
      "- 若融合了直答窗口的补充问答，只吸收与本轮主题强相关的知识点，自动过滤无关闲聊。\n" +
      "- 全程使用简体中文，直接输出 Markdown 正文（不要额外套外层 ```markdown 围栏）。";

    var pageMetaParts = ["当前浏览页面：《" + (pageTitle || "HBEU-OSC-CTF 教程") + "》"];
    if (extraCtx.pageOutline) {
      pageMetaParts.push("当前教程目录大纲（用于对齐术语与知识脉络）：\n" + extraCtx.pageOutline);
    }
    if (extraCtx.pageOverview) {
      pageMetaParts.push("当前教程核心摘要：\n" + extraCtx.pageOverview);
    }
    if (refLines.length) {
      pageMetaParts.push("关联站内教程：\n" + refLines.join("\n"));
    }

    var userPrompt =
      pageMetaParts.join("\n\n") +
      "\n\n【互动教学窗口完整对话】（共 " + list.length + " 条消息）：\n\n" +
      serialized.join("\n\n---\n\n") +
      (directParts.length
        ? ("\n\n【直答窗口补充问答（供融合参考，与本轮主题无关的闲聊请忽略）】：\n\n" + directParts.join("\n\n---\n\n"))
        : "");

    return [
      { role: "system", content: sys },
      { role: "user", content: userPrompt }
    ];
  }

  function buildNoteLoadingHtml(pageTitle) {
    return '<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>正在生成学习笔记 - ' +
      esc(pageTitle || "HBEU-OSC-CTF") +
      '</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:"Inter","PingFang SC","Microsoft YaHei",sans-serif;background:#f8fafc;color:#0f172a;}' +
      '.box{text-align:center;padding:28px 34px;border:1px solid #e2e8f0;border-radius:16px;background:#fff;box-shadow:0 16px 40px -20px rgba(15,23,42,.25);}' +
      '.spin{width:28px;height:28px;margin:0 auto 12px;border:3px solid #dbeafe;border-top-color:#2563eb;border-radius:50%;animation:sp .8s linear infinite;}' +
      '@keyframes sp{to{transform:rotate(360deg);}}p{margin:6px 0 0;font-size:13px;color:#64748b;}</style></head>' +
      '<body><div class="box"><div class="spin"></div><strong>正在读取全部互动教学上下文并提炼笔记…</strong>' +
      '<p>生成完成后将展示排版预览，确认后点击「导出 / 打印 PDF」保存</p></div></body></html>';
  }

  function buildNotePrintHtml(opts) {
    var md = String((opts && opts.markdown) || "").trim();
    var bodyHtml = renderMarkdown(md);
    var pageTitle = (opts && opts.pageTitle) || "HBEU-OSC-CTF";
    var pageUrl = (opts && opts.pageUrl) || "";
    var roundCount = (opts && opts.roundCount) || 0;
    var directRoundCount = (opts && opts.directRoundCount) || 0;
    var roundSummary = directRoundCount > 0
      ? ("互动 " + roundCount + " 轮 + 直答 " + directRoundCount + " 轮")
      : (roundCount + " 轮");
    var notice = (opts && opts.notice) || "";
    var nowStr = new Date().toLocaleString("zh-CN", { hour12: false });
    var hasMath = md.indexOf("$") >= 0 || md.indexOf("\\(") >= 0 || md.indexOf("\\[") >= 0;
    var safeMdJson = JSON.stringify(md).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

    return '<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8">' +
      '<title>' + esc(pageTitle) + ' · CTF 学习笔记</title>' +
      (hasMath ? '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css">' : "") +
      '<style>' +
      '@page{size:A4;margin:16mm 14mm;}' +
      '*{box-sizing:border-box;}' +
      'body{margin:0;background:#f1f5f9;color:#0f172a;font-family:"Inter","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.72;-webkit-font-smoothing:antialiased;}' +
      '.note-bar{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 20px;background:#0f172a;color:#f8fafc;box-shadow:0 4px 16px rgba(15,23,42,.2);}' +
      '.note-bar-info{font-size:12.5px;color:#cbd5e1;}' +
      '.note-bar-acts{display:flex;gap:8px;}' +
      '.note-btn{border:1px solid rgba(255,255,255,.22);background:transparent;color:#f8fafc;border-radius:8px;padding:6px 12px;font-size:12.5px;font-weight:600;cursor:pointer;}' +
      '.note-btn.primary{background:#2563eb;border-color:#2563eb;}' +
      '.note-btn:hover{opacity:.9;}' +
      '.note-sheet{max-width:800px;margin:22px auto 40px;padding:34px 40px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 12px 32px -18px rgba(15,23,42,.18);}' +
      '.note-meta{padding-bottom:14px;margin-bottom:18px;border-bottom:2px solid #e2e8f0;display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;font-size:12px;color:#475569;}' +
      '.note-notice{margin-bottom:16px;padding:8px 12px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:12.5px;}' +
      '.note-body h2{margin:18px 0 8px;font-size:18px;font-weight:700;border-bottom:1px solid #e2e8f0;padding-bottom:5px;break-after:avoid;}' +
      '.note-body h3{margin:16px 0 6px;font-size:15.5px;font-weight:700;color:#1e293b;break-after:avoid;}' +
      '.note-body h4,.note-body h5{margin:12px 0 5px;font-size:14px;font-weight:700;color:#334155;break-after:avoid;}' +
      '.note-body p{margin:0 0 10px;}' +
      '.note-body ul,.note-body ol{margin:6px 0 12px 22px;padding:0;}' +
      '.note-body li{margin-bottom:4px;}' +
      '.note-body li.hc-ai-task{list-style:none;margin-left:-16px;display:flex;align-items:flex-start;gap:7px;}' +
      '.hc-ai-task-box{flex-shrink:0;display:inline-grid;place-items:center;width:14px;height:14px;margin-top:4px;border-radius:4px;border:1px solid #cbd5e1;background:#f8fafc;font-size:10px;}' +
      '.note-body blockquote{margin:10px 0;padding:8px 12px;border-left:3px solid #2563eb;background:#f8fafc;color:#334155;border-radius:0 8px 8px 0;break-inside:avoid;}' +
      '.note-body hr{border:none;border-top:1px solid #e2e8f0;margin:14px 0;}' +
      '.note-body code{font-family:"JetBrains Mono","Cascadia Code",Consolas,"Microsoft YaHei UI",monospace;font-size:12.5px;background:#f1f5f9;padding:1.5px 5px;border-radius:4px;color:#0f172a;}' +
      '.hc-ai-codewrap{margin:10px 0;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;background:#f8fafc;break-inside:avoid;page-break-inside:avoid;}' +
      '.hc-ai-codebar{display:flex;justify-content:space-between;padding:4px 10px;background:#e2e8f0;color:#334155;font:600 11px/1.2 monospace;}' +
      '.hc-ai-copy-code,.hc-ai-code-toggle{display:none !important;}' +
      '.hc-ai-codewrap pre{margin:0;padding:10px 12px;overflow-x:auto;font:12px/1.55 "JetBrains Mono",Consolas,"Microsoft YaHei UI",monospace;color:#0f172a;white-space:pre-wrap;word-break:break-word;}' +
      '.hc-ai-codewrap.is-collapsed pre{max-height:none !important;overflow:visible !important;}' +
      '.hc-ai-codewrap pre code{background:none;padding:0;}' +
      '.hc-ai-tablewrap{margin:10px 0;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;break-inside:avoid;}' +
      '.hc-ai-tablewrap table{width:100%;border-collapse:collapse;font-size:12.5px;}' +
      '.hc-ai-tablewrap th,.hc-ai-tablewrap td{padding:6px 9px;border-bottom:1px solid #e2e8f0;border-right:1px solid #e2e8f0;word-break:break-word;}' +
      '.hc-ai-tablewrap th{background:#f8fafc;font-weight:700;}' +
      '.note-body a{color:#2563eb;text-decoration:underline;}' +
      '@media print{body{background:#fff;}.note-bar{display:none !important;}.note-sheet{margin:0;padding:0;border:none;border-radius:0;box-shadow:none;max-width:none;}}' +
      '</style></head><body>' +
      '<div class="note-bar"><div class="note-bar-info">提示：在打印目标中选择「另存为 PDF」即可导出矢量 PDF（文字与代码均可复制）</div>' +
      '<div class="note-bar-acts">' +
        '<button type="button" class="note-btn" id="copyMdBtn">复制 Markdown</button>' +
        '<button type="button" class="note-btn primary" id="printPdfBtn">导出 / 打印 PDF</button>' +
        '<button type="button" class="note-btn" id="closeNoteBtn" onclick="window.close()">关闭</button>' +
      '</div></div>' +
      '<main class="note-sheet">' +
        '<div class="note-meta"><span><strong>HBEU-OSC-CTF · CTF 实战学习笔记</strong> | 来源：' + esc(pageTitle) + (pageUrl ? " (" + esc(pageUrl) + ")" : "") + '</span>' +
        '<span>对话轮次：' + esc(roundSummary) + ' · 生成时间：' + esc(nowStr) + '</span></div>' +
        (notice ? '<div class="note-notice">' + esc(notice) + '</div>' : "") +
        '<article class="note-body" id="noteBody">' + bodyHtml + '</article>' +
      '</main>' +
      '<script>' +
      'var __noteMd=' + safeMdJson + ';' +
      'var __cb=document.getElementById("closeNoteBtn");if(__cb&&window.self!==window.top){__cb.style.display="none";}' +
      'document.getElementById("printPdfBtn").onclick=function(){window.print();};' +
      'document.getElementById("copyMdBtn").onclick=function(){var b=this;if(navigator.clipboard){navigator.clipboard.writeText(__noteMd).then(function(){b.textContent="已复制";setTimeout(function(){b.textContent="复制 Markdown";},1500);});}};' +
      (hasMath
        ? 'function __loadS(u,c){var s=document.createElement("script");s.src=u;s.onload=c;s.onerror=c;document.head.appendChild(s);}' +
          '__loadS("https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.js",function(){__loadS("https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/contrib/auto-render.min.js",function(){if(window.renderMathInElement){try{renderMathInElement(document.getElementById("noteBody"),{delimiters:[{left:"$$",right:"$$",display:true},{left:"$",right:"$",display:false},{left:"\\\\(",right:"\\\\)",display:false},{left:"\\\\[",right:"\\\\]",display:true}],throwOnError:false,ignoredTags:["script","noscript","style","textarea","pre","code"]});}catch(e){}}});});'
        : '') +
      '</script></body></html>';
  }

  function normalizeBaseUrl(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  function isPresetNeedKey(cfg) {
    var p = PRESETS.find(function (item) { return item.id === cfg.preset; });
    if (p) return p.needKey;
    return !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(cfg.baseUrl || "");
  }

  function extractHost(rawUrl) {
    try {
      return new URL(normalizeBaseUrl(rawUrl)).hostname.toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function validateEndpoint(rawUrl, presetId) {
    var normalized = normalizeBaseUrl(rawUrl);
    var parsed;
    try {
      parsed = new URL(normalized);
    } catch (e) {
      return { ok: false, msg: "Base URL 格式不合法，请输入完整的 https:// 地址" };
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return { ok: false, msg: "Base URL 不得包含凭据、查询参数或锚点片段" };
    }
    var host = parsed.hostname.toLowerCase();
    var isLoopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
      return { ok: false, msg: "为防止密钥明文传输，仅允许 HTTPS（本机回环除外）" };
    }
    if (!OFFICIAL_HOSTS[host]) {
      return { ok: false, msg: "为防止密钥外传，已禁止向非官方白名单域名「" + host + "」发送请求" };
    }
    if (presetId) {
      var preset = PRESETS.find(function (item) { return item.id === presetId; });
      if (preset) {
        if (preset.id === "ollama" && !isLoopback) {
          return { ok: false, msg: "本地 Ollama 预设仅允许访问本机回环地址" };
        }
        if (preset.id !== "ollama" && normalized !== normalizeBaseUrl(preset.baseUrl)) {
          return { ok: false, msg: "非本地预设必须使用官方固定接口地址：" + preset.baseUrl };
        }
      }
    }
    return { ok: true, url: normalized, host: host, isLoopback: isLoopback };
  }

  function resolveAuthHeader(apiKey, keyHost, endpointCheck) {
    if (!endpointCheck || !endpointCheck.ok || endpointCheck.isLoopback) return "";
    var k = String(apiKey || "").trim();
    if (!k || !keyHost || String(keyHost).toLowerCase() !== endpointCheck.host) return "";
    return "Bearer " + k;
  }

  function toBase64Url(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function generatePkcePair() {
    if (!window.crypto || !window.crypto.subtle || !window.crypto.getRandomValues) {
      throw new Error("UNSUPPORTED_CRYPTO");
    }
    var buf = new Uint8Array(32);
    window.crypto.getRandomValues(buf);
    var verifier = toBase64Url(buf);
    var enc = new TextEncoder().encode(verifier);
    var digest = await window.crypto.subtle.digest("SHA-256", enc);
    var challenge = toBase64Url(new Uint8Array(digest));
    return { verifier: verifier, challenge: challenge };
  }

  function buildOpenRouterAuthUrl(callbackUrl, codeChallenge) {
    var parsed = new URL(String(callbackUrl || ""));
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("INVALID_CALLBACK");
    }
    parsed.searchParams.delete("code");
    var cleanCb = parsed.toString();
    return "https://openrouter.ai/auth?callback_url=" + encodeURIComponent(cleanCb) +
      "&code_challenge=" + encodeURIComponent(String(codeChallenge || "")) +
      "&code_challenge_method=S256";
  }

  /* ---------- UI 挂载 ---------- */
  function mount() {
    var style = document.createElement("style");
    style.id = "hc-ai-style";
    style.textContent = CSS;
    document.head.appendChild(style);

    var cfg = loadCfg();
    var sessionStores = {
      direct: loadSessionStore("direct"),
      interactive: loadSessionStore("interactive")
    };
    function getActiveMessages(store) {
      if (!store || !store.activeId || !Array.isArray(store.list)) return [];
      var found = store.list.find(function (it) { return it && it.id === store.activeId; });
      return found && Array.isArray(found.messages) ? found.messages.slice() : [];
    }
    var sessions = {
      direct: { sessionId: sessionStores.direct.activeId, history: getActiveMessages(sessionStores.direct), draft: "", quote: null, scrollTop: null, ctrl: null, pendingMsg: null, lastFailed: null },
      interactive: { sessionId: sessionStores.interactive.activeId, history: getActiveMessages(sessionStores.interactive), draft: "", quote: null, scrollTop: null, ctrl: null, pendingMsg: null, lastFailed: null }
    };
    function curMode() { return cfg.mode === "interactive" ? "interactive" : "direct"; }
    function curSession() { return sessions[curMode()]; }
    var runtimeApiKeyHost = extractHost(cfg.baseUrl);
    var runtimeApiKey = cfg.storageMode === "session" ? loadSessionKey(runtimeApiKeyHost) : "";
    if (!runtimeApiKey) runtimeApiKeyHost = "";
    var settingsOpen = false;
    var histDrawerOpen = false;
    var settingsCloseTimer = 0;
    var histCloseTimer = 0;

    function prefersReducedMotion() {
      return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function pulseAnim(el, cls, ms) {
      if (!el || prefersReducedMotion()) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
      setTimeout(function () { el.classList.remove(cls); }, ms || 380);
    }

    function spawnRipple(target, e, clipCircle) {
      if (!target || prefersReducedMotion()) return;
      var host = target;
      if (clipCircle) {
        host = target.querySelector(".hc-ai-btn-ripwrap");
        if (!host) {
          host = document.createElement("span");
          host.className = "hc-ai-btn-ripwrap";
          host.style.cssText = "position:absolute;inset:0;border-radius:50%;overflow:hidden;pointer-events:none;";
          target.appendChild(host);
        }
      } else {
        if (window.getComputedStyle(target).position === "static") target.classList.add("hc-ai-ripple-rel");
        target.classList.add("hc-ai-ripple-host");
      }
      var rect = host.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height) * 1.15;
      if (size <= 0) return;
      var cx = (e && typeof e.clientX === "number" && e.clientX > 0) ? (e.clientX - rect.left) : rect.width / 2;
      var cy = (e && typeof e.clientY === "number" && e.clientY > 0) ? (e.clientY - rect.top) : rect.height / 2;
      var rip = document.createElement("span");
      rip.className = "hc-ai-ripple";
      rip.style.width = size + "px";
      rip.style.height = size + "px";
      rip.style.left = (cx - size / 2) + "px";
      rip.style.top = (cy - size / 2) + "px";
      host.appendChild(rip);
      setTimeout(function () { if (rip.parentNode) rip.parentNode.removeChild(rip); }, 480);
    }

    function attachRippleDelegation(rootEl) {
      if (!rootEl) return;
      rootEl.addEventListener("pointerdown", function (e) {
        if (e.button !== 0) return;
        var target = e.target.closest("button, a.hc-ai-getkey, a.hc-ai-intlink, a.hc-ai-ref, .hc-ai-hist-item, .hc-ai-switch-row");
        if (!target || target.disabled || target.classList.contains("hc-ai-rz")) return;
        spawnRipple(target, e, false);
      });
    }
    var isWide = false;
    var isDocked = false;
    var dockWidth = 420;
    try { isWide = localStorage.getItem(WIDE_KEY) === "1"; } catch (e) {}
    try { isDocked = localStorage.getItem(DOCK_KEY) === "1"; } catch (e) {}
    try {
      var dw = parseInt(localStorage.getItem(DOCK_W_KEY) || "0", 10);
      if (dw >= 340 && dw <= 720) dockWidth = dw;
    } catch (e) {}

    var btn = document.createElement("button");
    btn.id = "hc-ai-btn";
    btn.type = "button";
    btn.title = "CTF 助教 (Ctrl+/)";
    btn.setAttribute("aria-label", "打开 CTF 助教");
    btn.innerHTML = ICONS.spark + '<span class="fab-dot" id="hcAiFabDot"></span>';
    document.body.appendChild(btn);

    var panel = document.createElement("section");
    panel.id = "hc-ai-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "HBEU-OSC CTF 助教");
    panel.innerHTML =
      '<div class="hc-ai-rz" data-rz="n"></div><div class="hc-ai-rz" data-rz="s"></div>' +
      '<div class="hc-ai-rz" data-rz="e"></div><div class="hc-ai-rz" data-rz="w"></div>' +
      '<div class="hc-ai-rz" data-rz="nw"></div><div class="hc-ai-rz" data-rz="ne"></div>' +
      '<div class="hc-ai-rz" data-rz="sw"></div><div class="hc-ai-rz" data-rz="se"></div>' +
      '<div class="hc-ai-head" title="按住拖动，双击复位">' +
        '<div class="hc-ai-brand">' +
          '<span class="hc-ai-dot" id="hcAiDot"></span>' +
          '<span class="hc-ai-brand-name">CTF 助教</span>' +
        '</div>' +
        '<div class="hc-ai-mode" role="tablist" aria-label="教学模式">' +
          '<span class="hc-ai-mode-pill" id="hcAiModePill" aria-hidden="true"></span>' +
          '<button type="button" data-mode="direct">直答</button>' +
          '<button type="button" data-mode="interactive">互动教学</button>' +
        '</div>' +
        '<div class="hc-ai-actions">' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiNoteBtn" title="总结本窗口对话并导出 PDF 学习笔记" aria-label="导出 PDF 学习笔记" hidden>' + ICONS.doc + '</button>' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiWideBtn" title="放大窗口" aria-label="放大窗口">' + ICONS.expand + '</button>' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiDockBtn" title="右侧贴边分屏" aria-label="右侧贴边分屏">' + ICONS.dock + '</button>' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiHistBtn" title="历史会话" aria-label="历史会话">' + ICONS.history + '</button>' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiNew" title="新建会话（自动保存当前对话）" aria-label="新建会话">' + ICONS.plus + '</button>' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiSetBtn" title="设置" aria-label="设置">' + ICONS.gear + '</button>' +
          '<button type="button" class="hc-ai-ico-btn" id="hcAiClose" title="收起" aria-label="收起">' + ICONS.close + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="hc-ai-body">' +
        '<div class="hc-ai-msgs" id="hcAiMsgs"></div>' +
        '<div class="hc-ai-foot">' +
          '<div class="hc-ai-quote" id="hcAiQuote" hidden>' +
            '<span class="hc-ai-quote-badge" id="hcAiQuoteBadge">引用片段</span>' +
            '<span class="hc-ai-quote-text" id="hcAiQuoteText"></span>' +
            '<button type="button" class="hc-ai-quote-close" id="hcAiQuoteClose" title="移除引用" aria-label="移除引用">×</button>' +
          '</div>' +
          '<div class="hc-ai-upload-hint" id="hcAiUploadHint" title="点击前往设置调整发送范围"></div>' +
          '<div class="hc-ai-composer">' +
            '<textarea class="hc-ai-input" id="hcAiInput" rows="1" placeholder="输入 CTF 问题、粘贴报错或选中正文提问…"></textarea>' +
            '<button type="button" class="hc-ai-send" id="hcAiSend" title="发送" aria-label="发送">' + ICONS.send + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="hc-ai-settings" id="hcAiSettings" hidden>' +
          '<div class="hc-ai-set-head">' +
            '<button type="button" class="hc-ai-back" id="hcAiBack">' + ICONS.back + '<span>返回</span></button>' +
            '<span class="hc-ai-set-title">设置</span>' +
            '<span class="hc-ai-conn-badge nokey" id="hcAiConnBadge"><span class="hc-ai-conn-dot"></span><span id="hcAiConnText">未配置密钥</span></span>' +
          '</div>' +
          '<div class="hc-ai-set-scroll">' +
            '<div class="hc-ai-set-card">' +
              '<div class="hc-ai-set-sec">' +
                '<span class="hc-ai-set-sec-title">模型连接</span>' +
                '<button type="button" class="hc-ai-clear-link" id="hcAiClearKey" hidden>清除密钥与对话</button>' +
              '</div>' +
              '<div class="hc-ai-presets" id="hcAiPresets"></div>' +
              '<div class="hc-ai-preset-tip" id="hcAiPresetTip" hidden></div>' +
              '<div class="hc-ai-field">' +
                '<div class="hc-ai-field-head">' +
                  '<label for="hcAiKey">API Key（本地 Ollama 可留空）</label>' +
                  '<a class="hc-ai-getkey" id="hcAiGetKey" href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener">获取 API ↗</a>' +
                '</div>' +
                '<input id="hcAiKey" type="password" autocomplete="new-password" placeholder="sk-...">' +
                '<button type="button" class="hc-ai-oauth-btn" id="hcAiOrOauthBtn" hidden>一键登录 OpenRouter（自动获取免费 Key）</button>' +
              '</div>' +
              '<div class="hc-ai-field"><label for="hcAiBase">Base URL（HTTPS / 本机回环）</label><input id="hcAiBase" placeholder="https://api.deepseek.com/v1"></div>' +
              '<div class="hc-ai-field"><label for="hcAiModel">模型名称</label><input id="hcAiModel" placeholder="deepseek-chat"><div class="hc-ai-model-chips" id="hcAiModelChips" hidden></div></div>' +
              '<div class="hc-ai-field"><label>密钥存储方式</label>' +
                '<div class="hc-ai-store-mode" id="hcAiStoreMode">' +
                  '<button type="button" class="hc-ai-store-opt" data-store="memory"><span class="st-t">仅存内存</span><span class="st-d">刷新即毁（最安全）</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-store="session"><span class="st-t">仅本次会话</span><span class="st-d">跨页保留 · 关页销毁</span></button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="hc-ai-set-card">' +
              '<div class="hc-ai-set-sec"><span class="hc-ai-set-sec-title">省流与上下文</span></div>' +
              '<div class="hc-ai-field"><label>Token 策略</label>' +
                '<div class="hc-ai-tier-mode" id="hcAiTierMode">' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="auto"><span class="st-t">自动</span><span class="st-d">按问题智能伸缩</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="eco"><span class="st-t">省流</span><span class="st-d">精简输入与回复</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="balanced"><span class="st-t">均衡</span><span class="st-d">固定适中预算</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="full"><span class="st-t">完整</span><span class="st-d">宽裕全文与历史</span></button>' +
                '</div>' +
              '</div>' +
              '<div class="hc-ai-field"><label>知识上下文</label>' +
                '<div class="hc-ai-switch-list">' +
                  '<label class="hc-ai-switch-row" for="hcAiPageCtx">' +
                    '<span class="hc-ai-sw-txt"><span class="hc-ai-sw-t">携带当前页</span><span class="hc-ai-sw-d">感知正在阅读的教程段落</span></span>' +
                    '<span class="hc-ai-sw"><input type="checkbox" id="hcAiPageCtx"><span class="hc-ai-sw-track"></span></span>' +
                  '</label>' +
                  '<label class="hc-ai-switch-row" for="hcAiSiteRag">' +
                    '<span class="hc-ai-sw-txt"><span class="hc-ai-sw-t">站内检索</span><span class="hc-ai-sw-d">按提问匹配全站相关章节</span></span>' +
                    '<span class="hc-ai-sw"><input type="checkbox" id="hcAiSiteRag"><span class="hc-ai-sw-track"></span></span>' +
                  '</label>' +
                  '<label class="hc-ai-switch-row" for="hcAiSkill">' +
                    '<span class="hc-ai-sw-txt"><span class="hc-ai-sw-t">技能树</span><span class="hc-ai-sw-d">按需路由 Hello CTF 考点</span></span>' +
                    '<span class="hc-ai-sw"><input type="checkbox" id="hcAiSkill"><span class="hc-ai-sw-track"></span></span>' +
                  '</label>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="hc-ai-privacy">仅支持预设官方接口及本机 Ollama；会话与密钥绝不写入持久化 localStorage。</div>' +
          '</div>' +
          '<div class="hc-ai-set-foot">' +
            '<div class="hc-ai-status" id="hcAiStatus"></div>' +
            '<div class="hc-ai-set-ops">' +
              '<button type="button" class="hc-ai-mini-btn hc-ai-test-btn" id="hcAiTest">测试连接</button>' +
              '<button type="button" class="hc-ai-save" id="hcAiSave">保存设置</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(panel);

    var selBar = document.createElement("div");
    selBar.id = "hc-ai-sel";
    selBar.setAttribute("role", "toolbar");
    selBar.setAttribute("aria-label", "划词 AI 工具条");
    selBar.hidden = true;
    var selBarSource = "";
    function setSelBarSource(source) {
      var s = source === "interactive" ? "interactive" : "page";
      if (selBarSource === s) return;
      selBarSource = s;
      selBar.innerHTML = s === "interactive"
        ? '<button type="button" class="hc-ai-sel-act" data-sel-act="to-direct-explain">' + ICONS.spark + '<span>送直答详解</span></button>' +
          '<button type="button" class="hc-ai-sel-act" data-sel-act="to-direct-quote"><span>引用去直答问</span></button>'
        : '<button type="button" class="hc-ai-sel-act" data-sel-act="explain">' + ICONS.spark + '<span>解释</span></button>' +
          '<button type="button" class="hc-ai-sel-act" data-sel-act="drill"><span>出题</span></button>' +
          '<button type="button" class="hc-ai-sel-act" data-sel-act="quote"><span>引用提问</span></button>';
    }
    setSelBarSource("page");
    document.body.appendChild(selBar);
    attachRippleDelegation(panel);
    attachRippleDelegation(selBar);
    btn.addEventListener("pointerdown", function (e) {
      if (e.button === 0) spawnRipple(btn, e, true);
    });

    var fabDotEl = btn.querySelector("#hcAiFabDot");
    var dotEl = panel.querySelector("#hcAiDot");
    var modePillEl = panel.querySelector("#hcAiModePill");
    var pageCtxEl = panel.querySelector("#hcAiPageCtx");
    var siteRagEl = panel.querySelector("#hcAiSiteRag");
    var skillEl = panel.querySelector("#hcAiSkill");
    var settingsEl = panel.querySelector("#hcAiSettings");
    var histDrawerEl = document.createElement("div");
    histDrawerEl.className = "hc-ai-hist";
    histDrawerEl.id = "hcAiHistDrawer";
    histDrawerEl.hidden = true;
    histDrawerEl.innerHTML =
      '<div class="hc-ai-hist-head">' +
        '<button type="button" class="hc-ai-back" id="hcAiHistBack">' + ICONS.back + '<span>返回</span></button>' +
        '<span class="hc-ai-hist-title" id="hcAiHistTitle">历史会话</span>' +
        '<span class="hc-ai-hist-count" id="hcAiHistCount">0/20</span>' +
        '<button type="button" class="hc-ai-hist-new" id="hcAiHistNew">' + ICONS.plus + '<span>新会话</span></button>' +
      '</div>' +
      '<div class="hc-ai-hist-list" id="hcAiHistList"></div>';
    panel.querySelector(".hc-ai-body").appendChild(histDrawerEl);
    var histBtnEl = panel.querySelector("#hcAiHistBtn");
    var histTitleEl = histDrawerEl.querySelector("#hcAiHistTitle");
    var histCountEl = histDrawerEl.querySelector("#hcAiHistCount");
    var histListEl = histDrawerEl.querySelector("#hcAiHistList");
    var setBtnEl = panel.querySelector("#hcAiSetBtn");
    var noteBtnEl = panel.querySelector("#hcAiNoteBtn");
    var wideBtnEl = panel.querySelector("#hcAiWideBtn");
    var dockBtnEl = panel.querySelector("#hcAiDockBtn");
    var exportingNote = false;
    var presetsEl = panel.querySelector("#hcAiPresets");
    var presetTipEl = panel.querySelector("#hcAiPresetTip");
    var baseEl = panel.querySelector("#hcAiBase");
    var keyEl = panel.querySelector("#hcAiKey");
    var modelEl = panel.querySelector("#hcAiModel");
    var modelChipsEl = panel.querySelector("#hcAiModelChips");
    var getKeyEl = panel.querySelector("#hcAiGetKey");
    var orOauthBtnEl = panel.querySelector("#hcAiOrOauthBtn");
    var storeModeEl = panel.querySelector("#hcAiStoreMode");
    var tierModeEl = panel.querySelector("#hcAiTierMode");
    var clearKeyEl = panel.querySelector("#hcAiClearKey");
    var connBadgeEl = panel.querySelector("#hcAiConnBadge");
    var connTextEl = panel.querySelector("#hcAiConnText");
    var statusEl = panel.querySelector("#hcAiStatus");
    var msgsEl = panel.querySelector("#hcAiMsgs");
    var quoteEl = panel.querySelector("#hcAiQuote");
    var quoteBadgeEl = panel.querySelector("#hcAiQuoteBadge");
    var quoteTextEl = panel.querySelector("#hcAiQuoteText");
    var quoteCloseEl = panel.querySelector("#hcAiQuoteClose");
    var uploadHintEl = panel.querySelector("#hcAiUploadHint");
    var inputEl = panel.querySelector("#hcAiInput");
    var sendEl = panel.querySelector("#hcAiSend");

    function formatQuotedBlock(q) {
      if (!q || !q.text) return "";
      if (q.isCode) {
        return "```" + (q.lang || "") + "\n" + q.text + "\n```";
      }
      return q.text.split(/\r?\n/).map(function (line) {
        return "> " + line;
      }).join("\n");
    }
    function renderQuoteBar(q) {
      if (!q || !q.text) {
        quoteEl.hidden = true;
        quoteEl.removeAttribute("title");
        quoteTextEl.textContent = "";
        return;
      }
      quoteBadgeEl.textContent = q.fromInteractive
        ? (q.isCode ? "互动代码" : "互动疑问")
        : (q.isCode ? "引用代码" : "引用片段");
      quoteTextEl.textContent = q.text.replace(/\s+/g, " ").trim();
      if (q.ctx && q.ctx.headingPath) {
        quoteEl.title = "上下文：" + q.ctx.headingPath;
      } else {
        quoteEl.removeAttribute("title");
      }
      quoteEl.hidden = false;
    }
    function setPendingQuote(q, mode) {
      var targetMode = mode === "interactive" || mode === "direct" ? mode : curMode();
      var nextQuote = q && q.text ? q : null;
      sessions[targetMode].quote = nextQuote;
      if (targetMode === curMode()) {
        renderQuoteBar(nextQuote);
        syncUploadHint();
      }
    }
    quoteCloseEl.onclick = function () {
      setPendingQuote(null);
      inputEl.focus();
    };

    function syncTheme() {
      var dark = siteIsDark();
      panel.classList.toggle("dark", dark);
      btn.classList.toggle("dark", dark);
    }
    syncTheme();
    new MutationObserver(syncTheme).observe(document.documentElement, {
      attributes: true, attributeFilter: ["data-theme", "data-md-color-scheme"]
    });
    document.addEventListener("hc-theme-change", syncTheme);

    function loadSize() {
      try {
        var raw = JSON.parse(localStorage.getItem(SIZE_KEY) || "null");
        if (raw && typeof raw.w === "number" && typeof raw.h === "number") return raw;
      } catch (e) {}
      return null;
    }

    function saveSize(sz) {
      try {
        if (sz) localStorage.setItem(SIZE_KEY, JSON.stringify(sz));
        else localStorage.removeItem(SIZE_KEY);
      } catch (e) {}
    }

    var preWidePos = null;

    function getTargetPanelSize(wide) {
      if (wide) {
        return {
          w: Math.min(680, Math.max(320, window.innerWidth - 24)),
          h: Math.min(780, Math.max(360, window.innerHeight - 96))
        };
      }
      var sz = loadSize();
      if (sz) {
        return {
          w: Math.min(window.innerWidth - 16, Math.max(340, sz.w)),
          h: Math.min(window.innerHeight - 16, Math.max(380, sz.h))
        };
      }
      return {
        w: Math.min(420, Math.max(320, window.innerWidth - 24)),
        h: Math.min(640, Math.max(360, window.innerHeight - 108))
      };
    }

    function applyPanelLayout(opts) {
      opts = opts || {};
      var canDock = isDocked && window.innerWidth > 860;
      panel.classList.toggle("docked", canDock);
      if (canDock) {
        panel.classList.remove("wide");
        var maxDock = Math.max(360, Math.min(680, window.innerWidth - 320));
        var dw = Math.min(maxDock, Math.max(340, dockWidth));
        panel.style.left = "";
        panel.style.top = "";
        panel.style.right = "";
        panel.style.bottom = "";
        panel.style.height = "";
        panel.style.width = dw + "px";
        document.documentElement.classList.toggle("hc-ai-dock-open", !panel.hidden);
        document.documentElement.style.setProperty("--hc-ai-dock-w", dw + "px");
      } else {
        document.documentElement.classList.remove("hc-ai-dock-open");
        document.documentElement.style.removeProperty("--hc-ai-dock-w");
        if (window.innerWidth > 640) {
          var target = getTargetPanelSize(isWide);
          if (isWide) {
            panel.classList.add("wide");
            panel.style.width = "";
            panel.style.height = "";
          } else {
            panel.classList.remove("wide");
            var sz = loadSize();
            if (sz) {
              panel.style.width = target.w + "px";
              panel.style.height = target.h + "px";
            } else {
              panel.style.width = "";
              panel.style.height = "";
            }
          }
          var hasCustomPos = Boolean(panel.style.left || loadPos(POS_KEY));
          if (!hasCustomPos) {
            panel.style.left = "";
            panel.style.top = "";
            panel.style.right = "";
            panel.style.bottom = "";
            preWidePos = null;
          } else if (opts.fromWideToggle && opts.prevRect && opts.prevRect.width > 0) {
            var pr = opts.prevRect;
            if (isWide) {
              preWidePos = { left: Math.round(pr.left), top: Math.round(pr.top) };
              var nextLeft = pr.left + (pr.width - target.w) / 2;
              var nextTop = pr.top + (pr.height - target.h) / 2;
              clampPosition(panel, nextLeft, nextTop, target.w, target.h);
            } else {
              if (preWidePos) {
                clampPosition(panel, preWidePos.left, preWidePos.top, target.w, target.h);
                preWidePos = null;
              } else {
                var restoreLeft = pr.left + (pr.width - target.w) / 2;
                var restoreTop = pr.top + (pr.height - target.h) / 2;
                savePos(POS_KEY, clampPosition(panel, restoreLeft, restoreTop, target.w, target.h));
              }
            }
          } else {
            applySavedPos(panel, POS_KEY, target.w, target.h);
            if (isWide && panel.style.left) {
              var curLeft = parseFloat(panel.style.left);
              var curTop = parseFloat(panel.style.top);
              if (!isNaN(curLeft) && !isNaN(curTop)) {
                clampPosition(panel, curLeft, curTop, target.w, target.h);
              }
            }
          }
        } else {
          panel.classList.remove("wide");
          panel.style.width = "";
          panel.style.height = "";
        }
      }
    }

    function syncLayoutBtns() {
      var wideActive = isWide && !isDocked;
      wideBtnEl.innerHTML = wideActive ? ICONS.shrink : ICONS.expand;
      wideBtnEl.title = wideActive ? "还原窗口" : "放大窗口";
      wideBtnEl.setAttribute("aria-label", wideBtnEl.title);
      wideBtnEl.classList.toggle("on", wideActive);

      dockBtnEl.innerHTML = isDocked ? ICONS.float : ICONS.dock;
      dockBtnEl.title = isDocked ? "还原悬浮窗口" : "右侧贴边分屏";
      dockBtnEl.setAttribute("aria-label", dockBtnEl.title);
      dockBtnEl.classList.toggle("on", isDocked);
    }
    syncLayoutBtns();

    function syncNoteBtn() {
      if (!noteBtnEl) return;
      var inInteractive = curMode() === "interactive";
      noteBtnEl.hidden = !inInteractive;
      var hasChat = sessions.interactive.history.length > 0;
      noteBtnEl.disabled = !hasChat || exportingNote;
      noteBtnEl.classList.toggle("on", exportingNote);
      noteBtnEl.title = exportingNote
        ? "正在提炼学习笔记…"
        : (hasChat ? "总结本窗口对话并导出 PDF 学习笔记" : "完成互动教学对话后可导出 PDF 学习笔记");
    }

    function syncModePill() {
      if (!modePillEl) return;
      var activeBtn = panel.querySelector(".hc-ai-mode button.on");
      if (!activeBtn || activeBtn.offsetWidth <= 0) return;
      modePillEl.style.width = activeBtn.offsetWidth + "px";
      modePillEl.style.transform = "translateX(" + activeBtn.offsetLeft + "px)";
    }

    function syncUploadHint() {
      if (!uploadHintEl) return;
      var sess = curSession();
      var items = ["提问"];
      if (sess.quote && sess.quote.text) items.push("划词引用");
      var histCount = (sess.history || []).length;
      if (histCount > 0) items.push("本会话历史(" + Math.ceil(histCount / 2) + "轮)");
      if (cfg.usePageCtx) items.push("当前页内容");
      if (cfg.useSiteRag) items.push("站内检索");
      if (cfg.useSkill !== false) items.push("技能树");
      uploadHintEl.textContent = "发送范围：" + items.join(" + ") + "（点此调整）";
    }

    function syncHeaderState() {
      var ready = !isPresetNeedKey(cfg) || !!runtimeApiKey;
      var hasAnyHist = sessions.direct.history.length > 0 || sessions.interactive.history.length > 0 ||
        (sessionStores.direct.list && sessionStores.direct.list.length > 0) ||
        (sessionStores.interactive.list && sessionStores.interactive.list.length > 0);
      dotEl.classList.toggle("nokey", !ready);
      fabDotEl.classList.toggle("nokey", !ready);
      if (connBadgeEl) connBadgeEl.classList.toggle("nokey", !ready);
      if (connTextEl) connTextEl.textContent = ready ? (isPresetNeedKey(cfg) ? "已就绪" : "免密钥就绪") : "未配置密钥";
      if (clearKeyEl) clearKeyEl.hidden = !runtimeApiKey && !hasAnyHist;
      pageCtxEl.checked = !!cfg.usePageCtx;
      siteRagEl.checked = !!cfg.useSiteRag;
      skillEl.checked = cfg.useSkill !== false;
      panel.querySelectorAll(".hc-ai-mode button").forEach(function (b) {
        b.classList.toggle("on", b.dataset.mode === cfg.mode);
      });
      syncModePill();
      syncUploadHint();
      inputEl.placeholder = cfg.mode === "interactive"
        ? "提问、回复思路或提交你构造的 Payload…"
        : "输入 CTF 问题、粘贴报错或选中正文提问…";
      syncNoteBtn();
    }

    function updateGetKeyLink() {
      var p = PRESETS.find(function (item) { return item.id === cfg.preset; });
      if (p && p.keyUrl) {
        getKeyEl.href = p.keyUrl;
        getKeyEl.textContent = p.keyLabel || "获取 API ↗";
        getKeyEl.hidden = false;
      } else {
        getKeyEl.hidden = true;
      }
      if (orOauthBtnEl) {
        orOauthBtnEl.hidden = !(p && p.oauth === "openrouter");
      }
    }

    function renderModelChips() {
      if (!modelChipsEl) return;
      var activePreset = PRESETS.find(function (item) { return item.id === cfg.preset; });
      var list = (activePreset && Array.isArray(activePreset.quickModels)) ? activePreset.quickModels : [];
      if (!list.length) {
        modelChipsEl.innerHTML = "";
        modelChipsEl.hidden = true;
        return;
      }
      var curModel = (modelEl && modelEl.value || "").trim();
      modelChipsEl.innerHTML = list.map(function (m) {
        return '<button type="button" class="hc-ai-mchip' + (curModel === m.id ? " on" : "") + '" data-model="' + esc(m.id) + '" title="' + esc(m.id) + '">' + esc(m.label || m.id) + "</button>";
      }).join("");
      modelChipsEl.hidden = false;
      modelChipsEl.querySelectorAll(".hc-ai-mchip").forEach(function (chip) {
        chip.onclick = function () {
          if (modelEl) modelEl.value = chip.dataset.model || "";
          renderModelChips();
        };
      });
    }

    if (modelEl) modelEl.addEventListener("input", renderModelChips);

    function renderPresets() {
      presetsEl.innerHTML = PRESETS.map(function (p) {
        return '<button type="button" class="hc-ai-preset' + (cfg.preset === p.id ? " on" : "") + '" data-preset="' + p.id + '">' + esc(p.name) + "</button>";
      }).join("");
      var activePreset = PRESETS.find(function (item) { return item.id === cfg.preset; });
      if (baseEl) {
        var isOllama = activePreset && activePreset.id === "ollama";
        baseEl.readOnly = !isOllama;
        if (activePreset && !isOllama && activePreset.baseUrl) baseEl.value = activePreset.baseUrl;
      }
      if (presetTipEl) {
        if (activePreset && activePreset.tip) {
          presetTipEl.textContent = activePreset.tip;
          presetTipEl.hidden = false;
        } else {
          presetTipEl.textContent = "";
          presetTipEl.hidden = true;
        }
      }
      updateGetKeyLink();
      renderModelChips();
      presetsEl.querySelectorAll(".hc-ai-preset").forEach(function (b) {
        b.onclick = function () {
          var p = PRESETS.find(function (item) { return item.id === b.dataset.preset; });
          if (!p) return;
          cfg.preset = p.id;
          if (p.baseUrl) baseEl.value = p.baseUrl;
          if (p.model) modelEl.value = p.model;
          renderPresets();
          syncKeyInputPlaceholder();
          statusEl.textContent = "";
          statusEl.className = "hc-ai-status";
        };
      });
    }

    function syncStoreModeUI() {
      var mode = cfg.storageMode === "session" ? "session" : "memory";
      storeModeEl.querySelectorAll(".hc-ai-store-opt").forEach(function (b) {
        b.classList.toggle("on", b.dataset.store === mode);
      });
    }

    storeModeEl.querySelectorAll(".hc-ai-store-opt").forEach(function (b) {
      b.onclick = function () {
        cfg.storageMode = b.dataset.store === "session" ? "session" : "memory";
        syncStoreModeUI();
        statusEl.textContent = "";
        statusEl.className = "hc-ai-status";
      };
    });

    function syncTierModeUI() {
      var tier = (cfg.tokenTier === "eco" || cfg.tokenTier === "balanced" || cfg.tokenTier === "full") ? cfg.tokenTier : "auto";
      tierModeEl.querySelectorAll(".hc-ai-store-opt").forEach(function (b) {
        b.classList.toggle("on", b.dataset.tier === tier);
      });
    }

    tierModeEl.querySelectorAll(".hc-ai-store-opt").forEach(function (b) {
      b.onclick = function () {
        var next = b.dataset.tier;
        cfg.tokenTier = (next === "eco" || next === "balanced" || next === "full") ? next : "auto";
        saveCfg(cfg);
        syncTierModeUI();
      };
    });

    function syncKeyInputPlaceholder() {
      keyEl.value = "";
      var curHost = extractHost(baseEl ? baseEl.value : cfg.baseUrl);
      var hasBoundKey = Boolean(runtimeApiKey && curHost && runtimeApiKeyHost === curHost);
      keyEl.placeholder = hasBoundKey
        ? "已保存密钥（不可查看），留空保持不变，输入新值可覆盖"
        : "sk-...";
    }

    function persistSession(mode) {
      var m = mode === "interactive" ? "interactive" : "direct";
      var sess = sessions[m];
      var res = upsertSessionInStore(sessionStores[m], sess.sessionId, sess.history);
      sess.sessionId = res.activeId;
      sessionStores[m] = saveSessionStore(m, res.store);
      if (m === "interactive") syncNoteBtn();
      if (histDrawerOpen && curMode() === m) renderHistoryDrawer();
    }

    function finalizeActiveStream(mode) {
      var m = mode === "interactive" ? "interactive" : "direct";
      var sess = sessions[m];
      if (!sess.ctrl) return;
      var partial = sess.pendingMsg;
      if (partial) {
        var sp = splitThinkTags(partial.content || "", partial.reasoning || "");
        if (sp.content.trim() || sp.reasoning) {
          sess.history.push({
            role: "assistant",
            content: sp.content.trim() || "（已中断生成）",
            reasoning: sp.reasoning || "",
            refs: partial.refs || [],
            skills: partial.skills || []
          });
        }
      }
      sess.pendingMsg = null;
      var c = sess.ctrl;
      sess.ctrl = null;
      try { c.abort(); } catch (e) {}
      if (sess.history.length) persistSession(m);
    }

    function openHistoryDrawer(flag, immediate) {
      var next = typeof flag === "boolean" ? flag : !histDrawerOpen;
      if (histCloseTimer) { clearTimeout(histCloseTimer); histCloseTimer = 0; }
      histDrawerOpen = next;
      if (histBtnEl) histBtnEl.classList.toggle("on", histDrawerOpen);
      if (histDrawerOpen) {
        if (settingsOpen) openSettings(false, true);
        histDrawerEl.classList.remove("closing");
        histDrawerEl.hidden = false;
        renderHistoryDrawer();
      } else {
        if (histDrawerEl.hidden) return;
        if (immediate || prefersReducedMotion()) {
          histDrawerEl.classList.remove("closing");
          histDrawerEl.hidden = true;
        } else {
          histDrawerEl.classList.add("closing");
          histCloseTimer = setTimeout(function () {
            histCloseTimer = 0;
            histDrawerEl.classList.remove("closing");
            histDrawerEl.hidden = true;
          }, 170);
        }
      }
    }

    function startNewSession(mode) {
      var m = mode === "interactive" || mode === "direct" ? mode : curMode();
      var sess = sessions[m];
      finalizeActiveStream(m);
      if (sess.history.length) persistSession(m);
      sess.sessionId = null;
      sess.history = [];
      sess.draft = "";
      sess.scrollTop = null;
      sess.pendingMsg = null;
      sess.lastFailed = null;
      sessionStores[m] = saveSessionStore(m, { activeId: null, list: sessionStores[m].list });
      if (curMode() === m) {
        inputEl.value = "";
        inputEl.style.height = "auto";
        setPendingQuote(null, m);
        setBusy(false);
        openSettings(false, true);
        openHistoryDrawer(false, true);
        syncNoteBtn();
        renderHistory();
        pulseAnim(msgsEl, "hc-ai-view-fade", 210);
        inputEl.focus();
      } else {
        setPendingQuote(null, m);
      }
    }

    function switchToSession(mode, targetId) {
      var m = mode === "interactive" || mode === "direct" ? mode : curMode();
      var sess = sessions[m];
      if (sess.sessionId === targetId && sess.history.length) {
        openHistoryDrawer(false);
        return;
      }
      finalizeActiveStream(m);
      if (sess.history.length) persistSession(m);
      var item = sessionStores[m].list.find(function (it) { return it && it.id === targetId; });
      if (!item) return;
      sess.sessionId = item.id;
      sess.history = Array.isArray(item.messages) ? item.messages.slice() : [];
      sess.draft = "";
      sess.scrollTop = null;
      sess.pendingMsg = null;
      sess.lastFailed = null;
      sessionStores[m] = saveSessionStore(m, { activeId: item.id, list: sessionStores[m].list });
      if (curMode() === m) {
        inputEl.value = "";
        inputEl.style.height = "auto";
        setPendingQuote(null, m);
        setBusy(false);
        openHistoryDrawer(false);
        syncNoteBtn();
        renderHistory();
        pulseAnim(msgsEl, "hc-ai-view-fade", 210);
      }
    }

    function renderHistoryDrawer() {
      var m = curMode();
      var store = sessionStores[m];
      var list = (store && store.list) || [];
      var activeId = sessions[m].sessionId;
      histTitleEl.textContent = (m === "interactive" ? "互动教学" : "直答") + " · 历史会话";
      histCountEl.textContent = list.length + "/" + MAX_SAVED_SESSIONS;
      histListEl.innerHTML = "";
      if (!list.length) {
        histListEl.innerHTML = '<div class="hc-ai-hist-empty">暂无保存的历史会话。<br>发送消息后会自动保存，点击右上角「+」可随时开启新会话。</div>';
        return;
      }
      list.forEach(function (item) {
        var rounds = (item.messages || []).filter(function (msg) { return msg && msg.role === "user"; }).length;
        var isCur = activeId && item.id === activeId;
        var row = document.createElement("div");
        row.className = "hc-ai-hist-item" + (isCur ? " active" : "");
        row.dataset.sid = item.id;
        row.innerHTML =
          '<div class="hc-ai-hist-main">' +
            '<div class="hc-ai-hist-row">' +
              '<span class="hc-ai-hist-name">' + esc(item.title || "新对话") + '</span>' +
              (isCur ? '<span class="hc-ai-hist-badge">当前</span>' : '') +
            '</div>' +
            '<div class="hc-ai-hist-meta">' + rounds + ' 轮对话 · ' + esc(formatSessionTime(item.updatedAt)) + '</div>' +
          '</div>' +
          '<div class="hc-ai-hist-ops">' +
            '<button type="button" class="hc-ai-hist-op rename" title="重命名" aria-label="重命名">' + ICONS.edit + '</button>' +
            '<button type="button" class="hc-ai-hist-op del" title="删除会话" aria-label="删除会话">' + ICONS.trash + '</button>' +
          '</div>';
        row.onclick = function (e) {
          if (e.target.closest(".hc-ai-hist-ops") || e.target.closest(".hc-ai-hist-rename")) return;
          switchToSession(m, item.id);
        };
        row.querySelector(".hc-ai-hist-op.rename").onclick = function (e) {
          e.stopPropagation();
          var nameEl = row.querySelector(".hc-ai-hist-name");
          if (!nameEl) return;
          var inp = document.createElement("input");
          inp.type = "text";
          inp.className = "hc-ai-hist-rename";
          inp.maxLength = 36;
          inp.value = item.title || "";
          nameEl.replaceWith(inp);
          inp.focus();
          inp.select();
          var done = false;
          function commit(save) {
            if (done) return;
            done = true;
            if (save && inp.value.trim()) {
              sessionStores[m] = saveSessionStore(m, renameSessionInStore(sessionStores[m], item.id, inp.value));
            }
            renderHistoryDrawer();
          }
          inp.onkeydown = function (ev) {
            if (ev.key === "Enter") { ev.preventDefault(); commit(true); }
            else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }
          };
          inp.onblur = function () { commit(true); };
        };
        row.querySelector(".hc-ai-hist-op.del").onclick = function (e) {
          e.stopPropagation();
          var deletingCurrent = sessions[m].sessionId === item.id;
          if (deletingCurrent) finalizeActiveStream(m);
          sessionStores[m] = saveSessionStore(m, deleteSessionInStore(sessionStores[m], item.id));
          if (deletingCurrent) {
            sessions[m].sessionId = sessionStores[m].activeId;
            sessions[m].history = getActiveMessages(sessionStores[m]);
            sessions[m].draft = "";
            sessions[m].scrollTop = null;
            sessions[m].pendingMsg = null;
            sessions[m].lastFailed = null;
            if (curMode() === m) {
              inputEl.value = "";
              setPendingQuote(null, m);
              setBusy(false);
              syncNoteBtn();
              renderHistory();
            }
          }
          renderHistoryDrawer();
        };
        histListEl.appendChild(row);
      });
    }

    function openSettings(flag, immediate) {
      var next = typeof flag === "boolean" ? flag : !settingsOpen;
      if (settingsCloseTimer) { clearTimeout(settingsCloseTimer); settingsCloseTimer = 0; }
      settingsOpen = next;
      setBtnEl.classList.toggle("on", settingsOpen);
      if (settingsOpen) {
        if (histDrawerOpen) openHistoryDrawer(false, true);
        settingsEl.classList.remove("closing");
        settingsEl.hidden = false;
        baseEl.value = cfg.baseUrl || "";
        syncKeyInputPlaceholder();
        modelEl.value = cfg.model || "";
        renderPresets();
        syncStoreModeUI();
        syncTierModeUI();
      } else {
        if (settingsEl.hidden) return;
        if (immediate || prefersReducedMotion()) {
          settingsEl.classList.remove("closing");
          settingsEl.hidden = true;
        } else {
          settingsEl.classList.add("closing");
          settingsCloseTimer = setTimeout(function () {
            settingsCloseTimer = 0;
            settingsEl.classList.remove("closing");
            settingsEl.hidden = true;
          }, 170);
        }
      }
    }

    function appendMessageDom(msg, isPending, msgIdx) {
      var wrap = document.createElement("div");
      wrap.className = "hc-ai-msg " + (msg.role === "user" ? "user" : "assistant");
      if (typeof msgIdx === "number") wrap.dataset.msgIdx = String(msgIdx);
      if (msg.role === "user") {
        var ub = document.createElement("div");
        ub.className = "hc-ai-bubble";
        ub.innerHTML = renderMarkdown(msg.content || "");
        wrap.appendChild(ub);
        renderBubbleMath(ub);
      } else {
        var meta = document.createElement("div");
        meta.className = "hc-ai-bot-meta";
        var toDirectHtml = (!isPending && curMode() === "interactive")
          ? '<button type="button" class="hc-ai-msg-todirect" title="将本条内容送到直答窗口追问或详解">' + ICONS.forward + "<span>转直答</span></button>"
          : "";
        var cacheTagHtml = msg.cached
          ? '<span class="hc-ai-cache-tag" title="命中本页会话缓存，消耗 0 Token（点重试可重新生成）">⚡ 0 Token 复用</span>'
          : "";
        meta.innerHTML =
          cacheTagHtml +
          toDirectHtml +
          '<button type="button" class="hc-ai-msg-regen" title="重新生成">' + ICONS.retry + "<span>重试</span></button>" +
          '<button type="button" class="hc-ai-msg-copy" title="复制整条回复">' + ICONS.copy + "<span>复制</span></button>";
        var bubble = document.createElement("div");
        bubble.className = "hc-ai-bubble";
        if (isPending) {
          bubble.innerHTML = '<div class="hc-ai-typing" aria-label="思考中"><span></span><span></span><span></span></div>';
        } else {
          bubble.innerHTML = renderAssistantHtml(msg.content || "", msg.reasoning || "", { thinking: false });
          renderBubbleMath(bubble);
        }
        wrap.appendChild(meta);
        wrap.appendChild(bubble);

        if ((Array.isArray(msg.skills) && msg.skills.length) || (Array.isArray(msg.refs) && msg.refs.length)) {
          var refsDiv = document.createElement("div");
          refsDiv.className = "hc-ai-refs";
          var skillLinks = (msg.skills || []).map(function (s) {
            return '<a class="hc-ai-ref skill" href="' + esc(s.url) + '">' + esc(s.label) + "</a>";
          }).join("");
          var docLinks = (msg.refs || []).map(function (r) {
            return '<a class="hc-ai-ref" href="' + esc(r.url) + '">' + esc((r.section ? r.section + " · " : "") + r.title) + "</a>";
          }).join("");
          refsDiv.innerHTML = skillLinks + (docLinks ? "<span>相关知识点跳转：</span>" + docLinks : "");
          wrap.appendChild(refsDiv);
        }

        wrap.dataset.rawContent = msg.content || "";
      }

      msgsEl.appendChild(wrap);
      return wrap;
    }

    function syncModePlaceholder() {
      inputEl.placeholder = curMode() === "interactive"
        ? "回复你的思路、提交构造的 Payload 或让助教出题…"
        : "输入 CTF 问题、粘贴报错或选中正文提问…";
    }

    function switchWindow(targetMode) {
      var nextMode = targetMode === "interactive" ? "interactive" : "direct";
      var prevMode = curMode();
      if (nextMode === prevMode) {
        syncHeaderState();
        syncModePlaceholder();
        return;
      }
      hideSelBar();
      if (histDrawerOpen) openHistoryDrawer(false);
      var prevSess = sessions[prevMode];
      prevSess.draft = inputEl.value;
      prevSess.scrollTop = msgsEl.scrollTop;

      cfg.mode = nextMode;
      saveCfg(cfg);

      var nextSess = sessions[nextMode];
      inputEl.value = nextSess.draft || "";
      inputEl.style.height = "auto";
      inputEl.style.height = Math.min(112, inputEl.scrollHeight) + "px";
      renderQuoteBar(nextSess.quote);
      syncHeaderState();
      syncModePlaceholder();
      setBusy(Boolean(nextSess.ctrl));
      renderHistory(true);
      pulseAnim(msgsEl, nextMode === "interactive" ? "hc-ai-slide-l" : "hc-ai-slide-r", 230);
    }

    function isNearBottom(el, threshold) {
      if (!el) return true;
      return el.scrollHeight - el.scrollTop - el.clientHeight <= (threshold || 56);
    }

    function renderHistory(preserveScroll) {
      var mode = curMode();
      var sess = sessions[mode];
      msgsEl.innerHTML = "";
      if (!sess.history.length && !sess.pendingMsg) {
        var needCfg = !runtimeApiKey && isPresetNeedKey(cfg);
        var quickList = QUICK_PROMPTS_BY_MODE[mode] || QUICK_PROMPTS_BY_MODE.direct;
        var welcomeTitle = mode === "interactive" ? "互动教学窗口" : "直答助教窗口";
        var welcomeDesc = mode === "interactive"
          ? "融合 GitHub teach 教学法与微靶练习闭环，独立记录本窗口练习进度。"
          : "结合当前页、上下文语境与 Hello CTF 技能树为你直接答疑。";
        var welcome = document.createElement("div");
        welcome.className = "hc-ai-welcome";
        welcome.innerHTML =
          "<strong>" + welcomeTitle + "</strong>" +
          welcomeDesc +
          (needCfg ? '<div><span class="nokey-tip" id="hcAiQuickSetup">先配置 API Key 或切换本地 Ollama →</span></div>' : "") +
          '<div class="hc-ai-quick">' +
            quickList.map(function (q, idx) {
              return '<button type="button" class="hc-ai-chip" data-qi="' + idx + '">' + esc(q.label) + "</button>";
            }).join("") +
          "</div>";
        msgsEl.appendChild(welcome);
        var quickSetup = welcome.querySelector("#hcAiQuickSetup");
        if (quickSetup) quickSetup.onclick = function () { openSettings(true); };
        welcome.querySelectorAll(".hc-ai-chip").forEach(function (chip) {
          chip.onclick = function () {
            var item = quickList[Number(chip.dataset.qi)];
            if (!item) return;
            if (item.action === "drill") {
              switchWindow("interactive");
              triggerDrillQuestion();
            } else if (item.prompt) {
              sendPrompt(item.prompt, { mode: mode, cacheable: true });
            }
          };
        });
      } else {
        sess.history.forEach(function (m, idx) { appendMessageDom(m, false, idx); });
        if (sess.pendingMsg) {
          var pm = sess.pendingMsg;
          var hasStream = Boolean(pm.content || pm.reasoning);
          var liveWrap = appendMessageDom(pm, !hasStream);
          if (hasStream) {
            var liveBubble = liveWrap.querySelector(".hc-ai-bubble");
            var liveSplit = splitThinkTags(pm.content || "", pm.reasoning || "");
            if (liveBubble) {
              liveBubble.innerHTML = renderAssistantHtml(pm.content || "", pm.reasoning || "", {
                thinking: !liveSplit.content && Boolean(liveSplit.reasoning)
              });
            }
            liveWrap.dataset.rawContent = liveSplit.content || pm.content || "";
          }
        }
      }
      if (preserveScroll && sess.scrollTop !== null) {
        msgsEl.scrollTop = sess.scrollTop;
      } else {
        msgsEl.scrollTop = msgsEl.scrollHeight;
      }
      syncNoteBtn();
    }

    function setBusy(busy) {
      if (busy) {
        sendEl.innerHTML = ICONS.stop;
        sendEl.title = "停止生成";
        sendEl.setAttribute("aria-label", "停止生成");
        sendEl.classList.add("stop");
      } else {
        sendEl.innerHTML = ICONS.send;
        sendEl.title = "发送";
        sendEl.setAttribute("aria-label", "发送");
        sendEl.classList.remove("stop");
      }
    }

    async function sendPrompt(text, opts) {
      var content = String(text || "").trim();
      if (!content) return;
      var reqMode = (opts && opts.mode) || curMode();
      var sess = sessions[reqMode];
      if (sess.ctrl) {
        sess.ctrl.abort();
        sess.ctrl = null;
        sess.pendingMsg = null;
        if (curMode() === reqMode) setBusy(false);
        return;
      }

      if (SECRET_LEAK_RE.test(content)) {
        var proceed = window.confirm(
          "安全拦截：检测到输入中包含疑似 API Key 或私钥片段。\n强烈建议不要将真实密钥发给 AI 或留在聊天记录中，确定要继续发送吗？"
        );
        if (!proceed) return;
      }

      if (!normalizeBaseUrl(cfg.baseUrl) || !String(cfg.model || "").trim() || (isPresetNeedKey(cfg) && !String(runtimeApiKey || "").trim())) {
        openSettings(true);
        statusEl.textContent = "请先填写 API Base URL、Key 和模型名称";
        statusEl.className = "hc-ai-status err";
        return;
      }

      var endpointCheck = validateEndpoint(cfg.baseUrl, cfg.preset);
      if (!endpointCheck.ok) {
        openSettings(true);
        statusEl.textContent = endpointCheck.msg;
        statusEl.className = "hc-ai-status err";
        return;
      }

      openSettings(false);
      openHistoryDrawer(false);
      var reqSessionId = sess.sessionId || genSessionId();
      sess.sessionId = reqSessionId;
      var prevHistoryLen = sess.history.length;
      var historyBeforeCurrent = sess.history.slice();
      var userMsg = { role: "user", content: content };
      sess.history.push(userMsg);
      persistSession(reqMode);
      if (!opts || opts.clearInput !== false) {
        sess.draft = "";
        if (curMode() === reqMode) {
          inputEl.value = "";
          inputEl.style.height = "auto";
        }
      }
      if (opts && opts.clearQuote) {
        setPendingQuote(null, reqMode);
      }

      var cacheKey = [reqMode, cfg.preset || "", cfg.model || "", cfg.tokenTier || "auto", window.location.pathname, content].join("||");
      var allowRespCache = !(opts && (opts.bypassCache || opts.isDrill)) &&
        reqMode === "direct" && (prevHistoryLen === 0 || Boolean(opts && opts.cacheable));
      if (allowRespCache) {
        var cacheMap = loadRespCache();
        var hit = cacheMap[cacheKey];
        if (hit && hit.content) {
          sess.history.push({
            role: "assistant",
            content: hit.content,
            reasoning: hit.reasoning || "",
            refs: hit.refs || [],
            skills: hit.skills || [],
            cached: true
          });
          persistSession(reqMode);
          if (curMode() === reqMode) renderHistory();
          return;
        }
      }

      var assistantMsg = { role: "assistant", content: "", reasoning: "", refs: [] };
      sess.pendingMsg = assistantMsg;
      var botWrap = null;
      var botBubble = null;
      if (curMode() === reqMode) {
        renderHistory();
        botWrap = msgsEl.lastElementChild;
        botBubble = botWrap && botWrap.querySelector(".hc-ai-bubble");
        msgsEl.scrollTop = msgsEl.scrollHeight;
      }

      var ctrl = new AbortController();
      sess.ctrl = ctrl;
      if (curMode() === reqMode) setBusy(true);

      try {
        var reqCfg = Object.assign({}, cfg, { mode: reqMode });
        var selectionCtx = (opts && opts.selectionCtx) || null;
        var effectiveTier = resolveEffectiveTier(reqCfg, content, prevHistoryLen, selectionCtx, opts);
        var prof = getTierProfile(reqCfg, effectiveTier);
        var shortFollow = isShortFollowUp(content, prevHistoryLen, selectionCtx);
        var skipDyn = Boolean(selectionCtx) || (shortFollow && effectiveTier !== "full");
        var overviewOverride = reqCfg.tokenTier === "auto" ? 1000 : 0;
        var pageCtx = reqCfg.usePageCtx ? extractPageContext(content, { profile: prof, skipDynamic: skipDyn, overviewCharsOverride: overviewOverride }) : null;
        var retrievalQuery = selectionCtx && selectionCtx.headingPath
          ? (content + " " + selectionCtx.headingPath)
          : content;
        var skipHeavySkill = shortFollow && effectiveTier !== "full";
        var ctxTasks = await Promise.all([
          reqCfg.useSiteRag ? searchSiteRefs(retrievalQuery, prof.refCount) : Promise.resolve([]),
          (reqCfg.useSkill !== false && !skipHeavySkill)
            ? routeHelloCtfSkill(retrievalQuery, pageCtx, { maxDomains: prof.skillDomains, budget: prof.skillBudget })
            : Promise.resolve({ skills: [], contextText: "" })
        ]);
        var refs = ctxTasks[0];
        var skillCtx = ctxTasks[1];
        var sysPrompt = buildStableSystemPrompt(reqCfg, pageCtx);
        var dynamicCtx = buildDynamicTurnContext(reqCfg, pageCtx, refs, skillCtx, selectionCtx, effectiveTier);

        var apiMessages = [{ role: "system", content: sysPrompt }].concat(
          compactHistoryForApi(historyBeforeCurrent, content, dynamicCtx, reqCfg, effectiveTier)
        );

        var headers = { "Content-Type": "application/json" };
        var authHeader = resolveAuthHeader(runtimeApiKey, runtimeApiKeyHost, endpointCheck);
        if (authHeader) headers["Authorization"] = authHeader;

        var reqBody = {
          model: cfg.model.trim(),
          messages: apiMessages,
          stream: true
        };
        if (prof.maxTokens > 0) reqBody.max_tokens = prof.maxTokens;

        var resp = await fetch(endpointCheck.url + "/chat/completions", {
          method: "POST",
          headers: headers,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          signal: ctrl.signal,
          body: JSON.stringify(reqBody)
        });

        if (!resp.ok) {
          var errText = await resp.text().catch(function () { return ""; });
          throw new Error("HTTP " + resp.status + (errText ? "：" + errText.slice(0, 140) : ""));
        }

        var ctype = resp.headers.get("content-type") || "";
        var full = "";
        var reasoning = "";
        var paintRaf = 0;
        var collapsedOnAnswer = false;

        function cancelStreamPaint() {
          if (paintRaf) {
            if (window.cancelAnimationFrame) window.cancelAnimationFrame(paintRaf);
            else clearTimeout(paintRaf);
            paintRaf = 0;
          }
        }

        function flushStreamPaint() {
          paintRaf = 0;
          if (curMode() !== reqMode || !botWrap || !botWrap.isConnected || !botBubble) return;
          var stick = isNearBottom(msgsEl, 56);
          var parsed = splitThinkTags(full, reasoning);
          var isThinking = !parsed.content && Boolean(parsed.reasoning);
          var forceOpen = false;
          if (!isThinking && parsed.reasoning) {
            if (!collapsedOnAnswer) {
              collapsedOnAnswer = true;
              forceOpen = false;
            } else {
              var prevThink = botBubble.querySelector(".hc-ai-think");
              if (prevThink) forceOpen = prevThink.open;
            }
          }
          botBubble.innerHTML = renderAssistantHtml(full, reasoning, {
            thinking: isThinking,
            forceOpen: forceOpen
          });
          botWrap.dataset.rawContent = parsed.content || full;
          if (stick) msgsEl.scrollTop = msgsEl.scrollHeight;
        }

        function scheduleStreamPaint() {
          if (paintRaf) return;
          var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
          paintRaf = raf(flushStreamPaint);
        }

        if (ctype.indexOf("text/event-stream") >= 0 && resp.body && resp.body.getReader) {
          var reader = resp.body.getReader();
          var decoder = new TextDecoder("utf-8");
          var buf = "";
          while (true) {
            var step = await reader.read();
            if (step.done) break;
            buf += decoder.decode(step.value, { stream: true });
            var lines = buf.split(/\r?\n/);
            buf = lines.pop() || "";
            for (var i = 0; i < lines.length; i++) {
              var ln = lines[i].trim();
              if (!ln.startsWith("data:")) continue;
              var payload = ln.slice(5).trim();
              if (!payload || payload === "[DONE]") continue;
              try {
                var chunk = JSON.parse(payload);
                var delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
                if (delta) {
                  var rDelta = delta.reasoning_content || delta.reasoning;
                  var cDelta = delta.content;
                  if (rDelta) {
                    reasoning += rDelta;
                    assistantMsg.reasoning = reasoning;
                  }
                  if (cDelta) {
                    full += cDelta;
                    assistantMsg.content = full;
                  }
                  if (rDelta || cDelta) scheduleStreamPaint();
                }
              } catch (e) {}
            }
          }
          cancelStreamPaint();
          flushStreamPaint();
        } else {
          var data = await resp.json();
          var msgObj = (data.choices && data.choices[0] && data.choices[0].message) || {};
          full = msgObj.content || "";
          reasoning = msgObj.reasoning_content || msgObj.reasoning || "";
          assistantMsg.content = full || "（接口返回空内容）";
          assistantMsg.reasoning = reasoning;
          if (sess.sessionId !== reqSessionId) return;
          if (curMode() === reqMode && botBubble) {
            var stickOnce = isNearBottom(msgsEl, 56);
            botBubble.innerHTML = renderAssistantHtml(assistantMsg.content, reasoning, { thinking: false });
            if (stickOnce) msgsEl.scrollTop = msgsEl.scrollHeight;
          }
        }

        if (sess.sessionId !== reqSessionId) return;
        var finalSplit = splitThinkTags(full, reasoning);
        assistantMsg.content = finalSplit.content || (finalSplit.reasoning ? "" : "（接口未返回有效文本）");
        assistantMsg.reasoning = finalSplit.reasoning;
        assistantMsg.refs = refs;
        assistantMsg.skills = (skillCtx && skillCtx.skills) || [];
        sess.pendingMsg = null;
        sess.history.push(assistantMsg);
        persistSession(reqMode);
        if (allowRespCache && full) {
          var nextCache = loadRespCache();
          nextCache[cacheKey] = {
            content: assistantMsg.content,
            reasoning: assistantMsg.reasoning || "",
            refs: refs,
            skills: assistantMsg.skills,
            ts: Date.now()
          };
          saveRespCache(nextCache);
        }
        if (curMode() === reqMode) {
          var stickEnd = isNearBottom(msgsEl, 56);
          if (!stickEnd) sess.scrollTop = msgsEl.scrollTop;
          renderHistory(!stickEnd);
        }
      } catch (err) {
        if (sess.sessionId !== reqSessionId) return;
        if (err && err.name === "AbortError") {
          var abortSplit = splitThinkTags(assistantMsg.content || "", assistantMsg.reasoning || "");
          assistantMsg.content = abortSplit.content.trim() || (abortSplit.reasoning ? "" : "已停止生成。");
          assistantMsg.reasoning = abortSplit.reasoning;
          sess.pendingMsg = null;
          sess.history.push(assistantMsg);
          persistSession(reqMode);
          if (curMode() === reqMode) {
            var stickAbort = isNearBottom(msgsEl, 56);
            if (!stickAbort) sess.scrollTop = msgsEl.scrollTop;
            renderHistory(!stickAbort);
          }
        } else {
          sess.pendingMsg = null;
          sess.lastFailed = { text: content, selectionCtx: (opts && opts.selectionCtx) || null };
          var reason = err && err.message ? err.message : String(err);
          var tip = "请检查右上角设置中的 Base URL、API Key、模型名以及接口跨域（CORS）设置。";
          if (/HTTP\s+(401|403)\b/i.test(reason)) {
            tip = "API Key 无效、已过期或权限/额度不足，请点击右上角 ⚙ 重新填写。";
          } else if (/HTTP\s+429\b/i.test(reason)) {
            tip = "触发接口请求频率或额度限制（429），可稍等几秒后重试。";
          } else if (/Failed to fetch|NetworkError|Load failed/i.test(reason)) {
            tip = /11434|localhost|127\.0\.0\.1/i.test(cfg.baseUrl || "")
              ? "无法连接本地服务，请确认 Ollama 已启动并配置了允许跨域（`OLLAMA_ORIGINS=*`）。"
              : "网络连接失败或被跨域（CORS）拦截，请确认 Base URL 可访问且支持浏览器直连。";
          }
          if (curMode() === reqMode) {
            if (!botBubble || !botWrap || !botWrap.isConnected) {
              renderHistory();
              botWrap = appendMessageDom({ role: "assistant", content: "" }, false);
              botBubble = botWrap.querySelector(".hc-ai-bubble");
            }
            if (botBubble) {
              botBubble.innerHTML = renderMarkdown("请求失败：" + reason + "\n\n" + tip) +
                '<div><button type="button" class="hc-ai-retry-btn">↻ 点击重试</button></div>';
            }
          }
        }
      } finally {
        if (sess.ctrl === ctrl) sess.ctrl = null;
        if (curMode() === reqMode) {
          setBusy(false);
          if (isNearBottom(msgsEl, 56)) msgsEl.scrollTop = msgsEl.scrollHeight;
        }
      }
    }

    /* ---------- 事件绑定 ---------- */
    /* ---------- 自由拖动与视口边界限制 ---------- */
    function loadPos(key) {
      try {
        var raw = JSON.parse(localStorage.getItem(key) || "null");
        if (raw && typeof raw.left === "number" && typeof raw.top === "number") return raw;
      } catch (e) {}
      return null;
    }

    function savePos(key, pos) {
      try {
        if (pos) localStorage.setItem(key, JSON.stringify(pos));
        else localStorage.removeItem(key);
      } catch (e) {}
    }

    function clampPosition(el, left, top, targetW, targetH) {
      var rect = el.getBoundingClientRect();
      var w = typeof targetW === "number" && targetW > 0 ? targetW : rect.width;
      var h = typeof targetH === "number" && targetH > 0 ? targetH : rect.height;
      var pad = 8;
      var maxX = Math.max(pad, window.innerWidth - w - pad);
      var maxY = Math.max(pad, window.innerHeight - h - pad);
      var x = Math.min(maxX, Math.max(pad, left));
      var y = Math.min(maxY, Math.max(pad, top));
      el.style.left = Math.round(x) + "px";
      el.style.top = Math.round(y) + "px";
      el.style.right = "auto";
      el.style.bottom = "auto";
      return { left: Math.round(x), top: Math.round(y) };
    }

    function applySavedPos(el, key, targetW, targetH) {
      if (window.innerWidth <= 640) return;
      var saved = loadPos(key);
      if (saved) clampPosition(el, saved.left, saved.top, targetW, targetH);
    }

    function resetPos(el, key) {
      el.style.left = "";
      el.style.top = "";
      el.style.right = "";
      el.style.bottom = "";
      savePos(key, null);
    }

    applySavedPos(btn, BTN_POS_KEY);

    var suppressBtnClick = false;
    (function setupButtonDrag() {
      var drag = null;
      btn.addEventListener("pointerdown", function (e) {
        if (e.button !== 0 || window.innerWidth <= 640) return;
        var rect = btn.getBoundingClientRect();
        drag = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: rect.left,
          origTop: rect.top,
          moved: false
        };
        try { btn.setPointerCapture(e.pointerId); } catch (err) {}
      });
      btn.addEventListener("pointermove", function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        var dx = e.clientX - drag.startX;
        var dy = e.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) > 5) {
          drag.moved = true;
          btn.classList.add("dragging");
        }
        if (drag.moved) {
          clampPosition(btn, drag.origLeft + dx, drag.origTop + dy);
        }
      });
      function endBtnDrag(e) {
        if (!drag || e.pointerId !== drag.id) return;
        if (drag.moved) {
          suppressBtnClick = true;
          var rect = btn.getBoundingClientRect();
          savePos(BTN_POS_KEY, clampPosition(btn, rect.left, rect.top));
        }
        btn.classList.remove("dragging");
        try { btn.releasePointerCapture(e.pointerId); } catch (err) {}
        drag = null;
      }
      btn.addEventListener("pointerup", endBtnDrag);
      btn.addEventListener("pointercancel", endBtnDrag);
    })();

    var headEl = panel.querySelector(".hc-ai-head");
    (function setupPanelDrag() {
      var drag = null;
      headEl.addEventListener("pointerdown", function (e) {
        if (e.button !== 0 || window.innerWidth <= 640 || panel.classList.contains("docked")) return;
        if (e.target.closest("button, a, input, label")) return;
        var rect = panel.getBoundingClientRect();
        drag = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: rect.left,
          origTop: rect.top,
          moved: false
        };
        panel.classList.add("dragging");
        try { headEl.setPointerCapture(e.pointerId); } catch (err) {}
      });
      headEl.addEventListener("pointermove", function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        var dx = e.clientX - drag.startX;
        var dy = e.clientY - drag.startY;
        if (Math.hypot(dx, dy) > 2) drag.moved = true;
        if (drag.moved) {
          clampPosition(panel, drag.origLeft + dx, drag.origTop + dy);
        }
      });
      function endPanelDrag(e) {
        if (!drag || e.pointerId !== drag.id) return;
        panel.classList.remove("dragging");
        if (drag.moved) {
          preWidePos = null;
          var rect = panel.getBoundingClientRect();
          savePos(POS_KEY, clampPosition(panel, rect.left, rect.top));
        }
        try { headEl.releasePointerCapture(e.pointerId); } catch (err) {}
        drag = null;
      }
      headEl.addEventListener("pointerup", endPanelDrag);
      headEl.addEventListener("pointercancel", endPanelDrag);
      headEl.addEventListener("dblclick", function (e) {
        if (e.target.closest("button, a, input, label") || panel.classList.contains("docked")) return;
        preWidePos = null;
        resetPos(panel, POS_KEY);
        panel.style.width = "";
        panel.style.height = "";
        saveSize(null);
      });
    })();

    (function setupPanelResize() {
      var rz = null;
      panel.querySelectorAll(".hc-ai-rz").forEach(function (handle) {
        handle.addEventListener("pointerdown", function (e) {
          if (e.button !== 0 || window.innerWidth <= 640) return;
          e.preventDefault();
          e.stopPropagation();
          var rect = panel.getBoundingClientRect();
          rz = {
            id: e.pointerId,
            dir: handle.dataset.rz,
            startX: e.clientX,
            startY: e.clientY,
            origRect: rect,
            docked: panel.classList.contains("docked"),
            handle: handle
          };
          panel.classList.add("resizing");
          try { handle.setPointerCapture(e.pointerId); } catch (err) {}
        });
        handle.addEventListener("pointermove", function (e) {
          if (!rz || e.pointerId !== rz.id) return;
          var dx = e.clientX - rz.startX;
          var dy = e.clientY - rz.startY;
          if (rz.docked) {
            var maxDock = Math.max(360, Math.min(680, window.innerWidth - 320));
            var nw = Math.min(maxDock, Math.max(340, rz.origRect.width - dx));
            dockWidth = Math.round(nw);
            panel.style.width = dockWidth + "px";
            document.documentElement.style.setProperty("--hc-ai-dock-w", dockWidth + "px");
            return;
          }
          var r = rz.origRect;
          var left = r.left;
          var top = r.top;
          var w = r.width;
          var h = r.height;
          var dir = rz.dir;
          if (dir.indexOf("e") >= 0) w = Math.min(window.innerWidth - left - 8, Math.max(340, r.width + dx));
          if (dir.indexOf("s") >= 0) h = Math.min(window.innerHeight - top - 8, Math.max(380, r.height + dy));
          if (dir.indexOf("w") >= 0) {
            var newW = Math.min(r.right - 8, Math.max(340, r.width - dx));
            left = r.right - newW;
            w = newW;
          }
          if (dir.indexOf("n") >= 0) {
            var newH = Math.min(r.bottom - 8, Math.max(380, r.height - dy));
            top = r.bottom - newH;
            h = newH;
          }
          panel.style.left = Math.round(left) + "px";
          panel.style.top = Math.round(top) + "px";
          panel.style.right = "auto";
          panel.style.bottom = "auto";
          panel.style.width = Math.round(w) + "px";
          panel.style.height = Math.round(h) + "px";
        });
        function endResize(e) {
          if (!rz || e.pointerId !== rz.id) return;
          panel.classList.remove("resizing");
          if (rz.docked) {
            try { localStorage.setItem(DOCK_W_KEY, String(dockWidth)); } catch (err) {}
          } else {
            preWidePos = null;
            isWide = false;
            try { localStorage.setItem(WIDE_KEY, "0"); } catch (err) {}
            syncLayoutBtns();
            var pr = panel.getBoundingClientRect();
            saveSize({ w: Math.round(pr.width), h: Math.round(pr.height) });
            savePos(POS_KEY, { left: Math.round(pr.left), top: Math.round(pr.top) });
          }
          try { rz.handle.releasePointerCapture(e.pointerId); } catch (err) {}
          rz = null;
        }
        handle.addEventListener("pointerup", endResize);
        handle.addEventListener("pointercancel", endResize);
      });
    })();

    window.addEventListener("resize", function () {
      if (window.innerWidth <= 640) {
        document.documentElement.classList.remove("hc-ai-dock-open");
        return;
      }
      if (btn.style.left) {
        var br = btn.getBoundingClientRect();
        clampPosition(btn, br.left, br.top);
      }
      if (!panel.hidden) {
        applyPanelLayout();
        syncModePill();
        if (!panel.classList.contains("docked") && panel.style.left) {
          var pr = panel.getBoundingClientRect();
          var rt = getTargetPanelSize(isWide);
          clampPosition(panel, pr.left, pr.top, rt.w, rt.h);
        }
      }
    });

    var closeTimer = 0;
    function openPanel(flag) {
      var show = typeof flag === "boolean" ? flag : (panel.hidden || panel.classList.contains("closing"));
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = 0;
      }
      btn.classList.toggle("open", show);
      if (show) {
        panel.classList.remove("closing");
        panel.hidden = false;
        applyPanelLayout();
        syncHeaderState();
        renderHistory();
        if (window.requestAnimationFrame) {
          window.requestAnimationFrame(syncModePill);
        } else {
          setTimeout(syncModePill, 0);
        }
        if (!settingsOpen) inputEl.focus();
      } else {
        document.documentElement.classList.remove("hc-ai-dock-open");
        if (panel.hidden) return;
        panel.classList.add("closing");
        closeTimer = setTimeout(function () {
          closeTimer = 0;
          panel.classList.remove("closing");
          panel.hidden = true;
        }, 150);
      }
    }

    btn.onclick = function () {
      if (suppressBtnClick) { suppressBtnClick = false; return; }
      openPanel();
    };
    panel.querySelector("#hcAiClose").onclick = function () { openPanel(false); };
    setBtnEl.onclick = function () { pulseAnim(setBtnEl, "hc-ai-anim-spin-soft", 430); openSettings(); };
    panel.querySelector("#hcAiBack").onclick = function () { openSettings(false); };

    wideBtnEl.onclick = function () {
      pulseAnim(wideBtnEl, "hc-ai-anim-pop", 320);
      var wasDocked = isDocked;
      var prevRect = (!panel.hidden && !wasDocked) ? panel.getBoundingClientRect() : null;
      if (isDocked) {
        isDocked = false;
        isWide = true;
        try { localStorage.setItem(DOCK_KEY, "0"); } catch (e) {}
      } else {
        isWide = !isWide;
      }
      try { localStorage.setItem(WIDE_KEY, isWide ? "1" : "0"); } catch (e) {}
      syncLayoutBtns();
      applyPanelLayout({ fromWideToggle: true, wasDocked: wasDocked, prevRect: prevRect });
    };

    dockBtnEl.onclick = function () {
      pulseAnim(dockBtnEl, "hc-ai-anim-pop", 320);
      isDocked = !isDocked;
      try { localStorage.setItem(DOCK_KEY, isDocked ? "1" : "0"); } catch (e) {}
      syncLayoutBtns();
      applyPanelLayout();
    };

    function openFallbackNoteModal(pageTitle) {
      var modal = document.createElement("div");
      modal.className = "hc-ai-note-modal";
      modal.innerHTML =
        '<div class="hc-ai-note-dialog" role="dialog" aria-label="学习笔记预览">' +
          '<button type="button" class="hc-ai-note-mclose" title="关闭预览">关闭预览</button>' +
          '<iframe class="hc-ai-note-frame" sandbox="allow-scripts allow-modals" title="CTF 学习笔记预览"></iframe>' +
        "</div>";
      document.body.appendChild(modal);
      var frame = modal.querySelector(".hc-ai-note-frame");
      var closeBtn = modal.querySelector(".hc-ai-note-mclose");
      function destroy() {
        if (modal.parentNode) modal.parentNode.removeChild(modal);
      }
      closeBtn.onclick = destroy;
      modal.addEventListener("click", function (e) {
        if (e.target === modal) destroy();
      });
      return {
        setHtml: function (htmlStr) {
          if (frame) frame.srcdoc = htmlStr;
        },
        close: destroy
      };
    }

    async function exportInteractiveNotePdf() {
      var list = sessions.interactive.history.slice();
      if (exportingNote || !list.length) return;
      var directList = sessions.direct.history.slice();

      var pageTitle = ((document.querySelector(".hc-article h1, main h1") || {}).textContent || document.title || "CTF 互动教学").replace(/[¶#]+$/, "").trim();
      var pageUrl = window.location.pathname;
      var roundCount = list.filter(function (m) { return m && m.role === "user"; }).length;
      var directRoundCount = directList.filter(function (m) { return m && m.role === "user"; }).length;

      var noteWin = null;
      try { noteWin = window.open("", "_blank"); } catch (e) {}
      var modalPreview = null;
      if (noteWin) {
        try {
          noteWin.document.open();
          noteWin.document.write(buildNoteLoadingHtml(pageTitle));
          noteWin.document.close();
        } catch (e) { noteWin = null; }
      }
      if (!noteWin) {
        modalPreview = openFallbackNoteModal(pageTitle);
        modalPreview.setHtml(buildNoteLoadingHtml(pageTitle));
      }

      exportingNote = true;
      syncNoteBtn();

      var refMap = {};
      var refsAndSkills = [];
      list.concat(directList).forEach(function (m) {
        if (!m) return;
        (m.refs || []).forEach(function (r) {
          if (r && r.url && !refMap[r.url] && refsAndSkills.length < 8) {
            refMap[r.url] = true;
            refsAndSkills.push({ title: (r.section ? r.section + " · " : "") + r.title, url: r.url });
          }
        });
        (m.skills || []).forEach(function (s) {
          if (s && s.url && !refMap[s.url] && refsAndSkills.length < 8) {
            refMap[s.url] = true;
            refsAndSkills.push({ title: s.label, url: s.url });
          }
        });
      });

      var pageInfo = extractPageOutlineForNote(1000);
      var noteMarkdown = "";
      var notice = "";
      var hasApiCfg = Boolean(normalizeBaseUrl(cfg.baseUrl) && String(cfg.model || "").trim() && (!isPresetNeedKey(cfg) || String(runtimeApiKey || "").trim()));

      if (hasApiCfg) {
        var endpointCheck = validateEndpoint(cfg.baseUrl, cfg.preset);
        if (endpointCheck.ok) {
          try {
            var reqMsgs = buildNoteRequestMessages(list, pageTitle, refsAndSkills, {
              pageOutline: pageInfo.outline,
              pageOverview: pageInfo.overview,
              directHistory: directList
            });
            var headers = { "Content-Type": "application/json" };
            var authHeader = resolveAuthHeader(runtimeApiKey, runtimeApiKeyHost, endpointCheck);
            if (authHeader) headers["Authorization"] = authHeader;
            var resp = await fetch(endpointCheck.url + "/chat/completions", {
              method: "POST",
              headers: headers,
              credentials: "omit",
              referrerPolicy: "no-referrer",
              redirect: "error",
              body: JSON.stringify({
                model: cfg.model.trim(),
                messages: reqMsgs,
                max_tokens: 3200,
                stream: false
              })
            });
            if (!resp.ok) throw new Error("HTTP " + resp.status);
            var data = await resp.json();
            var content = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "";
            noteMarkdown = String(content).replace(/^```(?:markdown|md)?\s*\n/i, "").replace(/\n```\s*$/, "").trim();
          } catch (err) {
            notice = "AI 提炼接口调用失败（" + ((err && err.message) || "网络异常") + "），已自动切换为原对话整理版笔记。";
          }
        } else {
          notice = endpointCheck.msg + "，已自动切换为原对话整理版笔记。";
        }
      } else {
        notice = "当前未配置 API Key，已为你直接将全部互动对话整理成学习笔记（配置密钥后可由 AI 自动归纳提炼）。";
      }

      if (!noteMarkdown) {
        noteMarkdown = buildFallbackNoteMarkdown(list, pageTitle, notice, {
          directHistory: directList,
          refsAndSkills: refsAndSkills
        });
        notice = "";
      }

      try {
        var printHtml = buildNotePrintHtml({
          pageTitle: pageTitle,
          pageUrl: pageUrl,
          roundCount: roundCount,
          directRoundCount: directRoundCount,
          markdown: noteMarkdown,
          notice: notice
        });
        if (noteWin) {
          noteWin.document.open();
          noteWin.document.write(printHtml);
          noteWin.document.close();
          try { noteWin.opener = null; } catch (e) {}
        } else if (modalPreview) {
          modalPreview.setHtml(printHtml);
        }
      } catch (e) {}

      exportingNote = false;
      syncNoteBtn();
    }

    noteBtnEl.onclick = function () {
      pulseAnim(noteBtnEl, "hc-ai-anim-pop", 320);
      exportInteractiveNotePdf();
    };

    histBtnEl.onclick = function () {
      pulseAnim(histBtnEl, "hc-ai-anim-wiggle", 390);
      openHistoryDrawer();
    };
    histDrawerEl.querySelector("#hcAiHistBack").onclick = function () { openHistoryDrawer(false); };
    histDrawerEl.querySelector("#hcAiHistNew").onclick = function () { startNewSession(curMode()); };

    var newBtnEl = panel.querySelector("#hcAiNew");
    newBtnEl.onclick = function () {
      pulseAnim(newBtnEl, "hc-ai-anim-spin-90", 350);
      startNewSession(curMode());
    };

    function triggerDrillQuestion() {
      sendPrompt(
        "请结合当前页面对应的核心知识点（若当前页非具体方向教程则从 Web/Misc 入门任选），按「先用 2 句最小原理解析建立直觉，再紧跟 1 道聚焦单一考点的【入门】微靶练习题」的节奏开始教学。\n" +
        "要求：给出清晰的题目背景、关键源码或密文/过滤规则，以及需要我提交的内容格式；先不要剧透答案，等待我提交 Payload 后再由你评判。",
        { mode: "interactive", isDrill: true }
      );
    }

    panel.querySelectorAll(".hc-ai-mode button").forEach(function (b) {
      b.onclick = function () {
        switchWindow(b.dataset.mode === "interactive" ? "interactive" : "direct");
      };
    });

    if (uploadHintEl) uploadHintEl.onclick = function () { openSettings(true); };

    pageCtxEl.onchange = function () { cfg.usePageCtx = pageCtxEl.checked; saveCfg(cfg); syncUploadHint(); };
    siteRagEl.onchange = function () { cfg.useSiteRag = siteRagEl.checked; saveCfg(cfg); syncUploadHint(); };
    skillEl.onchange = function () { cfg.useSkill = skillEl.checked; saveCfg(cfg); syncUploadHint(); };

    clearKeyEl.onclick = function () {
      runtimeApiKey = "";
      runtimeApiKeyHost = "";
      saveSessionKey("", "");
      saveLocalKey("");
      ["direct", "interactive"].forEach(function (m) {
        finalizeActiveStream(m);
        sessions[m].sessionId = null;
        sessions[m].history = [];
        sessions[m].draft = "";
        sessions[m].quote = null;
        sessions[m].scrollTop = null;
        sessions[m].pendingMsg = null;
        sessions[m].lastFailed = null;
        sessionStores[m] = saveSessionStore(m, { activeId: null, list: [] });
        try { sessionStorage.removeItem(SESSIONS_KEYS[m]); } catch (e) {}
        try { sessionStorage.removeItem(HIST_KEYS[m]); } catch (e) {}
      });
      try { sessionStorage.removeItem(RESP_CACHE_KEY); } catch (e) {}
      try { sessionStorage.removeItem(OR_PKCE_KEY); } catch (e) {}
      pendingOrPkce = null;
      pendingOrAuthWin = null;
      inputEl.value = "";
      renderQuoteBar(null);
      syncKeyInputPlaceholder();
      syncHeaderState();
      syncStoreModeUI();
      renderHistory();
      statusEl.textContent = "已彻底清除密钥、会话历史与本地缓存";
      statusEl.className = "hc-ai-status ok";
    };

    panel.querySelector("#hcAiSave").onclick = function () {
      var endpointCheck = validateEndpoint(baseEl.value, cfg.preset);
      if (!endpointCheck.ok) {
        statusEl.textContent = endpointCheck.msg;
        statusEl.className = "hc-ai-status err";
        return;
      }
      var typedKey = keyEl.value.trim();
      cfg.baseUrl = endpointCheck.url;
      cfg.model = modelEl.value.trim();
      saveLocalKey("");

      if (endpointCheck.isLoopback) {
        runtimeApiKey = "";
        runtimeApiKeyHost = "";
        saveSessionKey("", "");
        statusEl.textContent = "已保存本地 Ollama 配置（免密钥，不发送云端 Key）";
      } else {
        var effectiveKey = typedKey || (runtimeApiKeyHost === endpointCheck.host ? runtimeApiKey : "");
        runtimeApiKey = effectiveKey;
        runtimeApiKeyHost = effectiveKey ? endpointCheck.host : "";
        if (cfg.storageMode === "session") {
          saveSessionKey(effectiveKey, runtimeApiKeyHost);
          statusEl.textContent = "已保存到当前标签页会话（密钥已隐藏，关页销毁）";
        } else {
          saveSessionKey("", "");
          statusEl.textContent = "已仅存内存（刷新页面或关闭标签页即销毁）";
        }
      }
      saveCfg(cfg);
      syncKeyInputPlaceholder();
      syncHeaderState();
      syncStoreModeUI();
      renderHistory();
      statusEl.className = "hc-ai-status ok";
    };

    panel.querySelector("#hcAiTest").onclick = async function () {
      var model = modelEl.value.trim();
      var endpointCheck = validateEndpoint(baseEl.value, cfg.preset);
      if (!endpointCheck.ok) {
        statusEl.textContent = endpointCheck.msg;
        statusEl.className = "hc-ai-status err";
        return;
      }
      if (!model) {
        statusEl.textContent = "请先填写模型名";
        statusEl.className = "hc-ai-status err";
        return;
      }
      statusEl.textContent = "测试中…";
      statusEl.className = "hc-ai-status";
      try {
        var headers = { "Content-Type": "application/json" };
        var typedTestKey = keyEl.value.trim();
        var testKey = typedTestKey || runtimeApiKey;
        var testKeyHost = typedTestKey ? endpointCheck.host : runtimeApiKeyHost;
        var authHeader = resolveAuthHeader(testKey, testKeyHost, endpointCheck);
        if (authHeader) headers["Authorization"] = authHeader;
        var r = await fetch(endpointCheck.url + "/chat/completions", {
          method: "POST",
          headers: headers,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          body: JSON.stringify({ model: model, messages: [{ role: "user", content: "hi" }], max_tokens: 8 })
        });
        if (!r.ok) throw new Error("HTTP " + r.status);
        statusEl.textContent = "连接成功";
        statusEl.className = "hc-ai-status ok";
      } catch (e) {
        statusEl.textContent = "连接失败：" + (e.message || "网络/CORS 错误");
        statusEl.className = "hc-ai-status err";
      }
    };

    function buildSelectionContextPayload(selObj) {
      if (!selObj || !selObj.text) return null;
      var ctx = selObj.ctx || {};
      return {
        text: selObj.text,
        isCode: Boolean(selObj.isCode),
        lang: selObj.lang || "",
        fromInteractive: Boolean(selObj.fromInteractive),
        headingPath: ctx.headingPath || "",
        blockText: ctx.blockText || "",
        beforeText: ctx.beforeText || "",
        afterText: ctx.afterText || ""
      };
    }

    function submitComposer() {
      var mode = curMode();
      var sess = sessions[mode];
      var rawInput = String(inputEl.value || "").trim();
      if (!rawInput && !sess.quote) return;
      if (sess.quote) {
        var q = sess.quote;
        var lead = rawInput || (q.fromInteractive
          ? "请帮我详细拆解并讲透这段来自互动教学的内容："
          : (q.isCode ? "请帮我分析这段代码/命令：" : "请帮我解释这段内容："));
        sendPrompt(lead + "\n\n" + formatQuotedBlock(q), {
          mode: mode,
          clearQuote: true,
          selectionCtx: buildSelectionContextPayload(q)
        });
        return;
      }
      sendPrompt(rawInput, { mode: mode });
    }

    sendEl.onclick = function () {
      pulseAnim(sendEl, "hc-ai-anim-send", 330);
      var sess = curSession();
      if (sess.ctrl) {
        sess.ctrl.abort();
        sess.ctrl = null;
        sess.pendingMsg = null;
        setBusy(false);
      } else {
        submitComposer();
      }
    };

    window.addEventListener("pageshow", function () {
      document.documentElement.classList.remove("hc-ai-page-leaving");
    });

    panel.addEventListener("click", function (e) {
      var link = e.target.closest("a.hc-ai-intlink, a.hc-ai-ref");
      if (!link) return;
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || link.target === "_blank") return;
      var href = link.getAttribute("href");
      if (!href) return;
      try {
        var targetUrl = new URL(link.href, window.location.href);
        if (targetUrl.origin !== window.location.origin) return;
        if (targetUrl.pathname === window.location.pathname && targetUrl.hash) return;
        if (prefersReducedMotion()) return;
        e.preventDefault();
        document.documentElement.classList.add("hc-ai-page-leaving");
        setTimeout(function () {
          window.location.href = targetUrl.href;
        }, 150);
      } catch (err) {}
    });

    inputEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        submitComposer();
        return;
      }
      if (e.key === "ArrowUp" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !inputEl.value.trim()) {
        var hist = curSession().history;
        for (var i = hist.length - 1; i >= 0; i--) {
          if (hist[i] && hist[i].role === "user" && hist[i].content) {
            e.preventDefault();
            inputEl.value = hist[i].content;
            curSession().draft = inputEl.value;
            inputEl.style.height = "auto";
            inputEl.style.height = Math.min(112, inputEl.scrollHeight) + "px";
            inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
            break;
          }
        }
      }
    });
    inputEl.addEventListener("input", function () {
      curSession().draft = inputEl.value;
      inputEl.style.height = "auto";
      inputEl.style.height = Math.min(112, inputEl.scrollHeight) + "px";
    });

    msgsEl.addEventListener("click", function (e) {
      var foldBtn = e.target.closest(".hc-ai-code-toggle");
      if (foldBtn) {
        var codeWrap = foldBtn.closest(".hc-ai-codewrap");
        if (codeWrap) {
          var collapsed = codeWrap.classList.toggle("is-collapsed");
          var n = foldBtn.dataset.lines || "";
          foldBtn.textContent = collapsed ? ("展开全部（" + n + " 行）") : "收起代码";
        }
        return;
      }
      var toDirectBtn = e.target.closest(".hc-ai-msg-todirect");
      if (toDirectBtn) {
        var tdWrap = toDirectBtn.closest(".hc-ai-msg");
        var tdRaw = String((tdWrap && tdWrap.dataset.rawContent) || "").trim();
        if (!tdRaw) return;
        var tdSnippet = tdRaw.length > 1200 ? (tdRaw.slice(0, 1200) + "\n…（已截断）") : tdRaw;
        var tdQuote = {
          text: tdSnippet,
          isCode: false,
          lang: "",
          fromInteractive: true,
          ctx: {
            headingPath: "互动教学窗口当前题目/对话",
            blockText: tdRaw.slice(0, 900),
            beforeText: "",
            afterText: ""
          }
        };
        switchWindow("direct");
        setPendingQuote(tdQuote, "direct");
        openSettings(false);
        inputEl.focus();
        return;
      }
      var regenBtn = e.target.closest(".hc-ai-msg-regen");
      if (regenBtn) {
        var sess = curSession();
        if (sess.ctrl) return;
        var msgWrap = regenBtn.closest(".hc-ai-msg");
        var idx = msgWrap && msgWrap.dataset.msgIdx ? parseInt(msgWrap.dataset.msgIdx, 10) : -1;
        if (isNaN(idx) || idx < 0 || idx >= sess.history.length) return;
        var userIdx = -1;
        for (var k = idx - 1; k >= 0; k--) {
          if (sess.history[k] && sess.history[k].role === "user") { userIdx = k; break; }
        }
        if (userIdx < 0) return;
        var retryText = sess.history[userIdx].content;
        sess.history = sess.history.slice(0, userIdx);
        persistSession(curMode());
        sendPrompt(retryText, { mode: curMode(), clearInput: false, bypassCache: true });
        return;
      }
      var retryBtn = e.target.closest(".hc-ai-retry-btn");
      if (retryBtn) {
        var rsess = curSession();
        if (rsess.ctrl || !rsess.lastFailed) return;
        var failed = rsess.lastFailed;
        rsess.lastFailed = null;
        if (rsess.history.length && rsess.history[rsess.history.length - 1].role === "user") {
          rsess.history.pop();
          persistSession(curMode());
        }
        sendPrompt(failed.text, {
          mode: curMode(),
          clearInput: false,
          selectionCtx: failed.selectionCtx
        });
        return;
      }
      var copyCode = e.target.closest(".hc-ai-copy-code");
      if (copyCode) {
        var wrap = copyCode.closest(".hc-ai-codewrap");
        var codeEl = wrap && wrap.querySelector("code");
        if (codeEl && navigator.clipboard) {
          navigator.clipboard.writeText(codeEl.textContent || "").then(function () {
            copyCode.textContent = "已复制";
            setTimeout(function () { copyCode.textContent = "复制"; }, 1400);
          });
        }
        return;
      }
      var copyMsg = e.target.closest(".hc-ai-msg-copy");
      if (copyMsg) {
        var msgWrap = copyMsg.closest(".hc-ai-msg");
        var raw = (msgWrap && msgWrap.dataset.rawContent) || "";
        var label = copyMsg.querySelector("span");
        if (raw && navigator.clipboard) {
          navigator.clipboard.writeText(raw).then(function () {
            if (label) {
              label.textContent = "已复制";
              setTimeout(function () { label.textContent = "复制"; }, 1400);
            }
          });
        }
      }
    });

    /* ---------- 正文划词 AI 工具条（解释 / 出题 / 引用提问 + Alt+A） ---------- */
    var lastSelectionObj = null;
    function hideSelBar() { selBar.hidden = true; }

    function readSelectionObj() {
      var sel = window.getSelection ? window.getSelection() : null;
      if (!sel || !sel.rangeCount) return null;
      var anchor = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      var focus = sel.focusNode && (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement);
      var node = anchor || focus;
      if (!node) return null;
      if (selBar.contains(node) || btn.contains(node)) return null;
      if (node.closest && node.closest("input, textarea, [contenteditable='true'], button")) return null;

      var txt = String(sel.toString() || "").trim();
      if (!txt || txt.length < 2) return null;
      var truncated = false;
      if (txt.length > 1500) {
        txt = txt.slice(0, 1500) + "\n…（已截断）";
        truncated = true;
      }

      var rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return null;

      var codeEl = (anchor && anchor.closest("pre, code")) || (focus && focus.closest("pre, code"));
      var isCode = Boolean(codeEl);
      var lang = "";
      if (codeEl) {
        var codeInner = codeEl.tagName === "PRE" ? (codeEl.querySelector("code") || codeEl) : codeEl;
        var cls = String(codeInner.className || "") + " " + String(codeEl.className || "");
        var m = cls.match(/language-([a-z0-9_+-]+)/i);
        if (m) lang = m[1].toLowerCase();
        if (!lang && codeEl.closest) {
          var cw = codeEl.closest(".hc-ai-codewrap");
          var barLang = cw && cw.querySelector(".hc-ai-codebar span");
          if (barLang && barLang.textContent) lang = barLang.textContent.trim().toLowerCase();
        }
      }

      if (panel.contains(node)) {
        if (curMode() !== "interactive" || panel.hidden) return null;
        var aBubble = anchor && anchor.closest("#hcAiMsgs .hc-ai-bubble");
        var fBubble = focus && focus.closest("#hcAiMsgs .hc-ai-bubble");
        if (!aBubble || !fBubble) return null;
        var msgWrap = aBubble.closest(".hc-ai-msg");
        var msgRaw = String((msgWrap && msgWrap.dataset.rawContent) || (aBubble.textContent || "")).trim();
        return {
          text: txt,
          isCode: isCode,
          lang: lang,
          truncated: truncated,
          rect: rect,
          source: "interactive",
          fromInteractive: true,
          ctx: {
            headingPath: "互动教学窗口当前题目/对话",
            blockText: msgRaw.slice(0, 900),
            beforeText: "",
            afterText: ""
          }
        };
      }

      var inContent = (anchor && anchor.closest(".hc-article, main, .wrap, article, .md-content")) ||
        (focus && focus.closest(".hc-article, main, .wrap, article, .md-content"));
      if (!inContent) return null;

      var ctx = extractSelectionContext(anchor, focus, txt);
      return { text: txt, isCode: isCode, lang: lang, truncated: truncated, rect: rect, source: "page", fromInteractive: false, ctx: ctx };
    }

    function positionSelBar(rect, source) {
      setSelBarSource(source);
      selBar.hidden = false;
      var w = selBar.offsetWidth || 184;
      var h = selBar.offsetHeight || 34;
      var left = Math.min(window.innerWidth - w - 12, Math.max(12, rect.left + rect.width / 2 - w / 2));
      var top = rect.top - h - 8;
      if (top < 12) {
        top = Math.min(window.innerHeight - h - 12, rect.bottom + 8);
      }
      selBar.style.left = Math.round(left) + "px";
      selBar.style.top = Math.round(top) + "px";
    }

    function refreshSelectionBar() {
      var obj = readSelectionObj();
      if (!obj) {
        hideSelBar();
        return;
      }
      lastSelectionObj = obj;
      positionSelBar(obj.rect, obj.source);
    }

    function handleSelectionAction(act, selObj) {
      if (!selObj || !selObj.text) return;
      hideSelBar();
      if (window.getSelection) {
        try { window.getSelection().removeAllRanges(); } catch (e) {}
      }
      openPanel(true);
      openSettings(false);

      if (act === "to-direct-quote") {
        switchWindow("direct");
        setPendingQuote(selObj, "direct");
        inputEl.focus();
        return;
      }

      if (act === "quote") {
        switchWindow("direct");
        setPendingQuote(selObj, "direct");
        inputEl.focus();
        return;
      }

      var targetMode = "direct";
      var block = formatQuotedBlock(selObj);
      var promptText = "";
      if (act === "to-direct-explain") {
        targetMode = "direct";
        switchWindow("direct");
        promptText = selObj.isCode
          ? "我在互动教学窗口遇到这段代码/Payload，请直接讲透它的含义、执行逻辑与关键点：\n\n" + block
          : "我在互动教学窗口遇到这段不太理解的内容，请帮我直接讲透它的含义、原理与作用：\n\n" + block;
      } else if (act === "drill") {
        targetMode = "interactive";
        switchWindow("interactive");
        promptText =
          "请围绕我选中的这段教程内容，按「先用 2 句最小原理解析建立直觉，再紧跟 1 道聚焦该考点的【入门】微靶练习题」的节奏开始教学。\n" +
          "要求：给出题目背景、关键源码/密文或过滤规则与提交格式；先不要剧透答案，等我提交 Payload 后再评判。\n\n" +
          block;
      } else {
        targetMode = "direct";
        switchWindow("direct");
        promptText = selObj.isCode
          ? "请逐行解释教程里的这段代码/命令的作用、核心安全风险或 CTF 利用点：\n\n" + block
          : "请结合当前教程上下文，用通俗易懂的方式解释这段内容（如为 CTF 术语或漏洞概念，请说明原理与常见排查点）：\n\n" + block;
      }

      var hasUsableConfig = Boolean(
        normalizeBaseUrl(cfg.baseUrl) &&
        String(cfg.model || "").trim() &&
        (!isPresetNeedKey(cfg) || String(runtimeApiKey || "").trim())
      );
      if (!hasUsableConfig) {
        setPendingQuote(selObj, targetMode);
      }
      sendPrompt(promptText, {
        mode: targetMode,
        clearInput: false,
        cacheable: act === "explain" || act === "to-direct-explain",
        isDrill: act === "drill",
        selectionCtx: buildSelectionContextPayload(selObj)
      });
    }

    selBar.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    selBar.addEventListener("click", function (e) {
      var actBtn = e.target.closest("[data-sel-act]");
      if (!actBtn) return;
      handleSelectionAction(actBtn.dataset.selAct, lastSelectionObj);
    });

    document.addEventListener("mouseup", function (e) {
      if (selBar.contains(e.target) || btn.contains(e.target)) return;
      if (panel.contains(e.target)) {
        if (curMode() !== "interactive" || !e.target.closest || !e.target.closest("#hcAiMsgs .hc-ai-bubble")) {
          return;
        }
      }
      setTimeout(refreshSelectionBar, 10);
    });
    document.addEventListener("keyup", function (e) {
      if (e.shiftKey || e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
        setTimeout(refreshSelectionBar, 10);
      }
    });

    var selDebounce = 0;
    document.addEventListener("selectionchange", function () {
      var activeEl = document.activeElement;
      if (activeEl && (selBar.contains(activeEl) || (activeEl.closest && activeEl.closest("input, textarea, [contenteditable='true']")))) return;
      clearTimeout(selDebounce);
      selDebounce = setTimeout(refreshSelectionBar, 180);
    });

    msgsEl.addEventListener("scroll", hideSelBar, { passive: true });
    document.addEventListener("mousedown", function (e) {
      if (!selBar.contains(e.target)) hideSelBar();
    });
    window.addEventListener("scroll", hideSelBar, { passive: true });
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === "/") {
        e.preventDefault();
        openPanel();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "a" || e.key === "A")) {
        var obj = readSelectionObj() || (!selBar.hidden ? lastSelectionObj : null);
        if (obj) {
          e.preventDefault();
          handleSelectionAction(obj.source === "interactive" ? "to-direct-quote" : "quote", obj);
          return;
        }
      }
      if (e.key === "Escape") {
        hideSelBar();
        if (settingsOpen) openSettings(false);
        else if (!panel.hidden) openPanel(false);
      }
    });

      var pendingOrPkce = null;
      var pendingOrAuthWin = null;

      async function exchangeOpenRouterCode(code, verifier) {
        openPanel(true);
        openSettings(true, true);
        statusEl.textContent = "正在完成 OpenRouter 授权…";
        statusEl.className = "hc-ai-status";

        try {
          var resp = await fetch("https://openrouter.ai/api/v1/auth/keys", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "omit",
            referrerPolicy: "no-referrer",
            redirect: "error",
            body: JSON.stringify({
              code: code,
              code_verifier: verifier,
              code_challenge_method: "S256"
            })
          });
          if (!resp.ok) throw new Error("HTTP " + resp.status);
          var data = await resp.json();
          var newKey = data && typeof data.key === "string" ? data.key.trim() : "";
          if (!newKey) throw new Error("未返回有效 Key");

          cfg.preset = "openrouter";
          cfg.baseUrl = "https://openrouter.ai/api/v1";
          if (!cfg.model || cfg.model.indexOf("/") < 0) cfg.model = "openrouter/free";
          runtimeApiKey = newKey;
          runtimeApiKeyHost = "openrouter.ai";
          if (cfg.storageMode === "session") saveSessionKey(newKey, "openrouter.ai");
          else saveSessionKey("", "");
          saveCfg(cfg);
          if (baseEl) baseEl.value = cfg.baseUrl;
          if (modelEl) modelEl.value = cfg.model;
          renderPresets();
          syncKeyInputPlaceholder();
          syncHeaderState();
          syncStoreModeUI();
          renderHistory();
          statusEl.textContent = "OpenRouter 一键登录成功，已自动配置免费模型";
          statusEl.className = "hc-ai-status ok";
        } catch (err) {
          statusEl.textContent = "OpenRouter 授权换取 Key 失败：" + ((err && err.message) || "网络或跨域异常");
          statusEl.className = "hc-ai-status err";
        }
      }

      window.addEventListener("message", function (e) {
        if (e.origin !== window.location.origin) return;
        if (!pendingOrPkce || !pendingOrAuthWin || e.source !== pendingOrAuthWin) return;
        var d = e.data;
        if (!d || d.type !== "hc-ai-or-code" || typeof d.code !== "string" || !d.code) return;
        var pkce = pendingOrPkce;
        var winRef = pendingOrAuthWin;
        pendingOrPkce = null;
        pendingOrAuthWin = null;
        try { if (winRef && !winRef.closed) winRef.close(); } catch (err) {}
        if (pkce.ts && Date.now() - pkce.ts > 900000) return;
        exchangeOpenRouterCode(d.code, pkce.verifier);
      });

      if (orOauthBtnEl) {
        orOauthBtnEl.onclick = async function () {
          var authWin = null;
          try { authWin = window.open("", "_blank"); } catch (e) {}
          if (authWin) {
            try {
              authWin.document.open();
              authWin.document.write('<!DOCTYPE html><meta charset="utf-8"><title>正在前往 OpenRouter 授权…</title><p style="font-family:sans-serif;padding:32px;color:#334155;">正在前往 OpenRouter 授权页面，请稍候…</p>');
              authWin.document.close();
            } catch (e) {}
          }
          try {
            var pair = await generatePkcePair();
            cfg.preset = "openrouter";
            cfg.baseUrl = "https://openrouter.ai/api/v1";
            var typedModel = (modelEl && modelEl.value || "").trim();
            cfg.model = (typedModel && typedModel.indexOf("/") >= 0) ? typedModel : "openrouter/free";
            saveCfg(cfg);
            var authUrl = buildOpenRouterAuthUrl(window.location.href, pair.challenge);
            if (authWin && !authWin.closed) {
              pendingOrPkce = { verifier: pair.verifier, ts: Date.now() };
              pendingOrAuthWin = authWin;
              statusEl.textContent = "已在新窗口打开 OpenRouter，请完成登录授权…";
              statusEl.className = "hc-ai-status";
              authWin.location.replace(authUrl);
            } else {
              sessionStorage.setItem(OR_PKCE_KEY, JSON.stringify({ verifier: pair.verifier, ts: Date.now() }));
              window.location.assign(authUrl);
            }
          } catch (err) {
            if (authWin && !authWin.closed) {
              try { authWin.close(); } catch (e) {}
            }
            statusEl.textContent = "当前浏览器或非 HTTPS 环境不支持一键登录，请点上方链接手动获取 Key";
            statusEl.className = "hc-ai-status err";
          }
        };
      }

      async function handleOpenRouterOAuthCallback() {
        var params;
        try { params = new URLSearchParams(window.location.search || ""); } catch (e) { return; }
        var code = params.get("code");
        var rawPkce = null;
        try { rawPkce = sessionStorage.getItem(OR_PKCE_KEY); } catch (e) {}
        if (!code || !rawPkce) return;

        try { sessionStorage.removeItem(OR_PKCE_KEY); } catch (e) {}
        try {
          params.delete("code");
          var qs = params.toString();
          var cleanUrl = window.location.pathname + (qs ? "?" + qs : "") + (window.location.hash || "");
          window.history.replaceState({}, "", cleanUrl);
        } catch (e) {}

        var verifier = "";
        try {
          var parsedPkce = JSON.parse(rawPkce);
          if (parsedPkce && typeof parsedPkce.verifier === "string" && (!parsedPkce.ts || Date.now() - parsedPkce.ts <= 900000)) {
            verifier = parsedPkce.verifier;
          }
        } catch (e) {}
        if (!verifier) return;

        exchangeOpenRouterCode(code, verifier);
      }

    syncHeaderState();
    syncModePlaceholder();
    renderQuoteBar(curSession().quote);
    renderHistory();
    handleOpenRouterOAuthCallback();

    var staleLauncher = document.getElementById("hc-ai-launcher");
    if (staleLauncher && staleLauncher.parentNode) staleLauncher.parentNode.removeChild(staleLauncher);
    if (window.__hcAiAutoOpen) {
      window.__hcAiAutoOpen = false;
      openPanel(true);
    }
    if (window.__hcAiShowSelOnLoad) {
      window.__hcAiShowSelOnLoad = false;
      setTimeout(refreshSelectionBar, 20);
    }
  }

  function safeMount() {
    try {
      mount();
    } catch (err) {
      if (window.console && console.warn) {
        console.warn("[CTF 助教] 初始化异常，已安全降级：", err);
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", safeMount);
  } else {
    safeMount();
  }
})();
