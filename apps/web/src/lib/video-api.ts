function resolveApiBaseUrl() {
  const configuredUrl =
    process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

  if (typeof window !== "undefined" && window.location.hostname) {
    try {
      const url = new URL(configuredUrl);
      if (
        (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
        window.location.hostname !== "localhost" &&
        window.location.hostname !== "127.0.0.1"
      ) {
        url.hostname = window.location.hostname;
      }
      return url.toString().replace(/\/+$/, "");
    } catch {
      // Keep the configured value when it is not a valid absolute URL.
    }
  }

  return configuredUrl.replace(/\/+$/, "");
}

export const API_BASE_URL = resolveApiBaseUrl();

export async function readApiResponse<T>(response: Response): Promise<T> {
  const result: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    if (result && typeof result === "object" && "message" in result) {
      if (typeof result.message === "string") {
        message = result.message;
      } else if (
        Array.isArray(result.message) &&
        result.message.every((item) => typeof item === "string")
      ) {
        message = result.message.join(", ");
      }
    }
    throw new Error(message);
  }
  if (result === undefined) {
    throw new Error("The API returned an invalid response");
  }
  return result as T;
}
