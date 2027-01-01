// Checks the class setting from the pilot link (?class=5), board decision 1 Jan 2027.
// Run from the eduvision folder:  node tools/test_class.js
// Prompt, endpoint (fake Anthropic, no Neon, no R2) and app (real script from
// public/index.html with a fake page). Without a class nothing may change.
const path = require("path"), fs = require("fs"), vm = require("vm"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");
delete process.env.PROMPT_VERSION;
const { buildPromptV38, normalizeStudentClass } = require("./prompt_v38.js");

// ── endpoint, with fakes ─────────────────────────────────────────────────────
const QUIZ = { question: "q?", options: ["A", "B", "C"], answer_index: 1 };
const GOOD = { concept: "leaf", display_name: "Leaf", description: "d", confidence: 0.9, subject: "Biology", has_educational_content: true, quiz_question: QUIZ };
let prompts = [];
class FakeAnthropic {
  constructor() {
    this.messages = { create: async (params) => {
      prompts.push(params.messages[0].content.find((c) => c.type === "text").text);
      return { model: "fake", usage: {}, content: [{ type: "text", text: JSON.stringify(GOOD) }] };
    } };
  }
}
function fake(id, exports) { const m = new Module(id); m.exports = exports; m.loaded = true; require.cache[id] = m; }
const fromApi = Module.createRequire(path.join(API, "analyze.js"));
fake(fromApi.resolve("@anthropic-ai/sdk"), FakeAnthropic);
fake(fromApi.resolve("./_lib/db.js"), { getSql: () => null });
fake(fromApi.resolve("./_lib/storage.js"), { putScanImage: async () => false });
const analyze = require(path.join(API, "analyze.js"));
const EN = 'Return "display_name", "description" and all quiz fields in English.';

const realLog = [console.log, console.warn, console.error];
async function scan(body) {
  prompts = [];
  console.log = console.warn = console.error = () => {};
  let status;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json() { return this; } };
  try { await analyze({ method: "POST", headers: {}, body: { imageBase64: "AAAA", lang: "en", scan_id: "scan-1", ...body } }, res); }
  finally { [console.log, console.warn, console.error] = realLog; }
  assert.equal(status, 200);
  assert.equal(prompts.length, 1);
  return prompts[0];
}

// ── app, with a fake page ────────────────────────────────────────────────────
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
async function openApp(search, stored = {}) {
  const store = { cx_gam_per_student: "1", ...stored }, els = {}, ready = [], app = { store, sent: [], url: null };
  const element = () => {
    const classes = new Set();
    return { style: {}, value: "", textContent: "", innerHTML: "", disabled: false, src: "",
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
      addEventListener() {}, removeAttribute() {}, appendChild() {}, focus() {}, pause() {}, load() {}, scrollIntoView() {}, play: async () => {} };
  };
  const document = { getElementById: (id) => (els[id] = els[id] || element()), querySelector: element, querySelectorAll: () => [], createElement: element, addEventListener() {}, hidden: false, documentElement: element(), body: element() };
  const window = { addEventListener: (ev, fn) => { if (ev === "DOMContentLoaded") ready.push(fn); } };
  const ctx = vm.createContext({
    window, document, URLSearchParams, AbortController, console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { search, pathname: "/", hash: "", origin: "http://x" },
    history: { replaceState: (a, b, url) => { app.url = url; } },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
    setTimeout: () => 0, clearTimeout() {}, setInterval() {}, clearInterval() {},
    fetch: async (url, o) => {
      if (url === "/api/analyze") app.sent.push(JSON.parse(o.body));
      if (url === "/api/student-code") return { ok: true, status: 200, json: async () => ({ valid: true }) };
      return { ok: true, status: 200, json: async () => ({ has_educational_content: false, confidence: 0, videos: [] }) };
    },
  });
  vm.runInContext(script, ctx);
  ready.forEach((fn) => fn());
  await settle();
  app.run = (code) => vm.runInContext(code, ctx);
  app.scan = async () => { app.run("analyzeFrame('AAAA', {method:'frame', width:896, height:504, ms:1})"); await settle(); return app.sent[app.sent.length - 1]; };
  return app;
}

// ── tests ────────────────────────────────────────────────────────────────────
const tests = {
  "prompt: no class or a bad class gives exactly today's v3.8 prompt": async () => {
    for (const [lang, li] of [["en", EN], ["hi", "HI"], ["bn", "BN"]]) {
      const today = buildPromptV38(lang, li);
      assert.ok(!/STUDENT'S CLASS/.test(today));
      for (const bad of [undefined, null, "", " ", "0", 0, "13", 13, "-1", "5a", "abc", "5.5", 5.5, "05", {}, []]) assert.equal(buildPromptV38(lang, li, bad), today, "class " + JSON.stringify(bad));
    }
  },
  "prompt: class 5 adds one paragraph at the end, rest unchanged": async () => {
    for (const [lang, li] of [["en", EN], ["hi", "HI"], ["bn", "BN"]]) {
      const today = buildPromptV38(lang, li), p = buildPromptV38(lang, li, "5");
      assert.ok(p.startsWith(today + "\n\nSTUDENT'S CLASS: this student is in Class 5."));
      assert.equal(p.match(/STUDENT'S CLASS/g).length, 1);
      assert.match(p.slice(today.length), /Class 5-8, read Class 5\.$/);
      assert.equal(buildPromptV38(lang, li, 5), p); assert.equal(buildPromptV38(lang, li, " 5 "), p);
    }
  },
  "prompt: the class paragraph names the class and keeps the concept": async () => {
    const extra = buildPromptV38("en", EN, "7").slice(buildPromptV38("en", EN).length);
    assert.match(extra, /this student is in Class 7\./); assert.match(extra, /say Class 5-8, read Class 7\.$/);
    assert.match(extra, /does not change "concept"/); assert.match(extra, /"description", "related_topics" and the quiz to Class 7/);
  },
  "prompt: classes 1-12 accepted, nothing else": async () => {
    for (let n = 1; n <= 12; n++) { assert.equal(normalizeStudentClass(String(n)), n); assert.equal(normalizeStudentClass(n), n); }
    for (const bad of [undefined, null, "", "0", "13", "05", "5a", "V", 5.5, true]) assert.equal(normalizeStudentClass(bad), null);
  },
  "endpoint: student_class reaches the v3.8 prompt": async () => {
    const p = await scan({ student_class: "7" });
    assert.equal(p, buildPromptV38("en", EN, "7")); assert.match(p, /this student is in Class 7\./);
  },
  "endpoint: no class sends exactly today's prompt": async () => {
    assert.equal(await scan({}), buildPromptV38("en", EN));
    assert.equal(await scan({ student_class: "99" }), buildPromptV38("en", EN));
  },
  "endpoint: PROMPT_VERSION fallback ignores the class": async () => {
    process.env.PROMPT_VERSION = "v3";
    try { assert.ok(!/STUDENT'S CLASS/.test(await scan({ student_class: "5" }))); } finally { delete process.env.PROMPT_VERSION; }
  },
  "app: ?pilot=1&shared=1&class=5 stores the class, cleans the address, sends it": async () => {
    const a = await openApp("?pilot=1&shared=1&class=5");
    assert.equal(a.store.cx_class, "5"); assert.equal(a.store.cx_shared, "1"); assert.equal(a.store.cx_pilot, "1");
    assert.equal(a.url, "/");
    assert.equal((await a.scan()).student_class, "5");
  },
  "app: class is remembered on the next visit and after Next student": async () => {
    const a = await openApp("", { cx_class: "6", cx_pilot: "1", cx_student: "AGS-001" });
    assert.equal((await a.scan()).student_class, "6");
    a.run("nextStudent()"); assert.equal(a.store.cx_class, "6"); assert.equal(a.store.cx_student, undefined);
    assert.equal((await a.scan()).student_class, "6");
  },
  "app: no class in the link: nothing stored, nothing sent": async () => {
    const a = await openApp("?pilot=1&shared=1");
    assert.equal(a.store.cx_class, undefined);
    const body = await a.scan(); assert.ok(!("student_class" in body)); assert.equal(body.imageBase64, "AAAA");
  },
  "app: ?class=0 removes it; a bad class is ignored": async () => {
    let a = await openApp("?class=0", { cx_class: "5" }); assert.equal(a.store.cx_class, undefined); assert.equal(a.url, "/");
    a = await openApp("?class=13", { cx_class: "5" }); assert.equal(a.store.cx_class, "5");
    a = await openApp("?class=abc"); assert.equal(a.store.cx_class, undefined);
    a = await openApp("?class=8&lang=bn"); assert.equal(a.store.cx_class, "8"); assert.equal(a.url, "/?lang=bn");
  },
  "app: class works without a student code or pilot mark": async () => {
    const a = await openApp("?class=7");
    assert.equal(a.store.cx_pilot, undefined);
    const body = await a.scan(); assert.equal(body.student_class, "7"); assert.ok(!("student_code" in body));
  },
};
(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); realLog[0]("PASS  " + name); }
    catch (e) { failed++; realLog[0]("FAIL  " + name + "\n" + e.stack); }
  }
  realLog[0](`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);
  process.exit(failed ? 1 : 0);
})();
