// =========================================================
// UI Navigation, Theme Skins, Mobile Back Button & App Boot
// =========================================================

let isHandlingPopstate = false;
let suppressNextPopstateCount = 0;

function closeHeaderMenu(fromPopstate = false) {
  const menu = document.getElementById("header-overflow-menu");
  const btn = document.getElementById("header-menu-btn");
  if (!menu || !menu.classList.contains("open")) return;
  menu.classList.remove("open");
  if (btn) btn.setAttribute("aria-expanded", "false");
  if (typeof popModalHistoryIfTop === "function") popModalHistoryIfTop("header-overflow-menu", fromPopstate === true);
}

function toggleHeaderMenu() {
  const menu = document.getElementById("header-overflow-menu");
  const btn = document.getElementById("header-menu-btn");
  if (!menu) return;
  if (menu.classList.contains("open")) {
    closeHeaderMenu(false);
  } else {
    menu.classList.add("open");
    if (btn) btn.setAttribute("aria-expanded", "true");
    if (typeof pushModalHistoryState === "function") pushModalHistoryState("header-overflow-menu");
  }
}

function isAnyAppModalOpen() {
  const headerMenu = document.getElementById("header-overflow-menu");
  if (headerMenu && headerMenu.classList.contains("open")) return true;
  const modalIds = [
    "details-modal",
    "karaoke-modal",
    "playlist-modal",
    "create-playlist-modal",
    "rename-playlist-modal",
    "delete-playlist-modal",
    "devices-modal",
    "takeover-modal",
    "family-modal",
  ];
  return modalIds.some((id) => {
    const el = document.getElementById(id);
    return el && el.style.display === "flex";
  });
}

function closeAllModalsSilently() {
  closeHeaderMenu(true);
  closePlaylistModal(true);
  closeCreatePlaylistModal(true);
  closeRenamePlaylistModal(true);
  closeDeletePlaylistModal(true);
  closeDetailsModal(true);
  if (typeof closeKaraokeModal === "function") closeKaraokeModal(true);
  closeDevicesModal(true);
  if (typeof closeTakeoverModal === "function") closeTakeoverModal(true, "cancel");
  if (typeof closeFamilyModal === "function") closeFamilyModal(true);
}

function pushModalHistoryState(modalId) {
  if (isHandlingPopstate) return;
  try {
    const cur = history.state;
    if (cur && cur.cleanPlay && cur.kind === "modal") {
      // Switching directly from one modal to another (e.g. Details -> Add to Playlist)
      history.replaceState({ cleanPlay: true, kind: "modal", modalId }, "");
      return;
    }
    history.pushState({ cleanPlay: true, kind: "modal", modalId }, "");
  } catch (e) {}
}

function popModalHistoryIfTop(modalId, fromPopstate = false) {
  if (fromPopstate || isHandlingPopstate) return;
  try {
    const cur = history.state;
    if (cur && cur.cleanPlay && cur.kind === "modal" && (!modalId || cur.modalId === modalId)) {
      suppressNextPopstateCount += 1;
      history.back();
    }
  } catch (e) {}
}

function pushViewHistoryState(viewState) {
  if (isHandlingPopstate) return;
  try {
    const cur = history.state;
    if (
      cur && cur.cleanPlay && (cur.kind === "view" || cur.kind === "root") &&
      cur.tab === viewState.tab &&
      (cur.level || "root") === (viewState.level || "root") &&
      (cur.playlistId || null) === (viewState.playlistId || null) &&
      (cur.categoryId || null) === (viewState.categoryId || null) &&
      (cur.rssSubMode || null) === (viewState.rssSubMode || null) &&
      (cur.rssFeedUrl || null) === (viewState.rssFeedUrl || null) &&
      (cur.spotifyShowId || null) === (viewState.spotifyShowId || null)
    ) {
      return;
    }
    history.pushState({ cleanPlay: true, kind: "view", ...viewState }, "");
  } catch (e) {}
}

async function applyHistoryViewState(st) {
  if (!st || !st.cleanPlay) return;
  const targetTab = st.tab || "browse";
  const targetLevel = st.level || "root";

  if (targetTab === "browse") {
    setActiveTab("browse", { skipLoad: true, skipFocus: true, skipHistory: true });
    if (targetLevel === "category" && st.categoryId && typeof openBrowseCategory === "function") {
      const cat = (typeof BROWSE_CATEGORY_CATALOG !== "undefined" && BROWSE_CATEGORY_CATALOG.find((c) => c.id === st.categoryId))
        || window.__browseActiveCategory;
      if (cat) {
        await openBrowseCategory(cat, false, true);
        return;
      }
    }
    if (typeof renderBrowseView === "function") renderBrowseView();
    return;
  }

  if (targetTab === "playlists") {
    setActiveTab("playlists", { skipLoad: true, skipFocus: true, skipHistory: true });
    if (targetLevel === "playlist" && st.playlistId) {
      await loadPlaylistTracks(st.playlistId, st.playlistName || "Playlist", st.playlistUri || null);
    } else if (currentPlaylistId || document.getElementById("list-container").children.length === 0) {
      await loadPlaylists(false);
    }
    return;
  }

  if (targetTab === "podcasts") {
    const subMode = st.rssSubMode === "spotify" ? "spotify" : "rss";
    rssSubMode = subMode;
    setActiveTab("podcasts", { skipLoad: true, skipFocus: true, skipHistory: true });
    document.getElementById("mode-rss-podcasts-btn").className = subMode === "rss" ? "active-toggle" : "secondary";
    document.getElementById("mode-spotify-podcasts-btn").className = subMode === "spotify" ? "active-toggle" : "secondary";
    document.getElementById("rss-podcast-panel").style.display = subMode === "rss" ? "block" : "none";
    document.getElementById("spotify-podcast-panel").style.display = subMode === "spotify" ? "block" : "none";

    if (subMode === "rss") {
      if (targetLevel === "episodes" && st.rssFeedUrl) {
        await openRssFeedEpisodes(st.rssFeedUrl, st.rssFeedName || "RSS Podcast", st.rssFeedPublisher || "RSS Feed");
      } else {
        loadSavedRssFeedsView();
      }
    } else {
      if (targetLevel === "episodes" && st.spotifyShowId) {
        await loadShowEpisodes(st.spotifyShowId, st.spotifyShowName || "Podcast", st.spotifyPublisher || "");
      } else {
        podcastViewLevel = "shows";
        saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "shows", spotifyShow: null });
        document.getElementById("podcast-section-title").textContent = "Podcast Shows";
        syncSpotifyPodcastNavButtons();
        if (currentPodcastShows.length > 0) {
          renderPodcastShows(currentPodcastShows, document.getElementById("podcast-results"));
        } else {
          await loadSavedPodcasts();
        }
      }
    }
    return;
  }

  setActiveTab(targetTab, { skipFocus: true, skipHistory: true });
}

window.addEventListener("popstate", async (event) => {
  if (suppressNextPopstateCount > 0) {
    suppressNextPopstateCount -= 1;
    return;
  }

  isHandlingPopstate = true;
  try {
    // Priority 1: If any modal/menu is open, close it and stay on the current page
    if (isAnyAppModalOpen()) {
      closeAllModalsSilently();
      return;
    }

    const st = event.state;
    if (st && st.cleanPlay) {
      await applyHistoryViewState(st);
      return;
    }

    // Fallback when popping to an untagged entry while still inside a sub-page
    if (activeTabName === "browse" && window.__browseActiveCategory) {
      if (typeof closeBrowseCategory === "function") closeBrowseCategory();
    } else if (activeTabName === "playlists" && currentPlaylistId) {
      await loadPlaylists(false);
    } else if (activeTabName === "podcasts" && rssSubMode === "rss" && rssViewLevel === "episodes") {
      loadSavedRssFeedsView();
    } else if (activeTabName === "podcasts" && rssSubMode === "spotify" && podcastViewLevel === "episodes") {
      podcastViewLevel = "shows";
      saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "shows", spotifyShow: null });
      document.getElementById("podcast-section-title").textContent = "Podcast Shows";
      syncSpotifyPodcastNavButtons();
      renderPodcastShows(currentPodcastShows, document.getElementById("podcast-results"));
    } else if (activeTabName !== "browse") {
      setActiveTab("browse", { skipFocus: true, skipHistory: true });
    }
  } finally {
    isHandlingPopstate = false;
  }
});

function applySkin(skinName, customColorOverride, opts = {}) {
  const aliasMap = { girly: "rose", daylight: "light", night: "dark", blush: "rose" };
  const raw = String(skinName || "").trim().toLowerCase();
  const normalized = aliasMap[raw] || raw;
  const allowed = ["dark", "light", "sepia", "linen", "rose", "midnight", "ocean", "retro", "3d", "custom"];
  const chosen = allowed.includes(normalized) ? normalized : "dark";

  const selectEl = document.getElementById("skin-select");
  if (selectEl && selectEl.value !== chosen) {
    selectEl.value = chosen;
  }
  const controlsEl = document.getElementById("custom-skin-controls");
  const colorInputEl = document.getElementById("custom-skin-color");

  // Map "rose" to Clean Music's existing "girly" CSS selector so native styles stay intact
  const nativeDataSkin = chosen === "rose" ? "girly" : chosen;
  const hasNativeCss = ["dark", "light", "midnight", "linen", "ocean", "retro", "3d", "girly"].includes(nativeDataSkin);

  if (window.CleanStudioCustomSkin) {
    const st = window.CleanStudioCustomSkin.getState();
    const color = window.CleanStudioCustomSkin.normalizeHex(customColorOverride) || st.color;
    document.body.setAttribute("data-skin", hasNativeCss ? nativeDataSkin : "dark");
    window.CleanStudioCustomSkin.applySkin(chosen, color, {
      persist: opts.persist !== false,
      silent: Boolean(opts.silent),
      nativeOnly: hasNativeCss && chosen !== "custom",
    });
    if (colorInputEl) colorInputEl.value = color;
    if (controlsEl) controlsEl.style.display = chosen === "custom" ? "flex" : "none";
  } else {
    if (controlsEl) controlsEl.style.display = "none";
    document.body.setAttribute("data-skin", hasNativeCss ? nativeDataSkin : "dark");
  }
  try {
    localStorage.setItem(SKIN_STORAGE_KEY, chosen);
  } catch (e) {}
}

function initSavedSkin() {
  if (window.CleanStudioCustomSkin) {
    const selectEl = document.getElementById("skin-select");
    const customState = window.CleanStudioCustomSkin.getState();
    if (selectEl) window.CleanStudioCustomSkin.populateSelect(selectEl, customState.skin);
    const colorInputEl = document.getElementById("custom-skin-color");
    if (colorInputEl && customState.color) colorInputEl.value = customState.color;
    const hasUnified = Boolean(localStorage.getItem(window.CleanStudioCustomSkin.STORAGE_KEY));
    if (hasUnified || customState.active) {
      applySkin(customState.skin, customState.color, { persist: false, silent: true });
      return;
    }
  }
  let saved = "dark";
  try {
    saved = localStorage.getItem(SKIN_STORAGE_KEY) || "dark";
  } catch (e) {
    saved = "dark";
  }
  applySkin(saved, undefined, { persist: false, silent: true });
}

function registerPwaServiceWorker() {
  if ("serviceWorker" in navigator) {
    let swReloading = false;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !swReloading) {
        swReloading = true;
        window.location.reload();
      }
    });
    // Register immediately so Chrome evaluates PWA installability without waiting for external SDKs
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

let deferredPwaInstallPrompt = null;
function initPwaInstallHelper() {
  const banner = document.getElementById("pwa-install-banner");
  const textEl = document.getElementById("pwa-install-text");
  const installBtn = document.getElementById("pwa-install-now-btn");
  const dismissBtn = document.getElementById("pwa-install-dismiss-btn");
  if (!banner || !textEl || !installBtn || !dismissBtn) return;

  if (window.__cleanInstallPrompt) {
    deferredPwaInstallPrompt = window.__cleanInstallPrompt;
  }

  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const requestedInstall = new URLSearchParams(window.location.search).get("install") === "1";

  const getMusicInstallHint = () => {
    const ua = navigator.userAgent || "";
    if (/iPhone|iPad|iPod/i.test(ua)) {
      return 'To install Clean Music on iPhone/iPad: tap Share (↑) in Safari, then tap "Add to Home Screen".';
    }
    if (/Android/i.test(ua)) {
      return 'To install Clean Music: tap the menu (⋮) → "Install app". If opened from Clean Studio app, tap ⋮ → "Open in Chrome" first.';
    }
    return 'To install Clean Music: click the Install icon in your browser address bar, or open menu (⋮) → "Install Clean Music".';
  };

  const isAndroid = /Android/i.test(navigator.userAgent || "");

  const showBanner = (canPrompt) => {
    if (isStandalone) return;
    if (canPrompt && deferredPwaInstallPrompt) {
      textEl.textContent = "Install Clean Music to your home screen for standalone app mode.";
      installBtn.textContent = "Install App";
      installBtn.dataset.mode = "prompt";
      installBtn.style.display = "inline-flex";
    } else if (isAndroid) {
      textEl.textContent =
        'To install Clean Music: if you see "Open in Chrome" under ⋮ (top-right), tap it first — then tap ⋮ → "Install app".';
      installBtn.textContent = "Copy Link";
      installBtn.dataset.mode = "copy";
      installBtn.style.display = "inline-flex";
    } else {
      textEl.textContent = getMusicInstallHint();
      installBtn.style.display = "none";
    }
    banner.style.display = "flex";
  };

  const handleInstallReady = () => {
    if (window.__cleanInstallPrompt) {
      deferredPwaInstallPrompt = window.__cleanInstallPrompt;
    }
    if (deferredPwaInstallPrompt && (requestedInstall || banner.style.display === "flex")) {
      showBanner(true);
    }
  };

  window.addEventListener("clean-install-ready", handleInstallReady);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPwaInstallPrompt = event;
    window.__cleanInstallPrompt = event;
    handleInstallReady();
  });

  window.addEventListener("appinstalled", () => {
    deferredPwaInstallPrompt = null;
    window.__cleanInstallPrompt = null;
    banner.style.display = "none";
  });

  installBtn.addEventListener("click", async () => {
    if (installBtn.dataset.mode === "copy" && !deferredPwaInstallPrompt) {
      try {
        await navigator.clipboard.writeText(`${window.location.origin}/?install=1`);
        textEl.textContent = "Link copied! Open Chrome, paste into the address bar, and tap Install.";
      } catch {
        textEl.textContent = "Open clean-music.tvstandselect.workers.dev directly in Chrome to install.";
      }
      return;
    }
    if (!deferredPwaInstallPrompt) {
      showBanner(false);
      return;
    }
    const promptEvent = deferredPwaInstallPrompt;
    deferredPwaInstallPrompt = null;
    window.__cleanInstallPrompt = null;
    promptEvent.prompt();
    try {
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === "accepted") {
        banner.style.display = "none";
        return;
      }
    } catch (e) {}
    showBanner(false);
  });

  dismissBtn.addEventListener("click", () => {
    banner.style.display = "none";
  });

  if (requestedInstall && !isStandalone) {
    showBanner(Boolean(deferredPwaInstallPrompt));
  }
}

function updateNetworkBanner() {
  const banner = document.getElementById("offline-banner");
  if (!banner) return;
  banner.style.display = navigator.onLine ? "none" : "block";
}

function setActiveTab(tabName, opts = {}) {
  clearError();
  activeTabName = tabName;
  if (!opts.skipSave) {
    saveNavState({ tab: tabName });
  }
  if (!opts.skipHistory && !opts.skipSave) {
    pushViewHistoryState({ tab: tabName, level: "root", rssSubMode: tabName === "podcasts" ? rssSubMode : null });
  }
  const browseTab = document.getElementById("tab-browse-btn");
  const playlistsTab = document.getElementById("tab-playlists-btn");
  const searchTab = document.getElementById("tab-search-btn");
  const podcastsTab = document.getElementById("tab-podcasts-btn");
  const radioTab = document.getElementById("tab-radio-btn");
  const recentTab = document.getElementById("tab-recent-btn");

  const browseView = document.getElementById("browse-view");
  const playlistsView = document.getElementById("playlists-view");
  const searchView = document.getElementById("search-view");
  const podcastsView = document.getElementById("podcasts-view");
  const radioView = document.getElementById("radio-view");
  const recentView = document.getElementById("recent-view");

  if (browseTab) browseTab.className = tabName === "browse" ? "active-toggle" : "secondary";
  playlistsTab.className = tabName === "playlists" ? "active-toggle" : "secondary";
  searchTab.className = tabName === "search" ? "active-toggle" : "secondary";
  podcastsTab.className = tabName === "podcasts" ? "active-toggle" : "secondary";
  radioTab.className = tabName === "radio" ? "active-toggle" : "secondary";
  recentTab.className = tabName === "recent" ? "active-toggle" : "secondary";

  if (browseTab) browseTab.setAttribute("aria-selected", String(tabName === "browse"));
  playlistsTab.setAttribute("aria-selected", String(tabName === "playlists"));
  searchTab.setAttribute("aria-selected", String(tabName === "search"));
  podcastsTab.setAttribute("aria-selected", String(tabName === "podcasts"));
  radioTab.setAttribute("aria-selected", String(tabName === "radio"));
  recentTab.setAttribute("aria-selected", String(tabName === "recent"));

  if (browseView) browseView.style.display = tabName === "browse" ? "block" : "none";
  playlistsView.style.display = tabName === "playlists" ? "block" : "none";
  searchView.style.display = tabName === "search" ? "block" : "none";
  podcastsView.style.display = tabName === "podcasts" ? "block" : "none";
  radioView.style.display = tabName === "radio" ? "block" : "none";
  recentView.style.display = tabName === "recent" ? "block" : "none";

  if (tabName === "browse" && !opts.skipLoad) {
    if (typeof renderBrowseView === "function") renderBrowseView();
  } else if (tabName === "playlists" && !opts.skipLoad) {
    if (!currentPlaylistId && document.getElementById("list-container").children.length === 0) {
      loadPlaylists(Boolean(opts.skipSave));
    }
  } else if (tabName === "search") {
    if (!opts.skipFocus) document.getElementById("search-input").focus();
  } else if (tabName === "podcasts" && !opts.skipLoad) {
    setPodcastSubMode(rssSubMode, Boolean(opts.skipSave));
  } else if (tabName === "radio") {
    if (!opts.skipFocus) document.getElementById("radio-input").focus();
  } else if (tabName === "recent") {
    renderRecentTracks();
  }
}

// Default to Browse on fresh app open; preserve exact tab/sub-page on in-session page reload
async function restoreSavedNavigationView() {
  // Always anchor a root "browse" entry so mobile Back returns to Browse before exiting
  try {
    history.replaceState({ cleanPlay: true, kind: "root", tab: "browse", level: "root" }, "");
  } catch (e) {}

  let isSameTabReload = false;
  try {
    isSameTabReload = sessionStorage.getItem("clean_player_session_active_v1") === "1";
    sessionStorage.setItem("clean_player_session_active_v1", "1");
  } catch (e) {}

  const nav = loadNavState();
  const validTabs = ["browse", "playlists", "search", "podcasts", "radio", "recent"];
  const savedTab = isSameTabReload && validTabs.includes(nav.tab) ? nav.tab : "browse";

  // Silently prime playlists/user profile in background for Add-to-Playlist modal & Browse replay
  fetchUserPlaylists().catch(() => {});

  if (savedTab === "browse") {
    setActiveTab("browse", { skipSave: true, skipFocus: true, skipHistory: true });
    return;
  }

  if (savedTab === "playlists") {
    setActiveTab("playlists", { skipSave: true, skipLoad: true, skipFocus: true, skipHistory: true });
    pushViewHistoryState({ tab: "playlists", level: "root" });
    if (nav.playlistId && nav.playlistName) {
      await loadPlaylistTracks(nav.playlistId, nav.playlistName, nav.playlistUri || null);
    } else {
      await loadPlaylists(true);
    }
    return;
  }

  if (savedTab === "search") {
    setActiveTab("search", { skipSave: true, skipFocus: true, skipHistory: true });
    pushViewHistoryState({ tab: "search", level: "root" });
    if (nav.searchQuery) {
      document.getElementById("search-input").value = nav.searchQuery;
      await searchSongs(nav.searchQuery);
    }
    return;
  }

  if (savedTab === "podcasts") {
    const subMode = nav.rssSubMode === "spotify" ? "spotify" : "rss";
    rssSubMode = subMode;
    setActiveTab("podcasts", { skipSave: true, skipLoad: true, skipFocus: true, skipHistory: true });
    pushViewHistoryState({ tab: "podcasts", rssSubMode: subMode, level: "root" });
    document.getElementById("mode-rss-podcasts-btn").className = subMode === "rss" ? "active-toggle" : "secondary";
    document.getElementById("mode-spotify-podcasts-btn").className = subMode === "spotify" ? "active-toggle" : "secondary";
    document.getElementById("rss-podcast-panel").style.display = subMode === "rss" ? "block" : "none";
    document.getElementById("spotify-podcast-panel").style.display = subMode === "spotify" ? "block" : "none";

    if (subMode === "rss") {
      if (nav.rssViewLevel === "episodes" && nav.rssFeed && nav.rssFeed.feedUrl) {
        await openRssFeedEpisodes(nav.rssFeed.feedUrl, nav.rssFeed.name || "RSS Podcast", nav.rssFeed.publisher || "RSS Feed");
      } else if (nav.rssSearchQuery) {
        document.getElementById("rss-podcast-search-input").value = nav.rssSearchQuery;
        await searchCleanRssPodcasts(nav.rssSearchQuery);
      } else {
        loadSavedRssFeedsView();
      }
    } else {
      if (nav.podcastViewLevel === "episodes" && nav.spotifyShow && nav.spotifyShow.id) {
        await loadShowEpisodes(nav.spotifyShow.id, nav.spotifyShow.name || "Podcast", nav.spotifyShow.publisher || "");
      } else if (nav.podcastSearchQuery) {
        document.getElementById("podcast-search-input").value = nav.podcastSearchQuery;
        await searchPodcastShows(nav.podcastSearchQuery);
      } else {
        await loadSavedPodcasts();
      }
    }
    return;
  }

  if (savedTab === "radio") {
    setActiveTab("radio", { skipSave: true, skipFocus: true, skipHistory: true });
    pushViewHistoryState({ tab: "radio", level: "root" });
    if (nav.radioQuery) {
      document.getElementById("radio-input").value = nav.radioQuery;
      await curateRadioStation(nav.radioQuery, nav.radioTitle || "");
    }
    return;
  }

  if (savedTab === "recent") {
    setActiveTab("recent", { skipSave: true, skipFocus: true, skipHistory: true });
    pushViewHistoryState({ tab: "recent", level: "root" });
    return;
  }

  await loadPlaylists(true);
}

window.addEventListener("online", () => {
  updateNetworkBanner();
  if (!deviceId && typeof Spotify !== "undefined" && Spotify.Player) {
    initSpotifyPlayer();
  }
});
window.addEventListener("offline", updateNetworkBanner);

// --- Initial UI State & Event Wiring ---
initSavedSkin();
updateLyricMuteButton();
updateMuteButton();
setPlayPauseButtonState(true);
updateSpeedButton();
syncRssNavButtons();
syncSpotifyPodcastNavButtons();
initMediaSessionHandlers();
if (typeof initKaraokeControls === "function") initKaraokeControls();
registerPwaServiceWorker();
initPwaInstallHelper();
updateNetworkBanner();

document.getElementById("skin-select").onchange = (e) => {
  applySkin(e.target.value);
};

const customSkinColorEl = document.getElementById("custom-skin-color");
if (customSkinColorEl) {
  customSkinColorEl.addEventListener("input", (e) => {
    applySkin("custom", e.target.value);
  });
}

const customSkinSyncBtn = document.getElementById("custom-skin-sync-btn");
if (customSkinSyncBtn) {
  customSkinSyncBtn.onclick = async () => {
    if (!window.CleanStudioCustomSkin) return;
    const selectEl = document.getElementById("skin-select");
    const st = window.CleanStudioCustomSkin.getState();
    const skin = (selectEl && selectEl.value) || st.skin;
    const color = (customSkinColorEl && customSkinColorEl.value) || st.color;
    applySkin(skin, color);
    customSkinSyncBtn.disabled = true;
    const res = await window.CleanStudioCustomSkin.applyToAllApps(skin, color);
    customSkinSyncBtn.disabled = false;
    if (typeof setStatus === "function") setStatus(res.message || "Skin applied to all Clean Studio apps!");
  };
}

const seekSlider = document.getElementById("seek-slider");
seekSlider.addEventListener("input", () => {
  isSeeking = true;
  const val = Number(seekSlider.value) || 0;
  document.getElementById("seek-elapsed").textContent = formatDuration(val);
});
seekSlider.addEventListener("change", async () => {
  const val = Number(seekSlider.value) || 0;
  isSeeking = false;
  await commitSeekPosition(val);
});
document.getElementById("seek-back-10-btn").onclick = () => stepSeekBySeconds(-10);
document.getElementById("seek-fwd-10-btn").onclick = () => stepSeekBySeconds(10);
document.getElementById("speed-btn").onclick = cyclePodcastSpeed;
document.getElementById("toggle-next3-btn").onclick = toggleNext3Box;
document.getElementById("now-details-btn").onclick = () => {
  openSongDetails(currentPlayingTrack);
};
document.getElementById("lyric-status-badge").onclick = () => {
  openSongDetails(currentPlayingTrack);
};

document.getElementById("login-btn").onclick = redirectToSpotifyAuth;
document.getElementById("devices-btn").onclick = openDevicesModal;
document.getElementById("refresh-devices-btn").onclick = openDevicesModal;
document.getElementById("close-devices-btn").onclick = () => closeDevicesModal();
document.getElementById("devices-modal").onclick = (e) => {
  if (e.target.id === "devices-modal") closeDevicesModal();
};
document.getElementById("tab-browse-btn").onclick = () => setActiveTab("browse");
document.getElementById("tab-playlists-btn").onclick = () => setActiveTab("playlists");
document.getElementById("tab-search-btn").onclick = () => setActiveTab("search");
document.getElementById("tab-podcasts-btn").onclick = () => setActiveTab("podcasts");
document.getElementById("tab-radio-btn").onclick = () => setActiveTab("radio");
document.getElementById("tab-recent-btn").onclick = () => setActiveTab("recent");
document.getElementById("browse-back-btn").onclick = () => {
  if (history.state && history.state.cleanPlay && history.state.tab === "browse" && history.state.level === "category") {
    history.back();
  } else if (typeof closeBrowseCategory === "function") {
    closeBrowseCategory();
  }
};
document.getElementById("clear-recent-btn").onclick = clearRecentTracks;
document.getElementById("new-playlist-btn").onclick = openCreatePlaylistModal;
document.getElementById("back-btn").onclick = () => {
  if (history.state && history.state.cleanPlay && history.state.level === "playlist") {
    history.back();
  } else {
    loadPlaylists();
  }
};
document.getElementById("refresh-btn").onclick = loadPlaylists;

// Create Playlist Modal wiring
document.getElementById("close-create-modal-btn").onclick = () => closeCreatePlaylistModal();
document.getElementById("cancel-create-playlist-btn").onclick = () => closeCreatePlaylistModal();
document.getElementById("create-playlist-form").onsubmit = confirmCreatePlaylist;
document.getElementById("create-playlist-modal").onclick = (e) => {
  if (e.target.id === "create-playlist-modal") closeCreatePlaylistModal();
};

// Podcasts wiring
document.getElementById("mode-rss-podcasts-btn").onclick = () => setPodcastSubMode("rss");
document.getElementById("mode-spotify-podcasts-btn").onclick = () => setPodcastSubMode("spotify");
document.getElementById("rss-podcast-search-form").onsubmit = (e) => {
  e.preventDefault();
  searchCleanRssPodcasts(document.getElementById("rss-podcast-search-input").value);
};
document.getElementById("rss-feed-add-form").onsubmit = (e) => {
  e.preventDefault();
  const rawUrl = (document.getElementById("rss-feed-url-input").value || "").trim();
  if (rawUrl) {
    openRssFeedEpisodes(rawUrl, "Custom RSS Feed");
  }
};
document.getElementById("rss-star-btn").onclick = () => {
  if (rssViewLevel === "episodes" && selectedRssFeed) {
    toggleFavoriteRssFeed(selectedRssFeed);
  } else {
    loadSavedRssFeedsView();
  }
};
document.getElementById("rss-open-btn").onclick = () => {
  if (selectedRssFeed && selectedRssFeed.feedUrl) {
    openRssFeedEpisodes(selectedRssFeed.feedUrl, selectedRssFeed.name, selectedRssFeed.publisher);
  }
};
document.getElementById("rss-back-btn").onclick = () => {
  if (history.state && history.state.cleanPlay && history.state.tab === "podcasts" && history.state.level === "episodes") {
    history.back();
  } else {
    loadSavedRssFeedsView();
  }
};
document.getElementById("podcast-search-form").onsubmit = (e) => {
  e.preventDefault();
  searchPodcastShows(document.getElementById("podcast-search-input").value);
};
document.getElementById("podcast-saved-btn").onclick = loadSavedPodcasts;
document.getElementById("podcast-open-btn").onclick = () => {
  if (selectedSpotifyShow && selectedSpotifyShow.id) {
    loadShowEpisodes(selectedSpotifyShow.id, selectedSpotifyShow.name, selectedSpotifyShow.publisher || "");
  }
};
document.getElementById("podcast-back-btn").onclick = () => {
  if (history.state && history.state.cleanPlay && history.state.tab === "podcasts" && history.state.level === "episodes") {
    history.back();
    return;
  }
  podcastViewLevel = "shows";
  saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "shows", spotifyShow: null });
  document.getElementById("podcast-section-title").textContent = "Podcast Shows";
  syncSpotifyPodcastNavButtons();
  renderPodcastShows(currentPodcastShows, document.getElementById("podcast-results"));
};

// Playback & modal controls
document.getElementById("auto-extend-btn").onclick = toggleAutoExtend;
document.getElementById("shuffle-btn").onclick = toggleShuffle;
document.getElementById("repeat-btn").onclick = toggleRepeatMode;
document.getElementById("mute-btn").onclick = toggleMute;
document.getElementById("close-modal-btn").onclick = () => closePlaylistModal();
document.getElementById("playlist-modal").onclick = (e) => {
  if (e.target.id === "playlist-modal") closePlaylistModal();
};
document.getElementById("close-rename-modal-btn").onclick = () => closeRenamePlaylistModal();
document.getElementById("cancel-rename-playlist-btn").onclick = () => closeRenamePlaylistModal();
document.getElementById("rename-playlist-form").onsubmit = confirmRenamePlaylist;
document.getElementById("rename-playlist-modal").onclick = (e) => {
  if (e.target.id === "rename-playlist-modal") closeRenamePlaylistModal();
};
document.getElementById("close-delete-modal-btn").onclick = () => closeDeletePlaylistModal();
document.getElementById("cancel-delete-playlist-btn").onclick = () => closeDeletePlaylistModal();
document.getElementById("confirm-delete-playlist-btn").onclick = confirmDeletePlaylist;
document.getElementById("delete-playlist-modal").onclick = (e) => {
  if (e.target.id === "delete-playlist-modal") closeDeletePlaylistModal();
};
document.getElementById("close-details-btn").onclick = () => closeDetailsModal();
document.getElementById("details-modal").onclick = (e) => {
  if (e.target.id === "details-modal") closeDetailsModal();
};
document.getElementById("close-takeover-btn").onclick = () => closeTakeoverModal(false, "cancel");
document.getElementById("cancel-takeover-btn").onclick = () => closeTakeoverModal(false, "cancel");
document.getElementById("confirm-takeover-play-btn").onclick = () => closeTakeoverModal(false, "proceed");
document.getElementById("confirm-takeover-control-btn").onclick = () => closeTakeoverModal(false, "control-other");
document.getElementById("takeover-modal").onclick = (e) => {
  if (e.target.id === "takeover-modal") closeTakeoverModal(false, "cancel");
};
document.getElementById("other-device-control-btn").onclick = () => {
  if (lastOtherDeviceState) attachToOtherDevice(lastOtherDeviceState);
};
document.getElementById("other-device-dismiss-btn").onclick = () => {
  if (lastOtherDeviceState && lastOtherDeviceState.deviceId) {
    dismissedOtherDeviceId = lastOtherDeviceState.deviceId;
  }
  hideOtherDeviceBanner();
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && typeof checkOtherDevicePlayback === "function") {
    checkOtherDevicePlayback(false);
  }
});
document.getElementById("search-form").onsubmit = (e) => {
  e.preventDefault();
  searchSongs(document.getElementById("search-input").value);
};
document.getElementById("radio-form").onsubmit = (e) => {
  e.preventDefault();
  curateRadioStation(document.getElementById("radio-input").value);
};
document.querySelectorAll(".chip-btn").forEach((btn) => {
  btn.onclick = () => {
    const val = btn.getAttribute("data-radio") || "";
    document.getElementById("radio-input").value = val;
    curateRadioStation(val, `${btn.textContent} Radio`);
  };
});
document.getElementById("play-station-btn").onclick = () => {
  if (curatedStationTracks.length) {
    if (typeof recordRecentPlaySet === "function" && curatedStationQuery) {
      recordRecentPlaySet({
        id: "radio:" + curatedStationQuery.toLowerCase(),
        kind: "radio",
        title: curatedStationTitle || `${curatedStationQuery} Radio`,
        subtitle: `Radio Station • ${curatedStationTracks.length} songs`,
        query: curatedStationQuery,
        stationTitle: curatedStationTitle || `${curatedStationQuery} Radio`,
      });
    }
    playTrackList(curatedStationTracks, 0, { preserveStation: true });
  }
};
document.getElementById("more-station-btn").onclick = () => extendCuratedStation(false);
document.getElementById("save-station-btn").onclick = saveCuratedStationAsPlaylist;
document.getElementById("retry-audio-btn").onclick = () => {
  isConnectingPlayer = false;
  clearError();
  initSpotifyPlayer();
};

// Mobile header overflow menu wiring (Theme, Family, Feedback, Log Out)
const headerMenuBtn = document.getElementById("header-menu-btn");
if (headerMenuBtn) {
  headerMenuBtn.onclick = (e) => {
    e.stopPropagation();
    toggleHeaderMenu();
  };
}
const headerOverflowMenu = document.getElementById("header-overflow-menu");
if (headerOverflowMenu) {
  headerOverflowMenu.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (btn && btn.id !== "custom-skin-sync-btn") {
      closeHeaderMenu(true);
    }
  });
  headerOverflowMenu.addEventListener("change", (e) => {
    if (e.target && e.target.id === "skin-select" && e.target.value === "custom") return;
    if (e.target && e.target.id === "custom-skin-color") return;
  });
}
document.addEventListener("click", (e) => {
  const menu = document.getElementById("header-overflow-menu");
  if (menu && menu.classList.contains("open") && !e.target.closest("#header-overflow-menu") && !e.target.closest("#header-menu-btn")) {
    closeHeaderMenu(false);
  }
});

// Safe logout: remove only Spotify/PKCE credentials and nav state while preserving RSS feeds, skin, speed, and history
document.getElementById("logout-btn").onclick = () => {
  clearSpotifyAuthStorage();
  try { localStorage.removeItem(NAV_STATE_STORAGE_KEY); } catch (e) {}
  window.location.href = REDIRECT_URI;
};

document.getElementById("play-pause-btn").onclick = togglePlayPause;
document.getElementById("prev-btn").onclick = playPrevTrackSmart;
document.getElementById("next-btn").onclick = playNextTrackSmart;

// Keyboard accessibility: Escape closes any open modal, Space toggles playback when not typing
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeHeaderMenu(false);
    closePlaylistModal();
    closeCreatePlaylistModal();
    closeRenamePlaylistModal();
    closeDeletePlaylistModal();
    closeDetailsModal();
    if (typeof closeKaraokeModal === "function") closeKaraokeModal(false);
    closeDevicesModal();
    if (typeof closeTakeoverModal === "function") closeTakeoverModal(false, "cancel");
    if (typeof closeFamilyModal === "function") closeFamilyModal(false);
    return;
  }
  const tag = (document.activeElement && document.activeElement.tagName || "").toLowerCase();
  const isFormField = tag === "input" || tag === "textarea" || tag === "select" || tag === "button";
  if (e.code === "Space" && !isFormField && document.getElementById("player-bar").style.display === "flex") {
    e.preventDefault();
    togglePlayPause();
  }
});

// --- Clean Studio Family Link Modal & Policy Sync ---
function closeFamilyModal(fromPopstate = false) {
  const modal = document.getElementById("family-modal");
  if (modal && modal.style.display === "flex") {
    modal.style.display = "none";
    popModalHistoryIfTop("family-modal", fromPopstate);
  }
}

function openFamilyModal() {
  const modal = document.getElementById("family-modal");
  if (!modal) return;
  const pairView = document.getElementById("family-pair-view");
  const linkedView = document.getElementById("family-linked-view");
  const linkedInfo = document.getElementById("family-linked-info");
  const pairErr = document.getElementById("family-pair-error");
  const unlinkErr = document.getElementById("family-unlink-error");
  if (pairErr) pairErr.style.display = "none";
  if (unlinkErr) unlinkErr.style.display = "none";

  const dev = getStoredStudioDevice();
  const isParent = Boolean(dev && (dev.isParent || (dev.token && dev.token.startsWith("csparent_"))));
  if (dev && dev.token) {
    if (pairView) pairView.style.display = "none";
    if (linkedView) linkedView.style.display = "block";
    if (linkedInfo) {
      linkedInfo.textContent = isParent
        ? `Signed in as Parent: ${studioFamilyState.childName || dev.childName || "Parent"} (${studioFamilyState.familyName || dev.familyName || "Clean Studio"}). Adult Clean mode is active across Clean AI, Clean Music, and Clean Browser.`
        : `Linked to ${studioFamilyState.childName || dev.childName || "Child Profile"} (${studioFamilyState.familyName || dev.familyName || "Clean Studio Family"}). Rules, lyric-mute locks, and alerts sync automatically.`;
    }
    const pinInp = document.getElementById("family-unlink-pin-input");
    const unlinkBtn = document.querySelector("#family-unlink-form button[type='submit']");
    if (pinInp) {
      pinInp.value = "";
      pinInp.style.display = isParent ? "none" : "";
    }
    if (unlinkBtn) {
      unlinkBtn.textContent = isParent ? "Sign Out Parent Mode (All 3 Apps)" : "Unlink This Device";
    }
  } else {
    if (linkedView) linkedView.style.display = "none";
    if (pairView) pairView.style.display = "block";
    const codeInp = document.getElementById("family-pair-code-input");
    if (codeInp) codeInp.value = "";
  }
  modal.style.display = "flex";
  pushModalHistoryState("family-modal");
}

function applyStudioFamilyPolicyUI() {
  const btn = document.getElementById("family-link-btn");
  const banner = document.getElementById("family-pause-banner");
  const podcastsTab = document.getElementById("tab-podcasts-btn");
  const dev = getStoredStudioDevice();

  if (btn) {
    if (studioFamilyState.paired && studioFamilyState.childName) {
      btn.textContent = `Linked: ${studioFamilyState.childName}`;
      btn.className = "active-toggle";
    } else if (dev && dev.childName) {
      btn.textContent = `Linked: ${dev.childName}`;
      btn.className = "secondary";
    } else {
      btn.textContent = "Link Child Device";
      btn.className = "secondary";
    }
  }

  const blockReason = getStudioPlaybackBlockReason();
  if (banner) {
    if (blockReason) {
      banner.textContent = blockReason;
      banner.style.display = "block";
    } else {
      banner.style.display = "none";
    }
  }

  // Immediately pause active playback if parent paused apps or quiet hours started
  if (blockReason) {
    if (currentRssEpisodeObj && rssAudio && !rssAudio.paused) {
      rssAudio.pause();
    }
    if (player && !isPaused) {
      try { player.pause(); } catch (e) {}
    }
  }

  if (studioFamilyState.paired && studioFamilyState.policy?.music) {
    const mu = studioFamilyState.policy.music;
    if (mu.strictLyricMuteLocked !== false && !lyricMuteEnabled) {
      lyricMuteEnabled = true;
      saveLyricMuteSettingToStorage(true);
      updateLyricMuteButton();
    }
    const nextLordsSetting = typeof isLordsNameFilterEnabled === "function" ? isLordsNameFilterEnabled() : true;
    if (window.__lastAppliedLordsNameFilter !== nextLordsSetting) {
      window.__lastAppliedLordsNameFilter = nextLordsSetting;
      if (typeof handleLordsNameFilterPolicyChanged === "function") {
        handleLordsNameFilterPolicyChanged();
      }
    }
    if (mu.autoScanAllowed === false && autoScanEnabled) {
      autoScanEnabled = false;
      saveAutoScanSettingToStorage(false);
      if (typeof autoScanCaptureActive !== "undefined" && autoScanCaptureActive && typeof stopAutoScanCapture === "function") {
        stopAutoScanCapture(true);
      }
      if (typeof refreshAutoScanUi === "function") refreshAutoScanUi();
    }
    if (podcastsTab) {
      podcastsTab.style.display = mu.podcastsAllowed === false ? "none" : "";
      if (mu.podcastsAllowed === false && activeTabName === "podcasts") {
        setActiveTab("playlists", { skipFocus: true });
      }
    }
  } else if (podcastsTab) {
    podcastsTab.style.display = "";
  }
}

async function syncStudioFamilyPolicy() {
  const dev = getStoredStudioDevice();
  if (!dev || !dev.token) {
    studioFamilyState = { paired: false, childName: "", familyName: "", paused: false, policy: null };
    applyStudioFamilyPolicyUI();
    if (window.CleanStudioLinkGate && !new URLSearchParams(window.location.search).get("pair")) {
      window.CleanStudioLinkGate.lock("");
    }
    return;
  }
  try {
    const res = await fetch("/api/studio/policy", {
      headers: { "X-Studio-Device-Token": dev.token },
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      if (data.revoked || data.linkRequired) {
        saveStoredStudioDevice(null);
        studioFamilyState = { paired: false, childName: "", familyName: "", paused: false, policy: null };
        if (currentRssEpisodeObj && rssAudio && !rssAudio.paused) rssAudio.pause();
        if (player && !isPaused) { try { player.pause(); } catch (e) {} }
        setStatus("Device unlinked from Clean Studio by parent");
        if (window.CleanStudioLinkGate) {
          window.CleanStudioLinkGate.lock(
            data.revoked
              ? "This device was unlinked by a parent. Enter a new 6-digit pairing code (or sign in as a parent) to continue."
              : ""
          );
        }
      } else if (data.paired) {
        studioFamilyState = {
          paired: true,
          isParent: Boolean(data.isParent || dev.isParent || dev.token.startsWith("csparent_")),
          childName: data.childName || dev.childName || "",
          familyName: data.familyName || dev.familyName || "",
          paused: Boolean(data.paused),
          policy: data.policy || null,
        };
        saveStoredStudioDevice({
          ...dev,
          childName: studioFamilyState.childName,
          familyName: studioFamilyState.familyName,
          isParent: studioFamilyState.isParent,
        });
        if (data.deviceSkin && window.CleanStudioCustomSkin) {
          if (window.CleanStudioCustomSkin.syncFromRemote(data.deviceSkin)) {
            const st = window.CleanStudioCustomSkin.getState();
            applySkin(st.skin, st.color, { persist: false, silent: true });
          }
        }
        if (window.CleanStudioLinkGate) window.CleanStudioLinkGate.unlock();
      }
    }
  } catch (e) {}
  applyStudioFamilyPolicyUI();
}

async function claimStudioMusicCode(code) {
  const label = typeof getLocalDeviceName === "function" ? getLocalDeviceName() : "Clean Music";
  const res = await fetch("/api/studio/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, deviceLabel: label || "Clean Music" }),
  });
  const data = await res.json();
  if (!res.ok || !data.paired) throw new Error(data.error || "Could not pair device.");
  const pairPayload = { token: data.deviceToken, childName: data.childName, familyName: data.familyName };
  saveStoredStudioDevice(pairPayload);
  if (window.CleanStudioSync && window.CleanStudioSync.propagatePair(pairPayload)) {
    return;
  }
  studioFamilyState = {
    paired: true,
    childName: data.childName,
    familyName: data.familyName,
    paused: Boolean(data.paused),
    policy: data.policy || null,
  };
  applyStudioFamilyPolicyUI();
  setStatus(`Linked to ${data.childName}'s Clean Studio profile (all apps)`);
}

function initStudioFamilyLink() {
  const openBtn = document.getElementById("family-link-btn");
  const closeBtn = document.getElementById("close-family-modal-btn");
  const modal = document.getElementById("family-modal");
  const pairForm = document.getElementById("family-pair-form");
  const unlinkForm = document.getElementById("family-unlink-form");

  if (openBtn) openBtn.onclick = openFamilyModal;
  if (closeBtn) closeBtn.onclick = () => closeFamilyModal(false);
  if (modal) modal.onclick = (e) => { if (e.target.id === "family-modal") closeFamilyModal(false); };

  if (pairForm) {
    pairForm.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("family-pair-error");
      if (errEl) errEl.style.display = "none";
      const code = (document.getElementById("family-pair-code-input")?.value || "").trim();
      try {
        await claimStudioMusicCode(code);
        closeFamilyModal(false);
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message;
          errEl.style.display = "block";
        }
      }
    };
  }

  if (unlinkForm) {
    unlinkForm.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("family-unlink-error");
      if (errEl) errEl.style.display = "none";
      const dev = getStoredStudioDevice();
      const pin = (document.getElementById("family-unlink-pin-input")?.value || "").trim();
      try {
        const res = await fetch("/api/studio/unlink", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceToken: dev?.token || "", pin }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Incorrect Family PIN.");
        saveStoredStudioDevice(null);
        if (window.CleanStudioSync && window.CleanStudioSync.propagateUnlink()) {
          return;
        }
        studioFamilyState = { paired: false, childName: "", familyName: "", paused: false, policy: null };
        applyStudioFamilyPolicyUI();
        closeFamilyModal(false);
        setStatus("Device unlinked across all Clean Studio apps");
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message;
          errEl.style.display = "block";
        }
      }
    };
  }

  if (window.CleanStudioSync && typeof window.CleanStudioSync.consumeSyncResultFlags === "function") {
    const syncFlags = window.CleanStudioSync.consumeSyncResultFlags();
    if (syncFlags.pairedAll) {
      const dev = getStoredStudioDevice();
      setStatus(`Paired ${dev?.childName || "this device"} across Clean AI, Clean Music & Clean Browser!`);
    } else if (syncFlags.unlinkedAll) {
      setStatus("Device unlinked across all Clean Studio apps");
    }
  }

  // Auto-pair via ?pair=123456 link from Clean Studio Parent Portal
  const pairParam = new URLSearchParams(window.location.search).get("pair");
  if (pairParam && /^\d{6}$/.test(pairParam)) {
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("pair");
      window.history.replaceState({}, "", cleanUrl.toString());
    } catch (e) {}
    claimStudioMusicCode(pairParam).catch((err) => {
      showError(err.message);
      if (window.CleanStudioLinkGate) window.CleanStudioLinkGate.lock(err.message);
    });
  }

  applyStudioFamilyPolicyUI();
  syncStudioFamilyPolicy();
  setInterval(syncStudioFamilyPolicy, 60000);
}

initStudioFamilyLink();

// --- Boot: verify OAuth state on callback, restore session, and connect the audio player ---
(async function init() {
  const params = new URLSearchParams(window.location.search);
  const authError = params.get("error");
  if (authError) {
    showError("Spotify login canceled or denied: " + authError, true);
  }

  const code = params.get("code");
  const returnedState = params.get("state");
  if (code) {
    if (!verifyOAuthState(returnedState)) {
      window.history.replaceState({}, document.title, REDIRECT_URI);
      showError("Login verification failed (OAuth state mismatch). Please tap Connect Spotify again.", true);
    } else {
      await exchangeCodeForToken(code);
    }
  }

  accessToken = await getValidToken();
  if (accessToken) {
    document.getElementById("login-screen").style.display = "none";
    document.getElementById("app").style.display = "block";
    document.getElementById("logout-btn").style.display = "inline-block";
    document.getElementById("devices-btn").style.display = "inline-flex";

    if (typeof Spotify !== "undefined" && Spotify.Player) {
      initSpotifyPlayer();
    }

    setTimeout(() => {
      if (!deviceId) {
        if (!navigator.onLine) {
          setStatus("Offline mode: Reconnect to stream Spotify audio");
        } else if (window.__sdkLoadFailed) {
          setStatus("Step 1/3 failed: sdk.scdn.co blocked or unreachable");
          showError("Failed to load sdk.scdn.co. Verify sdk.scdn.co and scdn.co in Family Link and NextDNS.");
          if (window.CleanStudioAllowlist) {
            window.CleanStudioAllowlist.reportBlocked(
              "sdk.scdn.co",
              "Clean Music could not load Spotify's audio player from sdk.scdn.co. Approve sdk.scdn.co and scdn.co in Family Link or your parental filter.",
              { showSpotifyLoginTip: true }
            );
          }
        } else if (!window.__sdkScriptLoaded) {
          setStatus("Step 1/3 still loading sdk.scdn.co...");
        } else {
          setStatus("Step 2/3 stalled: SDK loaded, waiting for 'ready' event");
          showError("SDK script loaded, but Spotify device did not report 'ready'. Tap Retry Audio or check NextDNS logs for blocked *.spotify.com / *.scdn.co requests.");
          if (window.CleanStudioAllowlist) {
            window.CleanStudioAllowlist.reportBlocked(
              "spotify.com",
              "Spotify's player script loaded, but could not finish connecting. Make sure spotify.com, scdn.co, and api.spotify.com are approved.",
              { showSpotifyLoginTip: true }
            );
          }
        }
      }
    }, 7000);

    await restoreSavedNavigationView();
  }
})();
