// =========================================================
// LRCLIB Synced Lyrics Lookup & Timed Auto-Mute Controller
// =========================================================

let preAutoMuteVolume = userVolume;
let remoteVolumeUnsupported = false;
let lastLyricBadgeState = { text: "", tone: "" };
const cleanEditLookupCache = new Map(); // originalUri -> cleanEditTrack | null
const swappedCleanEditUris = new Set(); // URIs confirmed as studio Clean / Radio Edits

const OFFICIAL_CLEAN_EDIT_REGEX = /\b(?:radio\s+edit|radio\s+version|clean\s+edit|clean\s+version|edited\s+version|clean\s+album)\b|[\(\[]\s*(?:clean|edited|radio(?:\s+edit|\s+version)?)\s*[\)\]]/i;
const AVOID_ALT_VERSION_REGEX = /\b(?:karaoke|tribute|lullaby|8-bit|kidz\s+bop|instrumental|cover|remix|sped\s+up|slowed)\b/i;

function isOfficialCleanEdit(track) {
  if (!track) return false;
  if (track.uri && swappedCleanEditUris.has(track.uri)) return true;
  if (track.explicit === true) return false;
  const title = String(track.name || "");
  const album = String(track.album?.name || "");
  return OFFICIAL_CLEAN_EDIT_REGEX.test(title) || OFFICIAL_CLEAN_EDIT_REGEX.test(album);
}

function normalizeComparableText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Search Spotify for an official Clean / Radio Edit version by the exact same artist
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

        // Strict same-artist and same-song-title checks prevent covers or wrong songs
        const candArtist = normalizeComparableText(cand.artists?.[0]?.name || "");
        if (!candArtist || (candArtist !== normArtist && !candArtist.includes(normArtist) && !normArtist.includes(candArtist))) {
          return;
        }
        const candBase = normalizeComparableText(cleanTrackTitleForLyrics(cand.name || ""));
        if (candBase !== normBaseTitle) return;

        if (origDurMs > 0 && cand.duration_ms > 0 && Math.abs(cand.duration_ms - origDurMs) > 35000) {
          return;
        }

        // Score: prefer explicit "Radio Edit" / "Clean" in track title over album-level tag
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

// Seamlessly switch the currently playing track to its official Clean / Radio Edit at the same timestamp
async function swapCurrentTrackToCleanEdit(originalTrack, cleanEditTrack) {
  if (!originalTrack || !cleanEditTrack || !cleanEditTrack.uri) return false;
  if (!currentPlayingTrack || currentPlayingTrack.uri !== originalTrack.uri) return false;
  if (isPaused || userRequestedPause || currentRssEpisodeObj) return false;

  const activeDev = getActiveTargetDeviceId();
  if (!activeDev) return false;

  let resumePosMs = currentPositionMs || 0;
  if (player && !isUsingRemoteSpeaker()) {
    try {
      const st = await player.getCurrentState();
      if (st && st.track_window?.current_track?.uri !== originalTrack.uri) return false;
      if (st && typeof st.position === "number") resumePosMs = st.position;
    } catch (e) {}
  }

  // Clamp resume position safely within the clean edit's duration
  if (cleanEditTrack.duration_ms > 0 && resumePosMs >= cleanEditTrack.duration_ms - 1500) {
    return false;
  }

  swappedCleanEditUris.add(cleanEditTrack.uri);
  indexTracks([cleanEditTrack]);

  // Replace the track in-place inside activeQueueTracks so Up Next stays seamless
  const idx = resolveQueueIndex(activeQueueTracks, originalTrack, activeQueueIndex);
  let urisToPlay = [cleanEditTrack.uri];
  if (idx >= 0) {
    activeQueueTracks[idx] = cleanEditTrack;
    activeQueueIndex = idx;
    const windowSlice = activeQueueTracks.slice(idx, idx + 100);
    urisToPlay = windowSlice.map((t) => (typeof t === "string" ? t : t.uri)).filter(Boolean);
    spotifyEnqueuedIndex = idx + windowSlice.length;
  }

  // Restore volume immediately if auto-mute had already engaged
  if (lyricAutoMutedActive && !isMuted) {
    lyricAutoMutedActive = false;
    await setSpotifyPlaybackVolume(preAutoMuteVolume || userVolume || 0.85);
  }

  currentPlayingTrack = cleanEditTrack;
  currentSyncedTrackUri = cleanEditTrack.uri;
  syncedLyricLines = [];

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
    return true;
  } catch (e) {
    return false;
  }
}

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

function updateLyricMuteButton() {
  const btn = document.getElementById("lyric-mute-btn");
  if (!btn) return;
  btn.textContent = lyricMuteEnabled ? "Lyric Mute: On" : "Lyric Mute: Off";
  btn.className = lyricMuteEnabled ? "active-toggle" : "secondary";
  if (!lyricMuteEnabled) {
    setLyricStatusBadge("Lyrics: Off");
  }
}

function lineContainsBlockedWord(text) {
  return containsBlockedWord(text);
}

// Strip edition/remaster/featuring suffixes so LRCLIB matches songs with messy Spotify titles
function cleanTrackTitleForLyrics(rawTitle) {
  return String(rawTitle || "")
    .replace(/\s*[\(\[](?:feat\.?|ft\.?|with|remaster(?:ed)?|live|radio edit|single version|album version|deluxe|bonus|explicit|clean|version|edit|mono|stereo)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s*-\s*(?:remaster(?:ed)?|live|radio edit|single version|album version|deluxe|bonus|explicit|clean|acoustic|demo|\d{4}\s+remaster).*$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function parseLrcLines(lrcText) {
  if (!lrcText || typeof lrcText !== "string") return [];
  const rows = [];
  const lineRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
  lrcText.split(/\r?\n/).forEach((rawLine) => {
    const match = rawLine.match(lineRegex);
    if (!match) return;
    const mins = Number(match[1]) || 0;
    const secs = Number(match[2]) || 0;
    const fracRaw = match[3] || "0";
    const ms = fracRaw.length === 1
      ? Number(fracRaw) * 100
      : fracRaw.length === 2
        ? Number(fracRaw) * 10
        : Number(fracRaw);
    const startMs = mins * 60000 + secs * 1000 + ms;
    const text = (match[4] || "").trim();
    rows.push({
      startMs,
      text,
      flagged: lineContainsBlockedWord(text),
    });
  });
  rows.sort((a, b) => a.startMs - b.startMs);
  return rows.map((row, idx) => {
    const nextRow = rows[idx + 1];
    const endMs = nextRow ? nextRow.startMs : row.startMs + 4500;
    return {
      ...row,
      endMs,
    };
  });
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

// Fetch timestamped LRC lyrics from LRCLIB (exact match -> cleaned title -> search fallback)
async function loadSyncedLyricsForTrack(track) {
  if (!track || !track.uri) return;
  if (currentSyncedTrackUri === track.uri) return;
  currentSyncedTrackUri = track.uri;
  syncedLyricLines = [];

  if (isEpisodeUri(track.uri) || isRssEpisodeUri(track.uri)) {
    setLyricStatusBadge("");
    return;
  }

  if (!navigator.onLine) {
    setLyricStatusBadge("Lyrics: Offline");
    return;
  }

  if (!lyricMuteEnabled) {
    setLyricStatusBadge("Lyrics: Off");
  } else if (isOfficialCleanEdit(trackLookupByUri.get(track.uri) || track)) {
    // Official studio Clean / Radio Edit: no need to mute audio over already-edited vocals
    setLyricStatusBadge("Official Clean Edit", "armed");
    return;
  } else {
    setLyricStatusBadge("Lyrics: Checking...");
  }

  const full = trackLookupByUri.get(track.uri) || track;
  const rawTitle = full.name || track.name || "";
  const cleanedTitle = cleanTrackTitleForLyrics(rawTitle);
  const artist = (full.artists && full.artists[0] && full.artists[0].name)
    || (track.artists && track.artists[0] && track.artists[0].name)
    || "";
  const durationSec = Math.round(((full.duration_ms || track.duration_ms || 0) / 1000));
  if (!rawTitle || !artist) {
    setLyricStatusBadge("Lyrics: Unavailable");
    return;
  }

  try {
    let lrcText = await queryLrclibExact(rawTitle, artist, durationSec);
    if (!lrcText && cleanedTitle && cleanedTitle.toLowerCase() !== rawTitle.toLowerCase()) {
      lrcText = await queryLrclibExact(cleanedTitle, artist, durationSec);
    }
    if (!lrcText) {
      lrcText = await queryLrclibSearch(cleanedTitle || rawTitle, artist, durationSec);
    }

    if (currentSyncedTrackUri !== track.uri) return;

    if (lrcText) {
      syncedLyricLines = parseLrcLines(lrcText);
      const flaggedCount = syncedLyricLines.filter((l) => l.flagged).length;
      if (!lyricMuteEnabled) {
        setLyricStatusBadge("Lyrics: Off");
      } else if (flaggedCount > 0) {
        const suffix = isUsingRemoteSpeaker() && remoteVolumeUnsupported ? " (Local Only)" : "";
        setLyricStatusBadge(`Lyrics: Armed (${flaggedCount})${suffix}`, isUsingRemoteSpeaker() && remoteVolumeUnsupported ? "warn" : "armed");
        setStatus(`Synced lyrics loaded: ${flaggedCount} flagged line(s) armed — checking for official Radio Edit...`);

        // Option 3: Check Spotify for an official Clean / Radio Edit version to avoid awkward full-line muting
        findOfficialCleanEditOnSpotify(full).then((cleanEdit) => {
          if (cleanEdit && currentSyncedTrackUri === track.uri && lyricMuteEnabled) {
            swapCurrentTrackToCleanEdit(full, cleanEdit);
          }
        });
      } else {
        setLyricStatusBadge("Lyrics: Clean", "armed");
      }
    } else {
      setLyricStatusBadge(lyricMuteEnabled ? "Lyrics: Unavailable" : "Lyrics: Off");
    }
  } catch (e) {
    if (currentSyncedTrackUri === track.uri) {
      setLyricStatusBadge(lyricMuteEnabled ? "Lyrics: Unavailable" : "Lyrics: Off");
    }
  }
}

// Apply volume change on local Web Playback SDK or remote Spotify Connect speaker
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

// Remember the user's current volume before temporarily muting
async function captureCurrentUserVolume() {
  if (!isUsingRemoteSpeaker() && player && typeof player.getVolume === "function") {
    try {
      const currentVol = await player.getVolume();
      if (Number.isFinite(currentVol) && currentVol > 0.05) {
        saveUserVolumeToStorage(currentVol);
        preAutoMuteVolume = currentVol;
        return;
      }
    } catch (e) {}
  }
  preAutoMuteVolume = userVolume || 0.85;
}

// Temporarily mute Spotify playback slightly ahead of any flagged lyric line and restore previous volume afterward
async function evaluateSyncedLyricAutoMute(posMs) {
  if ((!player && !isUsingRemoteSpeaker()) || isMuted || currentRssEpisodeObj) return;
  if (!lyricMuteEnabled || syncedLyricLines.length === 0) {
    if (lyricAutoMutedActive) {
      lyricAutoMutedActive = false;
      await setSpotifyPlaybackVolume(preAutoMuteVolume || userVolume || 0.85);
    }
    return;
  }

  const lookaheadPos = (Number(posMs) || 0) + LYRIC_LOOKAHEAD_MS;
  const shouldMute = syncedLyricLines.some(
    (line) =>
      line.flagged &&
      lookaheadPos >= line.startMs &&
      (Number(posMs) || 0) <= line.endMs + LYRIC_TAIL_PAD_MS
  );

  if (shouldMute && !lyricAutoMutedActive) {
    await captureCurrentUserVolume();
    lyricAutoMutedActive = true;
    const ok = await setSpotifyPlaybackVolume(0);
    if (ok) {
      setStatus("Auto-muted lyric line");
    }
  } else if (!shouldMute && lyricAutoMutedActive) {
    lyricAutoMutedActive = false;
    const ok = await setSpotifyPlaybackVolume(preAutoMuteVolume || userVolume || 0.85);
    if (ok) {
      setStatus("Restored audio after lyric line");
    }
  }
}

async function toggleLyricMute() {
  lyricMuteEnabled = !lyricMuteEnabled;
  saveLyricMuteSettingToStorage(lyricMuteEnabled);
  updateLyricMuteButton();
  if (!lyricMuteEnabled && lyricAutoMutedActive && !isMuted) {
    lyricAutoMutedActive = false;
    await setSpotifyPlaybackVolume(preAutoMuteVolume || userVolume || 0.85);
  }
  if (lyricMuteEnabled) {
    const flaggedCount = syncedLyricLines.filter((l) => l.flagged).length;
    if (syncedLyricLines.length > 0) {
      setLyricStatusBadge(flaggedCount > 0 ? `Lyrics: Armed (${flaggedCount})` : "Lyrics: Clean", "armed");
    } else if (currentPlayingTrack && !isEpisodeUri(currentPlayingTrack.uri) && !isRssEpisodeUri(currentPlayingTrack.uri)) {
      currentSyncedTrackUri = null;
      loadSyncedLyricsForTrack(currentPlayingTrack);
    }
  }
  setStatus(lyricMuteEnabled ? "Lyric Mute enabled (LRCLIB synced lines)" : "Lyric Mute disabled");
}
