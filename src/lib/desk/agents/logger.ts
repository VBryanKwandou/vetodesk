import crypto from "node:crypto";
import { assertAgentCapability, computeSha256 } from "../guards";
import { writeTimestampedJson } from "../storage";
import { AuditRecord, DailyReport, OperatorPolicy } from "../types";

export interface AppendAuditInput {
  asset: string;
  eventType: AuditRecord["eventType"];
  originalSignal: string;
  evidenceUsed: string[];
  agentDecisions: AuditRecord["agentDecisions"];
  policy: OperatorPolicy;
  remainingDailyRiskUsd: number;
  approvalStatus: string;
  executionResult: string;
  finalOutcome: string;
  failedAssumptions: string[];
  whatShouldBlockNextTime: string;
  solanaMemoSignature?: string;
}

export function runLoggerAgent(input: AppendAuditInput): AuditRecord {
  assertAgentCapability("LOGGER", "APPEND_AUDIT_LOG");

  const nowIso = new Date().toISOString();
  const id = `aud_${input.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`;

  const coreRecord = {
    id,
    timestamp: nowIso,
    asset: input.asset,
    eventType: input.eventType,
    originalSignal: input.originalSignal,
    evidenceUsed: input.evidenceUsed.length > 0 ? input.evidenceUsed : ["N/A"],
    agentDecisions: input.agentDecisions,
    riskLimits: {
      maxRiskPerTradeUsd: input.policy.maxRiskPerTradeUsd,
      dailyLossLimitUsd: input.policy.dailyLossLimitUsd,
      maxTotalExposureUsd: input.policy.maxTotalExposureUsd,
      leverageForbidden: input.policy.leverageForbidden,
      remainingDailyRiskUsd: Number(input.remainingDailyRiskUsd.toFixed(2)),
    },
    approvalStatus: input.approvalStatus,
    executionResult: input.executionResult,
    finalOutcome: input.finalOutcome,
    failedAssumptions: input.failedAssumptions,
    whatShouldBlockNextTime: input.whatShouldBlockNextTime,
    solanaMemoSignature: input.solanaMemoSignature,
  };

  const entryHash = computeSha256(coreRecord);
  const record: AuditRecord = {
    ...coreRecord,
    entryHash,
  };

  const fileName = writeTimestampedJson("AUDIT_LOG", record.id, record);
  return { ...record, fileName };
}

export function writeDailyReportSnapshot(report: DailyReport): string {
  assertAgentCapability("LOGGER", "APPEND_AUDIT_LOG");
  return writeTimestampedJson("DAILY_REPORTS", `report_${report.dateUtc}`, report);
}
