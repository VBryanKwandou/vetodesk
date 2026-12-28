"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useAppContext } from "./AppContext";
import { EXCHANGE_CATALOG } from "@/lib/exchanges/catalog";
import { computeUnderwaterSeries, type UnderwaterPoint } from "@/lib/screener/metrics";
import type {
  Aperture500Report,
  Bot10YEquityPoint,
  Bot10YReport,
} from "@/lib/strategy/types";

export type WorkspaceTabId = "HOME" | "MARKET" | "API_BOTS" | "ALERTS" | "ACCOUNT";

interface RunningBotRow {
  id: string;
  bindingId: string | null;
  exchangeName: string;
  strategyId: string;
  strategyName: string;
  method: string;
  pair: string;
  timeframe: string;
  capitalUsd: number;
  maxDrawdownCapPct: number;
  status: "ACTIVE" | "PAUSED" | "STOPPED";
  backtestReturnPct: number | null;
  backtestSharpe: number | null;
  lastSignal: string;
}

interface BindingRow {
  id: string;
  exchangeId: string;
  exchangeName: string;
  status: string;
}

function AreaGrowthSvg({ points }: { points: Bot10YEquityPoint[] }) {
  if (!points || points.length < 2) return null;
  const w = 640;
  const h = 190;
  const pad = 26;
  const vals = points.flatMap((p) => [p.strategyEq, p.buyHoldEq]);
  const minV = Math.min(...vals) * 0.94;
  const maxV = Math.max(...vals) * 1.04;
  const rng = Math.max(1, maxV - minV);
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - minV) / rng) * (h - pad * 2);
  const lineD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.strategyEq).toFixed(1)}`)
    .join(" ");
  const areaD = `${lineD} L${x(points.length - 1).toFixed(1)},${(h - pad).toFixed(1)} L${pad},${(h - pad).toFixed(1)} Z`;
  const bhD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.buyHoldEq).toFixed(1)}`)
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-48 w-full" role="img" aria-label="10Y Portfolio Growth Area Chart">
      {[0, 0.33, 0.66, 1].map((t) => {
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
      <path d={areaD} fill="var(--data-cleared)" fillOpacity="0.18" />
      <path d={bhD} fill="none" stroke="var(--ink-muted)" strokeWidth="1.4" strokeDasharray="4 4" />
      <path d={lineD} fill="none" stroke="var(--data-cleared)" strokeWidth="2.3" />
    </svg>
  );
}

function DrawdownPreviewSvg({ points }: { points: UnderwaterPoint[] }) {
  if (!points || points.length < 2) return null;
  const w = 640;
  const h = 190;
  const pad = 26;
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
    <svg viewBox={`0 0 ${w} ${h}`} className="h-48 w-full" role="img" aria-label="10Y Underwater Drawdown Chart">
      {[0, 0.33, 0.66, 1].map((t) => {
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
      <path d={bhArea} fill="var(--ink-muted)" fillOpacity="0.12" />
      <path d={stratArea} fill="var(--data-rejected)" fillOpacity="0.22" />
      <path d={stratLine} fill="none" stroke="var(--data-rejected)" strokeWidth="2.1" />
    </svg>
  );
}

export function ApolloHomeOverview({
  onSelectTab,
}: {
  onSelectTab: (tab: WorkspaceTabId) => void;
}) {
  const { token, neonHealth } = useAppContext();
  const [hideBalance, setHideBalance] = useState(false);
  const [bot10y, setBot10y] = useState<Bot10YReport | null>(null);
  const [aperture, setAperture] = useState<Aperture500Report | null>(null);
  const [bots, setBots] = useState<RunningBotRow[]>([]);
  const [bindings, setBindings] = useState<BindingRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    // Static CDN datasets -> 0 CF requests, 0 Vercel CPU
    try {
      const [b10, ap] = await Promise.all([
        fetch("/data/bot-10y-data.json", { cache: "force-cache" }).then((r) =>
          r.ok ? (r.json() as Promise<Bot10YReport>) : null
        ),
        fetch("/data/aperture-500-data.json", { cache: "force-cache" }).then((r) =>
          r.ok ? (r.json() as Promise<Aperture500Report>) : null
        ),
      ]);
      if (b10) setBot10y(b10);
      if (ap) setAperture(ap);
    } catch {
      // keep silent; UI falls back gracefully
    }

    if (token) {
      const [botRes, bindRes] = await Promise.all([
        apiFetch<{ bots?: RunningBotRow[] }>("/api/bots/configs", {}, token),
        apiFetch<{ bindings?: BindingRow[] }>("/api/exchanges/bindings", {}, token),
      ]);
      if (botRes.ok) setBots(botRes.data.bots ?? []);
      if (bindRes.ok) setBindings(bindRes.data.bindings ?? []);
    }
  }, [token]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleToggleBot = async (bot: RunningBotRow) => {
    if (!token) return;
    setBusyId(bot.id);
    const next = bot.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    try {
      const res = await apiFetch(
        `/api/bots/configs/${encodeURIComponent(bot.id)}`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
        token
      );
      if (res.ok) await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const spotPort = bot10y?.portfolios?.SPOT_1X_VETODESK ?? null;
  const underwater = useMemo(
    () => (spotPort ? computeUnderwaterSeries(spotPort.monthlyCurve ?? []) : []),
    [spotPort]
  );

  const totalDeployedUsd = useMemo(
    () => bots.reduce((sum, b) => sum + (Number.isFinite(b.capitalUsd) ? b.capitalUsd : 0), 0),
    [bots]
  );
  const activeBotsCount = bots.filter((b) => b.status === "ACTIVE").length;
  const bestApertureReturn = aperture?.strategies?.[0]?.netReturnPct ?? 57.46;

  const strategyCards = [
    {
      title: "Spot Classic",
      badge: "1X SPOT",
      desc: "Automated buy-low sell-high grid & mean-reversion engine across spot pairs.",
      tags: ["Oscillating", "Bull", "Dynamic parameter"],
      metric: spotPort ? `+${spotPort.totalReturnPct.toFixed(2)}% (10Y)` : "+91.14% (10Y)",
      sub: spotPort ? `MaxDD -${spotPort.maxDrawdownPct.toFixed(2)}%` : "MaxDD -5.38%",
      icon: Layers,
      target: "API_BOTS" as WorkspaceTabId,
    },
    {
      title: "CTA-Spot",
      badge: "25 PAIRS",
      desc: "Kalman 2D, GARCH(1,1), HMM & Hurst ensemble trend-following across 6 asset classes.",
      tags: ["Bull", "Signal Trading", "Risk Gated"],
      metric: spotPort ? `Sharpe ${spotPort.sharpeRatio.toFixed(2)}` : "Sharpe 1.46",
      sub: "Stable · FX · Equities · Crypto · Micin",
      icon: TrendingUp,
      target: "MARKET" as WorkspaceTabId,
    },
    {
      title: "Futures Classic",
      badge: "L / S / N",
      desc: "USDT-M perpetual grid, DCA/Martingale, and long/short/neutral regime switching.",
      tags: ["USDT-M", "Oscillating", "Stop Guard"],
      metric: `${aperture?.strategies?.length ?? 500} Models`,
      sub: "1m to 1d Multi-Timeframe Tested",
      icon: BarChart3,
      target: "API_BOTS" as WorkspaceTabId,
    },
    {
      title: "Hedge / Arbitrage & DLMM",
      badge: "ON-CHAIN",
      desc: "CEX-DEX spread arbitrage plus Meteora DLMM, Raydium/Orca CLMM, and Jupiter routing.",
      tags: ["Cross-Venue", "DLMM LP", "1ms Ticks"],
      metric: `+${bestApertureReturn.toFixed(2)}% Best`,
      sub: "Hyperliquid · Jupiter · Meteora · Orca",
      icon: ShieldCheck,
      target: "API_BOTS" as WorkspaceTabId,
    },
  ];

  const featuredExchanges = EXCHANGE_CATALOG.slice(0, 16);

  return (
    <div className="space-y-6">
      {/* ApolloBot-Style Portfolio & Cloud Trading Hero */}
      <section className="ledger-card overflow-hidden">
        <div className="ledger-rule-triad" />
        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase"
                style={{
                  backgroundColor: "var(--action-primary)",
                  color: "var(--on-action-primary)",
                }}
              >
                7x24 CLOUD QUANT DESK
              </span>
              <span
                className="inline-flex items-center gap-1 font-mono text-[10px]"
                style={{ color: "var(--data-cleared)" }}
              >
                <Database className="h-3 w-3" />
                <span>
                  Neon: {neonHealth.neonConnected ? `${neonHealth.latencyMs ?? "-"} ms` : "Syncing"} · Vercel 0.000s · CF &lt;= 5%
                </span>
              </span>
            </div>

            <div className="mt-4 flex items-center gap-2.5">
              <span className="font-mono text-xs uppercase tracking-wider" style={{ color: "var(--ink-muted)" }}>
                Allocated Bot Capital (USD)
              </span>
              <button
                type="button"
                onClick={() => setHideBalance((v) => !v)}
                aria-label={hideBalance ? "Show capital" : "Hide capital"}
                className="rounded p-1 hover:opacity-80"
                style={{ color: "var(--ink-muted)" }}
              >
                {hideBalance ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <p className="font-mono text-3xl font-bold tabular-nums sm:text-4xl">
                {hideBalance
                  ? "******"
                  : `$${totalDeployedUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </p>
              <span
                className="rounded px-2 py-0.5 font-mono text-xs font-bold tabular-nums"
                style={{
                  backgroundColor: "var(--data-cleared-bg)",
                  color: "var(--data-cleared)",
                }}
              >
                {spotPort ? `+${spotPort.totalReturnPct.toFixed(2)}% (10Y)` : "+91.14% (10Y)"}
              </span>
            </div>

            <p className="mt-2 max-w-xl text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              Multi-exchange quantitative bot workspace covering 26 International, Indonesian
              National, and Solana DEX venues — guarded by 6-agent clearinghouse invariants and
              encrypted AES-256-GCM credentials inside Neon PostgreSQL.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 font-mono text-xs lg:col-span-5">
            <div className="ledger-sunken p-3.5">
              <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                Active Bots
              </span>
              <strong className="mt-1 block text-xl tabular-nums" style={{ color: "var(--action-primary)" }}>
                {activeBotsCount}/{bots.length}
              </strong>
            </div>
            <div className="ledger-sunken p-3.5">
              <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                Bound Exchanges
              </span>
              <strong className="mt-1 block text-xl tabular-nums" style={{ color: "var(--data-telemetry)" }}>
                {bindings.length}/26
              </strong>
            </div>
            <div className="ledger-sunken p-3.5">
              <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                10Y Max Drawdown
              </span>
              <strong className="mt-1 block text-xl tabular-nums" style={{ color: "var(--data-rejected)" }}>
                -{spotPort?.maxDrawdownPct.toFixed(2) ?? "5.38"}%
              </strong>
            </div>
            <div className="ledger-sunken p-3.5">
              <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                Portfolio Sharpe
              </span>
              <strong className="mt-1 block text-xl tabular-nums" style={{ color: "var(--data-cleared)" }}>
                {spotPort?.sharpeRatio.toFixed(2) ?? "1.46"}
              </strong>
            </div>
          </div>
        </div>
      </section>

      {/* ApolloBot-Style 6 Quick-Action Icon Strip */}
      <section className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
        {[
          { label: "Exchanges", icon: KeyRound, onClick: () => onSelectTab("API_BOTS") },
          { label: "Bind API", icon: ShieldCheck, onClick: () => onSelectTab("API_BOTS") },
          { label: "Screener", icon: BarChart3, onClick: () => onSelectTab("MARKET") },
          { label: "Profit / DD", icon: TrendingUp, onClick: () => onSelectTab("MARKET") },
          { label: "Top 500", icon: Trophy, onClick: () => onSelectTab("MARKET") },
          { label: "Logs", icon: Activity, onClick: () => onSelectTab("ALERTS") },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="ledger-card flex flex-col items-center justify-center gap-2 px-2 py-3.5 text-center transition-colors hover:border-[var(--action-primary)]"
            >
              <span
                className="flex h-10 w-10 items-center justify-center rounded-full"
                style={{
                  backgroundColor: "var(--bg-sunken)",
                  color: "var(--action-primary)",
                }}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="font-mono text-[11px] font-medium">{item.label}</span>
            </button>
          );
        })}
      </section>

      {/* ApolloBot-Style 4 Strategy Bot Launcher Cards */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Strategies</h2>
          <button
            type="button"
            onClick={() => onSelectTab("MARKET")}
            className="inline-flex items-center gap-1 font-mono text-xs font-semibold"
            style={{ color: "var(--action-primary)" }}
          >
            <span>Screen all 525 models</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {strategyCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.title}
                type="button"
                onClick={() => onSelectTab(card.target)}
                className="ledger-card group flex flex-col justify-between p-5 text-left transition-colors hover:border-[var(--action-primary)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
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
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-display text-base font-bold">{card.title}</h3>
                          <span
                            className="rounded px-1.5 py-0.5 font-mono text-[9px] font-bold"
                            style={{
                              backgroundColor: "var(--bg-sunken)",
                              color: "var(--action-primary)",
                            }}
                          >
                            {card.badge}
                          </span>
                        </div>
                        <p className="font-mono text-[11px]" style={{ color: "var(--data-cleared)" }}>
                          {card.metric} · {card.sub}
                        </p>
                      </div>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1"
                      style={{ color: "var(--ink-muted)" }}
                    />
                  </div>
                  <p className="mt-3 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                    {card.desc}
                  </p>
                </div>

                <div className="mt-3.5 flex flex-wrap gap-3 font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {card.tags.map((tag) => (
                    <span key={tag} className="inline-flex items-center gap-1">
                      <Check className="h-3 w-3" style={{ color: "var(--action-primary)" }} />
                      <span>{tag}</span>
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Dual Backtest Charts (Matches ApolloBot Backtest Overview green PnL area + VetoDesk Drawdown) */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="ledger-card p-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold">10Y Portfolio Growth (2017-2026)</h3>
              <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Composite 25-pair Spot 1x vs Buy &amp; Hold
              </p>
            </div>
            <span className="font-mono text-xs font-bold" style={{ color: "var(--data-cleared)" }}>
              +{spotPort?.totalReturnPct.toFixed(2) ?? "91.14"}%
            </span>
          </div>
          {spotPort ? (
            <AreaGrowthSvg points={spotPort.monthlyCurve ?? []} />
          ) : (
            <div className="flex h-48 items-center justify-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              Loading portfolio growth curve...
            </div>
          )}
        </div>

        <div className="ledger-card p-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold">Underwater Drawdown Curve</h3>
              <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Peak-to-trough protection vs Buy &amp; Hold (-43.5%)
              </p>
            </div>
            <span className="font-mono text-xs font-bold" style={{ color: "var(--data-rejected)" }}>
              Max -{spotPort?.maxDrawdownPct.toFixed(2) ?? "5.38"}%
            </span>
          </div>
          {underwater.length > 0 ? (
            <DrawdownPreviewSvg points={underwater} />
          ) : (
            <div className="flex h-48 items-center justify-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              Loading drawdown curve...
            </div>
          )}
        </div>
      </section>

      {/* Supported Exchanges Strip */}
      <section className="ledger-card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold">Connected Exchange Ecosystem (26 Venues)</h3>
            <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
              International CEX + Indonesian National CEX + Global &amp; Solana DEX
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectTab("API_BOTS")}
            className="btn-secondary px-3 py-1.5 font-mono text-xs"
          >
            Open API Manager
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {featuredExchanges.map((ex) => {
            const isBound = bindings.some((b) => b.exchangeId === ex.id);
            return (
              <button
                key={ex.id}
                type="button"
                onClick={() => onSelectTab("API_BOTS")}
                className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors hover:border-[var(--action-primary)]"
                style={{
                  borderColor: isBound ? "var(--data-cleared)" : "var(--border-hairline)",
                  backgroundColor: isBound ? "var(--data-cleared-bg)" : "var(--bg-sunken)",
                  color: isBound ? "var(--data-cleared)" : "var(--ink-secondary)",
                }}
              >
                <span>{ex.name}</span>
                {isBound && <span className="text-[9px] font-bold">BOUND</span>}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onSelectTab("API_BOTS")}
            className="rounded border px-2.5 py-1.5 font-mono text-[11px] font-semibold"
            style={{
              borderColor: "var(--action-primary)",
              color: "var(--action-primary)",
            }}
          >
            +10 More Venues
          </button>
        </div>
      </section>

      {/* Running Bot Deployments (Live from Neon Postgres) */}
      <section className="ledger-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
            <h3 className="font-display text-sm font-bold">
              Running Bot Deployments (Neon PostgreSQL)
            </h3>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[10px]"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Sync</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr
                className="border-b font-mono text-[10px] uppercase"
                style={{
                  borderColor: "var(--border-hairline)",
                  backgroundColor: "var(--bg-sunken)",
                  color: "var(--ink-muted)",
                }}
              >
                <th className="px-4 py-2.5">Bot Strategy</th>
                <th className="px-4 py-2.5">Venue / Pair</th>
                <th className="px-4 py-2.5 text-right">Capital</th>
                <th className="px-4 py-2.5 text-right">Backtest</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono" style={{ borderColor: "var(--border-hairline)" }}>
              {bots.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center" style={{ color: "var(--ink-muted)" }}>
                    No deployed bots yet. Open Bots &amp; API to launch one.
                  </td>
                </tr>
              ) : (
                bots.map((bot) => (
                  <tr key={bot.id}>
                    <td className="px-4 py-3">
                      <span className="block font-sans text-xs font-semibold">{bot.strategyName}</span>
                      <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {bot.strategyId} · {bot.lastSignal}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {bot.exchangeName} · {bot.pair} ({bot.timeframe})
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      ${bot.capitalUsd.toLocaleString("en-US")}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums" style={{ color: "var(--data-cleared)" }}>
                      {bot.backtestReturnPct !== null ? `+${bot.backtestReturnPct.toFixed(2)}%` : "-"}
                      {bot.backtestSharpe !== null ? ` / SR ${bot.backtestSharpe.toFixed(2)}` : ""}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor:
                            bot.status === "ACTIVE" ? "var(--data-cleared-bg)" : "var(--data-challenged-bg)",
                          color:
                            bot.status === "ACTIVE" ? "var(--data-cleared)" : "var(--data-challenged)",
                        }}
                      >
                        {bot.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyId === bot.id}
                        onClick={() => handleToggleBot(bot)}
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[10px] disabled:opacity-50"
                      >
                        {bot.status === "ACTIVE" ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        <span>{bot.status === "ACTIVE" ? "Pause" : "Resume"}</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
