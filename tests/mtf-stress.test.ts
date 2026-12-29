import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildMacroNewsCalendar,
  classifyMacroNewsWindow,
  computeDynamicSlippageBps,
  detectLiquiditySweep,
  evaluateSqueezeAndCrashGuard,
} from "../bot/strategies/adversarial-guards.mjs";

describe("Adversarial Defense Guards & Macro News Calendar", () => {
  it("detects bull and bear liquidity sweeps accurately", () => {
    expect(detectLiquiditySweep(100, 101.2, 95, 100.8, 98, 104, 1.5)).toBe("BULL_SWEEP");
    expect(detectLiquiditySweep(100, 106, 99.1, 99.6, 96, 102, 1.5)).toBe("BEAR_SWEEP");
    expect(detectLiquiditySweep(100, 100.8, 99.5, 100.2, 96, 104, 1.5)).toBeNull();
  });

  it("computes positive range-proportional dynamic slippage", () => {
    const calm = computeDynamicSlippageBps(100, 100.2, 99.8, 100, 6, 2, 1);
    const shock = computeDynamicSlippageBps(100, 108, 92, 100, 6, 2, 8);
    expect(calm).toBeGreaterThan(6);
    expect(shock).toBeGreaterThan(calm * 3);
  });

  it("triggers flash crash, squeeze cascade, and micin pump-dump kill switches", () => {
    const crash = evaluateSqueezeAndCrashGuard({ ret1: -0.06, ret3: -0.07, volRatio: 3.5, timeframe: "1m" });
    expect(crash.action).toBe("FLASH_CRASH_GUARD");
    expect(crash.forceExitLong).toBe(true);

    const sqz = evaluateSqueezeAndCrashGuard({ ret1: 0.03, ret3: 0.09, volRatio: 3.2, timeframe: "1m" });
    expect(sqz.action).toBe("SQUEEZE_CASCADE_BLOCK");
    expect(sqz.blockCounterTrendShort).toBe(true);

    const rug = evaluateSqueezeAndCrashGuard({
      ret1: -0.18,
      ret3: -0.25,
      volRatio: 5.0,
      timeframe: "1m",
      isMicin: true,
      spreadBps: 300,
    });
    expect(rug.action).toBe("PUMP_DUMP_KILL_SWITCH");
    expect(rug.forceExitLong).toBe(true);
  });

  it("classifies real NFP/CPI/FOMC PRE_NEWS, SHOCK, POST_NEWS, and NORMAL windows", () => {
    const cal = buildMacroNewsCalendar(2018, 2026);
    expect(cal.length).toBeGreaterThan(250);
    const firstNfp = cal.find((e: { eventType: string }) => e.eventType === "NFP");
    expect(firstNfp).toBeDefined();
    if (!firstNfp) throw new Error("Missing NFP event");

    expect(classifyMacroNewsWindow(firstNfp.tsMs - 20 * 60_000, cal).phase).toBe("PRE_NEWS");
    expect(classifyMacroNewsWindow(firstNfp.tsMs + 5 * 60_000, cal).phase).toBe("SHOCK");
    expect(classifyMacroNewsWindow(firstNfp.tsMs + 5 * 60_000, cal).spreadMultiplier).toBe(8.0);
    expect(classifyMacroNewsWindow(firstNfp.tsMs + 60 * 60_000, cal).phase).toBe("POST_NEWS");
    expect(classifyMacroNewsWindow(firstNfp.tsMs + 10 * 3600_000, cal).phase).toBe("NORMAL");
  });

  it("validates generated public/data/mtf-stress-data.json integrity across 6 TFs and 5 categories", () => {
    const fp = path.join(process.cwd(), "public", "data", "mtf-stress-data.json");
    if (!fs.existsSync(fp)) return;
    const data = JSON.parse(fs.readFileSync(fp, "utf8"));
    expect(data.timeframes.map((t: { timeframe: string }) => t.timeframe)).toEqual([
      "1m",
      "5m",
      "15m",
      "1h",
      "4h",
      "1d",
    ]);
    for (const tf of data.timeframes) {
      expect(tf.yearsCovered).toBeGreaterThan(8);
      expect(Number.isFinite(tf.netReturnPct)).toBe(true);
      expect(tf.monthlyCurve.length).toBeGreaterThan(50);
    }
    const cats = new Set(data.stressTests.map((s: { category: string }) => s.category));
    expect(cats.has("FLASH_CRASH_BLACK_SWAN")).toBe(true);
    expect(cats.has("LIQUIDITY_SWEEP")).toBe(true);
    expect(cats.has("LONG_SHORT_SQUEEZE")).toBe(true);
    expect(cats.has("PUMP_AND_DUMP")).toBe(true);
    expect(cats.has("BIG_NEWS_NFP_CPI_FOMC")).toBe(true);
    expect(data.newsMatrix.length).toBe(9);
    expect(data.metadata.proofHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
