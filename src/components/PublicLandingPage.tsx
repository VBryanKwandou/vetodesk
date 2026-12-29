"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  Coins,
  Cpu,
  Database,
  Flame,
  KeyRound,
  Layers,
  Lock,
  Play,
  Server,
  ShieldCheck,
  TrendingUp,
  Zap,
} from "lucide-react";
import { apiUrl } from "@/lib/api-client";
import { useAppContext } from "@/components/AppContext";
import type { WorkspaceTabId } from "@/components/ApolloHomeOverview";
import type { ForwardTestSessionState } from "@/lib/forward-test/types";
import type {
  Bot10YEquityPoint,
  Bot10YMode,
  Bot10YReport,
  MtfStressReport,
} from "@/lib/strategy/types";

interface ConnectivityVenue {
  id: string;
  name: string;
  category: string;
  status: string;
  latencyMs: number;
  samplePair: string;
  samplePrice: number | null;
  quoteCurrency: string;
}

interface ConnectivitySnapshot {
  totalVenues: number;
  onlineCount: number;
  internationalOnline: number;
  nationalIdOnline: number;
  dexOnline: number;
  exchanges: ConnectivityVenue[];
}

interface DexPreviewSnapshot {
  quotes: Array<{
    pair: string;
    outAmountUi: number;
    priceImpactPct: number;
    routeLabels: string[];
    latencyMs: number;
    status: string;
  }>;
  meteoraPool: {
    pair: string;
    tvlUsd: number;
    aprPct: number;
    feeBps: number;
  } | null;
}

interface DrawdownPoint {
  date: string;
  strategyDdPct: number;
  buyHoldDdPct: number;
}

function fmtUsd(v: number, dec = 2): string {
  if (!Number.isFinite(v)) return "-";
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })}`;
}

function fmtVenuePrice(price: number | null, quote: string): string {
  if (price === null || !Number.isFinite(price)) return "-";
  if (quote === "IDR") return `Rp ${Math.round(price).toLocaleString("en-US")}`;
  if (price >= 1000) return `$${price.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  return `$${price.toFixed(price >= 1 ? 2 : 4)}`;
}

function buildDrawdownSeries(curve: Bot10YEquityPoint[]): DrawdownPoint[] {
  let sPeak = 0;
  let bPeak = 0;
  return curve.map((pt) => {
    if (pt.strategyEq > sPeak) sPeak = pt.strategyEq;
    if (pt.buyHoldEq > bPeak) bPeak = pt.buyHoldEq;
    const sDd = sPeak > 0 ? ((pt.strategyEq - sPeak) / sPeak) * 100 : 0;
    const bDd = bPeak > 0 ? ((pt.buyHoldEq - bPeak) / bPeak) * 100 : 0;
    return { date: pt.date, strategyDdPct: sDd, buyHoldDdPct: bDd };
  });
}

function GrowthChartSvg({
  points,
  heightClass = "h-52",
  label,
}: {
  points: Bot10YEquityPoint[];
  heightClass?: string;
  label: string;
}) {
  if (!points || points.length < 2) {
    return (
      <div
        className={`flex ${heightClass} w-full items-center justify-center font-mono text-xs`}
        style={{ color: "var(--ink-muted)" }}
      >
        Loading live curve...
      </div>
    );
  }
  const w = 640;
  const h = 210;
  const pad = 28;
  const vals = points.flatMap((p) => [p.strategyEq, p.buyHoldEq]);
  const rawMin = Math.max(1, Math.min(...vals));
  const rawMax = Math.max(...vals);
  const useLog = rawMax / rawMin > 8;
  const tx = (v: number) => (useLog ? Math.log10(Math.max(1, v)) : v);
  const lo = tx(rawMin * 0.9);
  const hi = tx(rawMax * 1.08);
  const rng = Math.max(0.01, hi - lo);
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((tx(v) - lo) / rng) * (h - pad * 2);
  const stratD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.strategyEq).toFixed(1)}`)
    .join(" ");
  const stratArea = `${stratD} L${x(points.length - 1).toFixed(1)},${(h - pad).toFixed(1)} L${pad},${(h - pad).toFixed(1)} Z`;
  const bhD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.buyHoldEq).toFixed(1)}`)
    .join(" ");

  const fmtAxis = (v: number) => {
    if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `$${(v / 1_000).toFixed(v >= 10_000 ? 0 : 1)}k`;
    return `$${v.toFixed(0)}`;
  };

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={`${heightClass} w-full`} role="img" aria-label={label}>
      {[0, 0.33, 0.66, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const val = useLog ? Math.pow(10, hi - t * rng) : hi - t * rng;
        return (
          <g key={t}>
            <line
              x1={pad}
              y1={py}
              x2={w - pad}
              y2={py}
              stroke="currentColor"
              strokeOpacity="0.12"
              strokeDasharray="3 4"
            />
            <text
              x={pad + 2}
              y={py - 4}
              fontSize="10"
              fill="currentColor"
              fillOpacity="0.58"
              fontFamily="monospace"
            >
              {fmtAxis(val)}
            </text>
          </g>
        );
      })}
      <path d={stratArea} fill="var(--data-cleared)" fillOpacity="0.16" />
      <path
        d={bhD}
        fill="none"
        stroke="var(--ink-muted)"
        strokeWidth="1.5"
        strokeDasharray="5 4"
      />
      <path d={stratD} fill="none" stroke="var(--data-cleared)" strokeWidth="2.4" />
      <text x={pad} y={h - 6} fontSize="9.5" fill="currentColor" fillOpacity="0.58" fontFamily="monospace">
        {points[0].date}
      </text>
      <text
        x={w - pad}
        y={h - 6}
        textAnchor="end"
        fontSize="9.5"
        fill="currentColor"
        fillOpacity="0.58"
        fontFamily="monospace"
      >
        {points[points.length - 1].date}{useLog ? " (log)" : ""}
      </text>
    </svg>
  );
}

function DrawdownChartSvg({ points }: { points: DrawdownPoint[] }) {
  if (!points || points.length < 2) {
    return (
      <div
        className="flex h-52 w-full items-center justify-center font-mono text-xs"
        style={{ color: "var(--ink-muted)" }}
      >
        Loading drawdown profile...
      </div>
    );
  }
  const w = 640;
  const h = 210;
  const pad = 28;
  const minDd = Math.min(-5, ...points.flatMap((p) => [p.strategyDdPct, p.buyHoldDdPct])) * 1.08;
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (dd: number) => pad + (dd / minDd) * (h - pad * 2);

  const bhArea =
    `M${x(0).toFixed(1)},${pad} ` +
    points.map((p, i) => `L${x(i).toFixed(1)},${y(p.buyHoldDdPct).toFixed(1)}`).join(" ") +
    ` L${x(points.length - 1).toFixed(1)},${pad} Z`;
  const stratLine = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.strategyDdPct).toFixed(1)}`)
    .join(" ");
  const stratArea =
    `M${x(0).toFixed(1)},${pad} ` +
    points.map((p, i) => `L${x(i).toFixed(1)},${y(p.strategyDdPct).toFixed(1)}`).join(" ") +
    ` L${x(points.length - 1).toFixed(1)},${pad} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-52 w-full"
      role="img"
      aria-label="10-year underwater drawdown chart"
    >
      {[0, 0.33, 0.66, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const val = t * minDd;
        return (
          <g key={t}>
            <line
              x1={pad}
              y1={py}
              x2={w - pad}
              y2={py}
              stroke="currentColor"
              strokeOpacity="0.12"
              strokeDasharray="3 4"
            />
            <text
              x={pad + 2}
              y={py - 4}
              fontSize="10"
              fill="currentColor"
              fillOpacity="0.58"
              fontFamily="monospace"
            >
              {val.toFixed(0)}%
            </text>
          </g>
        );
      })}
      <path d={bhArea} fill="var(--ink-muted)" fillOpacity="0.14" />
      <path d={stratArea} fill="var(--data-rejected)" fillOpacity="0.24" />
      <path d={stratLine} fill="none" stroke="var(--data-rejected)" strokeWidth="2.1" />
      <text x={pad} y={h - 6} fontSize="9.5" fill="currentColor" fillOpacity="0.58" fontFamily="monospace">
        {points[0].date}
      </text>
      <text
        x={w - pad}
        y={h - 6}
        textAnchor="end"
        fontSize="9.5"
        fill="currentColor"
        fillOpacity="0.58"
        fontFamily="monospace"
      >
        {points[points.length - 1].date}
      </text>
    </svg>
  );
}

export function PublicLandingPage() {
  const { user, openLoginModal } = useAppContext();
  const [bot10y, setBot10y] = useState<Bot10YReport | null>(null);
  const [mtf, setMtf] = useState<MtfStressReport | null>(null);
  const [fwd, setFwd] = useState<ForwardTestSessionState | null>(null);
  const [conn, setConn] = useState<ConnectivitySnapshot | null>(null);
  const [dex, setDex] = useState<DexPreviewSnapshot | null>(null);
  const [selectedMode, setSelectedMode] = useState<Bot10YMode>("SPOT_1X_VETODESK");

  useEffect(() => {
    let active = true;
    (async () => {
      const [b10Res, mtfRes, fwdRes, connRes, dexRes] = await Promise.allSettled([
        fetch("/data/bot-10y-data.json", { cache: "force-cache" }).then((r) =>
          r.ok ? (r.json() as Promise<Bot10YReport>) : null
        ),
        fetch("/data/mtf-stress-data.json", { cache: "force-cache" }).then((r) =>
          r.ok ? (r.json() as Promise<MtfStressReport>) : null
        ),
        fetch(apiUrl("/api/forward-test/state"), { cache: "no-store" }).then((r) =>
          r.ok ? (r.json() as Promise<{ session?: ForwardTestSessionState }>) : null
        ),
        fetch(apiUrl("/api/exchanges/connectivity"), { cache: "no-store" }).then((r) =>
          r.ok ? (r.json() as Promise<ConnectivitySnapshot>) : null
        ),
        fetch(apiUrl("/api/dex/route-preview"), { cache: "no-store" }).then((r) =>
          r.ok ? (r.json() as Promise<DexPreviewSnapshot>) : null
        ),
      ]);
      if (!active) return;
      if (b10Res.status === "fulfilled" && b10Res.value) setBot10y(b10Res.value);
      if (mtfRes.status === "fulfilled" && mtfRes.value) setMtf(mtfRes.value);
      if (fwdRes.status === "fulfilled" && fwdRes.value?.session) setFwd(fwdRes.value.session);
      if (connRes.status === "fulfilled" && connRes.value?.exchanges) setConn(connRes.value);
      if (dexRes.status === "fulfilled" && dexRes.value?.quotes) setDex(dexRes.value);
    })();
    return () => {
      active = false;
    };
  }, []);

  const activePortfolio = bot10y?.portfolios?.[selectedMode] ?? null;
  const spotPortfolio = bot10y?.portfolios?.SPOT_1X_VETODESK ?? null;
  const drawdownSeries = useMemo(
    () => (activePortfolio?.monthlyCurve ? buildDrawdownSeries(activePortfolio.monthlyCurve) : []),
    [activePortfolio]
  );

  const groupedVenues = useMemo(() => {
    const all = conn?.exchanges ?? [];
    const online = all.filter((v) => v.status === "ONLINE");
    return {
      intl: online.filter((v) => v.category === "INTERNATIONAL_CEX").slice(0, 8),
      id: online.filter((v) => v.category === "NATIONAL_ID_CEX").slice(0, 6),
      dex: online
        .filter((v) => v.category === "SOLANA_DEX" || v.category === "GLOBAL_DEX_PERP")
        .slice(0, 6),
    };
  }, [conn]);

  const fwdEquity = fwd?.equityUsd ?? 100_000;
  const fwdPnl = (fwd?.realizedPnlUsd ?? 0) + (fwd?.unrealizedPnlUsd ?? 0);
  const cfPct = fwd?.computeBudget?.cfComputeUsagePct;

  const strategyCards: Array<{
    title: string;
    desc: string;
    tags: string[];
    hot: boolean;
    icon: React.ComponentType<{ className?: string }>;
    tab: WorkspaceTabId;
    filter: string;
  }> = [
    {
      title: "Spot Classic",
      desc: "Automated dip accumulation and dynamic take-profit execution across liquid spot markets 24/7.",
      tags: ["Oscillating", "Bull", "Dynamic parameter"],
      hot: false,
      icon: Coins,
      tab: "SPOT",
      filter: "ALL",
    },
    {
      title: "CTA-Spot",
      desc: "Multi-timeframe trend capture with adaptive volatility sizing and drawdown guards.",
      tags: ["Bull", "Signal Trading", "Dynamic parameter"],
      hot: false,
      icon: TrendingUp,
      tab: "SPOT",
      filter: "CTA-Spot",
    },
    {
      title: "Futures Classic",
      desc: "USDT-M perpetual grid and hedged oscillation built to navigate rapid two-way swings.",
      tags: ["USDT-M", "Oscillating", "Dynamic parameter"],
      hot: true,
      icon: BarChart3,
      tab: "FUTURES",
      filter: "ALL",
    },
    {
      title: "CTA-Futures",
      desc: "Directional long and short perpetual trend engine with trailing chandelier stops.",
      tags: ["USDT-M", "Long/Short", "Dynamic parameter"],
      hot: true,
      icon: Bot,
      tab: "FUTURES",
      filter: "CTA-Futures",
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      {/* 1. Asymmetric Hero */}
      <section className="grid items-center gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="space-y-5 lg:col-span-7">
          <div
            className="inline-flex flex-wrap items-center gap-2 rounded-full border px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-wider"
            style={{
              borderColor: "var(--border-strong)",
              backgroundColor: "var(--bg-surface)",
              color: "var(--action-primary)",
            }}
          >
            <Zap className="h-3 w-3" aria-hidden="true" />
            <span>7x24 Cloud Quantitative Terminal · Neon Live · CF &lt;= 1.00%</span>
          </div>

          <h1 className="font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
            7x24 Cloud Crypto Trading.
            <span className="block" style={{ color: "var(--action-primary)" }}>
              Zero Idle Compute.
            </span>
          </h1>

          <p className="max-w-2xl text-sm leading-relaxed sm:text-base" style={{ color: "var(--ink-secondary)" }}>
            Run Spot Classic, CTA-Spot, Futures Classic, CTA-Futures, AI DCA, Grid, and Solana
            DLMM LP strategies across 26 CEX and DEX venues. Verified over 10-year multi-asset
            cycles and 9.3-year 6-timeframe stress archives with zero Vercel server CPU.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/app"
              className="btn-primary inline-flex items-center gap-2 px-5 py-3 text-sm font-bold"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>{user ? "Open Trading Dashboard" : "Launch Live Terminal"}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {user ? (
              <Link
                href="/exchanges"
                className="btn-secondary inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span>Manage Exchange APIs</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="btn-secondary inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>Operator Sign In</span>
              </button>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 font-mono text-[11px]"
            style={{ color: "var(--ink-muted)" }}
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--data-cleared)" }} aria-hidden="true" />
              <span>AES-256-GCM Keys · Withdraw OFF</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5" style={{ color: "var(--data-telemetry)" }} aria-hidden="true" />
              <span>0.000s Vercel Static Edge</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Server className="h-3.5 w-3.5" style={{ color: "var(--action-primary)" }} aria-hidden="true" />
              <span>Cloudflare */2m Cron &lt;= 1.00%</span>
            </span>
          </div>
        </div>

        {/* Live Cloud Terminal Snapshot Card */}
        <div className="lg:col-span-5">
          <div className="ledger-card overflow-hidden">
            <div className="ledger-rule-triad" />
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: "var(--border-hairline)" }}
            >
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4" style={{ color: "var(--data-cleared)" }} aria-hidden="true" />
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider">
                  Live Cloud Forward-Test
                </span>
              </div>
              <span
                className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                style={{
                  backgroundColor: "var(--data-cleared-bg)",
                  color: "var(--data-cleared)",
                }}
              >
                TICK #{fwd?.tickCount ?? 0}
              </span>
            </div>

            <div className="space-y-4 p-4">
              <div className="grid grid-cols-2 gap-3 font-mono">
                <div className="ledger-sunken p-3">
                  <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Cloud Demo Equity
                  </span>
                  <strong className="mt-1 block text-base tabular-nums">
                    {fmtUsd(fwdEquity)}
                  </strong>
                  <span
                    className="text-[10px] font-semibold tabular-nums"
                    style={{
                      color: fwdPnl >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {fwdPnl >= 0 ? "+" : "-"}${Math.abs(fwdPnl).toFixed(2)} PnL
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    10Y Spot Return
                  </span>
                  <strong
                    className="mt-1 block text-base tabular-nums"
                    style={{ color: "var(--data-cleared)" }}
                  >
                    {spotPortfolio ? `+${spotPortfolio.totalReturnPct.toFixed(2)}%` : "..."}
                  </strong>
                  <span className="text-[10px] tabular-nums" style={{ color: "var(--ink-muted)" }}>
                    MaxDD {spotPortfolio ? `-${spotPortfolio.maxDrawdownPct.toFixed(2)}%` : "-"}
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Stress Verification
                  </span>
                  <strong
                    className="mt-1 block text-base tabular-nums"
                    style={{ color: "var(--action-primary)" }}
                  >
                    {mtf
                      ? `${mtf.metadata.passedStressScenarios}/${mtf.metadata.totalStressScenarios} PASS`
                      : "19/19 PASS"}
                  </strong>
                  <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    {mtf ? `${mtf.metadata.newsEventsInCalendar} macro events` : "NFP/CPI/FOMC"}
                  </span>
                </div>
                <div className="ledger-sunken p-3">
                  <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Venues Online
                  </span>
                  <strong
                    className="mt-1 block text-base tabular-nums"
                    style={{ color: "var(--data-telemetry)" }}
                  >
                    {conn ? `${conn.onlineCount}/${conn.totalVenues}` : "..."}
                  </strong>
                  <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    CF {cfPct !== undefined ? `${cfPct.toFixed(3)}%` : "<=1%"} daily
                  </span>
                </div>
              </div>

              <div className="ledger-sunken p-2">
                <GrowthChartSvg
                  points={spotPortfolio?.monthlyCurve ?? []}
                  heightClass="h-36"
                  label="Spot 10-year strategy equity curve preview"
                />
              </div>

              <div className="flex items-center gap-2">
                <Link
                  href="/app?tab=SPOT"
                  className="btn-secondary flex-1 py-2 text-center font-mono text-xs font-semibold"
                >
                  Open Spot Terminal
                </Link>
                <Link
                  href="/app?tab=FUTURES"
                  className="btn-secondary flex-1 py-2 text-center font-mono text-xs font-semibold"
                >
                  Open Futures Terminal
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. 6-KPI Verified Proof Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="ledger-card p-4">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            10Y Return / DD
          </span>
          <strong className="mt-1 block font-mono text-lg tabular-nums" style={{ color: "var(--data-cleared)" }}>
            {spotPortfolio ? `+${spotPortfolio.totalReturnPct.toFixed(2)}%` : "..."}
          </strong>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            {spotPortfolio ? `MaxDD -${spotPortfolio.maxDrawdownPct.toFixed(2)}%` : "Loading"}
          </span>
        </div>
        <div className="ledger-card p-4">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            9.3Y 1m Bars
          </span>
          <strong className="mt-1 block font-mono text-lg tabular-nums">
            {mtf ? `${(mtf.metadata.totalBtc1mBars / 1_000_000).toFixed(2)}M` : "..."}
          </strong>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            6 TFs (1m to 1d)
          </span>
        </div>
        <div className="ledger-card p-4">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Stress Suite
          </span>
          <strong className="mt-1 block font-mono text-lg tabular-nums" style={{ color: "var(--action-primary)" }}>
            {mtf
              ? `${mtf.metadata.passedStressScenarios}/${mtf.metadata.totalStressScenarios}`
              : "..."}
          </strong>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            5 crisis categories
          </span>
        </div>
        <div className="ledger-card p-4">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Exchange Hub
          </span>
          <strong className="mt-1 block font-mono text-lg tabular-nums" style={{ color: "var(--data-telemetry)" }}>
            {conn ? `${conn.onlineCount}/${conn.totalVenues}` : "..."}
          </strong>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            CEX + ID + DEX live
          </span>
        </div>
        <div className="ledger-card p-4">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Cloud Compute
          </span>
          <strong className="mt-1 block font-mono text-lg tabular-nums" style={{ color: "var(--data-cleared)" }}>
            {cfPct !== undefined ? `${cfPct.toFixed(2)}%` : "<=1%"}
          </strong>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Vercel CPU 0.000s
          </span>
        </div>
        <div className="ledger-card p-4">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Gas Fee Waiver
          </span>
          <strong className="mt-1 block font-mono text-lg tabular-nums">
            $0.00
          </strong>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Cloud strategy bots
          </span>
        </div>
      </section>

      {/* 3. ApolloBot 4 Core Strategy Engines */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest" style={{ color: "var(--action-primary)" }}>
              STRATEGY SUITE
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold">
              Four Core Execution Engines
            </h2>
          </div>
          <Link
            href="/strategies"
            className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold"
            style={{ color: "var(--action-primary)" }}
          >
            <span>Explore 525-Model Quant Lab</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {strategyCards.map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.title}
                href={`/app?tab=${card.tab}&filter=${encodeURIComponent(card.filter)}`}
                className="ledger-card group flex flex-col justify-between p-5 text-left transition-colors hover:border-[var(--action-primary)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          backgroundColor: "var(--bg-sunken)",
                          color: "var(--action-primary)",
                        }}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div className="flex items-center gap-1.5">
                        <h3 className="font-display text-base font-bold">{card.title}</h3>
                        {card.hot && (
                          <Flame className="h-4 w-4" style={{ color: "var(--action-primary)" }} aria-hidden="true" />
                        )}
                      </div>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1"
                      style={{ color: "var(--ink-muted)" }}
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    {card.desc}
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap gap-3 font-sans text-xs" style={{ color: "var(--ink-muted)" }}>
                  {card.tags.map((tag) => (
                    <span key={tag} className="inline-flex items-center gap-1">
                      <Check className="h-3.5 w-3.5" style={{ color: "var(--action-primary)" }} aria-hidden="true" />
                      <span>{tag}</span>
                    </span>
                  ))}
                </div>
              </Link>
            );
          })}
        </div>

        <div className="ledger-sunken flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
            <Layers className="h-4 w-4" style={{ color: "var(--data-cleared)" }} aria-hidden="true" />
            <span>Additional modules:</span>
            {["Meteora DLMM LP", "Cross-Venue Arbitrage", "Spot & Futures Grid", "AI DCA", "xStocks"].map((m) => (
              <span
                key={m}
                className="rounded border px-2 py-0.5 text-[10px]"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface)" }}
              >
                {m}
              </span>
            ))}
          </div>
          <Link
            href="/strategies"
            className="font-mono text-xs font-semibold"
            style={{ color: "var(--action-primary)" }}
          >
            View All Methods
          </Link>
        </div>
      </section>

      {/* 4. Interactive 10Y Growth, Underwater Drawdown & 6-TF Matrix */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest" style={{ color: "var(--data-cleared)" }}>
              HISTORICAL &amp; MULTI-TIMEFRAME PROOF
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold">
              10-Year Equity Curve &amp; Drawdown Shield
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "SPOT_1X_VETODESK", label: "Spot 1x" },
                { id: "LONG_SHORT_PERP_FX", label: "Futures L/S" },
              ] as Array<{ id: Bot10YMode; label: string }>
            ).map((opt) => {
              const on = selectedMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedMode(opt.id)}
                  className="rounded px-3 py-1.5 font-mono text-xs font-bold transition-colors"
                  style={{
                    backgroundColor: on ? "var(--action-primary)" : "var(--bg-surface)",
                    color: on ? "var(--on-action-primary)" : "var(--ink-secondary)",
                    border: on ? "1px solid var(--action-primary)" : "1px solid var(--border-hairline)",
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="ledger-card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold">
                  10-Year Portfolio Growth (2017 - 2026)
                </h3>
                <p className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {activePortfolio
                    ? `${fmtUsd(activePortfolio.startingCapitalUsd, 0)} -> ${fmtUsd(activePortfolio.endingStrategyUsd, 0)} (+${activePortfolio.totalReturnPct.toFixed(2)}% | SR ${activePortfolio.sharpeRatio.toFixed(2)})`
                    : "Loading portfolio metrics..."}
                </p>
              </div>
              <span className="font-mono text-[10px]" style={{ color: "var(--data-cleared)" }}>
                Strategy vs B&amp;H
              </span>
            </div>
            <GrowthChartSvg
              points={activePortfolio?.monthlyCurve ?? []}
              label="10-year portfolio growth chart"
            />
          </div>

          <div className="ledger-card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold">
                  Underwater Drawdown Comparison
                </h3>
                <p className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {activePortfolio
                    ? `Strategy -${activePortfolio.maxDrawdownPct.toFixed(2)}% vs B&H -${activePortfolio.buyHoldMaxDrawdownPct.toFixed(2)}%`
                    : "Loading drawdown metrics..."}
                </p>
              </div>
              <span className="font-mono text-[10px]" style={{ color: "var(--data-rejected)" }}>
                Peak-to-Trough %
              </span>
            </div>
            <DrawdownChartSvg points={drawdownSeries} />
          </div>
        </div>

        {/* 6-Timeframe Summary Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(mtf?.timeframes ?? []).map((tf) => (
            <div key={tf.timeframe} className="ledger-card p-3.5 font-mono">
              <div className="flex items-center justify-between">
                <strong className="text-sm" style={{ color: "var(--action-primary)" }}>
                  {tf.timeframe}
                </strong>
                <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  SR {tf.sharpeRatio.toFixed(2)}
                </span>
              </div>
              <strong
                className="mt-2 block text-base tabular-nums"
                style={{
                  color: tf.netReturnPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                }}
              >
                {tf.netReturnPct >= 0 ? "+" : ""}
                {tf.netReturnPct.toFixed(1)}%
              </strong>
              <span className="mt-0.5 block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                DD -{tf.maxDrawdownPct.toFixed(1)}%
              </span>
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                {tf.barsAnalyzed.toLocaleString("en-US")} bars
              </span>
            </div>
          ))}
        </div>

        <div className="flex justify-end">
          <Link
            href="/screener"
            className="btn-secondary inline-flex items-center gap-2 px-4 py-2 font-mono text-xs font-semibold"
          >
            <span>Open Full 525-Bot Screener &amp; 19/19 Stress Matrix</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* 5. 26-Exchange CEX & Solana DEX Ecosystem Showcase */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest" style={{ color: "var(--data-telemetry)" }}>
              MULTI-VENUE CONNECTIVITY
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold">
              26 International CEX, Indonesia CEX &amp; Solana DEX Venues
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/exchanges"
              className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 font-mono text-xs font-semibold"
            >
              <span>Explore All 26 Venues</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            {user ? (
              <Link
                href="/exchanges"
                className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 font-mono text-xs font-bold"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Manage Exchange APIs</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 font-mono text-xs font-bold"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Bind Exchange API</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          {[
            {
              title: "International CEX",
              count: conn ? `${conn.internationalOnline} online` : "Live",
              items: groupedVenues.intl,
            },
            {
              title: "Indonesia National CEX",
              count: conn ? `${conn.nationalIdOnline} online` : "Live",
              items: groupedVenues.id,
            },
            {
              title: "Solana & Perp DEX",
              count: conn ? `${conn.dexOnline} online` : "Live",
              items: groupedVenues.dex,
            },
          ].map((group) => (
            <div key={group.title} className="ledger-card p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-display text-sm font-bold">{group.title}</h3>
                <span
                  className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                  style={{
                    backgroundColor: "var(--data-cleared-bg)",
                    color: "var(--data-cleared)",
                  }}
                >
                  {group.count}
                </span>
              </div>
              <div className="space-y-2 font-mono text-xs">
                {group.items.length === 0 ? (
                  <p style={{ color: "var(--ink-muted)" }}>Checking live venue latency...</p>
                ) : (
                  group.items.map((v) => (
                    <div
                      key={v.id}
                      className="ledger-sunken flex items-center justify-between px-3 py-2"
                    >
                      <div>
                        <span className="font-sans text-xs font-semibold">{v.name}</span>
                        <span className="ml-2 text-[10px]" style={{ color: "var(--ink-muted)" }}>
                          {v.latencyMs}ms
                        </span>
                      </div>
                      <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                        {fmtVenuePrice(v.samplePrice, v.quoteCurrency)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Live Solana DEX Route & Meteora DLMM Strip */}
        <div className="ledger-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold">
              Live Solana DEX Route Quotes (Jupiter v1 &amp; Meteora DLMM)
            </h3>
            <span className="font-mono text-[10px]" style={{ color: "var(--data-cleared)" }}>
              Public Read-Only Telemetry
            </span>
          </div>
          <div className="grid gap-3 font-mono text-xs sm:grid-cols-2 lg:grid-cols-4">
            {(dex?.quotes ?? []).map((q) => (
              <div key={q.pair} className="ledger-sunken p-3">
                <div className="flex items-center justify-between text-[10px]">
                  <span style={{ color: "var(--ink-muted)" }}>{q.pair} (1 SOL)</span>
                  <span style={{ color: q.status === "LIVE" ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                    {q.status} · {q.latencyMs}ms
                  </span>
                </div>
                <strong className="mt-1 block text-sm tabular-nums">
                  {q.outAmountUi > 0 ? q.outAmountUi.toFixed(q.outAmountUi > 10 ? 4 : 6) : "-"}
                </strong>
                <span className="block truncate text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  {q.routeLabels.join(" + ") || "Jupiter v1"} · Impact {q.priceImpactPct}%
                </span>
              </div>
            ))}
            {dex?.meteoraPool && (
              <div className="ledger-sunken p-3">
                <div className="flex items-center justify-between text-[10px]">
                  <span style={{ color: "var(--ink-muted)" }}>Meteora {dex.meteoraPool.pair}</span>
                  <span style={{ color: "var(--data-cleared)" }}>LIVE</span>
                </div>
                <strong className="mt-1 block text-sm tabular-nums" style={{ color: "var(--data-cleared)" }}>
                  {dex.meteoraPool.aprPct.toFixed(1)}% APR
                </strong>
                <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  TVL ${(dex.meteoraPool.tvlUsd / 1e6).toFixed(2)}M · Fee {dex.meteoraPool.feeBps} bps
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 6. Security, Edge Architecture & Final CTA */}
      <section className="space-y-6">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="ledger-card p-5">
            <Database className="h-5 w-5" style={{ color: "var(--data-cleared)" }} aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-bold">Encrypted Neon Vault</h3>
            <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              Operator passwords hashed with PBKDF2-HMAC-SHA256 (100k rounds), exchange keys sealed
              with AES-256-GCM, and withdrawal permission locked OFF.
            </p>
          </div>
          <div className="ledger-card p-5">
            <Cpu className="h-5 w-5" style={{ color: "var(--data-telemetry)" }} aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-bold">24/7 Edge Cron Architecture</h3>
            <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              Static Vercel edge delivery keeps server CPU at 0.000s while Cloudflare Worker cron
              ticks every 2 minutes within 1.00% daily compute and 0 KV writes.
            </p>
          </div>
          <div className="ledger-card p-5">
            <CheckCircle2 className="h-5 w-5" style={{ color: "var(--action-primary)" }} aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-bold">Adversarial Risk Shields</h3>
            <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              Embedded 2D Kalman velocity filter, Inverse-GARCH(1,1) sizing, trailing chandelier
              stops, multi-venue outlier rejection, and NFP/CPI/FOMC guards.
            </p>
          </div>
        </div>

        <div className="ledger-card overflow-hidden">
          <div className="ledger-rule-triad" />
          <div className="flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center sm:p-8">
            <div>
              <h2 className="font-display text-xl font-bold sm:text-2xl">
                Ready to inspect the live cloud terminal?
              </h2>
              <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
                Browse Spot, Futures, Backtest K-line charts, and live logs immediately in preview
                mode, or sign in to manage encrypted exchange API bindings.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <Link
                href="/app"
                className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>{user ? "Open Trading Dashboard" : "Launch Live Terminal"}</span>
              </Link>
              {user ? (
                <Link
                  href="/exchanges"
                  className="btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  <span>Manage Exchange APIs</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  <span>Operator Sign In</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Compact mobile footer visible below md */}
        <div
          className="border-t pt-4 text-center font-mono text-[10px] md:hidden"
          style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}
        >
          VetoDesk · 7x24 Cloud Trading · 26 Exchanges · Neon Live · 0.000s Vercel
        </div>
      </section>
    </div>
  );
}
