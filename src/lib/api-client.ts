export const EDGE_API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "https://vetodesk-edge.atlasquant-edge.workers.dev";

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${EDGE_API_BASE}${normalized}`;
}

export function authHeaders(token: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {},
  token: string | null = null
): Promise<{ ok: boolean; status: number; data: T }> {
  const hasBody = options.body !== undefined && options.body !== null;
  const baseHeaders: Record<string, string> = hasBody
    ? { "Content-Type": "application/json" }
    : {};
  const existingHeaders =
    options.headers instanceof Headers
      ? Object.fromEntries(options.headers.entries())
      : (options.headers as Record<string, string> | undefined) ?? {};
  const headers = authHeaders(token, { ...baseHeaders, ...existingHeaders });

  const res = await fetch(apiUrl(path), {
    ...options,
    headers,
    cache: options.cache ?? "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}
