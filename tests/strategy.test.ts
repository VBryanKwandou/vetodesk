import { describe, expect, it } from "vitest";
import { sanitizeRpcHost } from "@/lib/rpc/multi-rpc";
import { STRATEGY_FAMILIES, runStrategyOptimization } from "@/lib/strategy/engine";
import { OhlcvCandle, OhlcvDataset } from "@/lib/strategy/ohlcv";
import { STRATEGY_METHODS, type Aperture500Report, type VenueTrialReport } from "@/lib/strategy/types";
import fs from "node:fs";
import path from "node:path";

function makeSyntheticCandles(count = 240): OhlcvDataset {
  const startMs = Date.UTC(2026, 10, 1, 0, 0, 0);
  const candles: OhlcvCandle[] = [];
  let price = 150;
  for (let i = 0; i < count; i++) {
    // Deterministic oscillating trend regime to exercise grid, DCA, breakout, and mean-reversion families
    const wave = Math.sin(i / 8) * 3.2 + Math.cos(i / 21) * 2.1 + i * 0.04;
    const close = Math.max(80, 150 + wave);
    const high = close * 1.008;
    const low = close * 0.992;
    candles.push({
      timestampMs: startMs + i * 3_600_000,
      open: price,
      high,
      low,
      close,
      volume: 15_000 + (i % 10) * 1200,
    });
    price = close;
  }
  return {
    asset: "SOL-USD",
    dataSource: "kraken-ohlc-1h",
    intervalMinutes: 60,
    candles,
    windowStartIso: new Date(candles[0].timestampMs).toISOString(),
    windowEndIso: new Date(candles[candles.length - 1].timestampMs).toISOString(),
    fetchedAt: new Date().toISOString(),
  };
}

describe("1000 SOL Multi-Strategy Optimizer & Multi-RPC Sanitizer", () => {
  it("evaluates >= 1,200 distinct strategy variants across all 8 families deterministically", () => {
    const dataset = makeSyntheticCandles(240);
    const report = runStrategyOptimization(dataset, 1000);

    expect(report.totalStrategiesEvaluated).toBeGreaterThanOrEqual(1200);
    expect(report.familyLeaders).toHaveLength(STRATEGY_FAMILIES.length);
    expect(report.top25).toHaveLength(25);
    expect(report.winner.startingSol).toBe(1000);
    expect(report.winner.endingSol).toBeGreaterThan(0);
    expect(report.winner.equityCurve.length).toBeGreaterThan(10);
    expect(report.benchmarkHash).toHaveLength(64);
    expect(report.top25[0].efficiencyScore).toBeGreaterThanOrEqual(
      report.top25[1].efficiencyScore
    );
  });

  it("never leaks api_key or api-key secrets in sanitized RPC hostnames", () => {
    const solHost = sanitizeRpcHost("https://solana-rpc.rpcfast.com/?api_key=SECRET123456");
    const heliusHost = sanitizeRpcHost("https://devnet.helius-rpc.com/?api-key=HELIUSKEY999");
    expect(solHost).toBe("solana-rpc.rpcfast.com");
    expect(heliusHost).toBe("devnet.helius-rpc.com");
    expect(solHost).not.toContain("SECRET");
    expect(heliusHost).not.toContain("HELIUSKEY");
  });

  it("persists 500 verified RPC Fast Aperture multi-timeframe surviving strategies (1m-1d)", () => {
    const filePath = path.join(process.cwd(), "cloudflare-worker", "src", "aperture-500-data.json");
    expect(fs.existsSync(filePath)).toBe(true);
    const data = JSON.parse(fs.readFileSync(filePath, "utf8")) as Aperture500Report;

    expect(data.strategies).toHaveLength(500);
    expect(data.metadata.archiveProofHash).toMatch(/^[a-f0-9]{64}$/);
    expect(data.metadata.clean1mBars).toBeGreaterThanOrEqual(10_000);
    expect(data.latencyProof.totalSolTicksAnalyzed).toBeGreaterThan(1_000_000);
    expect(data.methodSummary).toHaveLength(STRATEGY_METHODS.length);

    const tfs = new Set(data.strategies.map((s) => s.timeframe));
    for (const tf of ["1m", "5m", "15m", "1h", "4h", "1d"]) {
      expect(tfs.has(tf as Aperture500Report["strategies"][number]["timeframe"])).toBe(true);
    }

    const methods = new Set(data.strategies.map((s) => s.method));
    for (const m of STRATEGY_METHODS) {
      expect(methods.has(m)).toBe(true);
    }

    for (const row of data.strategies) {
      expect(row.startingSol).toBe(1000);
      expect(Number.isFinite(row.endingSol) && row.endingSol > 0).toBe(true);
      expect(Number.isFinite(row.sharpeRatio)).toBe(true);
      expect(row.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    }
  });

  it("persists verified Jupiter, DEX, CEX/Perp, and Solana Devnet trial receipt", () => {
    const filePath = path.join(process.cwd(), "cloudflare-worker", "src", "venue-trial-data.json");
    expect(fs.existsSync(filePath)).toBe(true);
    const trial = JSON.parse(fs.readFileSync(filePath, "utf8")) as VenueTrialReport;

    expect(trial.trialHash).toMatch(/^[a-f0-9]{64}$/);
    expect(trial.jupiterQuotes.length).toBeGreaterThanOrEqual(5);
    expect(trial.jupiterQuotes.some((q) => q.swapInstructionsOk && q.swapProgramId?.startsWith("JUP6"))).toBe(true);
    expect(trial.dexPools.length).toBeGreaterThanOrEqual(4);
    expect(trial.dexPools.some((p) => p.venue.includes("Meteora"))).toBe(true);
    expect(trial.cexPerpVenues.length).toBeGreaterThanOrEqual(3);
    expect(trial.methodTickets).toHaveLength(15);
    expect(trial.devnetTrial.slot).toBeGreaterThan(0);
  });
});
