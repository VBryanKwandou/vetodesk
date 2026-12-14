"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  ShieldCheck,
  TrendingUp,
  XOctagon,
} from "lucide-react";
import { useAppContext } from "./AppContext";
import { formatSignedUsd } from "@/lib/format";
import { DeskDashboard } from "@/lib/desk/types";

interface ChiefOfStaffDashboardProps {
  summary: DeskDashboard["summary"] | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export function ChiefOfStaffDashboard({
  summary,
  loading,
  error,
  onRetry,
}: ChiefOfStaffDashboardProps) {
  const { t } = useAppContext();

  if (error) {
    return (
      <div
        className="ledger-card p-6"
        role="alert"
        style={{ borderColor: "var(--data-rejected)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <XOctagon className="h-5 w-5" style={{ color: "var(--data-rejected)" }} />
            <div>
              <p className="text-sm font-semibold">Desk telemetry unavailable</p>
              <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                {error}
              </p>
            </div>
          </div>
          {onRetry && (
            <button type="button" onClick={onRetry} className="btn-secondary px-3 py-1.5 text-xs">
              Retry Sync
            </button>
          )}
        </div>
      </div>
    );
  }

  if (loading || !summary) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div
            key={idx}
            className="ledger-card h-24 animate-pulse p-4"
            style={{ backgroundColor: "var(--bg-sunken)" }}
          />
        ))}
      </div>
    );
  }

  const isLocked = summary.systemStatus === "LOCKED";
  const pnlPositive = summary.dailyPnlUsd >= 0;

  const cards = [
    {
      label: t.metricLabels.activeCandidates,
      value: String(summary.activeCandidates),
      sub: "INBOX pending TTL",
      icon: Activity,
      tone: "var(--data-telemetry)",
      bg: "var(--data-telemetry-bg)",
    },
    {
      label: t.metricLabels.challenged,
      value: String(summary.challenged),
      sub: "SKEPTIC held for proof",
      icon: AlertTriangle,
      tone: "var(--data-challenged)",
      bg: "var(--data-challenged-bg)",
    },
    {
      label: t.metricLabels.rejected,
      value: String(summary.rejected),
      sub: "Declined or expired",
      icon: XOctagon,
      tone: "var(--data-rejected)",
      bg: "var(--data-rejected-bg)",
    },
    {
      label: t.metricLabels.awaitingApproval,
      value: String(summary.awaitingApproval),
      sub: "Operator sign-off queue",
      icon: Clock,
      tone: "var(--action-primary)",
      bg: "var(--bg-sunken)",
    },
    {
      label: t.metricLabels.openPositions,
      value: String(summary.openPositions),
      sub: "1x Paper Spot (max 3)",
      icon: TrendingUp,
      tone: "var(--data-cleared)",
      bg: "var(--data-cleared-bg)",
    },
    {
      label: t.metricLabels.dailyPnl,
      value: formatSignedUsd(summary.dailyPnlUsd),
      sub: "Realized + live MTM",
      icon: CheckCircle2,
      tone: pnlPositive ? "var(--data-cleared)" : "var(--data-rejected)",
      bg: pnlPositive ? "var(--data-cleared-bg)" : "var(--data-rejected-bg)",
    },
    {
      label: t.metricLabels.remainingRisk,
      value: `$${summary.remainingRiskUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      sub: `Exposure left: $${summary.remainingExposureUsd.toLocaleString("en-US")}`,
      icon: ShieldCheck,
      tone: "var(--data-telemetry)",
      bg: "var(--data-telemetry-bg)",
    },
    {
      label: t.metricLabels.systemStatus,
      value: summary.systemStatus,
      sub: isLocked ? "Operator restart required" : "6-gate guard active",
      icon: isLocked ? Lock : ShieldCheck,
      tone: isLocked ? "var(--data-rejected)" : "var(--data-cleared)",
      bg: isLocked ? "var(--data-rejected-bg)" : "var(--data-cleared-bg)",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div key={card.label} className="ledger-card flex flex-col justify-between p-4">
            <div className="flex items-start justify-between gap-2">
              <span
                className="font-mono text-[10px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                {card.label}
              </span>
              <span
                className="inline-flex h-6 w-6 items-center justify-center rounded"
                style={{ backgroundColor: card.bg, color: card.tone }}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-3">
              <p
                className="font-mono text-2xl font-bold tabular-nums tracking-tight"
                style={{
                  color:
                    card.label === t.metricLabels.systemStatus ||
                    card.label === t.metricLabels.dailyPnl
                      ? card.tone
                      : "var(--ink-primary)",
                }}
              >
                {card.value}
              </p>
              <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                {card.sub}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

