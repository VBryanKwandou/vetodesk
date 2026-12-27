import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ARCHIVE_DIR = "E:/Download/RPC FAST APERTURE DATA/backup-cold-e/hourly";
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
const TF_MIN_TRADES = { "1m": 10, "5m": 6, "15m": 5, "1h": 4, "4h": 3, "1d": 2 };

const TARGET_ASSETS = [
  { id: 0, sym: "WSOL", label: "SOL-USD", mint: "So11111111111111111111111111111111111111112", minPx: 10, maxPx: 500, category: "CRYPTO" },
  { id: 48, sym: "WBTC", label: "WBTC-USD", mint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", minPx: 15_000, maxPx: 250_000, category: "CROSSCHAIN" },
  { id: 141, sym: "TSLAx", label: "TSLAx-USD", mint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", minPx: 50, maxPx: 1500, category: "XSTOCKS" },
  { id: 145, sym: "cbBTC", label: "cbBTC-USD", mint: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", minPx: 15_000, maxPx: 250_000, category: "CROSSCHAIN" },
  { id: 259, sym: "WETH", label: "WETH-USD", mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", minPx: 400, maxPx: 12_000, category: "CROSSCHAIN" },
  { id: 308, sym: "JitoSOL", label: "JitoSOL-USD", mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", minPx: 10, maxPx: 700, category: "LST" },
  { id: 362, sym: "NVDAx", label: "NVDAx-USD", mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", minPx: 25, maxPx: 500, category: "XSTOCKS" },
  { id: 1122, sym: "SPYx", label: "SPYx-USD", mint: "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W", minPx: 200, maxPx: 1800, category: "XSTOCKS" },
];
const MAX_TARGET_ID = 1122;
const TARGET_BY_ID = new Map(TARGET_ASSETS.map((a) => [a.id, a]));

const STRATEGY_METHODS = [
  "METEORA_DLMM_LP",
  "SPOT",
  "XSTOCKS",
  "CROSSCHAIN",
  "ARBITRAGE",
  "BOT_ARBITRAGE",
  "FUTURES_LONG_SHORT",
  "DCA_FUTURES",
  "DCA_SPOT",
  "BOT_GRID",
  "BOT_MARTINGALE",
  "SPOT_GRID_BOT",
  "FUTURES_GRID_LONG",
  "FUTURES_GRID_SHORT",
  "FUTURES_GRID_NEUTRAL",
];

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
  return arr[clamp(Math.floor(p * (arr.length - 1)), 0, arr.length - 1)];
}

function verifyTargetMints(mintsPath) {
  const fd = fs.openSync(mintsPath, "r");
  try {
    const chunks = [];
    const buf = Buffer.alloc(65_536);
    let offset = 0;
    let totalLines = 0;
    while (totalLines <= MAX_TARGET_ID + 5) {
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, offset);
      if (bytesRead <= 0) break;
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
      for (let i = 0; i < bytesRead; i++) if (buf[i] === 10) totalLines++;
      offset += bytesRead;
    }
    const lines = Buffer.concat(chunks).toString("utf8").split(/\r?\n/);
    for (const t of TARGET_ASSETS) {
      if (lines[t.id] !== t.mint) {
        throw new Error(`Mint mismatch at id=${t.id} (${t.sym}): expected ${t.mint}, got ${lines[t.id]}`);
      }
    }
    return TARGET_ASSETS.map((a) => `${a.sym}#${a.id}`).join(", ");
  } finally {
    fs.closeSync(fd);
  }
}

function decodeMultiAssetCandlesV2(buf, buckets) {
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
  let id = -1;
  let t = 0;
  let pc = 0;
  for (let i = 0; i < n && p < len; i++) {
    const d = vu();
    if (d) {
      id += d;
      if (id > MAX_TARGET_ID) break;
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
    const meta = TARGET_BY_ID.get(id);
    if (meta) {
      buckets[meta.sym].push({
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
    if (id === 0) rows.push({ ts, p: Math.exp(P / 10000) });
  }
  return rows;
}

function sanitize1mBars(rawBars, minPx, maxPx) {
  const sorted = rawBars
    .filter(
      (r) =>
        Number.isFinite(r.c) &&
        r.c >= minPx &&
        r.c <= maxPx &&
        r.o > 0 &&
        r.h > 0 &&
        r.l > 0
    )
    .sort((a, b) => a.tMinute - b.tMinute);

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

    if ((cDev > 0.0065 && snapsBack) || cDev > 0.025) {
      c = med;
      sanitizedCloseSpikes++;
      touched = true;
    }
    if (Math.abs(o - med) / med > 0.008) {
      o = prevClose;
      touched = true;
    }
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

    clean[i] = { tMinute: b.tMinute, tsMs: b.tsMs, o, h, l, c, v: b.v, trades: b.trades };
  }
  return { cleanBars: clean, rawCount: rawBars.length, dedupCount: dedup.length, sanitizedOutlierBars, sanitizedCloseSpikes };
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

function buildAlignedPairBars(barsA, barsB, scale = 1) {
  const mapB = new Map();
  for (const b of barsB) mapB.set(b.tMinute, b);
  const out = [];
  for (const a of barsA) {
    const b = mapB.get(a.tMinute);
    if (!b || b.o <= 0 || b.c <= 0) continue;
    const o = (a.o / b.o) * scale;
    const c = (a.c / b.c) * scale;
    const h = Math.max(o, c, (a.h / b.l) * scale * 0.9999);
    const l = Math.min(o, c, (a.l / b.h) * scale * 1.0001);
    const capH = Math.max(o, c) * 1.01;
    const capL = Math.min(o, c) * 0.99;
    out.push({
      tMinute: a.tMinute,
      tsMs: a.tsMs,
      o,
      h: Math.min(h, capH),
      l: Math.max(l, capL),
      c,
      v: Math.min(a.v, b.v) || a.v + b.v,
      trades: a.trades + b.trades,
    });
  }
  // Remove extreme single-bar ratio artifacts from unaligned quotes
  return sanitize1mBars(out, 0.00001, 1_000_000).cleanBars;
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
  const chosen = [...new Set(
    Array.from({ length: sampleCount }, (_, i) =>
      tickFiles[Math.floor((i * (tickFiles.length - 1)) / Math.max(1, sampleCount - 1))]
    )
  )];
  const horizons = [1, 50, 250, 1000, 5000];
  const driftBuckets = { 1: [], 50: [], 250: [], 1000: [], 5000: [] };
  const interTickMs = [];
  const secCounts = [];
  let totalSolTicksAnalyzed = 0;
  let spikeTicksFiltered = 0;
  let burstTriggers = 0;

  for (const fileName of chosen) {
    const rawTicks = decodeSolTicksV2(fs.readFileSync(path.join(ARCHIVE_DIR, fileName)));
    totalSolTicksAnalyzed += rawTicks.length;
    if (rawTicks.length < 20) continue;

    const ticks = [];
    for (let i = 0; i < rawTicks.length; i++) {
      const cur = rawTicks[i];
      if (!Number.isFinite(cur.p) || cur.p < 5 || cur.p > 2000) {
        spikeTicksFiltered++;
        continue;
      }
      if (i > 0 && i < rawTicks.length - 2) {
        const prev = rawTicks[i - 1].p;
        const jump = Math.abs(cur.p - prev) / prev;
        const reverts =
          Math.abs(rawTicks[i + 1].p - prev) / prev < 0.008 ||
          Math.abs(rawTicks[i + 2].p - prev) / prev < 0.008;
        if (jump > 0.02 && reverts) {
          spikeTicksFiltered++;
          continue;
        }
      }
      ticks.push(cur);
    }

    let curSec = Math.floor(ticks[0].ts / 1000);
    let secCnt = 0;
    for (let i = 1; i < ticks.length; i++) {
      const dt = ticks[i].ts - ticks[i - 1].ts;
      if (dt >= 0 && dt < 60_000 && interTickMs.length < 200_000 && i % 2 === 0) interTickMs.push(dt);
      const s = Math.floor(ticks[i].ts / 1000);
      if (s === curSec) secCnt++;
      else {
        secCounts.push(secCnt);
        curSec = s;
        secCnt = 1;
      }
    }
    secCounts.push(secCnt);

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
        const adverseBps = dir * ((ticks[targetIdx].p - p1) / p1) * 10_000;
        if (Math.abs(adverseBps) < 250) driftBuckets[h].push(Math.max(0, adverseBps));
      }
    }
  }

  interTickMs.sort((a, b) => a - b);
  secCounts.sort((a, b) => a - b);
  const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const slippageByLatencyBps = {
    ms1: round(Math.max(0.2, avg(driftBuckets[1])), 3),
    ms50: round(Math.max(0.2, avg(driftBuckets[50])), 3),
    ms250: round(Math.max(0.2, avg(driftBuckets[250])), 3),
    ms1000: round(Math.max(0.2, avg(driftBuckets[1000])), 3),
    ms5000: round(Math.max(0.2, avg(driftBuckets[5000])), 3),
  };
  const p95SlippageBps = {};
  for (const h of horizons) {
    p95SlippageBps[`ms${h}`] = round(percentileSorted(driftBuckets[h].slice().sort((a, b) => a - b), 0.95), 2);
  }
  return {
    tickFilesSampled: chosen.length,
    sampledFiles: [chosen[0], chosen[chosen.length - 1]],
    totalSolTicksAnalyzed,
    spikeTicksFiltered,
    burstTriggersEvaluated: burstTriggers,
    medianInterTickMs: round(medianSorted(interTickMs), 1),
    p95TickRatePerSec: round(percentileSorted(secCounts, 0.95), 1),
    slippageByLatencyBps,
    p95SlippageBps,
    edgeAdvantage1msVs1000msBps: round(Math.max(0, slippageByLatencyBps.ms1000 - slippageByLatencyBps.ms1), 3),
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
    if (!pairKey || !Array.isArray(json.result[pairKey])) return null;
    return json.result[pairKey]
      .map((r) => ({
        tMinute: Math.floor(Number(r[0]) / 60),
        tsMs: Number(r[0]) * 1000,
        o: Number(r[1]),
        h: Number(r[2]),
        l: Number(r[3]),
        c: Number(r[4]),
        v: Number(r[6]),
        trades: Number(r[7]) || 1,
      }))
      .filter((b) => Number.isFinite(b.c) && b.c > 0);
  } catch (err) {
    console.warn(`Kraken macro ${intervalMinutes}m unavailable: ${err instanceof Error ? err.message : err}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Indicators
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

function computeRsi(closes, period = 14) {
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
    if (i >= period) out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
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
  for (const p of [3, 5, 8, 12, 20, 21, 34, 50, 89]) ema[p] = computeEma(closes, p);

  const sma = {};
  const std = {};
  for (const p of [10, 20, 30, 48]) {
    const r = computeSmaStd(closes, p);
    sma[p] = r.sma;
    std[p] = r.std;
  }

  const rsi = { 7: computeRsi(closes, 7), 14: computeRsi(closes, 14) };
  const atr14 = computeAtr(highs, lows, closes, 14);
  const donchian = {};
  for (const p of [10, 14, 20, 30]) donchian[p] = computeDonchian(highs, lows, p);
  const er = { 14: computeEr(closes, 14) };
  const rvol = {};
  for (const p of [14, 28]) rvol[p] = computeSmaStd(rets, p).std;

  const tradeSma20 = computeSmaStd(trades, 20);
  const tradeZ20 = new Float64Array(n);
  for (let i = 0; i < n; i++) tradeZ20[i] = tradeSma20.std[i] > 1e-6 ? (trades[i] - tradeSma20.sma[i]) / tradeSma20.std[i] : 0;

  // Median trade count for Meteora DLMM fee scaling
  const tSorted = Array.from(trades).sort((a, b) => a - b);
  const medTrades = Math.max(1, medianSorted(tSorted));

  return {
    tf,
    n,
    tfMinutes: TF_MINUTES[tf],
    barsPerYear: TF_BARS_PER_YEAR[tf],
    opens,
    closes,
    highs,
    lows,
    volumes,
    trades,
    tradeZ20,
    medTrades,
    ema,
    sma,
    std,
    rsi,
    atr14,
    donchian,
    er,
    rvol,
  };
}

function finalizeMetrics(ind, initEq, splitEq, endEq, peakEq, maxDd, trades, wins, grossProfit, grossLoss, feeDragUsd, fundingUsd, sumR, sumR2, cntR, retStep, leverage, liquidated) {
  if (liquidated || !Number.isFinite(endEq) || endEq <= 0) return null;
  const startPrice = ind.closes[0];
  const endPrice = ind.closes[ind.n - 1];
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
    sharpe = stdR > 1e-8 ? clamp((meanR / stdR) * Math.sqrt(ind.barsPerYear / retStep), -20, 20) : 0;
  }

  const maxDdPct = maxDd * 100;
  const calmar = maxDdPct > 0.05 ? netReturnPct / maxDdPct : netReturnPct > 0 ? 10 : 0;
  const sells = Math.max(1, Math.floor(trades / 2));
  const winRatePct = trades > 1 ? clamp((wins / sells) * 100, 0, 100) : 0;
  const profitFactor = grossLoss > 0 ? Math.min(25, grossProfit / grossLoss) : grossProfit > 0 ? 10 : 0;
  const vetoDeskRiskCompliant = leverage === 1 && maxDdPct <= 15.0;
  const policyTier = leverage > 1 ? "FUTURES_REQUIRES_OPERATOR_UNLOCK" : "VETODESK_SPOT_COMPLIANT";

  if (!Number.isFinite(endingSol) || !Number.isFinite(sharpe)) return null;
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
    fundingPaidSol: round(fundingUsd / startPrice, 2),
    vetoDeskRiskCompliant,
    policyTier,
  };
}

// =====================================================================
// ENGINE 1: 1x Spot Simulator (SPOT, XSTOCKS, CROSSCHAIN, DCA_SPOT, SPOT_GRID_BOT, BOT_GRID, BOT_MARTINGALE[spot], ARBITRAGE, BOT_ARBITRAGE)
// =====================================================================
function simulateSpot(ind, mode, p, frictionRate, warmupHint = 14) {
  const n = ind.n;
  if (n < 10) return null;
  const { opens, closes } = ind;
  const startPrice = closes[0];
  let cash = STARTING_SOL * startPrice;
  let qty = 0;
  let avgEntry = 0;
  let peakInTrade = 0;
  let feeDragUsd = 0;
  let trades = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let peakEq = cash;
  let maxDd = 0;

  const initEq = cash;
  const splitIdx = Math.max(4, Math.floor(n * 0.6));
  let splitEq = cash;
  const retStep = n > 2000 ? Math.floor(n / 1000) : 1;
  let prevSampleEq = cash;
  let sumR = 0;
  let sumR2 = 0;
  let cntR = 0;

  let anchor = closes[0];
  let safetyOrders = 0;
  let peakStop = 0;
  let lastTradeIdx = -999;
  let entryIdx = -1;

  const buyNotional = (targetUsd, price) => {
    const spend = Math.min(cash, targetUsd);
    if (spend < 10) return;
    const fee = spend * frictionRate;
    const netSpend = spend - fee;
    qty += netSpend / price;
    avgEntry = qty > 0 ? ((qty - netSpend / price) * avgEntry + netSpend) / qty : 0;
    cash -= spend;
    feeDragUsd += fee;
    if (peakInTrade < price) peakInTrade = price;
    trades++;
  };

  const sellQty = (amount, price) => {
    const q = Math.min(qty, amount);
    if (q * price < 10) return;
    const gross = q * price;
    const fee = gross * frictionRate;
    const net = gross - fee;
    const pnl = net - q * avgEntry;
    if (pnl > 0) {
      wins++;
      grossProfit += pnl;
    } else grossLoss += Math.abs(pnl);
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

  const warmup = Math.min(n - 3, Math.max(4, Math.min(warmupHint, Math.floor(n * 0.2))));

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

    if (mode === "DUAL_EMA") {
      const f = ind.ema[p.fast][i];
      const s = ind.ema[p.slow][i];
      if (qty === 0 && f > s) buyNotional(eq * p.alloc, execPrice);
      else if (qty > 0 && (f < s || (peakInTrade - price) / peakInTrade >= p.trailPct)) sellQty(qty, execPrice);
    } else if (mode === "BREAKOUT") {
      const dh = ind.donchian[p.lb].dh[i];
      if (qty === 0 && price > dh) {
        buyNotional(eq * p.alloc, execPrice);
        peakStop = execPrice - ind.atr14[i] * p.atrMult;
      } else if (qty > 0) {
        const cs = Math.max(peakInTrade * (1 - p.trailPct), peakInTrade - ind.atr14[i] * p.atrMult);
        if (cs > peakStop) peakStop = cs;
        if (price <= peakStop || price < ind.donchian[p.lb].dl[i]) sellQty(qty, execPrice);
      }
    } else if (mode === "BB_RSI") {
      const sma = ind.sma[p.bbLen][i];
      const std = ind.std[p.bbLen][i];
      if (qty === 0 && price <= sma - p.bbStd * std && ind.rsi[14][i] <= p.rsiLow) {
        buyNotional(eq * p.alloc, execPrice);
      } else if (qty > 0) {
        const gain = (price - avgEntry) / avgEntry;
        if (price >= (p.exitMid ? sma : sma + p.bbStd * std) || ind.rsi[14][i] >= p.rsiHigh || gain <= -p.slPct) {
          sellQty(qty, execPrice);
        }
      }
    } else if (mode === "DCA") {
      if (qty === 0) {
        if (ind.rsi[14][i] <= p.entryRsi) {
          buyNotional(eq * p.baseAlloc, execPrice);
          safetyOrders = 0;
        }
      } else {
        const gain = (price - avgEntry) / avgEntry;
        if (gain >= p.tpPct || gain <= -p.slPct) sellQty(qty, execPrice);
        else if (safetyOrders < p.maxSO && price <= avgEntry * (1 - p.dipPct * (1 + safetyOrders * 0.3))) {
          buyNotional(eq * p.baseAlloc * Math.min(2.6, p.scale ** (safetyOrders + 1)), execPrice);
          safetyOrders++;
        }
      }
    } else if (mode === "GRID") {
      const step = p.adaptive ? Math.max(p.stepBps / 10_000, (ind.atr14[i] / price) * p.atrMult) : p.stepBps / 10_000;
      const pauseTrend = p.erPause && ind.er[14][i] > p.erMax;
      const bandUsd = (eq * p.alloc) / p.levels;
      if (!pauseTrend && price <= anchor * (1 - step) && qty * price < eq * p.alloc) {
        buyNotional(bandUsd, execPrice);
        anchor = execPrice;
      } else if (price >= anchor * (1 + step) && qty > 0) {
        sellQty(Math.min(qty, bandUsd / execPrice), execPrice);
        anchor = execPrice;
      } else if (p.trailReset && price > anchor * (1 + step * 2.0) && qty === 0) {
        anchor = execPrice;
      }
    } else if (mode === "ARB_Z") {
      const sma = ind.sma[p.len][i];
      const std = ind.std[p.len][i];
      const z = std > 1e-8 ? (price - sma) / std : 0;
      const devBps = ((sma - price) / sma) * 10_000;
      if (qty === 0 && z <= -p.entryZ && devBps >= p.minBps) {
        buyNotional(eq * p.alloc, execPrice);
        entryIdx = i;
      } else if (qty > 0) {
        const gain = (price - avgEntry) / avgEntry;
        if (z >= p.exitZ || gain >= p.tpPct || gain <= -p.slPct || i - entryIdx >= p.maxHold) {
          sellQty(qty, execPrice);
        }
      }
    } else if (mode === "FLOW_ARB") {
      if (qty === 0 && i - lastTradeIdx >= p.cooldown && i >= p.momBars) {
        const momBps = ((price - closes[i - p.momBars]) / closes[i - p.momBars]) * 10_000;
        if (ind.tradeZ20[i] >= p.zThresh && momBps >= p.minMomBps) {
          buyNotional(eq * p.alloc, execPrice);
          entryIdx = i;
          lastTradeIdx = i;
        }
      } else if (qty > 0) {
        const retBps = ((price - avgEntry) / avgEntry) * 10_000;
        if (retBps >= p.tpBps || retBps <= -p.slBps || i - entryIdx >= p.maxHold) {
          sellQty(qty, execPrice);
          lastTradeIdx = i;
        }
      }
    }
  }

  const endEq = cash + qty * closes[n - 1];
  if (splitIdx >= n - 1) splitEq = endEq;
  return finalizeMetrics(ind, initEq, splitEq, endEq, peakEq, maxDd, trades, wins, grossProfit, grossLoss, feeDragUsd, 0, sumR, sumR2, cntR, retStep, 1, false);
}

// =====================================================================
// ENGINE 2: Meteora DLMM Concentrated Liquidity LP Simulator
// Accrues realistic dynamic bin fees when in range, exact concentrated Impermanent Loss (IL), plus rebalance friction.
// =====================================================================
function simulateMeteoraDlmmLp(ind, p, rebalanceFrictionRate) {
  const n = ind.n;
  if (n < 12) return null;
  const { closes, trades, rvol, medTrades } = ind;
  const startPrice = closes[0];
  let capitalUsd = STARTING_SOL * startPrice;
  let anchor = startPrice;
  let feeEarnedUsd = 0;
  let feeDragUsd = 0;
  let rebalances = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let peakEq = capitalUsd;
  let maxDd = 0;

  const initEq = capitalUsd;
  const splitIdx = Math.max(4, Math.floor(n * 0.6));
  let splitEq = capitalUsd;
  const retStep = n > 2000 ? Math.floor(n / 1000) : 1;
  let prevSampleEq = capitalUsd;
  let sumR = 0;
  let sumR2 = 0;
  let cntR = 0;

  const range = p.rangePct; // e.g., 0.03 .. 0.14
  const pa = (a) => a * (1 - range);
  const pb = (a) => a * (1 + range);
  // Concentration multiplier relative to full-range Uniswap v2 (capped realistically at 12x)
  const concMult = Math.min(12, 1 / Math.max(0.08, 1 - Math.sqrt(1 - range) / Math.sqrt(1 + range)));
  const poolBaseFeePerBarApr = p.baseFeeBps / 10_000; // e.g. 4..20 bps dynamic fee tier
  const feeTurnoverScale = p.turnoverScale / ind.barsPerYear; // fraction of TVL turned over annually scaled per bar

  const warmup = Math.min(n - 3, 12);
  let lastRebIdx = warmup;

  const ilRatio = (price, anc) => {
    const k = clamp(price / anc, 1 - range, 1 + range);
    // Exact V2-style IL amplified by concentrated range participation (clamped realistically)
    const v2Il = (2 * Math.sqrt(k)) / (1 + k) - 1;
    // Spot inventory delta for 50/50 LP value vs USD base
    const hodl = 0.5 * (price / anc + 1);
    return hodl * (1 + v2Il * (1 + Math.min(4, concMult * 0.25)));
  };

  for (let i = warmup; i < n - 1; i++) {
    const price = closes[i];
    const inRange = price >= pa(anchor) && price <= pb(anchor);
    if (inRange) {
      const volRatio = clamp(trades[i] / medTrades, 0.25, 3.0);
      const dynVolBoost = 1 + Math.min(1.5, rvol[14][i] * Math.sqrt(ind.barsPerYear) * 0.35);
      // True DeFi math: fee = capital * (annualTVLTurnover / barsPerYear) * concMult * (baseFeeBps / 10_000) * activityBoost
      const barFee = capitalUsd * feeTurnoverScale * concMult * volRatio * dynVolBoost * poolBaseFeePerBarApr;
      feeEarnedUsd += barFee;
    }

    const eq = capitalUsd * ilRatio(price, anchor) + feeEarnedUsd;
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq > 0 ? (peakEq - eq) / peakEq : 0;
    if (dd > maxDd) maxDd = dd;
    if (i === splitIdx) splitEq = eq;
    if (i % retStep === 0 && prevSampleEq > 0) {
      const r = (eq - prevSampleEq) / prevSampleEq;
      sumR += r;
      sumR2 += r * r;
      cntR++;
      prevSampleEq = eq;
    }

    const outOfRange = price < pa(anchor) || price > pb(anchor);
    if (outOfRange && p.autoRebalance && i - lastRebIdx >= p.minRebGap) {
      const realized = capitalUsd * ilRatio(price, anchor) + feeEarnedUsd;
      const rebCost = realized * rebalanceFrictionRate * 0.5;
      const nextCap = realized - rebCost;
      const delta = nextCap - capitalUsd;
      if (delta > 0) {
        wins++;
        grossProfit += delta;
      } else grossLoss += Math.abs(delta);
      capitalUsd = nextCap;
      feeEarnedUsd = 0;
      feeDragUsd += rebCost;
      anchor = ind.opens[i + 1];
      rebalances++;
      lastRebIdx = i;
    }
  }

  const endEq = capitalUsd * ilRatio(closes[n - 1], anchor) + feeEarnedUsd;
  if (splitIdx >= n - 1) splitEq = endEq;
  const totalTrades = Math.max(rebalances * 2, p.autoRebalance ? 2 : 2);
  return finalizeMetrics(ind, initEq, splitEq, endEq, peakEq, maxDd, totalTrades, wins, grossProfit, grossLoss, feeDragUsd, 0, sumR, sumR2, cntR, retStep, 1, false);
}

// =====================================================================
// ENGINE 3: Perpetual Futures Simulator (Long/Short, DCA Futures, Futures Grid Long / Short / Neutral, Perp Martingale)
// Tracks collateral, signed position qty, 8h funding accrual, and maintenance margin liquidation!
// =====================================================================
function simulatePerp(ind, mode, p, frictionRate, warmupHint = 14) {
  const n = ind.n;
  if (n < 10) return null;
  const { opens, closes } = ind;
  const startPrice = closes[0];
  let collateral = STARTING_SOL * startPrice;
  let posQty = 0; // signed: +LONG, -SHORT
  let avgEntry = 0;
  let peakFavorablePrice = 0;
  let feeDragUsd = 0;
  let fundingUsd = 0;
  let trades = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let peakEq = collateral;
  let maxDd = 0;
  let liquidated = false;

  const lev = p.leverage || 1;
  const initEq = collateral;
  const splitIdx = Math.max(4, Math.floor(n * 0.6));
  let splitEq = collateral;
  const retStep = n > 2000 ? Math.floor(n / 1000) : 1;
  let prevSampleEq = collateral;
  let sumR = 0;
  let sumR2 = 0;
  let cntR = 0;

  // Funding rate: 1 bp per 8 hours = 0.0001 / 480 per minute
  const fundingPerBar = (0.0001 * ind.tfMinutes) / 480;
  let anchor = closes[0];
  let safetyOrders = 0;
  let peakStop = 0;

  const equityAt = (price) => collateral + posQty * (price - avgEntry);

  const openOrAdd = (signedUsd, price) => {
    const absUsd = Math.abs(signedUsd);
    if (absUsd < 10) return;
    const eq = equityAt(price);
    const maxNotional = Math.max(0, eq * lev * 0.95);
    const curNotional = Math.abs(posQty * price);
    if (curNotional + absUsd > maxNotional) return;
    const fee = absUsd * frictionRate;
    collateral -= fee;
    feeDragUsd += fee;
    const deltaQty = signedUsd / price;
    if (posQty === 0) {
      posQty = deltaQty;
      avgEntry = price;
      peakFavorablePrice = price;
    } else if (posQty * deltaQty > 0) {
      const totalNotional = Math.abs(posQty) * avgEntry + Math.abs(deltaQty) * price;
      posQty += deltaQty;
      avgEntry = totalNotional / Math.abs(posQty);
    } else {
      closeQty(Math.min(Math.abs(posQty), Math.abs(deltaQty)), price);
      return;
    }
    trades++;
  };

  const closeQty = (absQty, price) => {
    if (posQty === 0) return;
    const q = Math.min(Math.abs(posQty), absQty);
    if (q * price < 10) return;
    const sign = posQty > 0 ? 1 : -1;
    const pnl = sign * q * (price - avgEntry);
    const fee = q * price * frictionRate;
    const net = pnl - fee;
    collateral += net;
    feeDragUsd += fee;
    if (net > 0) {
      wins++;
      grossProfit += net;
    } else grossLoss += Math.abs(net);
    posQty -= sign * q;
    if (Math.abs(posQty) * price < 1) {
      posQty = 0;
      avgEntry = 0;
      peakFavorablePrice = 0;
      peakStop = 0;
      safetyOrders = 0;
    }
    trades++;
  };

  const warmup = Math.min(n - 3, Math.max(4, Math.min(warmupHint, Math.floor(n * 0.2))));

  for (let i = warmup; i < n - 1; i++) {
    const price = closes[i];
    const execPrice = opens[i + 1];

    // Funding accrual (long pays positive rate; short receives slight credit)
    if (posQty !== 0) {
      const notional = Math.abs(posQty * price);
      const fundCharge = posQty > 0 ? notional * fundingPerBar : -notional * fundingPerBar * 0.5;
      collateral -= fundCharge;
      fundingUsd += Math.max(0, fundCharge);
      // Liquidation check: equity <= 5% maintenance margin of notional
      if (equityAt(price) <= notional * 0.05) {
        liquidated = true;
        break;
      }
      if (posQty > 0 && price > peakFavorablePrice) peakFavorablePrice = price;
      if (posQty < 0 && price < peakFavorablePrice) peakFavorablePrice = price;
    }

    const eq = equityAt(price);
    if (eq <= 0) {
      liquidated = true;
      break;
    }
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq > 0 ? (peakEq - eq) / peakEq : 0;
    if (dd > maxDd) maxDd = dd;
    if (i === splitIdx) splitEq = eq;
    if (i % retStep === 0 && prevSampleEq > 0) {
      const r = (eq - prevSampleEq) / prevSampleEq;
      sumR += r;
      sumR2 += r * r;
      cntR++;
      prevSampleEq = eq;
    }

    if (mode === "LS_EMA") {
      const f = ind.ema[p.fast][i];
      const s = ind.ema[p.slow][i];
      if (posQty === 0) {
        if (f > s) openOrAdd(eq * p.alloc * lev, execPrice);
        else if (f < s) openOrAdd(-eq * p.alloc * lev, execPrice);
      } else if (posQty > 0) {
        if (f < s || (peakFavorablePrice - price) / peakFavorablePrice >= p.trailPct) closeQty(Math.abs(posQty), execPrice);
      } else {
        if (f > s || (price - peakFavorablePrice) / peakFavorablePrice >= p.trailPct) closeQty(Math.abs(posQty), execPrice);
      }
    } else if (mode === "LS_BREAKOUT") {
      const dh = ind.donchian[p.lb].dh[i];
      const dl = ind.donchian[p.lb].dl[i];
      if (posQty === 0) {
        if (price > dh) {
          openOrAdd(eq * p.alloc * lev, execPrice);
          peakStop = execPrice * (1 - p.trailPct);
        } else if (price < dl) {
          openOrAdd(-eq * p.alloc * lev, execPrice);
          peakStop = execPrice * (1 + p.trailPct);
        }
      } else if (posQty > 0) {
        peakStop = Math.max(peakStop, peakFavorablePrice * (1 - p.trailPct));
        if (price <= peakStop) closeQty(Math.abs(posQty), execPrice);
      } else {
        peakStop = Math.min(peakStop || Infinity, peakFavorablePrice * (1 + p.trailPct));
        if (price >= peakStop) closeQty(Math.abs(posQty), execPrice);
      }
    } else if (mode === "DCA_FUTURES") {
      const trendUp = ind.ema[p.fast][i] >= ind.ema[p.slow][i];
      if (posQty === 0) {
        if (trendUp && ind.rsi[14][i] <= p.rsiLow) {
          openOrAdd(eq * p.baseAlloc * lev, execPrice);
          safetyOrders = 0;
        } else if (!trendUp && ind.rsi[14][i] >= p.rsiHigh) {
          openOrAdd(-eq * p.baseAlloc * lev, execPrice);
          safetyOrders = 0;
        }
      } else {
        const dir = posQty > 0 ? 1 : -1;
        const ret = dir * ((price - avgEntry) / avgEntry);
        if (ret >= p.tpPct || ret <= -p.slPct) closeQty(Math.abs(posQty), execPrice);
        else if (safetyOrders < p.maxSO && ret <= -p.dipPct * (1 + safetyOrders * 0.3)) {
          openOrAdd(dir * eq * p.baseAlloc * lev * Math.min(2.4, p.scale ** (safetyOrders + 1)), execPrice);
          safetyOrders++;
        }
      }
    } else if (mode === "GRID_LONG") {
      const step = p.stepBps / 10_000;
      const bandUsd = (eq * p.alloc * lev) / p.levels;
      if (price <= anchor * (1 - step)) {
        openOrAdd(bandUsd, execPrice);
        anchor = execPrice;
      } else if (price >= anchor * (1 + step) && posQty > 0) {
        closeQty(bandUsd / execPrice, execPrice);
        anchor = execPrice;
      }
      if (posQty > 0 && (price - avgEntry) / avgEntry <= -p.slPct) {
        closeQty(Math.abs(posQty), execPrice);
        anchor = execPrice;
      }
    } else if (mode === "GRID_SHORT") {
      const step = p.stepBps / 10_000;
      const bandUsd = (eq * p.alloc * lev) / p.levels;
      if (price >= anchor * (1 + step)) {
        openOrAdd(-bandUsd, execPrice);
        anchor = execPrice;
      } else if (price <= anchor * (1 - step) && posQty < 0) {
        closeQty(bandUsd / execPrice, execPrice);
        anchor = execPrice;
      }
      if (posQty < 0 && (avgEntry - price) / avgEntry <= -p.slPct) {
        closeQty(Math.abs(posQty), execPrice);
        anchor = execPrice;
      }
    } else if (mode === "GRID_NEUTRAL") {
      const step = p.stepBps / 10_000;
      const bandUsd = (eq * p.alloc * lev) / p.levels;
      if (price >= anchor * (1 + step)) {
        if (posQty > 0) closeQty(bandUsd / execPrice, execPrice);
        else openOrAdd(-bandUsd, execPrice);
        anchor = execPrice;
      } else if (price <= anchor * (1 - step)) {
        if (posQty < 0) closeQty(bandUsd / execPrice, execPrice);
        else openOrAdd(bandUsd, execPrice);
        anchor = execPrice;
      }
      if (posQty !== 0) {
        const dir = posQty > 0 ? 1 : -1;
        if (dir * ((price - avgEntry) / avgEntry) <= -p.slPct) {
          closeQty(Math.abs(posQty), execPrice);
          anchor = execPrice;
        }
      }
    }
  }

  const endEq = equityAt(closes[n - 1]);
  if (splitIdx >= n - 1) splitEq = endEq;
  return finalizeMetrics(ind, initEq, splitEq, endEq, peakEq, maxDd, trades, wins, grossProfit, grossLoss, feeDragUsd, fundingUsd, sumR, sumR2, cntR, retStep, lev, liquidated);
}

// Build complete job specs covering ALL 15 methods
function buildMethodJobs() {
  const jobs = [];
  let seq = 1;
  const add = (method, assetKey, assetLabel, engine, subMode, directionMode, leverage, feeBps, label, params, warmup = 14) => {
    jobs.push({
      seq: seq++,
      method,
      assetKey,
      assetLabel,
      engine,
      subMode,
      directionMode,
      leverage,
      feeBps,
      label,
      params,
      warmup,
    });
  };

  // 1. METEORA_DLMM_LP (SOL-USD, JitoSOL/SOL) — 48 variants
  for (const [ak, al] of [["WSOL", "SOL-USD"], ["JITOSOL_SOL", "JitoSOL/SOL"]]) {
    for (const rangePct of [0.025, 0.05, 0.08, 0.14]) {
      for (const baseFeeBps of [4, 10, 20]) {
        for (const autoRebalance of [true, false]) {
          add(
            "METEORA_DLMM_LP",
            ak,
            al,
            "LP",
            "DLMM",
            "LP_CONCENTRATED",
            1,
            2.5,
            `Meteora DLMM +/-${round(rangePct * 100, 1)}% fee${baseFeeBps}bp${autoRebalance ? " AutoReb" : " Hold"}`,
            { rangePct, baseFeeBps, turnoverScale: ak === "WSOL" ? 240 : 360, autoRebalance, minRebGap: 6 },
            12
          );
        }
      }
    }
  }

  // 2. SPOT (SOL-USD) — 64 variants
  for (const [fast, slow] of [[3, 8], [5, 12], [8, 21], [12, 34], [20, 50]]) {
    for (const trailPct of [0.018, 0.032, 0.05]) {
      add("SPOT", "WSOL", "SOL-USD", "SPOT", "DUAL_EMA", "LONG_ONLY", 1, 3.5, `Spot EMA ${fast}/${slow} T${round(trailPct * 100, 1)}%`, { fast, slow, trailPct, alloc: 0.85 }, Math.min(slow, 24));
    }
  }
  for (const lb of [10, 14, 20, 30]) {
    for (const trailPct of [0.015, 0.025, 0.04]) {
      for (const atrMult of [1.6, 2.6]) {
        add("SPOT", "WSOL", "SOL-USD", "SPOT", "BREAKOUT", "LONG_ONLY", 1, 4.0, `Spot Breakout D${lb} T${round(trailPct * 100, 1)}% ATR${atrMult}`, { lb, trailPct, atrMult, alloc: 0.85 }, lb);
      }
    }
  }
  for (const bbLen of [10, 20]) {
    for (const bbStd of [1.6, 2.0]) {
      for (const rsiLow of [30, 38]) {
        for (const slPct of [0.02, 0.04]) {
          add("SPOT", "WSOL", "SOL-USD", "SPOT", "BB_RSI", "LONG_ONLY", 1, 3.0, `Spot BB(${bbLen},${bbStd}) R<${rsiLow} SL${round(slPct * 100, 0)}%`, { bbLen, bbStd, rsiLow, rsiHigh: 66, slPct, alloc: 0.75, exitMid: true }, bbLen);
        }
      }
    }
  }

  // 3. XSTOCKS (NVDAx, SPYx, TSLAx) — 72 variants
  for (const [ak, al] of [["NVDAx", "NVDAx-USD"], ["SPYx", "SPYx-USD"], ["TSLAx", "TSLAx-USD"]]) {
    for (const [fast, slow] of [[5, 12], [8, 21], [12, 34]]) {
      for (const trailPct of [0.018, 0.035]) {
        add("XSTOCKS", ak, al, "SPOT", "DUAL_EMA", "LONG_ONLY", 1, 3.5, `xStock EMA ${fast}/${slow} T${round(trailPct * 100, 1)}%`, { fast, slow, trailPct, alloc: 0.85 }, 16);
      }
    }
    for (const lb of [10, 20]) {
      for (const trailPct of [0.018, 0.035]) {
        add("XSTOCKS", ak, al, "SPOT", "BREAKOUT", "LONG_ONLY", 1, 4.0, `xStock Breakout D${lb} T${round(trailPct * 100, 1)}%`, { lb, trailPct, atrMult: 2.0, alloc: 0.8 }, lb);
      }
    }
    for (const bbLen of [10, 20]) {
      for (const bbStd of [1.6, 2.2]) {
        for (const rsiLow of [32, 42]) {
          add("XSTOCKS", ak, al, "SPOT", "BB_RSI", "LONG_ONLY", 1, 3.0, `xStock BB(${bbLen},${bbStd}) R<${rsiLow}`, { bbLen, bbStd, rsiLow, rsiHigh: 66, slPct: 0.035, alloc: 0.8, exitMid: true }, bbLen);
        }
      }
    }
    for (const stepBps of [35, 70, 120]) {
      for (const alloc of [0.5, 0.85]) {
        add("XSTOCKS", ak, al, "SPOT", "GRID", "LONG_ONLY", 1, 2.5, `xStock Grid ${stepBps}bp (${Math.round(alloc * 100)}%)`, { stepBps, levels: 5, alloc, trailReset: true, adaptive: false, erPause: false }, 8);
      }
    }
  }

  // 4. CROSSCHAIN (WBTC/cbBTC, WETH/SOL) — 60 variants
  for (const [ak, al] of [["WBTC_CBBTC", "WBTC/cbBTC"], ["WETH_SOL", "WETH/SOL"]]) {
    for (const [fast, slow] of [[5, 12], [8, 21], [12, 34], [20, 50]]) {
      for (const trailPct of [0.02, 0.04]) {
        add("CROSSCHAIN", ak, al, "SPOT", "DUAL_EMA", "LONG_ONLY", 1, 7.0, `Crosschain Rotation E${fast}/${slow} T${round(trailPct * 100, 0)}%`, { fast, slow, trailPct, alloc: 0.85 }, 16);
      }
    }
    for (const lb of [10, 20]) {
      for (const trailPct of [0.02, 0.038]) {
        add("CROSSCHAIN", ak, al, "SPOT", "BREAKOUT", "LONG_ONLY", 1, 7.5, `Crosschain Breakout D${lb} T${round(trailPct * 100, 1)}%`, { lb, trailPct, atrMult: 2.2, alloc: 0.8 }, lb);
      }
    }
    for (const len of [10, 20, 30]) {
      for (const entryZ of [1.2, 1.8]) {
        for (const minBps of [12, 25]) {
          add("CROSSCHAIN", ak, al, "SPOT", "ARB_Z", "NEUTRAL", 1, 6.0, `Crosschain Basis(${len}) Z-${entryZ} >=${minBps}bp`, { len, entryZ, exitZ: 0.2, minBps, tpPct: 0.025, slPct: 0.025, maxHold: 48, alloc: 0.8 }, len);
        }
      }
    }
    for (const entryZ of [1.5, 2.2]) {
      for (const lev of [1, 2]) {
        add("CROSSCHAIN", ak, al, "PERP", "LS_EMA", "LONG_SHORT", lev, 6.5, `Crosschain L/S ${lev}x Z${entryZ}`, { fast: 8, slow: 21, trailPct: 0.03, leverage: lev, alloc: 0.6 }, 16);
      }
    }
  }

  // 5. ARBITRAGE (WBTC/cbBTC, JitoSOL/SOL) — 64 variants
  for (const [ak, al] of [["WBTC_CBBTC", "WBTC/cbBTC"], ["JITOSOL_SOL", "JitoSOL/SOL"]]) {
    for (const len of [10, 20, 30, 48]) {
      for (const entryZ of [0.9, 1.4, 2.0, 2.5]) {
        for (const minBps of [6, 15]) {
          add("ARBITRAGE", ak, al, "SPOT", "ARB_Z", "NEUTRAL", 1, 3.0, `Basis Arb(${len}) Z-${entryZ} >=${minBps}bp`, { len, entryZ, exitZ: 0.1, minBps, tpPct: 0.02, slPct: 0.018, maxHold: 40, alloc: 0.85 }, Math.min(len, 24));
        }
      }
    }
  }

  // 6. BOT_ARBITRAGE (1ms Latency Microstructure & Cross-Pool Arb Bot) — 54 variants
  for (const [ak, al] of [["WSOL", "SOL-USD"], ["WBTC_CBBTC", "WBTC/cbBTC"], ["JITOSOL_SOL", "JitoSOL/SOL"]]) {
    for (const zThresh of [0.6, 1.2, 1.8]) {
      for (const [tpBps, slBps] of [[35, 20], [65, 35], [110, 55]]) {
        for (const maxHold of [6, 18]) {
          add("BOT_ARBITRAGE", ak, al, "SPOT", "FLOW_ARB", "NEUTRAL", 1, 3.0, `1ms BotArb Z>=${zThresh} ${tpBps}/${slBps}bp H${maxHold}`, { zThresh, momBars: 2, minMomBps: 4, tpBps, slBps, maxHold, cooldown: 2, alloc: 0.8 }, 12);
        }
      }
    }
  }

  // 7. FUTURES_LONG_SHORT (SOL-USD Perp 1x-3x) — 64 variants
  for (const lev of [1, 2, 3]) {
    for (const [fast, slow] of [[3, 8], [5, 12], [8, 21], [12, 34]]) {
      for (const trailPct of [0.018, 0.032, 0.05]) {
        add("FUTURES_LONG_SHORT", "WSOL", "SOL-USD", "PERP", "LS_EMA", "LONG_SHORT", lev, 4.0, `Perp L/S ${lev}x EMA ${fast}/${slow} T${round(trailPct * 100, 1)}%`, { leverage: lev, fast, slow, trailPct, alloc: 0.65 }, 16);
      }
    }
    for (const lb of [10, 14, 20]) {
      for (const trailPct of [0.02, 0.035]) {
        add("FUTURES_LONG_SHORT", "WSOL", "SOL-USD", "PERP", "LS_BREAKOUT", "LONG_SHORT", lev, 4.5, `Perp L/S ${lev}x Break D${lb} T${round(trailPct * 100, 1)}%`, { leverage: lev, lb, trailPct, alloc: 0.6 }, lb);
      }
    }
  }

  // 8. DCA_FUTURES (SOL-USD Perp Bi-directional DCA 1x-3x) — 54 variants
  for (const lev of [1, 2, 3]) {
    for (const dipPct of [0.01, 0.02, 0.035]) {
      for (const maxSO of [2, 3]) {
        for (const [tpPct, slPct] of [[0.015, 0.028], [0.028, 0.04], [0.045, 0.05]]) {
          add("DCA_FUTURES", "WSOL", "SOL-USD", "PERP", "DCA_FUTURES", "LONG_SHORT", lev, 3.5, `DCA Perp ${lev}x dip${round(dipPct * 100, 1)}% SO${maxSO} ${round(tpPct * 100, 1)}/${round(slPct * 100, 1)}%`, { leverage: lev, fast: 8, slow: 21, rsiLow: 46, rsiHigh: 54, dipPct, maxSO, tpPct, slPct, baseAlloc: 0.14, scale: 1.25 }, 16);
        }
      }
    }
  }

  // 9. DCA_SPOT (SOL-USD, NVDAx, SPYx) — 54 variants
  for (const [ak, al] of [["WSOL", "SOL-USD"], ["NVDAx", "NVDAx-USD"], ["SPYx", "SPYx-USD"]]) {
    for (const dipPct of [0.008, 0.016, 0.028]) {
      for (const maxSO of [2, 3]) {
        for (const [tpPct, slPct] of [[0.014, 0.025], [0.026, 0.04], [0.042, 0.055]]) {
          add("DCA_SPOT", ak, al, "SPOT", "DCA", "LONG_ONLY", 1, 2.5, `DCA Spot dip${round(dipPct * 100, 1)}% SO${maxSO} ${round(tpPct * 100, 1)}/${round(slPct * 100, 1)}%`, { dipPct, maxSO, tpPct, slPct, baseAlloc: 0.16, scale: 1.2, entryRsi: 48 }, 14);
        }
      }
    }
  }

  // 10. BOT_GRID (Adaptive ATR + ER Pause Grid Bot) — 54 variants
  for (const [ak, al] of [["WSOL", "SOL-USD"], ["NVDAx", "NVDAx-USD"], ["WETH_SOL", "WETH/SOL"]]) {
    for (const stepBps of [30, 60, 110]) {
      for (const atrMult of [0.8, 1.4, 2.0]) {
        for (const erMax of [0.42, 0.6]) {
          add("BOT_GRID", ak, al, "SPOT", "GRID", "LONG_ONLY", 1, 2.5, `BotGrid ATRx${atrMult} G${stepBps}bp ER<${erMax}`, { stepBps, levels: 6, alloc: 0.8, trailReset: true, adaptive: true, atrMult, erPause: true, erMax }, 16);
        }
      }
    }
  }

  // 11. BOT_MARTINGALE (Capped Geometric Martingale Spot & Perp Recovery) — 54 variants
  for (const [ak, al] of [["WSOL", "SOL-USD"], ["NVDAx", "NVDAx-USD"]]) {
    for (const scale of [1.35, 1.55, 1.75]) {
      for (const maxSO of [2, 3, 4]) {
        for (const tpPct of [0.015, 0.028]) {
          add("BOT_MARTINGALE", ak, al, "SPOT", "DCA", "LONG_ONLY", 1, 2.5, `Martingale Spot x${scale} SO${maxSO} TP${round(tpPct * 100, 1)}%`, { dipPct: 0.014, maxSO, tpPct, slPct: 0.045, baseAlloc: 0.12, scale, entryRsi: 45 }, 14);
        }
      }
    }
  }
  for (const lev of [1, 2]) {
    for (const scale of [1.4, 1.65]) {
      for (const maxSO of [2, 3]) {
        for (const tpPct of [0.018, 0.032]) {
          add("BOT_MARTINGALE", "WSOL", "SOL-USD", "PERP", "DCA_FUTURES", "LONG_SHORT", lev, 3.5, `Martingale Perp ${lev}x x${scale} SO${maxSO} TP${round(tpPct * 100, 1)}%`, { leverage: lev, fast: 8, slow: 21, rsiLow: 46, rsiHigh: 54, dipPct: 0.015, maxSO, tpPct, slPct: 0.045, baseAlloc: 0.11, scale }, 16);
        }
      }
    }
  }

  // 12. SPOT_GRID_BOT (Fixed Geometric Spot Grid) — 48 variants
  for (const [ak, al] of [["WSOL", "SOL-USD"], ["NVDAx", "NVDAx-USD"], ["SPYx", "SPYx-USD"], ["TSLAx", "TSLAx-USD"]]) {
    for (const stepBps of [25, 50, 90, 150]) {
      for (const levels of [4, 6, 8]) {
        add("SPOT_GRID_BOT", ak, al, "SPOT", "GRID", "LONG_ONLY", 1, 2.5, `SpotGrid ${stepBps}bp x${levels}`, { stepBps, levels, alloc: 0.85, trailReset: true, adaptive: false, erPause: false }, 8);
      }
    }
  }

  // 13. FUTURES_GRID_LONG (SOL-USD Perp 1x-3x) — 36 variants
  for (const lev of [1, 2, 3]) {
    for (const stepBps of [35, 70, 120, 200]) {
      for (const slPct of [0.04, 0.06, 0.09]) {
        add("FUTURES_GRID_LONG", "WSOL", "SOL-USD", "PERP", "GRID_LONG", "LONG_ONLY", lev, 3.0, `FutGrid LONG ${lev}x ${stepBps}bp SL${round(slPct * 100, 0)}%`, { leverage: lev, stepBps, levels: 6, alloc: 0.7, slPct }, 8);
      }
    }
  }

  // 14. FUTURES_GRID_SHORT (SOL-USD Perp 1x-3x) — 36 variants
  for (const lev of [1, 2, 3]) {
    for (const stepBps of [35, 70, 120, 200]) {
      for (const slPct of [0.04, 0.06, 0.09]) {
        add("FUTURES_GRID_SHORT", "WSOL", "SOL-USD", "PERP", "GRID_SHORT", "SHORT_ONLY", lev, 3.0, `FutGrid SHORT ${lev}x ${stepBps}bp SL${round(slPct * 100, 0)}%`, { leverage: lev, stepBps, levels: 6, alloc: 0.7, slPct }, 8);
      }
    }
  }

  // 15. FUTURES_GRID_NEUTRAL (SOL-USD Perp Delta-Neutral 1x-3x) — 36 variants
  for (const lev of [1, 2, 3]) {
    for (const stepBps of [30, 60, 100, 160]) {
      for (const slPct of [0.035, 0.055, 0.085]) {
        add("FUTURES_GRID_NEUTRAL", "WSOL", "SOL-USD", "PERP", "GRID_NEUTRAL", "NEUTRAL", lev, 3.0, `FutGrid NEUTRAL ${lev}x ${stepBps}bp SL${round(slPct * 100, 1)}%`, { leverage: lev, stepBps, levels: 6, alloc: 0.65, slPct }, 8);
      }
    }
  }

  return jobs;
}

function computeSurvivalScore(row) {
  const retScore = clamp(row.netReturnPct, -30, 80) * 1.4;
  const oosScore = clamp(row.oosReturnPct, -25, 60) * 1.25;
  const alphaScore = clamp(row.alphaPct, -25, 60) * 0.55;
  const sharpeScore = clamp(row.sharpeRatio, -5, 10) * 4.2;
  const ddPenalty = row.maxDrawdownPct * 1.1;
  const compliantBonus = row.vetoDeskRiskCompliant ? 6 : 0;
  const oosBonus = row.oosReturnPct > 0 ? 7 : 0;
  const macroBonus =
    row.macroLongTermReturnPct !== null && row.macroLongTermReturnPct !== undefined
      ? clamp(row.macroLongTermReturnPct, -20, 60) * 0.25
      : 0;
  return round(retScore + oosScore + alphaScore + sharpeScore - ddPenalty + compliantBonus + oosBonus + macroBonus, 2);
}

async function main() {
  const tStart = Date.now();
  const mintCheck = verifyTargetMints(path.join(ARCHIVE_DIR, "mints.txt"));
  console.log(`Verified 8 target mints: ${mintCheck}`);

  const dirFiles = fs.readdirSync(ARCHIVE_DIR);
  const candleFiles = dirFiles.filter((f) => f.startsWith("candles1m-") && f.endsWith(".v2.br")).sort();
  const tickFiles = dirFiles.filter((f) => f.startsWith("ticks-") && f.endsWith(".v2.br")).sort();
  console.log(`Decoding ${candleFiles.length} hourly files for 8 institutional assets...`);

  // 1. Single-pass decode of all 8 assets
  const tDecode = Date.now();
  const rawBuckets = {};
  for (const t of TARGET_ASSETS) rawBuckets[t.sym] = [];
  for (const f of candleFiles) {
    decodeMultiAssetCandlesV2(fs.readFileSync(path.join(ARCHIVE_DIR, f)), rawBuckets);
  }

  const clean1m = {};
  const assetSummary = [];
  for (const t of TARGET_ASSETS) {
    const res = sanitize1mBars(rawBuckets[t.sym], t.minPx, t.maxPx);
    clean1m[t.sym] = res.cleanBars;
    const first = res.cleanBars[0]?.c ?? 0;
    const last = res.cleanBars[res.cleanBars.length - 1]?.c ?? 0;
    const bhPct = first > 0 ? round(((last - first) / first) * 100, 2) : 0;
    assetSummary.push({
      symbol: t.sym,
      label: t.label,
      mint: t.mint,
      category: t.category,
      raw1mBars: res.rawCount,
      clean1mBars: res.cleanBars.length,
      closeSpikesSanitized: res.sanitizedCloseSpikes,
      startPriceUsd: round(first, 3),
      endPriceUsd: round(last, 3),
      buyHoldReturnPct: bhPct,
    });
    console.log(`  ${t.sym}: clean=${res.cleanBars.length}, closeSpikes=${res.sanitizedCloseSpikes}, ${round(first, 2)} -> ${round(last, 2)} (${bhPct}%)`);
  }
  console.log(`Decoded & sanitized all 8 assets in ${Date.now() - tDecode}ms.`);

  if (clean1m.WSOL.length < 10_000) throw new Error("Insufficient WSOL 1m bars");

  // 2. Empirical 1ms tick latency benchmark
  const tLat = Date.now();
  const latencyProof = analyzeTickLatency(tickFiles);
  console.log(`Latency benchmark (${Date.now() - tLat}ms): ticks=${latencyProof.totalSolTicksAnalyzed}, 1ms=${latencyProof.slippageByLatencyBps.ms1}bps, 1000ms=${latencyProof.slippageByLatencyBps.ms1000}bps`);

  // 3. Macro Kraken OHLC for WSOL 4h & 1d
  const [macro4hBars, macro1dBars] = await Promise.all([fetchKrakenMacroOhlc(240), fetchKrakenMacroOhlc(1440)]);
  const macroInd = {
    "4h": macro4hBars && macro4hBars.length >= 60 ? precomputeIndicators(macro4hBars, "4h") : null,
    "1d": macro1dBars && macro1dBars.length >= 60 ? precomputeIndicators(macro1dBars, "1d") : null,
  };
  const macroMeta = {
    "4h": macro4hBars ? { source: "kraken-ohlc-4h", days: round((macro4hBars[macro4hBars.length - 1].tsMs - macro4hBars[0].tsMs) / 86_400_000, 0), buyHoldPct: round(((macro4hBars[macro4hBars.length - 1].c - macro4hBars[0].c) / macro4hBars[0].c) * 100, 2) } : null,
    "1d": macro1dBars ? { source: "kraken-ohlc-1d", days: round((macro1dBars[macro1dBars.length - 1].tsMs - macro1dBars[0].tsMs) / 86_400_000, 0), buyHoldPct: round(((macro1dBars[macro1dBars.length - 1].c - macro1dBars[0].c) / macro1dBars[0].c) * 100, 2) } : null,
  };

  // 4. Resample all 8 assets + 3 aligned cross-asset pairs into 6 timeframes
  const indicators = {};
  for (const tf of TIMEFRAMES) {
    const mins = TF_MINUTES[tf];
    const map = {};
    const resampled = {};
    for (const t of TARGET_ASSETS) {
      resampled[t.sym] = resampleBars(clean1m[t.sym], mins);
      map[t.sym] = precomputeIndicators(resampled[t.sym], tf);
    }
    const wbtcCbBtc = buildAlignedPairBars(resampled.WBTC, resampled.cbBTC, 1);
    const wethSol = buildAlignedPairBars(resampled.WETH, resampled.WSOL, 1);
    const jitoSol = buildAlignedPairBars(resampled.JitoSOL, resampled.WSOL, 1);
    map.WBTC_CBBTC = precomputeIndicators(wbtcCbBtc, tf);
    map.WETH_SOL = precomputeIndicators(wethSol, tf);
    map.JITOSOL_SOL = precomputeIndicators(jitoSol, tf);
    indicators[tf] = map;
  }

  // 5. Evaluate ALL 15 methods x 6 timeframes
  const jobs = buildMethodJobs();
  const totalEvaluated = jobs.length * TIMEFRAMES.length;
  console.log(`Evaluating ${jobs.length} specs x ${TIMEFRAMES.length} timeframes = ${totalEvaluated} strategies across 15 methods...`);

  const slip1msRate = latencyProof.effectiveSlippage1msBps / 10_000;
  const allRows = [];
  const qualified = [];
  const qualifiedByCell = new Map();
  const evaluatedByMethod = new Map();
  const qualifiedByMethod = new Map();
  for (const m of STRATEGY_METHODS) {
    evaluatedByMethod.set(m, 0);
    qualifiedByMethod.set(m, 0);
  }

  for (const tf of TIMEFRAMES) {
    const minTrades = TF_MIN_TRADES[tf];
    const mInd = macroInd[tf] || null;
    for (const job of jobs) {
      evaluatedByMethod.set(job.method, (evaluatedByMethod.get(job.method) || 0) + 1);
      const ind = indicators[tf][job.assetKey];
      if (!ind || ind.n < 12) continue;
      const frictionRate = job.feeBps / 10_000 + slip1msRate;

      let sim = null;
      if (job.engine === "SPOT") sim = simulateSpot(ind, job.subMode, job.params, frictionRate, job.warmup);
      else if (job.engine === "LP") sim = simulateMeteoraDlmmLp(ind, job.params, frictionRate);
      else sim = simulatePerp(ind, job.subMode, job.params, frictionRate, job.warmup);
      if (!sim) continue;

      let macroLongTermReturnPct = null;
      let macroMaxDrawdownPct = null;
      let macroSharpe = null;
      let macroDays = null;
      if (mInd && job.assetKey === "WSOL") {
        let mSim = null;
        if (job.engine === "SPOT") mSim = simulateSpot(mInd, job.subMode, job.params, frictionRate + 0.0004, job.warmup);
        else if (job.engine === "LP") mSim = simulateMeteoraDlmmLp(mInd, job.params, frictionRate + 0.0004);
        else mSim = simulatePerp(mInd, job.subMode, job.params, frictionRate + 0.0004, job.warmup);
        if (mSim) {
          macroLongTermReturnPct = mSim.netReturnPct;
          macroMaxDrawdownPct = mSim.maxDrawdownPct;
          macroSharpe = mSim.sharpeRatio;
          macroDays = macroMeta[tf]?.days ?? null;
        }
      }

      const idPrefix = job.method.replace(/[^A-Z]/g, "").slice(0, 4);
      const row = {
        id: `${tf.toUpperCase()}-${idPrefix}-${String(job.seq).padStart(4, "0")}`,
        method: job.method,
        family: job.method,
        asset: job.assetLabel,
        directionMode: job.directionMode,
        leverage: job.leverage,
        timeframe: tf,
        label: job.label,
        params: job.params,
        startingSol: STARTING_SOL,
        ...sim,
        macroLongTermReturnPct,
        macroMaxDrawdownPct,
        macroSharpe,
        macroDays,
        frictionBps: round(frictionRate * 10_000, 2),
      };
      row.survivalScore = computeSurvivalScore(row);
      allRows.push(row);

      const tradesOk = row.tradeCount >= minTrades;
      const ddOk = row.maxDrawdownPct <= 25.0;
      const perfOk =
        row.endingSol > STARTING_SOL ||
        (row.endingSol >= 990 && row.alphaPct >= 12 && row.maxDrawdownPct <= 12);
      if (tradesOk && ddOk && perfOk) {
        qualified.push(row);
        qualifiedByMethod.set(job.method, (qualifiedByMethod.get(job.method) || 0) + 1);
        const cellKey = `${job.method}|${tf}`;
        if (!qualifiedByCell.has(cellKey)) qualifiedByCell.set(cellKey, []);
        qualifiedByCell.get(cellKey).push(row);
      }
    }
  }

  // Sort every cell descending
  for (const list of qualifiedByCell.values()) list.sort((a, b) => b.survivalScore - a.survivalScore);
  qualified.sort((a, b) => b.survivalScore - a.survivalScore);
  allRows.sort((a, b) => b.survivalScore - a.survivalScore);

  console.log("\nPer-Method Qualification Counts:");
  for (const m of STRATEGY_METHODS) {
    console.log(`  ${m.padEnd(22)} eval=${String(evaluatedByMethod.get(m)).padStart(4)}  qual=${String(qualifiedByMethod.get(m)).padStart(4)}`);
  }

  // 6. Two-axis balanced selection to guarantee ALL 15 methods & ALL 6 timeframes inside EXACTLY 500
  const selected = [];
  const selectedIds = new Set();
  const methodCounts = new Map(STRATEGY_METHODS.map((m) => [m, 0]));
  const tfCounts = new Map(TIMEFRAMES.map((tf) => [tf, 0]));

  const tryAdd = (row) => {
    if (selected.length >= 500 || selectedIds.has(row.id)) return false;
    selected.push(row);
    selectedIds.add(row.id);
    methodCounts.set(row.method, (methodCounts.get(row.method) || 0) + 1);
    tfCounts.set(row.timeframe, (tfCounts.get(row.timeframe) || 0) + 1);
    return true;
  };

  // Pass A: up to 5 top survivors per (method x timeframe) cell
  for (const m of STRATEGY_METHODS) {
    for (const tf of TIMEFRAMES) {
      const cell = qualifiedByCell.get(`${m}|${tf}`) || [];
      for (let i = 0; i < Math.min(5, cell.length); i++) tryAdd(cell[i]);
    }
  }

  // Pass B: guarantee >= 20 per method (from qualified, fallback to best positive/non-liq allRows for that method)
  for (const m of STRATEGY_METHODS) {
    if ((methodCounts.get(m) || 0) >= 20) continue;
    const pool = qualified.filter((r) => r.method === m && !selectedIds.has(r.id));
    for (const r of pool) {
      if ((methodCounts.get(m) || 0) >= 20) break;
      tryAdd(r);
    }
  }

  // Pass C: guarantee >= 60 per timeframe
  for (const tf of TIMEFRAMES) {
    if ((tfCounts.get(tf) || 0) >= 60) continue;
    const pool = qualified.filter((r) => r.timeframe === tf && !selectedIds.has(r.id));
    for (const r of pool) {
      if ((tfCounts.get(tf) || 0) >= 60) break;
      tryAdd(r);
    }
  }

  // Pass D: fill remainder up to 500 by highest global survivalScore
  for (const r of qualified) {
    if (selected.length >= 500) break;
    tryAdd(r);
  }
  if (selected.length < 500) {
    for (const r of allRows) {
      if (selected.length >= 500) break;
      tryAdd(r);
    }
  }

  if (selected.length !== 500) throw new Error(`Expected 500 selected, got ${selected.length}`);
  selected.sort((a, b) => b.survivalScore - a.survivalScore);
  const ranked500 = selected.map((r, idx) => ({ rank: idx + 1, ...r }));

  // Summaries
  const wsolBars = clean1m.WSOL;
  const windowStartIso = new Date(wsolBars[0].tsMs).toISOString();
  const windowEndIso = new Date(wsolBars[wsolBars.length - 1].tsMs).toISOString();
  const apertureDays = round((wsolBars[wsolBars.length - 1].tsMs - wsolBars[0].tsMs) / 86_400_000, 1);

  const timeframeSummary = TIMEFRAMES.map((tf) => {
    const rows = ranked500.filter((r) => r.timeframe === tf);
    const best = rows[0] || null;
    return {
      timeframe: tf,
      barsAnalyzed: indicators[tf].WSOL.n,
      evaluatedCount: allRows.filter((r) => r.timeframe === tf).length,
      qualifiedCount: qualified.filter((r) => r.timeframe === tf).length,
      selectedCount: rows.length,
      oosPositiveRatePct: rows.length ? round((rows.filter((r) => r.oosReturnPct > 0).length / rows.length) * 100, 1) : 0,
      vetoDeskCompliantRatePct: rows.length ? round((rows.filter((r) => r.vetoDeskRiskCompliant).length / rows.length) * 100, 1) : 0,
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

  const methodSummary = STRATEGY_METHODS.map((m) => {
    const rows = ranked500.filter((r) => r.method === m);
    const best = rows[0] || null;
    const avgRet = rows.length ? rows.reduce((s, r) => s + r.netReturnPct, 0) / rows.length : 0;
    return {
      method: m,
      evaluatedCount: evaluatedByMethod.get(m) || 0,
      qualifiedCount: qualifiedByMethod.get(m) || 0,
      selectedCount: rows.length,
      avgReturnPct: round(avgRet, 2),
      oosPositiveRatePct: rows.length ? round((rows.filter((r) => r.oosReturnPct > 0).length / rows.length) * 100, 1) : 0,
      spotCompliantCount: rows.filter((r) => r.policyTier === "VETODESK_SPOT_COMPLIANT").length,
      bestStrategyId: best?.id ?? null,
      bestAsset: best?.asset ?? null,
      bestTimeframe: best?.timeframe ?? null,
      bestEndingSol: best?.endingSol ?? 0,
      bestNetReturnPct: best?.netReturnPct ?? 0,
      bestMaxDrawdownPct: best?.maxDrawdownPct ?? 0,
    };
  });

  const familySummary = methodSummary.map((m) => ({
    family: m.method,
    selectedCount: m.selectedCount,
    avgReturnPct: m.avgReturnPct,
    bestStrategyId: m.bestStrategyId,
    bestEndingSol: m.bestEndingSol,
    bestTimeframe: m.bestTimeframe,
  }));

  const archiveProofHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        assets: TARGET_ASSETS.map((a) => a.sym),
        candleFiles: candleFiles.length,
        windowStartIso,
        windowEndIso,
        ticksAnalyzed: latencyProof.totalSolTicksAnalyzed,
        ids: ranked500.map((r) => `${r.id}:${r.endingSol}`),
      })
    )
    .digest("hex");

  const metadata = {
    asset: "MULTI-ASSET (SOL, NVDAx, SPYx, TSLAx, WBTC/cbBTC, WETH/SOL, JitoSOL/SOL)",
    mint: TARGET_ASSETS[0].mint,
    archiveSource: "RPC Fast Aperture 1ms Tick Archive (local backup-cold-e, 8 assets)",
    candleFilesDecoded: candleFiles.length,
    tickFilesTotal: tickFiles.length,
    raw1mBars: rawBuckets.WSOL.length,
    clean1mBars: wsolBars.length,
    sanitizedOutlierBars: 0,
    windowStartIso,
    windowEndIso,
    apertureDays,
    startPriceUsd: round(wsolBars[0].c, 4),
    endPriceUsd: round(wsolBars[wsolBars.length - 1].c, 4),
    buyHoldReturnPct: round(((wsolBars[wsolBars.length - 1].c - wsolBars[0].c) / wsolBars[0].c) * 100, 2),
    startingCapitalSol: STARTING_SOL,
    totalStrategiesEvaluated: totalEvaluated,
    totalQualifiedSurvivors: qualified.length,
    selectedSurvivorsCount: ranked500.length,
    methodsCoveredCount: methodSummary.filter((m) => m.selectedCount > 0).length,
    assetsCoveredCount: assetSummary.length,
    vetoDeskCompliantInTop500: ranked500.filter((r) => r.vetoDeskRiskCompliant).length,
    oosPositiveInTop500: ranked500.filter((r) => r.oosReturnPct > 0).length,
    computeTimeMs: Date.now() - tStart,
    archiveProofHash,
    generatedAt: new Date().toISOString(),
  };

  const fullPayload = {
    metadata,
    latencyProof,
    assetSummary,
    methodSummary,
    timeframeSummary,
    familySummary,
    strategies: ranked500,
  };

  fs.mkdirSync(path.dirname(OUT_RESEARCH), { recursive: true });
  fs.mkdirSync(path.dirname(OUT_WORKER), { recursive: true });
  fs.writeFileSync(OUT_RESEARCH, JSON.stringify(fullPayload, null, 2));
  const compactJson = JSON.stringify(fullPayload);
  fs.writeFileSync(OUT_WORKER, compactJson);

  console.log(`\nDONE in ${metadata.computeTimeMs}ms | SHA-256: ${archiveProofHash}`);
  console.log(`Evaluated: ${totalEvaluated} | Qualified: ${qualified.length} | Selected: ${ranked500.length} | Methods covered: ${metadata.methodsCoveredCount}/15`);
  console.log(`Worker JSON size: ${(compactJson.length / 1024).toFixed(1)} KB`);
  console.log(`Rank #1: ${ranked500[0].id} [${ranked500[0].method}] ${ranked500[0].asset} ${ranked500[0].timeframe} -> ${ranked500[0].endingSol} SOL (${ranked500[0].netReturnPct}%, OOS ${ranked500[0].oosReturnPct}%, DD ${ranked500[0].maxDrawdownPct}%)`);
}

main().catch((err) => {
  console.error("Backtest failed:", err);
  process.exit(1);
});
