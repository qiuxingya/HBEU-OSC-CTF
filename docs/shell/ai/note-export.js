/* ============================================================
   HBEU-OSC-CTF AI 助教 — 学习笔记导出模块（点击导出时按需懒加载）
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./markdown.js"), require("./session.js"));
  } else {
    root.__hcAiModules = root.__hcAiModules || {};
    root.__hcAiModules.noteExport = factory(root.__hcAiModules.markdown, root.__hcAiModules.session);
  }
})(typeof window !== "undefined" ? window : globalThis, function (mdMod, sessionMod) {
  "use strict";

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
            it.text = it.label + "\n" + sessionMod.compactMessageContent(it.raw, 2500);
          }
        } else if (!isEdge && it.raw.length > 950) {
          it.text = it.label + "\n" + sessionMod.compactMessageContent(it.raw, 950);
        }
      }
    }

    if (totalChars(items) > budget && items.length > 8) {
      for (var q = 2; q < items.length - 6 && totalChars(items) > budget; q++) {
        if (items[q].role !== "user" && items[q].raw.length > 420) {
          items[q].text = items[q].label + "\n" + sessionMod.compactMessageContent(items[q].raw, 420);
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
      if (dBody.length > 900) dBody = sessionMod.compactMessageContent(dBody, 900);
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
      mdMod.esc(pageTitle || "HBEU-OSC-CTF") +
      '</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:"Inter","PingFang SC","Microsoft YaHei",sans-serif;background:#f8fafc;color:#0f172a;}' +
      '.box{text-align:center;padding:28px 34px;border:1px solid #e2e8f0;border-radius:16px;background:#fff;box-shadow:0 16px 40px -20px rgba(15,23,42,.25);}' +
      '.spin{width:28px;height:28px;margin:0 auto 12px;border:3px solid #dbeafe;border-top-color:#2563eb;border-radius:50%;animation:sp .8s linear infinite;}' +
      '@keyframes sp{to{transform:rotate(360deg);}}p{margin:6px 0 0;font-size:13px;color:#64748b;}</style></head>' +
      '<body><div class="box"><div class="spin"></div><strong>正在读取全部互动教学上下文并提炼笔记…</strong>' +
      '<p>生成完成后将展示排版预览，确认后点击「导出 / 打印 PDF」保存</p></div></body></html>';
  }

  function buildNotePrintHtml(opts) {
    var md = String((opts && opts.markdown) || "").trim();
    var bodyHtml = mdMod.renderMarkdown(md, opts && opts.siteRoot);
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
      '<title>' + mdMod.esc(pageTitle) + ' · CTF 学习笔记</title>' +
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
        '<div class="note-meta"><span><strong>HBEU-OSC-CTF · CTF 实战学习笔记</strong> | 来源：' + mdMod.esc(pageTitle) + (pageUrl ? " (" + mdMod.esc(pageUrl) + ")" : "") + '</span>' +
        '<span>对话轮次：' + mdMod.esc(roundSummary) + ' · 生成时间：' + mdMod.esc(nowStr) + '</span></div>' +
        (notice ? '<div class="note-notice">' + mdMod.esc(notice) + '</div>' : "") +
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

  function openFallbackNoteModal() {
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

  return {
    buildFallbackNoteMarkdown: buildFallbackNoteMarkdown,
    buildNoteRequestMessages: buildNoteRequestMessages,
    buildNoteLoadingHtml: buildNoteLoadingHtml,
    buildNotePrintHtml: buildNotePrintHtml,
    openFallbackNoteModal: openFallbackNoteModal
  };
});
