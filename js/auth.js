// =========================================================
// Spotify OAuth 2.0 PKCE (with CSRF state) & API Client
// =========================================================

let inFlightRefreshPromise = null;

function generateRandomString(length) {
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const values = crypto.getRandomValues(new Uint8Array(length));
  return values.reduce((acc, x) => acc + possible[x % possible.length], "");
}

async function sha256(plain) {
  const encoder = new TextEncoder();
  const data = encoder.encode(plain);
  return window.crypto.subtle.digest("SHA-256", data);
}

function base64encode(input) {
  return btoa(String.fromCharCode(...new Uint8Array(input)))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

// Clear only Spotify/PKCE auth keys so RSS feeds, skin, speed, and history stay intact on logout
function clearSpotifyAuthStorage() {
  const authKeys = [
    "sp_access_token",
    "sp_refresh_token",
    "sp_expires_at",
    "pkce_code_verifier",
    "pkce_oauth_state"
  ];
  authKeys.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  });
  accessToken = null;
}

async function redirectToSpotifyAuth() {
  const codeVerifier = generateRandomString(64);
  const oauthState = generateRandomString(32);
  const hashed = await sha256(codeVerifier);
  const codeChallenge = base64encode(hashed);

  localStorage.setItem("pkce_code_verifier", codeVerifier);
  localStorage.setItem("pkce_oauth_state", oauthState);

  const authUrl = new URL("https://accounts.spotify.com/authorize");
  authUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    scope: SCOPES,
    state: oauthState,
    code_challenge_method: "S256",
    code_challenge: codeChallenge,
    redirect_uri: REDIRECT_URI,
  }).toString();

  window.location.href = authUrl.toString();
}

function verifyOAuthState(returnedState) {
  const expectedState = localStorage.getItem("pkce_oauth_state");
  localStorage.removeItem("pkce_oauth_state");
  if (!expectedState || !returnedState || expectedState !== returnedState) {
    return false;
  }
  return true;
}

async function exchangeCodeForToken(code) {
  const codeVerifier = localStorage.getItem("pkce_code_verifier");
  localStorage.removeItem("pkce_code_verifier");
  try {
    const response = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: codeVerifier || "",
      }),
    });
    const data = await response.json();
    if (data.access_token) {
      saveTokens(data);
      window.history.replaceState({}, document.title, REDIRECT_URI);
    } else {
      showError("Token exchange failed: " + (data.error_description || data.error || JSON.stringify(data)), true);
    }
  } catch (err) {
    showError("Network error reaching accounts.spotify.com: " + err.message, true);
    if (window.CleanStudioAllowlist && navigator.onLine) {
      window.CleanStudioAllowlist.reportBlocked(
        "accounts.spotify.com",
        "Could not complete Spotify sign-in (accounts.spotify.com was blocked or unreachable). Make sure accounts.spotify.com and the CAPTCHA sites are approved, and temporarily unblock google.com during sign-in.",
        { showSpotifyLoginTip: true }
      );
    }
  }
}

// Deduplicate concurrent token refresh calls so parallel API requests share a single refresh
async function refreshAccessToken() {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  const refreshToken = localStorage.getItem("sp_refresh_token");
  if (!refreshToken) return false;

  inFlightRefreshPromise = (async () => {
    try {
      const response = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: CLIENT_ID,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      });
      const data = await response.json();
      if (data.access_token) {
        saveTokens(data);
        return true;
      }
      showError("Session refresh failed (" + (data.error_description || data.error || response.status) + "). Tap Log Out and sign in again.");
    } catch (err) {
      showError("Network error refreshing token: " + err.message);
      if (window.CleanStudioAllowlist && navigator.onLine) {
        window.CleanStudioAllowlist.reportBlocked(
          "accounts.spotify.com",
          "Could not refresh your Spotify session (accounts.spotify.com was blocked or unreachable).",
          { showSpotifyLoginTip: true }
        );
      }
    } finally {
      inFlightRefreshPromise = null;
    }
    return false;
  })();

  return inFlightRefreshPromise;
}

function saveTokens(data) {
  accessToken = data.access_token;
  localStorage.setItem("sp_access_token", data.access_token);
  localStorage.setItem("sp_expires_at", Date.now() + data.expires_in * 1000);
  if (data.refresh_token) {
    localStorage.setItem("sp_refresh_token", data.refresh_token);
  }
}

async function getValidToken() {
  const expiresAt = Number(localStorage.getItem("sp_expires_at") || 0);
  if (Date.now() > expiresAt - 60000) {
    await refreshAccessToken();
  }
  return localStorage.getItem("sp_access_token");
}

// --- Spotify Web API Calls (supports both relative endpoints and full pagination `next` URLs) ---
async function spotifyFetch(endpointOrUrl, options = {}) {
  if (!navigator.onLine) {
    throw new Error("Device is offline. Reconnect to Wi-Fi or mobile data to stream or search Spotify.");
  }
  const token = await getValidToken();
  if (!token) {
    throw new Error("No valid login token. Tap Log Out and sign in again.");
  }
  const url = /^https?:\/\//i.test(endpointOrUrl)
    ? endpointOrUrl
    : `https://api.spotify.com/v1${endpointOrUrl}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (e) {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 120)}`);
      }
      return text;
    }
  }
  if (!res.ok) {
    const apiMsg = json?.error?.message || res.statusText || "Unknown API error";
    if (res.status === 403) {
      throw new Error(`403 Forbidden (${apiMsg}). Verify permissions/User Management and log out/in after scope updates.`);
    }
    throw new Error(`HTTP ${res.status}: ${apiMsg}`);
  }
  return json;
}
