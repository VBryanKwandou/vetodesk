// Quantitative signal processing library: Kalman 2D filter, GARCH(1,1), Ornstein-Uhlenbeck,
// Hurst Exponent (R/S), 3-State Hidden Markov Regime Classifier, and full technical indicator bank.

import { clamp } from "./math-stats.mjs";

export function computeEma(values, period) {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const k = 2 / (period + 1);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeSmaStd(values, period) {
  const n = values.length;
  const sma = new Float64Array(n);
  const std = new Float64Array(n);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    sumSq += v * v;
    if (i >= period) {
      const old = values[i - period];
      sum -= old;
      sumSq -= old * old;
    }
    const cnt = Math.min(i + 1, period);
    const m = sum / cnt;
    sma[i] = m;
    std[i] = Math.sqrt(Math.max(0, sumSq / cnt - m * m));
  }
  return { sma, std };
}

export function computeRsi(closes, period = 14) {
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
      out[i] = avgLoss <= 1e-12 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

export function computeAtr(highs, lows, closes, period = 14) {
  const n = closes.length;
  const out = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? closes[i - 1] : closes[0];
    const tr = Math.max(highs[i] - lows[i], Math.abs(highs[i] - prev), Math.abs(lows[i] - prev));
    if (i < period) {
      sum += tr;
      out[i] = sum / (i + 1);
    } else {
      out[i] = (out[i - 1] * (period - 1) + tr) / period;
    }
  }
  return out;
}

export function computeDonchian(highs, lows, period) {
  const n = highs.length;
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period);
    const end = i > 0 ? i - 1 : 0;
    let mx = -Infinity;
    let mn = Infinity;
    for (let j = start; j <= end; j++) {
      if (highs[j] > mx) mx = highs[j];
      if (lows[j] < mn) mn = lows[j];
    }
    high[i] = mx;
    low[i] = mn;
  }
  return { high, low };
}

export function computeAdx(highs, lows, closes, period = 14) {
  const n = closes.length;
  const adx = new Float64Array(n);
  const plusDi = new Float64Array(n);
  const minusDi = new Float64Array(n);
  if (n < period + 2) return { adx, plusDi, minusDi };

  let trSmooth = 0;
  let dmPlusSmooth = 0;
  let dmMinusSmooth = 0;
  let adxVal = 0;

  for (let i = 1; i < n; i++) {
    const upMove = highs[i] - highs[i - 1];
    const dnMove = lows[i - 1] - lows[i];
    const dmPlus = upMove > dnMove && upMove > 0 ? upMove : 0;
    const dmMinus = dnMove > upMove && dnMove > 0 ? dnMove : 0;
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );

    if (i <= period) {
      trSmooth += tr;
      dmPlusSmooth += dmPlus;
      dmMinusSmooth += dmMinus;
    } else {
      trSmooth = trSmooth - trSmooth / period + tr;
      dmPlusSmooth = dmPlusSmooth - dmPlusSmooth / period + dmPlus;
      dmMinusSmooth = dmMinusSmooth - dmMinusSmooth / period + dmMinus;
    }

    const pDi = trSmooth > 1e-12 ? (100 * dmPlusSmooth) / trSmooth : 0;
    const mDi = trSmooth > 1e-12 ? (100 * dmMinusSmooth) / trSmooth : 0;
    plusDi[i] = pDi;
    minusDi[i] = mDi;
    const dx = pDi + mDi > 1e-12 ? (100 * Math.abs(pDi - mDi)) / (pDi + mDi) : 0;

    if (i <= period * 2) {
      adxVal += dx / period;
      if (i === period * 2) adx[i] = adxVal;
    } else {
      adxVal = (adxVal * (period - 1) + dx) / period;
      adx[i] = adxVal;
    }
  }
  return { adx, plusDi, minusDi };
}

export function computeKeltnerAndSqueeze(closes, highs, lows, period = 20, bbMult = 2.0, kcMult = 1.5) {
  const n = closes.length;
  const { sma, std } = computeSmaStd(closes, period);
  const ema = computeEma(closes, period);
  const atr = computeAtr(highs, lows, closes, period);
  const bbUpper = new Float64Array(n);
  const bbLower = new Float64Array(n);
  const kcUpper = new Float64Array(n);
  const kcLower = new Float64Array(n);
  const squeeze = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    bbUpper[i] = sma[i] + bbMult * std[i];
    bbLower[i] = sma[i] - bbMult * std[i];
    kcUpper[i] = ema[i] + kcMult * atr[i];
    kcLower[i] = ema[i] - kcMult * atr[i];
    squeeze[i] = bbLower[i] > kcLower[i] && bbUpper[i] < kcUpper[i] ? 1 : 0;
  }
  return { bbUpper, bbLower, kcUpper, kcLower, squeeze };
}

export function computeEfficiencyRatio(closes, period = 20) {
  const n = closes.length;
  const er = new Float64Array(n);
  for (let i = period; i < n; i++) {
    const net = Math.abs(closes[i] - closes[i - period]);
    let path = 0;
    for (let j = i - period + 1; j <= i; j++) path += Math.abs(closes[j] - closes[j - 1]);
    er[i] = path > 1e-12 ? net / path : 0;
  }
  return er;
}

// 2D Constant-Velocity Kalman Filter operating in log-price space (scale-invariant across FX & micin!)
export function kalmanFilter2D(closes, qPos = 1e-4, qVel = 1e-5, rMeas = 2.5e-3) {
  const n = closes.length;
  const level = new Float64Array(n);
  const velocity = new Float64Array(n);
  const innovationZ = new Float64Array(n);
  const gain = new Float64Array(n);
  if (n === 0) return { level, velocity, innovationZ, gain };

  // State vector x = [logPrice, logVelocity]
  let x0 = Math.log(Math.max(1e-12, closes[0]));
  let x1 = 0;
  // Covariance matrix P = [[p00, p01], [p10, p11]]
  let p00 = 1.0;
  let p01 = 0.0;
  let p11 = 0.1;

  for (let i = 0; i < n; i++) {
    const z = Math.log(Math.max(1e-12, closes[i]));
    // Predict: F = [[1, 1], [0, 1]]
    const px0 = x0 + x1;
    const px1 = x1;
    const pp00 = p00 + 2 * p01 + p11 + qPos;
    const pp01 = p01 + p11;
    const pp11 = p11 + qVel;

    // Innovation
    const y = z - px0;
    const S = pp00 + rMeas;
    const k0 = pp00 / S;
    const k1 = pp01 / S;

    // Update
    x0 = px0 + k0 * y;
    x1 = px1 + k1 * y;
    p00 = (1 - k0) * pp00;
    p01 = (1 - k0) * pp01;
    p11 = Math.max(1e-10, pp11 - k1 * pp01);

    level[i] = Math.exp(x0);
    velocity[i] = x1; // log return per bar
    innovationZ[i] = S > 1e-12 ? y / Math.sqrt(S) : 0;
    gain[i] = k0;
  }
  return { level, velocity, innovationZ, gain };
}

// GARCH(1,1) conditional volatility estimator
export function computeGarch11(returns, omegaWeight = 0.04, alpha = 0.09, beta = 0.87, periodsPerYear = 365) {
  const n = returns.length;
  const condVolAnn = new Float64Array(n);
  const volRatio = new Float64Array(n);
  if (n === 0) return { condVolAnn, volRatio };

  // Long-run variance seed from first 30 observations (or available)
  const seedLen = Math.min(n, 30);
  let sumSq = 0;
  for (let i = 0; i < seedLen; i++) sumSq += returns[i] * returns[i];
  const longRunVar = Math.max(1e-10, sumSq / Math.max(1, seedLen));
  const omega = Math.max(1e-11, omegaWeight * longRunVar);

  let h = longRunVar;
  for (let i = 0; i < n; i++) {
    const r = returns[i];
    h = omega + alpha * r * r + beta * h;
    h = clamp(h, 1e-10, 4.0);
    const ann = Math.sqrt(h * periodsPerYear);
    condVolAnn[i] = ann;
    volRatio[i] = Math.sqrt(h / longRunVar);
  }
  return { condVolAnn, volRatio };
}

// Rolling Ornstein-Uhlenbeck (OU) mean-reversion estimator: dX_t = a + b * X_{t-1} + eps
export function computeOrnsteinUhlenbeck(closes, window = 60) {
  const n = closes.length;
  const mu = new Float64Array(n);
  const theta = new Float64Array(n);
  const halfLife = new Float64Array(n);
  const zScore = new Float64Array(n);
  if (n < 5) return { mu, theta, halfLife, zScore };

  const logP = new Float64Array(n);
  for (let i = 0; i < n; i++) logP[i] = Math.log(Math.max(1e-12, closes[i]));

  for (let i = 0; i < n; i++) {
    const start = Math.max(1, i - window + 1);
    const m = i - start + 1;
    if (m < 12) {
      mu[i] = closes[i];
      halfLife[i] = 999;
      continue;
    }

    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    for (let j = start; j <= i; j++) {
      const x = logP[j - 1];
      const y = logP[j] - x;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
    }
    const denom = m * sumXX - sumX * sumX;
    const b = Math.abs(denom) > 1e-14 ? (m * sumXY - sumX * sumY) / denom : 0;
    const a = (sumY - b * sumX) / m;

    const meanX = sumX / m;
    let varX = 0;
    for (let j = start; j <= i; j++) {
      const d = logP[j] - meanX;
      varX += d * d;
    }
    const stdX = Math.sqrt(Math.max(1e-12, varX / m));

    if (b < -1e-4) {
      const th = -Math.log(Math.max(1e-4, 1 + b));
      const eq = -a / b;
      theta[i] = clamp(th, 0, 5);
      halfLife[i] = clamp(Math.LN2 / Math.max(1e-5, th), 0.5, 500);
      mu[i] = Math.exp(clamp(eq, meanX - 0.5, meanX + 0.5));
      zScore[i] = clamp((logP[i] - meanX) / stdX, -6, 6);
    } else {
      mu[i] = Math.exp(meanX);
      halfLife[i] = 999;
      zScore[i] = clamp((logP[i] - meanX) / stdX, -6, 6);
    }
  }
  return { mu, theta, halfLife, zScore };
}

// Rolling Rescaled-Range (R/S) Hurst Exponent: <0.45 mean-reverting, ~0.5 random walk, >0.55 trending
export function computeHurst(closes, window = 64) {
  const n = closes.length;
  const out = new Float64Array(n);
  out.fill(0.5);
  const rets = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    rets[i] = Math.log(Math.max(1e-12, closes[i]) / Math.max(1e-12, closes[i - 1]));
  }
  for (let i = window; i < n; i++) {
    const start = i - window + 1;
    let sum = 0;
    for (let j = start; j <= i; j++) sum += rets[j];
    const m = sum / window;
    let cum = 0;
    let mx = -Infinity;
    let mn = Infinity;
    let sq = 0;
    for (let j = start; j <= i; j++) {
      const d = rets[j] - m;
      cum += d;
      if (cum > mx) mx = cum;
      if (cum < mn) mn = cum;
      sq += d * d;
    }
    const R = mx - mn;
    const S = Math.sqrt(Math.max(1e-14, sq / window));
    if (R > 0 && S > 1e-10) {
      out[i] = clamp(Math.log(R / S) / Math.log(window), 0.1, 0.95);
    }
  }
  return out;
}

// Online 3-State Hidden Markov Regime Filter (zero future lookahead)
// States: 0 = LOW_VOL_RANGE, 1 = TRENDING_EXPANSION, 2 = STRESS_CRASH_VOL
export function classifyHmmRegime(returns, garchVolAnn, er20) {
  const n = returns.length;
  const state = new Uint8Array(n);
  const pRange = new Float64Array(n);
  const pTrend = new Float64Array(n);
  const pStress = new Float64Array(n);

  // Sticky Markov transition matrix (realistic persistence of market regimes)
  const T = [
    [0.92, 0.06, 0.02],
    [0.05, 0.91, 0.04],
    [0.03, 0.07, 0.90],
  ];

  // Rolling baseline vol for scale invariance across Stablecoins, FX, and Micin
  let alpha = [0.55, 0.35, 0.10];
  let volSum = 0;
  let volCnt = 0;

  for (let i = 0; i < n; i++) {
    const v = garchVolAnn[i];
    if (v > 0) {
      volSum += v;
      volCnt++;
    }
    const baseVol = volCnt > 0 ? volSum / volCnt : Math.max(0.05, v);
    const vRatio = baseVol > 1e-6 ? v / baseVol : 1.0;
    const er = er20[i];
    const rNorm = returns[i] / Math.max(0.0005, v / Math.sqrt(365));

    // Predict step
    const pred = [0, 0, 0];
    for (let s = 0; s < 3; s++) {
      pred[s] = alpha[0] * T[0][s] + alpha[1] * T[1][s] + alpha[2] * T[2][s];
    }

    // Gaussian-like emission likelihoods in (volRatio, efficiencyRatio, tailShock) space
    const gauss = (x, mu, sig) => Math.exp(-0.5 * ((x - mu) / sig) ** 2);
    const e0 = gauss(vRatio, 0.85, 0.35) * gauss(er, 0.18, 0.18) * gauss(Math.abs(rNorm), 0.6, 0.9);
    const e1 = gauss(vRatio, 1.15, 0.5) * gauss(er, 0.52, 0.24) * gauss(rNorm, 0.35, 1.2);
    const e2 = gauss(vRatio, 1.85, 0.75) * (rNorm < -1.2 ? 1.8 : 0.7) * gauss(Math.abs(rNorm), 2.1, 1.3);

    const post = [pred[0] * (e0 + 1e-6), pred[1] * (e1 + 1e-6), pred[2] * (e2 + 1e-6)];
    const sum = post[0] + post[1] + post[2];
    alpha = [post[0] / sum, post[1] / sum, post[2] / sum];

    pRange[i] = alpha[0];
    pTrend[i] = alpha[1];
    pStress[i] = alpha[2];

    let best = 0;
    if (alpha[1] > alpha[best]) best = 1;
    if (alpha[2] > alpha[best]) best = 2;
    state[i] = best;
  }

  return { state, pRange, pTrend, pStress };
}

export const REGIME_NAMES = ["LOW_VOL_RANGE", "TRENDING_EXPANSION", "STRESS_CRASH_VOL"];
