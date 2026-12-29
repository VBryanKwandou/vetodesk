import {
  buildMacroNewsCalendar,
  classifyMacroNewsWindow,
  computeDynamicSlippageBps,
  detectLiquiditySweep,
  evaluateSqueezeAndCrashGuard,
} from "../../../bot/strategies/adversarial-guards.mjs";
import { computeSha256 } from "../desk/guards";
import type {
  ForwardCandle,
  ForwardCandidateId,
  ForwardCandidateRuntime,
  ForwardCandidateSpec,
  ForwardMacroNewsStatus,
  ForwardMarketBundle,
  ForwardPositionState,
  ForwardTestSessionState,
  ForwardTradeRecord,
  VetoedGroupSpec,
} from "./types";

const BASE_TAKER_FEE_BPS = 6.0;
const DAILY_LOSS_LOCK_PCT = -1.5;
const MAX_SPOT_EXPOSURE_USD = 15_000; // 15% of $100,000 cap
const METEORA_LP_SIZE_USD = 5_000;
const ARB_CLIP_SIZE_USD = 2_500;
const MAX_HISTORY_POINTS = 60;
const MAX_RECENT_TRADES = 60;

export const PROMOTED_TIER1_CANDIDATES: readonly ForwardCandidateSpec[] = [
  {
    id: "FT-01",
    name: "10Y Multi-Asset Ensemble (1x Spot)",
    method: "ENSEMBLE_1X_SPOT",
    symbols: ["BTC", "ETH", "SOL", "DOGE", "USDC"],
    timeframe: "1d",
    allocatedUsd: 30_000,
    maxDrawdownCapPct: 8.0,
    backtestReturnPct: 91.14,
    backtestMaxDdPct: 5.38,
    backtestSharpe: 1.46,
    description:
      "Composite BTC/ETH/SOL momentum and volatility-parity sleeve. Holds conservative 1x BTC spot only when composite trend is positive and crash/news shields are clear.",
  },
  {
    id: "FT-02",
    name: "USDC Depeg Mean-Reversion (OU)",
    method: "OU_STABLE_DEPEG",
    symbols: ["USDC"],
    timeframe: "1h/4h",
    allocatedUsd: 20_000,
    maxDrawdownCapPct: 5.0,
    backtestReturnPct: 20.3,
    backtestMaxDdPct: 3.21,
    backtestSharpe: 0.8,
    description:
      "Ornstein-Uhlenbeck peg arbitrage specialist monitoring live Kraken USDC/USD. Enters only at <= $0.9975 depeg discount and exits >= $0.9996.",
  },
  {
    id: "FT-03",
    name: "BTC/ETH/SOL Regime-Adaptive Trend + Guards",
    method: "REGIME_TREND_GUARDED",
    symbols: ["BTC", "ETH", "SOL"],
    timeframe: "1h/4h",
    allocatedUsd: 25_000,
    maxDrawdownCapPct: 12.0,
    backtestReturnPct: 488.57,
    backtestMaxDdPct: 30.86,
    backtestSharpe: 0.81,
    description:
      "Selects strongest positive-trend major (EMA20 > EMA50) with ATR stops, liquidity-sweep protection, squeeze blocker, and 8x news-shock spread shield.",
  },
  {
    id: "FT-04",
    name: "DOGE Guarded Trend + Pump-Dump Kill-Switch",
    method: "MICIN_GUARDED_TREND",
    symbols: ["DOGE"],
    timeframe: "4h",
    allocatedUsd: 10_000,
    maxDrawdownCapPct: 10.0,
    backtestReturnPct: 104.38,
    backtestMaxDdPct: 14.55,
    backtestSharpe: 0.79,
    description:
      "Strict 4h momentum sleeve with micin pump-dump kill-switch (exits/blocks on -15% bar drop or >= 200 bps spread). Max 1x clip $2,000.",
  },
  {
    id: "FT-05",
    name: "Meteora DLMM LP & SOL CEX-DEX Spread Arb",
    method: "DLMM_LP_AND_ARB",
    symbols: ["SOL", "USDC"],
    timeframe: "1m..15m",
    allocatedUsd: 15_000,
    maxDrawdownCapPct: 6.0,
    backtestReturnPct: 57.46,
    backtestMaxDdPct: 6.8,
    backtestSharpe: 2.12,
    description:
      "Dual Solana execution sleeve: tracks $5,000 paper Meteora SOL-USDC DLMM fee accrual minus IL and logs cross-venue SOL arbitrage fills when net spread > 0 bps.",
  },
] as const;

export const VETOED_GROUPS: readonly VetoedGroupSpec[] = [
  {
    id: "VETO-01",
    name: "Pure Trend Scalping BTCUSDT (1m / 5m / 15m)",
    symbols: ["BTC"],
    timeframe: "1m/5m/15m",
    allocatedUsd: 0,
    status: "VETOED_BLOCKED",
    backtestEvidence: "9.29Y BTCUSDT: 1m -19.51% (SR -0.33), 5m -15.94% (SR -0.73), 15m -8.79% (SR -0.12) due to fee and slippage churn.",
    requiredRedesign: "Replace pure trend-following scalping with passive maker rebate, orderbook imbalance, or CEX-DEX spread capture.",
  },
  {
    id: "VETO-02",
    name: "EURUSDT Forex on Crypto Trend Logic (1h / 4h)",
    symbols: ["EURUSDT"],
    timeframe: "1h/4h",
    allocatedUsd: 0,
    status: "VETOED_BLOCKED",
    backtestEvidence: "6.91Y EURUSDT: 1h -43.47% (SR -3.31), 4h -27.04% (SR -0.97). Crypto momentum parameters destroy range-bound FX.",
    requiredRedesign: "Implement dedicated Ornstein-Uhlenbeck mean-reversion and interest-rate carry module with ECB session filters.",
  },
  {
    id: "VETO-03",
    name: "PEPEUSDT 1d & Unguarded 3x+ Leverage Grid/Martingale",
    symbols: ["PEPE", "SYN-PERP"],
    timeframe: "1d / perp",
    allocatedUsd: 0,
    status: "VETOED_BLOCKED",
    backtestEvidence: "PEPE 1d -13.86% (SR -0.39); unguarded 3x squeeze stress test SQUEEZE-SYN-LONG -70.21% (BTC 3x DD -55.92%).",
    requiredRedesign: "Enforce 1x cap or strict funding/liquidation kill-switch before any perp or long-horizon memecoin promotion.",
  },
] as const;

function r2(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function r4(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 10_000) / 10_000 : 0;
}

function r6(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 1_000_000) / 1_000_000 : 0;
}

function computeEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function computeAtr(candles: ForwardCandle[], period = 14): number {
  if (candles.length < 2) return 0;
  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < candles.length; i++) {
    const prevC = candles[i - 1].c;
    const tr = Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - prevC),
      Math.abs(candles[i].l - prevC)
    );
    sum += tr;
    cnt++;
  }
  return cnt > 0 ? sum / cnt : 0;
}

interface CandleDiagnostics {
  ema20: number;
  ema50: number;
  atr14: number;
  ret1: number;
  ret3: number;
  volRatio: number;
  trendPct: number;
  sweep: "BULL_SWEEP" | "BEAR_SWEEP" | null;
  last: ForwardCandle | null;
}

function analyzeCandles(candles: ForwardCandle[] | undefined): CandleDiagnostics {
  if (!candles || candles.length < 22) {
    return {
      ema20: 0,
      ema50: 0,
      atr14: 0,
      ret1: 0,
      ret3: 0,
      volRatio: 1,
      trendPct: 0,
      sweep: null,
      last: candles && candles.length > 0 ? candles[candles.length - 1] : null,
    };
  }
  const closes = candles.map((c) => c.c);
  const ema20 = computeEma(closes, 20);
  const ema50 = computeEma(closes, Math.min(50, closes.length));
  const atr14 = computeAtr(candles, 14);
  const n = candles.length;
  const last = candles[n - 1];
  const prev1 = candles[n - 2];
  const prev3 = candles[Math.max(0, n - 4)];
  const ret1 = prev1.c > 0 ? (last.c - prev1.c) / prev1.c : 0;
  const ret3 = prev3.c > 0 ? (last.c - prev3.c) / prev3.c : 0;

  let volSum = 0;
  let volCnt = 0;
  for (let i = Math.max(0, n - 21); i < n - 1; i++) {
    if (candles[i].v > 0) {
      volSum += candles[i].v;
      volCnt++;
    }
  }
  const avgVol = volCnt > 0 ? volSum / volCnt : 0;
  const volRatio = avgVol > 0 && last.v > 0 ? last.v / avgVol : 1;

  let low20 = Infinity;
  let high20 = -Infinity;
  for (let i = Math.max(0, n - 21); i < n - 1; i++) {
    if (candles[i].l < low20) low20 = candles[i].l;
    if (candles[i].h > high20) high20 = candles[i].h;
  }
  const sweep = detectLiquiditySweep(last.o, last.h, last.l, last.c, low20, high20, atr14);
  const trendPct = ema50 > 0 ? ((ema20 - ema50) / ema50) * 100 : 0;

  return { ema20, ema50, atr14, ret1, ret3, volRatio, trendPct, sweep, last };
}

function buildMacroStatus(nowMs: number): ForwardMacroNewsStatus {
  const cal = buildMacroNewsCalendar(2025, 2027);
  const cls = classifyMacroNewsWindow(nowMs, cal);
  const nextEv = cal.find((e) => e.tsMs > nowMs) ?? null;
  return {
    active: cls.active,
    phase: cls.phase as ForwardMacroNewsStatus["phase"],
    eventType: cls.eventType as ForwardMacroNewsStatus["eventType"],
    spreadMultiplier: cls.spreadMultiplier,
    eventIsoDate: cls.eventTsMs ? new Date(cls.eventTsMs).toISOString() : null,
    nextEventType: (nextEv?.eventType ?? null) as ForwardMacroNewsStatus["nextEventType"],
    nextEventIsoDate: nextEv?.isoDate ?? null,
  };
}

function makeTradeRecord(input: Omit<ForwardTradeRecord, "id" | "auditHash">): ForwardTradeRecord {
  const auditHash = computeSha256({
    ts: input.ts,
    candidateId: input.candidateId,
    symbol: input.symbol,
    action: input.action,
    price: input.price,
    execPrice: input.execPrice,
    sizeUsd: input.sizeUsd,
    pnlUsd: input.pnlUsd,
    guardAction: input.guardAction,
    reason: input.reason,
  });
  return {
    ...input,
    id: `ft_${input.candidateId.toLowerCase().replace(/[^a-z0-9]/g, "")}_${auditHash.slice(0, 10)}`,
    auditHash,
  };
}

function makeCandidateRuntime(spec: ForwardCandidateSpec, nowIso: string): ForwardCandidateRuntime {
  return {
    spec,
    status: "ACTIVE",
    lastPrice: 0,
    lastSpreadBps: 0,
    signal: "INITIALIZING",
    regime: "CALIBRATING",
    guardAction: "NONE",
    sixGateOutcome: "READY",
    position: null,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    tradesCount: 0,
    winsCount: 0,
    guardsTriggeredCount: 0,
    lastUpdatedAt: nowIso,
  };
}

export function createInitialForwardSession(nowIso = new Date().toISOString()): ForwardTestSessionState {
  const nowMs = Date.parse(nowIso) || Date.now();
  const base: Omit<ForwardTestSessionState, "proofHash"> = {
    sessionId: "demo-tier1-primary",
    mode: "DEMO_PAPER_LIVE_MARKET",
    realMoneyAtRiskUsd: 0,
    exchangeLoginRequired: false,
    startingCapitalUsd: 100_000,
    equityUsd: 100_000,
    peakEquityUsd: 100_000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    maxDrawdownPct: 0,
    dailyPnlPct: 0,
    openExposureUsd: 0,
    openExposurePct: 0,
    deskLocked: false,
    lockReason: null,
    tickCount: 0,
    startedAt: nowIso,
    lastTickAt: nowIso,
    macroNews: buildMacroStatus(nowMs),
    activeSources: [],
    solArbSnapshot: {
      venuesCompared: 0,
      rawSolArbBps: 0,
      estimatedCostBps: 0,
      netArbBps: 0,
      arbBuyVenue: null,
      arbSellVenue: null,
      actionable: false,
      solPricesByVenue: [],
    },
    meteoraSnapshot: null,
    candidates: PROMOTED_TIER1_CANDIDATES.map((spec) => makeCandidateRuntime(spec, nowIso)),
    vetoedGroups: VETOED_GROUPS.map((v) => ({ ...v, symbols: [...v.symbols] })),
    equityCurve: [
      {
        ts: nowIso,
        equityUsd: 100_000,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        drawdownPct: 0,
        openExposurePct: 0,
        btcPrice: 0,
        solPrice: 0,
      },
    ],
    recentTrades: [],
  };
  return {
    ...base,
    proofHash: computeSha256({
      sessionId: base.sessionId,
      tickCount: base.tickCount,
      equityUsd: base.equityUsd,
      lastTickAt: base.lastTickAt,
    }),
  };
}

function getSpotExposureUsd(candidates: ForwardCandidateRuntime[]): number {
  return candidates.reduce((sum, c) => {
    if (!c.position || c.position.direction !== "LONG") return sum;
    return sum + c.position.sizeUsd;
  }, 0);
}

function closeSpotPosition(
  cand: ForwardCandidateRuntime,
  bidPrice: number,
  slipBps: number,
  nowIso: string,
  reason: string,
  guardAction: string,
  trace: Record<string, string>
): ForwardTradeRecord | null {
  const pos = cand.position;
  if (!pos || pos.direction !== "LONG") return null;
  const execPrice = bidPrice * (1 - slipBps / 10_000);
  const grossNotional = pos.units * execPrice;
  const feeUsd = r2(grossNotional * (BASE_TAKER_FEE_BPS / 10_000));
  const netPnl = r2((execPrice - pos.entryPrice) * pos.units - feeUsd);
  cand.realizedPnlUsd = r2(cand.realizedPnlUsd + netPnl);
  cand.unrealizedPnlUsd = 0;
  cand.tradesCount += 1;
  if (netPnl > 0) cand.winsCount += 1;
  cand.position = null;
  return makeTradeRecord({
    ts: nowIso,
    candidateId: cand.spec.id,
    symbol: pos.symbol,
    action: "CLOSE_LONG",
    side: "SELL",
    price: r6(bidPrice),
    execPrice: r6(execPrice),
    sizeUsd: r2(grossNotional),
    spreadBps: r2(cand.lastSpreadBps),
    slippageBps: r2(slipBps),
    feeUsd,
    pnlUsd: netPnl,
    guardAction,
    sixGateTrace: { ...trace, executor: `PAPER_SELL(${pos.symbol})`, logger: "APPENDED" },
    reason,
  });
}

function openSpotPosition(
  cand: ForwardCandidateRuntime,
  symbol: string,
  askPrice: number,
  targetSizeUsd: number,
  stopPrice: number,
  takeProfitPrice: number,
  slipBps: number,
  nowIso: string,
  reason: string,
  guardAction: string,
  trace: Record<string, string>
): ForwardTradeRecord {
  const execPrice = askPrice * (1 + slipBps / 10_000);
  const feeUsd = r2(targetSizeUsd * (BASE_TAKER_FEE_BPS / 10_000));
  const units = (targetSizeUsd - feeUsd) / execPrice;
  cand.position = {
    candidateId: cand.spec.id,
    symbol,
    direction: "LONG",
    units: Number(units.toFixed(8)),
    entryPrice: r6(execPrice),
    markPrice: r6(askPrice),
    sizeUsd: r2(targetSizeUsd),
    stopPrice: r6(stopPrice),
    takeProfitPrice: r6(takeProfitPrice),
    openedAt: nowIso,
    unrealizedPnlUsd: r2(-feeUsd),
    accruedLpFeesUsd: 0,
  };
  cand.realizedPnlUsd = r2(cand.realizedPnlUsd - feeUsd);
  cand.unrealizedPnlUsd = 0;
  cand.tradesCount += 1;
  return makeTradeRecord({
    ts: nowIso,
    candidateId: cand.spec.id,
    symbol,
    action: "OPEN_LONG",
    side: "BUY",
    price: r6(askPrice),
    execPrice: r6(execPrice),
    sizeUsd: r2(targetSizeUsd),
    spreadBps: r2(cand.lastSpreadBps),
    slippageBps: r2(slipBps),
    feeUsd,
    pnlUsd: r2(-feeUsd),
    guardAction,
    sixGateTrace: { ...trace, executor: `PAPER_BUY(${symbol})`, logger: "APPENDED" },
    reason,
  });
}

export function evaluateForwardTestTick(
  prev: ForwardTestSessionState,
  bundle: ForwardMarketBundle,
  nowMs = Date.now()
): { nextState: ForwardTestSessionState; newTrades: ForwardTradeRecord[] } {
  const nowIso = new Date(nowMs).toISOString();
  const prevTickMs = Date.parse(prev.lastTickAt) || nowMs;
  const elapsedSec = Math.max(0, Math.min(86_400, (nowMs - prevTickMs) / 1000));
  const macroNews = buildMacroStatus(nowMs);
  const newTrades: ForwardTradeRecord[] = [];

  // Deep clone candidates so input state is never mutated
  const byId = new Map<ForwardCandidateId, ForwardCandidateRuntime>();
  const candidates: ForwardCandidateRuntime[] = PROMOTED_TIER1_CANDIDATES.map((spec) => {
    const existing = prev.candidates.find((c) => c.spec.id === spec.id);
    const cloned: ForwardCandidateRuntime = existing
      ? {
          ...existing,
          spec,
          position: existing.position ? { ...existing.position } : null,
        }
      : makeCandidateRuntime(spec, nowIso);
    byId.set(spec.id, cloned);
    return cloned;
  });

  const diag1h: Record<string, CandleDiagnostics> = {
    BTC: analyzeCandles(bundle.candles1h.BTC),
    ETH: analyzeCandles(bundle.candles1h.ETH),
    SOL: analyzeCandles(bundle.candles1h.SOL),
  };
  const diag4h: Record<string, CandleDiagnostics> = {
    BTC: analyzeCandles(bundle.candles4h.BTC),
    ETH: analyzeCandles(bundle.candles4h.ETH),
    SOL: analyzeCandles(bundle.candles4h.SOL),
    DOGE: analyzeCandles(bundle.candles4h.DOGE),
  };

  let deskLocked = prev.deskLocked;
  let lockReason = prev.lockReason;

  // Compute current SOL dynamic slippage for cross-venue arb check
  const solQ = bundle.quotes.SOL;
  const solLastC = diag1h.SOL.last;
  const solSlipBps = solQ
    ? computeDynamicSlippageBps(
        solLastC?.o ?? solQ.price,
        solLastC?.h ?? solQ.ask,
        solLastC?.l ?? solQ.bid,
        solQ.price,
        0,
        solQ.spreadBps,
        macroNews.spreadMultiplier
      )
    : 6;
  const arbCostBps = r2(5 + solSlipBps);
  const netArbBps = r2(bundle.rawSolArbBps - arbCostBps);
  const arbActionable = bundle.solPricesByVenue.length >= 2 && netArbBps > 0 && macroNews.phase !== "SHOCK";

  const solArbSnapshot = {
    venuesCompared: bundle.solPricesByVenue.length,
    rawSolArbBps: r2(bundle.rawSolArbBps),
    estimatedCostBps: arbCostBps,
    netArbBps,
    arbBuyVenue: bundle.arbBuyVenue,
    arbSellVenue: bundle.arbSellVenue,
    actionable: arbActionable,
    solPricesByVenue: bundle.solPricesByVenue,
  };

  // Mark-to-market existing positions first to verify global daily loss lock
  for (const cand of candidates) {
    if (!cand.position) continue;
    const q = bundle.quotes[cand.position.symbol];
    if (!q) continue;
    cand.lastPrice = q.price;
    cand.lastSpreadBps = q.spreadBps;
    cand.position.markPrice = q.price;
    if (cand.position.direction === "LONG") {
      cand.position.unrealizedPnlUsd = r2((q.bid - cand.position.entryPrice) * cand.position.units);
      cand.unrealizedPnlUsd = cand.position.unrealizedPnlUsd;
    }
  }

  const preRealized = candidates.reduce((s, c) => s + c.realizedPnlUsd, 0);
  const preUnrealized = candidates.reduce((s, c) => s + c.unrealizedPnlUsd, 0);
  const preDailyPnlPct = ((preRealized + preUnrealized) / prev.startingCapitalUsd) * 100;

  if (!deskLocked && preDailyPnlPct <= DAILY_LOSS_LOCK_PCT) {
    deskLocked = true;
    lockReason = `Daily loss lock triggered at ${preDailyPnlPct.toFixed(2)}% (limit ${DAILY_LOSS_LOCK_PCT.toFixed(2)}%).`;
    for (const cand of candidates) {
      if (cand.position && cand.position.direction === "LONG") {
        const q = bundle.quotes[cand.position.symbol];
        if (q) {
          const closed = closeSpotPosition(
            cand,
            q.bid,
            BASE_TAKER_FEE_BPS + q.spreadBps * 0.5,
            nowIso,
            lockReason,
            "DAILY_LOSS_LOCK",
            { scout: "LOCK", analyst: "LOCK", skeptic: "LOCK", risk: "DESK_LOCKED" }
          );
          if (closed) newTrades.push(closed);
        }
      }
      cand.status = "LOCKED";
      cand.guardAction = "DAILY_LOSS_LOCK";
      cand.sixGateOutcome = "LOCKED_AT_RISK";
      cand.lastUpdatedAt = nowIso;
    }
    newTrades.push(
      makeTradeRecord({
        ts: nowIso,
        candidateId: "DESK",
        symbol: "PORTFOLIO",
        action: "DESK_LOCKED",
        side: "NONE",
        price: 0,
        execPrice: 0,
        sizeUsd: 0,
        spreadBps: 0,
        slippageBps: 0,
        feeUsd: 0,
        pnlUsd: 0,
        guardAction: "DAILY_LOSS_LOCK",
        sixGateTrace: { risk: lockReason, logger: "APPENDED" },
        reason: lockReason,
      })
    );
  }

  if (!deskLocked) {
    // ------------------------------------------------------------------
    // FT-01: 10Y Multi-Asset Ensemble (1x Spot BTC sleeve, max $4,500)
    // ------------------------------------------------------------------
    const ft01 = byId.get("FT-01")!;
    const btcQ = bundle.quotes.BTC;
    if (btcQ) {
      ft01.lastPrice = btcQ.price;
      ft01.lastSpreadBps = btcQ.spreadBps;
      ft01.lastUpdatedAt = nowIso;

      const btcD = diag4h.BTC;
      const ethD = diag4h.ETH;
      const solD = diag4h.SOL;
      const compositeScore = (btcD.trendPct + ethD.trendPct + solD.trendPct) / 3;
      const guard = evaluateSqueezeAndCrashGuard({
        ret1: btcD.ret1,
        ret3: btcD.ret3,
        volRatio: btcD.volRatio,
        timeframe: "4h",
        isMicin: false,
        spreadBps: btcQ.spreadBps,
      });
      const slipBps = computeDynamicSlippageBps(
        btcD.last?.o ?? btcQ.price,
        btcD.last?.h ?? btcQ.ask,
        btcD.last?.l ?? btcQ.bid,
        btcQ.price,
        0,
        btcQ.spreadBps,
        macroNews.spreadMultiplier
      );

      ft01.regime = compositeScore > 0.3 ? "BULL_COMPOSITE" : compositeScore < -0.3 ? "BEAR_DEFENSIVE" : "NEUTRAL_CHOP";

      if (ft01.position && ft01.position.direction === "LONG") {
        const hitStop = btcQ.bid <= ft01.position.stopPrice;
        const hitTp = btcQ.bid >= ft01.position.takeProfitPrice;
        if (guard.forceExitLong || hitStop || hitTp || compositeScore < -0.5) {
          const reason = guard.forceExitLong
            ? `Guard forced exit: ${guard.action}`
            : hitStop
              ? `ATR stop triggered at ${btcQ.bid}`
              : hitTp
                ? `Target reached at ${btcQ.bid}`
                : `Composite trend reversed (${compositeScore.toFixed(2)}%)`;
          if (guard.forceExitLong) ft01.guardsTriggeredCount += 1;
          const t = closeSpotPosition(ft01, btcQ.bid, slipBps, nowIso, reason, guard.action, {
            scout: `BTC@${btcQ.price}`,
            analyst: `COMP=${compositeScore.toFixed(2)}%`,
            skeptic: guard.action === "NONE" ? "CLEARED" : guard.action,
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft01.signal = "FLAT_DEFENSIVE";
          ft01.guardAction = guard.action;
          ft01.status = guard.forceExitLong ? "SHIELDED" : "ACTIVE";
          ft01.sixGateOutcome = "CLOSED_CLEAN";
        } else {
          ft01.signal = "HOLD_LONG";
          ft01.guardAction = macroNews.phase === "SHOCK" ? "NEWS_SHOCK_HOLD" : "NONE";
          ft01.status = macroNews.phase === "SHOCK" ? "SHIELDED" : "ACTIVE";
          ft01.sixGateOutcome = "POSITION_OPEN";
        }
      } else {
        const blocked =
          macroNews.phase === "SHOCK" ||
          macroNews.phase === "PRE_NEWS" ||
          guard.blockEntries ||
          btcQ.spreadBps > 18;
        const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
        if (blocked) {
          ft01.status = "SHIELDED";
          ft01.signal = "SHIELD_BLOCKED";
          ft01.guardAction = macroNews.phase !== "NORMAL" && macroNews.phase !== "POST_NEWS" ? `NEWS_${macroNews.phase}` : guard.action !== "NONE" ? guard.action : "SPREAD_SHIELD";
          ft01.guardsTriggeredCount += 1;
          ft01.sixGateOutcome = "BLOCKED_AT_SKEPTIC";
          newTrades.push(
            makeTradeRecord({
              ts: nowIso,
              candidateId: "FT-01",
              symbol: "BTC",
              action: "GUARD_BLOCK",
              side: "NONE",
              price: btcQ.price,
              execPrice: 0,
              sizeUsd: 0,
              spreadBps: btcQ.spreadBps,
              slippageBps: r2(slipBps),
              feeUsd: 0,
              pnlUsd: 0,
              guardAction: ft01.guardAction,
              sixGateTrace: { scout: `BTC@${btcQ.price}`, skeptic: ft01.guardAction, risk: "NO_ENTRY" },
              reason: `Entry blocked by ${ft01.guardAction} (spread ${btcQ.spreadBps} bps, phase ${macroNews.phase}).`,
            })
          );
        } else if (compositeScore > 0.15 && availExp >= 1000) {
          const sizeUsd = Math.min(4_500, availExp);
          const atr = btcD.atr14 > 0 ? btcD.atr14 : btcQ.price * 0.025;
          const stopPx = Math.max(btcQ.price * 0.92, btcQ.price - 2.4 * atr);
          const tpPx = btcQ.price + 4.8 * atr;
          const t = openSpotPosition(
            ft01,
            "BTC",
            btcQ.ask,
            sizeUsd,
            stopPx,
            tpPx,
            slipBps,
            nowIso,
            `Composite 4h trend +${compositeScore.toFixed(2)}% cleared all 6 gates (1x spot).`,
            "NONE",
            {
              scout: `BTC@${btcQ.price}`,
              analyst: `COMP=+${compositeScore.toFixed(2)}%`,
              skeptic: "CLEARED",
              risk: `APPROVED($${sizeUsd})`,
            }
          );
          newTrades.push(t);
          ft01.status = "ACTIVE";
          ft01.signal = "OPEN_LONG";
          ft01.guardAction = "NONE";
          ft01.sixGateOutcome = "EXECUTED_PAPER_FILL";
        } else {
          ft01.status = "ACTIVE";
          ft01.signal = "WATCHING_FLAT";
          ft01.guardAction = "NONE";
          ft01.sixGateOutcome = "NO_TRADE_VALID";
        }
      }
    }

    // ------------------------------------------------------------------
    // FT-02: USDC Depeg Mean-Reversion Specialist (OU)
    // ------------------------------------------------------------------
    const ft02 = byId.get("FT-02")!;
    const usdcQ = bundle.quotes.USDC;
    if (usdcQ) {
      ft02.lastPrice = usdcQ.price;
      ft02.lastSpreadBps = usdcQ.spreadBps;
      ft02.lastUpdatedAt = nowIso;
      const depegBps = r2((usdcQ.price - 1.0) * 10_000);
      ft02.regime = usdcQ.price <= 0.9975 ? "DEPEG_DISCOUNT" : "PEG_STABLE";
      const slipBps = Math.max(0.5, usdcQ.spreadBps * 0.5 + 1.0);

      if (ft02.position && ft02.position.direction === "LONG") {
        if (usdcQ.bid >= 0.9996 || usdcQ.bid <= 0.96) {
          const reason = usdcQ.bid >= 0.9996 ? `USDC peg recovered to $${usdcQ.bid}` : `USDC hard depeg stop at $${usdcQ.bid}`;
          const t = closeSpotPosition(ft02, usdcQ.bid, slipBps, nowIso, reason, "NONE", {
            scout: `USDC@${usdcQ.price}`,
            analyst: `DEPEG=${depegBps}bps`,
            skeptic: "CLEARED",
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft02.signal = "WATCHING_PEG";
          ft02.sixGateOutcome = "CLOSED_CLEAN";
        } else {
          ft02.signal = "HOLD_REVERSION";
          ft02.sixGateOutcome = "POSITION_OPEN";
        }
      } else {
        const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
        if (usdcQ.price <= 0.9975 && usdcQ.spreadBps <= 30 && availExp >= 1000 && macroNews.phase !== "SHOCK") {
          const sizeUsd = Math.min(4_000, availExp);
          const t = openSpotPosition(
            ft02,
            "USDC",
            usdcQ.ask,
            sizeUsd,
            0.96,
            1.0,
            slipBps,
            nowIso,
            `USDC discount ${depegBps} bps triggered OU mean-reversion entry.`,
            "NONE",
            {
              scout: `USDC@${usdcQ.price}`,
              analyst: `DEPEG=${depegBps}bps`,
              skeptic: "CLEARED",
              risk: `APPROVED($${sizeUsd})`,
            }
          );
          newTrades.push(t);
          ft02.signal = "OPEN_DEPEG_LONG";
          ft02.sixGateOutcome = "EXECUTED_PAPER_FILL";
        } else {
          ft02.status = "ACTIVE";
          ft02.signal = "WATCHING_PEG";
          ft02.guardAction = "NONE";
          ft02.sixGateOutcome = "NO_TRADE_VALID";
        }
      }
    }

    // ------------------------------------------------------------------
    // FT-03: BTC/ETH/SOL Regime-Adaptive Trend + Guards (1h/4h)
    // ------------------------------------------------------------------
    const ft03 = byId.get("FT-03")!;
    ft03.lastUpdatedAt = nowIso;
    if (ft03.position && ft03.position.direction === "LONG") {
      const sym = ft03.position.symbol;
      const q = bundle.quotes[sym];
      const d = diag1h[sym] ?? diag4h[sym];
      if (q && d) {
        ft03.lastPrice = q.price;
        ft03.lastSpreadBps = q.spreadBps;
        const guard = evaluateSqueezeAndCrashGuard({
          ret1: d.ret1,
          ret3: d.ret3,
          volRatio: d.volRatio,
          timeframe: "1h",
          isMicin: false,
          spreadBps: q.spreadBps,
        });
        const slipBps = computeDynamicSlippageBps(
          d.last?.o ?? q.price,
          d.last?.h ?? q.ask,
          d.last?.l ?? q.bid,
          q.price,
          0,
          q.spreadBps,
          macroNews.spreadMultiplier
        );
        const hitStop = q.bid <= ft03.position.stopPrice;
        const hitTp = q.bid >= ft03.position.takeProfitPrice;
        if (guard.forceExitLong || hitStop || hitTp || d.trendPct < -0.25) {
          if (guard.forceExitLong) ft03.guardsTriggeredCount += 1;
          const reason = guard.forceExitLong
            ? `Guard forced exit on ${sym}: ${guard.action}`
            : hitStop
              ? `ATR stop hit on ${sym} @ $${q.bid}`
              : hitTp
                ? `Take-profit hit on ${sym} @ $${q.bid}`
                : `${sym} 1h trend reversed (${d.trendPct.toFixed(2)}%)`;
          const t = closeSpotPosition(ft03, q.bid, slipBps, nowIso, reason, guard.action, {
            scout: `${sym}@${q.price}`,
            analyst: `TREND=${d.trendPct.toFixed(2)}%`,
            skeptic: guard.action === "NONE" ? "CLEARED" : guard.action,
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft03.signal = "FLAT_ROTATED";
          ft03.guardAction = guard.action;
          ft03.status = guard.forceExitLong ? "SHIELDED" : "ACTIVE";
          ft03.sixGateOutcome = "CLOSED_CLEAN";
        } else {
          ft03.regime = d.sweep ? `TREND_${d.sweep}` : "UPTREND_CONFIRMED";
          ft03.signal = `HOLD_${sym}`;
          ft03.guardAction = d.sweep ? `SWEEP_${d.sweep}` : "NONE";
          ft03.status = "ACTIVE";
          ft03.sixGateOutcome = "POSITION_OPEN";
        }
      }
    } else {
      const ranked = (["SOL", "ETH", "BTC"] as const)
        .filter((s) => Boolean(bundle.quotes[s]))
        .map((sym) => ({
          sym,
          q: bundle.quotes[sym],
          d1: diag1h[sym],
          d4: diag4h[sym],
          score: diag1h[sym].trendPct * 0.55 + diag4h[sym].trendPct * 0.45,
        }))
        .sort((a, b) => b.score - a.score);

      const best = ranked[0];
      if (best) {
        ft03.lastPrice = best.q.price;
        ft03.lastSpreadBps = best.q.spreadBps;
        const guard = evaluateSqueezeAndCrashGuard({
          ret1: best.d1.ret1,
          ret3: best.d1.ret3,
          volRatio: best.d1.volRatio,
          timeframe: "1h",
          isMicin: false,
          spreadBps: best.q.spreadBps,
        });
        const slipBps = computeDynamicSlippageBps(
          best.d1.last?.o ?? best.q.price,
          best.d1.last?.h ?? best.q.ask,
          best.d1.last?.l ?? best.q.bid,
          best.q.price,
          0,
          best.q.spreadBps,
          macroNews.spreadMultiplier
        );
        const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
        const blocked =
          macroNews.phase === "SHOCK" ||
          macroNews.phase === "PRE_NEWS" ||
          guard.blockEntries ||
          best.q.spreadBps > 18 ||
          best.d1.sweep === "BEAR_SWEEP";

        if (blocked) {
          ft03.status = "SHIELDED";
          ft03.regime = best.d1.sweep === "BEAR_SWEEP" ? "BEAR_SWEEP_DETECTED" : "VOL_SHIELD";
          ft03.signal = "SHIELD_BLOCKED";
          ft03.guardAction =
            macroNews.phase === "SHOCK" || macroNews.phase === "PRE_NEWS"
              ? `NEWS_${macroNews.phase}`
              : best.d1.sweep === "BEAR_SWEEP"
                ? "BEAR_SWEEP_BLOCK"
                : guard.action !== "NONE"
                  ? guard.action
                  : "SPREAD_SHIELD";
          ft03.guardsTriggeredCount += 1;
          ft03.sixGateOutcome = "BLOCKED_AT_SKEPTIC";
          newTrades.push(
            makeTradeRecord({
              ts: nowIso,
              candidateId: "FT-03",
              symbol: best.sym,
              action: "GUARD_BLOCK",
              side: "NONE",
              price: best.q.price,
              execPrice: 0,
              sizeUsd: 0,
              spreadBps: best.q.spreadBps,
              slippageBps: r2(slipBps),
              feeUsd: 0,
              pnlUsd: 0,
              guardAction: ft03.guardAction,
              sixGateTrace: { scout: `${best.sym}@${best.q.price}`, skeptic: ft03.guardAction },
              reason: `FT-03 blocked ${best.sym} entry via ${ft03.guardAction}.`,
            })
          );
        } else if (best.d1.trendPct > 0.1 && best.score > 0.05 && availExp >= 1000) {
          const sizeUsd = Math.min(4_500, availExp);
          const atr = best.d1.atr14 > 0 ? best.d1.atr14 : best.q.price * 0.018;
          const stopPx = Math.max(best.q.price * 0.93, best.q.price - 2.2 * atr);
          const tpPx = best.q.price + 4.5 * atr;
          const t = openSpotPosition(
            ft03,
            best.sym,
            best.q.ask,
            sizeUsd,
            stopPx,
            tpPx,
            slipBps,
            nowIso,
            `${best.sym} ranked #1 major trend (score +${best.score.toFixed(2)}%, 1h EMA20>EMA50).`,
            "NONE",
            {
              scout: `${best.sym}@${best.q.price}`,
              analyst: `SCORE=+${best.score.toFixed(2)}%`,
              skeptic: "CLEARED",
              risk: `APPROVED($${sizeUsd})`,
            }
          );
          newTrades.push(t);
          ft03.regime = "UPTREND_CONFIRMED";
          ft03.signal = `OPEN_${best.sym}`;
          ft03.guardAction = "NONE";
          ft03.status = "ACTIVE";
          ft03.sixGateOutcome = "EXECUTED_PAPER_FILL";
        } else {
          ft03.regime = best.score < 0 ? "BEAR_FLAT" : "RANGE_CHOP";
          ft03.signal = "WATCHING_FLAT";
          ft03.guardAction = "NONE";
          ft03.status = "ACTIVE";
          ft03.sixGateOutcome = "NO_TRADE_VALID";
        }
      }
    }

    // ------------------------------------------------------------------
    // FT-04: DOGE Guarded Trend + Pump-Dump Kill-Switch (4h, max $2,000)
    // ------------------------------------------------------------------
    const ft04 = byId.get("FT-04")!;
    const dogeQ = bundle.quotes.DOGE;
    if (dogeQ) {
      ft04.lastPrice = dogeQ.price;
      ft04.lastSpreadBps = dogeQ.spreadBps;
      ft04.lastUpdatedAt = nowIso;
      const d = diag4h.DOGE;
      const guard = evaluateSqueezeAndCrashGuard({
        ret1: d.ret1,
        ret3: d.ret3,
        volRatio: d.volRatio,
        timeframe: "4h",
        isMicin: true,
        spreadBps: dogeQ.spreadBps,
      });
      const slipBps = computeDynamicSlippageBps(
        d.last?.o ?? dogeQ.price,
        d.last?.h ?? dogeQ.ask,
        d.last?.l ?? dogeQ.bid,
        dogeQ.price,
        0,
        dogeQ.spreadBps,
        macroNews.spreadMultiplier
      );

      if (ft04.position && ft04.position.direction === "LONG") {
        const hitStop = dogeQ.bid <= ft04.position.stopPrice;
        const hitTp = dogeQ.bid >= ft04.position.takeProfitPrice;
        if (guard.forceExitLong || hitStop || hitTp || d.trendPct < -0.4) {
          if (guard.forceExitLong) ft04.guardsTriggeredCount += 1;
          const reason = guard.forceExitLong
            ? `Micin kill-switch triggered: ${guard.action}`
            : hitStop
              ? `DOGE ATR stop hit @ $${dogeQ.bid}`
              : hitTp
                ? `DOGE take-profit hit @ $${dogeQ.bid}`
                : `DOGE 4h trend reversed (${d.trendPct.toFixed(2)}%)`;
          const t = closeSpotPosition(ft04, dogeQ.bid, slipBps, nowIso, reason, guard.action, {
            scout: `DOGE@${dogeQ.price}`,
            analyst: `TREND=${d.trendPct.toFixed(2)}%`,
            skeptic: guard.action === "NONE" ? "CLEARED" : guard.action,
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft04.status = guard.forceExitLong ? "SHIELDED" : "ACTIVE";
          ft04.signal = "FLAT_DEFENSIVE";
          ft04.guardAction = guard.action;
          ft04.sixGateOutcome = "CLOSED_CLEAN";
        } else {
          ft04.signal = "HOLD_LONG";
          ft04.guardAction = "NONE";
          ft04.sixGateOutcome = "POSITION_OPEN";
        }
      } else {
        const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
        const blocked =
          macroNews.phase === "SHOCK" ||
          guard.blockEntries ||
          dogeQ.spreadBps > 45;
        if (blocked) {
          ft04.status = "SHIELDED";
          ft04.regime = "MICIN_RISK_SHIELD";
          ft04.signal = "SHIELD_BLOCKED";
          ft04.guardAction =
            guard.action !== "NONE"
              ? guard.action
              : macroNews.phase === "SHOCK"
                ? "NEWS_SHOCK"
                : "MICIN_SPREAD_BLOCK";
          ft04.guardsTriggeredCount += 1;
          ft04.sixGateOutcome = "BLOCKED_AT_SKEPTIC";
          newTrades.push(
            makeTradeRecord({
              ts: nowIso,
              candidateId: "FT-04",
              symbol: "DOGE",
              action: "GUARD_BLOCK",
              side: "NONE",
              price: dogeQ.price,
              execPrice: 0,
              sizeUsd: 0,
              spreadBps: dogeQ.spreadBps,
              slippageBps: r2(slipBps),
              feeUsd: 0,
              pnlUsd: 0,
              guardAction: ft04.guardAction,
              sixGateTrace: { scout: `DOGE@${dogeQ.price}`, skeptic: ft04.guardAction },
              reason: `DOGE blocked by ${ft04.guardAction} (spread ${dogeQ.spreadBps} bps).`,
            })
          );
        } else if (d.trendPct > 0.25 && availExp >= 1000) {
          const sizeUsd = Math.min(2_000, availExp);
          const atr = d.atr14 > 0 ? d.atr14 : dogeQ.price * 0.04;
          const t = openSpotPosition(
            ft04,
            "DOGE",
            dogeQ.ask,
            sizeUsd,
            Math.max(dogeQ.price * 0.9, dogeQ.price - 2.2 * atr),
            dogeQ.price + 4.4 * atr,
            slipBps,
            nowIso,
            `DOGE 4h uptrend +${d.trendPct.toFixed(2)}% cleared pump-dump kill-switch.`,
            "NONE",
            {
              scout: `DOGE@${dogeQ.price}`,
              analyst: `TREND=+${d.trendPct.toFixed(2)}%`,
              skeptic: "CLEARED",
              risk: `APPROVED($${sizeUsd})`,
            }
          );
          newTrades.push(t);
          ft04.regime = "MEME_UPTREND";
          ft04.signal = "OPEN_LONG";
          ft04.guardAction = "NONE";
          ft04.status = "ACTIVE";
          ft04.sixGateOutcome = "EXECUTED_PAPER_FILL";
        } else {
          ft04.regime = d.trendPct < 0 ? "MEME_DOWNTREND" : "MEME_CHOP";
          ft04.signal = "WATCHING_FLAT";
          ft04.guardAction = "NONE";
          ft04.status = "ACTIVE";
          ft04.sixGateOutcome = "NO_TRADE_VALID";
        }
      }
    }

    // ------------------------------------------------------------------
    // FT-05: Meteora DLMM LP ($5,000) + SOL CEX-DEX Spread Arb
    // ------------------------------------------------------------------
    const ft05 = byId.get("FT-05")!;
    const pool = bundle.meteoraPool;
    ft05.lastUpdatedAt = nowIso;
    if (pool && pool.price > 0) {
      ft05.lastPrice = pool.price;
      ft05.lastSpreadBps = pool.feeBps;
      ft05.regime = `DLMM_${pool.aprPct.toFixed(1)}%_APR`;

      if (!ft05.position && pool.tvlUsd >= 100_000 && pool.aprPct > 10 && macroNews.phase !== "SHOCK") {
        const entryFee = r2(METEORA_LP_SIZE_USD * (pool.feeBps / 10_000));
        ft05.position = {
          candidateId: "FT-05",
          symbol: "SOL/USDC",
          direction: "LP_ACTIVE",
          units: Number(((METEORA_LP_SIZE_USD * 0.5) / pool.price).toFixed(6)),
          entryPrice: pool.price,
          markPrice: pool.price,
          sizeUsd: METEORA_LP_SIZE_USD,
          stopPrice: r4(pool.price * 0.8),
          takeProfitPrice: r4(pool.price * 1.25),
          openedAt: nowIso,
          unrealizedPnlUsd: r2(-entryFee),
          accruedLpFeesUsd: 0,
        };
        ft05.realizedPnlUsd = r2(ft05.realizedPnlUsd - entryFee);
        ft05.tradesCount += 1;
        ft05.signal = "LP_OPENED";
        ft05.sixGateOutcome = "EXECUTED_PAPER_LP";
        newTrades.push(
          makeTradeRecord({
            ts: nowIso,
            candidateId: "FT-05",
            symbol: "SOL/USDC",
            action: "OPEN_LP",
            side: "LP",
            price: pool.price,
            execPrice: pool.price,
            sizeUsd: METEORA_LP_SIZE_USD,
            spreadBps: pool.feeBps,
            slippageBps: 0,
            feeUsd: entryFee,
            pnlUsd: r2(-entryFee),
            guardAction: "NONE",
            sixGateTrace: {
              scout: `METEORA_TVL=$${Math.round(pool.tvlUsd)}`,
              analyst: `APR=${pool.aprPct.toFixed(1)}%`,
              skeptic: "CLEARED",
              risk: `LP_CAP=$${METEORA_LP_SIZE_USD}`,
              executor: "PAPER_LP_ACTIVE",
              logger: "APPENDED",
            },
            reason: `Opened $5,000 paper Meteora SOL-USDC DLMM LP (APR ${pool.aprPct.toFixed(1)}%, fee ${pool.feeBps} bps).`,
          })
        );
      } else if (ft05.position && ft05.position.direction === "LP_ACTIVE") {
        // Pro-rata conservative fee accrual (capped 150% APR * 65% bin efficiency)
        const cappedApr = Math.min(150, Math.max(0, pool.aprPct));
        const feeDelta = elapsedSec > 0 ? ft05.position.sizeUsd * (cappedApr / 100) * 0.65 * (elapsedSec / 31_536_000) : 0;
        ft05.position.accruedLpFeesUsd = r4(ft05.position.accruedLpFeesUsd + feeDelta);
        // Concentrated LP IL approximation vs entry price
        const ratio = ft05.position.entryPrice > 0 ? pool.price / ft05.position.entryPrice : 1;
        const ilPct = ratio > 0 ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
        const ilUsd = ft05.position.sizeUsd * ilPct * 1.6;
        // 50% SOL inventory MTM delta
        const invDelta = (pool.price - ft05.position.entryPrice) * ft05.position.units;
        ft05.position.markPrice = pool.price;
        ft05.position.unrealizedPnlUsd = r2(invDelta + ilUsd + ft05.position.accruedLpFeesUsd);
        ft05.unrealizedPnlUsd = ft05.position.unrealizedPnlUsd;
        ft05.signal = arbActionable ? `LP+ARB_${netArbBps}bps` : "LP_ACCRUING";
        ft05.sixGateOutcome = "POSITION_OPEN";
      }

      // Live cross-venue SOL arbitrage check
      if (arbActionable && bundle.arbBuyVenue && bundle.arbSellVenue) {
        const profitUsd = r2(ARB_CLIP_SIZE_USD * (netArbBps / 10_000));
        const arbFeeUsd = r2(ARB_CLIP_SIZE_USD * (arbCostBps / 10_000));
        ft05.realizedPnlUsd = r2(ft05.realizedPnlUsd + profitUsd);
        ft05.tradesCount += 1;
        ft05.winsCount += 1;
        ft05.sixGateOutcome = "ARB_PAPER_FILL";
        newTrades.push(
          makeTradeRecord({
            ts: nowIso,
            candidateId: "FT-05",
            symbol: "SOL",
            action: "ARB_FILL",
            side: "ARB",
            price: pool.price,
            execPrice: pool.price,
            sizeUsd: ARB_CLIP_SIZE_USD,
            spreadBps: r2(bundle.rawSolArbBps),
            slippageBps: r2(solSlipBps),
            feeUsd: arbFeeUsd,
            pnlUsd: profitUsd,
            guardAction: "NONE",
            sixGateTrace: {
              scout: `${bundle.arbBuyVenue}->${bundle.arbSellVenue}`,
              analyst: `RAW=${bundle.rawSolArbBps}bps`,
              skeptic: `NET=+${netArbBps}bps`,
              risk: `CLIP=$${ARB_CLIP_SIZE_USD}`,
              executor: "PAPER_ARB_FILL",
              logger: "APPENDED",
            },
            reason: `Cross-venue SOL arb ${bundle.arbBuyVenue} -> ${bundle.arbSellVenue} (+${netArbBps} bps net).`,
          })
        );
      }
    } else if (solQ) {
      ft05.lastPrice = solQ.price;
      ft05.lastSpreadBps = solQ.spreadBps;
      ft05.signal = "METEORA_UNAVAILABLE";
      ft05.sixGateOutcome = "NO_TRADE_VALID";
    }
  }

  // Final portfolio aggregation
  const realizedPnlUsd = r2(candidates.reduce((s, c) => s + c.realizedPnlUsd, 0));
  const unrealizedPnlUsd = r2(candidates.reduce((s, c) => s + c.unrealizedPnlUsd, 0));
  const equityUsd = r2(prev.startingCapitalUsd + realizedPnlUsd + unrealizedPnlUsd);
  const peakEquityUsd = r2(Math.max(prev.peakEquityUsd, equityUsd));
  const curDdPct = peakEquityUsd > 0 ? r2(((equityUsd - peakEquityUsd) / peakEquityUsd) * 100) : 0;
  const maxDrawdownPct = r2(Math.min(prev.maxDrawdownPct, curDdPct));
  const dailyPnlPct = r2(((realizedPnlUsd + unrealizedPnlUsd) / prev.startingCapitalUsd) * 100);
  const openExposureUsd = r2(
    candidates.reduce((s, c) => s + (c.position ? c.position.sizeUsd : 0), 0)
  );
  const openExposurePct = r2((openExposureUsd / prev.startingCapitalUsd) * 100);
  const tickCount = prev.tickCount + 1;

  const equityCurve = prev.equityCurve
    .concat([
      {
        ts: nowIso,
        equityUsd,
        realizedPnlUsd,
        unrealizedPnlUsd,
        drawdownPct: curDdPct,
        openExposurePct,
        btcPrice: bundle.quotes.BTC?.price ?? 0,
        solPrice: bundle.quotes.SOL?.price ?? 0,
      },
    ])
    .slice(-MAX_HISTORY_POINTS);

  const recentTrades = [...newTrades.slice().reverse(), ...prev.recentTrades].slice(0, MAX_RECENT_TRADES);

  const nextBase: Omit<ForwardTestSessionState, "proofHash"> = {
    sessionId: prev.sessionId,
    mode: "DEMO_PAPER_LIVE_MARKET",
    realMoneyAtRiskUsd: 0,
    exchangeLoginRequired: false,
    startingCapitalUsd: 100_000,
    equityUsd,
    peakEquityUsd,
    realizedPnlUsd,
    unrealizedPnlUsd,
    maxDrawdownPct,
    dailyPnlPct,
    openExposureUsd,
    openExposurePct,
    deskLocked,
    lockReason,
    tickCount,
    startedAt: prev.startedAt,
    lastTickAt: nowIso,
    macroNews,
    activeSources: bundle.activeSources,
    solArbSnapshot,
    meteoraSnapshot: bundle.meteoraPool,
    candidates,
    vetoedGroups: VETOED_GROUPS.map((v) => ({ ...v, symbols: [...v.symbols] })),
    equityCurve,
    recentTrades,
  };

  const proofHash = computeSha256({
    sessionId: nextBase.sessionId,
    tickCount: nextBase.tickCount,
    equityUsd: nextBase.equityUsd,
    realizedPnlUsd: nextBase.realizedPnlUsd,
    unrealizedPnlUsd: nextBase.unrealizedPnlUsd,
    lastTickAt: nextBase.lastTickAt,
    latestTradeHash: recentTrades[0]?.auditHash ?? "NONE",
  });

  return {
    nextState: { ...nextBase, proofHash },
    newTrades,
  };
}

export { applyBrowserLiveMtm } from "./mtm";
