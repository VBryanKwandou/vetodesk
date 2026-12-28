"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Eye,
  FileText,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { ChiefOfStaffDashboard } from "@/components/ChiefOfStaffDashboard";
import { ExchangeApiHub } from "@/components/ExchangeApiHub";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";
import { RealtimeBotScreener } from "@/components/RealtimeBotScreener";
import { SixGateConduitWrapper } from "@/components/SixGateConduitWrapper";
import { apiUrl } from "@/lib/api-client";
import { formatCompactUsd, formatCryptoUsd, formatUtcTimestamp } from "@/lib/format";
import { AgentRole, DeskDashboard } from "@/lib/desk/types";

interface AgentSpec {
  role: AgentRole;
  order: string;
  folder: string;
  mandate: string;
  permitted: string[];
  forbidden: string[];
  icon: React.ComponentType<{ className?: string }>;
}

const AGENT_SPECS: AgentSpec[] = [
  {
    role: "SCOUT",
    order: "01",
    folder: "GROK_TRADING_DESK/INBOX",
    mandate:
      "Continuously monitors approved spot pairs for cross-venue dislocations, 24h momentum shifts, and spread anomalies.",
    permitted: [
      "Record Asset, Timestamp, Observed Signal, Original Source, Why It Matters, Valid TTL",
      "Write candidate JSON into INBOX/",
    ],
    forbidden: [
      "Analyze thesis or fabricate targets",
      "Approve, size, or execute any trade",
    ],
    icon: Eye,
  },
  {
    role: "ANALYST",
    order: "02",
    folder: "GROK_TRADING_DESK/RESEARCH",
    mandate:
      "Investigates every INBOX setup against multi-venue live pricing and volume depth without hiding counter-evidence.",
    permitted: [
      "Return Thesis, Supporting Evidence, Conflicting Evidence, Conditions, Invalidation, TTL",
      "Return REJECTED immediately if < 2 venues respond",
    ],
    forbidden: [
      "Hide conflicting evidence",
      "Invent missing data or skip to execution",
    ],
    icon: Search,
  },
  {
    role: "SKEPTIC",
    order: "03",
    folder: "GROK_TRADING_DESK/REJECTED",
    mandate:
      "Assumes every setup is flawed until all 9 adversarial checks survive live microstructure verification.",
    permitted: [
      "Audit stale data, liquidity, spreads, slippage, concentration, wash risk, echo feeds, contradictions, priced-in moves",
      "Emit CHALLENGED, REJECTED, or CLEARED",
    ],
    forbidden: [
      "Approve a trade or calculate position size",
      "Skip directly to EXECUTOR",
    ],
    icon: ShieldAlert,
  },
  {
    role: "RISK",
    order: "04",
    folder: "GROK_TRADING_DESK/TICKETS",
    mandate:
      "Sizes only CLEARED setups under strict operator ceilings: 0.50% risk per trade, 1x spot only, $1,500 daily loss lock.",
    permitted: [
      "Compute size, max loss, entry, stop, exit, daily exposure, slippage cap",
      "Reduce size, reject, or lock entire desk at daily loss limit",
    ],
    forbidden: [
      "Increase position size above operator limits",
      "Approve leverage > 1x",
    ],
    icon: Scale,
  },
  {
    role: "EXECUTOR",
    order: "05",
    folder: "GROK_TRADING_DESK/POSITIONS",
    mandate:
      "Verifies all 8 mandatory ticket fields, pipeline trace, TTL, and SHA-256 checksum before recording a single paper fill.",
    permitted: [
      "Verify asset, direction, size, entry, stop, exit plan, max loss, operator approval",
      "Return compromised or drifted tickets back to RISK",
    ],
    forbidden: [
      "Modify ticket asset, direction, size, stop, or exit",
      "Retry failed orders indefinitely or connect live wallets",
    ],
    icon: Terminal,
  },
  {
    role: "LOGGER",
    order: "06",
    folder: "GROK_TRADING_DESK/AUDIT_LOG",
    mandate:
      "Maintains an append-only 10-field decision history and end-of-day summaries; losing trades can never be altered or hidden.",
    permitted: [
      "Append timestamp, signal, evidence, decisions, limits, approval, execution, outcome, failed assumptions, next blocker",
      "Write DAILY_REPORTS/ summaries",
    ],
    forbidden: [
      "Delete, hide, or overwrite any historical record",
      "Store passwords, API keys, seeds, or OTP codes",
    ],
    icon: FileText,
  },
];

function UnifiedDashboardContent() {
  const { t, user, neonHealth, openWalkthrough } = useAppContext();
  const [hubTab, setHubTab] = useState<"SCREENER" | "EXCHANGES" | "CLEARINGHOUSE">("SCREENER");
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
    if (hubTab === "CLEARINGHOUSE") {
      loadState(false);
    }
  }, [hubTab, loadState]);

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

  const activeSpec = AGENT_SPECS.find((s) => s.role === selectedGate) ?? AGENT_SPECS[2];

  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 pb-10 sm:px-6">
      {/* Unified Operator Command Header */}
      <div
        className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b pb-4"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div>
          <p
            className="font-mono text-[10px] font-bold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            OPERATOR: {user?.username} {"//"} NEON DB:{" "}
            {neonHealth.neonConnected ? `CONNECTED (${neonHealth.dbName})` : "SYNCING"} {"//"} VERCEL CPU: 0.000s {"//"} CF &lt;= 5%
          </p>
          <h1 className="mt-1 font-display text-xl font-bold sm:text-2xl">
            VetoDesk Unified Bot Screener, Exchange Hub &amp; Clearinghouse
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "SCREENER" as const, label: "Live Screener (525 Bots)", icon: BarChart3 },
            { id: "EXCHANGES" as const, label: "Exchange API Hub (26 Venues)", icon: KeyRound },
            { id: "CLEARINGHOUSE" as const, label: "6-Agent Clearinghouse", icon: Layers },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = hubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHubTab(tab.id)}
                className="inline-flex items-center gap-1.5 rounded px-3.5 py-2 font-mono text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: active ? "var(--action-primary)" : "var(--bg-surface)",
                  color: active ? "var(--on-action-primary)" : "var(--ink-secondary)",
                  border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-hairline)",
                }}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1 (Default): Real-Time 525-Bot Screener */}
      {hubTab === "SCREENER" && <RealtimeBotScreener />}

      {/* Tab 2: ApolloBot-Grade Exchange API Hub */}
      {hubTab === "EXCHANGES" && <ExchangeApiHub />}

      {/* Tab 3: 6-Agent Clearinghouse & Desk Overview */}
      {hubTab === "CLEARINGHOUSE" && (
        <div>
          <section className="grid items-start gap-8 lg:grid-cols-12">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="lg:col-span-6"
            >
              <p
                className="font-mono text-[11px] font-semibold uppercase tracking-widest"
                style={{ color: "var(--action-primary)" }}
              >
                {t.heroEyebrow}
              </p>
              <h2 className="mt-3 text-3xl font-bold leading-[1.08] sm:text-4xl">
                {t.heroTitle}
              </h2>
              <p
                className="mt-4 max-w-prose text-sm leading-relaxed"
                style={{ color: "var(--ink-secondary)" }}
              >
                {t.heroSubtitle}
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link href="/desk" className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm">
                  <span>{t.heroPrimaryCta}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={openWalkthrough}
                  className="btn-secondary inline-flex items-center gap-2 px-4 py-2.5 text-sm"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>{t.heroSecondaryCta}</span>
                </button>
                <button
                  type="button"
                  onClick={handleQuickScan}
                  disabled={scanning}
                  className="btn-secondary inline-flex items-center gap-2 px-4 py-2.5 text-sm disabled:opacity-60"
                >
                  <RefreshCw className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{scanning ? t.scanningNow : t.runQuickScan}</span>
                </button>
              </div>

              {scanMessage && (
                <div
                  className="ledger-sunken mt-4 flex items-center gap-2 px-3.5 py-2.5 text-xs"
                  role="status"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
                  <span>{scanMessage}</span>
                </div>
              )}

              <div
                className="mt-6 grid grid-cols-3 gap-3 border-t pt-4 font-mono text-xs"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div>
                  <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Max Risk / Trade
                  </span>
                  <span className="font-bold tabular-nums">0.50% ($500)</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Daily Loss Lock
                  </span>
                  <span className="font-bold tabular-nums">1.50% ($1,500)</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Leverage Rule
                  </span>
                  <span className="font-bold">1x Spot Only</span>
                </div>
              </div>
            </motion.div>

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
          </section>

          <section className="mt-12">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">{t.telemetryHeading}</h2>
                <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
                  {t.telemetrySub}
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadState(true)}
                className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Refresh Live Feeds</span>
              </button>
            </div>

            <div className="ledger-card mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr
                    className="border-b font-mono text-[10px] uppercase tracking-wider"
                    style={{
                      borderColor: "var(--border-hairline)",
                      color: "var(--ink-muted)",
                      backgroundColor: "var(--bg-sunken)",
                    }}
                  >
                    <th className="px-4 py-2.5">Asset</th>
                    <th className="px-4 py-2.5 text-right">Median Spot</th>
                    <th className="px-4 py-2.5 text-right">24h Change</th>
                    <th className="px-4 py-2.5 text-right">Spread</th>
                    <th className="px-4 py-2.5 text-right">Cross-Venue Basis</th>
                    <th className="px-4 py-2.5 text-right">24h Volume</th>
                    <th className="px-4 py-2.5">Venues</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                  {loading && !dashboard ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center" style={{ color: "var(--ink-muted)" }}>
                        Loading live multi-venue quotes...
                      </td>
                    </tr>
                  ) : (
                    (dashboard?.marketSnapshots ?? []).map((snap) => {
                      const up = snap.change24hPct >= 0;
                      return (
                        <tr key={snap.asset} className="hover:bg-[var(--bg-sunken)]">
                          <td className="px-4 py-3 font-bold">{snap.asset}</td>
                          <td className="px-4 py-3 text-right font-semibold">
                            {formatCryptoUsd(snap.medianPrice)}
                          </td>
                          <td
                            className="px-4 py-3 text-right font-semibold"
                            style={{ color: up ? "var(--data-cleared)" : "var(--data-rejected)" }}
                          >
                            {up ? "+" : ""}
                            {snap.change24hPct.toFixed(2)}%
                          </td>
                          <td className="px-4 py-3 text-right">{snap.compositeSpreadBps.toFixed(2)} bps</td>
                          <td className="px-4 py-3 text-right">{snap.crossVenueBasisBps.toFixed(2)} bps</td>
                          <td className="px-4 py-3 text-right">
                            {formatCompactUsd(snap.aggregateVolume24hUsd)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className="inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor:
                                  snap.liveVenueCount >= 2
                                    ? "var(--data-cleared-bg)"
                                    : "var(--data-challenged-bg)",
                                color:
                                  snap.liveVenueCount >= 2
                                    ? "var(--data-cleared)"
                                    : "var(--data-challenged)",
                              }}
                            >
                              {snap.liveVenueCount} LIVE ({snap.venues.map((v) => v.venue).join(", ")})
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="mt-12">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">{t.dashboardHeading}</h2>
                <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
                  {t.dashboardSub}
                </p>
              </div>
              {dashboard && (
                <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  Synced: {formatUtcTimestamp(dashboard.generatedAt)}
                </span>
              )}
            </div>
            <div className="mt-4">
              <ChiefOfStaffDashboard
                summary={dashboard?.summary ?? null}
                loading={loading}
                error={error}
                onRetry={() => loadState(true)}
              />
            </div>
          </section>

          <section className="mt-12">
            <div>
              <h2 className="text-xl font-bold">{t.separationHeading}</h2>
              <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
                {t.separationSub}
              </p>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-12">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:col-span-5 lg:grid-cols-2">
                {AGENT_SPECS.map((spec) => {
                  const Icon = spec.icon;
                  const selected = spec.role === selectedGate;
                  return (
                    <button
                      key={spec.role}
                      type="button"
                      onClick={() => setSelectedGate(spec.role)}
                      className="ledger-card flex flex-col items-start gap-2 p-3.5 text-left transition-colors"
                      style={{
                        borderColor: selected ? "var(--action-primary)" : "var(--border-hairline)",
                        backgroundColor: selected ? "var(--bg-sunken)" : "var(--bg-surface)",
                      }}
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="font-mono text-[10px] font-bold" style={{ color: "var(--ink-muted)" }}>
                          STAGE {spec.order}
                        </span>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <span className="font-display text-sm font-bold">{spec.role}</span>
                    </button>
                  );
                })}
              </div>

              <div className="ledger-card p-6 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-wider" style={{ color: "var(--action-primary)" }}>
                      GATE {activeSpec.order} · ISOLATED AUTHORITY
                    </span>
                    <h3 className="text-lg font-bold">{activeSpec.role} Agent Contract</h3>
                  </div>
                  <span className="ledger-sunken px-2.5 py-1 font-mono text-[11px]">
                    {activeSpec.folder}
                  </span>
                </div>

                <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                  {activeSpec.mandate}
                </p>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div className="ledger-sunken p-3.5">
                    <p className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--data-cleared)" }}>
                      Permitted Actions
                    </p>
                    <ul className="mt-2 space-y-1.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
                      {activeSpec.permitted.map((item) => (
                        <li key={item}>- {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="ledger-sunken p-3.5">
                    <p className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--data-rejected)" }}>
                      Strictly Forbidden
                    </p>
                    <ul className="mt-2 space-y-1.5 text-xs" style={{ color: "var(--ink-secondary)" }}>
                      {activeSpec.forbidden.map((item) => (
                        <li key={item}>- {item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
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
