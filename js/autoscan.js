// =========================================================
// Auto-Scan Audio Engine (Option 1 — Cloudflare Workers AI)
// Captures Tab Audio (desktop) or Microphone (fallback),
// buffers sample-accurate 16kHz mono PCM tied to Spotify's
// playback clock, scans targeted flagged LRCLIB lines or the
// entire song when LRCLIB has no lyrics, and saves exact
// word timestamps to the shared Cloudflare D1 database.
// =========================================================

const AUTOSCAN_TARGET_SR = 16000;
const AUTOSCAN_RING_MAX_MS = 28000;
const AUTOSCAN_SILENCE_RMS = 0.0035;
const AUTOSCAN_FULL_CHUNK_MS = 12000;
const AUTOSCAN_FULL_STRIDE_MS = 10000; // 2-second overlap so no swear word on a boundary is split

let autoScanStream = null;
let autoScanAudioCtx = null;
let autoScanSourceNode = null;
let autoScanProcessorNode = null;
let autoScanSilentGain = null;
let autoScanCaptureMode = ""; // "" | "tab" | "mic"
let autoScanCaptureActive = false;
let autoScanPendingConfirmMode = ""; // "" | "tab" | "mic" (for warning/thank-you step before enabling)
let autoScanTickInterval = null;
let autoScanFrames = []; // [{ trackUri, startPosMs, endPosMs, samples: Int16Array, rms }]

let autoScanTrack = null;
let autoScanTrackUri = null;
let autoScanPlanMode = "idle"; // "idle" | "targeted" | "full"
let autoScanTargets = []; // [{ id, startMs, endMs, promptHint, scanned }]
let autoScanFullNextStartMs = 0;
let autoScanFullChunksSent = new Set();
let autoScanFullAudibleMs = 0;
let autoScanFullHitsFound = 0;
let autoScanFullFinalized = false;
let autoScanInFlightCount = 0;
let autoScanStatusMessage = "";

function isTabAudioCaptureSupported() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
    return false;
  }
  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  return !isMobile;
}

function isCurrentTrackCalibratedExact() {
  if (!currentPlayingTrack || !currentPlayingTrack.uri) return false;
  if (autoScanPlanMode === "full") return false;
  const effectiveWindows = typeof getActiveMuteWindowsForCurrentPolicy === "function"
    ? getActiveMuteWindowsForCurrentPolicy(activeMuteWindows)
    : activeMuteWindows;
  if (Array.isArray(effectiveWindows) && effectiveWindows.length > 0) {
    // Settled when EVERY cue is either AI-locked OR exhausted after 2 misses (handed back to fallback muting)
    return effectiveWindows.every((w) => typeof isCueSettledForListening === "function"
      ? isCueSettledForListening(w)
      : (typeof isAiLockedSource === "function" && isAiLockedSource(w.source)));
  }
  const full = trackLookupByUri.get(currentPlayingTrack.uri) || currentPlayingTrack;
  const { record } = typeof getStoredMuteRecordForTrack === "function"
    ? getStoredMuteRecordForTrack(full)
    : { record: null };
  return Boolean(record && record.calibrated && Array.isArray(record.windows) && record.windows.length === 0);
}

// While Listening is active, pause non-AI filters ("lrc" and pre-AI "manual") on any song that still has
// unscanned cues or missing lyrics so Auto-Scan can hear EVERY swear word in the song cleanly.
function isAutoScanBypassingUncalibratedFilter() {
  if (!autoScanEnabled || !autoScanCaptureActive) return false;
  if (!currentPlayingTrack || !currentPlayingTrack.uri) return false;
  if (isEpisodeUri(currentPlayingTrack.uri) || isRssEpisodeUri(currentPlayingTrack.uri)) return false;
  if (typeof isOfficialCleanEdit === "function" && isOfficialCleanEdit(trackLookupByUri.get(currentPlayingTrack.uri) || currentPlayingTrack)) {
    return false;
  }
  return !isCurrentTrackCalibratedExact();
}

// If Listening is turned on mid-song, ensure all non-AI cues ("lrc" + "manual") on the active song are queued
function rearmAutoScanForCurrentTrack() {
  if (!currentPlayingTrack || !currentPlayingTrack.uri) return;
  if (isEpisodeUri(currentPlayingTrack.uri) || isRssEpisodeUri(currentPlayingTrack.uri)) return;
  const full = trackLookupByUri.get(currentPlayingTrack.uri) || currentPlayingTrack;
  if (typeof isOfficialCleanEdit === "function" && isOfficialCleanEdit(full)) return;
  if (autoScanPlanMode === "full" && autoScanTrackUri === full.uri) return;

  const targets = typeof buildAutoScanTargetsFromWindows === "function"
    ? buildAutoScanTargetsFromWindows(activeMuteWindows)
    : [];
  if (targets.length > 0) {
    configureAutoScanForTrack(full, "targeted", targets);
  }
}

function getAutoScanStateSummary() {
  if (!autoScanEnabled) {
    return { active: false, label: "Auto-Scan Off", detail: "Turn on Auto-Scan to listen and learn exact swear-word timestamps." };
  }
  if (!autoScanCaptureActive) {
    return {
      active: false,
      label: "Ready — Connect Audio",
      detail: isTabAudioCaptureSupported()
        ? "Connect Tab Audio or Mic once per session so Clean Music can listen and learn exact timestamps across songs."
        : "Connect Mic once per session so Clean Music can listen and learn exact timestamps for songs played out loud."
    };
  }
  const srcName = autoScanCaptureMode === "tab" ? "Tab Audio" : "Mic";
  const filterNote = isAutoScanBypassingUncalibratedFilter()
    ? " Uncalibrated muting is paused on this song so vocals are heard clearly."
    : " Exact saved timestamps are still muted normally.";
  if (autoScanPlanMode === "full") {
    return {
      active: true,
      label: `Listening (Full Song • ${srcName})`,
      detail: autoScanStatusMessage || ("No lyrics on LRCLIB — scanning the entire song in 12s clips." + filterNote)
    };
  }
  if (autoScanPlanMode === "targeted") {
    const remaining = autoScanTargets.filter((t) => !t.scanned).length;
    return {
      active: true,
      label: `Listening (${srcName})`,
      detail: autoScanStatusMessage || ((remaining > 0
        ? `Watching ${remaining} flagged lyric clip${remaining === 1 ? "" : "s"} to lock exact millisecond timing.`
        : "Targeted clips scanned for this song.") + filterNote)
    };
  }
  return {
    active: true,
    label: `Listening Armed (${srcName})`,
    detail: autoScanStatusMessage || ("Connected for this session — automatically scans uncalibrated or lyrics-missing songs." + filterNote)
  };
}

function refreshAutoScanUi() {
  if (typeof refreshLyricStatusBadgeForActiveWindows === "function") {
    refreshLyricStatusBadgeForActiveWindows();
  }
  if (typeof renderDetailsFilterControls === "function" && document.getElementById("details-filter-controls")) {
    renderDetailsFilterControls();
  }
  if (currentPlayingTrack && typeof renderDetailsMuteCues === "function" && document.getElementById("details-mute-cues")) {
    renderDetailsMuteCues(currentPlayingTrack);
  }
}

function downsampleToInt16(float32Input, inSampleRate, outSampleRate) {
  if (outSampleRate >= inSampleRate) {
    const out = new Int16Array(float32Input.length);
    for (let i = 0; i < float32Input.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inSampleRate / outSampleRate;
  const outLen = Math.max(1, Math.floor(float32Input.length / ratio));
  const out = new Int16Array(outLen);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLen) {
    const nextOffsetBuffer = Math.min(float32Input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += float32Input[i];
      count++;
    }
    const avg = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

function encodeWavBase64FromInt16(samples, sampleRate) {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    view.setInt16(offset, samples[i], true);
    offset += 2;
  }

  // Convert ArrayBuffer to base64 in chunks to avoid call stack limits
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function startAutoScanCapture(preferredMode = "auto") {
  if (!navigator.mediaDevices) {
    showError("This browser does not support audio capture for Auto-Scan.");
    return false;
  }

  stopAutoScanCapture(true);

  const mode = preferredMode === "auto"
    ? (isTabAudioCaptureSupported() ? "tab" : "mic")
    : preferredMode;

  let stream = null;
  try {
    if (mode === "tab") {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        preferCurrentTab: true,
        selfBrowserSurface: "include",
      });
      // Immediately drop video track — we only want audio samples
      stream.getVideoTracks().forEach((vt) => {
        try { vt.stop(); } catch (e) {}
        try { stream.removeTrack(vt); } catch (e) {}
      });
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        showError("No tab audio was shared. Make sure 'Also share tab audio' is checked, or try Connect Mic.");
        return false;
      }
      autoScanCaptureMode = "tab";
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      autoScanCaptureMode = "mic";
    }
  } catch (err) {
    if (err && err.name !== "NotAllowedError" && err.name !== "AbortError") {
      showError("Could not start Auto-Scan audio capture: " + (err.message || err.name));
    } else {
      setStatus("Auto-Scan audio capture canceled");
    }
    return false;
  }

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    autoScanAudioCtx = new AudioCtx();
    if (autoScanAudioCtx.state === "suspended") {
      await autoScanAudioCtx.resume();
    }
    autoScanStream = stream;
    autoScanSourceNode = autoScanAudioCtx.createMediaStreamSource(stream);
    autoScanProcessorNode = autoScanAudioCtx.createScriptProcessor(4096, 1, 1);
    autoScanSilentGain = autoScanAudioCtx.createGain();
    autoScanSilentGain.gain.value = 0;

    autoScanProcessorNode.onaudioprocess = (ev) => {
      if (!autoScanCaptureActive || !autoScanEnabled) return;
      if (isPaused || isSeeking || currentRssEpisodeObj || !currentPlayingTrack || !currentPlayingTrack.uri) return;
      if (autoScanPlanMode === "idle") return;

      const input = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, input.length));
      const inRate = autoScanAudioCtx ? autoScanAudioCtx.sampleRate : 48000;
      const frameDurMs = (input.length / inRate) * 1000;
      const endPosMs = typeof getInterpolatedPlaybackPosMs === "function"
        ? getInterpolatedPlaybackPosMs()
        : (currentPositionMs || 0);
      const startPosMs = Math.max(0, endPosMs - frameDurMs);

      const pcm16 = downsampleToInt16(input, inRate, AUTOSCAN_TARGET_SR);
      autoScanFrames.push({
        trackUri: currentPlayingTrack.uri,
        startPosMs,
        endPosMs,
        samples: pcm16,
        rms,
      });

      // Prune frames older than ring buffer window
      const cutoffPos = endPosMs - AUTOSCAN_RING_MAX_MS;
      while (
        autoScanFrames.length > 0 &&
        (autoScanFrames[0].trackUri !== currentPlayingTrack.uri || autoScanFrames[0].endPosMs < cutoffPos)
      ) {
        autoScanFrames.shift();
      }
    };

    autoScanSourceNode.connect(autoScanProcessorNode);
    autoScanProcessorNode.connect(autoScanSilentGain);
    autoScanSilentGain.connect(autoScanAudioCtx.destination);

    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.onended = () => {
        stopAutoScanCapture(false);
        setStatus("Auto-Scan audio capture stopped");
      };
    }

    autoScanCaptureActive = true;
    autoScanPendingConfirmMode = "";
    autoScanFrames = [];
    if (!autoScanEnabled) {
      autoScanEnabled = true;
      saveAutoScanSettingToStorage(true);
    }

    if (autoScanTickInterval) clearInterval(autoScanTickInterval);
    autoScanTickInterval = setInterval(processAutoScanTick, 900);

    // Queue any non-AI cues ("lrc" or pre-AI "manual") on the currently playing song & unmute them immediately
    rearmAutoScanForCurrentTrack();
    if (typeof evaluateSyncedLyricAutoMute === "function") {
      evaluateSyncedLyricAutoMute(currentPositionMs);
    }

    // If a song is already playing without synced lyrics, adjust full-song scan start to current pos
    if (autoScanPlanMode === "full" && currentPlayingTrack) {
      const curPos = typeof getInterpolatedPlaybackPosMs === "function" ? getInterpolatedPlaybackPosMs() : currentPositionMs;
      autoScanFullNextStartMs = Math.max(0, Math.floor(curPos / 1000) * 1000);
    }

    setStatus(`Listening via ${autoScanCaptureMode === "tab" ? "Tab Audio" : "Mic"} — thank you for helping improve Clean Music for everyone!`);
    refreshAutoScanUi();
    return true;
  } catch (err) {
    stopAutoScanCapture(true);
    showError("Auto-Scan audio pipeline failed: " + (err.message || err));
    return false;
  }
}

function stopAutoScanCapture(silent = false) {
  autoScanCaptureActive = false;
  autoScanCaptureMode = "";
  autoScanPendingConfirmMode = "";
  autoScanFrames = [];
  if (autoScanTickInterval) {
    clearInterval(autoScanTickInterval);
    autoScanTickInterval = null;
  }
  try { if (autoScanProcessorNode) autoScanProcessorNode.disconnect(); } catch (e) {}
  try { if (autoScanSourceNode) autoScanSourceNode.disconnect(); } catch (e) {}
  try { if (autoScanSilentGain) autoScanSilentGain.disconnect(); } catch (e) {}
  try { if (autoScanAudioCtx) autoScanAudioCtx.close(); } catch (e) {}
  try {
    if (autoScanStream) autoScanStream.getTracks().forEach((t) => t.stop());
  } catch (e) {}

  autoScanProcessorNode = null;
  autoScanSourceNode = null;
  autoScanSilentGain = null;
  autoScanAudioCtx = null;
  autoScanStream = null;
  autoScanStatusMessage = "";

  if (!silent) {
    refreshAutoScanUi();
  }
}

// Called by lyrics.js once a song's D1/LRCLIB status is known
function configureAutoScanForTrack(track, mode, targets = []) {
  autoScanTrack = track || null;
  autoScanTrackUri = track?.uri || null;
  autoScanPlanMode = mode || "idle";
  autoScanTargets = Array.isArray(targets)
    ? targets.map((t, idx) => ({
        id: t.id || `tgt_${idx}`,
        startMs: Math.max(0, Math.round(t.startMs)),
        endMs: Math.max(500, Math.round(t.endMs)),
        promptHint: String(t.promptHint || "").slice(0, 180),
        scanned: false,
      }))
    : [];
  autoScanFrames = [];
  autoScanFullNextStartMs = 0;
  autoScanFullChunksSent = new Set();
  autoScanFullAudibleMs = 0;
  autoScanFullHitsFound = 0;
  autoScanFullFinalized = false;
  autoScanStatusMessage = "";

  if (autoScanPlanMode === "full" && autoScanEnabled && !autoScanCaptureActive) {
    setStatus("No lyrics found on LRCLIB — open Details to connect Auto-Scan audio for full-song listening");
  }
  refreshAutoScanUi();
}

function sliceCapturedPcmWindow(trackUri, winStartMs, winEndMs) {
  const matching = autoScanFrames.filter(
    (f) => f.trackUri === trackUri && f.endPosMs >= winStartMs && f.startPosMs <= winEndMs
  );
  if (matching.length < 3) return null;

  const actualStartMs = matching[0].startPosMs;
  const actualEndMs = matching[matching.length - 1].endPosMs;
  if (actualEndMs - actualStartMs < 1800) return null;

  let totalSamples = 0;
  let maxRms = 0;
  for (const f of matching) {
    totalSamples += f.samples.length;
    if (f.rms > maxRms) maxRms = f.rms;
  }
  if (maxRms < AUTOSCAN_SILENCE_RMS) {
    return { silent: true, actualStartMs, actualEndMs };
  }

  const combined = new Int16Array(totalSamples);
  let offset = 0;
  for (const f of matching) {
    combined.set(f.samples, offset);
    offset += f.samples.length;
  }
  return {
    silent: false,
    actualStartMs,
    actualEndMs,
    durationMs: actualEndMs - actualStartMs,
    samples: combined,
  };
}

async function sendClipToWorkersAi(track, slice, promptHint, isFullSongMode, targetId = null) {
  if (!track || !slice || slice.silent || !slice.samples || !navigator.onLine) return;
  const trackUri = track.uri;
  const clipLabel = formatPreciseTimestamp(slice.actualStartMs);
  autoScanInFlightCount += 1;
  autoScanStatusMessage = isFullSongMode
    ? `Scanning ${clipLabel} – ${formatPreciseTimestamp(slice.actualEndMs)}...`
    : `Analyzing clip at ${clipLabel}...`;
  refreshAutoScanUi();

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 20000) : null;

  try {
    const audioBase64 = encodeWavBase64FromInt16(slice.samples, AUTOSCAN_TARGET_SR);
    const res = await fetch(SCAN_CLIP_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({
        audioBase64,
        clipStartMs: Math.round(slice.actualStartMs),
        clipDurationMs: Math.round(slice.durationMs),
        promptHint: promptHint || "",
        filterLordsNameInVain: typeof isLordsNameFilterEnabled === "function" ? isLordsNameFilterEnabled() : true,
        isReligiousSong: Boolean(typeof currentTrackIsReligious !== "undefined" && currentTrackIsReligious),
      }),
    });

    if (!res.ok) {
      let errDetail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson && errJson.error) errDetail = errJson.error;
      } catch (e) {}
      if (trackUri === autoScanTrackUri) {
        autoScanStatusMessage = `Clip at ${clipLabel} skipped (${errDetail}) — still listening`;
      }
      return;
    }

    const data = await res.json();
    if (!data || !data.ok) {
      if (trackUri === autoScanTrackUri) {
        autoScanStatusMessage = `Clip at ${clipLabel} could not be analyzed (${data?.error || "no response"}) — still listening`;
      }
      return;
    }

    if (isFullSongMode && trackUri === autoScanTrackUri) {
      autoScanFullAudibleMs += Math.min(AUTOSCAN_FULL_STRIDE_MS, slice.durationMs);
    }

    const hits = Array.isArray(data.hits) ? data.hits : [];
    if (hits.length > 0) {
      if (trackUri === autoScanTrackUri) {
        autoScanFullHitsFound += hits.length;
      }
      const full = trackLookupByUri.get(trackUri) || track;
      const { record } = getStoredMuteRecordForTrack(full);
      const existing = dedupeAndSortMuteWindows(
        record && Array.isArray(record.windows) ? record.windows : activeMuteWindows
      );

      // Protect any "ai-adjusted" cue (user refined an AI detection) — AI never overrides those!
      const protectedAiAdjusted = existing.filter((w) => w.source === "ai-adjusted");
      const acceptedHits = hits
        .map((h) => ({ ...h, source: "ai", calibrated: true }))
        .filter((h) => !protectedAiAdjusted.some((pa) => Math.abs(pa.startMs - h.startMs) <= 2500));

      if (acceptedHits.length > 0) {
        // Replace nearby "lrc" estimates AND pre-AI "manual" cues with the precise AI timing,
        // while preserving all other unscanned cues' own source ("lrc"/"manual") untouched!
        const filteredExisting = existing.filter((oldWin) => {
          if (typeof isAiLockedSource === "function" && isAiLockedSource(oldWin.source)) return true;
          return !acceptedHits.some((h) => Math.abs(oldWin.startMs - h.startMs) <= 3500);
        });

        const merged = [...filteredExisting, ...acceptedHits];
        // Pass markVerifiedCleanIfEmpty=false so remaining "lrc"/"manual" cues stay unverified until scanned!
        saveWordMuteRecordForTrack(full, merged, false);
        const remainingCount = autoScanTargets.filter((t) => !t.scanned).length;
        autoScanStatusMessage = remainingCount > 0
          ? `Locked AI mute at ${formatPreciseTimestamp(acceptedHits[0].startMs)} — watching ${remainingCount} more clip${remainingCount === 1 ? "" : "s"}...`
          : `Detected & shared ${acceptedHits.length} exact AI timestamp(s) at ${formatPreciseTimestamp(acceptedHits[0].startMs)}`;
        setStatus(`Auto-Scan locked exact mute at ${formatPreciseTimestamp(acceptedHits[0].startMs)} (shared with all users)`);
      } else {
        autoScanStatusMessage = `Kept user-adjusted AI cue near ${clipLabel}`;
      }
    } else if (trackUri === autoScanTrackUri) {
      if (isFullSongMode) {
        autoScanStatusMessage = `Scanned through ${formatPreciseTimestamp(slice.actualEndMs)} — clean so far`;
      } else if (targetId && typeof recordAutoScanCueMiss === "function") {
        const { missCount, exhausted } = recordAutoScanCueMiss(track, targetId);
        if (exhausted) {
          // Stop retrying this cue and hand it back to Manual / Lyrics Est. fallback muting
          autoScanTargets = autoScanTargets.filter((t) => t.id !== targetId);
          if (autoScanTargets.length === 0) {
            autoScanPlanMode = "idle";
          }
          autoScanStatusMessage = `Could not detect word at ${clipLabel} after ${missCount} tries — using fallback mute filter`;
          setStatus(`Auto-Scan couldn't hear word at ${clipLabel} after ${missCount} tries — fallback mute restored`);
          if (typeof evaluateSyncedLyricAutoMute === "function") {
            evaluateSyncedLyricAutoMute(currentPositionMs);
          }
        } else {
          autoScanStatusMessage = `Clip at ${clipLabel} analyzed — no blocked word heard (try ${missCount}/${typeof MAX_AI_SCAN_ATTEMPTS === "number" ? MAX_AI_SCAN_ATTEMPTS : 2})`;
        }
      } else {
        autoScanStatusMessage = `Clip at ${clipLabel} analyzed — no blocked word heard`;
      }
    }
  } catch (err) {
    if (trackUri === autoScanTrackUri) {
      const reason = err && err.name === "AbortError" ? "timed out" : "network error";
      autoScanStatusMessage = `Clip at ${clipLabel} ${reason} — still listening`;
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    autoScanInFlightCount = Math.max(0, autoScanInFlightCount - 1);
    if (isFullSongMode && trackUri === autoScanTrackUri) {
      maybeFinalizeCleanFullSongScan(track);
    }
    refreshAutoScanUi();
  }
}

function maybeFinalizeCleanFullSongScan(track) {
  if (autoScanFullFinalized || autoScanPlanMode !== "full" || !track) return;
  if (autoScanInFlightCount > 0 || autoScanFullHitsFound > 0) return;

  const durMs = currentDurationMs || track.duration_ms || 0;
  const curPos = typeof getInterpolatedPlaybackPosMs === "function" ? getInterpolatedPlaybackPosMs() : currentPositionMs;
  if (durMs < 20000) return;

  const reachedEnd = curPos >= durMs - 4500;
  const coverageRatio = autoScanFullAudibleMs / durMs;
  if (reachedEnd && coverageRatio >= 0.72) {
    autoScanFullFinalized = true;
    const full = trackLookupByUri.get(track.uri) || track;
    saveWordMuteRecordForTrack(full, [], true);
    autoScanPlanMode = "idle";
    autoScanStatusMessage = "Full song scanned — verified clean & shared";
    setStatus(`Auto-Scan verified "${full.name || "song"}" clean & shared with all users`);
    refreshAutoScanUi();
  }
}

function processAutoScanTick() {
  if (!autoScanEnabled || !autoScanCaptureActive) return;
  if (isPaused || isSeeking || currentRssEpisodeObj || !currentPlayingTrack || !currentPlayingTrack.uri) return;
  if (currentPlayingTrack.uri !== autoScanTrackUri) return;
  if (autoScanInFlightCount >= 2) return;

  const posMs = typeof getInterpolatedPlaybackPosMs === "function"
    ? getInterpolatedPlaybackPosMs()
    : (currentPositionMs || 0);

  if (autoScanPlanMode === "targeted") {
    for (const target of autoScanTargets) {
      // If user rewound or replayed before a target window, allow Auto-Scan to capture it cleanly
      if (target.scanned && posMs < target.startMs - 500) {
        target.scanned = false;
      }
    }
    for (const target of autoScanTargets) {
      if (target.scanned) continue;
      if (posMs >= target.endMs + 450) {
        target.scanned = true;
        const slice = sliceCapturedPcmWindow(autoScanTrackUri, target.startMs, target.endMs);
        if (slice && !slice.silent) {
          sendClipToWorkersAi(autoScanTrack, slice, target.promptHint, false, target.id);
        }
        break; // Dispatch at most 1 per tick
      }
    }
    return;
  }

  if (autoScanPlanMode === "full") {
    const durMs = currentDurationMs || autoScanTrack?.duration_ms || 0;
    // Handle user seeking forward far past autoScanFullNextStartMs
    if (posMs > autoScanFullNextStartMs + AUTOSCAN_FULL_CHUNK_MS + 6000) {
      autoScanFullNextStartMs = Math.max(0, Math.floor((posMs - AUTOSCAN_FULL_CHUNK_MS) / 1000) * 1000);
    }

    const targetEnd = autoScanFullNextStartMs + AUTOSCAN_FULL_CHUNK_MS;
    const nearSongEnd = durMs > 0 && posMs >= durMs - 1800 && posMs > autoScanFullNextStartMs + 2500;

    if (posMs >= targetEnd + 350 || nearSongEnd) {
      const chunkStart = autoScanFullNextStartMs;
      const chunkEnd = nearSongEnd ? posMs : targetEnd;
      const chunkKey = `${Math.round(chunkStart / 1000)}_${Math.round(chunkEnd / 1000)}`;
      autoScanFullNextStartMs = nearSongEnd ? durMs + 1000 : chunkStart + AUTOSCAN_FULL_STRIDE_MS;

      if (!autoScanFullChunksSent.has(chunkKey)) {
        autoScanFullChunksSent.add(chunkKey);
        const slice = sliceCapturedPcmWindow(autoScanTrackUri, chunkStart, chunkEnd);
        if (slice && !slice.silent) {
          sendClipToWorkersAi(autoScanTrack, slice, "", true);
        } else if (nearSongEnd) {
          maybeFinalizeCleanFullSongScan(autoScanTrack);
        }
      }
    }
  }
}

function toggleAutoScan() {
  if (
    typeof studioFamilyState !== "undefined" &&
    studioFamilyState.paired &&
    studioFamilyState.policy?.music?.autoScanAllowed === false &&
    !autoScanEnabled
  ) {
    setStatus("Auto-Scan is disabled by Clean Studio Parent Portal");
    return;
  }
  autoScanEnabled = !autoScanEnabled;
  saveAutoScanSettingToStorage(autoScanEnabled);
  if (!autoScanEnabled && autoScanCaptureActive) {
    stopAutoScanCapture(true);
  }
  setStatus(autoScanEnabled ? "Auto-Scan enabled" : "Auto-Scan disabled");
  refreshAutoScanUi();
}
