/* ============================================================
   HBEU-OSC-CTF AI 助教 — 安全 Markdown 渲染模块
   - 全量 HTML 转义 + 拦截外部追踪图片 + 拦截危险链接协议 + Think 解析
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./config.js"));
  } else {
    root.__hcAiModules = root.__hcAiModules || {};
    root.__hcAiModules.markdown = factory(root.__hcAiModules.config);
  }
})(typeof window !== "undefined" ? window : globalThis, function (cfgMod) {
  "use strict";

  var CODE_FOLD_LINES = (cfgMod && cfgMod.CODE_FOLD_LINES) || 18;

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function defaultSiteRoot() {
    try {
      if (typeof window !== "undefined" && window.location && window.location.href) {
        return new URL("./", window.location.href);
      }
    } catch (e) {}
    return new URL("http://127.0.0.1/");
  }

  function resolveMarkdownHref(rawHref, siteRoot) {
    var rootUrl = siteRoot || defaultSiteRoot();
    var href = String(rawHref || "").replace(/&amp;/g, "&").trim();
    if (!href) return null;
    if (/^(?:javascript|vbscript|data):/i.test(href)) return null;
    if (href.charAt(0) === "#") {
      return { href: href, internal: true };
    }
    if (/^https?:\/\//i.test(href)) {
      try {
        var u = new URL(href);
        if (u.origin === rootUrl.origin && u.pathname.indexOf(rootUrl.pathname) === 0) {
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
    return { href: new URL(cleaned, rootUrl).href, internal: true };
  }

  function renderInlineMarkdown(raw, siteRoot) {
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
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, rawHref) {
      var resolved = resolveMarkdownHref(rawHref, siteRoot);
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

  function renderMarkdown(md, siteRoot) {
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
        html.push("<p>" + paraLines.map(function (l) { return renderInlineMarkdown(l, siteRoot); }).join("<br>") + "</p>");
        paraLines = [];
      }
    }
    function flushQuote() {
      if (quoteLines.length) {
        html.push("<blockquote>" + quoteLines.map(function (l) { return renderInlineMarkdown(l, siteRoot); }).join("<br>") + "</blockquote>");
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
            return '<th style="text-align:' + aligns[colIdx] + '">' + renderInlineMarkdown(cell, siteRoot) + "</th>";
          }).join("") + "</tr></thead><tbody>";
        var r = i + 2;
        while (r < lines.length && lines[r].trim() && lines[r].indexOf("|") >= 0 && !/^\s*(?:```|~~~|#{1,4}\s|>)/.test(lines[r])) {
          var rowCells = splitTableCells(lines[r]);
          tbl += "<tr>" + headers.map(function (_, colIdx) {
            return '<td style="text-align:' + aligns[colIdx] + '">' + renderInlineMarkdown(rowCells[colIdx] || "", siteRoot) + "</td>";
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
        html.push("<h" + tagNum + ">" + renderInlineMarkdown(headM[2].trim(), siteRoot) + "</h" + tagNum + ">");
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
          html.push('<li class="hc-ai-task"><span class="hc-ai-task-box' + (checked ? " checked" : "") + '">' + (checked ? "✓" : "") + "</span><span>" + renderInlineMarkdown(taskM[2], siteRoot) + "</span></li>");
        } else {
          html.push("<li>" + renderInlineMarkdown(ulM[1], siteRoot) + "</li>");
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
        html.push("<li>" + renderInlineMarkdown(olM[1], siteRoot) + "</li>");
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

  function renderAssistantHtml(content, reasoning, opts, siteRoot) {
    var split = splitThinkTags(content, reasoning);
    var parts = [];
    if (split.reasoning) {
      var isThinking = Boolean((opts && opts.thinking) && !split.content);
      var openAttr = (opts && opts.forceOpen) || isThinking ? " open" : "";
      parts.push(
        '<details class="hc-ai-think"' + openAttr + ">" +
          "<summary>" + (isThinking ? "正在深度思考…" : "深度思考过程") + "</summary>" +
          '<div class="hc-ai-think-body">' + renderMarkdown(split.reasoning, siteRoot) + "</div>" +
        "</details>"
      );
    }
    if (split.content) {
      parts.push(renderMarkdown(split.content, siteRoot));
    } else if (!split.reasoning && !(opts && opts.streaming)) {
      parts.push("<p>（无返回内容）</p>");
    }
    return parts.join("");
  }

  return {
    esc: esc,
    resolveMarkdownHref: resolveMarkdownHref,
    renderInlineMarkdown: renderInlineMarkdown,
    splitTableCells: splitTableCells,
    isTableSepLine: isTableSepLine,
    renderCodeWrapHtml: renderCodeWrapHtml,
    renderMarkdown: renderMarkdown,
    splitThinkTags: splitThinkTags,
    renderAssistantHtml: renderAssistantHtml
  };
});
