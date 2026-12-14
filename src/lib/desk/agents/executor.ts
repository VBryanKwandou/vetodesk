import crypto from "node:crypto";
import {
  assertAgentCapability,
  verifyTicketIntegrityHash,
} from "../guards";
import { writeTimestampedJson } from "../storage";
import {
  MarketSnapshot,
  OperatorPolicy,
  PaperPosition,
  TradeTicket,
} from "../types";

export interface ExecutorResult {
  status: "EXECUTED" | "RETURNED_TO_RISK";
  reason: string;
  ticket: TradeTicket;
  position: PaperPosition | null;
}

export function runExecutorAgent(params: {
  ticket: TradeTicket;
  liveSnapshot: MarketSnapshot | undefined;
  policy: OperatorPolicy;
}): ExecutorResult {
  const { ticket, liveSnapshot, policy } = params;

  assertAgentCapability("EXECUTOR", "EXECUTE_PAPER_ORDER");

  const returnToRisk = (reason: string): ExecutorResult => {
    const returnedTicket: TradeTicket = {
      ...ticket,
      approvalStatus: "RETURNED_TO_RISK",
    };
    const fileName = writeTimestampedJson("TICKETS", `${ticket.id}_returned`, returnedTicket);
    return {
      status: "RETURNED_TO_RISK",
      reason,
      ticket: { ...returnedTicket, fileName },
      position: null,
    };
  };

  // Verify 8 mandatory pre-order fields + pipeline trace + operator approval + integrity hash
  if (ticket.approvalStatus !== "APPROVED_BY_OPERATOR") {
    return returnToRisk(
      `Missing explicit operator approval (current status: ${ticket.approvalStatus}).`
    );
  }

  if (
    !ticket.pipelineTrace?.scoutId ||
    !ticket.pipelineTrace?.analystId ||
    !ticket.pipelineTrace?.skepticId ||
    !ticket.pipelineTrace?.riskId
  ) {
    return returnToRisk("Incomplete 4-stage pipeline trace (SCOUT->ANALYST->SKEPTIC->RISK).");
  }

  if (
    !ticket.asset ||
    !ticket.direction ||
    !ticket.positionSizeUsd ||
    !ticket.entryCondition ||
    !ticket.stopCondition ||
    !ticket.exitPlan ||
    !ticket.maxLossUsd ||
    !ticket.requiredApproval
  ) {
    return returnToRisk("Missing one or more of the 8 mandatory ticket fields.");
  }

  if (!verifyTicketIntegrityHash(ticket)) {
    return returnToRisk(
      "Ticket SHA-256 integrity check failed; ticket fields were modified after RISK sign-off."
    );
  }

  if (new Date(ticket.expiresAt).getTime() <= Date.now()) {
    return returnToRisk(`Ticket expired at ${ticket.expiresAt}. Returning to RISK.`);
  }

  if (ticket.leverage !== 1 || policy.leverageForbidden !== true) {
    return returnToRisk("Leverage invariant violated; only 1x spot execution permitted.");
  }

  if (
    !liveSnapshot ||
    liveSnapshot.liveVenueCount < policy.immediateStopConditions.minLiveVenuesRequired ||
    liveSnapshot.medianPrice <= 0
  ) {
    return returnToRisk(
      `Live multi-venue feed unavailable for ${ticket.asset}; refusing execution without retrying.`
    );
  }

  const driftBps =
    Math.abs((liveSnapshot.medianPrice - ticket.entryPrice) / ticket.entryPrice) * 10000;
  if (driftBps > policy.immediateStopConditions.maxEstimatedSlippageBps * 2) {
    return returnToRisk(
      `Live price drifted ${driftBps.toFixed(2)} bps from ticket entry ($${ticket.entryPrice} -> $${liveSnapshot.medianPrice}); returning to RISK.`
    );
  }

  // Single paper dry-run execution attempt (never retries indefinitely)
  const fillPrice = liveSnapshot.medianPrice;
  const fillUnits = Number((ticket.positionSizeUsd / fillPrice).toFixed(8));
  const nowIso = new Date().toISOString();

  const position: PaperPosition = {
    id: `pos_${ticket.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`,
    ticketId: ticket.id,
    asset: ticket.asset,
    direction: ticket.direction,
    sizeUsd: ticket.positionSizeUsd,
    units: fillUnits,
    entryPrice: fillPrice,
    stopPrice: ticket.stopPrice,
    takeProfitPrice: ticket.takeProfitPrice,
    maxLossUsd: ticket.maxLossUsd,
    openedAt: nowIso,
    status: "OPEN",
    executionMode: "PAPER_DRY_RUN",
    integrityHash: ticket.integrityHash,
  };

  const posFile = writeTimestampedJson("POSITIONS", position.id, position);
  const executedTicket: TradeTicket = {
    ...ticket,
    approvalStatus: "EXECUTED",
  };
  const tktFile = writeTimestampedJson("TICKETS", `${ticket.id}_executed`, executedTicket);

  return {
    status: "EXECUTED",
    reason: `Paper fill executed at $${fillPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} across ${liveSnapshot.liveVenueCount} live venues (drift ${driftBps.toFixed(2)} bps).`,
    ticket: { ...executedTicket, fileName: tktFile },
    position: { ...position, fileName: posFile },
  };
}
