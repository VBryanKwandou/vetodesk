"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Download,
  Gauge,
  Layers,
  Lock,
  Search,
  XOctagon,
} from "lucide-react";
import {
  METHOD_LABELS,
  STRATEGY_METHODS,
  STRATEGY_TIMEFRAMES,
  TIMEFRAME_LABELS,
  type Aperture500Report,
  type PolicyTier,
  type StrategyMethod,
  type StrategyTimeframe,
} from "@/lib/strategy/types";

const PAGE_SIZE = 50;

function formatCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function triggerDownload(content: string, mime: string, fileName: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function Aperture500Section({
  report,
  loading,
  error,
}: {
  report: Aperture500Report | null;
  loading: boolean;
  error: string | null;
}) {
  const [tfFilter, setTfFilter] = useState<StrategyTimeframe | "ALL">("ALL");
  const [methodFilter, setMethodFilter] = useState<StrategyMethod | "ALL">("ALL");
  const [assetFilter, setAssetFilter] = useState<string>("ALL");
  const [policyFilter, setPolicyFilter] = useState<PolicyTier | "ALL">("ALL");
  const [compliantOnly, setCompliantOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const uniqueAssets = useMemo(() => {
    const s = new Set<string>();
    for (const row of report?.strategies ?? []) s.add(row.asset);
    return Array.from(s).sort();
  }, [report]);

  const filtered = useMemo(() => {
    const rows = report?.strategies ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (tfFilter !== "ALL" && row.timeframe !== tfFilter) return false;
      if (methodFilter !== "ALL" && row.method !== methodFilter) return false;
      if (assetFilter !== "ALL" && row.asset !== assetFilter) return false;
      if (policyFilter !== "ALL" && row.policyTier !== policyFilter) return false;
      if (compliantOnly && !row.vetoDeskRiskCompliant) return false;
      if (q) {
        const hay = `${row.id} ${row.method} ${row.asset} ${row.directionMode} ${row.label} ${row.timeframe}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report, tfFilter, methodFilter, assetFilter, policyFilter, compliantOnly, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleDownloadCsv = () => {
    if (!report) return;
    const headers = [
      "rank",
      "id",
      "method",
      "asset",
      "directionMode",
      "leverage",
      "timeframe",
      "label",
      "startingSol",
      "endingSol",
      "netReturnPct",
      "oosReturnPct",
      "isReturnPct",
      "macroLongTermReturnPct",
      "macroMaxDrawdownPct",
      "macroDays",
      "alphaPct",
      "maxDrawdownPct",
      "sharpeRatio",
      "calmarRatio",
      "profitFactor",
      "winRatePct",
      "tradeCount",
      "feeDragSol",
      "fundingPaidSol",
      "frictionBps",
      "policyTier",
      "vetoDeskRiskCompliant",
      "survivalScore",
    ];
    const lines = [
      headers.join(","),
      ...report.strategies.map((row) =>
        headers.map((k) => formatCsvCell((row as unknown as Record<string, unknown>)[k])).join(",")
      ),
    ];
    triggerDownload(
      lines.join("\n"),
      "text/csv;charset=utf-8",
      `vetodesk-aperture-500-15methods-${report.metadata.archiveProofHash.slice(0, 8)}.csv`
    );
  };

  const handleDownloadJson = () => {
    if (!report) return;
    triggerDownload(
      JSON.stringify(report, null, 2),
      "application/json;charset=utf-8",
      `vetodesk-aperture-500-15methods-${report.metadata.archiveProofHash.slice(0, 8)}.json`
    );
  };

  if (loading && !report) {
    return (
      <section className="mt-10 border-t pt-8" style={{ borderColor: "var(--border-hairline)" }}>
        <div
          className="ledger-card h-64 animate-pulse p-6"
          style={{ backgroundColor: "var(--bg-sunken)" }}
        />
      </section>
    );
  }

  if (error && !report) {
    return (
      <section className="mt-10 border-t pt-8" style={{ borderColor: "var(--border-hairline)" }}>
        <div className="ledger-card p-5 text-xs" style={{ color: "var(--data-rejected)" }}>
          Failed to load 500-strategy Aperture archive: {error}
        </div>
      </section>
    );
  }

  if (!report) return null;

  const { metadata, latencyProof, timeframeSummary, methodSummary = [], assetSummary = [] } = report;
  const maxSlip = Math.max(
    0.5,
    latencyProof.slippageByLatencyBps.ms1,
    latencyProof.slippageByLatencyBps.ms50,
    latencyProof.slippageByLatencyBps.ms250,
    latencyProof.slippageByLatencyBps.ms1000
  );

  const latencyBars = [
    { label: "1ms (RPC Fast Aperture)", value: latencyProof.slippageByLatencyBps.ms1, accent: true },
    { label: "50ms (Fast Co-located)", value: latencyProof.slippageByLatencyBps.ms50, accent: false },
    { label: "250ms (Standard RPC)", value: latencyProof.slippageByLatencyBps.ms250, accent: false },
    { label: "1,000ms (Public RPC)", value: latencyProof.slippageByLatencyBps.ms1000, accent: false },
  ];

  return (
    <section
      id="aperture-500"
      className="mt-12 border-t pt-8"
      style={{ borderColor: "var(--border-hairline)" }}
    >
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p
            className="font-mono text-[11px] font-semibold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            15 METHODS · 8 REAL ON-CHAIN ASSETS · 1MS TICK ARCHIVE (1M TO 1D)
          </p>
          <h2 className="mt-1 text-xl font-bold sm:text-2xl">
            500 Surviving Strategies: LP, Spot, xStocks, Crosschain, Arb, Grid, DCA &amp; Futures
          </h2>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            Evaluated {metadata.totalStrategiesEvaluated.toLocaleString("en-US")} variants across{" "}
            {metadata.methodsCoveredCount ?? methodSummary.length} execution methods and 6
            timeframes (`1m` to `1d`) using {metadata.candleFilesDecoded} hourly archive files (
            {metadata.apertureDays} days), with Hampel despiking, next-bar `opens[i+1]` fills,
            8h funding &amp; liquidation guards on futures, and concentrated IL on Meteora DLMM LP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV (500)</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON (500)</span>
          </button>
        </div>
      </div>

      {/* Multi-Asset Archive Coverage Strip */}
      {assetSummary.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          {assetSummary.map((a) => (
            <div
              key={a.symbol}
              className="ledger-sunken inline-flex items-center gap-2 px-3 py-1.5 font-mono text-[11px] tabular-nums"
            >
              <span className="font-bold">{a.symbol}</span>
              <span className="text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                {a.category}
              </span>
              <span>{a.clean1mBars.toLocaleString("en-US")} bars</span>
              <span
                style={{
                  color:
                    a.buyHoldReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                }}
              >
                {a.buyHoldReturnPct >= 0 ? "+" : ""}
                {a.buyHoldReturnPct}%
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Empirical 1ms Latency & Snapshot Row */}
      <div className="mt-5 grid gap-4 lg:grid-cols-12">
        <div className="ledger-card p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
            <h3 className="text-sm font-bold">Archive Verification Snapshot</h3>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 font-mono text-[11px] tabular-nums">
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                FILES / ASSETS / DAYS
              </span>
              <strong>
                {metadata.candleFilesDecoded} / {metadata.assetsCoveredCount ?? assetSummary.length} /{" "}
                {metadata.apertureDays}d
              </strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                METHODS COVERED
              </span>
              <strong>{metadata.methodsCoveredCount ?? methodSummary.length} / 15</strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                MS TICKS SAMPLED
              </span>
              <strong>{latencyProof.totalSolTicksAnalyzed.toLocaleString("en-US")}</strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                SURVIVORS / TESTED
              </span>
              <strong>
                {metadata.totalQualifiedSurvivors.toLocaleString("en-US")} /{" "}
                {metadata.totalStrategiesEvaluated.toLocaleString("en-US")}
              </strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                OOS POSITIVE
              </span>
              <strong>{metadata.oosPositiveInTop500} / 500</strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                1X SPOT COMPLIANT
              </span>
              <strong>{metadata.vetoDeskCompliantInTop500} / 500</strong>
            </div>
          </div>
          <p className="mt-3 truncate font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Window: {metadata.windowStartIso.slice(0, 10)} to {metadata.windowEndIso.slice(0, 10)} ·
            SHA-256: {metadata.archiveProofHash.slice(0, 16)}...
          </p>
        </div>

        <div className="ledger-card p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h3 className="text-sm font-bold">Empirical Adverse Slippage by Latency</h3>
            </div>
            <span className="font-mono text-[11px]" style={{ color: "var(--data-cleared)" }}>
              {latencyProof.edgeAdvantage1msVs1000msBps.toFixed(3)} bps edge vs 1,000ms
            </span>
          </div>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
            Calibrated across {latencyProof.tickFilesSampled} hourly tick files (
            {latencyProof.medianInterTickMs} ms median inter-tick, {latencyProof.p95TickRatePerSec}{" "}
            ticks/s p95). Applied per-leg slippage: <strong>{latencyProof.effectiveSlippage1msBps} bps</strong>.
          </p>
          <div className="mt-4 space-y-2.5">
            {latencyBars.map((bar) => {
              const widthPct = Math.max(4, Math.min(100, (bar.value / maxSlip) * 100));
              return (
                <div key={bar.label}>
                  <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className={bar.accent ? "font-bold" : ""}>{bar.label}</span>
                    <span
                      className="font-bold"
                      style={{ color: bar.accent ? "var(--data-cleared)" : "var(--ink-secondary)" }}
                    >
                      {bar.value.toFixed(3)} bps
                    </span>
                  </div>
                  <div
                    className="h-2.5 w-full overflow-hidden rounded"
                    style={{ backgroundColor: "var(--bg-sunken)" }}
                  >
                    <div
                      className="h-full rounded transition-all"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: bar.accent ? "var(--data-cleared)" : "var(--ink-muted)",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 15-Method Survival Matrix */}
      {methodSummary.length > 0 && (
        <div className="mt-6">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
            <h3 className="text-base font-bold">15 Execution Methods Survival Matrix</h3>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            {methodSummary.map((m) => {
              const active = methodFilter === m.method;
              return (
                <button
                  key={m.method}
                  type="button"
                  onClick={() => {
                    setMethodFilter(active ? "ALL" : m.method);
                    setPage(1);
                  }}
                  className="ledger-card p-3 text-left transition-colors"
                  style={{
                    borderColor: active ? "var(--action-primary)" : undefined,
                    backgroundColor: active ? "var(--bg-sunken)" : undefined,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[10px] font-bold" style={{ color: "var(--action-primary)" }}>
                      {METHOD_LABELS[m.method] ?? m.method}
                    </span>
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold"
                      style={{
                        backgroundColor: m.selectedCount > 0 ? "var(--data-cleared-bg)" : "var(--bg-sunken)",
                        color: m.selectedCount > 0 ? "var(--data-cleared)" : "var(--ink-muted)",
                      }}
                    >
                      {m.selectedCount}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                    <strong
                      style={{
                        color:
                          m.bestNetReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                      }}
                    >
                      {m.bestNetReturnPct >= 0 ? "+" : ""}
                      {m.bestNetReturnPct}%
                    </strong>
                    <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {m.bestEndingSol > 0 ? `${m.bestEndingSol.toFixed(0)} SOL` : "-"}
                    </span>
                  </div>
                  <div className="mt-1 flex justify-between font-mono text-[9px]" style={{ color: "var(--ink-muted)" }}>
                    <span>{m.bestAsset ?? "-"}</span>
                    <span>
                      {m.bestTimeframe ?? "-"} · OOS+ {m.oosPositiveRatePct}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 6 Timeframe Summary Cards */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {timeframeSummary.map((tf) => {
          const active = tfFilter === tf.timeframe;
          return (
            <button
              key={tf.timeframe}
              type="button"
              onClick={() => {
                setTfFilter(active ? "ALL" : tf.timeframe);
                setPage(1);
              }}
              className="ledger-card p-3 text-left transition-colors"
              style={{
                borderColor: active ? "var(--action-primary)" : undefined,
                backgroundColor: active ? "var(--bg-sunken)" : undefined,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold uppercase" style={{ color: "var(--action-primary)" }}>
                  {tf.timeframe}
                </span>
                <span className="font-mono text-[10px] font-bold">{tf.selectedCount} rows</span>
              </div>
              <p className="mt-0.5 text-xs font-bold">{TIMEFRAME_LABELS[tf.timeframe]}</p>
              <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                {tf.barsAnalyzed.toLocaleString("en-US")} bars
                {tf.macroDays ? ` · +${tf.macroDays}d` : ""}
              </p>
            </button>
          );
        })}
      </div>

      {/* Filter Toolbar */}
      <div className="mt-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setTfFilter("ALL");
              setPage(1);
            }}
            className="rounded border px-2.5 py-1.5 font-mono text-[11px] font-semibold"
            style={{
              borderColor: tfFilter === "ALL" ? "var(--action-primary)" : "var(--border-strong)",
              backgroundColor: tfFilter === "ALL" ? "var(--action-primary)" : "var(--bg-surface)",
              color: tfFilter === "ALL" ? "var(--on-action-primary)" : "var(--ink-primary)",
            }}
          >
            ALL ({metadata.selectedSurvivorsCount})
          </button>
          {STRATEGY_TIMEFRAMES.map((tf) => {
            const active = tfFilter === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  setTfFilter(tf);
                  setPage(1);
                }}
                className="rounded border px-2.5 py-1.5 font-mono text-[11px] font-semibold"
                style={{
                  borderColor: active ? "var(--action-primary)" : "var(--border-strong)",
                  backgroundColor: active ? "var(--action-primary)" : "var(--bg-surface)",
                  color: active ? "var(--on-action-primary)" : "var(--ink-primary)",
                }}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by method"
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value as StrategyMethod | "ALL");
              setPage(1);
            }}
            className="rounded border px-2.5 py-1.5 font-mono text-xs"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
          >
            <option value="ALL">All 15 Methods</option>
            {STRATEGY_METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABELS[m]}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by asset"
            value={assetFilter}
            onChange={(e) => {
              setAssetFilter(e.target.value);
              setPage(1);
            }}
            className="rounded border px-2.5 py-1.5 font-mono text-xs"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
          >
            <option value="ALL">All Assets</option>
            {uniqueAssets.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by policy tier"
            value={policyFilter}
            onChange={(e) => {
              setPolicyFilter(e.target.value as PolicyTier | "ALL");
              setPage(1);
            }}
            className="rounded border px-2.5 py-1.5 font-mono text-xs"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
          >
            <option value="ALL">All Policy Tiers</option>
            <option value="VETODESK_SPOT_COMPLIANT">1x Spot Compliant</option>
            <option value="FUTURES_REQUIRES_OPERATOR_UNLOCK">Futures / Perp Unlock</option>
          </select>

          <label
            className="inline-flex cursor-pointer items-center gap-1.5 rounded border px-2.5 py-1.5 font-mono text-xs"
            style={{ borderColor: "var(--border-strong)", backgroundColor: "var(--bg-surface)" }}
          >
            <input
              type="checkbox"
              checked={compliantOnly}
              onChange={(e) => {
                setCompliantOnly(e.target.checked);
                setPage(1);
              }}
            />
            <span>Spot DD&lt;=15%</span>
          </label>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5"
              style={{ color: "var(--ink-muted)" }}
            />
            <input
              type="text"
              placeholder="Search ID, method, asset..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-48 rounded border py-1.5 pl-8 pr-3 font-mono text-xs"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
            />
          </div>
        </div>
      </div>

      {/* 500-Strategy Table */}
      <div className="ledger-card mt-3 overflow-x-auto">
        <table className="w-full min-w-[1220px] text-left text-xs">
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
              <th className="px-3 py-2.5">ID / Method / Label</th>
              <th className="px-3 py-2.5">Asset</th>
              <th className="px-3 py-2.5">Mode / Lev</th>
              <th className="px-3 py-2.5">TF</th>
              <th className="px-3 py-2.5 text-right">End SOL</th>
              <th className="px-3 py-2.5 text-right">Net %</th>
              <th className="px-3 py-2.5 text-right">OOS %</th>
              <th className="px-3 py-2.5 text-right">Alpha %</th>
              <th className="px-3 py-2.5 text-right">Max DD</th>
              <th className="px-3 py-2.5 text-right">Sharpe</th>
              <th className="px-3 py-2.5 text-right">Trades</th>
              <th className="px-3 py-2.5 text-right">Score</th>
              <th className="px-3 py-2.5">Policy Gate</th>
            </tr>
          </thead>
          <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
            {pageRows.length === 0 ? (
              <tr>
                <td colSpan={14} className="px-3 py-8 text-center" style={{ color: "var(--ink-muted)" }}>
                  No strategies match current filters.
                </td>
              </tr>
            ) : (
              pageRows.map((row) => (
                <tr key={row.id} className="hover:bg-[var(--bg-sunken)]">
                  <td className="px-3 py-2 font-bold">#{row.rank}</td>
                  <td className="px-3 py-2">
                    <div className="font-bold">{row.id}</div>
                    <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {METHOD_LABELS[row.method] ?? row.method} · {row.label}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-semibold">{row.asset}</td>
                  <td className="px-3 py-2 text-[10px]">
                    <span className="rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--bg-sunken)" }}>
                      {row.directionMode} {row.leverage}x
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase" style={{ backgroundColor: "var(--bg-sunken)" }}>
                      <Clock className="h-2.5 w-2.5" />
                      {row.timeframe}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{row.endingSol.toFixed(2)}</td>
                  <td
                    className="px-3 py-2 text-right font-bold"
                    style={{
                      color: row.netReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {row.netReturnPct >= 0 ? "+" : ""}
                    {row.netReturnPct}%
                  </td>
                  <td
                    className="px-3 py-2 text-right font-semibold"
                    style={{
                      color: row.oosReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {row.oosReturnPct >= 0 ? "+" : ""}
                    {row.oosReturnPct}%
                  </td>
                  <td className="px-3 py-2 text-right">
                    {row.alphaPct >= 0 ? "+" : ""}
                    {row.alphaPct}%
                  </td>
                  <td className="px-3 py-2 text-right">-{row.maxDrawdownPct}%</td>
                  <td className="px-3 py-2 text-right">{row.sharpeRatio}</td>
                  <td className="px-3 py-2 text-right">{row.tradeCount}</td>
                  <td className="px-3 py-2 text-right font-bold">{row.survivalScore}</td>
                  <td className="px-3 py-2">
                    {row.policyTier === "FUTURES_REQUIRES_OPERATOR_UNLOCK" ? (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--data-challenged-bg)",
                          color: "var(--data-challenged)",
                        }}
                      >
                        <Lock className="h-3 w-3" />
                        PERP
                      </span>
                    ) : row.vetoDeskRiskCompliant ? (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--data-cleared-bg)",
                          color: "var(--data-cleared)",
                        }}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        SPOT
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
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
        <span style={{ color: "var(--ink-muted)" }}>
          Showing {filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}-
          {Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length} matching (total:{" "}
          {metadata.selectedSurvivorsCount})
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Prev</span>
          </button>
          <span>
            Page {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
