"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type {
  MtfCurvePoint,
  MtfStressReport,
  StrategyTimeframe,
  StressCategory,
} from "@/lib/strategy/types";

const STRESS_CAT_LABELS: Record<StressCategory | "ALL", string> = {
  ALL: "All Scenarios",
  FLASH_CRASH_BLACK_SWAN: "Flash Crash / Black Swan",
  LIQUIDITY_SWEEP: "Liquidity Sweep",
  LONG_SHORT_SQUEEZE: "Long / Short Squeeze",
  PUMP_AND_DUMP: "Pump & Dump",
  BIG_NEWS_NFP_CPI_FOMC: "Big News (NFP/CPI/FOMC)",
};

function MtfGrowthSvg({ points }: { points: MtfCurvePoint[] }) {
  if (!points || points.length < 2) return null;
  const w = 660;
  const h = 210;
  const pad = 28;
  // Use log scale when B&H spans > 10x so both Strategy and B&H curves read cleanly
  const minRaw = Math.max(1, Math.min(...points.flatMap((p) => [p.strategyEq, p.buyHoldEq])));
  const maxRaw = Math.max(...points.flatMap((p) => [p.strategyEq, p.buyHoldEq]));
  const useLog = maxRaw / minRaw > 8;
  const tx = (v: number) => (useLog ? Math.log10(Math.max(1, v)) : v);
  const lo = tx(minRaw * 0.9);
  const hi = tx(maxRaw * 1.08);
  const rng = Math.max(0.01, hi - lo);
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((tx(v) - lo) / rng) * (h - pad * 2);
  const stratD = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.strategyEq).toFixed(1)}`).join(" ");
  const stratArea = `${stratD} L${x(points.length - 1).toFixed(1)},${(h - pad).toFixed(1)} L${pad},${(h - pad).toFixed(1)} Z`;
  const bhD = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.buyHoldEq).toFixed(1)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-52 w-full" role="img" aria-label="Multi-timeframe equity growth chart">
      {[0, 0.33, 0.66, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const rawV = useLog ? Math.pow(10, hi - t * rng) : hi - t * rng;
        return (
          <g key={t}>
            <line x1={pad} y1={py} x2={w - pad} y2={py} stroke="currentColor" strokeOpacity="0.12" strokeDasharray="3 4" />
            <text x={pad + 2} y={py - 4} fontSize="10" fill="currentColor" fillOpacity="0.58" fontFamily="monospace">
              ${rawV >= 1000 ? `${(rawV / 1000).toFixed(rawV >= 10000 ? 0 : 1)}k` : rawV.toFixed(0)}
            </text>
          </g>
        );
      })}
      <path d={stratArea} fill="var(--data-cleared)" fillOpacity="0.16" />
      <path d={bhD} fill="none" stroke="var(--ink-muted)" strokeWidth="1.5" strokeDasharray="5 4" />
      <path d={stratD} fill="none" stroke="var(--data-cleared)" strokeWidth="2.3" />
      <text x={pad} y={h - 6} fontSize="9.5" fill="currentColor" fillOpacity="0.55" fontFamily="monospace">
        {points[0].date}
      </text>
      <text x={w - pad} y={h - 6} textAnchor="end" fontSize="9.5" fill="currentColor" fillOpacity="0.55" fontFamily="monospace">
        {points[points.length - 1].date} {useLog ? "(log scale)" : ""}
      </text>
    </svg>
  );
}

function MtfDrawdownSvg({ points }: { points: MtfCurvePoint[] }) {
  if (!points || points.length < 2) return null;
  const w = 660;
  const h = 210;
  const pad = 28;
  const minDd = Math.min(-5, ...points.flatMap((p) => [p.strategyDdPct, p.buyHoldDdPct])) * 1.06;
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (dd: number) => pad + (dd / minDd) * (h - pad * 2);
  const bhArea =
    `M${x(0).toFixed(1)},${pad} ` +
    points.map((p, i) => `L${x(i).toFixed(1)},${y(p.buyHoldDdPct).toFixed(1)}`).join(" ") +
    ` L${x(points.length - 1).toFixed(1)},${pad} Z`;
  const stratLine = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.strategyDdPct).toFixed(1)}`).join(" ");
  const stratArea =
    `M${x(0).toFixed(1)},${pad} ` +
    points.map((p, i) => `L${x(i).toFixed(1)},${y(p.strategyDdPct).toFixed(1)}`).join(" ") +
    ` L${x(points.length - 1).toFixed(1)},${pad} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-52 w-full" role="img" aria-label="Multi-timeframe underwater drawdown chart">
      {[0, 0.33, 0.66, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const v = t * minDd;
        return (
          <g key={t}>
            <line x1={pad} y1={py} x2={w - pad} y2={py} stroke="currentColor" strokeOpacity="0.12" strokeDasharray="3 4" />
            <text x={pad + 2} y={py - 4} fontSize="10" fill="currentColor" fillOpacity="0.58" fontFamily="monospace">
              {v.toFixed(0)}%
            </text>
          </g>
        );
      })}
      <path d={bhArea} fill="var(--ink-muted)" fillOpacity="0.13" />
      <path d={stratArea} fill="var(--data-rejected)" fillOpacity="0.24" />
      <path d={stratLine} fill="none" stroke="var(--data-rejected)" strokeWidth="2.1" />
      <text x={pad} y={h - 6} fontSize="9.5" fill="currentColor" fillOpacity="0.55" fontFamily="monospace">
        {points[0].date}
      </text>
      <text x={w - pad} y={h - 6} textAnchor="end" fontSize="9.5" fill="currentColor" fillOpacity="0.55" fontFamily="monospace">
        {points[points.length - 1].date}
      </text>
    </svg>
  );
}

export function MtfStressSection() {
  const [report, setReport] = useState<MtfStressReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTf, setActiveTf] = useState<StrategyTimeframe>("1h");
  const [stressCat, setStressCat] = useState<StressCategory | "ALL">("ALL");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/data/mtf-stress-data.json", { cache: "force-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as MtfStressReport;
        if (active) setReport(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Failed to load MTF stress dataset");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const currentTf = useMemo(
    () => report?.timeframes.find((t) => t.timeframe === activeTf) ?? report?.timeframes[0] ?? null,
    [report, activeTf]
  );

  const filteredStress = useMemo(
    () => (report?.stressTests ?? []).filter((s) => stressCat === "ALL" || s.category === stressCat),
    [report, stressCat]
  );

  if (loading) {
    return (
      <div className="ledger-card mt-6 p-10 text-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
        Loading ~9.4-year 6-timeframe &amp; 5-category stress-test report...
      </div>
    );
  }

  if (error || !report || !currentTf) {
    return (
      <div
        className="ledger-card mt-6 p-6 font-mono text-xs"
        style={{ color: "var(--data-rejected)", borderColor: "var(--data-rejected)" }}
      >
        {error || "Multi-timeframe stress dataset unavailable."}
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-8">
      {/* Header Banner */}
      <section className="ledger-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest" style={{ color: "var(--action-primary)" }}>
              BINANCE DATA VISION OFFICIAL ARCHIVE {"|"} 0% VERCEL CPU {"|"} 0 CF CALLS
            </p>
            <h3 className="mt-1 font-display text-xl font-bold">
              Multi-Timeframe ({report.metadata.startDate} to {report.metadata.endDate}) &amp; Adversarial Stress Tests
            </h3>
            <p className="mt-1 font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
              {report.metadata.totalBtc1mBars.toLocaleString("en-US")} real 1-minute BTCUSDT bars ({report.metadata.btcMonthsLoaded} months, {report.metadata.yearsCovered} yrs) resampled to 1m/5m/15m/1h/4h/1d · {report.metadata.newsEventsInCalendar} NFP/CPI/FOMC events · SHA-256: {report.metadata.proofHash.slice(0, 16)}...
            </p>
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-xs">
            <span
              className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-bold"
              style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{report.metadata.passedStressScenarios}/{report.metadata.totalStressScenarios} STRESS PASS</span>
            </span>
          </div>
        </div>
      </section>

      {/* Section A: 6-Timeframe Interactive Charts */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
            <h4 className="font-display text-lg font-bold">6-Timeframe Historical Equity &amp; Drawdown</h4>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {report.timeframes.map((tf) => {
              const active = tf.timeframe === currentTf.timeframe;
              return (
                <button
                  key={tf.timeframe}
                  type="button"
                  onClick={() => setActiveTf(tf.timeframe)}
                  className="rounded px-3 py-1.5 font-mono text-xs font-bold uppercase transition-colors"
                  style={{
                    backgroundColor: active ? "var(--action-primary)" : "var(--bg-surface)",
                    color: active ? "var(--on-action-primary)" : "var(--ink-secondary)",
                    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-hairline)",
                  }}
                >
                  {tf.timeframe} ({tf.barsAnalyzed >= 10000 ? `${Math.round(tf.barsAnalyzed / 1000)}k` : tf.barsAnalyzed})
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4 lg:grid-cols-6">
          <div className="ledger-card p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>NET RETURN ({currentTf.timeframe})</span>
            <strong className="mt-1 block text-base" style={{ color: currentTf.netReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
              {currentTf.netReturnPct >= 0 ? "+" : ""}{currentTf.netReturnPct}%
            </strong>
          </div>
          <div className="ledger-card p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>CAGR / B&amp;H</span>
            <strong className="mt-1 block text-base">{currentTf.cagrPct}%</strong>
          </div>
          <div className="ledger-card p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>MAX DD VS B&amp;H</span>
            <strong className="mt-1 block text-base" style={{ color: "var(--data-cleared)" }}>
              -{currentTf.maxDrawdownPct}% <span className="text-[10px] font-normal" style={{ color: "var(--ink-muted)" }}>vs -{currentTf.buyHoldMaxDrawdownPct}%</span>
            </strong>
          </div>
          <div className="ledger-card p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>SHARPE / SORTINO</span>
            <strong className="mt-1 block text-base">{currentTf.sharpeRatio} / {currentTf.sortinoRatio}</strong>
          </div>
          <div className="ledger-card p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>TRADES / WIN RATE</span>
            <strong className="mt-1 block text-base">{currentTf.tradeCount.toLocaleString("en-US")} / {currentTf.winRatePct}%</strong>
          </div>
          <div className="ledger-card p-3">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>GUARDS TRIGGERED</span>
            <strong className="mt-1 block text-base" style={{ color: "var(--data-telemetry)" }}>{currentTf.guardsTriggeredCount.toLocaleString("en-US")}</strong>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="ledger-card p-4">
            <div className="mb-1 flex items-center justify-between font-mono text-[11px]">
              <span className="font-bold">BTCUSDT {currentTf.timeframe} Equity Growth ({currentTf.startDate} - {currentTf.endDate})</span>
              <span style={{ color: "var(--data-cleared)" }}>Bot vs B&amp;H</span>
            </div>
            <MtfGrowthSvg points={currentTf.monthlyCurve} />
          </div>
          <div className="ledger-card p-4">
            <div className="mb-1 flex items-center justify-between font-mono text-[11px]">
              <span className="font-bold">Underwater Drawdown ({currentTf.timeframe})</span>
              <span style={{ color: "var(--data-rejected)" }}>Max -{currentTf.maxDrawdownPct}% vs -{currentTf.buyHoldMaxDrawdownPct}%</span>
            </div>
            <MtfDrawdownSvg points={currentTf.monthlyCurve} />
          </div>
        </div>

        {/* 6-Timeframe Summary Table */}
        <div className="ledger-card overflow-x-auto">
          <table className="w-full min-w-[760px] text-left font-mono text-xs tabular-nums">
            <thead>
              <tr
                className="border-b text-[10px] uppercase"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-sunken)", color: "var(--ink-muted)" }}
              >
                <th className="px-3 py-2.5">TF</th>
                <th className="px-3 py-2.5 text-right">Bars</th>
                <th className="px-3 py-2.5">Range</th>
                <th className="px-3 py-2.5 text-right">Bot Return</th>
                <th className="px-3 py-2.5 text-right">CAGR</th>
                <th className="px-3 py-2.5 text-right">Max DD</th>
                <th className="px-3 py-2.5 text-right">B&amp;H DD</th>
                <th className="px-3 py-2.5 text-right">Sharpe</th>
                <th className="px-3 py-2.5 text-right">Trades</th>
                <th className="px-3 py-2.5 text-right">Fee+Slip Drag</th>
                <th className="px-3 py-2.5 text-right">Guards</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {report.timeframes.map((tf) => (
                <tr key={tf.timeframe} className={tf.timeframe === currentTf.timeframe ? "bg-[var(--bg-sunken)]" : ""}>
                  <td className="px-3 py-2 font-bold uppercase">{tf.timeframe}</td>
                  <td className="px-3 py-2 text-right">{tf.barsAnalyzed.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-[10px]" style={{ color: "var(--ink-muted)" }}>{tf.startDate}..{tf.endDate}</td>
                  <td className="px-3 py-2 text-right font-bold" style={{ color: tf.netReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                    {tf.netReturnPct >= 0 ? "+" : ""}{tf.netReturnPct}%
                  </td>
                  <td className="px-3 py-2 text-right">{tf.cagrPct}%</td>
                  <td className="px-3 py-2 text-right" style={{ color: "var(--data-cleared)" }}>-{tf.maxDrawdownPct}%</td>
                  <td className="px-3 py-2 text-right" style={{ color: "var(--ink-muted)" }}>-{tf.buyHoldMaxDrawdownPct}%</td>
                  <td className="px-3 py-2 text-right">{tf.sharpeRatio}</td>
                  <td className="px-3 py-2 text-right">{tf.tradeCount.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-right">{tf.feeAndSlippageDragPct}%</td>
                  <td className="px-3 py-2 text-right" style={{ color: "var(--data-telemetry)" }}>{tf.guardsTriggeredCount.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section B: 5-Category Adversarial Stress-Test Scorecard */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4" style={{ color: "var(--data-challenged)" }} />
            <h4 className="font-display text-lg font-bold">Adversarial Stress-Test Scorecard (Baseline vs Protected)</h4>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(STRESS_CAT_LABELS) as Array<StressCategory | "ALL">).map((cat) => {
              const active = stressCat === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setStressCat(cat)}
                  className="rounded px-2.5 py-1 font-mono text-[10px] font-semibold"
                  style={{
                    backgroundColor: active ? "var(--action-primary)" : "var(--bg-surface)",
                    color: active ? "var(--on-action-primary)" : "var(--ink-secondary)",
                    border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-hairline)",
                  }}
                >
                  {STRESS_CAT_LABELS[cat]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ledger-card overflow-x-auto">
          <table className="w-full min-w-[820px] text-left font-mono text-xs tabular-nums">
            <thead>
              <tr
                className="border-b text-[10px] uppercase"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-sunken)", color: "var(--ink-muted)" }}
              >
                <th className="px-3 py-2.5">Scenario / Asset</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5 text-right">B&amp;H</th>
                <th className="px-3 py-2.5 text-right">Baseline Ret / DD</th>
                <th className="px-3 py-2.5 text-right">Protected Ret / DD</th>
                <th className="px-3 py-2.5 text-right">DD Saved</th>
                <th className="px-3 py-2.5 text-right">Guards</th>
                <th className="px-3 py-2.5">Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {filteredStress.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2.5">
                    <span className="block font-sans text-xs font-semibold">{s.title}</span>
                    <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {s.asset} · {s.barsTested.toLocaleString("en-US")} bars · {s.source}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[10px]">{s.category}</td>
                  <td className="px-3 py-2.5 text-right" style={{ color: s.buyHoldReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                    {s.buyHoldReturnPct >= 0 ? "+" : ""}{s.buyHoldReturnPct}%
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <span style={{ color: s.baseline.liquidated ? "var(--data-rejected)" : "var(--ink-secondary)" }}>
                      {s.baseline.liquidated ? "LIQ" : `${s.baseline.returnPct >= 0 ? "+" : ""}${s.baseline.returnPct}%`} / -{s.baseline.maxDrawdownPct}%
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-bold" style={{ color: s.protected.maxDrawdownPct <= s.baseline.maxDrawdownPct ? "var(--data-cleared)" : "var(--data-challenged)" }}>
                    {s.protected.returnPct >= 0 ? "+" : ""}{s.protected.returnPct}% / -{s.protected.maxDrawdownPct}%
                  </td>
                  <td className="px-3 py-2.5 text-right" style={{ color: s.ddSavedPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                    {s.ddSavedPct >= 0 ? "+" : ""}{s.ddSavedPct}%
                  </td>
                  <td className="px-3 py-2.5 text-right" style={{ color: "var(--data-telemetry)" }}>{s.protected.guardsTriggered}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: s.verdict === "PASS" ? "var(--data-cleared-bg)" : "var(--data-challenged-bg)",
                        color: s.verdict === "PASS" ? "var(--data-cleared)" : "var(--data-challenged)",
                      }}
                    >
                      {s.verdict === "PASS" ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                      <span>{s.verdict}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section C: Pre / Shock / Post Big News Matrix (NFP, CPI, FOMC) */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
          <h4 className="font-display text-lg font-bold">
            Big News Event Study: Pre-News / Release Shock / Post-News (NFP, CPI, FOMC, 2018-2026)
          </h4>
        </div>
        <div className="ledger-card overflow-x-auto">
          <table className="w-full min-w-[740px] text-left font-mono text-xs tabular-nums">
            <thead>
              <tr
                className="border-b text-[10px] uppercase"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-sunken)", color: "var(--ink-muted)" }}
              >
                <th className="px-3 py-2.5">Event</th>
                <th className="px-3 py-2.5">Phase / Window</th>
                <th className="px-3 py-2.5 text-right">1m Bars</th>
                <th className="px-3 py-2.5 text-right">Avg Bar Range</th>
                <th className="px-3 py-2.5 text-right">Base bps/bar</th>
                <th className="px-3 py-2.5 text-right">Shield bps/bar</th>
                <th className="px-3 py-2.5">News-Shield Action</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {report.newsMatrix.map((n) => (
                <tr key={`${n.eventType}-${n.phase}`}>
                  <td className="px-3 py-2 font-bold">{n.eventType}</td>
                  <td className="px-3 py-2">
                    <span className="font-semibold">{n.phase}</span>{" "}
                    <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>({n.windowLabel})</span>
                  </td>
                  <td className="px-3 py-2 text-right">{n.barsAnalyzed.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-right" style={{ color: n.phase === "SHOCK" ? "var(--data-rejected)" : "var(--ink-secondary)" }}>
                    {n.avgBarVolatilityBps} bps
                  </td>
                  <td className="px-3 py-2 text-right">{n.baselineAvgReturnBpsPerBar}</td>
                  <td className="px-3 py-2 text-right font-bold" style={{ color: "var(--data-cleared)" }}>
                    {n.shieldAvgReturnBpsPerBar}
                  </td>
                  <td className="px-3 py-2 text-[10px]">{n.shieldAction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section D: Multi-Asset Cross-Check (1h/4h/1d) */}
      <section className="space-y-3">
        <h4 className="font-display text-lg font-bold">
          Multi-Asset Cross-Check (ETH, SOL, DOGE, PEPE, EURUSD Proxy, USDC)
        </h4>
        <div className="ledger-card overflow-x-auto">
          <table className="w-full min-w-[740px] text-left font-mono text-xs tabular-nums">
            <thead>
              <tr
                className="border-b text-[10px] uppercase"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-sunken)", color: "var(--ink-muted)" }}
              >
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">TF</th>
                <th className="px-3 py-2 text-right">Bars</th>
                <th className="px-3 py-2">Range</th>
                <th className="px-3 py-2 text-right">Bot Ret</th>
                <th className="px-3 py-2 text-right">B&amp;H Ret</th>
                <th className="px-3 py-2 text-right">Max DD</th>
                <th className="px-3 py-2 text-right">B&amp;H DD</th>
                <th className="px-3 py-2 text-right">Sharpe</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {report.multiAssetSummary.map((r) => (
                <tr key={`${r.sym}-${r.timeframe}`}>
                  <td className="px-3 py-2 font-bold">{r.sym} <span className="text-[10px] font-normal" style={{ color: "var(--ink-muted)" }}>({r.assetClass})</span></td>
                  <td className="px-3 py-2 uppercase">{r.timeframe}</td>
                  <td className="px-3 py-2 text-right">{r.barsAnalyzed.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-[10px]" style={{ color: "var(--ink-muted)" }}>{r.startDate}..{r.endDate}</td>
                  <td className="px-3 py-2 text-right font-bold" style={{ color: r.netReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                    {r.netReturnPct >= 0 ? "+" : ""}{r.netReturnPct}%
                  </td>
                  <td className="px-3 py-2 text-right" style={{ color: "var(--ink-muted)" }}>
                    {r.buyHoldReturnPct >= 0 ? "+" : ""}{r.buyHoldReturnPct}%
                  </td>
                  <td className="px-3 py-2 text-right" style={{ color: "var(--data-cleared)" }}>-{r.maxDrawdownPct}%</td>
                  <td className="px-3 py-2 text-right" style={{ color: "var(--ink-muted)" }}>-{r.buyHoldMaxDrawdownPct}%</td>
                  <td className="px-3 py-2 text-right">{r.sharpeRatio}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
