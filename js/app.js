// =========================================================
// UI Navigation, Theme Skins, Mobile Back Button & App Boot
// =========================================================

let isHandlingPopstate = false;
let suppressNextPopstateCount = 0;

function isAnyAppModalOpen() {
  const modalIds = [
    "details-modal",
    "playlist-modal",
    "create-playlist-modal",
    "rename-playlist-modal",
    "delete-playlist-modal",
    "devices-modal",
    "takeover-modal",
  ];
  return modalIds.some((id) => {
    const el = document.getElementById(id);
    return el && el.style.display === "flex";
  });
}

function closeAllModalsSilently() {
  closePlaylistModal(true);
  closeCreatePlaylistModal(true);
  closeRenamePlaylistModal(true);
  closeDeletePlaylistModal(true);
  closeDetailsModal(true);
  closeDevicesModal(true);
  if (typeof closeTakeoverModal === "function") closeTakeoverModal(true, "cancel");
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
  const targetTab = st.tab || "playlists";
  const targetLevel = st.level || "root";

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
    if (activeTabName === "playlists" && currentPlaylistId) {
      await loadPlaylists(false);
    } else if (activeTabName === "podcasts" && rssSubMode === "rss" && rssViewLevel === "episodes") {
      loadSavedRssFeedsView();
    } else if (activeTabName === "podcasts" && rssSubMode === "spotify" && podcastViewLevel === "episodes") {
      podcastViewLevel = "shows";
      saveNavState({ tab: "podcasts", rssSubMode: "spotify", podcastViewLevel: "shows", spotifyShow: null });
      document.getElementById("podcast-section-title").textContent = "Podcast Shows";
      syncSpotifyPodcastNavButtons();
      renderPodcastShows(currentPodcastShows, document.getElementById("podcast-results"));
    } else if (activeTabName !== "playlists") {
      setActiveTab("playlists", { skipFocus: true, skipHistory: true });
    }
  } finally {
    isHandlingPopstate = false;
  }
});

function applySkin(skinName) {
  const allowed = ["dark", "light", "midnight", "linen", "ocean", "retro", "3d", "girly"];
  const chosen = allowed.includes(skinName) ? skinName : "dark";
  document.body.setAttribute("data-skin", chosen);
  const selectEl = document.getElementById("skin-select");
  if (selectEl && selectEl.value !== chosen) {
    selectEl.value = chosen;
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const themeColors = {
    dark: "#111214",
    light: "#f4f6f8",
    midnight: "#0a0d16",
    linen: "#f5efe6",
    ocean: "#07131c",
    retro: "#120921",
    "3d": "#0f131b",
    girly: "#fff5f8",
  };
  if (themeMeta && themeColors[chosen]) {
    themeMeta.setAttribute("content", themeColors[chosen]);
  }
  try {
    localStorage.setItem(SKIN_STORAGE_KEY, chosen);
  } catch (e) {}
}

function initSavedSkin() {
  let saved = "dark";
  try {
    saved = localStorage.getItem(SKIN_STORAGE_KEY) || "dark";
  } catch (e) {
    saved = "dark";
  }
  applySkin(saved);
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

  const showBanner = (canPrompt) => {
    if (isStandalone) return;
    if (canPrompt && deferredPwaInstallPrompt) {
      textEl.textContent = "Install Clean Music to your home screen for standalone app mode.";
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
    if (deferredPwaInstallPrompt) {
      showBanner(true);
    } else {
      setTimeout(() => {
        if (banner.style.display === "none") {
          showBanner(Boolean(deferredPwaInstallPrompt));
        }
      }, 1500);
    }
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
  const playlistsTab = document.getElementById("tab-playlists-btn");
  const searchTab = document.getElementById("tab-search-btn");
  const podcastsTab = document.getElementById("tab-podcasts-btn");
  const radioTab = document.getElementById("tab-radio-btn");
  const recentTab = document.getElementById("tab-recent-btn");

  const playlistsView = document.getElementById("playlists-view");
  const searchView = document.getElementById("search-view");
  const podcastsView = document.getElementById("podcasts-view");
  const radioView = document.getElementById("radio-view");
  const recentView = document.getElementById("recent-view");

  playlistsTab.className = tabName === "playlists" ? "active-toggle" : "secondary";
  searchTab.className = tabName === "search" ? "active-toggle" : "secondary";
  podcastsTab.className = tabName === "podcasts" ? "active-toggle" : "secondary";
  radioTab.className = tabName === "radio" ? "active-toggle" : "secondary";
  recentTab.className = tabName === "recent" ? "active-toggle" : "secondary";

  playlistsTab.setAttribute("aria-selected", String(tabName === "playlists"));
  searchTab.setAttribute("aria-selected", String(tabName === "search"));
  podcastsTab.setAttribute("aria-selected", String(tabName === "podcasts"));
  radioTab.setAttribute("aria-selected", String(tabName === "radio"));
  recentTab.setAttribute("aria-selected", String(tabName === "recent"));

  playlistsView.style.display = tabName === "playlists" ? "block" : "none";
  searchView.style.display = tabName === "search" ? "block" : "none";
  podcastsView.style.display = tabName === "podcasts" ? "block" : "none";
  radioView.style.display = tabName === "radio" ? "block" : "none";
  recentView.style.display = tabName === "recent" ? "block" : "none";

  if (tabName === "playlists" && !opts.skipLoad) {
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

// Restore the exact tab and sub-page the user was viewing before refreshing
async function restoreSavedNavigationView() {
  // Always anchor a root "playlists" entry so mobile Back returns to Playlists instead of exiting the app
  try {
    history.replaceState({ cleanPlay: true, kind: "root", tab: "playlists", level: "root" }, "");
  } catch (e) {}

  const nav = loadNavState();
  const savedTab = ["playlists", "search", "podcasts", "radio", "recent"].includes(nav.tab)
    ? nav.tab
    : "playlists";

  if (savedTab === "playlists") {
    setActiveTab("playlists", { skipSave: true, skipLoad: true, skipFocus: true, skipHistory: true });
    if (nav.playlistId && nav.playlistName) {
      await loadPlaylistTracks(nav.playlistId, nav.playlistName, nav.playlistUri || null);
      fetchUserPlaylists().catch(() => {});
    } else {
      await loadPlaylists(true);
    }
    return;
  }

  // Silently prime playlists/user profile in background for Add-to-Playlist modal
  fetchUserPlaylists().catch(() => {});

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
registerPwaServiceWorker();
initPwaInstallHelper();
updateNetworkBanner();

document.getElementById("skin-select").onchange = (e) => {
  applySkin(e.target.value);
};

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
document.getElementById("tab-playlists-btn").onclick = () => setActiveTab("playlists");
document.getElementById("tab-search-btn").onclick = () => setActiveTab("search");
document.getElementById("tab-podcasts-btn").onclick = () => setActiveTab("podcasts");
document.getElementById("tab-radio-btn").onclick = () => setActiveTab("radio");
document.getElementById("tab-recent-btn").onclick = () => setActiveTab("recent");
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
    closePlaylistModal();
    closeCreatePlaylistModal();
    closeRenamePlaylistModal();
    closeDeletePlaylistModal();
    closeDetailsModal();
    closeDevicesModal();
    if (typeof closeTakeoverModal === "function") closeTakeoverModal(false, "cancel");
    return;
  }
  const tag = (document.activeElement && document.activeElement.tagName || "").toLowerCase();
  const isFormField = tag === "input" || tag === "textarea" || tag === "select" || tag === "button";
  if (e.code === "Space" && !isFormField && document.getElementById("player-bar").style.display === "flex") {
    e.preventDefault();
    togglePlayPause();
  }
});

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
        } else if (!window.__sdkScriptLoaded) {
          setStatus("Step 1/3 still loading sdk.scdn.co...");
        } else {
          setStatus("Step 2/3 stalled: SDK loaded, waiting for 'ready' event");
          showError("SDK script loaded, but Spotify device did not report 'ready'. Tap Retry Audio or check NextDNS logs for blocked *.spotify.com / *.scdn.co requests.");
        }
      }
    }, 7000);

    await restoreSavedNavigationView();
  }
})();
