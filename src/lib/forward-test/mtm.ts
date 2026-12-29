import type { ForwardTestSessionState } from "./types";

function roundN(v: number, digits: number): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export interface UrgentTriggerResult {
  urgent: boolean;
  reason: string | null;
  candidateId: string | null;
  triggerType: "STOP_LOSS" | "TAKE_PROFIT" | "FLASH_CRASH" | "USDC_DEPEG" | "SOL_ARB" | null;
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

/**
 * Pure browser-safe urgent action watchdog evaluated every 10s on free CORS quotes.
 * Zero Cloudflare calls on calm ticks; fires POST /api/forward-test/tick?urgent=1 ONLY on threshold breach.
 */
export function detectUrgentActionTrigger(
  session: ForwardTestSessionState,
  quotesBySym: Record<string, { price: number }>,
  liveArbSpreadBps = 0
): UrgentTriggerResult {
  if (session.deskLocked) {
    return { urgent: false, reason: null, candidateId: null, triggerType: null };
  }

  for (const cand of session.candidates) {
    const pos = cand.position;
    if (pos && pos.direction === "LONG") {
      const q = quotesBySym[pos.symbol];
      if (!q || !(q.price > 0)) continue;
      if (pos.stopPrice > 0 && q.price <= pos.stopPrice) {
        return {
          urgent: true,
          reason: `${cand.spec.id} ${pos.symbol} stop breach ($${q.price} <= $${pos.stopPrice})`,
          candidateId: cand.spec.id,
          triggerType: "STOP_LOSS",
        };
      }
      if (pos.takeProfitPrice > 0 && q.price >= pos.takeProfitPrice) {
        return {
          urgent: true,
          reason: `${cand.spec.id} ${pos.symbol} target reached ($${q.price} >= $${pos.takeProfitPrice})`,
          candidateId: cand.spec.id,
          triggerType: "TAKE_PROFIT",
        };
      }
      if (cand.lastPrice > 0 && (q.price - cand.lastPrice) / cand.lastPrice <= -0.03) {
        const dropPct = (((q.price - cand.lastPrice) / cand.lastPrice) * 100).toFixed(2);
        return {
          urgent: true,
          reason: `${cand.spec.id} ${pos.symbol} sudden drop ${dropPct}% vs last tick`,
          candidateId: cand.spec.id,
          triggerType: "FLASH_CRASH",
        };
      }
    }
  }

  const ft02 = session.candidates.find((c) => c.spec.id === "FT-02");
  const usdcQ = quotesBySym.USDC;
  if (ft02 && !ft02.position && usdcQ && usdcQ.price > 0 && usdcQ.price <= 0.9975) {
    return {
      urgent: true,
      reason: `USDC depeg alert ($${usdcQ.price.toFixed(5)} <= $0.9975)`,
      candidateId: "FT-02",
      triggerType: "USDC_DEPEG",
    };
  }

  const solQ = quotesBySym.SOL;
  if (solQ && solQ.price > 0 && liveArbSpreadBps >= 10 && liveArbSpreadBps <= 150) {
    return {
      urgent: true,
      reason: `Actionable SOL cross-venue arb (${liveArbSpreadBps.toFixed(2)} bps)`,
      candidateId: "FT-05",
      triggerType: "SOL_ARB",
    };
  }

  return { urgent: false, reason: null, candidateId: null, triggerType: null };
}
