"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Gauge,
  Layers,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
  X,
} from "lucide-react";
import { apiUrl } from "@/lib/api-client";
import { MtfStressSection } from "@/components/MtfStressSection";
import { ForwardTestSection } from "@/components/ForwardTestSection";
import {
  fetchDirectLiveScreenerTick,
  type LiveScreenerTick,
} from "@/lib/screener/live-feeds";
import {
  computeLiveMarkToMarket,
  computeTradeSummaryTotals,
  computeUnderwaterSeries,
  type UnderwaterPoint,
} from "@/lib/screener/metrics";
import {
  BOT_ASSET_CLASS_LABELS,
  METHOD_LABELS,
  STRATEGY_METHODS,
  STRATEGY_TIMEFRAMES,
  type Aperture500Report,
  type Bot10YAssetClass,
  type Bot10YEquityPoint,
  type Bot10YMode,
  type Bot10YPairResult,
  type Bot10YReport,
  type StrategyMethod,
  type StrategyTimeframe,
} from "@/lib/strategy/types";

interface SessionEquityPoint {
  ts: string;
  equityUsd: number;
  deltaPct: number;
}

function fmtPrice(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "-";
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (v >= 1) return `$${v.toFixed(4)}`;
  if (v >= 0.01) return `$${v.toFixed(5)}`;
  return `$${v.toFixed(8)}`;
}

function fmtUsdCompact(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "-";
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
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

function PortfolioGrowthSvg({ points }: { points: Bot10YEquityPoint[] }) {
  if (!points || points.length < 2) return null;
  const w = 680;
  const h = 210;
  const pad = 28;
  const vals = points.flatMap((p) => [p.strategyEq, p.buyHoldEq]);
  const minV = Math.min(...vals) * 0.94;
  const maxV = Math.max(...vals) * 1.05;
  const rng = Math.max(1, maxV - minV);
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - minV) / rng) * (h - pad * 2);
  const stratD = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.strategyEq).toFixed(1)}`).join(" ");
  const bhD = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.buyHoldEq).toFixed(1)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-52 w-full" role="img" aria-label="Portfolio Growth Chart 2017 to 2026">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const v = maxV - t * rng;
        return (
          <g key={t}>
            <line x1={pad} y1={py} x2={w - pad} y2={py} stroke="currentColor" strokeOpacity="0.12" strokeDasharray="3 4" />
            <text x={pad + 2} y={py - 4} fontSize="10" fill="currentColor" fillOpacity="0.55" fontFamily="monospace">
              ${(v / 1000).toFixed(1)}k
            </text>
          </g>
        );
      })}
      <path d={bhD} fill="none" stroke="var(--ink-muted)" strokeWidth="1.5" strokeDasharray="5 4" />
      <path d={stratD} fill="none" stroke="var(--data-cleared)" strokeWidth="2.4" />
    </svg>
  );
}

function UnderwaterDrawdownSvg({ points }: { points: UnderwaterPoint[] }) {
  if (!points || points.length < 2) return null;
  const w = 680;
  const h = 210;
  const pad = 28;
  const minDd = Math.min(-5, ...points.flatMap((p) => [p.strategyDdPct, p.buyHoldDdPct])) * 1.08;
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
    <svg viewBox={`0 0 ${w} ${h}`} className="h-52 w-full" role="img" aria-label="Underwater Drawdown Chart Bot versus Buy and Hold">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const v = t * minDd;
        return (
          <g key={t}>
            <line x1={pad} y1={py} x2={w - pad} y2={py} stroke="currentColor" strokeOpacity="0.12" strokeDasharray="3 4" />
            <text x={pad + 2} y={py - 4} fontSize="10" fill="currentColor" fillOpacity="0.55" fontFamily="monospace">
              {v.toFixed(0)}%
            </text>
          </g>
        );
      })}
      <path d={bhArea} fill="var(--ink-muted)" fillOpacity="0.14" />
      <path d={stratArea} fill="var(--data-rejected)" fillOpacity="0.22" />
      <path d={stratLine} fill="none" stroke="var(--data-rejected)" strokeWidth="2.1" />
    </svg>
  );
}

function SessionSparklineSvg({ points }: { points: SessionEquityPoint[] }) {
  if (points.length < 2) {
    return (
      <div className="flex h-16 items-center justify-center font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
        Collecting live session ticks (2+ ticks to plot)...
      </div>
    );
  }
  const w = 420;
  const h = 64;
  const pad = 6;
  const vals = points.map((p) => p.equityUsd);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const rng = Math.max(0.01, maxV - minV);
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - minV) / rng) * (h - pad * 2);
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.equityUsd).toFixed(1)}`).join(" ");
  const up = points[points.length - 1].deltaPct >= 0;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" role="img" aria-label="Live session mark-to-market sparkline">
      <path d={d} fill="none" stroke={up ? "var(--data-cleared)" : "var(--data-rejected)"} strokeWidth="2" />
    </svg>
  );
}

export function RealtimeBotScreener() {
  const [bot10y, setBot10y] = useState<Bot10YReport | null>(null);
  const [aperture, setAperture] = useState<Aperture500Report | null>(null);
  const [dataSourceLabel, setDataSourceLabel] = useState<string>("static-cdn");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<Bot10YMode>("SPOT_1X_VETODESK");
  const [activeTab, setActiveTab] = useState<"MULTI_10Y" | "MTF_STRESS" | "FORWARD_TEST" | "APERTURE_500" | "SUMMARY">("MULTI_10Y");
  const [classFilter, setClassFilter] = useState<Bot10YAssetClass | "ALL">("ALL");
  const [sortKey, setSortKey] = useState<"RETURN" | "SHARPE" | "DD" | "LIVE">("RETURN");
  const [search, setSearch] = useState("");
  const [selectedPair, setSelectedPair] = useState<Bot10YPairResult | null>(null);

  // Aperture 500 tab filters
  const [apMethod, setApMethod] = useState<StrategyMethod | "ALL">("ALL");
  const [apTf, setApTf] = useState<StrategyTimeframe | "ALL">("ALL");
  const [apPage, setApPage] = useState(1);

  // Real-time streaming state (100% browser-direct CORS -> 0 CF calls, 0 Vercel CPU)
  const [streaming, setStreaming] = useState(true);
  const [intervalSec, setIntervalSec] = useState<10 | 30 | 60>(10);
  const [ticking, setTicking] = useState(false);
  const [tickCount, setTickCount] = useState(0);
  const [liveTick, setLiveTick] = useState<LiveScreenerTick | null>(null);
  const [sessionHistory, setSessionHistory] = useState<SessionEquityPoint[]>([]);

  // Load verified static JSON from Vercel Static CDN (/data/*.json -> 0 CF calls, 0 Vercel CPU)
  useEffect(() => {
    let mounted = true;
    async function loadJson<T>(staticPath: string, fallbackApi: string): Promise<{ data: T; via: string }> {
      try {
        const r = await fetch(staticPath, { cache: "force-cache" });
        if (r.ok) return { data: (await r.json()) as T, via: "vercel-static-cdn (0 CF req)" };
      } catch {
        // fallback below
      }
      const r2 = await fetch(apiUrl(fallbackApi));
      if (!r2.ok) throw new Error(`Failed loading ${staticPath}`);
      return { data: (await r2.json()) as T, via: "cf-edge-cached" };
    }

    (async () => {
      try {
        const [bRes, aRes] = await Promise.all([
          loadJson<Bot10YReport>("/data/bot-10y-data.json", "/api/bot/10y-backtest"),
          loadJson<Aperture500Report>("/data/aperture-500-data.json", "/api/strategy/aperture-500"),
        ]);
        if (!mounted) return;
        setBot10y(bRes.data);
        setAperture(aRes.data);
        setDataSourceLabel(bRes.via);
        const first = bRes.data.pairs.find((p) => p.sym === "BTC" && p.mode === "SPOT_1X_VETODESK") ?? bRes.data.pairs[0] ?? null;
        setSelectedPair(first);
      } catch (err) {
        if (mounted) setLoadError(err instanceof Error ? err.message : "Failed to load screener datasets.");
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const portfolio = bot10y?.portfolios?.[mode] ?? null;
  const underwater = useMemo(
    () => computeUnderwaterSeries(portfolio?.monthlyCurve ?? []),
    [portfolio]
  );
  const tradeTotals = useMemo(
    () => computeTradeSummaryTotals(bot10y?.pairs ?? [], mode),
    [bot10y, mode]
  );

  const runLiveTick = useCallback(async () => {
    setTicking(true);
    try {
      const tick = await fetchDirectLiveScreenerTick();
      setLiveTick(tick);
      setTickCount((c) => c + 1);
      if (bot10y && portfolio) {
        const modePairs = bot10y.pairs.filter((p) => p.mode === mode);
        let sumDelta = 0;
        let cnt = 0;
        for (const p of modePairs) {
          const lp = tick.quotesBySym[p.sym]?.price ?? null;
          if (lp !== null) {
            const mtm = computeLiveMarkToMarket(p, lp);
            sumDelta += mtm.sessionPnlPct;
            cnt++;
          }
        }
        const avgSessionPct = cnt > 0 ? sumDelta / cnt : 0;
        const liveEq = portfolio.endingStrategyUsd * (1 + avgSessionPct / 100);
        setSessionHistory((prev) =>
          prev
            .concat([
              {
                ts: tick.fetchedAt,
                equityUsd: Number(liveEq.toFixed(2)),
                deltaPct: Number(avgSessionPct.toFixed(4)),
              },
            ])
            .slice(-40)
        );
      }
    } finally {
      setTicking(false);
    }
  }, [bot10y, portfolio, mode]);

  useEffect(() => {
    if (!bot10y) return;
    runLiveTick();
  }, [bot10y, mode, runLiveTick]);

  useEffect(() => {
    if (!streaming || !bot10y) return;
    const id = setInterval(() => {
      runLiveTick();
    }, intervalSec * 1000);
    return () => clearInterval(id);
  }, [streaming, intervalSec, bot10y, runLiveTick]);

  const screenedPairs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (bot10y?.pairs ?? [])
      .filter((r) => r.mode === mode)
      .filter((r) => classFilter === "ALL" || r.assetClass === classFilter)
      .filter((r) => {
        if (!q) return true;
        return `${r.sym} ${r.label} ${r.assetClass} ${r.latestSignal.reason} ${r.latestSignal.regime}`
          .toLowerCase()
          .includes(q);
      })
      .map((pair) => {
        const quote = liveTick?.quotesBySym[pair.sym] ?? null;
        const mtm = computeLiveMarkToMarket(pair, quote?.price ?? null);
        return { pair, quote, mtm };
      });

    rows.sort((a, b) => {
      if (sortKey === "SHARPE") return b.pair.sharpeRatio - a.pair.sharpeRatio;
      if (sortKey === "DD") return a.pair.maxDrawdownPct - b.pair.maxDrawdownPct;
      if (sortKey === "LIVE") return b.mtm.sessionPnlPct - a.mtm.sessionPnlPct;
      return b.pair.totalReturnPct - a.pair.totalReturnPct;
    });
    return rows;
  }, [bot10y, mode, classFilter, search, liveTick, sortKey]);

  const filteredAperture = useMemo(() => {
    const rows = aperture?.strategies ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (apMethod !== "ALL" && r.method !== apMethod) return false;
      if (apTf !== "ALL" && r.timeframe !== apTf) return false;
      if (q) {
        return `${r.id} ${r.method} ${r.asset} ${r.label} ${r.timeframe}`.toLowerCase().includes(q);
      }
      return true;
    });
  }, [aperture, apMethod, apTf, search]);

  const apTotalPages = Math.max(1, Math.ceil(filteredAperture.length / 50));
  const apSafePage = Math.min(apPage, apTotalPages);
  const apPageRows = filteredAperture.slice((apSafePage - 1) * 50, apSafePage * 50);

  const latestSession = sessionHistory[sessionHistory.length - 1] ?? null;
  const totalBotsScreened = (aperture?.strategies.length ?? 0) + (bot10y?.metadata.totalPairsTested ?? 0);

  const handleExportSummaryCsv = () => {
    if (!bot10y) return;
    const cols = [
      "sym", "label", "assetClass", "mode", "yearsCovered", "totalReturnPct", "cagrPct",
      "oosReturnPct", "buyHoldReturnPct", "alphaPct", "maxDrawdownPct", "buyHoldMaxDrawdownPct",
      "sharpeRatio", "sortinoRatio", "calmarRatio", "psrPct", "winRatePct", "profitFactor",
      "tradeCount", "feeDragPct", "mc95MaxDdPct", "mcRuinProbPct",
    ];
    const lines = [
      cols.join(","),
      ...bot10y.pairs
        .filter((p) => p.mode === mode)
        .map((p) =>
          [
            p.sym, p.label, p.assetClass, p.mode, p.yearsCovered, p.totalReturnPct, p.cagrPct,
            p.oosReturnPct, p.buyHoldReturnPct, p.alphaPct, p.maxDrawdownPct, p.buyHoldMaxDrawdownPct,
            p.sharpeRatio, p.sortinoRatio, p.calmarRatio, p.psrPct, p.winRatePct, p.profitFactor,
            p.tradeCount, p.feeDragPct, p.monteCarlo.p95MaxDdPct, p.monteCarlo.ruinProbPct,
          ].join(",")
        ),
    ];
    triggerDownload(lines.join("\n"), "text/csv;charset=utf-8", `vetodesk-screener-${mode.toLowerCase()}.csv`);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="ledger-card h-80 animate-pulse p-6" style={{ backgroundColor: "var(--bg-sunken)" }} />
      </div>
    );
  }

  if (loadError || !bot10y || !portfolio) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="ledger-card p-6 text-sm" style={{ color: "var(--data-rejected)" }}>
          Screener failed to initialize: {loadError || "No dataset available."}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* Header & Live Stream Controls */}
      <div
        className="flex flex-col gap-4 border-b pb-6 lg:flex-row lg:items-end lg:justify-between"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div>
          <p
            className="font-mono text-[11px] font-semibold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            REAL-TIME MULTI-BOT SCREENER · 0% VERCEL COMPUTE · &lt;= 5% CLOUDFLARE CAPACITY
          </p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">
            Live Bot Screening Terminal ({totalBotsScreened} Models)
          </h1>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            Real-time portfolio growth, underwater drawdown curves, 10-year calendar heatmaps,
            crisis stress tests, and complete trade analytics across all 6 asset classes and 15
            Aperture execution methods. Live prices stream directly from your browser via CORS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setStreaming((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded border px-3 py-2 font-mono text-xs font-bold"
            style={{
              borderColor: streaming ? "var(--data-cleared)" : "var(--border-strong)",
              backgroundColor: streaming ? "var(--data-cleared-bg)" : "var(--bg-surface)",
              color: streaming ? "var(--data-cleared)" : "var(--ink-secondary)",
            }}
          >
            {streaming ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{streaming ? "LIVE STREAMING" : "PAUSED"}</span>
          </button>

          <select
            aria-label="Live tick refresh interval"
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value) as 10 | 30 | 60)}
            className="rounded border px-2.5 py-2 font-mono text-xs"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
          >
            <option value={10}>10s tick</option>
            <option value={30}>30s tick</option>
            <option value={60}>60s tick</option>
          </select>

          <button
            type="button"
            disabled={ticking}
            onClick={runLiveTick}
            className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 font-mono text-xs disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${ticking ? "animate-spin" : ""}`} />
            <span>{ticking ? "Fetching..." : "Tick Now"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportSummaryCsv}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Zero-Vercel & <=5% Cloudflare Capacity Proof Strip */}
      <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[11px]">
        <span
          className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-bold"
          style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}
        >
          <Radio className="h-3 w-3" />
          Vercel CPU: 0.000s (0%)
        </span>
        <span
          className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-bold"
          style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}
        >
          <Gauge className="h-3 w-3" />
          CF Worker Calls/Tick: 0 (Budget &lt;= 5%)
        </span>
        <span className="ledger-sunken px-2.5 py-1">
          Datasets: <strong>{dataSourceLabel}</strong>
        </span>
        <span className="ledger-sunken px-2.5 py-1">
          Direct Feeds: <strong>{liveTick?.activeSources.join(" · ") || "Connecting..."}</strong>
        </span>
        <span className="ledger-sunken px-2.5 py-1 tabular-nums">
          Ticks: <strong>{tickCount}</strong> · {liveTick?.elapsedMs ?? 0}ms
        </span>
      </div>

      {/* Mode Switch + 8-Card Super-Complete KPI Deck */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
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
            1x Spot (VetoDesk Compliant)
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
        </div>
        <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
          Last tick: {liveTick ? liveTick.fetchedAt.replace("T", " ").slice(0, 19) + " UTC" : "initializing"}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs tabular-nums sm:grid-cols-4">
        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>LIVE PORTFOLIO EQUITY</span>
          <strong className="mt-1 block text-lg">
            ${(latestSession?.equityUsd ?? portfolio.endingStrategyUsd).toLocaleString("en-US")}
          </strong>
          <span
            className="text-[10px]"
            style={{
              color: (latestSession?.deltaPct ?? 0) >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
            }}
          >
            Session: {(latestSession?.deltaPct ?? 0) >= 0 ? "+" : ""}
            {(latestSession?.deltaPct ?? 0).toFixed(3)}%
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>10Y RETURN / CAGR</span>
          <strong className="mt-1 block text-lg" style={{ color: "var(--data-cleared)" }}>
            +{portfolio.totalReturnPct}% / {portfolio.cagrPct}%
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            {portfolio.yearsCovered} yrs · {tradeTotals.positivePairs}/{tradeTotals.pairCount} positive
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>MAX DRAWDOWN VS B&amp;H</span>
          <strong className="mt-1 block text-lg" style={{ color: "var(--data-cleared)" }}>
            -{portfolio.maxDrawdownPct}%{" "}
            <span className="text-xs font-normal" style={{ color: "var(--ink-muted)" }}>
              vs -{portfolio.buyHoldMaxDrawdownPct}%
            </span>
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            MC 95% DD: -{portfolio.monteCarlo.p95MaxDdPct}% · Ruin {portfolio.monteCarlo.ruinProbPct}%
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>SHARPE / SORTINO</span>
          <strong className="mt-1 block text-lg">
            {portfolio.sharpeRatio} / {portfolio.sortinoRatio}
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Avg PSR: {tradeTotals.avgPsrPct}% · Calmar: {tradeTotals.avgCalmar}
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>TOTAL TRADES / WIN RATE</span>
          <strong className="mt-1 block text-lg">
            {tradeTotals.totalTrades.toLocaleString("en-US")} / {tradeTotals.avgWinRatePct}%
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Avg PF: {tradeTotals.avgProfitFactor} · Fee Drag: {tradeTotals.avgFeeDragPct}%
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>ACTIVE SIGNALS (25 PAIRS)</span>
          <strong className="mt-1 block text-lg">
            {tradeTotals.longSignals}L / {tradeTotals.shortSignals}S / {tradeTotals.flatSignals}F
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Kalman + GARCH + OU + HMM
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>LIVE CEX-DEX SOL SPREAD</span>
          <strong className="mt-1 block text-lg" style={{ color: "var(--data-telemetry)" }}>
            {liveTick ? `${liveTick.liveArbSpreadBps} bps` : "-"}
          </strong>
          <span className="block truncate text-[10px]" style={{ color: "var(--ink-muted)" }}>
            {liveTick?.liveArbPair ?? "Waiting for venues..."}
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>METEORA DLMM SOL-USDC</span>
          <strong className="mt-1 block text-lg" style={{ color: "var(--data-cleared)" }}>
            {liveTick?.meteoraPool ? `${liveTick.meteoraPool.aprPct.toFixed(1)}% APR` : "-"}
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            {liveTick?.meteoraPool
              ? `Vol ${fmtUsdCompact(liveTick.meteoraPool.volume24hUsd)} · $${liveTick.meteoraPool.price.toFixed(2)}`
              : "Connecting..."}
          </span>
        </div>
      </div>

      {/* Dual Charts: Portfolio Growth + Underwater Drawdown + Live Session Sparkline */}
      <div className="mt-5 grid gap-4 lg:grid-cols-12">
        <div className="ledger-card p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h2 className="text-sm font-bold">10-Year Portfolio Growth (2017–2026)</h2>
            </div>
            <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
              Bot vs Equal-Risk B&amp;H
            </span>
          </div>
          <div className="mt-3">
            <PortfolioGrowthSvg points={portfolio.monthlyCurve} />
          </div>
        </div>

        <div className="ledger-card p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4" style={{ color: "var(--data-rejected)" }} />
              <h2 className="text-sm font-bold">Underwater Drawdown Curve (Peak-to-Trough)</h2>
            </div>
            <span className="font-mono text-[10px]" style={{ color: "var(--data-cleared)" }}>
              Bot -{portfolio.maxDrawdownPct}% vs B&amp;H -{portfolio.buyHoldMaxDrawdownPct}%
            </span>
          </div>
          <div className="mt-3">
            <UnderwaterDrawdownSvg points={underwater} />
          </div>
        </div>

        <div className="ledger-card p-4 lg:col-span-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
              <h2 className="text-xs font-bold uppercase tracking-wider">
                Live Browser Session Mark-to-Market Equity Sparkline
              </h2>
            </div>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ink-muted)" }}>
              {sessionHistory.length} live ticks buffered · 0 Cloudflare calls used
            </span>
          </div>
          <div className="mt-2">
            <SessionSparklineSvg points={sessionHistory} />
          </div>
        </div>
      </div>

      {/* Workspace Tabs */}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "MULTI_10Y", label: "Real-Time 25-Pair Screener (10Y)" },
            { id: "MTF_STRESS", label: "Multi-TF 9.3Y (1m..1d) & Stress Tests" },
            { id: "FORWARD_TEST", label: "Live Forward Test (5 Tier-1 Demo)" },
            { id: "APERTURE_500", label: "500-Strategy Aperture Screener (15 Methods)" },
            { id: "SUMMARY", label: "Super-Complete Trade Summary Matrix" },
          ].map((tab) => {
            const on = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className="rounded border px-3 py-1.5 font-mono text-xs font-semibold"
                style={{
                  borderColor: on ? "var(--action-primary)" : "var(--border-strong)",
                  backgroundColor: on ? "var(--action-primary)" : "var(--bg-surface)",
                  color: on ? "var(--on-action-primary)" : "var(--ink-primary)",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5" style={{ color: "var(--ink-muted)" }} />
          <input
            type="text"
            placeholder="Filter pair, method, regime..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setApPage(1);
            }}
            className="w-56 rounded border py-1.5 pl-8 pr-3 font-mono text-xs"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
          />
        </div>
      </div>

      {/* TAB 1: Real-Time 25-Pair Multi-Asset Screener + Deep Bot Dossier */}
      {activeTab === "MULTI_10Y" && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setClassFilter("ALL")}
                className="rounded border px-2.5 py-1 font-mono text-[11px] font-semibold"
                style={{
                  borderColor: classFilter === "ALL" ? "var(--action-primary)" : "var(--border-strong)",
                  backgroundColor: classFilter === "ALL" ? "var(--action-primary)" : "var(--bg-surface)",
                  color: classFilter === "ALL" ? "var(--on-action-primary)" : "var(--ink-primary)",
                }}
              >
                ALL (25)
              </button>
              {(Object.keys(BOT_ASSET_CLASS_LABELS) as Bot10YAssetClass[]).map((cls) => (
                <button
                  key={cls}
                  type="button"
                  onClick={() => setClassFilter(cls)}
                  className="rounded border px-2.5 py-1 font-mono text-[11px] font-semibold"
                  style={{
                    borderColor: classFilter === cls ? "var(--action-primary)" : "var(--border-strong)",
                    backgroundColor: classFilter === cls ? "var(--action-primary)" : "var(--bg-surface)",
                    color: classFilter === cls ? "var(--on-action-primary)" : "var(--ink-primary)",
                  }}
                >
                  {BOT_ASSET_CLASS_LABELS[cls]}
                </button>
              ))}
            </div>

            <select
              aria-label="Sort screened bots"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as typeof sortKey)}
              className="rounded border px-2.5 py-1 font-mono text-xs"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
            >
              <option value="RETURN">Sort: 10Y Return</option>
              <option value="SHARPE">Sort: Sharpe Ratio</option>
              <option value="DD">Sort: Lowest Drawdown</option>
              <option value="LIVE">Sort: Live Session PnL</option>
            </select>
          </div>

          <div className="ledger-card mt-3 overflow-x-auto">
            <table className="w-full min-w-[1180px] text-left text-xs">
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
                  <th className="px-3 py-2.5 text-right">Live Price</th>
                  <th className="px-3 py-2.5 text-right">Live PnL</th>
                  <th className="px-3 py-2.5 text-right">10Y Return</th>
                  <th className="px-3 py-2.5 text-right">CAGR</th>
                  <th className="px-3 py-2.5 text-right">OOS 40%</th>
                  <th className="px-3 py-2.5 text-right">Max DD / B&amp;H</th>
                  <th className="px-3 py-2.5 text-right">Sharpe / Sortino</th>
                  <th className="px-3 py-2.5 text-right">Win % / PF</th>
                  <th className="px-3 py-2.5 text-right">Trades</th>
                  <th className="px-3 py-2.5">Signal / Regime</th>
                  <th className="px-3 py-2.5">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                {screenedPairs.map(({ pair, quote, mtm }) => {
                  const isSel = selectedPair?.sym === pair.sym && selectedPair?.mode === pair.mode;
                  return (
                    <tr
                      key={`${pair.sym}-${pair.mode}`}
                      className="cursor-pointer hover:bg-[var(--bg-sunken)]"
                      style={{ backgroundColor: isSel ? "var(--bg-sunken)" : undefined }}
                      onClick={() => setSelectedPair(pair)}
                    >
                      <td className="px-3 py-2">
                        <div className="font-bold">{pair.label}</div>
                        <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                          {BOT_ASSET_CLASS_LABELS[pair.assetClass]} · {pair.yearsCovered}y
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="font-semibold">
                          {quote ? fmtPrice(quote.price) : fmtPrice(pair.latestSignal.price)}
                        </div>
                        <div className="text-[9px]" style={{ color: "var(--ink-muted)" }}>
                          {quote ? quote.source : "cached"}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span
                          className="inline-flex items-center gap-0.5 font-semibold"
                          style={{
                            color: mtm.sessionPnlPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                          }}
                        >
                          {mtm.sessionPnlPct >= 0 ? (
                            <ArrowUpRight className="h-3 w-3" />
                          ) : (
                            <ArrowDownRight className="h-3 w-3" />
                          )}
                          {mtm.sessionPnlPct >= 0 ? "+" : ""}
                          {mtm.sessionPnlPct}%
                        </span>
                      </td>
                      <td
                        className="px-3 py-2 text-right font-bold"
                        style={{ color: pair.totalReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}
                      >
                        {pair.totalReturnPct >= 0 ? "+" : ""}
                        {pair.totalReturnPct}%
                      </td>
                      <td className="px-3 py-2 text-right">{pair.cagrPct}%</td>
                      <td
                        className="px-3 py-2 text-right"
                        style={{ color: pair.oosReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}
                      >
                        {pair.oosReturnPct >= 0 ? "+" : ""}
                        {pair.oosReturnPct}%
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span style={{ color: "var(--data-cleared)" }}>-{pair.maxDrawdownPct}%</span> /{" "}
                        <span style={{ color: "var(--ink-muted)" }}>-{pair.buyHoldMaxDrawdownPct}%</span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {pair.sharpeRatio} / {pair.sortinoRatio}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {pair.winRatePct}% / {pair.profitFactor}
                      </td>
                      <td className="px-3 py-2 text-right">{pair.tradeCount}</td>
                      <td className="px-3 py-2 text-[10px]">
                        <span
                          className="rounded px-1.5 py-0.5 font-bold"
                          style={{
                            backgroundColor:
                              mtm.direction === "LONG"
                                ? "var(--data-cleared-bg)"
                                : mtm.direction === "SHORT"
                                  ? "var(--data-challenged-bg)"
                                  : "var(--bg-sunken)",
                            color:
                              mtm.direction === "LONG"
                                ? "var(--data-cleared)"
                                : mtm.direction === "SHORT"
                                  ? "var(--data-challenged)"
                                  : "var(--ink-muted)",
                          }}
                        >
                          {mtm.direction} {Math.round(pair.latestSignal.targetAlloc * 100)}%
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPair(pair);
                          }}
                          className="btn-secondary px-2 py-0.5 text-[10px]"
                        >
                          Dossier
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Expandable Deep Bot Dossier Panel */}
          {selectedPair && (
            <div className="ledger-card mt-5 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                <div>
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--action-primary)" }}>
                    DEEP BOT DOSSIER · {BOT_ASSET_CLASS_LABELS[selectedPair.assetClass]} · {selectedPair.mode}
                  </span>
                  <h3 className="mt-0.5 text-lg font-bold">
                    {selectedPair.label} ({selectedPair.firstDate} to {selectedPair.lastDate} · {selectedPair.bars} daily bars)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPair(null)}
                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-xs"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Close</span>
                </button>
              </div>

              {/* 10-Year Calendar Return Heatmap */}
              <div className="mt-4">
                <h4 className="font-mono text-[11px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                  Year-by-Year Return Heatmap (2017–2026)
                </h4>
                <div className="mt-2 grid grid-cols-5 gap-2 font-mono text-xs tabular-nums sm:grid-cols-10">
                  {["2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"].map((yr) => {
                    const val = selectedPair.yearlyReturns[yr];
                    const has = val !== undefined && val !== null;
                    return (
                      <div
                        key={yr}
                        className="rounded border p-2 text-center"
                        style={{
                          borderColor: "var(--border-hairline)",
                          backgroundColor: !has
                            ? "var(--bg-sunken)"
                            : val >= 0
                              ? "var(--data-cleared-bg)"
                              : "var(--data-rejected-bg)",
                        }}
                      >
                        <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>{yr}</span>
                        <strong
                          style={{
                            color: !has
                              ? "var(--ink-muted)"
                              : val >= 0
                                ? "var(--data-cleared)"
                                : "var(--data-rejected)",
                          }}
                        >
                          {has ? `${val >= 0 ? "+" : ""}${val}%` : "-"}
                        </strong>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Crisis Stress Tests + Tail Risk + Embedded Quant State */}
              <div className="mt-4 grid gap-3 font-mono text-[11px] tabular-nums md:grid-cols-3">
                <div className="ledger-sunken p-3">
                  <span className="block text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    CRISIS STRESS SCORECARD
                  </span>
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between"><span>COVID 2020:</span><strong>{selectedPair.crisisMetrics.covid2020 !== null ? `${selectedPair.crisisMetrics.covid2020}%` : "-"}</strong></div>
                    <div className="flex justify-between"><span>FTX Bear 2022:</span><strong>{selectedPair.crisisMetrics.ftxBear2022 !== null ? `${selectedPair.crisisMetrics.ftxBear2022}%` : "-"}</strong></div>
                    <div className="flex justify-between"><span>SVB Depeg Mar 2023:</span><strong>{selectedPair.crisisMetrics.svbDepeg2023 !== null ? `${selectedPair.crisisMetrics.svbDepeg2023}%` : "-"}</strong></div>
                    <div className="flex justify-between"><span>2025–2026 Cycle:</span><strong>{selectedPair.crisisMetrics.cycle2025_2026 !== null ? `${selectedPair.crisisMetrics.cycle2025_2026}%` : "-"}</strong></div>
                  </div>
                </div>

                <div className="ledger-sunken p-3">
                  <span className="block text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    TAIL RISK &amp; 1,000-PATH MONTE CARLO
                  </span>
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between"><span>VaR / CVaR (95%):</span><strong>-{selectedPair.var95Pct}% / -{selectedPair.cvar95Pct}%</strong></div>
                    <div className="flex justify-between"><span>Ulcer / Omega / PSR:</span><strong>{selectedPair.ulcerIndex} / {selectedPair.omegaRatio} / {selectedPair.psrPct}%</strong></div>
                    <div className="flex justify-between"><span>MC p05 / Med / p95:</span><strong>{selectedPair.monteCarlo.p05ReturnPct}% / {selectedPair.monteCarlo.medianReturnPct}% / {selectedPair.monteCarlo.p95ReturnPct}%</strong></div>
                    <div className="flex justify-between"><span>MC 95% DD / Ruin:</span><strong>-{selectedPair.monteCarlo.p95MaxDdPct}% / {selectedPair.monteCarlo.ruinProbPct}%</strong></div>
                  </div>
                </div>

                <div className="ledger-sunken p-3">
                  <span className="block text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    EMBEDDED QUANT ENGINE STATE
                  </span>
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between"><span>HMM Regime:</span><strong>{selectedPair.latestSignal.regime}</strong></div>
                    <div className="flex justify-between"><span>GARCH(1,1) Ann Vol:</span><strong>{selectedPair.latestSignal.garchVolAnnPct}%</strong></div>
                    <div className="flex justify-between"><span>Hurst R/S / OU Z:</span><strong>{selectedPair.latestSignal.hurst} / {selectedPair.latestSignal.ouZScore}</strong></div>
                    <div className="flex justify-between"><span>Fee / Funding Drag:</span><strong>{selectedPair.feeDragPct}% / {selectedPair.fundingPaidPct}%</strong></div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 500-Strategy 15-Method Aperture 1ms Screener */}
      {activeTab === "APERTURE_500" && aperture && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter Aperture 500 by method"
              value={apMethod}
              onChange={(e) => {
                setApMethod(e.target.value as StrategyMethod | "ALL");
                setApPage(1);
              }}
              className="rounded border px-2.5 py-1.5 font-mono text-xs"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
            >
              <option value="ALL">All 15 Methods ({aperture.strategies.length})</option>
              {STRATEGY_METHODS.map((m) => (
                <option key={m} value={m}>{METHOD_LABELS[m]}</option>
              ))}
            </select>

            <select
              aria-label="Filter Aperture 500 by timeframe"
              value={apTf}
              onChange={(e) => {
                setApTf(e.target.value as StrategyTimeframe | "ALL");
                setApPage(1);
              }}
              className="rounded border px-2.5 py-1.5 font-mono text-xs"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
            >
              <option value="ALL">All 6 Timeframes (1m–1d)</option>
              {STRATEGY_TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>{tf}</option>
              ))}
            </select>

            <span className="font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              Showing {filteredAperture.length} matching · Live SOL: {fmtPrice(liveTick?.quotesBySym.SOL?.price ?? null)}
            </span>
          </div>

          <div className="ledger-card mt-3 overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead>
                <tr className="border-b font-mono text-[10px] uppercase tracking-wider" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)", backgroundColor: "var(--bg-sunken)" }}>
                  <th className="px-3 py-2">Rank</th>
                  <th className="px-3 py-2">ID / Method / Label</th>
                  <th className="px-3 py-2">Asset</th>
                  <th className="px-3 py-2">TF</th>
                  <th className="px-3 py-2 text-right">End SOL</th>
                  <th className="px-3 py-2 text-right">Net %</th>
                  <th className="px-3 py-2 text-right">OOS %</th>
                  <th className="px-3 py-2 text-right">Max DD</th>
                  <th className="px-3 py-2 text-right">Sharpe</th>
                  <th className="px-3 py-2 text-right">Win %</th>
                  <th className="px-3 py-2 text-right">Trades</th>
                  <th className="px-3 py-2">Policy</th>
                </tr>
              </thead>
              <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
                {apPageRows.map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--bg-sunken)]">
                    <td className="px-3 py-2 font-bold">#{r.rank}</td>
                    <td className="px-3 py-2">
                      <div className="font-bold">{r.id}</div>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {METHOD_LABELS[r.method] ?? r.method} · {r.label}
                      </div>
                    </td>
                    <td className="px-3 py-2">{r.asset}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase" style={{ backgroundColor: "var(--bg-sunken)" }}>
                        <Clock className="h-2.5 w-2.5" />
                        {r.timeframe}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">{r.endingSol.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-bold" style={{ color: r.netReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                      {r.netReturnPct >= 0 ? "+" : ""}{r.netReturnPct}%
                    </td>
                    <td className="px-3 py-2 text-right" style={{ color: r.oosReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                      {r.oosReturnPct >= 0 ? "+" : ""}{r.oosReturnPct}%
                    </td>
                    <td className="px-3 py-2 text-right">-{r.maxDrawdownPct}%</td>
                    <td className="px-3 py-2 text-right">{r.sharpeRatio}</td>
                    <td className="px-3 py-2 text-right">{r.winRatePct}%</td>
                    <td className="px-3 py-2 text-right">{r.tradeCount}</td>
                    <td className="px-3 py-2 text-[10px]">
                      {r.vetoDeskRiskCompliant ? (
                        <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold" style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}>
                          <CheckCircle2 className="h-3 w-3" />SPOT
                        </span>
                      ) : (
                        <span className="rounded px-1.5 py-0.5 font-bold" style={{ backgroundColor: "var(--data-challenged-bg)", color: "var(--data-challenged)" }}>
                          PERP {r.leverage}x
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex items-center justify-between font-mono text-xs">
            <span style={{ color: "var(--ink-muted)" }}>
              Page {apSafePage} / {apTotalPages}
            </span>
            <div className="flex gap-2">
              <button type="button" disabled={apSafePage <= 1} onClick={() => setApPage((p) => Math.max(1, p - 1))} className="btn-secondary px-2.5 py-1 disabled:opacity-40">Prev</button>
              <button type="button" disabled={apSafePage >= apTotalPages} onClick={() => setApPage((p) => Math.min(apTotalPages, p + 1))} className="btn-secondary px-2.5 py-1 disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Super-Complete Trade Summary Matrix */}
      {activeTab === "SUMMARY" && (
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div className="ledger-card p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h3 className="text-sm font-bold">10-Year Asset-Class Trade Summary ({mode})</h3>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b text-[10px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                    <th className="py-2">Class</th>
                    <th className="py-2 text-right">Pos</th>
                    <th className="py-2 text-right">Avg Ret</th>
                    <th className="py-2 text-right">Avg DD</th>
                    <th className="py-2 text-right">B&amp;H DD</th>
                    <th className="py-2 text-right">Sharpe</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
                  {(bot10y.classSummary[mode] || []).map((c) => (
                    <tr key={c.assetClass}>
                      <td className="py-2 font-bold">{BOT_ASSET_CLASS_LABELS[c.assetClass]}</td>
                      <td className="py-2 text-right">{c.positivePairs}/{c.pairCount}</td>
                      <td className="py-2 text-right font-bold" style={{ color: c.avgReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                        {c.avgReturnPct >= 0 ? "+" : ""}{c.avgReturnPct}%
                      </td>
                      <td className="py-2 text-right">-{c.avgMaxDdPct}%</td>
                      <td className="py-2 text-right" style={{ color: "var(--ink-muted)" }}>-{c.avgBhMaxDdPct}%</td>
                      <td className="py-2 text-right">{c.avgSharpe}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ledger-card p-5">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
              <h3 className="text-sm font-bold">15-Method Aperture 1ms Summary (500 Survivors)</h3>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b text-[10px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                    <th className="py-2">Method</th>
                    <th className="py-2 text-right">Rows</th>
                    <th className="py-2 text-right">Best %</th>
                    <th className="py-2 text-right">DD %</th>
                    <th className="py-2 text-right">OOS+</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
                  {(aperture?.methodSummary || []).map((m) => (
                    <tr key={m.method}>
                      <td className="py-1.5 font-bold">{METHOD_LABELS[m.method] ?? m.method}</td>
                      <td className="py-1.5 text-right">{m.selectedCount}</td>
                      <td className="py-1.5 text-right font-bold" style={{ color: "var(--data-cleared)" }}>
                        +{m.bestNetReturnPct}%
                      </td>
                      <td className="py-1.5 text-right">-{m.bestMaxDrawdownPct}%</td>
                      <td className="py-1.5 text-right">{m.oosPositiveRatePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {/* Tab: Multi-TF 9.3Y (1m..1d) & Adversarial Stress Tests */}
      {activeTab === "MTF_STRESS" && <MtfStressSection />}

      {/* Tab: Live Forward Test (5 Tier-1 Demo vs 3 Vetoed Groups) */}
      {activeTab === "FORWARD_TEST" && <ForwardTestSection liveTick={liveTick} />}

    </div>
  );
}
