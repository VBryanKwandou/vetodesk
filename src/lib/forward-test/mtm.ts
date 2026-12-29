import type { ForwardTestSessionState } from "./types";

function roundN(v: number, digits: number): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/**
 * Pure browser-safe live mark-to-market overlay (0 Cloudflare calls, 0 Vercel CPU, 0 node:* imports).
 */
export function applyBrowserLiveMtm(
  session: ForwardTestSessionState,
  quotesBySym: Record<string, { price: number }>
): { liveEquityUsd: number; liveUnrealizedPnlUsd: number; liveDeltaPct: number } {
  let liveUnrealized = 0;
  for (const cand of session.candidates) {
    const pos = cand.position;
    if (!pos || pos.direction === "FLAT") continue;
    if (pos.direction === "LONG") {
      const q = quotesBySym[pos.symbol];
      if (q && q.price > 0) {
        liveUnrealized += (q.price - pos.entryPrice) * pos.units;
      } else {
        liveUnrealized += pos.unrealizedPnlUsd;
      }
    } else if (pos.direction === "LP_ACTIVE") {
      const q = quotesBySym.SOL;
      if (q && q.price > 0 && pos.entryPrice > 0) {
        const ratio = q.price / pos.entryPrice;
        const ilPct = ratio > 0 ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
        const ilUsd = pos.sizeUsd * ilPct * 1.6;
        const invDelta = (q.price - pos.entryPrice) * pos.units;
        liveUnrealized += invDelta + ilUsd + pos.accruedLpFeesUsd;
      } else {
        liveUnrealized += pos.unrealizedPnlUsd;
      }
    }
  }
  const liveEquityUsd = roundN(session.startingCapitalUsd + session.realizedPnlUsd + liveUnrealized, 2);
  const liveDeltaPct = roundN(((liveEquityUsd - session.startingCapitalUsd) / session.startingCapitalUsd) * 100, 4);
  return {
    liveEquityUsd,
    liveUnrealizedPnlUsd: roundN(liveUnrealized, 2),
    liveDeltaPct,
  };
}
