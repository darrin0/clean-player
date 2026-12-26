// =========================================================
// Core Configuration, Shared State, Filtering & MediaSession
// =========================================================

const CLIENT_ID = "4e43e68547654acb88ecb26145d83b46";
const RSS_PROXY_URL = "https://clean-play-rss.tvstandselect.workers.dev";
const CLEAN_PLAYER_API_BASE = window.location.hostname.endsWith("workers.dev")
  ? ""
  : "https://clean-music.tvstandselect.workers.dev";
const SHARED_MUTES_API_URL = `${CLEAN_PLAYER_API_BASE}/api/mutes`;
const SCAN_CLIP_API_URL = `${CLEAN_PLAYER_API_BASE}/api/scan-clip`;
const REDIRECT_URI = window.location.origin + window.location.pathname;
const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-library-read",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-public",
  "playlist-modify-private",
  "user-modify-playback-state",
  "user-read-playback-state"
].join(" ");

const RECENT_STORAGE_KEY = "clean_player_recent_tracks_v1";
const CACHED_PLAYLISTS_KEY = "clean_player_cached_playlists_v1";
const SKIN_STORAGE_KEY = "clean_player_skin_v1";
const LYRIC_MUTE_STORAGE_KEY = "clean_player_lyric_mute_v1";
const AUTO_SCAN_STORAGE_KEY = "clean_player_auto_scan_v1";
const RSS_FEEDS_STORAGE_KEY = "clean_player_rss_feeds_v1";
const RSS_RESUME_STORAGE_KEY = "clean_player_rss_resume_v1";
const PODCAST_SPEED_STORAGE_KEY = "clean_player_podcast_speed_v1";
const USER_VOLUME_STORAGE_KEY = "clean_player_user_volume_v1";
const NAV_STATE_STORAGE_KEY = "clean_player_nav_state_v1";
const WORD_MUTES_STORAGE_KEY = "clean_player_word_mutes_v1";
const DEVICE_NAME_STORAGE_KEY = "clean_player_device_name_v1";
const RECENT_PLAYSETS_STORAGE_KEY = "clean_player_recent_playsets_v1";
const DEVICE_TASTE_STORAGE_KEY = "clean_player_device_taste_v1";
const MAX_RECENT_PLAYSETS = 16;

const MAX_RECENT_TRACKS = 15;
const LYRIC_LOOKAHEAD_MS = 140; // Tight hardware lead time for 40ms interpolated precision clock
const LYRIC_TAIL_PAD_MS = 80;
const WORD_MUTE_DEFAULT_HALF_MS = 450; // ~0.9s default window centered on estimated word timestamp
const PODCAST_SPEED_STEPS = [1.0, 1.25, 1.5, 1.75, 2.0];

// Stem- and inflection-aware patterns catch common derivatives & mild symbol obfuscation without false positives on benign words
const BLOCKED_WORD_PATTERNS = [
  /\bmotherf[\*u@]ck(?:er|ers|ing|in|ed|s)?\b/i,
  /\bf[\*u@]ck(?:er|ers|ing|in|ed|s|wit|tard)?\b/i,
  /\bbullsh[\*i1]t(?:ting|ter|ters|ted|s)?\b/i,
  /\bsh[\*i1]t(?:ty|tier|tiest|ting|ted|head|heads|hole|holes|s)?\b/i,
  /\bb[\*i1]tch(?:es|ing|in|ed|y|ier|iest)?\b/i,
  /\bassh[\*o0]le(?:s)?\b/i,
  /\b(?:bad|dumb|jack|smart|kick|half-?)?ass(?:es)?\b/i,
  /\b(?:god)?damn(?:ed|it|ing)?\b/i,
  /\bpiss(?:ed|ing|y)?\b/i,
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
  /\bhell\b/i
];

const BLOCKED_PODCAST_CATEGORIES = [
  "nsfw", "explicit", "adult", "erotica", "pornography", "xxx"
];

// Shared mutable application state
let accessToken = null;
let currentUserId = null;
let currentPlayingTrack = null;
let deviceId = null;
let targetPlaybackDeviceId = null;
let player = null;
let isPaused = true;
let isMuted = false;
let userVolume = loadUserVolumeFromStorage();
let lyricMuteEnabled = loadLyricMuteSettingFromStorage();
let autoScanEnabled = loadAutoScanSettingFromStorage();
let lyricAutoMutedActive = false;
let currentSyncedTrackUri = null;
let syncedLyricLines = [];
let shuffleEnabled = false;
let repeatMode = "off";
let autoExtendEnabled = true;
let next3Collapsed = false;
let isExtendingStation = false;
let isAutoCuratingFromPlaylistEnd = false;
let hasTriggeredEndOfPlaylistRadio = false;
let playingFromPlaylistContext = false;
let extendWave = 0;
let isConnectingPlayer = false;
let userRequestedPause = false;
let hasStartedMusicPlayback = false;
let managedUriPlayback = false;
let isToppingUpQueue = false;
let lastContinuationRecoveryMs = 0;
let sessionPlayedUris = new Set();
let spotifyEnqueuedIndex = 0; // Exclusive index in activeQueueTracks already sent to Spotify's live queue
let playingQueueSourceType = "none"; // "playlist" | "station" | "search" | "recent" | "podcast" | "rss" | "none"
let activeTabName = "browse";
let currentPlaylistId = null;
let currentPlaylistName = "";
let recentPlaySets = loadRecentPlaySetsFromStorage();
let deviceTasteHistory = loadDeviceTasteFromStorage();
let wasLocallyPlayingOnThisDevice = false;
let lastOtherDeviceState = null;
let dismissedOtherDeviceId = null;
let recentTakeoverApprovedDeviceId = null;
let recentTakeoverApprovedAtMs = 0;
let pendingTakeoverResolver = null;
let otherDevicePollInterval = null;

function getDefaultDeviceLabel() {
  const ua = navigator.userAgent || "";
  if (/iPhone/i.test(ua)) return "Clean Music (iPhone)";
  if (/iPad/i.test(ua)) return "Clean Music (iPad)";
  if (/Android/i.test(ua)) return "Clean Music (Android)";
  if (/CrOS/i.test(ua)) return "Clean Music (Chromebook)";
  if (/Windows/i.test(ua)) return "Clean Music (Windows)";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Clean Music (Mac)";
  if (/Linux/i.test(ua)) return "Clean Music (Linux)";
  return "Clean Music (Web)";
}

function getLocalDeviceName() {
  try {
    const saved = (localStorage.getItem(DEVICE_NAME_STORAGE_KEY) || "").trim();
    if (saved) return saved.slice(0, 40);
  } catch (e) {}
  return getDefaultDeviceLabel();
}

function saveLocalDeviceName(rawName) {
  const cleaned = String(rawName || "").trim().slice(0, 40);
  try {
    if (cleaned) {
      localStorage.setItem(DEVICE_NAME_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(DEVICE_NAME_STORAGE_KEY);
    }
  } catch (e) {}
  return getLocalDeviceName();
}
let currentPlaylistUri = null;
let currentPlaylistTracks = [];
let currentPodcastShows = [];
let currentPodcastEpisodes = [];
let currentPodcastShowName = "";
let selectedSpotifyShow = null;
let podcastViewLevel = "shows"; // "shows" | "episodes"
let rssSubMode = "rss";
let savedRssFeeds = loadSavedRssFeedsFromStorage();
let rssResumePositions = loadRssResumePositionsFromStorage();
let lastRssResumeSaveMs = 0;
let currentRssShows = [];
let currentRssEpisodes = [];
let selectedRssFeed = null;
let rssViewLevel = "feeds"; // "feeds" | "episodes"
let rssAudio = null;
let currentRssEpisodeObj = null;
let podcastPlaybackRate = loadPodcastSpeedFromStorage();
let pendingDeletePlaylist = null;
let pendingRenamePlaylist = null;
let cachedPlaylists = loadCachedPlaylistsFromStorage();
let curatedStationQuery = "";
let curatedStationTitle = "";
let curatedStationTracks = [];
let activeQueueTracks = [];
let activeQueueIndex = -1;
let recentlyPlayedTracks = loadRecentTracksFromStorage();
let trackLookupByUri = new Map();
let currentDurationMs = 0;
let currentPositionMs = 0;
let isSeeking = false;
let seekPollInterval = null;

indexTracks(recentlyPlayedTracks);

// --- Basic Storage Helpers ---
function loadUserVolumeFromStorage() {
  try {
    const raw = Number(localStorage.getItem(USER_VOLUME_STORAGE_KEY));
    return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.85;
  } catch (e) {
    return 0.85;
  }
}

function saveUserVolumeToStorage(vol) {
  const safe = Math.min(1, Math.max(0.05, Number(vol) || 0.85));
  userVolume = safe;
  try {
    localStorage.setItem(USER_VOLUME_STORAGE_KEY, String(safe));
  } catch (e) {}
}

function loadLyricMuteSettingFromStorage() {
  try {
    const raw = localStorage.getItem(LYRIC_MUTE_STORAGE_KEY);
    return raw === null ? true : raw === "true";
  } catch (e) {
    return true;
  }
}

function saveLyricMuteSettingToStorage(val) {
  try {
    localStorage.setItem(LYRIC_MUTE_STORAGE_KEY, String(Boolean(val)));
  } catch (e) {}
}

function loadAutoScanSettingFromStorage() {
  try {
    const raw = localStorage.getItem(AUTO_SCAN_STORAGE_KEY);
    return raw === null ? true : raw === "true";
  } catch (e) {
    return true;
  }
}

function saveAutoScanSettingToStorage(val) {
  try {
    localStorage.setItem(AUTO_SCAN_STORAGE_KEY, String(Boolean(val)));
  } catch (e) {}
}

function loadPodcastSpeedFromStorage() {
  try {
    const raw = Number(localStorage.getItem(PODCAST_SPEED_STORAGE_KEY));
    return PODCAST_SPEED_STEPS.includes(raw) ? raw : 1.0;
  } catch (e) {
    return 1.0;
  }
}

function savePodcastSpeedToStorage(rate) {
  try {
    localStorage.setItem(PODCAST_SPEED_STORAGE_KEY, String(rate));
  } catch (e) {}
}

function loadSavedRssFeedsFromStorage() {
  try {
    const raw = localStorage.getItem(RSS_FEEDS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((f) => f && f.feedUrl && f.name) : [];
  } catch (e) {
    return [];
  }
}

function saveRssFeedsToStorage(feeds) {
  try {
    localStorage.setItem(RSS_FEEDS_STORAGE_KEY, JSON.stringify((feeds || []).slice(0, 40)));
  } catch (e) {}
}

function loadRssResumePositionsFromStorage() {
  try {
    const raw = localStorage.getItem(RSS_RESUME_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveRssResumePosition(uri, seconds) {
  if (!uri) return;
  const sec = Math.floor(Number(seconds) || 0);
  if (sec < 5) {
    delete rssResumePositions[uri];
  } else {
    rssResumePositions[uri] = { sec, updatedAt: Date.now() };
    // Keep only the 60 most recently updated episode timestamps
    const entries = Object.entries(rssResumePositions);
    if (entries.length > 60) {
      entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
      rssResumePositions = Object.fromEntries(entries.slice(0, 60));
    }
  }
  try {
    localStorage.setItem(RSS_RESUME_STORAGE_KEY, JSON.stringify(rssResumePositions));
  } catch (e) {}
}

function getRssResumeSeconds(uri) {
  if (!uri || !rssResumePositions[uri]) return 0;
  return Number(rssResumePositions[uri].sec) || 0;
}

function loadCachedPlaylistsFromStorage() {
  try {
    const raw = localStorage.getItem(CACHED_PLAYLISTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((pl) => pl && pl.id && pl.name) : [];
  } catch (e) {
    return [];
  }
}

function saveCachedPlaylistsToStorage(list) {
  try {
    localStorage.setItem(CACHED_PLAYLISTS_KEY, JSON.stringify(list || []));
  } catch (e) {}
}

function loadRecentTracksFromStorage() {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((t) => t && t.uri) : [];
  } catch (e) {
    return [];
  }
}

function saveRecentTracksToStorage() {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(recentlyPlayedTracks.slice(0, MAX_RECENT_TRACKS)));
  } catch (e) {}
}

function loadRecentPlaySetsFromStorage() {
  try {
    const raw = localStorage.getItem(RECENT_PLAYSETS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((p) => p && p.id && p.title) : [];
  } catch (e) {
    return [];
  }
}

function saveRecentPlaySetsToStorage() {
  try {
    localStorage.setItem(RECENT_PLAYSETS_STORAGE_KEY, JSON.stringify(recentPlaySets.slice(0, MAX_RECENT_PLAYSETS)));
  } catch (e) {}
}

function recordRecentPlaySet(entry) {
  if (!entry || !entry.id || !entry.title) return;
  const cleanTitle = String(entry.title).trim();
  if (!cleanTitle || containsBlockedWord(cleanTitle)) return;

  const normalized = {
    id: String(entry.id),
    kind: entry.kind || "radio", // "playlist" | "radio" | "search" | "browse"
    title: cleanTitle.slice(0, 64),
    subtitle: String(entry.subtitle || "").trim().slice(0, 64),
    playlistId: entry.playlistId || "",
    playlistUri: entry.playlistUri || "",
    playlistName: entry.playlistName || "",
    query: entry.query || "",
    stationTitle: entry.stationTitle || "",
    categoryId: entry.categoryId || "",
    track: entry.track
      ? {
          uri: entry.track.uri,
          id: entry.track.id || "",
          name: entry.track.name || "",
          artists: (entry.track.artists || []).map((a) => ({ name: a.name, id: a.id || "" })),
          album: entry.track.album
            ? { name: entry.track.album.name || "", release_date: entry.track.album.release_date || "" }
            : undefined,
          duration_ms: entry.track.duration_ms || 0,
          explicit: false,
        }
      : null,
    playedAt: Date.now(),
  };

  recentPlaySets = [
    normalized,
    ...recentPlaySets.filter((p) => p && p.id !== normalized.id),
  ].slice(0, MAX_RECENT_PLAYSETS);

  saveRecentPlaySetsToStorage();
  if (typeof renderBrowseView === "function" && activeTabName === "browse" && !window.__browseActiveCategory) {
    renderBrowseView();
  }
}

function loadDeviceTasteFromStorage() {
  try {
    const raw = localStorage.getItem(DEVICE_TASTE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      return {
        genres: parsed.genres && typeof parsed.genres === "object" ? parsed.genres : {},
        decades: parsed.decades && typeof parsed.decades === "object" ? parsed.decades : {},
        artists: parsed.artists && typeof parsed.artists === "object" ? parsed.artists : {},
      };
    }
  } catch (e) {}
  return { genres: {}, decades: {}, artists: {} };
}

function recordDeviceTasteSignal(profile) {
  if (!profile) return;
  if (!deviceTasteHistory || typeof deviceTasteHistory !== "object") {
    deviceTasteHistory = { genres: {}, decades: {}, artists: {} };
  }
  const bump = (map, key, amount = 1) => {
    const k = String(key || "").trim();
    if (!k) return;
    map[k] = (Number(map[k]) || 0) + amount;
  };
  if (profile.primaryGenre) bump(deviceTasteHistory.genres, profile.primaryGenre, 2);
  (profile.genres || []).slice(0, 3).forEach((g) => {
    const bucket = typeof classifyPrimaryGenre === "function" ? classifyPrimaryGenre([g]) : g;
    if (bucket && bucket !== profile.primaryGenre) bump(deviceTasteHistory.genres, bucket, 1);
  });
  if (profile.decade && Number.isFinite(profile.decade)) {
    bump(deviceTasteHistory.decades, String(profile.decade), 2);
  }
  (profile.artists || []).slice(0, 3).forEach((a) => {
    if (a && !containsBlockedWord(a)) bump(deviceTasteHistory.artists, a, 1);
  });

  // Trim maps so localStorage stays tiny
  const trimMap = (obj, maxEntries) => {
    const entries = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, maxEntries);
    return Object.fromEntries(entries);
  };
  deviceTasteHistory.genres = trimMap(deviceTasteHistory.genres, 20);
  deviceTasteHistory.decades = trimMap(deviceTasteHistory.decades, 12);
  deviceTasteHistory.artists = trimMap(deviceTasteHistory.artists, 24);

  try {
    localStorage.setItem(DEVICE_TASTE_STORAGE_KEY, JSON.stringify(deviceTasteHistory));
  } catch (e) {}
}

// Persist current view/page so refreshing returns the user to the exact tab & sub-page they were viewing
function loadNavState() {
  try {
    const raw = localStorage.getItem(NAV_STATE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveNavState(patch) {
  try {
    const current = loadNavState();
    const merged = { ...current, ...(patch || {}) };
    localStorage.setItem(NAV_STATE_STORAGE_KEY, JSON.stringify(merged));
  } catch (e) {}
}

// --- Filtering & Formatting Utilities ---
function isEpisodeUri(uri) {
  return typeof uri === "string" && uri.startsWith("spotify:episode:");
}

function isRssEpisodeUri(uri) {
  return typeof uri === "string" && uri.startsWith("rss:episode:");
}

function isExplicitFlagged(val) {
  if (val === true) return true;
  const s = String(val || "").toLowerCase().trim();
  return s === "true" || s === "yes" || s === "explicit";
}

const STUDIO_DEVICE_KEY = "clean_studio_device_token_v1";
let studioFamilyState = { paired: false, childName: "", familyName: "", paused: false, policy: null };
const reportedQuestionableTrackUris = new Set();

function getStoredStudioDevice() {
  try {
    const raw = JSON.parse(localStorage.getItem(STUDIO_DEVICE_KEY) || "null");
    if (raw && typeof raw.token === "string" && raw.token) return raw;
  } catch (e) {}
  return null;
}

function saveStoredStudioDevice(data) {
  try {
    if (!data) localStorage.removeItem(STUDIO_DEVICE_KEY);
    else localStorage.setItem(STUDIO_DEVICE_KEY, JSON.stringify(data));
  } catch (e) {}
}

function isStudioQuietHoursNow() {
  const p = studioFamilyState.policy;
  if (!studioFamilyState.paired || !p || !p.quietHoursEnabled) return false;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const toMin = (hhmm) => {
    const [h, m] = String(hhmm || "00:00").split(":").map(Number);
    return h * 60 + m;
  };
  const start = toMin(p.quietStart);
  const end = toMin(p.quietEnd);
  if (start === end) return false;
  return start < end ? mins >= start && mins < end : mins >= start || mins < end;
}

function getStudioPlaybackBlockReason() {
  if (!studioFamilyState.paired) return "";
  if (studioFamilyState.paused) {
    return `Clean Music is paused by your parent in Clean Studio (${studioFamilyState.childName || "Family Profile"}).`;
  }
  if (studioFamilyState.policy?.music?.enabled === false) {
    return "Clean Music is currently turned off for your profile in Clean Studio Parent Portal.";
  }
  if (isStudioQuietHoursNow()) {
    return `Clean Music is resting for Quiet Hours (${studioFamilyState.policy.quietStart} to ${studioFamilyState.policy.quietEnd}).`;
  }
  return "";
}

function reportStudioMusicEvent(evt) {
  const dev = getStoredStudioDevice();
  if (!dev || !dev.token) return;
  fetch("/api/studio/event", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Studio-Device-Token": dev.token,
    },
    body: JSON.stringify(evt),
  }).catch(() => {});
}

function containsStudioCustomBlockedWord(text) {
  const words = studioFamilyState.paired && Array.isArray(studioFamilyState.policy?.customBlockedWords)
    ? studioFamilyState.policy.customBlockedWords
    : [];
  if (!text || words.length === 0) return false;
  const lower = String(text).toLowerCase();
  return words.some((w) => {
    const clean = String(w || "").trim().toLowerCase();
    if (clean.length < 2) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(lower);
  });
}

function containsBlockedWord(text) {
  if (!text) return false;
  const str = String(text);
  return BLOCKED_WORD_PATTERNS.some((rx) => rx.test(str)) || containsStudioCustomBlockedWord(str);
}

function isSafePodcastMetadata({ explicit = false, title = "", author = "", categories = [] }) {
  if (isExplicitFlagged(explicit)) return false;
  if (containsBlockedWord(title) || containsBlockedWord(author)) {
    return false;
  }
  const catList = Array.isArray(categories) ? categories : [categories];
  const badCat = catList.some((c) => {
    const cl = String(c || "").toLowerCase();
    return BLOCKED_PODCAST_CATEGORIES.some((bc) => cl.includes(bc));
  });
  return !badCat;
}

function isCleanTrack(track) {
  const artistStr = Array.isArray(track?.artists) ? track.artists.map((a) => a.name).join(" ") : "";
  return Boolean(
    track &&
    track.uri &&
    track.explicit !== true &&
    !containsBlockedWord(track.name || "") &&
    !containsStudioCustomBlockedWord(artistStr)
  );
}

function indexTracks(tracks) {
  (tracks || []).forEach((t) => {
    if (t && t.uri) {
      const existing = trackLookupByUri.get(t.uri);
      trackLookupByUri.set(t.uri, existing ? { ...existing, ...t } : t);
    }
  });
}

function formatDuration(ms) {
  if (typeof ms !== "number" || Number.isNaN(ms) || ms < 0) return "0:00";
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[m]));
}

function getActiveTargetDeviceId() {
  return targetPlaybackDeviceId || deviceId;
}

function isUsingRemoteSpeaker() {
  return Boolean(targetPlaybackDeviceId && deviceId && targetPlaybackDeviceId !== deviceId);
}

function setStatus(text) {
  const el = document.getElementById("status");
  if (el) el.textContent = text;
}

function showError(msg, isLogin = false) {
  const box = document.getElementById(isLogin ? "login-error" : "error-banner");
  if (!box) return;
  box.textContent = msg;
  box.style.display = "block";
}

function clearError() {
  const box = document.getElementById("error-banner");
  if (!box) return;
  box.textContent = "";
  box.style.display = "none";
}

function setPlayPauseButtonState(paused) {
  const btn = document.getElementById("play-pause-btn");
  if (btn) {
    if (paused) {
      btn.setAttribute("aria-label", "Play");
      btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5-11-6.5z"/></svg>`;
    } else {
      btn.setAttribute("aria-label", "Pause");
      btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="M6.5 5h3.5v14H6.5V5zm7.5 0h3.5v14H14V5z"/></svg>`;
    }
  }
  if (typeof syncKaraokePlayPauseIcon === "function") {
    syncKaraokePlayPauseIcon(paused);
  }
}

// --- Media Session API (lock-screen & Bluetooth/headphone controls, zero album art) ---
function updateMediaSessionMetadata(track) {
  if (!("mediaSession" in navigator) || !track) return;
  try {
    const artist = (track.artists || []).map((a) => a.name).join(", ") || "Clean Music";
    const album = track.album?.name || "Clean Music";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.name || "Clean Music",
      artist,
      album,
      artwork: []
    });
  } catch (e) {}
}

function updateMediaSessionPlaybackState(paused, posMs, durMs) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.playbackState = paused ? "paused" : "playing";
    if (typeof navigator.mediaSession.setPositionState === "function" && durMs > 0) {
      navigator.mediaSession.setPositionState({
        duration: Math.max(0, durMs / 1000),
        playbackRate: currentRssEpisodeObj ? podcastPlaybackRate : 1.0,
        position: Math.min(Math.max(0, posMs / 1000), Math.max(0, durMs / 1000))
      });
    }
  } catch (e) {}
}

function initMediaSessionHandlers() {
  if (!("mediaSession" in navigator)) return;
  const safeSet = (action, fn) => {
    try {
      navigator.mediaSession.setActionHandler(action, fn);
    } catch (e) {}
  };
  safeSet("play", () => {
    userRequestedPause = false;
    if (isPaused) togglePlayPause();
  });
  safeSet("pause", () => {
    userRequestedPause = true;
    if (!isPaused) togglePlayPause();
  });
  safeSet("previoustrack", () => {
    if (currentRssEpisodeObj) playPrevRssEpisode();
    else if (typeof playPrevTrackSmart === "function") playPrevTrackSmart();
    else if (player) player.previousTrack();
  });
  safeSet("nexttrack", () => {
    if (currentRssEpisodeObj) playNextRssEpisode();
    else if (typeof playNextTrackSmart === "function") playNextTrackSmart();
    else if (player) player.nextTrack();
  });
  safeSet("seekbackward", (details) => {
    const offset = details && details.seekOffset ? -Math.abs(details.seekOffset) : -10;
    stepSeekBySeconds(offset);
  });
  safeSet("seekforward", (details) => {
    const offset = details && details.seekOffset ? Math.abs(details.seekOffset) : 10;
    stepSeekBySeconds(offset);
  });
  safeSet("seekto", (details) => {
    if (details && typeof details.seekTime === "number") {
      commitSeekPosition(details.seekTime * 1000);
    }
  });
}
