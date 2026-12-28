// api/youtube.js
// Vercel Serverless Function — YouTube Data API proxy
// YOUTUBE_API_KEY is stored in Vercel environment variables, never in the browser.

// ─── In-memory cache to save API quota ───────────────────────────────────────
// Caches the filtered results for 6 hours per topic+concept+subject+lang.
// FILTER_VERSION is part of the key: raise it whenever buildQuery() or
// _lib/videoFilter.js changes, so results chosen by older rules are never served.
const FILTER_VERSION = "f30b";
const cache = new Map(); // key → { videos, cachedAt }
const CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours

// ─── CORS headers ─────────────────────────────────────────────────────────────
const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// ─── Blank-video logging (backlog C1, 3 Nov 2026) ─────────────────────────────
// Records on the scan's Neon row whether YouTube found a video. Wrapped so a
// logging failure never turns into a failed video lookup for the child.
// video = the one the app plays (the first in the list); null if there is none.
const { logYoutubeResult } = require("./_lib/scanLogger");
const { filterVideos, decodeEntities } = require("./_lib/videoFilter");
async function safeLogYoutube(scanId, video, lang, topic) {
  const hit = !!video;
  if (!hit) console.warn(`YOUTUBE_NO_VIDEO lang=${lang} topic=${String(topic).slice(0, 60)}`);
  if (!scanId) return;
  try {
    await logYoutubeResult(scanId, hit, hit ? { id: video.id, title: decodeEntities(video.title) } : null);
  } catch (e) {
    console.error("YOUTUBE_LOG_FAILED", e.message);
  }
}

// ─── Search query builder ─────────────────────────────────────────────────────
// Asks for a lesson about the thing itself: what it is and how it works. topic is
// already in the child's language. The subject is left out because "boat Geography"
// found river news and naval history, and words like "explanation class" are left
// out because they pull in exam-coaching channels (Tracker #30).
function buildQuery(topic, lang) {
  const name = topic.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim() || topic;
  if (lang === "hi") return `${name} क्या है और कैसे काम करता है आसान भाषा में`;
  if (lang === "bn") return `${name} কী এবং কীভাবে কাজ করে সহজ ভাষায়`;
  return `what is ${name} and how does it work for kids`;
}

// ─── Main handler ─────────────────────────────────────────────────────────────
module.exports = async function handler(req, res) {
  // Log file to see all env variables available to the server (for debugging, remove in production)
  //console.log("All env keys:", Object.keys(process.env).join(", "));

  // Preflight
  if (req.method === "OPTIONS") {
    return res.status(200).set(CORS).end();
  }

  Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v));

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Never let a browser or proxy keep an old answer either.
  res.setHeader("Cache-Control", "no-store");

  // topic = the name the child sees (in their language); concept = the English one.
  const { topic, concept = "", subject = "", lang = "en", scan_id } = req.query;

  if (!topic) {
    return res.status(400).json({ error: "Missing topic parameter" });
  }

  // Check cache first
  const cacheKey = [FILTER_VERSION, topic, concept, subject, lang].join("__").toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL) {
    await safeLogYoutube(scan_id, cached.videos[0], lang, topic);
    return res.status(200).json({ videos: cached.videos, source: "cache" });
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    await safeLogYoutube(scan_id, null, lang, topic);
    return res.status(500).json({ error: "YouTube API key not configured on server." });
  }

  const query = buildQuery(topic, lang);

  try {
    const params = new URLSearchParams({
      part:       "snippet",
      q:          query,
      type:       "video",
      maxResults: 15,             // the filter below drops some; same API quota cost as 5
      order:      "relevance", // most relevant first
      videoEmbeddable: "true",
      safeSearch: "strict",       // safe for students
      //UPDATED CRITERIA - Video Duration: Medium (4-20 mins)      
      videoDuration: "medium",
      //Updated criteria - Upload Date:  Last month
      //publishedAfter: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), 
      relevanceLanguage: lang === "hi" ? "hi" : lang === "bn" ? "bn" : "en",
      key:        apiKey,
    });

    const ytRes = await fetch(
      `https://www.googleapis.com/youtube/v3/search?${params}`
    );

    if (!ytRes.ok) {
      const err = await ytRes.json();
      throw new Error(err?.error?.message || "YouTube API error");
    }

    const data = await ytRes.json();

    const found = data.items || [];
    const suitable = filterVideos(found, { topic, concept, subject }).slice(0, 5);

    // No suitable video is a normal answer, not an error: the app then shows the
    // description and quiz without a video. Not cached, so the next scan looks again.
    if (!suitable.length) {
      if (found.length) console.warn(`YOUTUBE_ALL_REJECTED count=${found.length} first=${String(found[0].snippet?.title).slice(0, 80)}`);
      await safeLogYoutube(scan_id, null, lang, topic);
      return res.status(200).json({ videos: [], source: "api" });
    }

    // Map to simple video objects
    const videos = suitable.map((item) => ({
      id:      item.id.videoId,
      title:   item.snippet.title,
      channel: item.snippet.channelTitle,
      thumb:   item.snippet.thumbnails?.medium?.url || `https://img.youtube.com/vi/${item.id.videoId}/mqdefault.jpg`,
    }));

    // Store in cache
    cache.set(cacheKey, { videos, cachedAt: Date.now() });
    await safeLogYoutube(scan_id, videos[0], lang, topic);

    return res.status(200).json({ videos, source: "api" });

  } catch (err) {
    console.error("YouTube API error:", err.message);
    await safeLogYoutube(scan_id, null, lang, topic);
    return res.status(500).json({ error: "YouTube search failed: " + err.message });
  }
};
