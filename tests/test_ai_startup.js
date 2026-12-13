const assert = require("node:assert/strict");
const { test } = require("node:test");
const vm = require("node:vm");
const read = name => require("fs").readFileSync(require("path").join(__dirname, "../docs/shell", name), "utf8");
const shell = read("shell.js");
const widget = read("ai-widget.js");
const tick = () => new Promise(resolve => setImmediate(resolve));

async function checkStartup({ failMount = false, timeout = false } = {}) {
  const body = [], head = [];
  const element = tag => ({
    tag, style: {}, isConnected: true,
    addEventListener(key, fn) { this[key] = fn; },
    removeEventListener(key) { delete this[key]; },
    setAttribute(key, value) { this[key] = value; }
  });
  const document = {
    ...element("document"), createElement: element,
    getElementById: id => body.find(el => el.id === id),
    body: { appendChild: el => body.push(el) },
    head: { appendChild: el => head.push(el), querySelectorAll: () => head.filter(el => el.tag === "link") }
  };
  let mounted = 0, refreshed = 0, loadNotes, extractOutline, extractPage;
  const timers = new Map();
  let timerId = 0;
  const window = {
    location: { reload() { refreshed++; } },
    setTimeout(fn, delay) {
      const id = timerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  };
  const ctx = vm.createContext({
    window, document, URL, URLSearchParams, siteUrl: p => "https://example.test/" + p,
    mockMount(ensureNotes, getOutline, getPage) {
      if (failMount) throw Error("mount");
      loadNotes = ensureNotes;
      extractOutline = getOutline;
      extractPage = getPage;
      mounted++;
    }
  });
  vm.runInContext(shell.slice(shell.indexOf("function mountAiLauncher"), shell.indexOf("window.Shell =")) + "mountAiLauncher()", ctx);
  const btn = document.getElementById("hc-ai-launcher");
  const tip = document.getElementById("hc-ai-launcher-tip");
  const scripts = () => body.filter(el => el.tag === "script");
  const run = (script = scripts().at(-1)) => {
    document.currentScript = script;
    const mount = "      mockMount(ensureNoteExportModule, extractPageOutlineForNote, extractPageContext);";
    vm.runInContext(widget.replace("      mount();", mount), ctx);
  };
  const modules = () => head.filter(el => el.tag === "script");
  const finish = async (name, fail = false) => {
    const script = modules().findLast(el => el.src.endsWith("/" + name + ".js"));
    assert(script, name + " script not requested");
    if (fail) script.onerror();
    else {
      vm.runInContext(read("ai/" + name + ".js"), ctx);
      script.onload();
    }
    await tick();
  };

  assert.equal(scripts().length, 0);
  btn.click();
  btn.click();
  assert.equal(scripts().length, 1);
  if (timeout) {
    // 模拟浏览器触发一次性定时器，不实际等待网络或 15 秒。
    function expire() {
      assert.equal(btn["aria-busy"], "true");
      assert.equal(timers.size, 1);
      const [[id, timer]] = timers;
      assert.equal(timer.delay, 15000);
      timers.delete(id);
      timer.fn();
      assert.equal(btn.disabled, false);
      assert.equal(btn["aria-busy"], "false");
      assert.equal(tip.hidden, false);
      assert.match(tip.textContent, /超时/);
      assert.equal(window.__hcAiWidget, false);
    }

    // 入口脚本在第一次超时后才到达，不能启动模块下载或清掉新请求的计时器。
    const staleEntry = scripts()[0];
    expire();
    btn.click();
    run(staleEntry);
    staleEntry.onerror();
    assert.equal(modules().length, 0);
    assert.equal(btn.disabled, true);
    assert.equal(timers.size, 1);

    // 第二次卡在最后一个依赖。旧依赖在第三次启动后到达，只能挂载一次。
    run();
    for (const name of ["config", "network", "markdown", "storage"]) await finish(name);
    const staleSession = modules().at(-1);
    assert.match(staleSession.src, /\/session\.js$/);
    expire();
    btn.click();
    run();
    await tick();
    assert.notEqual(modules().at(-1), staleSession);
    vm.runInContext(read("ai/session.js"), ctx);
    staleSession.onload();
    await tick();
    assert.equal(mounted, 0);
    assert.equal(timers.size, 1);
    assert.equal(window.__hcAiWidget, true);
    await finish("session");
    assert.equal(mounted, 1);
    assert.equal(timers.size, 0);
    return;
  }

  scripts()[0].onerror();
  assert.equal(btn.disabled, false);
  assert.equal(timers.size, 0);
  btn.click();
  run();
  document.keydown({ key: "a" });

  // 下载并行，注册依赖时 config 必须先于其他模块，storage 必须先于 session。
  assert.equal(head.filter(el => el.tag === "link").length, 5);
  assert.equal(modules().length, 1);
  await finish("config");
  assert.equal(modules().length, 4);
  await finish("network");
  await finish("markdown");
  await finish("storage", true);
  assert.equal(btn.disabled, false);
  assert.equal(window.__hcAiWidget, false);
  document.keydown({ ctrlKey: true, key: "/", preventDefault() {} });
  assert.equal(scripts().length, 3);
  run();
  await tick();
  assert.equal(head.filter(el => el.tag === "link").length, 5);
  assert.equal(modules().length, 5);
  await finish("storage");
  assert.equal(modules().length, 6);
  await finish("session");
  assert.equal(timers.size, 0);
  assert.equal(window.__hcAiWidget, !failMount);
  assert.equal(mounted, failMount ? 0 : 1);
  if (failMount) {
    btn.click();
    assert.equal(refreshed, 1);
  } else {
    const article = {
      querySelectorAll: () => [],
      cloneNode() { return this; },
      textContent: "a".repeat(2400) + " target-word " + "b".repeat(500)
    };
    document.querySelector = sel => sel === "main" ? article : null;
    assert.match(extractOutline(100).overview, /^a{100}\n/);
    assert.match(extractPage("target-word").matchedSnippet, /target-word/);

    const first = assert.rejects(loadNotes(), /note-export/);
    await finish("note-export", true);
    await first;
    const retry = loadNotes();
    assert.equal(modules().length, 8);
    await finish("note-export");
    assert.equal(typeof (await retry).buildNotePrintHtml, "function");
  }
}
test("依赖加载失败可重试，笔记模块按需加载", () => checkStartup());
test("挂载失败后保留刷新入口", () => checkStartup({ failMount: true }));
test("入口和依赖加载 15 秒超时可重试，迟到的旧脚本不能重复挂载", () => checkStartup({ timeout: true }));
