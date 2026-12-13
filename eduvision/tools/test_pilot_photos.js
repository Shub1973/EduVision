// Checks that a scan photo is saved only for an active pilot student.
// Run from the eduvision folder:  node tools/test_pilot_photos.js
// Everything outside is faked: no Anthropic call, no Neon, no R2.
const path = require("path"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");
delete process.env.PROMPT_VERSION;

// ── fakes ────────────────────────────────────────────────────────────────────
const STUDENTS = { "AGS-001": true, "AGS-002": false };   // code → active
let uploads, rows, lookups, mode, aiReply;
const QUIZ = { question: "q?", options: ["A", "B", "C"], answer_index: 1 };
const GOOD = { concept: "lever", display_name: "Lever", description: "d", confidence: 0.9, subject: "Physics", has_educational_content: true, quiz_question: QUIZ };
const NONE = { concept: "none", confidence: 0.1, has_educational_content: false, quiz_question: null };

async function sql(strings, ...values) {
  const text = strings.join("?");
  if (/^\s*SELECT 1 FROM pilot_students/.test(text)) {
    lookups++;
    if (mode.lookupFails) throw new Error("lookup failed");
    return STUDENTS[values[0]] ? [{ "?column?": 1 }] : [];
  }
  if (mode.neonDown) throw new Error("neon down");
  if (/INSERT INTO scans/.test(text)) {
    const columns = text.match(/INSERT INTO scans \(([\s\S]*?)\)/)[1].split(",").map((c) => c.trim());
    rows.push({ id: values[columns.indexOf("id")], image_key: values[columns.indexOf("image_key")] });
    return [];
  }
  throw new Error("unexpected SQL: " + text);
}
class FakeAnthropic {
  constructor() {
    this.messages = { create: async () => {
      if (aiReply instanceof Error) throw aiReply;
      return { model: "fake", usage: {}, content: [{ type: "text", text: JSON.stringify(aiReply) }] };
    } };
  }
}
function fake(id, exports) { const m = new Module(id); m.exports = exports; m.loaded = true; require.cache[id] = m; }
const fromApi = Module.createRequire(path.join(API, "analyze.js"));
fake(fromApi.resolve("@anthropic-ai/sdk"), FakeAnthropic);
fake(fromApi.resolve("./_lib/db.js"), { getSql: () => (mode.noDatabase ? null : sql) });
fake(fromApi.resolve("./_lib/storage.js"), { putScanImage: async (key) => {
  uploads.push(key);
  if (mode.r2Fails) throw new Error("r2 down");
  return !mode.r2KeysMissing;
} });
const analyze = require(path.join(API, "analyze.js"));
const { logScan } = require(path.join(API, "_lib", "scanLogger.js"));

const realLog = console.log;
let logs = [];
async function scan(student_code, opts = {}) {
  uploads = []; rows = []; lookups = 0; logs = []; mode = opts; aiReply = opts.ai || GOOD;
  console.log = console.warn = console.error = (...a) => logs.push(a.join(" "));
  let status, body;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  await analyze({ method: "POST", headers: {}, body: { imageBase64: "AAAA", lang: "en", scan_id: "scan-1", student_code } }, res);
  await new Promise((r) => setImmediate(r));
  return { status, body };
}
const photoSaved = () => { assert.equal(uploads.length, 1); assert.match(uploads[0], /^scans\/\d{4}-\d\d-\d\d\/scan-1\.jpg$/); };
const scanWorked = (r) => { assert.equal(r.status, 200); assert.equal(r.body.concept, "lever"); assert.ok(r.body.quiz_question); };
const rowWithoutPhoto = () => { assert.equal(rows.length, 1); assert.equal(rows[0].image_key, null); };

// ── tests ────────────────────────────────────────────────────────────────────
const tests = {
  "active pilot student: photo saved once, key on the row": async () => { scanWorked(await scan("AGS-001")); photoSaved(); assert.equal(rows[0].image_key, uploads[0]); },
  "code typed in lower case with a space still counts": async () => { scanWorked(await scan("ags-001 ")); photoSaved(); },
  "no student code: no photo, no lookup, row saved": async () => { scanWorked(await scan(undefined)); assert.equal(uploads.length, 0); assert.equal(lookups, 0); rowWithoutPhoto(); },
  "badly formed code: no photo, row saved": async () => { scanWorked(await scan("x!")); assert.equal(uploads.length, 0); rowWithoutPhoto(); },
  "well-formed but unknown code: no photo, row saved": async () => { scanWorked(await scan("ABC-999")); assert.equal(lookups, 1); assert.equal(uploads.length, 0); rowWithoutPhoto(); },
  "inactive student: no photo, row saved": async () => { scanWorked(await scan("AGS-002")); assert.equal(uploads.length, 0); rowWithoutPhoto(); },
  "lookup fails: no photo, logged, row saved": async () => { scanWorked(await scan("AGS-001", { lookupFails: true })); assert.equal(uploads.length, 0); rowWithoutPhoto(); assert.match(logs.join("\n"), /PILOT_LOOKUP_FAILED/); },
  "Neon completely down: no photo, scan works": async () => { scanWorked(await scan("AGS-001", { lookupFails: true, neonDown: true })); assert.equal(uploads.length, 0); },
  "DATABASE_URL not set: no photo, scan works": async () => { scanWorked(await scan("AGS-001", { noDatabase: true })); assert.equal(uploads.length, 0); },
  "R2 upload fails: scan works, row has no key": async () => { scanWorked(await scan("AGS-001", { r2Fails: true })); rowWithoutPhoto(); assert.match(logs.join("\n"), /SCAN_IMAGE_UPLOAD_FAILED/); },
  "R2 keys missing: scan works, row has no key": async () => { scanWorked(await scan("AGS-001", { r2KeysMissing: true })); rowWithoutPhoto(); },
  "nothing recognised: photo only for the pilot student": async () => { await scan("AGS-001", { ai: NONE }); photoSaved(); await scan(undefined, { ai: NONE }); assert.equal(uploads.length, 0); },
  "AI call fails without a pilot code: no photo": async () => { assert.equal((await scan(undefined, { ai: new Error("ai down") })).status, 500); assert.equal(uploads.length, 0); },
  "logScan never starts an upload itself": async () => { await scan(undefined); uploads = []; await logScan({ scanId: "scan-1", lang: "en", parsed: GOOD, imageUpload: null, studentCode: "AGS-001", imageBase64: "AAAA", mediaType: "image/jpeg" }); assert.equal(uploads.length, 0); },
};
(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); realLog("PASS  " + name); }
    catch (e) { failed++; realLog("FAIL  " + name + "\n" + e.stack + "\n" + logs.join("\n")); }
  }
  realLog(`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);
  process.exit(failed ? 1 : 0);
})();
