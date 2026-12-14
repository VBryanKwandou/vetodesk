import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAnalystAgent } from "@/lib/desk/agents/analyst";
import { runExecutorAgent } from "@/lib/desk/agents/executor";
import { runLoggerAgent } from "@/lib/desk/agents/logger";
import { runRiskAgent } from "@/lib/desk/agents/risk";
import { runScoutAgent } from "@/lib/desk/agents/scout";
import { runSkepticAgent } from "@/lib/desk/agents/skeptic";
import {
  PolicyViolationError,
  assertAgentCapability,
  assertPipelineTransition,
} from "@/lib/desk/guards";
import {
  assertNoSecretsInPayload,
  resetDeskRootCache,
  writeTimestampedJson,
} from "@/lib/desk/storage";
import {
  DeskLockState,
  MarketSnapshot,
  OperatorPolicy,
  TradeTicket,
} from "@/lib/desk/types";

const TEST_POLICY: OperatorPolicy = {
  version: "1.0.0",
  deskName: "GROK_TRADING_DESK",
  brandName: "VetoDesk",
  lockedAt: "2026-12-07T10:00:00.000Z",
  executionMode: "PAPER_DRY_RUN",
  startingEquityUsd: 100000,
  allowedMarketsAndAssets: ["BTC-USD", "SOL-USD"],
  approvedDataSources: [
    {
      id: "coinbase-exchange",
      name: "Coinbase Exchange",
      baseUrl: "https://api.exchange.coinbase.com",
      role: "Primary Spot",
    },
    {
      id: "kraken-spot",
      name: "Kraken Spot",
      baseUrl: "https://api.kraken.com/0/public",
      role: "Secondary Spot",
    },
  ],
  maxRiskPerTradePct: 0.5,
  maxRiskPerTradeUsd: 500,
  dailyLossLimitPct: 1.5,
  dailyLossLimitUsd: 1500,
  maxTotalExposurePct: 15,
  maxTotalExposureUsd: 15000,
  maxPerAssetExposureUsd: 5000,
  maxConcurrentPositions: 3,
  leverageForbidden: true,
  maxLeverage: 1,
  requiredApprovalMethod: "EXPLICIT_OPERATOR_CONFIRMATION",
  tradingHours: "24/7 UTC",
  immediateStopConditions: {
    maxQuoteAgeSeconds: 60,
    minLiveVenuesRequired: 2,
    maxSpreadBpsMajor: 25,
    maxSpreadBpsAlt: 45,
    maxEstimatedSlippageBps: 30,
    min24hVolumeUsd: 50000000,
    ticketTtlMinutes: 15,
    haltOnMissingFields: true,
    haltOnAuditLogFailure: true,
  },
};

function makeSnapshot(overrides?: Partial<MarketSnapshot>): MarketSnapshot {
  const now = new Date().toISOString();
  return {
    asset: "SOL-USD",
    fetchedAt: now,
    quoteAgeSeconds: 0,
    venues: [
      {
        venue: "coinbase",
        symbol: "SOL-USD",
        bid: 199.95,
        ask: 200.05,
        last: 200.0,
        spreadBps: 5.0,
        volume24hUsd: 260000000,
        change24hPct: 3.1,
        fetchedAt: now,
        latencyMs: 90,
      },
      {
        venue: "kraken",
        symbol: "SOLUSD",
        bid: 200.08,
        ask: 200.18,
        last: 200.18,
        spreadBps: 4.99,
        volume24hUsd: 180000000,
        change24hPct: 3.25,
        fetchedAt: now,
        latencyMs: 110,
      },
    ],
    liveVenueCount: 2,
    medianPrice: 200.09,
    bestBid: 200.08,
    bestAsk: 200.05,
    compositeSpreadBps: 4.99,
    crossVenueBasisBps: 9.0,
    aggregateVolume24hUsd: 440000000,
    change24hPct: 3.18,
    feedStatus: "LIVE_MULTI_VENUE",
    ...overrides,
  };
}

let tempDir = "";

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vetodesk-test-"));
  process.env.GROK_DESK_ROOT = tempDir;
  resetDeskRootCache();
});

afterEach(() => {
  delete process.env.GROK_DESK_ROOT;
  resetDeskRootCache();
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

describe("VetoDesk Separation of Powers & Pipeline Invariants", () => {
  it("forbids self-approval, cross-role actions, ticket mutation, and log deletion", () => {
    expect(() => assertAgentCapability("SCOUT", "EXECUTE_PAPER_ORDER")).toThrow(
      PolicyViolationError
    );
    expect(() => assertAgentCapability("SKEPTIC", "APPROVE_TICKET")).toThrow(
      PolicyViolationError
    );
    expect(() => assertAgentCapability("EXECUTOR", "MODIFY_TICKET")).toThrow(
      PolicyViolationError
    );
    expect(() => assertAgentCapability("LOGGER", "DELETE_AUDIT_LOG")).toThrow(
      PolicyViolationError
    );
  });

  it("prevents skipping pipeline stages", () => {
    expect(() => assertPipelineTransition("SCOUT", "RISK")).toThrow(PolicyViolationError);
    expect(() => assertPipelineTransition("ANALYST", "EXECUTOR")).toThrow(PolicyViolationError);
    expect(() => assertPipelineTransition("SCOUT", "ANALYST")).not.toThrow();
    expect(() => assertPipelineTransition("ANALYST", "SKEPTIC")).not.toThrow();
  });

  it("executes full happy path SCOUT -> ANALYST -> SKEPTIC -> RISK -> OPERATOR -> EXECUTOR -> LOGGER", () => {
    const snap = makeSnapshot();
    const scoutRes = runScoutAgent([snap], TEST_POLICY, { focusAsset: "SOL-USD" });
    expect(scoutRes.candidates).toHaveLength(1);

    const candidate = scoutRes.candidates[0];
    const memo = runAnalystAgent(candidate, snap, TEST_POLICY);
    expect(memo.status).toBe("SUPPORTED");
    expect(memo.conflictingEvidence.length).toBeGreaterThan(0);

    const skeptic = runSkepticAgent(memo, snap, TEST_POLICY);
    expect(skeptic.verdict).toBe("CLEARED");

    const lockState: DeskLockState = {
      status: "ACTIVE",
      reason: "Active",
      updatedAt: new Date().toISOString(),
      updatedBy: "TEST",
    };

    const riskOut = runRiskAgent({
      memo,
      review: skeptic,
      policy: TEST_POLICY,
      lockState,
      openPositions: [],
      realizedDailyPnlUsd: 0,
    });
    expect(riskOut.ticket).not.toBeNull();
    expect(riskOut.ticket?.leverage).toBe(1);
    expect(riskOut.ticket?.approvalStatus).toBe("AWAITING_APPROVAL");

    const approvedTicket: TradeTicket = {
      ...riskOut.ticket!,
      approvalStatus: "APPROVED_BY_OPERATOR",
      approvedAt: new Date().toISOString(),
      approvedBy: "OPERATOR_TEST",
    };

    const execOut = runExecutorAgent({
      ticket: approvedTicket,
      liveSnapshot: snap,
      policy: TEST_POLICY,
    });
    expect(execOut.status).toBe("EXECUTED");
    expect(execOut.position).not.toBeNull();
    expect(execOut.position?.executionMode).toBe("PAPER_DRY_RUN");

    const audit = runLoggerAgent({
      asset: "SOL-USD",
      eventType: "EXECUTED_PAPER_FILL",
      originalSignal: candidate.observedSignal,
      evidenceUsed: memo.sourcesUsed,
      agentDecisions: { scout: candidate.id, analyst: memo.id, skeptic: skeptic.verdict },
      policy: TEST_POLICY,
      remainingDailyRiskUsd: 1000,
      approvalStatus: "APPROVED_BY_OPERATOR",
      executionResult: execOut.reason,
      finalOutcome: "OPEN_PAPER_POSITION",
      failedAssumptions: [],
      whatShouldBlockNextTime: "Monitor invalidation stop.",
    });
    expect(audit.entryHash).toHaveLength(64);
  });

  it("blocks unapproved, tampered, or expired tickets in EXECUTOR and returns to RISK", () => {
    const snap = makeSnapshot();
    const candidate = runScoutAgent([snap], TEST_POLICY, { focusAsset: "SOL-USD" }).candidates[0];
    const memo = runAnalystAgent(candidate, snap, TEST_POLICY);
    const skeptic = runSkepticAgent(memo, snap, TEST_POLICY);
    const lockState: DeskLockState = {
      status: "ACTIVE",
      reason: "Active",
      updatedAt: new Date().toISOString(),
      updatedBy: "TEST",
    };
    const ticket = runRiskAgent({
      memo,
      review: skeptic,
      policy: TEST_POLICY,
      lockState,
      openPositions: [],
      realizedDailyPnlUsd: 0,
    }).ticket!;

    // 1. Unapproved
    const unapprovedRes = runExecutorAgent({ ticket, liveSnapshot: snap, policy: TEST_POLICY });
    expect(unapprovedRes.status).toBe("RETURNED_TO_RISK");

    // 2. Tampered size after approval
    const tampered: TradeTicket = {
      ...ticket,
      approvalStatus: "APPROVED_BY_OPERATOR",
      positionSizeUsd: ticket.positionSizeUsd + 5000,
    };
    const tamperedRes = runExecutorAgent({
      ticket: tampered,
      liveSnapshot: snap,
      policy: TEST_POLICY,
    });
    expect(tamperedRes.status).toBe("RETURNED_TO_RISK");
    expect(tamperedRes.reason).toContain("SHA-256");

    // 3. Expired ticket
    const expired: TradeTicket = {
      ...ticket,
      approvalStatus: "APPROVED_BY_OPERATOR",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    };
    const expiredRes = runExecutorAgent({
      ticket: expired,
      liveSnapshot: snap,
      policy: TEST_POLICY,
    });
    expect(expiredRes.status).toBe("RETURNED_TO_RISK");
  });

  it("locks entire desk in RISK when daily loss limit is reached", () => {
    const snap = makeSnapshot();
    const candidate = runScoutAgent([snap], TEST_POLICY, { focusAsset: "SOL-USD" }).candidates[0];
    const memo = runAnalystAgent(candidate, snap, TEST_POLICY);
    const skeptic = runSkepticAgent(memo, snap, TEST_POLICY);
    const lockState: DeskLockState = {
      status: "ACTIVE",
      reason: "Active",
      updatedAt: new Date().toISOString(),
      updatedBy: "TEST",
    };

    const riskOut = runRiskAgent({
      memo,
      review: skeptic,
      policy: TEST_POLICY,
      lockState,
      openPositions: [],
      realizedDailyPnlUsd: -1550,
    });

    expect(riskOut.ticket).toBeNull();
    expect(riskOut.shouldLockDesk).toBe(true);
    expect(riskOut.assessment.verdict).toBe("REJECTED");
  });

  it("rejects single-venue stale feeds at ANALYST and wide spreads at SKEPTIC", () => {
    const singleVenue = makeSnapshot({
      venues: [makeSnapshot().venues[0]],
      liveVenueCount: 1,
      feedStatus: "DEGRADED_SINGLE_VENUE",
    });
    const cand = runScoutAgent([singleVenue], TEST_POLICY, { focusAsset: "SOL-USD" }).candidates[0];
    const rejectedMemo = runAnalystAgent(cand, singleVenue, TEST_POLICY);
    expect(rejectedMemo.status).toBe("REJECTED");

    const wideSpread = makeSnapshot({ compositeSpreadBps: 80 });
    const cand2 = runScoutAgent([wideSpread], TEST_POLICY, { focusAsset: "SOL-USD" }).candidates[0];
    const memo2 = runAnalystAgent(cand2, wideSpread, TEST_POLICY);
    const skeptic = runSkepticAgent(memo2, wideSpread, TEST_POLICY);
    expect(skeptic.verdict).toBe("REJECTED");
    expect(skeptic.checks.abnormalSpreads.passed).toBe(false);
  });

  it("enforces append-only storage and blocks secrets from GROK_TRADING_DESK", () => {
    const f1 = writeTimestampedJson("AUDIT_LOG", "aud_test", { step: 1 });
    const f2 = writeTimestampedJson("AUDIT_LOG", "aud_test", { step: 2 });
    expect(f1).not.toBe(f2);
    const syntheticSecret = "gsk_" + "syntheticSecretFixture1234567890";
    expect(() =>
      assertNoSecretsInPayload(JSON.stringify({ apiKey: syntheticSecret }))
    ).toThrow(PolicyViolationError);
  });
});
