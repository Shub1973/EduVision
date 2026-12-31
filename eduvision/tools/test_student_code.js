// Checks that wrong student codes are refused, by the endpoint and in the app (Tracker #30).
// Run from the eduvision folder:  node tools/test_student_code.js
// The app part runs the real script from public/index.html with a fake page and server.
const path = require("path"), fs = require("fs"), vm = require("vm"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");

// ── endpoint, with a fake Neon ───────────────────────────────────────────────
const STUDENTS = { "TEST-001": true, "AGS-002": false };   // code → active
let db;
async function sql(strings, ...values) {
  if (db === "down") throw new Error("neon down");
  assert.match(strings.join("?"), /FROM pilot_students WHERE student_code = \? AND active/);
  return STUDENTS[values[0]] ? [{}] : [];
}
const dbId = require.resolve(path.join(API, "_lib", "db.js"));
const m = new Module(dbId); m.exports = { getSql: () => (db === "none" ? null : sql) }; m.loaded = true; require.cache[dbId] = m;
const endpoint = require(path.join(API, "student-code.js"));
async function ask(body, method = "POST") {
  const real = [console.warn, console.error];
  console.warn = console.error = () => {};
  let status, reply;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(b) { reply = b; return this; } };
  try { await endpoint({ method, body }, res); } finally { [console.warn, console.error] = real; }
  return { status, body: reply };
}

// ── app, with a fake page ────────────────────────────────────────────────────
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
async function openApp(search, stored = {}, opts = {}) {
  const store = { ...stored }, els = {}, ready = [], app = { store, asked: [], hold: null, offline: false, ...opts };
  const element = () => {
    const classes = new Set();
    return { style: {}, value: "", textContent: "", innerHTML: "", disabled: false, src: "",
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
      addEventListener() {}, removeAttribute() {}, appendChild() {}, focus() {}, pause() {}, load() {}, scrollIntoView() {}, play: async () => {} };
  };
  const document = { getElementById: (id) => (els[id] = els[id] || element()), querySelector: element, querySelectorAll: () => [], createElement: element, addEventListener() {}, hidden: false, documentElement: element(), body: element() };
  const window = { addEventListener: (ev, fn) => { if (ev === "DOMContentLoaded") ready.push(fn); } };
  const ctx = vm.createContext({
    window, document, console, URLSearchParams, AbortController,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { search, pathname: "/", hash: "", origin: "http://x" },
    history: { replaceState: (a, b, url) => { app.url = url; } },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
    setTimeout: () => 0, clearTimeout() {}, setInterval() {}, clearInterval() {},
    fetch: async (url, o) => {
      if (url.startsWith("/api/youtube")) return { ok: true, status: 200, json: async () => ({ videos: app.videos }) };
      assert.equal(url, "/api/student-code");
      const body = JSON.parse(o.body);
      app.asked.push(body.code);
      if (app.hold) await app.hold;
      if (app.offline) throw new Error("offline");
      const r = await ask(body);
      return { ok: r.status === 200, status: r.status, json: async () => r.body };
    },
  });
  vm.runInContext(script, ctx);
  ready.forEach((fn) => fn());
  await settle();
  app.el = document.getElementById;
  app.run = (code) => vm.runInContext(code, ctx);
  app.type = async (code) => { app.el("code-input").value = code; app.run("saveCodeDialog()"); await settle(); };
  app.dialogOpen = () => app.el("code-overlay").classList.contains("show");
  app.error = () => (app.el("code-error").style.display === "block" ? app.el("code-error").textContent : "");
  return app;
}
const PILOT = { cx_pilot: "1", cx_gam_per_student: "1" };

const tests = {
  "endpoint: only active codes are valid": async () => {
    db = "up";
    assert.deepEqual(await ask({ code: "TEST-001" }), { status: 200, body: { valid: true } });
    assert.equal((await ask({ code: " test-001 " })).body.valid, true);
    for (const code of ["TEXT-001", "AGS-002", "x!", "", undefined]) assert.deepEqual(await ask({ code }), { status: 200, body: { valid: false } });
    assert.equal((await ask(undefined)).body.valid, false);
    assert.equal((await ask({}, "GET")).status, 405);
  },
  "endpoint: 503 when the code cannot be checked": async () => {
    for (db of ["down", "none"]) assert.equal((await ask({ code: "TEST-001" })).status, 503);
    db = "up";
  },
  "typed code, correct: saved, dialog closes": async () => {
    const a = await openApp("?pilot=1"); assert.ok(a.dialogOpen());
    await a.type("test-001"); assert.equal(a.store.cx_student, "TEST-001"); assert.ok(!a.dialogOpen());
  },
  "24 Dec case, TEXT-001 typed: refused in en, hi and bn, then corrected": async () => {
    for (const [lang, text] of [["en", /wrong/], ["hi", /गलत/], ["bn", /ভুল/]]) {
      const a = await openApp("?pilot=1", { cx_lang: lang });
      await a.type("TEXT-001");
      assert.equal(a.store.cx_student, undefined); assert.ok(a.dialogOpen()); assert.match(a.error(), text);
      await a.type("TEST-001"); assert.equal(a.store.cx_student, "TEST-001");
    }
  },
  "inactive code: refused": async () => { const a = await openApp("?pilot=1"); await a.type("AGS-002"); assert.equal(a.store.cx_student, undefined); },
  "QR code, correct: saved, removed from the address": async () => {
    const a = await openApp("?code=TEST-001"); assert.equal(a.store.cx_student, "TEST-001"); assert.equal(a.store.cx_pilot, "1"); assert.ok(!a.dialogOpen()); assert.equal(a.url, "/");
  },
  "QR code, wrong: not saved, previous child's code not used": async () => {
    const a = await openApp("?code=TEXT-001", { ...PILOT, cx_student: "TEST-001" });
    assert.equal(a.store.cx_student, undefined); assert.ok(a.dialogOpen()); assert.match(a.error(), /wrong/); assert.equal(a.el("code-input").value, "TEXT-001");
  },
  "offline: nothing saved, a different message, retry works": async () => {
    const a = await openApp("?code=TEST-001", {}, { offline: true });
    assert.equal(a.store.cx_student, undefined); assert.match(a.error(), /internet/);
    a.offline = false; a.run("saveCodeDialog()"); await settle(); assert.equal(a.store.cx_student, "TEST-001");
  },
  "offline with the same QR code again: saved code is kept": async () => {
    const a = await openApp("?code=TEST-001", { ...PILOT, cx_student: "TEST-001" }, { offline: true }); assert.equal(a.store.cx_student, "TEST-001");
  },
  "a wrong code saved before this change is dropped when entered again": async () => {
    const a = await openApp("", { ...PILOT, cx_student: "TEXT-001" }); a.run("openCodeDialog()"); await a.type("TEXT-001");
    assert.equal(a.store.cx_student, undefined);
  },
  "Save tapped twice: one check": async () => {
    const a = await openApp("?pilot=1"); a.el("code-input").value = "TEST-001"; a.run("saveCodeDialog(); saveCodeDialog()"); await settle(); assert.equal(a.asked.length, 1);
  },
  "Skip during the check: a late answer saves nothing": async () => {
    const a = await openApp("?pilot=1"); let release; a.hold = new Promise((r) => { release = r; });
    await a.type("TEST-001"); assert.equal(a.el("code-save").disabled, true);
    a.run("closeCodeDialog()"); release(); await settle();
    assert.equal(a.store.cx_student, undefined); assert.ok(!a.dialogOpen());
    a.hold = null; a.run("openCodeDialog()"); await a.type("TEST-001"); assert.equal(a.store.cx_student, "TEST-001");
  },
  "#29 Next student: code cleared, asked again, each child's XP kept": async () => {
    const a = await openApp("", { ...PILOT, cx_student: "TEST-001", "cx_xp__TEST-001": "70" });
    a.run("nextStudent()"); assert.equal(a.store.cx_student, undefined); assert.ok(a.dialogOpen());
    await a.type("TEXT-001"); assert.equal(a.store.cx_student, undefined);
    await a.type("TEST-001"); assert.equal(a.run("gamLoad().xp"), 70);
  },
  "#29 time-out: only on shared devices": async () => {
    for (const shared of [true, false]) {
      const a = await openApp(shared ? "?shared=1" : "", { ...PILOT, cx_student: "TEST-001" });
      a.run("lastActivity = Date.now() - INACTIVITY_TIMEOUT_MS; checkInactivity()");
      assert.equal(a.store.cx_student, shared ? undefined : "TEST-001");
    }
  },
  "#29 time-out on page load, shared device": async () => {
    const a = await openApp("", { ...PILOT, cx_shared: "1", cx_student: "TEST-001", cx_last_active: "1000" });
    assert.equal(a.store.cx_student, undefined); assert.ok(a.dialogOpen());
  },
  "not a pilot phone: no dialog, no check": async () => { const a = await openApp(""); assert.ok(!a.dialogOpen()); assert.equal(a.asked.length, 0); },
  "no suitable video: video hidden, description and quiz stay; back with the next one": async () => {
    const a = await openApp("");
    const scan = (videos) => { a.videos = videos; a.run(`lastConcept="boat"; showResult({concept:"boat",description:"A boat floats.",confidence:0.9,quiz_question:{question:"q",options:["a","b","c"],answer_index:0}})`); return settle(); };
    await scan([]);
    assert.equal(a.el("video-section").style.display, "none"); assert.equal(a.el("concept-desc").textContent, "A boat floats.");
    assert.equal(a.el("quiz-trigger-wrap").style.display, "block"); assert.equal(a.el("lang-indicator").textContent, "No videos found");
    await scan([{ id: "abc", title: "Boat" }]);
    assert.equal(a.el("video-section").style.display, ""); assert.match(a.el("yt-iframe").src, /abc/);
  },
};
(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { db = "up"; await run(); console.log("PASS  " + name); }
    catch (e) { failed++; console.log("FAIL  " + name + "\n" + e.stack); }
  }
  console.log(`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);
  process.exit(failed ? 1 : 0);
})();
