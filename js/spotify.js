// =========================================================
// Spotify Playlists (Paginated + Filtered), Podcasts, Radio,
// Connect Devices, Queue/Seek & Web Playback SDK
// =========================================================

let currentPlaylistFilteredCount = 0;

function syncSpotifyPodcastNavButtons() {
  const backBtn = document.getElementById("podcast-back-btn");
  const openBtn = document.getElementById("podcast-open-btn");
  if (podcastViewLevel === "episodes") {
    backBtn.style.display = "inline-block";
    openBtn.style.display = "none";
  } else {
    backBtn.style.display = "none";
    openBtn.style.display = selectedSpotifyShow ? "inline-block" : "none";
  }
}

function setPodcastSubMode(mode, skipSave = false) {
  rssSubMode = mode === "spotify" ? "spotify" : "rss";
  if (skipSave !== true) {
    saveNavState({ rssSubMode });
  }
  document.getElementById("mode-rss-podcasts-btn").className =
    rssSubMode === "rss" ? "active-toggle" : "secondary";
  document.getElementById("mode-spotify-podcasts-btn").className =
    rssSubMode === "spotify" ? "active-toggle" : "secondary";
  document.getElementById("rss-podcast-panel").style.display =
    rssSubMode === "rss" ? "block" : "none";
  document.getElementById("spotify-podcast-panel").style.display =
    rssSubMode === "spotify" ? "block" : "none";

  if (rssSubMode === "rss") {
    if (rssViewLevel === "episodes" && selectedRssFeed) {
      syncRssNavButtons();
    } else if (!currentRssShows.length && !currentRssEpisodes.length) {
      loadSavedRssFeedsView();
    } else {
      syncRssNavButtons();
    }
  } else if (podcastViewLevel === "episodes" && selectedSpotifyShow) {
    syncSpotifyPodcastNavButtons();
  } else if (!currentPodcastShows.length && !currentPodcastEpisodes.length) {
    loadSavedPodcasts();
  } else {
    syncSpotifyPodcastNavButtons();
  }
}

// --- Tracklist Export & Recently Played ---
function slugifyFilename(name) {
  return String(name || "spotify-manifest")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "spotify-manifest";
}

function triggerTextFileDownload(filename, content) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadPlaylistManifest(playlistTitle, tracks) {
  const list = Array.isArray(tracks) ? tracks : [];
  const lines = [
    `Clean Music - Playlist Tracklist (${playlistTitle || "Playlist"})`,
    "Note: Spotify Web Playback SDK does not allow downloading encrypted audio files.",
    `Total Clean Tracks: ${list.length}`,
    "",
  ];
  list.forEach((tr, idx) => {
    const full = trackLookupByUri.get(tr.uri) || tr;
    const artists = (full.artists || []).map((a) => a.name).join(", ") || "Unknown Artist";
    lines.push(`${idx + 1}. ${full.name || "Untitled Track"} — ${artists} [${formatDuration(full.duration_ms)}] (${full.uri || ""})`);
  });
  triggerTextFileDownload(`${slugifyFilename(playlistTitle)}-playlist.txt`, lines.join("\n"));
  setStatus(`Downloaded tracklist for "${playlistTitle || "Playlist"}"`);
}

function recordRecentlyPlayed(track) {
  if (!track || !track.uri) return;
  const full = trackLookupByUri.get(track.uri) || track;
  const snapshot = {
    uri: full.uri,
    audioUrl: full.audioUrl,
    feedUrl: full.feedUrl,
    name: full.name || "Untitled Track",
    artists: (full.artists || []).map((a) => ({ name: a.name })),
    album: full.album ? {
      name: full.album.name || "—",
      release_date: full.album.release_date || "—",
    } : undefined,
    duration_ms: full.duration_ms,
    track_number: full.track_number,
    explicit: Boolean(full.explicit),
  };
  indexTracks([snapshot]);
  recentlyPlayedTracks = [
    snapshot,
    ...recentlyPlayedTracks.filter((item) => item.uri !== snapshot.uri),
  ].slice(0, MAX_RECENT_TRACKS);
  saveRecentTracksToStorage();
  if (document.getElementById("recent-view").style.display !== "none") {
    renderRecentTracks();
  }
}

function playItemFromList(list, index) {
  const target = list && list[index];
  if (!target) return;
  if (isRssEpisodeUri(target.uri)) {
    playRssEpisode(target, index);
  } else if (isMusicTrack(target)) {
    // Play the chosen recent song immediately and build a fresh same-genre Up Next queue around it
    playSearchedSongAsStation(target);
  } else {
    playTrackList(list, index);
  }
}

function renderRecentTracks() {
  const container = document.getElementById("recent-results");
  if (!recentlyPlayedTracks.length) {
    container.innerHTML = "<div class='status'>No recently played items yet. Play a song, playlist, or podcast episode to build history.</div>";
    return;
  }

  container.innerHTML = "";
  recentlyPlayedTracks.forEach((track, index) => {
    const artists = (track.artists || []).map((a) => a.name).join(", ");
    const primaryArtist = (track.artists && track.artists[0] && track.artists[0].name) || "";
    const isEp = isEpisodeUri(track.uri) || isRssEpisodeUri(track.uri);
    const div = document.createElement("div");
    div.className = "list-item";
    div.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(track.name || "Untitled")}</div>
        <div class="item-sub">${escapeHtml(isEp ? (artists || "Podcast Episode") : artists)}</div>
      </div>
      <div class="item-actions">
        ${isEp ? "" : '<button class="secondary radio-btn">Radio</button><button class="secondary add-btn">+ Add</button>'}
        <button class="secondary play-btn">Play</button>
      </div>
    `;
    div.querySelector(".item-main").onclick = () => playItemFromList(recentlyPlayedTracks, index);
    div.querySelector(".play-btn").onclick = () => playItemFromList(recentlyPlayedTracks, index);
    const radioBtn = div.querySelector(".radio-btn");
    if (radioBtn) {
      radioBtn.onclick = (e) => {
        e.stopPropagation();
        openRadioFromSong(track, primaryArtist);
      };
    }
    const addBtn = div.querySelector(".add-btn");
    if (addBtn) {
      addBtn.onclick = (e) => {
        e.stopPropagation();
        openAddToPlaylistModal(track);
      };
    }
    container.appendChild(div);
  });
}

function clearRecentTracks() {
  recentlyPlayedTracks = [];
  saveRecentTracksToStorage();
  renderRecentTracks();
  setStatus("Cleared recently played history");
}

// --- Seek Bar & Polling ---
function updateSeekDisplay(posMs, durMs) {
  const safeDur = Math.max(0, Number(durMs) || 0);
  const safePos = Math.min(safeDur, Math.max(0, Number(posMs) || 0));
  document.getElementById("seek-elapsed").textContent = formatDuration(safePos);
  document.getElementById("seek-duration").textContent = formatDuration(safeDur);

  const slider = document.getElementById("seek-slider");
  if (!isSeeking) {
    slider.max = safeDur > 0 ? String(safeDur) : "1000";
    slider.value = safeDur > 0 ? String(safePos) : "0";
  }
}

let lastRemotePollMs = 0;
let activeCastDeviceName = "";
let activeCastDeviceVolume = 85;

function updateCastButtonState() {
  const btn = document.getElementById("devices-btn");
  const lbl = document.getElementById("devices-btn-label");
  if (!btn) return;
  const castingRemote = isUsingRemoteSpeaker();
  btn.className = castingRemote ? "active-toggle cast-header-btn" : "secondary cast-header-btn";
  if (lbl) {
    lbl.textContent = castingRemote ? "Casting" : "Cast";
  }
  btn.title = castingRemote && activeCastDeviceName
    ? `Casting to ${activeCastDeviceName}`
    : "Cast to speaker";
}

function startSeekPolling() {
  if (seekPollInterval) clearInterval(seekPollInterval);
  seekPollInterval = setInterval(async () => {
    if (currentRssEpisodeObj || isSeeking) return;

    // When casting to a remote Spotify Connect speaker, poll /me/player every ~1.5s to keep UI & Lyric Mute synced
    if (isUsingRemoteSpeaker()) {
      const now = Date.now();
      if (now - lastRemotePollMs < 1500) {
        if (!isPaused) {
          const interp = typeof getInterpolatedPlaybackPosMs === "function"
            ? getInterpolatedPlaybackPosMs()
            : currentPositionMs;
          updateSeekDisplay(interp, currentDurationMs);
        }
        return;
      }
      lastRemotePollMs = now;
      try {
        const remoteState = await spotifyFetch("/me/player");
        if (!remoteState) return;

        if (remoteState.device && remoteState.device.id) {
          if (remoteState.device.id === deviceId) {
            targetPlaybackDeviceId = deviceId;
            activeCastDeviceName = "";
            updateCastButtonState();
            return;
          }
          activeCastDeviceName = remoteState.device.name || activeCastDeviceName;
          // Only record non-zero speaker volume while NOT muted so unmuting restores the true pre-mute level
          if (!isMuted && !lyricAutoMutedActive && typeof remoteState.device.volume_percent === "number" && remoteState.device.volume_percent > 0) {
            activeCastDeviceVolume = remoteState.device.volume_percent;
            preAutoMuteVolume = activeCastDeviceVolume / 100;
          }
        }

        const item = remoteState.item;
        const playing = Boolean(remoteState.is_playing);
        isPaused = !playing;
        setPlayPauseButtonState(isPaused);

        if (item && item.uri) {
          const prevUri = currentPlayingTrack && currentPlayingTrack.uri;
          currentPlayingTrack = item;
          indexTracks([item]);
          if (item.uri !== prevUri) {
            document.getElementById("track-name").textContent = item.name || "Untitled";
            document.getElementById("track-artist").textContent = (item.artists || []).map((a) => a.name).join(", ");
            loadSyncedLyricsForTrack(item);
            updateMediaSessionMetadata(item);
            renderNextThreeSongs(null);
          }
          currentDurationMs = item.duration_ms || currentDurationMs;
          currentPositionMs = typeof remoteState.progress_ms === "number" ? remoteState.progress_ms : currentPositionMs;
          syncLyricClock(currentPositionMs, playing);
          updateSeekDisplay(currentPositionMs, currentDurationMs);
          updateMediaSessionPlaybackState(isPaused, currentPositionMs, currentDurationMs);
          if (playing) {
            await evaluateSyncedLyricAutoMute(currentPositionMs);
          }
        }
      } catch (e) {}
      return;
    }

    if (!player) return;
    try {
      const st = await player.getCurrentState();
      if (st && st.track_window && st.track_window.current_track) {
        if (!st.paused) {
          currentDurationMs = st.duration || st.track_window.current_track.duration_ms || currentDurationMs;
          currentPositionMs = typeof st.position === "number" ? st.position : currentPositionMs;
          syncLyricClock(currentPositionMs, true);
          updateSeekDisplay(currentPositionMs, currentDurationMs);
          await evaluateSyncedLyricAutoMute(currentPositionMs);
        } else {
          syncLyricClock(typeof st.position === "number" ? st.position : currentPositionMs, false);
          // Watchdog: if music unexpectedly paused at track end and the user did not press Pause, keep music going
          checkContinuousPlaybackWatchdog(st);
        }
      }
    } catch (e) {}
  }, 250);
}

async function commitSeekPosition(targetMs) {
  const clamped = Math.min(Math.max(0, Number(targetMs) || 0), Math.max(0, currentDurationMs));
  currentPositionMs = clamped;
  updateSeekDisplay(currentPositionMs, currentDurationMs);

  if (currentRssEpisodeObj && rssAudio) {
    try {
      rssAudio.currentTime = clamped / 1000;
      saveRssResumePosition(currentRssEpisodeObj.uri, rssAudio.currentTime);
      updateMediaSessionPlaybackState(rssAudio.paused, clamped, currentDurationMs);
    } catch (e) {}
    return;
  }

  syncLyricClock(currentPositionMs, !isPaused);
  await evaluateSyncedLyricAutoMute(currentPositionMs);
  if (player && deviceId && !isUsingRemoteSpeaker()) {
    try {
      await player.seek(clamped);
      updateMediaSessionPlaybackState(isPaused, clamped, currentDurationMs);
      return;
    } catch (e) {}
  }
  const activeDev = getActiveTargetDeviceId();
  if (activeDev) {
    try {
      await spotifyFetch(`/me/player/seek?position_ms=${Math.round(clamped)}&device_id=${encodeURIComponent(activeDev)}`, {
        method: "PUT",
      });
      updateMediaSessionPlaybackState(isPaused, clamped, currentDurationMs);
    } catch (err) {
      showError("Could not seek within playback: " + err.message);
    }
  }
}

async function stepSeekBySeconds(deltaSec) {
  if (currentRssEpisodeObj && rssAudio) {
    const nextSec = Math.max(0, (rssAudio.currentTime || 0) + deltaSec);
    await commitSeekPosition(nextSec * 1000);
    return;
  }

  if (!player && !getActiveTargetDeviceId()) return;
  let basePos = currentPositionMs;
  if (player && !isUsingRemoteSpeaker()) {
    try {
      const st = await player.getCurrentState();
      if (st) {
        if (st.duration) currentDurationMs = st.duration;
        if (typeof st.position === "number") basePos = st.position;
      }
    } catch (e) {}
  }
  const nextPos = basePos + deltaSec * 1000;
  await commitSeekPosition(nextPos);
}

// --- Spotify Podcasts ---
function renderPodcastShows(shows, container) {
  container.innerHTML = "";
  if (!shows || shows.length === 0) {
    container.innerHTML = "<div class='status'>No shows found. Try searching for a podcast above.</div>";
    return;
  }
  shows.forEach((show) => {
    if (!show || !show.id) return;
    const publisher = show.publisher || "Podcast";
    const total = typeof show.total_episodes === "number" ? ` • ${show.total_episodes} episodes` : "";
    const div = document.createElement("div");
    div.className = "list-item";
    div.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(show.name || "Untitled Show")}</div>
        <div class="item-sub">${escapeHtml(publisher + total)}</div>
      </div>
      <div class="item-actions">
        <button class="secondary open-show-btn">In →</button>
      </div>
    `;
    div.querySelector(".item-main").onclick = () => {
      selectedSpotifyShow = show;
      loadShowEpisodes(show.id, show.name, show.publisher || "");
    };
    div.querySelector(".open-show-btn").onclick = () => {
      selectedSpotifyShow = show;
      loadShowEpisodes(show.id, show.name, show.publisher || "");
    };
    container.appendChild(div);
  });
}

async function loadSavedPodcasts() {
  clearError();
  podcastViewLevel = "shows";
  saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "shows", podcastSearchQuery: "", spotifyShow: null });
  document.getElementById("podcast-section-title").textContent = "Saved Podcasts";
  const container = document.getElementById("podcast-results");
  container.innerHTML = "<div class='status'>Loading saved podcasts...</div>";

  try {
    const data = await spotifyFetch("/me/shows?limit=50");
    const items = (data && data.items) || [];
    currentPodcastShows = items
      .map((entry) => entry.show || entry)
      .filter((show) => show && show.id && isSafePodcastMetadata({
        explicit: show.explicit,
        title: show.name,
        author: show.publisher,
      }));
    if (!selectedSpotifyShow && currentPodcastShows.length > 0) {
      selectedSpotifyShow = currentPodcastShows[0];
    }
    syncSpotifyPodcastNavButtons();
    renderPodcastShows(currentPodcastShows, container);
  } catch (err) {
    container.innerHTML = "";
    syncSpotifyPodcastNavButtons();
    showError("Could not load saved podcasts (tap Log Out & sign back in once for library permission): " + err.message);
  }
}

async function searchPodcastShows(query) {
  clearError();
  const trimmed = (query || "").trim();
  const container = document.getElementById("podcast-results");
  if (!trimmed) {
    await loadSavedPodcasts();
    return;
  }

  podcastViewLevel = "shows";
  saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "shows", podcastSearchQuery: trimmed, spotifyShow: null });
  document.getElementById("podcast-section-title").textContent = `Search: "${trimmed}"`;
  container.innerHTML = "<div class='status'>Searching podcasts...</div>";

  try {
    const data = await spotifyFetch(`/search?q=${encodeURIComponent(trimmed)}&type=show`);
    const rawShows = (data && data.shows && data.shows.items) || [];
    const cleanShows = rawShows.filter((show) => show && show.id && isSafePodcastMetadata({
      explicit: show.explicit,
      title: show.name,
      author: show.publisher,
    }));
    const hiddenCount = rawShows.length - cleanShows.length;
    currentPodcastShows = cleanShows;
    selectedSpotifyShow = cleanShows[0] || null;
    syncSpotifyPodcastNavButtons();
    renderPodcastShows(cleanShows, container);
    if (hiddenCount > 0) {
      const note = document.createElement("div");
      note.className = "status";
      note.style.marginTop = "6px";
      note.textContent = `${hiddenCount} explicit/filtered show${hiddenCount === 1 ? "" : "s"} hidden`;
      container.appendChild(note);
    }
  } catch (err) {
    container.innerHTML = "";
    showError("Podcast search failed: " + err.message);
  }
}

async function loadShowEpisodes(showId, showName, publisherName) {
  clearError();
  podcastViewLevel = "episodes";
  selectedSpotifyShow = { id: showId, name: showName || "Podcast", publisher: publisherName || "" };
  saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "episodes", spotifyShow: selectedSpotifyShow });
  if (typeof pushViewHistoryState === "function") {
    pushViewHistoryState({
      tab: "podcasts",
      rssSubMode: "spotify",
      level: "episodes",
      spotifyShowId: showId,
      spotifyShowName: showName || "Podcast",
      spotifyPublisher: publisherName || "",
    });
  }
  currentPodcastShowName = showName || "Podcast";
  document.getElementById("podcast-section-title").textContent = currentPodcastShowName;
  syncSpotifyPodcastNavButtons();
  const container = document.getElementById("podcast-results");
  container.innerHTML = "<div class='status'>Loading episodes...</div>";

  try {
    const data = await spotifyFetch(`/shows/${encodeURIComponent(showId)}/episodes?limit=50`);
    const rawEpisodes = (data && data.items) || [];
    const cleanEpisodes = rawEpisodes.filter((ep) => ep && ep.uri && isSafePodcastMetadata({
      explicit: ep.explicit,
      title: ep.name,
      author: showName || publisherName,
    }));
    const hiddenCount = rawEpisodes.length - cleanEpisodes.length;

    const normalizedEpisodes = cleanEpisodes.map((ep) => ({
      uri: ep.uri,
      name: ep.name || "Untitled Episode",
      artists: [{ name: showName || publisherName || "Podcast" }],
      album: {
        name: showName || "Podcast",
        release_date: ep.release_date || "—",
      },
      duration_ms: ep.duration_ms || 0,
      explicit: false,
    }));

    currentPodcastEpisodes = normalizedEpisodes;
    indexTracks(normalizedEpisodes);
    container.innerHTML = "";

    if (hiddenCount > 0) {
      const note = document.createElement("div");
      note.className = "status";
      note.style.marginBottom = "8px";
      note.textContent = `Showing ${normalizedEpisodes.length} clean episodes (${hiddenCount} explicit/filtered hidden)`;
      container.appendChild(note);
    }

    if (normalizedEpisodes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status";
      empty.textContent = "No clean episodes found for this show.";
      container.appendChild(empty);
      return;
    }

    normalizedEpisodes.forEach((ep, index) => {
      const rel = ep.album?.release_date && ep.album.release_date !== "—" ? `${ep.album.release_date} • ` : "";
      const sub = `${rel}${formatDuration(ep.duration_ms)}`;
      const div = document.createElement("div");
      div.className = "list-item";
      div.innerHTML = `
        <div class="item-main">
          <div class="item-title">${escapeHtml(ep.name)}</div>
          <div class="item-sub">${escapeHtml(sub)}</div>
        </div>
        <div class="item-actions">
          <button class="secondary play-ep-btn">Play</button>
        </div>
      `;
      div.querySelector(".item-main").onclick = () => playTrackList(normalizedEpisodes, index);
      div.querySelector(".play-ep-btn").onclick = () => playTrackList(normalizedEpisodes, index);
      container.appendChild(div);
    });
  } catch (err) {
    container.innerHTML = "";
    showError("Could not load episodes: " + err.message);
  }
}

// --- Cast & Speakers (Spotify Connect + Browser Native Chromecast / AirPlay / Audio Output) ---
function promptBrowserNativeCastForPodcast() {
  const audio = typeof ensureRssAudioElement === "function" ? ensureRssAudioElement() : rssAudio;
  if (!audio) {
    showError("Start playing an RSS podcast episode to cast via Chromecast or AirPlay.");
    return;
  }
  if (audio.remote && typeof audio.remote.prompt === "function") {
    audio.remote.prompt().catch((err) => {
      if (err && err.name !== "NotAllowedError" && err.name !== "AbortError") {
        showError("Cast picker unavailable: " + (err.message || err.name));
      }
    });
    return;
  }
  if (typeof audio.webkitShowPlaybackTargetPicker === "function") {
    try {
      audio.webkitShowPlaybackTargetPicker();
    } catch (err) {
      showError("AirPlay picker unavailable: " + (err.message || err));
    }
    return;
  }
  showError("This browser does not expose a native Cast/AirPlay picker for audio.");
}

async function promptAudioOutputDeviceSwitch() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.selectAudioOutput !== "function") {
    showError("Audio output switching is not supported in this browser.");
    return;
  }
  try {
    const outDevice = await navigator.mediaDevices.selectAudioOutput();
    if (!outDevice || !outDevice.deviceId) return;
    if (rssAudio && typeof rssAudio.setSinkId === "function") {
      await rssAudio.setSinkId(outDevice.deviceId);
    }
    setStatus(`Audio output switched to: ${outDevice.label || "External Speaker"}`);
  } catch (err) {
    if (err && err.name !== "NotAllowedError" && err.name !== "AbortError") {
      showError("Could not switch audio output: " + (err.message || err.name));
    }
  }
}

async function openDevicesModal() {
  clearError();
  const bodyEl = document.getElementById("devices-body");
  bodyEl.innerHTML = "<div class='status'>Searching for speakers &amp; cast devices...</div>";
  document.getElementById("devices-modal").style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("devices-modal");

  try {
    const data = await spotifyFetch("/me/player/devices");
    const devices = (data && data.devices) || [];
    bodyEl.innerHTML = "";

    // Section 1: Spotify Connect Speakers
    const spHeading = document.createElement("div");
    spHeading.className = "detail-key";
    spHeading.style.marginBottom = "6px";
    spHeading.textContent = "Spotify Connect Speakers";
    bodyEl.appendChild(spHeading);

    if (deviceId) {
      const localRow = document.createElement("div");
      localRow.className = "list-item";
      const isLocalSelected = !targetPlaybackDeviceId || targetPlaybackDeviceId === deviceId;
      localRow.innerHTML = `
        <div class="item-main">
          <div class="item-title">This Device (${escapeHtml(getLocalDeviceName())})</div>
          <div class="item-sub">${isLocalSelected ? "Active • Full 40ms Exact Lyric Mute" : "Tap to pull audio back here"}</div>
        </div>
        <button class="${isLocalSelected ? "active-toggle" : "secondary"}">${isLocalSelected ? "Active" : "Use Here"}</button>
      `;
      localRow.onclick = () => transferPlaybackToDevice(deviceId, getLocalDeviceName());
      bodyEl.appendChild(localRow);
    }

    const remoteDevices = devices.filter((d) => d && d.id && d.id !== deviceId);
    if (remoteDevices.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status";
      empty.style.marginBottom = "10px";
      empty.textContent = "No other Spotify Connect speakers detected right now. Wake a Nest/Sonos/Echo speaker or open Spotify on another device, then tap Refresh.";
      bodyEl.appendChild(empty);
    } else {
      remoteDevices.forEach((dev) => {
        const isSelected = targetPlaybackDeviceId === dev.id || (!deviceId && dev.is_active);
        const volStr = typeof dev.volume_percent === "number" ? ` • Vol ${dev.volume_percent}%` : "";
        const row = document.createElement("div");
        row.className = "list-item";
        row.innerHTML = `
          <div class="item-main">
            <div class="item-title">${escapeHtml(dev.name || "Speaker")}</div>
            <div class="item-sub">${escapeHtml(dev.type || "Speaker")}${dev.is_active ? " • Playing" : ""}${volStr}</div>
          </div>
          <button class="${isSelected ? "active-toggle" : "secondary"}">${isSelected ? "Casting" : "Cast"}</button>
        `;
        row.onclick = () => transferPlaybackToDevice(dev.id, dev.name || "Speaker", dev.volume_percent);
        bodyEl.appendChild(row);
      });
    }

    // Remote Speaker Volume slider when actively casting to a Spotify Connect speaker
    const activeRemoteDev = remoteDevices.find((d) => d.id === targetPlaybackDeviceId);
    if (activeRemoteDev && activeRemoteDev.supports_volume !== false) {
      const startVol = typeof activeRemoteDev.volume_percent === "number"
        ? activeRemoteDev.volume_percent
        : activeCastDeviceVolume;
      const volBox = document.createElement("div");
      volBox.className = "cast-vol-box";
      volBox.innerHTML = `
        <div class="cast-vol-head">
          <span>${escapeHtml(activeRemoteDev.name || "Speaker")} Volume</span>
          <span id="cast-vol-val">${startVol}%</span>
        </div>
        <input id="cast-vol-slider" type="range" min="0" max="100" step="2" value="${startVol}" aria-label="Cast speaker volume" />
      `;
      const slider = volBox.querySelector("#cast-vol-slider");
      const valEl = volBox.querySelector("#cast-vol-val");
      slider.oninput = () => {
        valEl.textContent = `${slider.value}%`;
      };
      slider.onchange = async () => {
        const pct = Math.min(100, Math.max(0, Number(slider.value) || 0));
        if (pct > 0) {
          activeCastDeviceVolume = pct;
          preAutoMuteVolume = pct / 100;
          if (isMuted) {
            isMuted = false;
            updateMuteButton();
          }
        }
        await setSpotifyPlaybackVolume(pct / 100);
      };
      bodyEl.appendChild(volBox);
    }

    // Section 2: Browser Native Cast / AirPlay / System Audio Output
    const audioEl = rssAudio;
    const hasRemotePlayback = Boolean(
      (audioEl && audioEl.remote && typeof audioEl.remote.prompt === "function") ||
      (typeof HTMLMediaElement !== "undefined" && "remote" in HTMLMediaElement.prototype)
    );
    const hasAirPlay = Boolean(
      (audioEl && typeof audioEl.webkitShowPlaybackTargetPicker === "function") ||
      (typeof HTMLMediaElement !== "undefined" && "webkitShowPlaybackTargetPicker" in HTMLMediaElement.prototype)
    );
    const hasOutputPicker = Boolean(
      navigator.mediaDevices && typeof navigator.mediaDevices.selectAudioOutput === "function"
    );

    const castBox = document.createElement("div");
    castBox.className = "cast-extra-box";
    const nativeBtnHtml = [];
    if (currentRssEpisodeObj && (hasRemotePlayback || hasAirPlay)) {
      nativeBtnHtml.push(
        `<button type="button" id="native-cast-podcast-btn" class="secondary">${hasAirPlay && !hasRemotePlayback ? "AirPlay Podcast" : "Cast Podcast (Chromecast / AirPlay)"}</button>`
      );
    }
    if (hasOutputPicker) {
      nativeBtnHtml.push(
        `<button type="button" id="switch-audio-output-btn" class="secondary">Switch Speaker Output</button>`
      );
    }

    castBox.innerHTML = `
      <div class="detail-key" style="margin-bottom:6px;">Chromecast, AirPlay &amp; Bluetooth</div>
      ${nativeBtnHtml.length ? `<div class="autoscan-btn-row" style="margin-bottom:8px;">${nativeBtnHtml.join("")}</div>` : ""}
      <div class="status" style="line-height:1.45;">
        <strong>Google Home / Chromecast tip:</strong> Say <em>"Hey Google, play Spotify"</em> (or cast once from the Spotify app) so the speaker wakes up under Spotify Connect above — or use <strong>Chrome → Cast tab</strong> (desktop) / <strong>Android Media Output</strong> to send Clean Music's already-filtered audio to any Chromecast or Bluetooth speaker while keeping full 40ms swear-word muting!
      </div>
    `;
    bodyEl.appendChild(castBox);

    const nativeBtn = castBox.querySelector("#native-cast-podcast-btn");
    if (nativeBtn) nativeBtn.onclick = () => promptBrowserNativeCastForPodcast();

    const outBtn = castBox.querySelector("#switch-audio-output-btn");
    if (outBtn) outBtn.onclick = () => promptAudioOutputDeviceSwitch();
  } catch (err) {
    bodyEl.innerHTML = "";
    closeDevicesModal();
    showError("Could not load devices: " + err.message);
  }
}

function closeDevicesModal(fromPopstate = false) {
  document.getElementById("devices-modal").style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("devices-modal", fromPopstate === true);
}

async function transferPlaybackToDevice(newDeviceId, label, remoteVolPct = null) {
  closeDevicesModal();
  clearError();
  try {
    await spotifyFetch("/me/player", {
      method: "PUT",
      body: JSON.stringify({
        device_ids: [newDeviceId],
        play: !isPaused,
      }),
    });
    targetPlaybackDeviceId = newDeviceId;
    activeCastDeviceName = newDeviceId === deviceId ? "" : (label || "Speaker");
    if (newDeviceId === deviceId) {
      preAutoMuteVolume = userVolume || 0.85;
    } else if (typeof remoteVolPct === "number" && remoteVolPct > 0) {
      activeCastDeviceVolume = remoteVolPct;
      preAutoMuteVolume = remoteVolPct / 100;
    }
    remoteVolumeUnsupported = false;
    lastRemotePollMs = 0;
    updateCastButtonState();

    if (isUsingRemoteSpeaker() && lyricMuteEnabled) {
      setStatus(`Casting to ${label} (Lyric Mute uses remote volume if supported)`);
    } else {
      setStatus(`Playback target set to: ${label}`);
    }
  } catch (err) {
    showError("Could not cast to speaker: " + err.message);
  }
}

// --- Up Next Queue, Relink-Safe Matching & Never-Stop Auto-Mix Engine ---
function applyNext3CollapseState() {
  const listEl = document.getElementById("up-next-list");
  const btnEl = document.getElementById("toggle-next3-btn");
  listEl.style.display = next3Collapsed ? "none" : "flex";
  btnEl.textContent = next3Collapsed ? "Show" : "Hide";
}

function toggleNext3Box(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  next3Collapsed = !next3Collapsed;
  applyNext3CollapseState();
}

function normalizeTrackSignature(track) {
  if (!track || typeof track === "string") return "";
  const name = String(track.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const artist = String(track.artists?.[0]?.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return name ? `${name}::${artist}` : "";
}

function getCandidateUris(trackOrUri) {
  if (!trackOrUri) return [];
  if (typeof trackOrUri === "string") return [trackOrUri];
  const uris = [];
  if (trackOrUri.uri) uris.push(trackOrUri.uri);
  if (trackOrUri.linked_from && trackOrUri.linked_from.uri) {
    uris.push(trackOrUri.linked_from.uri);
  }
  return uris;
}

function queueItemMatchesTrack(item, candidateUris, targetSig) {
  if (!item) return false;
  const itemUri = typeof item === "string" ? item : item.uri;
  const linkedUri = typeof item === "object" && item.linked_from ? item.linked_from.uri : null;
  if (candidateUris.length > 0) {
    if (itemUri && candidateUris.includes(itemUri)) return true;
    if (linkedUri && candidateUris.includes(linkedUri)) return true;
  }
  if (targetSig && typeof item === "object") {
    const full = trackLookupByUri.get(item.uri) || item;
    if (normalizeTrackSignature(full) === targetSig) return true;
  }
  return false;
}

// Match current track inside a queue even when Spotify relinks a track to an alternate regional/album URI
function resolveQueueIndex(list, currentTrackOrUri, preferredIdx) {
  if (!Array.isArray(list) || list.length === 0) return -1;
  const candidateUris = getCandidateUris(currentTrackOrUri);
  const trackObj = typeof currentTrackOrUri === "object" ? currentTrackOrUri : trackLookupByUri.get(currentTrackOrUri);
  const targetSig = normalizeTrackSignature(trackObj);

  if (candidateUris.length === 0 && !targetSig) {
    return preferredIdx >= 0 && preferredIdx < list.length ? preferredIdx : 0;
  }

  // First pass: check exact URI / linked_from URI around preferredIdx, then forward, then full scan
  const checkOffsets = [0, 1, -1, 2, -2];
  for (const delta of checkOffsets) {
    const candidateIdx = preferredIdx + delta;
    if (candidateIdx >= 0 && candidateIdx < list.length) {
      if (queueItemMatchesTrack(list[candidateIdx], candidateUris, "")) return candidateIdx;
    }
  }
  if (preferredIdx >= 0) {
    for (let i = preferredIdx; i < list.length; i++) {
      if (queueItemMatchesTrack(list[i], candidateUris, "")) return i;
    }
  }
  const exactFullIdx = list.findIndex((item) => queueItemMatchesTrack(item, candidateUris, ""));
  if (exactFullIdx >= 0) return exactFullIdx;

  // Second pass: normalized title + primary artist fallback for relinked Spotify tracks
  if (targetSig) {
    for (const delta of checkOffsets) {
      const candidateIdx = preferredIdx + delta;
      if (candidateIdx >= 0 && candidateIdx < list.length) {
        if (queueItemMatchesTrack(list[candidateIdx], [], targetSig)) return candidateIdx;
      }
    }
    return list.findIndex((item) => queueItemMatchesTrack(item, [], targetSig));
  }
  return -1;
}

function isMusicTrack(track) {
  if (!track || !track.uri) return false;
  return !isEpisodeUri(track.uri) && !isRssEpisodeUri(track.uri);
}

// Seamlessly append upcoming tracks into Spotify's live playback queue via POST /me/player/queue (zero audio interruption)
async function enqueueUpcomingSpotifyTracks(fromIndex, maxToSend = 6) {
  const activeDev = getActiveTargetDeviceId();
  if (!activeDev || !Array.isArray(activeQueueTracks) || activeQueueTracks.length === 0) return 0;

  const startIdx = Math.max(fromIndex, spotifyEnqueuedIndex);
  const endIdx = Math.min(activeQueueTracks.length, startIdx + maxToSend);
  let sent = 0;

  for (let i = startIdx; i < endIdx; i++) {
    const tr = activeQueueTracks[i];
    if (!tr || !tr.uri || !isMusicTrack(tr)) continue;
    try {
      await spotifyFetch(
        `/me/player/queue?uri=${encodeURIComponent(tr.uri)}&device_id=${encodeURIComponent(activeDev)}`,
        { method: "POST" }
      );
      spotifyEnqueuedIndex = i + 1;
      sent += 1;
    } catch (e) {
      // Stop enqueuing on transient API error; watchdog/next batch will retry cleanly
      break;
    }
  }
  return sent;
}

// Genre-locked clean track discovery: uses Spotify Recommendations if available, otherwise
// Spotify's native genre:"..." + year:... + same-genre peer artists so Up Next never drifts genres
async function fetchCleanContinuationTracks(seedTrack, existingUrisSet, countTarget = 12) {
  const seedFull = (seedTrack && seedTrack.uri && trackLookupByUri.get(seedTrack.uri)) || seedTrack || currentPlayingTrack;

  if (seedFull && (!sessionTasteProfile.primaryGenre && sessionTasteProfile.genres.length === 0)) {
    await syncSessionTasteFromTrack(seedFull);
  }

  const profile = sessionTasteProfile;
  const primaryGenre = profile.primaryGenre || "";
  const specificGenre = profile.genres[0] || primaryGenre;
  const secondaryGenre = profile.genres[1] || "";
  const primaryArtist = (seedFull?.artists && seedFull.artists[0] && seedFull.artists[0].name) || profile.artists[0] || "";
  const trackTitle = seedFull?.name || "";

  extendWave += 1;

  const collected = [];
  const seenLocal = new Set(existingUrisSet || []);
  const artistBatchCount = new Map();

  const absorbTracks = (trackList, { allowSessionRepeats = false, maxPerArtist = 2 } = {}) => {
    (trackList || []).forEach((tr) => {
      if (!isCleanTrack(tr)) return;
      if (seenLocal.has(tr.uri)) return;
      if (!allowSessionRepeats && sessionPlayedUris.has(tr.uri)) return;
      const aKey = (tr.artists?.[0]?.name || "").toLowerCase();
      if (aKey && (artistBatchCount.get(aKey) || 0) >= maxPerArtist) return;
      seenLocal.add(tr.uri);
      if (aKey) artistBatchCount.set(aKey, (artistBatchCount.get(aKey) || 0) + 1);
      collected.push(tr);
    });
  };

  // Tier 0: Leverage Spotify's native Recommendations radio endpoint if the developer app has access
  const nativeRecs = await trySpotifyRecommendationsApi(profile, 20);
  if (nativeRecs.length > 0) {
    absorbTracks(nativeRecs, { allowSessionRepeats: false, maxPerArtist: 2 });
  }

  // Tier 1: Genre-locked Spotify search (genre:"..." + era window + same-genre peer artists + session artists)
  if (collected.length < countTarget && (specificGenre || primaryGenre)) {
    const genreToQuery = extendWave % 2 === 1 ? (specificGenre || primaryGenre) : (secondaryGenre || primaryGenre || specificGenre);
    const tier1Queries = [];

    if (profile.decade && !["classical", "kids"].includes(primaryGenre)) {
      const minY = Math.max(1950, profile.decade - 4);
      const maxY = Math.min(2026, profile.decade + 12);
      tier1Queries.push(`genre:"${genreToQuery}" year:${minY}-${maxY}`);
    }
    tier1Queries.push(`genre:"${genreToQuery}"`);

    // Add 1-2 session artists (keeps session continuity strong without flooding one artist)
    const sessionArtists = (profile.artists || []).slice(0, 2);
    sessionArtists.forEach((a) => {
      tier1Queries.push(`artist:"${a}"`);
    });

    // Discover peer artists in the exact same Spotify genre for genuine radio variety
    const excludePeers = new Set(sessionArtists.map((a) => a.toLowerCase()));
    const peerArtists = await fetchSameGenrePeerArtists(genreToQuery, excludePeers, 12);
    if (peerArtists.length > 0) {
      // Rotate through discovered peer artists across waves
      const offset = ((extendWave - 1) * 3) % peerArtists.length;
      const chosenPeers = [];
      for (let i = 0; i < Math.min(3, peerArtists.length); i++) {
        chosenPeers.push(peerArtists[(offset + i) % peerArtists.length]);
      }
      chosenPeers.forEach((peer) => {
        tier1Queries.push(`artist:"${peer.name}"`);
      });
    }

    const r1 = await Promise.all(
      tier1Queries.map((q) => fetchCleanTracksForQuery(q).catch(() => ({ clean: [], hiddenCount: 0 })))
    );
    r1.forEach((res) => absorbTracks(res.clean, { allowSessionRepeats: false, maxPerArtist: 2 }));
  }

  // Tier 2: Same-genre broadening (stays strictly inside primaryGenre — never drifts to unrelated genres)
  if (collected.length < countTarget && primaryGenre) {
    const broadTerms = ["hits", "classics", "essentials", "favorites", "top"];
    const tA = broadTerms[(extendWave - 1) % broadTerms.length];
    const tB = broadTerms[(extendWave + 1) % broadTerms.length];
    const tier2Queries = [
      `genre:"${primaryGenre}"`,
      `${primaryGenre} ${tA}`,
      `${primaryGenre} ${tB}`
    ];
    const r2 = await Promise.all(
      tier2Queries.map((q) => fetchCleanTracksForQuery(q).catch(() => ({ clean: [], hiddenCount: 0 })))
    );
    r2.forEach((res) => absorbTracks(res.clean, { allowSessionRepeats: false, maxPerArtist: 2 }));
    if (collected.length < 4) {
      r2.forEach((res) => absorbTracks(res.clean, { allowSessionRepeats: true, maxPerArtist: 3 }));
    }
  }

  // Tier 3: Artist-only fallback when a track has no genre tags in Spotify or iTunes
  if (collected.length < countTarget && !primaryGenre) {
    const fallbackQueries = [];
    if (primaryArtist) fallbackQueries.push(`artist:"${primaryArtist}"`, primaryArtist);
    if (curatedStationQuery && curatedStationQuery !== primaryArtist) fallbackQueries.push(curatedStationQuery);
    if (trackTitle) fallbackQueries.push(trackTitle);
    const r3 = await Promise.all(
      fallbackQueries.map((q) => fetchCleanTracksForQuery(q).catch(() => ({ clean: [], hiddenCount: 0 })))
    );
    r3.forEach((res) => absorbTracks(res.clean, { allowSessionRepeats: false, maxPerArtist: 3 }));
    if (collected.length < 4) {
      r3.forEach((res) => absorbTracks(res.clean, { allowSessionRepeats: true, maxPerArtist: 4 }));
    }
  }

  // Prefer official Clean / Radio Edit editions when multiple versions of a song appear in Auto-Mix
  const dedupedCollected = preferCleanEditsInList(collected, true);

  // Interleave artists cleanly so the same artist never plays twice back-to-back in Up Next
  for (let i = dedupedCollected.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [dedupedCollected[i], dedupedCollected[j]] = [dedupedCollected[j], dedupedCollected[i]];
  }
  const ordered = [];
  const remaining = dedupedCollected.slice();
  let lastArtist = (seedFull?.artists?.[0]?.name || "").toLowerCase();
  while (remaining.length > 0 && ordered.length < Math.max(countTarget, 12)) {
    const diffIdx = remaining.findIndex((t) => (t.artists?.[0]?.name || "").toLowerCase() !== lastArtist);
    const pickIdx = diffIdx >= 0 ? diffIdx : 0;
    const [picked] = remaining.splice(pickIdx, 1);
    ordered.push(picked);
    lastArtist = (picked.artists?.[0]?.name || "").toLowerCase();
  }

  return ordered;
}

// Proactively keep at least 4 upcoming clean songs queued ahead so Up Next always shows 3 tracks and music never stops
async function ensureUpcomingQueueStocked(reason = "auto", forceEnqueue = true) {
  if (isToppingUpQueue || !autoExtendEnabled || repeatMode !== "off") return [];
  if (currentRssEpisodeObj) return [];
  if (!navigator.onLine) return [];

  const activeTrack = currentPlayingTrack || activeQueueTracks[activeQueueIndex] || null;
  if (!activeTrack || !isMusicTrack(activeTrack)) return [];

  const idx = resolveQueueIndex(activeQueueTracks, activeTrack, activeQueueIndex);
  if (idx >= 0) {
    activeQueueIndex = idx;
  }
  const remainingCount = idx >= 0 ? Math.max(0, activeQueueTracks.length - 1 - idx) : 0;

  // If we already have plenty of tracks in activeQueueTracks, just make sure Spotify's live queue has the next few queued
  if (remainingCount >= 4) {
    if (forceEnqueue && spotifyEnqueuedIndex < Math.min(activeQueueTracks.length, idx + 6)) {
      await enqueueUpcomingSpotifyTracks(idx + 1, 5);
    }
    return [];
  }

  isToppingUpQueue = true;
  renderNextThreeSongs(null);

  try {
    const seed = activeQueueTracks[activeQueueTracks.length - 1] || activeTrack;
    const existingUris = new Set(activeQueueTracks.map((t) => (typeof t === "string" ? t : t.uri)).filter(Boolean));
    if (activeTrack.uri) existingUris.add(activeTrack.uri);

    const newlyAdded = await fetchCleanContinuationTracks(seed, existingUris, 12);
    if (newlyAdded.length > 0) {
      indexTracks(newlyAdded);

      // Anchor activeQueueTracks around the current track if it wasn't present yet
      if (activeQueueTracks.length === 0) {
        activeQueueTracks = [activeTrack, ...newlyAdded];
        activeQueueIndex = 0;
        spotifyEnqueuedIndex = 1;
      } else {
        const appendStart = activeQueueTracks.length;
        activeQueueTracks.push(...newlyAdded);
        if (playingQueueSourceType === "station" && curatedStationTracks.length > 0) {
          curatedStationTracks.push(...newlyAdded);
          if (document.getElementById("radio-view").style.display !== "none") {
            renderRadioStationList();
          }
        }
        if (spotifyEnqueuedIndex < appendStart && idx >= 0) {
          spotifyEnqueuedIndex = Math.max(spotifyEnqueuedIndex, idx + 1);
        }
      }

      if (forceEnqueue) {
        await enqueueUpcomingSpotifyTracks(Math.max(1, (activeQueueIndex >= 0 ? activeQueueIndex : 0) + 1), 6);
      }

      renderNextThreeSongs(null);
      if (reason === "search-seed") {
        setStatus(`Playing "${activeTrack.name}" + ${newlyAdded.length} clean songs queued up next`);
      } else {
        setStatus(`Auto-Mix queued ${newlyAdded.length} more clean tracks`);
      }
      return newlyAdded;
    }
  } catch (err) {
    // Non-fatal background top-up error; watchdog will retry on track end if needed
  } finally {
    isToppingUpQueue = false;
    renderNextThreeSongs(null);
  }
  return [];
}

function renderNextThreeSongs(state) {
  const upNextBox = document.getElementById("up-next-box");
  const listEl = document.getElementById("up-next-list");
  const labelEl = document.querySelector(".up-next-label");
  const currentTrackObj = (state && state.track_window && state.track_window.current_track) || currentPlayingTrack || null;
  const currentCandidateUris = getCandidateUris(currentTrackObj);

  // Keep Up Next hidden on initial open when nothing is playing and nothing is queued
  if (!currentTrackObj && !isToppingUpQueue && (!activeQueueTracks || activeQueueTracks.length === 0)) {
    if (upNextBox) upNextBox.style.display = "none";
    return;
  }
  if (upNextBox) upNextBox.style.display = "block";

  if (labelEl) {
    if (autoExtendEnabled && isMusicTrack(currentTrackObj)) {
      labelEl.textContent = sessionTasteProfile.label
        ? `Up Next • ${sessionTasteProfile.label}`
        : "Up Next • Auto-Mix";
    } else {
      labelEl.textContent = "Up Next";
    }
  }

  // Handle Repeat: Song explicitly so Up Next accurately reflects what plays next
  if (repeatMode === "track" && currentTrackObj && !currentRssEpisodeObj) {
    const artists = (currentTrackObj.artists || []).map((a) => a.name).join(", ");
    const line = artists ? `${currentTrackObj.name} — ${artists}` : (currentTrackObj.name || "Current Song");
    listEl.innerHTML = `<div class="up-next-item" style="cursor:default;">↻ Repeating: ${escapeHtml(line)}</div>`;
    applyNext3CollapseState();
    return;
  }

  let upcoming = [];
  let sourceQueue = [];
  const seenUpcomingUris = new Set(currentCandidateUris);

  const collectFromQueue = (queue, startIdx) => {
    const items = [];
    if (!Array.isArray(queue) || queue.length === 0 || startIdx < 0) return items;

    const pushAt = (qIdx) => {
      const item = queue[qIdx];
      if (!item) return;
      const full = typeof item === "string" ? (trackLookupByUri.get(item) || { uri: item }) : item;
      const uri = full.uri || (typeof item === "string" ? item : "");
      if (uri && seenUpcomingUris.has(uri)) return;
      if (uri) seenUpcomingUris.add(uri);
      items.push({
        queueIndex: qIdx,
        uri,
        name: full.name || uri || "Untitled",
        artists: (full.artists || []).map((a) => a.name).join(", "),
      });
    };

    for (let i = startIdx + 1; i < queue.length && items.length < 3; i++) {
      pushAt(i);
    }

    // Wrap around when Repeat: All is active so Up Next still shows 3 upcoming songs
    if (repeatMode === "context" && items.length < 3 && queue.length > 1) {
      for (let i = 0; i < startIdx && items.length < 3; i++) {
        pushAt(i);
      }
    }
    return items;
  };

  if (Array.isArray(activeQueueTracks) && activeQueueTracks.length > 0) {
    const idx = resolveQueueIndex(activeQueueTracks, currentTrackObj, activeQueueIndex);
    if (idx >= 0) {
      activeQueueIndex = idx;
      sourceQueue = activeQueueTracks;
      upcoming = collectFromQueue(activeQueueTracks, idx);
    }
  }

  if (upcoming.length === 0) {
    const fallbackPools = [curatedStationTracks, currentPlaylistTracks, currentRssEpisodes, currentPodcastEpisodes];
    for (const list of fallbackPools) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const idx = resolveQueueIndex(list, currentTrackObj, -1);
      if (idx >= 0) {
        activeQueueTracks = list.slice();
        activeQueueIndex = idx;
        sourceQueue = activeQueueTracks;
        upcoming = collectFromQueue(activeQueueTracks, idx);
        break;
      }
    }
  }

  // Supplement from Spotify SDK's track_window.next_tracks if fewer than 3 tracks resolved locally
  if (upcoming.length < 3 && state && state.track_window && Array.isArray(state.track_window.next_tracks)) {
    for (const t of state.track_window.next_tracks) {
      if (!t || !t.uri || seenUpcomingUris.has(t.uri)) continue;
      seenUpcomingUris.add(t.uri);
      const artists = (t.artists || []).map((a) => a.name).join(", ");
      upcoming.push({ queueIndex: -1, uri: t.uri, name: t.name || "Untitled", artists });
      if (upcoming.length >= 3) break;
    }
  }

  if (upcoming.length === 0) {
    const loadingMsg = isToppingUpQueue
      ? "Curating next clean songs..."
      : "No upcoming items queued yet";
    listEl.innerHTML = `<div class="up-next-item" style="cursor:default;">${loadingMsg}</div>`;
    applyNext3CollapseState();
    return;
  }

  listEl.innerHTML = "";
  upcoming.slice(0, 3).forEach((trk, idx) => {
    const line = trk.artists ? `${trk.name} — ${trk.artists}` : trk.name;
    const rowBtn = document.createElement("button");
    rowBtn.type = "button";
    rowBtn.className = "up-next-item";
    rowBtn.textContent = `${idx + 1}. ${line}`;
    rowBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      userRequestedPause = false;
      const baseList = sourceQueue.length > 0 ? sourceQueue : activeQueueTracks;
      if (baseList.length > 0) {
        const targetIdx = trk.queueIndex >= 0 && trk.queueIndex < baseList.length
          ? trk.queueIndex
          : baseList.findIndex((item) => (typeof item === "string" ? item : item.uri) === trk.uri);
        if (targetIdx >= 0) {
          if (isRssEpisodeUri(trk.uri)) {
            playRssEpisode(baseList[targetIdx], targetIdx);
          } else {
            playTrackList(baseList, targetIdx, {
              preserveStation: playingQueueSourceType === "station",
              sourceType: playingQueueSourceType,
            });
          }
          return;
        }
      }
      playNextTrackSmart();
    };
    listEl.appendChild(rowBtn);
  });

  if (isToppingUpQueue && upcoming.length < 3) {
    const pendingRow = document.createElement("div");
    pendingRow.className = "up-next-item";
    pendingRow.style.cursor = "default";
    pendingRow.style.opacity = "0.7";
    pendingRow.textContent = "Curating more clean songs...";
    listEl.appendChild(pendingRow);
  }

  applyNext3CollapseState();
}

// Never-stop safety net: if music finishes and Spotify pauses while the user never pressed Pause, keep music playing
async function checkContinuousPlaybackWatchdog(state) {
  if (userRequestedPause || !autoExtendEnabled || !hasStartedMusicPlayback) return;
  if (currentRssEpisodeObj || repeatMode !== "off") return;
  if (isAutoCuratingFromPlaylistEnd || isToppingUpQueue) return;

  const now = Date.now();
  if (now - lastContinuationRecoveryMs < 3500) return;

  const currentTrackObj = state?.track_window?.current_track || currentPlayingTrack;
  if (!currentTrackObj || !isMusicTrack(currentTrackObj)) return;

  const nextTracks = state?.track_window?.next_tracks || [];
  const dur = state?.duration || currentDurationMs || 0;
  const pos = typeof state?.position === "number" ? state.position : currentPositionMs;

  const reachedNaturalEnd = Boolean(state && state.paused) &&
    nextTracks.length === 0 &&
    (dur === 0 || pos === 0 || pos >= Math.max(0, dur - 2200));

  if (!reachedNaturalEnd) return;

  lastContinuationRecoveryMs = now;
  isAutoCuratingFromPlaylistEnd = true;

  try {
    const idx = resolveQueueIndex(activeQueueTracks, currentTrackObj, activeQueueIndex);
    if (idx >= 0 && idx + 1 < activeQueueTracks.length) {
      setStatus("Continuing seamlessly to next clean song...");
      await playTrackList(activeQueueTracks, idx + 1, {
        preserveStation: playingQueueSourceType === "station",
        sourceType: playingQueueSourceType,
        skipTakeoverCheck: true,
      });
      return;
    }

    // Queue exhausted — curate fresh clean tracks immediately and start playing without interrupting the user's tab
    setStatus("Auto-Mix: finding next clean songs...");
    const existingUris = new Set(activeQueueTracks.map((t) => (typeof t === "string" ? t : t.uri)).filter(Boolean));
    const freshTracks = await fetchCleanContinuationTracks(currentTrackObj, existingUris, 15);
    if (freshTracks.length > 0 && getActiveTargetDeviceId()) {
      indexTracks(freshTracks);
      playingQueueSourceType = "station";
      curatedStationTitle = `${currentTrackObj.name || "Auto-Mix"} Radio`;
      curatedStationTracks = freshTracks.slice();
      await playTrackList(freshTracks, 0, { preserveStation: true, sourceType: "station", skipTakeoverCheck: true });
    }
  } finally {
    isAutoCuratingFromPlaylistEnd = false;
  }
}

async function playNextTrackSmart() {
  if (currentRssEpisodeObj) {
    playNextRssEpisode();
    return;
  }
  userRequestedPause = false;
  hasStartedMusicPlayback = true;

  const currentTrackObj = currentPlayingTrack;
  const idx = resolveQueueIndex(activeQueueTracks, currentTrackObj, activeQueueIndex);

  // If we have a managed queue with a clear next track, play it directly so Next never stalls at queue boundaries
  if (idx >= 0 && idx + 1 < activeQueueTracks.length) {
    const nextItem = activeQueueTracks[idx + 1];
    if (isRssEpisodeUri(nextItem?.uri)) {
      playRssEpisode(nextItem, idx + 1);
      return;
    }
    await playTrackList(activeQueueTracks, idx + 1, {
      preserveStation: playingQueueSourceType === "station",
      sourceType: playingQueueSourceType,
      skipTakeoverCheck: true,
    });
    return;
  }

  // If at the very end of the queue and Auto-Mix is on, curate and play immediately
  if (autoExtendEnabled && isMusicTrack(currentTrackObj)) {
    const existingUris = new Set(activeQueueTracks.map((t) => (typeof t === "string" ? t : t.uri)).filter(Boolean));
    const freshTracks = await fetchCleanContinuationTracks(currentTrackObj, existingUris, 12);
    if (freshTracks.length > 0) {
      const startAt = activeQueueTracks.length;
      activeQueueTracks.push(...freshTracks);
      indexTracks(freshTracks);
      await playTrackList(activeQueueTracks, startAt, {
        preserveStation: playingQueueSourceType === "station",
        sourceType: playingQueueSourceType === "station" ? "station" : "search",
        skipTakeoverCheck: true,
      });
      return;
    }
  }

  if (player) {
    player.nextTrack();
  }
}

async function playPrevTrackSmart() {
  if (currentRssEpisodeObj) {
    playPrevRssEpisode();
    return;
  }
  userRequestedPause = false;

  // If more than 3 seconds into the song, restart the current song (standard player behavior)
  if (currentPositionMs > 3000) {
    await commitSeekPosition(0);
    return;
  }

  const idx = resolveQueueIndex(activeQueueTracks, currentPlayingTrack, activeQueueIndex);
  if (idx > 0) {
    await playTrackList(activeQueueTracks, idx - 1, {
      preserveStation: playingQueueSourceType === "station",
      sourceType: playingQueueSourceType,
      skipTakeoverCheck: true,
    });
    return;
  }

  if (player) {
    player.previousTrack();
  }
}

// Render the stored exact word-mute cues inside the Details modal so users can test, nudge, or mark new timestamps
function renderDetailsMuteCues(track) {
  const host = document.getElementById("details-mute-cues");
  if (!host || !track) return;

  const full = trackLookupByUri.get(track.uri) || track;
  const { record } = getStoredMuteRecordForTrack(full);
  const onCleanEdit = typeof isOfficialCleanEdit === "function" && isOfficialCleanEdit(full);
  const allCues = dedupeAndSortMuteWindows(
    (record && Array.isArray(record.windows)) ? record.windows : activeMuteWindows
  );
  const cues = typeof getActiveMuteWindowsForCurrentPolicy === "function"
    ? getActiveMuteWindowsForCurrentPolicy(allCues, onCleanEdit)
    : allCues;

  const allSettled = cues.length > 0 && cues.every((c) => typeof isCueSettledForListening === "function"
    ? isCueSettledForListening(c)
    : (typeof isAiLockedSource === "function" && isAiLockedSource(c.source)));
  const hasFallback = cues.some((c) => typeof isCueAiExhausted === "function" && isCueAiExhausted(c));
  const headerNote = onCleanEdit
    ? "Official Clean Edition detected on Spotify — label-censored profanity is skipped automatically; mild words & Lord's name in vain remain filtered."
    : allSettled
      ? (hasFallback
          ? "Shared across all users — AI couldn't clearly hear one or more words after 2 tries, so Clean Music is blocking them with your fallback filter."
          : "AI-verified exact timestamps — shared across all users and reused automatically. Nudging an AI cue locks it as AI + Adjusted.")
      : "Shared across all users — Listening will automatically detect exact AI timing for any Lyrics Est. or Manual cues (up to 2 tries per cue).";

  let listHtml = "";
  if (!cues || cues.length === 0) {
    listHtml = `<div class="status" style="margin-top:6px;">No mute timestamps stored for this song yet. Tap "+ Mark Swear Now" right after hearing a word to save its exact moment.</div>`;
  } else {
    listHtml = cues.map((cue) => {
      const range = `${formatPreciseTimestamp(cue.startMs)} – ${formatPreciseTimestamp(cue.endMs)}`;
      const durSec = ((cue.endMs - cue.startMs) / 1000).toFixed(1);
      const srcLabel = typeof getCueSourceLabel === "function" ? getCueSourceLabel(cue.source, cue) : (cue.source || "Lyrics Est.");
      const srcClass = cue.source === "ai-adjusted" || cue.source === "ai" || cue.source === "lrc-exact"
        ? "mute-cue-source exact"
        : "mute-cue-source";
      const catBadge = cue.category === "lords_name"
        ? ` <span class="mute-cue-source">Lord's Name</span>`
        : cue.category === "mild"
          ? ` <span class="mute-cue-source">Mild</span>`
          : "";
      return `
        <div class="mute-cue-row" data-cue-id="${escapeHtml(cue.id)}">
          <div class="mute-cue-top">
            <span class="mute-cue-word">${escapeHtml(maskSwearWordPreview(cue.word))} <span class="${srcClass}">${escapeHtml(srcLabel)}</span>${catBadge}</span>
            <span class="mute-cue-time">${escapeHtml(range)} (${durSec}s)</span>
          </div>
          <div class="mute-cue-actions">
            <button type="button" class="secondary cue-test-btn" data-start="${cue.startMs}">Test</button>
            <button type="button" class="secondary cue-shift-btn" data-dstart="-200" data-dend="-200">-0.2s</button>
            <button type="button" class="secondary cue-shift-btn" data-dstart="200" data-dend="200">+0.2s</button>
            <button type="button" class="secondary cue-shift-btn" data-dstart="100" data-dend="-100">Tighter</button>
            <button type="button" class="secondary cue-shift-btn" data-dstart="-100" data-dend="100">Wider</button>
            <button type="button" class="danger cue-del-btn" aria-label="Delete cue">&times;</button>
          </div>
        </div>`;
    }).join("");
  }

  host.innerHTML = `
    <div class="mute-editor-box">
      <div class="mute-editor-head">
        <div class="detail-key" style="margin:0;">Exact Mute Timestamps (${cues ? cues.length : 0})</div>
        <button type="button" id="mark-swear-now-btn" class="secondary">+ Mark Swear Now</button>
      </div>
      <div class="status" style="margin-bottom:8px;">${escapeHtml(headerNote)}</div>
      ${listHtml}
    </div>
  `;

  const markBtn = document.getElementById("mark-swear-now-btn");
  if (markBtn) {
    markBtn.onclick = () => {
      markSwearAtCurrentTimestamp(full);
      renderDetailsMuteCues(full);
    };
  }

  host.querySelectorAll(".cue-test-btn").forEach((btn) => {
    btn.onclick = async () => {
      const startMs = Number(btn.getAttribute("data-start")) || 0;
      const previewPos = Math.max(0, startMs - 2000);
      await commitSeekPosition(previewPos);
      if (isPaused && player) {
        userRequestedPause = false;
        player.togglePlay();
      }
      setStatus(`Testing mute cue from ${formatPreciseTimestamp(previewPos)}`);
    };
  });

  host.querySelectorAll(".cue-shift-btn").forEach((btn) => {
    btn.onclick = () => {
      const row = btn.closest(".mute-cue-row");
      const cueId = row && row.getAttribute("data-cue-id");
      const dStart = Number(btn.getAttribute("data-dstart")) || 0;
      const dEnd = Number(btn.getAttribute("data-dend")) || 0;
      adjustWordMuteCue(full, cueId, dStart, dEnd);
      renderDetailsMuteCues(full);
    };
  });

  host.querySelectorAll(".cue-del-btn").forEach((btn) => {
    btn.onclick = () => {
      const row = btn.closest(".mute-cue-row");
      const cueId = row && row.getAttribute("data-cue-id");
      deleteWordMuteCue(full, cueId);
      renderDetailsMuteCues(full);
    };
  });
}

// Render Profanity Filter (Lyric Mute) & Auto-Scan controls neatly inside the Details modal
function renderDetailsFilterControls() {
  const host = document.getElementById("details-filter-controls");
  if (!host) return;

  const scanInfo = typeof getAutoScanStateSummary === "function"
    ? getAutoScanStateSummary()
    : { active: false, label: "Auto-Scan", detail: "" };
  const canTabAudio = typeof isTabAudioCaptureSupported === "function" && isTabAudioCaptureSupported();
  const pendingMode = typeof autoScanPendingConfirmMode === "string" ? autoScanPendingConfirmMode : "";

  let captureHtml = "";
  if (autoScanEnabled) {
    if (scanInfo.active) {
      captureHtml = `
        <div class="autoscan-status-row">
          <div class="autoscan-status-label"><span class="autoscan-live-dot"></span>${escapeHtml(scanInfo.label)}</div>
          <button type="button" id="autoscan-stop-btn" class="secondary">Stop</button>
        </div>
        <div class="status" style="margin-top:4px;">${escapeHtml(scanInfo.detail)}</div>
      `;
    } else if (pendingMode) {
      const modeLabel = pendingMode === "tab" ? "Tab Audio" : "Microphone";
      captureHtml = `
        <div class="autoscan-warn-box">
          <div class="autoscan-warn-title">Heads up before starting Listening (${escapeHtml(modeLabel)})</div>
          <p class="autoscan-warn-text">
            While Listening is active, automatic lyric muting, pre-AI manual filters, and Clean Edit switching will be <strong>temporarily turned off</strong> for any cue not yet verified by AI, so Clean Music can clearly hear the vocals and pinpoint every swear word in the song. Cues already verified by AI (or adjusted after AI detection) will still be muted normally.
          </p>
          <p class="autoscan-thanks-text">
            Thank you for helping build a better shared database to block swear words cleanly for everyone!
          </p>
          <div class="autoscan-btn-row">
            <button type="button" id="autoscan-cancel-confirm-btn" class="secondary">Cancel</button>
            <button type="button" id="autoscan-confirm-start-btn">Continue &amp; Start Listening</button>
          </div>
        </div>
      `;
    } else {
      captureHtml = `
        <div class="status" style="margin-top:8px;">${escapeHtml(scanInfo.detail)}</div>
        <div class="autoscan-btn-row">
          ${canTabAudio ? `<button type="button" id="autoscan-tab-btn" class="secondary">Connect Tab Audio</button>` : ""}
          <button type="button" id="autoscan-mic-btn" class="secondary">${canTabAudio ? "Connect Mic" : "Connect Mic for Auto-Scan"}</button>
        </div>
      `;
    }
  }

  const lordsFilterOn = typeof isLordsNameFilterEnabled === "function" ? isLordsNameFilterEnabled() : true;
  const lordsParentLocked = typeof isLordsNameFilterControlledByParent === "function" && isLordsNameFilterControlledByParent();

  host.innerHTML = `
    <div class="filter-controls-box">
      <div class="detail-key" style="margin-bottom:8px;">Profanity Filter &amp; Auto-Scan</div>
      <div class="filter-toggle-row">
        <button type="button" id="details-lyric-mute-btn" class="${lyricMuteEnabled ? "active-toggle" : "secondary"}">${lyricMuteEnabled ? "Lyric Mute: On" : "Lyric Mute: Off"}</button>
        <button type="button" id="details-auto-scan-btn" class="${autoScanEnabled ? "active-toggle" : "secondary"}">${autoScanEnabled ? "Auto-Scan: On" : "Auto-Scan: Off"}</button>
      </div>
      <div class="filter-toggle-row" style="margin-top:8px;">
        <button type="button" id="details-lords-name-btn" class="${lordsFilterOn ? "active-toggle" : "secondary"}" ${lordsParentLocked ? 'title="Managed by Clean Studio Parent Portal"' : ""}>Lord's Name in Vain: ${lordsFilterOn ? "On" : "Off"}${lordsParentLocked ? " (Parent)" : ""}</button>
      </div>
      <div class="status" style="margin-top:4px;">${lordsFilterOn ? "Filters casual exclamations like \"Oh my God\" while keeping worship & religious lyrics." : "Lord's name in vain filter is turned off."}</div>
      ${captureHtml}
      <div class="device-name-box">
        <div class="detail-key" style="margin-bottom:6px;">This Device Name (Shown to Other Devices)</div>
        <div class="device-name-row">
          <input type="text" id="device-name-input" class="modal-input" maxlength="40" value="${escapeHtml(getLocalDeviceName())}" placeholder="${escapeHtml(getDefaultDeviceLabel())}" />
          <button type="button" id="save-device-name-btn" class="secondary">Save</button>
        </div>
      </div>
    </div>
  `;

  const saveDevNameBtn = document.getElementById("save-device-name-btn");
  if (saveDevNameBtn) {
    saveDevNameBtn.onclick = async () => {
      const inp = document.getElementById("device-name-input");
      const saved = saveLocalDeviceName(inp ? inp.value : "");
      if (inp) inp.value = saved;
      if (isPaused && !isUsingRemoteSpeaker() && typeof initSpotifyPlayer === "function") {
        setStatus(`Device renamed to "${saved}" — reconnecting...`);
        isConnectingPlayer = false;
        await initSpotifyPlayer();
      } else {
        setStatus(`Device name saved as "${saved}" (applies next session)`);
      }
    };
  }

  const lyricBtn = document.getElementById("details-lyric-mute-btn");
  if (lyricBtn) lyricBtn.onclick = () => toggleLyricMute();

  const scanBtn = document.getElementById("details-auto-scan-btn");
  if (scanBtn) scanBtn.onclick = () => toggleAutoScan();

  const lordsBtn = document.getElementById("details-lords-name-btn");
  if (lordsBtn) lordsBtn.onclick = () => {
    if (typeof toggleLordsNameFilter === "function") toggleLordsNameFilter();
  };

  const tabBtn = document.getElementById("autoscan-tab-btn");
  if (tabBtn) {
    tabBtn.onclick = () => {
      autoScanPendingConfirmMode = "tab";
      renderDetailsFilterControls();
    };
  }

  const micBtn = document.getElementById("autoscan-mic-btn");
  if (micBtn) {
    micBtn.onclick = () => {
      autoScanPendingConfirmMode = "mic";
      renderDetailsFilterControls();
    };
  }

  const cancelConfirmBtn = document.getElementById("autoscan-cancel-confirm-btn");
  if (cancelConfirmBtn) {
    cancelConfirmBtn.onclick = () => {
      autoScanPendingConfirmMode = "";
      renderDetailsFilterControls();
    };
  }

  const confirmStartBtn = document.getElementById("autoscan-confirm-start-btn");
  if (confirmStartBtn) {
    confirmStartBtn.onclick = () => {
      const chosen = autoScanPendingConfirmMode || "mic";
      startAutoScanCapture(chosen);
    };
  }

  const stopBtn = document.getElementById("autoscan-stop-btn");
  if (stopBtn) stopBtn.onclick = () => stopAutoScanCapture(false);
}

// --- Modals: Song Details, Create / Rename / Delete Playlist ---
function openSongDetails(track) {
  const bodyEl = document.getElementById("details-body");

  if (!track) {
    bodyEl.innerHTML = `
      <div id="details-filter-controls" style="margin-bottom:12px;"></div>
      <div class="status">Play a song to view track details, add to a playlist, or fine-tune exact mute timestamps.</div>
    `;
    renderDetailsFilterControls();
    document.getElementById("details-modal").style.display = "flex";
    if (typeof pushModalHistoryState === "function") pushModalHistoryState("details-modal");
    return;
  }

  const full = trackLookupByUri.get(track.uri) || track;
  const isEp = isEpisodeUri(full.uri) || isRssEpisodeUri(full.uri);
  const artists = (full.artists || []).map((a) => a.name).join(", ") || "—";
  const albumName = full.album?.name || "—";
  const releaseDate = full.album?.release_date || "—";
  const duration = formatDuration(full.duration_ms);
  const explicitLabel = full.explicit === true ? "Explicit" : "Clean";
  const uriLabel = full.uri || "—";

  const rows = [
    [isEp ? "Episode Title" : "Song Title", full.name || "Untitled"],
    [isEp ? "Show" : "Artist(s)", artists],
    [isEp ? "Podcast" : "Album", albumName],
    ["Release Date", releaseDate],
    ["Duration", duration],
    ...(isRssEpisodeUri(full.uri) ? [["Speed", `${podcastPlaybackRate}x`]] : []),
    ["Content Rating", explicitLabel],
    ["URI", uriLabel],
  ];

  const addActionHtml = !isEp && full.uri
    ? `<div style="margin-bottom:12px;">
         <button type="button" id="details-add-to-playlist-btn" style="width:100%;">+ Add to Playlist</button>
       </div>
       <div id="details-filter-controls" style="margin-bottom:12px;"></div>
       <div id="details-mute-cues" style="margin-bottom:12px;"></div>`
    : `<div id="details-filter-controls" style="margin-bottom:12px;"></div>`;

  bodyEl.innerHTML = addActionHtml + rows
    .map(
      ([k, v]) => `
        <div class="detail-row">
          <div class="detail-key">${escapeHtml(k)}</div>
          <div class="detail-val">${escapeHtml(v)}</div>
        </div>`
    )
    .join("");

  const addBtn = document.getElementById("details-add-to-playlist-btn");
  if (addBtn) {
    addBtn.onclick = () => {
      closeDetailsModal(true);
      openAddToPlaylistModal(full);
    };
  }

  renderDetailsFilterControls();
  if (!isEp && full.uri) {
    renderDetailsMuteCues(full);
  }

  document.getElementById("details-modal").style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("details-modal");
}

function closeDetailsModal(fromPopstate = false) {
  document.getElementById("details-modal").style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("details-modal", fromPopstate === true);
}

function openCreatePlaylistModal() {
  clearError();
  const input = document.getElementById("create-playlist-input");
  input.value = "";
  document.getElementById("create-playlist-modal").style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("create-playlist-modal");
  setTimeout(() => input.focus(), 40);
}

function closeCreatePlaylistModal(fromPopstate = false) {
  document.getElementById("create-playlist-modal").style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("create-playlist-modal", fromPopstate === true);
}

async function confirmCreatePlaylist(e) {
  if (e) e.preventDefault();
  clearError();
  const input = document.getElementById("create-playlist-input");
  const name = (input.value || "").trim();
  if (!name) {
    showError("Playlist name cannot be blank.");
    return;
  }

  const createBtn = document.getElementById("confirm-create-playlist-btn");
  createBtn.disabled = true;
  createBtn.textContent = "Creating...";

  try {
    const payload = JSON.stringify({
      name,
      public: false,
      description: "Created in Clean Music",
    });

    // Spotify's 2026 Web API uses POST /me/playlists (legacy /users/{id}/playlists was removed)
    try {
      await spotifyFetch("/me/playlists", {
        method: "POST",
        body: payload,
      });
    } catch (primaryErr) {
      if (!currentUserId) {
        const profile = await spotifyFetch("/me").catch(() => null);
        currentUserId = profile && profile.id;
      }
      if (!currentUserId) throw primaryErr;
      await spotifyFetch(`/users/${encodeURIComponent(currentUserId)}/playlists`, {
        method: "POST",
        body: payload,
      });
    }

    cachedPlaylists = [];
    closeCreatePlaylistModal();
    setStatus(`Created playlist "${name}"`);
    await loadPlaylists();
  } catch (err) {
    closeCreatePlaylistModal();
    showError("Could not create playlist: " + err.message);
  } finally {
    createBtn.disabled = false;
    createBtn.textContent = "Create Playlist";
  }
}

function openRenamePlaylistModal(playlistId, playlistName) {
  clearError();
  if (!playlistId) return;
  pendingRenamePlaylist = { id: playlistId, name: playlistName || "" };
  document.getElementById("rename-playlist-msg").innerHTML =
    `Rename <strong>${escapeHtml(playlistName || "playlist")}</strong>:`;
  const input = document.getElementById("rename-playlist-input");
  input.value = playlistName || "";
  document.getElementById("rename-playlist-modal").style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("rename-playlist-modal");
  setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
}

function closeRenamePlaylistModal(fromPopstate = false) {
  pendingRenamePlaylist = null;
  document.getElementById("rename-playlist-modal").style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("rename-playlist-modal", fromPopstate === true);
}

async function confirmRenamePlaylist(e) {
  if (e) e.preventDefault();
  if (!pendingRenamePlaylist) return;

  const input = document.getElementById("rename-playlist-input");
  const newName = (input.value || "").trim();
  if (!newName) {
    showError("Playlist name cannot be blank.");
    return;
  }

  const { id, name: oldName } = pendingRenamePlaylist;
  const saveBtn = document.getElementById("confirm-rename-playlist-btn");
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  try {
    await spotifyFetch(`/playlists/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify({ name: newName }),
    });

    cachedPlaylists = cachedPlaylists.map((pl) =>
      pl.id === id ? { ...pl, name: newName } : pl
    );
    saveCachedPlaylistsToStorage(cachedPlaylists);

    if (currentPlaylistId === id) {
      currentPlaylistName = newName;
      document.getElementById("section-title").textContent = newName;
    }

    closeRenamePlaylistModal();
    setStatus(`Renamed "${oldName}" to "${newName}"`);

    if (currentPlaylistId === id) {
      await loadPlaylistTracks(currentPlaylistId, currentPlaylistName, currentPlaylistUri);
    } else {
      await loadPlaylists();
    }
  } catch (err) {
    closeRenamePlaylistModal();
    showError(`Could not rename playlist: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save Name";
  }
}

function openDeletePlaylistModal(playlistId, playlistName, playlistUri = null) {
  clearError();
  if (!playlistId) return;
  const matched = cachedPlaylists.find((pl) => pl.id === playlistId);
  pendingDeletePlaylist = {
    id: playlistId,
    name: playlistName || "this playlist",
    uri: playlistUri || matched?.uri || `spotify:playlist:${playlistId}`,
  };
  const msgEl = document.getElementById("delete-playlist-msg");
  msgEl.innerHTML = `Are you sure you want to delete <strong>${escapeHtml(pendingDeletePlaylist.name)}</strong>? This will remove it from your Spotify library.`;
  document.getElementById("delete-playlist-modal").style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("delete-playlist-modal");
}

function closeDeletePlaylistModal(fromPopstate = false) {
  pendingDeletePlaylist = null;
  document.getElementById("delete-playlist-modal").style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("delete-playlist-modal", fromPopstate === true);
}

async function confirmDeletePlaylist() {
  if (!pendingDeletePlaylist) return;
  const { id, name, uri } = pendingDeletePlaylist;
  const confirmBtn = document.getElementById("confirm-delete-playlist-btn");
  confirmBtn.disabled = true;
  confirmBtn.textContent = "Deleting...";

  try {
    if (uri) {
      try {
        await spotifyFetch(`/me/library?uris=${encodeURIComponent(uri)}`, {
          method: "DELETE",
        });
      } catch (primaryErr) {
        await spotifyFetch(`/playlists/${encodeURIComponent(id)}/followers`, {
          method: "DELETE",
        });
      }
    } else {
      await spotifyFetch(`/playlists/${encodeURIComponent(id)}/followers`, {
        method: "DELETE",
      });
    }
    cachedPlaylists = cachedPlaylists.filter((pl) => pl.id !== id);
    saveCachedPlaylistsToStorage(cachedPlaylists);
    closeDeletePlaylistModal();
    setStatus(`Deleted playlist "${name}"`);
    await loadPlaylists();
  } catch (err) {
    closeDeletePlaylistModal();
    showError(`Could not delete "${name}": ${err.message}`);
  } finally {
    confirmBtn.disabled = false;
    confirmBtn.textContent = "Delete Playlist";
  }
}

// --- Playback Toggles ---
function updateShuffleButton() {
  const btn = document.getElementById("shuffle-btn");
  btn.textContent = shuffleEnabled ? "Shuffle: On" : "Shuffle: Off";
  btn.className = shuffleEnabled ? "active-toggle" : "secondary";
}

function updateRepeatButton() {
  const btn = document.getElementById("repeat-btn");
  if (repeatMode === "track") {
    btn.textContent = "Repeat: Song";
    btn.className = "active-toggle";
  } else if (repeatMode === "context") {
    btn.textContent = "Repeat: All";
    btn.className = "active-toggle";
  } else {
    btn.textContent = "Repeat: Off";
    btn.className = "secondary";
  }
}

function updateAutoExtendButton() {
  const btn = document.getElementById("auto-extend-btn");
  btn.textContent = autoExtendEnabled ? "Auto-Mix: On" : "Auto-Mix: Off";
  btn.className = autoExtendEnabled ? "active-toggle" : "secondary";
}

function updateMuteButton() {
  const btn = document.getElementById("mute-btn");
  if (!btn) return;
  btn.setAttribute("aria-label", isMuted ? "Unmute" : "Mute");
  btn.className = isMuted ? "active-toggle transport-mute" : "secondary transport-mute";
  if (isMuted) {
    btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="M16.5 12 20 8.5 18.6 7.1 15.1 10.6 11.6 7.1 10.2 8.5 13.7 12l-3.5 3.5 1.4 1.4 3.5-3.5 3.5 3.5 1.4-1.4L16.5 12zM4 9v6h4l5 5V4L8 9H4z"/></svg>`;
  } else {
    btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="M4 9v6h4l5 5V4L8 9H4zm12.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>`;
  }
}

async function toggleMute() {
  if (currentRssEpisodeObj && rssAudio) {
    isMuted = !isMuted;
    rssAudio.muted = isMuted;
    updateMuteButton();
    return;
  }
  if (!player && !isUsingRemoteSpeaker()) return;
  try {
    if (!isMuted) {
      // Fetch live speaker volume before muting so physical/voice volume changes are preserved on unmute
      await captureCurrentUserVolume(true);
    }
    isMuted = !isMuted;
    lyricAutoMutedActive = false;
    await setSpotifyPlaybackVolume(isMuted ? 0 : getRestoreVolumeFraction());
    updateMuteButton();
  } catch (err) {
    showError("Could not change volume: " + err.message);
  }
}

async function togglePlayPause() {
  const pauseReason = typeof getStudioPlaybackBlockReason === "function" ? getStudioPlaybackBlockReason() : "";
  if (pauseReason && (isPaused || (currentRssEpisodeObj && rssAudio && rssAudio.paused))) {
    showError(pauseReason);
    return;
  }
  if (currentRssEpisodeObj && rssAudio) {
    if (rssAudio.paused) {
      userRequestedPause = false;
      applyRssAudioSpeed();
      await rssAudio.play();
    } else {
      userRequestedPause = true;
      rssAudio.pause();
    }
    return;
  }

  // Control remote Spotify Connect speaker when casting
  if (isUsingRemoteSpeaker()) {
    const activeDev = getActiveTargetDeviceId();
    const nextPaused = !isPaused;
    userRequestedPause = nextPaused;
    if (!nextPaused) hasStartedMusicPlayback = true;
    try {
      await spotifyFetch(
        `/me/player/${nextPaused ? "pause" : "play"}?device_id=${encodeURIComponent(activeDev)}`,
        { method: "PUT" }
      );
      isPaused = nextPaused;
      setPlayPauseButtonState(isPaused);
      syncLyricClock(currentPositionMs, !isPaused);
      lastRemotePollMs = 0;
    } catch (err) {
      showError("Could not toggle playback on cast speaker: " + err.message);
    }
    return;
  }

  if (player) {
    // When resuming locally from paused, check whether another device is actively using the account first
    if (isPaused) {
      const decision = await confirmPlaybackTakeoverIfNeeded();
      if (decision !== "proceed") return;
    }
    // Track whether the user intentionally paused so the Auto-Mix watchdog never overrides a manual pause
    userRequestedPause = !isPaused;
    if (!userRequestedPause) {
      hasStartedMusicPlayback = true;
    }
    player.togglePlay();
  }
}

// --- Multi-Device Playback Protection (In-Use Banner, Pre-Takeover Prompt & Handoff Notice) ---
function hideOtherDeviceBanner() {
  const el = document.getElementById("other-device-banner");
  if (el) el.style.display = "none";
}

function renderOtherDeviceBanner(info) {
  const banner = document.getElementById("other-device-banner");
  const textEl = document.getElementById("other-device-banner-text");
  if (!banner || !textEl) return;
  if (!info || !info.deviceId || dismissedOtherDeviceId === info.deviceId) {
    banner.style.display = "none";
    return;
  }
  const trackBit = info.trackName
    ? ` — <strong>${escapeHtml(info.trackName)}</strong>${info.artistName ? ` by ${escapeHtml(info.artistName)}` : ""}`
    : "";
  textEl.innerHTML = `<strong>Account in use:</strong> ${escapeHtml(info.deviceName)} is currently playing${trackBit}.`;
  banner.style.display = "flex";
}

function attachToOtherDevice(info) {
  if (!info || !info.deviceId) return;
  targetPlaybackDeviceId = info.deviceId;
  activeCastDeviceName = info.deviceName || "Other Device";
  if (typeof info.volumePercent === "number" && info.volumePercent > 0) {
    activeCastDeviceVolume = info.volumePercent;
    preAutoMuteVolume = info.volumePercent / 100;
  }
  wasLocallyPlayingOnThisDevice = false;
  lastRemotePollMs = 0;
  hideOtherDeviceBanner();
  updateCastButtonState();
  setStatus(`Controlling ${activeCastDeviceName}`);
}

async function fetchActiveOtherDeviceState() {
  if (!accessToken || !navigator.onLine) return null;
  const activeDev = getActiveTargetDeviceId();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let st = null;
    try {
      const token = await getValidToken();
      if (!token) return null;
      const res = await fetch("https://api.spotify.com/v1/me/player", {
        headers: { Authorization: "Bearer " + token },
        signal: controller.signal,
      });
      if (res.status === 204 || !res.ok) return null;
      st = await res.json();
    } finally {
      clearTimeout(timer);
    }
    if (!st || !st.is_playing || !st.device || !st.device.id) return null;
    if (st.device.id === deviceId || st.device.id === activeDev) return null;
    const item = st.item || null;
    return {
      deviceId: st.device.id,
      deviceName: st.device.name || "Another Device",
      deviceType: st.device.type || "",
      volumePercent: typeof st.device.volume_percent === "number" ? st.device.volume_percent : null,
      trackName: item && item.name ? item.name : "",
      artistName: item && Array.isArray(item.artists) ? item.artists.map((a) => a.name).join(", ") : "",
    };
  } catch (e) {
    return null;
  }
}

async function checkOtherDevicePlayback(force = false) {
  if (!accessToken || !navigator.onLine) return;
  // Skip idle check while this device is actively playing or already controlling a remote device
  if (!force && (!isPaused || isUsingRemoteSpeaker())) {
    hideOtherDeviceBanner();
    return;
  }
  const info = await fetchActiveOtherDeviceState();
  lastOtherDeviceState = info;
  if (info) {
    if (dismissedOtherDeviceId && dismissedOtherDeviceId !== info.deviceId) {
      dismissedOtherDeviceId = null;
    }
    renderOtherDeviceBanner(info);
  } else {
    hideOtherDeviceBanner();
  }
}

function startOtherDeviceIdleMonitor() {
  if (otherDevicePollInterval) clearInterval(otherDevicePollInterval);
  otherDevicePollInterval = setInterval(() => {
    if (document.visibilityState === "visible" && isPaused && !isUsingRemoteSpeaker() && !currentRssEpisodeObj) {
      checkOtherDevicePlayback(false);
    }
  }, 20000);
}

function openTakeoverModal(info) {
  const modal = document.getElementById("takeover-modal");
  const msgEl = document.getElementById("takeover-msg");
  if (!modal || !msgEl) return Promise.resolve("proceed");
  const trackLine = info.trackName
    ? ` playing <strong>${escapeHtml(info.trackName)}</strong>${info.artistName ? ` by ${escapeHtml(info.artistName)}` : ""}`
    : "";
  msgEl.innerHTML =
    `<strong>${escapeHtml(info.deviceName)}</strong> is currently active on this Spotify account${trackLine}.<br><br>` +
    `Playing on <strong>${escapeHtml(getLocalDeviceName())}</strong> will stop playback on that device.`;
  modal.style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("takeover-modal");
  return new Promise((resolve) => {
    pendingTakeoverResolver = resolve;
  });
}

function closeTakeoverModal(fromPopstate = false, decision = "cancel") {
  const modal = document.getElementById("takeover-modal");
  if (modal) modal.style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("takeover-modal", fromPopstate === true);
  if (pendingTakeoverResolver) {
    const fn = pendingTakeoverResolver;
    pendingTakeoverResolver = null;
    fn(decision);
  }
}

async function confirmPlaybackTakeoverIfNeeded(opts = {}) {
  if (opts && opts.skipTakeoverCheck) return "proceed";
  // Already actively playing on this device or already controlling the chosen remote speaker
  if (!isPaused && !isUsingRemoteSpeaker()) return "proceed";
  if (isUsingRemoteSpeaker()) return "proceed";

  const info = await fetchActiveOtherDeviceState();
  lastOtherDeviceState = info;
  if (!info) {
    hideOtherDeviceBanner();
    return "proceed";
  }

  // Avoid prompting twice in a row within 30s if user just chose to take over from the same device
  if (recentTakeoverApprovedDeviceId === info.deviceId && Date.now() - recentTakeoverApprovedAtMs < 30000) {
    hideOtherDeviceBanner();
    return "proceed";
  }

  const decision = await openTakeoverModal(info);
  if (decision === "proceed") {
    recentTakeoverApprovedDeviceId = info.deviceId;
    recentTakeoverApprovedAtMs = Date.now();
    hideOtherDeviceBanner();
    return "proceed";
  }
  if (decision === "control-other") {
    attachToOtherDevice(info);
    return "control-other";
  }
  renderOtherDeviceBanner(info);
  return "cancel";
}

async function syncShuffleState(state) {
  const activeDev = getActiveTargetDeviceId();
  const query = activeDev ? `?state=${state}&device_id=${encodeURIComponent(activeDev)}` : `?state=${state}`;
  await spotifyFetch(`/me/player/shuffle${query}`, {
    method: "PUT",
  });
}

async function toggleShuffle() {
  clearError();
  const nextState = !shuffleEnabled;
  shuffleEnabled = nextState;
  updateShuffleButton();

  // When Clean Music manages the URI queue, shuffle remaining upcoming tracks locally so Up Next stays 100% accurate
  if (managedUriPlayback && activeQueueTracks.length > 2) {
    const idx = resolveQueueIndex(activeQueueTracks, currentPlayingTrack, activeQueueIndex);
    if (nextState && idx >= 0 && idx + 2 < activeQueueTracks.length) {
      const before = activeQueueTracks.slice(0, idx + 1);
      const rest = activeQueueTracks.slice(idx + 1);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      activeQueueTracks = [...before, ...rest];
      renderNextThreeSongs(null);
      setStatus("Shuffled upcoming queue");
    }
    return;
  }

  if (!getActiveTargetDeviceId()) return;
  try {
    await syncShuffleState(nextState);
  } catch (err) {
    showError("Could not update shuffle: " + err.message);
  }
}

async function toggleRepeatMode() {
  clearError();
  const order = ["off", "context", "track"];
  const nextMode = order[(order.indexOf(repeatMode) + 1) % order.length];
  repeatMode = nextMode;
  updateRepeatButton();
  renderNextThreeSongs(null);

  const activeDev = getActiveTargetDeviceId();
  if (!activeDev) return;
  try {
    await spotifyFetch(`/me/player/repeat?state=${nextMode}&device_id=${encodeURIComponent(activeDev)}`, {
      method: "PUT",
    });
  } catch (err) {
    showError("Could not update repeat mode: " + err.message);
  }
}

function toggleAutoExtend() {
  autoExtendEnabled = !autoExtendEnabled;
  updateAutoExtendButton();
  renderNextThreeSongs(null);
  if (autoExtendEnabled) {
    setStatus("Auto-Mix enabled: continuous clean playback active");
    ensureUpcomingQueueStocked("toggle-on", true);
  } else {
    setStatus("Auto-Mix paused");
  }
}

// --- Paginated Playlists & Explicit-Filtered Track Loading ---
async function fetchUserPlaylists() {
  const all = [];
  let nextUrl = "/me/playlists?limit=50";
  let pages = 0;

  while (nextUrl && pages < 10) {
    const data = await spotifyFetch(nextUrl);
    const items = ((data && data.items) || []).filter((pl) => pl && pl.id && pl.name);
    all.push(...items);
    nextUrl = data && data.next ? data.next : null;
    pages += 1;
  }

  cachedPlaylists = all;
  saveCachedPlaylistsToStorage(cachedPlaylists);
  return cachedPlaylists;
}

function renderPlaylistItems(playlists, container) {
  container.innerHTML = "";
  playlists.forEach((pl) => {
    const trackObj = pl.items || pl.tracks;
    const trackCount = (trackObj && typeof trackObj.total === "number")
      ? `${trackObj.total} tracks`
      : "Playlist";

    const div = document.createElement("div");
    div.className = "list-item";
    div.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(pl.name)}</div>
        <div class="item-sub">${trackCount}</div>
      </div>
      <div class="item-actions">
        <button class="secondary open-btn">Open</button>
      </div>
    `;
    div.querySelector(".item-main").onclick = () => loadPlaylistTracks(pl.id, pl.name, pl.uri);
    div.querySelector(".open-btn").onclick = () => loadPlaylistTracks(pl.id, pl.name, pl.uri);
    container.appendChild(div);
  });
}

async function loadPlaylists(skipNavSave = false) {
  clearError();
  currentPlaylistId = null;
  currentPlaylistName = "";
  currentPlaylistUri = null;
  currentPlaylistTracks = [];
  currentPlaylistFilteredCount = 0;
  if (skipNavSave !== true) {
    saveNavState({ tab: "playlists", playlistId: null, playlistName: "", playlistUri: null });
  }
  document.getElementById("section-title").textContent = "Your Playlists";
  document.getElementById("back-btn").style.display = "none";
  document.getElementById("refresh-btn").style.display = "inline-block";
  document.getElementById("new-playlist-btn").style.display = "inline-block";
  const container = document.getElementById("list-container");
  container.innerHTML = "<div class='status'>Loading playlists...</div>";

  if (!navigator.onLine && cachedPlaylists.length > 0) {
    document.getElementById("section-title").textContent = "Playlists (Offline Cache)";
    renderPlaylistItems(cachedPlaylists, container);
    return;
  }

  try {
    const profile = await spotifyFetch("/me");
    if (profile && profile.id) {
      currentUserId = profile.id;
    }
    if (profile && profile.email) {
      document.getElementById("section-title").textContent = `Playlists (${profile.email})`;
    }

    const playlists = await fetchUserPlaylists();
    if (playlists.length === 0) {
      container.innerHTML = `
        <div class="status" style="line-height:1.5;">
          No playlists found on <strong>${escapeHtml(profile?.email || "this account")}</strong>.<br/>
          Tap <strong>+ New</strong> or create one in Spotify, then tap <strong>Refresh</strong>.
        </div>`;
      return;
    }

    renderPlaylistItems(playlists, container);
  } catch (err) {
    if (cachedPlaylists.length > 0) {
      document.getElementById("section-title").textContent = "Playlists (Cached)";
      renderPlaylistItems(cachedPlaylists, container);
    } else {
      container.innerHTML = "";
    }
    showError("Could not load playlists: " + err.message);
  }
}

// Fetch all pages of a playlist and filter out explicit / blocked-title tracks
async function loadPlaylistTracks(playlistId, playlistName, playlistUri) {
  clearError();
  currentPlaylistId = playlistId;
  currentPlaylistName = playlistName;
  currentPlaylistUri = playlistUri;
  currentPlaylistTracks = [];
  currentPlaylistFilteredCount = 0;
  saveNavState({ tab: "playlists", playlistId, playlistName, playlistUri });
  if (typeof pushViewHistoryState === "function") {
    pushViewHistoryState({
      tab: "playlists",
      level: "playlist",
      playlistId,
      playlistName,
      playlistUri,
    });
  }
  document.getElementById("section-title").textContent = playlistName;
  document.getElementById("back-btn").style.display = "inline-block";
  document.getElementById("refresh-btn").style.display = "none";
  document.getElementById("new-playlist-btn").style.display = "none";
  const container = document.getElementById("list-container");
  container.innerHTML = "<div class='status'>Loading clean tracks...</div>";

  try {
    const allEntries = [];
    let nextUrl = `/playlists/${encodeURIComponent(playlistId)}/items?limit=100`;
    let usedFallbackEndpoint = false;
    let pages = 0;

    while (nextUrl && pages < 10) {
      let data;
      try {
        data = await spotifyFetch(nextUrl);
      } catch (primaryErr) {
        if (pages === 0 && !usedFallbackEndpoint) {
          usedFallbackEndpoint = true;
          data = await spotifyFetch(`/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`);
        } else {
          throw primaryErr;
        }
      }
      const items = (data && data.items) || [];
      allEntries.push(...items);
      nextUrl = data && data.next ? data.next : null;
      pages += 1;
    }

    const rawTracks = allEntries
      .map((entry) => entry.item || entry.track)
      .filter((track) => track && track.uri);

    const playableTracks = rawTracks.filter(isCleanTrack);
    const hiddenCount = rawTracks.length - playableTracks.length;

    currentPlaylistTracks = playableTracks;
    currentPlaylistFilteredCount = hiddenCount;
    indexTracks(playableTracks);

    container.innerHTML = "";

    const actionWrap = document.createElement("div");
    actionWrap.className = "playlist-actions";

    const playBtn = document.createElement("button");
    playBtn.className = "playlist-play-primary";
    playBtn.textContent = shuffleEnabled ? "Shuffle Play" : "Play Playlist";
    playBtn.onclick = () => playPlaylistCollection(playlistUri, playableTracks, 0, shuffleEnabled);

    const secondaryRow = document.createElement("div");
    secondaryRow.className = "playlist-secondary-actions";

    const shufflePlayBtn = document.createElement("button");
    shufflePlayBtn.className = "secondary";
    shufflePlayBtn.textContent = "Shuffle";
    shufflePlayBtn.title = "Shuffle Now";
    shufflePlayBtn.onclick = () => playPlaylistCollection(playlistUri, playableTracks, 0, true);

    const dlListBtn = document.createElement("button");
    dlListBtn.className = "secondary";
    dlListBtn.textContent = "Download";
    dlListBtn.title = "Download List";
    dlListBtn.onclick = () => downloadPlaylistManifest(playlistName, playableTracks);

    const renPlBtn = document.createElement("button");
    renPlBtn.className = "secondary";
    renPlBtn.textContent = "Rename";
    renPlBtn.title = "Rename Playlist";
    renPlBtn.onclick = () => openRenamePlaylistModal(playlistId, playlistName);

    const delPlBtn = document.createElement("button");
    delPlBtn.className = "danger playlist-delete-btn";
    delPlBtn.textContent = "Delete";
    delPlBtn.title = "Delete Playlist";
    delPlBtn.onclick = () => openDeletePlaylistModal(playlistId, playlistName, playlistUri);

    secondaryRow.appendChild(shufflePlayBtn);
    secondaryRow.appendChild(dlListBtn);
    secondaryRow.appendChild(renPlBtn);
    secondaryRow.appendChild(delPlBtn);

    actionWrap.appendChild(playBtn);
    actionWrap.appendChild(secondaryRow);
    container.appendChild(actionWrap);

    if (hiddenCount > 0) {
      const note = document.createElement("div");
      note.className = "status";
      note.style.marginBottom = "8px";
      note.textContent = `Showing ${playableTracks.length} clean track${playableTracks.length === 1 ? "" : "s"} (${hiddenCount} explicit/filtered hidden)`;
      container.appendChild(note);
    }

    if (playableTracks.length === 0) {
      const emptyMsg = document.createElement("div");
      emptyMsg.className = "status";
      emptyMsg.textContent = hiddenCount > 0
        ? "All tracks in this playlist were hidden by Clean Music's explicit filter."
        : "This playlist has no tracks yet. Search for songs to add some!";
      container.appendChild(emptyMsg);
      return;
    }

    playableTracks.forEach((track, index) => {
      const artists = (track.artists || []).map((a) => a.name).join(", ");
      const primaryArtist = (track.artists && track.artists[0] && track.artists[0].name) || "";
      const div = document.createElement("div");
      div.className = "list-item";
      div.innerHTML = `
        <div class="item-main">
          <div class="item-title">${escapeHtml(track.name || "Untitled Track")}</div>
          <div class="item-sub">${escapeHtml(artists)}</div>
        </div>
        <div class="item-actions">
          <button class="secondary radio-btn">Radio</button>
          <button class="danger icon-remove-btn" aria-label="Remove from playlist" title="Remove from playlist">
            <svg class="icon-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      `;
      div.querySelector(".item-main").onclick = () =>
        playPlaylistCollection(playlistUri, playableTracks, index, shuffleEnabled);
      div.querySelector(".radio-btn").onclick = (e) => {
        e.stopPropagation();
        openRadioFromSong(track, primaryArtist);
      };
      div.querySelector(".danger").onclick = (e) => {
        e.stopPropagation();
        removeTrackFromPlaylist(playlistId, track.uri, track.name || "this song");
      };
      container.appendChild(div);
    });
  } catch (err) {
    container.innerHTML = "";
    showError("Could not load tracks: " + err.message);
  }
}

async function openAddToPlaylistModal(track) {
  clearError();
  document.getElementById("modal-song-label").textContent = `Add "${track.name || "Song"}"`;
  const listEl = document.getElementById("modal-playlist-list");
  listEl.innerHTML = "<div class='status'>Loading playlists...</div>";
  document.getElementById("playlist-modal").style.display = "flex";
  if (typeof pushModalHistoryState === "function") pushModalHistoryState("playlist-modal");

  try {
    const playlists = cachedPlaylists.length > 0 ? cachedPlaylists : await fetchUserPlaylists();
    const editablePlaylists = currentUserId
      ? playlists.filter((pl) => pl.collaborative || (pl.owner && pl.owner.id === currentUserId))
      : playlists;

    listEl.innerHTML = "";
    if (editablePlaylists.length === 0) {
      listEl.innerHTML = "<div class='status'>No editable playlists owned by this account were found.</div>";
      return;
    }
    editablePlaylists.forEach((pl) => {
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `
        <div class="item-main">
          <div class="item-title">${escapeHtml(pl.name)}</div>
        </div>
        <button class="secondary">Add</button>
      `;
      row.onclick = () => addTrackToPlaylist(pl.id, pl.name, track.uri);
      listEl.appendChild(row);
    });
  } catch (err) {
    listEl.innerHTML = "";
    closePlaylistModal();
    showError("Could not load playlists: " + err.message);
  }
}

function closePlaylistModal(fromPopstate = false) {
  document.getElementById("playlist-modal").style.display = "none";
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("playlist-modal", fromPopstate === true);
}

async function addTrackToPlaylist(playlistId, playlistName, trackUri) {
  closePlaylistModal();
  clearError();
  try {
    try {
      await spotifyFetch(`/playlists/${encodeURIComponent(playlistId)}/items`, {
        method: "POST",
        body: JSON.stringify({ uris: [trackUri] }),
      });
    } catch (primaryErr) {
      await spotifyFetch(`/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        method: "POST",
        body: JSON.stringify({ uris: [trackUri] }),
      });
    }
    setStatus(`Added song to "${playlistName}"`);
    if (currentPlaylistId === playlistId) {
      await loadPlaylistTracks(currentPlaylistId, currentPlaylistName, currentPlaylistUri);
    }
  } catch (err) {
    showError("Could not add song to playlist: " + err.message);
  }
}

async function removeTrackFromPlaylist(playlistId, trackUri, trackTitle) {
  clearError();
  try {
    try {
      await spotifyFetch(`/playlists/${encodeURIComponent(playlistId)}/items`, {
        method: "DELETE",
        body: JSON.stringify({
          items: [{ uri: trackUri }],
        }),
      });
    } catch (primaryErr) {
      await spotifyFetch(`/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        method: "DELETE",
        body: JSON.stringify({
          tracks: [{ uri: trackUri }],
        }),
      });
    }
    setStatus(`Removed "${trackTitle}" from playlist`);
    await loadPlaylistTracks(currentPlaylistId, currentPlaylistName, currentPlaylistUri);
  } catch (err) {
    showError("Could not remove song from playlist: " + err.message);
  }
}

async function playPlaylistCollection(playlistUri, tracks, startIndex, useShuffle) {
  clearError();
  await stopRssPlaybackIfActive();
  const activeDev = getActiveTargetDeviceId();
  if (!activeDev) {
    showError("Audio player is not ready yet. Check the status line above or tap Retry Audio.");
    return;
  }
  const safeList = (tracks || []).filter(isCleanTrack);
  if (!safeList.length) {
    showError("No clean tracks available to play in this playlist.");
    return;
  }

  const takeoverDecision = await confirmPlaybackTakeoverIfNeeded();
  if (takeoverDecision !== "proceed") return;

  try {
    userRequestedPause = false;
    hasStartedMusicPlayback = true;
    managedUriPlayback = true;
    playingQueueSourceType = "playlist";
    playingFromPlaylistContext = true;
    hasTriggeredEndOfPlaylistRadio = false;
    shuffleEnabled = Boolean(useShuffle);
    updateShuffleButton();

    // Keep Spotify's native shuffle OFF when Clean Music supplies the ordered/shuffled URI list so Up Next stays 100% synced
    try {
      await syncShuffleState(false);
    } catch (shuffleErr) {}

    let orderedTracks;
    let startIdx = 0;

    if (useShuffle && safeList.length > 1) {
      orderedTracks = safeList.slice();
      for (let i = orderedTracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [orderedTracks[i], orderedTracks[j]] = [orderedTracks[j], orderedTracks[i]];
      }
      startIdx = 0;
    } else {
      orderedTracks = safeList.slice();
      startIdx = Math.min(Math.max(0, startIndex || 0), orderedTracks.length - 1);
    }

    activeQueueTracks = orderedTracks;
    activeQueueIndex = startIdx;
    indexTracks(orderedTracks);

    const windowSlice = orderedTracks.slice(startIdx, startIdx + 100);
    spotifyEnqueuedIndex = startIdx + windowSlice.length;

    if (orderedTracks[startIdx]) {
      currentPlayingTrack = orderedTracks[startIdx];
      if (orderedTracks[startIdx].uri) sessionPlayedUris.add(orderedTracks[startIdx].uri);
      recordRecentlyPlayed(orderedTracks[startIdx]);
    }

    renderNextThreeSongs({ track_window: { current_track: orderedTracks[startIdx] } });

    await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(activeDev)}`, {
      method: "PUT",
      body: JSON.stringify({
        uris: windowSlice.map((t) => t.uri),
        offset: { position: 0 },
      }),
    });

    if (currentPlaylistId && currentPlaylistName && typeof recordRecentPlaySet === "function") {
      recordRecentPlaySet({
        id: "playlist:" + currentPlaylistId,
        kind: "playlist",
        title: currentPlaylistName,
        subtitle: `Playlist • ${orderedTracks.length} track${orderedTracks.length === 1 ? "" : "s"}`,
        playlistId: currentPlaylistId,
        playlistUri: playlistUri || currentPlaylistUri || "",
        playlistName: currentPlaylistName,
      });
    }

    // Build dominant genre profile for this playlist (resets session taste if user switched genres), then top up if near end
    syncSessionTasteFromPlaylist(orderedTracks).then(() => {
      renderNextThreeSongs(null);
      ensureUpcomingQueueStocked("playlist-start", true);
    });
  } catch (err) {
    showError("Playback failed: " + err.message);
  }
}

// --- Search & Curated Clean Radio ---
// Start playing the tapped search song immediately, detect/reset genre if shifted, and queue same-genre songs
async function playSearchedSongAsStation(track) {
  clearError();
  if (!track || !track.uri) return;
  indexTracks([track]);

  const primaryArtist = (track.artists && track.artists[0] && track.artists[0].name) || "";
  const query = primaryArtist ? `${track.name} ${primaryArtist}` : (track.name || "");
  curatedStationQuery = primaryArtist || query;
  curatedStationTitle = `${track.name || "Selected Song"} Radio`;
  document.getElementById("radio-input").value = query;

  // Start the clicked song right away (zero wait!)
  const started = await playTrackList([track], 0, { sourceType: "search", skipAutoStock: true });
  if (started === false) return;
  curatedStationTracks = [track];
  if (typeof recordRecentPlaySet === "function") {
    recordRecentPlaySet({
      id: "search-song:" + track.uri,
      kind: "search",
      title: track.name || "Selected Song",
      subtitle: primaryArtist ? `${primaryArtist} • From Search` : "From Search",
      track,
      query: primaryArtist || query,
    });
  }

  // Resolve genre & auto-reset session taste if the user switched to a different genre
  const { shifted, profile } = await syncSessionTasteFromTrack(track);
  if (shifted && profile.label) {
    setStatus(`Switched session to ${profile.label} — curating Up Next...`);
  } else {
    setStatus(`Playing "${track.name || "song"}" — curating ${profile.label || "similar"} Up Next...`);
  }
  renderNextThreeSongs(null);
  await ensureUpcomingQueueStocked("search-seed", true);
}

// Prioritize official Clean / Radio Edit tracks when the same song appears in multiple editions
function preferCleanEditsInList(tracks, deduplicateBySong = false) {
  const list = Array.isArray(tracks) ? tracks.slice() : [];
  if (list.length <= 1) return list;

  if (deduplicateBySong) {
    const bySong = new Map();
    list.forEach((tr) => {
      const base = normalizeComparableText(cleanTrackTitleForLyrics(tr.name || ""));
      const artist = normalizeComparableText(tr.artists?.[0]?.name || "");
      const key = `${base}::${artist}`;
      const existing = bySong.get(key);
      if (!existing || (!isOfficialCleanEdit(existing) && isOfficialCleanEdit(tr))) {
        bySong.set(key, tr);
      }
    });
    return Array.from(bySong.values());
  }

  // In Search results, float official Clean / Radio Edits to the top of identical song matches
  return list
    .map((tr, idx) => ({ tr, idx, isEdit: isOfficialCleanEdit(tr) }))
    .sort((a, b) => {
      const keyA = `${normalizeComparableText(cleanTrackTitleForLyrics(a.tr.name || ""))}::${normalizeComparableText(a.tr.artists?.[0]?.name || "")}`;
      const keyB = `${normalizeComparableText(cleanTrackTitleForLyrics(b.tr.name || ""))}::${normalizeComparableText(b.tr.artists?.[0]?.name || "")}`;
      if (keyA === keyB && a.isEdit !== b.isEdit) {
        return a.isEdit ? -1 : 1;
      }
      return a.idx - b.idx;
    })
    .map((x) => x.tr);
}

// --- Smart Genre, Era, Mood & Generic Music Search Engine ---
const SEARCH_FILLER_WORDS = new Set([
  "music", "song", "songs", "track", "tracks", "playlist", "playlists",
  "radio", "station", "mix", "hits", "hit", "best", "top", "good",
  "great", "clean", "vibes", "vibe", "tunes", "genre", "type", "style", "of"
]);

const SEARCH_GENRE_PHRASES = [
  "classic rock", "hard rock", "soft rock", "alt rock", "alternative rock", "indie rock", "punk rock", "prog rock", "southern rock",
  "indie pop", "synth pop", "synth-pop", "electropop", "k-pop", "kpop", "j-pop", "pop rock", "dance pop",
  "hip hop", "hip-hop", "boom bap", "r&b", "rnb", "neo soul", "smooth jazz", "big band", "bossa nova",
  "deep house", "drum and bass", "lo-fi", "lofi", "chillhop", "synthwave", "new wave", "post-punk",
  "singer-songwriter", "singer songwriter", "piano solo", "heavy metal", "classic country", "red dirt",
  "rock", "pop", "country", "jazz", "blues", "classical", "rap", "trap", "soul", "funk", "motown",
  "electronic", "edm", "house", "techno", "trance", "dubstep", "ambient", "chill",
  "indie", "alternative", "punk", "metal", "metalcore", "grunge", "emo", "britpop", "shoegaze",
  "folk", "acoustic", "bluegrass", "americana", "celtic",
  "reggae", "ska", "dancehall", "latin", "reggaeton", "salsa", "bachata", "mariachi", "cumbia",
  "christian", "worship", "gospel", "ccm", "praise",
  "soundtrack", "orchestral", "symphony", "opera", "piano", "guitar", "instrumental",
  "disney", "broadway", "musical", "disco", "swing", "kids", "children", "lullaby", "anime"
];

const SEARCH_GENRE_SUBEXPANSIONS = {
  rock: ["classic rock", "alternative rock", "indie rock"],
  pop: ["dance pop", "synth-pop", "indie pop"],
  country: ["classic country", "americana", "country"],
  jazz: ["smooth jazz", "bossa nova", "jazz"],
  electronic: ["house", "synthwave", "ambient"],
  edm: ["house", "dance", "electronic"],
  indie: ["indie rock", "indie pop", "alternative"],
  alternative: ["alternative rock", "indie rock", "grunge"],
  christian: ["worship", "ccm", "gospel"],
  classical: ["orchestral", "piano", "classical"],
  "hip hop": ["hip-hop", "rap", "r&b"],
  rap: ["hip-hop", "hip hop", "r&b"],
  "r&b": ["soul", "neo soul", "funk"],
  folk: ["acoustic", "americana", "singer-songwriter"],
  acoustic: ["folk", "singer-songwriter", "acoustic"],
  latin: ["salsa", "bachata", "latin"],
  metal: ["hard rock", "metal", "classic rock"],
  punk: ["punk rock", "pop punk", "alternative rock"],
  reggae: ["reggae", "ska", "dub"],
};

const SEARCH_MOOD_MAP = [
  { terms: ["workout", "gym", "running", "run", "cardio", "exercise", "fitness", "pump up"], queries: ['genre:"dance"', 'genre:"pop"', 'genre:"rock"', 'genre:"electronic"'], artistsQuery: 'genre:"dance"' },
  { terms: ["chill", "relax", "relaxing", "calm", "peaceful", "mellow", "unwind", "zen"], queries: ['genre:"chill"', 'genre:"acoustic"', 'genre:"ambient"', 'genre:"indie"'], artistsQuery: 'genre:"acoustic"' },
  { terms: ["study", "focus", "work", "reading", "concentration", "homework", "coding"], queries: ['genre:"ambient"', 'genre:"classical"', 'genre:"piano"', 'genre:"jazz"'], artistsQuery: 'genre:"ambient"' },
  { terms: ["sleep", "bedtime", "nap", "lullaby", "nighttime"], queries: ['genre:"sleep"', 'genre:"ambient"', 'genre:"piano"', 'genre:"classical"'], artistsQuery: 'genre:"ambient"' },
  { terms: ["happy", "upbeat", "feel good", "cheerful", "positive", "joyful", "energetic"], queries: ['genre:"pop"', 'genre:"funk"', 'genre:"disco"', 'genre:"soul"'], artistsQuery: 'genre:"pop"' },
  { terms: ["party", "dance", "club", "celebration"], queries: ['genre:"dance"', 'genre:"disco"', 'genre:"pop"', 'genre:"funk"'], artistsQuery: 'genre:"dance"' },
  { terms: ["road trip", "roadtrip", "driving", "drive", "car", "highway"], queries: ['genre:"classic rock"', 'genre:"pop"', 'genre:"country"', 'genre:"indie rock"'], artistsQuery: 'genre:"classic rock"' },
  { terms: ["summer", "beach", "sunshine", "poolside", "tropical"], queries: ['genre:"pop"', 'genre:"reggae"', 'genre:"indie pop"', 'genre:"funk"'], artistsQuery: 'genre:"reggae"' },
  { terms: ["christmas", "holiday", "xmas", "winter"], queries: ["christmas classics", "holiday hits", "christmas acoustic", "christmas jazz"], artistsQuery: "christmas" },
  { terms: ["wedding", "romantic", "love", "date night", "slow dance"], queries: ['genre:"soul"', 'genre:"r&b"', 'genre:"acoustic"', "romantic classics"], artistsQuery: 'genre:"soul"' },
  { terms: ["dinner", "cooking", "coffee", "cafe", "morning", "brunch", "sunday"], queries: ['genre:"jazz"', 'genre:"bossa nova"', 'genre:"acoustic"', 'genre:"soul"'], artistsQuery: 'genre:"jazz"' },
  { terms: ["oldies", "throwback", "classics", "classic", "retro", "golden"], queries: ['year:1960-1989 genre:"rock"', 'year:1960-1989 genre:"soul"', 'year:1960-1989 genre:"pop"', 'genre:"motown"'], artistsQuery: 'genre:"classic rock"' },
  { terms: ["sad", "melancholy", "heartbreak", "emotional", "cry"], queries: ['genre:"indie"', 'genre:"acoustic"', 'genre:"singer-songwriter"', 'genre:"soul"'], artistsQuery: 'genre:"singer-songwriter"' },
  { terms: ["kids", "family", "children", "disney"], queries: ['genre:"children"', "disney soundtrack", "family favorites", 'genre:"pop"'], artistsQuery: "disney" },
  { terms: ["instrumental", "background", "elevator", "lounge"], queries: ['genre:"ambient"', 'genre:"jazz"', 'genre:"classical"', 'genre:"piano"'], artistsQuery: 'genre:"jazz"' },
];

let currentSearchState = null;

function analyzeSearchQuery(rawQuery) {
  const trimmed = String(rawQuery || "").trim();
  const lower = trimmed.toLowerCase();

  // Detect decade ranges like "80s", "1990s", "2000s", "90's"
  let yearRange = "";
  let remainder = lower;
  const decadeRx = /\b(?:19)?([5-9]0|00|10|20)'?s\b|\b(2000|2010|2020)s\b/i;
  const decMatch = remainder.match(decadeRx);
  if (decMatch) {
    const rawDec = decMatch[0].replace(/[^0-9]/g, "");
    const startYear = rawDec.length === 2
      ? (Number(rawDec) >= 50 ? 1900 + Number(rawDec) : 2000 + Number(rawDec))
      : Number(rawDec);
    if (startYear >= 1950 && startYear <= 2020) {
      const endYear = startYear === 2020 ? 2026 : startYear + 9;
      yearRange = `${startYear}-${endYear}`;
      remainder = remainder.replace(decMatch[0], " ").replace(/\s+/g, " ").trim();
    }
  }

  // Detect longest matching genre phrase
  let matchedGenre = "";
  for (const phrase of SEARCH_GENRE_PHRASES) {
    const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`(?:^|\\s)${esc}(?:$|\\s)`, "i");
    if (rx.test(remainder)) {
      matchedGenre = phrase;
      remainder = remainder.replace(rx, " ").replace(/\s+/g, " ").trim();
      break;
    }
  }

  // Detect mood/activity match
  let matchedMood = null;
  for (const entry of SEARCH_MOOD_MAP) {
    for (const term of entry.terms) {
      const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(`(?:^|\\s)${esc}(?:$|\\s)`, "i");
      if (rx.test(remainder) || (!matchedGenre && rx.test(lower))) {
        matchedMood = entry;
        remainder = remainder.replace(rx, " ").replace(/\s+/g, " ").trim();
        break;
      }
    }
    if (matchedMood) break;
  }

  // Check if leftover words are just generic filler ("music", "songs", "hits", etc.)
  const leftoverTokens = remainder.split(/\s+/).filter((t) => t && !SEARCH_FILLER_WORDS.has(t));
  const isPureBroad = Boolean((matchedGenre || yearRange || matchedMood) && leftoverTokens.length === 0);

  return {
    trimmed,
    lower,
    matchedGenre,
    yearRange,
    matchedMood,
    leftoverTokens,
    isBroad: isPureBroad,
  };
}

function getTrackDedupKey(track) {
  if (!track) return "";
  if (typeof getWordMuteSongKey === "function") {
    const k = getWordMuteSongKey(track);
    if (k) return k;
  }
  const title = String(track.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const artist = String(track.artists?.[0]?.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return title && artist ? `${title}::${artist}` : (track.uri || "");
}

// Interleave tracks across different artists so search results feel rich and varied
function interleaveTracksByArtist(tracks) {
  const buckets = new Map();
  for (const tr of tracks || []) {
    if (!tr || !tr.uri) continue;
    const artistKey = ((tr.artists && tr.artists[0] && tr.artists[0].name) || "unknown").toLowerCase().trim();
    if (!buckets.has(artistKey)) buckets.set(artistKey, []);
    buckets.get(artistKey).push(tr);
  }
  const queues = Array.from(buckets.values());
  const out = [];
  let added = true;
  while (added) {
    added = false;
    for (const q of queues) {
      if (q.length > 0) {
        out.push(q.shift());
        added = true;
      }
    }
  }
  return out;
}

async function fetchSearchPageTracks(queryStr, offset = 0) {
  try {
    const data = await spotifyFetch(
      `/search?q=${encodeURIComponent(queryStr)}&type=track&limit=10&offset=${Math.max(0, offset)}`
    );
    return (data && data.tracks && data.tracks.items) || [];
  } catch (e) {
    return [];
  }
}

async function fetchArtistBackedTracksForSearch(artistQuery, yearRange = "", artistOffset = 0, maxArtists = 4) {
  try {
    const fullQ = yearRange ? `${artistQuery} year:${yearRange}` : artistQuery;
    const data = await spotifyFetch(
      `/search?q=${encodeURIComponent(fullQ)}&type=artist&limit=10&offset=${Math.max(0, artistOffset)}`
    );
    const artists = ((data && data.artists && data.artists.items) || [])
      .filter((a) => a && a.name && !containsBlockedWord(a.name))
      .slice(0, maxArtists);
    if (!artists.length) return [];

    const perArtistLists = await Promise.all(
      artists.map((a) => {
        const q = yearRange ? `artist:"${a.name}" year:${yearRange}` : `artist:"${a.name}"`;
        return fetchSearchPageTracks(q, 0);
      })
    );
    return perArtistLists.flat();
  } catch (e) {
    return [];
  }
}

function buildSearchWaveRequests(analysis, wave) {
  const baseOffset = wave * 10;
  const yr = analysis.yearRange ? ` year:${analysis.yearRange}` : "";
  const reqs = [];

  if (analysis.isBroad) {
    if (analysis.matchedGenre) {
      const g = analysis.matchedGenre;
      const gTag = g.includes(" ") ? `genre:"${g}"` : `genre:${g}`;
      reqs.push(fetchSearchPageTracks(`${gTag}${yr}`, baseOffset));
      reqs.push(fetchSearchPageTracks(`${gTag}${yr}`, baseOffset + 10));

      const subs = SEARCH_GENRE_SUBEXPANSIONS[g] || [];
      if (subs.length > 0) {
        const sub = subs[wave % subs.length];
        const subTag = sub.includes(" ") ? `genre:"${sub}"` : `genre:${sub}`;
        reqs.push(fetchSearchPageTracks(`${subTag}${yr}`, Math.floor(wave / subs.length) * 10));
      } else {
        reqs.push(fetchSearchPageTracks(`${gTag}${yr}`, baseOffset + 20));
      }

      // Discover real artists in this genre so results aren't limited to songs with the genre word in the title
      reqs.push(fetchArtistBackedTracksForSearch(gTag, analysis.yearRange, wave * 4, 4));
    } else if (analysis.matchedMood) {
      const qs = analysis.matchedMood.queries || [];
      qs.forEach((qItem) => {
        reqs.push(fetchSearchPageTracks(`${qItem}${yr}`, baseOffset));
      });
      if (analysis.matchedMood.artistsQuery) {
        reqs.push(fetchArtistBackedTracksForSearch(analysis.matchedMood.artistsQuery, analysis.yearRange, wave * 4, 4));
      }
    } else if (analysis.yearRange) {
      // Pure era/decade query like "80s" or "90s music"
      const eraGenres = ['genre:"pop"', 'genre:"rock"', 'genre:"soul"', 'genre:"country"', 'genre:"dance"'];
      reqs.push(fetchSearchPageTracks(`year:${analysis.yearRange}`, baseOffset));
      reqs.push(fetchSearchPageTracks(`year:${analysis.yearRange}`, baseOffset + 10));
      reqs.push(fetchSearchPageTracks(`${eraGenres[wave % eraGenres.length]} year:${analysis.yearRange}`, Math.floor(wave / eraGenres.length) * 10));
      reqs.push(fetchSearchPageTracks(`${eraGenres[(wave + 1) % eraGenres.length]} year:${analysis.yearRange}`, Math.floor(wave / eraGenres.length) * 10));
    }
  } else {
    // Specific song or artist search: fetch 2 pages (up to 20 tracks) + artist matches on wave 0
    reqs.push(fetchSearchPageTracks(analysis.trimmed, baseOffset * 2));
    reqs.push(fetchSearchPageTracks(analysis.trimmed, baseOffset * 2 + 10));
    if (wave === 0 && analysis.trimmed.split(/\s+/).length <= 4) {
      reqs.push(fetchSearchPageTracks(`artist:"${analysis.trimmed}"`, 0));
    }
  }

  return reqs;
}

function renderSearchResultsList() {
  const resultsEl = document.getElementById("search-results");
  if (!currentSearchState) return;

  const { analysis, tracks, hiddenCount, isLoadingMore, canLoadMore } = currentSearchState;
  resultsEl.innerHTML = "";

  if (tracks.length === 0) {
    const extra = hiddenCount > 0 ? ` (${hiddenCount} explicit/filtered track${hiddenCount === 1 ? "" : "s"} hidden)` : "";
    resultsEl.innerHTML = `<div class="status">No clean songs found for "${escapeHtml(analysis.trimmed)}"${extra}.</div>`;
    return;
  }

  const headerBar = document.createElement("div");
  headerBar.className = "action-row";
  headerBar.style.marginBottom = "8px";

  const playAllBtn = document.createElement("button");
  playAllBtn.textContent = `Play All (${tracks.length})`;
  playAllBtn.onclick = () => {
    if (typeof recordRecentPlaySet === "function" && analysis && analysis.trimmed) {
      recordRecentPlaySet({
        id: "search-query:" + analysis.trimmed.toLowerCase(),
        kind: "search",
        title: analysis.trimmed,
        subtitle: `Search Mix • ${tracks.length} songs`,
        query: analysis.trimmed,
        stationTitle: `${analysis.trimmed} Mix`,
      });
    }
    playTrackList(tracks, 0, { sourceType: "search" });
  };
  headerBar.appendChild(playAllBtn);
  resultsEl.appendChild(headerBar);

  const noteDiv = document.createElement("div");
  noteDiv.className = "status";
  noteDiv.style.marginBottom = "8px";
  const modeLabel = analysis.isBroad ? "genre / mood discovery" : "matching tracks";
  const hiddenNote = hiddenCount > 0 ? ` • ${hiddenCount} explicit/filtered hidden` : "";
  noteDiv.textContent = `Showing ${tracks.length} clean songs (${modeLabel}${hiddenNote})`;
  resultsEl.appendChild(noteDiv);

  tracks.forEach((track, idx) => {
    const artists = (track.artists || []).map((a) => a.name).join(", ");
    const primaryArtist = (track.artists && track.artists[0] && track.artists[0].name) || "";
    const editBadge = isOfficialCleanEdit(track) ? " • Clean Edit" : "";
    const div = document.createElement("div");
    div.className = "list-item";
    div.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(track.name || "Untitled Track")}</div>
        <div class="item-sub">${escapeHtml(artists + editBadge)}</div>
      </div>
      <div class="item-actions">
        <button class="secondary radio-btn">Radio</button>
        <button class="secondary add-btn">+ Add</button>
        <button class="secondary play-btn">Play</button>
      </div>
    `;
    const playFromHere = () => {
      if (analysis.isBroad && tracks.length >= 3) {
        playTrackList(tracks, idx, { sourceType: "search" });
      } else {
        playSearchedSongAsStation(track);
      }
    };
    div.querySelector(".item-main").onclick = playFromHere;
    div.querySelector(".play-btn").onclick = playFromHere;
    div.querySelector(".radio-btn").onclick = (e) => {
      e.stopPropagation();
      openRadioFromSong(track, primaryArtist);
    };
    div.querySelector(".add-btn").onclick = (e) => {
      e.stopPropagation();
      openAddToPlaylistModal(track);
    };
    resultsEl.appendChild(div);
  });

  if (canLoadMore) {
    const moreWrap = document.createElement("div");
    moreWrap.style.marginTop = "10px";
    const moreBtn = document.createElement("button");
    moreBtn.className = "secondary";
    moreBtn.style.width = "100%";
    moreBtn.disabled = Boolean(isLoadingMore);
    moreBtn.textContent = isLoadingMore ? "Loading more songs..." : "Load More Results";
    moreBtn.onclick = () => loadMoreSearchResults();
    moreWrap.appendChild(moreBtn);
    resultsEl.appendChild(moreWrap);
  }
}

async function loadMoreSearchResults() {
  if (!currentSearchState || currentSearchState.isLoadingMore) return;
  currentSearchState.isLoadingMore = true;
  renderSearchResultsList();

  try {
    const nextWave = currentSearchState.wave + 1;
    const rawLists = await Promise.all(buildSearchWaveRequests(currentSearchState.analysis, nextWave));
    const rawFlat = rawLists.flat().filter((t) => t && t.uri);
    const cleanRaw = rawFlat.filter(isCleanTrack);
    currentSearchState.hiddenCount += (rawFlat.length - cleanRaw.length);

    const existingUris = new Set(currentSearchState.tracks.map((t) => t.uri));
    const existingKeys = new Set(currentSearchState.tracks.map((t) => getTrackDedupKey(t)));

    let fresh = preferCleanEditsInList(cleanRaw, false).filter((t) => {
      const k = getTrackDedupKey(t);
      if (existingUris.has(t.uri) || existingKeys.has(k)) return false;
      existingUris.add(t.uri);
      existingKeys.add(k);
      return true;
    });

    if (currentSearchState.analysis.isBroad) {
      fresh = interleaveTracksByArtist(fresh);
    }

    indexTracks(fresh);
    currentSearchState.tracks.push(...fresh);
    currentSearchState.wave = nextWave;
    currentSearchState.canLoadMore = fresh.length > 0 && nextWave < 6;
  } catch (err) {
    showError("Could not load more results: " + err.message);
  } finally {
    if (currentSearchState) {
      currentSearchState.isLoadingMore = false;
      renderSearchResultsList();
    }
  }
}

async function searchSongs(query) {
  clearError();
  const trimmed = query.trim();
  const resultsEl = document.getElementById("search-results");
  if (!trimmed) {
    currentSearchState = null;
    saveNavState({ tab: "search", searchQuery: "" });
    resultsEl.innerHTML = "<div class='status'>Type a song title, artist, genre, or mood above.</div>";
    return;
  }

  saveNavState({ tab: "search", searchQuery: trimmed });
  const analysis = analyzeSearchQuery(trimmed);

  resultsEl.innerHTML = analysis.isBroad
    ? `<div class='status'>Discovering clean ${escapeHtml(trimmed)} songs...</div>`
    : "<div class='status'>Searching Spotify...</div>";

  try {
    const rawLists = await Promise.all(buildSearchWaveRequests(analysis, 0));
    const rawTracks = rawLists.flat().filter((t) => t && t.uri);
    const cleanOnly = rawTracks.filter(isCleanTrack);
    const hiddenCount = rawTracks.length - cleanOnly.length;

    let cleanTracks = preferCleanEditsInList(cleanOnly, false);
    if (analysis.isBroad) {
      cleanTracks = interleaveTracksByArtist(cleanTracks);
    }

    // Fallback to raw text search if a strict genre/year filter returned very few tracks
    if (analysis.isBroad && cleanTracks.length < 10) {
      const fallbackRaw = [
        ...(await fetchSearchPageTracks(trimmed, 0)),
        ...(await fetchSearchPageTracks(trimmed, 10)),
      ].filter((t) => t && t.uri);
      const existingKeys = new Set(cleanTracks.map((t) => getTrackDedupKey(t)));
      const extraClean = preferCleanEditsInList(fallbackRaw.filter(isCleanTrack), false).filter((t) => {
        const k = getTrackDedupKey(t);
        if (existingKeys.has(k)) return false;
        existingKeys.add(k);
        return true;
      });
      cleanTracks.push(...extraClean);
    }

    indexTracks(cleanTracks);
    currentSearchState = {
      analysis,
      tracks: cleanTracks,
      hiddenCount,
      wave: 0,
      isLoadingMore: false,
      canLoadMore: cleanTracks.length >= 6,
    };
    renderSearchResultsList();
  } catch (err) {
    currentSearchState = null;
    resultsEl.innerHTML = "";
    showError("Search failed: " + err.message);
  }
}

function openRadioFromSong(track, primaryArtist) {
  playingFromPlaylistContext = false;
  setActiveTab("radio");
  const safeSeed = isCleanTrack(track) ? track : null;
  const query = primaryArtist ? `${track.name} ${primaryArtist}` : track.name;
  document.getElementById("radio-input").value = query;
  curateRadioStation(query, `${track.name} Radio`, safeSeed);
}

async function fetchCleanTracksForQuery(queryStr, offset = 0) {
  const data = await spotifyFetch(
    `/search?q=${encodeURIComponent(queryStr)}&type=track&limit=10&offset=${Math.max(0, offset)}`
  );
  const raw = (data && data.tracks && data.tracks.items) || [];
  return {
    clean: raw.filter(isCleanTrack),
    hiddenCount: raw.filter((t) => !isCleanTrack(t)).length,
  };
}

function renderRadioStationList() {
  const resultsEl = document.getElementById("radio-results");
  const controlsEl = document.getElementById("radio-controls");
  resultsEl.innerHTML = "";

  if (!curatedStationTracks.length) {
    controlsEl.style.display = "none";
    return;
  }

  indexTracks(curatedStationTracks);
  controlsEl.style.display = "flex";

  const headerDiv = document.createElement("div");
  headerDiv.className = "status";
  headerDiv.innerHTML = `Station: <strong>${escapeHtml(curatedStationTitle)}</strong> (${curatedStationTracks.length} clean tracks)`;
  resultsEl.appendChild(headerDiv);

  curatedStationTracks.forEach((track, index) => {
    const artists = (track.artists || []).map((a) => a.name).join(", ");
    const div = document.createElement("div");
    div.className = "list-item";
    div.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(track.name || "Untitled Track")}</div>
        <div class="item-sub">${escapeHtml(artists)}</div>
      </div>
      <div class="item-actions">
        <button class="secondary add-btn">+ Add</button>
        <button class="secondary play-btn">Play</button>
      </div>
    `;
    div.querySelector(".item-main").onclick = () => playTrackList(curatedStationTracks, index, { preserveStation: true });
    div.querySelector(".play-btn").onclick = () => playTrackList(curatedStationTracks, index, { preserveStation: true });
    div.querySelector(".add-btn").onclick = (e) => {
      e.stopPropagation();
      openAddToPlaylistModal(track);
    };
    resultsEl.appendChild(div);
  });
}

// Build a clean radio station by running several parallel Spotify track searches and deduplicating non-explicit hits
async function curateRadioStation(queryText, customTitle = "", seedTrack = null) {
  clearError();
  const trimmed = queryText.trim();
  const resultsEl = document.getElementById("radio-results");
  const controlsEl = document.getElementById("radio-controls");

  if (!trimmed) {
    saveNavState({ radioQuery: "", radioTitle: "" });
    resultsEl.innerHTML = "<div class='status'>Enter a song, artist, or mood to curate a station.</div>";
    controlsEl.style.display = "none";
    return;
  }

  saveNavState({ radioQuery: trimmed, radioTitle: customTitle || `${trimmed} Radio` });

  resultsEl.innerHTML = "<div class='status'>Curating a large clean station...</div>";
  controlsEl.style.display = "none";
  extendWave = 0;

  try {
    const seenUris = new Set();
    const stationTracks = [];

    if (seedTrack && isCleanTrack(seedTrack)) {
      seenUris.add(seedTrack.uri);
      stationTracks.push(seedTrack);
      await syncSessionTasteFromTrack(seedTrack, { forceReset: true });
      const genreTracks = await fetchCleanContinuationTracks(seedTrack, seenUris, 18);
      genreTracks.forEach((tr) => {
        if (isCleanTrack(tr) && !seenUris.has(tr.uri)) {
          seenUris.add(tr.uri);
          stationTracks.push(tr);
        }
      });
    } else {
      // Mood or genre keyword search: reset session taste to match the requested genre/mood
      const inferredBucket = classifyPrimaryGenre([trimmed]);
      resetSessionTasteProfile({
        primaryGenre: inferredBucket,
        genres: inferredBucket ? [trimmed.toLowerCase(), inferredBucket] : [trimmed.toLowerCase()],
        artists: [],
        artistIds: [],
        seedTrackIds: [],
        decade: null
      });
      const queries = inferredBucket
        ? [`genre:"${inferredBucket}"`, trimmed, `${trimmed} hits`, `${trimmed} essentials`]
        : [trimmed, `${trimmed} hits`, `${trimmed} essentials`, `${trimmed} classics`];
      const responses = await Promise.all(
        queries.map((q) => fetchCleanTracksForQuery(q).catch(() => ({ clean: [], hiddenCount: 0 })))
      );
      responses.forEach((res) => {
        res.clean.forEach((tr) => {
          if (isCleanTrack(tr) && !seenUris.has(tr.uri)) {
            seenUris.add(tr.uri);
            stationTracks.push(tr);
          }
        });
      });
    }

    const seedArtist = (seedTrack && isCleanTrack(seedTrack) && seedTrack.artists?.[0]?.name) || "";
    curatedStationQuery = seedArtist || trimmed;
    curatedStationTitle = customTitle || `${trimmed} Radio`;
    curatedStationTracks = stationTracks;

    if (stationTracks.length === 0) {
      resultsEl.innerHTML = `<div class="status">No clean tracks found to build a station for "${escapeHtml(trimmed)}".</div>`;
      return;
    }

    renderRadioStationList();
  } catch (err) {
    resultsEl.innerHTML = "";
    showError("Could not curate station: " + err.message);
  }
}

async function extendCuratedStation(appendAndPlayRemaining = false) {
  if (isExtendingStation) return;
  isExtendingStation = true;
  setStatus("Searching for more clean songs...");

  try {
    const seed = curatedStationTracks[curatedStationTracks.length - 1] || currentPlayingTrack;
    const existingUris = new Set([
      ...curatedStationTracks.map((t) => t.uri),
      ...activeQueueTracks.map((t) => (typeof t === "string" ? t : t.uri)),
    ].filter(Boolean));

    const newlyAdded = await fetchCleanContinuationTracks(seed, existingUris, 12);
    if (newlyAdded.length > 0) {
      indexTracks(newlyAdded);
      curatedStationTracks.push(...newlyAdded);

      if (appendAndPlayRemaining) {
        const appendStart = activeQueueTracks.length;
        activeQueueTracks.push(...newlyAdded);
        spotifyEnqueuedIndex = Math.max(spotifyEnqueuedIndex, appendStart);
        await enqueueUpcomingSpotifyTracks(appendStart, 6);
        renderNextThreeSongs(null);
      }

      if (document.getElementById("radio-view").style.display !== "none") {
        renderRadioStationList();
      }
      setStatus(`Added ${newlyAdded.length} clean songs (${curatedStationTracks.length} total in station)`);
    } else {
      setStatus("No additional clean tracks found for this station query");
    }
  } catch (err) {
    showError("Could not extend station: " + err.message);
  } finally {
    isExtendingStation = false;
  }
}

async function saveCuratedStationAsPlaylist() {
  clearError();
  if (!curatedStationTracks.length) return;

  try {
    const payload = JSON.stringify({
      name: curatedStationTitle || "Curated Radio",
      public: false,
      description: "Curated in Clean Music",
    });
    let created;
    try {
      created = await spotifyFetch("/me/playlists", {
        method: "POST",
        body: payload,
      });
    } catch (primaryErr) {
      if (!currentUserId) {
        const profile = await spotifyFetch("/me").catch(() => null);
        currentUserId = profile && profile.id;
      }
      if (!currentUserId) throw primaryErr;
      created = await spotifyFetch(`/users/${encodeURIComponent(currentUserId)}/playlists`, {
        method: "POST",
        body: payload,
      });
    }
    if (!created || !created.id) {
      throw new Error("Playlist creation returned no ID.");
    }
    const uris = curatedStationTracks.map((t) => t.uri).slice(0, 100);
    try {
      await spotifyFetch(`/playlists/${encodeURIComponent(created.id)}/items`, {
        method: "POST",
        body: JSON.stringify({ uris }),
      });
    } catch (primaryErr) {
      await spotifyFetch(`/playlists/${encodeURIComponent(created.id)}/tracks`, {
        method: "POST",
        body: JSON.stringify({ uris }),
      });
    }
    cachedPlaylists = [];
    setStatus(`Saved "${curatedStationTitle}" (${uris.length} tracks) to Playlists`);
  } catch (err) {
    showError("Could not save station as playlist: " + err.message);
  }
}

async function playTrackList(tracksOrUris, offsetIndex, opts = {}) {
  clearError();
  const blockReason = typeof getStudioPlaybackBlockReason === "function" ? getStudioPlaybackBlockReason() : "";
  if (blockReason) {
    showError(blockReason);
    return false;
  }
  await stopRssPlaybackIfActive();
  const activeDev = getActiveTargetDeviceId();
  if (!activeDev) {
    showError("Audio player is not ready yet. Check the status line above or tap Retry Audio.");
    return;
  }
  const takeoverDecision = await confirmPlaybackTakeoverIfNeeded(opts);
  if (takeoverDecision !== "proceed") return false;
  try {
    userRequestedPause = false;
    managedUriPlayback = true;
    if (!opts.preserveStation) {
      playingFromPlaylistContext = false;
    }
    hasTriggeredEndOfPlaylistRadio = false;
    const normalized = (tracksOrUris || []).map((item) =>
      typeof item === "string" ? (trackLookupByUri.get(item) || { uri: item }) : item
    );
    indexTracks(normalized);
    if (opts.preserveStation && curatedStationTracks.length > 0) {
      curatedStationTracks = normalized.slice();
    }
    const startIdx = Math.min(Math.max(0, offsetIndex || 0), Math.max(0, normalized.length - 1));
    activeQueueTracks = normalized.slice();
    activeQueueIndex = startIdx;

    const currentItem = normalized[startIdx];
    const isMusic = isMusicTrack(currentItem);
    if (isMusic) {
      hasStartedMusicPlayback = true;
      playingQueueSourceType = opts.sourceType || (opts.preserveStation ? "station" : "recent");
      try {
        await syncShuffleState(false);
      } catch (e) {}
    } else {
      playingQueueSourceType = "podcast";
    }

    const windowSlice = normalized.slice(startIdx, startIdx + 100);
    const uris = windowSlice.map((t) => t.uri).filter(Boolean);
    spotifyEnqueuedIndex = startIdx + windowSlice.length;

    if (currentItem) {
      currentPlayingTrack = currentItem;
      if (currentItem.uri) sessionPlayedUris.add(currentItem.uri);
      recordRecentlyPlayed(currentItem);
    }

    renderNextThreeSongs({ track_window: { current_track: currentItem } });

    await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(activeDev)}`, {
      method: "PUT",
      body: JSON.stringify({
        uris,
        offset: { position: 0 },
      }),
    });

    if (isMusic && !opts.skipAutoStock) {
      ensureUpcomingQueueStocked("play-track-list", true);
    }
  } catch (err) {
    showError("Playback failed: " + err.message);
  }
}

// --- Spotify Web Playback SDK (registers this browser tab as a playable Spotify Connect device) ---
async function initSpotifyPlayer() {
  const token = await getValidToken();
  if (!token) {
    setStatus("Waiting for sign-in token...");
    return;
  }
  if (typeof Spotify === "undefined" || !Spotify.Player) {
    setStatus("Step 2/3 pending: Spotify SDK object not available yet.");
    return;
  }
  if (isConnectingPlayer) return;
  isConnectingPlayer = true;

  setStatus("Step 2/3: Initializing Spotify Web Player...");

  try {
    if (player) {
      try { player.disconnect(); } catch (e) {}
    }

    player = new Spotify.Player({
      name: getLocalDeviceName(),
      getOAuthToken: async (cb) => {
        const freshToken = await getValidToken();
        cb(freshToken);
      },
      volume: isMuted ? 0 : (userVolume || 0.85),
    });

    player.addListener("ready", ({ device_id }) => {
      deviceId = device_id;
      if (!targetPlaybackDeviceId) {
        targetPlaybackDeviceId = device_id;
      }
      isConnectingPlayer = false;
      document.getElementById("retry-audio-btn").style.display = "none";
      setStatus(`Step 3/3: Ready (${getLocalDeviceName()})`);
      document.getElementById("player-bar").style.display = "flex";
      applyNext3CollapseState();
      startSeekPolling();
      checkOtherDevicePlayback(true);
      startOtherDeviceIdleMonitor();
    });

    player.addListener("not_ready", () => {
      deviceId = null;
      lyricAutoMutedActive = false;
      isConnectingPlayer = false;
      document.getElementById("retry-audio-btn").style.display = "inline-block";
      setStatus("Player went offline — tap Retry Audio");
    });

    player.addListener("player_state_changed", (state) => {
      if (currentRssEpisodeObj) return;
      // Spotify SDK passes null when another device takes over playback from this browser
      if (!state) {
        if (wasLocallyPlayingOnThisDevice && !isUsingRemoteSpeaker()) {
          wasLocallyPlayingOnThisDevice = false;
          isPaused = true;
          userRequestedPause = true;
          setPlayPauseButtonState(true);
          syncLyricClock(currentPositionMs, false);
          setStatus("Playback moved to another device");
          checkOtherDevicePlayback(true);
        }
        return;
      }
      isPaused = state.paused;
      if (!state.paused) {
        wasLocallyPlayingOnThisDevice = true;
        userRequestedPause = false;
        hideOtherDeviceBanner();
      } else if (userRequestedPause) {
        wasLocallyPlayingOnThisDevice = false;
      }
      if (!managedUriPlayback) {
        shuffleEnabled = Boolean(state.shuffle);
      }
      if (state.repeat_mode === 0) repeatMode = "off";
      else if (state.repeat_mode === 1) repeatMode = "context";
      else if (state.repeat_mode === 2) repeatMode = "track";

      updateShuffleButton();
      updateRepeatButton();
      setPlayPauseButtonState(isPaused);
      const current = state.track_window.current_track;
      if (current) {
        const previousUri = currentPlayingTrack && currentPlayingTrack.uri;
        const trackChanged = Boolean(current.uri && current.uri !== previousUri);
        currentPlayingTrack = current;
        if (current.uri) {
          sessionPlayedUris.add(current.uri);
          if (isMusicTrack(current) && !state.paused) {
            hasStartedMusicPlayback = true;
          }
        }

        indexTracks([current, ...(state.track_window.next_tracks || [])]);
        recordRecentlyPlayed(current);
        loadSyncedLyricsForTrack(current);
        updateMediaSessionMetadata(current);

        document.getElementById("track-name").textContent = current.name;
        document.getElementById("track-artist").textContent = (current.artists || [])
          .map((a) => a.name)
          .join(", ");

        currentDurationMs = state.duration || current.duration_ms || 0;
        currentPositionMs = typeof state.position === "number" ? state.position : 0;
        syncLyricClock(currentPositionMs, !isPaused);
        updateSeekDisplay(currentPositionMs, currentDurationMs);
        updateMediaSessionPlaybackState(isPaused, currentPositionMs, currentDurationMs);
        evaluateSyncedLyricAutoMute(currentPositionMs);

        renderNextThreeSongs(state);

        // Sync session genre profile on track change; if user shifted genres, reset stale tail and re-stock
        if (trackChanged && autoExtendEnabled && isMusicTrack(current)) {
          syncSessionTasteFromTrack(current).then(({ shifted }) => {
            if (shifted && playingQueueSourceType !== "playlist") {
              const curIdx = resolveQueueIndex(activeQueueTracks, current, activeQueueIndex);
              if (curIdx >= 0) {
                activeQueueTracks = activeQueueTracks.slice(0, curIdx + 1);
                activeQueueIndex = curIdx;
                spotifyEnqueuedIndex = curIdx + 1;
              }
            }
            renderNextThreeSongs(state);
            ensureUpcomingQueueStocked(shifted ? "genre-shift" : "track-change", true);
          });
        }

        // Safety net: keep music playing if Spotify ever hits the end of its queue unexpectedly
        checkContinuousPlaybackWatchdog(state);
      }
    });

    player.addListener("initialization_error", ({ message }) => {
      isConnectingPlayer = false;
      setStatus("Init error: " + message);
      showError("Player initialization error: " + message);
    });
    player.addListener("authentication_error", ({ message }) => {
      isConnectingPlayer = false;
      setStatus("Auth error: " + message);
      showError("Player authentication error: " + message);
    });
    player.addListener("account_error", ({ message }) => {
      isConnectingPlayer = false;
      setStatus("Account error: Spotify Premium required.");
      showError("Spotify Premium is required on this account to stream audio (" + message + ").");
    });

    const connected = await player.connect();
    if (!connected) {
      isConnectingPlayer = false;
      setStatus("Step 2/3 failed: player.connect() returned false");
      showError("Spotify player failed to connect. Check NextDNS logs or tap Retry Audio.");
    }
  } catch (err) {
    isConnectingPlayer = false;
    setStatus("Player exception: " + err.message);
    showError("Error starting player: " + err.message);
  }
}
