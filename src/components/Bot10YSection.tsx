"use client";

import React, { useMemo, useState } from "react";
import {
  Bot,
  Cpu,
  Download,
  ShieldCheck,
  Terminal,
  TrendingUp,
} from "lucide-react";
import {
  BOT_ASSET_CLASS_LABELS,
  type Bot10YAssetClass,
  type Bot10YEquityPoint,
  type Bot10YMode,
  type Bot10YReport,
} from "@/lib/strategy/types";

function CompositeEquityChart({ points }: { points: Bot10YEquityPoint[] }) {
  if (!points || points.length < 2) return null;
  const width = 760;
  const height = 230;
  const pad = 28;
  const allVals = points.flatMap((p) => [p.strategyEq, p.buyHoldEq]);
  const minVal = Math.min(...allVals) * 0.94;
  const maxVal = Math.max(...allVals) * 1.06;
  const range = Math.max(1, maxVal - minVal);
  const toX = (i: number) => pad + (i / Math.max(1, points.length - 1)) * (width - pad * 2);
  const toY = (v: number) => height - pad - ((v - minVal) / range) * (height - pad * 2);

  const stratPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.strategyEq).toFixed(1)}`)
    .join(" ");
  const bhPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.buyHoldEq).toFixed(1)}`)
    .join(" ");

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-60 w-full min-w-[540px]"
        role="img"
        aria-label="10-year multi-asset composite equity curve comparing Apex-VetoDesk bot versus equal-risk buy and hold"
      >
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
                ${(v / 1000).toFixed(1)}k
              </text>
            </g>
          );
        })}
        <path
          d={bhPath}
          fill="none"
          stroke="var(--ink-muted)"
          strokeWidth="1.6"
          strokeDasharray="5 4"
        />
        <path
          d={stratPath}
          fill="none"
          stroke="var(--data-cleared)"
          strokeWidth="2.4"
        />
      </svg>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4" style={{ backgroundColor: "var(--data-cleared)" }} />
            <span>Apex-VetoDesk Bot</span>
          </span>
          <span className="inline-flex items-center gap-1.5" style={{ color: "var(--ink-muted)" }}>
            <span className="inline-block h-0.5 w-4 border-t border-dashed" style={{ borderColor: "var(--ink-muted)" }} />
            <span>Equal-Risk Buy &amp; Hold</span>
          </span>
        </div>
        <span style={{ color: "var(--ink-muted)" }}>
          {points[0].date} to {points[points.length - 1].date}
        </span>
      </div>
    </div>
  );
}

function downloadJson(content: string, fileName: string) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function Bot10YSection({
  report,
  loading,
}: {
  report: Bot10YReport | null;
  loading: boolean;
}) {
  const [mode, setMode] = useState<Bot10YMode>("SPOT_1X_VETODESK");
  const [classFilter, setClassFilter] = useState<Bot10YAssetClass | "ALL">("ALL");

  const activePortfolio = report?.portfolios?.[mode] ?? null;
  const activeClassSummaries = report?.classSummary?.[mode] ?? [];

  const filteredPairs = useMemo(() => {
    const rows = report?.pairs ?? [];
    return rows.filter(
      (r) => r.mode === mode && (classFilter === "ALL" || r.assetClass === classFilter)
    );
  }, [report, mode, classFilter]);

  if (loading && !report) {
    return (
      <section className="mt-10 border-t pt-8" style={{ borderColor: "var(--border-hairline)" }}>
        <div className="ledger-card h-64 animate-pulse p-6" style={{ backgroundColor: "var(--bg-sunken)" }} />
      </section>
    );
  }

  if (!report || !activePortfolio) return null;

  const { metadata } = report;

  return (
    <section
      id="bot-10y"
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
            0% VERCEL COMPUTE STANDALONE BOT · 10-YEAR BACKTEST (2016–2026)
          </p>
          <h2 className="mt-1 text-xl font-bold sm:text-2xl">
            Apex-VetoDesk Bot: Stablecoins, Forex, Metals, Equities, Crypto &amp; Micin
          </h2>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            Self-contained multi-module quantitative bot embedded in <code>bot/</code> (Kalman 2D,
            GARCH(1,1), Ornstein-Uhlenbeck, Hurst R/S, 3-State HMM, Donchian+ADX, Squeeze,
            1,000-path Monte Carlo, and 6-gate VetoDesk kernel). Performs only lightweight HTTP price
            fetches with 0.000s Vercel CPU.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMode("SPOT_1X_VETODESK")}
            className="rounded border px-3 py-1.5 font-mono text-xs font-semibold"
            style={{
              borderColor: mode === "SPOT_1X_VETODESK" ? "var(--action-primary)" : "var(--border-strong)",
              backgroundColor: mode === "SPOT_1X_VETODESK" ? "var(--action-primary)" : "var(--bg-surface)",
              color: mode === "SPOT_1X_VETODESK" ? "var(--on-action-primary)" : "var(--ink-primary)",
            }}
          >
            1x Spot (VetoDesk)
          </button>
          <button
            type="button"
            onClick={() => setMode("LONG_SHORT_PERP_FX")}
            className="rounded border px-3 py-1.5 font-mono text-xs font-semibold"
            style={{
              borderColor: mode === "LONG_SHORT_PERP_FX" ? "var(--action-primary)" : "var(--border-strong)",
              backgroundColor: mode === "LONG_SHORT_PERP_FX" ? "var(--action-primary)" : "var(--bg-surface)",
              color: mode === "LONG_SHORT_PERP_FX" ? "var(--on-action-primary)" : "var(--ink-primary)",
            }}
          >
            Long / Short (FX &amp; Perp)
          </button>
          <button
            type="button"
            onClick={() =>
              downloadJson(
                JSON.stringify(report, null, 2),
                `apex-vetodesk-10y-backtest-${metadata.backtest10yProofHash.slice(0, 8)}.json`
              )
            }
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* Standalone Bot Architecture Banner */}
      <div className="ledger-card mt-5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
            <span className="text-sm font-bold">{metadata.botName}</span>
            <span
              className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
              style={{
                backgroundColor: "var(--data-cleared-bg)",
                color: "var(--data-cleared)",
              }}
            >
              0% VERCEL COMPUTE
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
            <Terminal className="h-3.5 w-3.5" />
            <code>node bot/run-live-bot.mjs --once</code>
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[10px]">
          {metadata.modulesEmbedded.map((mod) => (
            <span key={mod} className="ledger-sunken px-2 py-1">
              {mod}
            </span>
          ))}
        </div>
      </div>

      {/* 10-Year Composite Portfolio Chart & Metrics */}
      <div className="mt-5 ledger-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4" style={{ borderColor: "var(--border-hairline)" }}>
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--action-primary)" }}>
              COMPOSITE PORTFOLIO ({activePortfolio.yearsCovered} YEARS · {metadata.totalPairsTested} REAL PAIRS · {metadata.totalBarsAnalyzed.toLocaleString("en-US")} DAILY BARS)
            </span>
            <h3 className="mt-1 text-lg font-bold">
              $10,000 Starting Capital — {mode === "SPOT_1X_VETODESK" ? "1x Spot Only" : "Bi-Directional Long/Short"}
            </h3>
          </div>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            SHA-256: {metadata.backtest10yProofHash.slice(0, 18)}...
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs tabular-nums sm:grid-cols-3 lg:grid-cols-6">
          <div className="ledger-sunken p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>ENDING EQUITY</span>
            <strong className="text-base">${activePortfolio.endingStrategyUsd.toLocaleString("en-US")}</strong>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>TOTAL / CAGR</span>
            <strong className="text-base" style={{ color: activePortfolio.totalReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
              {activePortfolio.totalReturnPct >= 0 ? "+" : ""}
              {activePortfolio.totalReturnPct}% / {activePortfolio.cagrPct}%
            </strong>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>BUY &amp; HOLD / DD</span>
            <strong className="text-base">
              +{activePortfolio.buyHoldReturnPct}% / -{activePortfolio.buyHoldMaxDrawdownPct}%
            </strong>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>BOT MAX DD</span>
            <strong className="text-base" style={{ color: "var(--data-cleared)" }}>
              -{activePortfolio.maxDrawdownPct}%
            </strong>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>SHARPE / SORTINO</span>
            <strong className="text-base">
              {activePortfolio.sharpeRatio} / {activePortfolio.sortinoRatio}
            </strong>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>MC 95% DD / RUIN</span>
            <strong className="text-base">
              -{activePortfolio.monteCarlo.p95MaxDdPct}% / {activePortfolio.monteCarlo.ruinProbPct}%
            </strong>
          </div>
        </div>

        <div className="mt-5">
          <CompositeEquityChart points={activePortfolio.monthlyCurve} />
        </div>
      </div>

      {/* 6 Asset-Class Summary Cards */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {activeClassSummaries.map((c) => {
          const active = classFilter === c.assetClass;
          return (
            <button
              key={c.assetClass}
              type="button"
              onClick={() => setClassFilter(active ? "ALL" : c.assetClass)}
              className="ledger-card p-3.5 text-left transition-colors"
              style={{
                borderColor: active ? "var(--action-primary)" : undefined,
                backgroundColor: active ? "var(--bg-sunken)" : undefined,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[10px] font-bold uppercase" style={{ color: "var(--action-primary)" }}>
                  {BOT_ASSET_CLASS_LABELS[c.assetClass]}
                </span>
                <span className="font-mono text-[9px]" style={{ color: "var(--ink-muted)" }}>
                  {c.positivePairs}/{c.pairCount}+
                </span>
              </div>
              <div className="mt-2 font-mono text-sm font-bold tabular-nums" style={{ color: c.avgReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                {c.avgReturnPct >= 0 ? "+" : ""}
                {c.avgReturnPct}% avg
              </div>
              <div className="mt-1 font-mono text-[10px] tabular-nums" style={{ color: "var(--ink-muted)" }}>
                DD -{c.avgMaxDdPct}% vs BH -{c.avgBhMaxDdPct}%
              </div>
              <div className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--ink-secondary)" }}>
                Best: {c.bestSym} ({c.bestReturnPct >= 0 ? "+" : ""}{c.bestReturnPct}%)
              </div>
            </button>
          );
        })}
      </div>

      {/* 25-Pair Detailed 10-Year Table */}
      <div className="mt-5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
          <h3 className="text-base font-bold">
            Per-Pair 10-Year Backtest Results ({filteredPairs.length} pairs)
          </h3>
        </div>
        {classFilter !== "ALL" && (
          <button
            type="button"
            onClick={() => setClassFilter("ALL")}
            className="btn-secondary px-2.5 py-1 font-mono text-[11px]"
          >
            Show All 6 Classes
          </button>
        )}
      </div>

      <div className="ledger-card mt-2.5 overflow-x-auto">
        <table className="w-full min-w-[1160px] text-left text-xs">
          <thead>
            <tr
              className="border-b font-mono text-[10px] uppercase tracking-wider"
              style={{
                borderColor: "var(--border-hairline)",
                color: "var(--ink-muted)",
                backgroundColor: "var(--bg-sunken)",
              }}
            >
              <th className="px-3 py-2.5">Pair / Class</th>
              <th className="px-3 py-2.5 text-right">Span</th>
              <th className="px-3 py-2.5 text-right">Bot Return</th>
              <th className="px-3 py-2.5 text-right">CAGR</th>
              <th className="px-3 py-2.5 text-right">OOS 40%</th>
              <th className="px-3 py-2.5 text-right">B&amp;H Return</th>
              <th className="px-3 py-2.5 text-right">Bot DD / B&amp;H DD</th>
              <th className="px-3 py-2.5 text-right">Sharpe / Sortino</th>
              <th className="px-3 py-2.5 text-right">PSR %</th>
              <th className="px-3 py-2.5 text-right">MC 95% DD</th>
              <th className="px-3 py-2.5 text-right">Trades</th>
              <th className="px-3 py-2.5">Latest Signal</th>
            </tr>
          </thead>
          <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
            {filteredPairs.map((r) => (
              <tr key={`${r.sym}-${r.mode}`} className="hover:bg-[var(--bg-sunken)]">
                <td className="px-3 py-2">
                  <div className="font-bold">{r.label}</div>
                  <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    {BOT_ASSET_CLASS_LABELS[r.assetClass]} · {r.firstDate.slice(0, 4)}–{r.lastDate.slice(0, 4)}
                  </div>
                </td>
                <td className="px-3 py-2 text-right">{r.yearsCovered}y</td>
                <td className="px-3 py-2 text-right font-bold" style={{ color: r.totalReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                  {r.totalReturnPct >= 0 ? "+" : ""}
                  {r.totalReturnPct}%
                </td>
                <td className="px-3 py-2 text-right">
                  {r.cagrPct >= 0 ? "+" : ""}
                  {r.cagrPct}%
                </td>
                <td className="px-3 py-2 text-right" style={{ color: r.oosReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                  {r.oosReturnPct >= 0 ? "+" : ""}
                  {r.oosReturnPct}%
                </td>
                <td className="px-3 py-2 text-right" style={{ color: "var(--ink-secondary)" }}>
                  {r.buyHoldReturnPct >= 0 ? "+" : ""}
                  {r.buyHoldReturnPct}%
                </td>
                <td className="px-3 py-2 text-right">
                  <span style={{ color: "var(--data-cleared)" }}>-{r.maxDrawdownPct}%</span> /{" "}
                  <span style={{ color: "var(--ink-muted)" }}>-{r.buyHoldMaxDrawdownPct}%</span>
                </td>
                <td className="px-3 py-2 text-right">
                  {r.sharpeRatio} / {r.sortinoRatio}
                </td>
                <td className="px-3 py-2 text-right">{r.psrPct}%</td>
                <td className="px-3 py-2 text-right">-{r.monteCarlo.p95MaxDdPct}%</td>
                <td className="px-3 py-2 text-right">{r.tradeCount}</td>
                <td className="px-3 py-2 text-[10px]">
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--bg-sunken)" }}>
                    {r.latestSignal.targetAlloc > 0 ? (
                      <ShieldCheck className="h-3 w-3" style={{ color: "var(--data-cleared)" }} />
                    ) : (
                      <Cpu className="h-3 w-3" style={{ color: "var(--ink-muted)" }} />
                    )}
                    {r.latestSignal.reason} ({Math.round(r.latestSignal.targetAlloc * 100)}%)
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
