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
let activeRefreshToken: string | null = null;
let activeRefreshPromise: Promise<AuthSession | null> | null = null;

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
}

export function clearStoredSession() {
  sessionStorage.removeItem(SESSION_STORAGE_KEY);
}

function refreshSession(refreshToken: string) {
  if (activeRefreshPromise && activeRefreshToken === refreshToken) {
    return activeRefreshPromise;
  }

  const request = (async (): Promise<AuthSession | null> => {
    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken })
    });
    if (!response.ok) {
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
    }
  });
  activeRefreshToken = refreshToken;
  activeRefreshPromise = trackedRequest;
  return trackedRequest;
}

export async function fetchWithAuth(
  path: string,
  init: RequestInit,
  session: AuthSession,
  onSessionChange: (session: AuthSession | null) => void
) {
  const send = (accessToken: string) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    return fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  };

  const response = await send(session.accessToken);
  if (response.status !== 401 || init.signal?.aborted) {
    return response;
  }

  const nextSession = await refreshSession(session.refreshToken);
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
