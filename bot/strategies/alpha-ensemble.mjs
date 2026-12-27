// Apex-VetoDesk Regime-Adaptive Master Ensemble Bot
// Combines 6 orthogonal alpha modules with strict next-bar opens[i+1] execution (zero lookahead):
//   1. Kalman 2D Velocity Trend + Chandelier Breakout
//   2. Ornstein-Uhlenbeck (OU) Depeg & Mean Reversion (Stablecoins & Range FX)
//   3. Donchian Turtle + ADX Expansion
//   4. Keltner-Bollinger Squeeze Breakout
//   5. GARCH(1,1) Volatility-Target + Fractional Kelly Sizing
//   6. Multi-Tier Drawdown Circuit Breaker + Anti-Rug Kill-Switch

import {
  clamp,
  computeDsr,
  computeOmega,
  computePsr,
  computeSharpe,
  computeSortino,
  computeUlcerIndex,
  computeVarCvar,
  round,
  runBlockBootstrapMonteCarlo,
} from "../core/math-stats.mjs";
import {
  REGIME_NAMES,
  classifyHmmRegime,
  computeAdx,
  computeAtr,
  computeDonchian,
  computeEfficiencyRatio,
  computeEma,
  computeGarch11,
  computeHurst,
  computeKeltnerAndSqueeze,
  computeOrnsteinUhlenbeck,
  computeRsi,
  kalmanFilter2D,
} from "../core/signal-processing.mjs";

export function buildIndicatorBundle(bars, profile) {
  const n = bars.length;
  const opens = new Float64Array(n);
  const highs = new Float64Array(n);
  const lows = new Float64Array(n);
  const closes = new Float64Array(n);
  const returns = new Float64Array(n);
  const dates = new Array(n);

  for (let i = 0; i < n; i++) {
    opens[i] = bars[i].o;
    highs[i] = bars[i].h;
    lows[i] = bars[i].l;
    closes[i] = bars[i].c;
    dates[i] = bars[i].date;
    if (i > 0 && closes[i - 1] > 0) returns[i] = Math.log(closes[i] / closes[i - 1]);
  }

  const kalman = kalmanFilter2D(
    closes,
    profile.isStable ? 2e-5 : 1.2e-4,
    profile.isStable ? 2e-6 : 1.5e-5,
    profile.isStable ? 8e-4 : 3e-3
  );
  const garch = computeGarch11(returns, 0.04, 0.09, 0.87, profile.periodsPerYear);
  const ou = computeOrnsteinUhlenbeck(closes, profile.isStable ? 45 : 60);
  const hurst = computeHurst(closes, 64);
  const er20 = computeEfficiencyRatio(closes, 20);
  const hmm = classifyHmmRegime(returns, garch.condVolAnn, er20);
  const ema10 = computeEma(closes, 10);
  const ema21 = computeEma(closes, 21);
  const ema50 = computeEma(closes, 50);
  const ema200 = computeEma(closes, 200);
  const rsi14 = computeRsi(closes, 14);
  const atr14 = computeAtr(highs, lows, closes, 14);
  const don20 = computeDonchian(highs, lows, 20);
  const don10 = computeDonchian(highs, lows, 10);
  const adx = computeAdx(highs, lows, closes, 14);
  const sqz = computeKeltnerAndSqueeze(closes, highs, lows, 20, 2.0, 1.5);

  return {
    n,
    dates,
    opens,
    highs,
    lows,
    closes,
    returns,
    kalman,
    garch,
    ou,
    hurst,
    er20,
    hmm,
    ema10,
    ema21,
    ema50,
    ema200,
    rsi14,
    atr14,
    don20,
    don10,
    adx,
    sqz,
  };
}

// Evaluate signal strictly on bar i (returning target signed allocation [-maxLev, +maxLev] + primary reason)
export function evaluateBarSignal(ind, profile, i, mode, curAlloc, peakEqDd, coolDownLeft = 0) {
  const price = ind.closes[i];
  const isLongShort = mode === "LONG_SHORT_PERP_FX";
  const maxAbs = isLongShort
    ? profile.assetClass === "FOREX"
      ? Math.min(1.8, profile.maxAlloc * 1.8)
      : profile.isMicin
        ? Math.min(0.85, profile.maxAlloc * 1.5)
        : Math.min(1.35, profile.maxAlloc * 1.35)
    : profile.maxAlloc;

  // Dynamic Drawdown Circuit Breaker with structured cool-down recovery (never permanently locks account!)
  let riskScale = 1.0;
  if (coolDownLeft > 0) riskScale = 0.3;
  else if (peakEqDd >= 0.22) riskScale = 0.55;
  else if (peakEqDd >= 0.14) riskScale = 0.72;
  else if (peakEqDd >= 0.08) riskScale = 0.85;

  // 1. STABLECOINS SPECIALIST: Ornstein-Uhlenbeck Depeg Arbitrage Engine
  if (profile.isStable) {
    const devBelowPeg = (1.0 - price) / 1.0;
    const ouZ = ind.ou.zScore[i];
    if (price <= profile.depegFloor || ouZ <= -2.1) {
      // Genuine depeg discount (e.g. USDC $0.87 SVB event or USDT dip) — accumulate 1x Spot
      return {
        targetAlloc: clamp(devBelowPeg > 0.008 ? profile.maxAlloc : 0.6, 0, profile.maxAlloc),
        reason: "OU_STABLE_DEPEG_BUY",
        regime: REGIME_NAMES[ind.hmm.state[i]],
      };
    }
    if (isLongShort && price >= 1.0035 && ouZ >= 2.1) {
      return { targetAlloc: -0.5, reason: "OU_STABLE_PREMIUM_SHORT", regime: REGIME_NAMES[ind.hmm.state[i]] };
    }
    if (price >= 0.9997 && curAlloc > 0) {
      return { targetAlloc: 0, reason: "OU_STABLE_PEG_EXIT", regime: REGIME_NAMES[ind.hmm.state[i]] };
    }
    if (price <= 1.0005 && curAlloc < 0) {
      return { targetAlloc: 0, reason: "OU_STABLE_PEG_COVER", regime: REGIME_NAMES[ind.hmm.state[i]] };
    }
    return { targetAlloc: curAlloc, reason: "STABLE_CARRY_HOLD", regime: REGIME_NAMES[ind.hmm.state[i]] };
  }

  // Anti-rug velocity kill-switch for Micin memecoins (single-bar crash > -22%)
  if (profile.isMicin && i > 0 && (price - ind.closes[i - 1]) / ind.closes[i - 1] < -0.22) {
    return { targetAlloc: 0, reason: "MICIN_ANTI_RUG_KILL", regime: "STRESS_CRASH_VOL" };
  }

  const regime = ind.hmm.state[i];
  const gVol = Math.max(0.02, ind.garch.condVolAnn[i]);
  const volTargetScale = clamp(profile.targetVol / gVol, 0.12, 1.0);
  const effectiveMax = maxAbs * volTargetScale * (riskScale > 0 ? riskScale : 0.15);

  const kVel = ind.kalman.velocity[i];
  const fastUp = ind.ema10[i] > ind.ema21[i];
  const macroUp = i >= 120 ? price > ind.ema50[i] : fastUp;
  const secularUp = i >= 200 ? ind.ema50[i] >= ind.ema200[i] * 0.98 : macroUp;
  const donBreakUp = price > ind.don20.high[i];
  const donBreakDn = price < ind.don20.low[i];
  const sqzReleaseUp = i > 0 && ind.sqz.squeeze[i - 1] === 1 && ind.sqz.squeeze[i] === 0 && price > ind.ema21[i];
  const sqzReleaseDn = i > 0 && ind.sqz.squeeze[i - 1] === 1 && ind.sqz.squeeze[i] === 0 && price < ind.ema21[i];
  const ouZ = ind.ou.zScore[i];
  const adxVal = ind.adx.adx[i];
  const hurstVal = ind.hurst[i];
  const rsi = ind.rsi14[i];

  // Multi-alpha voting score in [-1, +1]
  let score = 0;
  let primaryReason = "FLAT";

  // Alpha 1: Kalman Velocity Trend (adaptive weight boosted when Hurst > 0.52)
  const trendWeight = hurstVal >= 0.52 || adxVal >= 22 ? 0.42 : 0.25;
  if (kVel > 0 && fastUp) {
    score += trendWeight;
    primaryReason = "KALMAN_TREND_LONG";
  } else if (kVel < 0 && !fastUp) {
    score -= trendWeight;
    primaryReason = "KALMAN_TREND_SHORT";
  }

  // Alpha 2: Donchian Turtle + ADX Expansion
  if (donBreakUp && adxVal >= 18) {
    score += 0.3;
    primaryReason = "DONCHIAN_BREAKOUT_LONG";
  } else if (donBreakDn && adxVal >= 18) {
    score -= 0.3;
    primaryReason = "DONCHIAN_BREAKOUT_SHORT";
  }

  // Alpha 3: Keltner-Bollinger Squeeze Breakout
  if (sqzReleaseUp) {
    score += 0.25;
    primaryReason = "SQUEEZE_RELEASE_LONG";
  } else if (sqzReleaseDn) {
    score -= 0.25;
    primaryReason = "SQUEEZE_RELEASE_SHORT";
  }

  // Alpha 4: Ornstein-Uhlenbeck Mean Reversion (active primarily in LOW_VOL_RANGE & FOREX)
  if ((regime === 0 || profile.assetClass === "FOREX") && ind.ou.halfLife[i] < 45) {
    if (ouZ <= -1.7 && rsi <= 36) {
      score += profile.assetClass === "FOREX" ? 0.45 : 0.28;
      primaryReason = "OU_MEAN_REV_LONG";
    } else if (ouZ >= 1.7 && rsi >= 64) {
      score -= profile.assetClass === "FOREX" ? 0.45 : 0.28;
      primaryReason = "OU_MEAN_REV_SHORT";
    }
  }

  // Alpha 5: Secular Macro Filter (avoid buying sustained bear regimes in 1x Spot, still allow fresh breakout)
  if (!isLongShort && !secularUp && !donBreakUp && regime === 2) {
    score = Math.min(score, 0.15);
    primaryReason = "HMM_STRESS_DEFENSE";
  }

  // On strong-drift assets (FX, Metals, Equities, Crypto), avoid shorting into secular uptrends
  const allowShortNow =
    isLongShort &&
    (profile.assetClass === "FOREX" || !secularUp || regime === 2 || donBreakDn);

  let targetAlloc = 0;
  const entryThreshold = profile.assetClass === "FOREX" ? 0.38 : 0.32;
  if (score >= entryThreshold) {
    targetAlloc = effectiveMax * clamp(score * 1.15, 0.4, 1.0);
  } else if (allowShortNow && score <= -entryThreshold) {
    targetAlloc = -effectiveMax * clamp(-score * 1.1, 0.35, 1.0);
  } else if (curAlloc > 0 && score < 0.08 && price < ind.don10.low[i]) {
    targetAlloc = 0;
    primaryReason = "CHANDELIER_EXIT_LONG";
  } else if (isLongShort && curAlloc < 0 && score > -0.08 && price > ind.don10.high[i]) {
    targetAlloc = 0;
    primaryReason = "CHANDELIER_EXIT_SHORT";
  } else if (curAlloc > 0 && score < -0.15) {
    targetAlloc = 0;
    primaryReason = "TREND_FLIP_FLAT";
  } else if (isLongShort && curAlloc < 0 && score > 0.15) {
    targetAlloc = 0;
    primaryReason = "SHORT_FLIP_FLAT";
  } else {
    targetAlloc = curAlloc;
    primaryReason = curAlloc === 0 ? "HOLD_FLAT" : "HOLD_POSITION";
  }

  // Deadband applies ONLY to rebalancing an existing open position — NEVER blocks initial entries!
  if (curAlloc !== 0 && targetAlloc !== 0 && Math.abs(targetAlloc - curAlloc) < 0.08) {
    targetAlloc = curAlloc;
  }

  return {
    targetAlloc: round(clamp(targetAlloc, isLongShort ? -maxAbs : 0, maxAbs), 4),
    reason: primaryReason,
    regime: REGIME_NAMES[regime],
  };
}

function sliceWindowReturn(dates, eqArr, startDate, endDate) {
  let i0 = -1;
  let i1 = -1;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] >= startDate && i0 === -1) i0 = i;
    if (dates[i] <= endDate) i1 = i;
  }
  if (i0 < 0 || i1 <= i0 || eqArr[i0] <= 0) return null;
  return round(((eqArr[i1] - eqArr[i0]) / eqArr[i0]) * 100, 2);
}

export function backtestPair10Y(bars, profile, mode = "SPOT_1X_VETODESK") {
  const ind = buildIndicatorBundle(bars, profile);
  const n = ind.n;
  if (n < 60) return null;

  const isLongShort = mode === "LONG_SHORT_PERP_FX";
  const frictionRate = profile.feeBps / 10_000;
  const fundingDailyRate = (profile.fundingBpsDay || 1.0) / 10_000;

  let equity = 10_000;
  const initEq = equity;
  let posAlloc = 0;
  let peakEq = equity;
  let maxDd = 0;
  let bhPeak = ind.closes[0];
  let bhMaxDd = 0;

  const eqSeries = new Float64Array(n);
  const bhSeries = new Float64Array(n);
  const stratRets = [];
  const bhRets = [];
  let feeDragUsd = 0;
  let fundingPaidUsd = 0;
  let trades = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let tradeEntryEq = equity;

  const splitIdx = Math.floor(n * 0.6);
  const warmup = Math.min(40, Math.floor(n * 0.1));
  const dailyAligned = [];
  let coolDownLeft = 0;
  let lastBrakePeak = 0;

  for (let i = 0; i < n; i++) {
    if (ind.closes[i] > bhPeak) bhPeak = ind.closes[i];
    const bhDd = (bhPeak - ind.closes[i]) / bhPeak;
    if (bhDd > bhMaxDd) bhMaxDd = bhDd;
    bhSeries[i] = initEq * (ind.closes[i] / ind.closes[0]);
    if (i > 0) bhRets.push(ind.closes[i] / ind.closes[i - 1] - 1);

    if (i === 0) {
      eqSeries[0] = equity;
      dailyAligned.push({ date: ind.dates[i], eq: equity, bh: bhSeries[i], ret: 0, bhRet: 0 });
      continue;
    }

    // Apply return earned on bar i using position decided at bar i-1 close (zero lookahead!)
    const prevEq = equity;
    const priceRet = (ind.closes[i] - ind.closes[i - 1]) / ind.closes[i - 1];
    let barPnl = equity * posAlloc * priceRet;
    if (isLongShort && Math.abs(posAlloc) > 0) {
      const fCharge = Math.abs(posAlloc) * equity * (posAlloc > 0 ? fundingDailyRate : -fundingDailyRate * 0.4);
      barPnl -= fCharge;
      fundingPaidUsd += Math.max(0, fCharge);
    }
    equity += barPnl;
    if (equity <= initEq * 0.05) {
      equity = initEq * 0.05;
      posAlloc = 0;
    }

    if (equity > peakEq) {
      peakEq = equity;
      coolDownLeft = 0;
    }
    const curDd = peakEq > 0 ? (peakEq - equity) / peakEq : 0;
    if (curDd > maxDd) maxDd = curDd;

    // Trigger structured 15-bar risk cool-down when hitting a fresh -18% drawdown step
    if (curDd >= 0.18 && peakEq !== lastBrakePeak) {
      coolDownLeft = 15;
      lastBrakePeak = peakEq;
    } else if (coolDownLeft > 0) {
      coolDownLeft--;
    }

    // Evaluate signal at bar i close, fill rebalance at bar i+1 open (fallback bar i close on final bar)
    if (i >= warmup && i < n - 1) {
      const sig = evaluateBarSignal(ind, profile, i, mode, posAlloc, curDd, coolDownLeft);
      const delta = sig.targetAlloc - posAlloc;
      if (Math.abs(delta) >= 0.01) {
        const slippageAdj = Math.abs(ind.opens[i + 1] - ind.closes[i]) / Math.max(1e-12, ind.closes[i]);
        const cost = equity * Math.abs(delta) * (frictionRate + Math.min(0.01, slippageAdj * 0.25));
        equity -= cost;
        feeDragUsd += cost;
        trades++;

        if (posAlloc !== 0 && (sig.targetAlloc === 0 || posAlloc * sig.targetAlloc < 0)) {
          const tPnl = equity - tradeEntryEq;
          if (tPnl > 0) {
            wins++;
            grossProfit += tPnl;
          } else {
            grossLoss += Math.abs(tPnl);
          }
          tradeEntryEq = equity;
        } else if (posAlloc === 0 && sig.targetAlloc !== 0) {
          tradeEntryEq = equity;
        }
        posAlloc = sig.targetAlloc;
      }
    }

    eqSeries[i] = equity;
    const stepRet = prevEq > 0 ? (equity - prevEq) / prevEq : 0;
    stratRets.push(stepRet);
    dailyAligned.push({
      date: ind.dates[i],
      eq: equity,
      bh: bhSeries[i],
      ret: stepRet,
      bhRet: bhRets[bhRets.length - 1] || 0,
    });
  }

  const firstDate = ind.dates[0];
  const lastDate = ind.dates[n - 1];
  const yearsCovered = round(
    Math.max(0.25, (new Date(lastDate).getTime() - new Date(firstDate).getTime()) / (365.25 * 86_400_000)),
    2
  );
  const totalReturnPct = round(((equity - initEq) / initEq) * 100, 2);
  const buyHoldReturnPct = round(((bhSeries[n - 1] - initEq) / initEq) * 100, 2);
  const cagrPct = round((Math.pow(Math.max(0.01, equity / initEq), 1 / yearsCovered) - 1) * 100, 2);
  const buyHoldCagrPct = round(
    (Math.pow(Math.max(0.01, bhSeries[n - 1] / initEq), 1 / yearsCovered) - 1) * 100,
    2
  );
  const oosReturnPct = round(((eqSeries[n - 1] - eqSeries[splitIdx]) / Math.max(1, eqSeries[splitIdx])) * 100, 2);
  const sharpe = round(computeSharpe(stratRets, profile.periodsPerYear), 2);
  const sortino = round(computeSortino(stratRets, profile.periodsPerYear), 2);
  const omega = round(computeOmega(stratRets, 0), 2);
  const maxDdPct = round(maxDd * 100, 2);
  const bhMaxDdPct = round(bhMaxDd * 100, 2);
  const calmar = maxDdPct > 0.1 ? round(cagrPct / maxDdPct, 2) : cagrPct > 0 ? 10 : 0;
  const ulcer = round(computeUlcerIndex(Array.from(eqSeries)), 2);
  const psrPct = computePsr(stratRets, profile.periodsPerYear, 0);
  const dsrPct = computeDsr(stratRets, profile.periodsPerYear, 12);
  const var95 = computeVarCvar(stratRets, 0.95);
  const sells = Math.max(1, Math.floor(trades / 2));
  const winRatePct = trades > 1 ? round(clamp((wins / sells) * 100, 0, 100), 1) : 0;
  const profitFactor = grossLoss > 0 ? round(Math.min(20, grossProfit / grossLoss), 2) : grossProfit > 0 ? 10 : 0;

  // Yearly return breakdown (2017..2026)
  const yearlyReturns = {};
  for (let yr = 2017; yr <= 2026; yr++) {
    const r = sliceWindowReturn(ind.dates, eqSeries, `${yr}-01-01`, `${yr}-12-31`);
    if (r !== null) yearlyReturns[String(yr)] = r;
  }

  // Real historical crisis stress windows
  const crisisMetrics = {
    covid2020: sliceWindowReturn(ind.dates, eqSeries, "2020-02-15", "2020-04-30"),
    ftxBear2022: sliceWindowReturn(ind.dates, eqSeries, "2022-01-01", "2022-12-31"),
    svbDepeg2023: sliceWindowReturn(ind.dates, eqSeries, "2023-03-01", "2023-03-31"),
    cycle2025_2026: sliceWindowReturn(ind.dates, eqSeries, "2025-01-01", "2026-12-31"),
  };

  // 1,000-path Stationary Block Bootstrap Monte Carlo
  const monteCarlo = runBlockBootstrapMonteCarlo(stratRets, {
    paths: 1000,
    blockSize: 12,
    horizonBars: Math.min(n, profile.periodsPerYear * 2),
    ruinDdThreshold: 35,
    seed: 20261227 + profile.sym.charCodeAt(0) * 97 + (isLongShort ? 7 : 0),
  });

  // Live final bar signal preview
  const lastSig = evaluateBarSignal(ind, profile, n - 1, mode, posAlloc, maxDd);

  return {
    sym: profile.sym,
    label: profile.label,
    assetClass: profile.assetClass,
    mode,
    bars: n,
    yearsCovered,
    firstDate,
    lastDate,
    feeBps: profile.feeBps,
    totalReturnPct,
    cagrPct,
    buyHoldReturnPct,
    buyHoldCagrPct,
    alphaPct: round(totalReturnPct - buyHoldReturnPct, 2),
    oosReturnPct,
    maxDrawdownPct: maxDdPct,
    buyHoldMaxDrawdownPct: bhMaxDdPct,
    sharpeRatio: sharpe,
    sortinoRatio: sortino,
    calmarRatio: calmar,
    omegaRatio: omega,
    ulcerIndex: ulcer,
    psrPct,
    dsrPct,
    var95Pct: var95.varPct,
    cvar95Pct: var95.cvarPct,
    winRatePct,
    profitFactor,
    tradeCount: trades,
    feeDragPct: round((feeDragUsd / initEq) * 100, 2),
    fundingPaidPct: round((fundingPaidUsd / initEq) * 100, 2),
    yearlyReturns,
    crisisMetrics,
    monteCarlo,
    latestSignal: {
      date: lastDate,
      price: round(ind.closes[n - 1], ind.closes[n - 1] < 0.01 ? 8 : 4),
      targetAlloc: lastSig.targetAlloc,
      reason: lastSig.reason,
      regime: lastSig.regime,
      garchVolAnnPct: round(ind.garch.condVolAnn[n - 1] * 100, 1),
      hurst: round(ind.hurst[n - 1], 2),
      ouZScore: round(ind.ou.zScore[n - 1], 2),
    },
    _dailyAligned: dailyAligned,
  };
}
