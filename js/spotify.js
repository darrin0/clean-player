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

function setPodcastSubMode(mode) {
  rssSubMode = mode === "spotify" ? "spotify" : "rss";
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
    `Clean Play - Playlist Tracklist (${playlistTitle || "Playlist"})`,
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

function startSeekPolling() {
  if (seekPollInterval) clearInterval(seekPollInterval);
  seekPollInterval = setInterval(async () => {
    if (currentRssEpisodeObj) return;
    if (!player || isPaused || isSeeking) return;
    try {
      const st = await player.getCurrentState();
      if (st && st.track_window && st.track_window.current_track) {
        currentDurationMs = st.duration || st.track_window.current_track.duration_ms || currentDurationMs;
        currentPositionMs = typeof st.position === "number" ? st.position : currentPositionMs;
        updateSeekDisplay(currentPositionMs, currentDurationMs);
        await evaluateSyncedLyricAutoMute(currentPositionMs);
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

// --- Spotify Connect Devices ---
async function openDevicesModal() {
  clearError();
  const bodyEl = document.getElementById("devices-body");
  bodyEl.innerHTML = "<div class='status'>Checking available Spotify Connect devices...</div>";
  document.getElementById("devices-modal").style.display = "flex";

  try {
    const data = await spotifyFetch("/me/player/devices");
    const devices = (data && data.devices) || [];
    bodyEl.innerHTML = "";

    if (deviceId) {
      const localRow = document.createElement("div");
      localRow.className = "list-item";
      const isLocalSelected = !targetPlaybackDeviceId || targetPlaybackDeviceId === deviceId;
      localRow.innerHTML = `
        <div class="item-main">
          <div class="item-title">This Phone Browser (Clean Play)</div>
          <div class="item-sub">${isLocalSelected ? "Selected for playback • Full Lyric Mute" : "Tap to use phone"}</div>
        </div>
        <button class="${isLocalSelected ? "active-toggle" : "secondary"}">${isLocalSelected ? "Active" : "Use"}</button>
      `;
      localRow.onclick = () => transferPlaybackToDevice(deviceId, "This Phone Browser");
      bodyEl.appendChild(localRow);
    }

    const remoteDevices = devices.filter((d) => d && d.id && d.id !== deviceId);
    if (remoteDevices.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status";
      empty.textContent = "No other Spotify Connect speakers detected on this account right now.";
      bodyEl.appendChild(empty);
      return;
    }

    remoteDevices.forEach((dev) => {
      const isSelected = targetPlaybackDeviceId === dev.id || (!deviceId && dev.is_active);
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `
        <div class="item-main">
          <div class="item-title">${escapeHtml(dev.name || "Speaker")}</div>
          <div class="item-sub">${escapeHtml(dev.type || "Device")}${dev.is_active ? " • Playing" : ""}</div>
        </div>
        <button class="${isSelected ? "active-toggle" : "secondary"}">${isSelected ? "Selected" : "Cast / Send"}</button>
      `;
      row.onclick = () => transferPlaybackToDevice(dev.id, dev.name || "Speaker");
      bodyEl.appendChild(row);
    });
  } catch (err) {
    bodyEl.innerHTML = "";
    closeDevicesModal();
    showError("Could not load devices: " + err.message);
  }
}

function closeDevicesModal() {
  document.getElementById("devices-modal").style.display = "none";
}

async function transferPlaybackToDevice(newDeviceId, label) {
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
    remoteVolumeUnsupported = false;
    if (isUsingRemoteSpeaker() && lyricMuteEnabled) {
      setStatus(`Playback target set to: ${label} (Lyric Mute will use remote volume if supported)`);
    } else {
      setStatus(`Playback target set to: ${label}`);
    }
  } catch (err) {
    showError("Could not transfer playback: " + err.message);
  }
}

// --- Up Next Queue & Auto-Radio on Playlist End ---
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

function resolveQueueIndex(list, currentUri, preferredIdx) {
  if (!Array.isArray(list) || list.length === 0) return -1;
  if (!currentUri) return preferredIdx >= 0 && preferredIdx < list.length ? preferredIdx : 0;

  const checkOffsets = [0, 1, -1, 2];
  for (const delta of checkOffsets) {
    const candidateIdx = preferredIdx + delta;
    if (candidateIdx >= 0 && candidateIdx < list.length) {
      const itemUri = typeof list[candidateIdx] === "string" ? list[candidateIdx] : list[candidateIdx].uri;
      if (itemUri === currentUri) return candidateIdx;
    }
  }

  if (preferredIdx >= 0) {
    for (let i = preferredIdx; i < list.length; i++) {
      const itemUri = typeof list[i] === "string" ? list[i] : list[i].uri;
      if (itemUri === currentUri) return i;
    }
  }

  return list.findIndex((item) => (typeof item === "string" ? item : item.uri) === currentUri);
}

function renderNextThreeSongs(state) {
  const listEl = document.getElementById("up-next-list");
  const currentTrackObj = (state && state.track_window && state.track_window.current_track) || currentPlayingTrack || null;
  const currentUri = (currentTrackObj && currentTrackObj.uri) || null;

  let upcoming = [];
  let sourceQueue = [];

  if (Array.isArray(activeQueueTracks) && activeQueueTracks.length > 0) {
    const idx = resolveQueueIndex(activeQueueTracks, currentUri, activeQueueIndex);
    if (idx >= 0) {
      activeQueueIndex = idx;
      sourceQueue = activeQueueTracks;
      upcoming = activeQueueTracks.slice(idx + 1, idx + 4).map((item, offset) => {
        const full = typeof item === "string" ? trackLookupByUri.get(item) : item;
        return {
          queueIndex: idx + 1 + offset,
          uri: full?.uri || (typeof item === "string" ? item : ""),
          name: full?.name || (typeof item === "string" ? item : "Untitled"),
          artists: (full?.artists || []).map((a) => a.name).join(", "),
        };
      });
    }
  }

  if (upcoming.length === 0) {
    const fallbackPools = [curatedStationTracks, currentPlaylistTracks, currentRssEpisodes, currentPodcastEpisodes];
    for (const list of fallbackPools) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const idx = resolveQueueIndex(list, currentUri, -1);
      if (idx >= 0) {
        activeQueueTracks = list.slice();
        activeQueueIndex = idx;
        sourceQueue = activeQueueTracks;
        upcoming = activeQueueTracks.slice(idx + 1, idx + 4).map((item, offset) => {
          const full = typeof item === "string" ? trackLookupByUri.get(item) : item;
          return {
            queueIndex: idx + 1 + offset,
            uri: full?.uri || (typeof item === "string" ? item : ""),
            name: full?.name || (typeof item === "string" ? item : "Untitled"),
            artists: (full?.artists || []).map((a) => a.name).join(", "),
          };
        });
        break;
      }
    }
  }

  if (upcoming.length === 0 && state && state.track_window && Array.isArray(state.track_window.next_tracks)) {
    for (const t of state.track_window.next_tracks) {
      if (!t) continue;
      const artists = (t.artists || []).map((a) => a.name).join(", ");
      upcoming.push({ queueIndex: -1, uri: t.uri || "", name: t.name || "Untitled", artists });
      if (upcoming.length >= 3) break;
    }
  }

  if (upcoming.length === 0) {
    listEl.innerHTML = `<div class="up-next-item" style="cursor:default;">No upcoming items queued yet</div>`;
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
      const isStationContext = curatedStationTracks.length > 0 &&
        (sourceQueue === curatedStationTracks || curatedStationTracks.some((t) => t.uri === trk.uri));
      const baseList = isStationContext
        ? curatedStationTracks
        : (sourceQueue.length > 0 ? sourceQueue : activeQueueTracks);
      if (baseList.length > 0) {
        const targetIdx = trk.queueIndex >= 0 && trk.queueIndex < baseList.length
          ? trk.queueIndex
          : baseList.findIndex((item) => (typeof item === "string" ? item : item.uri) === trk.uri);
        if (targetIdx >= 0) {
          if (isRssEpisodeUri(trk.uri)) {
            playRssEpisode(baseList[targetIdx], targetIdx);
          } else {
            playTrackList(baseList, targetIdx, { preserveStation: isStationContext });
          }
          return;
        }
      }
      if (player) {
        player.nextTrack();
      }
    };
    listEl.appendChild(rowBtn);
  });
  applyNext3CollapseState();
}

async function autoCurateFromLastPlaylistSong() {
  if (isAutoCuratingFromPlaylistEnd || hasTriggeredEndOfPlaylistRadio) return;
  if (!playingFromPlaylistContext || currentPlaylistTracks.length === 0) return;
  if (repeatMode !== "off" || !autoExtendEnabled) return;

  const lastTrack = currentPlaylistTracks[currentPlaylistTracks.length - 1];
  if (!lastTrack) return;

  isAutoCuratingFromPlaylistEnd = true;
  hasTriggeredEndOfPlaylistRadio = true;
  playingFromPlaylistContext = false;

  const fullLast = trackLookupByUri.get(lastTrack.uri) || lastTrack;
  const primaryArtist = (fullLast.artists && fullLast.artists[0] && fullLast.artists[0].name) || "";
  const query = primaryArtist ? `${fullLast.name} ${primaryArtist}` : (fullLast.name || "");
  const safeSeed = isCleanTrack(fullLast) ? fullLast : null;

  setActiveTab("radio");
  document.getElementById("radio-input").value = query;
  setStatus(`Playlist ended — curating clean station from "${fullLast.name || "last song"}"...`);

  try {
    await curateRadioStation(query, `${fullLast.name || "Last Song"} Radio`, safeSeed);
    if (curatedStationTracks.length > 0 && getActiveTargetDeviceId()) {
      await playTrackList(curatedStationTracks, 0, { preserveStation: true });
    }
  } finally {
    isAutoCuratingFromPlaylistEnd = false;
  }
}

function checkPlaylistEndAutoRadio(state) {
  if (!playingFromPlaylistContext || currentPlaylistTracks.length === 0) return;
  if (repeatMode !== "off" || !autoExtendEnabled) return;

  const lastTrack = currentPlaylistTracks[currentPlaylistTracks.length - 1];
  if (!lastTrack || !lastTrack.uri) return;

  const currentUri = state?.track_window?.current_track?.uri || currentPlayingTrack?.uri;
  const nextTracks = state?.track_window?.next_tracks || [];
  const prevTracks = state?.track_window?.previous_tracks || [];
  const dur = state?.duration || currentDurationMs || 0;
  const pos = typeof state?.position === "number" ? state.position : currentPositionMs;

  const isOnLastTrack = currentUri === lastTrack.uri;
  const reachedEndOfLastTrack = isOnLastTrack && state && state.paused && nextTracks.length === 0 &&
    (dur === 0 || pos === 0 || pos >= Math.max(0, dur - 1500));

  const movedPastLastTrack = !isOnLastTrack &&
    prevTracks.some((t) => t && t.uri === lastTrack.uri) &&
    !currentPlaylistTracks.some((t) => t.uri === currentUri);

  if (reachedEndOfLastTrack || movedPastLastTrack) {
    autoCurateFromLastPlaylistSong();
  }
}

// --- Modals: Song Details, Create / Rename / Delete Playlist ---
function openSongDetails(track) {
  if (!track) return;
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

  document.getElementById("details-body").innerHTML = rows
    .map(
      ([k, v]) => `
        <div class="detail-row">
          <div class="detail-key">${escapeHtml(k)}</div>
          <div class="detail-val">${escapeHtml(v)}</div>
        </div>`
    )
    .join("");

  document.getElementById("details-modal").style.display = "flex";
}

function closeDetailsModal() {
  document.getElementById("details-modal").style.display = "none";
}

function openCreatePlaylistModal() {
  clearError();
  const input = document.getElementById("create-playlist-input");
  input.value = "";
  document.getElementById("create-playlist-modal").style.display = "flex";
  setTimeout(() => input.focus(), 40);
}

function closeCreatePlaylistModal() {
  document.getElementById("create-playlist-modal").style.display = "none";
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
    if (!currentUserId) {
      const profile = await spotifyFetch("/me");
      currentUserId = profile && profile.id;
    }
    if (!currentUserId) {
      throw new Error("Missing Spotify user ID.");
    }

    await spotifyFetch(`/users/${encodeURIComponent(currentUserId)}/playlists`, {
      method: "POST",
      body: JSON.stringify({
        name,
        public: false,
        description: "Created in Clean Play",
      }),
    });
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
  setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
}

function closeRenamePlaylistModal() {
  pendingRenamePlaylist = null;
  document.getElementById("rename-playlist-modal").style.display = "none";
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
}

function closeDeletePlaylistModal() {
  pendingDeletePlaylist = null;
  document.getElementById("delete-playlist-modal").style.display = "none";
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
      await captureCurrentUserVolume();
    }
    isMuted = !isMuted;
    lyricAutoMutedActive = false;
    await setSpotifyPlaybackVolume(isMuted ? 0 : (userVolume || 0.85));
    updateMuteButton();
  } catch (err) {
    showError("Could not change volume: " + err.message);
  }
}

async function togglePlayPause() {
  if (currentRssEpisodeObj && rssAudio) {
    if (rssAudio.paused) {
      applyRssAudioSpeed();
      await rssAudio.play();
    } else {
      rssAudio.pause();
    }
    return;
  }
  if (player) {
    player.togglePlay();
  }
}

async function syncShuffleState(state) {
  const activeDev = getActiveTargetDeviceId();
  const query = activeDev ? `?state=${state}&device_id=${encodeURIComponent(activeDev)}` : `?state=${state}`;
  await spotifyFetch(`/me/player/shuffle${query}`, {
    method: "PUT",
  });
  shuffleEnabled = state;
  updateShuffleButton();
}

async function toggleShuffle() {
  clearError();
  const nextState = !shuffleEnabled;
  if (!getActiveTargetDeviceId()) {
    shuffleEnabled = nextState;
    updateShuffleButton();
    return;
  }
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
  setStatus(autoExtendEnabled ? "Auto-Mix enabled: stations will keep curating ahead" : "Auto-Mix paused");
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

async function loadPlaylists() {
  clearError();
  currentPlaylistId = null;
  currentPlaylistName = "";
  currentPlaylistUri = null;
  currentPlaylistTracks = [];
  currentPlaylistFilteredCount = 0;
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

    const actionRow = document.createElement("div");
    actionRow.className = "action-row";

    const playBtn = document.createElement("button");
    playBtn.textContent = shuffleEnabled ? "Shuffle Play" : "Play Playlist";
    playBtn.onclick = () => playPlaylistCollection(playlistUri, playableTracks, 0, shuffleEnabled);

    const shufflePlayBtn = document.createElement("button");
    shufflePlayBtn.className = "secondary";
    shufflePlayBtn.textContent = "Shuffle Now";
    shufflePlayBtn.onclick = () => playPlaylistCollection(playlistUri, playableTracks, 0, true);

    const dlListBtn = document.createElement("button");
    dlListBtn.className = "secondary";
    dlListBtn.textContent = "Download List";
    dlListBtn.onclick = () => downloadPlaylistManifest(playlistName, playableTracks);

    const renPlBtn = document.createElement("button");
    renPlBtn.className = "secondary";
    renPlBtn.textContent = "Rename Playlist";
    renPlBtn.onclick = () => openRenamePlaylistModal(playlistId, playlistName);

    const delPlBtn = document.createElement("button");
    delPlBtn.className = "danger";
    delPlBtn.textContent = "Delete Playlist";
    delPlBtn.onclick = () => openDeletePlaylistModal(playlistId, playlistName, playlistUri);

    actionRow.appendChild(playBtn);
    actionRow.appendChild(shufflePlayBtn);
    actionRow.appendChild(dlListBtn);
    actionRow.appendChild(renPlBtn);
    actionRow.appendChild(delPlBtn);
    container.appendChild(actionRow);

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
        ? "All tracks in this playlist were hidden by Clean Play's explicit filter."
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
          <button class="danger">Remove</button>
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

function closePlaylistModal() {
  document.getElementById("playlist-modal").style.display = "none";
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

  try {
    playingFromPlaylistContext = true;
    hasTriggeredEndOfPlaylistRadio = false;
    shuffleEnabled = Boolean(useShuffle);
    updateShuffleButton();

    try {
      await syncShuffleState(Boolean(useShuffle));
    } catch (shuffleErr) {}

    const endpoint = `/me/player/play?device_id=${encodeURIComponent(activeDev)}`;
    if (useShuffle && safeList.length > 1) {
      const orderedTracks = safeList.slice();
      for (let i = orderedTracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [orderedTracks[i], orderedTracks[j]] = [orderedTracks[j], orderedTracks[i]];
      }
      activeQueueTracks = orderedTracks;
      activeQueueIndex = 0;
      indexTracks(orderedTracks);
      if (orderedTracks[0]) {
        currentPlayingTrack = orderedTracks[0];
        recordRecentlyPlayed(orderedTracks[0]);
      }
      renderNextThreeSongs(null);
      await spotifyFetch(endpoint, {
        method: "PUT",
        body: JSON.stringify({ uris: orderedTracks.map((t) => t.uri).slice(0, 100) }),
      });
    } else {
      const idx = Math.min(Math.max(0, startIndex || 0), safeList.length - 1);
      activeQueueTracks = safeList.slice();
      activeQueueIndex = idx;
      indexTracks(safeList);
      if (safeList[idx]) {
        currentPlayingTrack = safeList[idx];
        recordRecentlyPlayed(safeList[idx]);
      }
      renderNextThreeSongs({ track_window: { current_track: safeList[idx] } });

      // Always send filtered clean URIs whenever explicit tracks were stripped so Spotify cannot play hidden explicit tracks
      if (currentPlaylistFilteredCount > 0 || !playlistUri) {
        const windowStart = Math.max(0, idx);
        const uriSlice = safeList.slice(windowStart, windowStart + 100).map((t) => t.uri);
        await spotifyFetch(endpoint, {
          method: "PUT",
          body: JSON.stringify({ uris: uriSlice, offset: { position: 0 } }),
        });
      } else {
        await spotifyFetch(endpoint, {
          method: "PUT",
          body: JSON.stringify({
            context_uri: playlistUri,
            offset: { position: idx },
          }),
        });
      }
    }
  } catch (err) {
    showError("Playback failed: " + err.message);
  }
}

// --- Search & Curated Clean Radio ---
async function playSearchedSongAsStation(track) {
  clearError();
  if (!track || !track.uri) return;
  indexTracks([track]);
  const primaryArtist = (track.artists && track.artists[0] && track.artists[0].name) || "";
  const query = primaryArtist ? `${track.name} ${primaryArtist}` : (track.name || "");
  const safeSeed = isCleanTrack(track) ? track : null;
  document.getElementById("radio-input").value = query;
  setStatus(`Auto-creating station from "${track.name || "selected song"}"...`);
  await curateRadioStation(query, `${track.name || "Selected Song"} Radio`, safeSeed);
  if (curatedStationTracks.length > 0 && getActiveTargetDeviceId()) {
    await playTrackList(curatedStationTracks, 0, { preserveStation: true });
  }
}

async function searchSongs(query) {
  clearError();
  const trimmed = query.trim();
  const resultsEl = document.getElementById("search-results");
  if (!trimmed) {
    resultsEl.innerHTML = "<div class='status'>Type a song title or artist name above.</div>";
    return;
  }

  resultsEl.innerHTML = "<div class='status'>Searching Spotify...</div>";
  try {
    const q = encodeURIComponent(trimmed);
    const data = await spotifyFetch(`/search?q=${q}&type=track`);
    const rawTracks = (data && data.tracks && data.tracks.items) || [];
    const cleanTracks = rawTracks.filter(isCleanTrack);
    const hiddenCount = rawTracks.length - cleanTracks.length;
    indexTracks(cleanTracks);
    resultsEl.innerHTML = "";

    if (cleanTracks.length === 0) {
      const extra = hiddenCount > 0 ? ` (${hiddenCount} explicit/filtered track${hiddenCount === 1 ? "" : "s"} hidden)` : "";
      resultsEl.innerHTML = `<div class="status">No clean songs found for "${escapeHtml(trimmed)}"${extra}.</div>`;
      return;
    }

    if (hiddenCount > 0) {
      const noteDiv = document.createElement("div");
      noteDiv.className = "status";
      noteDiv.textContent = `Showing ${cleanTracks.length} clean tracks (${hiddenCount} explicit/filtered hidden)`;
      resultsEl.appendChild(noteDiv);
    }

    cleanTracks.forEach((track) => {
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
          <button class="secondary add-btn">+ Add</button>
          <button class="secondary play-btn">Play</button>
        </div>
      `;
      div.querySelector(".item-main").onclick = () => playSearchedSongAsStation(track);
      div.querySelector(".play-btn").onclick = () => playSearchedSongAsStation(track);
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
  } catch (err) {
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

async function fetchCleanTracksForQuery(queryStr) {
  const data = await spotifyFetch(`/search?q=${encodeURIComponent(queryStr)}&type=track`);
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
    resultsEl.innerHTML = "<div class='status'>Enter a song, artist, or mood to curate a station.</div>";
    controlsEl.style.display = "none";
    return;
  }

  resultsEl.innerHTML = "<div class='status'>Curating a large clean station...</div>";
  controlsEl.style.display = "none";
  extendWave = 0;

  try {
    const seedArtist = (seedTrack && isCleanTrack(seedTrack) && seedTrack.artists?.[0]?.name) || "";
    const queries = [trimmed];
    if (seedArtist) {
      queries.push(seedArtist, `${seedArtist} acoustic`, `${seedArtist} live`, `${seedArtist} alternative`);
    } else {
      queries.push(`${trimmed} acoustic`, `${trimmed} mix`, `${trimmed} hits`, `${trimmed} indie`);
    }

    const responses = await Promise.all(
      queries.map((q) => fetchCleanTracksForQuery(q).catch(() => ({ clean: [], hiddenCount: 0 })))
    );

    const seenUris = new Set();
    const stationTracks = [];

    if (seedTrack && isCleanTrack(seedTrack)) {
      seenUris.add(seedTrack.uri);
      stationTracks.push(seedTrack);
    }

    responses.forEach((res) => {
      res.clean.forEach((tr) => {
        if (isCleanTrack(tr) && !seenUris.has(tr.uri)) {
          seenUris.add(tr.uri);
          stationTracks.push(tr);
        }
      });
    });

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
  const activeTrackArtist = currentPlayingTrack?.artists?.[0]?.name || "";
  const activeTrackTitle = currentPlayingTrack?.name || "";
  const baseQuery =
    curatedStationQuery ||
    activeTrackArtist ||
    activeTrackTitle ||
    document.getElementById("radio-input").value.trim();
  if (!baseQuery) return;

  isExtendingStation = true;
  extendWave += 1;
  setStatus("Searching for more clean songs...");

  const waveTerms = [
    "acoustic",
    "alternative",
    "rock",
    "indie",
    "pop",
    "chill",
    "throwback",
    "sessions",
    "unplugged",
    "favorites"
  ];
  const term = waveTerms[(extendWave - 1) % waveTerms.length];
  const candidateQueries = [
    `${baseQuery} ${term}`,
    `${term} ${baseQuery}`,
    baseQuery
  ];

  try {
    const results = await Promise.all(
      candidateQueries.map((q) => fetchCleanTracksForQuery(q).catch(() => ({ clean: [], hiddenCount: 0 })))
    );

    const existingUris = new Set(curatedStationTracks.map((t) => t.uri));
    const newlyAdded = [];

    results.forEach((res) => {
      res.clean.forEach((tr) => {
        if (isCleanTrack(tr) && !existingUris.has(tr.uri)) {
          existingUris.add(tr.uri);
          curatedStationTracks.push(tr);
          newlyAdded.push(tr);
        }
      });
    });

    const activeDev = getActiveTargetDeviceId();
    if (newlyAdded.length > 0) {
      indexTracks(newlyAdded);
      if (document.getElementById("radio-view").style.display !== "none") {
        renderRadioStationList();
      }
      setStatus(`Added ${newlyAdded.length} clean songs (${curatedStationTracks.length} total in station)`);

      if (appendAndPlayRemaining && activeDev) {
        const currentUri = player ? (await player.getCurrentState())?.track_window?.current_track?.uri : (currentPlayingTrack && currentPlayingTrack.uri);
        const currentIdx = resolveQueueIndex(curatedStationTracks, currentUri, activeQueueIndex);
        const startPos = Math.max(0, currentIdx);
        const updatedTracks = curatedStationTracks.slice();
        activeQueueTracks = updatedTracks;
        activeQueueIndex = startPos;
        renderNextThreeSongs(player ? await player.getCurrentState() : null);
        await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(activeDev)}`, {
          method: "PUT",
          body: JSON.stringify({
            uris: updatedTracks.slice(startPos, startPos + 100).map((t) => t.uri),
            offset: { position: 0 },
          }),
        });
      }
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
  if (!currentUserId) {
    try {
      const profile = await spotifyFetch("/me");
      currentUserId = profile && profile.id;
    } catch (err) {
      showError("Could not verify account ID: " + err.message);
      return;
    }
  }
  if (!currentUserId) {
    showError("Missing Spotify user ID to create playlist.");
    return;
  }

  try {
    const created = await spotifyFetch(`/users/${encodeURIComponent(currentUserId)}/playlists`, {
      method: "POST",
      body: JSON.stringify({
        name: curatedStationTitle || "Curated Radio",
        public: false,
        description: "Curated in Clean Play",
      }),
    });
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
  await stopRssPlaybackIfActive();
  const activeDev = getActiveTargetDeviceId();
  if (!activeDev) {
    showError("Audio player is not ready yet. Check the status line above or tap Retry Audio.");
    return;
  }
  try {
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
    const startIdx = offsetIndex || 0;
    activeQueueTracks = normalized.slice();
    activeQueueIndex = startIdx;
    const uris = normalized.slice(startIdx, startIdx + 100).map((t) => t.uri).filter(Boolean);

    if (normalized[startIdx]) {
      currentPlayingTrack = normalized[startIdx];
      recordRecentlyPlayed(normalized[startIdx]);
    }

    renderNextThreeSongs({ track_window: { current_track: normalized[startIdx] } });

    await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(activeDev)}`, {
      method: "PUT",
      body: JSON.stringify({
        uris,
        offset: { position: 0 },
      }),
    });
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
      name: "Clean Play",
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
      setStatus("Step 3/3: Ready to play");
      document.getElementById("player-bar").style.display = "flex";
      applyNext3CollapseState();
      startSeekPolling();
    });

    player.addListener("not_ready", () => {
      deviceId = null;
      lyricAutoMutedActive = false;
      isConnectingPlayer = false;
      document.getElementById("retry-audio-btn").style.display = "inline-block";
      setStatus("Player went offline — tap Retry Audio");
    });

    player.addListener("player_state_changed", (state) => {
      if (!state || currentRssEpisodeObj) return;
      isPaused = state.paused;
      shuffleEnabled = Boolean(state.shuffle);
      if (state.repeat_mode === 0) repeatMode = "off";
      else if (state.repeat_mode === 1) repeatMode = "context";
      else if (state.repeat_mode === 2) repeatMode = "track";

      updateShuffleButton();
      updateRepeatButton();
      setPlayPauseButtonState(isPaused);
      const current = state.track_window.current_track;
      if (current) {
        currentPlayingTrack = current;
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
        updateSeekDisplay(currentPositionMs, currentDurationMs);
        updateMediaSessionPlaybackState(isPaused, currentPositionMs, currentDurationMs);
        evaluateSyncedLyricAutoMute(currentPositionMs);

        renderNextThreeSongs(state);
        checkPlaylistEndAutoRadio(state);

        if (autoExtendEnabled && curatedStationTracks.length > 0 && current.uri && !isEpisodeUri(current.uri)) {
          const idx = resolveQueueIndex(curatedStationTracks, current.uri, activeQueueIndex);
          if (idx !== -1 && idx >= curatedStationTracks.length - 3) {
            extendCuratedStation(true);
          }
        }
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
