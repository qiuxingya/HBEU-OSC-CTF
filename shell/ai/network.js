/* ============================================================
   HBEU-OSC-CTF AI 助教 — 网络、白名单校验与按需检索模块
   - 支持官方预设及用户自定义中转站域名白名单
   - 所有第三方请求强制 credentials:"omit" / referrerPolicy:"no-referrer" / redirect:"error"
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./config.js"));
  } else {
    root.__hcAiModules = root.__hcAiModules || {};
    root.__hcAiModules.network = factory(root.__hcAiModules.config);
  }
})(typeof window !== "undefined" ? window : globalThis, function (cfgMod) {
  "use strict";

  function validateEndpoint(rawUrl, presetId, customHosts) {
    var normalized = cfgMod.normalizeBaseUrl(rawUrl);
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
    if (!cfgMod.isAllowedHost(host, customHosts)) {
      return { ok: false, msg: "域名「" + host + "」不在白名单中，请先在下方白名单管理中添加" };
    }
    if (presetId) {
      var preset = cfgMod.PRESETS.find(function (item) { return item.id === presetId; });
      if (preset) {
        if (preset.id === "ollama" && !isLoopback) {
          return { ok: false, msg: "本地 Ollama 预设仅允许访问本机回环地址" };
        }
        if (preset.id !== "ollama" && !preset.allowCustomBase && normalized !== cfgMod.normalizeBaseUrl(preset.baseUrl)) {
          return { ok: false, msg: "非自定义预设必须使用官方固定接口地址：" + preset.baseUrl };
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
    if (typeof window === "undefined" || !window.crypto || !window.crypto.subtle || !window.crypto.getRandomValues) {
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

  async function exchangeOpenRouterKey(code, verifier, fetchImpl) {
    var doFetch = fetchImpl || fetch;
    var resp = await doFetch("https://openrouter.ai/api/v1/auth/keys", {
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
    return newKey;
  }

  async function requestChatCompletion(opts) {
    var doFetch = (opts && opts.fetchImpl) || fetch;
    var endpointCheck = opts && opts.endpointCheck;
    if (!endpointCheck || !endpointCheck.ok || !endpointCheck.url) {
      throw new Error((endpointCheck && endpointCheck.msg) || "接口端点无效");
    }
    var headers = { "Content-Type": "application/json" };
    if (opts.authHeader) headers["Authorization"] = opts.authHeader;

    var fetchOpts = {
      method: "POST",
      headers: headers,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      body: JSON.stringify(opts.body || {})
    };
    if (opts.signal) fetchOpts.signal = opts.signal;

    var resp = await doFetch(endpointCheck.url + "/chat/completions", fetchOpts);
    if (!resp.ok) {
      var errText = await resp.text().catch(function () { return ""; });
      throw new Error("HTTP " + resp.status + (errText ? "：" + errText.slice(0, 140) : ""));
    }
    return resp;
  }

  function parseSseChunk(buffer, onDelta) {
    var text = String(buffer || "");
    var lines = text.split("\n");
    var rest = lines.pop();
    lines.forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed || trimmed.indexOf("data:") !== 0) return;
      var dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") return;
      try {
        var json = JSON.parse(dataStr);
        var choice = json && json.choices && json.choices[0];
        var delta = (choice && (choice.delta || choice.message)) || null;
        if (delta && typeof onDelta === "function") {
          onDelta({
            content: delta.content || "",
            reasoning: delta.reasoning_content || delta.reasoning || ""
          });
        }
      } catch (e) {}
    });
    return rest;
  }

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

  function createSiteRetriever(siteUrl, onError) {
    var searchIndexCache = null;
    var searchIndexPromise = null;
    var skillRouterCache = null;
    var skillRouterPromise = null;
    var skillBundleCache = {};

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
        .catch(function (err) {
          if (typeof onError === "function") onError("network", err);
          return [];
        });
      return searchIndexPromise;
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
          scored[k].section = cfgMod.SECTION_NAMES[seg] || "";
          top.push(scored[k]);
        }
        return top;
      });
    }

    function loadSkillRouter() {
      if (skillRouterCache) return Promise.resolve(skillRouterCache);
      if (skillRouterPromise) return skillRouterPromise;
      skillRouterPromise = fetch(siteUrl("hc-skill/skill_router.json"))
        .then(function (r) { if (!r.ok) throw new Error("skill_router " + r.status); return r.json(); })
        .catch(function (err) {
          if (typeof onError === "function") onError("network", err);
          return null;
        })
        .then(function (data) { skillRouterCache = data; return data; });
      return skillRouterPromise;
    }

    function loadSkillBundle(dirId) {
      if (skillBundleCache[dirId]) return Promise.resolve(skillBundleCache[dirId]);
      return fetch(siteUrl("hc-skill/bundles/" + dirId + ".json"))
        .then(function (r) { if (!r.ok) throw new Error("bundle " + r.status); return r.json(); })
        .then(function (data) { skillBundleCache[dirId] = data || {}; return skillBundleCache[dirId]; })
        .catch(function (err) {
          if (typeof onError === "function") onError("network", err);
          return {};
        });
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
      var pathHint = ((pageCtx && pageCtx.url) || (typeof window !== "undefined" && window.location && window.location.pathname) || "").toLowerCase();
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

    return {
      searchSiteRefs: searchSiteRefs,
      routeHelloCtfSkill: routeHelloCtfSkill
    };
  }

  return {
    validateEndpoint: validateEndpoint,
    resolveAuthHeader: resolveAuthHeader,
    toBase64Url: toBase64Url,
    generatePkcePair: generatePkcePair,
    buildOpenRouterAuthUrl: buildOpenRouterAuthUrl,
    exchangeOpenRouterKey: exchangeOpenRouterKey,
    requestChatCompletion: requestChatCompletion,
    parseSseChunk: parseSseChunk,
    extractTerms: extractTerms,
    createSiteRetriever: createSiteRetriever
  };
});
