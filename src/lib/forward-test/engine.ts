import {
  buildMacroNewsCalendar,
  clamp,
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
  ForwardComputeBudget,
  ForwardFetchMode,
  ForwardMacroNewsStatus,
  ForwardMarketBundle,
  ForwardMarketQuote,
  ForwardTestSessionState,
  ForwardTradeRecord,
  ForwardTriggerSource,
  OnlineAssetIndicators,
  VetoedGroupSpec,
} from "./types";

const BASE_TAKER_FEE_BPS = 6.0;
const DAILY_LOSS_LOCK_PCT = -1.5;
const MAX_SPOT_EXPOSURE_USD = 15_000; // 15% of $100,000 cap
const METEORA_LP_SIZE_USD = 5_000;
const ARB_CLIP_SIZE_USD = 2_500;
const MAX_HISTORY_POINTS = 60;
const MAX_RECENT_TRADES = 60;

// Cloudflare Free Tier <= 1.00% daily budget constants
const CF_CRON_SCHEDULE = "*/2 * * * *" as const;
const CF_PLANNED_CRON_CALLS_24H = 720; // 0.72% of 100k req/day
const CF_DAILY_QUOTA_LIMIT = 100_000;
const CF_SCHEDULED_THROTTLE_AT = 950; // 0.95% hard self-guard for scheduled ticks
const DEEP_SYNC_INTERVAL_MS = 55 * 60_000; // 1 deep candle sync per ~55m (96.7% ticks stay FAST_O1)
const OUTLIER_DEVIATION_PCT = 0.035; // reject single-venue ticks deviating > 3.5% from multi-venue median

// Hoisted once at module load -> < 0.05 ms per macro check
const CACHED_MACRO_CALENDAR = buildMacroNewsCalendar(2025, 2027);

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
      "Composite BTC/ETH/SOL momentum with online 2D Kalman velocity, Inverse-GARCH sizing, and trailing chandelier stops.",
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
      "2-Tier Ornstein-Uhlenbeck peg ladder monitoring Kraken USDC/USD. Tier 1 at <= $0.9975 ($2k), Tier 2 scale-in at <= $0.9935 (+$2k).",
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
      "Volatility-adjusted momentum rotation (EMA/GARCH) with HTF-gated dip-scalp sleeve, Kalman velocity confirmation, and trailing stops.",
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
      "Strict 4h momentum sleeve with micin pump-dump kill-switch, Inverse-GARCH sizing, and trailing breakeven protection.",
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
      "Dual Solana execution sleeve: $5,000 Meteora SOL-USDC DLMM with auto range rebalance (>12% drift) plus outlier-capped SOL arb.",
  },
] as const;

export const VETOED_GROUPS: readonly VetoedGroupSpec[] = [
  {
    id: "VETO-01",
    name: "Naive EMA-Crossover Scalping (1m/5m/15m) — Replaced by HTF-Gated Microstructure Scalp",
    symbols: ["BTC"],
    timeframe: "1m/5m/15m",
    allocatedUsd: 0,
    status: "VETOED_BLOCKED",
    backtestEvidence:
      "Legacy naive EMA-crossover lost on 9.29Y BTCUSDT (1m -19.51%, 5m -15.94%, 15m -8.79%) due to fee churn; replaced by HTF-gated dip/breakout scalp engine.",
    requiredRedesign: "Keep naive crossover blocked; deploy only HTF-gated microstructure scalp or passive maker spread capture.",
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

function nowPerfMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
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

function defaultComputeBudget(todayUtc: string): ForwardComputeBudget {
  return {
    cronSchedule: CF_CRON_SCHEDULE,
    plannedCronCallsPer24h: CF_PLANNED_CRON_CALLS_24H,
    cfDailyQuotaLimit: CF_DAILY_QUOTA_LIMIT,
    dailyDateUtc: todayUtc,
    dailyWorkerCalls: 0,
    dailyScheduledCalls: 0,
    dailyUrgentCalls: 0,
    cfComputeUsagePct: 0,
    kvWritesPerDay: 0,
    lastTickCpuMs: 0,
    avgTickCpuMs: 0,
    maxTickCpuMs: 0,
    fastPathTicks: 0,
    deepSyncTicks: 0,
    lastFetchMode: "DEEP_SYNC",
    lastTriggerSource: "LOCAL_DAEMON",
    actionLatencyMode: "2m CF Cron + <10s Browser Watchdog",
  };
}

/**
 * Returns true when online indicator cache is missing or older than ~55 minutes,
 * triggering a single DEEP_SYNC candle re-anchor (96.7% of daily ticks stay FAST_O1).
 */
export function needsDeepCandleSync(
  session: ForwardTestSessionState,
  nowMs = Date.now()
): boolean {
  if (!session.lastCandleSyncAt) return true;
  if (!session.onlineIndicators || Object.keys(session.onlineIndicators).length < 4) return true;
  const lastMs = Date.parse(session.lastCandleSyncAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= DEEP_SYNC_INTERVAL_MS;
}

/**
 * Hard self-guard ensuring scheduled CF Cron ticks never breach 1.00% daily compute budget.
 * Urgent exits / operator clicks bypass throttling automatically.
 */
export function shouldThrottleScheduledTick(
  session: ForwardTestSessionState,
  nowMs = Date.now()
): boolean {
  const b = session.computeBudget;
  if (!b) return false;
  const todayUtc = new Date(nowMs).toISOString().slice(0, 10);
  if (b.dailyDateUtc !== todayUtc) return false;
  if (b.dailyWorkerCalls < CF_SCHEDULED_THROTTLE_AT) return false;
  // Above 0.95% daily cap: run only 1 out of every 5 scheduled ticks
  return (b.dailyScheduledCalls % 5) !== 0;
}

function buildMacroStatus(nowMs: number): ForwardMacroNewsStatus {
  const cls = classifyMacroNewsWindow(nowMs, CACHED_MACRO_CALENDAR);
  const nextEv = CACHED_MACRO_CALENDAR.find((e) => e.tsMs > nowMs) ?? null;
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
    volScalar: 1,
    kalmanVelocityPct: 0,
    garchAnnVolPct: 0,
    trailingStopActive: false,
    lastUpdatedAt: nowIso,
  };
}

/**
 * Multi-venue median outlier guard: rejects any single-venue quote deviating > 3.5% from median.
 */
function sanitizeQuoteWithMedian(
  sym: string,
  primary: ForwardMarketQuote | undefined,
  bundle: ForwardMarketBundle,
  nowIso: string
): { quote: ForwardMarketQuote | undefined; rejected: ForwardTradeRecord | null } {
  if (!primary) return { quote: undefined, rejected: null };
  const list = bundle.venueQuotesBySym?.[sym];
  if (!list || list.length < 2) return { quote: primary, rejected: null };
  const median = computeMedian(list.map((v) => v.price));
  if (!(median > 0)) return { quote: primary, rejected: null };
  const dev = Math.abs(primary.price - median) / median;
  if (dev <= OUTLIER_DEVIATION_PCT) return { quote: primary, rejected: null };
  const half = Math.max(0.0002, primary.spreadBps / 20_000);
  const safeQuote: ForwardMarketQuote = {
    ...primary,
    price: r6(median),
    bid: r6(median * (1 - half)),
    ask: r6(median * (1 + half)),
    venue: `${primary.venue}->median`,
  };
  const rejected = makeTradeRecord({
    ts: nowIso,
    candidateId: "GUARD",
    symbol: sym,
    action: "OUTLIER_REJECTED",
    side: "NONE",
    price: primary.price,
    execPrice: safeQuote.price,
    sizeUsd: 0,
    spreadBps: primary.spreadBps,
    slippageBps: 0,
    feeUsd: 0,
    pnlUsd: 0,
    guardAction: "MEDIAN_OUTLIER_FILTER",
    sixGateTrace: { skeptic: `DEV=${(dev * 100).toFixed(2)}%>3.5%`, logger: "SANITIZED" },
    reason: `Outlier quote ${sym}@${primary.price} (${primary.venue}) deviated ${(dev * 100).toFixed(2)}% from median ${safeQuote.price}; replaced with median.`,
  });
  return { quote: safeQuote, rejected };
}

/**
 * O(1) online indicator updater combining 2D Kalman level/velocity, EWMA GARCH(1,1) volatility,
 * and fractional EMA20/50 updates (re-anchored cleanly on DEEP_SYNC candles).
 */
function updateAssetOnlineState(
  prevState: OnlineAssetIndicators | undefined,
  livePrice: number,
  candles1h: ForwardCandle[] | undefined,
  candles4h: ForwardCandle[] | undefined,
  elapsedSec: number,
  nowIso: string,
  outlierAdded: number
): OnlineAssetIndicators {
  const has1h = Boolean(candles1h && candles1h.length >= 25);
  const has4h = Boolean(candles4h && candles4h.length >= 25);

  if (has4h || has1h) {
    const c1 = has1h ? candles1h! : [];
    const c4 = has4h ? candles4h! : [];
    const closes1 = c1.map((c) => c.c);
    const closes4 = c4.map((c) => c.c);
    const src = has4h ? c4 : c1;
    const closes = src.map((c) => c.c);

    // Seed 2D Kalman level & velocity on candle sequence
    let kLvl = closes[0] || livePrice;
    let kVel = 0;
    let kVar = (kLvl * 0.01) ** 2;
    for (let i = 1; i < closes.length; i++) {
      const obs = closes[i];
      const predLvl = kLvl + kVel;
      const predVar = kVar + (obs * 0.004) ** 2;
      const obsVar = (obs * 0.008) ** 2;
      const gain = predVar / Math.max(1e-12, predVar + obsVar);
      const innov = obs - predLvl;
      kLvl = predLvl + gain * innov;
      kVel = 0.65 * kVel + 0.35 * innov;
      kVar = (1 - gain) * predVar;
    }

    // GARCH(1,1) / EWMA hourly or 4h variance -> annualized vol %
    const barHours = has4h ? 4 : 1;
    const barsPerYear = (365 * 24) / barHours;
    let gVar = 0.0004;
    for (let i = 1; i < closes.length; i++) {
      const r = closes[i - 1] > 0 ? Math.log(closes[i] / closes[i - 1]) : 0;
      gVar = 0.94 * gVar + 0.06 * (r * r);
    }
    const garchAnnVolPct = clamp(Math.sqrt(gVar * barsPerYear) * 100, 5, 250);

    const n = src.length;
    const last = src[n - 1];
    const prev1 = src[Math.max(0, n - 2)];
    const prev3 = src[Math.max(0, n - 4)];
    const barRet1 = prev1.c > 0 ? (last.c - prev1.c) / prev1.c : 0;
    const liveRet1 = prev1.c > 0 ? (livePrice - prev1.c) / prev1.c : 0;
    const ret1 = Math.abs(barRet1) >= Math.abs(liveRet1) ? barRet1 : liveRet1;
    const barRet3 = prev3.c > 0 ? (last.c - prev3.c) / prev3.c : 0;
    const liveRet3 = prev3.c > 0 ? (livePrice - prev3.c) / prev3.c : 0;
    const ret3 = Math.abs(barRet3) >= Math.abs(liveRet3) ? barRet3 : liveRet3;

    let low20 = Infinity;
    let high20 = -Infinity;
    for (let i = Math.max(0, n - 21); i < n - 1; i++) {
      if (src[i].l < low20) low20 = src[i].l;
      if (src[i].h > high20) high20 = src[i].h;
    }

    return {
      kalmanLevel: r6(kLvl),
      kalmanVelocity: r6(kVel),
      kalmanVar: Number(kVar.toExponential(4)),
      garchVar: Number(gVar.toExponential(4)),
      garchAnnVolPct: r2(garchAnnVolPct),
      ema20_1h: r6(has1h ? computeEma(closes1, 20) : prevState?.ema20_1h || livePrice),
      ema50_1h: r6(has1h ? computeEma(closes1, Math.min(50, closes1.length)) : prevState?.ema50_1h || livePrice),
      ema20_4h: r6(has4h ? computeEma(closes4, 20) : prevState?.ema20_4h || livePrice),
      ema50_4h: r6(has4h ? computeEma(closes4, Math.min(50, closes4.length)) : prevState?.ema50_4h || livePrice),
      atr14_1h: r6(has1h ? computeAtr(c1, 14) : prevState?.atr14_1h || livePrice * 0.015),
      atr14_4h: r6(has4h ? computeAtr(c4, 14) : prevState?.atr14_4h || livePrice * 0.025),
      rollingLow20: r6(Number.isFinite(low20) ? low20 : last.l),
      rollingHigh20: r6(Number.isFinite(high20) ? high20 : last.h),
      prevPrice: r6(livePrice),
      ret1: r6(ret1),
      ret3: r6(ret3),
      lastCandleSyncAt: nowIso,
      outlierRejectedCount: (prevState?.outlierRejectedCount ?? 0) + outlierAdded,
    };
  }

  // O(1) FAST PATH: update Kalman, EWMA GARCH, and fractional EMA with zero candles
  const base = prevState;
  const prevPx = base && base.prevPrice > 0 ? base.prevPrice : livePrice;
  const stepRet = prevPx > 0 ? (livePrice - prevPx) / prevPx : 0;
  const logRet = prevPx > 0 && livePrice > 0 ? Math.log(livePrice / prevPx) : 0;
  const dt = clamp(elapsedSec, 1, 3600);

  const predLvl = (base?.kalmanLevel ?? livePrice) + (base?.kalmanVelocity ?? 0) * (dt / 14_400);
  const predVar = (base?.kalmanVar ?? (livePrice * 0.01) ** 2) + (livePrice * 0.002) ** 2;
  const obsVar = (livePrice * 0.008) ** 2;
  const gain = predVar / Math.max(1e-12, predVar + obsVar);
  const innov = livePrice - predLvl;
  const kalmanLevel = predLvl + gain * innov;
  const kalmanVelocity = 0.72 * (base?.kalmanVelocity ?? 0) + 0.28 * innov;
  const kalmanVar = (1 - gain) * predVar;

  // Annualize per-tick EWMA variance conservatively (blending with prior variance)
  const scaledSq = dt > 0 ? (logRet * logRet) * (14_400 / dt) : 0;
  const prevGVar = base?.garchVar ?? 0.0004;
  const garchVar = 0.96 * prevGVar + 0.04 * clamp(scaledSq, 0, 0.04);
  const garchAnnVolPct = clamp(Math.sqrt(garchVar * ((365 * 24) / 4)) * 100, 5, 250);

  // Fractional EMA smoothing
  const a20_1h = clamp((2 / 21) * (dt / 3600), 0.0005, 0.2);
  const a50_1h = clamp((2 / 51) * (dt / 3600), 0.0002, 0.12);
  const a20_4h = clamp((2 / 21) * (dt / 14_400), 0.0002, 0.12);
  const a50_4h = clamp((2 / 51) * (dt / 14_400), 0.0001, 0.08);

  const ema20_1h = (base?.ema20_1h ?? livePrice) * (1 - a20_1h) + livePrice * a20_1h;
  const ema50_1h = (base?.ema50_1h ?? livePrice) * (1 - a50_1h) + livePrice * a50_1h;
  const ema20_4h = (base?.ema20_4h ?? livePrice) * (1 - a20_4h) + livePrice * a20_4h;
  const ema50_4h = (base?.ema50_4h ?? livePrice) * (1 - a50_4h) + livePrice * a50_4h;

  const emaRet3 = 0.65 * (base?.ret3 ?? 0) + 0.35 * stepRet;

  return {
    kalmanLevel: r6(kalmanLevel),
    kalmanVelocity: r6(kalmanVelocity),
    kalmanVar: Number(kalmanVar.toExponential(4)),
    garchVar: Number(garchVar.toExponential(4)),
    garchAnnVolPct: r2(garchAnnVolPct),
    ema20_1h: r6(ema20_1h),
    ema50_1h: r6(ema50_1h),
    ema20_4h: r6(ema20_4h),
    ema50_4h: r6(ema50_4h),
    atr14_1h: r6(base?.atr14_1h ?? livePrice * 0.015),
    atr14_4h: r6(base?.atr14_4h ?? livePrice * 0.025),
    rollingLow20: r6(Math.min(base?.rollingLow20 ?? livePrice, livePrice)),
    rollingHigh20: r6(Math.max(base?.rollingHigh20 ?? livePrice, livePrice)),
    prevPrice: r6(livePrice),
    ret1: r6(stepRet),
    ret3: r6(emaRet3),
    lastCandleSyncAt: base?.lastCandleSyncAt ?? null,
    outlierRejectedCount: (base?.outlierRejectedCount ?? 0) + outlierAdded,
  };
}

function trendPct(emaFast: number, emaSlow: number): number {
  return emaSlow > 0 ? ((emaFast - emaSlow) / emaSlow) * 100 : 0;
}

function inverseGarchScalar(garchAnnVolPct: number): number {
  return r2(clamp(12 / Math.max(8, garchAnnVolPct || 35), 0.35, 1.0));
}

export function createInitialForwardSession(nowIso = new Date().toISOString()): ForwardTestSessionState {
  const nowMs = Date.parse(nowIso) || Date.now();
  const todayUtc = nowIso.slice(0, 10);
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
    onlineIndicators: {},
    lastCandleSyncAt: null,
    computeBudget: defaultComputeBudget(todayUtc),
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

function maybeRatchetTrailingStop(
  cand: ForwardCandidateRuntime,
  markPrice: number,
  atr: number,
  nowIso: string
): ForwardTradeRecord | null {
  const pos = cand.position;
  if (!pos || pos.direction !== "LONG" || !(atr > 0)) return null;
  let nextStop = pos.stopPrice;
  if (markPrice >= pos.entryPrice + 1.0 * atr) {
    nextStop = Math.max(nextStop, pos.entryPrice * 1.0018);
  }
  if (markPrice >= pos.entryPrice + 1.8 * atr) {
    nextStop = Math.max(nextStop, markPrice - 1.45 * atr);
  }
  if (nextStop > pos.stopPrice * 1.0025) {
    const oldStop = pos.stopPrice;
    pos.stopPrice = r6(nextStop);
    cand.trailingStopActive = true;
    return makeTradeRecord({
      ts: nowIso,
      candidateId: cand.spec.id,
      symbol: pos.symbol,
      action: "TRAIL_STOP",
      side: "NONE",
      price: r6(markPrice),
      execPrice: pos.stopPrice,
      sizeUsd: pos.sizeUsd,
      spreadBps: cand.lastSpreadBps,
      slippageBps: 0,
      feeUsd: 0,
      pnlUsd: 0,
      guardAction: "CHANDELIER_TRAIL",
      sixGateTrace: { risk: `STOP ${r4(oldStop)} -> ${r4(pos.stopPrice)}`, logger: "APPENDED" },
      reason: `Trailing stop ratcheted upward from $${r4(oldStop)} to $${r4(pos.stopPrice)} (mark $${r4(markPrice)}).`,
    });
  }
  return null;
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
  cand.trailingStopActive = false;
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
  cand.trailingStopActive = false;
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
  nowMs = Date.now(),
  triggerSource: ForwardTriggerSource = "LOCAL_DAEMON"
): { nextState: ForwardTestSessionState; newTrades: ForwardTradeRecord[] } {
  const cpuStart = nowPerfMs();
  const nowIso = new Date(nowMs).toISOString();
  const todayUtc = nowIso.slice(0, 10);
  const prevTickMs = Date.parse(prev.lastTickAt) || nowMs;
  const elapsedSec = Math.max(0, Math.min(86_400, (nowMs - prevTickMs) / 1000));
  const macroNews = buildMacroStatus(nowMs);
  const newTrades: ForwardTradeRecord[] = [];
  const fetchMode: ForwardFetchMode =
    bundle.fetchMode ?? (Object.keys(bundle.candles4h).length > 0 ? "DEEP_SYNC" : "FAST_O1");

  // 1. Multi-venue median outlier sanitization
  const safeQuotes: Record<string, ForwardMarketQuote | undefined> = {};
  const outlierCountBySym: Record<string, number> = {};
  for (const sym of ["BTC", "ETH", "SOL", "DOGE", "USDC"] as const) {
    const res = sanitizeQuoteWithMedian(sym, bundle.quotes[sym], bundle, nowIso);
    safeQuotes[sym] = res.quote;
    if (res.rejected) {
      outlierCountBySym[sym] = 1;
      newTrades.push(res.rejected);
    }
  }

  // 2. O(1) incremental online indicators (re-anchored automatically on DEEP_SYNC)
  const onlineIndicators: Record<string, OnlineAssetIndicators> = {
    ...(prev.onlineIndicators ?? {}),
  };
  let lastCandleSyncAt = prev.lastCandleSyncAt ?? null;
  for (const sym of ["BTC", "ETH", "SOL", "DOGE"] as const) {
    const q = safeQuotes[sym];
    if (!q) continue;
    const updated = updateAssetOnlineState(
      onlineIndicators[sym],
      q.price,
      bundle.candles1h[sym],
      bundle.candles4h[sym],
      elapsedSec,
      nowIso,
      outlierCountBySym[sym] ?? 0
    );
    onlineIndicators[sym] = updated;
    if (updated.lastCandleSyncAt === nowIso) {
      lastCandleSyncAt = nowIso;
    }
  }

  // Deep clone candidates for immutability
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

  let deskLocked = prev.deskLocked;
  let lockReason = prev.lockReason;

  // SOL cross-venue arb check with anti-stale-feed cap (<= 150 bps raw)
  const solQ = safeQuotes.SOL;
  const solInd = onlineIndicators.SOL;
  const solSlipBps = solQ
    ? computeDynamicSlippageBps(
        solQ.bid,
        solQ.ask,
        solQ.bid,
        solQ.price,
        0,
        solQ.spreadBps,
        macroNews.spreadMultiplier
      )
    : 6;
  const arbCostBps = r2(5 + solSlipBps);
  const netArbBps = r2(bundle.rawSolArbBps - arbCostBps);
  const arbActionable =
    bundle.solPricesByVenue.length >= 2 &&
    bundle.rawSolArbBps <= 150 &&
    netArbBps >= 1.5 &&
    macroNews.phase !== "SHOCK";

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

  // Mark-to-market open positions before daily loss lock check
  for (const cand of candidates) {
    if (!cand.position) continue;
    const q = safeQuotes[cand.position.symbol];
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
        const q = safeQuotes[cand.position.symbol];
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
    // FT-01: 10Y Multi-Asset Ensemble (Kalman + Inverse-GARCH + Trailing Stop)
    // ------------------------------------------------------------------
    const ft01 = byId.get("FT-01")!;
    const btcQ = safeQuotes.BTC;
    const btcInd = onlineIndicators.BTC;
    const ethInd = onlineIndicators.ETH;
    if (btcQ && btcInd) {
      ft01.lastPrice = btcQ.price;
      ft01.lastSpreadBps = btcQ.spreadBps;
      ft01.lastUpdatedAt = nowIso;
      const btcTrend = trendPct(btcInd.ema20_4h, btcInd.ema50_4h);
      const ethTrend = ethInd ? trendPct(ethInd.ema20_4h, ethInd.ema50_4h) : btcTrend;
      const solTrend = solInd ? trendPct(solInd.ema20_4h, solInd.ema50_4h) : btcTrend;
      const compositeScore = (btcTrend + ethTrend + solTrend) / 3;
      const volScalar = inverseGarchScalar(btcInd.garchAnnVolPct);
      const kVelPct = btcQ.price > 0 ? r4((btcInd.kalmanVelocity / btcQ.price) * 100) : 0;
      ft01.volScalar = volScalar;
      ft01.garchAnnVolPct = btcInd.garchAnnVolPct;
      ft01.kalmanVelocityPct = kVelPct;

      const guard = evaluateSqueezeAndCrashGuard({
        ret1: btcInd.ret1,
        ret3: btcInd.ret3,
        volRatio: 1.5,
        timeframe: "4h",
        isMicin: false,
        spreadBps: btcQ.spreadBps,
      });
      const slipBps = computeDynamicSlippageBps(
        btcQ.bid,
        btcQ.ask,
        btcQ.bid,
        btcQ.price,
        0,
        btcQ.spreadBps,
        macroNews.spreadMultiplier
      );

      ft01.regime = compositeScore > 0.3 ? "BULL_COMPOSITE" : compositeScore < -0.3 ? "BEAR_DEFENSIVE" : "NEUTRAL_CHOP";

      if (ft01.position && ft01.position.direction === "LONG") {
        const trail = maybeRatchetTrailingStop(ft01, btcQ.bid, btcInd.atr14_4h, nowIso);
        if (trail) newTrades.push(trail);
        const hitStop = btcQ.bid <= ft01.position.stopPrice;
        const hitTp = btcQ.bid >= ft01.position.takeProfitPrice;
        if (guard.forceExitLong || hitStop || hitTp || compositeScore < -0.5 || (compositeScore < -0.35 && kVelPct < -0.15)) {
          const reason = guard.forceExitLong
            ? `Guard forced exit: ${guard.action}`
            : hitStop
              ? `${ft01.trailingStopActive ? "Trailing" : "ATR"} stop triggered at $${btcQ.bid}`
              : hitTp
                ? `Target reached at $${btcQ.bid}`
                : compositeScore < -0.35 && kVelPct < -0.15
                  ? `Momentum decay exit (comp ${compositeScore.toFixed(2)}%, Kalman v=${kVelPct}%)`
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
          ft01.signal = ft01.trailingStopActive ? "HOLD_TRAILING" : "HOLD_LONG";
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
          ft01.guardAction =
            macroNews.phase === "SHOCK" || macroNews.phase === "PRE_NEWS"
              ? `NEWS_${macroNews.phase}`
              : guard.action !== "NONE"
                ? guard.action
                : "SPREAD_SHIELD";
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
        } else if (compositeScore > 0.22 && kVelPct > 0 && availExp >= 1000) {
          const sizedUsd = r2(Math.min(4_500 * volScalar, availExp));
          const atr = btcInd.atr14_4h > 0 ? btcInd.atr14_4h : btcQ.price * 0.025;
          const stopPx = Math.max(btcQ.price * 0.92, btcQ.price - 2.4 * atr);
          const tpPx = btcQ.price + 4.8 * atr;
          const t = openSpotPosition(
            ft01,
            "BTC",
            btcQ.ask,
            sizedUsd,
            stopPx,
            tpPx,
            slipBps,
            nowIso,
            `Composite +${compositeScore.toFixed(2)}%, Kalman v=${kVelPct}%, GARCH volScalar=${volScalar}.`,
            "NONE",
            {
              scout: `BTC@${btcQ.price}`,
              analyst: `COMP=+${compositeScore.toFixed(2)}%`,
              skeptic: "CLEARED",
              risk: `GARCH_SIZED($${sizedUsd})`,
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
    // FT-02: 2-Tier USDC OU Depeg Ladder
    // ------------------------------------------------------------------
    const ft02 = byId.get("FT-02")!;
    const usdcQ = safeQuotes.USDC;
    if (usdcQ) {
      ft02.lastPrice = usdcQ.price;
      ft02.lastSpreadBps = usdcQ.spreadBps;
      ft02.lastUpdatedAt = nowIso;
      const depegBps = r2((usdcQ.price - 1.0) * 10_000);
      ft02.regime =
        usdcQ.price <= 0.9935
          ? "DEPEG_TIER2"
          : usdcQ.price <= 0.9975
            ? "DEPEG_TIER1"
            : "PEG_STABLE";
      const slipBps = Math.max(0.5, usdcQ.spreadBps * 0.5 + 1.0);

      if (ft02.position && ft02.position.direction === "LONG") {
        if (usdcQ.bid >= 0.9996 || usdcQ.bid <= 0.955) {
          const reason =
            usdcQ.bid >= 0.9996
              ? `USDC peg recovered to $${usdcQ.bid}`
              : `USDC hard depeg stop at $${usdcQ.bid}`;
          const t = closeSpotPosition(ft02, usdcQ.bid, slipBps, nowIso, reason, "NONE", {
            scout: `USDC@${usdcQ.price}`,
            analyst: `DEPEG=${depegBps}bps`,
            skeptic: "CLEARED",
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft02.signal = "WATCHING_PEG";
          ft02.sixGateOutcome = "CLOSED_CLEAN";
        } else if (
          usdcQ.price <= 0.9935 &&
          ft02.position.sizeUsd < 3_500 &&
          macroNews.phase !== "SHOCK"
        ) {
          const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
          const addUsd = Math.min(2_000, availExp);
          if (addUsd >= 500) {
            const execPrice = usdcQ.ask * (1 + slipBps / 10_000);
            const feeUsd = r2(addUsd * (BASE_TAKER_FEE_BPS / 10_000));
            const addUnits = (addUsd - feeUsd) / execPrice;
            const totalUnits = ft02.position.units + addUnits;
            const newAvg =
              (ft02.position.entryPrice * ft02.position.units + execPrice * addUnits) / totalUnits;
            ft02.position.units = Number(totalUnits.toFixed(8));
            ft02.position.entryPrice = r6(newAvg);
            ft02.position.sizeUsd = r2(ft02.position.sizeUsd + addUsd);
            ft02.realizedPnlUsd = r2(ft02.realizedPnlUsd - feeUsd);
            ft02.tradesCount += 1;
            ft02.signal = "SCALE_IN_T2";
            ft02.sixGateOutcome = "LADDER_TIER2_ACTIVE";
            newTrades.push(
              makeTradeRecord({
                ts: nowIso,
                candidateId: "FT-02",
                symbol: "USDC",
                action: "SCALE_IN",
                side: "BUY",
                price: usdcQ.ask,
                execPrice: r6(execPrice),
                sizeUsd: addUsd,
                spreadBps: usdcQ.spreadBps,
                slippageBps: r2(slipBps),
                feeUsd,
                pnlUsd: r2(-feeUsd),
                guardAction: "OU_LADDER_T2",
                sixGateTrace: {
                  scout: `USDC@${usdcQ.price}`,
                  analyst: `TIER2_DEPEG=${depegBps}bps`,
                  risk: `ADD=$${addUsd}`,
                  executor: "PAPER_SCALE_IN",
                  logger: "APPENDED",
                },
                reason: `USDC Tier-2 depeg (${depegBps} bps) triggered OU ladder scale-in (+$${addUsd}).`,
              })
            );
          }
        } else {
          ft02.signal = "HOLD_REVERSION";
          ft02.sixGateOutcome = "POSITION_OPEN";
        }
      } else {
        const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
        if (
          usdcQ.price <= 0.9975 &&
          usdcQ.spreadBps <= 30 &&
          availExp >= 1000 &&
          macroNews.phase !== "SHOCK"
        ) {
          const sizeUsd = Math.min(2_000, availExp);
          const t = openSpotPosition(
            ft02,
            "USDC",
            usdcQ.ask,
            sizeUsd,
            0.955,
            1.0,
            slipBps,
            nowIso,
            `USDC Tier-1 depeg ${depegBps} bps triggered OU ladder entry ($${sizeUsd}).`,
            "NONE",
            {
              scout: `USDC@${usdcQ.price}`,
              analyst: `TIER1_DEPEG=${depegBps}bps`,
              skeptic: "CLEARED",
              risk: `APPROVED($${sizeUsd})`,
            }
          );
          newTrades.push(t);
          ft02.signal = "OPEN_DEPEG_T1";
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
    // FT-03: Vol-Adjusted Momentum Rotation + Kalman Velocity + Trailing Stop
    // ------------------------------------------------------------------
    const ft03 = byId.get("FT-03")!;
    ft03.lastUpdatedAt = nowIso;
    if (ft03.position && ft03.position.direction === "LONG") {
      const sym = ft03.position.symbol;
      const q = safeQuotes[sym];
      const ind = onlineIndicators[sym];
      if (q && ind) {
        ft03.lastPrice = q.price;
        ft03.lastSpreadBps = q.spreadBps;
        ft03.volScalar = inverseGarchScalar(ind.garchAnnVolPct);
        ft03.garchAnnVolPct = ind.garchAnnVolPct;
        ft03.kalmanVelocityPct = q.price > 0 ? r4((ind.kalmanVelocity / q.price) * 100) : 0;
        const trail = maybeRatchetTrailingStop(ft03, q.bid, ind.atr14_1h, nowIso);
        if (trail) newTrades.push(trail);
        const guard = evaluateSqueezeAndCrashGuard({
          ret1: ind.ret1,
          ret3: ind.ret3,
          volRatio: 1.5,
          timeframe: "1h",
          isMicin: false,
          spreadBps: q.spreadBps,
        });
        const slipBps = computeDynamicSlippageBps(
          q.bid,
          q.ask,
          q.bid,
          q.price,
          0,
          q.spreadBps,
          macroNews.spreadMultiplier
        );
        const t1 = trendPct(ind.ema20_1h, ind.ema50_1h);
        const hitStop = q.bid <= ft03.position.stopPrice;
        const hitTp = q.bid >= ft03.position.takeProfitPrice;
        if (guard.forceExitLong || hitStop || hitTp || t1 < -0.25) {
          if (guard.forceExitLong) ft03.guardsTriggeredCount += 1;
          const reason = guard.forceExitLong
            ? `Guard forced exit on ${sym}: ${guard.action}`
            : hitStop
              ? `${ft03.trailingStopActive ? "Trailing" : "ATR"} stop hit on ${sym} @ $${q.bid}`
              : hitTp
                ? `Take-profit hit on ${sym} @ $${q.bid}`
                : `${sym} 1h trend reversed (${t1.toFixed(2)}%)`;
          const t = closeSpotPosition(ft03, q.bid, slipBps, nowIso, reason, guard.action, {
            scout: `${sym}@${q.price}`,
            analyst: `TREND=${t1.toFixed(2)}%`,
            skeptic: guard.action === "NONE" ? "CLEARED" : guard.action,
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft03.signal = "FLAT_ROTATED";
          ft03.guardAction = guard.action;
          ft03.status = guard.forceExitLong ? "SHIELDED" : "ACTIVE";
          ft03.sixGateOutcome = "CLOSED_CLEAN";
        } else {
          ft03.regime = "UPTREND_CONFIRMED";
          ft03.signal = ft03.trailingStopActive ? `TRAIL_${sym}` : `HOLD_${sym}`;
          ft03.guardAction = "NONE";
          ft03.status = "ACTIVE";
          ft03.sixGateOutcome = "POSITION_OPEN";
        }
      }
    } else {
      const ranked = (["SOL", "ETH", "BTC"] as const)
        .filter((s) => Boolean(safeQuotes[s] && onlineIndicators[s]))
        .map((sym) => {
          const q = safeQuotes[sym]!;
          const ind = onlineIndicators[sym]!;
          const t1 = trendPct(ind.ema20_1h, ind.ema50_1h);
          const t4 = trendPct(ind.ema20_4h, ind.ema50_4h);
          const rawScore = t1 * 0.55 + t4 * 0.45;
          const volAdjScore = rawScore / Math.max(15, ind.garchAnnVolPct);
          const kVelPct = q.price > 0 ? (ind.kalmanVelocity / q.price) * 100 : 0;
          const sweep = detectLiquiditySweep(
            q.bid,
            q.ask,
            q.bid,
            q.price,
            ind.rollingLow20,
            ind.rollingHigh20,
            ind.atr14_1h
          );
          return { sym, q, ind, t1, rawScore, volAdjScore, kVelPct, sweep };
        })
        .sort((a, b) => b.volAdjScore - a.volAdjScore);

      const best = ranked[0];
      if (best) {
        ft03.lastPrice = best.q.price;
        ft03.lastSpreadBps = best.q.spreadBps;
        const volScalar = inverseGarchScalar(best.ind.garchAnnVolPct);
        ft03.volScalar = volScalar;
        ft03.garchAnnVolPct = best.ind.garchAnnVolPct;
        ft03.kalmanVelocityPct = r4(best.kVelPct);
        const guard = evaluateSqueezeAndCrashGuard({
          ret1: best.ind.ret1,
          ret3: best.ind.ret3,
          volRatio: 1.5,
          timeframe: "1h",
          isMicin: false,
          spreadBps: best.q.spreadBps,
        });
        const slipBps = computeDynamicSlippageBps(
          best.q.bid,
          best.q.ask,
          best.q.bid,
          best.q.price,
          0,
          best.q.spreadBps,
          macroNews.spreadMultiplier
        );
        const availExp = Math.max(0, MAX_SPOT_EXPOSURE_USD - getSpotExposureUsd(candidates));
        const antiChase = best.ind.ret3 >= 0.06;
        const blocked =
          macroNews.phase === "SHOCK" ||
          macroNews.phase === "PRE_NEWS" ||
          guard.blockEntries ||
          best.q.spreadBps > 18 ||
          best.sweep === "BEAR_SWEEP" ||
          antiChase;

        if (blocked) {
          ft03.status = "SHIELDED";
          ft03.regime = antiChase ? "ANTI_CHASE_WAIT" : best.sweep === "BEAR_SWEEP" ? "BEAR_SWEEP_DETECTED" : "VOL_SHIELD";
          ft03.signal = "SHIELD_BLOCKED";
          ft03.guardAction =
            macroNews.phase === "SHOCK" || macroNews.phase === "PRE_NEWS"
              ? `NEWS_${macroNews.phase}`
              : antiChase
                ? "ANTI_CHASE_GUARD"
                : best.sweep === "BEAR_SWEEP"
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
        } else if (best.t1 > 0.1 && best.rawScore > 0.05 && best.kVelPct > -0.05 && availExp >= 1000) {
          const sizedUsd = r2(Math.min(4_500 * volScalar, availExp));
          const atr = best.ind.atr14_1h > 0 ? best.ind.atr14_1h : best.q.price * 0.018;
          const stopPx = Math.max(best.q.price * 0.93, best.q.price - 2.2 * atr);
          const tpPx = best.q.price + 4.5 * atr;
          const t = openSpotPosition(
            ft03,
            best.sym,
            best.q.ask,
            sizedUsd,
            stopPx,
            tpPx,
            slipBps,
            nowIso,
            `${best.sym} #1 vol-adj trend (score +${best.rawScore.toFixed(2)}%, GARCH scalar ${volScalar}).`,
            "NONE",
            {
              scout: `${best.sym}@${best.q.price}`,
              analyst: `VOL_SCORE=${best.volAdjScore.toFixed(3)}`,
              skeptic: "CLEARED",
              risk: `GARCH_SIZED($${sizedUsd})`,
            }
          );
          newTrades.push(t);
          ft03.regime = "UPTREND_CONFIRMED";
          ft03.signal = `OPEN_${best.sym}`;
          ft03.guardAction = "NONE";
          ft03.status = "ACTIVE";
          ft03.sixGateOutcome = "EXECUTED_PAPER_FILL";
        } else {
          // Secondary HTF-gated microstructure dip-scalp sleeve (only in HTF uptrend, non-shock)
          const dipCandidate = ranked.find((item) => {
            const htfBull = item.ind.ema20_4h >= item.ind.ema50_4h * 0.995;
            const atr1 = item.ind.atr14_1h > 0 ? item.ind.atr14_1h : item.q.price * 0.015;
            const dipTrigger = item.q.price <= item.ind.ema20_1h - 1.15 * atr1;
            const itemGuard = evaluateSqueezeAndCrashGuard({
              ret1: item.ind.ret1,
              ret3: item.ind.ret3,
              volRatio: 1.5,
              timeframe: "1h",
              isMicin: false,
              spreadBps: item.q.spreadBps,
            });
            return (
              htfBull &&
              dipTrigger &&
              item.kVelPct > -0.05 &&
              item.q.spreadBps <= 16 &&
              !itemGuard.blockEntries &&
              macroNews.phase !== "SHOCK" &&
              macroNews.phase !== "PRE_NEWS"
            );
          });

          if (dipCandidate && availExp >= 1000) {
            const dipVolScalar = inverseGarchScalar(dipCandidate.ind.garchAnnVolPct);
            const dipUsd = r2(Math.min(2_500 * dipVolScalar, availExp));
            const atr1 = dipCandidate.ind.atr14_1h > 0 ? dipCandidate.ind.atr14_1h : dipCandidate.q.price * 0.015;
            const dipStop = Math.max(dipCandidate.q.price * 0.955, dipCandidate.q.price - 1.5 * atr1);
            const dipTp = dipCandidate.q.price + 2.4 * atr1;
            const dipSlip = computeDynamicSlippageBps(
              dipCandidate.q.bid,
              dipCandidate.q.ask,
              dipCandidate.q.bid,
              dipCandidate.q.price,
              0,
              dipCandidate.q.spreadBps,
              macroNews.spreadMultiplier
            );
            const t = openSpotPosition(
              ft03,
              dipCandidate.sym,
              dipCandidate.q.ask,
              dipUsd,
              dipStop,
              dipTp,
              dipSlip,
              nowIso,
              `HTF-gated dip-scalp on ${dipCandidate.sym} (price <= EMA20-1.15*ATR, Kalman v=${r4(dipCandidate.kVelPct)}%).`,
              "DIP_SCALP_HTF_GATED",
              {
                scout: `${dipCandidate.sym}@${dipCandidate.q.price}`,
                analyst: "DIP_Z<=-1.15",
                skeptic: "CLEARED",
                risk: `SCALP_SIZED($${dipUsd})`,
              }
            );
            newTrades.push(t);
            ft03.regime = "HTF_DIP_SCALP";
            ft03.signal = `SCALP_${dipCandidate.sym}`;
            ft03.guardAction = "NONE";
            ft03.status = "ACTIVE";
            ft03.sixGateOutcome = "EXECUTED_PAPER_FILL";
          } else {
            ft03.regime = best.rawScore < 0 ? "BEAR_FLAT" : "RANGE_CHOP";
            ft03.signal = "WATCHING_FLAT";
            ft03.guardAction = "NONE";
            ft03.status = "ACTIVE";
            ft03.sixGateOutcome = "NO_TRADE_VALID";
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // FT-04: DOGE Guarded Trend + Inverse-GARCH + Pump-Dump Kill-Switch
    // ------------------------------------------------------------------
    const ft04 = byId.get("FT-04")!;
    const dogeQ = safeQuotes.DOGE;
    const dogeInd = onlineIndicators.DOGE;
    if (dogeQ && dogeInd) {
      ft04.lastPrice = dogeQ.price;
      ft04.lastSpreadBps = dogeQ.spreadBps;
      ft04.lastUpdatedAt = nowIso;
      const dTrend = trendPct(dogeInd.ema20_4h, dogeInd.ema50_4h);
      const volScalar = inverseGarchScalar(dogeInd.garchAnnVolPct);
      ft04.volScalar = volScalar;
      ft04.garchAnnVolPct = dogeInd.garchAnnVolPct;
      ft04.kalmanVelocityPct = dogeQ.price > 0 ? r4((dogeInd.kalmanVelocity / dogeQ.price) * 100) : 0;

      const guard = evaluateSqueezeAndCrashGuard({
        ret1: dogeInd.ret1,
        ret3: dogeInd.ret3,
        volRatio: 1.5,
        timeframe: "4h",
        isMicin: true,
        spreadBps: dogeQ.spreadBps,
      });
      const slipBps = computeDynamicSlippageBps(
        dogeQ.bid,
        dogeQ.ask,
        dogeQ.bid,
        dogeQ.price,
        0,
        dogeQ.spreadBps,
        macroNews.spreadMultiplier
      );

      if (ft04.position && ft04.position.direction === "LONG") {
        const trail = maybeRatchetTrailingStop(ft04, dogeQ.bid, dogeInd.atr14_4h, nowIso);
        if (trail) newTrades.push(trail);
        const hitStop = dogeQ.bid <= ft04.position.stopPrice;
        const hitTp = dogeQ.bid >= ft04.position.takeProfitPrice;
        if (guard.forceExitLong || hitStop || hitTp || dTrend < -0.4) {
          if (guard.forceExitLong) ft04.guardsTriggeredCount += 1;
          const reason = guard.forceExitLong
            ? `Micin kill-switch triggered: ${guard.action}`
            : hitStop
              ? `DOGE ${ft04.trailingStopActive ? "trailing" : "ATR"} stop hit @ $${dogeQ.bid}`
              : hitTp
                ? `DOGE take-profit hit @ $${dogeQ.bid}`
                : `DOGE 4h trend reversed (${dTrend.toFixed(2)}%)`;
          const t = closeSpotPosition(ft04, dogeQ.bid, slipBps, nowIso, reason, guard.action, {
            scout: `DOGE@${dogeQ.price}`,
            analyst: `TREND=${dTrend.toFixed(2)}%`,
            skeptic: guard.action === "NONE" ? "CLEARED" : guard.action,
            risk: "EXIT_AUTHORIZED",
          });
          if (t) newTrades.push(t);
          ft04.status = guard.forceExitLong ? "SHIELDED" : "ACTIVE";
          ft04.signal = "FLAT_DEFENSIVE";
          ft04.guardAction = guard.action;
          ft04.sixGateOutcome = "CLOSED_CLEAN";
        } else {
          ft04.signal = ft04.trailingStopActive ? "HOLD_TRAILING" : "HOLD_LONG";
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
        } else if (dTrend > 0.25 && availExp >= 700) {
          const sizedUsd = r2(Math.min(2_000 * volScalar, availExp));
          const atr = dogeInd.atr14_4h > 0 ? dogeInd.atr14_4h : dogeQ.price * 0.04;
          const t = openSpotPosition(
            ft04,
            "DOGE",
            dogeQ.ask,
            sizedUsd,
            Math.max(dogeQ.price * 0.9, dogeQ.price - 2.2 * atr),
            dogeQ.price + 4.4 * atr,
            slipBps,
            nowIso,
            `DOGE 4h uptrend +${dTrend.toFixed(2)}% cleared pump-dump kill-switch (GARCH scalar ${volScalar}).`,
            "NONE",
            {
              scout: `DOGE@${dogeQ.price}`,
              analyst: `TREND=+${dTrend.toFixed(2)}%`,
              skeptic: "CLEARED",
              risk: `GARCH_SIZED($${sizedUsd})`,
            }
          );
          newTrades.push(t);
          ft04.regime = "MEME_UPTREND";
          ft04.signal = "OPEN_LONG";
          ft04.guardAction = "NONE";
          ft04.status = "ACTIVE";
          ft04.sixGateOutcome = "EXECUTED_PAPER_FILL";
        } else {
          ft04.regime = dTrend < 0 ? "MEME_DOWNTREND" : "MEME_CHOP";
          ft04.signal = "WATCHING_FLAT";
          ft04.guardAction = "NONE";
          ft04.status = "ACTIVE";
          ft04.sixGateOutcome = "NO_TRADE_VALID";
        }
      }
    }

    // ------------------------------------------------------------------
    // FT-05: Meteora DLMM Auto-Rebalance LP + Outlier-Capped SOL Arb
    // ------------------------------------------------------------------
    const ft05 = byId.get("FT-05")!;
    const pool = bundle.meteoraPool;
    ft05.lastUpdatedAt = nowIso;
    if (solInd) {
      ft05.garchAnnVolPct = solInd.garchAnnVolPct;
      ft05.volScalar = inverseGarchScalar(solInd.garchAnnVolPct);
      ft05.kalmanVelocityPct =
        solQ && solQ.price > 0 ? r4((solInd.kalmanVelocity / solQ.price) * 100) : 0;
    }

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
        const cappedApr = Math.min(150, Math.max(0, pool.aprPct));
        const feeDelta =
          elapsedSec > 0
            ? ft05.position.sizeUsd * (cappedApr / 100) * 0.65 * (elapsedSec / 31_536_000)
            : 0;
        ft05.position.accruedLpFeesUsd = r4(ft05.position.accruedLpFeesUsd + feeDelta);
        const ratio = ft05.position.entryPrice > 0 ? pool.price / ft05.position.entryPrice : 1;
        const driftPct = Math.abs(ratio - 1);

        if (driftPct > 0.12 && macroNews.phase !== "SHOCK") {
          // Smart Meteora DLMM Range Auto-Rebalance to keep LP earning 24/7
          const ilPct = ratio > 0 ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
          const ilUsd = ft05.position.sizeUsd * ilPct * 1.6;
          const invDelta = (pool.price - ft05.position.entryPrice) * ft05.position.units;
          const rebalanceFee = r2(ft05.position.sizeUsd * 0.0008); // 8 bps swap rebalance cost
          const realizedLeg = r2(invDelta + ilUsd + ft05.position.accruedLpFeesUsd - rebalanceFee);
          const oldEntry = ft05.position.entryPrice;
          ft05.realizedPnlUsd = r2(ft05.realizedPnlUsd + realizedLeg);
          ft05.unrealizedPnlUsd = 0;
          ft05.position.entryPrice = pool.price;
          ft05.position.markPrice = pool.price;
          ft05.position.units = Number(((METEORA_LP_SIZE_USD * 0.5) / pool.price).toFixed(6));
          ft05.position.stopPrice = r4(pool.price * 0.8);
          ft05.position.takeProfitPrice = r4(pool.price * 1.25);
          ft05.position.accruedLpFeesUsd = 0;
          ft05.position.unrealizedPnlUsd = 0;
          ft05.tradesCount += 1;
          if (realizedLeg > 0) ft05.winsCount += 1;
          ft05.signal = "LP_REBALANCED";
          ft05.sixGateOutcome = "RANGE_RECENTERED";
          newTrades.push(
            makeTradeRecord({
              ts: nowIso,
              candidateId: "FT-05",
              symbol: "SOL/USDC",
              action: "REBALANCE_LP",
              side: "LP",
              price: pool.price,
              execPrice: pool.price,
              sizeUsd: METEORA_LP_SIZE_USD,
              spreadBps: pool.feeBps,
              slippageBps: 8,
              feeUsd: rebalanceFee,
              pnlUsd: realizedLeg,
              guardAction: "DLMM_AUTO_REBALANCE",
              sixGateTrace: {
                analyst: `DRIFT=${(driftPct * 100).toFixed(1)}%`,
                risk: `RECENTER $${oldEntry} -> $${pool.price}`,
                executor: "PAPER_REBALANCE",
                logger: "APPENDED",
              },
              reason: `Meteora DLMM auto-rebalanced after ${(driftPct * 100).toFixed(1)}% SOL drift ($${oldEntry} -> $${pool.price}).`,
            })
          );
        } else {
          const ilPct = ratio > 0 ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
          const ilUsd = ft05.position.sizeUsd * ilPct * 1.6;
          const invDelta = (pool.price - ft05.position.entryPrice) * ft05.position.units;
          ft05.position.markPrice = pool.price;
          ft05.position.unrealizedPnlUsd = r2(invDelta + ilUsd + ft05.position.accruedLpFeesUsd);
          ft05.unrealizedPnlUsd = ft05.position.unrealizedPnlUsd;
          ft05.signal = arbActionable ? `LP+ARB_${netArbBps}bps` : "LP_ACCRUING";
          ft05.sixGateOutcome = "POSITION_OPEN";
        }
      }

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

  // Final portfolio aggregation & compute budget accounting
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
        btcPrice: safeQuotes.BTC?.price ?? 0,
        solPrice: safeQuotes.SOL?.price ?? 0,
      },
    ])
    .slice(-MAX_HISTORY_POINTS);

  const recentTrades = [...newTrades.slice().reverse(), ...prev.recentTrades].slice(0, MAX_RECENT_TRADES);

  // Compute budget & CPU measurement
  const tickCpuMs = r2(Math.max(0.01, nowPerfMs() - cpuStart));
  const prevBudget = prev.computeBudget ?? defaultComputeBudget(todayUtc);
  const sameDay = prevBudget.dailyDateUtc === todayUtc;
  const dailyWorkerCalls = (sameDay ? prevBudget.dailyWorkerCalls : 0) + 1;
  const dailyScheduledCalls =
    (sameDay ? prevBudget.dailyScheduledCalls : 0) + (triggerSource === "CF_CRON_2M" ? 1 : 0);
  const dailyUrgentCalls =
    (sameDay ? prevBudget.dailyUrgentCalls : 0) + (triggerSource === "BROWSER_URGENT" ? 1 : 0);
  const prevSamples = prevBudget.fastPathTicks + prevBudget.deepSyncTicks;
  const avgTickCpuMs = r2(
    prevSamples > 0
      ? (prevBudget.avgTickCpuMs * prevSamples + tickCpuMs) / (prevSamples + 1)
      : tickCpuMs
  );
  const computeBudget: ForwardComputeBudget = {
    cronSchedule: CF_CRON_SCHEDULE,
    plannedCronCallsPer24h: CF_PLANNED_CRON_CALLS_24H,
    cfDailyQuotaLimit: CF_DAILY_QUOTA_LIMIT,
    dailyDateUtc: todayUtc,
    dailyWorkerCalls,
    dailyScheduledCalls,
    dailyUrgentCalls,
    cfComputeUsagePct: r4((dailyWorkerCalls / CF_DAILY_QUOTA_LIMIT) * 100),
    kvWritesPerDay: 0,
    lastTickCpuMs: tickCpuMs,
    avgTickCpuMs,
    maxTickCpuMs: r2(Math.max(prevBudget.maxTickCpuMs, tickCpuMs)),
    fastPathTicks: prevBudget.fastPathTicks + (fetchMode === "FAST_O1" ? 1 : 0),
    deepSyncTicks: prevBudget.deepSyncTicks + (fetchMode === "DEEP_SYNC" ? 1 : 0),
    lastFetchMode: fetchMode,
    lastTriggerSource: triggerSource,
    actionLatencyMode: "2m CF Cron + <10s Browser Watchdog",
  };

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
    onlineIndicators,
    lastCandleSyncAt,
    computeBudget,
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

export { applyBrowserLiveMtm, detectUrgentActionTrigger } from "./mtm";
