// api/capture.js
// Vercel Serverless Function — saves how a scan's picture was taken on its Neon row.
// Added 28 Dec 2026 (Tracker #31), to see which phones take a real photo and how
// long that takes.
//
// index.html calls this in the background once /api/analyze has answered, because
// analyze.js creates the row. The reply is never shown to the child: a failure
// here changes nothing.

const { logCapture } = require("./_lib/scanLogger");

const METHODS = ["photo", "frame", "frame_fallback"];
const wholeNumber = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { scan_id, method, width, height, ms } = req.body || {};
  const valid = typeof scan_id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(scan_id) &&
                METHODS.includes(method) && wholeNumber(width, 1, 30000) && wholeNumber(height, 1, 30000) &&
                wholeNumber(ms, 0, 120000);
  if (!valid) {
    return res.status(400).json({ error: "Expected scan_id, method, width, height and ms" });
  }

  try {
    await logCapture(scan_id, { method, width, height, ms });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("CAPTURE_LOG_FAILED", e.message);
    return res.status(500).json({ error: "Could not save the capture details" });
  }
};
