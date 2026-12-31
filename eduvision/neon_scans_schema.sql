-- CurioX scan/event logging — Neon schema
-- Run this once in the Neon SQL editor (or via `psql "$DATABASE_URL" -f neon_scans_schema.sql`)
-- against the database you'll point DATABASE_URL at.

CREATE TABLE IF NOT EXISTS scans (
  id                      TEXT PRIMARY KEY,           -- scan_id generated client-side (crypto.randomUUID())
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  lang                    TEXT,                        -- en / hi / bn
  concept                 TEXT,
  confidence              REAL,
  subject                 TEXT,
  has_educational_content BOOLEAN,
  image_key               TEXT,                        -- R2 object key, e.g. scans/2026-09-17/<id>.jpg (NULL if the R2 write failed)
  diksha_hit              BOOLEAN,                      -- NULL until diksha.js runs (or never, for en/hi scans); TRUE = DIKSHA had content, FALSE = fell back to YouTube
  diksha_checked_at       TIMESTAMPTZ,
  -- added 15 Oct 2026 (see the migration below for an existing database)
  model                   TEXT,                        -- model the API reported using, e.g. claude-haiku-5-5
  prompt_version          TEXT,                        -- v1 / v2 / v3
  ai_ms                   INTEGER,                     -- ms spent in the Anthropic call (what the 3 s rule applies to)
  in_tokens               INTEGER,
  out_tokens              INTEGER                      -- includes any thinking tokens
);

-- Migration for a database whose scans table already exists (safe to run more than once).
-- Rows saved before this migration keep NULL in these columns.
ALTER TABLE scans
  ADD COLUMN IF NOT EXISTS model          TEXT,
  ADD COLUMN IF NOT EXISTS prompt_version TEXT,
  ADD COLUMN IF NOT EXISTS ai_ms          INTEGER,
  ADD COLUMN IF NOT EXISTS in_tokens      INTEGER,
  ADD COLUMN IF NOT EXISTS out_tokens     INTEGER;

CREATE INDEX IF NOT EXISTS idx_scans_created_at ON scans (created_at);
CREATE INDEX IF NOT EXISTS idx_scans_lang       ON scans (lang);

-- Pilot report: speed per model (the 3 s rule), using only rows saved after the migration.
--   SELECT model,
--          count(*)                                                  AS scans,
--          percentile_cont(0.5) WITHIN GROUP (ORDER BY ai_ms)        AS median_ms,
--          percentile_cont(0.95) WITHIN GROUP (ORDER BY ai_ms)       AS p95_ms,
--          count(*) FILTER (WHERE ai_ms > 3000)                      AS over_3s
--   FROM scans WHERE ai_ms IS NOT NULL GROUP BY model;

-- Backlog C1 (3 Nov 2026): blank-video logging. youtube_hit is set by api/youtube.js:
-- TRUE = YouTube found a video, FALSE = it found none or failed, NULL = YouTube was not
-- needed (DIKSHA found one) or the scan predates this. Safe to run more than once.
ALTER TABLE scans
  ADD COLUMN IF NOT EXISTS youtube_hit        BOOLEAN,
  ADD COLUMN IF NOT EXISTS youtube_checked_at TIMESTAMPTZ;

-- Pilot student codes (21 Nov 2026). Safe to run more than once.
-- Only codes are stored here; the code-to-name list stays with each school.
CREATE TABLE IF NOT EXISTS pilot_students (
  student_code TEXT PRIMARY KEY,                       -- e.g. AGS-023 (upper case)
  school_code  TEXT NOT NULL,                          -- e.g. AGS
  grade        INTEGER,                                -- 5-10
  cohort       TEXT,                                   -- e.g. pilot1
  active       BOOLEAN NOT NULL DEFAULT TRUE,          -- set FALSE if a child leaves the pilot
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE scans
  ADD COLUMN IF NOT EXISTS student_code TEXT,          -- as typed (normalised); NULL outside the pilot
  ADD COLUMN IF NOT EXISTS school_code  TEXT;          -- from pilot_students; NULL if the code is unknown

CREATE INDEX IF NOT EXISTS idx_scans_student_code ON scans (student_code);
CREATE INDEX IF NOT EXISTS idx_scans_school_code  ON scans (school_code);

-- Loading codes (example; replace with the real cohort):
--   INSERT INTO pilot_students (student_code, school_code, grade, cohort) VALUES
--     ('AGS-001','AGS',6,'pilot1'), ('AGS-002','AGS',6,'pilot1')
--   ON CONFLICT (student_code) DO NOTHING;
--
-- Weekly typo check (codes that do not match any pilot student):
--   SELECT student_code, count(*) FROM scans
--   WHERE student_code IS NOT NULL AND school_code IS NULL GROUP BY 1;
--
-- Scans per student (pilot usage report):
--   SELECT school_code, student_code, count(*) AS scans,
--          count(DISTINCT created_at::date) AS active_days
--   FROM scans WHERE school_code IS NOT NULL GROUP BY 1,2 ORDER BY 1,2;

-- Quiz logging for the pilot (12 Dec 2026). Safe to run more than once.
-- analyze.js saves the quiz with the scan; api/quiz.js adds the child's choices.
-- Choices and quiz_answer_index are positions (0-2) in quiz_options, as shown to the child.
ALTER TABLE scans
  ADD COLUMN IF NOT EXISTS description       TEXT,
  ADD COLUMN IF NOT EXISTS quiz_question     TEXT,        -- NULL = no quiz for this scan
  ADD COLUMN IF NOT EXISTS quiz_options      JSONB,       -- ["...","...","..."]
  ADD COLUMN IF NOT EXISTS quiz_answer_index SMALLINT,    -- the correct option
  ADD COLUMN IF NOT EXISTS quiz_retry        TEXT,        -- NULL = no retry needed, 'worked' or 'failed'
  ADD COLUMN IF NOT EXISTS quiz_choice_1     SMALLINT,    -- first tap; NULL = quiz not answered
  ADD COLUMN IF NOT EXISTS quiz_choice_2     SMALLINT,    -- second tap, only after a wrong first one
  ADD COLUMN IF NOT EXISTS quiz_answered_at  TIMESTAMPTZ;

-- Quiz difficulty (pilot students only): % right on the first and within two tries.
--   SELECT s.prompt_version, s.lang, p.grade,
--          count(*)                                                                  AS answered,
--          round(100.0 * avg((s.quiz_choice_1 = s.quiz_answer_index)::int))          AS pct_first_try,
--          round(100.0 * avg((s.quiz_answer_index = s.quiz_choice_1
--                OR coalesce(s.quiz_answer_index = s.quiz_choice_2, FALSE))::int))   AS pct_within_two
--   FROM scans s JOIN pilot_students p ON p.student_code = s.student_code
--   WHERE s.quiz_choice_1 IS NOT NULL GROUP BY 1,2,3 ORDER BY 1,2,3;
--
-- 20 random quizzes from the last week, to read for fairness:
--   SELECT concept, description, quiz_question, quiz_options,
--          quiz_options ->> quiz_answer_index::int AS correct, quiz_options ->> quiz_choice_1::int AS child_chose
--   FROM scans WHERE quiz_choice_1 IS NOT NULL AND created_at > now() - interval '7 days'
--   ORDER BY random() LIMIT 20;
--
-- How often the quiz retry was needed, and whether it worked:
--   SELECT coalesce(quiz_retry, 'not needed') AS retry, count(*) FROM scans
--   WHERE prompt_version = 'v3.8' GROUP BY 1;

-- Tracker #30 (28 Dec 2026): which YouTube video the app played for the scan.
-- Set by api/youtube.js together with youtube_hit; NULL when there was no YouTube
-- video (none suitable, or DIKSHA had one). Safe to run more than once.
ALTER TABLE scans
  ADD COLUMN IF NOT EXISTS youtube_video_id    TEXT,   -- open as https://youtu.be/<id>
  ADD COLUMN IF NOT EXISTS youtube_video_title TEXT;

-- Videos played in the last week, to check by eye:
--   SELECT created_at, lang, concept, youtube_video_title, 'https://youtu.be/' || youtube_video_id AS link
--   FROM scans WHERE youtube_video_id IS NOT NULL AND created_at > now() - interval '7 days'
--   ORDER BY created_at DESC;

-- Tracker #31 (28 Dec 2026): how the scan's picture was taken. Set by api/capture.js.
-- Safe to run more than once.
ALTER TABLE scans
  ADD COLUMN IF NOT EXISTS capture_method TEXT,      -- photo = real photo; frame = video frame (phone cannot take photos); frame_fallback = photo failed or was too slow
  ADD COLUMN IF NOT EXISTS capture_width  INTEGER,   -- size before scaling down to 896
  ADD COLUMN IF NOT EXISTS capture_height INTEGER,
  ADD COLUMN IF NOT EXISTS capture_ms     INTEGER;   -- from the tap to the picture being ready to send

-- Photo or video frame, and the delay it adds:
--   SELECT capture_method, count(*) AS scans,
--          percentile_cont(0.5)  WITHIN GROUP (ORDER BY capture_ms) AS median_ms,
--          percentile_cont(0.95) WITHIN GROUP (ORDER BY capture_ms) AS p95_ms,
--          max(capture_width) AS max_width, round(avg(in_tokens)) AS avg_in_tokens
--   FROM scans WHERE capture_method IS NOT NULL GROUP BY 1;
