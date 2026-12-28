"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  RefreshCw,
  Server,
  ShieldCheck,
  TrendingUp,
  XOctagon,
} from "lucide-react";
import { apiUrl } from "@/lib/api-client";
import { formatCryptoUsd } from "@/lib/format";
import { MultiRpcHealthReport } from "@/lib/rpc/multi-rpc";
import { DevnetAnchorReceipt } from "@/lib/solana/devnet-proof";
import type { OptimizationReport } from "@/lib/strategy/engine";
import {
  FAMILY_LABELS,
  STRATEGY_FAMILIES,
  type Aperture500Report,
  type Bot10YReport,
  type StrategyFamily,
  type VenueTrialReport,
} from "@/lib/strategy/types";
import type { StrategyAsset } from "@/lib/strategy/ohlcv";
import { Aperture500Section } from "@/components/Aperture500Section";
import { VenueTrialSection } from "@/components/VenueTrialSection";
import { Bot10YSection } from "@/components/Bot10YSection";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";

function EquityChart({
  points,
}: {
  points: OptimizationReport["winner"]["equityCurve"];
}) {
  if (!points || points.length < 2) return null;
  const width = 760;
  const height = 220;
  const pad = 24;

  const vals = points.flatMap((p) => [p.strategySol, p.buyHoldSol]);
  const minVal = Math.min(...vals) * 0.985;
  const maxVal = Math.max(...vals) * 1.015;
  const range = Math.max(1e-3, maxVal - minVal);

  const toX = (idx: number) =>
    pad + (idx / Math.max(1, points.length - 1)) * (width - pad * 2);
  const toY = (val: number) =>
    height - pad - ((val - minVal) / range) * (height - pad * 2);

  const strategyPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.strategySol).toFixed(1)}`)
    .join(" ");
  const holdPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.buyHoldSol).toFixed(1)}`)
    .join(" ");

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-56 w-full min-w-[520px]"
        role="img"
        aria-label="1000 SOL equity curve comparing winning strategy versus buy and hold"
      >
        {/* Horizontal gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = pad + t * (height - pad * 2);
          const v = maxVal - t * range;
          return (
            <g key={t}>
              <line
                x1={pad}
                y1={y}
                x2={width - pad}
                y2={y}
                stroke="currentColor"
                strokeOpacity="0.12"
                strokeDasharray="3 4"
              />
              <text
                x={pad + 2}
                y={y - 4}
                fontSize="10"
                fill="currentColor"
                fillOpacity="0.55"
                fontFamily="monospace"
              >
                {v.toFixed(0)} SOL
              </text>
            </g>
          );
        })}

        {/* Buy & Hold Baseline */}
        <path
          d={holdPath}
          fill="none"
          stroke="var(--ink-muted)"
          strokeWidth="1.75"
          strokeDasharray="5 4"
        />

        {/* Winner Strategy Curve */}
        <path
          d={strategyPath}
          fill="none"
          stroke="var(--data-cleared)"
          strokeWidth="2.5"
        />
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-4 font-mono text-[11px]">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-0.5 w-4"
            style={{ backgroundColor: "var(--data-cleared)" }}
          />
          <span>Winning Strategy (SOL-eq)</span>
        </span>
        <span className="inline-flex items-center gap-1.5" style={{ color: "var(--ink-muted)" }}>
          <span
            className="inline-block h-0.5 w-4 border-t border-dashed"
            style={{ borderColor: "var(--ink-muted)" }}
          />
          <span>Buy &amp; Hold Baseline</span>
        </span>
      </div>
    </div>
  );
}

function StrategiesPageInner() {
  const [asset, setAsset] = useState<StrategyAsset>("SOL-USD");
  const [capitalSol, setCapitalSol] = useState<number>(1000);
  const [rpcReport, setRpcReport] = useState<MultiRpcHealthReport | null>(null);
  const [optReport, setOptReport] = useState<OptimizationReport | null>(null);
  const [edgeMeta, setEdgeMeta] = useState<{ runtime: string; colo: string; vercelCpu: number } | null>(null);
  const [devnetProof, setDevnetProof] = useState<DevnetAnchorReceipt | null>(null);
  const [familyFilter, setFamilyFilter] = useState<StrategyFamily | "ALL">("ALL");
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [apertureReport, setApertureReport] = useState<Aperture500Report | null>(null);
  const [apertureLoading, setApertureLoading] = useState(true);
  const [apertureError, setApertureError] = useState<string | null>(null);
  const [venueTrial, setVenueTrial] = useState<VenueTrialReport | null>(null);
  const [venueLoading, setVenueLoading] = useState(true);
  const [bot10y, setBot10y] = useState<Bot10YReport | null>(null);
  const [bot10yLoading, setBot10yLoading] = useState(true);

  const loadData = useCallback(
    async (targetAsset: StrategyAsset, cap: number) => {
      setRunning(true);
      setStatusBanner(null);
      try {
        const [rpcRes, optRes] = await Promise.all([
          fetch(apiUrl("/api/rpc/health"), { cache: "no-store" }),
          fetch(
            apiUrl(`/api/strategy/optimize?asset=${encodeURIComponent(targetAsset)}&capitalSol=${cap}`),
            { cache: "no-store" }
          ),
        ]);
        const rpcJson = await rpcRes.json();
        const optJson = await optRes.json();
        if (rpcRes.ok) setRpcReport(rpcJson);
        if (optRes.ok) {
          setOptReport(optJson.report);
          setDevnetProof(optJson.devnetProof ?? null);
          setEdgeMeta({
            runtime: optJson.executionRuntime || "cloudflare-workers",
            colo: optJson.cfColo || "EDGE",
            vercelCpu: optJson.vercelCpuSeconds ?? 0,
          });
        } else {
          setStatusBanner(optJson.error || "Failed to run strategy sweep.");
        }
      } catch (err) {
        setStatusBanner(err instanceof Error ? err.message : "Network error during sweep.");
      } finally {
        setRunning(false);
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    loadData("SOL-USD", 1000);
  }, [loadData]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(apiUrl("/api/strategy/aperture-500"), { cache: "no-store" });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        if (active) setApertureReport(json as Aperture500Report);
      } catch (err) {
        if (active) {
          setApertureError(
            err instanceof Error ? err.message : "Failed to fetch Aperture 500 registry."
          );
        }
      } finally {
        if (active) setApertureLoading(false);
      }
    })();
    (async () => {
      try {
        const res = await fetch(apiUrl("/api/strategy/venue-trial"), { cache: "no-store" });
        const json = await res.json();
        if (res.ok && active) setVenueTrial(json as VenueTrialReport);
      } catch {
        // leave section gracefully unloaded on offline
      } finally {
        if (active) setVenueLoading(false);
      }
    })();
    (async () => {
      try {
        const res = await fetch(apiUrl("/api/bot/10y-backtest"), { cache: "no-store" });
        const json = await res.json();
        if (res.ok && active) setBot10y(json as Bot10YReport);
      } catch {
        // leave section gracefully unloaded on offline
      } finally {
        if (active) setBot10yLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleDispatchToDesk = async () => {
    setDispatching(true);
    setStatusBanner(null);
    try {
      const res = await fetch(apiUrl("/api/strategy/dispatch"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asset, capitalSol }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Dispatch failed");
      setStatusBanner(
        `Winner ${json.winner.id} dispatched through VetoDesk 6-agent clearinghouse -> outcome: ${json.deskOutcome}`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Dispatch failed.");
    } finally {
      setDispatching(false);
    }
  };

  const filteredTop = (optReport?.top25 ?? []).filter(
    (s) => familyFilter === "ALL" || s.family === familyFilter
  );

  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      {/* Header */}
      <div
        className="flex flex-col gap-4 border-b pb-6 lg:flex-row lg:items-end lg:justify-between"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div>
          <p
            className="font-mono text-[11px] font-semibold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            1,000 SOL QUANT LAB · MULTI-RPC &amp; APOLLOBOT-INSPIRED STRATEGIES
          </p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">
            1,200+ Strategy Efficiency Sweep &amp; Multi-RPC Proof
          </h1>
          <p className="mt-1 max-w-2xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            Deterministic 1x spot backtest engine evaluating 1,200+ variants across 8 strategy
            families (including ApolloBot Smart Grid, Capped DCA/Martingale, and Trailing TP
            Breakout) on live hourly OHLCV data, gated by VetoDesk risk invariants.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select backtest asset"
            value={asset}
            onChange={(e) => setAsset(e.target.value as StrategyAsset)}
            className="rounded border px-3 py-2 font-mono text-xs"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
            }}
          >
            <option value="SOL-USD">SOL-USD</option>
            <option value="BTC-USD">BTC-USD</option>
            <option value="ETH-USD">ETH-USD</option>
          </select>

          <input
            type="number"
            min={10}
            max={1000000}
            aria-label="Starting capital in SOL"
            value={capitalSol}
            onChange={(e) => setCapitalSol(Math.max(10, Number(e.target.value) || 1000))}
            className="w-28 rounded border px-3 py-2 font-mono text-xs tabular-nums"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
            }}
          />
          <span className="font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
            SOL
          </span>

          <button
            type="button"
            disabled={running}
            onClick={() => loadData(asset, capitalSol)}
            className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${running ? "animate-spin" : ""}`} />
            <span>{running ? "Evaluating 1,200+..." : "Run Strategy Sweep"}</span>
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          role="status"
          className="ledger-card mt-4 flex items-center gap-2 px-4 py-3 text-xs font-medium"
          style={{ borderColor: "var(--data-cleared)" }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
          <span>{statusBanner}</span>
        </div>
      )}

      {/* Multi-RPC Live Infrastructure Health */}
      <section className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
            <h2 className="text-base font-bold">Live Multi-RPC &amp; Open-Source Price Feeds</h2>
          </div>
          <span className="font-mono text-[11px]" style={{ color: "var(--data-cleared)" }}>
            Runtime: {edgeMeta?.runtime ?? "cloudflare-workers"} ({edgeMeta?.colo ?? "EDGE"}) · Vercel CPU: {edgeMeta?.vercelCpu ?? 0}.000s (0 Functions)
          </span>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {(rpcReport?.lanes ?? []).map((lane) => {
            const ok = lane.status === "LIVE" || lane.status === "FALLBACK_LIVE";
            return (
              <div key={lane.id} className="ledger-card p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    {lane.chain.replace("_", " ")}
                  </span>
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[9px] font-bold"
                    style={{
                      backgroundColor: ok
                        ? "var(--data-cleared-bg)"
                        : "var(--data-rejected-bg)",
                      color: ok ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {lane.status}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-bold leading-snug">{lane.label}</p>
                <p className="mt-1 truncate font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  {lane.endpointHost}
                </p>
                <div className="mt-2 border-t pt-2 font-mono text-[11px] tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                  <div>
                    {lane.chain === "ETHEREUM_MAINNET" ? "Block" : "Slot"}:{" "}
                    <strong>
                      {lane.blockOrSlot ? lane.blockOrSlot.toLocaleString("en-US") : "-"}
                    </strong>
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    {lane.latencyMs} ms · {lane.priorityFeeOrGas ?? lane.mode}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Open-Source Price Sources Strip */}
        <div className="mt-3 flex flex-wrap gap-2">
          {(rpcReport?.openPriceSources ?? []).map((src) => (
            <div
              key={src.venue}
              className="ledger-sunken inline-flex items-center gap-2 px-3 py-1.5 font-mono text-[11px]"
            >
              <Activity className="h-3 w-3" style={{ color: "var(--data-cleared)" }} />
              <span className="font-bold uppercase">{src.venue}</span>
              <span style={{ color: "var(--ink-muted)" }}>
                {src.liveAssets} pairs · {src.sampleSolPrice ? `SOL ${formatCryptoUsd(src.sampleSolPrice)}` : "-"} · {src.avgLatencyMs}ms
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Solana Devnet On-Chain Proof Banner */}
      {devnetProof && (
        <section className="mt-6 ledger-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
                <h2 className="text-sm font-bold">Solana Devnet Benchmark Proof Receipt</h2>
                <span
                  className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                  style={{
                    backgroundColor:
                      devnetProof.proofStatus === "CONFIRMED_ON_CHAIN"
                        ? "var(--data-cleared-bg)"
                        : "var(--data-challenged-bg)",
                    color:
                      devnetProof.proofStatus === "CONFIRMED_ON_CHAIN"
                        ? "var(--data-cleared)"
                        : "var(--data-challenged)",
                  }}
                >
                  {devnetProof.proofStatus}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                {devnetProof.memoText}
              </p>
              <p className="mt-1 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                {devnetProof.note} Signer: {devnetProof.signerPubkey} · Slot:{" "}
                {devnetProof.slot?.toLocaleString("en-US") ?? "-"}
              </p>
            </div>
            {devnetProof.explorerUrl && (
              <a
                href={devnetProof.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
              >
                <span>View Devnet Tx</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </section>
      )}

      {/* #1 Most Efficient Strategy Spotlight */}
      {loading && !optReport ? (
        <div className="ledger-card mt-6 h-72 animate-pulse p-6" style={{ backgroundColor: "var(--bg-sunken)" }} />
      ) : (
        optReport && (
          <>
            <section className="mt-6 ledger-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4" style={{ borderColor: "var(--border-hairline)" }}>
                <div>
                  <span
                    className="font-mono text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--action-primary)" }}
                  >
                    RANK #1 OF {optReport.totalStrategiesEvaluated.toLocaleString("en-US")} STRATEGIES · {optReport.computeTimeMs} MS · {optReport.dataSource.toUpperCase()} ({optReport.candleCount} 1H BARS)
                  </span>
                  <h2 className="mt-1 text-xl font-bold">
                    {optReport.winner.id} — {optReport.winner.label}
                  </h2>
                  <p className="mt-0.5 font-mono text-xs" style={{ color: "var(--ink-secondary)" }}>
                    Family: {FAMILY_LABELS[optReport.winner.family]} · Friction: {optReport.totalFrictionBps} bps/leg · SHA-256: {optReport.benchmarkHash.slice(0, 18)}...
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={dispatching}
                    onClick={handleDispatchToDesk}
                    className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-60"
                  >
                    <Cpu className="h-3.5 w-3.5" />
                    <span>
                      {dispatching ? "Dispatching..." : "Dispatch Signal to VetoDesk 6-Agent Desk"}
                    </span>
                  </button>
                  <Link href="/desk" className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs">
                    <span>Open Desk</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4 lg:grid-cols-6">
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    ENDING CAPITAL
                  </span>
                  <span className="text-base font-bold tabular-nums">
                    {optReport.winner.endingSol.toFixed(2)} SOL
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    NET RETURN
                  </span>
                  <span
                    className="text-base font-bold tabular-nums"
                    style={{
                      color:
                        optReport.winner.netReturnPct >= 0
                          ? "var(--data-cleared)"
                          : "var(--data-rejected)",
                    }}
                  >
                    {optReport.winner.netReturnPct >= 0 ? "+" : ""}
                    {optReport.winner.netReturnPct}%
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    ALPHA VS HOLD
                  </span>
                  <span className="text-base font-bold tabular-nums">
                    {optReport.winner.alphaPct >= 0 ? "+" : ""}
                    {optReport.winner.alphaPct}%
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    SHARPE / CALMAR
                  </span>
                  <span className="text-base font-bold tabular-nums">
                    {optReport.winner.sharpeRatio} / {optReport.winner.calmarRatio}
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    MAX DRAWDOWN
                  </span>
                  <span className="text-base font-bold tabular-nums" style={{ color: "var(--data-rejected)" }}>
                    -{optReport.winner.maxDrawdownPct}%
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    LIVE SIGNAL
                  </span>
                  <span className="text-base font-bold" style={{ color: "var(--data-telemetry)" }}>
                    {optReport.winner.liveSignal}
                  </span>
                </div>
              </div>

              <div className="mt-5">
                <EquityChart points={optReport.winner.equityCurve} />
              </div>

              <div className="mt-4 flex flex-wrap gap-2 font-mono text-[11px]">
                {Object.entries(optReport.winner.params).map(([k, v]) => (
                  <span key={k} className="ledger-sunken px-2.5 py-1">
                    {k}: <strong>{String(v)}</strong>
                  </span>
                ))}
                <span className="ledger-sunken px-2.5 py-1">
                  trades: <strong>{optReport.winner.tradeCount}</strong>
                </span>
                <span className="ledger-sunken px-2.5 py-1">
                  feeDrag: <strong>{optReport.winner.feeDragSol.toFixed(2)} SOL</strong>
                </span>
              </div>
            </section>

            {/* 8 Strategy Family Leaders */}
            <section className="mt-8">
              <h2 className="text-lg font-bold">8 Strategy Family Leaders (Best Variant per Family)</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {optReport.familyLeaders.map((fam) => (
                  <div key={fam.id} className="ledger-card flex flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-bold" style={{ color: "var(--action-primary)" }}>
                          {fam.id}
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                          Score {fam.efficiencyScore}
                        </span>
                      </div>
                      <h3 className="mt-1 text-xs font-bold">{FAMILY_LABELS[fam.family]}</h3>
                      <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                        {fam.label}
                      </p>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t pt-2.5 font-mono text-[11px] tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                      <div>
                        <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                          RETURN
                        </span>
                        <strong
                          style={{
                            color:
                              fam.netReturnPct >= 0
                                ? "var(--data-cleared)"
                                : "var(--data-rejected)",
                          }}
                        >
                          {fam.netReturnPct >= 0 ? "+" : ""}
                          {fam.netReturnPct}%
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                          MAX DD / SHARPE
                        </span>
                        <strong>
                          -{fam.maxDrawdownPct}% / {fam.sharpeRatio}
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Filterable Top-25 Leaderboard */}
            <section className="mt-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
                  <h2 className="text-lg font-bold">
                    Top-25 Efficiency Leaderboard ({optReport.vetoDeskCompliantCount}/
                    {optReport.totalStrategiesEvaluated} Risk-Compliant)
                  </h2>
                </div>
                <select
                  aria-label="Filter leaderboard by strategy family"
                  value={familyFilter}
                  onChange={(e) => setFamilyFilter(e.target.value as StrategyFamily | "ALL")}
                  className="rounded border px-3 py-1.5 font-mono text-xs"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-strong)",
                  }}
                >
                  <option value="ALL">All 8 Families</option>
                  {STRATEGY_FAMILIES.map((f) => (
                    <option key={f} value={f}>
                      {FAMILY_LABELS[f]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ledger-card mt-3 overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr
                      className="border-b font-mono text-[10px] uppercase tracking-wider"
                      style={{
                        borderColor: "var(--border-hairline)",
                        color: "var(--ink-muted)",
                        backgroundColor: "var(--bg-sunken)",
                      }}
                    >
                      <th className="px-3 py-2.5">Rank</th>
                      <th className="px-3 py-2.5">ID / Family</th>
                      <th className="px-3 py-2.5 text-right">Ending SOL</th>
                      <th className="px-3 py-2.5 text-right">Return %</th>
                      <th className="px-3 py-2.5 text-right">Alpha %</th>
                      <th className="px-3 py-2.5 text-right">Max DD</th>
                      <th className="px-3 py-2.5 text-right">Sharpe</th>
                      <th className="px-3 py-2.5 text-right">Trades</th>
                      <th className="px-3 py-2.5 text-right">Score</th>
                      <th className="px-3 py-2.5">Risk Gate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                    {filteredTop.map((row, idx) => (
                      <tr key={row.id} className="hover:bg-[var(--bg-sunken)]">
                        <td className="px-3 py-2.5 font-bold">#{idx + 1}</td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold">{row.id}</div>
                          <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                            {row.label}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold">
                          {row.endingSol.toFixed(2)}
                        </td>
                        <td
                          className="px-3 py-2.5 text-right font-bold"
                          style={{
                            color:
                              row.netReturnPct >= 0
                                ? "var(--data-cleared)"
                                : "var(--data-rejected)",
                          }}
                        >
                          {row.netReturnPct >= 0 ? "+" : ""}
                          {row.netReturnPct}%
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {row.alphaPct >= 0 ? "+" : ""}
                          {row.alphaPct}%
                        </td>
                        <td className="px-3 py-2.5 text-right">-{row.maxDrawdownPct}%</td>
                        <td className="px-3 py-2.5 text-right">{row.sharpeRatio}</td>
                        <td className="px-3 py-2.5 text-right">{row.tradeCount}</td>
                        <td className="px-3 py-2.5 text-right font-bold">{row.efficiencyScore}</td>
                        <td className="px-3 py-2.5">
                          {row.vetoDeskRiskCompliant ? (
                            <span
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                              style={{
                                backgroundColor: "var(--data-cleared-bg)",
                                color: "var(--data-cleared)",
                              }}
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              PASS
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                              style={{
                                backgroundColor: "var(--data-rejected-bg)",
                                color: "var(--data-rejected)",
                              }}
                            >
                              <XOctagon className="h-3 w-3" />
                              VETO
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )
      )}

      <Bot10YSection report={bot10y} loading={bot10yLoading} />

      <VenueTrialSection initialReport={venueTrial} loading={venueLoading} />

      <Aperture500Section
        report={apertureReport}
        loading={apertureLoading}
        error={apertureError}
      />
    </div>
  );
}


export default function StrategiesPage() {
  return (
    <OperatorLoginGate>
      <StrategiesPageInner />
    </OperatorLoginGate>
  );
}
