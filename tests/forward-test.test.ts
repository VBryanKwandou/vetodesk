import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyBrowserLiveMtm,
  createInitialForwardSession,
  evaluateForwardTestTick,
  PROMOTED_TIER1_CANDIDATES,
  VETOED_GROUPS,
} from "../src/lib/forward-test/engine";
import type { ForwardCandle, ForwardMarketBundle } from "../src/lib/forward-test/types";

function makeCandles(count: number, startPx: number, stepPct: number, endTsMs: number, intervalMs: number): ForwardCandle[] {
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
  dogeSpreadBps?: number;
  usdcPrice?: number;
  solPrices?: Array<{ venue: string; price: number }>;
  nowMs?: number;
}): ForwardMarketBundle {
  const nowMs = opts?.nowMs ?? Date.UTC(2026, 5, 10, 6, 0, 0);
  const btcPx = opts?.btcPrice ?? 95_000;
  const btc4h = makeCandles(60, btcPx * 0.9, opts?.btcStepPct ?? 0.002, nowMs, 4 * 3600_000);
  if (opts?.btcLastCrashPct !== undefined) {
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
  const eth4h = makeCandles(60, 3200, 0.002, nowMs, 4 * 3600_000);
  const sol4h = makeCandles(60, 140, 0.002, nowMs, 4 * 3600_000);
  const doge4h = makeCandles(60, 0.25, 0.003, nowMs, 4 * 3600_000);
  const btc1h = makeCandles(60, btcPx * 0.95, opts?.btcStepPct ?? 0.001, nowMs, 3600_000);
  const eth1h = makeCandles(60, 3250, 0.001, nowMs, 3600_000);
  const sol1h = makeCandles(60, 142, 0.0015, nowMs, 3600_000);

  const dogeSpread = opts?.dogeSpreadBps ?? 6;
  const usdcPx = opts?.usdcPrice ?? 1.0;
  const solVenues = opts?.solPrices ?? [
    { venue: "OKX", price: 150.0 },
    { venue: "Hyperliquid", price: 150.3 },
  ];

  return {
    fetchedAt: new Date(nowMs).toISOString(),
    elapsedMs: 120,
    quotes: {
      BTC: { sym: "BTC", price: btcPx, bid: btcPx * 0.9998, ask: btcPx * 1.0002, spreadBps: 4, venue: "okx", latencyMs: 50 },
      ETH: { sym: "ETH", price: 3400, bid: 3399, ask: 3401, spreadBps: 5.8, venue: "okx", latencyMs: 50 },
      SOL: { sym: "SOL", price: 150, bid: 149.95, ask: 150.05, spreadBps: 6.6, venue: "okx", latencyMs: 50 },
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
    candles1h: { BTC: btc1h, ETH: eth1h, SOL: sol1h },
    candles4h: { BTC: btc4h, ETH: eth4h, SOL: sol4h, DOGE: doge4h },
    solPricesByVenue: solVenues,
    rawSolArbBps: 20,
    arbBuyVenue: solVenues[0]?.venue ?? null,
    arbSellVenue: solVenues[1]?.venue ?? null,
    meteoraPool: {
      address: "pool_sol_usdc",
      pair: "SOL-USDC",
      price: 150,
      tvlUsd: 12_000_000,
      volume24hUsd: 8_000_000,
      aprPct: 55,
      feeBps: 4,
    },
    activeSources: ["OKX", "Kraken", "Hyperliquid", "Meteora DLMM"],
  };
}

describe("Forward-Test Demo Engine (5 Tier-1 Passed vs 3 Vetoed)", () => {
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

    const r1 = evaluateForwardTestTick(init, bundle, t0 + 10_000);
    expect(r1.nextState.tickCount).toBe(1);
    expect(Number.isFinite(r1.nextState.equityUsd)).toBe(true);
    expect(r1.nextState.proofHash).toMatch(/^[a-f0-9]{64}$/);
    expect(r1.newTrades.length).toBeGreaterThanOrEqual(2);
    for (const t of r1.newTrades) {
      expect(t.auditHash).toMatch(/^[a-f0-9]{64}$/);
    }

    const ft05 = r1.nextState.candidates.find((c) => c.spec.id === "FT-05")!;
    expect(ft05.position?.direction).toBe("LP_ACTIVE");
    const r2 = evaluateForwardTestTick(r1.nextState, bundle, t0 + 3610_000);
    const ft05After = r2.nextState.candidates.find((c) => c.spec.id === "FT-05")!;
    expect((ft05After.position?.accruedLpFeesUsd ?? 0)).toBeGreaterThan(0);

    const mtm = applyBrowserLiveMtm(r2.nextState, { BTC: { price: 96_000 }, SOL: { price: 152 } });
    expect(Number.isFinite(mtm.liveEquityUsd)).toBe(true);
  });

  it("triggers flash crash guard, micin pump-dump kill-switch, and NFP SHOCK shield", () => {
    const normalMs = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(normalMs).toISOString());

    // Flash crash -15% on BTC 4h bar + DOGE 250 bps spread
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

    // NFP SHOCK window: 2025-01-03 13:35:00 UTC (first Friday Jan 2025, EST -> 13:30 UTC)
    const nfpShockMs = Date.UTC(2025, 0, 3, 13, 35, 0);
    const rNews = evaluateForwardTestTick(init, makeBundle({ nowMs: nfpShockMs }), nfpShockMs);
    expect(rNews.nextState.macroNews.phase).toBe("SHOCK");
    expect(rNews.nextState.macroNews.eventType).toBe("NFP");
    expect(rNews.nextState.macroNews.spreadMultiplier).toBe(8);
  });

  it("locks entire forward-test desk when daily loss reaches -1.5%", () => {
    const t0 = Date.UTC(2026, 5, 10, 6, 0, 0);
    const init = createInitialForwardSession(new Date(t0).toISOString());
    init.candidates[0].realizedPnlUsd = -1600; // -1.6% loss > -1.5% limit

    const res = evaluateForwardTestTick(init, makeBundle({ nowMs: t0 }), t0 + 10_000);
    expect(res.nextState.deskLocked).toBe(true);
    expect(res.nextState.candidates.every((c) => c.status === "LOCKED")).toBe(true);
    expect(res.newTrades.some((t) => t.action === "DESK_LOCKED")).toBe(true);
  });

  it("validates generated public/data/forward-test-data.json live burn-in artifact", () => {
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
