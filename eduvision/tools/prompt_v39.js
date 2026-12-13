// Prompt v3.9 — EXPERIMENT for tools/replay_compare.js (api/analyze.js is NOT touched).
// Action #11 (quiz difficulty pass), 12 Dec 2026.
//
// v3.9 = v3.8 (tools/prompt_v38.js) with fixes from the review of the v3.8 quiz
// sheet (20 Haiku quizzes, 35 Bengali photos): 11 about right, 9 too easy
// (Durga idol, Independence Day, Bankura horse, printer, screw, leaf, ballpoint
// pen, magnet, dhak). Pass bar: at least 14 of 20 about right.
//   1. No echo: the answer must not be in the description (leaf, pen, Bankura
//      horse). The child applies the idea in a new situation instead.
//   2. The right option is never the object's own name (printer, leaf, polygon).
//   3. No bare recall of dates or "what is it made of" (Independence Day, Durga
//      idol, Bankura horse). The culture line used to invite "how it is made" and
//      "when", so it is reworded too.
//   4. Wrong options are mistakes a child might really make, about as long as the
//      right one (the right answer was the longest in 11 of 35).
//   5. "Why" questions: the right option must be literally true as worded. The
//      magnet quiz said the magnet pulls iron in the paper; it grips the steel door.
//   6. The chemical-name ban stays and now says "not even in passing": a v3.8
//      question still named sulphuric acid.
// No sample quiz is given on purpose: v3.6's see-saw example was copied word for word.
// Length limits are unchanged from v3.6-v3.8.
//
// Built on top of v3.8 by text replacement, so it stops with an error if v3.8
// is edited and a line below no longer matches exactly once.
// To ship it later: copy the full v3.9 prompt into api/analyze.js as PROMPT_V3
// and set promptVersion to "v3.9".

const { buildPromptV38 } = require("./prompt_v38.js");

const REPLACEMENTS = [
  // 1. No echo; apply the idea somewhere new.
  [
    "Test understanding, not recall: do not ask the student to repeat the description. Ask them to use its key fact in a situation",
    "Test understanding, not recall.\n- NO ECHO: the child reads the description just before the quiz, so the answer must not be found there, neither in the same words nor reworded. Ask the child to apply the idea in a new situation that the description does not mention: a situation",
  ],
  // 3. No bare recall of dates or materials.
  [
    "(b) asking for a date, name, colour or one-word fact a child just remembers;",
    "(b) bare recall: on which date or in which year something falls, what a thing is made of or what is mixed into it, or any name, colour or one-word fact a child just remembers (ask instead why that material, step or day matters, or what would go wrong without it);",
  ],
  [
    "Prefer asking how it is made, played or used, when, or where it comes from, over asking which festival it belongs to.",
    "Ask why it is made, played or used that way, or what would change if a step, part or material were different; do not ask what it is made of, on which date it falls or which festival it belongs to.",
  ],
  // 2. Never the object's own name.
  [
    "The correct option must not be the concept's own name or display_name: the child should have to think, not just spot the name.",
    "The correct option must never be the object's own name: not the concept, not the display_name, not a shorter, longer or other word for it. If the natural answer is the name, ask a different question.",
  ],
  // 4. Plausible mistakes, equal length.
  [
    "Each wrong option must be what a student who half understands would pick:",
    "Each wrong option must be a mistake a child might really make, what a student who half understands would pick:",
  ],
  [
    "All three options must be the same kind of thing, and the correct one must not be the longest or most detailed.",
    "All three options must be the same kind of thing and about the same length, within one word of each other. The correct one must not be the longest or most detailed: if it is, shorten it or make a wrong one equally full.",
  ],
  // 1 + 6. Fair, but not stated; chemical names banned everywhere in the quiz.
  [
    "- Be fair: the description plus everyday experience must be enough to answer.",
    "- Be fair: a child who understood the description can work the answer out with everyday experience, even though the answer is not stated there.",
  ],
  [
    "no chemical names or formulas, no programming keywords",
    "no chemical names or formulas anywhere in the question or options, not even in passing, no programming keywords",
  ],
  [
    "ask about the idea (what a reactant or product is, what a loop or input does, what a sign means)",
    "ask about the idea at work (what happens to the starting things in an everyday change, what happens if a loop or input changes, what changes if a sign changes)",
  ],
  // 5 + all. Self-check before replying.
  [
    "If a child could answer from the object's name alone, from words in the question, by remembering a date or name, or by throwing out two options as silly, rewrite it.",
    "Then check each point and rewrite the quiz if one fails:\n  1. Is the answer, or its key word, in the description or the question?\n  2. Is the answer the object's own name, a date, or what it is made of?\n  3. Is the correct option the longest? Is any wrong option silly?\n  4. Read the correct option as a plain statement. Is it literally true, word for word? For a \"why\" question it must name the real cause acting on the real thing: check exactly what acts on what, and where. Both wrong options must be false as answers.\n  5. Is there a chemical name or formula in the question or any option?",
  ],
];

function buildPromptV39(lang, langInstruction) {
  let p = buildPromptV38(lang, langInstruction);
  for (const [oldText, newText] of REPLACEMENTS) {
    const found = p.split(oldText).length - 1;
    if (found !== 1) throw new Error("prompt_v39: expected this v3.8 text once, found " + found + "; update REPLACEMENTS: " + oldText.slice(0, 60));
    p = p.replace(oldText, () => newText);
  }
  return p;
}

module.exports = { buildPromptV39 };
