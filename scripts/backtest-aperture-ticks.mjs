import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ARCHIVE_DIR = "E:/Download/RPC FAST APERTURE DATA/backup-cold-e/hourly";
const WSOL = "So11111111111111111111111111111111111111112";
const ROOT = process.cwd();
const OUT_RESEARCH = path.join(ROOT, "GROK_TRADING_DESK", "RESEARCH", "aperture-500-survivors.json");
const OUT_WORKER = path.join(ROOT, "cloudflare-worker", "src", "aperture-500-data.json");

const STARTING_SOL = 1000;
const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"];
const TF_MINUTES = { "1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240, "1d": 1440 };
const TF_BARS_PER_YEAR = {
  "1m": 525_600,
  "5m": 105_120,
  "15m": 35_040,
  "1h": 8_760,
  "4h": 2_190,
  "1d": 365,
};
const TF_MIN_TRADES = { "1m": 12, "5m": 8, "15m": 6, "1h": 4, "4h": 3, "1d": 2 };

const FAMILIES = [
  "APOLLO_SMART_GRID",
  "APOLLO_DCA_MARTINGALE_CAPPED",
  "APOLLO_TRAILING_TP_BREAKOUT",
  "BOLLINGER_RSI_MEAN_REVERSION",
  "DUAL_EMA_TREND_RIDER",
  "VWAP_ZSCORE_OSCILLATOR",
  "VOLATILITY_TARGET_REBALANCER",
  "REGIME_HYBRID_APOLLO_PRO",
  "MICROSTRUCTURE_FLOW_SCALPER",
  "MTF_TREND_PULLBACK",
];

const MAKER_FAMILIES = new Set([
  "APOLLO_SMART_GRID",
  "BOLLINGER_RSI_MEAN_REVERSION",
  "VWAP_ZSCORE_OSCILLATOR",
  "VOLATILITY_TARGET_REBALANCER",
]);

function round(v, digits = 2) {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function medianSorted(arr) {
  const n = arr.length;
  if (n === 0) return 0;
  const mid = n >> 1;
  return n % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) * 0.5;
}

function percentileSorted(arr, p) {
  if (arr.length === 0) return 0;
  const idx = clamp(Math.floor(p * (arr.length - 1)), 0, arr.length - 1);
  return arr[idx];
}

function verifyMintZeroIsSol(mintsPath) {
  const fd = fs.openSync(mintsPath, "r");
  try {
    const buf = Buffer.alloc(512);
    const bytesRead = fs.readSync(fd, buf, 0, 512, 0);
    const firstLine = buf.subarray(0, bytesRead).toString("utf8").split(/\r?\n/)[0].trim();
    if (firstLine !== WSOL) {
      throw new Error(`Expected mints.txt line 0 to be ${WSOL}, got: ${firstLine}`);
    }
    return firstLine;
  } finally {
    fs.closeSync(fd);
  }
}

// Fast SOL-only V2 decoders: mint id 0 is WSOL, streams are sorted by mint id ascending.
// Break immediately when id > 0 to avoid allocating millions of non-SOL records.
function decodeSolCandlesV2(buf) {
  const b = zlib.brotliDecompressSync(buf);
  let p = 0;
  const len = b.length;
  const vu = () => {
    let x = 0;
    let s = 1;
    for (;;) {
      const c = b[p++];
      x += (c & 127) * s;
      if (c < 128) return x;
      s *= 128;
    }
  };
  const vs = () => {
    const z = vu();
    return z & 1 ? -(z + 1) / 2 : z / 2;
  };
  const n = vu();
  const rows = [];
  let id = -1;
  let t = 0;
  let pc = 0;
  for (let i = 0; i < n && p < len; i++) {
    const d = vu();
    if (d) {
      id += d;
      if (id > 0) break;
      t = vu();
      pc = 0;
    } else {
      t += vu();
    }
    const f = vu();
    const flat = f & 1;
    let cnt = f >> 1;
    if (cnt >= 63) cnt = vu();
    const O = pc + vs();
    let H = O;
    let L = O;
    let C = O;
    if (!flat) {
      const hx = vu();
      const lx = vu();
      C = O + vs();
      H = Math.max(O, C) + hx;
      L = Math.min(O, C) - lx;
    }
    const v = Math.expm1(vu() / 100);
    pc = C;
    if (id === 0) {
      rows.push({
        tMinute: t,
        tsMs: t * 60_000,
        o: Math.exp(O / 10000),
        h: Math.exp(H / 10000),
        l: Math.exp(L / 10000),
        c: Math.exp(C / 10000),
        v: Number.isFinite(v) && v >= 0 ? v : 0,
        trades: cnt,
      });
    }
  }
  return rows;
}

function decodeSolTicksV2(buf) {
  const b = zlib.brotliDecompressSync(buf);
  let p = 0;
  const len = b.length;
  const vu = () => {
    let x = 0;
    let s = 1;
    for (;;) {
      const c = b[p++];
      x += (c & 127) * s;
      if (c < 128) return x;
      s *= 128;
    }
  };
  const vs = () => {
    const z = vu();
    return z & 1 ? -(z + 1) / 2 : z / 2;
  };
  const n = vu();
  const rows = [];
  let id = -1;
  let ts = 0;
  let P = 0;
  for (let i = 0; i < n && p < len; i++) {
    const d = vu();
    if (d) {
      id += d;
      if (id > 0) break;
      ts = vu();
      P = vs();
    } else {
      ts += vu();
      P += vs();
    }
    if (id === 0) {
      rows.push({ ts, p: Math.exp(P / 10000) });
    }
  }
  return rows;
}

function sanitize1mBars(rawBars) {
  const sorted = rawBars
    .filter((r) => Number.isFinite(r.c) && r.c > 5 && r.c < 2000 && r.o > 0 && r.h > 0 && r.l > 0)
    .sort((a, b) => a.tMinute - b.tMinute);

  // Deduplicate by minute keeping highest trade count bar
  const dedup = [];
  for (const bar of sorted) {
    const prev = dedup[dedup.length - 1];
    if (prev && prev.tMinute === bar.tMinute) {
      if (bar.trades >= prev.trades) dedup[dedup.length - 1] = bar;
    } else {
      dedup.push(bar);
    }
  }

  let sanitizedOutlierBars = 0;
  let sanitizedCloseSpikes = 0;
  const clean = new Array(dedup.length);
  const win = [];
  for (let i = 0; i < dedup.length; i++) {
    const b = dedup[i];
    const start = Math.max(0, i - 5);
    const end = Math.min(dedup.length - 1, i + 5);
    win.length = 0;
    for (let j = start; j <= end; j++) win.push(dedup[j].c);
    win.sort((a, bVal) => a - bVal);
    const med = medianSorted(win);
    const prevClose = i > 0 ? clean[i - 1].c : med;

    let o = b.o;
    let h = b.h;
    let l = b.l;
    let c = b.c;
    let touched = false;

    const cDev = Math.abs(c - med) / med;
    const next1 = i + 1 < dedup.length ? dedup[i + 1].c : c;
    const next2 = i + 2 < dedup.length ? dedup[i + 2].c : next1;
    const snapsBack =
      Math.abs(next1 - med) / med <= 0.0045 || Math.abs(next2 - med) / med <= 0.0045;

    // Hampel despiking: remove isolated thin-pool DEX dust prints from close
    if ((cDev > 0.0065 && snapsBack) || cDev > 0.025) {
      c = med;
      sanitizedCloseSpikes++;
      touched = true;
    }

    if (Math.abs(o - med) / med > 0.008) {
      o = prevClose;
      touched = true;
    }

    // Clamp extreme single-tx DEX pool wicks inside bar highs/lows
    const hiCap = Math.max(o, c) * 1.008;
    const loCap = Math.min(o, c) * 0.992;
    if (h > hiCap) {
      h = hiCap;
      touched = true;
    }
    if (l < loCap) {
      l = loCap;
      touched = true;
    }
    if (h < Math.max(o, c)) h = Math.max(o, c);
    if (l > Math.min(o, c)) l = Math.min(o, c);
    if (touched) sanitizedOutlierBars++;

    clean[i] = {
      tMinute: b.tMinute,
      tsMs: b.tsMs,
      o,
      h,
      l,
      c,
      v: b.v,
      trades: b.trades,
    };
  }
  return {
    cleanBars: clean,
    rawCount: rawBars.length,
    dedupCount: dedup.length,
    sanitizedOutlierBars,
    sanitizedCloseSpikes,
  };
}

function resampleBars(bars1m, tfMinutes) {
  if (tfMinutes === 1) return bars1m;
  const buckets = new Map();
  for (const b of bars1m) {
    const bucket = Math.floor(b.tMinute / tfMinutes) * tfMinutes;
    const cur = buckets.get(bucket);
    if (!cur) {
      buckets.set(bucket, {
        tMinute: bucket,
        tsMs: bucket * 60_000,
        o: b.o,
        h: b.h,
        l: b.l,
        c: b.c,
        v: b.v,
        trades: b.trades,
      });
    } else {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v += b.v;
      cur.trades += b.trades;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.tMinute - b.tMinute);
}

function upperBoundTs(ticks, targetTs) {
  let lo = 0;
  let hi = ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ticks[mid].ts < targetTs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function analyzeTickLatency(tickFiles) {
  const sampleCount = Math.min(24, tickFiles.length);
  const chosen = [];
  for (let i = 0; i < sampleCount; i++) {
    const idx = Math.floor((i * (tickFiles.length - 1)) / Math.max(1, sampleCount - 1));
    chosen.push(tickFiles[idx]);
  }
  const uniqueChosen = [...new Set(chosen)];
  const horizons = [1, 50, 250, 1000, 5000];
  const driftBuckets = { 1: [], 50: [], 250: [], 1000: [], 5000: [] };
  const interTickMs = [];
  const secCounts = [];
  let totalSolTicksAnalyzed = 0;
  let spikeTicksFiltered = 0;
  let burstTriggers = 0;

  for (const fileName of uniqueChosen) {
    const fullPath = path.join(ARCHIVE_DIR, fileName);
    const rawTicks = decodeSolTicksV2(fs.readFileSync(fullPath));
    totalSolTicksAnalyzed += rawTicks.length;
    if (rawTicks.length < 20) continue;

    // Filter isolated single-tick DEX arb outliers (> 2% jump that reverts within 2 ticks)
    const ticks = [];
    for (let i = 0; i < rawTicks.length; i++) {
      const cur = rawTicks[i];
      if (!Number.isFinite(cur.p) || cur.p < 5 || cur.p > 2000) {
        spikeTicksFiltered++;
        continue;
      }
      if (i > 0 && i < rawTicks.length - 2) {
        const prev = rawTicks[i - 1].p;
        const next1 = rawTicks[i + 1].p;
        const next2 = rawTicks[i + 2].p;
        const jump = Math.abs(cur.p - prev) / prev;
        const reverts = Math.abs(next1 - prev) / prev < 0.008 || Math.abs(next2 - prev) / prev < 0.008;
        if (jump > 0.02 && reverts) {
          spikeTicksFiltered++;
          continue;
        }
      }
      ticks.push(cur);
    }

    // Track inter-tick deltas & ticks/sec
    let curSec = Math.floor(ticks[0].ts / 1000);
    let secCnt = 0;
    for (let i = 1; i < ticks.length; i++) {
      const dt = ticks[i].ts - ticks[i - 1].ts;
      if (dt >= 0 && dt < 60_000 && interTickMs.length < 200_000 && i % 2 === 0) {
        interTickMs.push(dt);
      }
      const s = Math.floor(ticks[i].ts / 1000);
      if (s === curSec) secCnt++;
      else {
        secCounts.push(secCnt);
        curSec = s;
        secCnt = 1;
      }
    }
    secCounts.push(secCnt);

    // Burst signal triggers: 3-tick momentum move >= 5 bps (capped per file for balanced sampling)
    let fileTriggers = 0;
    for (let i = 3; i < ticks.length - 5 && fileTriggers < 800; i += 4) {
      const p0 = ticks[i - 3].p;
      const p1 = ticks[i].p;
      const moveBps = ((p1 - p0) / p0) * 10_000;
      const absMove = Math.abs(moveBps);
      if (absMove < 5 || absMove > 150) continue;
      const dir = moveBps >= 0 ? 1 : -1;
      const triggerTs = ticks[i].ts;
      burstTriggers++;
      fileTriggers++;

      for (const h of horizons) {
        const idx = upperBoundTs(ticks, triggerTs + h);
        const targetIdx = idx < ticks.length ? idx : ticks.length - 1;
        if (ticks[targetIdx].ts - triggerTs > Math.max(h + 2000, h * 3)) continue;
        // Adverse slippage in trade direction: positive = price ran away against taker
        const adverseBps = dir * ((ticks[targetIdx].p - p1) / p1) * 10_000;
        if (Math.abs(adverseBps) < 250) {
          driftBuckets[h].push(Math.max(0, adverseBps));
        }
      }
    }
  }

  interTickMs.sort((a, b) => a - b);
  secCounts.sort((a, b) => a - b);

  const avgOf = (arr) => {
    if (arr.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i];
    return sum / arr.length;
  };

  const slippageByLatencyBps = {
    ms1: round(Math.max(0.2, avgOf(driftBuckets[1])), 3),
    ms50: round(Math.max(0.2, avgOf(driftBuckets[50])), 3),
    ms250: round(Math.max(0.2, avgOf(driftBuckets[250])), 3),
    ms1000: round(Math.max(0.2, avgOf(driftBuckets[1000])), 3),
    ms5000: round(Math.max(0.2, avgOf(driftBuckets[5000])), 3),
  };

  // Ensure monotonic empirical view isn't violated only by small noise; keep raw measured averages explicitly
  const p95SlippageBps = {};
  for (const h of horizons) {
    const arr = driftBuckets[h].slice().sort((a, b) => a - b);
    p95SlippageBps[`ms${h}`] = round(percentileSorted(arr, 0.95), 2);
  }

  return {
    tickFilesSampled: uniqueChosen.length,
    sampledFiles: [uniqueChosen[0], uniqueChosen[uniqueChosen.length - 1]],
    totalSolTicksAnalyzed,
    spikeTicksFiltered,
    burstTriggersEvaluated: burstTriggers,
    medianInterTickMs: round(medianSorted(interTickMs), 1),
    p95TickRatePerSec: round(percentileSorted(secCounts, 0.95), 1),
    slippageByLatencyBps,
    p95SlippageBps,
    edgeAdvantage1msVs1000msBps: round(
      Math.max(0, slippageByLatencyBps.ms1000 - slippageByLatencyBps.ms1),
      3
    ),
    effectiveSlippage1msBps: round(Math.max(1.0, slippageByLatencyBps.ms1), 2),
  };
}

async function fetchKrakenMacroOhlc(intervalMinutes) {
  const url = `https://api.kraken.com/0/public/OHLC?pair=SOLUSD&interval=${intervalMinutes}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Kraken HTTP ${res.status}`);
    const json = await res.json();
    const pairKey = Object.keys(json.result || {}).find((k) => k !== "last");
    if (!pairKey || !Array.isArray(json.result[pairKey])) throw new Error("Empty Kraken OHLC");
    const bars = json.result[pairKey].map((row) => {
      const tsSec = Number(row[0]);
      return {
        tMinute: Math.floor(tsSec / 60),
        tsMs: tsSec * 1000,
        o: Number(row[1]),
        h: Number(row[2]),
        l: Number(row[3]),
        c: Number(row[4]),
        v: Number(row[6]),
        trades: Number(row[7]) || 1,
      };
    });
    return bars.filter((b) => Number.isFinite(b.c) && b.c > 0);
  } catch (err) {
    console.warn(`Kraken macro ${intervalMinutes}m unavailable: ${err instanceof Error ? err.message : err}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Indicator precomputation
function computeEma(arr, period) {
  const n = arr.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const k = 2 / (period + 1);
  let ema = arr[0];
  out[0] = ema;
  for (let i = 1; i < n; i++) {
    ema = arr[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeSmaStd(arr, period) {
  const n = arr.length;
  const sma = new Float64Array(n);
  const std = new Float64Array(n);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = arr[i];
    sum += v;
    sumSq += v * v;
    if (i >= period) {
      const old = arr[i - period];
      sum -= old;
      sumSq -= old * old;
    }
    const cnt = Math.min(i + 1, period);
    const mean = sum / cnt;
    sma[i] = mean;
    std[i] = Math.sqrt(Math.max(0, sumSq / cnt - mean * mean));
  }
  return { sma, std };
}

function computeRsi(closes, period) {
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
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

function computeAtr(highs, lows, closes, period = 14) {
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

function computeDonchian(highs, lows, period) {
  const n = highs.length;
  const dh = new Float64Array(n);
  const dl = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period);
    const end = i > 0 ? i - 1 : 0;
    let mx = -Infinity;
    let mn = Infinity;
    for (let j = start; j <= end; j++) {
      if (highs[j] > mx) mx = highs[j];
      if (lows[j] < mn) mn = lows[j];
    }
    dh[i] = mx;
    dl[i] = mn;
  }
  return { dh, dl };
}

function computeVwapZ(highs, lows, closes, weights, period) {
  const n = closes.length;
  const vwap = new Float64Array(n);
  const z = new Float64Array(n);
  const typ = new Float64Array(n);
  for (let i = 0; i < n; i++) typ[i] = (highs[i] + lows[i] + closes[i]) / 3;
  let pv = 0;
  let ww = 0;
  let sumC = 0;
  let sumC2 = 0;
  for (let i = 0; i < n; i++) {
    const w = weights[i] > 0 ? weights[i] : 1;
    pv += typ[i] * w;
    ww += w;
    sumC += closes[i];
    sumC2 += closes[i] * closes[i];
    if (i >= period) {
      const oldW = weights[i - period] > 0 ? weights[i - period] : 1;
      pv -= typ[i - period] * oldW;
      ww -= oldW;
      const oldC = closes[i - period];
      sumC -= oldC;
      sumC2 -= oldC * oldC;
    }
    const cnt = Math.min(i + 1, period);
    const vw = ww > 0 ? pv / ww : closes[i];
    vwap[i] = vw;
    const mean = sumC / cnt;
    const std = Math.sqrt(Math.max(1e-10, sumC2 / cnt - mean * mean));
    z[i] = (closes[i] - vw) / std;
  }
  return { vwap, z };
}

function computeEr(closes, period) {
  const n = closes.length;
  const out = new Float64Array(n);
  for (let i = period; i < n; i++) {
    const net = Math.abs(closes[i] - closes[i - period]);
    let vol = 0;
    for (let j = i - period + 1; j <= i; j++) vol += Math.abs(closes[j] - closes[j - 1]);
    out[i] = vol > 0 ? net / vol : 0;
  }
  return out;
}

function precomputeIndicators(bars, tf) {
  const n = bars.length;
  const opens = new Float64Array(n);
  const closes = new Float64Array(n);
  const highs = new Float64Array(n);
  const lows = new Float64Array(n);
  const volumes = new Float64Array(n);
  const trades = new Float64Array(n);
  const rets = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    opens[i] = bars[i].o;
    closes[i] = bars[i].c;
    highs[i] = bars[i].h;
    lows[i] = bars[i].l;
    volumes[i] = bars[i].v > 0 ? bars[i].v : Math.max(1, bars[i].trades);
    trades[i] = bars[i].trades > 0 ? bars[i].trades : 1;
    if (i > 0) rets[i] = Math.log(closes[i] / closes[i - 1]);
  }

  const ema = {};
  for (const p of [3, 5, 8, 12, 20, 21, 34, 50, 89, 100, 200]) ema[p] = computeEma(closes, p);

  const sma = {};
  const std = {};
  for (const p of [10, 20, 30, 50]) {
    const res = computeSmaStd(closes, p);
    sma[p] = res.sma;
    std[p] = res.std;
  }

  const rsi = {};
  for (const p of [7, 14, 21]) rsi[p] = computeRsi(closes, p);

  const atr14 = computeAtr(highs, lows, closes, 14);

  const donchian = {};
  for (const p of [10, 14, 20, 30, 48]) donchian[p] = computeDonchian(highs, lows, p);

  const vwapZ = {};
  for (const p of [20, 48, 96]) vwapZ[p] = computeVwapZ(highs, lows, closes, volumes, p);

  const tradeZ = {};
  for (const p of [20, 60]) {
    const { sma: m, std: s } = computeSmaStd(trades, p);
    const z = new Float64Array(n);
    for (let i = 0; i < n; i++) z[i] = s[i] > 1e-6 ? (trades[i] - m[i]) / s[i] : 0;
    tradeZ[p] = z;
  }

  const er = {};
  for (const p of [14, 24]) er[p] = computeEr(closes, p);

  const rvol = {};
  for (const p of [14, 28, 56]) {
    const { std: s } = computeSmaStd(rets, p);
    rvol[p] = s;
  }

  return {
    tf,
    n,
    barsPerYear: TF_BARS_PER_YEAR[tf],
    opens,
    closes,
    highs,
    lows,
    volumes,
    trades,
    rets,
    ema,
    sma,
    std,
    rsi,
    atr14,
    donchian,
    vwapZ,
    tradeZ,
    er,
    rvol,
  };
}

// Fast 1x Spot Portfolio Simulator (cash = USD equivalent, qty = SOL held)
// Starting equity is STARTING_SOL * startPrice. All reported metrics are normalized to STARTING_SOL.
function simulateConfig(ind, cfg, frictionRate) {
  const n = ind.n;
  if (n < 10) return null;
  const opens = ind.opens;
  const closes = ind.closes;
  const startPrice = closes[0];
  let cash = STARTING_SOL * startPrice;
  let qty = 0;
  let feeDragUsd = 0;
  let avgEntry = 0;
  let peakInTrade = 0;
  let trades = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let peakEq = cash;
  let maxDd = 0;

  // Walk-forward split: 60% IS, 40% OOS
  const splitIdx = Math.max(4, Math.floor(n * 0.6));
  const initEq = cash;
  let splitEq = cash;

  // Strategy-specific state
  let anchor = closes[0];
  let safetyOrders = 0;
  let lastTradeIdx = -999;
  let entryIdx = -1;
  let peakStop = 0;

  // Return accumulation for Sharpe (subsampled for speed on 1m bars -> bucket into max ~1000 eq returns)
  const retStep = n > 2000 ? Math.floor(n / 1000) : 1;
  let prevSampleEq = cash;
  let sumR = 0;
  let sumR2 = 0;
  let cntR = 0;

  const buyNotional = (targetUsd, price) => {
    const spend = Math.min(cash, targetUsd);
    if (spend < 10) return;
    const fee = spend * frictionRate;
    const netSpend = spend - fee;
    const addedQty = netSpend / price;
    const totalCost = qty * avgEntry + netSpend;
    qty += addedQty;
    avgEntry = qty > 0 ? totalCost / qty : 0;
    cash -= spend;
    feeDragUsd += fee;
    if (qty > 0 && peakInTrade < price) peakInTrade = price;
    trades++;
  };

  const sellQty = (sellAmount, price) => {
    const q = Math.min(qty, sellAmount);
    if (q * price < 10) return;
    const gross = q * price;
    const fee = gross * frictionRate;
    const net = gross - fee;
    const pnl = net - q * avgEntry;
    if (pnl > 0) {
      wins++;
      grossProfit += pnl;
    } else {
      grossLoss += Math.abs(pnl);
    }
    cash += net;
    qty -= q;
    if (qty * price < 1) {
      qty = 0;
      avgEntry = 0;
      peakInTrade = 0;
      peakStop = 0;
      safetyOrders = 0;
      entryIdx = -1;
    }
    feeDragUsd += fee;
    trades++;
  };

  const p = cfg.params;
  const fam = cfg.family;
  const warmup = Math.min(n - 3, Math.max(4, Math.min(cfg.warmup || 14, Math.floor(n * 0.2))));

  // Strict next-bar execution: evaluate signal on bar i close, fill at bar i+1 open (zero lookahead / zero same-bar phantom bounce)
  for (let i = warmup; i < n - 1; i++) {
    const price = closes[i];
    const execPrice = opens[i + 1];
    const eq = cash + qty * price;
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq > 0 ? (peakEq - eq) / peakEq : 0;
    if (dd > maxDd) maxDd = dd;
    if (qty > 0 && price > peakInTrade) peakInTrade = price;

    if (i === splitIdx) splitEq = eq;

    if (i % retStep === 0 && prevSampleEq > 0) {
      const r = (eq - prevSampleEq) / prevSampleEq;
      sumR += r;
      sumR2 += r * r;
      cntR++;
      prevSampleEq = eq;
    }

    if (fam === "APOLLO_SMART_GRID") {
      const step = p.stepBps / 10_000;
      const bandUsd = (eq * p.alloc) / p.levels;
      if (price <= anchor * (1 - step) && qty * price < eq * p.alloc) {
        buyNotional(bandUsd, execPrice);
        anchor = execPrice;
      } else if (price >= anchor * (1 + step) && qty > 0) {
        sellQty(Math.min(qty, bandUsd / execPrice), execPrice);
        anchor = execPrice;
      } else if (p.trailReset && price > anchor * (1 + step * 2.2) && qty === 0) {
        anchor = price;
      }
    } else if (fam === "APOLLO_DCA_MARTINGALE_CAPPED") {
      if (qty === 0) {
        if (ind.rsi[14][i] <= p.entryRsi) {
          buyNotional(eq * p.baseAlloc, execPrice);
          safetyOrders = 0;
          peakStop = execPrice;
        }
      } else {
        const gain = (price - avgEntry) / avgEntry;
        if (gain >= p.tpPct || gain <= -p.slPct) {
          sellQty(qty, execPrice);
        } else if (
          safetyOrders < p.maxSO &&
          price <= avgEntry * (1 - p.dipPct * (1 + safetyOrders * 0.35))
        ) {
          const mult = Math.min(2.5, p.scale ** (safetyOrders + 1));
          buyNotional(eq * p.baseAlloc * mult, execPrice);
          safetyOrders++;
        }
      }
    } else if (fam === "APOLLO_TRAILING_TP_BREAKOUT") {
      const dh = ind.donchian[p.lb].dh[i];
      const atr = ind.atr14[i];
      if (qty === 0) {
        const volOk = !p.volFilter || ind.tradeZ[20][i] > 0.2;
        if (price > dh && volOk) {
          buyNotional(eq * p.alloc, execPrice);
          peakStop = execPrice - atr * p.atrMult;
        }
      } else {
        const candStop = Math.max(peakInTrade * (1 - p.trailPct), peakInTrade - atr * p.atrMult);
        if (candStop > peakStop) peakStop = candStop;
        if (price <= peakStop || price < ind.donchian[p.lb].dl[i]) {
          sellQty(qty, execPrice);
        }
      }
    } else if (fam === "BOLLINGER_RSI_MEAN_REVERSION") {
      const sma = ind.sma[p.bbLen][i];
      const std = ind.std[p.bbLen][i];
      const lower = sma - p.bbStd * std;
      const upper = sma + p.bbStd * std;
      const rsi = ind.rsi[p.rsiLen][i];
      if (qty === 0) {
        if (price <= lower && rsi <= p.rsiLow) {
          buyNotional(eq * p.alloc, execPrice);
        }
      } else {
        const loss = (price - avgEntry) / avgEntry;
        if (price >= (p.exitMid ? sma : upper) || rsi >= p.rsiHigh || loss <= -p.slPct) {
          sellQty(qty, execPrice);
        }
      }
    } else if (fam === "DUAL_EMA_TREND_RIDER") {
      const fast = ind.ema[p.fast][i];
      const slow = ind.ema[p.slow][i];
      const prevSlow = ind.ema[p.slow][Math.max(0, i - 2)];
      if (qty === 0) {
        const slopeOk = !p.slopeFilter || slow >= prevSlow;
        if (fast > slow && slopeOk) {
          buyNotional(eq * p.alloc, execPrice);
        }
      } else {
        const ddTrade = (peakInTrade - price) / peakInTrade;
        if (fast < slow || ddTrade >= p.trailPct) {
          sellQty(qty, execPrice);
        }
      }
    } else if (fam === "VWAP_ZSCORE_OSCILLATOR") {
      const z = ind.vwapZ[p.vwLen].z[i];
      if (qty === 0) {
        if (z <= -p.entryZ) {
          buyNotional(eq * p.alloc, execPrice);
        }
      } else {
        const loss = (price - avgEntry) / avgEntry;
        if (z >= p.exitZ || loss <= -p.slPct) {
          sellQty(qty, execPrice);
        }
      }
    } else if (fam === "VOLATILITY_TARGET_REBALANCER") {
      if (i % p.rebEvery === 0) {
        const rv = Math.max(1e-4, ind.rvol[p.volLen][i] * Math.sqrt(ind.barsPerYear));
        let targetAlloc = clamp(p.targetVol / rv, 0, p.maxAlloc);
        if (p.trendGate && ind.ema[20][i] < ind.ema[50][i]) targetAlloc *= 0.25;
        const curAlloc = eq > 0 ? (qty * price) / eq : 0;
        const diff = targetAlloc - curAlloc;
        if (Math.abs(diff) >= p.band) {
          if (diff > 0) buyNotional(diff * eq, execPrice);
          else sellQty((-diff * eq) / execPrice, execPrice);
        }
      }
    } else if (fam === "REGIME_HYBRID_APOLLO_PRO") {
      const er = ind.er[p.erLen][i];
      if (er >= p.erThresh) {
        // Trend regime: Dual EMA follow
        const fast = ind.ema[p.fast][i];
        const slow = ind.ema[p.slow][i];
        if (qty === 0 && fast > slow) buyNotional(eq * p.alloc, execPrice);
        else if (qty > 0 && fast < slow) sellQty(qty, execPrice);
      } else {
        // Range regime: Smart Grid
        const step = p.stepBps / 10_000;
        const bandUsd = eq * (p.alloc * 0.25);
        if (price <= anchor * (1 - step) && qty * price < eq * p.alloc) {
          buyNotional(bandUsd, execPrice);
          anchor = execPrice;
        } else if (price >= anchor * (1 + step) && qty > 0) {
          sellQty(Math.min(qty, bandUsd / execPrice), execPrice);
          anchor = execPrice;
        }
      }
    } else if (fam === "MICROSTRUCTURE_FLOW_SCALPER") {
      if (qty === 0) {
        if (i - lastTradeIdx >= p.cooldown && i >= p.momBars) {
          const z = ind.tradeZ[p.zLen][i];
          const mom = (price - closes[i - p.momBars]) / closes[i - p.momBars];
          if (z >= p.zThresh && mom > p.minMomBps / 10_000) {
            buyNotional(eq * p.alloc, execPrice);
            entryIdx = i;
            lastTradeIdx = i;
          }
        }
      } else {
        const retBps = ((price - avgEntry) / avgEntry) * 10_000;
        if (retBps >= p.tpBps || retBps <= -p.slBps || i - entryIdx >= p.maxHold) {
          sellQty(qty, execPrice);
          lastTradeIdx = i;
        }
      }
    } else if (fam === "MTF_TREND_PULLBACK") {
      const macroUp = price > ind.ema[p.macroEma][i] && ind.ema[p.pullEma][i] >= ind.ema[p.macroEma][i] * 0.995;
      if (qty === 0) {
        if (macroUp && price <= ind.ema[p.pullEma][i] * 1.005 && ind.rsi[7][i] <= p.rsiTrig) {
          buyNotional(eq * p.alloc, execPrice);
        }
      } else {
        const gain = (price - avgEntry) / avgEntry;
        if (gain >= p.tpPct || gain <= -p.slPct || price < ind.ema[p.macroEma][i] * 0.98) {
          sellQty(qty, execPrice);
        }
      }
    }
  }

  // Final mark-to-market equity
  const endPrice = closes[n - 1];
  const endEq = cash + qty * endPrice;
  if (splitIdx >= n - 1) splitEq = endEq;
  const endingSol = endEq / startPrice;
  const netReturnPct = ((endEq - initEq) / initEq) * 100;
  const buyHoldPct = ((endPrice - startPrice) / startPrice) * 100;
  const alphaPct = netReturnPct - buyHoldPct;

  const isReturnPct = initEq > 0 ? ((splitEq - initEq) / initEq) * 100 : 0;
  const oosReturnPct = splitEq > 0 ? ((endEq - splitEq) / splitEq) * 100 : 0;

  let sharpe = 0;
  if (cntR > 3) {
    const meanR = sumR / cntR;
    const varR = Math.max(0, sumR2 / cntR - meanR * meanR);
    const stdR = Math.sqrt(varR);
    const periodsPerYear = ind.barsPerYear / retStep;
    sharpe = stdR > 1e-8 ? (meanR / stdR) * Math.sqrt(periodsPerYear) : 0;
    sharpe = clamp(sharpe, -20, 20);
  }

  const maxDdPct = maxDd * 100;
  const calmar = maxDdPct > 0.05 ? netReturnPct / maxDdPct : netReturnPct > 0 ? 10 : 0;
  const sells = Math.max(1, Math.floor(trades / 2));
  const winRatePct = trades > 1 ? clamp((wins / sells) * 100, 0, 100) : 0;
  const profitFactor = grossLoss > 0 ? Math.min(25, grossProfit / grossLoss) : grossProfit > 0 ? 10 : 0;
  const vetoCompliant = maxDdPct <= 15.0;

  if (!Number.isFinite(endingSol) || endingSol <= 0 || !Number.isFinite(sharpe)) return null;

  return {
    endingSol: round(endingSol, 2),
    netReturnPct: round(netReturnPct, 2),
    buyHoldPct: round(buyHoldPct, 2),
    alphaPct: round(alphaPct, 2),
    isReturnPct: round(isReturnPct, 2),
    oosReturnPct: round(oosReturnPct, 2),
    maxDrawdownPct: round(maxDdPct, 2),
    sharpeRatio: round(sharpe, 2),
    calmarRatio: round(calmar, 2),
    profitFactor: round(profitFactor, 2),
    winRatePct: round(winRatePct, 1),
    tradeCount: trades,
    feeDragSol: round(feeDragUsd / startPrice, 2),
    vetoDeskRiskCompliant: vetoCompliant,
  };
}

// Generate 650+ unique strategy configurations per timeframe (>= 3,900 total across 6 timeframes)
function buildConfigGrid() {
  const configs = [];
  let seq = 1;
  const add = (family, label, params, warmup = 14) => {
    configs.push({
      seqId: `${family.slice(0, 3)}-${String(seq++).padStart(4, "0")}`,
      family,
      label,
      params,
      warmup,
    });
  };

  // 1. APOLLO_SMART_GRID (108)
  for (const stepBps of [30, 50, 80, 120, 175, 250]) {
    for (const levels of [4, 6, 8]) {
      for (const alloc of [0.3, 0.5, 0.85]) {
        for (const trailReset of [true, false]) {
          add(
            "APOLLO_SMART_GRID",
            `Grid ${stepBps}bps x${levels} (${Math.round(alloc * 100)}%${trailReset ? " Trail" : ""})`,
            { stepBps, levels, alloc, trailReset },
            8
          );
        }
      }
    }
  }

  // 2. APOLLO_DCA_MARTINGALE_CAPPED (144)
  for (const dipPct of [0.008, 0.015, 0.025, 0.04]) {
    for (const maxSO of [2, 3, 4]) {
      for (const tpPct of [0.012, 0.024, 0.04]) {
        for (const slPct of [0.025, 0.04]) {
          for (const entryRsi of [40, 50]) {
            add(
              "APOLLO_DCA_MARTINGALE_CAPPED",
              `DCA dip${round(dipPct * 100, 1)}% SO${maxSO} TP${round(tpPct * 100, 1)}% SL${round(slPct * 100, 1)}% R<${entryRsi}`,
              { dipPct, maxSO, tpPct, slPct, baseAlloc: 0.14, scale: 1.25, entryRsi },
              14
            );
          }
        }
      }
    }
  }

  // 3. APOLLO_TRAILING_TP_BREAKOUT (120)
  for (const lb of [10, 14, 20, 30, 48]) {
    for (const trailPct of [0.012, 0.022, 0.035]) {
      for (const atrMult of [1.5, 2.5]) {
        for (const alloc of [0.4, 0.85]) {
          for (const volFilter of [false, true]) {
            add(
              "APOLLO_TRAILING_TP_BREAKOUT",
              `Breakout D${lb} T${round(trailPct * 100, 1)}% ATR${atrMult} ${Math.round(alloc * 100)}%${volFilter ? " VolF" : ""}`,
              { lb, trailPct, atrMult, alloc, volFilter },
              Math.min(lb, 24)
            );
          }
        }
      }
    }
  }

  // 4. BOLLINGER_RSI_MEAN_REVERSION (108)
  for (const bbLen of [10, 20, 30]) {
    for (const bbStd of [1.6, 2.0, 2.5]) {
      for (const rsiLow of [28, 36]) {
        for (const slPct of [0.015, 0.025, 0.04]) {
          for (const exitMid of [true, false]) {
            add(
              "BOLLINGER_RSI_MEAN_REVERSION",
              `BB(${bbLen},${bbStd}) R<${rsiLow} SL${round(slPct * 100, 1)}%${exitMid ? " Mid" : " Top"}`,
              { bbLen, bbStd, rsiLen: 14, rsiLow, rsiHigh: exitMid ? 64 : 74, slPct, alloc: 0.65, exitMid },
              Math.min(bbLen, 20)
            );
          }
        }
      }
    }
  }

  // 5. DUAL_EMA_TREND_RIDER (160) — includes fast 1d-friendly [3,8] & [5,12] pairs
  for (const [fast, slow] of [
    [3, 8],
    [5, 12],
    [5, 20],
    [8, 21],
    [8, 34],
    [12, 34],
    [12, 50],
    [20, 50],
    [21, 89],
    [34, 100],
  ]) {
    for (const trailPct of [0.015, 0.025, 0.04, 0.065]) {
      for (const alloc of [0.4, 0.85]) {
        for (const slopeFilter of [false, true]) {
          add(
            "DUAL_EMA_TREND_RIDER",
            `EMA ${fast}/${slow} T${round(trailPct * 100, 1)}% ${Math.round(alloc * 100)}%${slopeFilter ? " Slope" : ""}`,
            { fast, slow, trailPct, slopeFilter, alloc },
            Math.min(slow, 24)
          );
        }
      }
    }
  }

  // 6. VWAP_ZSCORE_OSCILLATOR (81)
  for (const vwLen of [20, 48, 96]) {
    for (const entryZ of [1.2, 1.8, 2.4]) {
      for (const exitZ of [-0.1, 0.3, 0.8]) {
        for (const slPct of [0.015, 0.025, 0.04]) {
          add(
            "VWAP_ZSCORE_OSCILLATOR",
            `VWAP(${vwLen}) Z-${entryZ}/+${exitZ} SL${round(slPct * 100, 1)}%`,
            { vwLen, entryZ, exitZ, slPct, alloc: 0.65 },
            Math.min(vwLen, 24)
          );
        }
      }
    }
  }

  // 7. VOLATILITY_TARGET_REBALANCER (54)
  for (const volLen of [14, 28, 56]) {
    for (const targetVol of [0.2, 0.4, 0.65]) {
      for (const rebEvery of [1, 3, 6]) {
        for (const trendGate of [true, false]) {
          add(
            "VOLATILITY_TARGET_REBALANCER",
            `VolTgt(${volLen}) ${Math.round(targetVol * 100)}% R${rebEvery}${trendGate ? " TG" : ""}`,
            { volLen, targetVol, rebEvery, trendGate, maxAlloc: 0.8, band: 0.08 },
            Math.min(volLen, 24)
          );
        }
      }
    }
  }

  // 8. REGIME_HYBRID_APOLLO_PRO (96)
  for (const erLen of [14, 24]) {
    for (const erThresh of [0.28, 0.4, 0.52]) {
      for (const stepBps of [50, 100]) {
        for (const alloc of [0.35, 0.75]) {
          for (const [fast, slow] of [
            [3, 8],
            [8, 21],
            [12, 50],
            [20, 89],
          ]) {
            add(
              "REGIME_HYBRID_APOLLO_PRO",
              `Hybrid ER${erLen}>=${erThresh} G${stepBps} E${fast}/${slow} ${Math.round(alloc * 100)}%`,
              { erLen, erThresh, stepBps, fast, slow, alloc },
              16
            );
          }
        }
      }
    }
  }

  // 9. MICROSTRUCTURE_FLOW_SCALPER (72)
  for (const zLen of [20, 60]) {
    for (const zThresh of [0.8, 1.4, 2.0]) {
      for (const momBars of [2, 4]) {
        for (const [tpBps, slBps] of [
          [45, 25],
          [80, 42],
          [130, 65],
        ]) {
          for (const maxHold of [8, 24]) {
            add(
              "MICROSTRUCTURE_FLOW_SCALPER",
              `FlowZ(${zLen})>=${zThresh} M${momBars} ${tpBps}/${slBps}bp H${maxHold}`,
              { zLen, zThresh, momBars, minMomBps: 6, tpBps, slBps, maxHold, cooldown: 2, alloc: 0.7 },
              Math.min(zLen, 24)
            );
          }
        }
      }
    }
  }

  // 10. MTF_TREND_PULLBACK (72)
  for (const macroEma of [20, 50, 89]) {
    for (const pullEma of [5, 12, 20]) {
      for (const rsiTrig of [42, 52]) {
        for (const [tpPct, slPct] of [
          [0.018, 0.012],
          [0.032, 0.018],
          [0.055, 0.025],
          [0.08, 0.035],
        ]) {
          add(
            "MTF_TREND_PULLBACK",
            `Pullback M${macroEma}/P${pullEma} R<${rsiTrig} ${round(tpPct * 100, 1)}/${round(slPct * 100, 1)}%`,
            { macroEma, pullEma, rsiTrig, tpPct, slPct, alloc: 0.6 },
            Math.min(macroEma, 24)
          );
        }
      }
    }
  }

  return configs;
}

function computeSurvivalScore(row) {
  const retScore = clamp(row.netReturnPct, -30, 80) * 1.4;
  const oosScore = clamp(row.oosReturnPct, -25, 60) * 1.2;
  const alphaScore = clamp(row.alphaPct, -25, 60) * 0.65;
  const sharpeScore = clamp(row.sharpeRatio, -5, 10) * 4.5;
  const ddPenalty = row.maxDrawdownPct * 1.15;
  const compliantBonus = row.vetoDeskRiskCompliant ? 8 : -10;
  const oosPositiveBonus = row.oosReturnPct > 0 ? 7 : 0;
  const macroBonus =
    row.macroLongTermReturnPct !== null && row.macroLongTermReturnPct !== undefined
      ? clamp(row.macroLongTermReturnPct, -20, 60) * 0.35 + (row.macroMaxDrawdownPct <= 30 ? 4 : -4)
      : 0;
  return round(
    retScore + oosScore + alphaScore + sharpeScore - ddPenalty + compliantBonus + oosPositiveBonus + macroBonus,
    2
  );
}

async function main() {
  const tStart = Date.now();
  const mintsPath = path.join(ARCHIVE_DIR, "mints.txt");
  const mint0 = verifyMintZeroIsSol(mintsPath);
  console.log(`Verified mints.txt[0] = ${mint0}`);

  const dirFiles = fs.readdirSync(ARCHIVE_DIR);
  const candleFiles = dirFiles.filter((f) => f.startsWith("candles1m-") && f.endsWith(".v2.br")).sort();
  const tickFiles = dirFiles.filter((f) => f.startsWith("ticks-") && f.endsWith(".v2.br")).sort();
  console.log(`Found ${candleFiles.length} hourly candle files & ${tickFiles.length} hourly tick files.`);

  // 1. Decode all 569 hourly 1m SOL candle files
  const tDecode = Date.now();
  const rawBars = [];
  for (let i = 0; i < candleFiles.length; i++) {
    const buf = fs.readFileSync(path.join(ARCHIVE_DIR, candleFiles[i]));
    const rows = decodeSolCandlesV2(buf);
    for (let j = 0; j < rows.length; j++) rawBars.push(rows[j]);
  }
  const { cleanBars, rawCount, dedupCount, sanitizedOutlierBars, sanitizedCloseSpikes } = sanitize1mBars(rawBars);
  console.log(
    `Decoded ${candleFiles.length} candle files in ${Date.now() - tDecode}ms: raw=${rawCount}, dedup=${dedupCount}, clean=${cleanBars.length}, closeSpikes=${sanitizedCloseSpikes}, sanitizedOutliers=${sanitizedOutlierBars}`
  );
  if (cleanBars.length < 10_000) {
    throw new Error(`Insufficient 1m SOL bars decoded: ${cleanBars.length}`);
  }

  const windowStartIso = new Date(cleanBars[0].tsMs).toISOString();
  const windowEndIso = new Date(cleanBars[cleanBars.length - 1].tsMs).toISOString();
  const startPrice = cleanBars[0].c;
  const endPrice = cleanBars[cleanBars.length - 1].c;
  const apertureDays = round((cleanBars[cleanBars.length - 1].tsMs - cleanBars[0].tsMs) / 86_400_000, 1);

  // 2. Empirical 1ms tick latency edge benchmark on real ticks-*.v2.br
  const tLat = Date.now();
  const latencyProof = analyzeTickLatency(tickFiles);
  console.log(
    `Latency benchmark (${Date.now() - tLat}ms): files=${latencyProof.tickFilesSampled}, ticks=${latencyProof.totalSolTicksAnalyzed}, 1ms=${latencyProof.slippageByLatencyBps.ms1}bps, 250ms=${latencyProof.slippageByLatencyBps.ms250}bps, 1000ms=${latencyProof.slippageByLatencyBps.ms1000}bps`
  );

  // 3. Fetch optional Kraken macro verification OHLC for 4h (120d) and 1d (2y)
  const [macro4hBars, macro1dBars] = await Promise.all([
    fetchKrakenMacroOhlc(240),
    fetchKrakenMacroOhlc(1440),
  ]);
  const macroIndicators = {
    "4h": macro4hBars && macro4hBars.length >= 60 ? precomputeIndicators(macro4hBars, "4h") : null,
    "1d": macro1dBars && macro1dBars.length >= 60 ? precomputeIndicators(macro1dBars, "1d") : null,
  };
  const macroMeta = {
    "4h": macro4hBars
      ? {
          source: "kraken-ohlc-4h",
          bars: macro4hBars.length,
          days: round((macro4hBars[macro4hBars.length - 1].tsMs - macro4hBars[0].tsMs) / 86_400_000, 0),
          buyHoldPct: round(
            ((macro4hBars[macro4hBars.length - 1].c - macro4hBars[0].c) / macro4hBars[0].c) * 100,
            2
          ),
        }
      : null,
    "1d": macro1dBars
      ? {
          source: "kraken-ohlc-1d",
          bars: macro1dBars.length,
          days: round((macro1dBars[macro1dBars.length - 1].tsMs - macro1dBars[0].tsMs) / 86_400_000, 0),
          buyHoldPct: round(
            ((macro1dBars[macro1dBars.length - 1].c - macro1dBars[0].c) / macro1dBars[0].c) * 100,
            2
          ),
        }
      : null,
  };
  console.log("Macro verification:", macroMeta);

  // 4. Resample clean 1m bars into all 6 synchronized timeframes
  const tfBars = {};
  const tfInd = {};
  for (const tf of TIMEFRAMES) {
    tfBars[tf] = resampleBars(cleanBars, TF_MINUTES[tf]);
    tfInd[tf] = precomputeIndicators(tfBars[tf], tf);
    console.log(`Timeframe ${tf}: ${tfBars[tf].length} bars`);
  }

  // 5. Evaluate all configurations x 6 timeframes
  const configs = buildConfigGrid();
  const totalEvaluated = configs.length * TIMEFRAMES.length;
  console.log(`Evaluating ${configs.length} configs x ${TIMEFRAMES.length} timeframes = ${totalEvaluated} strategies...`);

  const slip1msRate = latencyProof.effectiveSlippage1msBps / 10_000;
  const allRowsByTf = { "1m": [], "5m": [], "15m": [], "1h": [], "4h": [], "1d": [] };
  const survivorsByTf = { "1m": [], "5m": [], "15m": [], "1h": [], "4h": [], "1d": [] };

  for (const tf of TIMEFRAMES) {
    const ind = tfInd[tf];
    const mInd = macroIndicators[tf] || null;
    const minTrades = TF_MIN_TRADES[tf];

    for (const cfg of configs) {
      const feeRate = (MAKER_FAMILIES.has(cfg.family) ? 2.5 : 4.5) / 10_000;
      const frictionRate = feeRate + slip1msRate;
      const sim = simulateConfig(ind, cfg, frictionRate);
      if (!sim) continue;

      let macroLongTermReturnPct = null;
      let macroMaxDrawdownPct = null;
      let macroSharpe = null;
      let macroDays = null;

      if (mInd) {
        const mSim = simulateConfig(mInd, cfg, frictionRate + 0.0004);
        if (mSim) {
          macroLongTermReturnPct = mSim.netReturnPct;
          macroMaxDrawdownPct = mSim.maxDrawdownPct;
          macroSharpe = mSim.sharpeRatio;
          macroDays = macroMeta[tf]?.days ?? null;
        }
      }

      const row = {
        id: `${tf.toUpperCase()}-${cfg.seqId}`,
        family: cfg.family,
        timeframe: tf,
        label: cfg.label,
        params: cfg.params,
        startingSol: STARTING_SOL,
        ...sim,
        macroLongTermReturnPct,
        macroMaxDrawdownPct,
        macroSharpe,
        macroDays,
        frictionBps: round(frictionRate * 10_000, 2),
      };
      row.survivalScore = computeSurvivalScore(row);
      allRowsByTf[tf].push(row);

      const macroBh = macroMeta[tf]?.buyHoldPct ?? null;
      const tradesOk = row.tradeCount >= minTrades;
      const perfOk =
        row.endingSol > STARTING_SOL ||
        (row.endingSol >= 990 && row.alphaPct >= 15 && row.maxDrawdownPct <= 12);
      const macroOk =
        macroMaxDrawdownPct === null ||
        (macroMaxDrawdownPct <= 35 &&
          macroBh !== null &&
          macroLongTermReturnPct > macroBh + 10);

      if (tradesOk && perfOk && macroOk) {
        survivorsByTf[tf].push(row);
      }
    }

    survivorsByTf[tf].sort((a, b) => b.survivalScore - a.survivalScore);
    allRowsByTf[tf].sort((a, b) => b.survivalScore - a.survivalScore);
    console.log(
      `TF ${tf}: evaluated=${allRowsByTf[tf].length}, qualified=${survivorsByTf[tf].length}, bestReturn=${allRowsByTf[tf][0]?.netReturnPct ?? 0}%, bestSol=${allRowsByTf[tf][0]?.endingSol ?? 0}`
    );
  }

  // 6. Select EXACTLY 500 surviving long-term strategies balanced across all 6 timeframes
  const selected = [];
  const selectedIds = new Set();
  const baseQuota = 80; // 6 x 80 = 480 reserved, fill remaining 20+ by top global survivalScore

  for (const tf of TIMEFRAMES) {
    const pool = survivorsByTf[tf].length > 0 ? survivorsByTf[tf] : allRowsByTf[tf];
    const take = Math.min(baseQuota, pool.length);
    for (let i = 0; i < take; i++) {
      const r = pool[i];
      if (!selectedIds.has(r.id)) {
        selected.push(r);
        selectedIds.add(r.id);
      }
    }
  }

  // Fill remaining slots up to 500 from remaining qualified survivors first, then global pool
  const remainingQualified = TIMEFRAMES.flatMap((tf) =>
    survivorsByTf[tf].filter((r) => !selectedIds.has(r.id))
  ).sort((a, b) => b.survivalScore - a.survivalScore);

  for (const r of remainingQualified) {
    if (selected.length >= 500) break;
    selected.push(r);
    selectedIds.add(r.id);
  }

  if (selected.length < 500) {
    const remainingAll = TIMEFRAMES.flatMap((tf) =>
      allRowsByTf[tf].filter((r) => !selectedIds.has(r.id))
    ).sort((a, b) => b.survivalScore - a.survivalScore);
    for (const r of remainingAll) {
      if (selected.length >= 500) break;
      selected.push(r);
      selectedIds.add(r.id);
    }
  }

  if (selected.length !== 500) {
    throw new Error(`Expected 500 strategies selected, got ${selected.length}`);
  }

  selected.sort((a, b) => b.survivalScore - a.survivalScore);
  const ranked500 = selected.map((r, idx) => ({ rank: idx + 1, ...r }));

  // Timeframe & Family summaries
  const timeframeSummary = TIMEFRAMES.map((tf) => {
    const rows = ranked500.filter((r) => r.timeframe === tf);
    const qualifiedTotal = survivorsByTf[tf].length;
    const oosPos = rows.filter((r) => r.oosReturnPct > 0).length;
    const compliant = rows.filter((r) => r.vetoDeskRiskCompliant).length;
    const best = rows[0] || null;
    return {
      timeframe: tf,
      barsAnalyzed: tfBars[tf].length,
      evaluatedCount: allRowsByTf[tf].length,
      qualifiedCount: qualifiedTotal,
      selectedCount: rows.length,
      oosPositiveRatePct: rows.length > 0 ? round((oosPos / rows.length) * 100, 1) : 0,
      vetoDeskCompliantRatePct: rows.length > 0 ? round((compliant / rows.length) * 100, 1) : 0,
      bestStrategyId: best?.id ?? null,
      bestEndingSol: best?.endingSol ?? 0,
      bestNetReturnPct: best?.netReturnPct ?? 0,
      bestOosReturnPct: best?.oosReturnPct ?? 0,
      bestMaxDrawdownPct: best?.maxDrawdownPct ?? 0,
      macroSource: macroMeta[tf]?.source ?? null,
      macroDays: macroMeta[tf]?.days ?? null,
      macroBuyHoldPct: macroMeta[tf]?.buyHoldPct ?? null,
    };
  });

  const familySummary = FAMILIES.map((fam) => {
    const rows = ranked500.filter((r) => r.family === fam);
    const avgRet = rows.length > 0 ? rows.reduce((s, r) => s + r.netReturnPct, 0) / rows.length : 0;
    const best = rows[0] || null;
    return {
      family: fam,
      selectedCount: rows.length,
      avgReturnPct: round(avgRet, 2),
      bestStrategyId: best?.id ?? null,
      bestEndingSol: best?.endingSol ?? 0,
      bestTimeframe: best?.timeframe ?? null,
    };
  }).sort((a, b) => b.selectedCount - a.selectedCount || b.avgReturnPct - a.avgReturnPct);

  const totalQualified = TIMEFRAMES.reduce((s, tf) => s + survivorsByTf[tf].length, 0);
  const archiveProofHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        asset: "SOL-USD",
        mint: WSOL,
        candleFiles: candleFiles.length,
        cleanBars: cleanBars.length,
        windowStartIso,
        windowEndIso,
        ticksAnalyzed: latencyProof.totalSolTicksAnalyzed,
        ids: ranked500.map((r) => `${r.id}:${r.endingSol}`),
      })
    )
    .digest("hex");

  const metadata = {
    asset: "SOL-USD",
    mint: WSOL,
    archiveSource: "RPC Fast Aperture 1ms Tick Archive (local backup-cold-e)",
    candleFilesDecoded: candleFiles.length,
    tickFilesTotal: tickFiles.length,
    raw1mBars: rawCount,
    clean1mBars: cleanBars.length,
    sanitizedOutlierBars,
    windowStartIso,
    windowEndIso,
    apertureDays,
    startPriceUsd: round(startPrice, 4),
    endPriceUsd: round(endPrice, 4),
    buyHoldReturnPct: round(((endPrice - startPrice) / startPrice) * 100, 2),
    startingCapitalSol: STARTING_SOL,
    totalStrategiesEvaluated: totalEvaluated,
    totalQualifiedSurvivors: totalQualified,
    selectedSurvivorsCount: ranked500.length,
    vetoDeskCompliantInTop500: ranked500.filter((r) => r.vetoDeskRiskCompliant).length,
    oosPositiveInTop500: ranked500.filter((r) => r.oosReturnPct > 0).length,
    computeTimeMs: Date.now() - tStart,
    archiveProofHash,
    generatedAt: new Date().toISOString(),
  };

  const fullPayload = {
    metadata,
    latencyProof,
    timeframeSummary,
    familySummary,
    strategies: ranked500,
  };

  fs.mkdirSync(path.dirname(OUT_RESEARCH), { recursive: true });
  fs.mkdirSync(path.dirname(OUT_WORKER), { recursive: true });
  fs.writeFileSync(OUT_RESEARCH, JSON.stringify(fullPayload, null, 2));

  // Compact worker bundle (strip verbose params object down to compact fields? Keep params so UI shows full details!)
  const workerPayload = {
    metadata,
    latencyProof,
    timeframeSummary,
    familySummary,
    strategies: ranked500,
  };
  const compactJson = JSON.stringify(workerPayload);
  fs.writeFileSync(OUT_WORKER, compactJson);

  console.log(`\nDONE in ${metadata.computeTimeMs}ms`);
  console.log(`Archive Proof SHA-256: ${archiveProofHash}`);
  console.log(`Total Evaluated: ${totalEvaluated} | Total Qualified: ${totalQualified} | Selected: ${ranked500.length}`);
  console.log(`VetoDesk Compliant (MaxDD<=15%): ${metadata.vetoDeskCompliantInTop500}/500 | OOS Positive: ${metadata.oosPositiveInTop500}/500`);
  console.log(`Research JSON: ${OUT_RESEARCH}`);
  console.log(`Worker JSON: ${OUT_WORKER} (${(compactJson.length / 1024).toFixed(1)} KB)`);
  console.log(`Rank #1: ${ranked500[0].id} (${ranked500[0].timeframe}) ${ranked500[0].endingSol} SOL (${ranked500[0].netReturnPct}%, OOS ${ranked500[0].oosReturnPct}%, MaxDD ${ranked500[0].maxDrawdownPct}%)`);
}

main().catch((err) => {
  console.error("Backtest failed:", err);
  process.exit(1);
});
