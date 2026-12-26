export const EDGE_API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "https://vetodesk-edge.atlasquant-edge.workers.dev";

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${EDGE_API_BASE}${normalized}`;
}
