// =========================================================
// LRCLIB Synced Lyrics Lookup & Timed Auto-Mute Controller
// =========================================================

let preAutoMuteVolume = userVolume;
let remoteVolumeUnsupported = false;
let lastLyricBadgeState = { text: "", tone: "" };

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
        setStatus(`Synced lyrics loaded: ${flaggedCount} flagged line(s) armed for auto-mute`);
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
