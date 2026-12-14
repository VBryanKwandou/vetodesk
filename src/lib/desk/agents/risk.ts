import crypto from "node:crypto";
import {
  assertAgentCapability,
  assertPipelineTransition,
  computeTicketIntegrityHash,
} from "../guards";
import { writeTimestampedJson } from "../storage";
import {
  DeskLockState,
  OperatorPolicy,
  PaperPosition,
  ResearchMemo,
  RiskAssessment,
  SkepticReview,
  TradeTicket,
} from "../types";

export interface RiskGateOutput {
  assessment: RiskAssessment;
  ticket: TradeTicket | null;
  shouldLockDesk: boolean;
  lockReason?: string;
}

export function runRiskAgent(params: {
  memo: ResearchMemo;
  review: SkepticReview;
  policy: OperatorPolicy;
  lockState: DeskLockState;
  openPositions: PaperPosition[];
  realizedDailyPnlUsd: number;
}): RiskGateOutput {
  const { memo, review, policy, lockState, openPositions, realizedDailyPnlUsd } = params;

  assertAgentCapability("RISK", "SIZE_OR_REJECT");
  assertPipelineTransition(review.stage, "RISK");

  const now = new Date();
  const id = `rsk_${memo.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`;
  const entryPrice = memo.referenceEntryPrice;
  const stopDistancePct = 0.014; // 1.40% structural invalidation distance
  const takeProfitDistancePct = 0.028; // 2.80% (2:1 reward-to-risk)

  const stopPrice = Number(
    (memo.direction === "LONG"
      ? entryPrice * (1 - stopDistancePct)
      : entryPrice * (1 + stopDistancePct)
    ).toFixed(6)
  );
  const takeProfitPrice = Number(
    (memo.direction === "LONG"
      ? entryPrice * (1 + takeProfitDistancePct)
      : entryPrice * (1 - takeProfitDistancePct)
    ).toFixed(6)
  );

  const reject = (reason: string, shouldLockDesk = false, lockReason?: string): RiskGateOutput => {
    const assessment: RiskAssessment = {
      id,
      candidateId: memo.candidateId,
      researchId: memo.id,
      skepticReviewId: review.id,
      asset: memo.asset,
      timestamp: now.toISOString(),
      verdict: "REJECTED",
      rejectionReason: reason,
      maxPositionSizeUsd: 0,
      maxPositionUnits: 0,
      maxAccountLossUsd: 0,
      entryCondition: `Rejected prior to entry (${memo.asset} @ $${entryPrice})`,
      entryPrice,
      stopCondition: memo.invalidationCondition,
      stopPrice,
      exitConditions: "No position authorized.",
      takeProfitPrice,
      dailyLossExposureUsd: Number(Math.max(0, -realizedDailyPnlUsd).toFixed(2)),
      liquidityAndSlippageLimit: `Max slippage ${policy.immediateStopConditions.maxEstimatedSlippageBps} bps`,
      leverageApplied: 1,
      stage: "RISK",
    };
    return { assessment, ticket: null, shouldLockDesk, lockReason };
  };

  if (review.verdict !== "CLEARED") {
    return reject(`SKEPTIC verdict is ${review.verdict}; only CLEARED setups may enter RISK.`);
  }

  if (lockState.status === "LOCKED") {
    return reject(`Desk is LOCKED (${lockState.reason}). Explicit operator restart required.`);
  }

  if (!policy.leverageForbidden || policy.maxLeverage !== 1) {
    return reject("Operator policy leverage invariant invalid; halting.");
  }

  // Daily loss limit check
  const openRiskUsd = openPositions.reduce((acc, p) => acc + p.maxLossUsd, 0);
  const currentDailyDrawdownUsd = Math.max(0, -realizedDailyPnlUsd);
  const remainingDailyLossRoom = policy.dailyLossLimitUsd - currentDailyDrawdownUsd;

  if (currentDailyDrawdownUsd >= policy.dailyLossLimitUsd) {
    return reject(
      `Daily loss limit ($${policy.dailyLossLimitUsd}) reached or breached ($${currentDailyDrawdownUsd.toFixed(2)}). Locking desk.`,
      true,
      `Daily loss limit reached ($${currentDailyDrawdownUsd.toFixed(2)} / $${policy.dailyLossLimitUsd}).`
    );
  }

  if (openPositions.length >= policy.maxConcurrentPositions) {
    return reject(
      `Max concurrent positions (${policy.maxConcurrentPositions}) already open.`
    );
  }

  const currentTotalExposure = openPositions.reduce((acc, p) => acc + p.sizeUsd, 0);
  const remainingExposure = policy.maxTotalExposureUsd - currentTotalExposure;
  if (remainingExposure < 250) {
    return reject(
      `Insufficient remaining total exposure ($${remainingExposure.toFixed(2)} left of $${policy.maxTotalExposureUsd}).`
    );
  }

  const currentAssetExposure = openPositions
    .filter((p) => p.asset === memo.asset)
    .reduce((acc, p) => acc + p.sizeUsd, 0);
  const remainingAssetCap = policy.maxPerAssetExposureUsd - currentAssetExposure;
  if (remainingAssetCap < 250) {
    return reject(
      `Per-asset exposure cap ($${policy.maxPerAssetExposureUsd}) reached for ${memo.asset}.`
    );
  }

  // Compute max notional allowed from stop distance and max risk per trade ($500)
  const riskBudgetUsd = Math.min(policy.maxRiskPerTradeUsd, remainingDailyLossRoom);
  const riskBasedNotional = riskBudgetUsd / stopDistancePct;
  const cappedNotional = Math.min(
    riskBasedNotional,
    remainingExposure,
    remainingAssetCap,
    policy.maxPerAssetExposureUsd
  );

  // Reduce slightly if estimated slippage is elevated (> 15 bps)
  const slippageReduced = review.estimatedSlippageBps > 15;
  const finalSizeUsd = Number(
    (slippageReduced ? cappedNotional * 0.75 : cappedNotional).toFixed(2)
  );
  const finalMaxLossUsd = Number((finalSizeUsd * stopDistancePct).toFixed(2));
  const finalUnits = Number((finalSizeUsd / entryPrice).toFixed(8));

  if (finalSizeUsd < 100 || finalMaxLossUsd <= 0) {
    return reject("Computed risk-adjusted position size below minimum $100 threshold.");
  }

  const verdict =
    finalSizeUsd < riskBasedNotional || slippageReduced
      ? "REDUCED_AND_APPROVED"
      : "APPROVED_FOR_TICKET";

  const entryCondition = `Spot limit/marketable check at $${entryPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} (+/- ${policy.immediateStopConditions.maxEstimatedSlippageBps} bps max slippage, 1x spot only)`;
  const stopCondition = `Hard stop at $${stopPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} (-1.40% invalidation; max loss $${finalMaxLossUsd.toFixed(2)})`;
  const exitConditions = `Target $${takeProfitPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} (+2.80%, 2:1 R:R) or exit on TTL expiry / invalidation trigger`;

  const assessment: RiskAssessment = {
    id,
    candidateId: memo.candidateId,
    researchId: memo.id,
    skepticReviewId: review.id,
    asset: memo.asset,
    timestamp: now.toISOString(),
    verdict,
    maxPositionSizeUsd: finalSizeUsd,
    maxPositionUnits: finalUnits,
    maxAccountLossUsd: finalMaxLossUsd,
    entryCondition,
    entryPrice,
    stopCondition,
    stopPrice,
    exitConditions,
    takeProfitPrice,
    dailyLossExposureUsd: Number((currentDailyDrawdownUsd + openRiskUsd + finalMaxLossUsd).toFixed(2)),
    liquidityAndSlippageLimit: `Max slippage ${policy.immediateStopConditions.maxEstimatedSlippageBps} bps; estimated ${review.estimatedSlippageBps.toFixed(2)} bps`,
    leverageApplied: 1,
    stage: "RISK",
  };

  const ticketId = `tkt_${memo.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`;
  const expiresAt = new Date(
    Math.min(
      new Date(memo.validUntil).getTime(),
      now.getTime() + policy.immediateStopConditions.ticketTtlMinutes * 60_000
    )
  ).toISOString();

  const unsignedTicket = {
    id: ticketId,
    createdAt: now.toISOString(),
    expiresAt,
    asset: memo.asset,
    direction: memo.direction,
    positionSizeUsd: finalSizeUsd,
    positionUnits: finalUnits,
    entryCondition,
    entryPrice,
    stopCondition,
    stopPrice,
    exitPlan: exitConditions,
    takeProfitPrice,
    maxLossUsd: finalMaxLossUsd,
    leverage: 1 as const,
    thesis: memo.thesis,
    invalidationCondition: memo.invalidationCondition,
    requiredApproval: policy.requiredApprovalMethod,
    pipelineTrace: {
      scoutId: memo.candidateId,
      analystId: memo.id,
      skepticId: review.id,
      riskId: assessment.id,
    },
  };

  const integrityHash = computeTicketIntegrityHash(unsignedTicket);
  const ticket: TradeTicket = {
    ...unsignedTicket,
    approvalStatus: "AWAITING_APPROVAL",
    integrityHash,
  };

  const fileName = writeTimestampedJson("TICKETS", ticket.id, ticket);
  return {
    assessment,
    ticket: { ...ticket, fileName },
    shouldLockDesk: false,
  };
}
