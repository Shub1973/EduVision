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
    for (const t of ["নৌকা কীভাবে ভাসে | বিজ্ঞান", "নৌকার গঠন | পাঠ ৩", "How boats float | Science", "Types of Boat | Class 4"]) keeps(t, BOAT);
    for (const t of ["नाव कैसे तैरती है | विज्ञान", "नावें और जहाज के प्रकार | कक्षा 5"]) keeps(t, BOAT_HI);
    keeps("पहिये का आविष्कार | कक्षा 6", { topic: "पहिया", concept: "wheel" });
    keeps("সালোকসংশ্লেষণ প্রক্রিয়া | জীববিজ্ঞান", { topic: "সালোকসংশ্লেষ", concept: "photosynthesis" });
  },
  "videos about something else are rejected": () => { drops("Rivers of India", BOAT); drops("ভারতের নদী", BOAT); },
  "look-alike words do not count": () => {
    drops("Carbon cycle | Class 7", { topic: "car", concept: "car" });
    drops("Clever fox story | Class 2", { topic: "Lever", concept: "lever" });
    keeps("নৌকা অঙ্কন শিখি | ক্লাস ৩", BOAT);   // drawing, not অঙ্ক (sums)
  },
  "two-word concepts need both words": () => {
    const about = { topic: "Water cycle", concept: "water cycle" };
    keeps("The Water Cycle explained | Class 5 Science", about); drops("How to save water | Class 5", about); drops("Motor cycle repair class", about);
    keeps("Earth worm anatomy | Biology", { topic: "Earthworm", concept: "earthworm" });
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
    keeps("Where do fish live | Science for kids", { topic: "Fish", concept: "fish" });
    keeps("Breaking down photosynthesis for class 7", { topic: "Photosynthesis", concept: "photosynthesis" });
    keeps("Incident ray and reflected ray in a mirror | Class 8 Science", { topic: "Mirror", concept: "mirror" });
    keeps("Boat 2024 সালের সিলেবাস: নৌকার গঠন", BOAT); keeps("Why a 1500 kg boat floats | Physics", BOAT); keeps("Boat warning lights explained | Class 6", BOAT);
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
    keeps("Understanding the Computer Keyboard + Fun Quiz for Kids | Computer Science", { topic: "Computer keyboard", concept: "keyboard", subject: "Computer" });
    keeps("Boats and ships: short lesson", BOAT); keeps("Short circuit explained | Physics", { topic: "Short circuit", concept: "short circuit" });
    keeps("How a dream catcher is made | Art class", { topic: "Dream catcher", concept: "dream catcher" });
  },
  "29 Dec phone test: the kids' fishing vlog is rejected": () => {
    const boat = { topic: "Boat", concept: "boat", subject: "Geography" };
    drops("FIRST TIME FISHING for kids on a boat!! Super Krew", boat);
    drops("Boating and fishing adventure with kids ride on boat. Educational how to fish | Kid Crew", boat);
    drops("Kid's speed boat adventure with ride on truck and Lego Titanic story", boat);
    for (const t of ["Boats for Kids | Blippi Nursery Rhyme - The Boat Song", "George Builds A Boat Curious George Videos for Kids",
      "How To Fold A Simple Origami Boat", "Boat vlog", "Boat cartoon", "নৌকার কার্টুন", "नाव कार्टून", "Toy boat unboxing"]) drops(t, boat);
  },
  "only titles with a lesson word are kept": () => {
    const boat = { topic: "Boat", concept: "boat", subject: "Geography" };
    for (const t of ["Parts of a Boat | Class 3 Science", "Types of Boats for Kids | Learn Boat Names | EVS", "How boats float - Physics lesson",
      "Every Boat Type Explained for Students", "What's the Difference Between a Ship and a Boat? | Grade 4", "Why do boats float? | Science"]) keeps(t, boat);
    for (const t of ["Boat", "Big boat at the river", "My new boat", "Boat 4K"]) drops(t, boat);
    for (const t of ["বাঘ সম্পর্কে অজানা ২০টি তথ্য | বিজ্ঞান", "বাঘ কেন একা থাকে? | পরিবেশ পাঠ", "রচনা- রয়েল বেঙ্গল টাইগার (বাঘ) | ক্লাস ৫"]) keeps(t, { topic: "বাঘ", concept: "tiger", subject: "Biology" });
    drops("বাঘ ১০১ | ন্যাশনাল জিওগ্রাফিক", { topic: "বাঘ", concept: "tiger", subject: "Biology" });
    for (const t of ["बाघ के बारे में 10 रोचक जानकारी | विज्ञान", "बाघ इतने शक्तिशाली क्यों होते हैं? | कक्षा 6"]) keeps(t, { topic: "बाघ", concept: "tiger", subject: "Biology" });
    keeps("Toy car: how does it work? | Science", { topic: "Toy car", concept: "toy car" });   // a scan of a toy may show toys
  },
  "1 Jan 2027: a question word, 'explained' or 'facts' alone is not a lesson word": () => {
    const boat = { topic: "Boat", concept: "boat", subject: "Geography" };
    for (const t of ["How boats float", "Why do boats float?", "What is a boat?", "Every Boat Type Explained", "Types of Boat", "Boat facts"]) drops(t, boat);
    for (const t of ["নৌকা কীভাবে ভাসে", "নৌকা কী", "নৌকা সম্পর্কে জানুন"]) drops(t, { ...BOAT, lang: "bn" });
    for (const t of ["नाव कैसे तैरती है", "नाव क्या है", "नाव के बारे में जानकारी"]) drops(t, { ...BOAT_HI, lang: "hi" });
  },
  "1 Jan 2027 combined test: the fishing-net vlog, the canal-boat licence video and the narrowboat vlog are rejected": () => {
    drops("😱 জাল ভর্তি মাছ কিভাবে পেলাম ??? Prince in Paradise", { topic: "মাছ ধরার জাল", concept: "fishing_net", subject: "Geography", lang: "bn" });
    drops("Canal Boat License Explanation & Cost", { topic: "Canal boat", concept: "canal_boat", subject: "Geography", lang: "en" });
    drops("Alone on Britain's Busiest Locks… MASSIVE Narrowboat UPGRADE", { topic: "नैरोबोट", concept: "narrowboat", subject: "Geography", lang: "hi" });
  },
  "1 Jan 2027: emoji and '??' in a title are rejected, even with a lesson word": () => {
    const net = { topic: "মাছ ধরার জাল", concept: "fishing net", subject: "Geography", lang: "bn" };
    for (const t of ["😱 মাছ ধরার জাল | বিজ্ঞান", "মাছ ধরার জাল 🔥 ক্লাস ৫", "মাছ ধরার জাল কী?? | পাঠ", "Fishing net ??? | Class 5", "Fishing net 🇮🇳 Class 5", "Fishing net？？ Science"]) drops(t, net);
    for (const t of ["মাছ ধরার জাল কী? | বিজ্ঞান", "Fishing net: what is it? | Class 5 Science", "What is a fishing net!? | Class 5", "Fishing net | NCERT Class 5 ©2024"]) keeps(t, net);
  },
  "1 Jan 2027: English videos on a Hindi or Bengali scan need a lesson word and come last": () => {
    const hi = { topic: "नैरोबोट", concept: "narrowboat", subject: "Geography", lang: "hi" };
    drops("Narrowboat life: our first week", hi); drops("What is a narrowboat?", hi);
    assert.deepEqual(titles(["What is a narrowboat? | Geography class", "नैरोबोट क्या है | कक्षा 5"], hi), ["नैरोबोट क्या है | कक्षा 5", "What is a narrowboat? | Geography class"]);
    const bn = { ...BOAT, lang: "bn" };
    assert.deepEqual(titles(["Boat | Class 4 Science", v("ভেসে থাকার বিজ্ঞান", "নৌকা কেন ভাসে"), "নৌকার গঠন | পাঠ"], bn), ["নৌকার গঠন | পাঠ", "ভেসে থাকার বিজ্ঞান", "Boat | Class 4 Science"]);
    const en = { topic: "Boat", concept: "boat", lang: "en" };
    assert.deepEqual(titles(["Boat | Class 4 Science", "Boat science lesson"], en), ["Boat | Class 4 Science", "Boat science lesson"]);
  },
  "1 Jan 2027: each video says its language, for the label in the app": async () => {
    const r = await call({ topic: "नैरोबोट", concept: "narrowboat", subject: "Geography", lang: "hi" },
      [v("What is a narrowboat? | Geography class", "", "en1"), v("नैरोबोट क्या है | कक्षा 5", "", "hi1")]);
    assert.deepEqual(r.body.videos.map((x) => [x.id, x.lang]), [["hi1", "hi"], ["en1", "en"]]);
    assert.deepEqual(logged(), [true, "hi1", "नैरोबोट क्या है | कक्षा 5"]);
    const e = await call({ topic: "Narrowboat", concept: "narrowboat", lang: "en" }, [v("What is a narrowboat? | Geography class", "", "en2")]);
    assert.equal(e.body.videos[0].lang, "en");
    const b = await call({ topic: "নৌকা", concept: "boat", lang: "bn" }, [v("নৌকার গঠন | পাঠ", "", "bn1")]);
    assert.equal(b.body.videos[0].lang, "bn");
  },
  "1 Jan 2027: the second search is held to the same rules": async () => {
    const r = await call({ topic: "নৌকা", concept: "boat", subject: "Geography", lang: "bn" }, [v("😱 নৌকা কিভাবে পেলাম ???"), v("Boat explained")]);
    assert.equal(searches.length, 2); assert.deepEqual(r.body.videos, []);
  },
  "31 Dec: trawler news that named no news word before is rejected": () => {
    const trawler = { topic: "ট্রলার", concept: "trawler", subject: "Geography" };
    for (const t of ["সমুদ্রে ট্রলার ডুবি, নিখোঁজ পাঁচ জেলেকে ফিরে পেতে কী করছে", "ভারতের ট্রলার আটক কেন", "Tiger attack: why it happened"]) drops(t, t.startsWith("Tiger") ? { topic: "Tiger", concept: "tiger" } : trawler);
    keeps("একটি ট্রলার কীভাবে কাজ করে | ভূগোল", trawler); keeps("What is a Trawler!? Allow me to explain | Geography", trawler);
  },
  "31 Dec: quiz-exam videos and titles only in the other script are rejected": () => {
    const lever = { topic: "উত্তোলক", concept: "lever", subject: "Physics", lang: "bn" };
    drops("General Science से सर्वाधिक पूछे जाने वाले टॉपिक- उत्तोलक (LEVER) Rapid Series", lever);
    drops("प्रथम उत्तोलक, द्वितीय उत्तोलक श्रेणी। physics Lever important concept GK GS", lever);
    drops("উত্তোলক MCQ | Lever", lever);
    keeps("উত্তোলক কী? Lever explained | ক্লাস ৬", lever); keeps("What is a lever? Simple machines explained | Class 6 Science", lever);
    drops("উত্তোলক কী? Lever explained | ক্লাস ৬", { ...lever, topic: "उत्तोलक", lang: "hi" });
    keeps("उत्तोलक क्या है? Lever | कक्षा 6", { ...lever, topic: "उत्तोलक", lang: "hi" });
  },
  "31 Dec preview test: the river-boat physics problem is rejected": () => {
    const boat = { ...BOAT, lang: "bn" }, boatHi = { ...BOAT_HI, lang: "hi" };
    drops("৬ মিনিটেই নদী নৌকার A to Z | HSC Physics | Udvash-Unmesh", boat);
    // A lesson word is added to each, so only the river-boat rule stops them
    for (const t of ["নদী নৌকা কী", "নদী-নৌকা কী", "নদী – নৌকার ব্যাখ্যা", "নদী ও নৌকা কী", "নদী এবং নৌকার ব্যাখ্যা", "নৌকা-নদী কী", "নৌকা ও নদী: ব্যাখ্যা",
      "আপেক্ষিক বেগ কী | নৌকা"]) drops(t + " | ক্লাস ১১", boat);
    for (const t of ["नाव नदी क्या है", "नदी-नाव क्या है", "नाव और नदी की व्याख्या", "नदी और नाव क्या है", "सापेक्ष वेग क्या है | नाव"]) drops(t + " | कक्षा 11", boatHi);
    for (const t of ["Boat river problem explained", "River boat problems explained", "River-Boat Problem | Class 11 Physics", "Boat and river numericals explained",
      "Boat in a river question explained", "Relative velocity explained: boat in a river", "How a boat crosses a river | Relative Motion"]) for (const about of [boat, boatHi]) drops(t + " | Class 11", about);
    drops(v("৬ মিনিটে ব্যাখ্যা | ক্লাস ১১", "নদী নৌকার A to Z"), boat);   // found by its description
  },
  "31 Dec preview test: HSC and Udvash coaching is rejected": () => {
    for (const t of ["Boat explained | HSC", "Boat explained | Udvash", "নৌকা কী | এইচএসসি", "নৌকা কী | উদ্ভাস"]) drops(t, BOAT);
  },
  "lessons about boats on rivers are kept": () => {
    for (const t of ["নদীতে নৌকা কীভাবে চলে | বিজ্ঞান", "নৌকা নদীতে কীভাবে ভাসে | ক্লাস ৫", "নদীর নৌকার গঠন | পাঠ", "How river boats work | Science", "How boats cross a river | Class 5", "Why do boats float on a river? | Physics"]) keeps(t, { ...BOAT, lang: "bn" });
    for (const t of ["नदी में नाव कैसे चलती है | विज्ञान", "नाव नदी में कैसे तैरती है | कक्षा 5"]) keeps(t, { ...BOAT_HI, lang: "hi" });
  },
  "31 Dec preview test: narrowboat jargon is rejected, narrowboat lessons are kept": () => {
    const narrowboat = { topic: "Narrowboat", concept: "narrowboat", subject: "Geography", lang: "en" };
    drops("Narrowboat Terms Explained | Class 5", narrowboat); drops("Narrowboat jargon explained | Geography", narrowboat);
    keeps("What is a narrowboat? | Geography", narrowboat); keeps("How a narrowboat goes through a canal lock | Class 5", narrowboat);
    keeps("Photosynthesis: key terms explained | Biology", { topic: "Photosynthesis", concept: "photosynthesis" });
  },
  "a history scan may show history videos": () => {
    for (const subject of ["History", "ইতিহাস", "इतिहास"]) keeps("১৫৭৫ সাল: নৌকা ও নৌযুদ্ধের ইতিহাস", { ...BOAT, subject });
    keeps("Why we have a war memorial | Civics class", { topic: "War memorial", concept: "war memorial", subject: "Civics" });
  },
  "query asks for a lesson in the child's language, without the subject": async () => {
    const q = async (query) => { await call(query, []); return searches[0].get("q"); };
    assert.equal(await q({ ...BOAT, lang: "bn" }), "নৌকা সম্পর্কে জানুন");
    assert.equal(await q({ ...BOAT_HI, lang: "hi" }), "नाव के बारे में जानकारी");
    assert.equal(await q({ topic: "Lever (tool)", subject: "Physics", lang: "en" }), "Lever explained for students");
  },
  "a maths scan may show maths videos, but not exam coaching": () => {
    const about = { topic: "ভগ্নাংশ", concept: "fractions", subject: "Mathematics" };
    keeps("ভগ্নাংশ | গণিত", about); keeps("Fraction basics - Math", about); drops("Fractions for SSC", about);
    keeps("ভগ্নাংশের অঙ্ক", { ...about, subject: "গণিত" });
  },
  "description counts if clean, after title matches": () => {
    assert.deepEqual(titles([v("ভেসে থাকার বিজ্ঞান", "নৌকা কেন ভাসে"), v("Speed tricks", "boat sums, SSC and WBCS"), v("How a boat floats | Science")], BOAT), ["How a boat floats | Science", "ভেসে থাকার বিজ্ঞান"]);
  },
  "31 Dec: nothing fits the first search, so one more search with the English name": async () => {
    const r = await call({ topic: "ট্রলার", concept: "trawler", subject: "Geography", lang: "bn" }, [v("পাইথন কী, কেন এবং কীভাবে?")]);
    assert.deepEqual(searches.map((s) => s.get("q")), ["ট্রলার সম্পর্কে জানুন", "ট্রলার trawler"]);
    assert.deepEqual(r.body.videos, []); assert.deepEqual(logged(), [false, null, null]);
    await call({ topic: "Kite", concept: "kite", lang: "en" }, []);
    assert.deepEqual(searches.map((s) => s.get("q")), ["Kite explained for students", "what is Kite"]);
  },
  "a fitting first result needs no second search": async () => {
    const r = await call({ topic: "বাঘ", concept: "tiger", subject: "Biology", lang: "bn" }, [v("বাঘ সম্পর্কে অজানা তথ্য | বিজ্ঞান", "", "t1")]);
    assert.equal(searches.length, 1); assert.equal(r.body.videos[0].id, "t1");
  },
  "query has no coaching padding": async () => {
    for (const lang of ["bn", "hi"]) { await call({ topic: "q-" + lang, lang }, []); assert.doesNotMatch(searches[0].get("q"), /explanation|class/); }
  },
  "chosen video: returned first, ID and readable title saved": async () => {
    const r = await call({ ...BOAT, lang: "bn" }, [v("নৌকা ও স্রোত", "", "bad"), v("Types of boats &amp; ships | Class 4", "", "good")]);
    assert.equal(r.status, 200); assert.deepEqual(r.body.videos.map((x) => x.id), ["good"]);
    assert.deepEqual(logged(), [true, "good", "Types of boats & ships | Class 4"]);
  },
  "cached result: no second search, same video logged": async () => {
    const r = await call({ ...BOAT, lang: "bn" }, []);
    assert.equal(r.body.source, "cache"); assert.equal(searches.length, 0);
    assert.deepEqual(logged(), [true, "good", "Types of boats & ships | Class 4"]);
  },
  "no suitable video: empty list, youtube_hit FALSE, not cached": async () => {
    const q = { topic: "नाव", concept: "boat", lang: "hi" };
    const r = await call(q, [v("नाव और धारा")]);
    assert.equal(r.status, 200); assert.deepEqual(r.body.videos, []); assert.deepEqual(logged(), [false, null, null]);
    const again = await call(q, [v("नाव कैसे बनती है | विज्ञान", "", "ok")]);
    assert.equal(searches.length, 1); assert.equal(again.body.videos[0].id, "ok");
  },
  "YouTube finds nothing or fails: youtube_hit FALSE": async () => {
    assert.equal((await call({ topic: "x1" }, [])).status, 200); assert.equal(logged()[0], false);
    assert.equal((await call({ topic: "x2" }, new Error("quota"))).status, 500); assert.equal(logged()[0], false);
  },
  "new columns not added yet: youtube_hit is still saved": async () => {
    const r = await call({ topic: "lever" }, [v("Lever basics | Physics")], { oldSchema: true });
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
