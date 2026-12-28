// Checks that only videos that fit the scan are played, and what is logged (Tracker #30).
// Run from the eduvision folder:  node tools/test_video_filter.js
// Everything outside is faked: no YouTube call, no Neon.
const path = require("path"), assert = require("assert"), Module = require("module");
const API = path.join(__dirname, "..", "api");
process.env.YOUTUBE_API_KEY = "fake";

let updates, searches, results, oldSchema;
async function sql(strings, ...values) {
  const text = strings.join("?");
  if (oldSchema && /youtube_video_id/.test(text)) { const e = new Error('column "youtube_video_id" does not exist'); e.code = "42703"; throw e; }
  updates.push({ text, values });
  return [];
}
function fake(id, exports) { const m = new Module(id); m.exports = exports; m.loaded = true; require.cache[id] = m; }
fake(require.resolve(path.join(API, "_lib", "db.js")), { getSql: () => sql });
fake(require.resolve(path.join(API, "_lib", "storage.js")), { putScanImage: async () => false });
global.fetch = async (url) => {
  searches.push(new URL(url).searchParams);
  if (results instanceof Error) throw results;
  return { ok: true, json: async () => ({ items: results }) };
};
const { filterVideos } = require(path.join(API, "_lib", "videoFilter.js"));
const youtube = require(path.join(API, "youtube.js"));

const v = (title, description = "", id = "id-" + title) => ({ id: { videoId: id }, snippet: { title, description, channelTitle: "c", thumbnails: {} } });
const titles = (list, about) => filterVideos(list.map((x) => (typeof x === "string" ? v(x) : x)), about).map((x) => x.snippet.title);
const keeps = (title, about) => assert.deepEqual(titles([title], about), [title]);
const drops = (title, about) => /* title, or a whole video from v() */ assert.deepEqual(titles([title], about), []);
const BOAT = { topic: "নৌকা", concept: "boat", subject: "Geography" };
const BOAT_HI = { topic: "नाव", concept: "boat", subject: "Geography" };

async function call(query, items, opts = {}) {
  updates = []; searches = []; results = items; oldSchema = !!opts.oldSchema;
  const real = [console.warn, console.error];
  console.warn = console.error = () => {};
  let status, body;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  try { await youtube({ method: "GET", query: { scan_id: "scan-0001", ...query } }, res); }
  finally { [console.warn, console.error] = real; }
  return { status, body };
}
// youtube_hit, then video ID and title, as sent to Neon
const logged = () => { assert.equal(updates.length, 1); return updates[0].values.slice(0, 3); };

const tests = {
  "24 Dec case: 'boats and streams' coaching is rejected in all three languages": () => {
    for (const t of ["Boats and Streams | Short Tricks", "Boat &amp; Stream in Bengali", "নৌকা ও স্রোত | নৌকার অঙ্ক", "নৌকা ও স্রোতের সহজ নিয়ম"]) drops(t, BOAT);
    for (const t of ["नाव और धारा", "नाव एवं धारा के सवाल", "Boat and Stream हिंदी में"]) drops(t, BOAT_HI);
  },
  "maths words in the title are rejected": () => {
    for (const t of ["Boat math class", "Boat Maths", "নৌকা গণিত", "নৌকার অঙ্ক", "নৌকার অংক"]) drops(t, BOAT);
    drops("नाव गणित", BOAT_HI);
  },
  "exam-coaching words in the title are rejected": () => {
    for (const t of ["Boat for SSC CGL", "নৌকা WBCS", "Boat #WBCS", "Boat competitive exams", "নৌকা প্রতিযোগিতামূলক পরীক্ষা"]) drops(t, BOAT);
    drops("नाव प्रतियोगी परीक्षा", BOAT_HI);
  },
  "videos about the concept are kept, with common word endings": () => {
    for (const t of ["নৌকা কীভাবে ভাসে", "নৌকার গঠন", "How boats float", "Types of Boat"]) keeps(t, BOAT);
    for (const t of ["नाव कैसे तैरती है", "नावें और जहाज"]) keeps(t, BOAT_HI);
    keeps("पहिये का आविष्कार", { topic: "पहिया", concept: "wheel" });
    keeps("সালোকসংশ্লেষণ প্রক্রিয়া", { topic: "সালোকসংশ্লেষ", concept: "photosynthesis" });
  },
  "videos about something else are rejected": () => { drops("Rivers of India", BOAT); drops("ভারতের নদী", BOAT); },
  "look-alike words do not count": () => {
    drops("Carbon cycle", { topic: "car", concept: "car" });
    drops("Clever fox story", { topic: "Lever", concept: "lever" });
    keeps("নৌকা অঙ্কন", BOAT);   // drawing, not অঙ্ক (sums)
  },
  "two-word concepts need both words": () => {
    const about = { topic: "Water cycle", concept: "water cycle" };
    keeps("The Water Cycle for kids", about); drops("How to save water", about); drops("Motor cycle repair", about);
    keeps("Earth worm anatomy", { topic: "Earthworm", concept: "earthworm" });
  },
  "28 Dec phone test: the two off-topic boat videos are rejected": () => {
    drops("১৫৭৫ সাল: মাত্র কয়েকশো নৌকা দিয়ে ঈসা খাঁ কীভাবে মোগলদের থামিয়েছিলেন? | বারো ভুঁইয়ার অজানা নৌযুদ্ধ", BOAT);
    drops("Key Facts About the Niger River: Tragic Boat Incident, Geography, and Legacy", BOAT);
    drops("১৫৭৫ সাল: নৌকা দিয়ে মোগলদের থামানো", BOAT);   // the year alone is enough
  },
  "news, accident, war and history are rejected, in title or description": () => {
    for (const t of ["Boat accident today", "Boat news", "LIVE: boat race", "Boat race | Live", "🔴 Live boat race", "Breaking: boat sinks", "Boats of World War 2", "History of the boat", "In 1912 a boat sank",
      "নৌকা দুর্ঘটনার খবর", "নৌকার ইতিহাস", "নৌকা যুদ্ধের গল্প"]) drops(t, BOAT);
    for (const t of ["नाव दुर्घटना", "नाव समाचार", "नाव का इतिहास", "नाव युद्ध", "सन १८५७ की नाव", "१८५७ साल की नाव"]) drops(t, BOAT_HI);
    drops(v("Big boat", "Latest news from the river"), BOAT); drops(v("বড় নৌকা", "নৌকা দুর্ঘটনার খবর"), BOAT);
  },
  "everyday and science uses of those words are kept": () => {
    keeps("Where do fish live", { topic: "Fish", concept: "fish" });
    keeps("Breaking down photosynthesis", { topic: "Photosynthesis", concept: "photosynthesis" });
    keeps("Incident ray and reflected ray in a mirror", { topic: "Mirror", concept: "mirror" });
    keeps("Boat 2024 সালের সিলেবাস", BOAT); keeps("1500 kg boat", BOAT); keeps("Boat warning lights", BOAT);
  },
  "28 Dec phone test: dream-meaning and AI-video titles are rejected": () => {
    drops("স্বপ্নে নৌকায় উঠতে, চড়তে ও নামতে দেখা এবং জাহাজ দেখা, ব্যাখ্যা কি জানুন || To dream a boa…", BOAT);
    drops("Ai দিয়ে কিভাবে বাঘের ভিডিও বানাবেন। [সম্পূর্ণ প্রসেস] Ai Shorts@BackdropLOOP", { topic: "বাঘ", concept: "tiger", subject: "Biology" });
  },
  "dream, AI, how-to-make-video, Shorts and clickbait titles are rejected": () => {
    for (const t of ["Boat in a dream", "Dreams about boats", "স্বপ্নে নৌকা", "AI boat video", "Boat made with Ai", "নৌকার ভিডিও বানাবেন",
      "Boat #shorts", "Boat Shorts", "OMG boat!", "Boat prank"]) drops(t, BOAT);
    for (const t of ["सपने में नाव", "सपना नाव", "नाव का वीडियो कैसे बनाएं", "AI नाव"]) drops(t, BOAT_HI);
  },
  "lessons that only look like those words are kept": () => {
    keeps("Understanding the Computer Keyboard + Fun Quiz for Kids", { topic: "Computer keyboard", concept: "keyboard", subject: "Computer" });
    keeps("Boats and ships: short lesson", BOAT); keeps("Short circuit explained", { topic: "Short circuit", concept: "short circuit" });
    keeps("Dream catcher craft", { topic: "Dream catcher", concept: "dream catcher" });
  },
  "a history scan may show history videos": () => {
    for (const subject of ["History", "ইতিহাস", "इतिहास"]) keeps("১৫৭৫ সাল: নৌকা ও নৌযুদ্ধের ইতিহাস", { ...BOAT, subject });
    keeps("War memorial", { topic: "War memorial", concept: "war memorial", subject: "Civics" });
  },
  "query asks for a lesson in the child's language, without the subject": async () => {
    const q = async (query) => { await call(query, []); return searches[0].get("q"); };
    assert.equal(await q({ ...BOAT, lang: "bn" }), "নৌকা কী এবং কীভাবে কাজ করে সহজ ভাষায়");
    assert.equal(await q({ ...BOAT_HI, lang: "hi" }), "नाव क्या है और कैसे काम करता है आसान भाषा में");
    assert.equal(await q({ topic: "Lever (tool)", subject: "Physics", lang: "en" }), "what is Lever and how does it work for kids");
  },
  "a maths scan may show maths videos, but not exam coaching": () => {
    const about = { topic: "ভগ্নাংশ", concept: "fractions", subject: "Mathematics" };
    keeps("ভগ্নাংশ | গণিত", about); keeps("Fraction basics - Math", about); drops("Fractions for SSC", about);
    keeps("ভগ্নাংশের অঙ্ক", { ...about, subject: "গণিত" });
  },
  "description counts if clean, after title matches": () => {
    assert.deepEqual(titles([v("ভেসে থাকার বিজ্ঞান", "নৌকা কেন ভাসে"), v("Speed tricks", "boat sums, SSC and WBCS"), v("How a boat floats")], BOAT), ["How a boat floats", "ভেসে থাকার বিজ্ঞান"]);
  },
  "query has no coaching padding": async () => {
    for (const lang of ["bn", "hi"]) { await call({ topic: "q-" + lang, lang }, []); assert.doesNotMatch(searches[0].get("q"), /explanation|class/); }
  },
  "chosen video: returned first, ID and readable title saved": async () => {
    const r = await call({ ...BOAT, lang: "bn" }, [v("নৌকা ও স্রোত", "", "bad"), v("Boats &amp; ships", "", "good")]);
    assert.equal(r.status, 200); assert.deepEqual(r.body.videos.map((x) => x.id), ["good"]);
    assert.deepEqual(logged(), [true, "good", "Boats & ships"]);
  },
  "cached result: no second search, same video logged": async () => {
    const r = await call({ ...BOAT, lang: "bn" }, []);
    assert.equal(r.body.source, "cache"); assert.equal(searches.length, 0);
    assert.deepEqual(logged(), [true, "good", "Boats & ships"]);
  },
  "no suitable video: empty list, youtube_hit FALSE, not cached": async () => {
    const q = { topic: "नाव", concept: "boat", lang: "hi" };
    const r = await call(q, [v("नाव और धारा")]);
    assert.equal(r.status, 200); assert.deepEqual(r.body.videos, []); assert.deepEqual(logged(), [false, null, null]);
    const again = await call(q, [v("नाव कैसे बनती है", "", "ok")]);
    assert.equal(searches.length, 1); assert.equal(again.body.videos[0].id, "ok");
  },
  "YouTube finds nothing or fails: youtube_hit FALSE": async () => {
    assert.equal((await call({ topic: "x1" }, [])).status, 200); assert.equal(logged()[0], false);
    assert.equal((await call({ topic: "x2" }, new Error("quota"))).status, 500); assert.equal(logged()[0], false);
  },
  "new columns not added yet: youtube_hit is still saved": async () => {
    const r = await call({ topic: "lever" }, [v("Lever basics")], { oldSchema: true });
    assert.equal(r.status, 200); assert.equal(updates.length, 1); assert.equal(updates[0].values[0], true);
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
