import crypto from "node:crypto";
import { OhlcvCandle, OhlcvDataset, StrategyAsset } from "./ohlcv";

export type StrategyFamily =
  | "APOLLO_SMART_GRID"
  | "APOLLO_DCA_MARTINGALE_CAPPED"
  | "APOLLO_TRAILING_TP_BREAKOUT"
  | "BOLLINGER_RSI_MEAN_REVERSION"
  | "DUAL_EMA_TREND_RIDER"
  | "VWAP_ZSCORE_OSCILLATOR"
  | "VOLATILITY_TARGET_REBALANCER"
  | "REGIME_HYBRID_APOLLO_PRO";

export const STRATEGY_FAMILIES: readonly StrategyFamily[] = [
  "APOLLO_SMART_GRID",
  "APOLLO_DCA_MARTINGALE_CAPPED",
  "APOLLO_TRAILING_TP_BREAKOUT",
  "BOLLINGER_RSI_MEAN_REVERSION",
  "DUAL_EMA_TREND_RIDER",
  "VWAP_ZSCORE_OSCILLATOR",
  "VOLATILITY_TARGET_REBALANCER",
  "REGIME_HYBRID_APOLLO_PRO",
] as const;

export interface StrategyFill {
  timestampIso: string;
  side: "BUY" | "SELL";
  priceUsd: number;
  qtySolEq: number;
  reason: string;
}

export interface StrategyResult {
  id: string;
  family: StrategyFamily;
  label: string;
  params: Record<string, number | string>;
  startingSol: number;
  endingSol: number;
  netReturnSol: number;
  netReturnPct: number;
  buyAndHoldPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  calmarRatio: number;
  profitFactor: number;
  winRatePct: number;
  tradeCount: number;
  feeDragSol: number;
  vetoDeskRiskCompliant: boolean;
  efficiencyScore: number;
  liveSignal: "LONG" | "HOLD_FLAT" | "REDUCE_PROFIT";
}

export interface EquityPoint {
  timestampIso: string;
  priceUsd: number;
  strategySol: number;
  buyHoldSol: number;
}

export interface WinnerDetail extends StrategyResult {
  equityCurve: EquityPoint[];
  recentFills: StrategyFill[];
}

export interface OptimizationReport {
  asset: StrategyAsset;
  capitalSol: number;
  feePerLegBps: number;
  slippagePerLegBps: number;
  totalFrictionBps: number;
  dataSource: OhlcvDataset["dataSource"];
  candleCount: number;
  windowStartIso: string;
  windowEndIso: string;
  startPriceUsd: number;
  endPriceUsd: number;
  buyAndHoldPct: number;
  totalStrategiesEvaluated: number;
  vetoDeskCompliantCount: number;
  computeTimeMs: number;
  benchmarkHash: string;
  generatedAt: string;
  winner: WinnerDetail;
  familyLeaders: StrategyResult[];
  top25: StrategyResult[];
}

const FEE_BPS = 10; // 0.10% exchange taker/maker blend
const SLIPPAGE_BPS = 5; // 0.05% modeled spot slippage
const FRICTION_RATE = (FEE_BPS + SLIPPAGE_BPS) / 10_000;

interface PrecomputedIndicators {
  closes: Float64Array;
  highs: Float64Array;
  lows: Float64Array;
  volumes: Float64Array;
  timestamps: Float64Array;
  emaCache: Map<number, Float64Array>;
  smaCache: Map<number, Float64Array>;
  stdCache: Map<number, Float64Array>;
  rsi14: Float64Array;
  atr14: Float64Array;
  vwap24: Float64Array;
  vwapStd24: Float64Array;
  vol24: Float64Array;
  donchianHigh: Map<number, Float64Array>;
  donchianLow: Map<number, Float64Array>;
}

function computeEma(closes: Float64Array, period: number): Float64Array {
  const out = new Float64Array(closes.length);
  const k = 2 / (period + 1);
  let ema = closes[0];
  out[0] = ema;
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeSmaAndStd(
  closes: Float64Array,
  period: number
): { sma: Float64Array; std: Float64Array } {
  const n = closes.length;
  const sma = new Float64Array(n);
  const std = new Float64Array(n);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = closes[i];
    sum += v;
    sumSq += v * v;
    if (i >= period) {
      const old = closes[i - period];
      sum -= old;
      sumSq -= old * old;
    }
    const count = Math.min(i + 1, period);
    const mean = sum / count;
    sma[i] = mean;
    const variance = Math.max(0, sumSq / count - mean * mean);
    std[i] = Math.sqrt(variance);
  }
  return { sma, std };
}

function computeRsi(closes: Float64Array, period = 14): Float64Array {
  const n = closes.length;
  const out = new Float64Array(n);
  out.fill(50);
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    if (i >= period) {
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      out[i] = 100 - 100 / (1 + rs);
    }
  }
  return out;
}

function computeAtr(
  highs: Float64Array,
  lows: Float64Array,
  closes: Float64Array,
  period = 14
): Float64Array {
  const n = closes.length;
  const out = new Float64Array(n);
  let atr = highs[0] - lows[0];
  out[0] = atr;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
    atr = (atr * (period - 1) + tr) / period;
    out[i] = atr;
  }
  return out;
}

function computeDonchian(
  highs: Float64Array,
  lows: Float64Array,
  period: number
): { high: Float64Array; low: Float64Array } {
  const n = highs.length;
  const dHigh = new Float64Array(n);
  const dLow = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period);
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = start; j < i; j++) {
      if (highs[j] > hi) hi = highs[j];
      if (lows[j] < lo) lo = lows[j];
    }
    dHigh[i] = i === 0 ? highs[0] : hi;
    dLow[i] = i === 0 ? lows[0] : lo;
  }
  return { high: dHigh, low: dLow };
}

function precomputeIndicators(candles: OhlcvCandle[]): PrecomputedIndicators {
  const n = candles.length;
  const closes = new Float64Array(n);
  const highs = new Float64Array(n);
  const lows = new Float64Array(n);
  const volumes = new Float64Array(n);
  const timestamps = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    closes[i] = candles[i].close;
    highs[i] = candles[i].high;
    lows[i] = candles[i].low;
    volumes[i] = Math.max(candles[i].volume, 1e-6);
    timestamps[i] = candles[i].timestampMs;
  }

  const emaCache = new Map<number, Float64Array>();
  for (const p of [5, 8, 9, 12, 16, 20, 21, 26, 34, 42, 50, 55, 72]) {
    emaCache.set(p, computeEma(closes, p));
  }

  const smaCache = new Map<number, Float64Array>();
  const stdCache = new Map<number, Float64Array>();
  for (const p of [14, 20, 24, 30, 48]) {
    const res = computeSmaAndStd(closes, p);
    smaCache.set(p, res.sma);
    stdCache.set(p, res.std);
  }

  const rsi14 = computeRsi(closes, 14);
  const atr14 = computeAtr(highs, lows, closes, 14);

  // Rolling 24h VWAP + std
  const vwap24 = new Float64Array(n);
  const vwapStd24 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 23);
    let pv = 0;
    let vv = 0;
    for (let j = start; j <= i; j++) {
      const typical = (highs[j] + lows[j] + closes[j]) / 3;
      pv += typical * volumes[j];
      vv += volumes[j];
    }
    const vwap = vv > 0 ? pv / vv : closes[i];
    vwap24[i] = vwap;
    let sq = 0;
    for (let j = start; j <= i; j++) {
      const d = closes[j] - vwap;
      sq += d * d;
    }
    vwapStd24[i] = Math.sqrt(sq / (i - start + 1));
  }

  // Rolling 24h realized return volatility (hourly std)
  const vol24 = new Float64Array(n);
  const rets = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    rets[i] = Math.log(closes[i] / closes[i - 1]);
  }
  for (let i = 0; i < n; i++) {
    const start = Math.max(1, i - 23);
    const count = Math.max(1, i - start + 1);
    let sum = 0;
    for (let j = start; j <= i; j++) sum += rets[j];
    const mean = sum / count;
    let sq = 0;
    for (let j = start; j <= i; j++) {
      const d = rets[j] - mean;
      sq += d * d;
    }
    vol24[i] = Math.sqrt(sq / count);
  }

  const donchianHigh = new Map<number, Float64Array>();
  const donchianLow = new Map<number, Float64Array>();
  for (const p of [10, 14, 18, 24, 32, 42]) {
    const d = computeDonchian(highs, lows, p);
    donchianHigh.set(p, d.high);
    donchianLow.set(p, d.low);
  }

  return {
    closes,
    highs,
    lows,
    volumes,
    timestamps,
    emaCache,
    smaCache,
    stdCache,
    rsi14,
    atr14,
    vwap24,
    vwapStd24,
    vol24,
    donchianHigh,
    donchianLow,
  };
}

interface SimOutcome {
  endingSol: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  profitFactor: number;
  winRatePct: number;
  tradeCount: number;
  feeDragSol: number;
  liveSignal: "LONG" | "HOLD_FLAT" | "REDUCE_PROFIT";
  equityCurve?: EquityPoint[];
  recentFills?: StrategyFill[];
}

function finalizeMetrics(params: {
  id: string;
  family: StrategyFamily;
  label: string;
  config: Record<string, number | string>;
  capitalSol: number;
  buyAndHoldPct: number;
  sim: SimOutcome;
}): StrategyResult {
  const { id, family, label, config, capitalSol, buyAndHoldPct, sim } = params;
  const endingSol = Math.max(0.01, sim.endingSol);
  const netReturnSol = Number((endingSol - capitalSol).toFixed(4));
  const netReturnPct = Number((((endingSol - capitalSol) / capitalSol) * 100).toFixed(2));
  const alphaPct = Number((netReturnPct - buyAndHoldPct).toFixed(2));
  const maxDrawdownPct = Number(sim.maxDrawdownPct.toFixed(2));
  const sharpeRatio = Number(Math.max(-5, Math.min(12, sim.sharpeRatio)).toFixed(2));
  const calmarRatio = Number(
    (maxDrawdownPct > 0.25 ? netReturnPct / maxDrawdownPct : netReturnPct > 0 ? 10 : 0).toFixed(2)
  );
  const profitFactor = Number(Math.min(15, sim.profitFactor).toFixed(2));
  const winRatePct = Number(sim.winRatePct.toFixed(1));
  const feeDragSol = Number(sim.feeDragSol.toFixed(4));

  // VetoDesk conservative risk gate compliance: <= 12% max DD and at least 2 closed trades
  const vetoDeskRiskCompliant = maxDrawdownPct <= 12.0 && sim.tradeCount >= 2;

  // Multi-objective efficiency score prioritizing risk-adjusted return (Sharpe, Calmar, Alpha, low DD, low fee drag)
  const activityBonus = sim.tradeCount >= 4 && sim.tradeCount <= 80 ? 8 : sim.tradeCount >= 2 ? 3 : -15;
  const ddPenalty = Math.max(0, maxDrawdownPct - 6) * 2.1;
  const feePenalty = (feeDragSol / capitalSol) * 120;
  const complianceBonus = vetoDeskRiskCompliant ? 12 : -10;
  const efficiencyScore = Number(
    (
      netReturnPct * 2.2 +
      sharpeRatio * 14 +
      calmarRatio * 2.8 +
      alphaPct * 1.1 +
      Math.min(profitFactor, 5) * 4 +
      activityBonus +
      complianceBonus -
      ddPenalty -
      feePenalty
    ).toFixed(2)
  );

  return {
    id,
    family,
    label,
    params: config,
    startingSol: capitalSol,
    endingSol: Number(endingSol.toFixed(4)),
    netReturnSol,
    netReturnPct,
    buyAndHoldPct: Number(buyAndHoldPct.toFixed(2)),
    alphaPct,
    maxDrawdownPct,
    sharpeRatio,
    calmarRatio,
    profitFactor,
    winRatePct,
    tradeCount: sim.tradeCount,
    feeDragSol,
    vetoDeskRiskCompliant,
    efficiencyScore,
    liveSignal: sim.liveSignal,
  };
}

/**
 * Core deterministic 1x spot simulator denominated in USD equity and converted back to SOL terms
 * so holding 100% quote (USDC) earns 0% USD return (outperforms SOL in drawdowns) while holding
 * SOL matches spot upside/downside cleanly.
 */
function simulateTargetWeightSeries(params: {
  ind: PrecomputedIndicators;
  capitalSol: number;
  getTargetWeight: (i: number, state: { avgEntry: number; peakPrice: number; posWeight: number; barsInPos: number }) => {
    weight: number;
    reason?: string;
  };
  recordCurve: boolean;
  rebalanceThreshold?: number;
}): SimOutcome {
  const { ind, capitalSol, getTargetWeight, recordCurve } = params;
  const threshold = params.rebalanceThreshold ?? 0.04;
  const n = ind.closes.length;
  const startPrice = ind.closes[0];
  let cashUsd = capitalSol * startPrice; // start in liquid capital equivalent of 1000 SOL
  let solUnits = 0;
  let peakEquityUsd = cashUsd;
  let maxDd = 0;
  let feeDragUsd = 0;
  let avgEntry = 0;
  let peakPrice = 0;
  let barsInPos = 0;

  let prevEquityUsd = cashUsd;
  let sumRet = 0;
  let sumRetSq = 0;
  let retCount = 0;

  let tradeCount = 0;
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let lastSignal: SimOutcome["liveSignal"] = "HOLD_FLAT";

  const equityCurve: EquityPoint[] | undefined = recordCurve ? [] : undefined;
  const recentFills: StrategyFill[] | undefined = recordCurve ? [] : undefined;

  for (let i = 0; i < n; i++) {
    const price = ind.closes[i];
    const eqBefore = cashUsd + solUnits * price;
    const posWeight = eqBefore > 0 ? (solUnits * price) / eqBefore : 0;

    if (solUnits > 0) {
      barsInPos += 1;
      if (price > peakPrice) peakPrice = price;
    } else {
      barsInPos = 0;
      peakPrice = 0;
    }

    const decision = getTargetWeight(i, { avgEntry, peakPrice, posWeight, barsInPos });
    const targetWeight = Math.max(0, Math.min(1, decision.weight));
    const deltaWeight = targetWeight - posWeight;

    if (Math.abs(deltaWeight) >= threshold) {
      const targetNotional = eqBefore * targetWeight;
      const currentNotional = solUnits * price;
      const diffUsd = targetNotional - currentNotional;

      if (diffUsd > 0) {
        const spend = Math.min(cashUsd, diffUsd);
        if (spend > eqBefore * 0.01) {
          const fee = spend * FRICTION_RATE;
          const unitsBought = (spend - fee) / price;
          const prevUnits = solUnits;
          solUnits += unitsBought;
          cashUsd -= spend;
          feeDragUsd += fee;
          avgEntry =
            prevUnits + unitsBought > 0
              ? (avgEntry * prevUnits + price * unitsBought) / (prevUnits + unitsBought)
              : price;
          if (prevUnits === 0) peakPrice = price;
          tradeCount += 1;
          lastSignal = "LONG";
          if (recentFills && recentFills.length < 24) {
            recentFills.push({
              timestampIso: new Date(ind.timestamps[i]).toISOString(),
              side: "BUY",
              priceUsd: Number(price.toFixed(4)),
              qtySolEq: Number(unitsBought.toFixed(2)),
              reason: decision.reason ?? "ENTRY",
            });
          }
        }
      } else {
        const sellUsd = Math.min(solUnits * price, -diffUsd);
        const unitsSold = sellUsd / price;
        if (unitsSold > 0 && sellUsd > eqBefore * 0.01) {
          const fee = sellUsd * FRICTION_RATE;
          const proceeds = sellUsd - fee;
          const pnlUsd = (price - avgEntry) * unitsSold - fee;
          if (pnlUsd >= 0) {
            wins += 1;
            grossWin += pnlUsd;
          } else {
            grossLoss += Math.abs(pnlUsd);
          }
          solUnits = Math.max(0, solUnits - unitsSold);
          cashUsd += proceeds;
          feeDragUsd += fee;
          if (solUnits * price < eqBefore * 0.01) {
            cashUsd += solUnits * price;
            solUnits = 0;
            avgEntry = 0;
            peakPrice = 0;
          }
          tradeCount += 1;
          lastSignal = solUnits > 0 ? "REDUCE_PROFIT" : "HOLD_FLAT";
          if (recentFills && recentFills.length < 24) {
            recentFills.push({
              timestampIso: new Date(ind.timestamps[i]).toISOString(),
              side: "SELL",
              priceUsd: Number(price.toFixed(4)),
              qtySolEq: Number(unitsSold.toFixed(2)),
              reason: decision.reason ?? "EXIT",
            });
          }
        }
      }
    }

    const eqAfter = cashUsd + solUnits * price;
    if (eqAfter > peakEquityUsd) peakEquityUsd = eqAfter;
    const dd = peakEquityUsd > 0 ? ((peakEquityUsd - eqAfter) / peakEquityUsd) * 100 : 0;
    if (dd > maxDd) maxDd = dd;

    if (i > 0 && prevEquityUsd > 0) {
      const r = (eqAfter - prevEquityUsd) / prevEquityUsd;
      sumRet += r;
      sumRetSq += r * r;
      retCount += 1;
    }
    prevEquityUsd = eqAfter;

    if (equityCurve) {
      // Denominate equity in SOL terms relative to starting spot price so 1,000 SOL base is apples-to-apples
      equityCurve.push({
        timestampIso: new Date(ind.timestamps[i]).toISOString(),
        priceUsd: Number(price.toFixed(4)),
        strategySol: Number((eqAfter / startPrice).toFixed(3)),
        buyHoldSol: Number(((capitalSol * price) / startPrice).toFixed(3)),
      });
    }
  }

  const finalEqUsd = cashUsd + solUnits * ind.closes[n - 1];
  const endingSol = finalEqUsd / startPrice;
  const meanRet = retCount > 0 ? sumRet / retCount : 0;
  const varRet = retCount > 1 ? Math.max(0, sumRetSq / retCount - meanRet * meanRet) : 0;
  const stdRet = Math.sqrt(varRet);
  const sharpeRatio = stdRet > 1e-9 ? (meanRet / stdRet) * Math.sqrt(8760) : 0;
  const profitFactor = grossLoss > 1e-6 ? grossWin / grossLoss : grossWin > 0 ? 10 : 1;
  const sells = wins + (grossLoss > 0 ? Math.max(1, Math.round(tradeCount / 2) - wins) : 0);
  const winRatePct = sells > 0 ? (wins / Math.max(1, Math.round(tradeCount / 2))) * 100 : 0;

  return {
    endingSol,
    maxDrawdownPct: maxDd,
    sharpeRatio,
    profitFactor,
    winRatePct: Math.min(100, Math.max(0, winRatePct)),
    tradeCount,
    feeDragSol: feeDragUsd / startPrice,
    liveSignal: lastSignal,
    equityCurve,
    recentFills,
  };
}

interface CandidateSpec {
  id: string;
  family: StrategyFamily;
  label: string;
  params: Record<string, number | string>;
  getTargetWeight: (
    ind: PrecomputedIndicators,
    i: number,
    state: { avgEntry: number; peakPrice: number; posWeight: number; barsInPos: number }
  ) => { weight: number; reason?: string };
  rebalanceThreshold?: number;
}

function buildStrategyCatalog(): CandidateSpec[] {
  const catalog: CandidateSpec[] = [];

  // 1. APOLLO_SMART_GRID (180 variants: 5 x 6 x 3 x 2)
  let seq = 1;
  for (const lookback of [14, 20, 24, 30, 48]) {
    for (const bandPct of [3, 4.5, 6, 8, 10, 12]) {
      for (const grids of [4, 6, 10]) {
        for (const maxAlloc of [0.65, 0.95]) {
          const id = `SG-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "APOLLO_SMART_GRID",
            label: `Apollo Grid ${grids}L (${lookback}h +/-${bandPct}%)`,
            params: { lookbackH: lookback, bandPct, gridLevels: grids, maxAlloc },
            rebalanceThreshold: Math.max(0.06, maxAlloc / (grids * 1.4)),
            getTargetWeight: (ind, i) => {
              const center = ind.smaCache.get(lookback)![i];
              const p = ind.closes[i];
              const lo = center * (1 - bandPct / 100);
              const hi = center * (1 + bandPct / 100);
              const posInBand = (hi - p) / Math.max(1e-6, hi - lo);
              const quantized = Math.round(Math.max(0, Math.min(1, posInBand)) * grids) / grids;
              return { weight: quantized * maxAlloc, reason: `GRID_L${Math.round(quantized * grids)}` };
            },
          });
        }
      }
    }
  }

  // 2. APOLLO_DCA_MARTINGALE_CAPPED (180 variants: 5 x 3 x 3 x 2 x 2)
  seq = 1;
  for (const stepDropPct of [1.5, 2.5, 3.5, 5.0, 6.5]) {
    for (const maxOrders of [2, 3, 4]) {
      for (const tpPct of [1.8, 3.0, 4.5]) {
        for (const mult of [1.25, 1.5]) {
          for (const stopPct of [6.0, 9.5]) {
            const id = `DM-${String(seq++).padStart(3, "0")}`;
            const baseOrder = 1 / (maxOrders * mult);
            catalog.push({
              id,
              family: "APOLLO_DCA_MARTINGALE_CAPPED",
              label: `Apollo DCA ${maxOrders}SO (${stepDropPct}% step, ${tpPct}% TP)`,
              params: { stepDropPct, maxSafetyOrders: maxOrders, tpPct, multiplier: mult, hardStopPct: stopPct },
              rebalanceThreshold: 0.08,
              getTargetWeight: (ind, i, st) => {
                const p = ind.closes[i];
                const rsi = ind.rsi14[i];
                if (st.posWeight < 0.02) {
                  if (rsi < 44) return { weight: Math.min(0.45, baseOrder), reason: "DCA_BASE_BUY" };
                  return { weight: 0 };
                }
                const gainPct = st.avgEntry > 0 ? ((p - st.avgEntry) / st.avgEntry) * 100 : 0;
                const dropFromPeak = st.peakPrice > 0 ? ((st.peakPrice - p) / st.peakPrice) * 100 : 0;
                if (gainPct <= -stopPct) return { weight: 0, reason: "DCA_HARD_STOP" };
                if (gainPct >= tpPct && dropFromPeak >= 0.8) return { weight: 0, reason: "DCA_TRAILING_TP" };
                if (gainPct <= -stepDropPct && st.posWeight < 0.92) {
                  const nextWeight = Math.min(0.95, st.posWeight + baseOrder * mult);
                  return { weight: nextWeight, reason: "DCA_SAFETY_ADD" };
                }
                return { weight: st.posWeight };
              },
            });
          }
        }
      }
    }
  }

  // 3. APOLLO_TRAILING_TP_BREAKOUT (144 variants: 6 x 4 x 3 x 2)
  seq = 1;
  for (const donch of [10, 14, 18, 24, 32, 42]) {
    for (const trailCallbackPct of [1.2, 2.0, 3.0, 4.2]) {
      for (const tpActPct of [2.0, 3.5, 5.5]) {
        for (const maxAlloc of [0.7, 1.0]) {
          const id = `TB-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "APOLLO_TRAILING_TP_BREAKOUT",
            label: `Trailing Breakout D${donch} (${tpActPct}%/${trailCallbackPct}%)`,
            params: { donchianH: donch, tpActivatePct: tpActPct, trailCallbackPct, maxAlloc },
            rebalanceThreshold: 0.15,
            getTargetWeight: (ind, i, st) => {
              const p = ind.closes[i];
              const hi = ind.donchianHigh.get(donch)![i];
              const lo = ind.donchianLow.get(donch)![i];
              if (st.posWeight < 0.05) {
                if (p >= hi && i >= donch) return { weight: maxAlloc, reason: "DONCHIAN_BREAKOUT" };
                return { weight: 0 };
              }
              const gainPct = st.avgEntry > 0 ? ((p - st.avgEntry) / st.avgEntry) * 100 : 0;
              const peakGainPct = st.avgEntry > 0 ? ((st.peakPrice - st.avgEntry) / st.avgEntry) * 100 : 0;
              const ddFromPeak = st.peakPrice > 0 ? ((st.peakPrice - p) / st.peakPrice) * 100 : 0;
              if (peakGainPct >= tpActPct && ddFromPeak >= trailCallbackPct) {
                return { weight: 0, reason: "TRAILING_TP_HIT" };
              }
              if (p <= lo || gainPct <= -trailCallbackPct * 2.1) {
                return { weight: 0, reason: "STOP_BREAKDOWN" };
              }
              return { weight: st.posWeight };
            },
          });
        }
      }
    }
  }

  // 4. BOLLINGER_RSI_MEAN_REVERSION (160 variants: 4 x 4 x 5 x 2)
  seq = 1;
  for (const period of [14, 20, 24, 30]) {
    for (const kStd of [1.4, 1.8, 2.2, 2.6]) {
      for (const rsiBuy of [28, 33, 38, 42, 46]) {
        for (const maxAlloc of [0.6, 0.95]) {
          const id = `BR-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "BOLLINGER_RSI_MEAN_REVERSION",
            label: `BB(${period},${kStd})+RSI<${rsiBuy}`,
            params: { bbPeriod: period, bbStd: kStd, rsiBuy, maxAlloc },
            rebalanceThreshold: 0.15,
            getTargetWeight: (ind, i, st) => {
              const p = ind.closes[i];
              const mid = ind.smaCache.get(period)![i];
              const sd = ind.stdCache.get(period)![i];
              const rsi = ind.rsi14[i];
              const lower = mid - kStd * sd;
              const upper = mid + kStd * sd * 0.85;
              if (st.posWeight < 0.05 && p <= lower && rsi <= rsiBuy) {
                return { weight: maxAlloc, reason: "BB_RSI_OVERSOLD" };
              }
              if (st.posWeight > 0.05 && (p >= upper || rsi >= 68)) {
                return { weight: 0, reason: "BB_MEAN_EXIT" };
              }
              return { weight: st.posWeight };
            },
          });
        }
      }
    }
  }

  // 5. DUAL_EMA_TREND_RIDER (150 variants: 5 x 5 x 3 x 2)
  seq = 1;
  for (const fast of [5, 8, 9, 12, 16]) {
    for (const slow of [21, 26, 34, 42, 55]) {
      if (fast >= slow) continue;
      for (const atrStopMult of [1.6, 2.4, 3.2]) {
        for (const alloc of [0.65, 1.0]) {
          const id = `EM-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "DUAL_EMA_TREND_RIDER",
            label: `EMA ${fast}/${slow} (ATR ${atrStopMult}x)`,
            params: { fastEma: fast, slowEma: slow, atrStopMult, maxAlloc: alloc },
            rebalanceThreshold: 0.15,
            getTargetWeight: (ind, i, st) => {
              const f = ind.emaCache.get(fast)![i];
              const s = ind.emaCache.get(slow)![i];
              const p = ind.closes[i];
              const atr = ind.atr14[i];
              if (st.posWeight < 0.05 && f > s * 1.001) {
                return { weight: alloc, reason: "EMA_BULL_CROSS" };
              }
              if (st.posWeight > 0.05) {
                if (f < s * 0.999 || p < st.peakPrice - atr * atrStopMult) {
                  return { weight: 0, reason: "EMA_TREND_EXIT" };
                }
              }
              return { weight: st.posWeight };
            },
          });
        }
      }
    }
  }

  // 6. VWAP_ZSCORE_OSCILLATOR (135 variants: 5 x 3 x 3 x 3)
  seq = 1;
  for (const zBuy of [-0.9, -1.2, -1.5, -1.8, -2.2]) {
    for (const zSell of [0.4, 0.9, 1.4]) {
      for (const stopPct of [3.5, 5.5, 8.0]) {
        for (const alloc of [0.55, 0.75, 0.95]) {
          const id = `VZ-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "VWAP_ZSCORE_OSCILLATOR",
            label: `VWAP Z(${zBuy}/${zSell}) Stop ${stopPct}%`,
            params: { zBuy, zSell, stopPct, maxAlloc: alloc },
            rebalanceThreshold: 0.15,
            getTargetWeight: (ind, i, st) => {
              const p = ind.closes[i];
              const sd = Math.max(1e-6, ind.vwapStd24[i]);
              const z = (p - ind.vwap24[i]) / sd;
              if (st.posWeight < 0.05 && z <= zBuy) {
                return { weight: alloc, reason: "VWAP_DISCOUNT" };
              }
              if (st.posWeight > 0.05) {
                const gainPct = st.avgEntry > 0 ? ((p - st.avgEntry) / st.avgEntry) * 100 : 0;
                if (z >= zSell || gainPct <= -stopPct) {
                  return { weight: 0, reason: z >= zSell ? "VWAP_REVERT" : "VWAP_STOP" };
                }
              }
              return { weight: st.posWeight };
            },
          });
        }
      }
    }
  }

  // 7. VOLATILITY_TARGET_REBALANCER (120 variants: 5 x 4 x 3 x 2)
  seq = 1;
  for (const targetVolPct of [1.0, 1.6, 2.2, 3.0, 4.0]) {
    for (const trendEma of [20, 34, 50, 72]) {
      for (const rebalStep of [0.08, 0.14, 0.22]) {
        for (const floorWeight of [0.0, 0.15]) {
          const id = `VT-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "VOLATILITY_TARGET_REBALANCER",
            label: `VolTarget ${targetVolPct}% EMA${trendEma}`,
            params: { targetVolPct, trendEma, rebalanceStep: rebalStep, floorWeight },
            rebalanceThreshold: rebalStep,
            getTargetWeight: (ind, i) => {
              const volPct = Math.max(0.25, ind.vol24[i] * 100);
              const rawWeight = Math.min(1, targetVolPct / volPct);
              const bull = ind.closes[i] >= ind.emaCache.get(trendEma)![i];
              return {
                weight: bull ? rawWeight : floorWeight,
                reason: bull ? "VOL_TARGET_RISK_ON" : "VOL_TARGET_DEFENSIVE",
              };
            },
          });
        }
      }
    }
  }

  // 8. REGIME_HYBRID_APOLLO_PRO (150 variants: 5 x 5 x 3 x 2)
  seq = 1;
  for (const fast of [8, 12, 16, 20, 26]) {
    for (const gridBandPct of [3.5, 5, 6.5, 8, 10]) {
      for (const trailPct of [1.5, 2.5, 3.8]) {
        for (const riskCap of [0.65, 0.95]) {
          const id = `RH-${String(seq++).padStart(3, "0")}`;
          catalog.push({
            id,
            family: "REGIME_HYBRID_APOLLO_PRO",
            label: `Apollo Hybrid E${fast}/G${gridBandPct}%/T${trailPct}%`,
            params: { trendEma: fast, gridBandPct, trailStopPct: trailPct, riskCap },
            rebalanceThreshold: 0.1,
            getTargetWeight: (ind, i, st) => {
              const p = ind.closes[i];
              const emaFast = ind.emaCache.get(fast)![i];
              const emaSlow = ind.emaCache.get(50)![i];
              const spreadTrend = (emaFast - emaSlow) / Math.max(1e-6, emaSlow);
              const ddFromPeak = st.peakPrice > 0 ? ((st.peakPrice - p) / st.peakPrice) * 100 : 0;

              // Trailing stop circuit breaker
              if (st.posWeight > 0.05 && ddFromPeak >= trailPct * 1.4) {
                return { weight: 0, reason: "HYBRID_TRAIL_STOP" };
              }
              // Trending up regime -> ride spot momentum
              if (spreadTrend > 0.008 && p >= emaFast) {
                return { weight: riskCap, reason: "HYBRID_TREND_LONG" };
              }
              // Trending down regime -> defensive flat
              if (spreadTrend < -0.008 && p < emaSlow) {
                return { weight: 0, reason: "HYBRID_BEAR_FLAT" };
              }
              // Sideways regime -> Apollo smart grid mean reversion
              const mid = ind.smaCache.get(24)![i];
              const lo = mid * (1 - gridBandPct / 100);
              const hi = mid * (1 + gridBandPct / 100);
              const gridRatio = Math.max(0, Math.min(1, (hi - p) / Math.max(1e-6, hi - lo)));
              return { weight: gridRatio * riskCap * 0.85, reason: "HYBRID_RANGE_GRID" };
            },
          });
        }
      }
    }
  }

  return catalog;
}

export function runStrategyOptimization(
  dataset: OhlcvDataset,
  capitalSol = 1000
): OptimizationReport {
  const t0 = Date.now();
  const safeCapital = Number.isFinite(capitalSol) && capitalSol > 0 ? capitalSol : 1000;
  const ind = precomputeIndicators(dataset.candles);
  const catalog = buildStrategyCatalog();
  const n = dataset.candles.length;
  const startPrice = ind.closes[0];
  const endPrice = ind.closes[n - 1];
  const buyAndHoldPct = ((endPrice - startPrice) / startPrice) * 100;

  const evaluated: Array<{ spec: CandidateSpec; result: StrategyResult }> = [];
  for (const spec of catalog) {
    const sim = simulateTargetWeightSeries({
      ind,
      capitalSol: safeCapital,
      getTargetWeight: (i, st) => spec.getTargetWeight(ind, i, st),
      recordCurve: false,
      rebalanceThreshold: spec.rebalanceThreshold,
    });
    const result = finalizeMetrics({
      id: spec.id,
      family: spec.family,
      label: spec.label,
      config: spec.params,
      capitalSol: safeCapital,
      buyAndHoldPct,
      sim,
    });
    evaluated.push({ spec, result });
  }

  evaluated.sort((a, b) => b.result.efficiencyScore - a.result.efficiencyScore);

  const winnerEntry = evaluated[0];
  const winnerSim = simulateTargetWeightSeries({
    ind,
    capitalSol: safeCapital,
    getTargetWeight: (i, st) => winnerEntry.spec.getTargetWeight(ind, i, st),
    recordCurve: true,
    rebalanceThreshold: winnerEntry.spec.rebalanceThreshold,
  });

  // Downsample equity curve to max 120 points for crisp SVG rendering & light payload
  const rawCurve = winnerSim.equityCurve ?? [];
  const stride = Math.max(1, Math.floor(rawCurve.length / 120));
  const equityCurve = rawCurve.filter((_, idx) => idx % stride === 0 || idx === rawCurve.length - 1);

  const winner: WinnerDetail = {
    ...winnerEntry.result,
    equityCurve,
    recentFills: (winnerSim.recentFills ?? []).slice(-12),
  };

  const familyLeaders: StrategyResult[] = STRATEGY_FAMILIES.map((family) => {
    const best = evaluated.find((e) => e.result.family === family);
    return best ? best.result : evaluated[0].result;
  }).sort((a, b) => b.efficiencyScore - a.efficiencyScore);

  const top25 = evaluated.slice(0, 25).map((e) => e.result);
  const vetoDeskCompliantCount = evaluated.filter((e) => e.result.vetoDeskRiskCompliant).length;

  const benchmarkHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        asset: dataset.asset,
        capitalSol: safeCapital,
        dataSource: dataset.dataSource,
        windowStartIso: dataset.windowStartIso,
        windowEndIso: dataset.windowEndIso,
        totalStrategiesEvaluated: evaluated.length,
        winnerId: winner.id,
        winnerFamily: winner.family,
        winnerEndingSol: winner.endingSol,
        winnerNetReturnPct: winner.netReturnPct,
        winnerSharpe: winner.sharpeRatio,
        winnerMaxDd: winner.maxDrawdownPct,
      })
    )
    .digest("hex");

  return {
    asset: dataset.asset,
    capitalSol: safeCapital,
    feePerLegBps: FEE_BPS,
    slippagePerLegBps: SLIPPAGE_BPS,
    totalFrictionBps: FEE_BPS + SLIPPAGE_BPS,
    dataSource: dataset.dataSource,
    candleCount: n,
    windowStartIso: dataset.windowStartIso,
    windowEndIso: dataset.windowEndIso,
    startPriceUsd: Number(startPrice.toFixed(4)),
    endPriceUsd: Number(endPrice.toFixed(4)),
    buyAndHoldPct: Number(buyAndHoldPct.toFixed(2)),
    totalStrategiesEvaluated: evaluated.length,
    vetoDeskCompliantCount,
    computeTimeMs: Date.now() - t0,
    benchmarkHash,
    generatedAt: new Date().toISOString(),
    winner,
    familyLeaders,
    top25,
  };
}
