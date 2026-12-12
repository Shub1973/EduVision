// Prompt v3.7 — EXPERIMENT for tools/replay_compare.js (api/analyze.js is NOT touched).
// Action #11 (quiz difficulty pass), 10 Dec 2026.
//
// v3.7 = v3.6 (tools/prompt_v36.js) with four fixes from the 10 Dec replay of the
// 35 Bengali photos (v3.6 vs prod):
//   1. The see-saw example was copied word for word into all 3 lever quizzes, and
//      one photo that Sonnet and prod called "none" became a "lever". The concrete
//      example is gone: the model must invent a fresh situation and must decide
//      the concept from the picture, never from a quiz idea.
//   2. One dhak quiz had 4 options: "exactly three" is now said in the quiz rules too.
//   3. Some correct answers were just the concept's name (mouse, leaf, polygon):
//      not allowed any more.
//   4. Some wrong options were silly (deep darkness, washing machine): every
//      wrong option must be something a Class 5-8 child could honestly believe.
// Length limits are unchanged from v3.6.
//
// Built on top of v3.6 by text replacement, so it stops with an error if v3.6
// is edited and a line below no longer matches.
// To ship it later: copy the full v3.7 prompt into api/analyze.js as PROMPT_V3
// and set promptVersion to "v3.7".

const { buildPromptV36 } = require("./prompt_v36.js");

const REPLACEMENTS = [
  // 1. No concrete example to copy; concept comes from the picture.
  [
    "Ask them to use its key fact in an everyday situation (after \"a lever lets a small effort move a heavy load\": \"To lift a heavier friend on a see-saw, where should you sit?\" - far from the middle / close to the middle / exactly in the middle). If no everyday situation fits, ask why it happens or what happens if something changes.",
    "Ask them to use its key fact in a situation from a child's own life - at home, at school, in the market or in the village - or ask why it happens or what happens if something changes. Invent a fresh situation that fits this concept. First decide the concept from the picture alone; never choose a concept because it makes a good quiz.",
  ],
  // 2 + 3. Exactly three options; the answer is never the concept's own name.
  [
    "- Exactly ONE option is correct.",
    "- Give exactly THREE options, never two or four. Exactly ONE option is correct. The correct option must not be the concept's own name or display_name: the child should have to think, not just spot the name.",
  ],
  // 4. Wrong options must be believable.
  [
    "- A child who does not know the answer must not be able to rule out a wrong option by common sense alone.",
    "- A child who does not know the answer must not be able to rule out a wrong option by common sense alone. Every wrong option must be something a Class 5-8 child could honestly believe; nothing silly, unrelated or of a different kind from the correct answer.",
  ],
];

function buildPromptV37(lang, langInstruction) {
  let p = buildPromptV36(lang, langInstruction);
  for (const [oldText, newText] of REPLACEMENTS) {
    if (!p.includes(oldText)) throw new Error("prompt_v37: v3.6 text not found; update REPLACEMENTS: " + oldText.slice(0, 60));
    p = p.replace(oldText, newText);
  }
  if (/see-saw/i.test(p)) throw new Error("prompt_v37: the see-saw example is still in the prompt");
  return p;
}

module.exports = { buildPromptV37 };
