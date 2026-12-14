/**
 * Small JSON-over-HTTPS helper shared by the adapters. It never logs request
 * bodies, headers or secrets, and it tells a timeout or network failure apart
 * from an HTTP answer, because for money "no answer" is not "no".
 */
export type HttpResult =
  | { kind: "response"; status: number; body: unknown }
  | { kind: "network_error"; message: string };

export interface HttpOptions {
  fetch?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

export async function requestJson(
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: unknown },
  options: HttpOptions = {},
): Promise<HttpResult> {
  const doFetch = options.fetch ?? fetch;
  try {
    const response = await doFetch(url, {
      method: init.method,
      headers: { Accept: "application/json", ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...init.headers },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { message: text.slice(0, 200) };
      }
    }
    return { kind: "response", status: response.status, body };
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    return { kind: "network_error", message: name === "TimeoutError" || name === "AbortError" ? "timed out" : "network error" };
  }
}

/** Reads `obj.a.b.c` from untrusted JSON without throwing. */
export function pick(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function pickString(value: unknown, ...path: string[]): string | null {
  const found = pick(value, ...path);
  if (typeof found === "string" && found.length > 0) return found;
  if (typeof found === "number" && Number.isFinite(found)) return String(found);
  return null;
}

/** The provider's error message, trimmed, for showing to a person. Never includes request data. */
export function providerMessage(body: unknown, fallback: string): string {
  const message = pickString(body, "message") ?? pickString(body, "error") ?? pickString(body, "error", "message");
  return (message ?? fallback).slice(0, 200);
}
