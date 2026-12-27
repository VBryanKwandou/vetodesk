import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ASSET_CLASSES, UNIVERSE_10Y } from "./core/asset-profiles.mjs";
import {
  computeSharpe,
  computeSortino,
  round,
  runBlockBootstrapMonteCarlo,
  sanitizeDailyGlitches,
} from "./core/math-stats.mjs";
import { backtestPair10Y } from "./strategies/alpha-ensemble.mjs";

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, "bot", "data-cache");
const OUT_RESEARCH = path.join(ROOT, "GROK_TRADING_DESK", "RESEARCH", "bot-10y-backtest.json");
const OUT_WORKER = path.join(ROOT, "cloudflare-worker", "src", "bot-10y-data.json");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

function cachePath(sym) {
  return path.join(CACHE_DIR, `${sym.replace(/[^A-Za-z0-9_-]/g, "_")}_10y.json`);
}

async function fetchYahoo10Y(ticker, retries = 2) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=10y&interval=1d`;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const ts = result?.timestamp || [];
      const q = result?.indicators?.quote?.[0] || {};
      const bars = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i];
        const o = q.open?.[i] ?? c;
        const h = q.high?.[i] ?? Math.max(o ?? 0, c ?? 0);
        const l = q.low?.[i] ?? Math.min(o ?? 0, c ?? 0);
        if (c == null || !Number.isFinite(c) || c <= 0) continue;
        const date = new Date(ts[i] * 1000).toISOString().slice(0, 10);
        bars.push({
          date,
          o: o != null && o > 0 ? Number(o) : Number(c),
          h: h != null && h > 0 ? Math.max(Number(h), Number(o || c), Number(c)) : Number(c),
          l: l != null && l > 0 ? Math.min(Number(l), Number(o || c), Number(c)) : Number(c),
          c: Number(c),
          v: Number(q.volume?.[i] || 0),
        });
      }
      // Deduplicate by date keeping last entry
      const map = new Map();
      for (const b of bars) map.set(b.date, b);
      const clean = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
      if (clean.length < 60) throw new Error(`Only ${clean.length} valid bars`);
      return { source: `yahoo:${ticker}`, bars: clean };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastErr || new Error(`Failed Yahoo fetch for ${ticker}`);
}

async function fetchFrankfurterFxFallback(currency, invertToUsd) {
  const url = `https://api.frankfurter.app/2016-12-27..2026-12-27?from=USD&to=${currency}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Frankfurter HTTP ${res.status}`);
  const json = await res.json();
  const rates = json?.rates || {};
  const bars = Object.keys(rates)
    .sort()
    .map((date) => {
      const raw = Number(rates[date]?.[currency]);
      if (!(raw > 0)) return null;
      const px = invertToUsd ? 1 / raw : raw;
      return { date, o: px, h: px, l: px, c: px, v: 0 };
    })
    .filter(Boolean);
  return { source: `frankfurter:${currency}`, bars };
}

async function loadAssetBars(profile) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const fp = cachePath(profile.sym);
  if (fs.existsSync(fp)) {
    const stat = fs.statSync(fp);
    if (Date.now() - stat.mtimeMs < 12 * 3600_000) {
      const cached = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (Array.isArray(cached.bars) && cached.bars.length >= 60) return cached;
    }
  }

  let data = null;
  try {
    data = await fetchYahoo10Y(profile.yahoo, 2);
  } catch (err) {
    if (profile.frankfurter) {
      const invert = profile.sym === "EURUSD" || profile.sym === "GBPUSD" || profile.sym === "AUDUSD";
      console.warn(`Yahoo fallback for ${profile.sym} -> Frankfurter ECB (${err.message})`);
      data = await fetchFrankfurterFxFallback(profile.frankfurter, invert);
    } else {
      console.warn(`Skipping ${profile.sym}: ${err.message}`);
      return null;
    }
  }

  const sanitized = sanitizeDailyGlitches(data.bars);
  const payload = {
    sym: profile.sym,
    source: data.source,
    glitchesFixed: sanitized.glitchesFixed,
    bars: sanitized.bars,
  };
  fs.writeFileSync(fp, JSON.stringify(payload));
  return payload;
}

async function loadAllWithConcurrency(profiles, concurrency = 4) {
  const results = new Map();
  let idx = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < profiles.length) {
      const cur = profiles[idx++];
      const data = await loadAssetBars(cur);
      if (data) results.set(cur.sym, data);
    }
  });
  await Promise.all(workers);
  return results;
}

// Build equal-risk multi-asset portfolio composite (monthly sampled equity curve 2017..2026)
function buildCompositePortfolio(pairResults, mode) {
  const chosen = pairResults.filter((r) => r.mode === mode && r._dailyAligned?.length > 0);
  if (chosen.length === 0) return null;

  // Map date -> average daily return across all active assets on that date
  const dateMap = new Map();
  for (const r of chosen) {
    const clsWeight =
      r.assetClass === "STABLECOINS"
        ? 0.5
        : r.assetClass === "FOREX"
          ? 1.0
          : r.assetClass === "METALS"
            ? 1.0
            : r.assetClass === "EQUITIES_XSTOCKS"
              ? 1.0
              : r.assetClass === "CRYPTO_MAJORS"
                ? 0.9
                : 0.45; // risk-budget micin lower so portfolio isn't dominated by meme beta
    for (const pt of r._dailyAligned) {
      if (pt.date < "2017-01-01") continue;
      let acc = dateMap.get(pt.date);
      if (!acc) dateMap.set(pt.date, (acc = { wSum: 0, sSum: 0, bSum: 0 }));
      acc.wSum += clsWeight;
      acc.sSum += clsWeight * pt.ret;
      acc.bSum += clsWeight * pt.bhRet;
    }
  }

  const dates = Array.from(dateMap.keys()).sort();
  if (dates.length < 20) return null;

  let sEq = 10_000;
  let bEq = 10_000;
  let sPeak = sEq;
  let sMaxDd = 0;
  let bPeak = bEq;
  let bMaxDd = 0;
  const sRets = [];
  const monthlyCurve = [];
  let lastMonth = "";

  for (const d of dates) {
    const acc = dateMap.get(d);
    const sr = acc.wSum > 0 ? acc.sSum / acc.wSum : 0;
    const br = acc.wSum > 0 ? acc.bSum / acc.wSum : 0;
    sEq *= 1 + sr;
    bEq *= 1 + br;
    sRets.push(sr);
    if (sEq > sPeak) sPeak = sEq;
    if (bEq > bPeak) bPeak = bEq;
    sMaxDd = Math.max(sMaxDd, (sPeak - sEq) / sPeak);
    bMaxDd = Math.max(bMaxDd, (bPeak - bEq) / bPeak);

    const month = d.slice(0, 7);
    if (month !== lastMonth) {
      monthlyCurve.push({
        date: d,
        strategyEq: round(sEq, 2),
        buyHoldEq: round(bEq, 2),
      });
      lastMonth = month;
    }
  }
  const lastDate = dates[dates.length - 1];
  if (monthlyCurve[monthlyCurve.length - 1]?.date !== lastDate) {
    monthlyCurve.push({ date: lastDate, strategyEq: round(sEq, 2), buyHoldEq: round(bEq, 2) });
  }

  const years = round(
    (new Date(lastDate).getTime() - new Date(dates[0]).getTime()) / (365.25 * 86_400_000),
    2
  );
  const mc = runBlockBootstrapMonteCarlo(sRets, {
    paths: 1000,
    blockSize: 15,
    horizonBars: Math.min(sRets.length, 365 * 2),
    ruinDdThreshold: 25,
    seed: mode === "SPOT_1X_VETODESK" ? 991001 : 991002,
  });

  return {
    mode,
    startDate: dates[0],
    endDate: lastDate,
    yearsCovered: years,
    startingCapitalUsd: 10_000,
    endingStrategyUsd: round(sEq, 2),
    endingBuyHoldUsd: round(bEq, 2),
    totalReturnPct: round(((sEq - 10_000) / 10_000) * 100, 2),
    buyHoldReturnPct: round(((bEq - 10_000) / 10_000) * 100, 2),
    cagrPct: round((Math.pow(sEq / 10_000, 1 / years) - 1) * 100, 2),
    buyHoldCagrPct: round((Math.pow(bEq / 10_000, 1 / years) - 1) * 100, 2),
    maxDrawdownPct: round(sMaxDd * 100, 2),
    buyHoldMaxDrawdownPct: round(bMaxDd * 100, 2),
    sharpeRatio: round(computeSharpe(sRets, 320), 2),
    sortinoRatio: round(computeSortino(sRets, 320), 2),
    monteCarlo: mc,
    monthlyCurve,
  };
}

function summarizeClasses(pairResults, mode) {
  return ASSET_CLASSES.map((cls) => {
    const rows = pairResults.filter((r) => r.mode === mode && r.assetClass === cls);
    if (rows.length === 0) {
      return {
        assetClass: cls,
        mode,
        pairCount: 0,
        avgReturnPct: 0,
        avgCagrPct: 0,
        avgAlphaPct: 0,
        avgMaxDdPct: 0,
        avgBhMaxDdPct: 0,
        avgSharpe: 0,
        positivePairs: 0,
        bestSym: null,
        bestReturnPct: 0,
      };
    }
    const avg = (fn) => round(rows.reduce((s, r) => s + fn(r), 0) / rows.length, 2);
    const best = rows.slice().sort((a, b) => b.totalReturnPct - a.totalReturnPct)[0];
    return {
      assetClass: cls,
      mode,
      pairCount: rows.length,
      avgReturnPct: avg((r) => r.totalReturnPct),
      avgCagrPct: avg((r) => r.cagrPct),
      avgAlphaPct: avg((r) => r.alphaPct),
      avgMaxDdPct: avg((r) => r.maxDrawdownPct),
      avgBhMaxDdPct: avg((r) => r.buyHoldMaxDrawdownPct),
      avgSharpe: avg((r) => r.sharpeRatio),
      positivePairs: rows.filter((r) => r.totalReturnPct > 0).length,
      bestSym: best.sym,
      bestReturnPct: best.totalReturnPct,
    };
  });
}

async function main() {
  const t0 = Date.now();
  console.log(`Fetching / loading 10-year OHLCV across ${UNIVERSE_10Y.length} instruments (6 asset classes)...`);
  const loaded = await loadAllWithConcurrency(UNIVERSE_10Y, 4);
  console.log(`Loaded ${loaded.size}/${UNIVERSE_10Y.length} instruments cleanly.`);

  const rawResults = [];
  let totalGlitchesFixed = 0;

  for (const profile of UNIVERSE_10Y) {
    const entry = loaded.get(profile.sym);
    if (!entry) continue;
    totalGlitchesFixed += entry.glitchesFixed || 0;
    for (const mode of ["SPOT_1X_VETODESK", "LONG_SHORT_PERP_FX"]) {
      const res = backtestPair10Y(entry.bars, profile, mode);
      if (res) {
        res.dataSource = entry.source;
        res.glitchesFixed = entry.glitchesFixed || 0;
        rawResults.push(res);
      }
    }
    const spot = rawResults.find((r) => r.sym === profile.sym && r.mode === "SPOT_1X_VETODESK");
    const ls = rawResults.find((r) => r.sym === profile.sym && r.mode === "LONG_SHORT_PERP_FX");
    console.log(
      `  ${profile.sym.padEnd(7)} [${profile.assetClass.padEnd(16)}] ${spot.bars}d (${spot.firstDate}..${spot.lastDate}) | SPOT=${spot.totalReturnPct}% (DD ${spot.maxDrawdownPct}%, SR ${spot.sharpeRatio}) | L/S=${ls.totalReturnPct}% (DD ${ls.maxDrawdownPct}%, SR ${ls.sharpeRatio}) | BH=${spot.buyHoldReturnPct}% (DD ${spot.buyHoldMaxDrawdownPct}%)`
    );
  }

  const portfolioSpot = buildCompositePortfolio(rawResults, "SPOT_1X_VETODESK");
  const portfolioLs = buildCompositePortfolio(rawResults, "LONG_SHORT_PERP_FX");
  const classSummarySpot = summarizeClasses(rawResults, "SPOT_1X_VETODESK");
  const classSummaryLs = summarizeClasses(rawResults, "LONG_SHORT_PERP_FX");

  // Strip internal _dailyAligned series before writing compact JSON artifacts
  const cleanResults = rawResults.map(({ _dailyAligned, ...rest }) => rest);

  const backtest10yProofHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        pairs: cleanResults.map((r) => [r.sym, r.mode, r.bars, r.totalReturnPct, r.maxDrawdownPct]),
        portSpot: portfolioSpot?.endingStrategyUsd,
        portLs: portfolioLs?.endingStrategyUsd,
      })
    )
    .digest("hex");

  const report = {
    metadata: {
      botName: "Apex-VetoDesk Autonomous Multi-Asset Ensemble",
      vercelComputePct: 0,
      executionRuntime: "standalone-local-node (zero Vercel compute)",
      modulesEmbedded: [
        "Kalman 2D Velocity Trend Filter",
        "GARCH(1,1) Conditional Volatility Estimator",
        "Ornstein-Uhlenbeck (OU) Depeg & Mean-Reversion",
        "Rescaled-Range (R/S) Hurst Exponent",
        "3-State Online Hidden Markov Regime Filter (HMM)",
        "Donchian Turtle + ADX Expansion",
        "Keltner-Bollinger Squeeze Breakout",
        "Multi-Tier Drawdown Circuit Breaker + Anti-Rug Kill-Switch",
        "1,000-Path Stationary Block Bootstrap Monte Carlo",
        "VetoDesk 6-Agent Separation-of-Powers Kernel",
      ],
      totalPairsTested: loaded.size,
      totalRuns: cleanResults.length,
      assetClassesCovered: ASSET_CLASSES.length,
      totalBarsAnalyzed: cleanResults
        .filter((r) => r.mode === "SPOT_1X_VETODESK")
        .reduce((s, r) => s + r.bars, 0),
      totalGlitchesFixed,
      computeTimeMs: Date.now() - t0,
      backtest10yProofHash,
      generatedAt: new Date().toISOString(),
    },
    portfolios: {
      SPOT_1X_VETODESK: portfolioSpot,
      LONG_SHORT_PERP_FX: portfolioLs,
    },
    classSummary: {
      SPOT_1X_VETODESK: classSummarySpot,
      LONG_SHORT_PERP_FX: classSummaryLs,
    },
    pairs: cleanResults,
  };

  fs.mkdirSync(path.dirname(OUT_RESEARCH), { recursive: true });
  fs.mkdirSync(path.dirname(OUT_WORKER), { recursive: true });
  fs.writeFileSync(OUT_RESEARCH, JSON.stringify(report, null, 2));
  const compact = JSON.stringify(report);
  fs.writeFileSync(OUT_WORKER, compact);

  console.log(`\nDONE in ${report.metadata.computeTimeMs}ms | Proof SHA-256: ${backtest10yProofHash}`);
  console.log(`Composite SPOT 1x: ${portfolioSpot.totalReturnPct}% (CAGR ${portfolioSpot.cagrPct}%, MaxDD ${portfolioSpot.maxDrawdownPct}%, SR ${portfolioSpot.sharpeRatio}, MC95DD ${portfolioSpot.monteCarlo.p95MaxDdPct}%) vs BH ${portfolioSpot.buyHoldReturnPct}% (DD ${portfolioSpot.buyHoldMaxDrawdownPct}%)`);
  console.log(`Composite L/S Perp/FX: ${portfolioLs.totalReturnPct}% (CAGR ${portfolioLs.cagrPct}%, MaxDD ${portfolioLs.maxDrawdownPct}%, SR ${portfolioLs.sharpeRatio}, MC95DD ${portfolioLs.monteCarlo.p95MaxDdPct}%) vs BH ${portfolioLs.buyHoldReturnPct}% (DD ${portfolioLs.buyHoldMaxDrawdownPct}%)`);
  console.log(`Worker JSON: ${(compact.length / 1024).toFixed(1)} KB`);
}

main().catch((err) => {
  console.error("10y backtest failed:", err);
  process.exit(1);
});
