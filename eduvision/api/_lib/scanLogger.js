// api/_lib/scanLogger.js
// Closes the instrumentation gap documented in curiox-codebase-reference.md:
// every scan writes a metadata row to Neon (and, for active pilot students only,
// its image to R2); diksha.js
// updates that row with hit-vs-fallback once it knows the answer.
//
// scan_id is generated client-side in index.html (analyzeFrame()) and
// threaded through to both /api/analyze and /api/diksha so the two writes
// join on the same row. If a request arrives with no scan_id (e.g. an old
// cached frontend), analyze.js falls back to generating one server-side —
// that scan just won't have a matching diksha row, which is fine.
//
// Every function here is written to fail soft: if Neon/R2 aren't configured,
// or a write errors, the caller (analyze.js / diksha.js) logs it and moves
// on. Scan logging must never be the reason a child's scan fails.

const { getSql } = require("./db");
const { putScanImage } = require("./storage");

// Postgres error 42703 = "column does not exist". The new model/latency columns
// are added by the migration in neon_scans_schema.sql; until that has been run
// on the database, fall back to the original insert so no scan row is lost.
function isMissingColumn(e) {
  return !!e && (e.code === "42703" || /column .* does not exist/i.test(String(e.message || "")));
}
// Postgres error 42P01 = "relation does not exist" (pilot_students not created yet).
function isMissingTable(e) {
  return !!e && (e.code === "42P01" || /relation .* does not exist/i.test(String(e.message || "")));
}
const intOrNull = (n) => (Number.isFinite(n) ? Math.round(n) : null);

// Speed change (3 Nov 2026): the R2 photo upload used to start only after the
// AI had answered, adding 1.3-2.1 s to every scan. analyze.js now calls
// startImageUpload() before the AI call, so the upload runs in parallel with
// it; logScan() then only waits for whatever is left of the upload and writes
// the small Neon row. An upload error no longer loses the row: it is saved
// with image_key null.
//
// Pilot students only (12 Dec 2026): a photo is saved only if the scan's student
// code is active in pilot_students. No code, an unknown or inactive code, or a
// failed lookup all mean the photo is NOT saved. The lookup also runs in parallel
// with the AI call, so it adds no wait in the normal case.
function startImageUpload(scanId, imageBase64, mediaType, studentCode) {
  const sql = getSql();
  if (!sql || !studentCode) return null; // logging not configured, or not a pilot scan
  const ext = mediaType === "image/png" ? "png" : "jpg";
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD, UTC
  const imageKey = `scans/${date}/${scanId}.${ext}`;
  const done = isActivePilotStudent(sql, studentCode).then((active) =>
    active ? putScanImage(imageKey, imageBase64, mediaType) : false
  ).catch((e) => {
    console.error("SCAN_IMAGE_UPLOAD_FAILED", e.message);
    return false;
  });
  return { imageKey, done };
}

// Never throws: if the lookup fails, the answer is "no", so no photo is saved.
async function isActivePilotStudent(sql, studentCode) {
  try {
    const rows = await sql`SELECT 1 FROM pilot_students WHERE student_code = ${studentCode} AND active`;
    return rows.length > 0;
  } catch (e) {
    console.error("PILOT_LOOKUP_FAILED photo not saved:", e.message);
    return false;
  }
}

async function logScan({ scanId, lang, parsed, model, promptVersion, aiMs, inTokens, outTokens, imageUpload, studentCode, quizRetry }) {
  const sql = getSql();
  if (!sql) return; // DATABASE_URL not set yet — no-op by design

  // Wait for the photo upload (normally already finished, since it started
  // before the AI call) so the row is honest about it: image_key null if the
  // upload failed or was skipped (not an active pilot student), rather than
  // pointing at nothing. Never start an upload here: a skipped one must stay skipped.
  const stored = imageUpload ? await imageUpload.done : false;
  const imageKey = imageUpload ? imageUpload.imageKey : null;

  const concept    = parsed.concept || null;
  const confidence = typeof parsed.confidence === "number" ? parsed.confidence : null;
  const subject    = parsed.subject || null;
  const hasContent = !!parsed.has_educational_content;
  const key        = stored ? imageKey : null;

  // Quiz logging (12 Dec 2026): the quiz exactly as the child sees it, i.e. after
  // analyze.js has shuffled the options, so the choices saved later by
  // logQuizAnswer() match it. Until the quiz migration in neon_scans_schema.sql has
  // been run, this falls through to the insert below and the quiz is not saved.
  const quiz = parsed.quiz_question || null;
  try {
    await sql`
      INSERT INTO scans (
        id, lang, concept, confidence, subject, has_educational_content, image_key,
        model, prompt_version, ai_ms, in_tokens, out_tokens,
        student_code, school_code,
        description, quiz_question, quiz_options, quiz_answer_index, quiz_retry
      ) VALUES (
        ${scanId}, ${lang || null}, ${concept}, ${confidence}, ${subject}, ${hasContent}, ${key},
        ${model || null}, ${promptVersion || null}, ${intOrNull(aiMs)}, ${intOrNull(inTokens)}, ${intOrNull(outTokens)},
        ${studentCode || null},
        (SELECT school_code FROM pilot_students WHERE student_code = ${studentCode || null} AND active),
        ${parsed.description || null}, ${quiz ? quiz.question || null : null},
        ${quiz ? JSON.stringify(quiz.options) : null}::jsonb, ${quiz ? intOrNull(quiz.answer_index) : null},
        ${quizRetry || null}
      )
      ON CONFLICT (id) DO NOTHING
    `;
    return;
  } catch (e) {
    if (!isMissingColumn(e) && !isMissingTable(e)) throw e;
    console.warn("SCAN_LOG_NO_QUIZ_SCHEMA run the quiz migration in neon_scans_schema.sql; saving the row without the quiz");
  }

  // Pilot student code (21 Nov 2026). school_code is looked up from
  // pilot_students in the same INSERT, so there is no extra round trip. An
  // unknown code is still saved, with school_code NULL, so typos can be traced.
  // Until the pilot migration in neon_scans_schema.sql has been run, this falls
  // through to the insert below and the row is saved without the code.
  try {
    await sql`
      INSERT INTO scans (
        id, lang, concept, confidence, subject, has_educational_content, image_key,
        model, prompt_version, ai_ms, in_tokens, out_tokens,
        student_code, school_code
      ) VALUES (
        ${scanId}, ${lang || null}, ${concept}, ${confidence}, ${subject}, ${hasContent}, ${key},
        ${model || null}, ${promptVersion || null}, ${intOrNull(aiMs)}, ${intOrNull(inTokens)}, ${intOrNull(outTokens)},
        ${studentCode || null},
        (SELECT school_code FROM pilot_students WHERE student_code = ${studentCode || null} AND active)
      )
      ON CONFLICT (id) DO NOTHING
    `;
    return;
  } catch (e) {
    if (!isMissingColumn(e) && !isMissingTable(e)) throw e;
    console.warn("SCAN_LOG_NO_PILOT_SCHEMA run the pilot migration in neon_scans_schema.sql; saving the row without student_code");
  }

  try {
    // model, prompt_version, ai_ms (time in the Anthropic call), in_tokens and
    // out_tokens are what let the pilot report real speed and cost per scan.
    await sql`
      INSERT INTO scans (
        id, lang, concept, confidence, subject, has_educational_content, image_key,
        model, prompt_version, ai_ms, in_tokens, out_tokens
      ) VALUES (
        ${scanId}, ${lang || null}, ${concept}, ${confidence}, ${subject}, ${hasContent}, ${key},
        ${model || null}, ${promptVersion || null}, ${intOrNull(aiMs)}, ${intOrNull(inTokens)}, ${intOrNull(outTokens)}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    console.warn("SCAN_LOG_LEGACY_SCHEMA run the model/latency migration in neon_scans_schema.sql; saving the row without those columns");
    await sql`
      INSERT INTO scans (
        id, lang, concept, confidence, subject, has_educational_content, image_key
      ) VALUES (
        ${scanId}, ${lang || null}, ${concept}, ${confidence}, ${subject}, ${hasContent}, ${key}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }
}

// hit = true  → DIKSHA returned relevant videos
// hit = false → fell back to YouTube, whether from a clean 404 or a DIKSHA error
async function logDikshaResult(scanId, hit) {
  const sql = getSql();
  if (!sql || !scanId) return;

  await sql`
    UPDATE scans
    SET diksha_hit = ${hit}, diksha_checked_at = now()
    WHERE id = ${scanId}
  `;
}

// Backlog C1 (3 Nov 2026): record whether YouTube found a video for this scan.
// hit = true  → YouTube returned videos (or a cached result)
// hit = false → YouTube returned nothing or failed. If diksha_hit is not TRUE
//               as well, the child saw no video at all (a "blank video").
// The two columns come from the C1 migration in neon_scans_schema.sql; until it
// has been run this logs a warning and skips, so nothing else is affected.
// Tracker #30 (28 Dec 2026): video = { id, title } of the video the app plays, so
// a wrong one can be found later; NULL on a miss. Until that migration has been
// run, youtube_hit is still saved, without the video.
async function logYoutubeResult(scanId, hit, video = null) {
  const sql = getSql();
  if (!sql || !scanId) return;
  try {
    await sql`
      UPDATE scans
      SET youtube_hit = ${hit}, youtube_checked_at = now(),
          youtube_video_id = ${video ? video.id : null}, youtube_video_title = ${video ? video.title : null}
      WHERE id = ${scanId}
    `;
    return;
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    console.warn("YOUTUBE_LOG_NO_VIDEO_COLUMNS run the Tracker #30 migration in neon_scans_schema.sql; saving youtube_hit only");
  }
  try {
    await sql`
      UPDATE scans
      SET youtube_hit = ${hit}, youtube_checked_at = now()
      WHERE id = ${scanId}
    `;
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    console.warn("YOUTUBE_LOG_SKIPPED run the C1 migration in neon_scans_schema.sql (youtube_hit, youtube_checked_at)");
  }
}

// Quiz logging (12 Dec 2026): the options the child tapped, first and second try.
// choices = [first] or [first, second], as positions in quiz_options. Only the
// child's first go is kept: COALESCE never overwrites a saved choice.
async function logQuizAnswer(scanId, choices) {
  const sql = getSql();
  if (!sql || !scanId) return;
  const [first, second = null] = choices;
  try {
    await sql`
      UPDATE scans
      SET quiz_choice_1    = COALESCE(quiz_choice_1, ${first}),
          quiz_choice_2    = COALESCE(quiz_choice_2, ${second}),
          quiz_answered_at = COALESCE(quiz_answered_at, now())
      WHERE id = ${scanId} AND quiz_question IS NOT NULL
    `;
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    console.warn("QUIZ_LOG_SKIPPED run the quiz migration in neon_scans_schema.sql");
  }
}

// Tracker #31 (28 Dec 2026): how the picture was taken. width/height are the size
// before the app scales it down; ms is from the tap to the picture being ready.
async function logCapture(scanId, { method, width, height, ms }) {
  const sql = getSql();
  if (!sql || !scanId) return;
  try {
    await sql`
      UPDATE scans
      SET capture_method = ${method}, capture_width = ${width}, capture_height = ${height}, capture_ms = ${ms}
      WHERE id = ${scanId}
    `;
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    console.warn("CAPTURE_LOG_SKIPPED run the Tracker #31 migration in neon_scans_schema.sql");
  }
}

module.exports = { logScan, startImageUpload, logDikshaResult, logYoutubeResult, logQuizAnswer, logCapture };
