"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  CheckCircle2,
  FileText,
  Home,
  Play,
  RefreshCw,
  User,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { ApolloHomeOverview, type WorkspaceTabId } from "@/components/ApolloHomeOverview";
import { ChiefOfStaffDashboard } from "@/components/ChiefOfStaffDashboard";
import { ExchangeApiHub } from "@/components/ExchangeApiHub";
import { NeonAuditFeed } from "@/components/NeonAuditFeed";
import { OperatorAccountPanel } from "@/components/OperatorAccountPanel";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";
import { RealtimeBotScreener } from "@/components/RealtimeBotScreener";
import { SixGateConduitWrapper } from "@/components/SixGateConduitWrapper";
import { apiUrl } from "@/lib/api-client";
import { formatCompactUsd, formatCryptoUsd } from "@/lib/format";
import { AgentRole, DeskDashboard } from "@/lib/desk/types";

const WORKSPACE_TABS: Array<{
  id: WorkspaceTabId;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "HOME", label: "Home", mobileLabel: "Home", icon: Home },
  { id: "MARKET", label: "Market (525 Bots)", mobileLabel: "Market", icon: BarChart3 },
  { id: "API_BOTS", label: "Bots & API (26 Venues)", mobileLabel: "Bots", icon: Bot },
  { id: "ALERTS", label: "Logs & 6-Agent Desk", mobileLabel: "Logs", icon: FileText },
  { id: "ACCOUNT", label: "Account", mobileLabel: "Mine", icon: User },
];

function UnifiedDashboardContent() {
  const { t, user, neonHealth, openWalkthrough } = useAppContext();
  const [activeTab, setActiveTab] = useState<WorkspaceTabId>("HOME");
  const [dashboard, setDashboard] = useState<DeskDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [selectedGate, setSelectedGate] = useState<AgentRole>("SKEPTIC");

  const loadState = useCallback(async (refresh = false) => {
    try {
      setError(null);
      const res = await fetch(apiUrl(`/api/desk/state${refresh ? "?refresh=1" : ""}`), {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to fetch desk state");
      setDashboard(json.dashboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "ALERTS") {
      loadState(false);
    }
  }, [activeTab, loadState]);

  const handleQuickScan = async () => {
    setScanning(true);
    setScanMessage(null);
    try {
      const res = await fetch(apiUrl("/api/desk/scan"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Scan failed");
      setDashboard(json.dashboard);
      const tracesCount = Array.isArray(json.traces) ? json.traces.length : 0;
      setScanMessage(
        `Live 6-agent scan completed: ${tracesCount} setup(s) processed through SCOUT -> LOGGER.`
      );
    } catch (err) {
      setScanMessage(err instanceof Error ? err.message : "Scan failed");
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 pt-5 pb-24 md:pb-12 sm:px-6">
      {/* Desktop ApolloBot 5-Tab Workspace Strip */}
      <div
        className="mb-6 hidden flex-wrap items-center justify-between gap-4 border-b pb-3.5 md:flex"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {WORKSPACE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className="inline-flex items-center gap-2 rounded-md px-3.5 py-2 font-mono text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: isActive ? "var(--action-primary)" : "var(--bg-surface)",
                  color: isActive ? "var(--on-action-primary)" : "var(--ink-secondary)",
                  border: isActive
                    ? "1px solid var(--action-primary)"
                    : "1px solid var(--border-hairline)",
                }}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
          {user?.username} {"|"} Neon:{" "}
          {neonHealth.neonConnected ? `LIVE (${neonHealth.latencyMs ?? "-"}ms)` : "SYNC"} {"|"}{" "}
          Vercel 0.000s {"|"} CF &lt;= 5%
        </span>
      </div>

      {/* Tab 1: Home (ApolloBot-Parity Command Overview) */}
      {activeTab === "HOME" && <ApolloHomeOverview onSelectTab={setActiveTab} />}

      {/* Tab 2: Market (Real-Time 525-Bot Screener + Full Charts + Drawdown) */}
      {activeTab === "MARKET" && <RealtimeBotScreener />}

      {/* Tab 3: Bots & API (ApolloBot-Parity 26-Exchange Hub + Neon Bot Deployments) */}
      {activeTab === "API_BOTS" && <ExchangeApiHub />}

      {/* Tab 4: Logs & 6-Agent Clearinghouse */}
      {activeTab === "ALERTS" && (
        <div className="space-y-10">
          <NeonAuditFeed />

          <section className="border-t pt-8" style={{ borderColor: "var(--border-hairline)" }}>
            <div className="grid items-start gap-6 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <p
                  className="font-mono text-[10px] font-bold uppercase tracking-widest"
                  style={{ color: "var(--action-primary)" }}
                >
                  {t.heroEyebrow}
                </p>
                <h2 className="mt-2 font-display text-2xl font-bold leading-tight">
                  6-Agent Clearinghouse Pipeline
                </h2>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                  {t.heroSubtitle}
                </p>

                <div className="mt-5 flex flex-wrap items-center gap-2.5">
                  <Link href="/desk" className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold">
                    <span>{t.heroPrimaryCta}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={handleQuickScan}
                    disabled={scanning}
                    className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} aria-hidden="true" />
                    <span>{scanning ? t.scanningNow : t.runQuickScan}</span>
                  </button>
                  <button
                    type="button"
                    onClick={openWalkthrough}
                    className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tour</span>
                  </button>
                </div>

                {scanMessage && (
                  <div className="ledger-sunken mt-4 flex items-center gap-2 px-3.5 py-2.5 text-xs" role="status">
                    <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
                    <span>{scanMessage}</span>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6">
                <SixGateConduitWrapper
                  activeGate={selectedGate}
                  onSelectGate={setSelectedGate}
                  summary={
                    dashboard
                      ? {
                          rejected: dashboard.summary.rejected,
                          challenged: dashboard.summary.challenged,
                          awaitingApproval: dashboard.summary.awaitingApproval,
                          openPositions: dashboard.summary.openPositions,
                        }
                      : undefined
                  }
                />
              </div>
            </div>

            <div className="mt-8">
              <ChiefOfStaffDashboard
                summary={dashboard?.summary ?? null}
                loading={loading}
                error={error}
                onRetry={() => loadState(true)}
              />
            </div>

            {(dashboard?.marketSnapshots ?? []).length > 0 && (
              <div className="ledger-card mt-6 overflow-x-auto">
                <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: "var(--border-hairline)" }}>
                  <span className="font-display text-sm font-bold">{t.telemetryHeading}</span>
                  <button
                    type="button"
                    onClick={() => loadState(true)}
                    className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[10px]"
                  >
                    <Activity className="h-3 w-3" />
                    <span>Refresh</span>
                  </button>
                </div>
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead>
                    <tr
                      className="border-b font-mono text-[10px] uppercase"
                      style={{
                        borderColor: "var(--border-hairline)",
                        color: "var(--ink-muted)",
                        backgroundColor: "var(--bg-sunken)",
                      }}
                    >
                      <th className="px-4 py-2">Asset</th>
                      <th className="px-4 py-2 text-right">Median Spot</th>
                      <th className="px-4 py-2 text-right">24h</th>
                      <th className="px-4 py-2 text-right">Spread</th>
                      <th className="px-4 py-2 text-right">24h Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                    {(dashboard?.marketSnapshots ?? []).map((snap) => (
                      <tr key={snap.asset}>
                        <td className="px-4 py-2.5 font-bold">{snap.asset}</td>
                        <td className="px-4 py-2.5 text-right">{formatCryptoUsd(snap.medianPrice)}</td>
                        <td
                          className="px-4 py-2.5 text-right font-semibold"
                          style={{
                            color: snap.change24hPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                          }}
                        >
                          {snap.change24hPct >= 0 ? "+" : ""}
                          {snap.change24hPct.toFixed(2)}%
                        </td>
                        <td className="px-4 py-2.5 text-right">{snap.compositeSpreadBps.toFixed(2)} bps</td>
                        <td className="px-4 py-2.5 text-right">{formatCompactUsd(snap.aggregateVolume24hUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 5: Account (ApolloBot Mine tab) */}
      {activeTab === "ACCOUNT" && (
        <OperatorAccountPanel onJumpToExchanges={() => setActiveTab("API_BOTS")} />
      )}

      {/* Fixed Mobile Bottom 5-Tab Bar (Exact ApolloBot Mobile Navigation Pattern) */}
      <nav
        aria-label="Mobile workspace tabs"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t backdrop-blur-md md:hidden"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 95%, transparent)",
          borderColor: "var(--border-hairline)",
        }}
      >
        {WORKSPACE_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors"
              style={{
                color: isActive ? "var(--action-primary)" : "var(--ink-muted)",
              }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{tab.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function OverviewPage() {
  return (
    <OperatorLoginGate>
      <UnifiedDashboardContent />
    </OperatorLoginGate>
  );
}
