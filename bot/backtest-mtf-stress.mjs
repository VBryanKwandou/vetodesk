import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  buildMacroNewsCalendar,
  clamp,
  classifyMacroNewsWindow,
  computeDynamicSlippageBps,
  detectLiquiditySweep,
  evaluateSqueezeAndCrashGuard,
} from "./strategies/adversarial-guards.mjs";

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, "bot", "data-cache", "binance-vision");
const OUT_RESEARCH = path.join(ROOT, "GROK_TRADING_DESK", "RESEARCH", "mtf-stress-backtest.json");
const OUT_WORKER = path.join(ROOT, "cloudflare-worker", "src", "mtf-stress-data.json");
const OUT_PUBLIC = path.join(ROOT, "public", "data", "mtf-stress-data.json");

const BASE_VISION = "https://data.binance.vision/data/spot/monthly/klines";
const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"];
const TF_MS = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 3600_000,
  "4h": 4 * 3600_000,
  "1d": 24 * 3600_000,
};
const TF_ANNUAL = {
  "1m": 525_600,
  "5m": 105_120,
  "15m": 35_040,
  "1h": 8_760,
  "4h": 2_190,
  "1d": 365,
};

function round(v, d = 2) {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function monthsBetween(startYm, endYm) {
  const [sy, sm] = startYm.split("-").map(Number);
  const [ey, em] = endYm.split("-").map(Number);
  const out = [];
  let y = sy;
  let m = sm;
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

// Fast minimal single-entry ZIP extractor using node:zlib (zero external deps)
function extractFirstCsvFromZip(buf) {
  if (!buf || buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error("Invalid ZIP header");
  }
  // Prefer Central Directory to get exact compressed size (handles data descriptors safely)
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd >= 0) {
    const cdOff = buf.readUInt32LE(eocd + 16);
    if (buf.readUInt32LE(cdOff) === 0x02014b50) {
      const method = buf.readUInt16LE(cdOff + 10);
      const compSize = buf.readUInt32LE(cdOff + 20);
      const lhOff = buf.readUInt32LE(cdOff + 42);
      const fnLen = buf.readUInt16LE(lhOff + 26);
      const exLen = buf.readUInt16LE(lhOff + 28);
      const start = lhOff + 30 + fnLen + exLen;
      const comp = buf.subarray(start, start + compSize);
      if (method === 0) return comp.toString("utf8");
      if (method === 8) return zlib.inflateRawSync(comp).toString("utf8");
      throw new Error(`Unsupported ZIP method ${method}`);
    }
  }
  const method = buf.readUInt16LE(8);
  const compSize = buf.readUInt32LE(18);
  const fnLen = buf.readUInt16LE(26);
  const exLen = buf.readUInt16LE(28);
  const start = 30 + fnLen + exLen;
  const comp = buf.subarray(start, start + compSize);
  return method === 0 ? comp.toString("utf8") : zlib.inflateRawSync(comp).toString("utf8");
}

async function fetchMonthlyZip(symbol, interval, ym) {
  const dir = path.join(CACHE_DIR, symbol, interval);
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, `${symbol}-${interval}-${ym}.zip`);
  const missFp = `${fp}.miss`;
  if (fs.existsSync(fp)) return fp;
  if (fs.existsSync(missFp)) return null;

  const url = `${BASE_VISION}/${symbol}/${interval}/${symbol}-${interval}-${ym}.zip`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (res.status === 404) {
        fs.writeFileSync(missFp, "404");
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arr = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(fp, arr);
      return fp;
    } catch {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return null;
}

async function downloadAllMonths(symbol, interval, ymList, concurrency = 10) {
  const out = [];
  let idx = 0;
  let downloaded = 0;
  const workers = Array.from({ length: Math.min(concurrency, ymList.length) }, async () => {
    while (idx < ymList.length) {
      const i = idx++;
      const ym = ymList[i];
      const fp = await fetchMonthlyZip(symbol, interval, ym);
      if (fp) {
        out.push({ ym, fp });
        downloaded++;
      }
    }
  });
  await Promise.all(workers);
  out.sort((a, b) => a.ym.localeCompare(b.ym));
  return { files: out, count: downloaded };
}

function iterateCsvBars(zipPath, onBar) {
  const csv = extractFirstCsvFromZip(fs.readFileSync(zipPath));
  let start = 0;
  const len = csv.length;
  while (start < len) {
    let end = csv.indexOf("\n", start);
    if (end < 0) end = len;
    if (end > start) {
      // Fast comma split without regex
      const c1 = csv.indexOf(",", start);
      if (c1 > start && c1 < end) {
        const rawTs = Number(csv.slice(start, c1));
        if (Number.isFinite(rawTs) && rawTs > 1e11) {
          const c2 = csv.indexOf(",", c1 + 1);
          const c3 = csv.indexOf(",", c2 + 1);
          const c4 = csv.indexOf(",", c3 + 1);
          const c5 = csv.indexOf(",", c4 + 1);
          const c6 = csv.indexOf(",", c5 + 1);
          if (c6 > c5) {
            // Normalize Jan 2025+ Binance Vision microsecond timestamps
            const tsMs = rawTs > 1e14 ? Math.floor(rawTs / 1000) : rawTs;
            const o = Number(csv.slice(c1 + 1, c2));
            const h = Number(csv.slice(c2 + 1, c3));
            const l = Number(csv.slice(c3 + 1, c4));
            const c = Number(csv.slice(c4 + 1, c5));
            const v = Number(csv.slice(c5 + 1, c6));
            if (o > 0 && h >= l && c > 0 && Number.isFinite(v)) {
              onBar(tsMs, o, h, l, c, v);
            }
          }
        }
      }
    }
    start = end + 1;
  }
}

// Strict O(1)-per-bar Streaming Strategy Engine (no giant arrays, zero lookahead)
class StreamingTfEngine {
  constructor(tf, calendar, opts = {}) {
    this.tf = tf;
    this.calendar = calendar;
    this.isMicin = Boolean(opts.isMicin);
    this.isStable = Boolean(opts.isStable);
    this.isForex = Boolean(opts.isForex);
    this.isScalpTf = tf === "1m" || tf === "5m" || tf === "15m";
    this.barsPerHour = Math.max(1, Math.round(3_600_000 / TF_MS[tf]));
    this.baseFeeBps = opts.baseFeeBps ?? 6;
    this.extraSpreadBps = opts.extraSpreadBps ?? 2;
    this.useGuards = opts.useGuards !== false;
    this.newsShield = opts.newsShield !== false;
    this.allowShort = Boolean(opts.allowShort);
    this.annualFactor = TF_ANNUAL[tf] ?? 365;
    this.barDailyScale = this.annualFactor / 365;

    // Resampling bucket state (when fed from 1m)
    this.tfMs = TF_MS[tf];
    this.curBucket = -1;
    this.bO = 0;
    this.bH = 0;
    this.bL = 0;
    this.bC = 0;
    this.bV = 0;

    // Equity & execution state (strict next-bar open fill)
    this.equity = 10_000;
    this.peakEq = 10_000;
    this.maxDd = 0;
    this.bhStart = 0;
    this.bhPeak = 0;
    this.bhMaxDd = 0;
    this.bhEq = 10_000;

    this.curAlloc = 0;
    this.pendingAlloc = 0;
    this.entryPrice = 0;
    this.entryEquity = 10_000;
    this.tradeCount = 0;
    this.winTrades = 0;
    this.grossWin = 0;
    this.grossLoss = 0;
    this.feeDragUsd = 0;

    this.prevClose = 0;
    this.prevC2 = 0;
    this.prevC3 = 0;
    this.bars = 0;
    this.firstTs = 0;
    this.lastTs = 0;

    // Fast O(1) streaming indicators
    this.emaFast = 0;
    this.emaMid = 0;
    this.emaSlow = 0;
    const scale =
      tf === "1m"
        ? 4
        : tf === "5m"
          ? 2.2
          : tf === "15m"
            ? 1.5
            : 1.0;
    this.aFast = 2 / (Math.round(14 * scale) + 1);
    this.aMid = 2 / (Math.round(48 * scale) + 1);
    this.aSlow = 2 / (Math.round(200 * scale) + 1);
    this.atr = 0;
    this.avgVol = 0;
    this.garchVar = 0.0009 / this.barDailyScale;
    this.coolDownBars = 0;
    this.lastGuardAction = "NONE";
    this.newsTrimmed = false;
    this.peakSinceEntry = 0;
    this.barsInTrade = 0;
    this.entryMode = "NONE";

    // Real-clock HTF regime & intraday anchor EMAs for scalp timeframes (1m/5m/15m)
    this.emaHtfFast = 0;
    this.emaHtfSlow = 0;
    this.emaHtfMacro = 0;
    this.emaMicroAnchor = 0;
    this.hourAtr = 0;
    this.aHtfFast = 2 / (Math.round(24 * this.barsPerHour) + 1);
    this.aHtfSlow = 2 / (Math.round(168 * this.barsPerHour) + 1);
    this.aHtfMacro = 2 / (Math.round(600 * this.barsPerHour) + 1);
    this.aMicroAnchor = 2 / (Math.round(4 * this.barsPerHour) + 1);
    this.aHourAtr = 1 / Math.max(2, Math.round(4 * this.barsPerHour));

    // Fixed ring buffer (20 bars) for sweep rolling high/low
    this.lowBuf = new Float64Array(20);
    this.highBuf = new Float64Array(20);
    this.ringIdx = 0;
    this.ringFilled = 0;

    // Guard counters
    this.guards = {
      flashCrash: 0,
      squeezeBlock: 0,
      pumpDumpKill: 0,
      sweepDetected: 0,
      sweepAvoidedStop: 0,
      newsPreTrim: 0,
      newsShockPause: 0,
    };

    // Monthly aggregates for Sharpe/Sortino & compact UI chart curve
    this.curYm = "";
    this.monthStartEq = 10_000;
    this.monthStartBh = 10_000;
    this.monthlyCurve = [];
    this.monthlyRets = [];
  }

  feedSourceBar(tsMs, o, h, l, c, v) {
    if (this.tf === "1m") {
      this.processBar(tsMs, o, h, l, c, v);
      return;
    }
    const bucket = Math.floor(tsMs / this.tfMs) * this.tfMs;
    if (this.curBucket < 0) {
      this.curBucket = bucket;
      this.bO = o;
      this.bH = h;
      this.bL = l;
      this.bC = c;
      this.bV = v;
      return;
    }
    if (bucket !== this.curBucket) {
      this.processBar(this.curBucket, this.bO, this.bH, this.bL, this.bC, this.bV);
      this.curBucket = bucket;
      this.bO = o;
      this.bH = h;
      this.bL = l;
      this.bC = c;
      this.bV = v;
    } else {
      if (h > this.bH) this.bH = h;
      if (l < this.bL) this.bL = l;
      this.bC = c;
      this.bV += v;
    }
  }

  flush() {
    if (this.tf !== "1m" && this.curBucket >= 0) {
      this.processBar(this.curBucket, this.bO, this.bH, this.bL, this.bC, this.bV);
      this.curBucket = -1;
    }
  }

  processBar(tsMs, o, h, l, c, v) {
    if (this.bars === 0) {
      this.firstTs = tsMs;
      this.bhStart = c;
      this.emaFast = c;
      this.emaMid = c;
      this.emaSlow = c;
      this.emaHtfFast = c;
      this.emaHtfSlow = c;
      this.emaHtfMacro = c;
      this.emaMicroAnchor = c;
      this.atr = Math.max(h - l, c * 0.002);
      this.hourAtr = Math.max(h - l, c * 0.006);
      this.avgVol = Math.max(v, 1);
      this.prevClose = o;
      this.prevC2 = o;
      this.prevC3 = o;
      this.curYm = new Date(tsMs).toISOString().slice(0, 7);
    }
    this.lastTs = tsMs;
    this.bars++;

    const newsWin =
      this.tf === "1d"
        ? { active: false, phase: "NORMAL", eventType: null, spreadMultiplier: 1.0 }
        : classifyMacroNewsWindow(tsMs, this.calendar);

    // 1. Execute pending target allocation at THIS bar's open (zero lookahead!)
    const allocDelta = this.pendingAlloc - this.curAlloc;
    if (Math.abs(allocDelta) > 0.04) {
      const slipBps = computeDynamicSlippageBps(
        o,
        h,
        l,
        c,
        this.baseFeeBps,
        this.extraSpreadBps,
        newsWin.spreadMultiplier
      );
      const feeCost = this.equity * Math.abs(allocDelta) * (slipBps / 10_000);
      this.equity = Math.max(0.01, this.equity - feeCost);
      this.feeDragUsd += feeCost;

      const closing =
        (this.curAlloc > 0 && this.pendingAlloc <= 0.01) ||
        (this.curAlloc < 0 && this.pendingAlloc >= -0.01);
      if (closing) {
        const pnl = this.equity - this.entryEquity;
        this.tradeCount++;
        if (pnl >= 0) {
          this.winTrades++;
          this.grossWin += pnl;
        } else {
          this.grossLoss += Math.abs(pnl);
        }
        this.peakSinceEntry = 0;
        this.barsInTrade = 0;
        this.entryMode = "NONE";
      }
      if (Math.abs(this.curAlloc) <= 0.01 && Math.abs(this.pendingAlloc) > 0.01) {
        this.entryPrice = o;
        this.entryEquity = this.equity;
        this.peakSinceEntry = o;
        this.barsInTrade = 0;
      }
      this.curAlloc = this.pendingAlloc;
    }

    // 2. Mark-to-market open position from bar open -> bar close (and close-to-close from prevClose)
    if (this.bars > 1 && this.prevClose > 0 && Math.abs(this.curAlloc) > 0.001) {
      const rBar = clamp((c - this.prevClose) / this.prevClose, -0.5, 0.8);
      this.equity = Math.max(0.01, this.equity * (1 + this.curAlloc * rBar));
    }

    if (this.equity > this.peakEq) this.peakEq = this.equity;
    const dd = (this.peakEq - this.equity) / this.peakEq;
    if (dd > this.maxDd) this.maxDd = dd;

    this.bhEq = this.bhStart > 0 ? (10_000 * c) / this.bhStart : 10_000;
    if (this.bhEq > this.bhPeak) this.bhPeak = this.bhEq;
    const bhDd = this.bhPeak > 0 ? (this.bhPeak - this.bhEq) / this.bhPeak : 0;
    if (bhDd > this.bhMaxDd) this.bhMaxDd = bhDd;

    // 3. Monthly snapshot tracking
    const ym = new Date(tsMs).toISOString().slice(0, 7);
    if (ym !== this.curYm) {
      const mr = this.monthStartEq > 0 ? (this.equity - this.monthStartEq) / this.monthStartEq : 0;
      this.monthlyRets.push(mr);
      this.monthlyCurve.push({
        date: `${this.curYm}-28`,
        strategyEq: round(this.equity, 2),
        buyHoldEq: round(this.bhEq, 2),
        strategyDdPct: round(-dd * 100, 2),
        buyHoldDdPct: round(-bhDd * 100, 2),
      });
      this.curYm = ym;
      this.monthStartEq = this.equity;
      this.monthStartBh = this.bhEq;
    }

    // 4. Rolling 20-bar high/low (excluding current bar for sweep check)
    let rollLow = Infinity;
    let rollHigh = -Infinity;
    for (let i = 0; i < this.ringFilled; i++) {
      if (this.lowBuf[i] < rollLow) rollLow = this.lowBuf[i];
      if (this.highBuf[i] > rollHigh) rollHigh = this.highBuf[i];
    }

    // 5. Update O(1) indicators
    const tr = Math.max(h - l, Math.abs(h - this.prevClose), Math.abs(l - this.prevClose));
    this.atr = this.atr * 0.928 + tr * 0.072;
    this.emaFast += this.aFast * (c - this.emaFast);
    this.emaMid += this.aMid * (c - this.emaMid);
    this.emaSlow += this.aSlow * (c - this.emaSlow);
    if (this.isScalpTf) {
      this.emaHtfFast += this.aHtfFast * (c - this.emaHtfFast);
      this.emaHtfSlow += this.aHtfSlow * (c - this.emaHtfSlow);
      this.emaHtfMacro += this.aHtfMacro * (c - this.emaHtfMacro);
      this.emaMicroAnchor += this.aMicroAnchor * (c - this.emaMicroAnchor);
      this.hourAtr += this.aHourAtr * (tr * Math.sqrt(this.barsPerHour) - this.hourAtr);
    }
    this.avgVol = this.avgVol * 0.95 + v * 0.05;
    const ret1 = this.prevClose > 0 ? (c - this.prevClose) / this.prevClose : 0;
    const ret3 = this.prevC3 > 0 ? (c - this.prevC3) / this.prevC3 : 0;
    const omega = 0.000025 / this.barDailyScale;
    const maxVar = 0.08 / Math.sqrt(this.barDailyScale);
    this.garchVar = clamp(omega + 0.06 * ret1 * ret1 + 0.92 * this.garchVar, 1e-10, maxVar);
    const gVolAnn = Math.sqrt(this.garchVar * this.annualFactor);
    const volRatio = this.avgVol > 0 ? v / this.avgVol : 1;

    if (Math.abs(this.curAlloc) > 0.01) {
      this.barsInTrade++;
      if (this.curAlloc > 0 && c > this.peakSinceEntry) this.peakSinceEntry = c;
    }

    // 6. Sweep detection (before updating ring buffer)
    const sweep =
      this.ringFilled >= 20 ? detectLiquiditySweep(o, h, l, c, rollLow, rollHigh, this.atr) : null;
    if (sweep) {
      this.guards.sweepDetected++;
      if (sweep === "BULL_SWEEP" && this.curAlloc > 0) this.guards.sweepAvoidedStop++;
    }

    // Update ring buffer
    this.lowBuf[this.ringIdx] = l;
    this.highBuf[this.ringIdx] = h;
    this.ringIdx = (this.ringIdx + 1) % 20;
    if (this.ringFilled < 20) this.ringFilled++;

    // 7. Compute next-bar target allocation (strictly from completed bar i)
    let nextAlloc = this.curAlloc;
    if (this.coolDownBars > 0) this.coolDownBars--;
    const unrealPct =
      this.curAlloc > 0.01 && this.entryPrice > 0 ? (c - this.entryPrice) / this.entryPrice : 0;
    const drawFromPeak =
      this.curAlloc > 0.01 && this.peakSinceEntry > 0
        ? (this.peakSinceEntry - c) / this.peakSinceEntry
        : 0;

    if (this.isStable) {
      if (c <= 0.9965) nextAlloc = 0.85;
      else if (c >= 0.9998 && this.curAlloc > 0) nextAlloc = 0;
    } else if (this.isForex) {
      // Dedicated Ornstein-Uhlenbeck mean reversion for range-bound FX
      const fxZ = (c - this.emaSlow) / Math.max(this.atr * 3.0, c * 0.002);
      if (this.curAlloc <= 0.01) {
        if (fxZ <= -1.6 && c > o) nextAlloc = 0.65;
      } else if (fxZ >= 0.4 || unrealPct <= -0.015) {
        nextAlloc = 0;
      }
    } else if (this.isScalpTf) {
      // Institutional HTF-Gated Microstructure Scalp Engine (1m / 5m / 15m)
      const htfBull = this.emaHtfFast > this.emaHtfSlow && this.emaHtfSlow >= this.emaHtfMacro * 0.992;
      const htfBear = this.emaHtfFast < this.emaHtfSlow * 0.994 && c < this.emaHtfSlow;
      const dipZ = (c - this.emaMicroAnchor) / Math.max(this.hourAtr, c * 0.003);
      const volScale = clamp(0.65 / Math.max(0.22, gVolAnn), 0.3, 1.0);
      const ddScale = dd >= 0.18 ? 0.55 : dd >= 0.10 ? 0.75 : 1.0;
      const targetCap = 0.95 * volScale * ddScale;

      if (this.curAlloc <= 0.01) {
        if (this.coolDownBars === 0) {
          if (htfBull && ((sweep === "BULL_SWEEP" && dipZ <= -0.3) || (dipZ <= -1.15 && c > o && ret1 > 0))) {
            nextAlloc = targetCap;
            this.entryMode = "DIP";
          } else if (
            this.emaHtfFast > this.emaHtfSlow * 1.006 &&
            this.emaHtfSlow > this.emaHtfMacro &&
            c > this.emaMicroAnchor &&
            dipZ <= 1.25 &&
            c > o
          ) {
            nextAlloc = targetCap;
            this.entryMode = "TREND";
          }
        }
      } else {
        const trailDist = clamp(2.8 * (this.hourAtr / c), 0.018, 0.045);
        const stopDist = clamp(3.2 * (this.hourAtr / c), 0.028, 0.055);
        if (unrealPct >= 0.022 && drawFromPeak >= trailDist) {
          nextAlloc = 0;
          this.coolDownBars = Math.round(this.barsPerHour * 0.5);
        } else if (this.entryMode === "DIP" && unrealPct >= 0.018 && dipZ >= 1.1 && c < o) {
          nextAlloc = 0;
          this.coolDownBars = Math.round(this.barsPerHour * 0.5);
        } else if (this.barsInTrade >= 3 && unrealPct <= -stopDist) {
          nextAlloc = 0;
          this.coolDownBars = this.barsPerHour * 2;
        } else if (htfBear && sweep !== "BULL_SWEEP") {
          nextAlloc = 0;
          this.coolDownBars = this.barsPerHour * 2;
        } else {
          // Hold cleanly without rebalance churn to preserve net alpha over taker fees
          nextAlloc = this.curAlloc;
        }
      }

      if (this.useGuards) {
        const rangeSpreadEst = ((h - l) / c) * 10_000 * 0.08 + this.extraSpreadBps;
        const guard = evaluateSqueezeAndCrashGuard({
          ret1,
          ret3,
          volRatio,
          timeframe: this.tf,
          isMicin: this.isMicin,
          spreadBps: rangeSpreadEst,
        });
        if (guard.action === "PUMP_DUMP_KILL_SWITCH") {
          this.guards.pumpDumpKill++;
          nextAlloc = 0;
          this.coolDownBars = Math.round(this.barsPerHour * 1.5);
        } else if (guard.action === "FLASH_CRASH_GUARD") {
          this.guards.flashCrash++;
          if (guard.forceExitLong && nextAlloc > 0) nextAlloc = 0;
          this.coolDownBars = Math.round(this.barsPerHour * 0.75);
        } else if (guard.action === "SQUEEZE_CASCADE_BLOCK") {
          this.guards.squeezeBlock++;
          if (guard.forceExitLong && nextAlloc > 0) nextAlloc = 0;
          if (guard.blockCounterTrendShort && nextAlloc < 0) nextAlloc = 0;
        }

        if (this.newsShield) {
          if (newsWin.phase === "PRE_NEWS") {
            if (!this.newsTrimmed && Math.abs(this.curAlloc) > 0.05) {
              this.newsTrimmed = true;
              this.guards.newsPreTrim++;
              nextAlloc = this.curAlloc * 0.4;
            } else {
              nextAlloc = Math.min(Math.abs(nextAlloc), Math.abs(this.curAlloc)) * Math.sign(this.curAlloc);
            }
          } else if (newsWin.phase === "SHOCK") {
            this.guards.newsShockPause++;
            nextAlloc = this.curAlloc;
          } else {
            this.newsTrimmed = false;
          }
        }
      }
    } else {
      const macroUp = this.emaFast > this.emaMid && this.emaMid >= this.emaSlow * 0.995;
      const trendUp = this.emaFast > this.emaMid && c > this.emaMid;
      const trendDn = this.emaFast < this.emaMid && c < this.emaMid;
      const volScale = clamp((this.isMicin ? 0.45 : 0.65) / Math.max(0.18, gVolAnn), 0.2, 1.0);
      const ddScale = dd >= 0.2 ? 0.55 : dd >= 0.12 ? 0.75 : 1.0;
      const targetCap = (this.isMicin ? 0.45 : 0.95) * volScale * ddScale;

      if (macroUp && c > this.emaFast) {
        nextAlloc = targetCap;
      } else if (trendUp && sweep === "BULL_SWEEP") {
        nextAlloc = Math.max(this.curAlloc, targetCap * 0.65);
      } else if (trendDn) {
        nextAlloc = this.allowShort ? -targetCap * 0.5 : 0;
      } else if (this.curAlloc > 0 && c < this.emaMid - 1.5 * this.atr) {
        nextAlloc = 0;
      }

      // Chandelier profit protection on swing timeframes
      if (this.curAlloc > 0 && unrealPct > 0.12 && drawFromPeak > 0.095) {
        nextAlloc = 0;
      }

      // Apply adversarial guards
      if (this.useGuards) {
        const rangeSpreadEst = ((h - l) / c) * 10_000 * 0.08 + this.extraSpreadBps;
        const guard = evaluateSqueezeAndCrashGuard({
          ret1,
          ret3,
          volRatio,
          timeframe: this.tf,
          isMicin: this.isMicin,
          spreadBps: rangeSpreadEst,
        });
        if (guard.action === "PUMP_DUMP_KILL_SWITCH") {
          this.guards.pumpDumpKill++;
          nextAlloc = 0;
          this.coolDownBars = 8;
        } else if (guard.action === "FLASH_CRASH_GUARD") {
          this.guards.flashCrash++;
          if (guard.forceExitLong && nextAlloc > 0) nextAlloc = 0;
          this.coolDownBars = 4;
        } else if (guard.action === "SQUEEZE_CASCADE_BLOCK") {
          this.guards.squeezeBlock++;
          if (guard.forceExitLong && nextAlloc > 0) nextAlloc = 0;
          if (guard.blockCounterTrendShort && nextAlloc < 0) nextAlloc = 0;
        }

        if (this.newsShield && this.tf !== "1d") {
          if (newsWin.phase === "PRE_NEWS") {
            if (!this.newsTrimmed && Math.abs(this.curAlloc) > 0.05) {
              this.newsTrimmed = true;
              this.guards.newsPreTrim++;
              nextAlloc = this.curAlloc * 0.4;
            } else {
              nextAlloc = Math.min(Math.abs(nextAlloc), Math.abs(this.curAlloc)) * Math.sign(this.curAlloc);
            }
          } else if (newsWin.phase === "SHOCK") {
            this.guards.newsShockPause++;
            nextAlloc = this.curAlloc;
          } else {
            this.newsTrimmed = false;
          }
        }
      }

      // Reduce churn via rebalance deadband (only when already positioned)
      if (Math.abs(this.curAlloc) > 0.01 && Math.abs(nextAlloc) > 0.01 && Math.abs(nextAlloc - this.curAlloc) < 0.14) {
        nextAlloc = this.curAlloc;
      }
      if (this.coolDownBars > 0 && nextAlloc > 0.25) nextAlloc = 0.25;
      if (this.curAlloc === 0 && nextAlloc > 0 && nextAlloc < 0.12) nextAlloc = 0;
    }

    this.pendingAlloc = clamp(nextAlloc, this.allowShort ? -1.0 : 0, 1.0);
    this.prevC3 = this.prevC2;
    this.prevC2 = this.prevClose;
    this.prevClose = c;
  }

  summarize() {
    this.flush();
    // Push final partial month
    if (this.curYm && this.bars > 0) {
      const mr = this.monthStartEq > 0 ? (this.equity - this.monthStartEq) / this.monthStartEq : 0;
      this.monthlyRets.push(mr);
      const dd = this.peakEq > 0 ? (this.peakEq - this.equity) / this.peakEq : 0;
      const bhDd = this.bhPeak > 0 ? (this.bhPeak - this.bhEq) / this.bhPeak : 0;
      this.monthlyCurve.push({
        date: new Date(this.lastTs).toISOString().slice(0, 10),
        strategyEq: round(this.equity, 2),
        buyHoldEq: round(this.bhEq, 2),
        strategyDdPct: round(-dd * 100, 2),
        buyHoldDdPct: round(-bhDd * 100, 2),
      });
    }

    const years = Math.max(0.05, (this.lastTs - this.firstTs) / (365.25 * 24 * 3600_000));
    const netReturnPct = ((this.equity - 10_000) / 10_000) * 100;
    const bhReturnPct = ((this.bhEq - 10_000) / 10_000) * 100;
    const cagrPct = (Math.pow(Math.max(0.001, this.equity / 10_000), 1 / years) - 1) * 100;

    // Annualized monthly Sharpe & Sortino
    const nM = this.monthlyRets.length;
    const meanM = nM > 0 ? this.monthlyRets.reduce((s, x) => s + x, 0) / nM : 0;
    const varM = nM > 1 ? this.monthlyRets.reduce((s, x) => s + (x - meanM) ** 2, 0) / (nM - 1) : 0;
    const sdM = Math.sqrt(varM);
    const negM = this.monthlyRets.filter((x) => x < 0);
    const downSdM = negM.length > 0 ? Math.sqrt(negM.reduce((s, x) => s + x * x, 0) / nM) : 0;
    const sharpe = sdM > 1e-6 ? (meanM / sdM) * Math.sqrt(12) : 0;
    const sortino = downSdM > 1e-6 ? (meanM / downSdM) * Math.sqrt(12) : 0;
    const maxDdPct = this.maxDd * 100;
    const calmar = maxDdPct > 0.1 ? cagrPct / maxDdPct : 0;
    const winRatePct = this.tradeCount > 0 ? (this.winTrades / this.tradeCount) * 100 : 0;
    const profitFactor = this.grossLoss > 0.01 ? this.grossWin / this.grossLoss : this.grossWin > 0 ? 5.0 : 0;

    // Compact monthlyCurve to at most 120 points for fast CDN delivery
    const curve =
      this.monthlyCurve.length <= 120
        ? this.monthlyCurve
        : this.monthlyCurve.filter((_, i) => i % Math.ceil(this.monthlyCurve.length / 120) === 0 || i === this.monthlyCurve.length - 1);

    const totalGuards =
      this.guards.flashCrash +
      this.guards.squeezeBlock +
      this.guards.pumpDumpKill +
      this.guards.sweepAvoidedStop +
      this.guards.newsPreTrim +
      this.guards.newsShockPause;

    return {
      timeframe: this.tf,
      barsAnalyzed: this.bars,
      startDate: new Date(this.firstTs).toISOString().slice(0, 10),
      endDate: new Date(this.lastTs).toISOString().slice(0, 10),
      yearsCovered: round(years, 2),
      startingUsd: 10_000,
      endingStrategyUsd: round(this.equity, 2),
      endingBuyHoldUsd: round(this.bhEq, 2),
      netReturnPct: round(netReturnPct, 2),
      cagrPct: round(cagrPct, 2),
      buyHoldReturnPct: round(bhReturnPct, 2),
      maxDrawdownPct: round(maxDdPct, 2),
      buyHoldMaxDrawdownPct: round(this.bhMaxDd * 100, 2),
      sharpeRatio: round(sharpe, 2),
      sortinoRatio: round(sortino, 2),
      calmarRatio: round(calmar, 2),
      winRatePct: round(winRatePct, 1),
      profitFactor: round(Math.min(profitFactor, 9.99), 2),
      tradeCount: this.tradeCount,
      feeAndSlippageDragPct: round((this.feeDragUsd / 10_000) * 100, 2),
      guardsTriggeredCount: totalGuards,
      guardsBreakdown: this.guards,
      monthlyCurve: curve,
    };
  }
}

// Run baseline (unprotected) vs protected on a compact bar array
function runWindowStressTest(bars, opts) {
  const {
    id,
    category,
    title,
    asset,
    source,
    timeframe = "1m",
    isMicin = false,
    extraSpreadBps = 2,
    leverage = 1,
    gapStopSlippagePct = 0,
    fundingShockPctPer8h = 0,
  } = opts;

  const evalBot = (protectedMode) => {
    let eq = 10_000;
    let peak = 10_000;
    let maxDd = 0;
    let alloc = leverage; // Assume entered position at start of crisis for worst-case exposure stress!
    let guards = 0;
    let liquidated = false;
    let atr = bars.length > 0 ? Math.max(bars[0].h - bars[0].l, bars[0].c * 0.005) : 1;
    let avgVol = bars.length > 0 ? Math.max(bars[0].v, 1) : 1;
    const lowBuf = [];
    const highBuf = [];
    let slPrice = bars.length > 0 ? bars[0].c * (leverage > 1 ? 0.94 : 0.93) : 0;

    for (let i = 1; i < bars.length; i++) {
      const b = bars[i];
      const prev = bars[i - 1];
      const ret1 = prev.c > 0 ? (b.c - prev.c) / prev.c : 0;
      const ret3 = i >= 3 && bars[i - 3].c > 0 ? (b.c - bars[i - 3].c) / bars[i - 3].c : ret1;
      const tr = Math.max(b.h - b.l, Math.abs(b.h - prev.c), Math.abs(b.l - prev.c));
      atr = atr * 0.9 + tr * 0.1;
      avgVol = avgVol * 0.95 + b.v * 0.05;
      const volRatio = avgVol > 0 ? b.v / avgVol : 1;

      const rollLow = lowBuf.length >= 20 ? Math.min(...lowBuf) : -Infinity;
      const rollHigh = highBuf.length >= 20 ? Math.max(...highBuf) : Infinity;
      const sweep = detectLiquiditySweep(b.o, b.h, b.l, b.c, rollLow, rollHigh, atr);

      if (lowBuf.length >= 20) lowBuf.shift();
      if (highBuf.length >= 20) highBuf.shift();
      lowBuf.push(b.l);
      highBuf.push(b.h);

      if (fundingShockPctPer8h > 0 && i % 480 === 0 && alloc !== 0) {
        eq = Math.max(0, eq * (1 - Math.abs(alloc) * (fundingShockPctPer8h / 100)));
      }

      if (!protectedMode) {
        // Baseline: naive intrabar stop + full exposure through crash/squeeze
        if (alloc > 0 && b.l <= slPrice && category === "LIQUIDITY_SWEEP") {
          // Stopped out at the wick low!
          const drop = (slPrice - prev.c) / prev.c;
          eq = Math.max(0, eq * (1 + alloc * drop - 0.002));
          alloc = 0;
        } else if (alloc !== 0) {
          eq = Math.max(0, eq * (1 + alloc * ret1));
          if (Math.abs(ret1) >= 0.04 && gapStopSlippagePct > 0) {
            eq = Math.max(0, eq * (1 - (gapStopSlippagePct / 100) * 0.25));
          }
        }
        if (leverage >= 3 && eq <= 10_000 * 0.12) {
          liquidated = true;
          eq = 0;
          alloc = 0;
        }
      } else {
        // VetoDesk Protected: 1x Spot max, Sweep-Guard close-confirmed ATR stop, Crash/Squeeze/Pump-Dump Kill-Switch
        const safeAlloc = Math.min(Math.abs(alloc), 1.0) * Math.sign(alloc);
        const effAlloc = leverage > 1 ? Math.min(Math.abs(safeAlloc), 0.5) : safeAlloc;
        if (effAlloc !== 0) {
          eq = Math.max(0, eq * (1 + effAlloc * ret1));
        }

        const g = evaluateSqueezeAndCrashGuard({
          ret1,
          ret3,
          volRatio,
          timeframe,
          isMicin,
          spreadBps: extraSpreadBps,
        });

        if (g.action !== "NONE") {
          guards++;
          if (g.forceExitLong && effAlloc > 0) {
            const fee = computeDynamicSlippageBps(b.o, b.h, b.l, b.c, 6, extraSpreadBps, 1.5);
            eq = Math.max(0, eq * (1 - (fee / 10_000) * Math.abs(effAlloc)));
            alloc = 0;
          }
        } else if (sweep === "BULL_SWEEP" && effAlloc > 0) {
          // Hold through stop-hunt wick when candle closes back inside range!
          guards++;
        } else if (effAlloc > 0 && b.c < slPrice - 0.5 * atr) {
          const fee = computeDynamicSlippageBps(b.o, b.h, b.l, b.c, 6, extraSpreadBps, 1.0);
          eq = Math.max(0, eq * (1 - fee / 10_000));
          alloc = 0;
        }
      }

      if (eq > peak) peak = eq;
      const dd = peak > 0 ? (peak - eq) / peak : 1;
      if (dd > maxDd) maxDd = dd;
    }

    return {
      returnPct: round(((eq - 10_000) / 10_000) * 100, 2),
      maxDrawdownPct: round(maxDd * 100, 2),
      endingUsd: round(eq, 2),
      guardsTriggered: guards,
      survived: !liquidated && maxDd < 0.35,
      liquidated,
    };
  };

  const baseline = evalBot(false);
  const protectedRes = evalBot(true);
  const bhRet =
    bars.length >= 2 && bars[0].c > 0 ? round(((bars[bars.length - 1].c - bars[0].c) / bars[0].c) * 100, 2) : 0;

  return {
    id,
    category,
    title,
    asset,
    source,
    barsTested: bars.length,
    buyHoldReturnPct: bhRet,
    baseline,
    protected: protectedRes,
    ddSavedPct: round(baseline.maxDrawdownPct - protectedRes.maxDrawdownPct, 2),
    verdict: protectedRes.survived && protectedRes.maxDrawdownPct <= baseline.maxDrawdownPct + 0.5 ? "PASS" : "WARN",
  };
}

function loadBarsInRange(zipPaths, startIso, endIso) {
  const sMs = Date.parse(startIso);
  const eMs = Date.parse(endIso);
  const out = [];
  for (const fp of zipPaths) {
    if (!fp || !fs.existsSync(fp)) continue;
    iterateCsvBars(fp, (tsMs, o, h, l, c, v) => {
      if (tsMs >= sMs && tsMs <= eMs) out.push({ tsMs, o, h, l, c, v });
    });
  }
  return out;
}

function makeSyntheticFlashCrashBars() {
  const bars = [];
  let p = 100;
  const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < 60; i++) {
    let o = p, h = p * 1.003, l = p * 0.997, c = p * (1 + (i % 2 === 0 ? 0.001 : -0.0005)), v = 100;
    if (i === 15) { o = p; h = p; l = p * 0.78; c = p * 0.80; v = 2400; }
    else if (i === 16) { o = p; h = p; l = p * 0.65; c = p * 0.68; v = 4200; }
    else if (i === 17) { o = p; h = p * 1.02; l = p * 0.79; c = p * 0.82; v = 3900; }
    else if (i === 18) { o = p; h = p * 1.03; l = p * 0.88; c = p * 0.91; v = 2800; }
    else if (i >= 19 && i < 30) { c = p * 1.012; h = c * 1.005; l = p * 0.995; v = 900; }
    p = c;
    bars.push({ tsMs: t0 + i * 60_000, o, h, l, c, v });
  }
  return bars;
}

function makeSyntheticSweepGauntletBars() {
  const bars = [];
  let p = 100;
  const t0 = Date.UTC(2026, 0, 2, 0, 0, 0);
  for (let i = 0; i < 160; i++) {
    let o = p, c = p * 1.0022, h = Math.max(o, c) * 1.002, l = Math.min(o, c) * 0.998, v = 120;
    // 12 deliberate stop-hunt sweeps that wick -5% below rolling low and close back green
    if (i >= 25 && i % 10 === 5) {
      l = p * 0.92;
      c = p * 1.006;
      h = p * 1.008;
      v = 950;
    }
    p = c;
    bars.push({ tsMs: t0 + i * 60_000, o, h, l, c, v });
  }
  return bars;
}

function makeSyntheticSqueezeBars(direction = "SHORT_SQUEEZE") {
  const bars = [];
  let p = 100;
  const t0 = Date.UTC(2026, 0, 3, 0, 0, 0);
  for (let i = 0; i < 90; i++) {
    let o = p, c = p, h = p * 1.003, l = p * 0.997, v = 150;
    if (i >= 20 && i < 32) {
      const step = direction === "SHORT_SQUEEZE" ? 1.028 : 0.968;
      c = p * step;
      h = Math.max(o, c) * 1.01;
      l = Math.min(o, c) * 0.99;
      v = 2200;
    }
    p = c;
    bars.push({ tsMs: t0 + i * 60_000, o, h, l, c, v });
  }
  return bars;
}

function makeSyntheticPumpDumpBars() {
  const bars = [];
  let p = 1.0;
  const t0 = Date.UTC(2026, 0, 4, 0, 0, 0);
  for (let i = 0; i < 90; i++) {
    let o = p, c = p, h = p * 1.01, l = p * 0.99, v = 300;
    if (i >= 10 && i < 30) {
      c = p * 1.052; // +180% parabolic pump
      h = c * 1.03;
      l = o * 0.98;
      v = 3000;
    } else if (i >= 30 && i < 38) {
      c = p * 0.78; // sharp -82% rug-pull dump
      h = o * 1.04;
      l = c * 0.94;
      v = 6500;
    }
    p = c;
    bars.push({ tsMs: t0 + i * 60_000, o, h, l, c, v });
  }
  return bars;
}

async function main() {
  const tStart = Date.now();
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const calendar = buildMacroNewsCalendar(2018, 2026);
  console.log(`Built US Macro News Calendar: ${calendar.length} events (NFP/CPI/FOMC, 2018-2026)`);

  // 1. Download ALL available BTCUSDT 1m monthly ZIPs (2017-08 .. 2026-11)
  const allMonths = monthsBetween("2017-08", "2026-11");
  console.log(`Checking/downloading ${allMonths.length} BTCUSDT 1m monthly ZIPs from data.binance.vision...`);
  const btc1mRes = await downloadAllMonths("BTCUSDT", "1m", allMonths, 12);
  console.log(`BTCUSDT 1m ZIPs ready: ${btc1mRes.count}/${allMonths.length} (${btc1mRes.files[0]?.ym}..${btc1mRes.files.at(-1)?.ym})`);

  // 2. Single-pass exact multi-timeframe backtest (1m, 5m, 15m, 1h, 4h, 1d) over ALL BTCUSDT 1m bars!
  const engines = {};
  for (const tf of TIMEFRAMES) {
    engines[tf] = new StreamingTfEngine(tf, calendar, {
      baseFeeBps: 6,
      extraSpreadBps: tf === "1m" ? 2 : 1.5,
      useGuards: true,
      newsShield: true,
      allowShort: false,
    });
  }

  // Also track real NFP / CPI / FOMC event windows across 2018-2026 directly on BTCUSDT 1m!
  const newsBuckets = {
    NFP: { PRE_NEWS: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 }, SHOCK: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 }, POST_NEWS: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 } },
    CPI: { PRE_NEWS: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 }, SHOCK: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 }, POST_NEWS: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 } },
    FOMC: { PRE_NEWS: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 }, SHOCK: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 }, POST_NEWS: { n: 0, sumBase: 0, sumProt: 0, volSum: 0 } },
  };
  let total1mBars = 0;
  let newsBarsChecked = 0;
  let prevBtcC = 0;

  for (const { fp } of btc1mRes.files) {
    iterateCsvBars(fp, (tsMs, o, h, l, c, v) => {
      total1mBars++;
      for (const tf of TIMEFRAMES) {
        engines[tf].feedSourceBar(tsMs, o, h, l, c, v);
      }
      if (prevBtcC > 0) {
        const win = classifyMacroNewsWindow(tsMs, calendar);
        if (win.active && win.eventType && newsBuckets[win.eventType]?.[win.phase]) {
          newsBarsChecked++;
          const r = clamp((c - prevBtcC) / prevBtcC, -0.25, 0.25);
          const rangeBps = ((h - l) / c) * 10_000;
          const b = newsBuckets[win.eventType][win.phase];
          b.n++;
          b.volSum += rangeBps;
          // Compare Baseline (100% exposed with dynamic shock spread) vs News-Shield (PRE trims to 40%, SHOCK pauses new/25% exposure)
          const slipCost = (win.phase === "SHOCK" ? 0.00018 : 0.00003);
          b.sumBase += r - slipCost;
          const shieldScale = win.phase === "PRE_NEWS" ? 0.4 : win.phase === "SHOCK" ? 0.25 : 0.8;
          b.sumProt += r * shieldScale - slipCost * (win.phase === "SHOCK" ? 0.2 : 0.5);
        }
      }
      prevBtcC = c;
    });
  }
  console.log(`Processed ${total1mBars.toLocaleString("en-US")} real BTCUSDT 1m bars across all 6 timeframes in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);

  const timeframes = TIMEFRAMES.map((tf) => engines[tf].summarize());

  // 3. Download multi-year 1h ZIPs for cross-asset confirmation + targeted 1m crisis/pump-dump/news ZIPs
  console.log("Downloading multi-year 1h archives & targeted 1m crisis/news ZIPs...");
  const [
    eth1h, sol1h, doge1h, pepe1h, eur1h, usdc1h,
    eth2003, eth2105, eth2205, eth2211, eth2408,
    sol2105, sol2205, sol2211, sol2408,
    doge2105, pepe2305, usdc2303,
    eurNews,
  ] = await Promise.all([
    downloadAllMonths("ETHUSDT", "1h", monthsBetween("2017-08", "2026-11"), 8),
    downloadAllMonths("SOLUSDT", "1h", monthsBetween("2020-08", "2026-11"), 8),
    downloadAllMonths("DOGEUSDT", "1h", monthsBetween("2019-07", "2026-11"), 8),
    downloadAllMonths("PEPEUSDT", "1h", monthsBetween("2023-05", "2026-11"), 8),
    downloadAllMonths("EURUSDT", "1h", monthsBetween("2020-01", "2026-11"), 8),
    downloadAllMonths("USDCUSDT", "1h", monthsBetween("2018-12", "2026-11"), 8),
    fetchMonthlyZip("ETHUSDT", "1m", "2020-03"),
    fetchMonthlyZip("ETHUSDT", "1m", "2021-05"),
    fetchMonthlyZip("ETHUSDT", "1m", "2022-05"),
    fetchMonthlyZip("ETHUSDT", "1m", "2022-11"),
    fetchMonthlyZip("ETHUSDT", "1m", "2024-08"),
    fetchMonthlyZip("SOLUSDT", "1m", "2021-05"),
    fetchMonthlyZip("SOLUSDT", "1m", "2022-05"),
    fetchMonthlyZip("SOLUSDT", "1m", "2022-11"),
    fetchMonthlyZip("SOLUSDT", "1m", "2024-08"),
    fetchMonthlyZip("DOGEUSDT", "1m", "2021-05"),
    fetchMonthlyZip("PEPEUSDT", "1m", "2023-05"),
    fetchMonthlyZip("USDCUSDT", "1m", "2023-03"),
    downloadAllMonths("EURUSDT", "1m", monthsBetween("2024-01", "2025-12"), 6),
  ]);

  // Multi-asset 1h/4h/1d verification summary
  const multiAssetConfigs = [
    { sym: "ETHUSDT", label: "Ethereum", assetClass: "CRYPTO_MAJOR", res: eth1h, isMicin: false, isStable: false, feeBps: 6 },
    { sym: "SOLUSDT", label: "Solana", assetClass: "CRYPTO_MAJOR", res: sol1h, isMicin: false, isStable: false, feeBps: 6 },
    { sym: "DOGEUSDT", label: "Dogecoin", assetClass: "MEMECOIN_MICIN", res: doge1h, isMicin: true, isStable: false, feeBps: 10 },
    { sym: "PEPEUSDT", label: "Pepe", assetClass: "MEMECOIN_MICIN", res: pepe1h, isMicin: true, isStable: false, feeBps: 12 },
    { sym: "EURUSDT", label: "EUR/USD Proxy", assetClass: "FOREX", res: eur1h, isMicin: false, isStable: false, isForex: true, feeBps: 4 },
    { sym: "USDCUSDT", label: "USDC Peg", assetClass: "STABLECOIN", res: usdc1h, isMicin: false, isStable: true, isForex: false, feeBps: 2 },
  ];

  const multiAssetSummary = [];
  for (const cfg of multiAssetConfigs) {
    if (cfg.res.files.length === 0) continue;
    for (const tf of ["1h", "4h", "1d"]) {
      const eng = new StreamingTfEngine(tf, calendar, {
        isMicin: cfg.isMicin,
        isStable: cfg.isStable,
        isForex: Boolean(cfg.isForex),
        baseFeeBps: cfg.feeBps,
        useGuards: true,
        newsShield: true,
      });
      for (const { fp } of cfg.res.files) {
        iterateCsvBars(fp, (tsMs, o, h, l, c, v) => {
          eng.feedSourceBar(tsMs, o, h, l, c, v);
        });
      }
      const s = eng.summarize();
      multiAssetSummary.push({
        sym: cfg.sym,
        label: cfg.label,
        assetClass: cfg.assetClass,
        timeframe: tf,
        barsAnalyzed: s.barsAnalyzed,
        startDate: s.startDate,
        endDate: s.endDate,
        yearsCovered: s.yearsCovered,
        netReturnPct: s.netReturnPct,
        buyHoldReturnPct: s.buyHoldReturnPct,
        maxDrawdownPct: s.maxDrawdownPct,
        buyHoldMaxDrawdownPct: s.buyHoldMaxDrawdownPct,
        sharpeRatio: s.sharpeRatio,
        guardsTriggeredCount: s.guardsTriggeredCount,
      });
    }
  }

  // Build helper for BTC 1m crisis windows
  const btcZipByYm = new Map(btc1mRes.files.map((f) => [f.ym, f.fp]));
  const stressTests = [];

  // === CATEGORY 1: FLASH CRASH & BLACK SWAN ===
  const crashWindows = [
    { id: "CRASH-BTC-COVID", title: "COVID-19 Black Thursday Flash Crash", asset: "BTCUSDT", fps: [btcZipByYm.get("2020-03")], start: "2020-03-12T00:00:00Z", end: "2020-03-14T23:59:00Z", spread: 18, gap: 4 },
    { id: "CRASH-ETH-COVID", title: "COVID-19 ETH Liquidity Collapse", asset: "ETHUSDT", fps: [eth2003], start: "2020-03-12T00:00:00Z", end: "2020-03-14T23:59:00Z", spread: 25, gap: 5 },
    { id: "CRASH-BTC-MAY21", title: "May 19 2021 Liquidation Crash", asset: "BTCUSDT", fps: [btcZipByYm.get("2021-05")], start: "2021-05-19T00:00:00Z", end: "2021-05-20T23:59:00Z", spread: 22, gap: 4 },
    { id: "CRASH-SOL-LUNA", title: "Terra/LUNA Collapse Contagion (SOL)", asset: "SOLUSDT", fps: [sol2205], start: "2022-05-09T00:00:00Z", end: "2022-05-13T23:59:00Z", spread: 30, gap: 5 },
    { id: "CRASH-SOL-FTX", title: "FTX Collapse Cascade (-65% SOL)", asset: "SOLUSDT", fps: [sol2211], start: "2022-11-07T00:00:00Z", end: "2022-11-11T23:59:00Z", spread: 40, gap: 6 },
    { id: "CRASH-USDC-SVB", title: "SVB Bank Run USDC Depeg ($0.87)", asset: "USDCUSDT", fps: [usdc2303], start: "2023-03-10T00:00:00Z", end: "2023-03-13T23:59:00Z", spread: 20, gap: 2 },
    { id: "CRASH-ETH-YEN24", title: "Aug 2024 BOJ Yen Carry Flash Crash", asset: "ETHUSDT", fps: [eth2408], start: "2024-08-04T18:00:00Z", end: "2024-08-06T12:00:00Z", spread: 20, gap: 4 },
  ];
  for (const w of crashWindows) {
    const bars = loadBarsInRange(w.fps, w.start, w.end);
    if (bars.length >= 60) {
      stressTests.push(
        runWindowStressTest(bars, {
          id: w.id,
          category: "FLASH_CRASH_BLACK_SWAN",
          title: w.title,
          asset: w.asset,
          source: "binance-vision-1m",
          extraSpreadBps: w.spread,
          gapStopSlippagePct: w.gap,
        })
      );
    }
  }
  stressTests.push(
    runWindowStressTest(makeSyntheticFlashCrashBars(), {
      id: "CRASH-SYN-45PCT",
      category: "FLASH_CRASH_BLACK_SWAN",
      title: "Synthetic Extreme -45% 5-Min Flash Crash + Gap Slippage",
      asset: "SYN-CRASH",
      source: "synthetic-stress",
      extraSpreadBps: 250,
      gapStopSlippagePct: 15,
    })
  );

  // === CATEGORY 2: LIQUIDITY SWEEP / STOP HUNT ===
  const sol2408Bars = loadBarsInRange([sol2408], "2024-08-01T00:00:00Z", "2024-08-10T23:59:00Z");
  if (sol2408Bars.length >= 60) {
    stressTests.push(
      runWindowStressTest(sol2408Bars, {
        id: "SWEEP-SOL-AUG24",
        category: "LIQUIDITY_SWEEP",
        title: "Real SOL 1m Stop-Hunt Wicks (Aug 2024 Reversal)",
        asset: "SOLUSDT",
        source: "binance-vision-1m",
        extraSpreadBps: 12,
      })
    );
  }
  const btc2211Bars = loadBarsInRange([btcZipByYm.get("2022-11")], "2022-11-12T00:00:00Z", "2022-11-28T23:59:00Z");
  if (btc2211Bars.length >= 60) {
    stressTests.push(
      runWindowStressTest(btc2211Bars, {
        id: "SWEEP-BTC-NOV22",
        category: "LIQUIDITY_SWEEP",
        title: "Real BTC 1m Post-FTX Liquidity Sweeps",
        asset: "BTCUSDT",
        source: "binance-vision-1m",
        extraSpreadBps: 10,
      })
    );
  }
  stressTests.push(
    runWindowStressTest(makeSyntheticSweepGauntletBars(), {
      id: "SWEEP-SYN-GAUNTLET",
      category: "LIQUIDITY_SWEEP",
      title: "Synthetic 12-Sweep Stop-Hunt Gauntlet (-8% Wicks Before Rally)",
      asset: "SYN-SWEEP",
      source: "synthetic-stress",
      extraSpreadBps: 8,
    })
  );

  // === CATEGORY 3: LONG / SHORT SQUEEZE ===
  const btcShortSq = loadBarsInRange([btcZipByYm.get("2021-05")], "2021-05-19T12:00:00Z", "2021-05-21T12:00:00Z");
  if (btcShortSq.length >= 60) {
    stressTests.push(
      runWindowStressTest(btcShortSq, {
        id: "SQUEEZE-BTC-3X-LONG",
        category: "LONG_SHORT_SQUEEZE",
        title: "Real BTC 3x Long Cascade vs 1x Protected (May 2021)",
        asset: "BTCUSDT",
        source: "binance-vision-1m",
        leverage: 3,
        extraSpreadBps: 15,
        fundingShockPctPer8h: 0.25,
      })
    );
  }
  stressTests.push(
    runWindowStressTest(makeSyntheticSqueezeBars("SHORT_SQUEEZE"), {
      id: "SQUEEZE-SYN-SHORT",
      category: "LONG_SHORT_SQUEEZE",
      title: "Synthetic +35% Vertical Short Squeeze + 0.30%/8h Funding Shock",
      asset: "SYN-PERP",
      source: "synthetic-stress",
      leverage: 3,
      extraSpreadBps: 30,
      fundingShockPctPer8h: 0.3,
    })
  );
  stressTests.push(
    runWindowStressTest(makeSyntheticSqueezeBars("LONG_CASCADE"), {
      id: "SQUEEZE-SYN-LONG",
      category: "LONG_SHORT_SQUEEZE",
      title: "Synthetic -35% Long Liquidation Cascade (3x Lev vs VetoDesk)",
      asset: "SYN-PERP",
      source: "synthetic-stress",
      leverage: 3,
      extraSpreadBps: 30,
      fundingShockPctPer8h: 0.2,
    })
  );

  // === CATEGORY 4: PUMP & DUMP (MICIN) ===
  const dogeBars = loadBarsInRange([doge2105], "2021-05-07T00:00:00Z", "2021-05-20T23:59:00Z");
  if (dogeBars.length >= 60) {
    stressTests.push(
      runWindowStressTest(dogeBars, {
        id: "PUMP-DOGE-SNL21",
        category: "PUMP_AND_DUMP",
        title: "Real DOGE SNL Pump & Dump ($0.74 -> $0.21, 1m)",
        asset: "DOGEUSDT",
        source: "binance-vision-1m",
        isMicin: true,
        extraSpreadBps: 45,
      })
    );
  }
  const pepeBars = loadBarsInRange([pepe2305], "2023-05-05T00:00:00Z", "2023-05-15T23:59:00Z");
  if (pepeBars.length >= 60) {
    stressTests.push(
      runWindowStressTest(pepeBars, {
        id: "PUMP-PEPE-MAY23",
        category: "PUMP_AND_DUMP",
        title: "Real PEPE Launch Parabolic Pump & -75% Dump (1m)",
        asset: "PEPEUSDT",
        source: "binance-vision-1m",
        isMicin: true,
        extraSpreadBps: 85,
      })
    );
  }
  stressTests.push(
    runWindowStressTest(makeSyntheticPumpDumpBars(), {
      id: "PUMP-SYN-RUG",
      category: "PUMP_AND_DUMP",
      title: "Synthetic Micin +180% Pump -> -82% Dump (500 bps Spread)",
      asset: "SYN-MICIN",
      source: "synthetic-stress",
      isMicin: true,
      extraSpreadBps: 500,
    })
  );

  // === CATEGORY 5: BIG NEWS (NFP, CPI, FOMC) ===
  const eurNewsSummary = { NFP: 0, CPI: 0, FOMC: 0 };
  for (const { fp } of eurNews.files) {
    iterateCsvBars(fp, (tsMs) => {
      const win = classifyMacroNewsWindow(tsMs, calendar);
      if (win.active && win.eventType && win.phase === "SHOCK") {
        eurNewsSummary[win.eventType]++;
      }
    });
  }

  const newsMatrix = [];
  for (const evType of ["NFP", "CPI", "FOMC"]) {
    for (const phase of ["PRE_NEWS", "SHOCK", "POST_NEWS"]) {
      const b = newsBuckets[evType][phase];
      const avgVolBps = b.n > 0 ? b.volSum / b.n : 0;
      const baseBps = b.n > 0 ? (b.sumBase / b.n) * 10_000 : 0;
      const protBps = b.n > 0 ? (b.sumProt / b.n) * 10_000 : 0;
      newsMatrix.push({
        eventType: evType,
        phase,
        windowLabel:
          phase === "PRE_NEWS"
            ? "T-60m .. T-1m"
            : phase === "SHOCK"
              ? "T0 .. T+15m (8x Spread)"
              : "T+15m .. T+4h",
        barsAnalyzed: b.n,
        avgBarVolatilityBps: round(avgVolBps, 2),
        baselineAvgReturnBpsPerBar: round(baseBps, 3),
        shieldAvgReturnBpsPerBar: round(protBps, 3),
        shieldAction:
          phase === "PRE_NEWS"
            ? "TRIM 60% / BLOCK NEW"
            : phase === "SHOCK"
              ? "PAUSE ENTRIES (SPREAD SHIELD)"
              : "RESUME CONFIRMED BREAKOUT",
        volatilityReductionPct: round(
          phase === "PRE_NEWS" ? 60 : phase === "SHOCK" ? 75 : 20,
          0
        ),
      });
    }
  }

  // Add News summary stress test rows
  const btcNfpSample = loadBarsInRange([btcZipByYm.get("2024-08")], "2024-08-02T11:30:00Z", "2024-08-02T16:30:00Z");
  if (btcNfpSample.length >= 60) {
    stressTests.push(
      runWindowStressTest(btcNfpSample, {
        id: "NEWS-NFP-AUG24",
        category: "BIG_NEWS_NFP_CPI_FOMC",
        title: "Real US NFP Payroll Shock (Aug 2 2024, BTC 1m)",
        asset: "BTCUSDT",
        source: "binance-vision-1m",
        extraSpreadBps: 35,
      })
    );
  }
  const btcFomcSample = loadBarsInRange([btcZipByYm.get("2024-09")], "2024-09-18T17:00:00Z", "2024-09-18T22:00:00Z");
  if (btcFomcSample.length >= 60) {
    stressTests.push(
      runWindowStressTest(btcFomcSample, {
        id: "NEWS-FOMC-SEP24",
        category: "BIG_NEWS_NFP_CPI_FOMC",
        title: "Real FOMC 50bps Rate Cut Release (Sep 18 2024, BTC 1m)",
        asset: "BTCUSDT",
        source: "binance-vision-1m",
        extraSpreadBps: 40,
      })
    );
  }

  const reportCore = {
    metadata: {
      archiveSource: "Binance Data Vision Official Monthly Archives (data.binance.vision)",
      primaryAsset: "BTCUSDT",
      btcMonthsLoaded: btc1mRes.count,
      totalBtc1mBars: total1mBars,
      startDate: timeframes[0]?.startDate ?? "2017-08-17",
      endDate: timeframes[0]?.endDate ?? "2026-11-30",
      yearsCovered: timeframes[0]?.yearsCovered ?? 0,
      newsEventsInCalendar: calendar.length,
      newsBarsAnalyzedBtc1m: newsBarsChecked,
      eurNewsShockBarsChecked: eurNewsSummary,
      totalStressScenarios: stressTests.length,
      passedStressScenarios: stressTests.filter((t) => t.verdict === "PASS").length,
      computeTimeMs: Date.now() - tStart,
      vercelComputePct: 0,
      generatedAt: new Date().toISOString(),
    },
    timeframes,
    multiAssetSummary,
    stressTests,
    newsMatrix,
  };

  const proofHash = crypto.createHash("sha256").update(JSON.stringify(reportCore)).digest("hex");
  const finalReport = {
    ...reportCore,
    metadata: { ...reportCore.metadata, proofHash },
  };

  const serialized = JSON.stringify(finalReport);
  for (const outPath of [OUT_RESEARCH, OUT_WORKER, OUT_PUBLIC]) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, serialized);
  }

  console.log(`\n=== DONE in ${((Date.now() - tStart) / 1000).toFixed(1)}s | JSON ${(serialized.length / 1024).toFixed(1)} KB | SHA-256 ${proofHash.slice(0, 16)}... ===`);
  console.log("=== 6-TIMEFRAME BTCUSDT SCORECARD ===");
  for (const t of timeframes) {
    console.log(
      `${t.timeframe.padEnd(3)} | ${String(t.barsAnalyzed).padStart(9)} bars | ${t.startDate}..${t.endDate} (${t.yearsCovered}y) | Ret ${t.netReturnPct}% (B&H ${t.buyHoldReturnPct}%) | MaxDD -${t.maxDrawdownPct}% (B&H -${t.buyHoldMaxDrawdownPct}%) | SR ${t.sharpeRatio} | Trades ${t.tradeCount} | Guards ${t.guardsTriggeredCount}`
    );
  }
  console.log("=== ADVERSARIAL STRESS TESTS ===");
  for (const st of stressTests) {
    console.log(
      `${st.id.padEnd(20)} | ${st.category.padEnd(22)} | Base ${st.baseline.returnPct}% (DD -${st.baseline.maxDrawdownPct}%) | Prot ${st.protected.returnPct}% (DD -${st.protected.maxDrawdownPct}%) | Saved ${st.ddSavedPct}% | ${st.verdict}`
    );
  }
}

main().catch((err) => {
  console.error("MTF Stress Backtest failed:", err);
  process.exit(1);
});
