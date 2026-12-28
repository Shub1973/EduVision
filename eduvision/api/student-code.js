// api/student-code.js
// Vercel Serverless Function — is this pilot student code real?
// Added 28 Dec 2026 (Tracker #30): on 24 Dec 21 scans went in under a mistyped
// code (TEXT-001 for TEST-001), which the app had accepted with "Code saved".
//
// index.html calls this before it saves a code, typed or from a QR card (?code=).
//   200 { valid: true }   the code is active in pilot_students
//   200 { valid: false }  it is not (unknown, inactive or badly formed)
//   503                   it could not be checked; the app asks the child to try again
// Nothing else about the student is returned.

const { getSql } = require("./_lib/db");

const STUDENT_CODE_RE = /^[A-Z0-9-]{3,16}$/;   // same rule as index.html and analyze.js

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const code = String((req.body && req.body.code) || "").trim().toUpperCase();
  if (!STUDENT_CODE_RE.test(code)) return res.status(200).json({ valid: false });

  try {
    const sql = getSql();
    if (!sql) throw new Error("DATABASE_URL is not set");
    const rows = await sql`SELECT 1 FROM pilot_students WHERE student_code = ${code} AND active`;
    if (!rows.length) console.warn(`STUDENT_CODE_REJECTED ${code}`);
    return res.status(200).json({ valid: rows.length > 0 });
  } catch (e) {
    console.error("STUDENT_CODE_CHECK_FAILED", e.message);
    return res.status(503).json({ error: "Could not check the code" });
  }
};
