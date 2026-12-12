// api/quiz.js
// Vercel Serverless Function — saves a child's quiz answer on the scan's Neon row.
// Added 12 Dec 2026 for the pilot, to see whether quizzes are too easy or too hard.
//
// index.html calls this in the background after each tap, with every option tapped
// so far: [1] after the first tap, [1, 0] after the second. The quiz itself is saved
// by analyze.js, so whether a choice was right is worked out in SQL, not sent by
// the phone. The reply is never shown to the child: a failure here changes nothing.

const { logQuizAnswer } = require("./_lib/scanLogger");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { scan_id, choices } = req.body || {};
  const validId = typeof scan_id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(scan_id);
  const validChoices = Array.isArray(choices) && (choices.length === 1 || choices.length === 2) &&
                       choices.every((c) => Number.isInteger(c) && c >= 0 && c <= 2);
  if (!validId || !validChoices) {
    return res.status(400).json({ error: "Expected scan_id and one or two choices (0-2)" });
  }

  try {
    await logQuizAnswer(scan_id, choices);
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("QUIZ_LOG_FAILED", e.message);
    return res.status(500).json({ error: "Could not save the answer" });
  }
};
