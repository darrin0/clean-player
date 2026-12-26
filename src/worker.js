// =========================================================
// Clean Music Worker — Shared Exact Swear-Word Mute Store (D1)
// + Workers AI Audio Clip Scanner (/api/scan-clip)
// =========================================================

import {
  authenticateParentForApps,
  claimPairingCode,
  getDeviceSkin,
  recordStudioActivityAndNotify,
  resolvePairedDevice,
  resolveStudioAccess,
  saveDeviceSkin,
  submitStudioBugReport,
  unlinkDeviceWithPin,
} from "./studio-lib.js";

const MAX_BODY_BYTES = 32768;
const MAX_AUDIO_BODY_BYTES = 1600000; // ~1.6 MB cap (supports up to ~16s of 16kHz mono WAV in base64)
const MAX_WINDOWS_PER_SONG = 60;
const MAX_SINGLE_WINDOW_MS = 10000;
const MERGE_OVERLAP_GAP_MS = 150;
const MAX_AI_SCAN_ATTEMPTS = 2;

const VALID_SOURCES = new Set(["lrc", "lrc-exact", "manual", "ai", "ai-adjusted"]);
const SOURCE_PRIORITY = {
  "lrc": 1,
  "manual": 2,
  "lrc-exact": 3,
  "ai": 4,
  "ai-adjusted": 5,
};

function isAiLockedSource(source) {
  return source === "ai" || source === "ai-adjusted" || source === "lrc-exact";
}

function inferWindowSource(w, hasAiSibling = false) {
  if (w && VALID_SOURCES.has(w.source)) return w.source;
  const id = String(w?.id || "");
  if (id.startsWith("ai_")) return "ai";
  if (id.startsWith("lrc_enh_")) return "lrc-exact";
  if (id.startsWith("manual_")) return "manual";
  if (id.startsWith("lrc_est_")) {
    if (hasAiSibling) return "lrc";
    return w?.calibrated ? "manual" : "lrc";
  }
  return w?.calibrated ? "manual" : "lrc";
}

// Mirrors HARD_PROFANITY_PATTERNS & MILD_PROFANITY_PATTERNS in js/state.js
const MILD_PROFANITY_PATTERNS = [
  /\b(?:bad|dumb|jack|smart|kick|half-?)?ass(?:es)?\b/i,
  /\b(?:god)?damn(?:ed|it|ing)?\b/i,
  /\bpiss(?:ed|ing|y)?\b/i,
  /\bhell\b/i,
];

const HARD_PROFANITY_PATTERNS = [
  /\bmotherf[\*u@]ck(?:er|ers|ing|in|ed|s)?\b/i,
  /\bf[\*u@]ck(?:er|ers|ing|in|ed|s|wit|tard)?\b/i,
  /\bbullsh[\*i1]t(?:ting|ter|ters|ted|s)?\b/i,
  /\bsh[\*i1]t(?:ty|tier|tiest|ting|ted|head|heads|hole|holes|s)?\b/i,
  /\bb[\*i1]tch(?:es|ing|in|ed|y|ier|iest)?\b/i,
  /\bassh[\*o0]le(?:s)?\b/i,
  /\bdouche(?:bag|bags)?\b/i,
  /\bnigg(?:er|ers|a|as)\b/i,
  /\bbastard(?:s)?\b/i,
  /\bslut(?:s|ty|tier)?\b/i,
  /\bwhore(?:s|d|ing)?\b/i,
  /\bdick(?:s|head|heads|wad)?\b/i,
  /\bcock(?:s|sucker|suckers)?\b/i,
  /\bpuss(?:y|ies)\b/i,
  /\bc[\*u@]nt(?:s)?\b/i,
  /\btwat(?:s)?\b/i,
  /\bfagg?ot(?:s|ry)?\b/i,
  /\bfag(?:s)?\b/i,
  /\bretard(?:ed|s)?\b/i,
];

const BLOCKED_WORD_PATTERNS = [
  ...HARD_PROFANITY_PATTERNS,
  ...MILD_PROFANITY_PATTERNS,
];

const LORDS_NAME_ALWAYS_PROFANE_PATTERNS = [
  /\bgod[\s-]+d[a\*@]mn(?:ed|it|ing)?\b/i,
  /\bgod[\s-]*dammit\b/i,
  /\bjesus\s+(?:f[\*u@]ck(?:ing|in'?)|motherf[\*u@]ck(?:ing|in'?)|h\.?)\s+christ\b/i,
  /\boh[,\s]+my\s+f[\*u@]ck(?:ing|in'?)\s+god\b/i,
];

const LORDS_NAME_IN_VAIN_PATTERNS = [
  /\boh[,\s]+my\s+(?:(?:freak(?:ing|in'?)|good|sweet|dear|actual|literal)\s+)?god\b/i,
  /\bo[,\s]+my\s+god\b/i,
  /\bo-?m-?g\b/i,
  /\boh[,\s]+god\b/i,
  /\bmy\s+god\s*!/i,
  /\bfor\s+god(?:'s|s)?\s+sake(?:s)?\b/i,
  /\bfor\s+christ(?:'s|s)?\s+sake(?:s)?\b/i,
  /\bfor\s+chrissake(?:s)?\b/i,
  /\bfor\s+the\s+love\s+of\s+(?:god|christ|jesus)\b/i,
  /\b(?:what|why|who|where|how)\s+in\s+(?:god(?:'s|s)?|christ(?:'s|s)?|the\s+lord(?:'s|s)?)\s+name\b/i,
  /\b(?:i\s+)?sw(?:ear|ore)\s+to\s+god\b/i,
  /\bjesus\s+christ\b/i,
  /\boh[,\s]+(?:sweet\s+|dear\s+)?jesus\b/i,
  /\bsweet\s+(?:baby\s+)?jesus\b/i,
  /\bjesus\s*!/i,
  /\bchrist\s+almighty\b/i,
  /\boh[,\s]+christ\b/i,
  /\bgood\s+god\b/i,
  /\bgod\s+almighty\b/i,
  /\boh[,\s]+my\s+lord\b/i,
  /\bgood\s+lord\b/i,
];

const RELIGIOUS_LINE_STRONG_RX = /\b(?:hallelujah|alleluia|hosanna|amen|praise\s+(?:you|him|the\s+lord|god|jesus|his\s+name)|worship(?:ping|ing)?\s+(?:you|him|god|the\s+lord|jesus)|savior|saviour|redeemer|messiah|salvation|gospel|scripture|psalm|baptiz\w*|crucif\w*|resurrect\w*|calvary|bethlehem|nazareth|galilee|jerusalem|holy\s+spirit|holy\s+ghost|holy\s+name|holy\s+one|lamb\s+of\s+god|son\s+of\s+god|son\s+of\s+man|king\s+of\s+kings|lord\s+of\s+lords|prince\s+of\s+peace|alpha\s+and\s+omega|jehovah|yahweh|emmanuel|immanuel|elohim|adonai|mighty\s+to\s+save|amazing\s+grace|worthy\s+is\s+the\s+lamb|glory\s+to\s+god|how\s+great\s+thou\s+art|how\s+great\s+is\s+our\s+god|in\s+jesus(?:'s|'|\s)\s*name|praise\s+the\s+lord|bless\s+the\s+lord|thank\s+you\s+(?:lord|jesus|god)|love\s+you\s+(?:lord|jesus|god))\b/i;

const RELIGIOUS_LINE_PHRASE_GUARDS = [
  /\b(?:jesus\s+christ|christ\s+jesus)\s+(?:is|was|will|has|had|our|my|the|son|lord|king|savior|saviour|died|rose|lives|reigns|saves|loves|came|born)\b/i,
  /\b(?:in|of|through|by|for|to|with|unto|before|praise|thank|love|serve|follow|trust|believe\s+in|worship|know|seek|call\s+on|name\s+of|blood\s+of|grace\s+of|love\s+of|cross\s+of|body\s+of|spirit\s+of|word\s+of|church\s+of|gospel\s+of)\s+(?:jesus\s+christ|christ\s+jesus)\b/i,
  /\b(?:oh|o)[,\s]+(?:my\s+)?god[,\s]+(?:you\s+are|you're|thou\s+art|our\s+help|of\s+\w+|my\s+(?:god|king|lord|rock|savior|saviour|strength|father|shepherd|refuge|shield)|we\s+(?:praise|worship|thank|love|pray|lift|bow|seek|trust)|i\s+(?:praise|worship|thank|love|pray|trust|seek|need\s+you|surrender|lift|bow)|have\s+mercy|forgive|hear\s+(?:my|our)\s+prayer|bless|be\s+glorified|how\s+great|beyond\s+all)\b/i,
  /\b(?:a|our|the|such\s+a|what\s+a|is\s+a|you(?:'re|\s+are)\s+a)\s+good[,\s]+(?:good\s+)?(?:god|lord)\b/i,
  /\b(?:good|lord)\s+god\s+almighty\b/i,
  /\b(?:oh|o)[,\s]+(?:my\s+)?lord[,\s]+(?:my\s+god|you\s+are|you're|thou\s+art|we\s+(?:praise|worship|thank|love|pray)|i\s+(?:praise|worship|thank|love|pray|trust|need\s+you)|have\s+mercy|forgive|hear|bless|how\s+great|our\s+lord)\b/i,
  /\b(?:oh|o)[,\s]+(?:sweet\s+)?jesus[,\s]+(?:you\s+are|you're|i\s+(?:love|praise|worship|thank|trust|need|surrender)|my\s+(?:savior|saviour|lord|king|friend|redeemer)|have\s+mercy|save|heal|hold|forgive|come\s+into|we\s+(?:praise|worship|love|thank))\b/i,
];

function isReligiousLine(text) {
  const str = String(text || "").trim();
  if (!str) return false;
  if (RELIGIOUS_LINE_STRONG_RX.test(str)) return true;
  return RELIGIOUS_LINE_PHRASE_GUARDS.some((rx) => rx.test(str));
}

function inferWindowCategory(w) {
  if (w && (w.category === "lords_name" || w.category === "mild")) return w.category;
  const word = String(w?.word || "").trim();
  if (!word) return w?.source === "manual" ? "mild" : "profanity";
  if (HARD_PROFANITY_PATTERNS.some((rx) => rx.test(word))) return "profanity";
  if (MILD_PROFANITY_PATTERNS.some((rx) => rx.test(word))) return "mild";
  if (
    LORDS_NAME_ALWAYS_PROFANE_PATTERNS.some((rx) => rx.test(word)) ||
    LORDS_NAME_IN_VAIN_PATTERNS.some((rx) => rx.test(word))
  ) {
    return "lords_name";
  }
  if (w?.source === "manual") return "mild";
  return "profanity";
}

const ALLOWED_ORIGINS = new Set([
  "https://clean-music.tvstandselect.workers.dev",
]);

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin);
}

function getCorsHeaders(request) {
  const origin = request?.headers?.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Studio-Device-Token",
    "Vary": "Origin",
  };
  if (origin && isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

async function touchStudioDeviceLastSeen(env, deviceId) {
  if (!env?.STUDIO_DB || !deviceId) return;
  try {
    await env.STUDIO_DB.prepare("UPDATE device_links SET last_seen_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), deviceId)
      .run();
  } catch {}
}

async function handleStudioPair(request, env) {
  if (!env?.STUDIO_DB) {
    return jsonResponse({ ok: false, error: "Clean Studio Family Accounts database is not connected." }, 503, request);
  }
  const rawText = await readBoundedText(request, 2048);
  if (rawText === null) return jsonResponse({ ok: false, error: "Payload too large" }, 413, request);
  let body;
  try { body = JSON.parse(rawText || "{}"); } catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
  const result = await claimPairingCode(env.STUDIO_DB, body.code, "music", body.deviceLabel || "Clean Music");
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error }, result.status || 400, request);
  }
  return jsonResponse({
    ok: true,
    paired: true,
    deviceToken: result.deviceToken,
    deviceId: result.deviceId,
    familyName: result.familyName,
    childId: result.childId,
    childName: result.childName,
    paused: result.paused,
    policy: result.policy,
  }, 200, request);
}

async function handleStudioUnlink(request, env) {
  if (!env?.STUDIO_DB) {
    return jsonResponse({ ok: true, unlinked: true }, 200, request);
  }
  const rawText = await readBoundedText(request, 2048);
  if (rawText === null) return jsonResponse({ ok: false, error: "Payload too large" }, 413, request);
  let body;
  try { body = JSON.parse(rawText || "{}"); } catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
  const token = body.deviceToken || request.headers.get("X-Studio-Device-Token") || "";
  const result = await unlinkDeviceWithPin(env.STUDIO_DB, token, String(body.pin || "").trim());
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error }, result.status || 401, request);
  }
  return jsonResponse({ ok: true, unlinked: true }, 200, request);
}

async function handleStudioParentLogin(request, env) {
  const rawText = await readBoundedText(request, 2048);
  if (rawText === null) return jsonResponse({ ok: false, error: "Payload too large" }, 413, request);
  let body;
  try { body = JSON.parse(rawText || "{}"); } catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
  const result = await authenticateParentForApps(env, body.email, body.password);
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error }, result.status || 401, request);
  }
  return jsonResponse(result, 200, request);
}

async function handleStudioPolicy(request, env, ctx) {
  const token = request.headers.get("X-Studio-Device-Token") || "";
  if (!env?.STUDIO_DB || !token) {
    return jsonResponse({ ok: true, paired: false, linkRequired: Boolean(env?.STUDIO_DB) }, 200, request);
  }
  const paired = await resolveStudioAccess(env, token);
  if (!paired) {
    return jsonResponse({ ok: true, paired: false, revoked: true, linkRequired: true }, 200, request);
  }
  if (ctx && paired.deviceId) ctx.waitUntil(touchStudioDeviceLastSeen(env, paired.deviceId));
  const deviceSkin = await getDeviceSkin(env, token);
  return jsonResponse({
    ok: true,
    paired: true,
    isParent: Boolean(paired.isParent),
    childName: paired.childName,
    familyName: paired.familyName,
    paused: paired.paused,
    policy: paired.policy,
    deviceSkin,
  }, 200, request);
}

async function handleStudioSkin(request, env) {
  const token = request.headers.get("X-Studio-Device-Token") || "";
  if (!env?.STUDIO_DB || !token) {
    return jsonResponse({ ok: false, error: "Link this device to Clean Studio first." }, 401, request);
  }
  const paired = await resolveStudioAccess(env, token);
  if (!paired) {
    return jsonResponse({ ok: false, revoked: true, error: "Device link expired." }, 401, request);
  }
  const rawText = await readBoundedText(request, 2048);
  let body;
  try { body = JSON.parse(rawText || "{}"); } catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
  const result = await saveDeviceSkin(env, token, body);
  return jsonResponse(result, result.ok ? 200 : result.status || 400, request);
}

async function handleStudioEvent(request, env, ctx) {
  const token = request.headers.get("X-Studio-Device-Token") || "";
  if (!env?.STUDIO_DB || !token) {
    return jsonResponse({ ok: true, recorded: false }, 200, request);
  }
  const paired = await resolveStudioAccess(env, token);
  if (!paired) {
    return jsonResponse({ ok: false, revoked: true }, 401, request);
  }
  if (paired.isParent) {
    return jsonResponse({ ok: true, recorded: false }, 200, request);
  }
  const rawText = await readBoundedText(request, 8192);
  if (rawText === null) return jsonResponse({ ok: false, error: "Payload too large" }, 413, request);
  let body;
  try { body = JSON.parse(rawText || "{}"); } catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
  const work = recordStudioActivityAndNotify(env, paired, {
    app: "music",
    severity: body.severity || "questionable",
    category: body.category || "music",
    summary: body.summary || "Clean Music safety event",
    detail: body.detail || "",
    meta: body.meta && typeof body.meta === "object" ? body.meta : {},
  });
  if (ctx) ctx.waitUntil(work);
  else await work;
  return jsonResponse({ ok: true, recorded: true }, 200, request);
}

function jsonResponse(payload, status = 200, request = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...getCorsHeaders(request),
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

function findBlockedMatches(text, opts = {}) {
  const str = String(text || "");
  const hits = [];
  if (!opts.officialCleanEdit) {
    for (const rx of HARD_PROFANITY_PATTERNS) {
      const gRx = new RegExp(rx.source, "gi");
      let m;
      while ((m = gRx.exec(str)) !== null) {
        hits.push({ word: m[0], index: m.index, length: m[0].length, category: "profanity" });
      }
    }
  }
  for (const rx of MILD_PROFANITY_PATTERNS) {
    const gRx = new RegExp(rx.source, "gi");
    let m;
    while ((m = gRx.exec(str)) !== null) {
      hits.push({ word: m[0], index: m.index, length: m[0].length, category: "mild" });
    }
  }
  if (opts.filterLordsNameInVain !== false) {
    for (const rx of LORDS_NAME_ALWAYS_PROFANE_PATTERNS) {
      const gRx = new RegExp(rx.source, "gi");
      let m;
      while ((m = gRx.exec(str)) !== null) {
        hits.push({ word: m[0], index: m.index, length: m[0].length, category: "lords_name" });
      }
    }
    if (!opts.isReligiousSong && !isReligiousLine(str)) {
      for (const rx of LORDS_NAME_IN_VAIN_PATTERNS) {
        const gRx = new RegExp(rx.source, "gi");
        let m;
        while ((m = gRx.exec(str)) !== null) {
          hits.push({ word: m[0], index: m.index, length: m[0].length, category: "lords_name" });
        }
      }
    }
  }
  const catRank = (c) => (c === "profanity" ? 0 : c === "mild" ? 1 : 2);
  hits.sort((a, b) => a.index - b.index || catRank(a.category) - catRank(b.category) || b.length - a.length);
  const deduped = [];
  for (const h of hits) {
    const prev = deduped[deduped.length - 1];
    if (prev && h.index < prev.index + prev.length) {
      if (catRank(h.category) < catRank(prev.category)) prev.category = h.category;
      continue;
    }
    deduped.push(h);
  }
  return deduped;
}

// Validate, sanitize, sort, and deduplicate overlapping mute windows while preserving each cue's source tool
function sanitizeAndDedupeWindows(rawWindows) {
  if (!Array.isArray(rawWindows)) return [];

  const hasAiSibling = rawWindows.some(
    (w) => w && (w.source === "ai" || w.source === "ai-adjusted" || String(w.id || "").startsWith("ai_"))
  );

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
    const source = inferWindowSource(w, hasAiSibling);
    const category = inferWindowCategory(w);
    const calibrated = source !== "lrc";
    const aiMissCount = isAiLockedSource(source)
      ? 0
      : Math.min(10, Math.max(0, Math.floor(Number(w.aiMissCount) || 0)));
    const id = String(w.id || `cue_${startMs}_${endMs}`).slice(0, 64);

    valid.push({ id, word, startMs, endMs, lineText, source, category, calibrated, aiMissCount });
  }

  valid.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  // Merge overlapping or near-duplicate windows of the same category respecting source priority
  const deduped = [];
  for (const w of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.category === w.category && w.startMs <= prev.endMs + MERGE_OVERLAP_GAP_MS) {
      const prevPrio = SOURCE_PRIORITY[prev.source] || 1;
      const curPrio = SOURCE_PRIORITY[w.source] || 1;
      if (curPrio > prevPrio) {
        // Higher-priority tool replaces lower-priority timing cleanly
        prev.id = w.id;
        prev.startMs = w.startMs;
        prev.endMs = w.endMs;
        prev.source = w.source;
        prev.calibrated = w.calibrated;
        prev.aiMissCount = isAiLockedSource(w.source) ? 0 : w.aiMissCount;
      } else if (curPrio === prevPrio) {
        prev.endMs = Math.min(prev.startMs + MAX_SINGLE_WINDOW_MS, Math.max(prev.endMs, w.endMs));
        prev.aiMissCount = Math.max(prev.aiMissCount || 0, w.aiMissCount || 0);
      }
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
    windows = sanitizeAndDedupeWindows(parsed);
  } catch {
    windows = [];
  }
  const allAiLocked = windows.length > 0
    ? windows.every((w) => isAiLockedSource(w.source) || (Number(w.aiMissCount) || 0) >= MAX_AI_SCAN_ATTEMPTS)
    : Boolean(row.calibrated);
  return {
    songKey: row.song_key,
    trackName: row.track_name || "Untitled",
    artist: row.artist || "",
    uri: row.uri || "",
    calibrated: Boolean(row.calibrated),
    allAiVerified: allAiLocked,
    updatedAt: Number(row.updated_at) || 0,
    revision: Number(row.revision) || 1,
    windows,
  };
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

// Extract swear-word and multi-word phrase millisecond windows from Whisper's word/segment timestamps
function extractBlockedWindowsFromWhisper(aiRes, clipStartMs, clipDurationMs, opts = {}) {
  const hits = [];
  const baseMs = Math.max(0, Math.round(Number(clipStartMs) || 0));
  const durMs = Math.max(1000, Math.round(Number(clipDurationMs) || 10000));
  const matchOpts = {
    filterLordsNameInVain: opts.filterLordsNameInVain !== false,
    isReligiousSong: Boolean(opts.isReligiousSong) || isReligiousLine(aiRes?.text || ""),
    officialCleanEdit: Boolean(opts.officialCleanEdit),
  };

  const pushHitWindow = (matchedWord, category, relStartSec, relEndSec, contextLine, maxSpanMs = 1000) => {
    const rawStart = Math.max(0, Math.round((Number(relStartSec) || 0) * 1000));
    const parsedEnd = Math.round((Number(relEndSec) || (rawStart / 1000 + 0.45)) * 1000);
    const clampedEnd = Math.min(rawStart + maxSpanMs, Math.max(rawStart + 240, parsedEnd));
    const startMs = Math.max(0, baseMs + rawStart - 130);
    const endMs = Math.min(baseMs + durMs + 250, baseMs + clampedEnd + 130);
    hits.push({
      id: `ai_${startMs}_${endMs}`,
      word: matchedWord,
      startMs,
      endMs: Math.max(startMs + 420, endMs),
      lineText: String(contextLine || matchedWord || "").trim().slice(0, 140),
      source: "ai",
      category: category || "profanity",
      calibrated: true,
    });
  };

  const scanWordArray = (wordsArr, contextLine) => {
    const spans = [];
    let joined = "";
    for (const w of wordsArr) {
      if (!w) continue;
      const tok = String(w.word || w.text || "").trim();
      if (!tok) continue;
      if (joined.length > 0) joined += " ";
      const startChar = joined.length;
      joined += tok;
      spans.push({
        startChar,
        endChar: joined.length,
        startSec: Number(w.start) || 0,
        endSec: Number(w.end) || ((Number(w.start) || 0) + 0.45),
      });
    }
    if (!joined) return;
    const matches = findBlockedMatches(joined, matchOpts);
    for (const m of matches) {
      const covered = spans.filter((sp) => sp.endChar > m.index && sp.startChar < m.index + m.length);
      if (!covered.length) continue;
      const firstSec = covered[0].startSec;
      const lastSec = covered[covered.length - 1].endSec;
      const maxSpanMs = covered.length > 1 ? Math.min(2600, covered.length * 750) : 1000;
      pushHitWindow(m.word, m.category, firstSec, lastSec, contextLine || joined, maxSpanMs);
    }
  };

  // 1. Check top-level words array if provided (handles both single words and multi-word phrases like "Oh my God")
  if (Array.isArray(aiRes?.words) && aiRes.words.length > 0) {
    scanWordArray(aiRes.words, aiRes.text || "");
  }

  // 2. Check segments (with inner words[] when present, or tight proportional timing inside short segments)
  if (hits.length === 0 && Array.isArray(aiRes?.segments) && aiRes.segments.length > 0) {
    for (const seg of aiRes.segments) {
      if (!seg) continue;
      const segText = String(seg.text || "").trim();
      if (!segText) continue;

      if (Array.isArray(seg.words) && seg.words.length > 0) {
        scanWordArray(seg.words, segText);
        continue;
      }

      const matches = findBlockedMatches(segText, matchOpts);
      if (!matches.length) continue;
      const segStartSec = Math.max(0, Number(seg.start) || 0);
      const segEndSec = Math.max(segStartSec + 0.4, Number(seg.end) || (segStartSec + 2.5));
      const segDurSec = Math.min(6.0, segEndSec - segStartSec);
      const totalLen = Math.max(1, segText.length);

      for (const m of matches) {
        const startRatio = m.index / totalLen;
        const endRatio = (m.index + m.length) / totalLen;
        const relStart = segStartSec + segDurSec * startRatio;
        const relEnd = Math.max(relStart + 0.32, segStartSec + segDurSec * endRatio);
        const phraseWords = m.word.split(/\s+/).filter(Boolean).length;
        pushHitWindow(m.word, m.category, relStart, relEnd, segText, phraseWords > 1 ? 2200 : 1000);
      }
    }
  }

  // 3. Fallback if only top-level text was returned
  if (hits.length === 0 && typeof aiRes?.text === "string" && aiRes.text.trim()) {
    const fullText = aiRes.text.trim();
    const matches = findBlockedMatches(fullText, matchOpts);
    const totalLen = Math.max(1, fullText.length);
    for (const m of matches) {
      const centerRatio = (m.index + m.length * 0.5) / totalLen;
      const centerSec = (durMs / 1000) * centerRatio;
      const phraseWords = m.word.split(/\s+/).filter(Boolean).length;
      const halfSec = phraseWords > 1 ? 0.55 : 0.3;
      pushHitWindow(m.word, m.category, Math.max(0, centerSec - halfSec), centerSec + halfSec, fullText, phraseWords > 1 ? 2200 : 1000);
    }
  }

  return sanitizeAndDedupeWindows(hits);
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
  const windows = sanitizeAndDedupeWindows(body?.windows);
  const incomingMaxPrio = windows.reduce((mx, w) => Math.max(mx, SOURCE_PRIORITY[w.source] || 1), 0);
  const incomingHasMissProgress = windows.some((w) => (Number(w.aiMissCount) || 0) > 0);
  const allIncomingAiLocked = windows.length > 0 && windows.every(
    (w) => isAiLockedSource(w.source) || (Number(w.aiMissCount) || 0) >= MAX_AI_SCAN_ATTEMPTS
  );
  const calibratedFlag = (incomingCalibrated && windows.length === 0) || allIncomingAiLocked || windows.some((w) => w.source !== "lrc") ? 1 : 0;

  // Check existing row so raw uncalibrated LRC estimates never overwrite manual/AI timing
  const existing = await env.DB.prepare(
    "SELECT song_key, track_name, artist, uri, calibrated, windows_json, updated_at, revision FROM song_mutes WHERE song_key = ?"
  )
    .bind(songKey)
    .first();

  if (existing) {
    const existingRec = rowToRecord(existing);
    const existingMaxPrio = (existingRec?.windows || []).reduce(
      (mx, w) => Math.max(mx, SOURCE_PRIORITY[w.source] || 1),
      existingRec?.calibrated ? 2 : 1
    );
    // Preserve existing higher-priority calibrated/AI/manual data against pure raw LRC uploads
    // (unless the incoming payload is updating AI retry miss counts on matching cues)
    if (incomingMaxPrio <= 1 && !incomingCalibrated && !incomingHasMissProgress && existingMaxPrio >= 2) {
      return jsonResponse({
        ok: true,
        skipped: true,
        reason: "Existing calibrated record preserved",
        record: existingRec,
      });
    }
  }

  if (!existing && windows.length === 0 && !incomingCalibrated) {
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
      allAiVerified: allIncomingAiLocked || (incomingCalibrated && windows.length === 0),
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
      allAiVerified: allIncomingAiLocked || (incomingCalibrated && windows.length === 0),
      updatedAt: now,
      revision: nextRevision,
      windows,
    },
  });
}

async function handleScanClip(request, env) {
  if (!env.AI) {
    console.error(JSON.stringify({ event: "missing_ai_binding" }));
    return jsonResponse({ ok: false, error: "Workers AI binding not configured" }, 503);
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_AUDIO_BODY_BYTES) {
    return jsonResponse({ ok: false, error: "Audio clip too large" }, 413);
  }

  const rawText = await readBoundedText(request, MAX_AUDIO_BODY_BYTES);
  if (rawText === null) {
    return jsonResponse({ ok: false, error: "Audio clip too large" }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const audioBase64 = typeof body?.audioBase64 === "string" ? body.audioBase64.trim() : "";
  if (!audioBase64 || audioBase64.length < 200) {
    return jsonResponse({ ok: false, error: "Missing audioBase64" }, 400);
  }

  const clipStartMs = Math.max(0, Math.round(Number(body?.clipStartMs) || 0));
  const clipDurationMs = Math.min(20000, Math.max(1000, Math.round(Number(body?.clipDurationMs) || 10000)));
  const promptHint = String(body?.promptHint || "").trim().slice(0, 180);
  const filterLordsNameInVain = body?.filterLordsNameInVain !== false;
  const isReligiousSong = Boolean(body?.isReligiousSong);
  const officialCleanEdit = Boolean(body?.officialCleanEdit);

  const aiInput = {
    audio: audioBase64,
    task: "transcribe",
    language: "en",
  };
  if (promptHint) {
    aiInput.initial_prompt = promptHint;
  }

  let aiRes;
  try {
    aiRes = await env.AI.run("@cf/openai/whisper-large-v3-turbo", aiInput);
  } catch (aiErr) {
    const errMsg = aiErr instanceof Error ? aiErr.message : String(aiErr);
    console.error(JSON.stringify({ event: "whisper_ai_error", error: errMsg, clipStartMs, clipDurationMs }));
    return jsonResponse({ ok: false, error: `AI transcription error: ${errMsg.slice(0, 140)}` }, 502);
  }

  const hits = extractBlockedWindowsFromWhisper(aiRes, clipStartMs, clipDurationMs, {
    filterLordsNameInVain,
    isReligiousSong,
    officialCleanEdit,
  });

  console.log(
    JSON.stringify({
      event: "audio_clip_scanned",
      clipStartMs,
      clipDurationMs,
      wordCount: Number(aiRes?.word_count) || 0,
      hitsFound: hits.length,
    })
  );

  return jsonResponse({
    ok: true,
    transcript: String(aiRes?.text || "").trim().slice(0, 400),
    hits,
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      const origin = request.headers.get("Origin") || "";
      if (origin && !isAllowedOrigin(origin)) {
        return jsonResponse({ ok: false, error: "Forbidden origin" }, 403, request);
      }

      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: getCorsHeaders(request),
        });
      }

      try {
        if (url.pathname === "/api/bug-report" && request.method === "POST") {
          const rawText = await readBoundedText(request, 16384);
          if (rawText === null) return jsonResponse({ ok: false, error: "Payload too large" }, 413, request);
          let body;
          try { body = JSON.parse(rawText || "{}"); } catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
          const result = await submitStudioBugReport(request, env, body, "music");
          return jsonResponse(result, result.ok ? 201 : result.status || 400, request);
        }
        if (url.pathname === "/api/studio/pair" && request.method === "POST") {
          return await handleStudioPair(request, env);
        }
        if (url.pathname === "/api/studio/parent-login" && request.method === "POST") {
          return await handleStudioParentLogin(request, env);
        }
        if (url.pathname === "/api/studio/unlink" && request.method === "POST") {
          return await handleStudioUnlink(request, env);
        }
        if (url.pathname === "/api/studio/policy" && request.method === "GET") {
          return await handleStudioPolicy(request, env, ctx);
        }
        if (url.pathname === "/api/studio/skin" && request.method === "POST") {
          return await handleStudioSkin(request, env);
        }
        if (url.pathname === "/api/studio/event" && request.method === "POST") {
          return await handleStudioEvent(request, env, ctx);
        }

        if (url.pathname === "/api/scan-clip" && request.method === "POST") {
          return await handleScanClip(request, env);
        }

        if (!env.DB) {
          console.error(JSON.stringify({ event: "missing_d1_binding", path: url.pathname }));
          return jsonResponse({ ok: false, error: "Shared database not configured" }, 503, request);
        }

        if (url.pathname === "/api/mutes" && request.method === "GET") {
          return await handleGetMute(url, env);
        }
        if (url.pathname === "/api/mutes" && request.method === "POST") {
          return await handlePostMute(request, env);
        }
        if (url.pathname === "/api/mutes/stats" && request.method === "GET") {
          return await handleGetStats(env);
        }
        return jsonResponse({ ok: false, error: "Not found" }, 404, request);
      } catch (err) {
        console.error(
          JSON.stringify({
            event: "api_error",
            path: url.pathname,
            method: request.method,
            error: err instanceof Error ? err.message : String(err),
          })
        );
        return jsonResponse({ ok: false, error: "Internal server error" }, 500, request);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
