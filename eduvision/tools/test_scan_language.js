// Checks what a Hindi or Bengali scan shows in its own language (1 Jan 2027 combined test):
//   - topic tags: related_topics_local on screen, English related_topics kept for the search;
//   - the video label says when the video playing is in English.
// Run from the eduvision folder:  node tools/test_scan_language.js
// Prompt, endpoint (fake Anthropic, no Neon, no R2) and app (real script from
// public/index.html with a fake page). English scans must not change.
const path = require("path"), fs = require("fs"), vm = require("vm"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");
delete process.env.PROMPT_VERSION;
const { buildPromptV38 } = require("./prompt_v38.js");

// ── endpoint, with fakes ─────────────────────────────────────────────────────
const QUIZ = { question: "q?", options: ["A", "B", "C"], answer_index: 1 };
let reply, prompts = [];
class FakeAnthropic {
  constructor() {
    this.messages = { create: async (params) => {
      prompts.push(params.messages[0].content.find((c) => c.type === "text").text);
      return { model: "fake", usage: {}, content: [{ type: "text", text: JSON.stringify(reply) }] };
    } };
  }
}
function fake(id, exports) { const m = new Module(id); m.exports = exports; m.loaded = true; require.cache[id] = m; }
const fromApi = Module.createRequire(path.join(API, "analyze.js"));
fake(fromApi.resolve("@anthropic-ai/sdk"), FakeAnthropic);
fake(fromApi.resolve("./_lib/db.js"), { getSql: () => null });
fake(fromApi.resolve("./_lib/storage.js"), { putScanImage: async () => false });
const analyze = require(path.join(API, "analyze.js"));

async function scan(lang, aiReply) {
  prompts = []; reply = aiReply;
  const real = [console.log, console.warn, console.error];
  console.log = console.warn = console.error = () => {};
  let status, body;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  try { await analyze({ method: "POST", headers: {}, body: { imageBase64: "AAAA", lang, scan_id: "scan-1" } }, res); }
  finally { [console.log, console.warn, console.error] = real; }
  return { status, body, prompt: prompts[0] };
}

// ── app, with a fake page ────────────────────────────────────────────────────
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
async function openApp(lang, opts = {}) {
  const store = { cx_gam_per_student: "1", cx_lang: lang }, els = {}, ready = [], app = { store, searches: [], videos: [], dikshaVideos: [], ...opts };
  const element = () => {
    const classes = new Set(), children = [];
    const el = { style: {}, value: "", textContent: "", className: "", disabled: false, src: "", children,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
      addEventListener() {}, removeAttribute() {}, appendChild: (c) => children.push(c), focus() {}, pause() {}, load() {}, scrollIntoView() {}, play: async () => {} };
    Object.defineProperty(el, "innerHTML", { get: () => "", set: () => { children.length = 0; } });
    return el;
  };
  const document = { getElementById: (id) => (els[id] = els[id] || element()), querySelector: element, querySelectorAll: () => [], createElement: element, addEventListener() {}, hidden: false, documentElement: element(), body: element() };
  const window = { addEventListener: (ev, fn) => { if (ev === "DOMContentLoaded") ready.push(fn); } };
  const ctx = vm.createContext({
    window, document, URLSearchParams, AbortController, console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { search: "", pathname: "/", hash: "", origin: "http://x" }, history: { replaceState() {} },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
    setTimeout: () => 0, clearTimeout() {}, setInterval() {}, clearInterval() {},
    fetch: async (url) => {
      app.searches.push(url);
      if (url.startsWith("/api/diksha")) return { ok: true, status: 200, json: async () => ({ videos: app.dikshaVideos }) };
      if (url.startsWith("/api/youtube")) return { ok: true, status: 200, json: async () => ({ videos: app.videos }) };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  vm.runInContext(script, ctx);
  ready.forEach((fn) => fn());
  await settle();
  app.el = document.getElementById;
  app.run = (code) => vm.runInContext(code, ctx);
  app.show = async (data) => { app.run(`showResult(${JSON.stringify({ concept: "boat", display_name: "x", description: "d", confidence: 0.9, quiz_question: QUIZ, ...data })})`); await settle(); };
  app.tags = () => app.el("topics-row").children.map((c) => c.textContent);
  app.label = () => app.el("lang-indicator").textContent;
  app.t = (key) => app.run(`_t(${JSON.stringify(key)})`);
  return app;
}
const TOPICS = { related_topics: ["boat", "canal", "rivers"] };

// ── tests ────────────────────────────────────────────────────────────────────
const tests = {
  "prompt: hi and bn ask for related_topics_local; related_topics stays English": async () => {
    for (const lang of ["hi", "bn"]) {
      const p = buildPromptV38(lang, "LI");
      assert.ok(p.includes('"related_topics":["a","b","c"],"related_topics_local":["a","b","c"],'));
      assert.ok(p.includes("- related_topics: exactly 3, one or two English words each\n- related_topics_local: the same 3 topics in the same order, translated into the requested language and script"));
      assert.ok(p.includes("related_topics [], related_topics_local [],"));
      assert.equal(p.match(/related_topics_local/g).length, 3);
    }
  },
  "prompt: English unchanged, no related_topics_local": async () => {
    const p = buildPromptV38("en", "LI");
    assert.ok(!/related_topics_local/.test(p));
    assert.ok(p.includes('"related_topics":["a","b","c"],"has_educational_content"'));
  },
  "prompt: the class paragraph still comes last": async () => {
    const p = buildPromptV38("bn", "LI", "5");
    assert.ok(p.startsWith(buildPromptV38("bn", "LI") + "\n\nSTUDENT'S CLASS: this student is in Class 5."));
  },
  "endpoint: both topic lists reach the app, English one untouched": async () => {
    const r = await scan("hi", { concept: "boat", display_name: "नाव", description: "d", confidence: 0.9, subject: "Geography", has_educational_content: true,
      related_topics: ["boat", "canal", "rivers"], related_topics_local: ["नाव", "नहर", "नदियाँ"], quiz_question: QUIZ });
    assert.equal(r.status, 200); assert.match(r.prompt, /related_topics_local/);
    assert.deepEqual(r.body.related_topics, ["boat", "canal", "rivers"]); assert.deepEqual(r.body.related_topics_local, ["नाव", "नहर", "नदियाँ"]);
    const e = await scan("en", { concept: "boat", display_name: "Boat", description: "d", confidence: 0.9, subject: "Geography", has_educational_content: true, related_topics: ["boat", "canal", "rivers"], quiz_question: QUIZ });
    assert.ok(!/related_topics_local/.test(e.prompt));
  },
  "app: hi and bn show the translated tags; the video search still uses the English concept": async () => {
    let a = await openApp("hi");
    await a.show({ ...TOPICS, related_topics_local: ["नाव", "नहर", "नदियाँ"] });
    assert.deepEqual(a.tags(), ["नाव", "नहर", "नदियाँ"]);
    assert.match(a.searches.find((u) => u.startsWith("/api/youtube")), /concept=boat&/);
    a = await openApp("bn");
    await a.show({ ...TOPICS, related_topics_local: ["নৌকা", "খাল", "নদী"] });
    assert.deepEqual(a.tags(), ["নৌকা", "খাল", "নদী"]);
  },
  "app: English scans show related_topics as before": async () => {
    const a = await openApp("en");
    await a.show({ ...TOPICS, related_topics_local: ["नाव", "नहर", "नदियाँ"] });
    assert.deepEqual(a.tags(), ["boat", "canal", "rivers"]);
  },
  "app: no usable translation: the English tags, as before": async () => {
    for (const local of [undefined, null, [], "नाव", ["नाव", ""], ["नाव", 3]]) {
      const a = await openApp("hi");
      await a.show({ ...TOPICS, related_topics_local: local });
      assert.deepEqual(a.tags(), ["boat", "canal", "rivers"], JSON.stringify(local));
    }
    const a = await openApp("bn"); await a.show({}); assert.deepEqual(a.tags(), []);
  },
  "app: English video on a Hindi scan says it is in English": async () => {
    const a = await openApp("hi", { videos: [{ id: "en1", title: "What is a narrowboat? | Geography class", lang: "en" }] });
    await a.show(TOPICS);
    assert.equal(a.label(), "यह वीडियो अंग्रेज़ी में है"); assert.equal(a.label(), a.t("langIndicatorEnglish"));
    assert.equal(a.el("lang-indicator").className, "en");
  },
  "app: Hindi video on a Hindi scan keeps the Hindi label": async () => {
    const a = await openApp("hi", { videos: [{ id: "hi1", title: "नाव क्या है | कक्षा 5", lang: "hi" }, { id: "en1", title: "Boat | Class 5", lang: "en" }] });
    await a.show(TOPICS);
    assert.equal(a.label(), "हिंदी वीडियो चल रहे हैं"); assert.equal(a.el("lang-indicator").className, "hi");
    // The child taps the English one in the row below: the label follows.
    a.run(`playVideoItem({ id: "en1", title: "Boat | Class 5", lang: "en" }, true)`);
    assert.equal(a.label(), "यह वीडियो अंग्रेज़ी में है");
    a.run(`playVideoItem({ id: "hi1", title: "नाव क्या है | कक्षा 5", lang: "hi" }, true)`);
    assert.equal(a.label(), "हिंदी वीडियो चल रहे हैं");
  },
  "app: Bengali scan: English YouTube video labelled, DIKSHA video not": async () => {
    let a = await openApp("bn", { videos: [{ id: "en1", title: "Boat | Class 5 Science", lang: "en" }] });
    await a.show(TOPICS);
    assert.equal(a.label(), "এই ভিডিওটি ইংরেজিতে");
    a = await openApp("bn", { dikshaVideos: [{ kind: "mp4", id: "d1", url: "https://x/y.mp4", title: "Boat lesson", source: "WB SCERT" }] });
    await a.show(TOPICS);
    assert.equal(a.label(), "বাংলা ভিডিও চলছে");
  },
  "app: without a language from the server, a title with no Hindi or Bengali letters counts as English": async () => {
    let a = await openApp("hi", { videos: [{ id: "x", title: "Alone on Britain's Busiest Locks" }] });
    await a.show(TOPICS); assert.equal(a.label(), "यह वीडियो अंग्रेज़ी में है");
    a = await openApp("hi", { videos: [{ id: "y", title: "नाव Boat" }] });
    await a.show(TOPICS); assert.equal(a.label(), "हिंदी वीडियो चल रहे हैं");
  },
  "app: English scans keep the English label": async () => {
    const a = await openApp("en", { videos: [{ id: "en1", title: "Boat | Class 5", lang: "en" }] });
    await a.show(TOPICS); assert.equal(a.label(), "ENGLISH VIDEOS"); assert.equal(a.el("lang-indicator").className, "en");
  },
};
(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); console.log("PASS  " + name); }
    catch (e) { failed++; console.log("FAIL  " + name + "\n" + e.stack); }
  }
  console.log(`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);
  process.exit(failed ? 1 : 0);
})();
