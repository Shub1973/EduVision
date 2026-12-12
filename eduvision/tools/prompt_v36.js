// Prompt v3.6 — EXPERIMENT for tools/replay_compare.js (api/analyze.js is NOT touched).
// Action #11 (quiz difficulty pass), drafted 10 Dec 2026.
//
// v3.6 = v3.5 (tools/prompt_v35.js, 1 Nov: drum cue for hi/en, Hindi textbook
// terms, "count, then shorten", no other religion's festival, no negative
// questions, never ask about this particular picture)
//   + the v3.4.1 storage-media line (CD, pen drive), which v3.5 was built before
//   + quiz questions that test UNDERSTANDING, not recall of the description:
//     the child uses the key fact in an everyday situation
//   + a little more room for that: question 14 words (bn/hi), 18 (en);
//     options 4 words (bn/hi), 6 (en). The app stacks options one per line,
//     so longer options still fit on a phone.
//
// Built on top of v3.5 by text replacement (like prompt_v341.js), so it stops
// with an error if v3.5 is ever edited and a line below no longer matches.
// To ship it later: copy the full v3.6 prompt into api/analyze.js as PROMPT_V3
// and set promptVersion to "v3.6".

const { buildPromptV35 } = require("./prompt_v35.js");

const REPLACEMENTS = [
  // 1. Storage media from v3.4.1 (live since 3 Nov).
  [
    "- computing: program code, flowcharts, and computer hardware such as a keyboard or a scanner",
    "- computing: program code, flowcharts, and computer hardware and storage such as a keyboard, a scanner, a CD or a pen drive",
  ],
  // 2. First quiz rule: apply the fact, don't repeat it.
  [
    "- Ask about a general fact the description states. Never ask about this particular picture: no \"in this picture/diagram/equation\", no solving the equation shown, no reading a value, colour, label or position off the image. The question must name the exact situation (for example \"outside the magnet\") so only one option can be right.",
    "- Pitch the question at a Class 5-8 student. Test understanding, not recall: do not ask the student to repeat the description. Ask them to use its key fact in an everyday situation (after \"a lever lets a small effort move a heavy load\": \"To lift a heavier friend on a see-saw, where should you sit?\" - far from the middle / close to the middle / exactly in the middle). If no everyday situation fits, ask why it happens or what happens if something changes.\n- Never ask about this particular picture: no \"in this picture/diagram/equation\", no solving the equation shown, no reading a value, colour, label or position off the image. The question must name the exact situation so only one option can be right.",
  ],
  // 3. Wrong options: add "the reverse direction" as a source of misconceptions.
  [
    "Each wrong option must be tempting to a student who half understands: a common misconception, or a closely related term, part, step or direction from the same topic.",
    "Each wrong option must be what a student who half understands would pick: a common misconception, the reverse direction, or a neighbouring term, part or step from the same topic.",
  ],
  // 4. Culture items: what it is used for, when, or where it comes from.
  [
    "Prefer asking how it is made, played or used over asking which festival it belongs to.",
    "Prefer asking how it is made, played or used, when, or where it comes from, over asking which festival it belongs to.",
  ],
  // 5. Fairness: the child must be able to answer from the description + daily life.
  [
    "- Be fair: no trick wording, no \"all of the above\"",
    "- Be fair: the description plus everyday experience must be enough to answer. No trick wording, no \"all of the above\"",
  ],
];

// Question and option limits (description limits stay as in v3.5).
const LIMITS = {
  bn: { q: [10, 14], opt: [3, 4] },
  hi: { q: [12, 14], opt: [3, 4] },
  en: { q: [15, 18], opt: [5, 6] },
};

function buildPromptV36(lang, langInstruction) {
  let p = buildPromptV35(lang, langInstruction);

  for (const [oldText, newText] of REPLACEMENTS) {
    if (!p.includes(oldText)) throw new Error("prompt_v36: v3.5 text not found; update REPLACEMENTS: " + oldText.slice(0, 60));
    p = p.replace(oldText, newText);
  }

  const L = LIMITS[lang] || LIMITS.en;
  const qOld = `- question: ${L.q[0]} words maximum`;
  const oOld = `- options: exactly THREE, each ${L.opt[0]} words maximum`;
  if (!p.includes(qOld) || !p.includes(oOld)) throw new Error("prompt_v36: v3.5 length limits not found for " + lang);
  p = p.replace(qOld, `- question: ${L.q[1]} words maximum`)
       .replace(oOld, `- options: exactly THREE, each ${L.opt[1]} words maximum`);

  return p;
}

module.exports = { buildPromptV36 };
