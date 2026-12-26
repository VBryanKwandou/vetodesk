import { z } from "zod";

export const AgentRoleSchema = z.enum([
  "SCOUT",
  "ANALYST",
  "SKEPTIC",
  "RISK",
  "EXECUTOR",
  "LOGGER",
]);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const AGENT_PIPELINE: readonly AgentRole[] = [
  "SCOUT",
  "ANALYST",
  "SKEPTIC",
  "RISK",
  "EXECUTOR",
  "LOGGER",
] as const;

export const WorkspaceFolderSchema = z.enum([
  "INBOX",
  "RESEARCH",
  "TICKETS",
  "REJECTED",
  "POSITIONS",
  "AUDIT_LOG",
  "DAILY_REPORTS",
]);
export type WorkspaceFolder = z.infer<typeof WorkspaceFolderSchema>;

export const OperatorPolicySchema = z.object({
  version: z.string(),
  deskName: z.literal("GROK_TRADING_DESK"),
  brandName: z.string(),
  lockedAt: z.string(),
  executionMode: z.literal("PAPER_DRY_RUN"),
  startingEquityUsd: z.number().positive(),
  allowedMarketsAndAssets: z.array(z.string()).min(1),
  approvedDataSources: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      baseUrl: z.string().url(),
      role: z.string(),
    })
  ),
  maxRiskPerTradePct: z.number().positive(),
  maxRiskPerTradeUsd: z.number().positive(),
  dailyLossLimitPct: z.number().positive(),
  dailyLossLimitUsd: z.number().positive(),
  maxTotalExposurePct: z.number().positive(),
  maxTotalExposureUsd: z.number().positive(),
  maxPerAssetExposureUsd: z.number().positive(),
  maxConcurrentPositions: z.number().int().positive(),
  leverageForbidden: z.literal(true),
  maxLeverage: z.literal(1),
  requiredApprovalMethod: z.string(),
  tradingHours: z.string(),
  immediateStopConditions: z.object({
    maxQuoteAgeSeconds: z.number().positive(),
    minLiveVenuesRequired: z.number().int().min(2),
    maxSpreadBpsMajor: z.number().positive(),
    maxSpreadBpsAlt: z.number().positive(),
    maxEstimatedSlippageBps: z.number().positive(),
    min24hVolumeUsd: z.number().positive(),
    ticketTtlMinutes: z.number().positive(),
    haltOnMissingFields: z.literal(true),
    haltOnAuditLogFailure: z.literal(true),
  }),
});
export type OperatorPolicy = z.infer<typeof OperatorPolicySchema>;

export interface VenueQuote {
  venue: "coinbase" | "kraken" | "coingecko" | "defillama" | "binance";
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  spreadBps: number;
  volume24hUsd: number;
  change24hPct: number;
  fetchedAt: string;
  latencyMs: number;
}

export interface MarketSnapshot {
  asset: string;
  fetchedAt: string;
  quoteAgeSeconds: number;
  venues: VenueQuote[];
  liveVenueCount: number;
  medianPrice: number;
  bestBid: number;
  bestAsk: number;
  compositeSpreadBps: number;
  crossVenueBasisBps: number;
  aggregateVolume24hUsd: number;
  change24hPct: number;
  feedStatus: "LIVE_MULTI_VENUE" | "DEGRADED_SINGLE_VENUE" | "STALE_OR_OFFLINE";
}

// SCOUT: 6 mandatory fields
export const CandidateSetupSchema = z.object({
  id: z.string().min(4),
  asset: z.string().min(3),
  timestamp: z.string(),
  observedSignal: z.string().min(5),
  originalSource: z.string().min(3),
  whySetupMatters: z.string().min(5),
  signalValidUntil: z.string(),
  signalTtlMinutes: z.number().positive(),
  suggestedDirection: z.enum(["LONG", "SHORT"]),
  metrics: z.object({
    medianPrice: z.number().positive(),
    crossVenueBasisBps: z.number().nonnegative(),
    compositeSpreadBps: z.number().nonnegative(),
    aggregateVolume24hUsd: z.number().nonnegative(),
    change24hPct: z.number(),
    liveVenueCount: z.number().int().nonnegative(),
  }),
  stage: z.literal("SCOUT"),
  fileName: z.string().optional(),
});
export type CandidateSetup = z.infer<typeof CandidateSetupSchema>;

// ANALYST: 6 mandatory fields
export const ResearchMemoSchema = z.object({
  id: z.string().min(4),
  candidateId: z.string().min(4),
  asset: z.string().min(3),
  timestamp: z.string(),
  status: z.enum(["SUPPORTED", "REJECTED"]),
  direction: z.enum(["LONG", "SHORT"]),
  thesis: z.string().min(5),
  supportingEvidence: z.array(z.string()).min(1),
  conflictingEvidence: z.array(z.string()).min(1),
  currentMarketConditions: z.string().min(5),
  invalidationCondition: z.string().min(5),
  validUntil: z.string(),
  sourcesUsed: z.array(z.string()).min(1),
  referenceEntryPrice: z.number().positive(),
  stage: z.literal("ANALYST"),
  fileName: z.string().optional(),
});
export type ResearchMemo = z.infer<typeof ResearchMemoSchema>;

// SKEPTIC: 9 mandatory checks + exact 3-state verdict
export const SkepticCheckItemSchema = z.object({
  passed: z.boolean(),
  detail: z.string().min(3),
  metricValue: z.string().optional(),
});

export const SkepticVerdictSchema = z.enum(["CHALLENGED", "REJECTED", "CLEARED"]);
export type SkepticVerdict = z.infer<typeof SkepticVerdictSchema>;

export const SkepticReviewSchema = z.object({
  id: z.string().min(4),
  candidateId: z.string().min(4),
  researchId: z.string().min(4),
  asset: z.string().min(3),
  timestamp: z.string(),
  verdict: SkepticVerdictSchema,
  summary: z.string().min(5),
  checks: z.object({
    staleData: SkepticCheckItemSchema,
    thinLiquidity: SkepticCheckItemSchema,
    abnormalSpreads: SkepticCheckItemSchema,
    excessiveSlippage: SkepticCheckItemSchema,
    connectedWallets: SkepticCheckItemSchema,
    manipulationRisk: SkepticCheckItemSchema,
    circularEvidence: SkepticCheckItemSchema,
    contradictions: SkepticCheckItemSchema,
    catalystsPricedIn: SkepticCheckItemSchema,
  }),
  estimatedSlippageBps: z.number().nonnegative(),
  stage: z.literal("SKEPTIC"),
});
export type SkepticReview = z.infer<typeof SkepticReviewSchema>;

// RISK: 7 mandatory calculations
export const RiskAssessmentSchema = z.object({
  id: z.string().min(4),
  candidateId: z.string().min(4),
  researchId: z.string().min(4),
  skepticReviewId: z.string().min(4),
  asset: z.string().min(3),
  timestamp: z.string(),
  verdict: z.enum(["APPROVED_FOR_TICKET", "REDUCED_AND_APPROVED", "REJECTED"]),
  rejectionReason: z.string().optional(),
  maxPositionSizeUsd: z.number().nonnegative(),
  maxPositionUnits: z.number().nonnegative(),
  maxAccountLossUsd: z.number().nonnegative(),
  entryCondition: z.string().min(3),
  entryPrice: z.number().positive(),
  stopCondition: z.string().min(3),
  stopPrice: z.number().positive(),
  exitConditions: z.string().min(3),
  takeProfitPrice: z.number().positive(),
  dailyLossExposureUsd: z.number().nonnegative(),
  liquidityAndSlippageLimit: z.string().min(3),
  leverageApplied: z.literal(1),
  stage: z.literal("RISK"),
});
export type RiskAssessment = z.infer<typeof RiskAssessmentSchema>;

export const TicketStatusSchema = z.enum([
  "AWAITING_APPROVAL",
  "APPROVED_BY_OPERATOR",
  "EXECUTED",
  "REJECTED",
  "EXPIRED",
  "RETURNED_TO_RISK",
]);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const TradeTicketSchema = z.object({
  id: z.string().min(4),
  createdAt: z.string(),
  expiresAt: z.string(),
  asset: z.string().min(3),
  direction: z.enum(["LONG", "SHORT"]),
  positionSizeUsd: z.number().positive(),
  positionUnits: z.number().positive(),
  entryCondition: z.string().min(3),
  entryPrice: z.number().positive(),
  stopCondition: z.string().min(3),
  stopPrice: z.number().positive(),
  exitPlan: z.string().min(3),
  takeProfitPrice: z.number().positive(),
  maxLossUsd: z.number().positive(),
  leverage: z.literal(1),
  thesis: z.string().min(5),
  invalidationCondition: z.string().min(5),
  requiredApproval: z.string().min(3),
  approvalStatus: TicketStatusSchema,
  approvedAt: z.string().optional(),
  approvedBy: z.string().optional(),
  pipelineTrace: z.object({
    scoutId: z.string(),
    analystId: z.string(),
    skepticId: z.string(),
    riskId: z.string(),
  }),
  integrityHash: z.string().length(64),
  fileName: z.string().optional(),
});
export type TradeTicket = z.infer<typeof TradeTicketSchema>;

export const PaperPositionSchema = z.object({
  id: z.string().min(4),
  ticketId: z.string().min(4),
  asset: z.string().min(3),
  direction: z.enum(["LONG", "SHORT"]),
  sizeUsd: z.number().positive(),
  units: z.number().positive(),
  entryPrice: z.number().positive(),
  stopPrice: z.number().positive(),
  takeProfitPrice: z.number().positive(),
  maxLossUsd: z.number().positive(),
  openedAt: z.string(),
  closedAt: z.string().optional(),
  exitPrice: z.number().positive().optional(),
  realizedPnlUsd: z.number().optional(),
  status: z.enum(["OPEN", "CLOSED"]),
  executionMode: z.literal("PAPER_DRY_RUN"),
  integrityHash: z.string().length(64),
  fileName: z.string().optional(),
});
export type PaperPosition = z.infer<typeof PaperPositionSchema>;

export const RejectedRecordSchema = z.object({
  id: z.string().min(4),
  candidateId: z.string(),
  asset: z.string(),
  timestamp: z.string(),
  rejectedBy: AgentRoleSchema.or(z.literal("OPERATOR")),
  verdict: z.enum(["REJECTED", "CHALLENGED", "EXPIRED", "RETURNED_TO_RISK"]),
  reason: z.string().min(3),
  observedSignal: z.string(),
  failedChecks: z.array(z.string()),
  fileName: z.string().optional(),
});
export type RejectedRecord = z.infer<typeof RejectedRecordSchema>;

// LOGGER: 10 mandatory fields, append-only
export const AuditRecordSchema = z.object({
  id: z.string().min(4),
  timestamp: z.string(),
  asset: z.string(),
  eventType: z.enum([
    "CANDIDATE_SURFACED",
    "ANALYST_REJECTED",
    "SKEPTIC_CHALLENGED",
    "SKEPTIC_REJECTED",
    "RISK_REJECTED",
    "TICKET_ISSUED",
    "OPERATOR_VETOED",
    "EXECUTED_PAPER_FILL",
    "EXECUTION_RETURNED_TO_RISK",
    "POSITION_CLOSED",
    "DESK_LOCKED",
    "DESK_UNLOCKED",
  ]),
  originalSignal: z.string(),
  evidenceUsed: z.array(z.string()),
  agentDecisions: z.object({
    scout: z.string().optional(),
    analyst: z.string().optional(),
    skeptic: z.string().optional(),
    risk: z.string().optional(),
    executor: z.string().optional(),
    operator: z.string().optional(),
  }),
  riskLimits: z.object({
    maxRiskPerTradeUsd: z.number(),
    dailyLossLimitUsd: z.number(),
    maxTotalExposureUsd: z.number(),
    leverageForbidden: z.boolean(),
    remainingDailyRiskUsd: z.number(),
  }),
  approvalStatus: z.string(),
  executionResult: z.string(),
  finalOutcome: z.string(),
  failedAssumptions: z.array(z.string()),
  whatShouldBlockNextTime: z.string(),
  entryHash: z.string().length(64),
  solanaMemoSignature: z.string().optional(),
  fileName: z.string().optional(),
});
export type AuditRecord = z.infer<typeof AuditRecordSchema>;

export interface DeskLockState {
  status: "ACTIVE" | "LOCKED";
  reason: string;
  updatedAt: string;
  updatedBy: string;
}

export interface DailyReport {
  dateUtc: string;
  generatedAt: string;
  startingEquityUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  dailyPnlUsd: number;
  remainingDailyRiskUsd: number;
  candidatesScanned: number;
  rejectedCount: number;
  challengedCount: number;
  ticketsIssued: number;
  executedTrades: number;
  systemStatus: "ACTIVE" | "LOCKED";
}

export interface DeskDashboard {
  generatedAt: string;
  policy: OperatorPolicy;
  lockState: DeskLockState;
  summary: {
    activeCandidates: number;
    challenged: number;
    rejected: number;
    awaitingApproval: number;
    openPositions: number;
    dailyPnlUsd: number;
    remainingRiskUsd: number;
    remainingExposureUsd: number;
    systemStatus: "ACTIVE" | "LOCKED";
  };
  marketSnapshots: MarketSnapshot[];
  inboxCandidates: CandidateSetup[];
  researchMemos: ResearchMemo[];
  skepticReviews: SkepticReview[];
  tickets: TradeTicket[];
  rejectedRecords: RejectedRecord[];
  positions: PaperPosition[];
  auditLog: AuditRecord[];
  dailyReports: DailyReport[];
}
