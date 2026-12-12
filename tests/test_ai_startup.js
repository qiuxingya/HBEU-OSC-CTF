const assert = require("node:assert/strict");
const vm = require("node:vm");
const read = name => require("fs").readFileSync(require("path").join(__dirname, "../docs/shell", name), "utf8");
const shell = read("shell.js");
const widget = read("ai-widget.js");
const tick = () => new Promise(resolve => setImmediate(resolve));

async function test(failMount) {
  const body = [], head = [];
  const element = tag => ({
    tag, style: {}, isConnected: true,
    addEventListener(key, fn) { this[key] = fn; },
    removeEventListener(key) { delete this[key]; },
    setAttribute() {}
  });
  const document = {
    ...element("document"), createElement: element,
    getElementById: id => body.find(el => el.id === id),
    body: { appendChild: el => body.push(el) },
    head: { appendChild: el => head.push(el), querySelectorAll: () => head.filter(el => el.tag === "link") }
  };
  let mounted = 0, refreshed = 0, loadNotes, extractOutline, extractPage;
  const window = { location: { reload() { refreshed++; } } };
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
  const scripts = () => body.filter(el => el.tag === "script");
  assert.equal(scripts().length, 0);
  btn.click();
  btn.click();
  assert.equal(scripts().length, 1);
  scripts()[0].onerror();
  assert.equal(btn.disabled, false);
  btn.click();
  const run = () => {
    document.currentScript = scripts().at(-1);
    const mount = "      mockMount(ensureNoteExportModule, extractPageOutlineForNote, extractPageContext);";
    vm.runInContext(widget.replace("      mount();", mount), ctx);
  };
  run();
  document.keydown({ key: "a" });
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
Promise.all([test(false), test(true)]).then(() => console.log("AI_STARTUP_TESTS_OK"));
