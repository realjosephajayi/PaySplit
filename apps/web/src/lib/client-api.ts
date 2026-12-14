/** Browser-side calls to /api/v1. Same-origin, JSON only; the session cookie authenticates. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: { code: string; message: string; details?: unknown } };

export async function api<T = unknown>(path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? {} : { "Content-Type": "application/json" },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      cache: "no-store",
    });
    const json = (await response.json().catch(() => null)) as { data?: T; error?: { code: string; message: string } } | null;
    if (response.ok && json && "data" in json) return { ok: true, data: json.data as T };
    return { ok: false, status: response.status, error: json?.error ?? { code: "unknown", message: "Something went wrong. Try again." } };
  } catch {
    return { ok: false, status: 0, error: { code: "network", message: "You appear to be offline. Check your connection and try again." } };
  }
}
