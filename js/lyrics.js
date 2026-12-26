// =========================================================
// Precision Word-Timestamp Mute Engine, Persistent Cue Store,
// LRCLIB Word Extraction & Official Clean/Radio Edit Swapper
// =========================================================

let preAutoMuteVolume = userVolume;
let remoteVolumeUnsupported = false;
let lastLyricBadgeState = { text: "", tone: "" };
let activeMuteWindows = []; // [{ id, word, startMs, endMs, lineText, calibrated, category }]
let currentTrackIsReligious = false;
let currentTrackIsOfficialCleanEdit = false;
let lyricClockBasePosMs = 0;
let lyricClockBasePerfMs = 0;
let lyricClockRunning = false;
let lyricPrecisionInterval = null;
let lyricMuteTransitionBusy = false;

const cleanEditLookupCache = new Map(); // originalUri -> cleanEditTrack | null
const swappedCleanEditUris = new Set(); // URIs confirmed as studio Clean / Radio Edits

const OFFICIAL_CLEAN_EDIT_REGEX = /\b(?:radio\s+edit|radio\s+version|clean\s+edit|clean\s+version|edited\s+version|clean\s+album)\b|[\(\[]\s*(?:clean|edited|radio(?:\s+edit|\s+version)?)\s*[\)\]]/i;
const AVOID_ALT_VERSION_REGEX = /\b(?:karaoke|tribute|lullaby|8-bit|kidz\s+bop|instrumental|cover|remix|sped\s+up|slowed)\b/i;

// Per-cue source tracking & precedence:
// ai-adjusted (user tuned an AI hit) > ai (Auto-Scan Whisper) > lrc-exact (Enhanced LRC) > manual (user marked pre-AI) > lrc (line estimate)
const CUE_VALID_SOURCES = new Set(["lrc", "lrc-exact", "manual", "ai", "ai-adjusted"]);
const CUE_SOURCE_PRIORITY = {
  "lrc": 1,
  "manual": 2,
  "lrc-exact": 3,
  "ai": 4,
  "ai-adjusted": 5,
};
const MAX_AI_SCAN_ATTEMPTS = 2; // Stop retrying after 2 audible AI misses and fall back to normal muting
const WORD_MUTES_FILTER_VERSION = 2; // v2 includes context-aware Lord's name in vain cues

function inferCueCategory(w) {
  if (w && w.category === "lords_name") return "lords_name";
  if (w && w.category === "mild") return "mild";
  const word = String(w?.word || "").trim();
  if (!word) return w?.source === "manual" ? "mild" : "profanity";
  if (typeof HARD_PROFANITY_PATTERNS !== "undefined" && HARD_PROFANITY_PATTERNS.some((rx) => rx.test(word))) {
    return "profanity";
  }
  if (typeof MILD_PROFANITY_PATTERNS !== "undefined" && MILD_PROFANITY_PATTERNS.some((rx) => rx.test(word))) {
    return "mild";
  }
  if (
    (typeof LORDS_NAME_ALWAYS_PROFANE_PATTERNS !== "undefined" &&
      LORDS_NAME_ALWAYS_PROFANE_PATTERNS.some((rx) => rx.test(word))) ||
    (typeof LORDS_NAME_IN_VAIN_PATTERNS !== "undefined" &&
      LORDS_NAME_IN_VAIN_PATTERNS.some((rx) => rx.test(word)))
  ) {
    return "lords_name";
  }
  if (w?.source === "manual") return "mild";
  return "profanity";
}

function isLordsNameMuteWindow(w) {
  return inferCueCategory(w) === "lords_name";
}

function isHardProfanityMuteWindow(w) {
  return inferCueCategory(w) === "profanity";
}

function isCurrentTrackOfficialCleanEdit() {
  if (currentTrackIsOfficialCleanEdit) return true;
  if (currentPlayingTrack) {
    return isOfficialCleanEdit(trackLookupByUri.get(currentPlayingTrack.uri) || currentPlayingTrack);
  }
  return false;
}

function getActiveMuteWindowsForCurrentPolicy(windowsList = activeMuteWindows, cleanEditOverride = null) {
  const list = Array.isArray(windowsList) ? windowsList : [];
  const filterLords = typeof isLordsNameFilterEnabled === "function" ? isLordsNameFilterEnabled() : true;
  const onCleanEdit = typeof cleanEditOverride === "boolean"
    ? cleanEditOverride
    : isCurrentTrackOfficialCleanEdit();

  return list.filter((w) => {
    const cat = inferCueCategory(w);
    if (cat === "lords_name" && !filterLords) return false;
    // Option 1: On verified Official Clean Editions, skip label-censored hard profanity
    // while keeping mild words (ass, damn, hell, piss) & Lord's name in vain active!
    if (onCleanEdit && cat === "profanity") return false;
    return true;
  });
}

function isAiLockedSource(source) {
  return source === "ai" || source === "ai-adjusted" || source === "lrc-exact";
}

function isCueAiExhausted(cue) {
  return Boolean(cue && !isAiLockedSource(cue.source) && (Number(cue.aiMissCount) || 0) >= MAX_AI_SCAN_ATTEMPTS);
}

// Settled cues should NOT be retried by Auto-Scan and SHOULD always be muted normally (even while Listening)
function isCueSettledForListening(cue) {
  return Boolean(cue && (isAiLockedSource(cue.source) || isCueAiExhausted(cue)));
}

function inferCueSource(w, hasAiSibling = false) {
  if (w && CUE_VALID_SOURCES.has(w.source)) return w.source;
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

function getCueSourceLabel(source, cue = null) {
  if (cue && isCueAiExhausted(cue)) {
    return source === "manual" ? "Manual (Fallback)" : "Lyrics Est. (Fallback)";
  }
  switch (source) {
    case "ai-adjusted": return "AI + Adjusted";
    case "ai": return "AI";
    case "lrc-exact": return "Lyrics Exact";
    case "manual": return "Manual";
    default: return "Lyrics Est.";
  }
}

// --- Persistent Clean Edition Cache (recognizes Spotify's untitled Official Clean Editions) ---
let verifiedCleanEditionCache = loadCleanEditionCache();
const CLEAN_EDITION_NEG_TTL_MS = 7 * 24 * 60 * 60 * 1000; // Re-check negative results after 7 days

function loadCleanEditionCache() {
  try {
    if (typeof CLEAN_EDITIONS_STORAGE_KEY !== "string") return {};
    const raw = localStorage.getItem(CLEAN_EDITIONS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function persistCleanEditionCache() {
  try {
    if (typeof CLEAN_EDITIONS_STORAGE_KEY !== "string") return;
    const entries = Object.entries(verifiedCleanEditionCache);
    if (entries.length > 500) {
      entries.sort((a, b) => (b[1]?.checkedAt || 0) - (a[1]?.checkedAt || 0));
      verifiedCleanEditionCache = Object.fromEntries(entries.slice(0, 450));
    }
    localStorage.setItem(CLEAN_EDITIONS_STORAGE_KEY, JSON.stringify(verifiedCleanEditionCache));
  } catch (e) {}
}

// --- Persistent Exact Word-Mute Store (localStorage) ---
let storedWordMutes = loadStoredWordMutes();

function loadStoredWordMutes() {
  try {
    const raw = localStorage.getItem(WORD_MUTES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function persistStoredWordMutes() {
  // No artificial song limit — keep all songs locally, and only trim oldest if browser storage is actually full
  try {
    localStorage.setItem(WORD_MUTES_STORAGE_KEY, JSON.stringify(storedWordMutes));
    return;
  } catch (e) {}

  try {
    let entries = Object.entries(storedWordMutes).sort(
      (a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0)
    );
    while (entries.length > 50) {
      const keepCount = Math.max(50, Math.floor(entries.length * 0.85));
      entries = entries.slice(0, keepCount);
      storedWordMutes = Object.fromEntries(entries);
      try {
        localStorage.setItem(WORD_MUTES_STORAGE_KEY, JSON.stringify(storedWordMutes));
        return;
      } catch (e2) {}
    }
  } catch (e3) {}
}

// Validate, sort, and merge overlapping/duplicate windows while preserving each cue's own source tool
function dedupeAndSortMuteWindows(windows) {
  const list = Array.isArray(windows) ? windows : [];
  const hasAiSibling = list.some(
    (w) => w && (w.source === "ai" || w.source === "ai-adjusted" || String(w.id || "").startsWith("ai_"))
  );

  const valid = list
    .filter((w) => w && Number.isFinite(Number(w.startMs)) && Number.isFinite(Number(w.endMs)) && Number(w.endMs) > Number(w.startMs))
    .map((w, idx) => {
      const startMs = Math.max(0, Math.round(Number(w.startMs)));
      const endMs = Math.min(startMs + 10000, Math.max(startMs + 250, Math.round(Number(w.endMs))));
      const source = inferCueSource(w, hasAiSibling);
      const aiMissCount = isAiLockedSource(source)
        ? 0
        : Math.min(10, Math.max(0, Math.floor(Number(w.aiMissCount) || 0)));
      return {
        id: w.id || `w_${startMs}_${endMs}_${idx}`,
        word: String(w.word || "swear").trim().slice(0, 32) || "swear",
        startMs,
        endMs,
        lineText: String(w.lineText || "").trim().slice(0, 140),
        source,
        category: inferCueCategory(w),
        calibrated: source !== "lrc",
        aiMissCount
      };
    })
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const merged = [];
  for (const w of valid) {
    const prev = merged[merged.length - 1];
    // Keep distinct filter categories separate so Official Clean Edits can skip hard "profanity"
    // without ever dropping an adjacent "mild" or "lords_name" cue!
    if (prev && prev.category === w.category && w.startMs <= prev.endMs + 150) {
      const prevPrio = CUE_SOURCE_PRIORITY[prev.source] || 1;
      const curPrio = CUE_SOURCE_PRIORITY[w.source] || 1;
      if (curPrio > prevPrio) {
        prev.id = w.id;
        prev.startMs = w.startMs;
        prev.endMs = w.endMs;
        prev.source = w.source;
        prev.calibrated = w.calibrated;
        prev.aiMissCount = isAiLockedSource(w.source) ? 0 : w.aiMissCount;
      } else if (curPrio === prevPrio) {
        prev.endMs = Math.min(prev.startMs + 10000, Math.max(prev.endMs, w.endMs));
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
      merged.push(w);
    }
  }
  return merged;
}

// --- Shared Cloudflare D1 Sync (so all Clean Music users benefit from saved timestamps) ---
async function fetchSharedMuteRecord(songKey) {
  if (!songKey || !navigator.onLine || typeof SHARED_MUTES_API_URL !== "string") return null;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
  try {
    const res = await fetch(`${SHARED_MUTES_API_URL}?key=${encodeURIComponent(songKey)}`, {
      cache: "no-store",
      signal: controller ? controller.signal : undefined
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.ok || !data.found || !data.record) return null;
    return data.record;
  } catch (e) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function pushSharedMuteRecord(songKey, record) {
  if (!songKey || !record || !navigator.onLine || typeof SHARED_MUTES_API_URL !== "string") return null;
  try {
    const res = await fetch(SHARED_MUTES_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        songKey,
        trackName: record.trackName || "Untitled",
        artist: record.artist || "",
        uri: record.uri || "",
        calibrated: Boolean(record.calibrated),
        windows: record.windows || []
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.ok && data.record) {
      // Align local cache with canonical server record (e.g., revision & server-deduped windows)
      const canonical = {
        trackName: data.record.trackName || record.trackName,
        artist: data.record.artist || record.artist,
        uri: data.record.uri || record.uri,
        calibrated: Boolean(data.record.calibrated),
        allAiVerified: Boolean(data.record.allAiVerified),
        updatedAt: Number(data.record.updatedAt) || Date.now(),
        revision: Number(data.record.revision) || 1,
        filterVersion: Number(record.filterVersion) || WORD_MUTES_FILTER_VERSION,
        windows: dedupeAndSortMuteWindows(data.record.windows)
      };
      storedWordMutes[songKey] = canonical;
      persistStoredWordMutes();
      if (currentPlayingTrack && getWordMuteSongKey(currentPlayingTrack) === songKey) {
        activeMuteWindows = canonical.windows.slice();
        refreshLyricStatusBadgeForActiveWindows();
      }
      return canonical;
    }
    return null;
  } catch (e) {
    return null;
  }
}

function normalizeComparableText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function cleanTrackTitleForLyrics(rawTitle) {
  return String(rawTitle || "")
    .replace(/\s*[\(\[](?:feat\.?|ft\.?|with|remaster(?:ed)?|live|radio edit|single version|album version|deluxe|bonus|explicit|clean|version|edit|mono|stereo)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s*-\s*(?:remaster(?:ed)?|live|radio edit|single version|album version|deluxe|bonus|explicit|clean|acoustic|demo|\d{4}\s+remaster).*$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// Stable key shared across album reissues of the exact same song + artist
function getWordMuteSongKey(track) {
  if (!track) return "";
  const full = (track.uri && trackLookupByUri.get(track.uri)) || track;
  const baseTitle = normalizeComparableText(cleanTrackTitleForLyrics(full.name || ""));
  const artist = normalizeComparableText(full.artists?.[0]?.name || "");
  if (baseTitle && artist) return `${baseTitle}::${artist}`;
  return full.uri || "";
}

function getStoredMuteRecordForTrack(track) {
  const key = getWordMuteSongKey(track);
  if (key && storedWordMutes[key]) return { key, record: storedWordMutes[key] };
  if (track?.uri && storedWordMutes[track.uri]) return { key: track.uri, record: storedWordMutes[track.uri] };
  return { key, record: null };
}

function saveWordMuteRecordForTrack(track, windows, markVerifiedCleanIfEmpty = false, opts = {}) {
  if (!track) return;
  const full = (track.uri && trackLookupByUri.get(track.uri)) || track;
  const key = getWordMuteSongKey(full);
  if (!key) return;

  const cleanedWindows = dedupeAndSortMuteWindows(windows);

  // Prevent duplicate entries under both legacy URI key and canonical song::artist key
  if (full.uri && full.uri !== key && storedWordMutes[full.uri]) {
    delete storedWordMutes[full.uri];
  }

  const prev = storedWordMutes[key];
  const allAiVerified = cleanedWindows.length > 0
    ? cleanedWindows.every((w) => isCueSettledForListening(w))
    : Boolean(markVerifiedCleanIfEmpty);
  const hasAnyNonLrc = cleanedWindows.some((w) => w.source !== "lrc" || isCueAiExhausted(w));

  const nextRecord = {
    trackName: full.name || "Untitled",
    artist: full.artists?.[0]?.name || "",
    uri: full.uri || prev?.uri || "",
    calibrated: Boolean((markVerifiedCleanIfEmpty && cleanedWindows.length === 0) || hasAnyNonLrc),
    allAiVerified,
    updatedAt: Number(opts.updatedAt) || Date.now(),
    revision: Number(opts.revision) || (Number(prev?.revision) || 0),
    filterVersion: Number(opts.filterVersion) || Number(prev?.filterVersion) || (cleanedWindows.some((w) => w.category === "lords_name") ? WORD_MUTES_FILTER_VERSION : 0),
    windows: cleanedWindows
  };

  storedWordMutes[key] = nextRecord;
  persistStoredWordMutes();

  if (currentPlayingTrack && getWordMuteSongKey(currentPlayingTrack) === key) {
    activeMuteWindows = cleanedWindows.slice();
    refreshLyricStatusBadgeForActiveWindows();
  }

  if (!opts.skipCloudSync) {
    pushSharedMuteRecord(key, nextRecord);
  }
}

function maskSwearWordPreview(word) {
  const s = String(word || "").trim();
  if (!s) return "****";
  if (s.length <= 2) return s[0] + "*";
  return s[0] + "*".repeat(Math.min(5, s.length - 1));
}

function formatPreciseTimestamp(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  const totalSec = safe / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, "0");
  return `${mins}:${secs}`;
}

// --- High-Precision 40ms Interpolated Playback Clock ---
function syncLyricClock(posMs, running) {
  lyricClockBasePosMs = Math.max(0, Number(posMs) || 0);
  lyricClockBasePerfMs = performance.now();
  lyricClockRunning = Boolean(running);
  ensureLyricPrecisionLoop();
}

function getInterpolatedPlaybackPosMs() {
  if (!lyricClockRunning) return lyricClockBasePosMs;
  const elapsed = Math.max(0, performance.now() - lyricClockBasePerfMs);
  const est = lyricClockBasePosMs + elapsed;
  return currentDurationMs > 0 ? Math.min(currentDurationMs, est) : est;
}

function ensureLyricPrecisionLoop() {
  if (lyricPrecisionInterval) return;
  lyricPrecisionInterval = setInterval(() => {
    if (!lyricClockRunning || isSeeking || currentRssEpisodeObj) return;
    if (!lyricMuteEnabled || activeMuteWindows.length === 0) return;
    const estPos = getInterpolatedPlaybackPosMs();
    evaluateSyncedLyricAutoMute(estPos);
  }, 40);
}

// --- Status Badge Helpers ---
function setLyricStatusBadge(text, tone = "") {
  lastLyricBadgeState = { text, tone };
  const badge = document.getElementById("lyric-status-badge");
  if (!badge) return;
  if (!text) {
    badge.style.display = "none";
    return;
  }
  badge.style.display = "inline-flex";
  badge.textContent = text;
  badge.className = tone ? `lyric-badge ${tone}` : "lyric-badge";
}

function refreshLyricStatusBadgeForActiveWindows() {
  if (!lyricMuteEnabled) {
    setLyricStatusBadge("Lyrics: Off");
    return;
  }
  const onCleanEdit = isCurrentTrackOfficialCleanEdit();
  const effectiveWindows = getActiveMuteWindowsForCurrentPolicy(activeMuteWindows, onCleanEdit);
  if (typeof isAutoScanBypassingUncalibratedFilter === "function" && isAutoScanBypassingUncalibratedFilter()) {
    setLyricStatusBadge("Listening (Filter Paused)", "warn");
    return;
  }
  if (onCleanEdit) {
    if (effectiveWindows.length > 0) {
      const suffix = isUsingRemoteSpeaker() && remoteVolumeUnsupported ? " (Local Only)" : "";
      setLyricStatusBadge(
        `Clean Edit • Filter (${effectiveWindows.length})${suffix}`,
        isUsingRemoteSpeaker() && remoteVolumeUnsupported ? "warn" : "armed"
      );
    } else {
      setLyricStatusBadge("Official Clean Edit", "armed");
    }
    return;
  }
  if (effectiveWindows.length > 0) {
    const allAi = effectiveWindows.every((w) => isAiLockedSource(w.source));
    const hasCalibrated = effectiveWindows.some((w) => w.source !== "lrc");
    const label = allAi ? "AI Exact Mute" : (hasCalibrated ? "Exact Mute" : "Word Mute");
    const suffix = isUsingRemoteSpeaker() && remoteVolumeUnsupported ? " (Local Only)" : "";
    setLyricStatusBadge(
      `${label} (${effectiveWindows.length})${suffix}`,
      isUsingRemoteSpeaker() && remoteVolumeUnsupported ? "warn" : "armed"
    );
  } else if (typeof autoScanPlanMode !== "undefined" && autoScanPlanMode === "full" && autoScanEnabled) {
    if (typeof autoScanCaptureActive !== "undefined" && autoScanCaptureActive) {
      setLyricStatusBadge("Auto-Scan: Full Song", "armed");
    } else {
      setLyricStatusBadge("No Lyrics • Auto-Scan", "warn");
    }
  } else if (syncedLyricLines.length > 0) {
    setLyricStatusBadge("Lyrics: Clean", "armed");
  }
}

function updateLyricMuteButton() {
  const btn = document.getElementById("lyric-mute-btn");
  if (btn) {
    btn.textContent = lyricMuteEnabled ? "Lyric Mute: On" : "Lyric Mute: Off";
    btn.className = lyricMuteEnabled ? "active-toggle" : "secondary";
  }
  if (!lyricMuteEnabled) {
    setLyricStatusBadge("Lyrics: Off");
  } else {
    refreshLyricStatusBadgeForActiveWindows();
  }
  if (typeof renderDetailsFilterControls === "function" && document.getElementById("details-filter-controls")) {
    renderDetailsFilterControls();
  }
}

// Target EVERY active-policy cue that has NOT yet been verified by AI AND has not exhausted its 2-attempt AI retry cap
function buildAutoScanTargetsFromWindows(windows) {
  return getActiveMuteWindowsForCurrentPolicy(dedupeAndSortMuteWindows(windows))
    .filter((w) => w && !isCueSettledForListening(w))
    .map((w, idx) => ({
      id: w.id || `tgt_${idx}`,
      startMs: Math.max(0, w.startMs - 2500),
      endMs: w.endMs + 2500,
      promptHint: w.lineText && w.lineText !== "Marked manually" ? w.lineText : (w.word || ""),
    }));
}

// Record an audible AI miss for a targeted cue so we stop retrying after MAX_AI_SCAN_ATTEMPTS
function recordAutoScanCueMiss(track, targetId) {
  if (!track || !targetId) return { missCount: 0, exhausted: false };
  const full = trackLookupByUri.get(track.uri) || track;
  const { record } = getStoredMuteRecordForTrack(full);
  const list = dedupeAndSortMuteWindows(
    record && Array.isArray(record.windows) ? record.windows : activeMuteWindows
  );
  let missCount = 0;
  let matched = false;
  const updated = list.map((w) => {
    if (w.id !== targetId || isAiLockedSource(w.source)) return w;
    matched = true;
    missCount = Math.min(10, (Number(w.aiMissCount) || 0) + 1);
    return { ...w, aiMissCount: missCount };
  });
  if (!matched) return { missCount: 0, exhausted: false };
  saveWordMuteRecordForTrack(full, updated, false);
  return { missCount, exhausted: missCount >= MAX_AI_SCAN_ATTEMPTS };
}

// --- Official Clean / Radio Edit Resolver (Titled + Untitled Spotify Clean Editions) ---
function isOfficialCleanEdit(track) {
  if (!track) return false;
  if (track.explicit === true) return false;
  if (track.uri && swappedCleanEditUris.has(track.uri)) return true;
  if (track.uri && verifiedCleanEditionCache[track.uri]?.isCleanEdition === true) return true;
  const title = String(track.name || "");
  const album = String(track.album?.name || "");
  return OFFICIAL_CLEAN_EDIT_REGEX.test(title) || OFFICIAL_CLEAN_EDIT_REGEX.test(album);
}

// Detect untitled Spotify Official Clean Editions (e.g. Clean UTOPIA "FE!N", Clean "Not Like Us",
// Clean "goosebumps", Clean "Trap Queen") by checking whether an explicit:true twin exists on Spotify
async function verifyOfficialCleanEditionOnSpotify(track) {
  if (!track || !track.uri || track.explicit === true) return false;
  if (isOfficialCleanEdit(track)) return true;

  const cached = verifiedCleanEditionCache[track.uri];
  if (cached && cached.isCleanEdition === false && Date.now() - (cached.checkedAt || 0) < CLEAN_EDITION_NEG_TTL_MS) {
    return false;
  }
  if (!navigator.onLine) return false;

  const full = trackLookupByUri.get(track.uri) || track;
  const baseTitle = cleanTrackTitleForLyrics(full.name || "");
  const primaryArtist = (full.artists && full.artists[0] && full.artists[0].name) || "";
  if (!baseTitle || !primaryArtist) return false;

  const normBaseTitle = normalizeComparableText(baseTitle);
  const normArtist = normalizeComparableText(primaryArtist);
  const origDurMs = Number(full.duration_ms) || 0;
  const origWasLive = /\blive\b/i.test(full.name || "");

  const matchesExplicitTwin = (items) => {
    for (const cand of items || []) {
      if (!cand || !cand.uri || cand.uri === track.uri) continue;
      if (cand.explicit !== true) continue;
      if (AVOID_ALT_VERSION_REGEX.test(cand.name || "") || AVOID_ALT_VERSION_REGEX.test(cand.album?.name || "")) continue;
      if (!origWasLive && /\blive\b/i.test(cand.name || "")) continue;

      const candArtist = normalizeComparableText(cand.artists?.[0]?.name || "");
      if (!candArtist || (candArtist !== normArtist && !candArtist.includes(normArtist) && !normArtist.includes(candArtist))) {
        continue;
      }
      const candBase = normalizeComparableText(cleanTrackTitleForLyrics(cand.name || ""));
      if (candBase !== normBaseTitle) continue;

      if (origDurMs > 0 && cand.duration_ms > 0 && Math.abs(cand.duration_ms - origDurMs) > 25000) {
        continue;
      }
      return true;
    }
    return false;
  };

  try {
    let foundTwin = false;
    const primaryQuery = `track:"${baseTitle}" artist:"${primaryArtist}"`;
    const primaryData = await spotifyFetch(`/search?q=${encodeURIComponent(primaryQuery)}&type=track&limit=15`).catch(() => null);
    foundTwin = matchesExplicitTwin(primaryData?.tracks?.items);

    // Fallback plain search for titles with stylized punctuation like "FE!N" or "Ridin'"
    if (!foundTwin && /[^a-z0-9\s]/i.test(baseTitle)) {
      const fallbackQuery = `"${baseTitle}" "${primaryArtist}"`;
      const fallbackData = await spotifyFetch(`/search?q=${encodeURIComponent(fallbackQuery)}&type=track&limit=15`).catch(() => null);
      foundTwin = matchesExplicitTwin(fallbackData?.tracks?.items);
    }

    verifiedCleanEditionCache[track.uri] = { isCleanEdition: foundTwin, checkedAt: Date.now() };
    persistCleanEditionCache();
    return foundTwin;
  } catch (e) {
    return false;
  }
}

async function findOfficialCleanEditOnSpotify(track) {
  if (!track || !track.uri || !navigator.onLine) return null;
  if (isOfficialCleanEdit(track)) return null;
  if (cleanEditLookupCache.has(track.uri)) {
    return cleanEditLookupCache.get(track.uri);
  }

  const full = trackLookupByUri.get(track.uri) || track;
  const baseTitle = cleanTrackTitleForLyrics(full.name || "");
  const primaryArtist = (full.artists && full.artists[0] && full.artists[0].name) || "";
  if (!baseTitle || !primaryArtist) {
    cleanEditLookupCache.set(track.uri, null);
    return null;
  }

  const normBaseTitle = normalizeComparableText(baseTitle);
  const normArtist = normalizeComparableText(primaryArtist);
  const origDurMs = Number(full.duration_ms) || 0;
  const origWasLive = /\blive\b/i.test(full.name || "");

  const queries = [
    `track:"${baseTitle}" artist:"${primaryArtist}"`,
    `"${baseTitle}" "${primaryArtist}" "radio edit"`,
    `"${baseTitle}" "${primaryArtist}" clean`
  ];

  try {
    const responses = await Promise.all(
      queries.map((q) =>
        spotifyFetch(`/search?q=${encodeURIComponent(q)}&type=track&limit=10`).catch(() => null)
      )
    );

    const candidates = [];
    const seen = new Set([track.uri]);

    responses.forEach((data) => {
      const items = (data && data.tracks && data.tracks.items) || [];
      items.forEach((cand) => {
        if (!cand || !cand.uri || seen.has(cand.uri)) return;
        seen.add(cand.uri);
        if (!isCleanTrack(cand)) return;
        if (!isOfficialCleanEdit(cand)) return;
        if (AVOID_ALT_VERSION_REGEX.test(cand.name || "") || AVOID_ALT_VERSION_REGEX.test(cand.album?.name || "")) return;
        if (!origWasLive && /\blive\b/i.test(cand.name || "")) return;

        const candArtist = normalizeComparableText(cand.artists?.[0]?.name || "");
        if (!candArtist || (candArtist !== normArtist && !candArtist.includes(normArtist) && !normArtist.includes(candArtist))) {
          return;
        }
        const candBase = normalizeComparableText(cleanTrackTitleForLyrics(cand.name || ""));
        if (candBase !== normBaseTitle) return;

        if (origDurMs > 0 && cand.duration_ms > 0 && Math.abs(cand.duration_ms - origDurMs) > 35000) {
          return;
        }

        let score = 10;
        if (/\bradio\s+edit\b/i.test(cand.name || "")) score += 10;
        else if (OFFICIAL_CLEAN_EDIT_REGEX.test(cand.name || "")) score += 6;
        if (origDurMs > 0 && cand.duration_ms > 0) {
          score -= Math.min(5, Math.abs(cand.duration_ms - origDurMs) / 7000);
        }
        candidates.push({ cand, score });
      });
    });

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0]?.cand || null;
    cleanEditLookupCache.set(track.uri, best);
    if (best) {
      swappedCleanEditUris.add(best.uri);
      indexTracks([best]);
    }
    return best;
  } catch (e) {
    return null;
  }
}

async function swapCurrentTrackToCleanEdit(originalTrack, cleanEditTrack) {
  if (!originalTrack || !cleanEditTrack || !cleanEditTrack.uri) return false;
  if (!currentPlayingTrack || currentPlayingTrack.uri !== originalTrack.uri) return false;
  if (isPaused || userRequestedPause || currentRssEpisodeObj) return false;

  const activeDev = getActiveTargetDeviceId();
  if (!activeDev) return false;

  let resumePosMs = getInterpolatedPlaybackPosMs() || currentPositionMs || 0;
  if (player && !isUsingRemoteSpeaker()) {
    try {
      const st = await player.getCurrentState();
      if (st && st.track_window?.current_track?.uri !== originalTrack.uri) return false;
      if (st && typeof st.position === "number") resumePosMs = st.position;
    } catch (e) {}
  }

  if (cleanEditTrack.duration_ms > 0 && resumePosMs >= cleanEditTrack.duration_ms - 1500) {
    return false;
  }

  swappedCleanEditUris.add(cleanEditTrack.uri);
  indexTracks([cleanEditTrack]);

  const idx = resolveQueueIndex(activeQueueTracks, originalTrack, activeQueueIndex);
  let urisToPlay = [cleanEditTrack.uri];
  if (idx >= 0) {
    activeQueueTracks[idx] = cleanEditTrack;
    activeQueueIndex = idx;
    const windowSlice = activeQueueTracks.slice(idx, idx + 100);
    urisToPlay = windowSlice.map((t) => (typeof t === "string" ? t : t.uri)).filter(Boolean);
    spotifyEnqueuedIndex = idx + windowSlice.length;
  }

  if (lyricAutoMutedActive && !isMuted) {
    lyricAutoMutedActive = false;
    await setSpotifyPlaybackVolume(preAutoMuteVolume || userVolume || 0.85);
  }

  currentPlayingTrack = cleanEditTrack;
  currentTrackIsOfficialCleanEdit = true;
  currentSyncedTrackUri = cleanEditTrack.uri;
  syncedLyricLines = [];
  activeMuteWindows = [];

  try {
    await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(activeDev)}`, {
      method: "PUT",
      body: JSON.stringify({
        uris: urisToPlay,
        offset: { position: 0 },
        position_ms: Math.max(0, Math.round(resumePosMs)),
      }),
    });
    setLyricStatusBadge("Official Clean Edit", "armed");
    setStatus(`Switched to official Clean / Radio Edit: "${cleanEditTrack.name}"`);
    renderNextThreeSongs(null);
    if (typeof refreshKaraokeViewForTrack === "function") {
      refreshKaraokeViewForTrack(cleanEditTrack, false);
    }
    // Still arm mild-word & Lord's-name cues for the Clean Edit (Option 1)
    currentSyncedTrackUri = null;
    loadSyncedLyricsForTrack(cleanEditTrack);
    return true;
  } catch (e) {
    return false;
  }
}

// --- LRC & Enhanced-LRC Word-Level Extraction ---
function lineContainsBlockedWord(text, opts = {}) {
  return containsBlockedWord(text, opts);
}

function findBlockedMatchesInText(text, opts = {}) {
  const str = String(text || "");
  const hits = [];
  const hardList = typeof HARD_PROFANITY_PATTERNS !== "undefined" ? HARD_PROFANITY_PATTERNS : BLOCKED_WORD_PATTERNS;
  const mildList = typeof MILD_PROFANITY_PATTERNS !== "undefined" ? MILD_PROFANITY_PATTERNS : [];

  hardList.forEach((rx) => {
    const gRx = new RegExp(rx.source, "gi");
    let m;
    while ((m = gRx.exec(str)) !== null) {
      hits.push({
        word: m[0],
        index: m.index,
        length: m[0].length,
        category: "profanity"
      });
    }
  });
  mildList.forEach((rx) => {
    const gRx = new RegExp(rx.source, "gi");
    let m;
    while ((m = gRx.exec(str)) !== null) {
      hits.push({
        word: m[0],
        index: m.index,
        length: m[0].length,
        category: "mild"
      });
    }
  });
  if (typeof findLordsNameMatchesInText === "function") {
    const lordsHits = findLordsNameMatchesInText(str, {
      ...opts,
      forceEnabled: opts.includeLordsName === true,
    });
    lordsHits.forEach((lh) => hits.push(lh));
  }
  const catRank = (c) => (c === "profanity" ? 0 : c === "mild" ? 1 : 2);
  hits.sort((a, b) => a.index - b.index || catRank(a.category) - catRank(b.category) || b.length - a.length);
  // Deduplicate overlapping regex matches (prefer higher severity category if overlapping)
  const deduped = [];
  for (const h of hits) {
    const prev = deduped[deduped.length - 1];
    if (prev && h.index < prev.index + prev.length) {
      if (catRank(h.category) < catRank(prev.category)) {
        prev.category = h.category;
      }
      continue;
    }
    deduped.push(h);
  }
  return deduped;
}

function parseTimestampToMs(minsStr, secsStr, fracStr) {
  const mins = Number(minsStr) || 0;
  const secs = Number(secsStr) || 0;
  const fracRaw = fracStr || "0";
  const ms = fracRaw.length === 1
    ? Number(fracRaw) * 100
    : fracRaw.length === 2
      ? Number(fracRaw) * 10
      : Number(fracRaw);
  return mins * 60000 + secs * 1000 + ms;
}

// Parse standard LRC (and Enhanced LRC `<mm:ss.xx>` word timestamps when present)
function parseLrcLines(lrcText, track = null) {
  if (!lrcText || typeof lrcText !== "string") return [];
  const rows = [];
  const lineRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;

  lrcText.split(/\r?\n/).forEach((rawLine) => {
    const match = rawLine.match(lineRegex);
    if (!match) return;
    const startMs = parseTimestampToMs(match[1], match[2], match[3]);
    const rawContent = (match[4] || "").trim();

    // Detect Enhanced LRC inline word tags like `<00:40.12>ass`
    const enhancedTokens = [];
    const enhRx = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]*)/g;
    let em;
    while ((em = enhRx.exec(rawContent)) !== null) {
      enhancedTokens.push({
        startMs: parseTimestampToMs(em[1], em[2], em[3]),
        text: (em[4] || "").trim()
      });
    }

    const plainText = rawContent.replace(/<\d{1,2}:\d{2}(?:\.\d{1,3})?>/g, " ").replace(/\s+/g, " ").trim();
    rows.push({
      startMs,
      text: plainText,
      enhancedTokens,
    });
  });

  rows.sort((a, b) => a.startMs - b.startMs);
  const isReligiousSong = typeof isReligiousSongContext === "function"
    ? isReligiousSongContext(rows, track)
    : false;
  return rows.map((row, idx) => {
    const nextRow = rows[idx + 1];
    const nextStartMs = nextRow ? nextRow.startMs : row.startMs + 4500;
    const flagged = findBlockedMatchesInText(row.text, {
      track,
      isReligiousSong,
      includeLordsName: true,
    }).length > 0;
    return {
      ...row,
      isReligiousSong,
      flagged,
      endMs: nextStartMs,
    };
  });
}

// Extract tight word-level mute windows from parsed LRC lines (capping instrumental gaps!)
function extractWordMuteWindowsFromLrc(lines, track = null) {
  const windows = [];
  const isReligiousSong = Array.isArray(lines) && lines.length > 0 && typeof lines[0].isReligiousSong === "boolean"
    ? lines[0].isReligiousSong
    : (typeof isReligiousSongContext === "function" ? isReligiousSongContext(lines, track) : false);
  const matchOpts = { track, isReligiousSong, includeLordsName: true };

  (lines || []).forEach((line, lineIdx) => {
    if (!line) return;
    const lineMatches = findBlockedMatchesInText(line.text, matchOpts);
    if (!lineMatches.length) return;

    // 1. If Enhanced LRC provided exact inline word timestamps, map single- or multi-word matches directly!
    if (Array.isArray(line.enhancedTokens) && line.enhancedTokens.length > 0) {
      const tokenSpans = [];
      let rebuilt = "";
      line.enhancedTokens.forEach((tok, tokIdx) => {
        if (!tok.text) return;
        if (rebuilt.length > 0) rebuilt += " ";
        const startChar = rebuilt.length;
        rebuilt += tok.text;
        tokenSpans.push({ tok, tokIdx, startChar, endChar: rebuilt.length });
      });
      const enhMatches = findBlockedMatchesInText(rebuilt, matchOpts);
      enhMatches.forEach((m, hitIdx) => {
        const covered = tokenSpans.filter((sp) => sp.endChar > m.index && sp.startChar < m.index + m.length);
        if (!covered.length) return;
        const firstTok = covered[0].tok;
        const lastIdx = covered[covered.length - 1].tokIdx;
        const lastTok = covered[covered.length - 1].tok;
        const nextTok = line.enhancedTokens[lastIdx + 1];
        const rawEnd = nextTok ? nextTok.startMs : Math.min(line.endMs, lastTok.startMs + 650);
        const dur = Math.min(1800, Math.max(350, rawEnd - firstTok.startMs));
        windows.push({
          id: `lrc_enh_${lineIdx}_${hitIdx}`,
          word: m.word,
          startMs: Math.max(0, firstTok.startMs - 160),
          endMs: firstTok.startMs + dur + 120,
          lineText: line.text,
          source: "lrc-exact",
          category: m.category || "profanity",
          calibrated: true
        });
      });
      return;
    }

    // 2. Standard line-synced LRC: cap sung duration to exclude instrumental pauses & interpolate word position
    const rawGapMs = Math.max(700, (line.endMs || line.startMs + 3500) - line.startMs);
    const wordCount = Math.max(1, line.text.split(/\s+/).filter(Boolean).length);
    const estimatedSungMs = Math.min(rawGapMs, Math.max(1100, Math.min(5500, wordCount * 340)));
    const totalLen = Math.max(1, line.text.length);

    lineMatches.forEach((m, hitIdx) => {
      const centerRatio = (m.index + m.length * 0.5) / totalLen;
      const estimatedCenterMs = line.startMs + estimatedSungMs * centerRatio;
      // Give multi-word phrases (e.g., "Oh my God") a slightly wider proportional window
      const phraseWords = m.word.split(/\s+/).filter(Boolean).length;
      const halfMs = phraseWords > 1
        ? Math.min(950, WORD_MUTE_DEFAULT_HALF_MS + (phraseWords - 1) * 180)
        : WORD_MUTE_DEFAULT_HALF_MS;
      const startMs = Math.max(line.startMs - 150, estimatedCenterMs - halfMs);
      const endMs = Math.min(line.startMs + estimatedSungMs + 250, estimatedCenterMs + halfMs);

      windows.push({
        id: `lrc_est_${lineIdx}_${hitIdx}`,
        word: m.word,
        startMs: Math.max(0, Math.round(startMs)),
        endMs: Math.round(Math.max(startMs + 550, endMs)),
        lineText: line.text,
        source: "lrc",
        category: m.category || "profanity",
        calibrated: false
      });
    });
  });

  // Merge overlapping windows of the same category (keep mild/lords_name separate from hard profanity)
  windows.sort((a, b) => a.startMs - b.startMs);
  const merged = [];
  for (const w of windows) {
    const prev = merged[merged.length - 1];
    if (prev && prev.category === w.category && w.startMs <= prev.endMs + 150) {
      prev.endMs = Math.max(prev.endMs, w.endMs);
      if (!prev.word.includes(w.word)) prev.word = `${prev.word}, ${w.word}`;
    } else {
      merged.push(w);
    }
  }
  return merged;
}

async function queryLrclibExact(trackName, artistName, durationSec) {
  const params = new URLSearchParams({
    track_name: trackName,
    artist_name: artistName,
  });
  if (durationSec > 0) {
    params.set("duration", String(durationSec));
  }
  const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`);
  if (!res.ok) return null;
  const data = await res.json();
  return data && data.syncedLyrics ? data.syncedLyrics : null;
}

async function queryLrclibSearch(trackName, artistName, durationSec) {
  const params = new URLSearchParams({
    track_name: trackName,
    artist_name: artistName,
  });
  const res = await fetch(`https://lrclib.net/api/search?${params.toString()}`);
  if (!res.ok) return null;
  const list = await res.json();
  if (!Array.isArray(list) || list.length === 0) return null;

  const withSynced = list.filter((item) => item && typeof item.syncedLyrics === "string" && item.syncedLyrics.trim());
  if (!withSynced.length) return null;

  if (durationSec > 0) {
    withSynced.sort((a, b) => {
      const da = Math.abs((Number(a.duration) || 0) - durationSec);
      const db = Math.abs((Number(b.duration) || 0) - durationSec);
      return da - db;
    });
  }
  return withSynced[0].syncedLyrics;
}

async function fetchSyncedLrcForTrack(full, track) {
  const rawTitle = full.name || track.name || "";
  const cleanedTitle = cleanTrackTitleForLyrics(rawTitle);
  const artist = (full.artists && full.artists[0] && full.artists[0].name)
    || (track.artists && track.artists[0] && track.artists[0].name)
    || "";
  const durationSec = Math.round(((full.duration_ms || track.duration_ms || 0) / 1000));
  if (!rawTitle || !artist) return null;

  let lrcText = await queryLrclibExact(rawTitle, artist, durationSec);
  if (!lrcText && cleanedTitle && cleanedTitle.toLowerCase() !== rawTitle.toLowerCase()) {
    lrcText = await queryLrclibExact(cleanedTitle, artist, durationSec);
  }
  if (!lrcText) {
    lrcText = await queryLrclibSearch(cleanedTitle || rawTitle, artist, durationSec);
  }
  return lrcText || null;
}

// One-time upgrade for pre-v2 cached/shared tracks: merge any newly detected Lord's-name-in-vain cues
// from LRCLIB without ever overwriting existing AI or manual timestamps!
async function upgradeLegacyRecordWithLordsNameCues(full, track, songKey, activeRecord) {
  if (!navigator.onLine || !full || !songKey || !activeRecord) return;
  try {
    const lrcText = await fetchSyncedLrcForTrack(full, track);
    if (currentSyncedTrackUri !== track.uri) return;
    if (!lrcText) {
      if (storedWordMutes[songKey]) {
        storedWordMutes[songKey].filterVersion = WORD_MUTES_FILTER_VERSION;
        persistStoredWordMutes();
      }
      return;
    }
    syncedLyricLines = parseLrcLines(lrcText, full);
    currentTrackIsReligious = Boolean(syncedLyricLines[0]?.isReligiousSong);
    if (typeof storeKaraokeLyricsInCache === "function") {
      storeKaraokeLyricsInCache(track.uri, lrcText, "");
    }
    const extracted = extractWordMuteWindowsFromLrc(syncedLyricLines, full);
    const newLordsWindows = extracted.filter((w) => w.category === "lords_name");
    const existing = dedupeAndSortMuteWindows(activeRecord.windows || []);
    const additions = newLordsWindows.filter(
      (nw) => !existing.some((ex) => Math.abs(ex.startMs - nw.startMs) <= 2200)
    );
    if (additions.length > 0) {
      const merged = dedupeAndSortMuteWindows([...existing, ...additions]);
      saveWordMuteRecordForTrack(full, merged, false, { filterVersion: WORD_MUTES_FILTER_VERSION });
      const pendingTargets = buildAutoScanTargetsFromWindows(merged);
      if (pendingTargets.length > 0 && typeof configureAutoScanForTrack === "function") {
        configureAutoScanForTrack(full, "targeted", pendingTargets);
      }
      maybeReportQuestionableMuteCount(full, getActiveMuteWindowsForCurrentPolicy(merged));
      refreshLyricStatusBadgeForActiveWindows();
      if (typeof renderDetailsMuteCues === "function" && document.getElementById("details-mute-cues")) {
        renderDetailsMuteCues(full);
      }
    } else if (storedWordMutes[songKey]) {
      storedWordMutes[songKey].filterVersion = WORD_MUTES_FILTER_VERSION;
      persistStoredWordMutes();
    }
  } catch (e) {}
}

// Load local cached cues immediately, check shared Cloudflare D1 database, then fall back to LRCLIB
async function loadSyncedLyricsForTrack(track) {
  if (!track || !track.uri) return;
  if (currentSyncedTrackUri === track.uri) return;
  currentSyncedTrackUri = track.uri;
  syncedLyricLines = [];
  activeMuteWindows = [];
  currentTrackIsReligious = typeof isReligiousTrackMetadata === "function" ? isReligiousTrackMetadata(track) : false;
  currentTrackIsOfficialCleanEdit = false;
  if (typeof refreshKaraokeViewForTrack === "function") {
    refreshKaraokeViewForTrack(track, false);
  }

  if (isEpisodeUri(track.uri) || isRssEpisodeUri(track.uri)) {
    if (typeof configureAutoScanForTrack === "function") configureAutoScanForTrack(null, "idle");
    setLyricStatusBadge("");
    return;
  }

  const full = trackLookupByUri.get(track.uri) || track;
  currentTrackIsReligious = typeof isReligiousTrackMetadata === "function" ? isReligiousTrackMetadata(full) : false;
  currentTrackIsOfficialCleanEdit = isOfficialCleanEdit(full);
  if (typeof configureAutoScanForTrack === "function") configureAutoScanForTrack(full, "idle");

  if (!lyricMuteEnabled) {
    setLyricStatusBadge("Lyrics: Off");
    return;
  }

  if (currentTrackIsOfficialCleanEdit) {
    setLyricStatusBadge("Official Clean Edit", "armed");
  }

  // 1. Arm local cached timestamps immediately (zero delay & works offline!)
  const { key: songKey, record: localRecord } = getStoredMuteRecordForTrack(full);
  let activeRecord = localRecord || null;
  if (activeRecord && Array.isArray(activeRecord.windows)) {
    if (activeRecord.windows.length > 0) {
      activeMuteWindows = dedupeAndSortMuteWindows(activeRecord.windows);
      refreshLyricStatusBadgeForActiveWindows();
    } else if (activeRecord.calibrated) {
      activeMuteWindows = [];
      setLyricStatusBadge("Lyrics: Clean", "armed");
    }
  }

  if (!navigator.onLine) {
    if (!activeRecord) {
      setLyricStatusBadge("Lyrics: Offline");
    }
    return;
  }

  // 2. Check the shared Cloudflare D1 database so all users benefit from everyone's saved timestamps
  if (!activeRecord) {
    setLyricStatusBadge("Lyrics: Checking...");
  }
  const sharedRecord = await fetchSharedMuteRecord(songKey);
  if (currentSyncedTrackUri !== track.uri) return;

  if (sharedRecord && Array.isArray(sharedRecord.windows)) {
    const sharedIsNewer = !activeRecord
      || (sharedRecord.allAiVerified && !activeRecord.allAiVerified)
      || (sharedRecord.calibrated && !activeRecord.calibrated)
      || (Number(sharedRecord.revision) || 0) > (Number(activeRecord.revision) || 0)
      || (Number(sharedRecord.updatedAt) || 0) > (Number(activeRecord.updatedAt) || 0);

    if (sharedIsNewer) {
      saveWordMuteRecordForTrack(full, sharedRecord.windows, Boolean(sharedRecord.calibrated && sharedRecord.windows.length === 0), {
        skipCloudSync: true,
        updatedAt: sharedRecord.updatedAt,
        revision: sharedRecord.revision
      });
      activeRecord = storedWordMutes[songKey];
      if (typeof renderDetailsMuteCues === "function" && document.getElementById("details-mute-cues")) {
        renderDetailsMuteCues(full);
      }
    }
  }

  // If we now have a saved/shared record (either with mute cues or explicitly calibrated clean), use it!
  if (activeRecord && Array.isArray(activeRecord.windows)) {
    const needsLordsNameUpgrade =
      (typeof isLordsNameFilterEnabled !== "function" || isLordsNameFilterEnabled()) &&
      !currentTrackIsReligious &&
      (Number(activeRecord.filterVersion) || 0) < WORD_MUTES_FILTER_VERSION &&
      !activeRecord.windows.some((w) => isLordsNameMuteWindow(w));

    if (activeRecord.windows.length > 0) {
      activeMuteWindows = dedupeAndSortMuteWindows(activeRecord.windows);
      if (!sharedRecord && songKey) {
        // Backfill older local-only records into the shared D1 database
        pushSharedMuteRecord(songKey, activeRecord);
      }

      // If this non-explicit track has hard-profanity cues from explicit LRCLIB lyrics,
      // check whether Spotify actually has an explicit:true twin (meaning this IS Spotify's Official Clean Edition!)
      if (!currentTrackIsOfficialCleanEdit && activeMuteWindows.some((w) => isHardProfanityMuteWindow(w))) {
        const verifiedClean = await verifyOfficialCleanEditionOnSpotify(full);
        if (currentSyncedTrackUri !== track.uri) return;
        if (verifiedClean) {
          currentTrackIsOfficialCleanEdit = true;
        }
      }

      // Queue Auto-Scan ONLY for active-policy cues (skipping label-censored hard profanity on Clean Editions!)
      const pendingTargets = buildAutoScanTargetsFromWindows(activeMuteWindows);
      if (pendingTargets.length > 0 && typeof configureAutoScanForTrack === "function") {
        configureAutoScanForTrack(full, "targeted", pendingTargets);
      }

      const effectiveCount = getActiveMuteWindowsForCurrentPolicy(activeMuteWindows).length;
      refreshLyricStatusBadgeForActiveWindows();
      const sourceLabel = sharedRecord ? "shared" : (activeRecord.calibrated ? "exact" : "saved");
      if (currentTrackIsOfficialCleanEdit) {
        setStatus(
          effectiveCount > 0
            ? `Official Clean Edit — keeping ${effectiveCount} mild / Lord's-name filter(s) active`
            : `Playing Spotify Official Clean Edition: "${full.name || "song"}"`
        );
      } else if (effectiveCount > 0) {
        setStatus(`Loaded ${effectiveCount} ${sourceLabel} mute timestamp(s) for "${full.name || "song"}"`);
      }

      if (needsLordsNameUpgrade) {
        upgradeLegacyRecordWithLordsNameCues(full, track, songKey, activeRecord);
      }

      if (!currentTrackIsOfficialCleanEdit && pendingTargets.length > 0) {
        // Skip Clean Edit auto-swap while Listening is actively capturing uncalibrated/manual timestamps
        if (!(typeof autoScanCaptureActive !== "undefined" && autoScanCaptureActive && autoScanEnabled)) {
          findOfficialCleanEditOnSpotify(full).then((cleanEdit) => {
            if (cleanEdit && currentSyncedTrackUri === track.uri && lyricMuteEnabled) {
              swapCurrentTrackToCleanEdit(full, cleanEdit);
            }
          });
        }
      }
      return;
    }
    if (activeRecord.calibrated) {
      activeMuteWindows = [];
      setLyricStatusBadge("Lyrics: Clean", "armed");
      if (needsLordsNameUpgrade) {
        upgradeLegacyRecordWithLordsNameCues(full, track, songKey, activeRecord);
      }
      return;
    }
  }

  // 3. Neither local nor shared D1 has timestamps yet — extract from LRCLIB and share with all users
  setLyricStatusBadge("Lyrics: Checking...");

  const rawTitle = full.name || track.name || "";
  const artist = (full.artists && full.artists[0] && full.artists[0].name)
    || (track.artists && track.artists[0] && track.artists[0].name)
    || "";
  if (!rawTitle || !artist) {
    setLyricStatusBadge("Lyrics: Unavailable");
    return;
  }

  try {
    const lrcText = await fetchSyncedLrcForTrack(full, track);

    if (currentSyncedTrackUri !== track.uri) return;

    if (lrcText) {
      syncedLyricLines = parseLrcLines(lrcText, full);
      currentTrackIsReligious = Boolean(syncedLyricLines[0]?.isReligiousSong);
      if (typeof storeKaraokeLyricsInCache === "function") {
        storeKaraokeLyricsInCache(track.uri, lrcText, "");
      }
      if (typeof refreshKaraokeViewForTrack === "function") {
        refreshKaraokeViewForTrack(full, true);
      }
      const extractedWindows = extractWordMuteWindowsFromLrc(syncedLyricLines, full);

      // Before arming hard-profanity mutes or firing Parent Portal alerts, check if this track
      // is already Spotify's untitled Official Clean Edition (i.e. has an explicit:true twin on Spotify)
      if (!currentTrackIsOfficialCleanEdit && extractedWindows.some((w) => isHardProfanityMuteWindow(w))) {
        const verifiedClean = await verifyOfficialCleanEditionOnSpotify(full);
        if (currentSyncedTrackUri !== track.uri) return;
        if (verifiedClean) {
          currentTrackIsOfficialCleanEdit = true;
        }
      }

      const effectiveExtracted = getActiveMuteWindowsForCurrentPolicy(extractedWindows, currentTrackIsOfficialCleanEdit);

      if (!lyricMuteEnabled) {
        setLyricStatusBadge("Lyrics: Off");
      } else if (extractedWindows.length > 0) {
        activeMuteWindows = extractedWindows;
        // Only count active cues and suppress false explicit-lyric alerts on verified Official Clean Editions
        if (!currentTrackIsOfficialCleanEdit) {
          maybeReportQuestionableMuteCount(full, effectiveExtracted);
        }
        // Persist the computed word-level timestamps so future plays load them immediately
        const allAiLocked = effectiveExtracted.length > 0 && effectiveExtracted.every((w) => isAiLockedSource(w.source));
        saveWordMuteRecordForTrack(full, extractedWindows, false, { filterVersion: WORD_MUTES_FILTER_VERSION });
        const scanTargets = buildAutoScanTargetsFromWindows(extractedWindows);
        if (scanTargets.length > 0 && typeof configureAutoScanForTrack === "function") {
          configureAutoScanForTrack(full, "targeted", scanTargets);
        }
        refreshLyricStatusBadgeForActiveWindows();
        if (currentTrackIsOfficialCleanEdit) {
          setStatus(
            effectiveExtracted.length > 0
              ? `Official Clean Edit — keeping ${effectiveExtracted.length} mild / Lord's-name filter(s) active`
              : `Playing Spotify Official Clean Edition: "${full.name || "song"}"`
          );
        } else if (effectiveExtracted.length === 0) {
          setLyricStatusBadge("Lyrics: Clean", "armed");
        } else if (typeof autoScanCaptureActive !== "undefined" && autoScanCaptureActive && autoScanEnabled && !allAiLocked) {
          setStatus(`Listening for exact swear timestamps on "${full.name || "song"}" (uncalibrated filter paused)`);
        } else {
          setStatus(`Word mute armed (${effectiveExtracted.length}) — checking for official Clean Edit...`);
          findOfficialCleanEditOnSpotify(full).then((cleanEdit) => {
            if (cleanEdit && currentSyncedTrackUri === track.uri && lyricMuteEnabled) {
              swapCurrentTrackToCleanEdit(full, cleanEdit);
            }
          });
        }
      } else {
        refreshLyricStatusBadgeForActiveWindows();
      }
    } else if (activeRecord && Array.isArray(activeRecord.windows) && activeRecord.windows.length > 0) {
      activeMuteWindows = activeRecord.windows.slice();
      maybeReportQuestionableMuteCount(full, getActiveMuteWindowsForCurrentPolicy(activeMuteWindows));
      if (!activeRecord.calibrated && typeof configureAutoScanForTrack === "function") {
        configureAutoScanForTrack(full, "targeted", buildAutoScanTargetsFromWindows(activeMuteWindows));
      }
      refreshLyricStatusBadgeForActiveWindows();
    } else {
      // LRCLIB does not have synced lyrics — arm Auto-Scan to listen through the entire song
      if (autoScanEnabled && typeof configureAutoScanForTrack === "function") {
        configureAutoScanForTrack(full, "full");
        refreshLyricStatusBadgeForActiveWindows();
      } else {
        setLyricStatusBadge(lyricMuteEnabled ? "Lyrics: Unavailable" : "Lyrics: Off");
      }
    }
  } catch (e) {
    if (currentSyncedTrackUri === track.uri) {
      if (autoScanEnabled && typeof configureAutoScanForTrack === "function") {
        configureAutoScanForTrack(full, "full");
        refreshLyricStatusBadgeForActiveWindows();
      } else {
        setLyricStatusBadge(lyricMuteEnabled ? "Lyrics: Unavailable" : "Lyrics: Off");
      }
    }
  }
}

// --- Interactive Cue Editor Helpers (called from Details Modal) ---
function markSwearAtCurrentTimestamp(track, wordLabel = "swear") {
  if (!track) return;
  const full = trackLookupByUri.get(track.uri) || track;
  const nowPos = Math.round(getInterpolatedPlaybackPosMs() || currentPositionMs || 0);
  // User typically taps right after hearing the word (~0.5s reaction time), so center window slightly behind current pos
  const startMs = Math.max(0, nowPos - 900);
  const endMs = Math.max(startMs + 600, nowPos + 150);
  const { record } = getStoredMuteRecordForTrack(full);
  const existing = dedupeAndSortMuteWindows(record && Array.isArray(record.windows) ? record.windows : activeMuteWindows);
  existing.push({
    id: `manual_${Date.now()}`,
    word: (wordLabel || "swear").trim() || "swear",
    startMs,
    endMs,
    lineText: "Marked manually",
    source: "manual",
    calibrated: true
  });
  saveWordMuteRecordForTrack(full, existing, false);
  setStatus(`Saved & shared manual mute cue at ${formatPreciseTimestamp(startMs)} – ${formatPreciseTimestamp(endMs)}`);
}

function adjustWordMuteCue(track, cueId, deltaStartMs, deltaEndMs) {
  if (!track || !cueId) return;
  const full = trackLookupByUri.get(track.uri) || track;
  const { record } = getStoredMuteRecordForTrack(full);
  const list = dedupeAndSortMuteWindows(record && Array.isArray(record.windows) ? record.windows : activeMuteWindows);
  const updated = list.map((w) => {
    if (w.id !== cueId) return w;
    const nextStart = Math.max(0, w.startMs + deltaStartMs);
    const nextEnd = Math.max(nextStart + 300, w.endMs + deltaEndMs);
    // Manual adjustment ONLY locks/overrides AI if AI detected this cue first ("ai" -> "ai-adjusted")
    const nextSource = (w.source === "ai" || w.source === "ai-adjusted") ? "ai-adjusted" : "manual";
    return { ...w, startMs: nextStart, endMs: nextEnd, source: nextSource, calibrated: true };
  });
  saveWordMuteRecordForTrack(full, updated, false);
}

function deleteWordMuteCue(track, cueId) {
  if (!track || !cueId) return;
  const full = trackLookupByUri.get(track.uri) || track;
  const { record } = getStoredMuteRecordForTrack(full);
  const list = dedupeAndSortMuteWindows(record && Array.isArray(record.windows) ? record.windows : activeMuteWindows);
  const remaining = list.filter((w) => w.id !== cueId);
  saveWordMuteRecordForTrack(full, remaining, remaining.length === 0);
}

// --- Volume Control & Real-Time Evaluation ---
async function setSpotifyPlaybackVolume(volFraction) {
  const clamped = Math.min(1, Math.max(0, Number(volFraction) || 0));
  if (isUsingRemoteSpeaker()) {
    const targetDev = getActiveTargetDeviceId();
    const pct = Math.round(clamped * 100);
    try {
      await spotifyFetch(`/me/player/volume?volume_percent=${pct}&device_id=${encodeURIComponent(targetDev)}`, {
        method: "PUT",
      });
      remoteVolumeUnsupported = false;
      return true;
    } catch (err) {
      remoteVolumeUnsupported = true;
      setLyricStatusBadge("Lyrics: Remote Speaker Unsupported", "warn");
      setStatus("Remote speaker does not allow remote volume auto-mute; switch to This Phone Browser for Lyric Mute.");
      return false;
    }
  }
  if (player) {
    try {
      await player.setVolume(clamped);
      return true;
    } catch (e) {
      return false;
    }
  }
  return false;
}

function getRestoreVolumeFraction() {
  if (isUsingRemoteSpeaker()) {
    if (Number.isFinite(preAutoMuteVolume) && preAutoMuteVolume > 0) {
      return Math.min(1, Math.max(0.01, preAutoMuteVolume));
    }
    if (typeof activeCastDeviceVolume === "number" && activeCastDeviceVolume > 0) {
      return Math.min(1, Math.max(0.01, activeCastDeviceVolume / 100));
    }
    return 0.35;
  }
  if (Number.isFinite(preAutoMuteVolume) && preAutoMuteVolume > 0.01) {
    return Math.min(1, preAutoMuteVolume);
  }
  return userVolume || 0.85;
}

async function captureCurrentUserVolume(fetchLiveRemote = false) {
  if (isUsingRemoteSpeaker()) {
    // Read the cast speaker's real current volume before muting so unmuting restores the exact same level
    if (fetchLiveRemote && !isMuted && !lyricAutoMutedActive) {
      try {
        const st = await spotifyFetch("/me/player");
        const livePct = st && st.device && typeof st.device.volume_percent === "number"
          ? st.device.volume_percent
          : null;
        if (livePct !== null && livePct > 0) {
          activeCastDeviceVolume = livePct;
          preAutoMuteVolume = livePct / 100;
          return preAutoMuteVolume;
        }
      } catch (e) {}
    }
    if (typeof activeCastDeviceVolume === "number" && activeCastDeviceVolume > 0) {
      preAutoMuteVolume = activeCastDeviceVolume / 100;
      return preAutoMuteVolume;
    }
    if (Number.isFinite(preAutoMuteVolume) && preAutoMuteVolume > 0) {
      return preAutoMuteVolume;
    }
    preAutoMuteVolume = 0.35;
    return preAutoMuteVolume;
  }

  if (player && typeof player.getVolume === "function") {
    try {
      const currentVol = await player.getVolume();
      if (Number.isFinite(currentVol) && currentVol > 0.01) {
        saveUserVolumeToStorage(currentVol);
        preAutoMuteVolume = currentVol;
        return preAutoMuteVolume;
      }
    } catch (e) {}
  }
  preAutoMuteVolume = userVolume || 0.85;
  return preAutoMuteVolume;
}

// Mute audio ONLY during the exact stored word timestamp window and restore immediately after
async function evaluateSyncedLyricAutoMute(posMs) {
  if ((!player && !isUsingRemoteSpeaker()) || isMuted || currentRssEpisodeObj) return;
  if (lyricMuteTransitionBusy) return;

  // Per-cue Listening bypass: when Listening is active, disable muting ONLY on cues that still
  // need AI scanning — keep muting AI-locked cues AND cues that already exhausted AI retries (fallback)!
  const listeningActive = typeof autoScanEnabled !== "undefined" && autoScanEnabled
    && typeof autoScanCaptureActive !== "undefined" && autoScanCaptureActive;

  const policyWindows = getActiveMuteWindowsForCurrentPolicy(activeMuteWindows);
  const eligibleWindows = listeningActive
    ? policyWindows.filter((w) => isCueSettledForListening(w))
    : policyWindows;

  if (!lyricMuteEnabled || eligibleWindows.length === 0) {
    if (lyricAutoMutedActive) {
      lyricMuteTransitionBusy = true;
      lyricAutoMutedActive = false;
      try {
        await setSpotifyPlaybackVolume(getRestoreVolumeFraction());
      } finally {
        lyricMuteTransitionBusy = false;
      }
    }
    return;
  }

  const pos = Number(posMs) || 0;
  const lookaheadPos = pos + LYRIC_LOOKAHEAD_MS;
  const shouldMute = eligibleWindows.some(
    (w) => lookaheadPos >= w.startMs && pos <= w.endMs + LYRIC_TAIL_PAD_MS
  );

  if (shouldMute && !lyricAutoMutedActive) {
    lyricMuteTransitionBusy = true;
    lyricAutoMutedActive = true;
    try {
      await captureCurrentUserVolume(false);
      const ok = await setSpotifyPlaybackVolume(0);
      if (ok) {
        setStatus("Muted flagged word");
      } else {
        lyricAutoMutedActive = false;
      }
    } finally {
      lyricMuteTransitionBusy = false;
    }
  } else if (!shouldMute && lyricAutoMutedActive) {
    lyricMuteTransitionBusy = true;
    lyricAutoMutedActive = false;
    try {
      const ok = await setSpotifyPlaybackVolume(getRestoreVolumeFraction());
      if (ok) {
        setStatus("Restored audio");
      }
    } finally {
      lyricMuteTransitionBusy = false;
    }
  }
}

function maybeReportQuestionableMuteCount(track, windows) {
  if (typeof studioFamilyState === "undefined" || !studioFamilyState.paired || !track || !track.uri) return;
  if (isCurrentTrackOfficialCleanEdit() || isOfficialCleanEdit(track)) return;
  const thresh = Number(studioFamilyState.policy?.music?.flagMuteThreshold || 5);
  const count = Array.isArray(windows) ? windows.length : 0;
  if (count < thresh || reportedQuestionableTrackUris.has(track.uri)) return;
  reportedQuestionableTrackUris.add(track.uri);
  const artist = (track.artists || []).map((a) => a.name).join(", ") || "Unknown artist";
  reportStudioMusicEvent({
    severity: "questionable",
    category: "high_lyric_mutes",
    summary: `Track needed ${count} lyric mutes: "${track.name || "Untitled"}" — ${artist}`,
    detail: `Track: ${track.name || "Untitled"}\nArtist: ${artist}\nMuted profanity cues: ${count} (threshold: ${thresh})`,
    meta: { trackName: track.name || "", artist, muteCount: count },
  });
}

async function toggleLyricMute() {
  if (
    typeof studioFamilyState !== "undefined" &&
    studioFamilyState.paired &&
    studioFamilyState.policy?.music?.strictLyricMuteLocked !== false &&
    lyricMuteEnabled
  ) {
    setStatus("Lyric Mute is locked ON by Clean Studio Parent Portal");
    return;
  }
  lyricMuteEnabled = !lyricMuteEnabled;
  saveLyricMuteSettingToStorage(lyricMuteEnabled);
  updateLyricMuteButton();
  if (!lyricMuteEnabled && lyricAutoMutedActive && !isMuted) {
    lyricAutoMutedActive = false;
    await setSpotifyPlaybackVolume(getRestoreVolumeFraction());
  }
  if (lyricMuteEnabled) {
    if (activeMuteWindows.length > 0) {
      refreshLyricStatusBadgeForActiveWindows();
    } else if (currentPlayingTrack && !isEpisodeUri(currentPlayingTrack.uri) && !isRssEpisodeUri(currentPlayingTrack.uri)) {
      currentSyncedTrackUri = null;
      loadSyncedLyricsForTrack(currentPlayingTrack);
    }
  }
  setStatus(lyricMuteEnabled ? "Lyric Mute enabled (exact word timestamps)" : "Lyric Mute disabled");
}

function handleLordsNameFilterPolicyChanged() {
  refreshLyricStatusBadgeForActiveWindows();
  if (typeof evaluateSyncedLyricAutoMute === "function") {
    evaluateSyncedLyricAutoMute(getInterpolatedPlaybackPosMs());
  }
  if (currentPlayingTrack && !isEpisodeUri(currentPlayingTrack.uri) && !isRssEpisodeUri(currentPlayingTrack.uri)) {
    const full = trackLookupByUri.get(currentPlayingTrack.uri) || currentPlayingTrack;
    if (typeof isLordsNameFilterEnabled === "function" && isLordsNameFilterEnabled() && lyricMuteEnabled) {
      const { key, record } = getStoredMuteRecordForTrack(full);
      if (record && (Number(record.filterVersion) || 0) < WORD_MUTES_FILTER_VERSION && !currentTrackIsReligious) {
        upgradeLegacyRecordWithLordsNameCues(full, currentPlayingTrack, key, record);
      } else if (!record && syncedLyricLines.length === 0) {
        currentSyncedTrackUri = null;
        loadSyncedLyricsForTrack(currentPlayingTrack);
      }
    }
    if (typeof refreshKaraokeViewForTrack === "function") {
      refreshKaraokeViewForTrack(full, true);
    }
    if (typeof renderDetailsMuteCues === "function" && document.getElementById("details-mute-cues")) {
      renderDetailsMuteCues(full);
    }
  }
  if (typeof renderDetailsFilterControls === "function" && document.getElementById("details-filter-controls")) {
    renderDetailsFilterControls();
  }
}

function toggleLordsNameFilter() {
  if (typeof isLordsNameFilterControlledByParent === "function" && isLordsNameFilterControlledByParent()) {
    setStatus("Lord's Name in Vain filter is managed by Clean Studio Parent Portal");
    return;
  }
  const nextVal = !(typeof isLordsNameFilterEnabled === "function" ? isLordsNameFilterEnabled() : true);
  if (typeof saveLordsNameFilterSettingToStorage === "function") {
    saveLordsNameFilterSettingToStorage(nextVal);
  }
  handleLordsNameFilterPolicyChanged();
  setStatus(
    nextVal
      ? "Lord's Name in Vain filter enabled (keeps worship & religious lyrics)"
      : "Lord's Name in Vain filter disabled"
  );
}
