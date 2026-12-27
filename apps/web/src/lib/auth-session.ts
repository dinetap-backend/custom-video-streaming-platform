import { API_BASE_URL, readApiResponse } from "./video-api";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface AuthSession {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse extends AuthSession {
  tokenType: "Bearer";
  expiresIn: number;
  refreshExpiresIn: number;
}

const SESSION_STORAGE_KEY = "video-platform-session";
export const AUTH_SESSION_CHANGE_EVENT = "video-platform-session-change";
let activeRefreshToken: string | null = null;
let activeRefreshApiBaseUrl: string | null = null;
let activeRefreshPromise: Promise<AuthSession | null> | null = null;

function notifySessionChange() {
  window.dispatchEvent(new Event(AUTH_SESSION_CHANGE_EVENT));
}

function isAuthSession(value: unknown): value is AuthSession {
  if (!value || typeof value !== "object") {
    return false;
  }

  const session = value as Partial<AuthSession>;
  return (
    typeof session.accessToken === "string" &&
    typeof session.refreshToken === "string" &&
    !!session.user &&
    typeof session.user.id === "string" &&
    typeof session.user.email === "string" &&
    typeof session.user.displayName === "string" &&
    typeof session.user.createdAt === "string"
  );
}

export function loadStoredSession(): AuthSession | null {
  const stored = sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (stored === null) {
    return null;
  }

  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    clearStoredSession();
    throw new Error("Stored sign-in data is invalid. Please sign in again.");
  }
  if (!isAuthSession(value)) {
    clearStoredSession();
    throw new Error("Stored sign-in data is invalid. Please sign in again.");
  }
  return value;
}

export function saveStoredSession(session: AuthSession) {
  sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  notifySessionChange();
}

export function clearStoredSession() {
  sessionStorage.removeItem(SESSION_STORAGE_KEY);
  notifySessionChange();
}

function refreshSession(refreshToken: string, apiBaseUrl: string) {
  if (
    activeRefreshPromise &&
    activeRefreshToken === refreshToken &&
    activeRefreshApiBaseUrl === apiBaseUrl
  ) {
    return activeRefreshPromise;
  }

  const request = (async (): Promise<AuthSession | null> => {
    const response = await fetch(`${apiBaseUrl}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken })
    });
    if (response.status === 400 || response.status === 401) {
      return null;
    }

    const refreshed = await readApiResponse<AuthResponse>(response);
    return {
      user: refreshed.user,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken
    };
  })();

  const trackedRequest = request.finally(() => {
    if (activeRefreshPromise === trackedRequest) {
      activeRefreshPromise = null;
      activeRefreshToken = null;
      activeRefreshApiBaseUrl = null;
    }
  });
  activeRefreshToken = refreshToken;
  activeRefreshApiBaseUrl = apiBaseUrl;
  activeRefreshPromise = trackedRequest;
  return trackedRequest;
}

export async function fetchWithAuth(
  path: string,
  init: RequestInit,
  session: AuthSession,
  onSessionChange: (session: AuthSession | null) => void,
  apiBaseUrl = API_BASE_URL
) {
  const normalizedApiBaseUrl = apiBaseUrl.replace(/\/+$/, "");
  const send = (accessToken: string) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    return fetch(`${normalizedApiBaseUrl}${path}`, { ...init, headers });
  };

  // Another request may have rotated the tokens since the caller read them.
  // Reusing the old, revoked refresh token would sign the user out.
  const latestSession = () => {
    const stored = loadStoredSession();
    return stored?.user.id === session.user.id ? stored : session;
  };

  const sentSession = latestSession();
  const response = await send(sentSession.accessToken);
  if (response.status !== 401 || init.signal?.aborted) {
    return response;
  }

  const currentSession = latestSession();
  if (currentSession.accessToken !== sentSession.accessToken) {
    onSessionChange(currentSession);
    return send(currentSession.accessToken);
  }

  const nextSession = await refreshSession(
    currentSession.refreshToken,
    normalizedApiBaseUrl
  );
  if (!nextSession) {
    clearStoredSession();
    onSessionChange(null);
    return response;
  }

  saveStoredSession(nextSession);
  onSessionChange(nextSession);

  const retriedResponse = await send(nextSession.accessToken);
  if (retriedResponse.status === 401) {
    clearStoredSession();
    onSessionChange(null);
  }
  return retriedResponse;
}
