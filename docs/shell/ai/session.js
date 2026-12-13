/* ============================================================
   HBEU-OSC-CTF AI 助教 — 会话与提示词上下文模块
   - 保持「直答助教」与「互动教学」双模式独立，避免教学上下文污染
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./config.js"), require("./storage.js"));
  } else {
    root.__hcAiModules = root.__hcAiModules || {};
    root.__hcAiModules.session = factory(root.__hcAiModules.config, root.__hcAiModules.storage);
  }
})(typeof window !== "undefined" ? window : globalThis, function (cfgMod, storageMod) {
  "use strict";

  function upsertSessionInStore(store, sessionId, messages) {
    var cur = store && Array.isArray(store.list) ? store : { activeId: null, list: [] };
    var msgs = Array.isArray(messages) ? messages.slice(-cfgMod.MAX_HISTORY) : [];
    if (!msgs.length) {
      return { store: { activeId: sessionId || null, list: cur.list.slice() }, activeId: sessionId || null };
    }
    var list = cur.list.slice();
    var targetId = sessionId || storageMod.genSessionId();
    var now = Date.now();
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === targetId) { idx = i; break; }
    }
    if (idx >= 0) {
      var prev = list[idx];
      var nextTitle = prev.customTitle
        ? prev.title
        : ((!prev.title || prev.title === "新对话") ? storageMod.deriveSessionTitle(msgs) : prev.title);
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
        title: storageMod.deriveSessionTitle(msgs),
        customTitle: false,
        updatedAt: now,
        messages: msgs
      });
    }
    list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (list.length > cfgMod.MAX_SAVED_SESSIONS) list = list.slice(0, cfgMod.MAX_SAVED_SESSIONS);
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

  function buildStableSystemPrompt(cfg, pageCtx) {
    var parts = [
      "你是 HBEU-OSC-CTF（湖北工程学院开放原子社团网络安全与 CTF 学习站）的 AI 学习助教。",
      "请全程使用简体中文回答，逻辑清晰、面向高校零基础或进阶 CTF 学习者，遵守合法合规与授权靶场原则。请使用规范的 Markdown（标题、有序/无序列表、表格、引用块、带语言标识的代码块）组织回答，结构清晰易读。"
    ];
    if (cfg && cfg.mode === "interactive") {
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
    if (cfg && cfg.tokenTier === "eco") {
      parts.push(
        "当前开启【省流模式】：请直奔核心结论与关键要点，省略寒暄铺垫；仅在需要实操时给精简代码或命令，不涉及命令时不要额外输出「无命令」类空段落。"
      );
    }
    if (cfg && cfg.usePageCtx && pageCtx && pageCtx.text) {
      parts.push(
        "【当前浏览页面】标题：" + pageCtx.title + "\n" +
        "正文概览：\n" + pageCtx.text + "\n" +
        "当学习者提到「这里」「这段」「上面」「为什么这样写」等指代时，优先依据本页概览与下方附带的当前语境作答。"
      );
    }
    return parts.join("\n\n");
  }

  function buildDynamicTurnContext(cfg, pageCtx, refs, skillCtx, selectionCtx, effectiveTier, siteRootHref) {
    var prof = cfgMod.getTierProfile(cfg, effectiveTier);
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
    if (cfg && cfg.usePageCtx && pageCtx) {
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
    if (cfg && cfg.useSkill && skillCtx && skillCtx.contextText) {
      parts.push(
        "【Hello CTF 技能树（helloctf-skill 已按考点路由加载）】以下为最匹配的攻防知识域与利用手法，请优先依据其考点清单与思路作答：\n" +
        skillCtx.contextText
      );
    }

    var jumpItems = [];
    var seenJump = {};
    var rootHref = String(siteRootHref || "");
    function pushJumpItem(title, loc, section, snippet) {
      var cleanLoc = String(loc || "").replace(/^\/+/, "");
      if (!cleanLoc) return;
      var dedupKey = cleanLoc.split("#")[0];
      if (seenJump[dedupKey]) return;
      seenJump[dedupKey] = true;
      jumpItems.push({ title: title, location: cleanLoc, section: section || "", snippet: snippet || "" });
    }
    if (cfg && cfg.useSiteRag && refs && refs.length) {
      refs.forEach(function (r) {
        pushJumpItem(r.title, r.location, r.section, r.snippet);
      });
    } else if (cfg && cfg.useSiteRag) {
      parts.push("本轮站内检索未提供可引用资料。可依据已有知识和其他已提供的上下文回答，不要声称检索命中或编造站内出处。");
    }
    if (cfg && cfg.useSkill && skillCtx && Array.isArray(skillCtx.skills)) {
      skillCtx.skills.forEach(function (s) {
        var rel = s.location || (rootHref && s.url && s.url.indexOf(rootHref) === 0 ? s.url.slice(rootHref.length) : "");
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
      // 不把 emoji 等字符的 UTF-16 代理对切成两半。
      text = text.slice(0, head).replace(/[\uD800-\uDBFF]$/, "") +
        "\n…（历史消息已精简）…\n" + text.slice(-tail).replace(/^[\uDC00-\uDFFF]/, "");
    }
    return text;
  }

  function compactHistoryForApi(historyWithoutCurrent, currentContent, dynamicCtx, cfg, effectiveTier) {
    var prof = cfgMod.getTierProfile(cfg, effectiveTier);
    var history = (historyWithoutCurrent || []).slice(-prof.historyLimit);
    var remaining = prof.historyChars;
    var msgs = [];
    var hasRecentPair = false;
    // 从最近的问答开始分配预算。仅裁剪发送副本，不改本地历史或本轮问题。
    while (history.length && remaining > 0) {
      var last = history.pop();
      var answer = last && last.role === "assistant" ? last : null;
      var question = answer ? history.pop() : last;
      if (!question || question.role !== "user") continue;
      var q = question.content || "";
      var a = answer && answer.content || "";
      if (hasRecentPair && prof.oldMsgMax > 0) {
        if (q.length > prof.oldMsgMax) q = compactMessageContent(q, prof.oldMsgMax);
        if (a.length > prof.oldMsgMax) a = compactMessageContent(a, prof.oldMsgMax);
      }
      if (q.length + a.length > remaining) {
        // 空间不足时不附带零碎的旧问答。超长单轮先保留短的一方，余量给另一方。
        if (remaining < (answer ? 512 : 256)) break;
        var qLimit = Math.max(Math.floor(remaining / 2), remaining - a.length);
        if (q.length > qLimit) q = compactMessageContent(q, qLimit);
        if (a.length > remaining - q.length) a = compactMessageContent(a, remaining - q.length);
      }
      if (answer) {
        msgs.unshift({ role: "assistant", content: a });
        hasRecentPair = true;
      }
      msgs.unshift({ role: "user", content: q });
      remaining -= q.length + a.length;
    }
    var userFinal = dynamicCtx ? (currentContent + "\n\n---\n" + dynamicCtx) : currentContent;
    msgs.push({ role: "user", content: userFinal });
    return msgs;
  }

  return {
    upsertSessionInStore: upsertSessionInStore,
    renameSessionInStore: renameSessionInStore,
    deleteSessionInStore: deleteSessionInStore,
    buildStableSystemPrompt: buildStableSystemPrompt,
    buildDynamicTurnContext: buildDynamicTurnContext,
    isShortFollowUp: isShortFollowUp,
    resolveEffectiveTier: resolveEffectiveTier,
    compactMessageContent: compactMessageContent,
    compactHistoryForApi: compactHistoryForApi
  };
});
