import type {
  Bot10YEquityPoint,
  Bot10YMode,
  Bot10YPairResult,
} from "@/lib/strategy/types";

export interface UnderwaterPoint {
  date: string;
  strategyDdPct: number;
  buyHoldDdPct: number;
}

export interface TradeSummaryTotals {
  mode: Bot10YMode;
  pairCount: number;
  positivePairs: number;
  totalTrades: number;
  avgWinRatePct: number;
  avgProfitFactor: number;
  avgSharpe: number;
  avgSortino: number;
  avgCalmar: number;
  avgPsrPct: number;
  avgFeeDragPct: number;
  avgMaxDdPct: number;
  worstMaxDdPct: number;
  bestMaxDdPct: number;
  avgBhMaxDdPct: number;
  avgMc95DdPct: number;
  longSignals: number;
  shortSignals: number;
  flatSignals: number;
}

export interface LiveMarkToMarket {
  livePrice: number | null;
  priceDeltaPct: number;
  sessionPnlPct: number;
  direction: "LONG" | "SHORT" | "FLAT";
}

function round(v: number, digits = 2): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function computeUnderwaterSeries(points: Bot10YEquityPoint[]): UnderwaterPoint[] {
  if (!points || points.length === 0) return [];
  let sPeak = points[0].strategyEq;
  let bPeak = points[0].buyHoldEq;
  return points.map((p) => {
    if (p.strategyEq > sPeak) sPeak = p.strategyEq;
    if (p.buyHoldEq > bPeak) bPeak = p.buyHoldEq;
    const strategyDdPct = sPeak > 0 ? -((sPeak - p.strategyEq) / sPeak) * 100 : 0;
    const buyHoldDdPct = bPeak > 0 ? -((bPeak - p.buyHoldEq) / bPeak) * 100 : 0;
    return {
      date: p.date,
      strategyDdPct: round(strategyDdPct, 2),
      buyHoldDdPct: round(buyHoldDdPct, 2),
    };
  });
}

export function computeTradeSummaryTotals(
  pairs: Bot10YPairResult[],
  mode: Bot10YMode
): TradeSummaryTotals {
  const rows = pairs.filter((r) => r.mode === mode);
  if (rows.length === 0) {
    return {
      mode,
      pairCount: 0,
      positivePairs: 0,
      totalTrades: 0,
      avgWinRatePct: 0,
      avgProfitFactor: 0,
      avgSharpe: 0,
      avgSortino: 0,
      avgCalmar: 0,
      avgPsrPct: 0,
      avgFeeDragPct: 0,
      avgMaxDdPct: 0,
      worstMaxDdPct: 0,
      bestMaxDdPct: 0,
      avgBhMaxDdPct: 0,
      avgMc95DdPct: 0,
      longSignals: 0,
      shortSignals: 0,
      flatSignals: 0,
    };
  }

  const avg = (fn: (r: Bot10YPairResult) => number) =>
    round(rows.reduce((s, r) => s + fn(r), 0) / rows.length, 2);

  const totalTrades = rows.reduce((s, r) => s + r.tradeCount, 0);
  const weightedWinNum = rows.reduce((s, r) => s + r.winRatePct * r.tradeCount, 0);
  const dds = rows.map((r) => r.maxDrawdownPct);

  let longSignals = 0;
  let shortSignals = 0;
  let flatSignals = 0;
  for (const r of rows) {
    if (r.latestSignal.targetAlloc > 0.01) longSignals++;
    else if (r.latestSignal.targetAlloc < -0.01) shortSignals++;
    else flatSignals++;
  }

  return {
    mode,
    pairCount: rows.length,
    positivePairs: rows.filter((r) => r.totalReturnPct > 0).length,
    totalTrades,
    avgWinRatePct: totalTrades > 0 ? round(weightedWinNum / totalTrades, 1) : 0,
    avgProfitFactor: avg((r) => r.profitFactor),
    avgSharpe: avg((r) => r.sharpeRatio),
    avgSortino: avg((r) => r.sortinoRatio),
    avgCalmar: avg((r) => r.calmarRatio),
    avgPsrPct: avg((r) => r.psrPct),
    avgFeeDragPct: avg((r) => r.feeDragPct),
    avgMaxDdPct: avg((r) => r.maxDrawdownPct),
    worstMaxDdPct: round(Math.max(...dds), 2),
    bestMaxDdPct: round(Math.min(...dds), 2),
    avgBhMaxDdPct: avg((r) => r.buyHoldMaxDrawdownPct),
    avgMc95DdPct: avg((r) => r.monteCarlo.p95MaxDdPct),
    longSignals,
    shortSignals,
    flatSignals,
  };
}

export function computeLiveMarkToMarket(
  pair: Bot10YPairResult,
  livePrice: number | null
): LiveMarkToMarket {
  const alloc = pair.latestSignal.targetAlloc;
  const direction: LiveMarkToMarket["direction"] =
    alloc > 0.01 ? "LONG" : alloc < -0.01 ? "SHORT" : "FLAT";
  const ref = pair.latestSignal.price;
  if (livePrice === null || !Number.isFinite(livePrice) || livePrice <= 0 || ref <= 0) {
    return { livePrice: null, priceDeltaPct: 0, sessionPnlPct: 0, direction };
  }
  const priceDeltaPct = ((livePrice - ref) / ref) * 100;
  const sessionPnlPct = priceDeltaPct * alloc;
  return {
    livePrice,
    priceDeltaPct: round(priceDeltaPct, 3),
    sessionPnlPct: round(sessionPnlPct, 3),
    direction,
  };
}
