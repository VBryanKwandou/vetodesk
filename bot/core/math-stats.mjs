// Core statistical, risk, robustness, and Monte Carlo utilities for Apex-VetoDesk bot suite.

export function round(v, digits = 2) {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function mean(arr) {
  if (!arr || arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

export function variance(arr, mu = null) {
  const n = arr.length;
  if (n < 2) return 0;
  const m = mu === null ? mean(arr) : mu;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = arr[i] - m;
    sq += d * d;
  }
  return sq / (n - 1);
}

export function stdDev(arr, mu = null) {
  return Math.sqrt(Math.max(0, variance(arr, mu)));
}

export function medianSorted(sorted) {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = n >> 1;
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

export function percentileSorted(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1)];
}

export function skewness(arr) {
  const n = arr.length;
  if (n < 3) return 0;
  const m = mean(arr);
  const s = stdDev(arr, m);
  if (s <= 1e-12) return 0;
  let acc = 0;
  for (let i = 0; i < n; i++) acc += ((arr[i] - m) / s) ** 3;
  return (n / ((n - 1) * (n - 2))) * acc;
}

export function excessKurtosis(arr) {
  const n = arr.length;
  if (n < 4) return 0;
  const m = mean(arr);
  const s = stdDev(arr, m);
  if (s <= 1e-12) return 0;
  let acc = 0;
  for (let i = 0; i < n; i++) acc += ((arr[i] - m) / s) ** 4;
  return (
    ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * acc -
    (3 * (n - 1) ** 2) / ((n - 2) * (n - 3))
  );
}

// Standard normal CDF approximation (Abramowitz & Stegun 26.2.17)
export function normalCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-z * z);
  return 0.5 * (1 + sign * y);
}

// Cornish-Fisher modified VaR and empirical CVaR (Expected Shortfall)
export function computeVarCvar(returns, confidence = 0.95) {
  if (returns.length < 10) return { varPct: 0, cvarPct: 0 };
  const sorted = Array.from(returns).sort((a, b) => a - b);
  const alpha = 1 - confidence;
  const cut = Math.max(1, Math.floor(alpha * sorted.length));
  let tailSum = 0;
  for (let i = 0; i < cut; i++) tailSum += sorted[i];
  const cvar = -(tailSum / cut) * 100;

  const m = mean(returns);
  const s = stdDev(returns, m);
  const sk = skewness(returns);
  const ku = excessKurtosis(returns);
  const z = confidence >= 0.99 ? -2.3263 : -1.6449;
  const zCf =
    z +
    ((z * z - 1) * sk) / 6 +
    ((z * z * z - 3 * z) * ku) / 24 -
    ((2 * z * z * z - 5 * z) * sk * sk) / 36;
  const varCf = -(m + zCf * s) * 100;
  return {
    varPct: round(Math.max(0, varCf), 2),
    cvarPct: round(Math.max(0, cvar), 2),
  };
}

export function computeSharpe(returns, periodsPerYear) {
  if (returns.length < 5) return 0;
  const m = mean(returns);
  const s = stdDev(returns, m);
  if (s <= 1e-10) return 0;
  return clamp((m / s) * Math.sqrt(periodsPerYear), -15, 15);
}

export function computeSortino(returns, periodsPerYear) {
  if (returns.length < 5) return 0;
  const m = mean(returns);
  let downSq = 0;
  for (let i = 0; i < returns.length; i++) {
    if (returns[i] < 0) downSq += returns[i] * returns[i];
  }
  const downDev = Math.sqrt(downSq / returns.length);
  if (downDev <= 1e-10) return m > 0 ? 15 : 0;
  return clamp((m / downDev) * Math.sqrt(periodsPerYear), -15, 15);
}

export function computeOmega(returns, threshold = 0) {
  let gains = 0;
  let losses = 0;
  for (let i = 0; i < returns.length; i++) {
    const diff = returns[i] - threshold;
    if (diff > 0) gains += diff;
    else losses += -diff;
  }
  if (losses <= 1e-10) return gains > 0 ? 10 : 1;
  return clamp(gains / losses, 0, 20);
}

export function computeUlcerIndex(equityCurve) {
  if (equityCurve.length < 2) return 0;
  let peak = equityCurve[0];
  let sq = 0;
  for (let i = 0; i < equityCurve.length; i++) {
    if (equityCurve[i] > peak) peak = equityCurve[i];
    const ddPct = peak > 0 ? ((peak - equityCurve[i]) / peak) * 100 : 0;
    sq += ddPct * ddPct;
  }
  return Math.sqrt(sq / equityCurve.length);
}

// Bailey & Lopez de Prado Probabilistic Sharpe Ratio (PSR) vs benchmark Sharpe SR* = 0
export function computePsr(returns, periodsPerYear, benchmarkSharpePerPeriod = 0) {
  const n = returns.length;
  if (n < 20) return 50;
  const m = mean(returns);
  const s = stdDev(returns, m);
  if (s <= 1e-10) return 50;
  const sr = m / s;
  const sk = skewness(returns);
  const ku = excessKurtosis(returns) + 3; // total kurtosis
  const denomSq = 1 - sk * sr + ((ku - 1) / 4) * sr * sr;
  if (denomSq <= 1e-9) return 50;
  const z = ((sr - benchmarkSharpePerPeriod) * Math.sqrt(n - 1)) / Math.sqrt(denomSq);
  return round(clamp(normalCdf(z) * 100, 0, 100), 1);
}

// Deflated Sharpe Ratio adjusts PSR benchmark threshold for number of trials N
export function computeDsr(returns, periodsPerYear, numTrials = 12) {
  const n = returns.length;
  if (n < 20 || numTrials <= 1) return computePsr(returns, periodsPerYear, 0);
  const euler = 0.5772156649;
  const srZero = Math.sqrt(2 * Math.log(numTrials)) * (1 - euler / (2 * Math.log(numTrials)));
  const perPeriodBench = srZero / Math.sqrt(n);
  return computePsr(returns, periodsPerYear, perPeriodBench);
}

// Conservative data-glitch sanitizer: ONLY repairs isolated single-day corrupt vendor quotes
// (> 65% jump that snaps back within 20% of prior close next day). Never alters genuine crashes!
export function sanitizeDailyGlitches(bars) {
  if (bars.length < 5) return { bars, glitchesFixed: 0 };
  const out = bars.map((b) => ({ ...b }));
  let glitchesFixed = 0;
  for (let i = 1; i < out.length - 1; i++) {
    const prev = out[i - 1].c;
    const cur = out[i].c;
    const next = out[i + 1].c;
    if (prev <= 0 || cur <= 0 || next <= 0) continue;
    const jump = Math.abs(cur - prev) / prev;
    const nextVsPrev = Math.abs(next - prev) / prev;
    if (jump > 0.65 && nextVsPrev < 0.2) {
      const mid = (prev + next) * 0.5;
      out[i].o = mid;
      out[i].h = mid * 1.02;
      out[i].l = mid * 0.98;
      out[i].c = mid;
      glitchesFixed++;
    }
  }
  return { bars: out, glitchesFixed };
}

// Deterministic PRNG (Mulberry32) for reproducible Monte Carlo simulations
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stationary Block Bootstrap Monte Carlo (Politis & Romano)
export function runBlockBootstrapMonteCarlo(returns, options = {}) {
  const paths = options.paths ?? 1000;
  const blockSize = options.blockSize ?? 12;
  const horizonBars = options.horizonBars ?? Math.min(returns.length, 365 * 2);
  const ruinDdThreshold = options.ruinDdThreshold ?? 35;
  const seed = options.seed ?? 20261227;

  const n = returns.length;
  if (n < 20) {
    return {
      paths: 0,
      medianReturnPct: 0,
      p05ReturnPct: 0,
      p95ReturnPct: 0,
      p95MaxDdPct: 0,
      p99MaxDdPct: 0,
      ruinProbPct: 0,
    };
  }

  const rng = mulberry32(seed);
  const endRets = new Array(paths);
  const maxDds = new Array(paths);
  let ruinCount = 0;

  for (let p = 0; p < paths; p++) {
    let eq = 1;
    let peak = 1;
    let maxDd = 0;
    let t = 0;
    let idx = Math.floor(rng() * n);
    while (t < horizonBars) {
      if (t > 0 && rng() < 1 / blockSize) {
        idx = Math.floor(rng() * n);
      }
      const r = returns[idx % n];
      eq *= 1 + r;
      if (eq < 1e-6) {
        eq = 1e-6;
        maxDd = 1;
        break;
      }
      if (eq > peak) peak = eq;
      const dd = (peak - eq) / peak;
      if (dd > maxDd) maxDd = dd;
      idx++;
      t++;
    }
    endRets[p] = (eq - 1) * 100;
    const ddPct = maxDd * 100;
    maxDds[p] = ddPct;
    if (ddPct >= ruinDdThreshold) ruinCount++;
  }

  endRets.sort((a, b) => a - b);
  maxDds.sort((a, b) => a - b);
  return {
    paths,
    medianReturnPct: round(percentileSorted(endRets, 0.5), 2),
    p05ReturnPct: round(percentileSorted(endRets, 0.05), 2),
    p95ReturnPct: round(percentileSorted(endRets, 0.95), 2),
    p95MaxDdPct: round(percentileSorted(maxDds, 0.95), 2),
    p99MaxDdPct: round(percentileSorted(maxDds, 0.99), 2),
    ruinProbPct: round((ruinCount / paths) * 100, 2),
  };
}
