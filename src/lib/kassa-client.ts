export class KassaRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = "KassaRequestError";
  }
}

export function kassaPost<T>(path: string, payload: unknown): Promise<T> {
  return kassaSend<T>("POST", path, payload);
}

/** One JSON request to the web app's own API, with the server's message on failure. */
export async function kassaSend<T>(method: "POST" | "PATCH" | "DELETE", path: string, payload: unknown = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("Cannot connect to Kassa. Check your internet connection.");
  }
  const result: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result === "object" && "message" in result
      ? (result as { message: unknown }).message
      : null;
    const code = result && typeof result === "object" && "code" in result && typeof result.code === "string" ? result.code : undefined;
    throw new KassaRequestError(
      typeof message === "string"
        ? message
        : Array.isArray(message)
          ? message.filter((m): m is string => typeof m === "string").join(". ")
          : "Request failed. Please try again.",
      response.status, code,
    );
  }
  return result as T;
}
