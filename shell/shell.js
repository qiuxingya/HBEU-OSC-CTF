/* ============================================================
   Hello-CTF 共享外壳 shell.js
   用法：<script src="../shell/shell.js"></script>（或按页面目录调整相对路径）
         <script>Shell.mount({ active: "home" });</script>
   负责：注入图标 sprite、挂载侧边栏 + 项目动态面板 + 移动端按钮、
         主题切换、收起态、红点未读、导航翻页。
   页面级逻辑（卡片等）由页面自己实现。
   ============================================================ */
(function () {
  "use strict";

  /* Resolve links from this script so project pages under a repository path work. */
  const REPO = "HBEU-OSC/HBEU-OSC-CTF";
  const COMMITS_CACHE_KEY = "hc-commits";
  const COMMITS_CACHE_TTL = 10 * 60 * 1000;
  const SITE_ROOT = new URL("../", document.currentScript.src);
  const siteUrl = (path) => new URL(String(path || "").replace(/^\/+/, ""), SITE_ROOT).href;
  const escapeHtml = (value) => String(value || "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]
  ));

  /* 全站导航定义（单一事实来源；增删入口只改这里） */
  const NAV = [
    { cap: "文档主体 · DOCS" },
    { key: "home",       icon: "i-home",     label: "首页",     href: siteUrl("/"),                        idx: "01" },
    { key: "start",      icon: "i-flag",     label: "开始阅读", href: siteUrl("/contents/"),                 idx: "02" },
    { key: "directions", icon: "i-globe",    label: "方向一览", href: siteUrl("/sidebar/directions.html"), idx: "03" },
    { key: "writeups",   icon: "i-book",     label: "比赛 WP",  href: siteUrl("/sidebar/writeups.html"),   idx: "04" },
    { cap: "工具 · TOOLS" },
    { key: "tools",      icon: "i-toolbox",  label: "工具一览", href: siteUrl("/sidebar/tools.html") },
    { cap: "技能 · SKILL" },
    { key: "skill",      icon: "i-tree",     label: "技能树",   href: siteUrl("/sidebar/ctf-skill.html") },
    { cap: "其他 · MORE" },
    // 暂时隐藏反馈与群聊入口，保留以便后续恢复：
    // { key: "feedback", icon: "i-users", label: "反馈与群聊", href: "/sidebar/feedback.html" },
    { key: "about",      icon: "i-zap",      label: "关于",     href: siteUrl("/hc-preface/about/") }
  ];

  function icon(id, cls) {
    return '<svg class="' + (cls || "ic") + '"><use href="#' + id + '"/></svg>';
  }

  const FEED_PANEL_HTML =
    '<div class="feed-panel" id="feedPanel" hidden>' +
      '<div class="fp-cap">ANNOUNCEMENTS · 公告</div>' +
      '<div id="fpAnnounce"><div class="fp-item">加载中…</div></div>' +
      '<div class="fp-cap" style="padding-top:14px">GIT LOG · 项目更新动态</div>' +
      '<div id="fpCommits"><div class="fp-item">加载中…</div></div>' +
      '<div class="fp-note"># 公告来自 index_content.json · 动态来自 GitHub commits</div>' +
    '</div>';

  function buildSidebar(active) {
    const items = NAV.map(item => {
      if (item.cap) return '<div class="nav-cap">' + item.cap + "</div>";
      const on = item.key === active ? " on" : "";
      const ext = item.ext ? ' target="_blank" rel="noopener"' : "";
      const idx = item.idx ? '<span class="idx">' + item.idx + "</span>" : "";
      return '<a class="nav-item' + on + '" href="' + item.href + '"' + ext + '>' +
        icon(item.icon) + item.label + idx + "</a>";
    }).join("\n");

    return '' +
    '<button class="menu-btn" id="menuBtn" aria-label="菜单">☰</button>' +
    '<div class="overlay" id="overlay"></div>' +
    '<aside class="sidebar" id="sidebar">' +
      '<a class="logo" href="' + siteUrl("/") + '"><span class="mark">' + icon("i-flag") + '</span>HBEU-OSC <em>CTF</em></a>' +
      '<a class="nav-item" id="searchToggle" style="cursor:pointer">' + icon("i-search") + '搜索 <span class="idx">Ctrl+K</span></a>' +
      '<a class="nav-item" id="feedToggle">' + icon("i-mega") + '项目动态 <span class="feed-badge" id="feedBadge" hidden>0</span></a>' +
      '<div class="nav-wrap"><nav class="nav" id="navScroll">' + items + '</nav>' +
      '<button class="nav-btn up" id="navUp" hidden aria-label="向上翻">' + icon("i-chev-up") + '</button>' +
      '<button class="nav-btn down" id="navDown" hidden aria-label="向下翻">' + icon("i-chev-down") + '</button></div>' +
      '<div class="side-foot">' +
        '<button class="theme-btn collapse-btn" id="collapseBtn"><svg class="ic" id="collapseIcon"><use href="#i-arrow"/></svg><span id="collapseLabel">收起侧边栏</span></button>' +
        '<button class="theme-btn" id="themeBtn"><svg class="ic" id="themeIcon"><use href="#i-moon"/></svg><span id="themeLabel">切换深色模式</span></button>' +
      '</div>' +
    '</aside>' +
    FEED_PANEL_HTML;
  }

  /* ---------- 图标 sprite 注入（sessionStorage 缓存，二次访问零延迟） ---------- */
  function insertSvg(svg) {
    const holder = document.createElement("div");
    holder.style.display = "none";
    holder.setAttribute("aria-hidden", "true");
    holder.innerHTML = svg;
    document.body.prepend(holder);
  }
  function injectIcons() {
    try {
      const cached = sessionStorage.getItem("hc-icons");
      if (cached) { insertSvg(cached); return Promise.resolve(); }
    } catch (e) {}
    return fetch(siteUrl("shell/icons.svg"))
      .then(r => r.text())
      .then(svg => {
        insertSvg(svg);
        try { sessionStorage.setItem("hc-icons", svg); } catch (e) {}
      })
      .catch(() => {});
  }

  /* ---------- 行为 ---------- */
  function wireTheme() {
    const btn = document.getElementById("themeBtn");
    const label = document.getElementById("themeLabel");
    const iconUse = document.querySelector("#themeIcon use");
    const saved = localStorage.getItem("hc-theme");
    if (saved === "dark") apply("dark");
    btn.onclick = () => apply(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    function apply(t) {
      document.documentElement.dataset.theme = t;
      /* Tailwind darkMode:'class' 桥接：独立页（tools/skill/archives 等）跟随切换 */
      document.documentElement.classList.toggle("dark", t === "dark");
      localStorage.setItem("hc-theme", t);
      iconUse.setAttribute("href", t === "dark" ? "#i-sun" : "#i-moon");
      label.textContent = t === "dark" ? "切换浅色模式" : "切换深色模式";
      /* 与 mkdocs-material 的 palette 联动（文档页注入时） */
      if (window.__md_palette_sync) window.__md_palette_sync(t);
      /* 广播主题变化（giscus 等外部组件监听） */
      document.dispatchEvent(new CustomEvent("hc-theme-change", { detail: t }));
    }
  }

  function wireRail() {
    document.querySelectorAll(".nav-item").forEach(item => {
      const t = Array.from(item.childNodes).find(n => n.nodeType === 3 && n.textContent.trim());
      if (t) item.dataset.label = t.textContent.trim();
    });
    if (localStorage.getItem("hc-rail") === "1") document.body.classList.add("rail");
    document.getElementById("collapseBtn").onclick = () => {
      document.body.classList.toggle("rail");
      localStorage.setItem("hc-rail", document.body.classList.contains("rail") ? "1" : "0");
    };
  }

  function wireNavScroll() {
    const nav = document.getElementById("navScroll");
    const up = document.getElementById("navUp");
    const down = document.getElementById("navDown");
    function update() {
      up.hidden = nav.scrollTop <= 4;
      down.hidden = nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 4;
    }
    if (!nav.dataset.wired) {   /* 幂等：文档树注入后会再次调用来重算 */
      nav.dataset.wired = "1";
      up.onclick = () => nav.scrollBy({ top: -220, behavior: "smooth" });
      down.onclick = () => nav.scrollBy({ top: 220, behavior: "smooth" });
      nav.addEventListener("scroll", update);
      window.addEventListener("resize", update);
    }
    update();
  }

  function wireMobile() {
    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("overlay");
    document.getElementById("menuBtn").onclick = () => { sidebar.classList.add("open"); overlay.classList.add("show"); };
    overlay.onclick = () => { sidebar.classList.remove("open"); overlay.classList.remove("show"); };
  }

  function wireFeed(toggleSel) {
    const feedPanel = document.getElementById("feedPanel");
    const feedBadge = document.getElementById("feedBadge");
    let feedTotal = 0;
    function refreshBadge() {
      const seen = +(localStorage.getItem("hc-feed-seen") || 0);
      const unread = Math.max(0, feedTotal - seen);
      feedBadge.hidden = unread <= 0;
      feedBadge.textContent = unread;
    }
    refreshBadge();

    (async function loadFeed() {
      let total = 0;
      try {
        const data = await (await fetch(siteUrl("index_content.json"))).json();
        const lines = (data.announcement || "").split("\n").map(s => s.trim()).filter(Boolean).slice(0, 4);
        document.getElementById("fpAnnounce").innerHTML = lines.length
          ? lines.map(s =>
              '<div class="fp-item">' +
              s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[⭐🌟#*]/g, "").trim() +
              "</div>"
            ).join("")
          : '<div class="fp-item">暂无公告</div>';
        total += lines.length;
      } catch (e) {
        document.getElementById("fpAnnounce").innerHTML = '<div class="fp-item">公告加载失败</div>';
      }
      try {
        let commits = null;
        try {
          const cached = JSON.parse(sessionStorage.getItem(COMMITS_CACHE_KEY) || "null");
          if (cached && Array.isArray(cached.items) && (Date.now() - cached.ts) < COMMITS_CACHE_TTL) {
            commits = cached.items;
          }
        } catch (e) {}
        if (!commits) {
          const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          const timer = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
          try {
            const resp = await fetch(
              "https://api.github.com/repos/" + REPO + "/commits?per_page=5",
              ctrl ? { signal: ctrl.signal } : undefined
            );
            commits = await resp.json();
          } finally {
            if (timer) clearTimeout(timer);
          }
          if (!Array.isArray(commits)) throw new Error("rate limited");
          try {
            sessionStorage.setItem(COMMITS_CACHE_KEY, JSON.stringify({ ts: Date.now(), items: commits }));
          } catch (e) {}
        }
        document.getElementById("fpCommits").innerHTML = commits.map(c => {
          const msg = escapeHtml((c.commit && c.commit.message ? c.commit.message : "").split("\n")[0]);
          const d = new Date(c.commit && c.commit.committer ? c.commit.committer.date : "");
          const date = isNaN(d.getTime())
            ? ""
            : String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
          return '<div class="fp-item"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + msg + '</span><span class="date">' + date + "</span></div>";
        }).join("");
        total += commits.length;
      } catch (e) {
        document.getElementById("fpCommits").innerHTML = '<div class="fp-item">commit 动态加载失败（可能无外网或被限流）</div>';
      }
      feedTotal = total;
      refreshBadge();
    })();

    const toggle = document.querySelector(toggleSel || "#feedToggle");
    if (toggle) toggle.onclick = () => {
      feedPanel.hidden = !feedPanel.hidden;
      if (!feedPanel.hidden) {
        localStorage.setItem("hc-feed-seen", feedTotal);
        feedBadge.hidden = true;
      }
    };
    document.addEventListener("click", e => {
      if (!feedPanel.hidden && !e.target.closest("#feedPanel") && !e.target.closest(toggleSel || "#feedToggle"))
        feedPanel.hidden = true;
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") feedPanel.hidden = true; });
  }

  /* ---------- 挂载入口 ---------- */
  /*
  // 注入全站反馈小喇叭（右下角），自身防重；暂时隐藏，逻辑留存。
  function loadFeedbackWidget() {
    if (window.__hcFbWidget) return;
    const s = document.createElement("script");
    s.src = siteUrl("shell/feedback-widget.js");
    document.body.appendChild(s);
  }
  */

  function mountAiLauncher() {
    try {
      if (window.__hcAiWidget || document.getElementById("hc-ai-launcher")) return;
      var loading = false;
      var SPARK_SVG =
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 3l1.8 5L19 10l-5.2 2L12 17l-1.8-5L5 10l5.2-2L12 3z"/>' +
        '<path d="M19 15l.8 2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2z"/></svg>';
      var SPIN_SVG =
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
        '<circle cx="12" cy="12" r="9" stroke-opacity="0.25"/>' +
        '<path d="M21 12a9 9 0 0 0-9-9">' +
        '<animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.75s" repeatCount="indefinite"/></path></svg>';

      var btn = document.createElement("button");
      btn.id = "hc-ai-launcher";
      btn.type = "button";
      btn.title = "CTF 助教（点击加载，Ctrl+/）";
      btn.setAttribute("aria-label", "打开 CTF 助教");
      btn.style.cssText =
        "position:fixed;right:24px;bottom:24px;z-index:9990;width:44px;height:44px;padding:0;" +
        "border-radius:50%;border:1px solid rgba(15,23,42,.14);background:#0f172a;color:#f8fafc;" +
        "cursor:pointer;display:grid;place-items:center;box-shadow:0 8px 22px -6px rgba(15,23,42,.45);" +
        "transition:transform .2s ease,opacity .2s ease;";
      btn.innerHTML = SPARK_SVG;

      var tip = document.createElement("div");
      tip.id = "hc-ai-launcher-tip";
      tip.setAttribute("role", "status");
      tip.setAttribute("aria-atomic", "true");
      tip.hidden = true;
      tip.textContent = "正在加载 CTF 助教…";
      tip.style.cssText =
        "position:fixed;right:76px;bottom:30px;z-index:9990;padding:6px 12px;border-radius:999px;" +
        "background:#0f172a;color:#f8fafc;font-size:12px;font-weight:500;line-height:1.3;" +
        "border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 20px -6px rgba(15,23,42,.45);" +
        "pointer-events:none;max-width:calc(100vw - 92px);box-sizing:border-box;overflow-wrap:anywhere;";

      function resetLauncher(errTitle) {
        loading = false;
        window.__hcAiAutoOpen = false;
        btn.disabled = false;
        btn.setAttribute("aria-busy", "false");
        btn.style.opacity = "1";
        btn.style.cursor = "pointer";
        btn.innerHTML = SPARK_SVG;
        if (errTitle) btn.title = errTitle;
        tip.hidden = true;
      }

      var CORE_AI_MODULES = ["config", "storage", "markdown", "session", "network"];

      function preloadCoreAiModules() {
        if (!document.head) return;
        var existing = {};
        document.head.querySelectorAll('link[rel="preload"]').forEach(function (el) {
          if (el.href) existing[el.href] = true;
        });
        CORE_AI_MODULES.forEach(function (name) {
          var modHref = siteUrl("shell/ai/" + name + ".js");
          if (existing[modHref]) return;
          var link = document.createElement("link");
          link.rel = "preload";
          link.as = "script";
          link.href = modHref;
          document.head.appendChild(link);
          existing[modHref] = true;
        });
      }

      function triggerLoad() {
        if (window.__hcAiWidget || loading) return;
        loading = true;
        window.__hcAiAutoOpen = true;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        btn.style.opacity = ".86";
        btn.style.cursor = "wait";
        btn.innerHTML = SPIN_SVG;
        btn.title = "正在加载 CTF 助教…";
        tip.textContent = btn.title;
        btn.setAttribute("aria-label", btn.title);
        tip.hidden = false;
        try { preloadCoreAiModules(); } catch (e) { /* Optional browser hint. */ }
        var s = document.createElement("script");
        s.async = true;
        s.src = siteUrl("shell/ai-widget.js");
        // 覆盖入口脚本和依赖模块；超时后只由用户重试，迟到的入口不能重复挂载。
        var deadline = window.setTimeout && window.setTimeout(function () {
          s.onAiInitError(false, "CTF 助教加载超时，点击重试");
        }, 15000);
        s.onAiReady = function () {
          if (deadline != null) window.clearTimeout(deadline);
          loading = false;
          document.removeEventListener("keydown", onAiKey);
        };
        s.onAiInitError = function (partialMount, message) {
          if (!loading || s.hcAiExpired) return;
          if (deadline != null) window.clearTimeout(deadline);
          s.hcAiExpired = true;
          window.__hcAiWidget = false;
          if (partialMount) {
            btn.removeEventListener("click", triggerLoad);
            document.removeEventListener("keydown", onAiKey);
            btn.addEventListener("click", function () { window.location.reload(); });
          }
          resetLauncher(message || (partialMount ? "CTF 助教初始化失败，点击刷新页面" : "CTF 助教加载失败，点击重试"));
          btn.setAttribute("aria-label", btn.title);
          tip.textContent = btn.title;
          tip.hidden = false;
        };
        s.onerror = function () {
          s.onAiInitError(false);
        };
        document.body.appendChild(s);
      }

      btn.addEventListener("click", triggerLoad);
      function onAiKey(e) {
        if (window.__hcAiWidget) {
          if (!btn.isConnected) document.removeEventListener("keydown", onAiKey);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === "/") {
          e.preventDefault();
          triggerLoad();
        }
      }
      document.addEventListener("keydown", onAiKey);
      document.body.appendChild(tip);
      document.body.appendChild(btn);
      try {
        var sp = new URLSearchParams(window.location.search || "");
        var orCode = sp.get("code");
        if (orCode) {
          if (window.opener && window.opener !== window) {
            window.opener.postMessage({ type: "hc-ai-or-code", code: orCode }, window.location.origin);
            sp.delete("code");
            var cleanQs = sp.toString();
            window.history.replaceState({}, "", window.location.pathname + (cleanQs ? "?" + cleanQs : "") + (window.location.hash || ""));
            window.close();
            return;
          }
          if (sessionStorage.getItem("hc-ai-or-pkce-v1")) {
            triggerLoad();
          }
        }
      } catch (e) {}
    } catch (err) {
      if (window.console && console.warn) console.warn("[Shell] AI 入口初始化跳过:", err);
    }
  }

  window.Shell = {
    /* 完整外壳：侧边栏 + 项目动态（首页 / 独立页用） */
    mount(opts) {
      opts = opts || {};
      /* 先同步挂载侧栏骨架（图标 sprite 随后补齐），消除页面切换时的侧栏闪烁 */
      const frag = document.createElement("template");
      frag.innerHTML = buildSidebar(opts.active || "");
      document.body.prepend(frag.content);
      wireTheme();
      wireRail();
      wireNavScroll();
      wireMobile();
      wireFeed("#feedToggle");
      var st = document.getElementById("searchToggle");
      if (st && window.ShellSearch) st.onclick = function () { window.ShellSearch.open(); };
      injectIcons();
      mountAiLauncher();
      // loadFeedbackWidget(); // 暂时隐藏反馈小喇叭，保留恢复入口。
      document.body.classList.add("shell-mounted");
    },
    /* 仅项目动态面板：挂到页面里已有的按钮上（mkdocs 文档页头部用） */
    mountFeed(toggleSel) {
      injectIcons().then(() => {
        if (!document.getElementById("feedPanel")) {
          const frag = document.createElement("template");
          frag.innerHTML = FEED_PANEL_HTML;
          document.body.appendChild(frag.content);
        }
        wireFeed(toggleSel || "#feedToggle");
      });
    }
  };
})();
