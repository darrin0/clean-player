// =========================================================
// Genre Detection, Session Taste Profile & Genre-Shift Reset
// Keeps Auto-Mix / Up Next locked to the active session's genre & era
// =========================================================

const artistGenreCache = new Map(); // artistKey -> { genres: string[], primaryGenre: string }
let spotifyRecsAvailable = null;    // null = untested, true = allowed, false = restricted (403/404)

let sessionTasteProfile = {
  genres: [],
  primaryGenre: "",
  artists: [],
  artistIds: [],
  seedTrackIds: [],
  decade: null,
  label: ""
};

// Broad canonical genre buckets used to detect genre shifts cleanly
const GENRE_BUCKETS = [
  { bucket: "christian", label: "Christian", keywords: ["christian", "ccm", "worship", "gospel", "praise"] },
  { bucket: "country", label: "Country", keywords: ["country", "americana", "bluegrass", "honky tonk", "nashville", "red dirt"] },
  { bucket: "classical", label: "Classical", keywords: ["classical", "orchestral", "symphony", "baroque", "chamber", "opera", "piano solo", "choral"] },
  { bucket: "jazz", label: "Jazz", keywords: ["jazz", "bebop", "swing", "bossa nova", "big band"] },
  { bucket: "blues", label: "Blues", keywords: ["blues"] },
  { bucket: "metal", label: "Metal", keywords: ["metal", "metalcore", "hardcore", "thrash", "djent"] },
  { bucket: "hip-hop", label: "Hip-Hop", keywords: ["hip hop", "hip-hop", "rap", "trap", "boom bap"] },
  { bucket: "r&b", label: "R&B / Soul", keywords: ["r&b", "rnb", "soul", "motown", "funk", "neo soul"] },
  { bucket: "electronic", label: "Electronic", keywords: ["electronic", "edm", "house", "techno", "trance", "dubstep", "synthwave", "ambient", "lo-fi", "lofi", "chillhop", "dance"] },
  { bucket: "latin", label: "Latin", keywords: ["latin", "reggaeton", "salsa", "bachata", "mariachi", "cumbia", "norteno", "corrido"] },
  { bucket: "reggae", label: "Reggae", keywords: ["reggae", "ska", "dub", "dancehall"] },
  { bucket: "soundtrack", label: "Soundtrack", keywords: ["soundtrack", "score", "film", "anime", "video game", "musical", "broadway", "disney"] },
  { bucket: "kids", label: "Kids / Family", keywords: ["children", "kids", "lullaby", "nursery"] },
  { bucket: "folk", label: "Folk / Acoustic", keywords: ["folk", "singer-songwriter", "singer songwriter", "acoustic", "celtic"] },
  { bucket: "indie", label: "Indie / Alternative", keywords: ["indie", "alternative", "alt-", "shoegaze", "post-punk", "grunge", "britpop", "emo"] },
  { bucket: "rock", label: "Rock", keywords: ["rock", "punk", "classic rock", "hard rock", "soft rock", "psychedelic", "prog"] },
  { bucket: "pop", label: "Pop", keywords: ["pop", "k-pop", "j-pop", "synth-pop", "electropop"] }
];

function classifyPrimaryGenre(rawGenres) {
  const list = (rawGenres || []).map((g) => String(g || "").toLowerCase().trim()).filter(Boolean);
  for (const g of list) {
    for (const entry of GENRE_BUCKETS) {
      if (entry.keywords.some((kw) => g.includes(kw))) {
        return entry.bucket;
      }
    }
  }
  return list[0] || "";
}

function getBucketDisplayLabel(bucket, fallbackGenre = "") {
  const found = GENRE_BUCKETS.find((b) => b.bucket === bucket);
  if (found) return found.label;
  const text = fallbackGenre || bucket || "";
  if (!text) return "";
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractTrackDecade(track) {
  const dateStr = track?.album?.release_date || "";
  const match = String(dateStr).match(/^(\d{4})/);
  if (!match) return null;
  const year = Number(match[1]);
  if (!Number.isFinite(year) || year < 1920 || year > 2035) return null;
  return Math.floor(year / 10) * 10;
}

function extractSpotifyIdFromUri(uri) {
  if (typeof uri !== "string") return "";
  const parts = uri.split(":");
  return parts.length >= 3 ? parts[2] : "";
}

// Lookup artist genres via Spotify's /v1/artists/{id} first, falling back to iTunes primaryGenreName
async function lookupGenresForTrack(track) {
  if (!track) return { genres: [], primaryGenre: "" };
  const full = (track.uri && trackLookupByUri.get(track.uri)) || track;
  const primaryArtistObj = full.artists && full.artists[0];
  const artistName = (primaryArtistObj && primaryArtistObj.name) || "";
  const artistId = (primaryArtistObj && primaryArtistObj.id) || extractSpotifyIdFromUri(primaryArtistObj?.uri || "");
  const cacheKey = artistId ? `id:${artistId}` : `name:${artistName.toLowerCase()}`;

  if (cacheKey && artistGenreCache.has(cacheKey)) {
    return artistGenreCache.get(cacheKey);
  }

  let genres = [];

  // 1. Spotify Artist endpoint (returns rich genre tags when available)
  if (artistId && navigator.onLine) {
    try {
      const artistData = await spotifyFetch(`/artists/${encodeURIComponent(artistId)}`);
      if (artistData && Array.isArray(artistData.genres) && artistData.genres.length > 0) {
        genres = artistData.genres.map((g) => String(g).toLowerCase().trim()).filter(Boolean);
      }
    } catch (e) {}
  }

  // 2. Fallback: search Spotify artists by name if we lacked an artistId
  if (genres.length === 0 && artistName && navigator.onLine) {
    try {
      const searchRes = await spotifyFetch(`/search?q=${encodeURIComponent(artistName)}&type=artist&limit=3`);
      const items = (searchRes && searchRes.artists && searchRes.artists.items) || [];
      const exact = items.find((a) => a && a.name && a.name.toLowerCase() === artistName.toLowerCase()) || items[0];
      if (exact && Array.isArray(exact.genres) && exact.genres.length > 0) {
        genres = exact.genres.map((g) => String(g).toLowerCase().trim()).filter(Boolean);
      }
    } catch (e) {}
  }

  // 3. Fallback: iTunes public metadata (reliable primaryGenreName even when Spotify's artist.genres is empty)
  if (genres.length === 0 && artistName && navigator.onLine) {
    try {
      const term = full.name ? `${full.name} ${artistName}` : artistName;
      const res = await fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=3&term=${encodeURIComponent(term)}`);
      if (res.ok) {
        const data = await res.json();
        const hits = (data && data.results) || [];
        const matched = hits.find(
          (h) => h && h.artistName && h.artistName.toLowerCase().includes(artistName.toLowerCase())
        ) || hits[0];
        if (matched && matched.primaryGenreName) {
          genres = [String(matched.primaryGenreName).toLowerCase().trim()];
        }
      }
    } catch (e) {}
  }

  const primaryGenre = classifyPrimaryGenre(genres);
  const result = { genres, primaryGenre };
  if (cacheKey) {
    artistGenreCache.set(cacheKey, result);
  }
  return result;
}

// Determine whether a newly chosen track belongs to the same genre/vibe as the current session
function isGenreCompatible(newProfile, currentProfile) {
  if (!currentProfile || (!currentProfile.primaryGenre && currentProfile.genres.length === 0)) {
    return true;
  }
  if (!newProfile || (!newProfile.primaryGenre && newProfile.genres.length === 0)) {
    return true;
  }
  if (newProfile.primaryGenre && currentProfile.primaryGenre && newProfile.primaryGenre === currentProfile.primaryGenre) {
    return true;
  }
  // Treat closely neighboring genres (e.g., indie <-> rock, folk <-> country) as compatible only if they share a subgenre tag
  const currentSet = new Set(currentProfile.genres || []);
  if ((newProfile.genres || []).some((g) => currentSet.has(g))) {
    return true;
  }
  return false;
}

function buildTasteLabel(profile) {
  const genreLabel = getBucketDisplayLabel(profile.primaryGenre, profile.genres[0] || "");
  if (!genreLabel) return "";
  if (profile.decade && profile.decade <= 2000 && !["classical", "kids"].includes(profile.primaryGenre)) {
    return `${String(profile.decade).slice(2)}s ${genreLabel}`;
  }
  return genreLabel;
}

// Completely reset session taste when the user shifts to a different genre or type of music
function resetSessionTasteProfile(initialProfile = null) {
  extendWave = 0;
  sessionTasteProfile = {
    genres: initialProfile?.genres ? initialProfile.genres.slice(0, 6) : [],
    primaryGenre: initialProfile?.primaryGenre || "",
    artists: initialProfile?.artists ? initialProfile.artists.slice(0, 6) : [],
    artistIds: initialProfile?.artistIds ? initialProfile.artistIds.slice(0, 5) : [],
    seedTrackIds: initialProfile?.seedTrackIds ? initialProfile.seedTrackIds.slice(0, 5) : [],
    decade: initialProfile?.decade || null,
    label: ""
  };
  sessionTasteProfile.label = buildTasteLabel(sessionTasteProfile);
}

// Update session taste from a track; resets automatically if the user switched to a different genre
async function syncSessionTasteFromTrack(track, opts = {}) {
  if (!track || !isMusicTrack(track)) return { shifted: false, profile: sessionTasteProfile };

  const full = (track.uri && trackLookupByUri.get(track.uri)) || track;
  const genreInfo = await lookupGenresForTrack(full);
  const artistName = full.artists?.[0]?.name || "";
  const artistId = full.artists?.[0]?.id || extractSpotifyIdFromUri(full.artists?.[0]?.uri || "");
  const trackId = full.id || extractSpotifyIdFromUri(full.uri || "");
  const decade = extractTrackDecade(full);

  const incomingProfile = {
    genres: genreInfo.genres,
    primaryGenre: genreInfo.primaryGenre,
    artists: artistName ? [artistName] : [],
    artistIds: artistId ? [artistId] : [],
    seedTrackIds: trackId ? [trackId] : [],
    decade
  };

  const shifted = Boolean(opts.forceReset) || !isGenreCompatible(incomingProfile, sessionTasteProfile);

  if (shifted) {
    resetSessionTasteProfile(incomingProfile);
    return { shifted: true, profile: sessionTasteProfile };
  }

  // Same genre: reinforce the session taste profile with this track's genres/artist/track ID
  const mergedGenres = [...incomingProfile.genres, ...sessionTasteProfile.genres];
  sessionTasteProfile.genres = Array.from(new Set(mergedGenres)).slice(0, 6);
  if (!sessionTasteProfile.primaryGenre && incomingProfile.primaryGenre) {
    sessionTasteProfile.primaryGenre = incomingProfile.primaryGenre;
  }
  if (artistName) {
    sessionTasteProfile.artists = [
      artistName,
      ...sessionTasteProfile.artists.filter((a) => a.toLowerCase() !== artistName.toLowerCase())
    ].slice(0, 6);
  }
  if (artistId) {
    sessionTasteProfile.artistIds = [
      artistId,
      ...sessionTasteProfile.artistIds.filter((id) => id !== artistId)
    ].slice(0, 5);
  }
  if (trackId) {
    sessionTasteProfile.seedTrackIds = [
      trackId,
      ...sessionTasteProfile.seedTrackIds.filter((id) => id !== trackId)
    ].slice(0, 5);
  }
  if (decade) {
    sessionTasteProfile.decade = sessionTasteProfile.decade
      ? Math.round(((sessionTasteProfile.decade + decade) / 2) / 10) * 10
      : decade;
  }
  sessionTasteProfile.label = buildTasteLabel(sessionTasteProfile);
  if (typeof recordDeviceTasteSignal === "function") {
    recordDeviceTasteSignal(sessionTasteProfile);
  }

  return { shifted: false, profile: sessionTasteProfile };
}

// Build a dominant genre profile from a playlist by sampling up to 4 representative tracks
async function syncSessionTasteFromPlaylist(tracks) {
  const list = (tracks || []).filter(isMusicTrack);
  if (!list.length) return sessionTasteProfile;

  const sampleIndices = Array.from(
    new Set([0, Math.floor(list.length / 3), Math.floor((2 * list.length) / 3), list.length - 1])
  ).filter((i) => i >= 0 && i < list.length);

  const sampled = sampleIndices.map((i) => list[i]);
  const lookups = await Promise.all(sampled.map((t) => lookupGenresForTrack(t)));

  const bucketCounts = new Map();
  const genreCounts = new Map();
  const artists = [];
  const artistIds = [];
  const seedTrackIds = [];
  const decades = [];

  sampled.forEach((tr, idx) => {
    const info = lookups[idx];
    if (info.primaryGenre) {
      bucketCounts.set(info.primaryGenre, (bucketCounts.get(info.primaryGenre) || 0) + 1);
    }
    (info.genres || []).forEach((g) => {
      genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
    });
    const aName = tr.artists?.[0]?.name;
    const aId = tr.artists?.[0]?.id || extractSpotifyIdFromUri(tr.artists?.[0]?.uri || "");
    const tId = tr.id || extractSpotifyIdFromUri(tr.uri || "");
    if (aName && !artists.includes(aName)) artists.push(aName);
    if (aId && !artistIds.includes(aId)) artistIds.push(aId);
    if (tId && !seedTrackIds.includes(tId)) seedTrackIds.push(tId);
    const dec = extractTrackDecade(tr);
    if (dec) decades.push(dec);
  });

  const sortedBuckets = Array.from(bucketCounts.entries()).sort((a, b) => b[1] - a[1]);
  const sortedGenres = Array.from(genreCounts.entries()).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  const avgDecade = decades.length
    ? Math.round((decades.reduce((a, b) => a + b, 0) / decades.length) / 10) * 10
    : null;

  const playlistProfile = {
    primaryGenre: sortedBuckets[0]?.[0] || "",
    genres: sortedGenres.slice(0, 6),
    artists: artists.slice(0, 6),
    artistIds: artistIds.slice(0, 5),
    seedTrackIds: seedTrackIds.slice(0, 5),
    decade: avgDecade
  };

  resetSessionTasteProfile(playlistProfile);
  if (typeof recordDeviceTasteSignal === "function") {
    recordDeviceTasteSignal(sessionTasteProfile);
  }
  return sessionTasteProfile;
}

// Attempt Spotify's native Recommendations radio endpoint if the developer app has access; caches availability
async function trySpotifyRecommendationsApi(profile, limit = 20) {
  if (spotifyRecsAvailable === false) return [];
  const seedTracks = (profile.seedTrackIds || []).slice(0, 3);
  const seedArtists = (profile.artistIds || []).slice(0, Math.max(0, 5 - seedTracks.length));
  if (seedTracks.length === 0 && seedArtists.length === 0) return [];

  const params = new URLSearchParams({ limit: String(limit) });
  if (seedTracks.length) params.set("seed_tracks", seedTracks.join(","));
  if (seedArtists.length) params.set("seed_artists", seedArtists.join(","));

  try {
    const data = await spotifyFetch(`/recommendations?${params.toString()}`);
    const tracks = (data && data.tracks) || [];
    spotifyRecsAvailable = true;
    return tracks.filter(isCleanTrack);
  } catch (err) {
    // Spotify deprecated /recommendations (403/404) for standard Dev Mode apps; disable retries cleanly
    if (/\b(403|404)\b/.test(String(err.message || ""))) {
      spotifyRecsAvailable = false;
    }
    return [];
  }
}

// Discover peer artists in the exact same Spotify genre so Up Next stays diverse AND strictly on-genre
async function fetchSameGenrePeerArtists(genreTag, excludeArtistsSet, limit = 12) {
  if (!genreTag) return [];
  try {
    const q = `genre:"${genreTag}"`;
    const data = await spotifyFetch(`/search?q=${encodeURIComponent(q)}&type=artist&limit=${limit}`);
    const items = (data && data.artists && data.artists.items) || [];
    const peers = [];
    for (const art of items) {
      if (!art || !art.name) continue;
      if (excludeArtistsSet.has(art.name.toLowerCase())) continue;
      if (containsBlockedWord(art.name)) continue;
      // Cache the peer artist's genres right away so later transitions recognize them instantaneously
      if (Array.isArray(art.genres) && art.genres.length) {
        const gList = art.genres.map((g) => String(g).toLowerCase().trim());
        artistGenreCache.set(`id:${art.id}`, { genres: gList, primaryGenre: classifyPrimaryGenre(gList) });
      }
      peers.push(art);
    }
    return peers;
  } catch (e) {
    return [];
  }
}
