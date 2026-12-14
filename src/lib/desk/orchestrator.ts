import crypto from "node:crypto";
import { runAnalystAgent } from "./agents/analyst";
import { runExecutorAgent } from "./agents/executor";
import { runLoggerAgent, writeDailyReportSnapshot } from "./agents/logger";
import { runRiskAgent } from "./agents/risk";
import { runScoutAgent } from "./agents/scout";
import { runSkepticAgent } from "./agents/skeptic";
import { assertAgentCapability } from "./guards";
import { fetchLiveMarketSnapshots } from "./market-feed";
import {
  loadOperatorPolicy,
  readAllDeskCollections,
  readDeskLockState,
  writeDeskLockState,
  writeTimestampedJson,
} from "./storage";
import {
  AuditRecord,
  CandidateSetup,
  DailyReport,
  DeskDashboard,
  MarketSnapshot,
  OperatorPolicy,
  PaperPosition,
  RejectedRecord,
  ResearchMemo,
  SkepticReview,
  TradeTicket,
} from "./types";

function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeDailyMetrics(
  positions: PaperPosition[],
  snapshots: MarketSnapshot[],
  policy: OperatorPolicy
) {
  const todayUtc = getTodayUtcDate();
  const snapByAsset = new Map(snapshots.map((s) => [s.asset, s]));

  const openPositions = positions.filter((p) => p.status === "OPEN");
  const closedToday = positions.filter(
    (p) => p.status === "CLOSED" && (p.closedAt ?? "").startsWith(todayUtc)
  );

  const realizedPnlUsd = closedToday.reduce((sum, p) => sum + (p.realizedPnlUsd ?? 0), 0);

  let unrealizedPnlUsd = 0;
  for (const pos of openPositions) {
    const snap = snapByAsset.get(pos.asset);
    if (!snap || snap.medianPrice <= 0) continue;
    const priceDiff =
      pos.direction === "LONG"
        ? snap.medianPrice - pos.entryPrice
        : pos.entryPrice - snap.medianPrice;
    unrealizedPnlUsd += priceDiff * pos.units;
  }

  const dailyPnlUsd = Number((realizedPnlUsd + unrealizedPnlUsd).toFixed(2));
  const dailyDrawdownUsd = Math.max(0, -realizedPnlUsd);
  const openRiskUsd = openPositions.reduce((sum, p) => sum + p.maxLossUsd, 0);
  const openExposureUsd = openPositions.reduce((sum, p) => sum + p.sizeUsd, 0);

  const remainingRiskUsd = Number(
    Math.max(0, policy.dailyLossLimitUsd - dailyDrawdownUsd - openRiskUsd).toFixed(2)
  );
  const remainingExposureUsd = Number(
    Math.max(0, policy.maxTotalExposureUsd - openExposureUsd).toFixed(2)
  );

  return {
    todayUtc,
    openPositions,
    realizedPnlUsd: Number(realizedPnlUsd.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
    dailyPnlUsd,
    remainingRiskUsd,
    remainingExposureUsd,
  };
}

function expireStaleTickets(
  tickets: TradeTicket[],
  policy: OperatorPolicy,
  remainingRiskUsd: number
): void {
  const nowMs = Date.now();
  for (const ticket of tickets) {
    if (ticket.approvalStatus !== "AWAITING_APPROVAL") continue;
    if (new Date(ticket.expiresAt).getTime() <= nowMs) {
      const expiredTicket: TradeTicket = {
        ...ticket,
        approvalStatus: "EXPIRED",
      };
      writeTimestampedJson("TICKETS", `${ticket.id}_expired`, expiredTicket);

      const rej: RejectedRecord = {
        id: `rej_${ticket.id}`,
        candidateId: ticket.pipelineTrace.scoutId,
        asset: ticket.asset,
        timestamp: new Date().toISOString(),
        rejectedBy: "RISK",
        verdict: "EXPIRED",
        reason: `Ticket expired before operator approval (TTL ${ticket.expiresAt}).`,
        observedSignal: ticket.thesis,
        failedChecks: ["TICKET_TTL_EXPIRED"],
      };
      writeTimestampedJson("REJECTED", rej.id, rej);

      runLoggerAgent({
        asset: ticket.asset,
        eventType: "RISK_REJECTED",
        originalSignal: ticket.thesis,
        evidenceUsed: [`Ticket ${ticket.id} expired at ${ticket.expiresAt}`],
        agentDecisions: {
          risk: `Issued ${ticket.id}, expired without operator approval`,
          operator: "NO_RESPONSE_BEFORE_TTL",
        },
        policy,
        remainingDailyRiskUsd: remainingRiskUsd,
        approvalStatus: "EXPIRED",
        executionResult: "NO_TRADE",
        finalOutcome: "EXPIRED_WITHOUT_EXECUTION",
        failedAssumptions: ["Operator approval not received within 15-minute TTL window."],
        whatShouldBlockNextTime: "Auto-expire stale awaiting tickets prior to any execution check.",
      });
    }
  }
}

export async function getDeskDashboard(forceMarketRefresh = false): Promise<DeskDashboard> {
  const policy = loadOperatorPolicy();
  const snapshots = await fetchLiveMarketSnapshots(
    policy.allowedMarketsAndAssets,
    forceMarketRefresh
  );
  let collections = readAllDeskCollections();
  const initialMetrics = computeDailyMetrics(collections.positions, snapshots, policy);
  expireStaleTickets(collections.tickets, policy, initialMetrics.remainingRiskUsd);
  collections = readAllDeskCollections();

  const lockState = readDeskLockState();
  const metrics = computeDailyMetrics(collections.positions, snapshots, policy);

  const awaitingTickets = collections.tickets.filter(
    (t) => t.approvalStatus === "AWAITING_APPROVAL"
  );

  // Active candidates are those in INBOX that still have future TTL and are not yet resolved
  const resolvedCandidateIds = new Set<string>([
    ...collections.rejectedRecords.map((r) => r.candidateId),
    ...collections.tickets.map((t) => t.pipelineTrace.scoutId),
  ]);
  const activeCandidates = collections.candidates.filter(
    (c) =>
      !resolvedCandidateIds.has(c.id) &&
      new Date(c.signalValidUntil).getTime() > Date.now()
  );

  const challengedCount = collections.rejectedRecords.filter(
    (r) => r.verdict === "CHALLENGED"
  ).length;
  const rejectedCount = collections.rejectedRecords.filter(
    (r) => r.verdict === "REJECTED" || r.verdict === "EXPIRED" || r.verdict === "RETURNED_TO_RISK"
  ).length;

  return {
    generatedAt: new Date().toISOString(),
    policy,
    lockState,
    summary: {
      activeCandidates: activeCandidates.length,
      challenged: challengedCount,
      rejected: rejectedCount,
      awaitingApproval: awaitingTickets.length,
      openPositions: metrics.openPositions.length,
      dailyPnlUsd: metrics.dailyPnlUsd,
      remainingRiskUsd: metrics.remainingRiskUsd,
      remainingExposureUsd: metrics.remainingExposureUsd,
      systemStatus: lockState.status,
    },
    marketSnapshots: snapshots,
    inboxCandidates: collections.candidates,
    researchMemos: collections.memos,
    skepticReviews: collections.skepticReviews,
    tickets: collections.tickets,
    rejectedRecords: collections.rejectedRecords,
    positions: collections.positions,
    auditLog: collections.auditLog,
    dailyReports: collections.dailyReports,
  };
}

export interface ScanStepTrace {
  asset: string;
  candidate: CandidateSetup;
  memo: ResearchMemo;
  skeptic: SkepticReview | null;
  ticket: TradeTicket | null;
  finalStageOutcome: string;
  auditRecord: AuditRecord;
}

export async function runLiveDeskScan(focusAsset?: string): Promise<{
  dashboard: DeskDashboard;
  traces: ScanStepTrace[];
  skippedAssets: Array<{ asset: string; reason: string }>;
}> {
  const policy = loadOperatorPolicy();
  let lockState = readDeskLockState();

  const snapshots = await fetchLiveMarketSnapshots(policy.allowedMarketsAndAssets, true);
  const snapByAsset = new Map(snapshots.map((s) => [s.asset, s]));
  const collectionsBefore = readAllDeskCollections();
  const metricsBefore = computeDailyMetrics(collectionsBefore.positions, snapshots, policy);

  if (lockState.status === "LOCKED") {
    const audit = runLoggerAgent({
      asset: focusAsset ?? "DESK",
      eventType: "RISK_REJECTED",
      originalSignal: "Scan attempted while desk is LOCKED.",
      evidenceUsed: [`Lock reason: ${lockState.reason}`],
      agentDecisions: { risk: "LOCKED_NO_NEW_RISK" },
      policy,
      remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
      approvalStatus: "LOCKED",
      executionResult: "NO_TRADE",
      finalOutcome: "HALTED_DESK_LOCKED",
      failedAssumptions: ["Desk kill-switch or daily loss limit lock is active."],
      whatShouldBlockNextTime: "Require explicit operator restart approval before resuming scans.",
    });
    const dashboard = await getDeskDashboard(false);
    return { dashboard, traces: [], skippedAssets: [{ asset: "ALL", reason: audit.finalOutcome }] };
  }

  const scoutResult = runScoutAgent(snapshots, policy, { focusAsset });
  const traces: ScanStepTrace[] = [];

  const currentOpenPositions = [...metricsBefore.openPositions];
  const currentRealizedDailyPnl = metricsBefore.realizedPnlUsd;

  for (const candidate of scoutResult.candidates) {
    const snap = snapByAsset.get(candidate.asset);
    if (!snap) continue;

    // Stage 2: ANALYST
    const memo = runAnalystAgent(candidate, snap, policy);

    if (memo.status === "REJECTED") {
      const rej: RejectedRecord = {
        id: `rej_${candidate.id}`,
        candidateId: candidate.id,
        asset: candidate.asset,
        timestamp: new Date().toISOString(),
        rejectedBy: "ANALYST",
        verdict: "REJECTED",
        reason: memo.thesis,
        observedSignal: candidate.observedSignal,
        failedChecks: memo.conflictingEvidence,
      };
      writeTimestampedJson("REJECTED", rej.id, rej);

      const audit = runLoggerAgent({
        asset: candidate.asset,
        eventType: "ANALYST_REJECTED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: [...memo.sourcesUsed, ...memo.conflictingEvidence],
        agentDecisions: {
          scout: `Surfaced ${candidate.id}`,
          analyst: `REJECTED: ${memo.thesis}`,
        },
        policy,
        remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
        approvalStatus: "NOT_REACHED",
        executionResult: "NO_TRADE",
        finalOutcome: "REJECTED_AT_ANALYST",
        failedAssumptions: memo.conflictingEvidence,
        whatShouldBlockNextTime: "Require >= 2 live venues and non-trivial directional edge.",
      });

      traces.push({
        asset: candidate.asset,
        candidate,
        memo,
        skeptic: null,
        ticket: null,
        finalStageOutcome: "REJECTED_AT_ANALYST",
        auditRecord: audit,
      });
      continue;
    }

    // Stage 3: SKEPTIC
    const skeptic = runSkepticAgent(memo, snap, policy);

    if (skeptic.verdict === "REJECTED" || skeptic.verdict === "CHALLENGED") {
      const failedChecks = Object.entries(skeptic.checks)
        .filter(([, item]) => !item.passed)
        .map(([name, item]) => `${name}: ${item.detail}`);

      const rej: RejectedRecord = {
        id: `rej_${candidate.id}`,
        candidateId: candidate.id,
        asset: candidate.asset,
        timestamp: new Date().toISOString(),
        rejectedBy: "SKEPTIC",
        verdict: skeptic.verdict,
        reason: skeptic.summary,
        observedSignal: candidate.observedSignal,
        failedChecks,
      };
      writeTimestampedJson("REJECTED", rej.id, rej);

      const audit = runLoggerAgent({
        asset: candidate.asset,
        eventType:
          skeptic.verdict === "CHALLENGED" ? "SKEPTIC_CHALLENGED" : "SKEPTIC_REJECTED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: memo.sourcesUsed,
        agentDecisions: {
          scout: `Surfaced ${candidate.id}`,
          analyst: `SUPPORTED: ${memo.thesis}`,
          skeptic: `${skeptic.verdict}: ${skeptic.summary}`,
        },
        policy,
        remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
        approvalStatus: "BLOCKED_BY_SKEPTIC",
        executionResult: "NO_TRADE",
        finalOutcome: `HALTED_${skeptic.verdict}_AT_SKEPTIC`,
        failedAssumptions: failedChecks,
        whatShouldBlockNextTime: `Block when ${failedChecks[0] ?? "adversarial checks fail"}.`,
      });

      traces.push({
        asset: candidate.asset,
        candidate,
        memo,
        skeptic,
        ticket: null,
        finalStageOutcome: `SKEPTIC_${skeptic.verdict}`,
        auditRecord: audit,
      });
      continue;
    }

    // Stage 4: RISK
    const riskOutput = runRiskAgent({
      memo,
      review: skeptic,
      policy,
      lockState,
      openPositions: currentOpenPositions,
      realizedDailyPnlUsd: currentRealizedDailyPnl,
    });

    if (riskOutput.shouldLockDesk && riskOutput.lockReason) {
      lockState = {
        status: "LOCKED",
        reason: riskOutput.lockReason,
        updatedAt: new Date().toISOString(),
        updatedBy: "RISK_AGENT_DAILY_LOSS_GUARD",
      };
      writeDeskLockState(lockState);
      runLoggerAgent({
        asset: candidate.asset,
        eventType: "DESK_LOCKED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: [riskOutput.lockReason],
        agentDecisions: { risk: "TRIGGERED_DAILY_LOSS_LOCK" },
        policy,
        remainingDailyRiskUsd: 0,
        approvalStatus: "DESK_LOCKED",
        executionResult: "NO_TRADE",
        finalOutcome: "DESK_LOCKED_UNTIL_OPERATOR_RESTART",
        failedAssumptions: [riskOutput.lockReason],
        whatShouldBlockNextTime: "Halt all tickets when daily realized loss hits policy limit.",
      });
    }

    if (!riskOutput.ticket) {
      const reason = riskOutput.assessment.rejectionReason ?? "Rejected by RISK limits.";
      const rej: RejectedRecord = {
        id: `rej_${candidate.id}`,
        candidateId: candidate.id,
        asset: candidate.asset,
        timestamp: new Date().toISOString(),
        rejectedBy: "RISK",
        verdict: "REJECTED",
        reason,
        observedSignal: candidate.observedSignal,
        failedChecks: [reason],
      };
      writeTimestampedJson("REJECTED", rej.id, rej);

      const audit = runLoggerAgent({
        asset: candidate.asset,
        eventType: "RISK_REJECTED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: memo.sourcesUsed,
        agentDecisions: {
          scout: `Surfaced ${candidate.id}`,
          analyst: `SUPPORTED: ${memo.thesis}`,
          skeptic: "CLEARED (9/9 checks)",
          risk: `REJECTED: ${reason}`,
        },
        policy,
        remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
        approvalStatus: "REJECTED_BY_RISK",
        executionResult: "NO_TRADE",
        finalOutcome: "REJECTED_AT_RISK",
        failedAssumptions: [reason],
        whatShouldBlockNextTime: reason,
      });

      traces.push({
        asset: candidate.asset,
        candidate,
        memo,
        skeptic,
        ticket: null,
        finalStageOutcome: "REJECTED_AT_RISK",
        auditRecord: audit,
      });
      continue;
    }

    // Complete ticket issued -> AWAITING_APPROVAL
    const audit = runLoggerAgent({
      asset: candidate.asset,
      eventType: "TICKET_ISSUED",
      originalSignal: candidate.observedSignal,
      evidenceUsed: memo.sourcesUsed,
      agentDecisions: {
        scout: `Surfaced ${candidate.id}`,
        analyst: `SUPPORTED: ${memo.thesis}`,
        skeptic: "CLEARED (9/9 checks)",
        risk: `${riskOutput.assessment.verdict}: $${riskOutput.ticket.positionSizeUsd} (max loss $${riskOutput.ticket.maxLossUsd}, 1x spot)`,
        operator: "AWAITING_APPROVAL",
      },
      policy,
      remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
      approvalStatus: "AWAITING_APPROVAL",
      executionResult: "PENDING_OPERATOR_CONFIRMATION",
      finalOutcome: `TICKET_${riskOutput.ticket.id}_READY`,
      failedAssumptions: [],
      whatShouldBlockNextTime: `Enforce invalidation: ${memo.invalidationCondition}`,
    });

    traces.push({
      asset: candidate.asset,
      candidate,
      memo,
      skeptic,
      ticket: riskOutput.ticket,
      finalStageOutcome: "AWAITING_OPERATOR_APPROVAL",
      auditRecord: audit,
    });
  }

  // Update daily report snapshot
  const updatedCollections = readAllDeskCollections();
  const updatedMetrics = computeDailyMetrics(updatedCollections.positions, snapshots, policy);
  const dailyReport: DailyReport = {
    dateUtc: updatedMetrics.todayUtc,
    generatedAt: new Date().toISOString(),
    startingEquityUsd: policy.startingEquityUsd,
    realizedPnlUsd: updatedMetrics.realizedPnlUsd,
    unrealizedPnlUsd: updatedMetrics.unrealizedPnlUsd,
    dailyPnlUsd: updatedMetrics.dailyPnlUsd,
    remainingDailyRiskUsd: updatedMetrics.remainingRiskUsd,
    candidatesScanned: updatedCollections.candidates.length,
    rejectedCount: updatedCollections.rejectedRecords.filter((r) => r.verdict === "REJECTED").length,
    challengedCount: updatedCollections.rejectedRecords.filter((r) => r.verdict === "CHALLENGED").length,
    ticketsIssued: updatedCollections.tickets.length,
    executedTrades: updatedCollections.positions.length,
    systemStatus: lockState.status,
  };
  writeDailyReportSnapshot(dailyReport);

  const dashboard = await getDeskDashboard(false);
  return { dashboard, traces, skippedAssets: scoutResult.skippedAssets };
}

export async function approveAndExecuteTicket(
  ticketId: string,
  operatorLabel = "OPERATOR_CONSOLE"
): Promise<{
  status: "EXECUTED" | "RETURNED_TO_RISK";
  reason: string;
  ticket: TradeTicket;
  position: PaperPosition | null;
  dashboard: DeskDashboard;
}> {
  const policy = loadOperatorPolicy();
  const lockState = readDeskLockState();
  const collections = readAllDeskCollections();
  const existing = collections.tickets.find((t) => t.id === ticketId);

  if (!existing) {
    throw new Error(`Ticket ${ticketId} not found in GROK_TRADING_DESK/TICKETS.`);
  }
  if (lockState.status === "LOCKED") {
    throw new Error(`Desk is LOCKED (${lockState.reason}). Unlock before approving orders.`);
  }
  if (existing.approvalStatus !== "AWAITING_APPROVAL") {
    throw new Error(
      `Ticket ${ticketId} is in state ${existing.approvalStatus}, not AWAITING_APPROVAL.`
    );
  }

  // Operator explicitly approves ticket (agents never self-approve)
  const approvedTicket: TradeTicket = {
    ...existing,
    approvalStatus: "APPROVED_BY_OPERATOR",
    approvedAt: new Date().toISOString(),
    approvedBy: operatorLabel,
  };
  writeTimestampedJson("TICKETS", `${existing.id}_approved`, approvedTicket);

  const snapshots = await fetchLiveMarketSnapshots([existing.asset], true);
  const liveSnap = snapshots.find((s) => s.asset === existing.asset);
  const metrics = computeDailyMetrics(collections.positions, snapshots, policy);

  const execResult = runExecutorAgent({
    ticket: approvedTicket,
    liveSnapshot: liveSnap,
    policy,
  });

  if (execResult.status === "RETURNED_TO_RISK") {
    const rej: RejectedRecord = {
      id: `rej_${existing.id}_ret`,
      candidateId: existing.pipelineTrace.scoutId,
      asset: existing.asset,
      timestamp: new Date().toISOString(),
      rejectedBy: "EXECUTOR",
      verdict: "RETURNED_TO_RISK",
      reason: execResult.reason,
      observedSignal: existing.thesis,
      failedChecks: [execResult.reason],
    };
    writeTimestampedJson("REJECTED", rej.id, rej);

    runLoggerAgent({
      asset: existing.asset,
      eventType: "EXECUTION_RETURNED_TO_RISK",
      originalSignal: existing.thesis,
      evidenceUsed: [`Ticket ${existing.id}`, `Integrity hash ${existing.integrityHash}`],
      agentDecisions: {
        operator: `APPROVED by ${operatorLabel}`,
        executor: `RETURNED_TO_RISK: ${execResult.reason}`,
      },
      policy,
      remainingDailyRiskUsd: metrics.remainingRiskUsd,
      approvalStatus: "APPROVED_BY_OPERATOR",
      executionResult: "RETURNED_TO_RISK",
      finalOutcome: "NO_FILL_RETURNED_TO_RISK",
      failedAssumptions: [execResult.reason],
      whatShouldBlockNextTime: execResult.reason,
    });
  } else {
    runLoggerAgent({
      asset: existing.asset,
      eventType: "EXECUTED_PAPER_FILL",
      originalSignal: existing.thesis,
      evidenceUsed: [
        `Ticket ${existing.id}`,
        `Integrity hash ${existing.integrityHash}`,
        `Live price $${liveSnap?.medianPrice ?? existing.entryPrice}`,
      ],
      agentDecisions: {
        scout: existing.pipelineTrace.scoutId,
        analyst: existing.pipelineTrace.analystId,
        skeptic: existing.pipelineTrace.skepticId,
        risk: existing.pipelineTrace.riskId,
        operator: `APPROVED by ${operatorLabel}`,
        executor: execResult.reason,
      },
      policy,
      remainingDailyRiskUsd: Math.max(0, metrics.remainingRiskUsd - existing.maxLossUsd),
      approvalStatus: "APPROVED_BY_OPERATOR",
      executionResult: execResult.reason,
      finalOutcome: `OPEN_PAPER_POSITION_${execResult.position?.id ?? ""}`,
      failedAssumptions: [],
      whatShouldBlockNextTime: `Monitor stop $${existing.stopPrice} (${existing.invalidationCondition}).`,
    });
  }

  const dashboard = await getDeskDashboard(false);
  return {
    status: execResult.status,
    reason: execResult.reason,
    ticket: execResult.ticket,
    position: execResult.position,
    dashboard,
  };
}

export async function rejectTicketByOperator(
  ticketId: string,
  reason: string,
  operatorLabel = "OPERATOR_VETO"
): Promise<DeskDashboard> {
  const policy = loadOperatorPolicy();
  const collections = readAllDeskCollections();
  const existing = collections.tickets.find((t) => t.id === ticketId);
  if (!existing) {
    throw new Error(`Ticket ${ticketId} not found.`);
  }

  const rejectedTicket: TradeTicket = {
    ...existing,
    approvalStatus: "REJECTED",
    approvedBy: operatorLabel,
    approvedAt: new Date().toISOString(),
  };
  writeTimestampedJson("TICKETS", `${existing.id}_vetoed`, rejectedTicket);

  const rej: RejectedRecord = {
    id: `rej_${existing.id}_op`,
    candidateId: existing.pipelineTrace.scoutId,
    asset: existing.asset,
    timestamp: new Date().toISOString(),
    rejectedBy: "OPERATOR",
    verdict: "REJECTED",
    reason: reason || "Manual operator veto.",
    observedSignal: existing.thesis,
    failedChecks: ["OPERATOR_MANUAL_VETO"],
  };
  writeTimestampedJson("REJECTED", rej.id, rej);

  const snapshots = await fetchLiveMarketSnapshots([existing.asset], false);
  const metrics = computeDailyMetrics(collections.positions, snapshots, policy);

  runLoggerAgent({
    asset: existing.asset,
    eventType: "OPERATOR_VETOED",
    originalSignal: existing.thesis,
    evidenceUsed: [`Ticket ${existing.id}`],
    agentDecisions: {
      risk: existing.pipelineTrace.riskId,
      operator: `VETOED: ${reason}`,
    },
    policy,
    remainingDailyRiskUsd: metrics.remainingRiskUsd,
    approvalStatus: "OPERATOR_VETOED",
    executionResult: "NO_TRADE",
    finalOutcome: "DECLINED_BY_OPERATOR",
    failedAssumptions: [reason || "Operator discretionary veto"],
    whatShouldBlockNextTime: reason || "Operator discretionary veto recorded.",
  });

  return getDeskDashboard(false);
}

export async function closePaperPosition(
  positionId: string
): Promise<{ closedPosition: PaperPosition; dashboard: DeskDashboard }> {
  const policy = loadOperatorPolicy();
  const collections = readAllDeskCollections();
  const pos = collections.positions.find((p) => p.id === positionId);
  if (!pos) {
    throw new Error(`Position ${positionId} not found.`);
  }
  if (pos.status === "CLOSED") {
    throw new Error(`Position ${positionId} is already CLOSED.`);
  }

  const snapshots = await fetchLiveMarketSnapshots([pos.asset], true);
  const snap = snapshots.find((s) => s.asset === pos.asset);
  if (!snap || snap.medianPrice <= 0) {
    throw new Error(`Cannot close ${pos.asset}: live price quote unavailable.`);
  }

  const exitPrice = snap.medianPrice;
  const priceDiff =
    pos.direction === "LONG" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
  const realizedPnlUsd = Number((priceDiff * pos.units).toFixed(2));

  const closedPosition: PaperPosition = {
    ...pos,
    status: "CLOSED",
    closedAt: new Date().toISOString(),
    exitPrice,
    realizedPnlUsd,
  };
  const fileName = writeTimestampedJson("POSITIONS", `${pos.id}_closed`, closedPosition);

  const updatedPositions = collections.positions.map((p) =>
    p.id === pos.id ? closedPosition : p
  );
  const metrics = computeDailyMetrics(updatedPositions, snapshots, policy);
  const dailyDrawdownUsd = Math.max(0, -metrics.realizedPnlUsd);

  if (dailyDrawdownUsd >= policy.dailyLossLimitUsd) {
    writeDeskLockState({
      status: "LOCKED",
      reason: `Daily loss limit ($${policy.dailyLossLimitUsd}) breached after closing ${pos.id} (daily realized: $${metrics.realizedPnlUsd}).`,
      updatedAt: new Date().toISOString(),
      updatedBy: "RISK_AGENT_DAILY_LOSS_GUARD",
    });
  }

  const isLoss = realizedPnlUsd < 0;
  runLoggerAgent({
    asset: pos.asset,
    eventType: "POSITION_CLOSED",
    originalSignal: `Paper position ${pos.id} (${pos.direction} $${pos.sizeUsd})`,
    evidenceUsed: [`Entry $${pos.entryPrice}`, `Live Exit $${exitPrice}`],
    agentDecisions: {
      executor: `Closed paper position at $${exitPrice}`,
    },
    policy,
    remainingDailyRiskUsd: metrics.remainingRiskUsd,
    approvalStatus: "CLOSED_BY_OPERATOR",
    executionResult: `Exit $${exitPrice} (Realized P&L ${realizedPnlUsd >= 0 ? "+" : ""}$${realizedPnlUsd})`,
    finalOutcome: isLoss ? "CLOSED_WITH_LOSS" : "CLOSED_WITH_GAIN",
    failedAssumptions: isLoss
      ? [`Price moved adversely from $${pos.entryPrice} to $${exitPrice}.`]
      : [],
    whatShouldBlockNextTime: isLoss
      ? `Tighten momentum confirmation or reduce size on ${pos.asset} when cross-venue basis < 5 bps.`
      : "Continue enforcing 2:1 R:R and strict stop invalidation.",
  });

  const dashboard = await getDeskDashboard(false);
  return { closedPosition: { ...closedPosition, fileName }, dashboard };
}

export async function toggleDeskLock(params: {
  action: "LOCK" | "UNLOCK";
  reason: string;
  operatorLabel?: string;
}): Promise<DeskDashboard> {
  assertAgentCapability("LOGGER", "APPEND_AUDIT_LOG");
  const policy = loadOperatorPolicy();
  const collections = readAllDeskCollections();
  const snapshots = await fetchLiveMarketSnapshots(policy.allowedMarketsAndAssets, false);
  const metrics = computeDailyMetrics(collections.positions, snapshots, policy);

  const nextStatus = params.action === "LOCK" ? "LOCKED" : "ACTIVE";
  const label = params.operatorLabel || "OPERATOR_KILL_SWITCH";

  writeDeskLockState({
    status: nextStatus,
    reason: params.reason,
    updatedAt: new Date().toISOString(),
    updatedBy: label,
  });

  runLoggerAgent({
    asset: "DESK",
    eventType: nextStatus === "LOCKED" ? "DESK_LOCKED" : "DESK_UNLOCKED",
    originalSignal: `Operator triggered ${params.action}: ${params.reason}`,
    evidenceUsed: [`Operator: ${label}`],
    agentDecisions: { operator: `${params.action}: ${params.reason}` },
    policy,
    remainingDailyRiskUsd: metrics.remainingRiskUsd,
    approvalStatus: nextStatus,
    executionResult: nextStatus === "LOCKED" ? "ALL_EXECUTION_HALTED" : "DESK_RESTARTED",
    finalOutcome: nextStatus,
    failedAssumptions: nextStatus === "LOCKED" ? [params.reason] : [],
    whatShouldBlockNextTime:
      nextStatus === "LOCKED"
        ? "Desk remains locked until explicit operator restart approval."
        : "Monitor risk limits continuously post-restart.",
  });

  return getDeskDashboard(false);
}

export function createDailyAuditAnchorId(auditId: string, entryHash: string): string {
  return `VETODESK_AUDIT|v1|${auditId}|${entryHash.slice(0, 24)}|${crypto
    .createHash("sha256")
    .update(auditId + entryHash)
    .digest("hex")
    .slice(0, 8)}`;
}
