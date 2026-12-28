"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlock,
  XOctagon,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { ChiefOfStaffDashboard } from "@/components/ChiefOfStaffDashboard";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";
import { apiUrl } from "@/lib/api-client";
import { formatCryptoUsd, formatSignedUsd, formatUtcTimestamp } from "@/lib/format";
import { DeskDashboard, SkepticReview, TradeTicket } from "@/lib/desk/types";

interface ScanTrace {
  asset: string;
  finalStageOutcome: string;
  candidate: { id: string; observedSignal: string };
  memo: { id: string; status: string; thesis: string };
  skeptic: SkepticReview | null;
  ticket: TradeTicket | null;
}

function DeskPageInner() {
  const { t, openTakeOver } = useAppContext();
  const [dashboard, setDashboard] = useState<DeskDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [focusAsset, setFocusAsset] = useState<string>("ALL");
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);
  const [lastTraces, setLastTraces] = useState<ScanTrace[]>([]);
  const [activeTab, setActiveTab] = useState<
    "tickets" | "positions" | "rejected" | "policy"
  >("tickets");

  const loadDesk = useCallback(async (refresh = false) => {
    try {
      setError(null);
      const res = await fetch(apiUrl(`/api/desk/state${refresh ? "?refresh=1" : ""}`), {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load command desk");
      setDashboard(json.dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sync desk");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDesk(false);
  }, [loadDesk]);

  const handleScan = async () => {
    setScanning(true);
    setActionBanner(null);
    try {
      const res = await fetch(apiUrl("/api/desk/scan"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(focusAsset === "ALL" ? {} : { focusAsset }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Scan failed");
      setDashboard(json.dashboard);
      setLastTraces(json.traces ?? []);
      setActionBanner({
        tone: "ok",
        text: `Live scan finished: ${(json.traces ?? []).length} setup(s) evaluated sequentially.`,
      });
    } catch (err) {
      setActionBanner({
        tone: "err",
        text: err instanceof Error ? err.message : "Live scan failed",
      });
    } finally {
      setScanning(false);
    }
  };

  const handleApproveTicket = async (ticketId: string) => {
    setBusyId(ticketId);
    setActionBanner(null);
    try {
      const res = await fetch(apiUrl(`/api/desk/tickets/${ticketId}/approve`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operatorLabel: "OPERATOR_DESK_UI" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Approval failed");
      setDashboard(json.dashboard);
      setActionBanner({
        tone: json.status === "EXECUTED" ? "ok" : "err",
        text: `${json.status}: ${json.reason}`,
      });
    } catch (err) {
      setActionBanner({
        tone: "err",
        text: err instanceof Error ? err.message : "Ticket approval failed",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleVetoTicket = async (ticketId: string) => {
    setBusyId(ticketId);
    setActionBanner(null);
    try {
      const res = await fetch(apiUrl(`/api/desk/tickets/${ticketId}/reject`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Manual operator veto from Command Desk.",
          operatorLabel: "OPERATOR_DESK_UI",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Veto failed");
      setDashboard(json.dashboard);
      setActionBanner({
        tone: "ok",
        text: `Ticket ${ticketId} vetoed and archived in REJECTED/.`,
      });
    } catch (err) {
      setActionBanner({
        tone: "err",
        text: err instanceof Error ? err.message : "Veto failed",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleClosePosition = async (positionId: string) => {
    setBusyId(positionId);
    setActionBanner(null);
    try {
      const res = await fetch(apiUrl(`/api/desk/positions/${positionId}/close`), {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Close failed");
      setDashboard(json.dashboard);
      const pnl = json.closedPosition?.realizedPnlUsd ?? 0;
      setActionBanner({
        tone: "ok",
        text: `Closed paper position ${positionId} at ${formatCryptoUsd(
          json.closedPosition?.exitPrice ?? 0
        )} (Realized P&L ${formatSignedUsd(pnl)}).`,
      });
    } catch (err) {
      setActionBanner({
        tone: "err",
        text: err instanceof Error ? err.message : "Close position failed",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleLock = async () => {
    if (!dashboard) return;
    const isLocked = dashboard.lockState.status === "LOCKED";
    const action = isLocked ? "UNLOCK" : "LOCK";
    setBusyId("DESK_LOCK");
    try {
      const res = await fetch(apiUrl("/api/desk/lock"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          reason:
            action === "LOCK"
              ? "Operator triggered emergency desk halt from Command Desk."
              : "Operator verified risk telemetry and authorized desk restart.",
          operatorLabel: "OPERATOR_KILL_SWITCH",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Lock toggle failed");
      setDashboard(json.dashboard);
      setActionBanner({
        tone: "ok",
        text: `System status updated to ${json.dashboard.lockState.status}.`,
      });
    } catch (err) {
      setActionBanner({
        tone: "err",
        text: err instanceof Error ? err.message : "Lock toggle failed",
      });
    } finally {
      setBusyId(null);
    }
  };

  const awaitingTickets = (dashboard?.tickets ?? []).filter(
    (tk) => tk.approvalStatus === "AWAITING_APPROVAL"
  );
  const allTickets = dashboard?.tickets ?? [];
  const openPositions = (dashboard?.positions ?? []).filter((p) => p.status === "OPEN");
  const closedPositions = (dashboard?.positions ?? []).filter((p) => p.status === "CLOSED");
  const snapByAsset = new Map((dashboard?.marketSnapshots ?? []).map((s) => [s.asset, s]));

  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      {/* Header + Controls */}
      <div className="flex flex-col gap-4 border-b pb-6 lg:flex-row lg:items-end lg:justify-between" style={{ borderColor: "var(--border-hairline)" }}>
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--action-primary)" }}>
            CHIEF OF STAFF // LIVE OPERATIONS
          </p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{t.deskTitle}</h1>
          <p className="mt-1 max-w-2xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            {t.deskSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select asset for live scan"
            value={focusAsset}
            onChange={(e) => setFocusAsset(e.target.value)}
            className="rounded border px-3 py-2 font-mono text-xs"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
              color: "var(--ink-primary)",
            }}
          >
            <option value="ALL">ALL APPROVED PAIRS (6)</option>
            {(dashboard?.policy.allowedMarketsAndAssets ?? []).map((asset) => (
              <option key={asset} value={asset}>
                {asset}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleScan}
            disabled={scanning}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{scanning ? t.scanningNow : t.runQuickScan}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleLock}
            disabled={busyId === "DESK_LOCK" || !dashboard}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs"
          >
            {dashboard?.lockState.status === "LOCKED" ? (
              <>
                <Unlock className="h-3.5 w-3.5" style={{ color: "var(--data-cleared)" }} />
                <span>Restart Desk</span>
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5" style={{ color: "var(--data-rejected)" }} />
                <span>Emergency Lock</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => openTakeOver("Connect Exchange Account or Live Order Execution")}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs"
          >
            <KeyRound className="h-3.5 w-3.5" style={{ color: "var(--data-challenged)" }} />
            <span>Live Exchange (Take Over)</span>
          </button>
        </div>
      </div>

      {actionBanner && (
        <div
          role="status"
          className="ledger-card mt-4 flex items-center gap-2 px-4 py-3 text-xs font-medium"
          style={{
            borderColor:
              actionBanner.tone === "ok" ? "var(--data-cleared)" : "var(--data-rejected)",
          }}
        >
          {actionBanner.tone === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
          ) : (
            <XOctagon className="h-4 w-4 shrink-0" style={{ color: "var(--data-rejected)" }} />
          )}
          <span>{actionBanner.text}</span>
        </div>
      )}

      {/* Concise 8-Block Dashboard */}
      <div className="mt-6">
        <ChiefOfStaffDashboard
          summary={dashboard?.summary ?? null}
          loading={loading}
          error={error}
          onRetry={() => loadDesk(true)}
        />
      </div>

      {/* Latest Live Scan Pipeline Trace */}
      {lastTraces.length > 0 && (
        <section className="mt-8">
          <h2 className="text-base font-bold">Latest Live Scan Pipeline Trace</h2>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {lastTraces.map((tr) => (
              <div key={tr.candidate.id} className="ledger-card p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold">{tr.asset}</span>
                  <span
                    className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                    style={{
                      backgroundColor: tr.ticket
                        ? "var(--data-cleared-bg)"
                        : "var(--data-rejected-bg)",
                      color: tr.ticket ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {tr.finalStageOutcome}
                  </span>
                </div>
                <p className="mt-2" style={{ color: "var(--ink-secondary)" }}>
                  <strong>SCOUT:</strong> {tr.candidate.observedSignal}
                </p>
                <p className="mt-1" style={{ color: "var(--ink-secondary)" }}>
                  <strong>ANALYST ({tr.memo.status}):</strong> {tr.memo.thesis}
                </p>
                {tr.skeptic && (
                  <p className="mt-1" style={{ color: "var(--ink-secondary)" }}>
                    <strong>SKEPTIC ({tr.skeptic.verdict}):</strong> {tr.skeptic.summary}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Workspace Tabs */}
      <div className="mt-8 flex flex-wrap gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
        {[
          { id: "tickets", label: `Tickets (${awaitingTickets.length} awaiting / ${allTickets.length} total)` },
          { id: "positions", label: `Paper Positions (${openPositions.length} open / ${closedPositions.length} closed)` },
          { id: "rejected", label: `Challenged & Rejected (${dashboard?.rejectedRecords.length ?? 0})` },
          { id: "policy", label: "9 Locked Operator Limits" },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className="rounded px-3 py-1.5 font-mono text-xs font-semibold transition-colors"
              style={{
                backgroundColor: active ? "var(--ink-primary)" : "var(--bg-surface)",
                color: active ? "var(--bg-canvas)" : "var(--ink-secondary)",
                border: "1px solid var(--border-hairline)",
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Trade Tickets */}
      {activeTab === "tickets" && (
        <section className="mt-6 space-y-4">
          {allTickets.length === 0 ? (
            <div className="ledger-card p-8 text-center">
              <Clock className="mx-auto h-6 w-6" style={{ color: "var(--ink-muted)" }} />
              <p className="mt-2 text-sm font-semibold">No trade tickets issued yet</p>
              <p className="mt-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
                Run a Live 6-Agent Scan above. Only setups that survive SCOUT, ANALYST, SKEPTIC (9/9 checks), and RISK appear here.
              </p>
            </div>
          ) : (
            allTickets.map((ticket) => {
              const memo = dashboard?.researchMemos.find(
                (m) => m.id === ticket.pipelineTrace.analystId
              );
              const skeptic = dashboard?.skepticReviews.find(
                (s) => s.id === ticket.pipelineTrace.skepticId
              );
              const isAwaiting = ticket.approvalStatus === "AWAITING_APPROVAL";

              return (
                <div key={ticket.id} className="ledger-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-base font-bold">
                          {ticket.asset} · {ticket.direction} · 1X SPOT
                        </span>
                        <span
                          className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                          style={{
                            backgroundColor: isAwaiting
                              ? "var(--data-challenged-bg)"
                              : ticket.approvalStatus === "EXECUTED"
                              ? "var(--data-cleared-bg)"
                              : "var(--data-rejected-bg)",
                            color: isAwaiting
                              ? "var(--data-challenged)"
                              : ticket.approvalStatus === "EXECUTED"
                              ? "var(--data-cleared)"
                              : "var(--data-rejected)",
                          }}
                        >
                          {ticket.approvalStatus}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        ID: {ticket.id} · Expires: {formatUtcTimestamp(ticket.expiresAt)} · SHA-256:{" "}
                        {ticket.integrityHash.slice(0, 16)}...
                      </p>
                    </div>

                    {isAwaiting && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === ticket.id}
                          onClick={() => handleApproveTicket(ticket.id)}
                          className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve Paper Fill</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === ticket.id}
                          onClick={() => handleVetoTicket(ticket.id)}
                          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs disabled:opacity-50"
                        >
                          <XOctagon className="h-3.5 w-3.5" style={{ color: "var(--data-rejected)" }} />
                          <span>Veto</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 8 Mandatory Pre-Order Fields */}
                  <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
                    <div className="ledger-sunken p-3">
                      <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        SIZE (1X SPOT)
                      </span>
                      <span className="font-bold tabular-nums">
                        ${ticket.positionSizeUsd.toLocaleString("en-US")} ({ticket.positionUnits} units)
                      </span>
                    </div>
                    <div className="ledger-sunken p-3">
                      <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        ENTRY REF
                      </span>
                      <span className="font-bold tabular-nums">
                        {formatCryptoUsd(ticket.entryPrice)}
                      </span>
                    </div>
                    <div className="ledger-sunken p-3">
                      <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        HARD STOP
                      </span>
                      <span className="font-bold tabular-nums" style={{ color: "var(--data-rejected)" }}>
                        {formatCryptoUsd(ticket.stopPrice)} (-${ticket.maxLossUsd})
                      </span>
                    </div>
                    <div className="ledger-sunken p-3">
                      <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        TARGET EXIT (2:1)
                      </span>
                      <span className="font-bold tabular-nums" style={{ color: "var(--data-cleared)" }}>
                        {formatCryptoUsd(ticket.takeProfitPrice)}
                      </span>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    <strong>Thesis:</strong> {ticket.thesis}
                  </p>
                  <p className="mt-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
                    <strong>Invalidation:</strong> {ticket.invalidationCondition}
                  </p>

                  {memo && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 text-xs">
                      <div className="ledger-sunken p-3">
                        <span className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--data-cleared)" }}>
                          Supporting Evidence
                        </span>
                        <ul className="mt-1.5 space-y-1" style={{ color: "var(--ink-secondary)" }}>
                          {memo.supportingEvidence.map((ev) => (
                            <li key={ev}>• {ev}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="ledger-sunken p-3">
                        <span className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--data-challenged)" }}>
                          Conflicting Evidence (Never Hidden)
                        </span>
                        <ul className="mt-1.5 space-y-1" style={{ color: "var(--ink-secondary)" }}>
                          {memo.conflictingEvidence.map((ev) => (
                            <li key={ev}>• {ev}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {skeptic && (
                    <div className="mt-3">
                      <p className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                        SKEPTIC 9-Point Audit ({skeptic.verdict})
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {Object.entries(skeptic.checks).map(([key, check]) => (
                          <span
                            key={key}
                            title={check.detail}
                            className="rounded px-2 py-0.5 font-mono text-[10px]"
                            style={{
                              backgroundColor: check.passed
                                ? "var(--data-cleared-bg)"
                                : "var(--data-rejected-bg)",
                              color: check.passed
                                ? "var(--data-cleared)"
                                : "var(--data-rejected)",
                            }}
                          >
                            {key}: {check.passed ? "PASS" : "FAIL"}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* Tab 2: Paper Positions */}
      {activeTab === "positions" && (
        <section className="mt-6 space-y-3">
          {(dashboard?.positions ?? []).length === 0 ? (
            <div className="ledger-card p-8 text-center">
              <p className="text-sm font-semibold">No paper positions recorded</p>
              <p className="mt-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
                Approve an awaiting ticket to execute a simulated 1x spot fill in PAPER_DRY_RUN mode.
              </p>
            </div>
          ) : (
            (dashboard?.positions ?? []).map((pos) => {
              const liveSnap = snapByAsset.get(pos.asset);
              const markPrice = liveSnap?.medianPrice || pos.entryPrice;
              const unrealized =
                pos.status === "OPEN"
                  ? (pos.direction === "LONG"
                      ? markPrice - pos.entryPrice
                      : pos.entryPrice - markPrice) * pos.units
                  : pos.realizedPnlUsd ?? 0;

              return (
                <div key={pos.id} className="ledger-card flex flex-wrap items-center justify-between gap-4 p-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold">
                        {pos.asset} · {pos.direction}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                        style={{
                          backgroundColor:
                            pos.status === "OPEN"
                              ? "var(--data-cleared-bg)"
                              : "var(--bg-sunken)",
                          color:
                            pos.status === "OPEN" ? "var(--data-cleared)" : "var(--ink-muted)",
                        }}
                      >
                        {pos.status} ({pos.executionMode})
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                      Entry: {formatCryptoUsd(pos.entryPrice)} · Mark/Exit:{" "}
                      {formatCryptoUsd(pos.status === "OPEN" ? markPrice : pos.exitPrice ?? pos.entryPrice)}{" "}
                      · Size: ${pos.sizeUsd.toLocaleString("en-US")} · Max Risk: ${pos.maxLossUsd}
                    </p>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right font-mono tabular-nums">
                      <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {pos.status === "OPEN" ? "UNREALIZED P&L" : "REALIZED P&L"}
                      </span>
                      <span
                        className="text-sm font-bold"
                        style={{
                          color: unrealized >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                        }}
                      >
                        {formatSignedUsd(unrealized)}
                      </span>
                    </div>

                    {pos.status === "OPEN" && (
                      <button
                        type="button"
                        disabled={busyId === pos.id}
                        onClick={() => handleClosePosition(pos.id)}
                        className="btn-secondary px-3 py-1.5 font-mono text-xs disabled:opacity-50"
                      >
                        Close at Live Quote
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}

      {/* Tab 3: Challenged & Rejected */}
      {activeTab === "rejected" && (
        <section className="mt-6 space-y-3">
          {(dashboard?.rejectedRecords ?? []).length === 0 ? (
            <div className="ledger-card p-8 text-center text-xs" style={{ color: "var(--ink-secondary)" }}>
              No challenged or rejected setups recorded yet.
            </div>
          ) : (
            (dashboard?.rejectedRecords ?? []).map((rec) => (
              <div key={rec.id} className="ledger-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle
                      className="h-4 w-4"
                      style={{
                        color:
                          rec.verdict === "CHALLENGED"
                            ? "var(--data-challenged)"
                            : "var(--data-rejected)",
                      }}
                    />
                    <span className="font-mono text-xs font-bold">
                      {rec.asset} · {rec.verdict} by {rec.rejectedBy}
                    </span>
                  </div>
                  <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {formatUtcTimestamp(rec.timestamp)}
                  </span>
                </div>
                <p className="mt-2 text-xs font-medium">{rec.reason}</p>
                <p className="mt-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
                  Signal: {rec.observedSignal}
                </p>
                {rec.failedChecks.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {rec.failedChecks.map((chk) => (
                      <span
                        key={chk}
                        className="rounded px-2 py-0.5 font-mono text-[10px]"
                        style={{
                          backgroundColor: "var(--data-rejected-bg)",
                          color: "var(--data-rejected)",
                        }}
                      >
                        {chk}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Tab 4: 9 Locked Operator Limits */}
      {activeTab === "policy" && dashboard && (
        <section className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { k: "1. Allowed Markets & Assets", v: dashboard.policy.allowedMarketsAndAssets.join(", ") },
            {
              k: "2. Approved Data Sources",
              v: dashboard.policy.approvedDataSources.map((s) => s.name).join(" · "),
            },
            {
              k: "3. Max Risk Per Trade",
              v: `${dashboard.policy.maxRiskPerTradePct}% ($${dashboard.policy.maxRiskPerTradeUsd})`,
            },
            {
              k: "4. Daily Loss Limit",
              v: `${dashboard.policy.dailyLossLimitPct}% ($${dashboard.policy.dailyLossLimitUsd}) -> Auto LOCKED`,
            },
            {
              k: "5. Max Total Exposure",
              v: `${dashboard.policy.maxTotalExposurePct}% ($${dashboard.policy.maxTotalExposureUsd}) · Max ${dashboard.policy.maxConcurrentPositions} open`,
            },
            { k: "6. Leverage Policy", v: "FORBIDDEN (1x Spot Only)" },
            { k: "7. Required Approval Method", v: dashboard.policy.requiredApprovalMethod },
            { k: "8. Trading Hours", v: dashboard.policy.tradingHours },
            {
              k: "9. Immediate Stop Conditions",
              v: `Age > ${dashboard.policy.immediateStopConditions.maxQuoteAgeSeconds}s · < ${dashboard.policy.immediateStopConditions.minLiveVenuesRequired} venues · Spread > ${dashboard.policy.immediateStopConditions.maxSpreadBpsMajor}/${dashboard.policy.immediateStopConditions.maxSpreadBpsAlt} bps · Slip > ${dashboard.policy.immediateStopConditions.maxEstimatedSlippageBps} bps`,
            },
          ].map((item) => (
            <div key={item.k} className="ledger-card p-4">
              <p className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                {item.k}
              </p>
              <p className="mt-2 font-mono text-xs leading-relaxed">{item.v}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}


export default function DeskPage() {
  return (
    <OperatorLoginGate>
      <DeskPageInner />
    </OperatorLoginGate>
  );
}
