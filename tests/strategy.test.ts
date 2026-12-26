import { describe, expect, it } from "vitest";
import { sanitizeRpcHost } from "@/lib/rpc/multi-rpc";
import { STRATEGY_FAMILIES, runStrategyOptimization } from "@/lib/strategy/engine";
import { OhlcvCandle, OhlcvDataset } from "@/lib/strategy/ohlcv";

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
});
