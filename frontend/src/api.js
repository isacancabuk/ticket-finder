// API base path — proxied through Vite in dev
export const API_BASE = import.meta.env.VITE_API_BASE || "/api";

/**
 * Centralized fetch helper for API requests.
 * Automatically attaches headers needed (e.g., bypassing ngrok warnings)
 * and uses the configured API_BASE.
 * Dispatches a custom 'auth-unauthorized' event on 401 from mutating requests.
 */
export async function apiFetch(endpoint, options = {}) {
  const url = endpoint.startsWith("http") ? endpoint : `${API_BASE}${endpoint}`;

  // Inject admin token if available
  const token = localStorage.getItem("admin_token");

  const headers = {
    // Bypass ngrok's browser warning page which interferes with missing CORS headers / JSON fetch
    "ngrok-skip-browser-warning": "true",
    // Bypass localtunnel's reminder page
    "Bypass-Tunnel-Reminder": "true",
    // Attach admin auth token when present
    ...(token ? { "x-admin-token": token } : {}),
    ...options.headers,
  };

  const res = await fetch(url, { ...options, headers });

  // Broadcast 401 on user-initiated mutating requests so the global toast can notify the user
  // Exclude background housekeeping endpoints that already fail silently
  if (res.status === 401) {
    const method = (options.method || "GET").toUpperCase();
    const isSilentEndpoint = endpoint.includes("auto-expire");
    if (method !== "GET" && !isSilentEndpoint) {
      window.dispatchEvent(new CustomEvent("auth-unauthorized"));
    }
  }

  return res;
}
