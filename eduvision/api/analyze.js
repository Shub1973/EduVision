// api/analyze.js
// Vercel Serverless Function — Secure proxy for Anthropic Vision API
// The ANTHROPIC_API_KEY environment variable is set in the Vercel dashboard,
// never exposed to the browser.

const Anthropic = require("@anthropic-ai/sdk");
const crypto = require("crypto");
const { logScan, startImageUpload } = require("./_lib/scanLogger");
const { checkQuizFaith } = require("./_lib/quizGuard");
// The live prompt (v3.8). tools/replay_compare.js --prompt v3.8 uses the same file,
// so there is only one copy. prompt_v38.js builds on prompt_v37.js, prompt_v36.js and
// prompt_v35.js: all four must be in git, or every scan fails after a deploy.
const { buildPromptV38 } = require("../tools/prompt_v38.js");

// ─── Model ────────────────────────────────────────────────────────────────────
// Chosen 15 Oct 2026 from a 35-photo replay: Haiku 5.5 answered in a median of
// 2.0 s against 3.9 s for Sonnet 5, was at least as accurate, and costs about
// 1/22 as much per scan.
//
// Haiku 5.5 MUST run with thinking off and effort low (set where the request is
// built, further down). Its defaults think before answering, and thinking tokens
// count against max_tokens: with the defaults about 1 in 4 replies were cut off
// mid-JSON and most scans took over 3 s. Never swap in the model name alone.
//
// FALLBACK: to go back to Sonnet 5, comment out the Haiku line and uncomment the
// Sonnet line. The Haiku-only settings are skipped automatically for Sonnet.
const MODEL = "claude-haiku-5-5";
// const MODEL = "claude-sonnet-5";   // fallback: what CurioX launched on

// ─── In-memory rate limiter ───────────────────────────────────────────────────
// Vercel functions are stateless, so this resets per cold start.
// For persistent rate limiting across instances, swap this for
// a Vercel KV (Redis) store — see comments below.
const ipHits = new Map(); // ip → { count, windowStart }

// Tunable from the Vercel env without a redeploy.
// The default is sized for a CLASSROOM, not a single user: a whole school sits
// behind one public IP (NAT), so every student shares this budget. 100 students
// at ~4 scans/min needs ~400. The old value of 20 would have throttled a class
// almost immediately. See the note at the bottom of this file before "fixing"
// the limiter with Vercel KV - making it correct also makes it stricter.
const RATE_LIMIT   = Number(process.env.RATE_LIMIT) || 400;
const WINDOW_MS    = 60_000; // 1 minute window

function isRateLimited(ip) {
  const now  = Date.now();
  const data = ipHits.get(ip);

  if (!data || now - data.windowStart > WINDOW_MS) {
    ipHits.set(ip, { count: 1, windowStart: now });
    return false;
  }
  if (data.count >= RATE_LIMIT) return true;
  data.count++;
  return false;
}

// ─── CORS headers ─────────────────────────────────────────────────────────────
const CORS = {
  "Access-Control-Allow-Origin":  "*",   // tighten to your domain in production
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// ─── Main handler ─────────────────────────────────────────────────────────────
module.exports = async function handler(req, res) {
  // Preflight
  if (req.method === "OPTIONS") {
    return res.status(200).set(CORS).end();
  }

  Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v));

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Rate limit by IP
  const ip =
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    "unknown";

  if (isRateLimited(ip)) {
    // Nothing else records throttling: the frontend shows a toast and silently
    // drops the scan, so without this line a pilot could be rate-limited and the
    // only signal would be a teacher mentioning it. Search Vercel logs for
    // RATE_LIMIT_HIT. The IP is hashed - children's network addresses should not
    // sit in logs, and a stable pseudonym is enough to count distinct networks.
    const ipRef = crypto.createHash("sha256").update(String(ip)).digest("hex").slice(0, 8);
    console.warn(
      `RATE_LIMIT_HIT ip=${ipRef} limit=${RATE_LIMIT} window_ms=${WINDOW_MS} lang=${req.body?.lang || "?"}`
    );
    return res.status(429).json({
      error: "Too many requests. Please wait a moment before scanning again.",
    });
  }

  // Validate request body
  // student_class: from the pilot link (?class=5); only the v3.8 prompt uses it.
  const { imageBase64, mediaType = "image/jpeg", lang = "en", scan_id, student_code, student_class } = req.body || {};

  // Pilot student code (added 21 Nov 2026), e.g. "AGS-023". The app asks for it
  // once and sends it with every scan. Only the code is stored - the code-to-name
  // list stays with the school. A missing or malformed code never blocks a scan:
  // it is simply saved as NULL. See normalizeStudentCode() below.
  const studentCode = normalizeStudentCode(student_code);

  if (!imageBase64) {
    return res.status(400).json({ error: "Missing imageBase64 field" });
  }

  // Size guard — reject frames over ~2 MB (base64)
  if (imageBase64.length > 2_800_000) {
    return res.status(413).json({ error: "Image too large. Max ~2 MB." });
  }

  // Call Anthropic — key lives only here on the server
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const LANG_NAMES = {
    hi: "Hindi (Devanagari script)",
    bn: "Bengali (Bangla script)",
  };
  const langInstruction = LANG_NAMES[lang]
    ? `Return "display_name", "description" and all quiz fields in ${LANG_NAMES[lang]}, in simple language a school student understands. Keep "concept" in English (it is used for search).`
    : 'Return "display_name", "description" and all quiz fields in English.';

  // ─── Prompt versions ──────────────────────────────────────────────────────
  // V1 is the original (~868 input tokens). V2 is trimmed (~300) and adds
  // explicit output-length caps. V3 (the default 15 Oct - Dec 2026) is the
  // prompt tested with Haiku 5.5, plus tougher-but-fair quiz distractors.
  // The default is now v3.8 (quiz difficulty pass), in tools/prompt_v38.js.
  //
  // Why: after capping the uploaded image at 896x504, OUTPUT tokens were
  // 55-61% of the cost of a scan (360 tok English / 463 Hindi at $10/MTok,
  // vs 1,444-1,494 input tokens at $2/MTok). max_tokens:800 was never the
  // binding constraint - the prompt's own verbosity requirements were.
  //
  // Prompt caching is deliberately NOT used: Sonnet 5 requires a 1,024-token
  // minimum to cache and this prompt is below it, so cache_control would be
  // silently ignored. (Haiku 4.5's minimum is 4,096 - further out of reach.)
  //
  // Set PROMPT_VERSION=v1, v2 or v3 in the Vercel env to fall back (then redeploy
  // so the new value is picked up). v3 is the previous live prompt, v3.4.1.
  const PROMPT_V1 = `You are an educational concept detector for a real-time learning app.
Look at this camera frame and identify the most prominent educational concept visible.
This could be a physical object (lever, pulley, magnet, drawing compass), a diagram (fraction bar, cell diagram, circuit), text on a board, or a recognisable scene.

${langInstruction}

Respond ONLY with a valid JSON object — no markdown, no preamble:
{
  "concept": "lowercase concept key in English (e.g. lever, fractions, photosynthesis, drawing compass)",
  "display_name": "Friendly name in the requested language",
  "description": "2 sentence explanation for a student in the requested language",
  "confidence": 0.90,
  "subject": "subject area (Physics / Biology / Mathematics / Geography etc.)",
  "related_topics": ["topic1","topic2","topic3"],
  "has_educational_content": true,
  "quiz_question": {
    "question": "A conceptual question in the requested language that tests UNDERSTANDING, not just recognition. Use 'why' or 'how' framing where possible. The question must require knowledge of the concept to answer correctly — it should NOT be answerable by common sense or process of elimination alone.",
    "options": ["Option A", "Option B", "Option C"],
    "answer_index": 0
  }
}

STRICT RULES FOR quiz_question:
1. All 3 options must be PLAUSIBLE — a student who hasn't watched the video should find all 3 believable, not obviously wrong.
2. The wrong options must be CLOSELY RELATED to the concept — common misconceptions, similar-sounding terms, or partially correct ideas. Never use absurd or unrelated distractors.
3. The question must test a SPECIFIC DETAIL or mechanism from the concept — not just the definition. For example, instead of "What is photosynthesis?", ask "Which gas is released as a byproduct of photosynthesis?" with options like Oxygen / Carbon Dioxide / Nitrogen.
4. Avoid questions where one option is obviously longer or more detailed than others — keep options similar in length.
5. The correct answer_index is 0-based (0 = first option is correct). Randomise which position the correct answer appears in.
6. Target difficulty: a student who watched the video attentively should get it right; a student who didn't watch should find all 3 options plausible.

If there is NO clear educational content (blank wall, random clutter, person's face), set has_educational_content to false, confidence below 0.4, and quiz_question to null.`;

  const PROMPT_V2 = `Identify the single most prominent educational concept in this camera frame: a physical object (lever, pulley, magnet, drawing compass), a diagram (fraction bar, cell, circuit), text on a board, or a recognisable scene.

${langInstruction}

Reply with ONLY this JSON object - no markdown, no preamble:
{"concept":"lowercase english key","display_name":"friendly name","description":"...","confidence":0.9,"subject":"Physics / Biology / Mathematics / Geography / Chemistry / etc","related_topics":["a","b","c"],"has_educational_content":true,"quiz_question":{"question":"...","options":["A","B","C"],"answer_index":0}}

LENGTH LIMITS - keep every field tight:
- description: ONE sentence, 25 words maximum
- question: 20 words maximum
- each option: 6 words maximum, and all three similar in length
- related_topics: exactly 3, one or two words each

QUIZ RULES:
- Test a specific mechanism or detail, never the definition. Not "What is photosynthesis?" but "Which gas does photosynthesis release?"
- All 3 options must look plausible to a student who has not studied the topic: use common misconceptions or closely related terms. Never absurd or unrelated distractors.

If there is no clear educational content (blank wall, random clutter, a person's face): set has_educational_content false, confidence below 0.4, and quiz_question null.`;

  // ─── Prompt V3 (v3.4, live from 21 Oct 2026; now only the v3 fallback) ─────
  // v3.4 = the 15 Oct v3 prompt plus the fixes from the Bengali internal review
  // (21 Oct 2026): a guarded Bengali culture glossary (dhak vs dhol, Bankura
  // horse etc.), more Bengali textbook terms, textbook-exact descriptions
  // (lever, screw), self-contained quiz questions, same-tradition distractors
  // for culture items, exactly three options, and a 15-word Bengali/Hindi
  // description limit (was 12). Replay on the 35 Bengali photos: both drums
  // named dhak, 0-1/35 over 3 s, about $0.00037 per scan.
  // Previous version: api/analyze.js.bak_v3 (gitignored) and git history.
  // tools/replay_compare.js reads everything from LANG_NAMES down to the
  // `const prompt` line below, so test changes with:  --prompt prod
  // v3.4.1 (3 Nov 2026): storage media (a CD, a pen drive) added to the computing
  // examples. Before this a CD was recognised only in Bengali (backlog B1).
  const TEXTBOOK_TERMS = {
    bn: 'Use Bengali-medium textbook terms, not transliterated English: কপিকল (pulley), ভগ্নাংশ (fraction), সালোকসংশ্লেষ (photosynthesis), কীলক (wedge), হেলানো তল (inclined plane), তালবাদ্য (percussion), বিক্রিয়ক (reactant), উৎপাদ (product), যান্ত্রিক সুবিধা (mechanical advantage), স্ক্রু (screw).',
    hi: 'Use the standard terms from Hindi-medium school textbooks, not transliterated English (for example: घिरनी for pulley, भिन्न for fraction, प्रकाश संश्लेषण for photosynthesis, उत्तोलक for lever).',
  };

  const BN_GLOSSARY = `
BENGALI NAMES: use one only when the object clearly matches its description; these are not hints about what is in the picture.
- Drums: ঢাক (dhak) = big long barrel drum hung at the waist, two thin sticks, Durga Puja; ঢোল = smaller, rope-tightened, played by hand; খোল = clay kirtan drum, narrow ends; মাদল = folk drum.
- Other instruments: একতারা = one-string Baul instrument.
- Puja items: ধুনুচি = clay incense burner; শঙ্খ = conch; শাঁখা = conch-shell bangles; আলপনা = rice-paste floor art; ডাকের সাজ = silver-foil idol decoration; শোলার কাজ = white pith craft. Name an idol's goddess from her signs (দুর্গা, কালী, সরস্বতী, লক্ষ্মী).
- Crafts: বাঁকুড়ার ঘোড়া = terracotta horse; বিষ্ণুপুরের টেরাকোটা = terracotta temple panels; কালীঘাটের পট, পটচিত্র = folk paintings; কাঁথা = embroidered quilt.
- Nature: কাশফুল = white kans grass flowers; চালতা, বেল = Bengal fruits.
- Places: হাওড়া ব্রিজ, ভিক্টোরিয়া মেমোরিয়াল, শহীদ মিনার.
- People (রবীন্দ্রনাথ, বিদ্যাসাগর, নেতাজী, নজরুল): only if a caption or name plate says so; never from a face.`;

  const V3_LIMITS = (lang === "bn" || lang === "hi")
    ? { name: 3, desc: 15, q: 10, opt: 3 }
    : { name: 4, desc: 18, q: 15, opt: 5 };

  const PROMPT_V3 = `Identify the educational concept in this camera frame. A concept counts when the main subject of the picture is clearly visible and is something taught or studied in school or college, in ANY subject:
- science and maths: lever, pulley, magnet, circuit, cell, leaf, fraction bar, equation, polygon
- computing: program code, flowcharts, and computer hardware and storage such as a keyboard, a scanner, a CD or a pen drive
- how everyday objects work: scissors, a lock, a tap, a zipper, a clock, a coin
- languages and literature: a word puzzle, a poem, a page of text in a textbook
- history, civics and geography: a map, a flag, a monument, a national day, the freedom struggle
- art, culture and traditions: a festival or idol, a handicraft or sculpture, a musical instrument

Name only what you can actually see, and name it specifically. Do not stretch an object into a loosely related concept it is not an example of. A person, hand, face, street, vehicle, empty room or clutter on its own is not a concept; a recognisable cultural, historical or art object is. If nothing qualifies, answer "none".

${langInstruction}
Write ONLY in the requested language and script. Do not mix in words or characters from any other language (only "concept" and "subject" and "related_topics" stay in English).${TEXTBOOK_TERMS[lang] ? "\n" + TEXTBOOK_TERMS[lang] : ""}${lang === "bn" ? "\n" + BN_GLOSSARY : ""}

Reply with ONLY this JSON object - no markdown, no preamble:
{"concept":"lowercase english key","display_name":"friendly name","description":"...","confidence":0.9,"subject":"Physics / Biology / Mathematics / Computer Science / Language / History / Civics / Geography / Art & Culture / etc","related_topics":["a","b","c"],"has_educational_content":true,"quiz_question":{"question":"...","options":["A","B","C"],"answer_index":0}}

CONCEPT KEY: the general, standard English name, singular, lowercase, underscores for spaces (lever, pulley, magnet, fraction_bar, zipper, tabla, dhak, bar_graph). No suffixes such as _diagram, no "simple_machine_" prefix.

LENGTH LIMITS - hard limits, count the words:
- display_name: ${V3_LIMITS.name} words maximum
- description: ONE short sentence, ${V3_LIMITS.desc} words maximum, stating what it is or does exactly as a textbook would (a lever lets a small effort move a heavy load; a screw is an inclined plane in rolled-up form)
- question: ${V3_LIMITS.q} words maximum
- options: exactly THREE, each ${V3_LIMITS.opt} words maximum, all similar in length
- related_topics: exactly 3, one or two English words each

QUIZ RULES:
- Ask about a key fact the description states, not something read off the picture (value, colour, brand, count). The question must name the exact situation (for example "outside the magnet") so only one option can be right.
- Exactly ONE option is correct. Each wrong option must be tempting to a student who half understands: a common misconception, or a closely related term, part, step or direction from the same topic. All three options must be the same kind of thing, and the correct one must not be the longest or most detailed.
- A child who does not know the answer must not be able to rule out a wrong option by common sense alone. For culture items, take the wrong options from the same tradition (other Bengali instruments, other pujas or crafts); never use another religion's festival.
- Be fair: no trick wording, no "which is NOT", no "all of the above", no partly correct or overlapping options, no debatable facts, no absurd or joke options.
- answer_index is 0-based; vary which position is correct.

If no concept qualifies: concept "none", has_educational_content false, confidence below 0.4, display_name "None", description "", subject "General", related_topics [], quiz_question null.`;

  const prompt = process.env.PROMPT_VERSION === "v1" ? PROMPT_V1
               : process.env.PROMPT_VERSION === "v2" ? PROMPT_V2
               : process.env.PROMPT_VERSION === "v3" ? PROMPT_V3
               : buildPromptV38(lang, langInstruction, student_class);
  // Recorded with every scan so pilot data says which prompt produced it.
  const promptVersion = process.env.PROMPT_VERSION === "v1" ? "v1"
                      : process.env.PROMPT_VERSION === "v2" ? "v2"
                      : process.env.PROMPT_VERSION === "v3" ? "v3.4.1"
                      : "v3.8";

  // Speed change (3 Nov 2026): start saving the photo to R2 now, in parallel
  // with the AI call, instead of after it (that added 1.3-2.1 s per scan).
  // startImageUpload never throws; logScan below waits for it to finish.
  // Only pilot students' photos are saved: the student code must be active in
  // pilot_students (checked in startImageUpload). Every scan still gets its row.
  const scanId = scan_id || crypto.randomUUID();
  const imageUpload = startImageUpload(scanId, imageBase64, mediaType, studentCode);

  const tStart = Date.now();
  try {
    const params = {
      model:      MODEL,   // see "Model" at the top of this file
      max_tokens: 800,
      messages: [
        {
          role: "user",
          content: [
            {
              type:   "image",
              source: { type: "base64", media_type: mediaType, data: imageBase64 },
            },
            { type: "text", text: prompt },
          ],
        },
      ],
    };
    // Haiku 5.5 only: no thinking, low effort (the reason is at MODEL above).
    // Skipped for any other model, so the Sonnet 5 fallback sends what it always did.
    if (MODEL.startsWith("claude-haiku-5")) {
      params.thinking      = { type: "disabled" };
      params.output_config = { effort: "low" };
    }
    const message = await client.messages.create(params);
    let parsed = parseReply(message);
    let inTokens  = message.usage && message.usage.input_tokens;
    let outTokens = message.usage && message.usage.output_tokens;

    // ── One retry for a bad quiz ────────────────────────────────────────────
    // If the reply is not valid JSON, or its quiz is not three options with a
    // valid answer, ask once more. If the retry is no better, keep whichever
    // reply could be read and drop its quiz: the app then shows "no quiz".
    // maxRetries 0 stops the SDK adding retries of its own; the timeout keeps a
    // slow retry inside Vercel's 30 s limit, so the first answer is not lost.
    const problem = quizProblem(parsed);
    let quizRetry = null;   // saved with the scan: null = no retry, "worked" or "failed"
    if (problem) {
      console.warn(`QUIZ_RETRY concept=${parsed ? parsed.concept : "?"} lang=${lang} reason=${problem}`);
      let second = null;
      let retryProblem;
      try {
        const retry = await client.messages.create(params, { maxRetries: 0, timeout: QUIZ_RETRY_TIMEOUT_MS });
        // Both calls are paid for, so the logged token counts cover both.
        if (retry.usage) {
          inTokens  = (inTokens  || 0) + (retry.usage.input_tokens  || 0);
          outTokens = (outTokens || 0) + (retry.usage.output_tokens || 0);
        }
        second = parseReply(retry);
        retryProblem = quizProblem(second);
        // The retry looked at the photo again and found nothing to teach: that is
        // no quiz either, so keep the first reply if there was one.
        if (!retryProblem && parsed && !second.quiz_question) retryProblem = "retry found no concept";
      } catch (e) {
        retryProblem = "retry call failed: " + e.message;
      }
      if (!retryProblem) {
        parsed = second;
        quizRetry = "worked";
      } else {
        quizRetry = "failed";
        parsed = parsed || second;
        console.warn(`QUIZ_RETRY_FAILED concept=${parsed ? parsed.concept : "?"} lang=${lang} reason=${retryProblem}`);
        if (parsed) parsed.quiz_question = null;
      }
    }

    // ── Latency measurement ─────────────────────────────────────────────────
    // aiMs = time spent in the Anthropic call only, including the quiz retry if
    // there was one (the number the 3s budget applies to). Cold starts add extra
    // time to the first request after idle, so judge on the median of several
    // warm scans, not on a single reading.
    // aiMs, the model and token counts are also saved on the scan's Neon row
    // (below), so pilot data outlives the ~3 days Vercel keeps logs.
    const aiMs = Date.now() - tStart;
    const LATENCY_BUDGET_MS = 3000;

    if (!parsed) {
      return res.status(502).json({ error: "Could not parse AI response" });
    }

    // ── Quiz guard: no other faith's festival as a wrong option ──────────────
    // The prompt forbids it, but the model still offered "Eid / Christmas" as
    // wrong options in a dhak quiz now and then. Such a quiz is dropped (null),
    // which the app shows as "no quiz". Rules are in api/_lib/quizGuard.js.
    const quizCheck = checkQuizFaith(parsed);
    if (quizCheck.drop) {
      console.log(`QUIZ_DROPPED concept=${parsed.concept} lang=${lang} reason=${quizCheck.reason}`);
      parsed.quiz_question = null;
    }

    // ── Force-shuffle quiz options ──────────────────────────────────────────
    // Claude is asked to randomise the answer position, but LLMs tend to drift
    // toward a default pattern (usually always placing the correct answer first)
    // over many calls. Shuffling here in code guarantees true randomness
    // regardless of what position Claude picked.
    if (
      parsed.quiz_question &&
      Array.isArray(parsed.quiz_question.options) &&
      typeof parsed.quiz_question.answer_index === "number"
    ) {
      const q = parsed.quiz_question;
      // Track correctness per option BEFORE shuffling (handles duplicate text safely)
      const indexed = q.options.map((text, i) => ({ text, correct: i === q.answer_index }));

      // Fisher-Yates shuffle
      for (let i = indexed.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
      }

      q.options = indexed.map((o) => o.text);
      q.answer_index = indexed.findIndex((o) => o.correct);
    }

    // Scan/event logging — see curiox-codebase-reference.md, "Scan/event
    // logging" section, for the design this implements. Synchronous
    // (awaited) on purpose: Vercel Node serverless functions can be frozen
    // right after the response is sent, so a fire-and-forget write here
    // risks silently losing the row. The photo upload was started before the
    // AI call (imageUpload), so only the Neon row is left to write here.
    // Wrapped so a logging failure never turns into a failed scan for the child.
    try {
      await logScan({
        scanId, lang, parsed, imageUpload,
        studentCode,                             // NULL outside the pilot
        model:        message.model || MODEL,   // the model the API says it used
        promptVersion,
        aiMs,
        inTokens,
        outTokens,
        quizRetry,
      });
    } catch (e) {
      console.error("SCAN_LOG_FAILED", e.message);
    }

    // totalMs also includes the R2 + Neon logging writes above.
    const totalMs = Date.now() - tStart;
    const latencyInfo = {
      model:      message.model,
      prompt:     promptVersion,
      lang,
      ai_ms:      aiMs,
      total_ms:   totalMs,
      in_tokens:  inTokens,
      out_tokens: outTokens,
      quiz_retry: !!problem,
      over_3s:    aiMs > LATENCY_BUDGET_MS,
    };
    // Grep Vercel logs for AI_LATENCY; slow ones are also logged as warnings
    // so the Warning filter in the Logs tab isolates them.
    console.log("AI_LATENCY " + JSON.stringify(latencyInfo));
    if (aiMs > LATENCY_BUDGET_MS) {
      console.warn("AI_LATENCY_SLOW " + JSON.stringify(latencyInfo));
    }
    // Also visible in the browser: DevTools > Network > /api/analyze > Headers.
    res.setHeader("X-AI-Latency-Ms", String(aiMs));
    return res.status(200).json(parsed);

  } catch (err) {
    console.error("Anthropic error:", err.message);

    if (err.status === 401) {
      return res.status(500).json({ error: "API key invalid or missing on server." });
    }
    if (err.status === 429) {
      return res.status(429).json({ error: "AI quota exceeded. Try again shortly." });
    }
    return res.status(500).json({ error: "AI analysis failed: " + err.message });
  }
};

// ─── Reading the reply and checking the quiz ──────────────────────────────────
const QUIZ_RETRY_TIMEOUT_MS = 10_000;

// The reply's JSON object, or null if it cannot be read.
function parseReply(message) {
  const raw   = message.content.map((b) => b.text || "").join("").trim();
  const clean = raw.replace(/```json|```/g, "").trim();
  const match = clean.match(/\{[\s\S]+\}/);
  for (const text of [clean, match && match[0]]) {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch { /* try the next one */ }
  }
  return null;
}

// Why the quiz cannot be used, or null if it is fine. A photo with nothing to
// teach has no quiz by design. Same test as quiz_ok in tools/replay_compare.js.
function quizProblem(parsed) {
  if (!parsed) return "reply is not valid JSON";
  const q = parsed.quiz_question;
  if (!q) return parsed.has_educational_content ? "quiz missing" : null;
  if (!Array.isArray(q.options)) return "quiz has no options list";
  if (q.options.length !== 3) return `quiz has ${q.options.length} options`;
  if (!Number.isInteger(q.answer_index) || q.answer_index < 0 || q.answer_index > 2) return "quiz has no valid answer_index";
  return null;
}

// ─── Pilot student code ───────────────────────────────────────────────────────
// Trims and upper-cases what the child typed ("ags-023 " -> "AGS-023"). Accepts
// letters, digits and hyphens, 3-16 characters; anything else returns null and is
// noted in the Vercel logs. A well-formed code that is not in pilot_students is
// still saved (with school_code NULL) so typos can be found and fixed later:
//   SELECT student_code, count(*) FROM scans
//   WHERE student_code IS NOT NULL AND school_code IS NULL GROUP BY 1;
function normalizeStudentCode(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const code = String(raw).trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,16}$/.test(code)) {
    console.warn(`STUDENT_CODE_INVALID length=${String(raw).length}`);
    return null;
  }
  return code;
}

/* ─────────────────────────────────────────────────────────────────────────────
   UPGRADE: Persistent rate limiting with Vercel KV (Redis)

   READ THIS FIRST. The in-memory Map below is *leaky*: it is per-instance and
   resets on every cold start, so the real ceiling is roughly RATE_LIMIT x the
   number of warm instances. Moving to KV makes the limiter CORRECT - one shared
   counter - which also makes it STRICTER. Deploying KV while the limit is keyed
   on IP would hard-block a classroom, because a whole school shares one IP.

   So do not treat this as a straight swap. Either keep a classroom-sized
   RATE_LIMIT, or better, key the limiter on a per-device id sent by the client
   instead of on the IP - that limits each student rather than penalising them
   for sharing a network, and tightens abuse protection rather than loosening it.
   Install: npm i @vercel/kv
   Then replace the isRateLimited function above with:

   import { kv } from "@vercel/kv";

   async function isRateLimited(ip) {
     const key   = `rl:${ip}`;
     const count = await kv.incr(key);
     if (count === 1) await kv.expire(key, 60); // 60 second window
     return count > RATE_LIMIT;
   }
───────────────────────────────────────────────────────────────────────────── */
