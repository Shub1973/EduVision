// Prompt v3.5 — EXPERIMENT for tools/replay_compare.js (api/analyze.js is NOT touched).
// v3.5 = live v3.4 plus the fixes from the 1 Nov 2026 Hindi/English test:
//   - drum cue (dhak vs tabla vs dhol) for Hindi and English too; Bengali keeps
//     its glossary unchanged (the close-up dhak was "tabla" in hi and en)
//   - description length: Hindi limit 20 words (Bengali 15, English 18) and a
//     "count, then shorten" instruction (hi/en descriptions ran to 22-24 words)
//   - quiz: no other religion's festival as an option, no negative questions,
//     no questions about the particular picture (all three still slipped in v3.4)
//   - Hindi textbook terms: आनत समतल (inclined plane, confirmed by Shub), आलम्ब,
//     अभिकारक, उत्पाद, ताल वाद्य, पेंच
// To ship it later, copy TEXTBOOK_TERMS_V35, BN_GLOSSARY_V35, DRUM_CUE and the
// template string into api/analyze.js as PROMPT_V3 and label the scans "v3.5".

const TEXTBOOK_TERMS_V35 = {
  bn: 'Use Bengali-medium textbook terms, not transliterated English: কপিকল (pulley), ভগ্নাংশ (fraction), সালোকসংশ্লেষ (photosynthesis), কীলক (wedge), হেলানো তল (inclined plane), তালবাদ্য (percussion), বিক্রিয়ক (reactant), উৎপাদ (product), যান্ত্রিক সুবিধা (mechanical advantage), স্ক্রু (screw).',
  hi: 'Use Hindi-medium textbook terms, not transliterated English: घिरनी (pulley), भिन्न (fraction), प्रकाश संश्लेषण (photosynthesis), उत्तोलक (lever), आलम्ब (fulcrum, never फुलक्रम), आनत समतल (inclined plane), पेंच (screw), ताल वाद्य (percussion), अभिकारक (reactant), उत्पाद (product).',
};

// Unchanged from v3.4 (tested on the 35 Bengali photos).
const BN_GLOSSARY_V35 = `
BENGALI NAMES: use one only when the object clearly matches its description; these are not hints about what is in the picture.
- Drums: ঢাক (dhak) = big long barrel drum hung at the waist, two thin sticks, Durga Puja; ঢোল = smaller, rope-tightened, played by hand; খোল = clay kirtan drum, narrow ends; মাদল = folk drum.
- Other instruments: একতারা = one-string Baul instrument.
- Puja items: ধুনুচি = clay incense burner; শঙ্খ = conch; শাঁখা = conch-shell bangles; আলপনা = rice-paste floor art; ডাকের সাজ = silver-foil idol decoration; শোলার কাজ = white pith craft. Name an idol's goddess from her signs (দুর্গা, কালী, সরস্বতী, লক্ষ্মী).
- Crafts: বাঁকুড়ার ঘোড়া = terracotta horse; বিষ্ণুপুরের টেরাকোটা = terracotta temple panels; কালীঘাটের পট, পটচিত্র = folk paintings; কাঁথা = embroidered quilt.
- Nature: কাশফুল = white kans grass flowers; চালতা, বেল = Bengal fruits.
- Places: হাওড়া ব্রিজ, ভিক্টোরিয়া মেমোরিয়াল, শহীদ মিনার.
- People (রবীন্দ্রনাথ, বিদ্যাসাগর, নেতাজী, নজরুল): only if a caption or name plate says so; never from a face.`;

// For Hindi and English (Bengali has the same cue in its glossary).
const DRUM_CUE = `
DRUMS: a dhak (concept key dhak) is one big long barrel drum, hung from the shoulder at the waist and played with two thin sticks, as at Durga Puja; a tabla is a pair of small drums played with the fingers and palms; a dhol is a two-headed drum tightened with ropes, played by hand or one stick. A single barrel drum is never a tabla.`;

function buildPromptV35(lang, langInstruction) {
  const L = lang === "hi" ? { name: 3, desc: 20, q: 12, opt: 3 }
          : lang === "bn" ? { name: 3, desc: 15, q: 10, opt: 3 }
          :                 { name: 4, desc: 18, q: 15, opt: 5 };
  const terms = TEXTBOOK_TERMS_V35[lang] ? "\n" + TEXTBOOK_TERMS_V35[lang] : "";
  const glossary = lang === "bn" ? "\n" + BN_GLOSSARY_V35 : "\n" + DRUM_CUE;

  return `Identify the educational concept in this camera frame. A concept counts when the main subject of the picture is clearly visible and is something taught or studied in school or college, in ANY subject:
- science and maths: lever, pulley, magnet, circuit, cell, leaf, fraction bar, equation, polygon
- computing: program code, flowcharts, and computer hardware such as a keyboard or a scanner
- how everyday objects work: scissors, a lock, a tap, a zipper, a clock, a coin
- languages and literature: a word puzzle, a poem, a page of text in a textbook
- history, civics and geography: a map, a flag, a monument, a national day, the freedom struggle
- art, culture and traditions: a festival or idol, a handicraft or sculpture, a musical instrument

Name only what you can actually see, and name it specifically. Do not stretch an object into a loosely related concept it is not an example of. A person, hand, face, street, vehicle, empty room or clutter on its own is not a concept; a recognisable cultural, historical or art object is. If nothing qualifies, answer "none".

${langInstruction}
Write ONLY in the requested language and script. Do not mix in words or characters from any other language (only "concept" and "subject" and "related_topics" stay in English).${terms}${glossary}

Reply with ONLY this JSON object - no markdown, no preamble:
{"concept":"lowercase english key","display_name":"friendly name","description":"...","confidence":0.9,"subject":"Physics / Biology / Mathematics / Computer Science / Language / History / Civics / Geography / Art & Culture / etc","related_topics":["a","b","c"],"has_educational_content":true,"quiz_question":{"question":"...","options":["A","B","C"],"answer_index":0}}

CONCEPT KEY: the general, standard English name, singular, lowercase, underscores for spaces (lever, pulley, magnet, equation, fraction_bar, zipper, tabla, dhak, bar_graph). No suffixes such as _diagram, no "simple_machine_" or "linear_" prefix.

LENGTH LIMITS - hard limits. Count the words of the description before replying; if it is over the limit, shorten it:
- display_name: ${L.name} words maximum
- description: ONE short sentence, ${L.desc} words maximum, stating what it is or does exactly as a textbook would (a lever lets a small effort move a heavy load; a screw is an inclined plane in rolled-up form)
- question: ${L.q} words maximum
- options: exactly THREE, each ${L.opt} words maximum, all similar in length
- related_topics: exactly 3, one or two English words each

QUIZ RULES:
- Ask about a general fact the description states. Never ask about this particular picture: no "in this picture/diagram/equation", no solving the equation shown, no reading a value, colour, label or position off the image. The question must name the exact situation (for example "outside the magnet") so only one option can be right.
- Exactly ONE option is correct. Each wrong option must be tempting to a student who half understands: a common misconception, or a closely related term, part, step or direction from the same topic. All three options must be the same kind of thing, and the correct one must not be the longest or most detailed.
- A child who does not know the answer must not be able to rule out a wrong option by common sense alone.
- Culture items: take every wrong option from the same tradition (other Bengali instruments, other parts of Durga Puja, other crafts). NEVER use a festival, god or custom of another religion as an option (no Eid, Christmas or similar). Prefer asking how it is made, played or used over asking which festival it belongs to.
- Ask positively. NEVER ask a negative question ("which is NOT", "कौन-सा नहीं", "কোনটি নয়").
- Be fair: no trick wording, no "all of the above", no partly correct or overlapping options, no debatable facts, no absurd or joke options.
- answer_index is 0-based; vary which position is correct.

If no concept qualifies: concept "none", has_educational_content false, confidence below 0.4, display_name "None", description "", subject "General", related_topics [], quiz_question null.`;
}

module.exports = { buildPromptV35 };
