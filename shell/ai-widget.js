/* ============================================================
   HBEU-OSC-CTF 全站悬浮窗 AI 助手 ai-widget.js
   纯静态前端 BYOK（OpenAI 兼容接口 + 本地 Ollama），零后端依赖：
   - 视觉与站内 shell.css 极客纸感 / 终端精致风高度统一；
   - 支持「标准 420px ↔ 宽屏 640px」一键切换与整页覆盖式 API 设置视图；
   - 支持「当前页面感知 + 站内 search_index.json 轻量 RAG」；
   - 支持「直答助教 / 启发导师」双教学模式、SSE 流式输出与划词「问 AI」；
   - 按配置、存储、安全 Markdown、会话、网络、悬浮窗与笔记导出模块化拆分；
   - 对话历史持久化在 localStorage，API Key 仅存内存/可选 sessionStorage（绝不落盘 localStorage）。
   ============================================================ */
(function () {
  "use strict";
  var scriptEl = document.currentScript;
  if (window.__hcAiWidget || (scriptEl && scriptEl.hcAiExpired)) return;
  window.__hcAiWidget = true;

  var SITE_ROOT = scriptEl && scriptEl.src
    ? new URL("../", scriptEl.src)
    : new URL("./", window.location.href);

  function siteUrl(path) {
    return new URL(String(path || "").replace(/^\/+/, ""), SITE_ROOT).href;
  }

  var modulePromises = {};
  function loadAiModule(name) {
    var exportName = name === "note-export" ? "noteExport" : name;
    if (window.__hcAiModules && window.__hcAiModules[exportName]) {
      return Promise.resolve(window.__hcAiModules[exportName]);
    }
    if (modulePromises[name]) return modulePromises[name];
    modulePromises[name] = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.async = true;
      s.src = siteUrl("shell/ai/" + name + ".js");
      s.onload = function () {
        if (window.__hcAiModules && window.__hcAiModules[exportName]) {
          resolve(window.__hcAiModules[exportName]);
        } else {
          reject(new Error("模块 " + name + " 未导出"));
        }
      };
      s.onerror = function () { reject(new Error("模块 " + name + " 加载失败")); };
      document.head.appendChild(s);
    }).catch(function (err) {
      delete modulePromises[name];
      throw err;
    });
    return modulePromises[name];
  }

  var cfgMod, storageMod, mdMod, sessionMod, netMod, noteExportMod, boundary, retriever;
  var CFG_KEY, HIST_KEYS, SESSIONS_KEYS, MAX_SAVED_SESSIONS, MAX_HISTORY, MAX_PAGE_CHARS;
  var WIDE_KEY, SIZE_KEY, DOCK_KEY, DOCK_W_KEY, POS_KEY, BTN_POS_KEY;
  var SESSION_KEY, RESP_CACHE_KEY, OR_PKCE_KEY;
  var SECRET_LEAK_RE, PRESETS, QUICK_PROMPTS_BY_MODE, DEFAULT_CFG;

  function bindCoreModules(mods) {
    cfgMod = mods[0];
    storageMod = mods[1];
    mdMod = mods[2];
    sessionMod = mods[3];
    netMod = mods[4];

    CFG_KEY = cfgMod.CFG_KEY;
    HIST_KEYS = cfgMod.HIST_KEYS;
    SESSIONS_KEYS = cfgMod.SESSIONS_KEYS;
    MAX_SAVED_SESSIONS = cfgMod.MAX_SAVED_SESSIONS;
    MAX_HISTORY = cfgMod.MAX_HISTORY;
    MAX_PAGE_CHARS = cfgMod.MAX_PAGE_CHARS;
    WIDE_KEY = cfgMod.WIDE_KEY;
    SIZE_KEY = cfgMod.SIZE_KEY;
    DOCK_KEY = cfgMod.DOCK_KEY;
    DOCK_W_KEY = cfgMod.DOCK_W_KEY;
    POS_KEY = cfgMod.POS_KEY;
    BTN_POS_KEY = cfgMod.BTN_POS_KEY;
    SESSION_KEY = cfgMod.SESSION_KEY;
    RESP_CACHE_KEY = cfgMod.RESP_CACHE_KEY;
    OR_PKCE_KEY = cfgMod.OR_PKCE_KEY;
    SECRET_LEAK_RE = cfgMod.SECRET_LEAK_RE;
    PRESETS = cfgMod.PRESETS;
    QUICK_PROMPTS_BY_MODE = cfgMod.QUICK_PROMPTS_BY_MODE;
    DEFAULT_CFG = cfgMod.DEFAULT_CFG;

    boundary = cfgMod.createErrorBoundary(function (scope, err) {
      if (window.console && console.warn) {
        console.warn("[CTF 助教][" + scope + "]", err);
      }
    });
    retriever = netMod.createSiteRetriever(siteUrl, boundary.report);
  }

  function ensureNoteExportModule() {
    if (noteExportMod) return Promise.resolve(noteExportMod);
    return loadAiModule("note-export").then(function (m) {
      noteExportMod = m;
      return m;
    });
  }

  function esc(s) { return mdMod.esc(s); }
  function renderMarkdown(md) { return mdMod.renderMarkdown(md, SITE_ROOT); }
  function renderAssistantHtml(c, r, opts) { return mdMod.renderAssistantHtml(c, r, opts, SITE_ROOT); }
  function splitThinkTags(c, r) { return mdMod.splitThinkTags(c, r); }
  function getTierProfile(cfg, t) { return cfgMod.getTierProfile(cfg, t); }
  function normalizeBaseUrl(u) { return cfgMod.normalizeBaseUrl(u); }
  function extractHost(u) { return cfgMod.extractHost(u); }
  function isPresetNeedKey(cfg) { return cfgMod.isPresetNeedKey(cfg); }
  function loadCfg() { return cfgMod.loadCfg(undefined, boundary.report); }
  var storageNotice, storageIssues = {};
  function syncStorageNotice() {
    if (!storageNotice) return;
    var messages = [];
    if (storageIssues.settings) messages.push("设置未保存");
    if (storageIssues.direct || storageIssues.interactive) messages.push("部分对话未能读取或保存");
    storageNotice.hidden = !messages.length;
    storageNotice.textContent = messages.length ? messages.join("，") + "。仍可聊天，刷新前请复制重要内容。" : "";
  }
  function saveCfg(cfg) {
    storageIssues.settings = !cfgMod.saveCfg(cfg);
    syncStorageNotice();
    return !storageIssues.settings;
  }
  function loadSessionKey(h) { return storageMod.loadSessionKey(h, { onError: boundary.report }); }
  function saveSessionKey(k, h) { return storageMod.saveSessionKey(k, h, { onError: boundary.report }); }
  function saveLocalKey() { return storageMod.clearLegacyLocalKeys({ onError: boundary.report }); }
  function genSessionId() { return storageMod.genSessionId(); }
  function formatSessionTime(ts) { return storageMod.formatSessionTime(ts); }
  function loadSessionStore(m) {
    return storageMod.loadSessionStore(m, { onError: function () { storageIssues[m] = true; } });
  }
  function saveSessionStore(m, s) {
    storageIssues[m] = false;
    var stored = storageMod.saveSessionStore(m, s, { onError: function () { storageIssues[m] = true; } });
    syncStorageNotice();
    return stored;
  }
  function loadRespCache() { return storageMod.loadRespCache({ onError: boundary.report }); }
  function saveRespCache(map) { return storageMod.saveRespCache(map, { onError: boundary.report }); }
  function upsertSessionInStore(st, sid, msgs) { return sessionMod.upsertSessionInStore(st, sid, msgs); }
  function renameSessionInStore(st, sid, t) { return sessionMod.renameSessionInStore(st, sid, t); }
  function deleteSessionInStore(st, sid) { return sessionMod.deleteSessionInStore(st, sid); }
  function buildStableSystemPrompt(cfg, p) { return sessionMod.buildStableSystemPrompt(cfg, p); }
  function buildDynamicTurnContext(cfg, p, r, sk, sel, tier) { return sessionMod.buildDynamicTurnContext(cfg, p, r, sk, sel, tier, SITE_ROOT.href); }
  function isShortFollowUp(c, len, sel) { return sessionMod.isShortFollowUp(c, len, sel); }
  function resolveEffectiveTier(cfg, c, len, sel, opts) { return sessionMod.resolveEffectiveTier(cfg, c, len, sel, opts); }
  function compactHistoryForApi(h, c, d, cfg, tier) { return sessionMod.compactHistoryForApi(h, c, d, cfg, tier); }
  function validateEndpoint(u, p, ch) { return netMod.validateEndpoint(u, p, ch); }
  function resolveAuthHeader(k, kh, ec) { return netMod.resolveAuthHeader(k, kh, ec); }
  function generatePkcePair() { return netMod.generatePkcePair(); }
  function buildOpenRouterAuthUrl(cb, ch) { return netMod.buildOpenRouterAuthUrl(cb, ch); }
  function searchSiteRefs(q, n) { return retriever.searchSiteRefs(q, n); }
  function routeHelloCtfSkill(q, p, o) { return retriever.routeHelloCtfSkill(q, p, o); }

  function siteIsDark() {
    var el = document.documentElement;
    if (el.dataset.theme) return el.dataset.theme === "dark";
    if (el.dataset.mdColorScheme) return el.dataset.mdColorScheme === "slate";
    if (document.body && document.body.dataset.mdColorScheme) {
      return document.body.dataset.mdColorScheme === "slate";
    }
    return false;
  }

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
    width: 420px; max-width: calc(100vw - 24px); padding: 0;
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
  .hc-ai-dragbar {
    height: 14px; flex-shrink: 0; display: grid; place-items: center;
    background: var(--ai-glass); cursor: grab; touch-action: none; user-select: none;
  }
  #hc-ai-panel.dragging .hc-ai-dragbar { cursor: grabbing; }
  #hc-ai-panel.docked .hc-ai-dragbar { display: none; }
  .hc-ai-dragbar-pill {
    width: 34px; height: 3.5px; border-radius: 999px;
    background: var(--ai-line); transition: background .16s ease, width .16s ease;
  }
  .hc-ai-dragbar:hover .hc-ai-dragbar-pill { background: var(--ai-accent); width: 46px; }
  .hc-ai-head {
    display: flex; align-items: center; gap: 8px; padding: 6px 12px 10px;
    border-bottom: 1px solid var(--ai-line);
    background: var(--ai-glass);
    backdrop-filter: blur(18px) saturate(165%); -webkit-backdrop-filter: blur(18px) saturate(165%);
    box-shadow: inset 0 1px 0 var(--ai-glass-hi);
    flex-shrink: 0; cursor: grab; touch-action: none; user-select: none;
  }
  #hc-ai-panel.dragging .hc-ai-head,
  #hc-ai-panel.dragging .hc-ai-set-head,
  #hc-ai-panel.dragging .hc-ai-hist-head { cursor: grabbing; }
  .hc-ai-set-head, .hc-ai-hist-head { cursor: grab; touch-action: none; user-select: none; }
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
  .hc-ai-hist-search {
    display: flex; align-items: center; gap: 6px; padding: 9px 12px 0;
  }
  .hc-ai-hist-search[hidden] { display: none; }
  .hc-ai-hist-search input {
    flex: 1; min-width: 0; padding: 7px 9px; border: 1px solid var(--ai-line);
    border-radius: 8px; background: var(--ai-wash); color: var(--ai-fg);
    font: 13px/1.35 var(--ai-sans);
  }
  .hc-ai-hist-clear {
    border: 0; border-radius: 7px; padding: 7px; background: var(--ai-accent-soft);
    color: var(--ai-accent); font: 600 12px/1.4 var(--ai-sans); cursor: pointer;
  }
  .hc-ai-hist-search :focus-visible, .hc-ai-hist-name:focus-visible {
    outline: 2px solid var(--ai-accent); outline-offset: 1px;
  }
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
    min-width: 0; padding: 0; border: 0; background: transparent; cursor: pointer;
    font-family: var(--ai-sans); font-size: 12.8px; font-weight: 600; color: var(--ai-fg);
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
    flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
    scroll-padding-block: 6px; padding: 12px 13px 14px; scrollbar-width: thin;
    display: flex; flex-direction: column; gap: 11px;
  }
  .hc-ai-set-card {
    flex-shrink: 0; min-width: 0;
    background: var(--ai-wash); border: 1px solid var(--ai-line);
    border-radius: 13px; padding: 11px 12px;
  }
  .hc-ai-set-sec {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-bottom: 9px; flex-wrap: wrap;
  }
  .hc-ai-set-sec-title {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 14px; font-weight: 700; color: var(--ai-fg);
  }
  .hc-ai-set-rule {
    padding: 2px 6px; border-radius: 6px; font-size: 11px; font-weight: 600;
    color: var(--ai-fg2); background: var(--ai-bg); border: 1px solid var(--ai-line);
  }
  .hc-ai-settings button:focus-visible, .hc-ai-settings a:focus-visible {
    outline: 2px solid var(--ai-accent); outline-offset: 1px;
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
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px; margin-bottom: 4px;
  }
  .hc-ai-field > label, .hc-ai-field-head > label { display: block; font-size: 11.5px; font-weight: 600; color: var(--ai-fg2); margin-bottom: 4px; }
  .hc-ai-field-head > label { margin-bottom: 0; }
  .hc-ai-field > input, .hc-ai-wl-row input {
    width: 100%; box-sizing: border-box; padding: 6.5px 9px; border-radius: 9px;
    border: 1px solid var(--ai-line); background: var(--ai-bg); color: var(--ai-fg);
    font: 12px/1.4 var(--ai-mono); outline: none; transition: border-color .14s, box-shadow .14s;
  }
  .hc-ai-field > input:focus, .hc-ai-wl-row input:focus {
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
  .hc-ai-preset-tip { font-size: 12px; color: var(--ai-fg2); line-height: 1.45; margin: -2px 0 9px; }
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
  .hc-ai-wl-row { display: flex; gap: 6px; align-items: stretch; }
  .hc-ai-wl-row input { flex: 1; min-width: 0; min-height: 38px; }
  .hc-ai-wl-row .hc-ai-mini-btn {
    background: var(--ai-accent-soft); color: var(--ai-accent); border-color: var(--ai-accent);
  }
  .hc-ai-wl-hint, .hc-ai-wl-status, .hc-ai-wl-empty {
    color: var(--ai-fg2); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere;
  }
  .hc-ai-wl-hint { margin-top: 6px; }
  .hc-ai-wl-status:not(:empty) { margin-top: 6px; font-weight: 600; }
  .hc-ai-wl-status.ok { color: #166534; }
  .hc-ai-wl-status.err { color: #b91c1c; }
  #hc-ai-panel.dark .hc-ai-wl-status.ok { color: #86efac; }
  #hc-ai-panel.dark .hc-ai-wl-status.err { color: #fca5a5; }
  .hc-ai-wl-empty {
    margin-top: 9px; padding: 8px 10px; border: 1px dashed var(--ai-line); border-radius: 9px;
  }
  .hc-ai-wl-tags { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; margin-top: 9px; }
  .hc-ai-wl-tags[hidden], .hc-ai-wl-tags:empty, .hc-ai-wl-empty[hidden] { display: none !important; }
  .hc-ai-wl-tag {
    display: flex; align-items: center; gap: 8px; padding: 4px 5px 4px 10px;
    border-radius: 9px; border: 1px solid var(--ai-line); background: var(--ai-bg);
  }
  .hc-ai-wl-tag > span {
    flex: 1; min-width: 0; overflow-wrap: anywhere;
    font: 12px/1.5 var(--ai-mono); color: var(--ai-fg);
  }
  .hc-ai-wl-del {
    flex-shrink: 0; min-width: 44px; min-height: 34px; padding: 0 8px;
    border: 0; border-radius: 7px; background: var(--ai-wash); color: var(--ai-fg2);
    cursor: pointer; font: 600 12px/1.4 var(--ai-sans);
  }
  .hc-ai-wl-del:hover { background: rgba(239, 68, 68, .12); color: #b91c1c; }
  #hc-ai-panel.dark .hc-ai-wl-del:hover { color: #fca5a5; }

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
  .hc-ai-store-opt .st-d { font-size: 11.5px; display: block; margin-top: 3px; }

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
  .hc-ai-sw-d { font-size: 11.5px; color: var(--ai-fg2); }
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

  .hc-ai-privacy { padding: 0 2px; font-size: 12px; color: var(--ai-fg2); line-height: 1.5; }

  .hc-ai-set-foot {
    flex-shrink: 0; border-top: 1px solid var(--ai-line);
    background: var(--ai-glass);
    backdrop-filter: blur(18px) saturate(165%); -webkit-backdrop-filter: blur(18px) saturate(165%);
    box-shadow: inset 0 1px 0 var(--ai-glass-hi);
    padding: 9px 13px 10px;
  }
  .hc-ai-settings input[aria-invalid="true"] { border-color: #dc2626; }
  .hc-ai-test-btn[aria-disabled="true"] { cursor: wait; opacity: .7; }
  .hc-ai-status {
    max-height: 4.2em; overflow-y: auto; overflow-wrap: anywhere; scrollbar-width: thin;
    font-size: 12px; color: var(--ai-fg2); margin-bottom: 7px; line-height: 1.4;
  }
  .hc-ai-storage-notice {
    padding: 5px 12px; background: var(--ai-accent-soft); color: var(--ai-fg2);
    font-size: 12px; line-height: 1.5; flex-shrink: 0;
  }
  .hc-ai-status:empty { display: none; margin-bottom: 0; }
  .hc-ai-status.ok { color: #16a34a; }
  .hc-ai-status.err { color: #ef4444; }
  .hc-ai-set-ops { display: grid; grid-template-columns: 1fr 1fr 1.25fr; gap: 6px; }
  .hc-ai-set-ops .hc-ai-mini-btn, .hc-ai-set-ops .hc-ai-save {
    min-height: 36px; padding-inline: 5px; white-space: nowrap;
  }
  .hc-ai-set-ops button:disabled { opacity: .55; cursor: not-allowed; }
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
    cursor: pointer; display: inline-block; text-decoration: underline; text-underline-offset: 3px;
    background: none; border: 0; padding: 5px 0; font-family: inherit; text-align: left;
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
  .hc-ai-wait, .hc-ai-recovery {
    display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  }
  .hc-ai-wait, .hc-ai-failure { color: var(--ai-fg2); font-size: 12.5px; line-height: 1.6; }
  .hc-ai-failure strong { display: block; color: var(--ai-fg); margin-bottom: 3px; font-size: 14px; }
  .hc-ai-recovery { margin-top: 10px; gap: 8px; }
  .hc-ai-recovery button {
    min-height: 34px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    padding: 5px 11px; border-radius: 8px; border: 1px solid var(--ai-line);
    background: var(--ai-bg); color: var(--ai-accent); cursor: pointer;
    font-family: var(--ai-sans); font-size: 12px; font-weight: 600;
    transition: border-color .14s, background .14s;
  }
  .hc-ai-recovery button:hover { border-color: var(--ai-accent); background: var(--ai-accent-soft); }
  .hc-ai-recovery button:focus-visible, .hc-ai-welcome button:focus-visible {
    outline: 2px solid var(--ai-accent); outline-offset: 2px;
  }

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
  .hc-ai-scope-row {
    display: flex; align-items: center; gap: 6px; min-height: 27px; margin-bottom: 4px;
  }
  .hc-ai-latest {
    flex-shrink: 0; margin-left: auto; border: 0; border-radius: 8px; padding: 5px 8px;
    background: var(--ai-accent-soft); color: var(--ai-accent); cursor: pointer;
    font: 600 12px/1.4 var(--ai-sans);
  }
  .hc-ai-latest:focus-visible, .hc-ai-msgs:focus-visible {
    outline: 2px solid var(--ai-accent); outline-offset: -2px;
  }
  .hc-ai-upload-hint {
    display: flex; align-items: center; gap: 6px; padding: 0 2px;
    border: 0; background: transparent; text-align: left;
    font-family: var(--ai-sans); font-size: 11px; color: var(--ai-fg2); line-height: 1.35;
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
      right: 12px !important; bottom: var(--hc-ai-vv-bottom, 72px) !important;
      width: calc(100vw - 24px); height: min(78vh, 580px);
      max-height: var(--hc-ai-vv-max, calc(100vh - 84px));
      max-height: var(--hc-ai-vv-max, calc(100dvh - 84px));
      transition: none;
    }
    .hc-ai-input {
      min-width: 0; font-size: 16px;
      max-height: clamp(32px, calc(var(--hc-ai-vv-max, 384px) - 172px), 112px);
    }
    .hc-ai-head, .hc-ai-hist-head { gap: 5px; padding: 8px; flex-wrap: wrap; }
    .hc-ai-hist-search input, .hc-ai-hist-rename { font-size: 16px; }
    .hc-ai-hist-head { flex-wrap: nowrap; }
    .hc-ai-hist-title { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hc-ai-hist-head > :not(.hc-ai-hist-title) { flex-shrink: 0; }
    .hc-ai-brand-name { white-space: nowrap; }
    .hc-ai-set-head, .hc-ai-set-foot { padding: 5px 9px; }
    .hc-ai-set-scroll { padding: 9px; gap: 8px; }
    .hc-ai-set-card { padding: 9px; }
    .hc-ai-status { max-height: 2.8em; margin-bottom: 4px; }
    .hc-ai-field > input, .hc-ai-wl-row input { font-size: 16px; }
    .hc-ai-presets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .hc-ai-preset, .hc-ai-mchip { min-height: 32px; padding: 4px; font-size: 12px; }
    .hc-ai-preset:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .hc-ai-field > label, .hc-ai-field-head > label { font-size: 12px; }
    #hcAiWideBtn, #hcAiDockBtn, .hc-ai-rz, .hc-ai-dragbar { display: none !important; }
  }
  @media (max-width: 380px) {
    .hc-ai-brand { display: none; }
    .hc-ai-mode { margin-left: 0; }
    .hc-ai-actions { margin-left: auto; }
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
    var prof = (opts && opts.profile) || cfgMod.TOKEN_TIERS.balanced;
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
      var terms = netMod.extractTerms(queryText);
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
    btn.setAttribute("aria-controls", "hc-ai-panel");
    btn.setAttribute("aria-expanded", "false");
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
      '<div class="hc-ai-dragbar" id="hcAiDragbar" title="按住顶部拖动窗口，双击复位"><span class="hc-ai-dragbar-pill"></span></div>' +
      '<div class="hc-ai-head" title="按住拖动，双击复位">' +
        '<div class="hc-ai-brand">' +
          '<span class="hc-ai-dot" id="hcAiDot"></span>' +
          '<span class="hc-ai-brand-name">CTF 助教</span>' +
        '</div>' +
        '<div class="hc-ai-mode" role="group" aria-label="教学模式">' +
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
      '<div class="hc-ai-storage-notice" id="hcAiStorageNotice" role="status" hidden></div>' +
      '<div class="hc-ai-body">' +
        '<div class="hc-ai-msgs" id="hcAiMsgs" role="region" tabindex="0" aria-label="会话消息"></div>' +
        '<div class="hc-ai-foot">' +
          '<div class="hc-ai-quote" id="hcAiQuote" hidden>' +
            '<span class="hc-ai-quote-badge" id="hcAiQuoteBadge">引用片段</span>' +
            '<span class="hc-ai-quote-text" id="hcAiQuoteText"></span>' +
            '<button type="button" class="hc-ai-quote-close" id="hcAiQuoteClose" title="移除引用" aria-label="移除引用">×</button>' +
          '</div>' +
          '<div class="hc-ai-scope-row">' +
            '<button type="button" class="hc-ai-upload-hint" id="hcAiUploadHint" title="点击前往设置调整发送范围"></button>' +
            '<button type="button" class="hc-ai-latest" id="hcAiLatest" aria-controls="hcAiMsgs" hidden>↓ 回到最新</button>' +
          '</div>' +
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
            '<div class="hc-ai-set-card" role="group" aria-labelledby="hcAiConnectionTitle">' +
              '<div class="hc-ai-set-sec">' +
                '<span class="hc-ai-set-sec-title" id="hcAiConnectionTitle">模型连接<span class="hc-ai-set-rule">需保存</span></span>' +
                '<button type="button" class="hc-ai-clear-link" id="hcAiClearKey" hidden>清除密钥与对话</button>' +
              '</div>' +
              '<div class="hc-ai-presets" id="hcAiPresets" role="group" aria-label="模型服务"></div>' +
              '<div class="hc-ai-preset-tip" id="hcAiPresetTip" hidden></div>' +
              '<div class="hc-ai-field">' +
                '<div class="hc-ai-field-head">' +
                  '<label for="hcAiKey">API Key（Ollama 免填）</label>' +
                  '<a class="hc-ai-getkey" id="hcAiGetKey" href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener">获取 API ↗</a>' +
                '</div>' +
                '<input id="hcAiKey" type="password" autocomplete="new-password" placeholder="sk-...">' +
                '<button type="button" class="hc-ai-oauth-btn" id="hcAiOrOauthBtn" hidden>一键登录 OpenRouter（自动获取免费 Key）</button>' +
              '</div>' +
              '<div class="hc-ai-field"><label for="hcAiBase">Base URL（HTTPS / 本机回环）</label><input id="hcAiBase" required placeholder="https://api.deepseek.com/v1"></div>' +
              '<div class="hc-ai-field"><label for="hcAiModel">模型名称</label><input id="hcAiModel" required placeholder="deepseek-chat"><div class="hc-ai-model-chips" id="hcAiModelChips" hidden></div></div>' +
              '<div class="hc-ai-field"><label>密钥存储方式</label>' +
                '<div class="hc-ai-store-mode" id="hcAiStoreMode" role="group" aria-label="密钥存储方式">' +
                  '<button type="button" class="hc-ai-store-opt" data-store="memory"><span class="st-t">仅存内存</span><span class="st-d">刷新即毁（最安全）</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-store="session"><span class="st-t">仅本次会话</span><span class="st-d">跨页保留 · 关页销毁</span></button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="hc-ai-set-card" role="group" aria-labelledby="hcAiHostsTitle">' +
              '<div class="hc-ai-set-sec"><span class="hc-ai-set-sec-title" id="hcAiHostsTitle">自定义中转站域名白名单<span class="hc-ai-set-rule">即时生效</span></span></div>' +
              '<div class="hc-ai-field"><label for="hcAiWhitelistInput">域名或 HTTPS 地址</label>' +
                '<div class="hc-ai-wl-row">' +
                  '<input id="hcAiWhitelistInput" placeholder="api.example.com" inputmode="url" enterkeyhint="done" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="hcAiWhitelistHint hcAiWhitelistStatus">' +
                  '<button type="button" class="hc-ai-mini-btn" id="hcAiWhitelistAdd">添加</button>' +
                '</div>' +
                '<div class="hc-ai-wl-status" id="hcAiWhitelistStatus" role="status" aria-atomic="true"></div>' +
                '<div class="hc-ai-wl-hint" id="hcAiWhitelistHint">只添加可信服务。按回车添加。仅匹配该域名，不含子域名，不区分端口或路径。</div>' +
                '<div class="hc-ai-wl-empty" id="hcAiWhitelistEmpty">还没有自定义域名。官方预设无需添加。</div>' +
                '<div class="hc-ai-wl-tags" id="hcAiWhitelistTags" role="list" aria-label="已添加的域名"></div>' +
              '</div>' +
            '</div>' +
            '<div class="hc-ai-set-card" role="group" aria-labelledby="hcAiContextTitle">' +
              '<div class="hc-ai-set-sec"><span class="hc-ai-set-sec-title" id="hcAiContextTitle">省流与上下文<span class="hc-ai-set-rule">自动保存</span></span></div>' +
              '<div class="hc-ai-field"><label>Token 策略</label>' +
                '<div class="hc-ai-tier-mode" id="hcAiTierMode" role="group" aria-label="Token 策略">' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="auto"><span class="st-t">自动</span><span class="st-d">按问题智能伸缩</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="eco"><span class="st-t">省流</span><span class="st-d">精简输入与回复</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="balanced"><span class="st-t">均衡</span><span class="st-d">固定适中预算</span></button>' +
                  '<button type="button" class="hc-ai-store-opt" data-tier="full"><span class="st-t">完整</span><span class="st-d">宽裕全文与历史</span></button>' +
                '</div>' +
              '</div>' +
              '<div class="hc-ai-field"><label>知识上下文</label>' +
                '<div class="hc-ai-switch-list" role="group" aria-label="知识上下文">' +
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
            '<div class="hc-ai-privacy">仅允许官方预设或已加入白名单的 HTTPS 域名；对话历史保存在本机 localStorage，API Key 绝不写入 localStorage。</div>' +
          '</div>' +
          '<div class="hc-ai-set-foot">' +
            '<div class="hc-ai-status" id="hcAiStatus" role="status" aria-atomic="true" tabindex="0"></div>' +
            '<div class="hc-ai-set-ops">' +
              '<button type="button" class="hc-ai-mini-btn" id="hcAiUndo" disabled>撤销修改</button>' +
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
        '<span class="hc-ai-hist-count" id="hcAiHistCount" role="status"></span>' +
        '<button type="button" class="hc-ai-hist-new" id="hcAiHistNew">' + ICONS.plus + '<span>新会话</span></button>' +
      '</div>' +
      '<div class="hc-ai-hist-search">' +
        '<input id="hcAiHistSearch" role="searchbox" aria-label="搜索当前模式的会话标题和消息" aria-controls="hcAiHistList" placeholder="搜索标题或消息" autocomplete="off" spellcheck="false" enterkeyhint="go">' +
        '<button type="button" class="hc-ai-hist-clear" id="hcAiHistClear" aria-label="清除搜索" hidden>清除</button>' +
      '</div>' +
      '<div class="hc-ai-hist-list" id="hcAiHistList"></div>';
    panel.querySelector(".hc-ai-body").appendChild(histDrawerEl);
    var histBtnEl = panel.querySelector("#hcAiHistBtn");
    var histTitleEl = histDrawerEl.querySelector("#hcAiHistTitle");
    var histCountEl = histDrawerEl.querySelector("#hcAiHistCount");
    var histListEl = histDrawerEl.querySelector("#hcAiHistList");
    var histSearchEl = histDrawerEl.querySelector("#hcAiHistSearch");
    var histClearEl = histDrawerEl.querySelector("#hcAiHistClear");
    var setBtnEl = panel.querySelector("#hcAiSetBtn");
    var noteBtnEl = panel.querySelector("#hcAiNoteBtn");
    var wideBtnEl = panel.querySelector("#hcAiWideBtn");
    var dockBtnEl = panel.querySelector("#hcAiDockBtn");
    var exportingNote = false;
    var presetsEl = panel.querySelector("#hcAiPresets");
    var presetTipEl = panel.querySelector("#hcAiPresetTip");
    var baseEl = panel.querySelector("#hcAiBase");
    var wlInputEl = panel.querySelector("#hcAiWhitelistInput");
    var wlAddEl = panel.querySelector("#hcAiWhitelistAdd");
    var wlTagsEl = panel.querySelector("#hcAiWhitelistTags");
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
    storageNotice = panel.querySelector("#hcAiStorageNotice");
    syncStorageNotice();
    var msgsEl = panel.querySelector("#hcAiMsgs");
    var latestEl = panel.querySelector("#hcAiLatest");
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
      syncConnectionBadge();
      if (clearKeyEl) clearKeyEl.hidden = !runtimeApiKey && !hasAnyHist;
      pageCtxEl.checked = !!cfg.usePageCtx;
      siteRagEl.checked = !!cfg.useSiteRag;
      skillEl.checked = cfg.useSkill !== false;
      panel.querySelectorAll(".hc-ai-mode button").forEach(function (b) {
        b.classList.toggle("on", b.dataset.mode === cfg.mode);
        b.setAttribute("aria-pressed", String(b.dataset.mode === cfg.mode));
      });
      syncModePill();
      syncUploadHint();
      inputEl.placeholder = cfg.mode === "interactive"
        ? "提问、回复思路或提交你构造的 Payload…"
        : "输入 CTF 问题、粘贴报错或选中正文提问…";
      syncNoteBtn();
    }

    // 连接草稿与自动保存的上下文开关分开，切换开关不会顺带写入未确认的预设。
    var draftPreset = cfg.preset;
    var draftStorage = cfg.storageMode;
    var testBtn = panel.querySelector("#hcAiTest");
    var connectionTest = null;
    var connectionResult = "";
    var undoBtn = panel.querySelector("#hcAiUndo");

    function hasConnectionDraft() {
      return draftPreset !== cfg.preset || draftStorage !== cfg.storageMode ||
        modelEl.value.trim() !== cfg.model || baseEl.value.trim() !== cfg.baseUrl || !!keyEl.value.trim();
    }

    function syncConnectionBadge() {
      var dirty = settingsOpen && hasConnectionDraft();
      var missing = isPresetNeedKey(cfg) && !runtimeApiKey;
      var label = missing ? "未配置密钥" : (isPresetNeedKey(cfg) ? "已配置" : "免密钥");
      if (connectionTest) label = "测试中…";
      else if (connectionResult === "tested") label = dirty ? "已测试·待保存" : "测试通过";
      else if (connectionResult === "saveFailed") label = "保存失败";
      else if (dirty) label = "未保存";
      else if (connectionResult === "saved" && !missing) label = "已保存";
      else if (connectionResult === "testFailed") label = "测试失败";
      undoBtn.disabled = !dirty;
      connBadgeEl.classList.toggle("nokey", dirty || missing || connectionResult.endsWith("Failed"));
      connTextEl.textContent = label;
    }

    undoBtn.onclick = function () {
      if (!hasConnectionDraft()) return;
      baseEl.value = cfg.baseUrl || "";
      modelEl.value = cfg.model || "";
      syncKeyInputPlaceholder();
      renderPresets(true);
      syncStoreModeUI();
      statusEl.textContent = "已撤销连接修改，自动保存的选项不变。";
      panel.querySelector("#hcAiSave").focus();
    };

    function resetConnectionFeedback() {
      if (connectionTest) {
        connectionTest.abort();
        connectionTest = null;
      }
      connectionResult = "";
      syncConnectionBadge();
      testBtn.removeAttribute("aria-disabled");
      testBtn.textContent = "测试连接";
      [baseEl, modelEl, keyEl].forEach(function (el) {
        el.removeAttribute("aria-invalid");
        el.removeAttribute("aria-describedby");
      });
      statusEl.textContent = "";
      statusEl.className = "hc-ai-status";
    }

    function connectionChanged() {
      resetConnectionFeedback();
      if (hasConnectionDraft()) {
        statusEl.textContent = "连接有修改，点击「保存设置」后生效。";
      }
    }

    function connectionError(el, text) {
      statusEl.textContent = text;
      statusEl.className = "hc-ai-status err";
      el.setAttribute("aria-invalid", "true");
      el.setAttribute("aria-describedby", "hcAiStatus");
      el.focus();
      return null;
    }

    function checkConnectionFields() {
      resetConnectionFeedback();
      var endpoint = validateEndpoint(baseEl.value, draftPreset, cfg.customHosts);
      if (!endpoint.ok) return connectionError(baseEl, endpoint.msg);
      if (!modelEl.value.trim()) return connectionError(modelEl, "请填写模型名称，或选择推荐模型。");
      return endpoint;
    }

    [baseEl, modelEl, keyEl].forEach(function (el) {
      el.addEventListener("input", connectionChanged);
    });

    function updateGetKeyLink() {
      var p = PRESETS.find(function (item) { return item.id === draftPreset; });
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
      var activePreset = PRESETS.find(function (item) { return item.id === draftPreset; });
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
          connectionChanged();
          renderModelChips();
        };
      });
    }

    if (modelEl) modelEl.addEventListener("input", renderModelChips);

    var wlStatusEl = panel.querySelector("#hcAiWhitelistStatus");
    var wlEmptyEl = panel.querySelector("#hcAiWhitelistEmpty");

    function whitelistFeedback(text, kind, invalid) {
      wlStatusEl.textContent = text;
      wlStatusEl.className = "hc-ai-wl-status" + (kind ? " " + kind : "");
      if (invalid) wlInputEl.setAttribute("aria-invalid", "true");
      else wlInputEl.removeAttribute("aria-invalid");
    }

    // 只提交已保存的连接设置和候选名单，写入失败不改变当前权限或清空待添加的文本。
    function commitWhitelist(next, host, adding) {
      if (!saveCfg(next)) {
        whitelistFeedback("浏览器保存失败，名单未变。请检查存储权限后重试。", "err");
        return;
      }
      cfg.customHosts = next.customHosts;
      if (adding) wlInputEl.value = "";
      var affectsDraft = extractHost(baseEl.value) === host;
      if (affectsDraft) connectionChanged();
      renderWhitelistTags();
      whitelistFeedback((adding ? "已添加并保存：" : "已移除并保存：") + host +
        (!adding && (affectsDraft || extractHost(cfg.baseUrl) === host) ? "。使用该域名的连接需重新配置。" : ""), "ok");
      wlInputEl.focus();
    }

    function renderWhitelistTags() {
      whitelistFeedback("");
      var list = cfgMod.sanitizeCustomHosts(cfg.customHosts);
      wlEmptyEl.hidden = Boolean(list.length);
      wlTagsEl.hidden = !list.length;
      wlTagsEl.innerHTML = list.map(function (host) {
        return '<div class="hc-ai-wl-tag" role="listitem"><span>' + esc(host) + '</span>' +
          '<button type="button" class="hc-ai-wl-del" data-wl-host="' + esc(host) + '" aria-label="移除 ' + esc(host) + '">移除</button></div>';
      }).join("");
      wlTagsEl.querySelectorAll(".hc-ai-wl-del").forEach(function (delBtn) {
        delBtn.onclick = function () {
          var host = delBtn.dataset.wlHost;
          if (!host || cfg.customHosts.indexOf(host) < 0) return;
          var next = Object.assign({}, cfg);
          cfgMod.removeCustomHost(next, host);
          commitWhitelist(next, host, false);
        };
      });
    }

    function submitWhitelistAdd() {
      var next = Object.assign({}, cfg);
      var res = cfgMod.addCustomHost(next, wlInputEl.value);
      if (!res.ok) {
        whitelistFeedback(res.msg, "err", true);
        wlInputEl.focus();
        return;
      }
      if (res.alreadyOfficial || res.alreadyAdded) {
        whitelistFeedback(res.msg + "，无需重复添加。");
        wlInputEl.focus();
        return;
      }
      commitWhitelist(next, res.host, true);
    }

    wlAddEl.onclick = submitWhitelistAdd;
    wlInputEl.addEventListener("input", function () { whitelistFeedback(""); });
    wlInputEl.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.repeat) return;
      e.preventDefault();
      submitWhitelistAdd();
    });

    function renderPresets(reset) {
      if (reset) {
        draftPreset = cfg.preset;
        draftStorage = cfg.storageMode;
        resetConnectionFeedback();
      }
      presetsEl.innerHTML = PRESETS.map(function (p) {
        return '<button type="button" class="hc-ai-preset' + (draftPreset === p.id ? " on" : "") + '" data-preset="' + p.id + '">' + esc(p.name) + "</button>";
      }).join("");
      var activePreset = PRESETS.find(function (item) { return item.id === draftPreset; });
      if (baseEl) {
        var editable = Boolean(activePreset && (activePreset.id === "ollama" || activePreset.allowCustomBase));
        baseEl.readOnly = !editable;
        if (activePreset && !editable && activePreset.baseUrl) baseEl.value = activePreset.baseUrl;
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
          draftPreset = p.id;
          if (p.baseUrl) baseEl.value = p.baseUrl;
          if (p.model) modelEl.value = p.model;
          renderPresets();
          syncKeyInputPlaceholder();
          connectionChanged();
        };
      });
    }

    function syncStoreModeUI() {
      var mode = draftStorage === "session" ? "session" : "memory";
      storeModeEl.querySelectorAll(".hc-ai-store-opt").forEach(function (b) {
        b.classList.toggle("on", b.dataset.store === mode);
      });
    }

    storeModeEl.querySelectorAll(".hc-ai-store-opt").forEach(function (b) {
      b.onclick = function () {
        draftStorage = b.dataset.store === "session" ? "session" : "memory";
        syncStoreModeUI();
        connectionChanged();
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
        ? "当前已配置密钥，留空保持不变，输入新值可覆盖"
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

    function finalizeActiveStream(mode, stopped) {
      var m = mode === "interactive" ? "interactive" : "direct";
      var sess = sessions[m];
      if (!sess.ctrl) return;
      var partial = sess.pendingMsg;
      if (partial && !sess.regenerating) {
        var sp = splitThinkTags(partial.content || "", partial.reasoning || "");
        if (stopped || sp.content.trim() || sp.reasoning) {
          sess.history.push({
            role: "assistant",
            content: sp.content.trim() || (sp.reasoning ? "" : "已停止生成。"),
            reasoning: sp.reasoning || "",
            refs: partial.refs || [],
            skills: partial.skills || []
          });
        }
      }
      sess.pendingMsg = null;
      sess.regenerating = false;
      var c = sess.ctrl;
      sess.ctrl = null;
      try { c.abort(); } catch (e) {}
      if (sess.history.length) persistSession(m);
      if (stopped && curMode() === m) {
        setBusy(false);
        renderAfterStream(sess);
      }
    }

    // 停止、完成或中断都会重建消息区，重建前先记下正在阅读的位置。
    function renderAfterStream(sess) {
      var preserve = !isNearBottom(msgsEl);
      sess.scrollTop = preserve ? msgsEl.scrollTop : null;
      renderHistory(preserve);
    }

    // 抽屉覆盖对话区时，Tab 不应落在被遮住的输入框或消息控件上。
    function syncDrawerFocus() {
      msgsEl.inert = settingsOpen || histDrawerOpen;
      inputEl.closest(".hc-ai-foot").inert = msgsEl.inert;
      settingsEl.inert = !settingsOpen;
      histDrawerEl.inert = !histDrawerOpen;
      setBtnEl.setAttribute("aria-expanded", String(settingsOpen));
      histBtnEl.setAttribute("aria-expanded", String(histDrawerOpen));
    }

    function openHistoryDrawer(flag, immediate) {
      var next = typeof flag === "boolean" ? flag : !histDrawerOpen;
      if (histCloseTimer) { clearTimeout(histCloseTimer); histCloseTimer = 0; }
      histDrawerOpen = next;
      if (histBtnEl) histBtnEl.classList.toggle("on", histDrawerOpen);
      syncDrawerFocus();
      if (histDrawerOpen) {
        if (settingsOpen) openSettings(false, true);
        histDrawerEl.classList.remove("closing");
        histDrawerEl.hidden = false;
        renderHistoryDrawer(true);
        histDrawerEl.querySelector("#hcAiHistBack").focus();
      } else {
        if (histDrawerEl.hidden) return;
        if (!immediate) histBtnEl.focus();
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

    // 只查当前模式下已加载的标题和对话正文，不索引推理、引用等附加字段。
    function filterHistory(list, value) {
      var query = value.trim().toLowerCase();
      if (!query) return list;
      return list.filter(function (item) {
        return item.title.toLowerCase().includes(query) || item.messages.some(function (msg) {
          return msg.content.toLowerCase().includes(query);
        });
      });
    }

    histSearchEl.oninput = function () {
      histListEl.scrollTop = 0;
      renderHistoryDrawer();
    };
    histClearEl.onclick = function () {
      histSearchEl.value = "";
      histSearchEl.oninput();
      histSearchEl.focus({ preventScroll: true });
    };
    histSearchEl.onkeydown = function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape" && histSearchEl.value) {
        e.preventDefault();
        histClearEl.click();
      } else if (e.key === "ArrowDown" || e.key === "Enter") {
        var first = histListEl.querySelector(".hc-ai-hist-name");
        if (!first) return;
        e.preventDefault();
        if (e.key === "Enter") first.click();
        else first.focus();
      }
    };

    function renderHistoryDrawer(resetSearch) {
      if (resetSearch) {
        histSearchEl.value = "";
        histListEl.scrollTop = 0;
      }
      var m = curMode();
      var store = sessionStores[m];
      var list = (store && store.list) || [];
      var activeId = sessions[m].sessionId;
      histTitleEl.textContent = (m === "interactive" ? "互动教学" : "直答") + " · 历史会话";
      var matches = filterHistory(list, histSearchEl.value);
      histSearchEl.parentElement.hidden = !list.length;
      histClearEl.hidden = !histSearchEl.value;
      histCountEl.textContent = list.length && histSearchEl.value.trim()
        ? matches.length + " 条结果" : list.length + "/" + MAX_SAVED_SESSIONS;
      histListEl.innerHTML = "";
      if (!matches.length) {
        histListEl.innerHTML = list.length
          ? '<div class="hc-ai-hist-empty">没有匹配的会话。换个关键词，或清除搜索查看全部。</div>'
          : '<div class="hc-ai-hist-empty">此模式下还没有会话。<br>发送第一条消息后，会话会显示在这里。</div>';
        return;
      }
      matches.forEach(function (item) {
        var rounds = (item.messages || []).filter(function (msg) { return msg && msg.role === "user"; }).length;
        var isCur = activeId && item.id === activeId;
        var row = document.createElement("div");
        row.className = "hc-ai-hist-item" + (isCur ? " active" : "");
        row.dataset.sid = item.id;
        row.innerHTML =
          '<div class="hc-ai-hist-main">' +
            '<div class="hc-ai-hist-row">' +
              '<button type="button" class="hc-ai-hist-name"' + (isCur ? ' aria-current="true"' : '') + '>' + esc(item.title || "新对话") + '</button>' +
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
          inp.setAttribute("aria-label", "重命名会话");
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
            if (ev.isComposing || ev.keyCode === 229) return;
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
      syncDrawerFocus();
      if (settingsOpen) {
        if (histDrawerOpen) openHistoryDrawer(false, true);
        settingsEl.classList.remove("closing");
        settingsEl.hidden = false;
        baseEl.value = cfg.baseUrl || "";
        syncKeyInputPlaceholder();
        modelEl.value = cfg.model || "";
        renderPresets(true);
        renderWhitelistTags();
        syncStoreModeUI();
        syncTierModeUI();
        settingsEl.querySelector("#hcAiBack").focus();
      } else {
        if (settingsEl.hidden) return;
        if (!immediate) setBtnEl.focus();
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
      try {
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
            ? '<span class="hc-ai-cache-tag" title="命中本页会话缓存，消耗 0 Token">⚡ 0 Token 复用</span>'
            : "";
          var sess = curSession();
          var regenHtml = !sess.pendingMsg && !sess.lastFailed && canRegenerate(sess, msgIdx)
            ? '<button type="button" class="hc-ai-msg-regen" title="成功后替换本条回答">' + ICONS.retry + "<span>重新生成</span></button>"
            : "";
          meta.innerHTML =
            cacheTagHtml +
            toDirectHtml +
            regenHtml +
            '<button type="button" class="hc-ai-msg-copy" title="复制整条回复">' + ICONS.copy + "<span>复制</span></button>";
          var bubble = document.createElement("div");
          bubble.className = "hc-ai-bubble";
          if (isPending) {
            bubble.innerHTML = '<div class="hc-ai-wait" role="status">' +
              '<div class="hc-ai-typing" aria-hidden="true"><span></span><span></span><span></span></div>' +
              (curSession().retrying ? "正在重试原问题…" : "正在等待回复…") + "</div>";
          } else {
            bubble.innerHTML = renderAssistantHtml(msg.content || "", msg.reasoning || "", { thinking: false });
            renderBubbleMath(bubble);
          }
          // 未完成的气泡不展示尚不可用的“重试”和“复制”。
          if (typeof msgIdx === "number") wrap.appendChild(meta);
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
      } catch (err) {
        boundary.report("render", err);
        var fallbackB = document.createElement("div");
        fallbackB.className = "hc-ai-bubble";
        fallbackB.textContent = msg.content || "（消息渲染异常，已安全降级显示）";
        wrap.appendChild(fallbackB);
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
      prevSess.scrollTop = isNearBottom(msgsEl) ? null : msgsEl.scrollTop;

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

    // 只容忍不到一行的误差，向上滚一行（包括方向键）即可暂停跟随。
    function isNearBottom(el) {
      return el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
    }

    function syncLatest() {
      latestEl.hidden = isNearBottom(msgsEl);
    }

    latestEl.onclick = function () {
      msgsEl.focus({ preventScroll: true });
      msgsEl.scrollTop = msgsEl.scrollHeight;
      syncLatest();
    };
    msgsEl.addEventListener("scroll", syncLatest, { passive: true });
    if (window.ResizeObserver) {
      // 软键盘和多行输入会改变消息区高度；只在原本跟随时贴底。
      new window.ResizeObserver(function () {
        if (!msgsEl.clientHeight) return;
        if (latestEl.hidden) msgsEl.scrollTop = msgsEl.scrollHeight;
        syncLatest();
      }).observe(msgsEl);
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
          ? "选一个练习，或告诉我你的思路。这里的对话和直答窗口分开保存。"
          : "输入问题，或选中页面上的一段文字来提问。";
        var welcome = document.createElement("div");
        welcome.className = "hc-ai-welcome";
        welcome.innerHTML =
          "<strong>" + welcomeTitle + "</strong>" +
          welcomeDesc +
          (needCfg ? '<div><button type="button" class="nokey-tip" id="hcAiQuickSetup">先配置 API Key 或切换本地 Ollama →</button></div>' : "") +
          '<div class="hc-ai-quick">' +
            quickList.map(function (q, idx) {
              return '<button type="button" class="hc-ai-chip" data-qi="' + idx + '">' + esc(q.label) + "</button>";
            }).join("") +
          "</div>";
        msgsEl.appendChild(welcome);
        var quickSetup = welcome.querySelector("#hcAiQuickSetup");
        if (quickSetup) quickSetup.onclick = function () {
          openSettings(true);
          keyEl.focus();
        };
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
        sess.history.forEach(function (m, idx) {
          // 重新生成时仅临时隐藏原回答，停止或失败后直接恢复。
          if (sess.regenerating && idx === sess.history.length - 1) return;
          appendMessageDom(m, false, idx);
        });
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
        } else if (sess.lastFailed) {
          var failure = document.createElement("div");
          failure.className = "hc-ai-msg assistant";
          var failed = sess.lastFailed;
          failure.innerHTML = '<div class="hc-ai-bubble"><div class="hc-ai-failure" role="alert">' +
            '<strong>' + esc(failed.reason) + '</strong>' + esc(failed.tip) +
            '</div><div class="hc-ai-recovery">' +
            (failed.setting ? '<button type="button" class="hc-ai-check-settings">检查设置</button>' : "") +
            '<button type="button" class="hc-ai-retry-btn">重试原问题</button></div></div>';
          msgsEl.appendChild(failure);
        }
      }
      if (preserveScroll && sess.scrollTop !== null) {
        msgsEl.scrollTop = sess.scrollTop;
      } else {
        msgsEl.scrollTop = msgsEl.scrollHeight;
      }
      syncLatest();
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

    function canRegenerate(sess, idx) {
      return idx > 0 && idx === sess.history.length - 1 &&
        sess.history[idx].role === "assistant" && sess.history[idx - 1].role === "user";
    }

    // 选区上下文只随当前页面的提问对象保留，不额外写入聊天记录或本地存储。
    var turnContexts = new WeakMap();
    async function sendPrompt(text, opts) {
      var content = String(text || "").trim();
      if (!content) return;
      var reqMode = (opts && opts.mode) || curMode();
      var sess = sessions[reqMode];
      if (sess.ctrl) {
        finalizeActiveStream(reqMode, true);
        return;
      }

      var regenerate = Boolean(opts && opts.regenerate);
      if (regenerate && (!canRegenerate(sess, sess.history.length - 1) ||
          sess.history[sess.history.length - 2].content !== content)) return;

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

      var endpointCheck = validateEndpoint(cfg.baseUrl, cfg.preset, cfg.customHosts);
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
      // 重试复用原问题，通过配置校验前不动历史和重试入口。
      var retry = opts && opts.retry && sess.lastFailed && sess.lastFailed.text === content;
      var prevHistoryLen = sess.history.length - (regenerate ? 2 : retry ? 1 : 0);
      var historyBeforeCurrent = sess.history.slice(0, prevHistoryLen);
      sess.lastFailed = null;
      if (!retry && !regenerate) {
        var question = { role: "user", content: content };
        if (opts && (opts.selectionCtx || opts.isDrill)) {
          turnContexts.set(question, { selectionCtx: opts.selectionCtx, isDrill: opts.isDrill });
        }
        sess.history.push(question);
        persistSession(reqMode);
      }
      var turnOpts = turnContexts.get(sess.history[prevHistoryLen]) || opts;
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
      var allowRespCache = !regenerate && !(opts && (opts.bypassCache || opts.isDrill)) &&
        reqMode === "direct" && (prevHistoryLen === 0 || Boolean(opts && opts.cacheable));
      if (allowRespCache) {
        var cacheMap = loadRespCache();
        var hit = cacheMap[cacheKey];
        if (hit && hit.complete && hit.content) {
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
      sess.regenerating = regenerate;
      sess.retrying = Boolean(retry || regenerate);
      if (curMode() === reqMode) renderHistory();

      var ctrl = new AbortController();
      sess.ctrl = ctrl;
      if (curMode() === reqMode) setBusy(true);
      var paintRaf = null;
      var collapsedOnAnswer = false;

      function isCurrentRequest() {
        return sess.ctrl === ctrl && sess.sessionId === reqSessionId;
      }

      function flushStreamPaint() {
        paintRaf = null;
        if (!isCurrentRequest() || curMode() !== reqMode || sess.pendingMsg !== assistantMsg) return;
        // 切换教学模式或保存设置后，原来的消息节点可能已被替换。
        var botWrap = msgsEl.lastElementChild;
        var botBubble = botWrap && botWrap.querySelector(".hc-ai-bubble");
        if (!botBubble) return;
        var stick = isNearBottom(msgsEl);
        var parsed = splitThinkTags(assistantMsg.content, assistantMsg.reasoning);
        var isThinking = !parsed.content && Boolean(parsed.reasoning);
        var forceOpen = false;
        if (!isThinking && parsed.reasoning) {
          if (!collapsedOnAnswer) {
            collapsedOnAnswer = true;
          } else {
            var prevThink = botBubble.querySelector(".hc-ai-think");
            if (prevThink) forceOpen = prevThink.open;
          }
        }
        botBubble.innerHTML = renderAssistantHtml(assistantMsg.content, assistantMsg.reasoning, {
          thinking: isThinking,
          forceOpen: forceOpen
        });
        botWrap.dataset.rawContent = parsed.content || assistantMsg.content;
        if (stick) msgsEl.scrollTop = msgsEl.scrollHeight;
      }

      function updateStream(content, reasoning) {
        if (!isCurrentRequest()) return;
        deadline.progress();
        assistantMsg.content = content;
        assistantMsg.reasoning = reasoning;
        if (paintRaf !== null || curMode() !== reqMode) return;
        paintRaf = window.requestAnimationFrame
          ? window.requestAnimationFrame(flushStreamPaint)
          : setTimeout(flushStreamPaint, 16);
      }

      try {
        var reqCfg = Object.assign({}, cfg, { mode: reqMode });
        var selectionCtx = (turnOpts && turnOpts.selectionCtx) || null;
        var effectiveTier = resolveEffectiveTier(reqCfg, content, prevHistoryLen, selectionCtx, turnOpts);
        var prof = getTierProfile(reqCfg, effectiveTier);
        var shortFollow = isShortFollowUp(content, prevHistoryLen, selectionCtx);
        var skipDyn = Boolean(selectionCtx) || (shortFollow && effectiveTier !== "full");
        var overviewOverride = reqCfg.tokenTier === "auto" ? 1000 : 0;
        var pageCtx = reqCfg.usePageCtx ? extractPageContext(content, { profile: prof, skipDynamic: skipDyn, overviewCharsOverride: overviewOverride }) : null;
        var retrievalQuery = selectionCtx && selectionCtx.headingPath
          ? (content + " " + selectionCtx.headingPath)
          : content;
        var skipHeavySkill = shortFollow && effectiveTier !== "full";
        var deadline = netMod.createChatDeadline(ctrl);
        var ctxTasks = await deadline.wait(Promise.all([
          reqCfg.useSiteRag ? searchSiteRefs(retrievalQuery, prof.refCount) : Promise.resolve([]),
          (reqCfg.useSkill !== false && !skipHeavySkill)
            ? routeHelloCtfSkill(retrievalQuery, pageCtx, { maxDomains: prof.skillDomains, budget: prof.skillBudget })
            : Promise.resolve({ skills: [], contextText: "" })
        ]));
        if (!isCurrentRequest()) return;
        var refs = ctxTasks[0];
        var skillCtx = ctxTasks[1];
        var sysPrompt = buildStableSystemPrompt(reqCfg, pageCtx);
        var dynamicCtx = buildDynamicTurnContext(reqCfg, pageCtx, refs, skillCtx, selectionCtx, effectiveTier);

        var apiMessages = [{ role: "system", content: sysPrompt }].concat(
          compactHistoryForApi(historyBeforeCurrent, content, dynamicCtx, reqCfg, effectiveTier)
        );

        var reqBody = {
          model: reqCfg.model.trim(),
          messages: apiMessages,
          stream: true
        };
        if (prof.maxTokens > 0) reqBody.max_tokens = prof.maxTokens;

        deadline.progress();
        var resp = await deadline.wait(netMod.requestChatCompletion({
          endpointCheck: endpointCheck,
          authHeader: resolveAuthHeader(runtimeApiKey, runtimeApiKeyHost, endpointCheck),
          signal: ctrl.signal,
          body: reqBody
        }));
        var result = await deadline.wait(netMod.readChatCompletion(resp, updateStream));
        if (!isCurrentRequest()) return;
        var finalSplit = splitThinkTags(result.content, result.reasoning);
        if (regenerate && (!result.cacheable || !finalSplit.content.trim())) {
          throw new Error("重新生成未完整结束");
        }
        assistantMsg.content = finalSplit.content || (finalSplit.reasoning ? "" : "（接口未返回有效文本）");
        assistantMsg.reasoning = finalSplit.reasoning;
        assistantMsg.refs = refs;
        assistantMsg.skills = (skillCtx && skillCtx.skills) || [];
        sess.pendingMsg = null;
        sess.regenerating = false;
        if (regenerate) sess.history[sess.history.length - 1] = assistantMsg;
        else sess.history.push(assistantMsg);
        persistSession(reqMode);
        if (allowRespCache && result.cacheable && assistantMsg.content) {
          var nextCache = loadRespCache();
          nextCache[cacheKey] = {
            complete: true,
            content: assistantMsg.content,
            reasoning: assistantMsg.reasoning || "",
            refs: refs,
            skills: assistantMsg.skills,
            ts: Date.now()
          };
          saveRespCache(nextCache);
        }
        if (curMode() === reqMode) renderAfterStream(sess);
      } catch (err) {
        // 手动停止、切换会话时已同步保存片段，旧请求不能写回新会话。
        if (!isCurrentRequest()) return;
        sess.pendingMsg = null;
        var feedback = chatFailureFeedback(err, endpointCheck.isLoopback, Boolean(assistantMsg.content || assistantMsg.reasoning));
        sess.regenerating = false;
        if (regenerate) feedback.tip = "已保留原回答。" + feedback.tip;
        sess.lastFailed = Object.assign({ text: content, selectionCtx: selectionCtx, regenerate: regenerate }, feedback);
        if (curMode() === reqMode) renderAfterStream(sess);
      } finally {
        if (deadline) deadline.dispose();
        if (paintRaf !== null) {
          if (window.cancelAnimationFrame) window.cancelAnimationFrame(paintRaf);
          else clearTimeout(paintRaf);
        }
        if (sess.ctrl === ctrl) {
          sess.ctrl = null;
          if (curMode() === reqMode) setBusy(false);
        }
      }
    }

    // 只展示本地文案与状态码，不回显可能包含敏感内容的异常原文。
    function chatFailureFeedback(err, local, interrupted) {
      var message = String((err && err.message) || "");
      var match = /^(?:HTTP|接口错误)\s+([45]\d\d)$/i.exec(message);
      var code = match && Number(match[1]);
      if (message === "重新生成未完整结束") {
        return { reason: "新回答不完整", tip: "可重试原问题，或检查模型的输出长度设置。" };
      }
      if (code === 401 || code === 403) {
        return { reason: "访问被拒绝（" + code + "）", tip: local ? "请检查本地服务的访问权限。" : "请检查 API Key 是否有效，以及是否有权限使用该模型。", setting: local ? "base" : "key" };
      }
      if (code === 429) {
        return { reason: "请求受限（429）", tip: "请稍后重试。若仍受限，请检查服务商的剩余额度。" };
      }
      if (code === 408 || code === 504 || (err && err.name === "TimeoutError")) {
        return interrupted
          ? { reason: "回复中途超时", tip: "不完整的回复未保存。请检查网络后重试。" }
          : { reason: "等待回复超时", tip: "请检查网络，稍后再试。" };
      }
      if (code >= 500) {
        return { reason: "服务暂时不可用（" + code + "）", tip: "请稍后重试，暂时无需修改设置。" };
      }
      if (code || /有效 JSON|文本格式无效|可读的数据流/.test(message)) {
        return { reason: code ? "请求失败（" + code + "）" : "无法读取回复", tip: "请检查接口地址和模型名称是否正确。", setting: "base" };
      }
      if (interrupted || /传输中断/.test(message)) {
        return { reason: "回复中断", tip: "不完整的回复未保存。请检查网络后重试。" };
      }
      if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
        return local
          ? { reason: "无法连接本地服务", tip: "请确认 Ollama 已启动并允许本站访问。", setting: "base" }
          : { reason: "无法连接模型服务", tip: "请检查网络和接口是否允许本站访问。", setting: "base" };
      }
      if (/未返回有效文本/.test(message)) {
        return { reason: "没有收到回复内容", tip: "可重试原问题，或检查当前模型是否支持对话。", setting: "model" };
      }
      return { reason: "请求失败", tip: "请稍后重试，或检查接口地址与模型名称。", setting: "base" };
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

    var dragHandles = [
      panel.querySelector("#hcAiDragbar"),
      panel.querySelector(".hc-ai-head"),
      panel.querySelector(".hc-ai-set-head"),
      panel.querySelector(".hc-ai-hist-head")
    ].filter(Boolean);
    (function setupPanelDrag() {
      var drag = null;
      dragHandles.forEach(function (handleEl) {
        handleEl.addEventListener("pointerdown", function (e) {
          if (e.button !== 0 || window.innerWidth <= 640 || panel.classList.contains("docked")) return;
          if (e.target.closest("button, a, input, label")) return;
          var rect = panel.getBoundingClientRect();
          drag = {
            id: e.pointerId,
            handle: handleEl,
            startX: e.clientX,
            startY: e.clientY,
            origLeft: rect.left,
            origTop: rect.top,
            moved: false
          };
          panel.classList.add("dragging");
          try { handleEl.setPointerCapture(e.pointerId); } catch (err) {}
        });
        handleEl.addEventListener("pointermove", function (e) {
          if (!drag || e.pointerId !== drag.id || drag.handle !== handleEl) return;
          var dx = e.clientX - drag.startX;
          var dy = e.clientY - drag.startY;
          if (Math.hypot(dx, dy) > 2) drag.moved = true;
          if (drag.moved) {
            clampPosition(panel, drag.origLeft + dx, drag.origTop + dy);
          }
        });
        function endPanelDrag(e) {
          if (!drag || e.pointerId !== drag.id || drag.handle !== handleEl) return;
          panel.classList.remove("dragging");
          if (drag.moved) {
            preWidePos = null;
            var rect = panel.getBoundingClientRect();
            savePos(POS_KEY, clampPosition(panel, rect.left, rect.top));
          }
          try { handleEl.releasePointerCapture(e.pointerId); } catch (err) {}
          drag = null;
        }
        handleEl.addEventListener("pointerup", endPanelDrag);
        handleEl.addEventListener("pointercancel", endPanelDrag);
        handleEl.addEventListener("dblclick", function (e) {
          if (e.target.closest("button, a, input, label") || panel.classList.contains("docked")) return;
          preWidePos = null;
          resetPos(panel, POS_KEY);
          panel.style.width = "";
          panel.style.height = "";
          saveSize(null);
        });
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

    // 移动端键盘可能只缩短可视区域，不改变布局视口。仅在未捏合缩放时避让。
    var viewport = window.visualViewport;
    function syncMobileViewport() {
      if (!viewport) return;
      if (window.innerWidth > 640 || viewport.scale !== 1 || viewport.height <= 0 ||
          window.innerHeight - viewport.height <= 72) {
        panel.style.removeProperty("--hc-ai-vv-bottom");
        panel.style.removeProperty("--hc-ai-vv-max");
        return;
      }
      var covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      panel.style.setProperty("--hc-ai-vv-bottom", (covered + 12) + "px");
      panel.style.setProperty("--hc-ai-vv-max", Math.max(0, viewport.height - 24) + "px");
    }
    function onViewportChange() {
      if (!panel.hidden) syncMobileViewport();
    }
    if (viewport) {
      viewport.addEventListener("resize", onViewportChange);
      viewport.addEventListener("scroll", onViewportChange);
    }

    window.addEventListener("resize", function () {
      onViewportChange();
      if (window.innerWidth <= 640) {
        document.documentElement.classList.remove("hc-ai-dock-open");
        if (!panel.hidden) applyPanelLayout();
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
      btn.setAttribute("aria-expanded", String(show));
      btn.setAttribute("aria-label", show ? "收起 CTF 助教" : "打开 CTF 助教");
      panel.inert = !show;
      if (show) {
        panel.classList.remove("closing");
        panel.hidden = false;
        syncMobileViewport();
        applyPanelLayout();
        syncHeaderState();
        renderHistory();
        if (window.requestAnimationFrame) {
          window.requestAnimationFrame(syncModePill);
        } else {
          setTimeout(syncModePill, 0);
        }
        if (settingsOpen) settingsEl.querySelector("#hcAiBack").focus();
        else if (histDrawerOpen) histDrawerEl.querySelector("#hcAiHistBack").focus();
        else inputEl.focus({ preventScroll: true });
      } else {
        document.documentElement.classList.remove("hc-ai-dock-open");
        if (panel.hidden) return;
        btn.focus({ preventScroll: true });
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

    async function exportInteractiveNotePdf() {
      var list = sessions.interactive.history.slice();
      if (exportingNote || !list.length) return;
      var directList = sessions.direct.history.slice();

      var pageTitle = ((document.querySelector(".hc-article h1, main h1") || {}).textContent || document.title || "CTF 互动教学").replace(/[¶#]+$/, "").trim();
      var pageUrl = window.location.pathname;
      var roundCount = list.filter(function (m) { return m && m.role === "user"; }).length;
      var directRoundCount = directList.filter(function (m) { return m && m.role === "user"; }).length;

      var noteMod;
      try {
        noteBtnEl.disabled = true;
        noteBtnEl.title = "正在加载笔记导出模块…";
        noteMod = await ensureNoteExportModule();
      } catch (err) {
        boundary.report("network", err);
        syncNoteBtn();
        return;
      }

      var noteWin = null;
      try { noteWin = window.open("", "_blank"); } catch (e) {}
      var modalPreview = null;
      if (noteWin) {
        try {
          noteWin.document.open();
          noteWin.document.write(noteMod.buildNoteLoadingHtml(pageTitle));
          noteWin.document.close();
        } catch (e) { noteWin = null; }
      }
      if (!noteWin) {
        modalPreview = noteMod.openFallbackNoteModal();
        modalPreview.setHtml(noteMod.buildNoteLoadingHtml(pageTitle));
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
        var endpointCheck = validateEndpoint(cfg.baseUrl, cfg.preset, cfg.customHosts);
        if (endpointCheck.ok) {
          try {
            var reqMsgs = noteMod.buildNoteRequestMessages(list, pageTitle, refsAndSkills, {
              pageOutline: pageInfo.outline,
              pageOverview: pageInfo.overview,
              directHistory: directList
            });
            var resp = await netMod.requestChatCompletion({
              endpointCheck: endpointCheck,
              authHeader: resolveAuthHeader(runtimeApiKey, runtimeApiKeyHost, endpointCheck),
              body: { model: cfg.model.trim(), messages: reqMsgs, max_tokens: 3200, stream: false }
            });
            var content = (await netMod.readChatCompletion(resp)).content;
            noteMarkdown = String(content).replace(/^```(?:markdown|md)?\s*\n/i, "").replace(/\n```\s*$/, "").trim();
          } catch (err) {
            boundary.report("network", err);
            notice = "AI 提炼接口调用失败（" + ((err && err.message) || "网络异常") + "），已自动切换为原对话整理版笔记。";
          }
        } else {
          notice = endpointCheck.msg + "，已自动切换为原对话整理版笔记。";
        }
      } else {
        notice = "当前未配置 API Key，已为你直接将全部互动对话整理成学习笔记（配置密钥后可由 AI 自动归纳提炼）。";
      }

      if (!noteMarkdown) {
        noteMarkdown = noteMod.buildFallbackNoteMarkdown(list, pageTitle, notice, {
          directHistory: directList,
          refsAndSkills: refsAndSkills
        });
        notice = "";
      }

      try {
        var printHtml = noteMod.buildNotePrintHtml({
          pageTitle: pageTitle,
          pageUrl: pageUrl,
          roundCount: roundCount,
          directRoundCount: directRoundCount,
          markdown: noteMarkdown,
          notice: notice,
          siteRoot: SITE_ROOT
        });
        if (noteWin) {
          noteWin.document.open();
          noteWin.document.write(printHtml);
          noteWin.document.close();
          try { noteWin.opener = null; } catch (e) {}
        } else if (modalPreview) {
          modalPreview.setHtml(printHtml);
        }
      } catch (e) {
        boundary.report("render", e);
      }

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
      resetConnectionFeedback();
      runtimeApiKey = "";
      runtimeApiKeyHost = "";
      ["direct", "interactive"].forEach(function (m) {
        finalizeActiveStream(m);
        sessions[m].sessionId = null;
        sessions[m].history = [];
        sessions[m].draft = "";
        sessions[m].quote = null;
        sessions[m].scrollTop = null;
        sessions[m].pendingMsg = null;
        sessions[m].lastFailed = null;
        sessionStores[m] = { activeId: null, list: [] };
      });
      storageMod.clearAllSensitiveData({ onError: boundary.report });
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
      var endpointCheck = checkConnectionFields();
      if (!endpointCheck) return;
      var next = Object.assign({}, cfg, {
        preset: draftPreset, storageMode: draftStorage,
        baseUrl: endpointCheck.url, model: modelEl.value.trim()
      });
      var effectiveKey = endpointCheck.isLoopback ? "" :
        (keyEl.value.trim() || (runtimeApiKeyHost === endpointCheck.host ? runtimeApiKey : ""));
      var host = effectiveKey ? endpointCheck.host : "";
      var inSession = next.storageMode === "session";

      // 先写不含密钥的设置；失败时保留原连接与表单，不把草稿变成可自动保存的配置。
      var error = "";
      if (!saveCfg(next)) {
        error = "设置写入失败，原连接未变。请检查浏览器存储后重试。";
      } else if (!saveSessionKey(inSession ? effectiveKey : "", inSession ? host : "")) {
        error = saveCfg(cfg)
          ? "标签页密钥存储更新失败，已恢复原设置。请检查浏览器存储后重试。"
          : "密钥更新失败，浏览器设置未能恢复。本页仍使用原连接，请重新保存。";
      }
      if (error) {
        connectionResult = "saveFailed";
        syncConnectionBadge();
        statusEl.textContent = error;
        statusEl.className = "hc-ai-status err";
        return;
      }

      Object.assign(cfg, next);
      runtimeApiKey = effectiveKey;
      runtimeApiKeyHost = host;
      saveLocalKey("");
      baseEl.value = cfg.baseUrl;
      modelEl.value = cfg.model;
      connectionResult = "saved";
      syncKeyInputPlaceholder();
      syncHeaderState();
      syncStoreModeUI();
      renderHistory();
      statusEl.textContent = endpointCheck.isLoopback ? "本地设置已保存，不发送云端密钥。"
        : !effectiveKey ? "连接设置已保存，尚未配置 API Key。"
        : inSession ? "设置已保存。密钥仅保留在当前标签页会话。"
        : "设置已保存。密钥仅保留在内存，刷新后需重新填写。";
      statusEl.className = "hc-ai-status ok";
    };

    testBtn.onclick = async function () {
      if (connectionTest) return;
      var endpointCheck = checkConnectionFields();
      if (!endpointCheck) return;
      var typedTestKey = keyEl.value.trim();
      var authHeader = resolveAuthHeader(typedTestKey || runtimeApiKey,
        typedTestKey ? endpointCheck.host : runtimeApiKeyHost, endpointCheck);
      if (!endpointCheck.isLoopback && !authHeader) {
        return connectionError(keyEl, "请先填写该服务的 API Key。");
      }
      var attempt = new AbortController();
      connectionTest = attempt;
      syncConnectionBadge();
      testBtn.setAttribute("aria-disabled", "true");
      testBtn.textContent = "测试中…";
      statusEl.textContent = "正在测试连接…";
      var timer = setTimeout(function () { attempt.abort(); }, 20000);
      try {
        var resp = await netMod.requestChatCompletion({
          endpointCheck: endpointCheck,
          signal: attempt.signal,
          authHeader: authHeader,
          body: { model: modelEl.value.trim(), messages: [{ role: "user", content: "hi" }], max_tokens: 8 }
        });
        await netMod.readChatCompletion(resp);
        if (connectionTest !== attempt) return;
        connectionResult = "tested";
        statusEl.textContent = hasConnectionDraft() ? "连接成功。测试不会保存修改，请点击「保存设置」。" : "当前连接测试通过。";
        statusEl.className = "hc-ai-status ok";
      } catch (e) {
        if (connectionTest !== attempt) return;
        connectionResult = "testFailed";
        var feedback = chatFailureFeedback(attempt.signal.aborted ? { name: "TimeoutError" } : e, endpointCheck.isLoopback, false);
        statusEl.textContent = feedback.reason + "。" + feedback.tip;
        statusEl.className = "hc-ai-status err";
      } finally {
        clearTimeout(timer);
        if (connectionTest === attempt) {
          connectionTest = null;
          syncConnectionBadge();
          testBtn.removeAttribute("aria-disabled");
          testBtn.textContent = "测试连接";
        }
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
        finalizeActiveStream(curMode(), true);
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
        var idx = msgWrap ? Number(msgWrap.dataset.msgIdx) : -1;
        if (sess.lastFailed || !canRegenerate(sess, idx)) return;
        sendPrompt(sess.history[idx - 1].content, { mode: curMode(), clearInput: false, regenerate: true });
        return;
      }
      if (e.target.closest(".hc-ai-check-settings")) {
        var lastFailure = curSession().lastFailed;
        if (!lastFailure || !lastFailure.setting) return;
        openSettings(true);
        statusEl.textContent = lastFailure.tip;
        statusEl.className = "hc-ai-status err";
        var field = lastFailure.setting === "key" ? keyEl : lastFailure.setting === "model" ? modelEl : baseEl;
        field.focus();
        return;
      }
      var retryBtn = e.target.closest(".hc-ai-retry-btn");
      if (retryBtn) {
        var rsess = curSession();
        if (rsess.ctrl || !rsess.lastFailed) return;
        var failed = rsess.lastFailed;
        sendPrompt(failed.text, {
          mode: curMode(),
          retry: true,
          regenerate: failed.regenerate,
          bypassCache: true,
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
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
        if (!selBar.hidden) { hideSelBar(); return; }
        if (panel.hidden || panel.classList.contains("closing") || !panel.contains(e.target)) return;
        e.preventDefault();
        if (settingsOpen) openSettings(false);
        else if (histDrawerOpen) openHistoryDrawer(false);
        else openPanel(false);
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
          renderPresets(true);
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
            cfg.storageMode = draftStorage;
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
    syncDrawerFocus();
    syncModePlaceholder();
    renderQuoteBar(curSession().quote);
    renderHistory();
    handleOpenRouterOAuthCallback();

    if (window.__hcAiAutoOpen) {
      window.__hcAiAutoOpen = false;
      openPanel(true);
    }
    var staleLauncher = document.getElementById("hc-ai-launcher");
    if (staleLauncher && staleLauncher.parentNode) staleLauncher.parentNode.removeChild(staleLauncher);
    var staleTip = document.getElementById("hc-ai-launcher-tip");
    if (staleTip && staleTip.parentNode) staleTip.parentNode.removeChild(staleTip);
    if (window.__hcAiShowSelOnLoad) {
      window.__hcAiShowSelOnLoad = false;
      setTimeout(refreshSelectionBar, 20);
    }
  }

  async function safeMount() {
    var partialMount = false;
    try {
      // 入口已并行预加载，执行时需先注册各模块依赖。
      var config = await loadAiModule("config");
      var storage = loadAiModule("storage");
      var mods = await Promise.all([
        config,
        storage,
        loadAiModule("markdown"),
        storage.then(function () { return loadAiModule("session"); }),
        loadAiModule("network")
      ]);
      // 旧的一次加载超时后，模块即使才返回，也不能影响新一轮初始化。
      if (scriptEl && scriptEl.hcAiExpired) return;
      bindCoreModules(mods);
      partialMount = true;
      mount();
      if (scriptEl && scriptEl.onAiReady) scriptEl.onAiReady();
    } catch (err) {
      if (scriptEl && scriptEl.hcAiExpired) return;
      window.__hcAiWidget = false;
      if (partialMount) {
        ["hc-ai-btn", "hc-ai-panel", "hc-ai-sel", "hc-ai-style"].forEach(function (id) {
          var node = document.getElementById(id);
          if (node) node.remove();
        });
      }
      if (scriptEl && scriptEl.onAiInitError) scriptEl.onAiInitError(partialMount);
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
