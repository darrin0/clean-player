// =========================================================
// Clean Play Worker — Shared Exact Swear-Word Mute Store (D1)
// Serves static PWA assets and /api/mutes shared timestamp API
// =========================================================

const MAX_BODY_BYTES = 32768;
const MAX_WINDOWS_PER_SONG = 60;
const MAX_SINGLE_WINDOW_MS = 10000;
const MERGE_OVERLAP_GAP_MS = 150;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

function normalizeSongKey(rawKey) {
  const cleaned = String(rawKey || "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 180);
  if (!cleaned || cleaned.length < 3) return "";
  return cleaned;
}

// Validate, sanitize, sort, and deduplicate overlapping mute windows
function sanitizeAndDedupeWindows(rawWindows, defaultCalibrated = false) {
  if (!Array.isArray(rawWindows)) return [];

  const valid = [];
  for (let i = 0; i < rawWindows.length && valid.length < MAX_WINDOWS_PER_SONG; i++) {
    const w = rawWindows[i];
    if (!w || typeof w !== "object") continue;

    const startMs = Math.max(0, Math.round(Number(w.startMs)));
    const rawEndMs = Math.round(Number(w.endMs));
    if (!Number.isFinite(startMs) || !Number.isFinite(rawEndMs) || rawEndMs <= startMs) {
      continue;
    }

    const endMs = Math.min(startMs + MAX_SINGLE_WINDOW_MS, Math.max(startMs + 250, rawEndMs));
    const word = String(w.word || "swear").trim().slice(0, 32) || "swear";
    const lineText = String(w.lineText || "").trim().slice(0, 140);
    const calibrated = Boolean(w.calibrated || defaultCalibrated);
    const id = String(w.id || `cue_${startMs}_${endMs}`).slice(0, 64);

    valid.push({ id, word, startMs, endMs, lineText, calibrated });
  }

  valid.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  // Merge overlapping or near-duplicate windows so duplicate cues never accumulate
  const deduped = [];
  for (const w of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && w.startMs <= prev.endMs + MERGE_OVERLAP_GAP_MS) {
      prev.endMs = Math.min(prev.startMs + MAX_SINGLE_WINDOW_MS, Math.max(prev.endMs, w.endMs));
      prev.calibrated = Boolean(prev.calibrated || w.calibrated);
      if (w.word && w.word !== "swear" && !prev.word.toLowerCase().includes(w.word.toLowerCase())) {
        prev.word = prev.word === "swear"
          ? w.word
          : `${prev.word}, ${w.word}`.slice(0, 32);
      }
      if (!prev.lineText && w.lineText) {
        prev.lineText = w.lineText;
      }
    } else {
      deduped.push(w);
    }
  }

  return deduped;
}

function rowToRecord(row) {
  if (!row) return null;
  let windows = [];
  try {
    const parsed = JSON.parse(row.windows_json || "[]");
    windows = sanitizeAndDedupeWindows(parsed, Boolean(row.calibrated));
  } catch {
    windows = [];
  }
  return {
    songKey: row.song_key,
    trackName: row.track_name || "Untitled",
    artist: row.artist || "",
    uri: row.uri || "",
    calibrated: Boolean(row.calibrated),
    updatedAt: Number(row.updated_at) || 0,
    revision: Number(row.revision) || 1,
    windows,
  };
}

async function handleGetMute(url, env) {
  const songKey = normalizeSongKey(url.searchParams.get("key"));
  if (!songKey) {
    return jsonResponse({ ok: false, error: "Missing or invalid song key" }, 400);
  }

  const row = await env.DB.prepare(
    "SELECT song_key, track_name, artist, uri, calibrated, windows_json, updated_at, revision FROM song_mutes WHERE song_key = ?"
  )
    .bind(songKey)
    .first();

  if (!row) {
    return jsonResponse({ ok: true, found: false, record: null }, 200);
  }

  return jsonResponse({ ok: true, found: true, record: rowToRecord(row) }, 200);
}

async function handleGetStats(env) {
  const stats = await env.DB.prepare(
    "SELECT COUNT(*) AS totalSongs, SUM(CASE WHEN calibrated = 1 THEN 1 ELSE 0 END) AS calibratedSongs FROM song_mutes"
  ).first();

  return jsonResponse({
    ok: true,
    totalSongs: Number(stats?.totalSongs) || 0,
    calibratedSongs: Number(stats?.calibratedSongs) || 0,
  });
}

async function readBoundedText(request, maxBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function handlePostMute(request, env) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: "Payload too large" }, 413);
  }

  const rawText = await readBoundedText(request, MAX_BODY_BYTES);
  if (rawText === null) {
    return jsonResponse({ ok: false, error: "Payload too large" }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const songKey = normalizeSongKey(body?.songKey);
  if (!songKey) {
    return jsonResponse({ ok: false, error: "Missing or invalid songKey" }, 400);
  }

  const trackName = String(body?.trackName || "Untitled").trim().slice(0, 160) || "Untitled";
  const artist = String(body?.artist || "").trim().slice(0, 120);
  const uri = String(body?.uri || "").trim().slice(0, 120);
  const incomingCalibrated = Boolean(body?.calibrated);
  const windows = sanitizeAndDedupeWindows(body?.windows, incomingCalibrated);
  const calibratedFlag = incomingCalibrated || windows.some((w) => w.calibrated) ? 1 : 0;

  // Check existing row so uncalibrated auto-LRC estimates never overwrite human-calibrated timing
  const existing = await env.DB.prepare(
    "SELECT song_key, track_name, artist, uri, calibrated, windows_json, updated_at, revision FROM song_mutes WHERE song_key = ?"
  )
    .bind(songKey)
    .first();

  if (existing && Number(existing.calibrated) === 1 && calibratedFlag === 0) {
    return jsonResponse({
      ok: true,
      skipped: true,
      reason: "Existing calibrated record preserved",
      record: rowToRecord(existing),
    });
  }

  // Avoid storing empty uncalibrated records
  if (!existing && windows.length === 0 && calibratedFlag === 0) {
    return jsonResponse({ ok: true, skipped: true, reason: "Nothing to store", record: null });
  }

  const now = Date.now();
  const nextRevision = (Number(existing?.revision) || 0) + 1;
  const windowsJson = JSON.stringify(windows);

  await env.DB.prepare(
    `INSERT INTO song_mutes (song_key, track_name, artist, uri, calibrated, windows_json, updated_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(song_key) DO UPDATE SET
       track_name = excluded.track_name,
       artist = excluded.artist,
       uri = CASE WHEN excluded.uri != '' THEN excluded.uri ELSE song_mutes.uri END,
       calibrated = excluded.calibrated,
       windows_json = excluded.windows_json,
       updated_at = excluded.updated_at,
       revision = song_mutes.revision + 1`
  )
    .bind(songKey, trackName, artist, uri, calibratedFlag, windowsJson, now, nextRevision)
    .run();

  console.log(
    JSON.stringify({
      event: "mute_record_saved",
      songKey,
      calibrated: Boolean(calibratedFlag),
      windowCount: windows.length,
      revision: nextRevision,
    })
  );

  return jsonResponse({
    ok: true,
    record: {
      songKey,
      trackName,
      artist,
      uri: uri || existing?.uri || "",
      calibrated: Boolean(calibratedFlag),
      updatedAt: now,
      revision: nextRevision,
      windows,
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
          },
        });
      }

      if (!env.DB) {
        console.error(JSON.stringify({ event: "missing_d1_binding", path: url.pathname }));
        return jsonResponse({ ok: false, error: "Shared database not configured" }, 503);
      }

      try {
        if (url.pathname === "/api/mutes" && request.method === "GET") {
          return await handleGetMute(url, env);
        }
        if (url.pathname === "/api/mutes" && request.method === "POST") {
          return await handlePostMute(request, env);
        }
        if (url.pathname === "/api/mutes/stats" && request.method === "GET") {
          return await handleGetStats(env);
        }
        return jsonResponse({ ok: false, error: "Not found" }, 404);
      } catch (err) {
        console.error(
          JSON.stringify({
            event: "api_error",
            path: url.pathname,
            method: request.method,
            error: err instanceof Error ? err.message : String(err),
          })
        );
        return jsonResponse({ ok: false, error: "Internal server error" }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
