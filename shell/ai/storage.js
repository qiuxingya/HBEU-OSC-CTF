/* ============================================================
   HBEU-OSC-CTF AI 助教 — 存储模块
   - 对话历史与会话列表持久化存储在 localStorage
   - API Key 仅存内存 / 可选当前标签页 sessionStorage（按 Host 绑定），绝不落盘 localStorage
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./config.js"));
  } else {
    root.__hcAiModules = root.__hcAiModules || {};
    root.__hcAiModules.storage = factory(root.__hcAiModules.config);
  }
})(typeof window !== "undefined" ? window : globalThis, function (cfgMod) {
  "use strict";

  function getLocalStore(opts) {
    if (opts && opts.localStorage) return opts.localStorage;
    try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; }
  }

  function getSessionStore(opts) {
    if (opts && opts.sessionStorage) return opts.sessionStorage;
    try { return typeof sessionStorage !== "undefined" ? sessionStorage : null; } catch (e) { return null; }
  }

  function reportErr(opts, scope, err) {
    if (opts && typeof opts.onError === "function") {
      try { opts.onError(scope, err); } catch (e) {}
    }
  }

  function loadSessionKey(expectedHost, opts) {
    var ss = getSessionStore(opts);
    if (!ss) return "";
    try {
      var raw = ss.getItem(cfgMod.SESSION_KEY);
      if (!raw) return "";
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || typeof parsed.key !== "string" || typeof parsed.host !== "string") {
        ss.removeItem(cfgMod.SESSION_KEY);
        return "";
      }
      var targetHost = String(expectedHost || "").toLowerCase();
      if (!targetHost || parsed.host.toLowerCase() !== targetHost) return "";
      return parsed.key;
    } catch (err) {
      try { ss.removeItem(cfgMod.SESSION_KEY); } catch (e) {}
      reportErr(opts, "storage", err);
      return "";
    }
  }

  function saveSessionKey(key, host, opts) {
    var ss = getSessionStore(opts);
    if (!ss) return;
    try {
      var k = String(key || "").trim();
      var h = String(host || "").toLowerCase().trim();
      if (k && h) ss.setItem(cfgMod.SESSION_KEY, JSON.stringify({ host: h, key: k }));
      else ss.removeItem(cfgMod.SESSION_KEY);
    } catch (err) {
      reportErr(opts, "storage", err);
    }
  }

  function clearLegacyLocalKeys(opts) {
    var ls = getLocalStore(opts);
    if (!ls) return;
    [cfgMod.LEGACY_VAULT_KEY, cfgMod.LOCAL_KEY, "hc-ai-key-v1"].forEach(function (k) {
      try { ls.removeItem(k); } catch (e) {}
    });
  }

  function loadHistory(mode, opts) {
    var m = mode === "interactive" ? "interactive" : "direct";
    var key = cfgMod.HIST_KEYS[m];
    var ls = getLocalStore(opts);
    var ss = getSessionStore(opts);
    try {
      if (ls) {
        var raw = ls.getItem(key);
        if (raw !== null) {
          var arr = JSON.parse(raw || "[]");
          if (Array.isArray(arr)) return arr.slice(-cfgMod.MAX_HISTORY);
        }
      }
      if (ss) {
        var sRaw = ss.getItem(key);
        if (sRaw !== null) {
          var sArr = JSON.parse(sRaw || "[]");
          if (Array.isArray(sArr)) {
            var trimmed = sArr.slice(-cfgMod.MAX_HISTORY);
            if (ls) {
              try { ls.setItem(key, JSON.stringify(trimmed)); } catch (e) {}
            }
            return trimmed;
          }
        }
      }
    } catch (err) {
      reportErr(opts, "storage", err);
    }
    return [];
  }

  function saveHistory(mode, arr, opts) {
    var m = mode === "interactive" ? "interactive" : "direct";
    var ls = getLocalStore(opts);
    if (!ls) return;
    var payload = JSON.stringify((Array.isArray(arr) ? arr : []).slice(-cfgMod.MAX_HISTORY));
    try {
      ls.setItem(cfgMod.HIST_KEYS[m], payload);
    } catch (err) {
      reportErr(opts, "storage", err);
    }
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

  function saveSessionStore(mode, store, opts) {
    var m = mode === "interactive" ? "interactive" : "direct";
    var ls = getLocalStore(opts);
    var safeList = Array.isArray(store && store.list) ? store.list.slice() : [];
    safeList.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (safeList.length > cfgMod.MAX_SAVED_SESSIONS) safeList = safeList.slice(0, cfgMod.MAX_SAVED_SESSIONS);
    var activeId = (store && store.activeId) || null;
    if (activeId && !safeList.some(function (it) { return it && it.id === activeId; })) {
      activeId = null;
    }
    var payload = { activeId: activeId, list: safeList };
    if (ls) {
      try {
        ls.setItem(cfgMod.SESSIONS_KEYS[m], JSON.stringify(payload));
      } catch (err) {
        if (safeList.length > 1) {
          try {
            payload.list = safeList.slice(0, Math.max(1, Math.floor(safeList.length / 2)));
            if (payload.activeId && !payload.list.some(function (it) { return it.id === payload.activeId; })) {
              payload.activeId = payload.list[0].id;
            }
            ls.setItem(cfgMod.SESSIONS_KEYS[m], JSON.stringify(payload));
          } catch (err2) {
            reportErr(opts, "storage", err2);
          }
        } else {
          reportErr(opts, "storage", err);
        }
      }
    }
    var activeItem = payload.activeId ? payload.list.find(function (it) { return it && it.id === payload.activeId; }) : null;
    saveHistory(m, activeItem && Array.isArray(activeItem.messages) ? activeItem.messages : [], opts);
    return payload;
  }

  function normalizeParsedStore(parsed) {
    if (!parsed || !Array.isArray(parsed.list)) return null;
    var cleanList = parsed.list
      .filter(function (it) { return it && it.id && Array.isArray(it.messages) && it.messages.length > 0; })
      .map(function (it) {
        return {
          id: String(it.id),
          title: String(it.title || deriveSessionTitle(it.messages)),
          customTitle: Boolean(it.customTitle),
          updatedAt: typeof it.updatedAt === "number" ? it.updatedAt : Date.now(),
          messages: it.messages.slice(-cfgMod.MAX_HISTORY)
        };
      })
      .sort(function (a, b) { return b.updatedAt - a.updatedAt; })
      .slice(0, cfgMod.MAX_SAVED_SESSIONS);
    var act = parsed.activeId && cleanList.some(function (it) { return it.id === parsed.activeId; })
      ? parsed.activeId
      : null;
    return { activeId: act, list: cleanList };
  }

  function loadSessionStore(mode, opts) {
    var m = mode === "interactive" ? "interactive" : "direct";
    var ls = getLocalStore(opts);
    var ss = getSessionStore(opts);
    try {
      if (ls) {
        var raw = ls.getItem(cfgMod.SESSIONS_KEYS[m]);
        if (raw !== null) {
          var norm = normalizeParsedStore(JSON.parse(raw || "null"));
          if (norm) return norm;
        }
      }
      if (ss) {
        var sRaw = ss.getItem(cfgMod.SESSIONS_KEYS[m]);
        if (sRaw !== null) {
          var sNorm = normalizeParsedStore(JSON.parse(sRaw || "null"));
          if (sNorm && sNorm.list.length) {
            return saveSessionStore(m, sNorm, opts);
          }
        }
      }
    } catch (err) {
      reportErr(opts, "storage", err);
    }
    var legacyArr = loadHistory(m, opts);
    if (legacyArr.length) {
      var id = genSessionId();
      return saveSessionStore(m, {
        activeId: id,
        list: [{
          id: id,
          title: deriveSessionTitle(legacyArr),
          customTitle: false,
          updatedAt: Date.now(),
          messages: legacyArr.slice(-cfgMod.MAX_HISTORY)
        }]
      }, opts);
    }
    return { activeId: null, list: [] };
  }

  function loadRespCache(opts) {
    var ss = getSessionStore(opts);
    if (!ss) return {};
    try {
      var obj = JSON.parse(ss.getItem(cfgMod.RESP_CACHE_KEY) || "{}");
      if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
    } catch (err) {
      reportErr(opts, "storage", err);
    }
    return {};
  }

  function saveRespCache(map, opts) {
    var ss = getSessionStore(opts);
    if (!ss) return;
    try {
      var keys = Object.keys(map || {});
      if (keys.length > 24) {
        keys.sort(function (a, b) { return (map[a].ts || 0) - (map[b].ts || 0); });
        keys.slice(0, keys.length - 24).forEach(function (k) { delete map[k]; });
      }
      ss.setItem(cfgMod.RESP_CACHE_KEY, JSON.stringify(map));
    } catch (err) {
      reportErr(opts, "storage", err);
    }
  }

  function clearAllSensitiveData(opts) {
    var ls = getLocalStore(opts);
    var ss = getSessionStore(opts);
    saveSessionKey("", "", opts);
    clearLegacyLocalKeys(opts);
    ["direct", "interactive"].forEach(function (m) {
      if (ls) {
        try { ls.removeItem(cfgMod.SESSIONS_KEYS[m]); } catch (e) {}
        try { ls.removeItem(cfgMod.HIST_KEYS[m]); } catch (e) {}
      }
      if (ss) {
        try { ss.removeItem(cfgMod.SESSIONS_KEYS[m]); } catch (e) {}
        try { ss.removeItem(cfgMod.HIST_KEYS[m]); } catch (e) {}
      }
    });
    if (ls) {
      try { ls.removeItem(cfgMod.HIST_KEY); } catch (e) {}
    }
    if (ss) {
      try { ss.removeItem(cfgMod.RESP_CACHE_KEY); } catch (e) {}
      try { ss.removeItem(cfgMod.OR_PKCE_KEY); } catch (e) {}
    }
  }

  return {
    loadSessionKey: loadSessionKey,
    saveSessionKey: saveSessionKey,
    clearLegacyLocalKeys: clearLegacyLocalKeys,
    loadHistory: loadHistory,
    saveHistory: saveHistory,
    genSessionId: genSessionId,
    deriveSessionTitle: deriveSessionTitle,
    formatSessionTime: formatSessionTime,
    saveSessionStore: saveSessionStore,
    loadSessionStore: loadSessionStore,
    loadRespCache: loadRespCache,
    saveRespCache: saveRespCache,
    clearAllSensitiveData: clearAllSensitiveData
  };
});
