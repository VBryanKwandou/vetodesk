import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Bot10YReport } from "@/lib/strategy/types";
import {
  computeLiveMarkToMarket,
  computeTradeSummaryTotals,
  computeUnderwaterSeries,
} from "@/lib/screener/metrics";

describe("Apex-VetoDesk Standalone Bot Core & 10-Year Backtest", () => {
  it("computes Kalman 2D, GARCH(1,1), Ornstein-Uhlenbeck, HMM probabilities, and Monte Carlo deterministically", async () => {
    const sp = await import("../bot/core/signal-processing.mjs");
    const ms = await import("../bot/core/math-stats.mjs");

    const closes = Float64Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 6) * 4 + i * 0.2);
    const rets = Float64Array.from({ length: 120 }, (_, i) =>
      i === 0 ? 0 : Math.log(closes[i] / closes[i - 1])
    );

    const k = sp.kalmanFilter2D(closes);
    expect(k.level).toHaveLength(120);
    expect(Number.isFinite(k.velocity[119])).toBe(true);

    const g = sp.computeGarch11(rets, 0.04, 0.09, 0.87, 252);
    expect(g.condVolAnn[119]).toBeGreaterThan(0);

    const ou = sp.computeOrnsteinUhlenbeck(closes, 40);
    expect(Number.isFinite(ou.zScore[119])).toBe(true);

    const er = sp.computeEfficiencyRatio(closes, 20);
    const hmm = sp.classifyHmmRegime(rets, g.condVolAnn, er);
    const probSum = hmm.pRange[119] + hmm.pTrend[119] + hmm.pStress[119];
    expect(Math.abs(probSum - 1)).toBeLessThan(1e-6);

    const mc1 = ms.runBlockBootstrapMonteCarlo(Array.from(rets.slice(1)), { paths: 200, seed: 42 });
    const mc2 = ms.runBlockBootstrapMonteCarlo(Array.from(rets.slice(1)), { paths: 200, seed: 42 });
    expect(mc1).toEqual(mc2);
  });

  it("persists verified 10-year multi-asset backtest covering all 6 asset classes", () => {
    const fp = path.join(process.cwd(), "cloudflare-worker", "src", "bot-10y-data.json");
    expect(fs.existsSync(fp)).toBe(true);
    const data = JSON.parse(fs.readFileSync(fp, "utf8")) as Bot10YReport;

    expect(data.metadata.vercelComputePct).toBe(0);
    expect(data.metadata.backtest10yProofHash).toMatch(/^[a-f0-9]{64}$/);
    expect(data.metadata.totalPairsTested).toBeGreaterThanOrEqual(20);

    const classes = new Set(data.pairs.map((p) => p.assetClass));
    for (const c of [
      "STABLECOINS",
      "FOREX",
      "METALS",
      "EQUITIES_XSTOCKS",
      "CRYPTO_MAJORS",
      "MEMECOIN_MICIN",
    ]) {
      expect(classes.has(c as Bot10YReport["pairs"][number]["assetClass"])).toBe(true);
    }

    const btc = data.pairs.find((p) => p.sym === "BTC" && p.mode === "SPOT_1X_VETODESK");
    const eur = data.pairs.find((p) => p.sym === "EURUSD" && p.mode === "SPOT_1X_VETODESK");
    expect(btc && btc.bars).toBeGreaterThanOrEqual(3500);
    expect(eur && eur.bars).toBeGreaterThanOrEqual(2500);

    for (const p of data.pairs) {
      expect(Number.isFinite(p.totalReturnPct)).toBe(true);
      expect(Number.isFinite(p.maxDrawdownPct) && p.maxDrawdownPct >= 0).toBe(true);
      expect(Number.isFinite(p.sharpeRatio)).toBe(true);
    }
  });

  it("computes underwater drawdown, trade totals, live MTM, and matches public/data CDN mirrors", () => {
    const botData = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "data", "bot-10y-data.json"), "utf8")
    ) as Bot10YReport;
    const uw = computeUnderwaterSeries(botData.portfolios.SPOT_1X_VETODESK.monthlyCurve);
    expect(uw.length).toBe(botData.portfolios.SPOT_1X_VETODESK.monthlyCurve.length);
    expect(uw.every((pt) => pt.strategyDdPct <= 0 && pt.buyHoldDdPct <= 0)).toBe(true);

    const totals = computeTradeSummaryTotals(botData.pairs, "SPOT_1X_VETODESK");
    expect(totals.pairCount).toBe(25);
    expect(totals.totalTrades).toBeGreaterThan(100);

    const btc = botData.pairs.find((p) => p.sym === "BTC" && p.mode === "SPOT_1X_VETODESK")!;
    const mtm = computeLiveMarkToMarket(btc, btc.latestSignal.price * 1.02);
    expect(mtm.priceDeltaPct).toBeCloseTo(2, 1);

    for (const f of ["bot-10y-data.json", "aperture-500-data.json", "venue-trial-data.json"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "cloudflare-worker", "src", f), "utf8");
      const dst = fs.readFileSync(path.join(process.cwd(), "public", "data", f), "utf8");
      expect(dst).toBe(src);
    }
  });
});
