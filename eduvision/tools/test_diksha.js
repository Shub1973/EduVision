// Checks that DIKSHA videos are shown only when their title names the scan (Tracker #30, 31 Dec).
// Run from the eduvision folder:  node tools/test_diksha.js
// Everything outside is faked: no DIKSHA call, no Neon.
const path = require("path"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");

let logged, searches, content;
function fake(id, exports) { const m = new Module(id); m.exports = exports; m.loaded = true; require.cache[id] = m; }
fake(require.resolve(path.join(API, "_lib", "db.js")), { getSql: () => async (strings, ...values) => { logged.push(values); return []; } });
global.fetch = async (url, opts) => {
  searches.push(JSON.parse(opts.body).request.query);
  return { ok: true, json: async () => ({ result: { content } }) };
};
const diksha = require(path.join(API, "diksha.js"));

const item = (name, subject, id = name) => ({ identifier: id, name, subject: [subject], mimeType: "video/mp4", artifactUrl: "https://cdn/" + encodeURIComponent(id) + ".mp4", board: "State (West Bengal)" });
let n = 0;
async function call(query, items) {
  logged = []; searches = []; content = items;
  const real = [console.warn, console.error];
  console.warn = console.error = () => {};
  let status, body;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  // a different scan_id and topic suffix each time, so the 6 h cache never answers
  try { await diksha({ method: "GET", query: { lang: "bn", scan_id: "scan-" + ++n, ...query } }, res); }
  finally { [console.warn, console.error] = real; }
  return { status, titles: (body.videos || []).map((v) => v.title) };
}

const tests = {
  "31 Dec live check: a matching subject alone no longer lets a video through": async () => {
    let r = await call({ topic: "নৌকা", concept: "boat", subject: "Geography" }, [item("Somokalin Bharat- Sompoid o Unnoyon", "Geography")]);
    assert.equal(r.status, 404); assert.deepEqual(r.titles, []);
    r = await call({ topic: "ভগ্নাংশ", concept: "fractions", subject: "Mathematics" },
      [item("Walking the Number Line: Adding Integers", "Mathematics"), item("Understanding Factors in Mathematics Made Simple", "Mathematics")]);
    assert.equal(r.status, 404);
  },
  "a title that names the scan in Bengali or English is shown": async () => {
    let r = await call({ topic: "সালোকসংশ্লেষ", concept: "photosynthesis", subject: "Biology" }, [item("সালোকসংশ্লেষ প্রক্রিয়া", "Science"), item("Adolescence and Hormones", "Science")]);
    assert.equal(r.status, 200); assert.deepEqual(r.titles, ["সালোকসংশ্লেষ প্রক্রিয়া"]);
    r = await call({ topic: "চুম্বক", concept: "magnet", subject: "Physics" }, [item("Magnets and their properties", "Science")]);
    assert.deepEqual(r.titles, ["Magnets and their properties"]);
  },
  "look-alike words do not count": async () => {
    const r = await call({ topic: "উত্তোলক", concept: "lever", subject: "Physics" }, [item("The clever fox", "English")]);
    assert.equal(r.status, 404);
  },
  "diksha_hit is saved TRUE or FALSE": async () => {
    await call({ topic: "চুম্বক-x", concept: "magnet", subject: "Physics" }, [item("Magnet", "Science")]);
    assert.equal(logged.length, 1); assert.ok(logged[0].includes(true));
    await call({ topic: "নৌকা-y", concept: "boat", subject: "Geography" }, [item("Somokalin Bharat", "Geography")]);
    assert.equal(logged.length, 1); assert.ok(logged[0].includes(false));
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
