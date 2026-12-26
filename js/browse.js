// =========================================================
// Browse Tab — Recent Device Play Sets + Personalized & Popular Categories
// =========================================================

const BROWSE_CATEGORY_CATALOG = [
  { id: "90s", title: "90s Hits", sub: "Alternative, rock & pop", query: "90s", tag: "Era", accent: "#22c55e", buckets: ["indie", "rock", "pop"], decades: [1990], popular: true },
  { id: "80s", title: "80s Classics", sub: "Synth, rock & iconic hits", query: "80s", tag: "Era", accent: "#ec4899", buckets: ["rock", "pop"], decades: [1980], popular: true },
  { id: "oldies", title: "Oldies (50s–70s)", sub: "Timeless golden classics", query: "oldies", tag: "Era", accent: "#f59e0b", buckets: ["rock", "r&b"], decades: [1950, 1960, 1970], popular: true },
  { id: "2000s", title: "2000s Throwbacks", sub: "2000s rock, alt & pop", query: "2000s", tag: "Era", accent: "#3b82f6", buckets: ["indie", "rock", "pop"], decades: [2000], popular: true },
  { id: "classic-rock", title: "Classic Rock", sub: "Guitar anthems & legends", query: "classic rock", tag: "Genre", accent: "#ef4444", buckets: ["rock"], decades: [1970, 1980], popular: true },
  { id: "acoustic", title: "Acoustic & Chill", sub: "Unplugged & mellow vibes", query: "acoustic", tag: "Mood", accent: "#14b8a6", buckets: ["folk", "indie"], decades: [], popular: true },
  { id: "indie", title: "Indie & Alternative", sub: "Alt-rock & indie favorites", query: "indie alternative", tag: "Genre", accent: "#8b5cf6", buckets: ["indie", "rock"], decades: [1990, 2000, 2010], popular: true },
  { id: "pop", title: "Clean Pop Hits", sub: "Upbeat mainstream favorites", query: "pop", tag: "Genre", accent: "#f43f5e", buckets: ["pop"], decades: [2010, 2020], popular: true },
  { id: "country", title: "Country", sub: "Classic & modern country", query: "country", tag: "Genre", accent: "#d97706", buckets: ["country", "folk"], decades: [], popular: true },
  { id: "instrumental", title: "Instrumental & Focus", sub: "Piano, guitar & study music", query: "instrumental", tag: "Mood", accent: "#06b6d4", buckets: ["classical", "electronic"], decades: [], popular: true },
  { id: "christian", title: "Christian & Worship", sub: "Uplifting contemporary & praise", query: "christian", tag: "Genre", accent: "#10b981", buckets: ["christian"], decades: [], popular: true },
  { id: "jazz", title: "Jazz & Blues", sub: "Smooth jazz, swing & blues", query: "jazz", tag: "Genre", accent: "#6366f1", buckets: ["jazz", "blues"], decades: [], popular: true },
  { id: "rnb-soul", title: "Soul & Motown", sub: "Classic soul, funk & R&B", query: "motown soul", tag: "Genre", accent: "#eab308", buckets: ["r&b"], decades: [1960, 1970], popular: false },
  { id: "folk", title: "Folk & Americana", sub: "Storytelling & acoustic roots", query: "folk", tag: "Genre", accent: "#84cc16", buckets: ["folk", "country"], decades: [], popular: false },
  { id: "soundtrack", title: "Movie Soundtracks", sub: "Epic film scores & themes", query: "soundtrack", tag: "Mood", accent: "#a855f7", buckets: ["soundtrack", "classical"], decades: [], popular: false },
  { id: "electronic", title: "Electronic & Synth", sub: "Chill beats & synthwave", query: "electronic", tag: "Genre", accent: "#0ea5e9", buckets: ["electronic"], decades: [], popular: false },
  { id: "workout", title: "Upbeat & Energy", sub: "Clean driving & workout mix", query: "workout", tag: "Mood", accent: "#f97316", buckets: ["rock", "pop", "electronic"], decades: [], popular: false },
  { id: "kids", title: "Kids & Family", sub: "Fun clean family sing-alongs", query: "kids", tag: "Mood", accent: "#22d3ee", buckets: ["kids"], decades: [], popular: false },
];

const browseCategoryTrackCache = new Map(); // catId -> { tracks: [], hiddenCount: 0, wave: 0, analysis }
let activeBrowseCategory = null;
window.__browseActiveCategory = null;

// Build up to 6 recent play sets for this device (falls back to recentlyPlayedTracks if play sets haven't been logged yet)
function getEffectiveRecentPlaySets(maxItems = 6) {
  const list = Array.isArray(recentPlaySets) ? recentPlaySets.slice() : [];
  const seen = new Set(list.map((p) => p.id));

  if (list.length < maxItems && Array.isArray(recentlyPlayedTracks) && recentlyPlayedTracks.length > 0) {
    for (const tr of recentlyPlayedTracks) {
      if (!tr || !tr.uri || isEpisodeUri(tr.uri) || isRssEpisodeUri(tr.uri)) continue;
      if (!isCleanTrack(tr)) continue;
      const pid = "search-song:" + tr.uri;
      if (seen.has(pid)) continue;
      seen.add(pid);
      const artist = (tr.artists || []).map((a) => a.name).join(", ");
      list.push({
        id: pid,
        kind: "search",
        title: tr.name || "Recent Song",
        subtitle: artist ? `${artist} • Recent` : "Recent Song",
        track: tr,
        query: artist || tr.name || "",
        playedAt: 0,
      });
      if (list.length >= maxItems) break;
    }
  }

  return list.slice(0, maxItems);
}

// Compute device genre/decade/artist affinity scores from local play sets, taste histogram, and recent tracks
function computeDeviceBrowseTaste() {
  const genreScores = {};
  const decadeScores = {};
  const artistScores = {};

  const addScore = (map, key, weight) => {
    const k = String(key || "").trim();
    if (!k) return;
    map[k] = (map[k] || 0) + weight;
  };

  // 1. Persisted taste histogram from real Spotify/iTunes genre lookups
  if (deviceTasteHistory) {
    Object.entries(deviceTasteHistory.genres || {}).forEach(([g, c]) => addScore(genreScores, g, Number(c) * 2));
    Object.entries(deviceTasteHistory.decades || {}).forEach(([d, c]) => addScore(decadeScores, d, Number(c) * 2));
    Object.entries(deviceTasteHistory.artists || {}).forEach(([a, c]) => addScore(artistScores, a, Number(c) * 2));
  }

  // 2. Infer genres & decades directly from recentPlaySets titles/queries (instant, zero API calls!)
  const playSets = getEffectiveRecentPlaySets(10);
  playSets.forEach((ps, idx) => {
    const recencyWeight = Math.max(1, 5 - Math.floor(idx / 2));
    const text = `${ps.title || ""} ${ps.subtitle || ""} ${ps.query || ""}`.toLowerCase();

    if (typeof GENRE_BUCKETS !== "undefined") {
      GENRE_BUCKETS.forEach((gb) => {
        if (gb.keywords.some((kw) => text.includes(kw))) {
          addScore(genreScores, gb.bucket, recencyWeight * 2);
        }
      });
    }

    const decMatches = text.match(/\b(19[5-9]0|20[0-2]0|[5-9]0s|00s)\b/g) || [];
    decMatches.forEach((m) => {
      if (m === "00s" || m === "2000") addScore(decadeScores, "2000", recencyWeight * 2);
      else if (m.length === 3 && m.endsWith("s")) addScore(decadeScores, "19" + m.slice(0, 2), recencyWeight * 2);
      else if (m.length === 4) addScore(decadeScores, m, recencyWeight * 2);
    });
    if (/\boldies\b/.test(text)) addScore(decadeScores, "1960", recencyWeight * 2);

    if (ps.track) {
      const dec = typeof extractTrackDecade === "function" ? extractTrackDecade(ps.track) : null;
      if (dec) addScore(decadeScores, String(dec), recencyWeight);
      const art = ps.track.artists && ps.track.artists[0] && ps.track.artists[0].name;
      if (art && !containsBlockedWord(art)) addScore(artistScores, art, recencyWeight);
    }
  });

  // 3. Infer decades & artists from recentlyPlayedTracks
  (recentlyPlayedTracks || []).slice(0, 12).forEach((tr, idx) => {
    if (!tr || !isMusicTrack(tr)) return;
    const w = Math.max(1, 3 - Math.floor(idx / 4));
    const dec = typeof extractTrackDecade === "function" ? extractTrackDecade(tr) : null;
    if (dec) addScore(decadeScores, String(dec), w);
    const art = tr.artists && tr.artists[0] && tr.artists[0].name;
    if (art && !containsBlockedWord(art)) addScore(artistScores, art, w);
  });

  const hasHistory =
    playSets.length > 0 ||
    Object.keys(genreScores).length > 0 ||
    Object.keys(decadeScores).length > 0 ||
    Object.keys(artistScores).length > 0;

  return { hasHistory, genreScores, decadeScores, artistScores };
}

function buildBrowseCategoryLists() {
  const taste = computeDeviceBrowseTaste();

  if (!taste.hasHistory) {
    return {
      hasHistory: false,
      recommended: [],
      explore: BROWSE_CATEGORY_CATALOG.filter((c) => c.popular).slice(0, 12),
    };
  }

  // Score catalog categories against the device's genres and decades
  const scored = BROWSE_CATEGORY_CATALOG.map((cat) => {
    let score = 0;
    (cat.buckets || []).forEach((b) => {
      if (taste.genreScores[b]) score += taste.genreScores[b] * 3;
    });
    (cat.decades || []).forEach((d) => {
      if (taste.decadeScores[String(d)]) score += taste.decadeScores[String(d)] * 2.5;
    });
    return { cat, score };
  });

  const matchedCatalog = scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.cat);

  // Build up to 2 dynamic personalized cards from top artists / top decade+genre combo
  const dynamicCards = [];
  const topGenre = Object.entries(taste.genreScores).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  const topDecade = Object.entries(taste.decadeScores).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  const topArtists = Object.entries(taste.artistScores)
    .sort((a, b) => b[1] - a[1])
    .map((x) => x[0])
    .filter((a) => a && a.length >= 2 && a.length <= 28);

  if (topGenre && topDecade && Number(topDecade) <= 2010 && !["classical", "kids"].includes(topGenre)) {
    const decLabel = Number(topDecade) >= 2000 ? `${topDecade}s` : `${String(topDecade).slice(2)}s`;
    const gLabel = typeof getBucketDisplayLabel === "function" ? getBucketDisplayLabel(topGenre) : topGenre;
    dynamicCards.push({
      id: `dyn-era-${topDecade}-${topGenre}`,
      title: `${decLabel} ${gLabel}`,
      sub: "Matched to your device history",
      query: `${decLabel} ${gLabel.split("/")[0].trim().toLowerCase()}`,
      tag: "For You",
      accent: "#22c55e",
    });
  }

  topArtists.slice(0, 2).forEach((artist, i) => {
    dynamicCards.push({
      id: `dyn-artist-${artist.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: `More Like ${artist}`,
      sub: "Similar clean songs & artists",
      query: artist,
      tag: "Artist Mix",
      accent: i === 0 ? "#38bdf8" : "#a855f7",
      isArtistMix: true,
    });
  });

  const recIds = new Set();
  const recommended = [];
  for (const card of [...dynamicCards, ...matchedCatalog]) {
    if (recIds.has(card.id)) continue;
    recIds.add(card.id);
    recommended.push(card);
    if (recommended.length >= 8) break;
  }

  // If history was sparse (e.g. 1 song without genre tags), top up with popular picks
  if (recommended.length < 4) {
    for (const c of BROWSE_CATEGORY_CATALOG) {
      if (recIds.has(c.id)) continue;
      recIds.add(c.id);
      recommended.push(c);
      if (recommended.length >= 6) break;
    }
  }

  const explore = BROWSE_CATEGORY_CATALOG.filter((c) => !recIds.has(c.id)).slice(0, 10);
  return { hasHistory: true, recommended, explore };
}

function getPlaySetBadgeLabel(kind) {
  if (kind === "playlist") return "Playlist";
  if (kind === "radio") return "Radio";
  if (kind === "search") return "Search";
  if (kind === "browse") return "Browse";
  return "Recent";
}

async function replayRecentPlaySet(ps) {
  if (!ps) return;
  clearError();

  if (ps.kind === "playlist" && ps.playlistId) {
    setActiveTab("playlists", { skipLoad: true });
    await loadPlaylistTracks(ps.playlistId, ps.playlistName || ps.title, ps.playlistUri || null);
    if (currentPlaylistTracks.length > 0) {
      await playPlaylistCollection(currentPlaylistUri, currentPlaylistTracks, 0, false);
    }
    return;
  }

  if (ps.kind === "search" && ps.track && ps.track.uri) {
    await playSearchedSongAsStation(ps.track);
    return;
  }

  if (ps.kind === "browse" && ps.query) {
    const found = BROWSE_CATEGORY_CATALOG.find((c) => c.id === ps.categoryId) || {
      id: ps.categoryId || ("browse-" + ps.query.toLowerCase()),
      title: ps.title,
      sub: ps.subtitle || "Category",
      query: ps.query,
      tag: "Browse",
      accent: "#22c55e",
    };
    await openBrowseCategory(found, true);
    return;
  }

  if (ps.query) {
    setActiveTab("radio", { skipFocus: true });
    document.getElementById("radio-input").value = ps.query;
    await curateRadioStation(ps.query, ps.stationTitle || ps.title);
    if (curatedStationTracks.length > 0) {
      await playTrackList(curatedStationTracks, 0, { preserveStation: true });
    }
  }
}

function renderBrowseView() {
  const homeEl = document.getElementById("browse-home");
  const detailEl = document.getElementById("browse-category-detail");
  if (!homeEl || !detailEl) return;

  activeBrowseCategory = null;
  window.__browseActiveCategory = null;
  detailEl.style.display = "none";
  homeEl.style.display = "block";
  homeEl.innerHTML = "";

  // 1. Recent Play Sets ("Jump Back In") — only shown if device has history
  const playSets = getEffectiveRecentPlaySets(6);
  if (playSets.length > 0) {
    const secHead = document.createElement("div");
    secHead.className = "browse-section-head";
    secHead.innerHTML = `<h2 class="browse-section-title">Jump Back In</h2><span class="browse-section-sub">Recent on this device</span>`;
    homeEl.appendChild(secHead);

    const grid = document.createElement("div");
    grid.className = "playset-grid";
    playSets.forEach((ps) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "playset-card secondary";
      card.innerHTML = `
        <div class="playset-card-top">
          <span class="playset-badge">${escapeHtml(getPlaySetBadgeLabel(ps.kind))}</span>
          <span class="playset-play-icon" aria-hidden="true">&#9654;</span>
        </div>
        <div class="playset-title">${escapeHtml(ps.title)}</div>
        <div class="playset-sub">${escapeHtml(ps.subtitle || "Tap to play")}</div>
      `;
      card.onclick = () => replayRecentPlaySet(ps);
      grid.appendChild(card);
    });
    homeEl.appendChild(grid);
  }

  // 2. Personalized or Popular Categories
  const { hasHistory, recommended, explore } = buildBrowseCategoryLists();

  const renderCategorySection = (heading, subText, cats) => {
    if (!cats || !cats.length) return;
    const head = document.createElement("div");
    head.className = "browse-section-head";
    head.innerHTML = `<h2 class="browse-section-title">${escapeHtml(heading)}</h2>${subText ? `<span class="browse-section-sub">${escapeHtml(subText)}</span>` : ""}`;
    homeEl.appendChild(head);

    const catGrid = document.createElement("div");
    catGrid.className = "browse-cat-grid";
    cats.forEach((cat) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "browse-cat-card secondary";
      tile.style.setProperty("--cat-accent", cat.accent || "var(--accent)");
      tile.innerHTML = `
        <div class="browse-cat-tag">${escapeHtml(cat.tag || "Browse")}</div>
        <div class="browse-cat-title">${escapeHtml(cat.title)}</div>
        <div class="browse-cat-sub">${escapeHtml(cat.sub || "")}</div>
      `;
      tile.onclick = () => openBrowseCategory(cat, false);
      catGrid.appendChild(tile);
    });
    homeEl.appendChild(catGrid);
  };

  if (hasHistory) {
    renderCategorySection("Picked For You", "Based on this device's listening", recommended);
    renderCategorySection("Explore More Genres & Eras", "Try something new", explore);
  } else {
    renderCategorySection("Popular Genres & Eras", "Tap any category to browse & play", explore);
  }
}

async function fetchBrowseCategoryWave(cat, stateObj) {
  const analysis = stateObj.analysis;
  const reqs = buildSearchRequestsForWave(analysis, stateObj.wave);
  const batches = await Promise.all(reqs);
  const existingKeys = new Set(stateObj.tracks.map(getTrackDedupKey));
  let added = 0;

  batches.forEach((batch) => {
    (batch || []).forEach((track) => {
      if (!track || !track.uri) return;
      if (!isCleanTrack(track)) {
        stateObj.hiddenCount += 1;
        return;
      }
      const key = getTrackDedupKey(track);
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      stateObj.tracks.push(track);
      added += 1;
    });
  });

  indexTracks(stateObj.tracks);
  stateObj.wave += 1;
  stateObj.canLoadMore = added > 0 && stateObj.wave < 4;
}

function renderBrowseCategoryTracks(cat, stateObj) {
  const listEl = document.getElementById("browse-cat-results");
  if (!listEl) return;
  listEl.innerHTML = "";

  const tracks = stateObj.tracks || [];
  if (!tracks.length) {
    listEl.innerHTML = `<div class="status">No clean songs found for "${escapeHtml(cat.title)}" right now.</div>`;
    return;
  }

  const playCategoryList = async (startIdx, shuffleMode) => {
    let ordered = tracks.slice();
    if (shuffleMode && ordered.length > 1) {
      for (let i = ordered.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
      }
      startIdx = 0;
    }
    recordRecentPlaySet({
      id: "browse:" + cat.id,
      kind: "browse",
      title: cat.title,
      subtitle: `${cat.tag || "Browse"} • ${tracks.length} songs`,
      query: cat.query,
      categoryId: cat.id,
    });
    await playTrackList(ordered, startIdx, { sourceType: "station" });
  };

  const actions = document.createElement("div");
  actions.className = "browse-cat-actions";
  const playBtn = document.createElement("button");
  playBtn.textContent = `Play ${cat.title}`;
  playBtn.onclick = () => playCategoryList(0, false);

  const shufBtn = document.createElement("button");
  shufBtn.className = "secondary";
  shufBtn.textContent = "Shuffle";
  shufBtn.onclick = () => playCategoryList(0, true);

  actions.appendChild(playBtn);
  actions.appendChild(shufBtn);
  listEl.appendChild(actions);

  const note = document.createElement("div");
  note.className = "status";
  note.style.marginBottom = "8px";
  const hiddenTxt = stateObj.hiddenCount > 0 ? ` • ${stateObj.hiddenCount} explicit hidden` : "";
  note.textContent = `${tracks.length} clean songs ready${hiddenTxt}`;
  listEl.appendChild(note);

  tracks.forEach((track, idx) => {
    const artists = (track.artists || []).map((a) => a.name).join(", ");
    const primaryArtist = (track.artists && track.artists[0] && track.artists[0].name) || "";
    const editBadge = isOfficialCleanEdit(track) ? " • Clean Edit" : "";
    const row = document.createElement("div");
    row.className = "list-item";
    row.innerHTML = `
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
    const playFromHere = () => playCategoryList(idx, false);
    row.querySelector(".item-main").onclick = playFromHere;
    row.querySelector(".play-btn").onclick = playFromHere;
    row.querySelector(".radio-btn").onclick = (e) => {
      e.stopPropagation();
      openRadioFromSong(track, primaryArtist);
    };
    row.querySelector(".add-btn").onclick = (e) => {
      e.stopPropagation();
      openAddToPlaylistModal(track);
    };
    listEl.appendChild(row);
  });

  if (stateObj.canLoadMore) {
    const moreBtn = document.createElement("button");
    moreBtn.className = "secondary";
    moreBtn.style.width = "100%";
    moreBtn.style.marginTop = "6px";
    moreBtn.textContent = stateObj.isLoading ? "Loading more..." : "Load More Songs";
    moreBtn.disabled = Boolean(stateObj.isLoading);
    moreBtn.onclick = async () => {
      if (stateObj.isLoading) return;
      stateObj.isLoading = true;
      renderBrowseCategoryTracks(cat, stateObj);
      try {
        await fetchBrowseCategoryWave(cat, stateObj);
      } catch (e) {}
      stateObj.isLoading = false;
      renderBrowseCategoryTracks(cat, stateObj);
    };
    listEl.appendChild(moreBtn);
  }
}

async function openBrowseCategory(cat, autoPlay = false, skipHistory = false) {
  if (!cat) return;
  clearError();
  activeBrowseCategory = cat;
  window.__browseActiveCategory = cat;

  if (!skipHistory && typeof pushViewHistoryState === "function") {
    pushViewHistoryState({ tab: "browse", level: "category", categoryId: cat.id });
  }

  const homeEl = document.getElementById("browse-home");
  const detailEl = document.getElementById("browse-category-detail");
  const titleEl = document.getElementById("browse-cat-heading");
  const resultsEl = document.getElementById("browse-cat-results");
  if (!homeEl || !detailEl || !titleEl || !resultsEl) return;

  homeEl.style.display = "none";
  detailEl.style.display = "block";
  titleEl.textContent = cat.title;

  let cached = browseCategoryTrackCache.get(cat.id);
  if (cached && cached.tracks.length > 0) {
    renderBrowseCategoryTracks(cat, cached);
    if (autoPlay) {
      await playTrackList(cached.tracks, 0, { sourceType: "station" });
    }
    return;
  }

  resultsEl.innerHTML = `<div class="status">Finding clean ${escapeHtml(cat.title)} songs...</div>`;

  try {
    const analysis = analyzeSearchQuery(cat.query);
    const stateObj = {
      analysis,
      tracks: [],
      hiddenCount: 0,
      wave: 0,
      canLoadMore: true,
      isLoading: false,
    };
    await fetchBrowseCategoryWave(cat, stateObj);
    if (stateObj.tracks.length < 10 && stateObj.canLoadMore) {
      await fetchBrowseCategoryWave(cat, stateObj);
    }
    browseCategoryTrackCache.set(cat.id, stateObj);
    // Only render if user is still viewing this category
    if (activeBrowseCategory && activeBrowseCategory.id === cat.id) {
      renderBrowseCategoryTracks(cat, stateObj);
      if (autoPlay && stateObj.tracks.length > 0) {
        await playTrackList(stateObj.tracks, 0, { sourceType: "station" });
      }
    }
  } catch (err) {
    if (activeBrowseCategory && activeBrowseCategory.id === cat.id) {
      resultsEl.innerHTML = `<div class="status">Could not load ${escapeHtml(cat.title)} right now.</div>`;
    }
    showError("Browse category failed: " + err.message);
  }
}

function closeBrowseCategory() {
  renderBrowseView();
}
