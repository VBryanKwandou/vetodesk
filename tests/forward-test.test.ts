import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyBrowserLiveMtm,
  createInitialForwardSession,
  detectUrgentActionTrigger,
  evaluateForwardTestTick,
  needsDeepCandleSync,
  PROMOTED_TIER1_CANDIDATES,
  shouldThrottleScheduledTick,
  VETOED_GROUPS,
} from "../src/lib/forward-test/engine";
import type { ForwardCandle, ForwardMarketBundle } from "../src/lib/forward-test/types";

function makeCandles(
  count: number,
  startPx: number,
  stepPct: number,
  endTsMs: number,
  intervalMs: number
): ForwardCandle[] {
  const out: ForwardCandle[] = [];
  let px = startPx;
  for (let i = 0; i < count; i++) {
    const o = px;
    const c = px * (1 + stepPct);
    out.push({
      tsMs: endTsMs - (count - 1 - i) * intervalMs,
      o,
      h: Math.max(o, c) * 1.003,
      l: Math.min(o, c) * 0.997,
      c,
      v: 1000,
    });
    px = c;
  }
  return out;
}

function makeBundle(opts?: {
  btcPrice?: number;
  btcStepPct?: number;
  btcLastCrashPct?: number;
  solPrice?: number;
  dogeSpreadBps?: number;
  usdcPrice?: number;
  solPrices?: Array<{ venue: string; price: number }>;
  venueQuotesBySym?: Record<string, Array<{ venue: string; price: number }>>;
  fetchMode?: "FAST_O1" | "DEEP_SYNC";
  nowMs?: number;
  rawSolArbBps?: number;
}): ForwardMarketBundle {
  const nowMs = opts?.nowMs ?? Date.UTC(2026, 5, 10, 6, 0, 0);
  const btcPx = opts?.btcPrice ?? 95_000;
  const solPx = opts?.solPrice ?? 150;
  const isFast = opts?.fetchMode === "FAST_O1";
  const btc4h = isFast ? [] : makeCandles(60, btcPx * 0.9, opts?.btcStepPct ?? 0.002, nowMs, 4 * 3600_000);
  if (!isFast && opts?.btcLastCrashPct !== undefined) {
    const prev = btc4h[btc4h.length - 2].c;
    const crashed = prev * (1 + opts.btcLastCrashPct);
    btc4h[btc4h.length - 1] = {
      ...btc4h[btc4h.length - 1],
      o: prev,
      h: prev,
      l: crashed,
      c: crashed,
    };
  }
  const eth4h = isFast ? [] : makeCandles(60, 3200, 0.002, nowMs, 4 * 3600_000);
  const sol4h = isFast ? [] : makeCandles(60, 140, 0.002, nowMs, 4 * 3600_000);
  const doge4h = isFast ? [] : makeCandles(60, 0.25, 0.003, nowMs, 4 * 3600_000);
  const btc1h = isFast ? [] : makeCandles(60, btcPx * 0.95, opts?.btcStepPct ?? 0.001, nowMs, 3600_000);
  const eth1h = isFast ? [] : makeCandles(60, 3250, 0.001, nowMs, 3600_000);
  const sol1h = isFast ? [] : makeCandles(60, 142, 0.0015, nowMs, 3600_000);

  const dogeSpread = opts?.dogeSpreadBps ?? 6;
  const usdcPx = opts?.usdcPrice ?? 1.0;
  const solVenues = opts?.solPrices ?? [
    { venue: "OKX", price: solPx },
    { venue: "Hyperliquid", price: solPx * 1.002 },
  ];

  return {
    fetchedAt: new Date(nowMs).toISOString(),
    elapsedMs: 120,
    fetchMode: opts?.fetchMode ?? "DEEP_SYNC",
    quotes: {
      BTC: { sym: "BTC", price: btcPx, bid: btcPx * 0.9998, ask: btcPx * 1.0002, spreadBps: 4, venue: "okx", latencyMs: 50 },
      ETH: { sym: "ETH", price: 3400, bid: 3399, ask: 3401, spreadBps: 5.8, venue: "okx", latencyMs: 50 },
      SOL: { sym: "SOL", price: solPx, bid: solPx * 0.9997, ask: solPx * 1.0003, spreadBps: 6.0, venue: "okx", latencyMs: 50 },
      DOGE: {
        sym: "DOGE",
        price: 0.28,
        bid: 0.28 * (1 - dogeSpread / 20_000),
        ask: 0.28 * (1 + dogeSpread / 20_000),
        spreadBps: dogeSpread,
        venue: "okx",
        latencyMs: 50,
      },
      USDC: { sym: "USDC", price: usdcPx, bid: usdcPx - 0.0001, ask: usdcPx + 0.0001, spreadBps: 2, venue: "kraken", latencyMs: 60 },
    },
    venueQuotesBySym: opts?.venueQuotesBySym,
    candles1h: isFast ? {} : { BTC: btc1h, ETH: eth1h, SOL: sol1h },
    candles4h: isFast ? {} : { BTC: btc4h, ETH: eth4h, SOL: sol4h, DOGE: doge4h },
    solPricesByVenue: solVenues,
    rawSolArbBps: opts?.rawSolArbBps ?? 20,
    arbBuyVenue: solVenues[0]?.venue ?? null,
    arbSellVenue: solVenues[1]?.venue ?? null,
    meteoraPool: {
      address: "pool_sol_usdc",
      pair: "SOL-USDC",
      price: solPx,
      tvlUsd: 12_000_000,
      volume24hUsd: 8_000_000,
      aprPct: 55,
      feeBps: 4,
    },
    activeSources: ["OKX", "Kraken", "Hyperliquid", "Meteora DLMM"],
  };
}

describe("Forward-Test Demo Engine (5 Tier-1 Passed vs 3 Vetoed + 24/7 <=1% CF)", () => {
  it("allocates exact $100,000 across 5 Tier-1 candidates and $0 across 3 vetoed groups", () => {
    expect(PROMOTED_TIER1_CANDIDATES).toHaveLength(5);
    const totalAlloc = PROMOTED_TIER1_CANDIDATES.reduce((s, c) => s + c.allocatedUsd, 0);
    expect(totalAlloc).toBe(100_000);
    expect(VETOED_GROUPS).toHaveLength(3);
    for (const v of VETOED_GROUPS) {
      expect(v.allocatedUsd).toBe(0);
      expect(v.status).toBe("VETOED_BLOCKED");
    }
  });

  it("evaluates live ticks with realistic fees, LP accrual, arb capture, and SHA-256 proofs", () => {
    const t0 = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(t0).toISOString());
    const bundle = makeBundle({ nowMs: t0 });

    const r1 = evaluateForwardTestTick(init, bundle, t0 + 10_000, "CF_CRON_2M");
    expect(r1.nextState.tickCount).toBe(1);
    expect(Number.isFinite(r1.nextState.equityUsd)).toBe(true);
    expect(r1.nextState.proofHash).toMatch(/^[a-f0-9]{64}$/);
    expect(r1.nextState.computeBudget?.kvWritesPerDay).toBe(0);
    expect(r1.nextState.computeBudget?.dailyWorkerCalls).toBe(1);
    expect(needsDeepCandleSync(r1.nextState, t0 + 120_000)).toBe(false);

    const ft05 = r1.nextState.candidates.find((c) => c.spec.id === "FT-05")!;
    expect(ft05.position?.direction).toBe("LP_ACTIVE");
    const r2 = evaluateForwardTestTick(
      r1.nextState,
      makeBundle({ fetchMode: "FAST_O1", nowMs: t0 + 3610_000 }),
      t0 + 3610_000,
      "CF_CRON_2M"
    );
    const ft05After = r2.nextState.candidates.find((c) => c.spec.id === "FT-05")!;
    expect(ft05After.position?.accruedLpFeesUsd ?? 0).toBeGreaterThan(0);

    const mtm = applyBrowserLiveMtm(r2.nextState, { BTC: { price: 96_000 }, SOL: { price: 152 } });
    expect(Number.isFinite(mtm.liveEquityUsd)).toBe(true);
  });

  it("runs 50 consecutive FAST_O1 ticks in < 5ms average CPU with zero candles", () => {
    const t0 = Date.UTC(2026, 5, 10, 6, 0, 0);
    let state = evaluateForwardTestTick(
      createInitialForwardSession(new Date(t0).toISOString()),
      makeBundle({ fetchMode: "DEEP_SYNC", nowMs: t0 }),
      t0,
      "CF_CRON_2M"
    ).nextState;

    for (let i = 1; i <= 50; i++) {
      const ts = t0 + i * 120_000;
      const btcPx = 95_000 + Math.sin(i * 0.3) * 400;
      state = evaluateForwardTestTick(
        state,
        makeBundle({ fetchMode: "FAST_O1", btcPrice: btcPx, nowMs: ts, rawSolArbBps: 5 }),
        ts,
        "CF_CRON_2M"
      ).nextState;
    }

    expect(state.computeBudget?.fastPathTicks).toBe(50);
    expect(state.computeBudget?.deepSyncTicks).toBe(1);
    expect(state.computeBudget?.avgTickCpuMs ?? 99).toBeLessThan(5.0);
    expect(state.computeBudget?.cfComputeUsagePct ?? 99).toBeLessThan(1.0);
    expect(Number.isFinite(state.equityUsd)).toBe(true);
  });

  it("rejects single-venue outlier quotes (>3.5% vs median) cleanly", () => {
    const t0 = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(t0).toISOString());
    const badBundle = makeBundle({
      btcPrice: 112_000, // +17.9% spike from single venue
      venueQuotesBySym: {
        BTC: [
          { venue: "okx", price: 112_000 },
          { venue: "kraken", price: 95_000 },
          { venue: "hyperliquid", price: 95_050 },
        ],
      },
      nowMs: t0,
    });
    const res = evaluateForwardTestTick(init, badBundle, t0, "CF_CRON_2M");
    expect(res.newTrades.some((t) => t.action === "OUTLIER_REJECTED" && t.symbol === "BTC")).toBe(true);
    expect(res.nextState.onlineIndicators?.BTC?.outlierRejectedCount).toBe(1);
  });

  it("ratchets trailing stop upward, triggers 2-tier USDC OU ladder, and auto-rebalances Meteora DLMM", () => {
    const t0 = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(t0).toISOString());
    const s1 = evaluateForwardTestTick(
      init,
      makeBundle({ btcPrice: 95_000, solPrice: 150, usdcPrice: 0.997, nowMs: t0 }),
      t0,
      "CF_CRON_2M"
    ).nextState;

    const ft01 = s1.candidates.find((c) => c.spec.id === "FT-01")!;
    const ft02 = s1.candidates.find((c) => c.spec.id === "FT-02")!;
    expect(ft01.position?.direction).toBe("LONG");
    expect(ft02.position?.sizeUsd).toBe(2000);
    expect(ft02.signal).toBe("OPEN_DEPEG_T1");

    // Push BTC +15% (trailing ratchet), USDC to $0.993 (Tier-2 scale-in), SOL +18% (DLMM auto-rebalance)
    const r2 = evaluateForwardTestTick(
      s1,
      makeBundle({
        fetchMode: "FAST_O1",
        btcPrice: 109_250,
        solPrice: 177,
        usdcPrice: 0.993,
        nowMs: t0 + 120_000,
      }),
      t0 + 120_000,
      "CF_CRON_2M"
    );
    expect(r2.newTrades.some((t) => t.action === "TRAIL_STOP" && t.candidateId === "FT-01")).toBe(true);
    expect(r2.newTrades.some((t) => t.action === "SCALE_IN" && t.candidateId === "FT-02")).toBe(true);
    expect(r2.newTrades.some((t) => t.action === "REBALANCE_LP" && t.candidateId === "FT-05")).toBe(true);
  });

  it("enforces daily loss lock (-1.5%), hard <=1% quota throttle, and urgent watchdog triggers", () => {
    const t0 = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(t0).toISOString());

    // Hard quota throttle activates >= 950 calls/day
    const nearQuota = createInitialForwardSession(new Date(t0).toISOString());
    nearQuota.computeBudget!.dailyWorkerCalls = 955;
    nearQuota.computeBudget!.dailyScheduledCalls = 1;
    expect(shouldThrottleScheduledTick(nearQuota, t0)).toBe(true);
    nearQuota.computeBudget!.dailyScheduledCalls = 5;
    expect(shouldThrottleScheduledTick(nearQuota, t0)).toBe(false);

    // Watchdog calm vs urgent
    const sOpen = evaluateForwardTestTick(init, makeBundle({ nowMs: t0 }), t0).nextState;
    expect(detectUrgentActionTrigger(sOpen, { BTC: { price: 95_000 }, SOL: { price: 150 }, USDC: { price: 1.0 } }, 3).urgent).toBe(false);
    expect(detectUrgentActionTrigger(sOpen, { BTC: { price: 95_000 }, SOL: { price: 150 }, USDC: { price: 0.996 } }, 3).triggerType).toBe("USDC_DEPEG");
    expect(detectUrgentActionTrigger(sOpen, { BTC: { price: 80_000 }, SOL: { price: 150 }, USDC: { price: 1.0 } }, 3).triggerType).toBe("STOP_LOSS");
    expect(detectUrgentActionTrigger(sOpen, { BTC: { price: 95_000 }, SOL: { price: 150 }, USDC: { price: 1.0 } }, 14).triggerType).toBe("SOL_ARB");

    // Daily loss lock
    init.candidates[0].realizedPnlUsd = -1600;
    const locked = evaluateForwardTestTick(init, makeBundle({ nowMs: t0 }), t0 + 10_000);
    expect(locked.nextState.deskLocked).toBe(true);
    expect(locked.nextState.candidates.every((c) => c.status === "LOCKED")).toBe(true);
    expect(locked.newTrades.some((t) => t.action === "DESK_LOCKED")).toBe(true);
  });

  it("triggers flash crash guard, micin pump-dump kill-switch, and NFP SHOCK shield", () => {
    const normalMs = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(normalMs).toISOString());

    const crashBundle = makeBundle({
      btcLastCrashPct: -0.15,
      dogeSpreadBps: 250,
      nowMs: normalMs,
    });
    const rCrash = evaluateForwardTestTick(init, crashBundle, normalMs);
    const ft01 = rCrash.nextState.candidates.find((c) => c.spec.id === "FT-01")!;
    const ft04 = rCrash.nextState.candidates.find((c) => c.spec.id === "FT-04")!;
    expect(ft01.status).toBe("SHIELDED");
    expect(ft01.guardAction).toBe("FLASH_CRASH_GUARD");
    expect(ft04.status).toBe("SHIELDED");
    expect(ft04.guardAction).toBe("PUMP_DUMP_KILL_SWITCH");

    const nfpShockMs = Date.UTC(2025, 0, 3, 13, 35, 0);
    const rNews = evaluateForwardTestTick(init, makeBundle({ nowMs: nfpShockMs }), nfpShockMs);
    expect(rNews.nextState.macroNews.phase).toBe("SHOCK");
    expect(rNews.nextState.macroNews.eventType).toBe("NFP");
    expect(rNews.nextState.macroNews.spreadMultiplier).toBe(8);
  });

  it("validates generated public/data/forward-test-data.json live artifact", () => {
    const fp = path.join(process.cwd(), "public", "data", "forward-test-data.json");
    if (!fs.existsSync(fp)) return;
    const data = JSON.parse(fs.readFileSync(fp, "utf8"));
    expect(data.mode).toBe("DEMO_PAPER_LIVE_MARKET");
    expect(data.realMoneyAtRiskUsd).toBe(0);
    expect(data.exchangeLoginRequired).toBe(false);
    expect(data.tickCount).toBeGreaterThanOrEqual(3);
    expect(data.candidates).toHaveLength(5);
    expect(data.vetoedGroups).toHaveLength(3);
    expect(data.proofHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
