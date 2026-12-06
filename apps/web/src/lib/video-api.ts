export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001"
).replace(/\/+$/, "");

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
