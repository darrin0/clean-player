// =========================================================
// Clean Karaoke — Synced Sing-Along Screen & Clean Word Swapper
// Replaces profanity and parent-blocked words with natural,
// kid-appropriate singable lyrics while keeping audio mute active.
// Zero album art, zero video, 100% DOM-safe rendering.
// =========================================================

const KARAOKE_SIZE_STORAGE_KEY = "clean_player_karaoke_size_v1";
const KARAOKE_SIZE_STEPS = ["sm", "md", "lg"];

// In-memory cache of LRCLIB results per track URI (avoids duplicate fetches)
// uri -> { status: "ready" | "empty", syncedLyrics: string, plainLyrics: string, lines: Array }
const karaokeLyricsCacheByUri = new Map();

let karaokeOpen = false;
let karaokeTickerId = null;
let karaokeRenderedTrackUri = null;
let karaokeActiveLineIndex = -1;
let karaokeUserScrollUntilMs = 0;
let karaokeFontSize = loadKaraokeFontSize();
let karaokeSeeking = false;
let karaokeCurrentLines = []; // [{ startMs, endMs, tokens, replacedCount, isInterlude }]
let karaokeIsSynced = false;
let karaokeTotalReplaced = 0;

function loadKaraokeFontSize() {
  try {
    const saved = localStorage.getItem(KARAOKE_SIZE_STORAGE_KEY);
    if (KARAOKE_SIZE_STEPS.includes(saved)) return saved;
  } catch (e) {}
  return "md";
}

function saveKaraokeFontSize(sz) {
  karaokeFontSize = KARAOKE_SIZE_STEPS.includes(sz) ? sz : "md";
  try {
    localStorage.setItem(KARAOKE_SIZE_STORAGE_KEY, karaokeFontSize);
  } catch (e) {}
}

// Match the original word's casing (ALL CAPS, Title Case, or lowercase)
function matchReplacementCase(original, replacement) {
  if (!original || !replacement) return replacement || "";
  const letters = original.replace(/[^a-zA-Z]/g, "");
  if (!letters) return replacement;
  if (letters.length > 1 && letters === letters.toUpperCase()) {
    return replacement.toUpperCase();
  }
  if (letters[0] === letters[0].toUpperCase() && letters.slice(1) === letters.slice(1).toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

// Ordered phrase-first, then inflection-aware word replacement rules.
// Every pattern from BLOCKED_WORD_PATTERNS is covered with natural, singable clean substitutes.
const KARAOKE_CLEAN_RULES = [
  // Multi-word phrases (keep songs sounding natural and fun to sing!)
  { rx: /\bshut\s+the\s+f[\*u@]ck\s+up\b/gi, rep: "zip it right up" },
  { rx: /\bwhat\s+the\s+f[\*u@]ck\b/gi, rep: "what the heck" },
  { rx: /\bwhat\s+the\s+hell\b/gi, rep: "what the heck" },
  { rx: /\bwho\s+the\s+hell\b/gi, rep: "who on earth" },
  { rx: /\bwhere\s+the\s+hell\b/gi, rep: "where on earth" },
  { rx: /\bhow\s+the\s+hell\b/gi, rep: "how on earth" },
  { rx: /\bwhy\s+the\s+hell\b/gi, rep: "why on earth" },
  { rx: /\bwhat\s+the\s+sh[\*i1]t\b/gi, rep: "what the heck" },
  { rx: /\bholy\s+sh[\*i1]t\b/gi, rep: "holy cow" },
  { rx: /\boh\s+sh[\*i1]t\b/gi, rep: "oh snap" },
  { rx: /\bno\s+sh[\*i1]t\b/gi, rep: "no kidding" },
  { rx: /\bpiece\s+of\s+sh[\*i1]t\b/gi, rep: "piece of junk" },
  { rx: /\bson\s+of\s+a\s+b[\*i1]tch\b/gi, rep: "son of a gun" },
  { rx: /\bgive\s+a\s+f[\*u@]ck\b/gi, rep: "care at all" },
  { rx: /\bgive\s+a\s+sh[\*i1]t\b/gi, rep: "care at all" },
  { rx: /\bgive\s+a\s+damn\b/gi, rep: "care a bit" },
  { rx: /\bhell\s+yeah\b/gi, rep: "heck yeah" },
  { rx: /\bhell\s+no\b/gi, rep: "heck no" },
  { rx: /\bgo\s+to\s+hell\b/gi, rep: "go away" },
  { rx: /\bkick[\s-]+ass\b/gi, rep: "awesome" },
  { rx: /\ba\s+bad[\s-]+ass\b/gi, rep: "a rockstar" },
  { rx: /\bbad[\s-]+ass\b/gi, rep: "awesome" },
  { rx: /\ban\s+assh[\*o0]le\b/gi, rep: "a knucklehead" },
  { rx: /\bhalf[\s-]+assed\b/gi, rep: "rushed" },
  { rx: /\bhalf[\s-]+ass\b/gi, rep: "rushed" },

  // Motherf***er family
  { rx: /\bmotherf[\*u@]ckers\b/gi, rep: "troublemakers" },
  { rx: /\bmotherf[\*u@]cker\b/gi, rep: "troublemaker" },
  { rx: /\bmotherf[\*u@]ckin(?:g\b|'|\b)/gi, rep: "wild and crazy" },
  { rx: /\bmotherf[\*u@]cked\b/gi, rep: "messed up" },
  { rx: /\bmotherf[\*u@]cks?\b/gi, rep: "troublemaker" },

  // F*** family
  { rx: /\bf[\*u@]ck(?:wit|tard)s?\b/gi, rep: "goofball" },
  { rx: /\bf[\*u@]ckers\b/gi, rep: "jokers" },
  { rx: /\bf[\*u@]cker\b/gi, rep: "joker" },
  { rx: /\bf[\*u@]cking\b/gi, rep: "freaking" },
  { rx: /\bf[\*u@]ckin(?:'|\b)/gi, rep: "freakin'" },
  { rx: /\bf[\*u@]cked\b/gi, rep: "messed" },
  { rx: /\bf[\*u@]cks\b/gi, rep: "messes" },
  { rx: /\bf[\*u@]ck\b/gi, rep: "fudge" },

  // Bullsh*t & Sh*t family
  { rx: /\bbullsh[\*i1]tting\b/gi, rep: "bluffing" },
  { rx: /\bbullsh[\*i1]tters\b/gi, rep: "bluffers" },
  { rx: /\bbullsh[\*i1]tter\b/gi, rep: "bluffer" },
  { rx: /\bbullsh[\*i1]tted\b/gi, rep: "bluffed" },
  { rx: /\bbullsh[\*i1]ts?\b/gi, rep: "nonsense" },
  { rx: /\bsh[\*i1]theads\b/gi, rep: "knuckleheads" },
  { rx: /\bsh[\*i1]thead\b/gi, rep: "knucklehead" },
  { rx: /\bsh[\*i1]tholes\b/gi, rep: "messy spots" },
  { rx: /\bsh[\*i1]thole\b/gi, rep: "messy spot" },
  { rx: /\bsh[\*i1]ttiest\b/gi, rep: "worst" },
  { rx: /\bsh[\*i1]ttier\b/gi, rep: "worse" },
  { rx: /\bsh[\*i1]tty\b/gi, rep: "crummy" },
  { rx: /\bsh[\*i1]tting\b/gi, rep: "kidding" },
  { rx: /\bsh[\*i1]tted\b/gi, rep: "kidded" },
  { rx: /\bsh[\*i1]ts?\b/gi, rep: "stuff" },

  // B*tch family
  { rx: /\bb[\*i1]tching\b/gi, rep: "whining" },
  { rx: /\bb[\*i1]tchin(?:'|\b)/gi, rep: "whinin'" },
  { rx: /\bb[\*i1]tched\b/gi, rep: "whined" },
  { rx: /\bb[\*i1]tches\b/gi, rep: "haters" },
  { rx: /\bb[\*i1]tchiest\b/gi, rep: "meanest" },
  { rx: /\bb[\*i1]tchier\b/gi, rep: "meaner" },
  { rx: /\bb[\*i1]tchy\b/gi, rep: "cranky" },
  { rx: /\bb[\*i1]tch\b/gi, rep: "witch" },

  // Ass / Asshole family
  { rx: /\bassh[\*o0]les\b/gi, rep: "knuckleheads" },
  { rx: /\bassh[\*o0]le\b/gi, rep: "knucklehead" },
  { rx: /\bbadass(?:es)?\b/gi, rep: "awesome" },
  { rx: /\bkickass\b/gi, rep: "awesome" },
  { rx: /\bdumbasses\b/gi, rep: "silly geese" },
  { rx: /\bdumbass\b/gi, rep: "silly goose" },
  { rx: /\bjackasses\b/gi, rep: "goofballs" },
  { rx: /\bjackass\b/gi, rep: "goofball" },
  { rx: /\bsmartasses\b/gi, rep: "wise guys" },
  { rx: /\bsmartass\b/gi, rep: "wise guy" },
  { rx: /\bhalf-?ass(?:ed)?\b/gi, rep: "rushed" },
  { rx: /\basses\b/gi, rep: "backs" },
  { rx: /\bass\b/gi, rep: "back" },

  // Damn / Goddamn family
  { rx: /\b(?:god)?damnit\b/gi, rep: "darn it" },
  { rx: /\b(?:god)?damned\b/gi, rep: "darned" },
  { rx: /\b(?:god)?damning\b/gi, rep: "blaming" },
  { rx: /\bgoddamn\b/gi, rep: "doggone" },
  { rx: /\bdamn\b/gi, rep: "darn" },

  // Piss / Douche / Bastard
  { rx: /\bpissed\b/gi, rep: "ticked" },
  { rx: /\bpissing\b/gi, rep: "messing" },
  { rx: /\bpissy\b/gi, rep: "grumpy" },
  { rx: /\bpiss\b/gi, rep: "drip" },
  { rx: /\bdouchebags\b/gi, rep: "goofballs" },
  { rx: /\bdouchebag\b/gi, rep: "goofball" },
  { rx: /\bdouche\b/gi, rep: "jerk" },
  { rx: /\bbastards\b/gi, rep: "rascals" },
  { rx: /\bbastard\b/gi, rep: "rascal" },

  // Slurs & explicit vulgar terms
  { rx: /\bnigg(?:ers|as)\b/gi, rep: "homies" },
  { rx: /\bnigg(?:er|a)\b/gi, rep: "homie" },
  { rx: /\bsluts\b/gi, rep: "flirts" },
  { rx: /\bslut(?:ty|tier)\b/gi, rep: "wild" },
  { rx: /\bslut\b/gi, rep: "flirt" },
  { rx: /\bwhores\b/gi, rep: "fakers" },
  { rx: /\bwhoring\b/gi, rep: "chasing" },
  { rx: /\bwhored\b/gi, rep: "chased" },
  { rx: /\bwhore\b/gi, rep: "faker" },
  { rx: /\bhoes\b/gi, rep: "fakers" },
  { rx: /\bhoe\b/gi, rep: "faker" },
  { rx: /\bdick(?:head|wad)s\b/gi, rep: "knuckleheads" },
  { rx: /\bdick(?:head|wad)\b/gi, rep: "knucklehead" },
  { rx: /\bdicks\b/gi, rep: "chumps" },
  { rx: /\bdick\b/gi, rep: "chump" },
  { rx: /\bcocksuckers\b/gi, rep: "meanies" },
  { rx: /\bcocksucker\b/gi, rep: "meanie" },
  { rx: /\bcocks\b/gi, rep: "roosters" },
  { rx: /\bcock\b/gi, rep: "rooster" },
  { rx: /\bpussies\b/gi, rep: "scaredy-cats" },
  { rx: /\bpussy\b/gi, rep: "scaredy-cat" },
  { rx: /\bc[\*u@]nts\b/gi, rep: "jerks" },
  { rx: /\bc[\*u@]nt\b/gi, rep: "jerk" },
  { rx: /\btwats\b/gi, rep: "fools" },
  { rx: /\btwat\b/gi, rep: "fool" },
  { rx: /\bfagg?otry\b/gi, rep: "nonsense" },
  { rx: /\bfagg?ots\b/gi, rep: "fools" },
  { rx: /\bfagg?ot\b/gi, rep: "fool" },
  { rx: /\bfags\b/gi, rep: "fools" },
  { rx: /\bfag\b/gi, rep: "fool" },
  { rx: /\bretarded\b/gi, rep: "silly" },
  { rx: /\bretards\b/gi, rep: "fools" },
  { rx: /\bretard\b/gi, rep: "fool" },
  // Censored asterisk forms occasionally returned by LRCLIB (e.g., f***, s***)
  { rx: /\bf\*{2,3}ing\b/gi, rep: "freaking" },
  { rx: /\bf\*{2,3}in(?:'|\b)/gi, rep: "freakin'" },
  { rx: /\bf\*{2,3}ed\b/gi, rep: "messed" },
  { rx: /\bf\*{2,3}\b/gi, rep: "fudge" },
  { rx: /\bs\*{2,3}t?\b/gi, rep: "stuff" },
  { rx: /\bb\*{3,4}\b/gi, rep: "witch" },
  { rx: /\bhell\b/gi, rep: "heck" }
];

// Clean singable substitutes for Lord's name in vain (only applied when filter is ON and NOT religious/worship)
const KARAOKE_LORDS_NAME_RULES = [
  { rx: /\boh[,\s]+my\s+f[\*u@]ck(?:ing|in'?)\s+god\b/gi, rep: "oh my gosh" },
  { rx: /\boh[,\s]+my\s+(?:(?:freak(?:ing|in'?)|good|sweet|dear|actual|literal)\s+)?god\b/gi, rep: "oh my gosh" },
  { rx: /\bo[,\s]+my\s+god\b/gi, rep: "oh my gosh" },
  { rx: /\bo-?m-?g\b/gi, rep: "oh my gosh" },
  { rx: /\boh[,\s]+god\b/gi, rep: "oh gosh" },
  { rx: /\bmy\s+god\s*!/gi, rep: "my goodness!" },
  { rx: /\bfor\s+god(?:'s|s)?\s+sake(?:s)?\b/gi, rep: "for goodness' sake" },
  { rx: /\bfor\s+christ(?:'s|s)?\s+sake(?:s)?\b/gi, rep: "for goodness' sake" },
  { rx: /\bfor\s+chrissake(?:s)?\b/gi, rep: "for goodness' sake" },
  { rx: /\bfor\s+the\s+love\s+of\s+(?:god|christ|jesus)\b/gi, rep: "for goodness' sake" },
  { rx: /\b(what|why|who|where|how)\s+in\s+(?:god(?:'s|s)?|christ(?:'s|s)?|the\s+lord(?:'s|s)?)\s+name\b/gi, rep: "$1 on earth" },
  { rx: /\bi\s+sw(?:ear|ore)\s+to\s+god\b/gi, rep: "I promise you" },
  { rx: /\bsw(?:ear|ore)\s+to\s+god\b/gi, rep: "promise you" },
  { rx: /\bjesus\s+(?:f[\*u@]ck(?:ing|in'?)|motherf[\*u@]ck(?:ing|in'?)|h\.?)\s+christ\b/gi, rep: "goodness gracious" },
  { rx: /\bjesus\s+christ\b/gi, rep: "goodness gracious" },
  { rx: /\boh[,\s]+(?:sweet\s+|dear\s+)?jesus\b/gi, rep: "oh goodness" },
  { rx: /\bsweet\s+(?:baby\s+)?jesus\b/gi, rep: "goodness gracious" },
  { rx: /\bjesus\s*!/gi, rep: "goodness!" },
  { rx: /\bchrist\s+almighty\b/gi, rep: "goodness gracious" },
  { rx: /\boh[,\s]+christ\b/gi, rep: "oh goodness" },
  { rx: /\bgood\s+god\b/gi, rep: "goodness me" },
  { rx: /\bgod\s+almighty\b/gi, rep: "goodness gracious" },
  { rx: /\boh[,\s]+my\s+lord\b/gi, rep: "oh my word" },
  { rx: /\bgood\s+lord\b/gi, rep: "goodness me" },
  { rx: /\bgod[\s-]+d[a\*@]mn(?:ed|it|ing)?\b/gi, rep: "doggone" },
  { rx: /\bgod[\s-]*dammit\b/gi, rep: "darn it" },
];

// Sanitize a single lyric line into safe tokens: [{ text: string, replaced: boolean }]
function sanitizeKaraokeLine(rawText, opts = {}) {
  const str = String(rawText || "").trim();
  if (!str) return { tokens: [], replacedCount: 0, isInterlude: true };

  // Collect all candidate replacement spans across built-in rules, parent custom words, and safety fallback
  const matches = [];

  KARAOKE_CLEAN_RULES.forEach((rule, priority) => {
    const gRx = new RegExp(rule.rx.source, "gi");
    let m;
    while ((m = gRx.exec(str)) !== null) {
      matches.push({
        start: m.index,
        end: m.index + m[0].length,
        original: m[0],
        replacement: matchReplacementCase(m[0], rule.rep),
        priority,
      });
    }
  });

  // Lord's name in vain singable swaps (skipped automatically on worship/religious songs & lines)
  const filterLords = typeof isLordsNameFilterEnabled === "function" ? isLordsNameFilterEnabled() : true;
  const lineIsReligious = Boolean(opts.isReligiousSong) || (typeof isReligiousLine === "function" && isReligiousLine(str));
  if (filterLords && !lineIsReligious) {
    KARAOKE_LORDS_NAME_RULES.forEach((rule, idx) => {
      const gRx = new RegExp(rule.rx.source, "gi");
      let m;
      while ((m = gRx.exec(str)) !== null) {
        const repText = rule.rep.includes("$1") && m[1]
          ? rule.rep.replace("$1", m[1])
          : rule.rep;
        matches.push({
          start: m.index,
          end: m.index + m[0].length,
          original: m[0],
          replacement: matchReplacementCase(m[0], repText),
          priority: 250 + idx,
        });
      }
    });
  }

  // Include parent-configured custom blocked words from Clean Studio Family Link
  const customWords = (typeof studioFamilyState !== "undefined" && studioFamilyState.paired && Array.isArray(studioFamilyState.policy?.customBlockedWords))
    ? studioFamilyState.policy.customBlockedWords
    : [];
  customWords.forEach((word) => {
    const clean = String(word || "").trim();
    if (clean.length < 2) return;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cRx = new RegExp(`\\b${escaped}\\b`, "gi");
    let m;
    while ((m = cRx.exec(str)) !== null) {
      matches.push({
        start: m.index,
        end: m.index + m[0].length,
        original: m[0],
        replacement: matchReplacementCase(m[0], "la-la"),
        priority: 500,
      });
    }
  });

  // Safety net: catch anything matched by BLOCKED_WORD_PATTERNS that didn't hit a specific rule
  if (typeof BLOCKED_WORD_PATTERNS !== "undefined" && Array.isArray(BLOCKED_WORD_PATTERNS)) {
    BLOCKED_WORD_PATTERNS.forEach((rx) => {
      const gRx = new RegExp(rx.source, "gi");
      let m;
      while ((m = gRx.exec(str)) !== null) {
        matches.push({
          start: m.index,
          end: m.index + m[0].length,
          original: m[0],
          replacement: matchReplacementCase(m[0], "la-la"),
          priority: 900,
        });
      }
    });
  }

  if (matches.length === 0) {
    return {
      tokens: [{ text: str, replaced: false }],
      replacedCount: 0,
      isInterlude: false,
    };
  }

  // Sort by earliest start, then longest span, then highest rule specificity
  matches.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.priority - b.priority);

  // Pick non-overlapping spans
  const chosen = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start < cursor) continue;
    chosen.push(m);
    cursor = m.end;
  }

  const tokens = [];
  let pos = 0;
  chosen.forEach((m) => {
    if (m.start > pos) {
      tokens.push({ text: str.slice(pos, m.start), replaced: false });
    }
    tokens.push({ text: m.replacement, replaced: true });
    pos = m.end;
  });
  if (pos < str.length) {
    tokens.push({ text: str.slice(pos), replaced: false });
  }

  return {
    tokens,
    replacedCount: chosen.length,
    isInterlude: false,
  };
}

// --- LRCLIB Fetcher for Karaoke (captures BOTH syncedLyrics and plainLyrics) ---
async function queryLrclibRecordForKaraoke(trackName, artistName, durationSec) {
  const params = new URLSearchParams({
    track_name: trackName,
    artist_name: artistName,
  });
  if (durationSec > 0) params.set("duration", String(durationSec));

  try {
    const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data && (data.syncedLyrics || data.plainLyrics)) {
        return {
          syncedLyrics: typeof data.syncedLyrics === "string" ? data.syncedLyrics.trim() : "",
          plainLyrics: typeof data.plainLyrics === "string" ? data.plainLyrics.trim() : "",
        };
      }
    }
  } catch (e) {}

  try {
    const searchParams = new URLSearchParams({
      track_name: trackName,
      artist_name: artistName,
    });
    const res = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`);
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list) || list.length === 0) return null;

    const withSynced = list.filter((item) => item && typeof item.syncedLyrics === "string" && item.syncedLyrics.trim());
    const pool = withSynced.length > 0
      ? withSynced
      : list.filter((item) => item && typeof item.plainLyrics === "string" && item.plainLyrics.trim());
    if (!pool.length) return null;

    if (durationSec > 0) {
      pool.sort((a, b) => {
        const da = Math.abs((Number(a.duration) || 0) - durationSec);
        const db = Math.abs((Number(b.duration) || 0) - durationSec);
        return da - db;
      });
    }
    return {
      syncedLyrics: typeof pool[0].syncedLyrics === "string" ? pool[0].syncedLyrics.trim() : "",
      plainLyrics: typeof pool[0].plainLyrics === "string" ? pool[0].plainLyrics.trim() : "",
    };
  } catch (e) {
    return null;
  }
}

function storeKaraokeLyricsInCache(uri, syncedLyrics, plainLyrics) {
  if (!uri) return;
  const s = typeof syncedLyrics === "string" ? syncedLyrics.trim() : "";
  const p = typeof plainLyrics === "string" ? plainLyrics.trim() : "";
  karaokeLyricsCacheByUri.set(uri, {
    status: s || p ? "ready" : "empty",
    syncedLyrics: s,
    plainLyrics: p,
  });
  // Cap cache size to avoid unbounded growth in long sessions
  if (karaokeLyricsCacheByUri.size > 60) {
    const firstKey = karaokeLyricsCacheByUri.keys().next().value;
    if (firstKey) karaokeLyricsCacheByUri.delete(firstKey);
  }
}

async function fetchKaraokeLyricsForTrack(track, forceRetry = false) {
  if (!track || !track.uri) return { status: "no-track" };
  if (isEpisodeUri(track.uri) || isRssEpisodeUri(track.uri)) {
    return { status: "podcast" };
  }

  // Reuse already-parsed syncedLyricLines from lyrics.js when loaded for this exact track
  if (!forceRetry && currentSyncedTrackUri === track.uri && Array.isArray(syncedLyricLines) && syncedLyricLines.length > 0) {
    return { status: "ready", parsedLines: syncedLyricLines, plainLyrics: "" };
  }

  if (!forceRetry && karaokeLyricsCacheByUri.has(track.uri)) {
    const cached = karaokeLyricsCacheByUri.get(track.uri);
    if (cached.status === "ready") {
      return {
        status: "ready",
        parsedLines: cached.syncedLyrics ? parseLrcLines(cached.syncedLyrics) : [],
        plainLyrics: cached.plainLyrics || "",
      };
    }
    return { status: "empty" };
  }

  if (!navigator.onLine) {
    return { status: "offline" };
  }

  const full = trackLookupByUri.get(track.uri) || track;
  const rawTitle = full.name || track.name || "";
  const cleanedTitle = cleanTrackTitleForLyrics(rawTitle);
  const artist = (full.artists && full.artists[0] && full.artists[0].name)
    || (track.artists && track.artists[0] && track.artists[0].name)
    || "";
  const durationSec = Math.round(((full.duration_ms || track.duration_ms || 0) / 1000));

  if (!rawTitle || !artist) {
    storeKaraokeLyricsInCache(track.uri, "", "");
    return { status: "empty" };
  }

  let rec = await queryLrclibRecordForKaraoke(rawTitle, artist, durationSec);
  if ((!rec || !rec.syncedLyrics) && cleanedTitle && cleanedTitle.toLowerCase() !== rawTitle.toLowerCase()) {
    const cleanedRec = await queryLrclibRecordForKaraoke(cleanedTitle, artist, durationSec);
    if (cleanedRec && (cleanedRec.syncedLyrics || (!rec && cleanedRec.plainLyrics))) {
      rec = cleanedRec;
    }
  }

  if (rec && (rec.syncedLyrics || rec.plainLyrics)) {
    storeKaraokeLyricsInCache(track.uri, rec.syncedLyrics, rec.plainLyrics);
    return {
      status: "ready",
      parsedLines: rec.syncedLyrics ? parseLrcLines(rec.syncedLyrics) : [],
      plainLyrics: rec.plainLyrics || "",
    };
  }

  storeKaraokeLyricsInCache(track.uri, "", "");
  return { status: "empty" };
}

// --- Karaoke Overlay UI ---
function setKaraokeBadge(text, tone = "") {
  const badge = document.getElementById("karaoke-clean-badge");
  if (!badge) return;
  badge.textContent = text;
  badge.className = "karaoke-clean-badge" + (tone ? ` ${tone}` : "");
}

function applyKaraokeFontSizeUI() {
  const stage = document.getElementById("karaoke-stage");
  if (!stage) return;
  stage.setAttribute("data-font-size", karaokeFontSize);
  const smallerBtn = document.getElementById("karaoke-font-dec-btn");
  const largerBtn = document.getElementById("karaoke-font-inc-btn");
  const idx = KARAOKE_SIZE_STEPS.indexOf(karaokeFontSize);
  if (smallerBtn) smallerBtn.disabled = idx <= 0;
  if (largerBtn) largerBtn.disabled = idx >= KARAOKE_SIZE_STEPS.length - 1;
}

function stepKaraokeFontSize(delta) {
  const idx = KARAOKE_SIZE_STEPS.indexOf(karaokeFontSize);
  const nextIdx = Math.min(KARAOKE_SIZE_STEPS.length - 1, Math.max(0, idx + delta));
  saveKaraokeFontSize(KARAOKE_SIZE_STEPS[nextIdx]);
  applyKaraokeFontSizeUI();
}

function syncKaraokePlayPauseIcon(paused) {
  const btn = document.getElementById("karaoke-play-pause-btn");
  if (!btn) return;
  if (paused) {
    btn.setAttribute("aria-label", "Play");
    btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5-11-6.5z"/></svg>`;
  } else {
    btn.setAttribute("aria-label", "Pause");
    btn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="M6.5 5h3.5v14H6.5V5zm7.5 0h3.5v14H14V5z"/></svg>`;
  }
}

function renderKaraokeEmptyState(title, subtitle, showRetry = false) {
  const stage = document.getElementById("karaoke-stage");
  if (!stage) return;
  stage.textContent = "";
  karaokeCurrentLines = [];
  karaokeIsSynced = false;
  karaokeActiveLineIndex = -1;

  const box = document.createElement("div");
  box.className = "karaoke-empty";

  const iconEl = document.createElement("div");
  iconEl.className = "karaoke-empty-note";
  iconEl.textContent = "♪";

  const h = document.createElement("div");
  h.className = "karaoke-empty-title";
  h.textContent = title;

  const p = document.createElement("div");
  p.className = "karaoke-empty-sub";
  p.textContent = subtitle;

  box.appendChild(iconEl);
  box.appendChild(h);
  box.appendChild(p);

  if (showRetry) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "secondary karaoke-retry-btn";
    btn.textContent = "Try Again";
    btn.onclick = () => loadAndRenderKaraokeForCurrentTrack(true);
    box.appendChild(btn);
  }

  stage.appendChild(box);
  const resyncBtn = document.getElementById("karaoke-resync-btn");
  if (resyncBtn) resyncBtn.style.display = "none";
}

function buildKaraokeLineElement(lineObj, idx, isSynced) {
  const btn = document.createElement(isSynced ? "button" : "div");
  btn.className = "karaoke-line" + (lineObj.isInterlude ? " is-interlude" : "") + (isSynced ? " is-synced" : " is-unsynced");
  btn.dataset.lineIdx = String(idx);
  if (isSynced) {
    btn.type = "button";
    btn.title = "Tap to jump to this line";
    btn.addEventListener("click", async () => {
      karaokeUserScrollUntilMs = 0;
      updateKaraokeResyncButton();
      if (typeof commitSeekPosition === "function") {
        await commitSeekPosition(lineObj.startMs);
      }
      updateKaraokeActiveLine(lineObj.startMs, true);
    });
  }

  if (lineObj.isInterlude) {
    btn.textContent = "♪  ♪  ♪";
    return btn;
  }

  lineObj.tokens.forEach((tok) => {
    if (tok.replaced) {
      const span = document.createElement("span");
      span.className = "karaoke-cleaned-word";
      span.textContent = tok.text;
      span.title = "Clean Karaoke substitute";
      btn.appendChild(span);
    } else {
      btn.appendChild(document.createTextNode(tok.text));
    }
  });

  return btn;
}

function renderKaraokeLyrics(parsedLines, plainLyrics) {
  const stage = document.getElementById("karaoke-stage");
  if (!stage) return;
  stage.textContent = "";

  karaokeCurrentLines = [];
  karaokeActiveLineIndex = -1;
  karaokeTotalReplaced = 0;

  if (Array.isArray(parsedLines) && parsedLines.length > 0) {
    karaokeIsSynced = true;
    const isReligiousSong = typeof isReligiousSongContext === "function"
      ? isReligiousSongContext(parsedLines, currentPlayingTrack)
      : false;
    const listWrap = document.createElement("div");
    listWrap.className = "karaoke-lines-wrap";

    parsedLines.forEach((row) => {
      const sanitized = sanitizeKaraokeLine(row.text, { isReligiousSong });
      karaokeTotalReplaced += sanitized.replacedCount;
      const lineObj = {
        startMs: row.startMs,
        endMs: row.endMs,
        tokens: sanitized.tokens,
        replacedCount: sanitized.replacedCount,
        isInterlude: sanitized.isInterlude,
      };
      const idx = karaokeCurrentLines.length;
      karaokeCurrentLines.push(lineObj);
      listWrap.appendChild(buildKaraokeLineElement(lineObj, idx, true));
    });

    stage.appendChild(listWrap);

    if (karaokeTotalReplaced > 0) {
      setKaraokeBadge(
        `Clean Karaoke · ${karaokeTotalReplaced} word${karaokeTotalReplaced === 1 ? "" : "s"} made clean`,
        "cleaned"
      );
    } else {
      setKaraokeBadge("Clean Karaoke · All Clean", "clean");
    }

    const posMs = getKaraokePlaybackPosMs();
    updateKaraokeActiveLine(posMs, true);
    return;
  }

  if (plainLyrics && plainLyrics.trim()) {
    karaokeIsSynced = false;
    const rawLines = plainLyrics.split(/\r?\n/);
    const isReligiousSong = typeof isReligiousSongContext === "function"
      ? isReligiousSongContext(rawLines, currentPlayingTrack)
      : false;
    const listWrap = document.createElement("div");
    listWrap.className = "karaoke-lines-wrap unsynced";

    rawLines.forEach((rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        const spacer = document.createElement("div");
        spacer.className = "karaoke-verse-gap";
        listWrap.appendChild(spacer);
        return;
      }
      const sanitized = sanitizeKaraokeLine(trimmed, { isReligiousSong });
      karaokeTotalReplaced += sanitized.replacedCount;
      const lineObj = {
        startMs: 0,
        endMs: 0,
        tokens: sanitized.tokens,
        replacedCount: sanitized.replacedCount,
        isInterlude: sanitized.isInterlude,
      };
      const idx = karaokeCurrentLines.length;
      karaokeCurrentLines.push(lineObj);
      listWrap.appendChild(buildKaraokeLineElement(lineObj, idx, false));
    });

    stage.appendChild(listWrap);
    stage.scrollTop = 0;

    if (karaokeTotalReplaced > 0) {
      setKaraokeBadge(
        `Manual Scroll · ${karaokeTotalReplaced} word${karaokeTotalReplaced === 1 ? "" : "s"} made clean`,
        "cleaned"
      );
    } else {
      setKaraokeBadge("Manual Scroll · All Clean", "clean");
    }
    return;
  }

  setKaraokeBadge("No Lyrics Found");
  renderKaraokeEmptyState(
    "Lyrics aren't available yet",
    "This song doesn't have lyrics in the lyrics library right now.",
    true
  );
}

function getKaraokePlaybackPosMs() {
  if (typeof getInterpolatedPlaybackPosMs === "function") {
    const v = getInterpolatedPlaybackPosMs();
    if (Number.isFinite(v) && v >= 0) return v;
  }
  return Number(currentPositionMs) || 0;
}

function updateKaraokeResyncButton() {
  const btn = document.getElementById("karaoke-resync-btn");
  if (!btn) return;
  const userScrolled = karaokeIsSynced && karaokeUserScrollUntilMs > Date.now();
  btn.style.display = userScrolled ? "inline-flex" : "none";
}

function updateKaraokeActiveLine(posMs, forceScroll = false) {
  if (!karaokeIsSynced || karaokeCurrentLines.length === 0) return;
  const stage = document.getElementById("karaoke-stage");
  if (!stage) return;

  // Lead slightly (120ms) so the line lights up right as you begin singing it
  const targetMs = Math.max(0, Number(posMs) || 0) + 120;

  let nextIdx = -1;
  for (let i = 0; i < karaokeCurrentLines.length; i++) {
    if (karaokeCurrentLines[i].startMs <= targetMs) {
      nextIdx = i;
    } else {
      break;
    }
  }

  if (nextIdx === karaokeActiveLineIndex && !forceScroll) return;
  karaokeActiveLineIndex = nextIdx;

  const lineEls = stage.querySelectorAll(".karaoke-line");
  lineEls.forEach((el, i) => {
    el.classList.toggle("is-active", i === nextIdx);
    el.classList.toggle("is-past", nextIdx >= 0 && i < nextIdx);
    el.classList.toggle("is-upcoming", nextIdx < 0 || i > nextIdx);
  });

  const canAutoScroll = forceScroll || Date.now() >= karaokeUserScrollUntilMs;
  if (canAutoScroll && nextIdx >= 0 && lineEls[nextIdx]) {
    try {
      lineEls[nextIdx].scrollIntoView({
        behavior: forceScroll ? "auto" : "smooth",
        block: "center",
      });
    } catch (e) {}
  }
}

function updateKaraokeProgressUI(posMs) {
  const durMs = Number(currentDurationMs) || Number(currentPlayingTrack?.duration_ms) || 0;
  const clamped = durMs > 0 ? Math.min(durMs, Math.max(0, posMs)) : Math.max(0, posMs);

  const elap = document.getElementById("karaoke-elapsed");
  const dur = document.getElementById("karaoke-duration");
  const slider = document.getElementById("karaoke-seek-slider");

  if (elap && !karaokeSeeking) elap.textContent = formatDuration(clamped);
  if (dur) dur.textContent = formatDuration(durMs);
  if (slider && !karaokeSeeking) {
    slider.max = String(Math.max(1000, durMs));
    slider.value = String(Math.min(Math.max(1000, durMs), Math.round(clamped)));
  }
}

function startKaraokeTicker() {
  stopKaraokeTicker();
  karaokeTickerId = setInterval(() => {
    if (!karaokeOpen) return;
    const posMs = getKaraokePlaybackPosMs();
    updateKaraokeProgressUI(posMs);
    updateKaraokeActiveLine(posMs, false);
    updateKaraokeResyncButton();
  }, 80);
}

function stopKaraokeTicker() {
  if (karaokeTickerId) {
    clearInterval(karaokeTickerId);
    karaokeTickerId = null;
  }
}

function updateKaraokeTrackHeader(track) {
  const titleEl = document.getElementById("karaoke-track-title");
  const artistEl = document.getElementById("karaoke-track-artist");
  if (!track) {
    if (titleEl) titleEl.textContent = "Clean Karaoke";
    if (artistEl) artistEl.textContent = "No song playing";
    return;
  }
  const full = (track.uri && trackLookupByUri.get(track.uri)) || track;
  if (titleEl) titleEl.textContent = full.name || "Untitled";
  if (artistEl) {
    artistEl.textContent = (full.artists || []).map((a) => a.name).join(", ") || "—";
  }
}

async function loadAndRenderKaraokeForCurrentTrack(forceRetry = false) {
  const track = currentPlayingTrack;
  updateKaraokeTrackHeader(track);
  syncKaraokePlayPauseIcon(isPaused);
  updateKaraokeProgressUI(getKaraokePlaybackPosMs());

  if (!track || !track.uri) {
    karaokeRenderedTrackUri = null;
    setKaraokeBadge("Clean Karaoke");
    renderKaraokeEmptyState(
      "Pick a song to sing along!",
      "Start playing any song in Clean Music, then open Karaoke for clean scrolling lyrics."
    );
    return;
  }

  if (isEpisodeUri(track.uri) || isRssEpisodeUri(track.uri)) {
    karaokeRenderedTrackUri = track.uri;
    setKaraokeBadge("Podcast Playing");
    renderKaraokeEmptyState(
      "Karaoke is for songs",
      "You're currently listening to a podcast episode. Play a song to view Clean Karaoke lyrics."
    );
    return;
  }

  const targetUri = track.uri;
  karaokeRenderedTrackUri = targetUri;
  setKaraokeBadge("Loading lyrics...");
  renderKaraokeEmptyState("Finding clean lyrics...", `Loading sing-along lyrics for "${track.name || "this song"}"...`);

  const result = await fetchKaraokeLyricsForTrack(track, forceRetry);
  // Abort if user switched tracks or closed Karaoke while loading
  if (!karaokeOpen || !currentPlayingTrack || currentPlayingTrack.uri !== targetUri) return;

  if (result.status === "ready") {
    renderKaraokeLyrics(result.parsedLines, result.plainLyrics);
  } else if (result.status === "offline") {
    setKaraokeBadge("Offline");
    renderKaraokeEmptyState(
      "You're offline",
      "Reconnect to the internet to load synced Karaoke lyrics for this song.",
      true
    );
  } else {
    setKaraokeBadge("No Lyrics Found");
    renderKaraokeEmptyState(
      "Lyrics aren't available yet",
      "This track doesn't have lyrics in the lyrics library right now.",
      true
    );
  }
}

function openKaraokeModal() {
  const modal = document.getElementById("karaoke-modal");
  if (!modal) return;
  karaokeOpen = true;
  karaokeUserScrollUntilMs = 0;
  applyKaraokeFontSizeUI();
  modal.style.display = "flex";
  document.body.classList.add("karaoke-open");
  if (typeof pushModalHistoryState === "function") {
    pushModalHistoryState("karaoke-modal");
  }
  loadAndRenderKaraokeForCurrentTrack(false);
  startKaraokeTicker();
}

function closeKaraokeModal(fromPopstate = false) {
  const modal = document.getElementById("karaoke-modal");
  if (!modal) return;
  const wasOpen = modal.style.display === "flex" || karaokeOpen;
  karaokeOpen = false;
  stopKaraokeTicker();
  modal.style.display = "none";
  document.body.classList.remove("karaoke-open");
  if (wasOpen && typeof popModalHistoryIfTop === "function") {
    popModalHistoryIfTop("karaoke-modal", fromPopstate === true);
  }
}

// Called from lyrics.js / spotify.js whenever the track changes or fresh lyrics finish loading
function refreshKaraokeViewForTrack(track, lyricsJustLoaded = false) {
  updateKaraokeLauncherButton(track);
  if (!karaokeOpen) return;
  const uri = track && track.uri ? track.uri : null;
  if (uri !== karaokeRenderedTrackUri || lyricsJustLoaded) {
    loadAndRenderKaraokeForCurrentTrack(false);
  } else {
    updateKaraokeTrackHeader(track);
  }
}

function updateKaraokeLauncherButton(track) {
  const btn = document.getElementById("karaoke-btn");
  if (!btn) return;
  const isPodcast = Boolean(track && track.uri && (isEpisodeUri(track.uri) || isRssEpisodeUri(track.uri)));
  btn.style.display = isPodcast ? "none" : "inline-flex";
}

function initKaraokeControls() {
  const openBtn = document.getElementById("karaoke-btn");
  const closeBtn = document.getElementById("karaoke-close-btn");
  const decBtn = document.getElementById("karaoke-font-dec-btn");
  const incBtn = document.getElementById("karaoke-font-inc-btn");
  const resyncBtn = document.getElementById("karaoke-resync-btn");
  const stage = document.getElementById("karaoke-stage");
  const prevBtn = document.getElementById("karaoke-prev-btn");
  const back10Btn = document.getElementById("karaoke-back-10-btn");
  const playBtn = document.getElementById("karaoke-play-pause-btn");
  const fwd10Btn = document.getElementById("karaoke-fwd-10-btn");
  const nextBtn = document.getElementById("karaoke-next-btn");
  const seekSlider = document.getElementById("karaoke-seek-slider");

  if (openBtn) openBtn.onclick = openKaraokeModal;
  if (closeBtn) closeBtn.onclick = () => closeKaraokeModal(false);
  if (decBtn) decBtn.onclick = () => stepKaraokeFontSize(-1);
  if (incBtn) incBtn.onclick = () => stepKaraokeFontSize(1);
  if (resyncBtn) {
    resyncBtn.onclick = () => {
      karaokeUserScrollUntilMs = 0;
      updateKaraokeResyncButton();
      updateKaraokeActiveLine(getKaraokePlaybackPosMs(), true);
    };
  }

  // Pause auto-scroll briefly when user scrolls manually by touch or wheel
  if (stage) {
    const markManualScroll = () => {
      if (!karaokeIsSynced) return;
      karaokeUserScrollUntilMs = Date.now() + 4500;
      updateKaraokeResyncButton();
    };
    stage.addEventListener("wheel", markManualScroll, { passive: true });
    stage.addEventListener("touchstart", markManualScroll, { passive: true });
  }

  if (prevBtn) prevBtn.onclick = () => { if (typeof playPrevTrackSmart === "function") playPrevTrackSmart(); };
  if (back10Btn) back10Btn.onclick = () => { if (typeof stepSeekBySeconds === "function") stepSeekBySeconds(-10); };
  if (playBtn) playBtn.onclick = () => { if (typeof togglePlayPause === "function") togglePlayPause(); };
  if (fwd10Btn) fwd10Btn.onclick = () => { if (typeof stepSeekBySeconds === "function") stepSeekBySeconds(10); };
  if (nextBtn) nextBtn.onclick = () => { if (typeof playNextTrackSmart === "function") playNextTrackSmart(); };

  if (seekSlider) {
    seekSlider.addEventListener("input", () => {
      karaokeSeeking = true;
      const val = Number(seekSlider.value) || 0;
      const elap = document.getElementById("karaoke-elapsed");
      if (elap) elap.textContent = formatDuration(val);
    });
    seekSlider.addEventListener("change", async () => {
      const val = Number(seekSlider.value) || 0;
      karaokeSeeking = false;
      karaokeUserScrollUntilMs = 0;
      if (typeof commitSeekPosition === "function") {
        await commitSeekPosition(val);
      }
      updateKaraokeActiveLine(val, true);
    });
  }

  applyKaraokeFontSizeUI();
  syncKaraokePlayPauseIcon(isPaused);
}
