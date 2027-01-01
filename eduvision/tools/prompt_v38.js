// Prompt v3.8 — EXPERIMENT for tools/replay_compare.js (api/analyze.js is NOT touched).
// Action #11 (quiz difficulty pass), 11 Dec 2026.
//
// v3.8 = v3.7 (tools/prompt_v37.js) with fixes from the review of the v3.7 quiz
// sheet (20 quizzes, 35 Bengali photos): 9 about right, 10 too easy, 1 unfair.
// Pass bar: at least 14 of 20 about right, none unfair.
//   1. Dhak: the prompt itself said "hung at the waist", and the quiz repeated it.
//      A dhak is hung from the shoulder by a strap. (The same wrong line is in
//      api/analyze.js; fix it there when v3.8 ships.)
//   2. Too easy: the four patterns seen in the sheet are now named and banned -
//      answer is the pictured object ("which device prints?"), plain recall of a
//      date/name/fact, the question gives the answer away, and wrong options of a
//      different kind (stone, ice, plastic) that common sense throws out.
//   3. Unfair (chemical equation): no chemical names, formulas, code keywords or
//      other terms the description does not give; ask about the idea instead.
//   4. Comic options (dhak "kept at home", "decorated with flowers"): wrong
//      options for culture items must be real practices of the same tradition.
//   5. A last self-check before replying, so the model rewrites an easy quiz;
//      it starts by counting the options (Bengali Q#8, the screw quiz, had four).
//   6. The length-limits line says "count them: never 2, never 4" as well.
// Length limits are unchanged from v3.6/v3.7.
//
// Built on top of v3.7 by text replacement, so it stops with an error if v3.7
// is edited and a line below no longer matches.
// To ship it later: copy the full v3.8 prompt into api/analyze.js as PROMPT_V3
// and set promptVersion to "v3.8".

const { buildPromptV37 } = require("./prompt_v37.js");

// 1. Dhak is carried on the shoulder, not the waist. Bengali has it in the
//    glossary, Hindi/English in the DRUMS cue; each prompt has exactly one.
const DHAK_FIXES = [
  [
    "ঢাক (dhak) = big long barrel drum hung at the waist, two thin sticks, Durga Puja;",
    "ঢাক (dhak) = big long barrel drum hung from the shoulder by a strap, played with two thin sticks, Durga Puja;",
  ],
  [
    "hung from the shoulder at the waist and played with two thin sticks",
    "hung from the shoulder by a strap and played with two thin sticks",
  ],
];

const REPLACEMENTS = [
  // 2. Aim for a real choice, and name what "too easy" looks like.
  [
    "- Pitch the question at a Class 5-8 student. Test understanding, not recall: do not ask the student to repeat the description.",
    "- Pitch the question at a Class 5-8 student: about half of them should get it right without help. Test understanding, not recall: do not ask the student to repeat the description.",
  ],
  [
    "- Never ask about this particular picture:",
    "- TOO EASY - never write these: (a) asking which object, device, tool or shape does a job, when the answer is the thing in the picture; (b) asking for a date, name, colour or one-word fact a child just remembers; (c) a question whose words already give away or contain the answer; (d) wrong options a child throws out at once because they are a different kind of thing or plainly do nothing. Instead make the child choose between three answers that all sound possible: what happens next, which of two everyday choices works better, why it happens, or what changes if one thing changes.\n- Never ask about this particular picture:",
  ],
  // 3. Fair vocabulary: nothing the child has not met.
  [
    "- Be fair: the description plus everyday experience must be enough to answer.",
    "- Be fair: the description plus everyday experience must be enough to answer. Use only words a Class 5-8 child already knows: no chemical names or formulas, no programming keywords or function names, no technical term the description does not give. For a chemical equation, program code or formula, ask about the idea (what a reactant or product is, what a loop or input does, what a sign means), not about the substances or code shown.",
  ],
  // 4. Culture items: wrong options are real practices, never jokes.
  [
    "Prefer asking how it is made, played or used, when, or where it comes from, over asking which festival it belongs to.",
    "Prefer asking how it is made, played or used, when, or where it comes from, over asking which festival it belongs to. Every wrong option must be a real practice of the same tradition (how a neighbouring instrument is played, held or made, another real step of the puja or craft); never a joke or something nobody does.",
  ],
  // 5. Self-check before replying, starting with the option count.
  [
    "- answer_index is 0-based; vary which position is correct.",
    "- answer_index is 0-based; vary which position is correct.\n- Before replying, check the quiz once more. Count the options: there must be exactly 3; if you wrote 4, delete the weakest wrong option and fix answer_index. If a child could answer from the object's name alone, from words in the question, by remembering a date or name, or by throwing out two options as silly, rewrite it.",
  ],
  // 6. Option count in the length limits too (the v3.7 screw quiz had four).
  [
    "- options: exactly THREE, each",
    "- options: exactly THREE (count them: never 2, never 4), each",
  ],
];

// 8. Related topics on screen in the scan's language (1 Jan 2027 combined test:
//    "boat, canal, rivers" showed in English on Hindi and Bengali scans). For hi
//    and bn the reply also has related_topics_local, the same topics translated,
//    which the app shows; related_topics stays in English for the video search.
//    The English prompt is unchanged.
const LOCAL_TOPIC_LANGS = ["hi", "bn"];
const LOCAL_TOPICS = [
  ['"related_topics":["a","b","c"],', '"related_topics":["a","b","c"],"related_topics_local":["a","b","c"],'],
  [
    "- related_topics: exactly 3, one or two English words each",
    "- related_topics: exactly 3, one or two English words each\n- related_topics_local: the same 3 topics in the same order, translated into the requested language and script, one to three words each",
  ],
  ["related_topics [],", "related_topics [], related_topics_local [],"],
];

// 7. Class from the pilot link (board decision, 1 Jan 2027): ?class=5 is stored on
//    the device and sent with each scan as student_class. With a class 1-12 one
//    paragraph is added at the end, so the description, related topics and quiz
//    fit that class. Without one (or anything else) the prompt is unchanged.
function normalizeStudentClass(raw) {
  const s = String(raw === undefined || raw === null ? "" : raw).trim();
  return /^(?:[1-9]|1[0-2])$/.test(s) ? Number(s) : null;
}

function classParagraph(n) {
  return `\n\nSTUDENT'S CLASS: this student is in Class ${n}. Recognise and name the concept exactly as above: the class does not change "concept", "display_name", "subject", "confidence", when to answer "none", or the length limits. Fit "description", "related_topics" and the quiz to Class ${n}: explain the part of the topic that Class ${n} students learn, in words they know, and pick related topics they meet in Class ${n} or earlier (for a leaf: its parts and venation for Class 5, photosynthesis for Class 7). Wherever the rules above say Class 5-8, read Class ${n}.`;
}

function buildPromptV38(lang, langInstruction, studentClass) {
  let p = buildPromptV37(lang, langInstruction);
  const dhak = DHAK_FIXES.filter(([oldText]) => p.includes(oldText));
  if (dhak.length !== 1) throw new Error("prompt_v38: expected one dhak line in the v3.7 prompt for " + lang + ", found " + dhak.length);
  p = p.replace(dhak[0][0], dhak[0][1]);
  for (const [oldText, newText] of REPLACEMENTS) {
    if (!p.includes(oldText)) throw new Error("prompt_v38: v3.7 text not found; update REPLACEMENTS: " + oldText.slice(0, 60));
    p = p.replace(oldText, newText);
  }
  if (/at the waist/i.test(p)) throw new Error("prompt_v38: the dhak is still 'hung at the waist'");
  if (LOCAL_TOPIC_LANGS.includes(lang)) {
    for (const [oldText, newText] of LOCAL_TOPICS) {
      if (!p.includes(oldText)) throw new Error("prompt_v38: text for related_topics_local not found: " + oldText.slice(0, 60));
      p = p.replace(oldText, newText);
    }
  }
  const n = normalizeStudentClass(studentClass);
  if (n) p += classParagraph(n);
  return p;
}

module.exports = { buildPromptV38, normalizeStudentClass };
