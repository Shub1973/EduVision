// api/_lib/videoFilter.js
// Decides which YouTube results a child may see (Tracker #30, 28 Dec 2026).
//
// On 24 Dec a Bengali boat scan played a maths coaching video ("boats and
// streams"). YouTube ranks by its own idea of relevance, so every result is now
// checked here before it is used:
//   1. the title must not contain an exam-coaching word or be a river-boat physics
//      problem, or contain a maths word unless the scan itself is about maths;
//   2. neither title nor description may contain a news, accident, war or history
//      word, and the title may not name a past year, unless the scan is about
//      history (28 Dec phone test: a naval battle and a "tragic boat incident");
//   3. the title must not be a dream-meaning, AI-made, how-to-make-a-video,
//      Shorts or clickbait video (OMG, prank);
//   4. the title must have a lesson word (class, lesson, chapter, science, a
//      school subject, পাঠ, বিজ্ঞান, पाठ, विज्ञान ...) in every language and for
//      every search, and no vlog, pretend-play, toy, song, cartoon or film word,
//      no emoji and no "??" (29 Dec phone test: "FIRST TIME FISHING for kids";
//      1 Jan 2027 combined test: "😱 জাল ভর্তি মাছ কিভাবে পেলাম ???" and "Canal
//      Boat License Explanation & Cost" got through on a question word or
//      "explanation", which no longer count on their own);
//   5. the title, or failing that the description, must name the concept.
// Title matches are listed first. On a Hindi or Bengali scan, videos with a
// title in that language come before English ones (1 Jan 2027: a Hindi scan
// played an English narrowboat vlog); an English one must pass every rule too.
// No result left = no video for this scan.
//
// Words are compared whole, allowing common endings (boat/boats, নৌকা/নৌকার,
// नाव/नावें), so "car" does not match "carbon" and অঙ্ক does not match অঙ্কন.

// ← add words here if another kind of wrong video gets through
const EXAM_TERMS = [
  "boats and streams", "boatsandstreams", "boat and stream", "streams and boats",
  "নৌকা ও স্রোত", "স্রোত ও নৌকা", "नाव और धारा", "धारा और नाव", "नाव और स्रोत",
  "ssc", "cgl", "chsl", "wbcs", "wbpsc", "upsc", "psc", "ibps", "rrb", "ntpc", "ctet", "neet", "jee",
  "hsc", "udvash", "এইচএসসি", "উদ্ভাস",   // 31 Dec: class 11-12 coaching from Bangladesh
  "competitive exam", "competitive examination", "bank exam", "railway exam", "govt job", "government job",
  "aptitude", "coaching", "time and work", "profit and loss",
  "gk", "gs", "general knowledge", "mcq", "mcqs", "pyq", "most asked", "सर्वाधिक पूछे", "সবচেয়ে বেশি আসা",
  "এসএসসি", "ডব্লিউবিসিএস", "ডাব্লিউবিসিএস", "প্রতিযোগিতামূলক", "চাকরির পরীক্ষা", "রেলের পরীক্ষা", "কোচিং",
  "एसएससी", "यूपीएससी", "प्रतियोगी परीक्षा", "प्रतियोगिता परीक्षा", "रेलवे परीक्षा", "सरकारी नौकरी", "कोचिंग",
];
// The river-boat problem of class 11-12 physics (31 Dec phone test: a Bengali boat
// scan played "৬ মিনিটেই নদী নৌকার A to Z | HSC Physics"). Patterns, not words in the
// list above, because that list ignores endings and small words and would also
// refuse a good lesson: "নদীতে নৌকা কীভাবে চলে", "नदी में नाव कैसे चलती है".
const RIVER_BOAT_PROBLEM = [
  // নদী নৌকা, নদী-নৌকার, নদী ও নৌকা, নৌকা-নদী
  /(?<![\p{L}\p{M}])(?:নদী[^\p{L}\p{M}\p{N}]+(?:(?:ও|এবং|আর)\s+)?নৌকা|নৌকা[^\p{L}\p{M}\p{N}]+(?:(?:ও|এবং|আর)\s+)?নদী(?![\p{L}\p{M}]))/u,
  // नदी नाव, नाव-नदी, नाव और नदी; but not "नाव नदी में / पर / के ..."
  /(?<![\p{L}\p{M}])(?:नदी[^\p{L}\p{M}\p{N}]+(?:(?:और|एवं|व)\s+)?नाव(?![\p{L}\p{M}])|नाव[^\p{L}\p{M}\p{N}]+(?:(?:और|एवं|व)\s+)?नदी(?![\p{L}\p{M}])(?!\s+(?:में|पर|के|से|को)(?![\p{L}\p{M}])))/u,
  // river boat problem, boat-river numericals, boat in a river question
  /\b(?:rivers?\W+(?:and\W+)?boats?|boats?\W+(?:(?:and|in|on)\W+)?(?:(?:a|the)\W+)?rivers?)\W+(?:problems?|numericals?|questions?|sums?|physics)\b/,
  // "Relative velocity | Boat in a river", in either order
  /^(?=[^]*(?:\brelative\s+(?:velocity|motion)\b|আপেক্ষিক\s+(?:বেগ|গতি)|सापेक्ष\s+(?:वेग|गति)))(?=[^]*(?:\bboats?\b|নৌকা|नाव))/,
];
const MATHS_TERMS = [
  "math", "maths", "mathematics", "mathematical", "arithmetic", "algebra",
  "গণিত", "গনিত", "পাটিগণিত", "বীজগণিত", "অঙ্ক", "অংক", "ম্যাথ",
  "गणित", "अंकगणित", "बीजगणित", "मैथ", "मैथ्स",
];
const NEWS_HISTORY_TERMS = [
  "news", "breaking news", "live news", "live update", "headlines", "incident", "tragic", "tragedy", "accident", "capsized",
  "war", "wars", "warfare", "battle", "history", "historic", "historical",
  "খবর", "সংবাদ", "নিউজ", "ব্রেকিং", "লাইভ", "দুর্ঘটনা", "মর্মান্তিক", "নৌকাডুবি",
  "যুদ্ধ", "নৌযুদ্ধ", "মুক্তিযুদ্ধ", "বিশ্বযুদ্ধ", "মহাযুদ্ধ", "লড়াই", "ইতিহাস", "ঐতিহাসিক",
  "समाचार", "खबर", "न्यूज़", "ब्रेकिंग", "लाइव", "दुर्घटना", "हादसा",
  "युद्ध", "नौयुद्ध", "विश्वयुद्ध", "महायुद्ध", "लड़ाई", "इतिहास", "ऐतिहासिक",
  // 31 Dec: trawler news that named no word above ("ট্রলার ডুবি, নিখোঁজ পাঁচ জেলে")
  "attack", "attacks", "missing", "arrested",
  "ডুবি", "ট্রলারডুবি", "লঞ্চডুবি", "নিখোঁজ", "আটক", "হামলা", "বিক্ষোভ",
  "लापता", "हमला", "गिरफ्तार",
];
// Not a lesson: dream meanings, AI-made clips and how-to-make-a-video guides,
// Shorts and clickbait (28 Dec phone test: a Bengali dream-meaning video and an
// "AI tiger video" tutorial). Checked in the title only.
const NOT_A_LESSON_TERMS = [
  "dream", "স্বপ্ন", "सपना",
  "ai", "এআই", "एआई", "ভিডিও বানাবেন", "वीडियो कैसे बनाएं", "वीडियो कैसे बनाएँ",
  "omg", "prank",
  "narrowboat terms", "narrow boat terms", "jargon",   // 31 Dec: hobby jargon, "Narrowboat Terms Explained"
  // 29 Dec: kids' vlogs and play videos ("FIRST TIME FISHING for kids", "pretend to be a fisherman")
  "vlog", "first time", "challenge", "adventure", "pretend", "toy", "toys", "unboxing", "gameplay", "reaction",
  "nursery rhyme", "song", "cartoon", "episode", "episodes", "movie", "film", "trailer",
  "ভ্লগ", "কার্টুন", "সিনেমা", "গান",
  "व्लॉग", "कार्टून", "फिल्म", "फ़िल्म", "गाना", "गीत",
];
// A lesson says so in its title with one of these words. Question words (what,
// how, কিভাবে, कैसे), "explained" and "facts" are not enough on their own: vlogs
// use them too. Maths and history words reach a child only when the scan is
// about that subject (rules 1 and 2).
// ← add words here if good lessons are being refused
const LESSON_TERMS = [
  "lesson", "lessons", "class", "chapter", "grade", "science", "physics", "biology", "chemistry", "geography",
  "civics", "economics", "botany", "zoology", "ecology", "astronomy", "environmental studies", "evs", "computer science",
  "ncert", "cbse", "icse", "scert", "wbbse", "syllabus", "textbook", "school", "student", "students", "education", "educational",
  "history", "math", "maths", "mathematics",
  "পাঠ", "অধ্যায়", "শ্রেণি", "শ্রেণী", "ক্লাস", "বিজ্ঞান", "পদার্থবিজ্ঞান", "পদার্থবিদ্যা", "জীববিজ্ঞান", "জীববিদ্যা", "রসায়ন",
  "ভূগোল", "পরিবেশ", "শিক্ষা", "শিক্ষার্থী", "ছাত্র", "ছাত্রছাত্রী", "বিদ্যালয়", "স্কুল", "পাঠ্যবই", "সিলেবাস",
  "ইতিহাস", "গণিত", "অঙ্ক", "অংক",
  "पाठ", "अध्याय", "कक्षा", "क्लास", "विज्ञान", "भौतिकी", "जीवविज्ञान", "रसायन", "भूगोल", "पर्यावरण", "शिक्षा",
  "छात्र", "विद्यार्थी", "स्कूल", "पाठ्यपुस्तक", "सिलेबस", "एनसीईआरटी", "इतिहास", "गणित",
];
// Clickbait marks (1 Jan 2027): any emoji or flag, and "??" or more.
const CLICKBAIT_MARKS = /(?![©®™])\p{Extended_Pictographic}|\p{Regional_Indicator}|[?？]{2,}/u;
// Exact word only: "short" (Short Tricks, short circuit) stays allowed. "#shorts" counts.
const SHORTS = "shorts";
// Physics, not news: "incident ray" and the like.
const INCIDENT_PHYSICS = /\bincident\s+(?=(?:rays?|light|angles?|waves?|beams?)\b)/g;
// "live" and "breaking" are everyday words ("where fish live", "breaking down food"),
// so they count only as a label: "LIVE: ...", "... | Live", "🔴 Live".
const NEWS_LABEL = /(?:^|[|:\[(\-–—🔴])\s*(?:live|breaking)\s*(?:$|[|:\])!\-–—])|🔴\s*(?:live|breaking)\b/iu;
// A year up to 1999 used as a headline: "১৫৭৫ সাল", "सन 1857", "In 1912", "1912: ...".
// Later years are left alone: they are usually a syllabus year.
const YEAR_HEADLINE = /(?<!\p{N})1\d{3}(?!\p{N})\s*(?:সাল|সন|খ্রিস্টাব্দ|साल|ईस्वी|ई\.)|(?:^|\s)(?:সন|सन्?|in|year)\s+1\d{3}(?!\p{N})|^\s*1\d{3}\s*[:\-–—|]/u;
const HISTORY_SUBJECTS = ["history", "historical", "ইতিহাস", "इतिहास"];

// A scan with one of these in its subject or concept may show maths videos.
const MATHS_SUBJECTS = [...MATHS_TERMS, "geometry", "trigonometry", "statistics", "জ্যামিতি", "ত্রিকোণমিতি", "ज्यामिति", "त्रिकोणमिति"];

const ENDINGS = {
  latin:   ["s", "es", "ing", "ed", "ic", "ism"],
  bengali: ["র", "ের", "এর", "টি", "টা", "টির", "টার", "গুলি", "গুলো", "গুলির", "গুলোর", "কে", "তে", "ে", "য়", "য়ের", "ও", "ই", "রা", "দের", "ণ", "ণের"],
  hindi:   ["ों", "ें", "ो", "े", "ी", "ओं", "एं", "एँ", "ओ"],
};
const JOINING_WORDS = ["a", "an", "the", "and", "or", "of", "in", "on", "to", "for", "with", "ও", "এবং", "আর", "বা", "এর", "और", "एवं", "व", "या", "का", "की", "के", "में"];
// Not enough on their own to say what a picture is about.
const GENERIC_WORDS = ["diagram", "chart", "model", "picture", "image", "ছবি", "চিত্র", "মডেল", "चित्र", "मॉडल"];

// One spelling for text typed in different ways: HTML entities from the YouTube
// API, joiners, and Bengali/Hindi dots (ড়/ড়, ड़/ड).
function decodeEntities(text) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return String(text || "").replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos));/gi, (m, dec, hex, name) => {
    if (name) return named[name.toLowerCase()];
    const n = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}
function normalise(text) {
  return decodeEntities(text).toLowerCase().normalize("NFD").replace(/[\u09BC\u093C\u200B-\u200D\uFEFF]/g, "").normalize("NFC");
}

const joining = new Set(JOINING_WORDS.map(normalise));
const generic = new Set(GENERIC_WORDS.map(normalise));
const endings = {};
for (const [script, list] of Object.entries(ENDINGS)) endings[script] = new Set(list.map(normalise));

// ১৫৭৫ and १५७५ → 1575
const plainDigits = (text) => text.replace(/[\u09E6-\u09EF\u0966-\u096F]/g, (d) => String((d.charCodeAt(0) - 6) % 16));

function words(text) {
  return (normalise(text).match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => !joining.has(w));
}

function sameWord(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 2) return false;
  const set = /[\u0980-\u09FF]/.test(short) ? endings.bengali : /[\u0900-\u097F]/.test(short) ? endings.hindi : endings.latin;
  if (long.startsWith(short) && set.has(long.slice(short.length))) return true;
  // Hindi nouns in -ा change it: पहिया → पहिये, घोड़ा → घोड़ों
  const stem = (w) => w.replace(/(?:ा|े|ों)$/, "");
  return set === endings.hindi && short.length > 2 && stem(a).length > 1 && stem(a) === stem(b);
}

// Is the phrase in the text, as neighbouring words?
function hasPhrase(textWords, phraseWords) {
  return textWords.some((_, i) => phraseWords.every((p, j) => i + j < textWords.length && sameWord(p, textWords[i + j])));
}
const compile = (terms) => terms.map(words);
const examTerms = compile(EXAM_TERMS), mathsTerms = compile(MATHS_TERMS), mathsSubjects = compile(MATHS_SUBJECTS);
const newsHistoryTerms = compile(NEWS_HISTORY_TERMS), historySubjects = compile(HISTORY_SUBJECTS);
const notALessonTerms = compile(NOT_A_LESSON_TERMS), lessonTerms = compile(LESSON_TERMS);
const hasAny = (textWords, phrases) => phrases.some((p) => hasPhrase(textWords, p));
const notALesson = (textWords) => textWords.includes(SHORTS) || hasAny(textWords, notALessonTerms);
const looksLikeLesson = (title) => hasAny(words(title), lessonTerms);
const clickbait = (title) => CLICKBAIT_MARKS.test(decodeEntities(title));

// The names a video may use for the concept: the one the child sees (Bengali or
// Hindi) and the English one. "a / b" counts as two names; "(...)" is ignored.
function conceptNames(names) {
  return names.flatMap((n) => String(n || "").replace(/\([^)]*\)/g, " ").split("/")).map((n) => {
    const all = words(n);
    const useful = all.filter((w) => !generic.has(w) && !(w.length === 1 && /[a-z0-9]/.test(w)));
    return useful.length ? useful : all;
  }).filter((w) => w.length);
}

// All words of a one- or two-word name must appear; a longer name may miss one.
// Two words written as one also count (earth worm / earthworm).
function namesConcept(textWords, names) {
  return names.some((name) => {
    const found = name.filter((w) => textWords.some((t) => sameWord(w, t))).length;
    if (found >= (name.length > 2 ? name.length - 1 : name.length)) return true;
    const joined = name.join("");
    return textWords.some((t, i) => sameWord(joined, t) || (i + 1 < textWords.length && sameWord(joined, t + textWords[i + 1])));
  });
}

function isNewsOrHistory(text) {
  return NEWS_LABEL.test(decodeEntities(text)) || hasAny(words(normalise(text).replace(INCIDENT_PHYSICS, "")), newsHistoryTerms);
}

// A Bengali child is not given a title written only in Hindi script, nor a Hindi
// child one only in Bengali (31 Dec: উত্তোলক found Hindi उत्तोलक exam videos).
// English titles are fine for both.
const BENGALI = /[ঀ-৿]/, DEVANAGARI = /[ऀ-ॿ]/;
function otherScriptOnly(title, lang) {
  if (lang === "bn") return DEVANAGARI.test(title) && !BENGALI.test(title);
  if (lang === "hi") return BENGALI.test(title) && !DEVANAGARI.test(title);
  return false;
}

// items: results of the YouTube search API. Returns the ones that may be shown.
function filterVideos(items, { topic, concept, subject, lang }) {
  const names = conceptNames([topic, concept]);
  const aboutMaths = [subject, topic, concept].some((t) => hasAny(words(t), mathsSubjects));
  const blocked = (text) => {
    const w = words(text), plain = normalise(text);
    return hasAny(w, examTerms) || RIVER_BOAT_PROBLEM.some((p) => p.test(plain)) || (!aboutMaths && hasAny(w, mathsTerms));
  };

  // Also allowed when the scanned thing itself has such a name (a war memorial).
  const aboutHistory = hasAny(words(subject), historySubjects) || isNewsOrHistory(topic) || isNewsOrHistory(concept);
  // Likewise a scan of something with such a name (a dream catcher).
  const aboutNotALesson = notALesson(words(topic)) || notALesson(words(concept));

  const inTitle = [], inDescription = [];
  for (const item of items) {
    if (!item || !item.id || !item.id.videoId || !item.snippet) continue;
    const title = words(item.snippet.title);
    if (blocked(item.snippet.title) || (!aboutNotALesson && notALesson(title))) continue;
    if (clickbait(item.snippet.title) || !looksLikeLesson(item.snippet.title) || otherScriptOnly(item.snippet.title, lang)) continue;
    if (!aboutHistory && (isNewsOrHistory(item.snippet.title) || isNewsOrHistory(item.snippet.description) ||
        YEAR_HEADLINE.test(plainDigits(normalise(item.snippet.title))))) continue;
    if (namesConcept(title, names)) { inTitle.push(item); continue; }
    // The description is weaker evidence, so it must be free of those words too.
    const description = words(item.snippet.description);
    if (!blocked(item.snippet.description) && namesConcept(description, names)) inDescription.push(item);
  }
  const all = [...inTitle, ...inDescription];
  if (lang !== "hi" && lang !== "bn") return all;
  const english = (i) => videoLanguage(i.snippet.title, lang) === "en";
  return [...all.filter((i) => !english(i)), ...all.filter(english)];
}

// The language of a video, for the label in the app: on a Hindi or Bengali scan,
// a title without any Hindi or Bengali letters is an English video.
function videoLanguage(title, lang) {
  if (lang !== "hi" && lang !== "bn") return "en";
  const t = decodeEntities(title);
  return BENGALI.test(t) || DEVANAGARI.test(t) ? lang : "en";
}

// Does this title name the concept? Used by diksha.js, whose items have no description.
function titleNamesConcept(title, { topic, concept }) {
  return namesConcept(words(title), conceptNames([topic, concept]));
}

module.exports = { filterVideos, decodeEntities, titleNamesConcept, videoLanguage };
