import crypto from "node:crypto";
import { AGENT_PIPELINE, AgentRole, TradeTicket } from "./types";

export type AgentAction =
  | "SURFACE_CANDIDATE"
  | "ANALYZE_CANDIDATE"
  | "CHALLENGE_OR_CLEAR"
  | "SIZE_OR_REJECT"
  | "APPROVE_TICKET"
  | "EXECUTE_PAPER_ORDER"
  | "MODIFY_TICKET"
  | "APPEND_AUDIT_LOG"
  | "DELETE_AUDIT_LOG";

const ROLE_CAPABILITIES: Record<AgentRole, readonly AgentAction[]> = {
  SCOUT: ["SURFACE_CANDIDATE"],
  ANALYST: ["ANALYZE_CANDIDATE"],
  SKEPTIC: ["CHALLENGE_OR_CLEAR"],
  RISK: ["SIZE_OR_REJECT"],
  EXECUTOR: ["EXECUTE_PAPER_ORDER"],
  LOGGER: ["APPEND_AUDIT_LOG"],
};

export class PolicyViolationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PolicyViolationError";
    this.code = code;
  }
}

export function assertAgentCapability(role: AgentRole, action: AgentAction): void {
  if (action === "APPROVE_TICKET") {
    throw new PolicyViolationError(
      "SELF_APPROVAL_FORBIDDEN",
      `Agent ${role} has zero authority to approve trades. Explicit operator approval is required.`
    );
  }
  if (action === "MODIFY_TICKET") {
    throw new PolicyViolationError(
      "TICKET_MUTATION_FORBIDDEN",
      `Agent ${role} cannot alter asset, direction, size, stop, thesis, or exit plan.`
    );
  }
  if (action === "DELETE_AUDIT_LOG") {
    throw new PolicyViolationError(
      "AUDIT_LOG_IMMUTABLE",
      `Agent ${role} cannot delete, hide, or rewrite audit log records.`
    );
  }
  const allowed = ROLE_CAPABILITIES[role];
  if (!allowed.includes(action)) {
    throw new PolicyViolationError(
      "ROLE_BOUNDARY_VIOLATION",
      `Agent ${role} is forbidden from performing ${action}. Permitted: ${allowed.join(", ")}.`
    );
  }
}

export function assertPipelineTransition(from: AgentRole, to: AgentRole): void {
  const fromIdx = AGENT_PIPELINE.indexOf(from);
  const toIdx = AGENT_PIPELINE.indexOf(to);
  if (fromIdx === -1 || toIdx === -1 || toIdx !== fromIdx + 1) {
    throw new PolicyViolationError(
      "STAGE_SKIP_FORBIDDEN",
      `Invalid transition ${from} -> ${to}. Exact sequence required: ${AGENT_PIPELINE.join(" -> ")}.`
    );
  }
}

export function computeTicketIntegrityHash(
  payload: Omit<TradeTicket, "integrityHash" | "approvalStatus" | "approvedAt" | "approvedBy" | "fileName">
): string {
  const canonical = JSON.stringify({
    id: payload.id,
    createdAt: payload.createdAt,
    expiresAt: payload.expiresAt,
    asset: payload.asset,
    direction: payload.direction,
    positionSizeUsd: Number(payload.positionSizeUsd.toFixed(2)),
    positionUnits: Number(payload.positionUnits.toFixed(8)),
    entryCondition: payload.entryCondition,
    entryPrice: Number(payload.entryPrice.toFixed(6)),
    stopCondition: payload.stopCondition,
    stopPrice: Number(payload.stopPrice.toFixed(6)),
    exitPlan: payload.exitPlan,
    takeProfitPrice: Number(payload.takeProfitPrice.toFixed(6)),
    maxLossUsd: Number(payload.maxLossUsd.toFixed(2)),
    leverage: payload.leverage,
    thesis: payload.thesis,
    invalidationCondition: payload.invalidationCondition,
    requiredApproval: payload.requiredApproval,
    pipelineTrace: payload.pipelineTrace,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export function verifyTicketIntegrityHash(ticket: TradeTicket): boolean {
  const expected = computeTicketIntegrityHash({
    id: ticket.id,
    createdAt: ticket.createdAt,
    expiresAt: ticket.expiresAt,
    asset: ticket.asset,
    direction: ticket.direction,
    positionSizeUsd: ticket.positionSizeUsd,
    positionUnits: ticket.positionUnits,
    entryCondition: ticket.entryCondition,
    entryPrice: ticket.entryPrice,
    stopCondition: ticket.stopCondition,
    stopPrice: ticket.stopPrice,
    exitPlan: ticket.exitPlan,
    takeProfitPrice: ticket.takeProfitPrice,
    maxLossUsd: ticket.maxLossUsd,
    leverage: ticket.leverage,
    thesis: ticket.thesis,
    invalidationCondition: ticket.invalidationCondition,
    requiredApproval: ticket.requiredApproval,
    pipelineTrace: ticket.pipelineTrace,
  });
  return expected === ticket.integrityHash;
}

export function computeSha256(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
