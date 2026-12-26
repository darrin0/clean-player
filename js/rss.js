// =========================================================
// RSS & Atom Podcast Discovery, Filtering & HTML5 Audio
// =========================================================

function isRssFeedFavorited(feedUrl) {
  if (!feedUrl) return false;
  return savedRssFeeds.some((f) => f.feedUrl === feedUrl);
}

function updateRssStarButton() {
  const btn = document.getElementById("rss-star-btn");
  if (!btn) return;
  const target = selectedRssFeed || currentRssShows[0] || null;
  const fav = target ? isRssFeedFavorited(target.feedUrl) : (rssViewLevel === "feeds" && savedRssFeeds.length > 0);
  btn.textContent = fav ? "★" : "☆";
  btn.className = fav ? "active-toggle star-btn" : "secondary star-btn";
  btn.title = fav ? "Favorited RSS feed (tap to view/toggle)" : "Favorite RSS feed";
}

function syncRssNavButtons() {
  const backBtn = document.getElementById("rss-back-btn");
  const openBtn = document.getElementById("rss-open-btn");
  if (rssViewLevel === "episodes") {
    backBtn.style.display = "inline-block";
    openBtn.style.display = "none";
  } else {
    backBtn.style.display = "none";
    openBtn.style.display = selectedRssFeed ? "inline-block" : "none";
  }
  updateRssStarButton();
}

function updateSpeedButton() {
  const btn = document.getElementById("speed-btn");
  if (!btn) return;
  btn.textContent = `Speed: ${podcastPlaybackRate.toFixed(2).replace(/\.00$/, ".0")}x`;
  btn.className = podcastPlaybackRate > 1.0 ? "active-toggle" : "secondary";
  btn.style.display = currentRssEpisodeObj ? "inline-block" : "none";
}

function applyRssAudioSpeed() {
  if (rssAudio) {
    rssAudio.playbackRate = podcastPlaybackRate;
    rssAudio.defaultPlaybackRate = podcastPlaybackRate;
  }
}

function cyclePodcastSpeed() {
  const idx = PODCAST_SPEED_STEPS.indexOf(podcastPlaybackRate);
  const nextRate = PODCAST_SPEED_STEPS[(idx + 1) % PODCAST_SPEED_STEPS.length];
  podcastPlaybackRate = nextRate;
  savePodcastSpeedToStorage(nextRate);
  applyRssAudioSpeed();
  updateSpeedButton();
  if (currentRssEpisodeObj) {
    document.getElementById("track-artist").textContent =
      `${currentRssEpisodeObj.artists?.[0]?.name || "RSS Podcast"} • ${podcastPlaybackRate}x`;
    updateMediaSessionPlaybackState(isPaused, currentPositionMs, currentDurationMs);
  }
  setStatus(`Podcast playback speed set to ${nextRate.toFixed(2).replace(/\.00$/, ".0")}x`);
}

// Fetch an RSS/Atom XML feed via the dedicated Cloudflare Worker first, falling back to direct fetch and public CORS proxies
async function fetchTextWithCorsFallback(url) {
  const looksLikeFeed = (body) =>
    body && body.trim() && (body.includes("<rss") || body.includes("<feed") || body.includes("<channel"));

  try {
    const res = await fetch(`${RSS_PROXY_URL}/?url=${encodeURIComponent(url)}`);
    if (res.ok) {
      const body = await res.text();
      if (looksLikeFeed(body)) return body;
    }
  } catch (e) {}

  try {
    const direct = await fetch(url);
    if (direct.ok) {
      const txt = await direct.text();
      if (looksLikeFeed(txt)) return txt;
    }
  } catch (e) {}

  const proxies = [
    {
      reqUrl: `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
      parse: async (r) => await r.text(),
    },
    {
      reqUrl: `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`,
      parse: async (r) => {
        const j = await r.json();
        return j && typeof j.contents === "string" ? j.contents : "";
      },
    },
    {
      reqUrl: `https://corsproxy.io/?${encodeURIComponent(url)}`,
      parse: async (r) => await r.text(),
    },
    {
      reqUrl: `https://cors.eu.org/${url}`,
      parse: async (r) => await r.text(),
    },
  ];

  for (const p of proxies) {
    try {
      const res = await fetch(p.reqUrl);
      if (!res.ok) continue;
      const body = await p.parse(res);
      if (looksLikeFeed(body)) return body;
    } catch (e) {}
  }

  throw new Error(
    "Could not fetch RSS feed via Cloudflare Worker (clean-play-rss.tvstandselect.workers.dev) or fallbacks. Make sure you entered an XML RSS/Atom feed URL, not an open.spotify.com link."
  );
}

// Parse RSS 2.0 or Atom XML into a normalized show/episode structure while filtering out explicit or blocked items
function parseRssFeedXml(xmlText, feedUrl) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Invalid RSS/Atom XML format.");
  }

  const channel = doc.querySelector("channel");
  const atomFeed = !channel ? doc.querySelector("feed") : null;
  if (!channel && !atomFeed) {
    throw new Error("RSS channel or Atom feed not found.");
  }

  const root = channel || atomFeed;
  const isAtom = Boolean(atomFeed);

  const showTitle = (root.querySelector(":scope > title")?.textContent || "RSS Podcast").trim();
  const author = (
    root.querySelector(":scope > author > name")?.textContent ||
    root.querySelector(":scope > author")?.textContent ||
    root.getElementsByTagName("itunes:author")[0]?.textContent ||
    ""
  ).trim();
  const feedExplicit =
    root.getElementsByTagName("itunes:explicit")[0]?.textContent ||
    root.getElementsByTagName("googleplay:explicit")[0]?.textContent ||
    "false";
  const categories = Array.from(root.getElementsByTagName("itunes:category"))
    .concat(Array.from(root.querySelectorAll(":scope > category")))
    .map((el) => el.getAttribute("text") || el.getAttribute("term") || el.textContent || "");

  if (!isSafePodcastMetadata({
    explicit: feedExplicit,
    title: showTitle,
    author,
    categories,
  })) {
    throw new Error("Feed blocked by Clean Music's content filter.");
  }

  const items = isAtom
    ? Array.from(root.querySelectorAll(":scope > entry"))
    : Array.from(root.querySelectorAll(":scope > item"));

  let skippedCount = 0;
  const cleanEpisodes = [];

  items.forEach((item, idx) => {
    let audioUrl = "";
    if (isAtom) {
      const encLink = item.querySelector('link[rel="enclosure"][href]') || item.querySelector('link[type^="audio"][href]');
      audioUrl = encLink?.getAttribute("href") || "";
    } else {
      const enclosure = item.querySelector("enclosure");
      audioUrl = enclosure?.getAttribute("url") || "";
    }
    if (!audioUrl) return;

    const epTitle = (item.querySelector("title")?.textContent || `Episode ${idx + 1}`).trim();
    const epExplicit =
      item.getElementsByTagName("itunes:explicit")[0]?.textContent ||
      item.getElementsByTagName("googleplay:explicit")[0]?.textContent ||
      "false";
    const pubDate = (
      item.querySelector("pubDate")?.textContent ||
      item.querySelector("published")?.textContent ||
      item.querySelector("updated")?.textContent ||
      "—"
    ).trim();
    const durRaw = (item.getElementsByTagName("itunes:duration")[0]?.textContent || "").trim();

    let durationMs = 0;
    if (/^\d+$/.test(durRaw)) {
      durationMs = Number(durRaw) * 1000;
    } else if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(durRaw)) {
      const parts = durRaw.split(":").map(Number);
      const secs = parts.length === 3
        ? parts[0] * 3600 + parts[1] * 60 + parts[2]
        : parts[0] * 60 + parts[1];
      durationMs = secs * 1000;
    }

    if (!isSafePodcastMetadata({
      explicit: epExplicit,
      title: epTitle,
      author: showTitle,
      categories,
    })) {
      skippedCount += 1;
      return;
    }

    // Use a deterministic URI derived from audioUrl so resume positions survive feed refreshes
    const safeId = `rss:episode:${btoa(unescape(encodeURIComponent(audioUrl))).slice(0, 48)}`;
    cleanEpisodes.push({
      uri: safeId,
      audioUrl,
      feedUrl,
      name: epTitle,
      artists: [{ name: showTitle }],
      album: {
        name: showTitle,
        release_date: pubDate,
      },
      duration_ms: durationMs,
      explicit: false,
    });
  });

  return {
    show: {
      id: feedUrl,
      name: showTitle,
      publisher: author || "RSS Feed",
      feedUrl,
      total_episodes: cleanEpisodes.length,
      explicit: false,
    },
    episodes: cleanEpisodes,
    skippedCount,
  };
}

// Lazily create a shared HTML5 <audio> element for RSS podcasts with resume-position persistence
function ensureRssAudioElement() {
  if (rssAudio) return rssAudio;
  rssAudio = new Audio();
  rssAudio.preload = "metadata";

  rssAudio.addEventListener("loadedmetadata", () => {
    if (!currentRssEpisodeObj) return;
    currentDurationMs = Number.isFinite(rssAudio.duration) && rssAudio.duration > 0
      ? rssAudio.duration * 1000
      : (currentRssEpisodeObj.duration_ms || 0);

    // Restore saved playback timestamp if the user previously listened partway through this episode
    const savedSec = getRssResumeSeconds(currentRssEpisodeObj.uri);
    const maxSec = Number.isFinite(rssAudio.duration) && rssAudio.duration > 15 ? rssAudio.duration - 10 : Infinity;
    if (savedSec >= 5 && savedSec < maxSec && rssAudio.currentTime < 3) {
      try {
        rssAudio.currentTime = savedSec;
        setStatus(`Resumed RSS episode at ${formatDuration(savedSec * 1000)} (${podcastPlaybackRate}x)`);
      } catch (e) {}
    }

    currentPositionMs = (rssAudio.currentTime || 0) * 1000;
    updateSeekDisplay(currentPositionMs, currentDurationMs);
    applyRssAudioSpeed();
    updateMediaSessionPlaybackState(rssAudio.paused, currentPositionMs, currentDurationMs);
  });

  rssAudio.addEventListener("timeupdate", () => {
    if (!currentRssEpisodeObj || isSeeking) return;
    currentPositionMs = (rssAudio.currentTime || 0) * 1000;
    if (Number.isFinite(rssAudio.duration) && rssAudio.duration > 0) {
      currentDurationMs = rssAudio.duration * 1000;
    }
    updateSeekDisplay(currentPositionMs, currentDurationMs);

    const now = Date.now();
    if (now - lastRssResumeSaveMs >= 3000) {
      lastRssResumeSaveMs = now;
      saveRssResumePosition(currentRssEpisodeObj.uri, rssAudio.currentTime);
    }
  });

  rssAudio.addEventListener("play", () => {
    if (!currentRssEpisodeObj) return;
    isPaused = false;
    applyRssAudioSpeed();
    setPlayPauseButtonState(false);
    updateMediaSessionPlaybackState(false, currentPositionMs, currentDurationMs);
  });

  rssAudio.addEventListener("pause", () => {
    if (!currentRssEpisodeObj) return;
    isPaused = true;
    saveRssResumePosition(currentRssEpisodeObj.uri, rssAudio.currentTime);
    setPlayPauseButtonState(true);
    updateMediaSessionPlaybackState(true, currentPositionMs, currentDurationMs);
  });

  rssAudio.addEventListener("ended", () => {
    if (!currentRssEpisodeObj) return;
    saveRssResumePosition(currentRssEpisodeObj.uri, 0); // Clear saved timestamp once finished
    isPaused = true;
    setPlayPauseButtonState(true);
    updateMediaSessionPlaybackState(true, 0, currentDurationMs);
    playNextRssEpisode();
  });

  rssAudio.addEventListener("error", () => {
    if (!currentRssEpisodeObj) return;
    showError("Could not stream RSS audio episode.");
  });

  return rssAudio;
}

async function stopRssPlaybackIfActive() {
  if (rssAudio) {
    try {
      if (currentRssEpisodeObj && rssAudio.currentTime > 0) {
        saveRssResumePosition(currentRssEpisodeObj.uri, rssAudio.currentTime);
      }
      rssAudio.pause();
      rssAudio.removeAttribute("src");
      rssAudio.load();
    } catch (e) {}
  }
  currentRssEpisodeObj = null;
  updateSpeedButton();
}

async function playRssEpisode(episode, index = -1) {
  clearError();
  if (!episode || !episode.audioUrl) return;
  const blockReason = typeof getStudioPlaybackBlockReason === "function" ? getStudioPlaybackBlockReason() : "";
  if (blockReason) {
    showError(blockReason);
    return;
  }
  if (
    typeof studioFamilyState !== "undefined" &&
    studioFamilyState.paired &&
    studioFamilyState.policy?.music?.podcastsAllowed === false
  ) {
    showError("Podcasts are turned off for your profile in Clean Studio Parent Portal.");
    return;
  }
  if (!isSafePodcastMetadata({
    explicit: episode.explicit,
    title: episode.name,
    author: episode.artists?.[0]?.name || "",
  })) {
    if (typeof reportStudioMusicEvent === "function") {
      reportStudioMusicEvent({
        severity: "block",
        category: "blocked_podcast",
        summary: `Blocked explicit/filtered podcast: "${episode.name || "Episode"}"`,
        detail: `Episode: ${episode.name || ""}\nAuthor: ${episode.artists?.[0]?.name || ""}`,
      });
    }
    showError("Blocked episode by Clean Music filter.");
    return;
  }

  if (player) {
    try { await player.pause(); } catch (e) {}
  }

  const audio = ensureRssAudioElement();
  if (currentRssEpisodeObj && currentRssEpisodeObj.uri !== episode.uri && audio.currentTime > 0) {
    saveRssResumePosition(currentRssEpisodeObj.uri, audio.currentTime);
  }

  currentRssEpisodeObj = episode;
  currentPlayingTrack = episode;
  setLyricStatusBadge("");
  if (typeof refreshKaraokeViewForTrack === "function") {
    refreshKaraokeViewForTrack(episode, false);
  }
  indexTracks([episode]);
  recordRecentlyPlayed(episode);
  updateMediaSessionMetadata(episode);

  if (index >= 0 && currentRssEpisodes.length > 0) {
    activeQueueTracks = currentRssEpisodes.slice();
    activeQueueIndex = index;
  }

  document.getElementById("player-bar").style.display = "flex";
  document.getElementById("track-name").textContent = episode.name;
  document.getElementById("track-artist").textContent =
    `${episode.artists?.[0]?.name || "RSS Podcast"} • ${podcastPlaybackRate}x`;

  const savedSec = getRssResumeSeconds(episode.uri);
  currentPositionMs = savedSec * 1000;
  currentDurationMs = episode.duration_ms || 0;
  updateSeekDisplay(currentPositionMs, currentDurationMs);
  updateSpeedButton();
  renderNextThreeSongs({ track_window: { current_track: episode } });

  try {
    audio.src = episode.audioUrl;
    audio.muted = isMuted;
    applyRssAudioSpeed();
    await audio.play();
    isPaused = false;
    setPlayPauseButtonState(false);
    setStatus(
      savedSec >= 5
        ? `Resuming RSS podcast at ${formatDuration(savedSec * 1000)} (${podcastPlaybackRate}x)`
        : `Playing RSS podcast at ${podcastPlaybackRate}x`
    );
  } catch (err) {
    showError("RSS episode playback failed: " + err.message);
  }
}

function playNextRssEpisode() {
  if (!currentRssEpisodeObj || !activeQueueTracks.length) return;
  const idx = resolveQueueIndex(activeQueueTracks, currentRssEpisodeObj.uri, activeQueueIndex);
  if (idx >= 0 && idx + 1 < activeQueueTracks.length) {
    const nextEp = activeQueueTracks[idx + 1];
    if (isRssEpisodeUri(nextEp.uri)) {
      playRssEpisode(nextEp, idx + 1);
    }
  }
}

function playPrevRssEpisode() {
  if (!currentRssEpisodeObj || !activeQueueTracks.length) return;
  const idx = resolveQueueIndex(activeQueueTracks, currentRssEpisodeObj.uri, activeQueueIndex);
  if (idx > 0) {
    const prevEp = activeQueueTracks[idx - 1];
    if (isRssEpisodeUri(prevEp.uri)) {
      playRssEpisode(prevEp, idx - 1);
    }
  }
}

function saveRssFeedToCache(showObj) {
  if (!showObj || !showObj.feedUrl) return;
  if (!isSafePodcastMetadata({
    explicit: showObj.explicit,
    title: showObj.name,
    author: showObj.publisher,
  })) return;
  const entry = {
    id: showObj.feedUrl,
    name: showObj.name || "RSS Podcast",
    publisher: showObj.publisher || "RSS Feed",
    feedUrl: showObj.feedUrl,
    explicit: false,
  };
  savedRssFeeds = [
    entry,
    ...savedRssFeeds.filter((f) => f.feedUrl !== entry.feedUrl),
  ].slice(0, 40);
  saveRssFeedsToStorage(savedRssFeeds);
  updateRssStarButton();
}

function toggleFavoriteRssFeed(showObj) {
  const target = showObj || selectedRssFeed || currentRssShows[0] || null;
  if (!target || !target.feedUrl) {
    loadSavedRssFeedsView();
    return;
  }
  if (isRssFeedFavorited(target.feedUrl)) {
    savedRssFeeds = savedRssFeeds.filter((f) => f.feedUrl !== target.feedUrl);
    saveRssFeedsToStorage(savedRssFeeds);
    setStatus(`Removed "${target.name}" from favorites`);
  } else {
    saveRssFeedToCache(target);
    setStatus(`Favorited "${target.name}"`);
  }
  updateRssStarButton();
  if (rssViewLevel === "feeds") {
    renderRssShowsList(currentRssShows, document.getElementById("rss-podcast-results"));
  }
}

function renderRssShowsList(shows, container) {
  container.innerHTML = "";
  if (!shows || shows.length === 0) {
    container.innerHTML = "<div class='status'>No clean RSS podcasts found. Search above or add an RSS feed URL.</div>";
    return;
  }
  shows.forEach((show) => {
    const isFav = isRssFeedFavorited(show.feedUrl);
    const div = document.createElement("div");
    div.className = "list-item";
    div.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(show.name)}</div>
        <div class="item-sub">${escapeHtml(show.publisher || "RSS Feed")}</div>
      </div>
      <div class="item-actions">
        <button class="${isFav ? "active-toggle" : "secondary"} star-row-btn" aria-label="Favorite feed">${isFav ? "★" : "☆"}</button>
        <button class="secondary open-rss-btn">In →</button>
      </div>
    `;
    div.querySelector(".item-main").onclick = () => {
      selectedRssFeed = show;
      openRssFeedEpisodes(show.feedUrl, show.name, show.publisher);
    };
    div.querySelector(".star-row-btn").onclick = (e) => {
      e.stopPropagation();
      selectedRssFeed = show;
      toggleFavoriteRssFeed(show);
    };
    div.querySelector(".open-rss-btn").onclick = () => {
      selectedRssFeed = show;
      openRssFeedEpisodes(show.feedUrl, show.name, show.publisher);
    };
    container.appendChild(div);
  });
}

function loadSavedRssFeedsView() {
  clearError();
  rssViewLevel = "feeds";
  saveNavState({ tab: "podcasts", rssSubMode: "rss", rssViewLevel: "feeds", rssSearchQuery: "", rssFeed: null });
  document.getElementById("rss-section-title").textContent = "Favorite RSS Feeds";
  currentRssShows = savedRssFeeds.slice();
  if (!selectedRssFeed && currentRssShows.length > 0) {
    selectedRssFeed = currentRssShows[0];
  }
  syncRssNavButtons();
  renderRssShowsList(currentRssShows, document.getElementById("rss-podcast-results"));
}

async function searchCleanRssPodcasts(query) {
  clearError();
  const trimmed = (query || "").trim();
  const container = document.getElementById("rss-podcast-results");
  if (!trimmed) {
    loadSavedRssFeedsView();
    return;
  }

  rssViewLevel = "feeds";
  saveNavState({ tab: "podcasts", rssSubMode: "rss", rssViewLevel: "feeds", rssSearchQuery: trimmed, rssFeed: null });
  document.getElementById("rss-section-title").textContent = `Clean RSS: "${trimmed}"`;
  container.innerHTML = "<div class='status'>Searching clean podcasts...</div>";

  try {
    const url = `https://itunes.apple.com/search?media=podcast&entity=podcast&explicit=No&term=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const results = (data && data.results) || [];

    let filteredOut = 0;
    const cleanShows = [];
    results.forEach((item) => {
      const feedUrl = item.feedUrl;
      const name = item.collectionName || item.trackName || "";
      const publisher = item.artistName || "";
      const genres = item.genres || [];

      if (!feedUrl || !isSafePodcastMetadata({
        explicit: item.collectionExplicitness === "explicit" || item.trackExplicitness === "explicit",
        title: name,
        author: publisher,
        categories: genres,
      })) {
        filteredOut += 1;
        return;
      }
      cleanShows.push({
        id: feedUrl,
        name,
        publisher,
        feedUrl,
        explicit: false,
      });
    });

    currentRssShows = cleanShows;
    selectedRssFeed = cleanShows[0] || null;
    syncRssNavButtons();
    renderRssShowsList(cleanShows, container);
    if (filteredOut > 0) {
      const note = document.createElement("div");
      note.className = "status";
      note.style.marginTop = "6px";
      note.textContent = `${filteredOut} explicit/filtered show${filteredOut === 1 ? "" : "s"} hidden`;
      container.appendChild(note);
    }
  } catch (err) {
    container.innerHTML = "";
    showError("Clean RSS search failed: " + err.message);
  }
}

async function openRssFeedEpisodes(feedUrl, fallbackName = "RSS Podcast", fallbackPublisher = "RSS Feed") {
  clearError();
  rssViewLevel = "episodes";
  selectedRssFeed = {
    id: feedUrl,
    name: fallbackName,
    publisher: fallbackPublisher,
    feedUrl,
    explicit: false,
  };
  saveNavState({ tab: "podcasts", rssSubMode: "rss", rssViewLevel: "episodes", rssFeed: selectedRssFeed });
  if (typeof pushViewHistoryState === "function") {
    pushViewHistoryState({
      tab: "podcasts",
      rssSubMode: "rss",
      level: "episodes",
      rssFeedUrl: feedUrl,
      rssFeedName: fallbackName,
      rssFeedPublisher: fallbackPublisher,
    });
  }
  document.getElementById("rss-section-title").textContent = fallbackName;
  syncRssNavButtons();
  const container = document.getElementById("rss-podcast-results");
  container.innerHTML = "<div class='status'>Loading clean RSS episodes...</div>";

  try {
    const xmlText = await fetchTextWithCorsFallback(feedUrl);
    const parsed = parseRssFeedXml(xmlText, feedUrl);
    selectedRssFeed = parsed.show;
    updateRssStarButton();

    currentRssEpisodes = parsed.episodes;
    indexTracks(parsed.episodes);
    document.getElementById("rss-section-title").textContent = parsed.show.name;
    container.innerHTML = "";

    if (parsed.skippedCount > 0) {
      const note = document.createElement("div");
      note.className = "status";
      note.style.marginBottom = "8px";
      note.textContent = `${parsed.skippedCount} explicit/filtered episode${parsed.skippedCount === 1 ? "" : "s"} hidden`;
      container.appendChild(note);
    }

    if (parsed.episodes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status";
      empty.textContent = "No clean audio episodes found in this RSS feed.";
      container.appendChild(empty);
      return;
    }

    parsed.episodes.forEach((ep, index) => {
      const durLabel = ep.duration_ms > 0 ? formatDuration(ep.duration_ms) : "RSS Audio";
      const resumeSec = getRssResumeSeconds(ep.uri);
      const subText = resumeSec >= 5 ? `${durLabel} • Resume ${formatDuration(resumeSec * 1000)}` : durLabel;
      const div = document.createElement("div");
      div.className = "list-item";
      div.innerHTML = `
        <div class="item-main">
          <div class="item-title">${escapeHtml(ep.name)}</div>
          <div class="item-sub">${escapeHtml(subText)}</div>
        </div>
        <div class="item-actions">
          <button class="secondary play-rss-btn">${resumeSec >= 5 ? "Resume" : "Play"}</button>
        </div>
      `;
      div.querySelector(".item-main").onclick = () => playRssEpisode(ep, index);
      div.querySelector(".play-rss-btn").onclick = () => playRssEpisode(ep, index);
      container.appendChild(div);
    });
  } catch (err) {
    container.innerHTML = "";
    showError("Could not load RSS feed: " + err.message);
  }
}
