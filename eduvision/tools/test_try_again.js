// Checks which scans show a result and which ask the child to try again (28 Dec 2026).
// Run from the eduvision folder:  node tools/test_try_again.js
// Taps Snap in the real script from public/index.html, with a fake page, camera and server.
const path = require("path"), fs = require("fs"), vm = require("vm"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const QUIZ = { question: "q", options: ["a", "b", "c"], answer_index: 0 };
const BOAT = { concept: "boat", display_name: "Boat", description: "A boat floats.", subject: "Physics", confidence: 0.8, has_educational_content: true, quiz_question: QUIZ };

async function openApp(stored = {}) {
  const store = { ...stored }, els = {}, ready = [], app = { store, calls: [] };
  const element = () => {
    const classes = new Set();
    return { style: {}, value: "", textContent: "", innerHTML: "", src: "", videoWidth: 1280, videoHeight: 720,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
      addEventListener() {}, removeAttribute() {}, appendChild() {}, focus() {}, pause() {}, load() {}, scrollIntoView() {}, play: async () => {},
      getContext: () => ({ translate() {}, scale() {}, drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,AAAA" };
  };
  const document = { getElementById: (id) => (els[id] = els[id] || element()), querySelector: element, querySelectorAll: () => [element(), element(), element()], createElement: element, addEventListener() {}, hidden: false, documentElement: element(), body: element() };
  const track = { stop() {} };
  const ctx = vm.createContext({
    window: { addEventListener: (ev, fn) => { if (ev === "DOMContentLoaded") ready.push(fn); } }, document, console, URLSearchParams, AbortController,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { search: "", pathname: "/", hash: "", origin: "http://x" }, history: { replaceState() {} },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }) } },
    setTimeout: () => 0, clearTimeout() {}, setInterval() {}, clearInterval() {},
    fetch: async (url, o) => {
      const p = url.split("?")[0];
      app.calls.push({ path: p, body: o && o.body && JSON.parse(o.body) });
      const reply = p === "/api/analyze" ? app.reply : p === "/api/youtube" ? { videos: [{ id: "abc", title: "Boat" }] } : { videos: [] };
      return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(reply)) };
    },
  });
  vm.runInContext(script, ctx);
  ready.forEach((fn) => fn());
  await settle();
  app.el = document.getElementById;
  app.run = (code) => vm.runInContext(code, ctx);
  app.scan = async (change) => { app.calls = []; app.reply = { ...BOAT, ...change }; app.run("captureNow()"); await settle(); };
  app.scanAgain = async () => { app.run("resumeCamera()"); await settle(); };
  app.count = (p) => app.calls.filter((c) => c.path === p).length;
  app.shown = (id) => app.el(id).style.display !== "none";
  return app;
}
function assertResult(a) {
  assert.equal(a.el("concept-name").textContent, "Boat"); assert.ok(a.shown("result-card")); assert.ok(a.shown("video-section")); assert.ok(a.shown("lang-indicator"));
  assert.equal(a.count("/api/youtube"), 1); assert.match(a.el("yt-iframe").src, /abc/);
}
function assertTryAgain(a, text = /try again/i) {
  assert.match(a.el("concept-name").textContent, text); assert.ok(a.shown("result-card")); assert.ok(!a.shown("video-section")); assert.ok(!a.shown("lang-indicator"));
  for (const id of ["concept-name", "concept-subject", "concept-desc", "toast"]) assert.doesNotMatch(a.el(id).textContent, /boat/i);   // no guess
  assert.equal(a.count("/api/youtube") + a.count("/api/diksha"), 0); assert.equal(a.el("yt-iframe").src, "");
  assert.equal(a.el("quiz-trigger-wrap").style.display, "none");
  a.run("triggerQuiz(); onVideoEnded()"); assert.equal(a.run("quizState.active"), false);
  assert.ok(a.el("cam-off-overlay").classList.contains("show"));   // this panel holds the Scan Again button
}

const tests = {
  "has_educational_content FALSE at 0.6 or more: result, video and quiz": async () => {
    for (const confidence of [0.6, 0.8]) {
      const a = await openApp(); await a.scan({ has_educational_content: false, confidence });
      assertResult(a); assert.equal(a.el("quiz-trigger-wrap").style.display, "block");
      a.run("triggerQuiz(); handleQuizAnswer(0)"); assert.ok(a.run("gamLoad().xp") > 0);
    }
  },
  "TRUE at 0.8: as before": async () => { const a = await openApp(); await a.scan({}); assertResult(a); assert.equal(a.el("quiz-trigger-wrap").style.display, "block"); },
  "recognised, but the server sent no quiz: result and video, no quiz button": async () => {
    const a = await openApp(); await a.scan({ has_educational_content: false, quiz_question: null }); assertResult(a); assert.equal(a.el("quiz-trigger-wrap").style.display, "none");
  },
  "28 Dec cases, boat 0.5 and lentil 0.35, and just below 0.6: try again, even if TRUE": async () => {
    for (const change of [{ confidence: 0.5, has_educational_content: false }, { concept: "lentil", confidence: 0.35 }, { confidence: 0.59 }]) { const a = await openApp(); await a.scan(change); assertTryAgain(a); }
  },
  "no concept: try again, whatever the confidence": async () => {
    for (const concept of ["none", "None", " NONE ", "", null, undefined]) { const a = await openApp(); await a.scan({ concept, confidence: 0.95 }); assertTryAgain(a); }
  },
  "confidence missing: try again": async () => { const a = await openApp(); await a.scan({ confidence: undefined }); assertTryAgain(a); },
  "message in English, Hindi and Bengali, naming the Scan Again button": async () => {
    for (const [lang, name, desc] of [["en", /try again/, /closer.*side/], ["hi", /फिर से कोशिश/, /पास.*बगल/], ["bn", /আবার চেষ্টা/, /কাছে.*পাশ/]]) {
      const a = await openApp({ cx_lang: lang }); await a.scan({ confidence: 0.5 }); assertTryAgain(a, name);
      const text = a.el("concept-desc").textContent;
      assert.match(text, desc); assert.ok(text.includes(a.run("_t('scanAgainBtn')").replace("🔍 ", ""))); assert.notEqual(a.el("toast").textContent, "toastTryAgain");
    }
  },
  "language changed while the message is up: message follows, no video search": async () => {
    const a = await openApp(); await a.scan({ confidence: 0.5 }); a.run("setLang('bn')"); await settle(); assertTryAgain(a, /আবার চেষ্টা/);
  },
  "no XP, streak or discovery for a try again": async () => {
    const a = await openApp(); const before = JSON.stringify(a.run("gamLoad()")); await a.scan({ confidence: 0.5 }); assert.equal(JSON.stringify(a.run("gamLoad()")), before);
  },
  "try again, then a good scan, then try again: nothing left over": async () => {
    const a = await openApp();
    await a.scan({ confidence: 0.5 }); assertTryAgain(a); await a.scanAgain();
    await a.scan({}); assertResult(a); await a.scanAgain();
    await a.scan({ confidence: 0.5 }); assertTryAgain(a);
  },
  "every scan is still sent once, with its scan id and student code": async () => {
    for (const change of [{}, { confidence: 0.5 }, { concept: "none" }]) {
      const a = await openApp({ cx_pilot: "1", cx_gam_per_student: "1", cx_student: "TEST-001" }); await a.scan(change);
      const sent = a.calls.filter((c) => c.path === "/api/analyze"); assert.equal(sent.length, 1); assert.ok(sent[0].body.scan_id); assert.equal(sent[0].body.student_code, "TEST-001");
    }
  },
  "#29 Next student from the message: card cleared, code asked": async () => {
    const a = await openApp({ cx_pilot: "1", cx_gam_per_student: "1", cx_student: "TEST-001" }); await a.scan({ confidence: 0.5 });
    a.run("nextStudent()"); await settle();
    assert.ok(!a.shown("result-card")); assert.ok(a.el("code-overlay").classList.contains("show")); assert.equal(a.store.cx_student, undefined);
  },
  "#29 time-out from the message, shared device": async () => {
    const a = await openApp({ cx_pilot: "1", cx_shared: "1", cx_gam_per_student: "1", cx_student: "TEST-001", cx_last_active: String(Date.now()) }); await a.scan({ confidence: 0.5 });
    a.run("lastActivity = Date.now() - INACTIVITY_TIMEOUT_MS; checkInactivity()"); await settle();
    assert.equal(a.store.cx_student, undefined); assert.ok(!a.shown("result-card"));
  },
  "the threshold is one constant": async () => {
    assert.equal(script.match(/const MIN_CONFIDENCE = 0\.6;/g).length, 1); assert.equal(script.match(/>= MIN_CONFIDENCE/g).length, 1); assert.doesNotMatch(script, /parsed\.confidence|parsed\.has_educational/);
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
