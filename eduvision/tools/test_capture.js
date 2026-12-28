// Checks how a scan's picture is taken and logged (Tracker #31).
// Run from the eduvision folder:  node tools/test_capture.js
// Runs the real script from public/index.html with a fake page, camera and server.
const path = require("path"), fs = require("fs"), vm = require("vm"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");

// ── endpoint, with a fake Neon ───────────────────────────────────────────────
let updates, dbError;
async function sql(strings, ...values) { if (dbError) throw dbError; updates.push({ text: strings.join("?"), values }); return []; }
function fake(id, exports) { const m = new Module(id); m.exports = exports; m.loaded = true; require.cache[id] = m; }
fake(require.resolve(path.join(API, "_lib", "db.js")), { getSql: () => sql });
fake(require.resolve(path.join(API, "_lib", "storage.js")), { putScanImage: async () => false });
const endpoint = require(path.join(API, "capture.js"));
async function post(body, method = "POST") {
  updates = [];
  const real = [console.warn, console.error]; console.warn = console.error = () => {};
  let status;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json() { return this; } };
  try { await endpoint({ method, body }, res); } finally { [console.warn, console.error] = real; }
  return status;
}

// ── app, with a fake page and camera ─────────────────────────────────────────
const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
// photo: [w, h], an Error, "never", or undefined = browser has no ImageCapture
async function openApp({ photo, video = [1280, 720], facing = "environment", analyzeOk = true } = {}) {
  const els = {}, ready = [], timers = [], app = { draws: [], posts: [], photos: 0, closed: 0, flips: 0, photo, analyzeOk };
  const ctx2d = { translate() {}, scale: (x) => { if (x === -1) app.flips++; }, drawImage: (img, ...n) => app.draws.push({ img, size: n.slice(2, 4), out: n.slice(6), smoothing: ctx2d.imageSmoothingQuality }) };
  const element = () => ({ style: {}, value: "", textContent: "", innerHTML: "", src: "",
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    addEventListener() {}, removeAttribute() {}, appendChild() {}, focus() {}, pause() {}, load() {}, scrollIntoView() {}, play: async () => {},
    getContext: () => ctx2d, toDataURL: (type, q) => { app.jpeg = [type, q]; return "data:image/jpeg;base64,AAAA"; } });
  const document = { getElementById: (id) => (els[id] = els[id] || element()), querySelector: element, querySelectorAll: () => [], createElement: element, addEventListener() {}, hidden: false, documentElement: element() };
  const bitmap = (w, h) => ({ width: w, height: h, close: () => { app.closed++; } });
  class ImageCapture { takePhoto() {
    app.photos++;
    if (app.photo === "never") return new Promise((r) => { app.finishPhoto = () => r([4000, 3000]); });
    return app.photo instanceof Error ? Promise.reject(app.photo) : Promise.resolve(app.photo);
  } }
  const track = { stop() {} };
  const sandbox = {
    window: { addEventListener: (ev, fn) => { if (ev === "DOMContentLoaded") ready.push(fn); } }, document, URLSearchParams, AbortController,
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: "", pathname: "/", hash: "", origin: "http://x" }, history: { replaceState() {} },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }) } },
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = () => {}; }, setInterval() {}, clearInterval() {},
    createImageBitmap: async ([w, h]) => bitmap(w, h),
    fetch: async (url, o) => {
      app.posts.push({ url, body: o && JSON.parse(o.body) });
      if (url === "/api/capture" && app.captureLogFails) throw new Error("offline");
      return { ok: url !== "/api/analyze" || app.analyzeOk, status: app.analyzeOk ? 200 : 500, json: async () => ({ has_educational_content: false, confidence: 0 }) };
    },
  };
  if (photo !== undefined) sandbox.ImageCapture = ImageCapture;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(script, ctx);
  ready.forEach((fn) => fn());
  await settle();
  app.run = (code) => vm.runInContext(code, ctx);
  app.vid = document.getElementById("video-feed");
  [app.vid.videoWidth, app.vid.videoHeight] = video;
  app.run(`facingMode = ${JSON.stringify(facing)}`);
  app.tap = async () => { app.run("captureNow()"); await settle(); };
  app.runTimeout = async (ms) => { timers.filter((t) => t.ms === ms).forEach((t) => t.fn()); await settle(); };
  app.sent = (url) => app.posts.filter((p) => p.url === url).map((p) => p.body);
  return app;
}
const GOOD = { scan_id: "scan-0001", method: "photo", width: 4000, height: 3000, ms: 850 };

const tests = {
  "endpoint: saves method, size and delay on the scan": async () => {
    assert.equal(await post(GOOD), 200); assert.match(updates[0].text, /UPDATE scans/); assert.deepEqual(updates[0].values, ["photo", 4000, 3000, 850, "scan-0001"]);
  },
  "endpoint: bad input refused": async () => {
    for (const bad of [{ scan_id: "x" }, { method: "other" }, { width: 0 }, { height: "3000" }, { ms: -1 }]) assert.equal(await post({ ...GOOD, ...bad }), 400);
    assert.equal(await post(undefined), 400); assert.equal(await post(GOOD, "GET"), 405); assert.equal(updates.length, 0);
  },
  "endpoint: columns not added yet is harmless, Neon down is 500": async () => {
    dbError = Object.assign(new Error("x"), { code: "42703" }); assert.equal(await post(GOOD), 200);
    dbError = new Error("neon down"); assert.equal(await post(GOOD), 500); dbError = null;
  },
  "photo supported: photo used, scaled to 896, high quality, JPEG 0.85": async () => {
    const a = await openApp({ photo: [4000, 3000] }); await a.tap();
    assert.deepEqual(a.draws[0].size, [4000, 3000]); assert.deepEqual(a.draws[0].out, [896, 672]); assert.equal(a.draws[0].smoothing, "high");
    assert.deepEqual(a.jpeg, ["image/jpeg", 0.85]); assert.equal(a.closed, 1);
  },
  "16:9 and portrait keep their shape": async () => {
    let a = await openApp({ photo: [4000, 2250] }); await a.tap(); assert.deepEqual(a.draws[0].out, [896, 504]);
    a = await openApp({ photo: [3000, 4000] }); await a.tap(); assert.deepEqual(a.draws[0].out, [672, 896]);
  },
  "photo logged after the scan, with the same scan_id": async () => {
    const a = await openApp({ photo: [4000, 3000] }); await a.tap();
    assert.deepEqual(a.posts.map((p) => p.url), ["/api/analyze", "/api/capture"]);
    const [scan] = a.sent("/api/analyze"), [log] = a.sent("/api/capture");
    assert.equal(log.scan_id, scan.scan_id); assert.deepEqual([log.method, log.width, log.height], ["photo", 4000, 3000]); assert.ok(Number.isInteger(log.ms));
  },
  "not supported: video frame, as before": async () => {
    const a = await openApp(); await a.tap();
    assert.equal(a.draws[0].img, a.vid); assert.deepEqual(a.draws[0].out, [896, 504]);
    const [log] = a.sent("/api/capture"); assert.deepEqual([log.method, log.width, log.height], ["frame", 1280, 720]);
  },
  "photo fails: video frame": async () => {
    const a = await openApp({ photo: new Error("no") }); await a.tap();
    assert.equal(a.draws[0].img, a.vid); assert.equal(a.sent("/api/capture")[0].method, "frame_fallback"); assert.equal(a.sent("/api/analyze").length, 1);
  },
  "photo too slow: video frame after 3 s, late photo ignored": async () => {
    const a = await openApp({ photo: "never" }); await a.tap(); assert.equal(a.draws.length, 0);
    await a.runTimeout(3000); assert.equal(a.draws[0].img, a.vid); assert.equal(a.sent("/api/capture")[0].method, "frame_fallback");
    a.finishPhoto(); await settle(); assert.equal(a.draws.length, 1); assert.equal(a.sent("/api/analyze").length, 1);
  },
  "front camera mirrored, rear not, for photo and frame": async () => {
    for (const photo of [[4000, 3000], undefined]) for (const [facing, flips] of [["user", 1], ["environment", 0]]) {
      const a = await openApp({ photo, facing }); await a.tap(); assert.equal(a.flips, flips);
    }
  },
  "second tap and camera switch ignored while the photo is taken": async () => {
    const a = await openApp({ photo: "never" }); await a.tap(); await a.tap(); a.run("switchCamera()"); await settle();
    assert.equal(a.photos, 1); assert.equal(a.run("facingMode"), "environment");
  },
  "camera lost while the photo is taken: no scan, app usable again": async () => {
    const a = await openApp({ photo: new Error("ended") }); a.run("captureNow()"); a.vid.videoWidth = 0; await settle();
    assert.equal(a.sent("/api/analyze").length, 0); assert.equal(a.run("analyzing"), false);
  },
  "scan fails: nothing logged; log fails: scan unaffected": async () => {
    let a = await openApp({ photo: [4000, 3000], analyzeOk: false }); await a.tap(); assert.equal(a.sent("/api/capture").length, 0); assert.equal(a.run("analyzing"), false);
    a = await openApp({ photo: [4000, 3000] }); a.captureLogFails = true; await a.tap(); assert.equal(a.run("lastConcept"), "__not_recognized__");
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
