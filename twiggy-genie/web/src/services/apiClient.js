const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'tg_auth_token';
const REMEMBER_KEY = 'tg_auth_remember';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export function getStoredToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

export function storeToken(token, remember = false) {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REMEMBER_KEY);
    if (!token) return;
    if (remember) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(REMEMBER_KEY, '1');
    } else {
      sessionStorage.setItem(TOKEN_KEY, token);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function clearStoredToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Ignore
  }
}

export function formatInr(amount) {
  const num = Number(amount || 0);
  return `₹${num.toFixed(2)}`;
}

export class ApiClientError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Performs an authenticated or public JSON API request against the Express backend.
 */
export async function apiRequest(path, { method = 'GET', body = undefined, token = undefined, skipUnauthorizedHandler = false } = {}) {
  const activeToken = token !== undefined ? token : getStoredToken();
  const headers = {};
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to reach the Twiggy Genie server. Make sure the backend is running.');
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const code = data?.error?.code || `HTTP_${response.status}`;
    const message = data?.error?.message || `Request failed (${response.status}).`;
    if (response.status === 401 && !skipUnauthorizedHandler && unauthorizedHandler) {
      unauthorizedHandler(message);
    }
    throw new ApiClientError(response.status, code, message, data?.error?.details || null);
  }

  return data;
}

/**
 * Opens a POST Server-Sent Events (SSE) stream and dispatches parsed events
 * cleanly until completion or abort.
 */
export async function streamSseRequest(path, { body, signal, onEvent }) {
  const activeToken = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
  };
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to reach the AI Genie stream. Check your connection.');
  }

  if (!response.ok) {
    const errData = await response.json().catch(() => null);
    const code = errData?.error?.code || `HTTP_${response.status}`;
    const message = errData?.error?.message || `Streaming request failed (${response.status}).`;
    if (response.status === 401 && unauthorizedHandler) {
      unauthorizedHandler(message);
    }
    throw new ApiClientError(response.status, code, message);
  }

  if (!response.body) {
    throw new ApiClientError(500, 'STREAM_UNSUPPORTED', 'Streaming response body unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundaryIdx;
    while ((boundaryIdx = buffer.indexOf('\n\n')) !== -1) {
      const rawBlock = buffer.slice(0, boundaryIdx);
      buffer = buffer.slice(boundaryIdx + 2);
      if (!rawBlock.trim()) continue;

      let eventName = 'message';
      const dataLines = [];
      for (const line of rawBlock.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length > 0) {
        let parsed = null;
        try {
          parsed = JSON.parse(dataLines.join('\n'));
        } catch {
          parsed = { raw: dataLines.join('\n') };
        }
        onEvent(eventName, parsed);
      }
    }
  }
}
